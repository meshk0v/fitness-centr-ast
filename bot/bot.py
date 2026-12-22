"""Бот фитнес-центра: открывает мини-апп, принимает записи, хранит абонементы, шлёт напоминания."""
import asyncio
import json
import logging
import os
import re
import sqlite3
import time
from datetime import date, datetime, timedelta
from html import escape
from pathlib import Path
from zoneinfo import ZoneInfo

import pydantic

# aiogram 3.34 не импортируется на Python 3.11: pydantic.FailFast там не хешируется
if pydantic.FailFast.__hash__ is None:
    pydantic.FailFast.__hash__ = lambda self: hash(self.fail_fast)

from aiogram import Bot, Dispatcher, F, Router
from aiogram.client.default import DefaultBotProperties
from aiogram.exceptions import TelegramAPIError
from aiogram.filters import CommandStart
from aiogram.types import (BotCommand, CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup,
                           MenuButtonWebApp, Message, WebAppInfo)
from aiogram.utils.web_app import safe_parse_webapp_init_data
from aiohttp import web
from dotenv import load_dotenv

HERE = Path(__file__).resolve().parent
load_dotenv(HERE / ".env")


def load_data(path):
    """data.js мини-аппа: window.DATA = {...}; внутри чистый JSON."""
    text = path.read_text(encoding="utf-8")
    body = text[text.index("window.DATA") :]
    body = body[body.index("{") : body.rindex("}") + 1]
    return json.loads(body)


# На сервере data.js лежит рядом с ботом, в репозитории берётся из docs/
DATA = load_data(Path(os.getenv("DATA_JS") or next(p for p in (HERE / "data.js", HERE.parent / "docs" / "data.js")
                                                     if p.exists())))
TZ = ZoneInfo(DATA["club"]["tz"])
# После обновления мини-аппа увеличьте v, иначе Telegram может показать старую версию
APP_URL = os.getenv("APP_URL") or "https://meshk0v.github.io/fitness-centr-ast/?v=4"
ORIGIN = "https://meshk0v.github.io"
PORT = int(os.getenv("PORT") or 8098)
ADMINS = [int(x) for x in (os.getenv("ADMIN_IDS") or "").split(",") if x.strip()]
INIT_DATA_TTL = 7 * 86400
ACTIVE = ("new", "confirmed")
STATUS = {"new": "ждёт подтверждения", "confirmed": "подтверждена", "declined": "отклонена",
          "cancelled": "отменена", "done": "состоялась", "missed": "клиент не пришёл"}
WD = ["понедельник", "вторник", "среда", "четверг", "пятница", "суббота", "воскресенье"]
MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября",
          "октября", "ноября", "декабря"]

TRAINERS = {t["id"]: t for t in DATA["trainers"]}
CLASSES = {c["id"]: c for c in DATA["classes"]}
MASSAGE = {m["id"]: m for m in DATA["massage"]}
PLANS = {}
for _sec in DATA["prices"]:
    for _g in _sec["groups"]:
        for _it in _g["items"]:
            PLANS[_it["id"]] = dict(_it, group=_g["title"])
for _it in DATA["promo"]["items"]:
    PLANS[_it["id"]] = dict(_it, group="Годовой абонемент")

log = logging.getLogger("bot")
router = Router()


# ---------- время ----------

def now_ts():
    return int(time.time())


def today():
    return datetime.now(TZ).date()


def to_ts(d, hhmm):
    h, m = map(int, hhmm.split(":"))
    return int(datetime(d.year, d.month, d.day, h, m, tzinfo=TZ).timestamp())


def nice_date(d):
    if isinstance(d, str):
        d = date.fromisoformat(d)
    return f"{d.day} {MONTHS[d.month - 1]}, {WD[d.weekday()]}"


def js_wd(d):
    """День недели как в JavaScript: 0 воскресенье, 1 понедельник."""
    return (d.weekday() + 1) % 7


def open_hours(d):
    for h in DATA["club"]["hours"]:
        if js_wd(d) in h["wd"]:
            return h["from"], h["to"]
    return None


def minutes(hhmm):
    h, m = map(int, hhmm.split(":"))
    return h * 60 + m


# ---------- база ----------

def open_db(path):
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    db.executescript("""
    CREATE TABLE IF NOT EXISTS users(
        user_id INTEGER PRIMARY KEY, first_name TEXT, last_name TEXT, username TEXT,
        phone TEXT, created INTEGER, seen INTEGER);
    CREATE TABLE IF NOT EXISTS bookings(
        id INTEGER PRIMARY KEY, user_id INTEGER, type TEXT, item TEXT, trainer TEXT,
        date TEXT, time TEXT, start INTEGER, dur INTEGER, trial INTEGER DEFAULT 0, comment TEXT,
        status TEXT, created INTEGER, updated INTEGER,
        r24 INTEGER DEFAULT 0, r2 INTEGER DEFAULT 0, admin_msgs TEXT DEFAULT '[]');
    CREATE INDEX IF NOT EXISTS bookings_start ON bookings(start);
    CREATE TABLE IF NOT EXISTS memberships(
        id INTEGER PRIMARY KEY, user_id INTEGER, plan TEXT, title TEXT, starts TEXT, ends TEXT,
        visits_total INTEGER, visits_left INTEGER, created INTEGER, warned INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS visits(
        id INTEGER PRIMARY KEY, user_id INTEGER, membership_id INTEGER, booking_id INTEGER, ts INTEGER);
    CREATE TABLE IF NOT EXISTS reviews(
        id INTEGER PRIMARY KEY, user_id INTEGER, name TEXT, rating INTEGER, text TEXT,
        created INTEGER, status TEXT DEFAULT 'new');
    CREATE TABLE IF NOT EXISTS requests(
        id INTEGER PRIMARY KEY, user_id INTEGER, kind TEXT, payload TEXT, created INTEGER);
    """)
    db.commit()
    return db


def full_name(row):
    return " ".join(filter(None, [row["first_name"], row["last_name"]])) or "Без имени"


def booking_title(b):
    if b["type"] == "group":
        c = CLASSES.get(b["item"], {})
        t = c.get("title", "Групповое занятие")
    elif b["type"] == "massage":
        m = MASSAGE.get(b["item"], {})
        t = f'{m.get("title", "Массаж")}, {m.get("dur", "")}'.strip(", ")
    else:
        t = "Персональная тренировка"
    return ("Пробное занятие: " + t[0].lower() + t[1:]) if b["trial"] else t


def trainer_name(tid):
    return TRAINERS[tid]["name"] if tid in TRAINERS else ""


def booking_json(b, with_user=False, db=None):
    out = {k: b[k] for k in ("id", "type", "item", "trainer", "date", "time", "dur", "comment", "status")}
    out["trial"] = bool(b["trial"])
    out["title"] = booking_title(b)
    out["trainerName"] = trainer_name(b["trainer"])
    out["start"] = b["start"]
    if with_user and db is not None:
        u = db.execute("SELECT * FROM users WHERE user_id=?", (b["user_id"],)).fetchone()
        out["user"] = user_json(u) if u else {"id": b["user_id"], "name": "Неизвестно"}
    return out


def user_json(u):
    return {"id": u["user_id"], "name": full_name(u), "username": u["username"], "phone": u["phone"] or ""}


def active_membership(db, user_id):
    rows = db.execute("SELECT * FROM memberships WHERE user_id=? AND ends>=? ORDER BY ends DESC, id DESC",
                      (user_id, today().isoformat())).fetchall()
    for m in rows:
        if m["visits_left"] is None or m["visits_left"] > 0:
            return m
    return None


def membership_json(m):
    if not m:
        return None
    return {k: m[k] for k in ("id", "plan", "title", "starts", "ends", "visits_total", "visits_left")}


def upsert_user(db, u):
    now = now_ts()
    db.execute("""INSERT INTO users(user_id,first_name,last_name,username,created,seen) VALUES(?,?,?,?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET first_name=excluded.first_name, last_name=excluded.last_name,
        username=excluded.username, seen=excluded.seen""",
               (u.id, u.first_name, u.last_name, u.username, now, now))
    db.commit()


def count_requests(db, user_id, kind, period=86400):
    return db.execute("SELECT COUNT(*) FROM requests WHERE user_id=? AND kind=? AND created>?",
                      (user_id, kind, now_ts() - period)).fetchone()[0]


def note_request(db, user_id, kind, payload=""):
    db.execute("INSERT INTO requests(user_id,kind,payload,created) VALUES(?,?,?,?)",
               (user_id, kind, payload, now_ts()))


# ---------- проверка записи ----------

class BookError(Exception):
    pass


def overlaps(db, where, args, start, dur):
    rows = db.execute(f"SELECT start, dur FROM bookings WHERE status IN ('new','confirmed') AND {where}", args)
    return any(s < start + dur * 60 and start < s + d * 60 for s, d in rows)


def check_booking(db, user_id, req):
    """Проверяет заявку из мини-аппа. Возвращает поля для записи или бросает BookError с понятным текстом."""
    kind = req.get("type")
    try:
        d = date.fromisoformat(str(req.get("date")))
    except ValueError:
        raise BookError("Выберите дату")
    hhmm = str(req.get("time") or "")
    if not re.fullmatch(r"\d\d:\d\d", hhmm):
        raise BookError("Выберите время")
    if not today() <= d <= today() + timedelta(days=DATA["bookDays"]):
        raise BookError("На эту дату записаться пока нельзя")
    start = to_ts(d, hhmm)
    if start < now_ts() + DATA["bookAheadMin"] * 60:
        raise BookError("Записаться можно не позже чем за час до начала")
    trial = bool(req.get("trial"))
    item, trainer = str(req.get("item") or ""), str(req.get("trainer") or "")

    if kind == "group":
        slot = next((s for s in DATA["schedule"] if s["cls"] == item and s["wd"] == js_wd(d) and s["time"] == hhmm), None)
        if not slot:
            raise BookError("В это время такого занятия нет")
        if any(c["date"] == d.isoformat() and c["time"] == hhmm and c["cls"] == item for c in DATA.get("cancelled", [])):
            raise BookError("Это занятие отменено, выберите другое")
        if db.execute("SELECT 1 FROM bookings WHERE user_id=? AND type='group' AND item=? AND date=? AND time=? "
                      "AND status IN ('new','confirmed')", (user_id, item, d.isoformat(), hhmm)).fetchone():
            raise BookError("Вы уже записаны на это занятие")
        taken = db.execute("SELECT COUNT(*) FROM bookings WHERE type='group' AND item=? AND date=? AND time=? "
                           "AND status IN ('new','confirmed')", (item, d.isoformat(), hhmm)).fetchone()[0]
        if taken >= DATA["groupCapacity"]:
            raise BookError("На это занятие мест больше нет, выберите другое время")
        dur, trainer = CLASSES[item]["min"], CLASSES[item]["trainer"]
    elif kind in ("personal", "massage"):
        hours = open_hours(d)
        if kind == "personal":
            if trainer and trainer not in TRAINERS:
                raise BookError("Выберите тренера")
            dur, item = 60, ""
        else:
            if item not in MASSAGE:
                raise BookError("Выберите вид массажа")
            dur, trainer = MASSAGE[item]["min"], ""
        if not hours or not (minutes(hours[0]) <= minutes(hhmm) and minutes(hhmm) + dur <= minutes(hours[1])):
            raise BookError("В это время фитнес-центр закрыт")
        if kind == "personal" and trainer and overlaps(db, "type='personal' AND trainer=?", (trainer,), start, dur):
            raise BookError("У тренера это время уже занято, выберите другое")
        if kind == "massage" and overlaps(db, "type='massage'", (), start, dur):
            raise BookError("Это время на массаж уже занято, выберите другое")
    else:
        raise BookError("Выберите, на что записаться")

    if trial and kind == "massage":
        raise BookError("Пробное занятие бывает только в зале")
    if trial and db.execute("SELECT 1 FROM bookings WHERE user_id=? AND trial=1 AND status IN "
                            "('new','confirmed','done')", (user_id,)).fetchone():
        raise BookError("Вы уже записывались на пробное занятие. Выберите обычную запись")
    if overlaps(db, "user_id=?", (user_id,), start, dur):
        raise BookError("У вас уже есть запись на это время")
    future = db.execute("SELECT COUNT(*) FROM bookings WHERE user_id=? AND start>? AND status IN ('new','confirmed')",
                        (user_id, now_ts())).fetchone()[0]
    if future >= 6:
        raise BookError("У вас уже 6 будущих записей. Отмените одну из них, чтобы записаться снова")
    comment = str(req.get("comment") or "").strip()[:300]
    status = "confirmed" if kind == "group" else "new"
    return dict(type=kind, item=item, trainer=trainer, date=d.isoformat(), time=hhmm, start=start,
                dur=dur, trial=int(trial), comment=comment, status=status)


def clean_phone(raw):
    raw = str(raw or "").strip()[:30]
    digits = re.sub(r"\D", "", raw)
    return raw if 6 <= len(digits) <= 15 else None


# ---------- сообщения ----------

def booking_text(b, user=None, for_admin=False):
    lines = [f"<b>{escape(booking_title(b))}</b>",
             f"📅 {nice_date(b['date'])}, {b['time']}"]
    if b["trainer"]:
        lines.append(f"👤 Тренер: {escape(trainer_name(b['trainer']))}")
    elif b["type"] == "personal":
        lines.append("👤 Тренер: любой свободный")
    if for_admin and user is not None:
        who = f'<a href="tg://user?id={user["user_id"]}">{escape(full_name(user))}</a>'
        if user["username"]:
            who += f" @{escape(user['username'])}"
        lines.append(f"🙋 Клиент: {who}")
        if user["phone"]:
            lines.append(f"📞 {escape(user['phone'])}")
    if b["comment"]:
        lines.append(f"💬 {escape(b['comment'])}")
    lines.append(f"Статус: <b>{STATUS[b['status']]}</b>")
    return "\n".join(lines)


def admin_kb(b):
    if b["status"] == "new":
        return InlineKeyboardMarkup(inline_keyboard=[[
            InlineKeyboardButton(text="✅ Подтвердить", callback_data=f"b:ok:{b['id']}"),
            InlineKeyboardButton(text="✖️ Отклонить", callback_data=f"b:no:{b['id']}")]])
    return None


def user_kb(b):
    rows = []
    if b["status"] in ACTIVE and b["start"] > now_ts():
        rows.append([InlineKeyboardButton(text="Отменить запись", callback_data=f"b:cancel:{b['id']}")])
    rows.append([InlineKeyboardButton(text="📋 Мои записи", web_app=WebAppInfo(url=APP_URL + "&tab=cabinet"))])
    return InlineKeyboardMarkup(inline_keyboard=rows)


def app_kb(text="💪 Открыть фитнес-центр", tab=""):
    return InlineKeyboardMarkup(inline_keyboard=[[
        InlineKeyboardButton(text=text, web_app=WebAppInfo(url=APP_URL + (f"&tab={tab}" if tab else "")))]])


async def tell(bot, chat_id, text, kb=None):
    try:
        return await bot.send_message(chat_id, text, reply_markup=kb, disable_web_page_preview=True)
    except TelegramAPIError as e:
        log.info("не удалось написать %s: %s", chat_id, e)
        return None


async def tell_admins(bot, text, kb=None):
    sent = []
    for a in ADMINS:
        m = await tell(bot, a, text, kb)
        if m:
            sent.append([a, m.message_id])
    return sent


async def notify_new_booking(bot, db, bid):
    b = db.execute("SELECT * FROM bookings WHERE id=?", (bid,)).fetchone()
    u = db.execute("SELECT * FROM users WHERE user_id=?", (b["user_id"],)).fetchone()
    head = "🔔 <b>Новая заявка на запись</b>" if b["status"] == "new" else "🔔 <b>Новая запись на групповое занятие</b>"
    sent = await tell_admins(bot, f"{head} №{bid}\n\n{booking_text(b, u, True)}", admin_kb(b))
    db.execute("UPDATE bookings SET admin_msgs=? WHERE id=?", (json.dumps(sent), bid))
    db.commit()
    if b["status"] == "confirmed":
        msg = "✅ <b>Вы записаны!</b>\n\n" + booking_text(b) + "\n\nНапомним о занятии за сутки и за 2 часа."
    else:
        msg = ("📝 <b>Заявка отправлена</b>\n\n" + booking_text(b) +
               "\n\nАдминистратор проверит время и подтвердит запись. Мы пришлём сообщение сюда.")
    await tell(bot, b["user_id"], msg, user_kb(b))


async def refresh_admin_msgs(bot, b, note=""):
    """Обновляет у всех администраторов сообщение о заявке, чтобы был виден её статус."""
    u = None
    text = f"Заявка №{b['id']}\n\n{booking_text(b)}" + (f"\n{note}" if note else "")
    for chat, mid in json.loads(b["admin_msgs"] or "[]"):
        try:
            await bot.edit_message_text(text=text, chat_id=chat, message_id=mid, reply_markup=admin_kb(b))
        except TelegramAPIError:
            pass
    return u


def deduct_visit(db, user_id, booking_id=None):
    """Списывает посещение с действующего абонемента. Возвращает абонемент после списания или None."""
    m = active_membership(db, user_id)
    db.execute("INSERT INTO visits(user_id,membership_id,booking_id,ts) VALUES(?,?,?,?)",
               (user_id, m["id"] if m else None, booking_id, now_ts()))
    if m and m["visits_left"] is not None:
        db.execute("UPDATE memberships SET visits_left=visits_left-1 WHERE id=? AND visits_left>0", (m["id"],))
    db.commit()
    return db.execute("SELECT * FROM memberships WHERE id=?", (m["id"],)).fetchone() if m else None


async def set_status(bot, db, bid, status, by_admin, who=""):
    """Меняет статус записи и сообщает об этом клиенту и администраторам."""
    b = db.execute("SELECT * FROM bookings WHERE id=?", (bid,)).fetchone()
    if not b:
        raise BookError("Запись не найдена")
    allowed = {"confirmed": ("new",), "declined": ("new",), "cancelled": ACTIVE,
               "done": ("confirmed", "new"), "missed": ("confirmed", "new")}
    if b["status"] not in allowed.get(status, ()):
        raise BookError(f"Запись уже {STATUS[b['status']]}")
    db.execute("UPDATE bookings SET status=?, updated=? WHERE id=?", (status, now_ts(), bid))
    db.commit()
    m = deduct_visit(db, b["user_id"], bid) if status == "done" else None
    b = db.execute("SELECT * FROM bookings WHERE id=?", (bid,)).fetchone()
    await refresh_admin_msgs(bot, b, f"Изменил: {escape(who)}" if who else "")
    if status == "confirmed":
        await tell(bot, b["user_id"], "✅ <b>Запись подтверждена</b>\n\n" + booking_text(b) +
                   "\n\nНапомним о занятии за сутки и за 2 часа.", user_kb(b))
    elif status == "declined":
        await tell(bot, b["user_id"], "😔 <b>Не получилось записать вас на это время</b>\n\n" + booking_text(b) +
                   f"\n\nВыберите другое время в приложении или позвоните администратору: {DATA['club']['phone']}.",
                   app_kb("Выбрать другое время", "book"))
    elif status == "cancelled" and by_admin:
        await tell(bot, b["user_id"], "Запись отменена администратором.\n\n" + booking_text(b) +
                   f"\n\nЕсли это ошибка, позвоните: {DATA['club']['phone']}.", app_kb("Записаться снова", "book"))
    elif status == "cancelled":
        u = db.execute("SELECT * FROM users WHERE user_id=?", (b["user_id"],)).fetchone()
        await tell_admins(bot, "↩️ <b>Клиент отменил запись</b>\n\n" + booking_text(b, u, True))
    if m is not None and m["visits_left"] is not None and m["visits_left"] <= 1:
        await warn_visits(bot, b["user_id"], m)
    return b


async def warn_visits(bot, user_id, m):
    if m["visits_left"] == 1:
        await tell(bot, user_id, f"По абонементу «{escape(m['title'])}» осталось одно посещение.",
                   app_kb("Продлить абонемент", "prices"))
    elif m["visits_left"] == 0:
        await tell(bot, user_id, f"Посещения по абонементу «{escape(m['title'])}» закончились.",
                   app_kb("Выбрать новый абонемент", "prices"))


# ---------- напоминания ----------

async def reminders(bot, db):
    now = now_ts()
    rows = db.execute("SELECT * FROM bookings WHERE status='confirmed' AND start>? AND start<=? AND (r24=0 OR r2=0)",
                      (now, now + 86400)).fetchall()
    for b in rows:
        left = b["start"] - now
        if not b["r2"] and left <= 2 * 3600:
            db.execute("UPDATE bookings SET r2=1, r24=1 WHERE id=?", (b["id"],))
            db.commit()
            await tell(bot, b["user_id"], "⏰ <b>Через 2 часа занятие</b>\n\n" + booking_text(b) +
                       f"\n\nЖдём вас: {DATA['club']['address']}.", user_kb(b))
        elif not b["r24"] and left > 3 * 3600 and b["start"] - b["created"] > 86400:
            db.execute("UPDATE bookings SET r24=1 WHERE id=?", (b["id"],))
            db.commit()
            await tell(bot, b["user_id"], "📅 <b>Завтра занятие</b>\n\n" + booking_text(b) +
                       "\n\nЕсли планы изменились, отмените запись, чтобы место досталось другому.", user_kb(b))
    soon = (today() + timedelta(days=3)).isoformat()
    for m in db.execute("SELECT * FROM memberships WHERE warned=0 AND ends<=? AND ends>=?",
                        (soon, today().isoformat())).fetchall():
        db.execute("UPDATE memberships SET warned=1 WHERE id=?", (m["id"],))
        db.commit()
        await tell(bot, m["user_id"], f"Абонемент «{escape(m['title'])}» действует до {nice_date(m['ends'])}. "
                   "Продлите его заранее, чтобы не прерывать тренировки.", app_kb("Продлить абонемент", "prices"))


async def reminder_loop(bot, db):
    while True:
        try:
            await reminders(bot, db)
        except Exception:
            log.exception("напоминания")
        await asyncio.sleep(60)


# ---------- бот ----------

WELCOME = ("<b>Здравствуйте, {name}!</b> 👋\n\n"
           "Это бот фитнес-центра на Марфинской, 15.\n\n"
           "Нажмите кнопку ниже, чтобы:\n"
           "• посмотреть расписание, тренеров и цены\n"
           "• записаться на тренировку или пробное занятие\n"
           "• проверить свой абонемент и записи\n\n"
           "Напоминания о занятиях будут приходить в этот чат.")
ADMIN_NOTE = ("👩‍💼 Вы администратор. Новые заявки будут приходить сюда. "
              "Подтверждать записи, выдавать абонементы и отмечать посещения можно в приложении: "
              "вкладка «Кабинет», кнопка «Панель администратора».")


@router.message(CommandStart(), F.chat.type == "private")
async def start(message: Message):
    await message.answer(WELCOME.format(name=escape(message.from_user.first_name or "")), reply_markup=app_kb())
    if message.from_user.id in ADMINS:
        await message.answer(ADMIN_NOTE)


@router.message(F.chat.type == "private")
async def anything_else(message: Message):
    await message.answer("Нажмите кнопку ниже, чтобы записаться или посмотреть расписание 👇", reply_markup=app_kb())


def make_callbacks(db):
    @router.callback_query(F.data.startswith("b:"))
    async def booking_cb(call: CallbackQuery):
        _, act, bid = call.data.split(":")
        b = db.execute("SELECT * FROM bookings WHERE id=?", (int(bid),)).fetchone()
        if not b:
            return await call.answer("Запись не найдена", show_alert=True)
        if act == "cancel":
            if b["user_id"] != call.from_user.id:
                return await call.answer()
            if b["start"] <= now_ts():
                return await call.answer("Занятие уже началось", show_alert=True)
            status, admin = "cancelled", False
        elif call.from_user.id in ADMINS:
            status, admin = {"ok": "confirmed", "no": "declined"}[act], True
        else:
            return await call.answer("Это может сделать только администратор", show_alert=True)
        try:
            await set_status(call.bot, db, b["id"], status, admin, call.from_user.full_name if admin else "")
        except BookError as e:
            return await call.answer(str(e), show_alert=True)
        if not admin:
            try:
                await call.message.edit_reply_markup(reply_markup=None)
            except TelegramAPIError:
                pass
            await call.message.answer("Запись отменена.", reply_markup=app_kb("Записаться на другое время", "book"))
        await call.answer("Готово")

    @router.callback_query(F.data.startswith("r:"))
    async def review_cb(call: CallbackQuery):
        if call.from_user.id not in ADMINS:
            return await call.answer()
        _, act, rid = call.data.split(":")
        status = "ok" if act == "ok" else "hidden"
        db.execute("UPDATE reviews SET status=? WHERE id=?", (status, int(rid)))
        db.commit()
        try:
            await call.message.edit_text(call.message.html_text + ("\n\n✅ Опубликован" if status == "ok" else "\n\n🙈 Скрыт"))
        except TelegramAPIError:
            pass
        await call.answer("Готово")


# ---------- API для мини-аппа ----------

def build_web(bot, db):
    tasks = set()

    def bg(coro):
        task = asyncio.create_task(coro)
        tasks.add(task)
        task.add_done_callback(tasks.discard)

    def reply(status=200, **data):
        return web.json_response(data, status=status, headers={"Access-Control-Allow-Origin": ORIGIN})

    def handler(fn, admin=False):
        async def wrapped(request):
            try:
                data = json.loads(await request.text())
                init = safe_parse_webapp_init_data(bot.token, data["initData"])
            except (ValueError, KeyError, TypeError, AttributeError):
                return reply(403, error="Откройте приложение заново из бота")
            if not init.user or now_ts() - init.auth_date.timestamp() > INIT_DATA_TTL:
                return reply(403, error="Откройте приложение заново из бота")
            if admin and init.user.id not in ADMINS:
                return reply(403, error="Только для администратора")
            upsert_user(db, init.user)
            try:
                return reply(200, **(await fn(init.user, data)))
            except BookError as e:
                return reply(400, error=str(e))
            except (ValueError, KeyError, TypeError) as e:
                log.info("плохой запрос %s: %r", request.path, e)
                return reply(400, error="Не удалось выполнить действие")
        return wrapped

    def bookings_of(uid, limit=60):
        rows = db.execute("SELECT * FROM bookings WHERE user_id=? ORDER BY start DESC LIMIT ?", (uid, limit))
        return [booking_json(b) for b in rows]

    async def me(u, _):
        row = db.execute("SELECT * FROM users WHERE user_id=?", (u.id,)).fetchone()
        trial = db.execute("SELECT 1 FROM bookings WHERE user_id=? AND trial=1 AND status IN ('new','confirmed','done')",
                           (u.id,)).fetchone()
        last = db.execute("SELECT * FROM memberships WHERE user_id=? ORDER BY ends DESC LIMIT 1", (u.id,)).fetchone()
        return {"user": user_json(row), "admin": u.id in ADMINS,
                "membership": membership_json(active_membership(db, u.id)),
                "lastMembership": membership_json(last),
                "visits": db.execute("SELECT COUNT(*) FROM visits WHERE user_id=?", (u.id,)).fetchone()[0],
                "bookings": bookings_of(u.id), "trialUsed": bool(trial)}

    async def book(u, data):
        phone = clean_phone(data.get("phone"))
        if not phone:
            raise BookError("Укажите номер телефона, чтобы администратор мог связаться с вами")
        if count_requests(db, u.id, "book") >= 10:
            raise BookError("Слишком много записей за сутки. Позвоните администратору")
        fields = check_booking(db, u.id, data)
        now = now_ts()
        db.execute("UPDATE users SET phone=? WHERE user_id=?", (phone, u.id))
        cur = db.execute("""INSERT INTO bookings(user_id,type,item,trainer,date,time,start,dur,trial,comment,status,
            created,updated) VALUES(:uid,:type,:item,:trainer,:date,:time,:start,:dur,:trial,:comment,:status,:now,:now)""",
                         dict(fields, uid=u.id, now=now))
        note_request(db, u.id, "book")
        db.commit()
        bg(notify_new_booking(bot, db, cur.lastrowid))
        b = db.execute("SELECT * FROM bookings WHERE id=?", (cur.lastrowid,)).fetchone()
        return {"booking": booking_json(b)}

    async def cancel(u, data):
        b = db.execute("SELECT * FROM bookings WHERE id=? AND user_id=?", (int(data["id"]), u.id)).fetchone()
        if not b:
            raise BookError("Запись не найдена")
        if b["start"] <= now_ts():
            raise BookError("Занятие уже началось, отменить нельзя")
        await set_status(bot, db, b["id"], "cancelled", False)
        return {"ok": True}

    async def buy(u, data):
        plan = PLANS.get(str(data.get("plan")))
        if not plan:
            raise BookError("Абонемент не найден")
        phone = clean_phone(data.get("phone"))
        if not phone:
            raise BookError("Укажите номер телефона")
        if count_requests(db, u.id, "buy") >= 5:
            raise BookError("Заявка уже отправлена, администратор скоро свяжется с вами")
        db.execute("UPDATE users SET phone=? WHERE user_id=?", (phone, u.id))
        note_request(db, u.id, "buy", plan["id"])
        db.commit()
        row = db.execute("SELECT * FROM users WHERE user_id=?", (u.id,)).fetchone()
        who = f'<a href="tg://user?id={u.id}">{escape(full_name(row))}</a>' + (f" @{u.username}" if u.username else "")
        bg(tell_admins(bot, f"💳 <b>Хотят купить абонемент</b>\n\n<b>{escape(plan['group'])}: {escape(plan['title'])}</b>"
                            f"{' ' + plan['time'] if plan.get('time') else ''}\nЦена: {plan['price']} ₽\n\n"
                            f"🙋 {who}\n📞 {escape(phone)}\n\nСвяжитесь с клиентом. После оплаты выдайте абонемент "
                            "в приложении: Кабинет → Панель администратора → Клиенты."))
        bg(tell(bot, u.id, f"📝 Заявка на абонемент «{escape(plan['title'])}» отправлена. "
                           "Администратор свяжется с вами, чтобы договориться об оплате."))
        return {"ok": True}

    async def review(u, data):
        text = str(data.get("text") or "").strip()[:800]
        rating = int(data.get("rating") or 0)
        if not 1 <= rating <= 5 or len(text) < 10:
            raise BookError("Поставьте оценку и напишите хотя бы пару предложений")
        if count_requests(db, u.id, "review", 7 * 86400) >= 2:
            raise BookError("Вы уже оставили отзыв на этой неделе, спасибо!")
        row = db.execute("SELECT * FROM users WHERE user_id=?", (u.id,)).fetchone()
        name = (row["first_name"] or "Клиент")[:40]
        cur = db.execute("INSERT INTO reviews(user_id,name,rating,text,created) VALUES(?,?,?,?,?)",
                         (u.id, name, rating, text, now_ts()))
        note_request(db, u.id, "review")
        db.commit()
        kb = InlineKeyboardMarkup(inline_keyboard=[[
            InlineKeyboardButton(text="✅ Опубликовать", callback_data=f"r:ok:{cur.lastrowid}"),
            InlineKeyboardButton(text="🙈 Не показывать", callback_data=f"r:no:{cur.lastrowid}")]])
        bg(tell_admins(bot, f"⭐ <b>Новый отзыв</b> от {escape(full_name(row))}\n\n{'★' * rating}{'☆' * (5 - rating)}\n"
                            f"{escape(text)}\n\nОтзыв появится в приложении, когда вы его опубликуете.", kb))
        return {"ok": True}

    # ----- администратор -----

    async def admin(u, data):
        act = data.get("action")
        if act == "overview":
            start_day = to_ts(today(), "00:00")
            pending = db.execute("SELECT * FROM bookings WHERE status='new' AND start>? ORDER BY start", (now_ts(),))
            upcoming = db.execute("SELECT * FROM bookings WHERE status IN ('new','confirmed') AND start>=? AND start<? "
                                  "ORDER BY start", (start_day, start_day + 15 * 86400))
            reviews = db.execute("SELECT * FROM reviews WHERE status='new' ORDER BY id DESC LIMIT 30")
            return {"pending": [booking_json(b, True, db) for b in pending],
                    "upcoming": [booking_json(b, True, db) for b in upcoming],
                    "reviews": [dict(r) for r in reviews],
                    "clients": db.execute("SELECT COUNT(*) FROM users").fetchone()[0]}
        if act == "clients":
            q = f"%{str(data.get('q') or '').strip().lower()}%"
            rows = db.execute("SELECT * FROM users WHERE lower(coalesce(first_name,'')||' '||coalesce(last_name,'')||' '||"
                              "coalesce(username,'')||' '||coalesce(phone,'')) LIKE ? ORDER BY seen DESC LIMIT 60", (q,))
            return {"clients": [dict(user_json(r), membership=membership_json(active_membership(db, r["user_id"])))
                                for r in rows]}
        uid = int(data.get("userId") or 0)
        if act == "client":
            row = db.execute("SELECT * FROM users WHERE user_id=?", (uid,)).fetchone()
            if not row:
                raise BookError("Клиент не найден")
            ms = db.execute("SELECT * FROM memberships WHERE user_id=? ORDER BY id DESC LIMIT 20", (uid,))
            return {"client": user_json(row), "membership": membership_json(active_membership(db, uid)),
                    "memberships": [membership_json(m) for m in ms], "bookings": bookings_of(uid, 30),
                    "visits": db.execute("SELECT COUNT(*) FROM visits WHERE user_id=?", (uid,)).fetchone()[0]}
        if act == "booking":
            status = {"confirm": "confirmed", "decline": "declined", "cancel": "cancelled",
                      "done": "done", "missed": "missed"}[data["do"]]
            b = await set_status(bot, db, int(data["id"]), status, True, " ".join(filter(None, [u.first_name, u.last_name])))
            return {"booking": booking_json(b, True, db)}
        if act == "membership":
            if not db.execute("SELECT 1 FROM users WHERE user_id=?", (uid,)).fetchone():
                raise BookError("Клиент не найден")
            plan = PLANS.get(str(data.get("plan")))
            starts = date.fromisoformat(data.get("starts") or today().isoformat())
            days = int(data.get("days") or (plan or {}).get("days") or 30)
            visits = data.get("visits", (plan or {}).get("visits"))
            visits = int(visits) if visits not in (None, "", 0, "0") else None
            title = str(data.get("title") or "").strip()[:80] or (
                f"{plan['group']}: {plan['title']}" + (f" ({plan['time']})" if plan.get("time") else "") if plan else "")
            if not title or not 1 <= days <= 800:
                raise BookError("Выберите абонемент")
            ends = starts + timedelta(days=days - 1)
            db.execute("INSERT INTO memberships(user_id,plan,title,starts,ends,visits_total,visits_left,created) "
                       "VALUES(?,?,?,?,?,?,?,?)", (uid, (plan or {}).get("id", ""), title, starts.isoformat(),
                                                   ends.isoformat(), visits, visits, now_ts()))
            db.commit()
            bg(tell(bot, uid, f"🎟 <b>Абонемент оформлен</b>\n\n{escape(title)}\nДействует с {nice_date(starts)} "
                              f"по {nice_date(ends)}" + (f"\nПосещений: {visits}" if visits else "") +
                              "\n\nВсё видно в приложении во вкладке «Кабинет».", app_kb("Открыть кабинет", "cabinet")))
            return await admin(u, {"action": "client", "userId": uid})
        if act == "mdelete":
            db.execute("DELETE FROM memberships WHERE id=? AND user_id=?", (int(data["id"]), uid))
            db.commit()
            return await admin(u, {"action": "client", "userId": uid})
        if act == "visit":
            m = deduct_visit(db, uid)
            if m is not None and m["visits_left"] is not None and m["visits_left"] <= 1:
                bg(warn_visits(bot, uid, m))
            return await admin(u, {"action": "client", "userId": uid})
        if act == "review":
            db.execute("UPDATE reviews SET status=? WHERE id=?", ("ok" if data["do"] == "ok" else "hidden", int(data["id"])))
            db.commit()
            return {"ok": True}
        raise BookError("Неизвестное действие")

    # ----- без входа -----

    async def slots(request):
        """Занятость на ближайшие дни, без личных данных: сколько мест занято и какие часы у тренеров заняты."""
        rows = db.execute("SELECT type,item,trainer,date,time,dur FROM bookings WHERE status IN ('new','confirmed') "
                          "AND start>?", (now_ts() - 3 * 3600,)).fetchall()
        group, busy = {}, []
        for r in rows:
            if r["type"] == "group":
                k = f"{r['date']} {r['time']} {r['item']}"
                group[k] = group.get(k, 0) + 1
            else:
                busy.append([r["type"], r["trainer"], r["date"], r["time"], r["dur"]])
        return reply(200, group=group, busy=busy, today=today().isoformat())

    async def reviews(request):
        rows = db.execute("SELECT name,rating,text,created FROM reviews WHERE status='ok' ORDER BY id DESC LIMIT 30")
        return reply(200, reviews=[dict(r) for r in rows])

    async def health(_):
        return reply(200, ok=True)

    app = web.Application(client_max_size=32 * 1024)
    for path, fn in {"me": me, "book": book, "cancel": cancel, "buy": buy, "review": review}.items():
        app.router.add_post(f"/api/{path}", handler(fn))
    app.router.add_post("/api/admin", handler(admin, admin=True))
    app.router.add_get("/api/slots", slots)
    app.router.add_get("/api/reviews", reviews)
    app.router.add_get("/health", health)
    return app


async def main():
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    logging.getLogger("aiohttp.access").setLevel(logging.WARNING)
    token = os.getenv("BOT_TOKEN")
    if not token:
        raise SystemExit("Впишите BOT_TOKEN в файл .env")
    bot = Bot(token, default=DefaultBotProperties(parse_mode="HTML"))
    db = open_db(HERE / "bot.db")
    make_callbacks(db)
    runner = web.AppRunner(build_web(bot, db))
    await runner.setup()
    await web.TCPSite(runner, "127.0.0.1", PORT).start()
    await bot.set_my_commands([BotCommand(command="start", description="Открыть фитнес-центр")])
    await bot.set_chat_menu_button(menu_button=MenuButtonWebApp(text="Фитнес-центр", web_app=WebAppInfo(url=APP_URL)))
    loop_task = asyncio.create_task(reminder_loop(bot, db))
    dp = Dispatcher()
    dp.include_router(router)
    try:
        await dp.start_polling(bot)
    finally:
        loop_task.cancel()
        await runner.cleanup()


if __name__ == "__main__":
    asyncio.run(main())
