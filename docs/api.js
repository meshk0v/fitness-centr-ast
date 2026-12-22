/* Время клуба и связь с сервером. Вне Telegram работает демонстрация: данные хранятся в браузере. */
(() => {
  const D = window.DATA;
  const tg = window.Telegram?.WebApp;

  /* ---------- время по часовому поясу клуба ---------- */
  let fmt;
  try {
    fmt = new Intl.DateTimeFormat('en-CA', { timeZone: D.club.tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  } catch { fmt = null; }
  const parts = (ms) => {
    const o = {};
    fmt.formatToParts(new Date(ms)).forEach((p) => (o[p.type] = p.value));
    return o;
  };
  // Смещение клуба от UTC в миллисекундах (Астрахань: +4 часа, без перехода на летнее время)
  const OFF = (() => {
    if (!fmt) return 4 * 3600e3;
    const n = Math.floor(Date.now() / 60000) * 60000, p = parts(n);
    return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour % 24, +p.minute) - n;
  })();
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (dt) => `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
  const T = {
    now: () => Math.floor(Date.now() / 1000),
    today: () => iso(new Date(Date.now() + OFF)),
    nowMin: () => { const d = new Date(Date.now() + OFF); return d.getUTCHours() * 60 + d.getUTCMinutes(); },
    add: (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return iso(d); },
    wd: (s) => new Date(s + 'T00:00:00Z').getUTCDay(),
    ts: (s, hhmm) => { const [y, m, d] = s.split('-').map(Number), [h, mi] = hhmm.split(':').map(Number); return (Date.UTC(y, m - 1, d, h, mi) - OFF) / 1000; },
    min: (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; },
    hhmm: (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`,
    diffDays: (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 864e5),
  };
  window.T = T;

  const TR = Object.fromEntries(D.trainers.map((t) => [t.id, t]));
  const CL = Object.fromEntries(D.classes.map((c) => [c.id, c]));
  const MS = Object.fromEntries(D.massage.map((m) => [m.id, m]));
  const PLANS = {};
  D.prices.forEach((s) => s.groups.forEach((g) => g.items.forEach((it) => (PLANS[it.id] = { ...it, group: g.title }))));
  D.promo.items.forEach((it) => (PLANS[it.id] = { ...it, group: 'Годовой абонемент' }));
  window.REF = { TR, CL, MS, PLANS };

  const titleOf = (b) => {
    let t = b.type === 'group' ? (CL[b.item]?.title || 'Групповое занятие')
      : b.type === 'massage' ? `${MS[b.item]?.title || 'Массаж'}, ${MS[b.item]?.dur || ''}` : 'Персональная тренировка';
    return b.trial ? 'Пробное занятие: ' + t[0].toLowerCase() + t.slice(1) : t;
  };

  /* ---------- настоящий сервер ---------- */
  const live = !!(tg?.initData && D.api);
  async function post(path, body = {}) {
    let r;
    try {
      // text/plain: простой запрос без предварительной проверки CORS
      r = await fetch(D.api + '/api/' + path, { method: 'POST', body: JSON.stringify({ ...body, initData: tg.initData }) });
    } catch { throw new Error('Нет связи с сервером. Проверьте интернет и попробуйте ещё раз'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Сервер не ответил, попробуйте ещё раз');
    return j;
  }
  async function get(path) {
    const r = await fetch(D.api + '/api/' + path);
    if (!r.ok) throw new Error('Сервер не ответил');
    return r.json();
  }
  const real = {
    live: true,
    me: () => post('me'),
    book: (b) => post('book', b),
    cancel: (id) => post('cancel', { id }),
    buy: (plan, phone) => post('buy', { plan, phone }),
    review: (rating, text) => post('review', { rating, text }),
    admin: (action, args = {}) => post('admin', { action, ...args }),
    slots: () => get('slots'),
    reviews: () => get('reviews'),
  };

  /* ---------- демонстрация ---------- */
  const KEY = 'fc-demo-v1';
  const tgUser = tg?.initDataUnsafe?.user;
  function seed() {
    const t = T.today();
    // ближайшее групповое занятие для примера записи
    let next = null;
    for (let i = 1; i < 8 && !next; i++) {
      const d = T.add(t, i), s = D.schedule.find((x) => x.wd === T.wd(d));
      if (s) next = { date: d, time: s.time, item: s.cls };
    }
    const mk = (id, uid, o) => ({ id, uid, trainer: '', item: '', comment: '', trial: false, dur: 60, created: T.now(), ...o, start: T.ts(o.date, o.time) });
    const bookings = [
      mk(1, 1, { type: 'group', item: 'power', trainer: 'yakunina', date: T.add(t, -6), time: '18:00', status: 'done' }),
      mk(2, 1, { type: 'personal', trainer: 'lychkin', date: T.add(t, -3), time: '19:00', status: 'done' }),
      mk(3, 1, { type: 'group', item: next.item, trainer: CL[next.item].trainer, date: next.date, time: next.time, status: 'confirmed' }),
      mk(4, 2, { type: 'personal', trainer: 'semenova', date: T.add(t, 1), time: '10:00', status: 'new', trial: true, comment: 'Хочу попробовать, давно не занималась' }),
      mk(5, 3, { type: 'massage', item: 'm-back', dur: 40, date: T.add(t, 2), time: '16:00', status: 'new' }),
      mk(6, 4, { type: 'group', item: next.item, trainer: CL[next.item].trainer, date: next.date, time: next.time, status: 'confirmed' }),
    ];
    return {
      seq: 100,
      users: {
        1: { id: 1, name: [tgUser?.first_name, tgUser?.last_name].filter(Boolean).join(' ') || 'Гость', username: tgUser?.username || '', phone: '' },
        2: { id: 2, name: 'Анна (пример)', username: '', phone: '+7 900 000-00-01' },
        3: { id: 3, name: 'Игорь (пример)', username: '', phone: '+7 900 000-00-02' },
        4: { id: 4, name: 'Мария (пример)', username: '', phone: '+7 900 000-00-03' },
      },
      memberships: [
        { id: 1, uid: 1, plan: 'm1-gym-full', title: '1 месяц: Общий тренажёрный зал (07:00–23:00)', starts: T.add(t, -12), ends: T.add(t, 17), visits_total: null, visits_left: null },
        { id: 2, uid: 4, plan: 'g8', title: 'Абонементы в групповой зал: 8 посещений', starts: T.add(t, -5), ends: T.add(t, 24), visits_total: 8, visits_left: 6 },
      ],
      visits: { 1: 7, 4: 2 },
      bookings,
      reviews: [],
    };
  }
  let S;
  try { S = JSON.parse(localStorage.getItem(KEY)); } catch {}
  if (!S?.users) S = seed();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} };
  save();
  const wait = (v) => new Promise((ok) => setTimeout(() => ok(JSON.parse(JSON.stringify(v))), 250));
  const fail = (msg) => new Promise((_, no) => setTimeout(() => no(new Error(msg)), 250));
  const ME = 1;
  const isActive = (b) => b.status === 'new' || b.status === 'confirmed';
  const active = (uid) => S.memberships.filter((m) => m.uid === uid && m.ends >= T.today() && (m.visits_left == null || m.visits_left > 0))
    .sort((a, b) => b.ends.localeCompare(a.ends))[0] || null;
  const bj = (b, withUser) => ({ ...b, title: titleOf(b), trainerName: TR[b.trainer]?.name || '', user: withUser ? S.users[b.uid] : undefined });
  const overlap = (b, start, dur) => b.start < start + dur * 60 && start < b.start + b.dur * 60;
  const visit = (uid) => {
    const m = active(uid);
    S.visits[uid] = (S.visits[uid] || 0) + 1;
    if (m && m.visits_left != null && m.visits_left > 0) m.visits_left--;
  };
  const client = (uid) => ({
    client: S.users[uid], membership: active(uid), visits: S.visits[uid] || 0,
    memberships: S.memberships.filter((m) => m.uid === uid).reverse(),
    bookings: S.bookings.filter((b) => b.uid === uid).sort((a, b) => b.start - a.start).map((b) => bj(b)),
  });

  const demo = {
    live: false,
    me() {
      const mine = S.bookings.filter((b) => b.uid === ME);
      const last = S.memberships.filter((m) => m.uid === ME).sort((a, b) => b.ends.localeCompare(a.ends))[0] || null;
      return wait({
        user: S.users[ME], admin: true, membership: active(ME), lastMembership: last, visits: S.visits[ME] || 0,
        bookings: mine.sort((a, b) => b.start - a.start).map((b) => bj(b)),
        trialUsed: mine.some((b) => b.trial && ['new', 'confirmed', 'done'].includes(b.status)),
      });
    },
    book(r) {
      const start = T.ts(r.date, r.time), dur = r.type === 'massage' ? MS[r.item].min : 60;
      if (!r.phone || r.phone.replace(/\D/g, '').length < 6) return fail('Укажите номер телефона, чтобы администратор мог связаться с вами');
      if (start < T.now() + D.bookAheadMin * 60) return fail('Записаться можно не позже чем за час до начала');
      if (S.bookings.some((b) => b.uid === ME && isActive(b) && overlap(b, start, dur))) return fail('У вас уже есть запись на это время');
      const b = { id: ++S.seq, uid: ME, type: r.type, item: r.item || '', trainer: r.type === 'group' ? CL[r.item].trainer : r.trainer || '', date: r.date, time: r.time,
        start, dur, trial: !!r.trial, comment: r.comment || '', status: r.type === 'group' ? 'confirmed' : 'new', created: T.now() };
      S.bookings.push(b);
      S.users[ME].phone = r.phone;
      save();
      return wait({ booking: bj(b) });
    },
    cancel(id) {
      const b = S.bookings.find((x) => x.id === id && x.uid === ME);
      if (!b || !isActive(b)) return fail('Запись не найдена');
      b.status = 'cancelled'; save();
      return wait({ ok: true });
    },
    buy(plan, phone) {
      if (!phone || phone.replace(/\D/g, '').length < 6) return fail('Укажите номер телефона');
      S.users[ME].phone = phone; save();
      return wait({ ok: true });
    },
    review(rating, text) {
      if (!rating || text.trim().length < 10) return fail('Поставьте оценку и напишите хотя бы пару предложений');
      S.reviews.push({ id: ++S.seq, uid: ME, name: S.users[ME].name.split(' ')[0], rating, text: text.trim(), created: T.now(), status: 'new' });
      save();
      return wait({ ok: true });
    },
    admin(action, a = {}) {
      const now = T.now(), day0 = T.ts(T.today(), '00:00');
      if (action === 'overview') {
        return wait({
          pending: S.bookings.filter((b) => b.status === 'new' && b.start > now).sort((x, y) => x.start - y.start).map((b) => bj(b, true)),
          upcoming: S.bookings.filter((b) => isActive(b) && b.start >= day0 && b.start < day0 + 15 * 86400).sort((x, y) => x.start - y.start).map((b) => bj(b, true)),
          reviews: S.reviews.filter((r) => r.status === 'new'),
          clients: Object.keys(S.users).length,
        });
      }
      if (action === 'clients') {
        const q = (a.q || '').trim().toLowerCase();
        return wait({ clients: Object.values(S.users).filter((u) => `${u.name} ${u.username} ${u.phone}`.toLowerCase().includes(q)).map((u) => ({ ...u, membership: active(u.id) })) });
      }
      const uid = +a.userId;
      if (action === 'client') return wait(client(uid));
      if (action === 'booking') {
        const b = S.bookings.find((x) => x.id === +a.id);
        const st = { confirm: 'confirmed', decline: 'declined', cancel: 'cancelled', done: 'done', missed: 'missed' }[a.do];
        if (!b || !isActive(b)) return fail('Запись уже обработана');
        if (st === 'confirmed' || st === 'declined') { if (b.status !== 'new') return fail('Запись уже обработана'); }
        b.status = st;
        if (st === 'done') visit(b.uid);
        save();
        return wait({ booking: bj(b, true) });
      }
      if (action === 'membership') {
        const p = PLANS[a.plan], days = +a.days || p?.days || 30, starts = a.starts || T.today();
        const visits = a.visits != null && a.visits !== '' && +a.visits > 0 ? +a.visits : null;
        const title = (a.title || '').trim() || (p ? `${p.group}: ${p.title}${p.time ? ` (${p.time})` : ''}` : '');
        if (!title) return fail('Выберите абонемент');
        S.memberships.push({ id: ++S.seq, uid, plan: a.plan || '', title, starts, ends: T.add(starts, days - 1), visits_total: visits, visits_left: visits });
        save();
        return wait(client(uid));
      }
      if (action === 'mdelete') { S.memberships = S.memberships.filter((m) => m.id !== +a.id); save(); return wait(client(uid)); }
      if (action === 'visit') { visit(uid); save(); return wait(client(uid)); }
      if (action === 'review') {
        const r = S.reviews.find((x) => x.id === +a.id);
        if (r) r.status = a.do === 'ok' ? 'ok' : 'hidden';
        save();
        return wait({ ok: true });
      }
      return fail('Неизвестное действие');
    },
    slots() {
      const group = {}, busy = [];
      S.bookings.filter(isActive).forEach((b) => {
        if (b.type === 'group') { const k = `${b.date} ${b.time} ${b.item}`; group[k] = (group[k] || 0) + 1; }
        else busy.push([b.type, b.trainer, b.date, b.time, b.dur]);
      });
      return wait({ group, busy });
    },
    async reviews() {
      const own = S.reviews.filter((r) => r.status === 'ok');
      try {
        const r = D.api ? await get('reviews') : { reviews: [] };
        return { reviews: [...own, ...r.reviews] };
      } catch { return { reviews: own }; }
    },
    reset() { S = seed(); save(); },
  };

  window.API = live ? real : demo;
  window.API.titleOf = titleOf;
})();
