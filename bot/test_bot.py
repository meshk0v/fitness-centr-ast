"""Проверка на выдуманных данных, без сети и без настоящей базы: python test_bot.py"""
import asyncio
import hashlib
import hmac
import json
import time
from datetime import timedelta
from urllib.parse import urlencode

import bot as B
from aiogram import Bot, Dispatcher
from aiogram.client.default import DefaultBotProperties
from aiogram.client.session.base import BaseSession
from aiogram.types import CallbackQuery, Chat, Message, Update, User
from aiohttp.test_utils import TestClient, TestServer

TOKEN = "1:fake"
calls = []


class Fake(BaseSession):
    async def make_request(self, bot, method, timeout=None):
        calls.append(method)
        if type(method).__name__ in ("EditMessageText", "EditMessageReplyMarkup"):
            return True
        return Message(message_id=len(calls), date=0, chat=Chat(id=1, type="private"))

    async def stream_content(self, *a, **k):
        yield b""

    async def close(self):
        pass


def init_data(uid, age=0, token=TOKEN, name="Анна <b>"):
    d = {"auth_date": str(int(time.time()) - age),
         "user": json.dumps({"id": uid, "first_name": name, "username": f"user{uid}"})}
    key = hmac.new(b"WebAppData", token.encode(), hashlib.sha256).digest()
    check = "\n".join(f"{k}={v}" for k, v in sorted(d.items()))
    return urlencode(d | {"hash": hmac.new(key, check.encode(), hashlib.sha256).hexdigest()})


def next_class(after_days=1):
    """Ближайшее групповое занятие начиная с указанного дня."""
    for i in range(after_days, after_days + 8):
        d = B.today() + timedelta(days=i)
        for s in B.DATA["schedule"]:
            cancelled = any(c["date"] == d.isoformat() and c["time"] == s["time"] for c in B.DATA["cancelled"])
            if s["wd"] == B.js_wd(d) and not cancelled:
                return d.isoformat(), s["time"], s["cls"]


async def main():
    bot = Bot(TOKEN, session=Fake(), default=DefaultBotProperties(parse_mode="HTML"))
    db = B.open_db(":memory:")
    B.ADMINS = [100]
    B.make_callbacks(db)
    dp = Dispatcher()
    dp.include_router(B.router)

    async def say(uid, text):
        calls.clear()
        u = User(id=uid, is_bot=False, first_name="Анна <b>")
        await dp.feed_update(bot, Update(update_id=1, message=Message(
            message_id=1, date=int(time.time()), chat=Chat(id=uid, type="private"), from_user=u, text=text)))
        return [type(c).__name__ for c in calls]

    async def press(uid, data):
        calls.clear()
        u = User(id=uid, is_bot=False, first_name="Админ")
        msg = Message(message_id=7, date=int(time.time()), chat=Chat(id=uid, type="private"), text="x")
        await dp.feed_update(bot, Update(update_id=2, callback_query=CallbackQuery(
            id="1", from_user=u, chat_instance="1", data=data, message=msg)))
        await asyncio.sleep(0.05)
        return calls

    assert await say(5, "/start") == ["SendMessage"]
    assert "Анна &lt;b&gt;" in calls[0].text and calls[0].reply_markup.inline_keyboard[0][0].web_app.url == B.APP_URL
    assert await say(100, "/start") == ["SendMessage", "SendMessage"]
    assert await say(5, "привет") == ["SendMessage"]

    async with TestClient(TestServer(B.build_web(bot, db))) as c:
        async def post(path, uid, **body):
            calls.clear()
            r = await c.post(f"/api/{path}", data=json.dumps({"initData": init_data(uid), **body}))
            await asyncio.sleep(0.05)
            return r.status, await r.json()

        # вход
        assert (await c.post("/api/me", data=json.dumps({"initData": init_data(5, token="2:x")}))).status == 403
        assert (await c.post("/api/me", data=json.dumps({"initData": init_data(5, age=8 * 86400)}))).status == 403
        assert (await c.post("/api/me", data="мусор")).status == 403
        s, me = await post("me", 5)
        assert s == 200 and me["admin"] is False and me["membership"] is None and me["bookings"] == []
        assert (await post("me", 100))[1]["admin"] is True

        # групповое: сразу подтверждено, сообщение админу и клиенту
        d, t, cls = next_class()
        s, r = await post("book", 5, type="group", item=cls, date=d, time=t, phone="+7 900 000-00-01")
        assert s == 200 and r["booking"]["status"] == "confirmed", r
        assert [x.chat_id for x in calls] == [100, 5]
        assert (await post("book", 5, type="group", item=cls, date=d, time=t, phone="+79000000001"))[0] == 400  # повтор
        assert (await post("book", 6, type="group", item=cls, date=d, time=t))[1]["error"].startswith("Укажите номер")
        assert (await post("book", 6, type="group", item=cls, date=d, time="07:00", phone="123456"))[0] == 400  # нет занятия
        # отменённое занятие из канала
        off = B.DATA["cancelled"][-1]
        if off["date"] >= (B.today() + timedelta(days=1)).isoformat():
            assert "отменено" in (await post("book", 6, type="group", item=off["cls"], date=off["date"], time=off["time"], phone="123456"))[1]["error"]

        # места заканчиваются
        B.DATA["groupCapacity"] = 2
        assert (await post("book", 6, type="group", item=cls, date=d, time=t, phone="123456"))[0] == 200
        s, r = await post("book", 7, type="group", item=cls, date=d, time=t, phone="123456")
        assert s == 400 and "мест" in r["error"]
        B.DATA["groupCapacity"] = 12

        # персональная: ждёт подтверждения, время у тренера занимается
        day = (B.today() + timedelta(days=2)).isoformat()
        s, r = await post("book", 5, type="personal", trainer="lychkin", date=day, time="10:00", phone="123456",
                          comment="<script>")
        assert s == 200 and r["booking"]["status"] == "new"
        pid = r["booking"]["id"]
        assert calls[0].chat_id == 100 and "&lt;script&gt;" in calls[0].text
        assert calls[0].reply_markup.inline_keyboard[0][0].callback_data == f"b:ok:{pid}"
        assert "занято" in (await post("book", 6, type="personal", trainer="lychkin", date=day, time="10:00", phone="123456"))[1]["error"]
        assert (await post("book", 6, type="personal", trainer="", date=day, time="10:00", phone="123456"))[0] == 200  # любой тренер
        assert (await post("book", 6, type="personal", trainer="lychkin", date=day, time="06:00", phone="123456"))[0] == 400  # закрыто
        assert (await post("book", 6, type="personal", trainer="lychkin", date=day, time="22:30", phone="123456"))[0] == 400
        assert (await post("book", 6, type="personal", trainer="x", date=day, time="12:00", phone="123456"))[0] == 400
        far = (B.today() + timedelta(days=40)).isoformat()
        assert (await post("book", 6, type="personal", trainer="", date=far, time="12:00", phone="123456"))[0] == 400
        past = (B.today() - timedelta(days=1)).isoformat()
        assert (await post("book", 6, type="personal", trainer="", date=past, time="12:00", phone="123456"))[0] == 400

        # массаж: полтора часа занимают следующий час
        assert (await post("book", 8, type="massage", item="m-full90", date=day, time="12:00", phone="123456"))[0] == 200
        assert (await post("book", 9, type="massage", item="m-head", date=day, time="13:00", phone="123456"))[0] == 400
        assert (await post("book", 9, type="massage", item="m-head", date=day, time="14:00", phone="123456"))[0] == 200

        # пробное только один раз
        assert (await post("book", 10, type="personal", trial=True, trainer="", date=day, time="15:00", phone="123456"))[0] == 200
        assert "пробное" in (await post("book", 10, type="personal", trial=True, trainer="", date=day, time="16:00", phone="123456"))[1]["error"]
        assert (await post("book", 10, type="massage", trial=True, item="m-head", date=day, time="18:00", phone="123456"))[0] == 400

        # подтверждение кнопкой в боте: чужой не может, админ может
        assert (await press(5, f"b:ok:{pid}"))[-1].show_alert
        sent = await press(100, f"b:ok:{pid}")
        assert any(getattr(x, "chat_id", None) == 5 and "подтверждена" in x.text for x in sent)
        assert any(type(x).__name__ == "EditMessageText" for x in sent)
        assert (await press(100, f"b:ok:{pid}"))[-1].show_alert  # второй раз нельзя

        # занятость без личных данных
        sl = await (await c.get("/api/slots")).json()
        assert sl["group"][f"{d} {t} {cls}"] == 2 and ["personal", "lychkin", day, "10:00", 60] in sl["busy"]
        assert all(len(x) == 5 for x in sl["busy"])

        # кабинет и отмена
        me = (await post("me", 5))[1]
        assert len(me["bookings"]) == 2 and me["user"]["phone"] == "123456"
        gid = next(b["id"] for b in me["bookings"] if b["type"] == "group")
        assert (await post("cancel", 6, id=gid))[0] == 400  # чужая
        assert (await post("cancel", 5, id=gid))[0] == 200
        assert calls[-1].chat_id == 100 and "отменил" in calls[-1].text

        # администратор
        assert (await post("admin", 5, action="overview"))[0] == 403
        s, ov = await post("admin", 100, action="overview")
        assert s == 200 and len(ov["pending"]) >= 3 and ov["pending"][0]["user"]["name"]
        s, cl = await post("admin", 100, action="clients", q="user8")
        assert [x["id"] for x in cl["clients"]] == [8]
        s, cl = await post("admin", 100, action="membership", userId=5, plan="g8")
        assert s == 200 and cl["membership"]["visits_left"] == 8 and calls[-1].chat_id == 5
        s, cl = await post("admin", 100, action="visit", userId=5)
        assert cl["membership"]["visits_left"] == 7 and cl["visits"] == 1
        s, r = await post("admin", 100, action="booking", id=pid, do="done")
        assert r["booking"]["status"] == "done"
        assert (await post("me", 5))[1]["membership"]["visits_left"] == 6
        s, cl = await post("admin", 100, action="membership", userId=5, plan="m1-gym-full", visits=None)
        assert cl["membership"]["visits_left"] is None and cl["membership"]["ends"] > B.today().isoformat()
        assert (await post("admin", 100, action="membership", userId=999, plan="g8"))[0] == 400
        mid = cl["memberships"][0]["id"]
        s, cl = await post("admin", 100, action="mdelete", userId=5, id=mid)
        assert cl["membership"]["plan"] == "g8"

        # заявка на абонемент
        assert (await post("buy", 5, plan="nope", phone="123456"))[0] == 400
        assert (await post("buy", 5, plan="y-gym-full", phone="123456"))[0] == 200
        assert calls[0].chat_id == 100 and "30000" in calls[0].text

        # отзывы: видны только после публикации
        assert (await post("review", 5, rating=6, text="очень хорошо всё"))[0] == 400
        assert (await post("review", 5, rating=5, text="Отличный зал, <b>тренеры</b> внимательные"))[0] == 200
        assert (await (await c.get("/api/reviews")).json())["reviews"] == []
        rid = (await post("admin", 100, action="overview"))[1]["reviews"][0]["id"]
        await post("admin", 100, action="review", id=rid, do="ok")
        assert (await (await c.get("/api/reviews")).json())["reviews"][0]["rating"] == 5

    # напоминания: за 2 часа
    now = B.now_ts()
    db.execute("INSERT INTO bookings(user_id,type,item,trainer,date,time,start,dur,status,created,updated) "
               "VALUES(11,'personal','','','2000-01-01','10:00',?,60,'confirmed',?,?)", (now + 3600, now - 2 * 86400, now))
    db.execute("INSERT INTO bookings(user_id,type,item,trainer,date,time,start,dur,status,created,updated) "
               "VALUES(12,'personal','','','2000-01-01','10:00',?,60,'confirmed',?,?)", (now + 20 * 3600, now - 2 * 86400, now))
    db.execute("INSERT INTO bookings(user_id,type,item,trainer,date,time,start,dur,status,created,updated) "
               "VALUES(13,'personal','','','2000-01-01','10:00',?,60,'new',?,?)", (now + 3600, now - 2 * 86400, now))
    db.commit()
    calls.clear()
    await B.reminders(bot, db)
    got = {x.chat_id: x.text for x in calls}
    assert "Через 2 часа" in got[11] and "Завтра" in got[12] and 13 not in got
    calls.clear()
    await B.reminders(bot, db)
    assert not [x for x in calls if x.chat_id in (11, 12)]  # повторно не шлём
    print("OK")

asyncio.run(main())
