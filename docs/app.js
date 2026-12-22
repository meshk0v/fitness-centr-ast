(() => {
  const D = window.DATA, API = window.API, T = window.T, { TR, CL, MS, PLANS } = window.REF;
  const tg = window.Telegram?.WebApp;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (n, cls = '') => `<svg class="${cls}"><use href="#i-${n}"/></svg>`;
  const rub = (n) => n.toLocaleString('ru-RU').replace(/\s/g, '\u00a0') + '\u00a0₽';
  const haptic = (t = 'light') => { try { tg?.HapticFeedback?.impactOccurred(t); } catch {} };
  const notifyH = (t) => { try { tg?.HapticFeedback?.notificationOccurred(t); } catch {} };
  const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const WD = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
  const WDS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
  const dayNum = (s) => +s.slice(8, 10);
  const dateLong = (s) => `${dayNum(s)} ${MONTHS[+s.slice(5, 7) - 1]}, ${WD[T.wd(s)]}`;
  const dateShort = (s) => `${dayNum(s)} ${MONTHS[+s.slice(5, 7) - 1]}`;
  const relDay = (s) => { const d = T.diffDays(T.today(), s); return d === 0 ? 'Сегодня' : d === 1 ? 'Завтра' : d === -1 ? 'Вчера' : dateLong(s); };
  const plural = (n, a, b, c) => { const m = n % 10, h = n % 100; return m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 10 || h >= 20) ? b : c; };
  const term = (days) => (days === 1 ? 'один день' : days >= 365 ? '12 месяцев' : days === 90 ? '3 месяца' : days === 30 ? '1 месяц' : `${days} ${plural(days, 'день', 'дня', 'дней')}`);
  const ICON_OF = { lock: 'lock', dumbbell: 'dumbbell', people: 'people', cup: 'cup', hands: 'hands' };

  const st = {
    tab: 'home', me: null, meErr: '', slots: { group: {}, busy: [] }, reviews: null,
    day: T.today(), price: null,
    book: { type: '', trialKind: '', item: '', trainer: null, date: '', time: '', comment: '', replace: 0 },
    admin: { seg: 'pending', q: '', data: null, clients: null },
  };

  /* ---------- Telegram ---------- */
  try {
    tg?.ready(); tg?.expand();
    tg?.setHeaderColor?.('#0a0d0e'); tg?.setBackgroundColor?.('#0a0d0e'); tg?.setBottomBarColor?.('#0c1011');
    tg?.disableVerticalSwipes?.();
  } catch {}
  const openLink = (url) => {
    if (tg?.initData && url.startsWith('https://t.me/')) tg.openTelegramLink(url);
    else if (tg?.initData && url.startsWith('http')) tg.openLink(url);
    else window.open(url, '_blank', 'noopener');
  };
  if (!API.live) $('#demoBar').hidden = false;

  function toast(text, bad = false) {
    const t = $('#toast');
    t.textContent = text; t.className = 'toast' + (bad ? ' bad' : ''); t.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 3200);
    notifyH(bad ? 'error' : 'success');
  }
  const ask = (text) => new Promise((ok) => {
    if (tg?.showConfirm && tg.initData) { try { return tg.showConfirm(text, ok); } catch {} }
    ok(window.confirm(text));
  });

  /* ---------- статус «открыто» ---------- */
  const hoursOf = (date) => D.club.hours.find((h) => h.wd.includes(T.wd(date)));
  function openState() {
    const h = hoursOf(T.today()), m = T.nowMin(), el = $('#openState');
    const on = h && m >= T.min(h.from) && m < T.min(h.to);
    el.className = 'open-state' + (on ? ' on' : '');
    el.textContent = on ? `Открыто до ${h.to}` : `Закрыто${h && m < T.min(h.from) ? ', откроемся в ' + h.from : ''}`;
  }
  openState(); setInterval(openState, 60000);

  /* ---------- вкладки ---------- */
  function go(tab, opts = {}) {
    st.tab = tab;
    $$('.view').forEach((v) => (v.hidden = v.dataset.view !== tab));
    $$('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === (tab === 'admin' ? 'cabinet' : tab)));
    render(tab);
    if (!opts.keepScroll) window.scrollTo({ top: 0, behavior: 'instant' });
    syncBack();
  }
  $$('#tabs button').forEach((b) => b.addEventListener('click', () => { haptic(); go(b.dataset.tab); }));
  const render = (tab) => ({ home: renderHome, schedule: renderSchedule, book: renderBook, prices: renderPrices, cabinet: renderCabinet, admin: renderAdmin })[tab]();

  /* ---------- шторка ---------- */
  const wrap = $('#sheetWrap'), sheet = $('#sheet');
  function openSheet(html, mount) {
    clearTimeout(closeSheet.t); wrap.classList.remove('closing');
    sheet.innerHTML = html; wrap.hidden = false; sheet.scrollTop = 0;
    document.body.style.overflow = 'hidden';
    mount?.(sheet); syncBack();
  }
  function closeSheet() {
    if (wrap.hidden || wrap.classList.contains('closing')) return;
    wrap.classList.add('closing');
    document.body.style.overflow = '';
    closeSheet.t = setTimeout(() => { wrap.hidden = true; wrap.classList.remove('closing'); sheet.innerHTML = ''; syncBack(); }, 300);
  }
  wrap.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeSheet(); });
  const viewer = $('#viewer');
  viewer.addEventListener('click', () => { viewer.hidden = true; syncBack(); });
  function syncBack() {
    try { tg?.BackButton?.[!wrap.hidden || !viewer.hidden || st.tab === 'admin' ? 'show' : 'hide'](); } catch {}
  }
  tg?.BackButton?.onClick(() => {
    if (!viewer.hidden) { viewer.hidden = true; syncBack(); } else if (!wrap.hidden) closeSheet(); else if (st.tab === 'admin') go('cabinet');
  });

  /* ---------- данные ---------- */
  async function loadSlots() {
    try { st.slots = await API.slots(); } catch {}
    if (['schedule', 'book'].includes(st.tab) && wrap.hidden) render(st.tab);
  }
  async function loadMe() {
    try { st.me = await API.me(); st.meErr = ''; } catch (e) { st.meErr = e.message; }
    if (['cabinet', 'book'].includes(st.tab)) render(st.tab);
  }
  async function loadReviews() {
    try { st.reviews = (await API.reviews()).reviews; } catch { st.reviews = []; }
    const box = $('#reviewsBox'); if (box) box.innerHTML = reviewsHtml();
  }

  const groupLeft = (date, time, cls) => D.groupCapacity - (st.slots.group?.[`${date} ${time} ${cls}`] || 0);
  const canStart = (date, time) => T.ts(date, time) >= T.now() + D.bookAheadMin * 60;
  const isFree = (type, trainer, date, time, dur) => {
    const s = T.ts(date, time);
    return !(st.slots.busy || []).some(([t, tr, d, tm, du]) => t === type && (type === 'massage' || (trainer && tr === trainer)) &&
      d === date && T.ts(d, tm) < s + dur * 60 && s < T.ts(d, tm) + du * 60);
  };
  const cancelledOf = (date, time, cls) => (D.cancelled || []).find((c) => c.date === date && c.time === time && c.cls === cls);
  const classesOn = (date) => D.schedule.filter((s) => s.wd === T.wd(date)).sort((a, b) => a.time.localeCompare(b.time));
  const phoneSaved = () => st.me?.user?.phone || localStorage.getItem('fc-phone') || '';

  /* =========================================================
     ГЛАВНАЯ
     ========================================================= */
  const promoOn = () => T.today() >= D.promo.from && T.today() <= D.promo.to;
  function renderHome() {
    const p = D.promo, c = D.club;
    $('#home').innerHTML = `
      <div class="hero">
        <div class="kicker">${esc(c.address)} · ${esc(c.city)}</div>
        <h1>${esc(c.slogan)}</h1>
        <p>Закрытый женский зал, общий тренажёрный зал, групповые занятия и фитнес-бар.</p>
        <div class="btn-row">
          <button class="btn neon" data-go="book">Записаться</button>
          <button class="btn ghost" data-trial>Пробное занятие</button>
        </div>
      </div>
      <div class="facts">
        <div class="fact"><b>${D.trainers.length}</b><span>${plural(D.trainers.length, 'тренер', 'тренера', 'тренеров')}</span></div>
        <div class="fact"><b>3</b><span>зала для тренировок</span></div>
        <div class="fact"><b>${+c.hours[0].from.slice(0, 2)}–${+c.hours[0].to.slice(0, 2)}</b><span>часы работы в будни</span></div>
      </div>
      ${promoOn() ? `
      <div class="promo">
        <span class="tag">${icon('gift')}До ${dateShort(p.to)}</span>
        <h3>${esc(p.title)}</h3>
        <div class="from">от ${rub(Math.min(...p.items.map((i) => i.price)))}</div>
        <p>${esc(p.note)}</p>
        <button class="btn sm" data-price="promo" style="margin-top:12px">Смотреть цены</button>
      </div>` : ''}

      <section class="block">
        <h2>Что есть в клубе</h2>
        <div class="zones">${D.zones.map((z) => `
          <div class="zone"><div class="ic">${icon(ICON_OF[z.icon] || 'dumbbell')}</div>
            <div><h3>${esc(z.title)}</h3><p>${esc(z.text)}</p></div></div>`).join('')}
        </div>
      </section>

      <section class="block">
        <h2>Направления</h2>
        <div class="hscroll">${D.directions.map((d) => `
          <article class="dir"><img src="${d.img}" alt="" loading="lazy">
            <div><h3>${esc(d.title)}</h3><p>${esc(d.text)}</p>
            <button class="btn sm" data-dir="${d.id}">Записаться</button></div></article>`).join('')}
        </div>
      </section>

      <section class="block">
        <div class="head-row"><h2>Тренеры</h2><span class="muted small">нажмите, чтобы узнать больше</span></div>
        <div class="trainers">${D.trainers.map((t) => `
          <button class="tcard" data-trainer="${t.id}"><img src="${t.img}" alt="${esc(t.name)}" loading="lazy">
            <div class="tx"><b>${esc(t.name)}</b><span>Опыт с ${t.since} года</span></div></button>`).join('')}
        </div>
      </section>

      <section class="block">
        <h2>Фото</h2>
        <div class="gallery">${D.gallery.map((g, i) => `<button data-photo="${i}"><img src="${g.src}" alt="${esc(g.alt)}" loading="lazy"></button>`).join('')}</div>
      </section>

      <section class="block">
        <div class="head-row"><h2>Отзывы</h2><button class="link" data-review>Оставить отзыв</button></div>
        <div id="reviewsBox">${reviewsHtml()}</div>
      </section>

      <section class="block">
        <h2>Контакты</h2>
        <div class="contacts">
          <button class="crow" data-map>${icon('pin')}<div>${esc(c.address)}<small>${esc(c.city)}, открыть на карте</small></div>${icon('arrow', 'go')}</button>
          <a class="crow" href="tel:${c.phoneLink}">${icon('phone')}<div>${esc(c.phone)}<small>Позвонить администратору</small></div>${icon('arrow', 'go')}</a>
          <div class="crow">${icon('clock')}<div>${c.hours.map((h) => `${esc(h.days)}: ${h.from}–${h.to}`).join('<br>')}<small>${esc(c.groupHours)}</small></div></div>
          <button class="crow" data-link="${c.telegram}">${icon('tg')}<div>Канал в Telegram<small>новости и изменения в расписании</small></div>${icon('arrow', 'go')}</button>
          <button class="crow" data-link="${c.instagram}">${icon('insta')}<div>Instagram<small>@fitness_centr_ast</small></div>${icon('arrow', 'go')}</button>
        </div>
        <div class="map"><iframe loading="lazy" title="Карта" src="https://yandex.ru/map-widget/v1/?text=${encodeURIComponent(c.city + ', ' + c.address)}&z=16"></iframe></div>
      </section>
      <button class="link" data-tour style="display:block;margin:24px auto 0">Как пользоваться приложением</button>
      <p class="foot">${esc(c.full)} · ${esc(c.address)}</p>`;
  }
  function reviewsHtml() {
    if (st.reviews === null) return '<div class="loading">Загружаем отзывы</div>';
    if (!st.reviews.length) return `<div class="empty">Отзывов пока нет. Расскажите, как вам тренировки: отзыв появится здесь после проверки администратором.
      <button class="btn sm ghost" data-review style="margin:12px auto 0">Написать отзыв</button></div>`;
    return `<div class="reviews">${st.reviews.slice(0, 10).map((r) => `
      <div class="review"><div class="stars">${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</div>
        <p>${esc(r.text)}</p><div class="who">${esc(r.name)}${r.created ? ' · ' + dateShort(new Date(r.created * 1000).toISOString().slice(0, 10)) : ''}</div></div>`).join('')}</div>`;
  }

  function trainerSheet(id) {
    const t = TR[id], cls = D.classes.filter((c) => c.trainer === id);
    openSheet(`
      <div class="trainer-hero"><img src="${t.img}" alt=""><div><h2>${esc(t.name)}</h2><span class="chip">Опыт работы тренером с ${t.since} года</span></div></div>
      <h3 style="margin-bottom:10px">Специализация</h3>
      <div class="skills">${t.skills.map((s) => `<span>${esc(s)}</span>`).join('')}</div>
      ${cls.length ? `<div class="note">${icon('people')}<div>Ведёт групповое занятие «${cls.map((c) => esc(c.title)).join('», «')}». Время смотрите во вкладке «Расписание».</div></div>` : ''}
      <button class="btn neon" data-book-trainer="${id}">Записаться на персональную тренировку</button>
      ${cls.length ? `<button class="btn ghost" data-close data-go="schedule">Расписание групповых занятий</button>` : ''}
    `);
  }

  function reviewSheet() {
    let rating = 0;
    openSheet(`
      <h2>Ваш отзыв</h2>
      <p class="muted small">Отзыв появится в приложении после проверки администратором.</p>
      <div class="rate" style="margin-top:14px">${[1, 2, 3, 4, 5].map((n) => `<button data-r="${n}" aria-label="${n}">${icon('star')}</button>`).join('')}</div>
      <label class="field"><span>Что понравилось, что улучшить</span><textarea id="rvText" maxlength="800" placeholder="Например: удобный зал, внимательные тренеры"></textarea></label>
      <div class="err" id="rvErr" hidden></div>
      <button class="btn neon" id="rvSend">Отправить отзыв</button>`, (el) => {
      $$('[data-r]', el).forEach((b) => b.addEventListener('click', () => {
        rating = +b.dataset.r; haptic();
        $$('[data-r]', el).forEach((x) => x.classList.toggle('on', +x.dataset.r <= rating));
      }));
      $('#rvSend', el).addEventListener('click', async (e) => {
        e.target.disabled = true;
        try {
          await API.review(rating, $('#rvText', el).value);
          closeSheet(); toast('Спасибо! Отзыв отправлен администратору');
        } catch (err) { $('#rvErr', el).textContent = err.message; $('#rvErr', el).hidden = false; e.target.disabled = false; }
      });
    });
  }

  /* =========================================================
     РАСПИСАНИЕ
     ========================================================= */
  function daysStrip(selected, attr, filter = () => true) {
    const out = [];
    for (let i = 0; i < D.bookDays; i++) {
      const d = T.add(T.today(), i);
      if (!filter(d)) continue;
      out.push(`<button class="day${d === selected ? ' on' : ''}${classesOn(d).length ? ' has' : ''}" data-${attr}="${d}">
        <small>${i === 0 ? 'сег' : i === 1 ? 'завт' : WDS[T.wd(d)]}</small><b>${dayNum(d)}</b><i></i></button>`);
    }
    return `<div class="days">${out.join('')}</div>`;
  }
  function classCard(s, date, mine) {
    const c = CL[s.cls], tr = TR[c.trainer], left = groupLeft(date, s.time, s.cls), open = canStart(date, s.time);
    const already = mine.some((b) => b.type === 'group' && b.item === s.cls && b.date === date && b.time === s.time && ['new', 'confirmed'].includes(b.status));
    let action;
    const off = cancelledOf(date, s.time, s.cls);
    if (off) action = `<span class="chip bad">Занятие отменено${off.why ? ': ' + esc(off.why) : ''}</span>`;
    else if (already) action = `<span class="chip ok">${icon('check')}Вы записаны</span>`;
    else if (!open) action = `<span class="chip dim">Запись закрыта</span>`;
    else if (left <= 0) action = `<span class="chip bad">Мест нет</span>`;
    else action = `<button class="btn sm" data-gbook="${date}|${s.time}|${s.cls}">Записаться</button>`;
    return `<div class="cls"><div class="time">${s.time}</div><div class="body">
      <h3>${esc(c.title)}${c.sub ? ` <span class="muted" style="font-weight:600">(${esc(c.sub)})</span>` : ''}</h3>
      <p>${esc(tr?.name || '')} · ${c.min} минут</p>
      <div class="meta">${open && !already && !off ? `<span class="places${left <= 0 ? ' none' : left <= 3 ? ' few' : ''}">${left > 0 ? `Свободно мест: ${left}` : 'Все места заняты'}</span>` : '<span></span>'}${action}</div>
    </div></div>`;
  }
  function renderSchedule() {
    const list = classesOn(st.day), mine = st.me?.bookings || [];
    $('#schedule').innerHTML = `
      <h2>Расписание</h2>
      <p class="muted small" style="margin:-8px 0 14px">Групповой зал. Выберите день и нажмите «Записаться».</p>
      ${daysStrip(st.day, 'sday')}
      <h3 style="margin-bottom:10px">${relDay(st.day)}</h3>
      ${list.length ? list.map((s) => classCard(s, st.day, mine)).join('') : '<div class="free-day">В этот день групповых занятий нет.<br>Тренажёрный зал работает как обычно.</div>'}
      <div class="note">${icon('clock')}<div>Записывайтесь минимум за 1 час до тренировки. ${esc(D.club.groupHours)}.</div></div>
      <div class="note">${icon('bell')}<div>Напомним о занятии в Telegram за сутки и за 2 часа. Если планы изменятся, отмените запись во вкладке «Кабинет».</div></div>
      <section class="block"><h2>Неделя целиком</h2>
      <div class="pgroup">${[1, 2, 3, 4, 5, 6, 0].map((wd) => {
        const items = D.schedule.filter((s) => s.wd === wd).sort((a, b) => a.time.localeCompare(b.time));
        return `<div class="prow"><div class="n"><b style="text-transform:capitalize">${WD[wd]}</b>
          <small>${items.length ? items.map((s) => `${s.time} ${esc(CL[s.cls].title.toLowerCase())}`).join(' · ') : 'нет групповых занятий'}</small></div></div>`;
      }).join('')}</div></section>`;
  }

  /* =========================================================
     ЗАПИСЬ
     ========================================================= */
  const kindOf = (b) => (b.type === 'trial' ? b.trialKind : b.type);
  function resetBook(extra = {}) {
    st.book = { type: '', trialKind: '', item: '', trainer: null, date: '', time: '', comment: '', replace: 0, ...extra };
  }
  function timesFor(kind, b) {
    const h = hoursOf(b.date); if (!h) return [];
    const dur = kind === 'massage' ? MS[b.item]?.min || 60 : 60, out = [];
    for (let m = T.min(h.from); m + dur <= T.min(h.to); m += 60) {
      const t = T.hhmm(m);
      out.push({ t, ok: canStart(b.date, t) && isFree(kind, b.trainer, b.date, t, dur) });
    }
    return out;
  }
  function bookReady(b) {
    const k = kindOf(b);
    if (!k) return false;
    if (k === 'group') return !!(b.item && b.date && b.time);
    if (k === 'personal') return b.trainer !== null && !!(b.date && b.time);
    if (k === 'massage') return !!(b.item && b.date && b.time);
    return false;
  }
  function renderBook() {
    const b = st.book, k = kindOf(b), trialUsed = st.me?.trialUsed;
    let n = 1;
    const step = (title, body) => `<div class="step"><h3><i>${n++}</i>${title}</h3>${body}</div>`;
    const choice = (id, ic, title, sub, dis) => `<button class="choice${b.type === id ? ' on' : ''}" data-btype="${id}"${dis ? ' disabled style="opacity:.45"' : ''}>${icon(ic)}<b>${title}</b><span>${sub}</span></button>`;
    let html = step('Что хотите', `<div class="choices">
      ${choice('group', 'people', 'Групповое занятие', 'по расписанию группового зала')}
      ${choice('personal', 'dumbbell', 'Персональная тренировка', 'с тренером в удобное время')}
      ${choice('trial', 'gift', 'Пробное занятие', trialUsed ? 'вы уже записывались' : 'первое знакомство с клубом', trialUsed)}
      ${choice('massage', 'hands', 'Массаж', 'от 20 минут до 1,5 часа')}
    </div>`);
    if (b.replace) html = `<div class="note" style="margin:0 0 16px">${icon('cal')}<div>Перенос записи: выберите новое время. Старая запись отменится, когда вы запишетесь на новое.</div></div>` + html;
    if (b.type === 'trial') {
      html += step('Формат пробного занятия', `<div class="list">
        <button class="opt${b.trialKind === 'personal' ? ' on' : ''}" data-tkind="personal"><span class="ph">${icon('dumbbell')}</span><div><b>В тренажёрном зале с тренером</b><small>тренер покажет зал и составит план</small></div></button>
        <button class="opt${b.trialKind === 'group' ? ' on' : ''}" data-tkind="group"><span class="ph">${icon('people')}</span><div><b>Групповое занятие</b><small>йога-стретчинг, силовая, здоровая спина</small></div></button>
      </div>`);
    }
    if (k === 'group') {
      const date = b.date || nextClassDay();
      b.date = date;
      html += step('День', daysStrip(date, 'bday', (d) => classesOn(d).length));
      html += step('Занятие', classesOn(date).map((s) => {
        const c = CL[s.cls], left = groupLeft(date, s.time, s.cls), off = cancelledOf(date, s.time, s.cls), ok = canStart(date, s.time) && left > 0 && !off;
        return `<button class="opt${b.item === s.cls && b.time === s.time ? ' on' : ''}" data-gcls="${s.cls}|${s.time}"${ok ? '' : ' disabled'}>
          <span class="ph" style="font-weight:800;font-size:13px">${s.time}</span><div><b>${esc(c.title)}</b><small>${esc(TR[c.trainer]?.name || '')}</small></div>
          <span class="r small ${left <= 3 ? 'muted' : ''}">${off ? 'отменено' : !canStart(date, s.time) ? 'закрыто' : left > 0 ? `мест: ${left}` : 'нет мест'}</span></button>`;
      }).join('') || '<div class="free-day">В этот день занятий нет</div>');
    }
    if (k === 'personal') {
      const list = [...D.trainers].sort((a, c) => (a.kind === 'personal' ? 0 : 1) - (c.kind === 'personal' ? 0 : 1));
      const anyBtn = `<button class="opt${b.trainer === '' ? ' on' : ''}" data-tr=""><span class="ph">${icon('people')}</span><div><b>Любой свободный тренер</b><small>администратор подберёт тренера</small></div></button>`;
      const trBtn = (t) => `<button class="opt${b.trainer === t.id ? ' on' : ''}" data-tr="${t.id}"><img src="${t.img}" alt=""><div><b>${esc(t.name)}</b><small>${esc(t.skills.slice(0, 3).join(', '))}</small></div></button>`;
      // после выбора показываем только выбранного тренера, чтобы не листать длинный список
      html += step('Тренер', b.trainer !== null
        ? `<div class="list">${b.trainer === '' ? anyBtn : trBtn(TR[b.trainer])}</div><button class="change" data-trchange>Выбрать другого тренера</button>`
        : `<div class="list">${anyBtn}${list.map(trBtn).join('')}</div>`);
    }
    if (k === 'massage') {
      html += step('Процедура', `<div class="list">${D.massage.map((m) => `
        <button class="opt${b.item === m.id ? ' on' : ''}" data-ms="${m.id}"><span class="ph">${icon('hands')}</span><div><b>${esc(m.title)}</b><small>${esc(m.dur)}</small></div><span class="r">${rub(m.price)}</span></button>`).join('')}</div>`);
    }
    if ((k === 'personal' && b.trainer !== null) || (k === 'massage' && b.item)) {
      if (!b.date) {
        // первый день, где ещё есть свободное время (вечером сегодня записаться уже нельзя)
        for (let i = 0; i < D.bookDays && !b.date; i++) {
          const d = T.add(T.today(), i);
          if (timesFor(k, { ...b, date: d }).some((x) => x.ok)) b.date = d;
        }
        b.date = b.date || T.today();
      }
      const times = timesFor(k, b);
      html += step('День', daysStrip(b.date, 'bday'));
      html += step('Время', times.some((x) => x.ok)
        ? `<div class="slots">${times.map((x) => `<button class="slot${b.time === x.t ? ' on' : ''}" data-time="${x.t}"${x.ok ? '' : ' disabled'}>${x.t}</button>`).join('')}</div>`
        : '<div class="free-day">На этот день свободного времени нет, выберите другой день</div>');
    }
    html += `<div class="sticky"><button class="btn neon" id="bNext"${bookReady(b) ? '' : ' disabled'}>Продолжить</button></div>`;
    $('#book').innerHTML = `<h2>Запись</h2><div class="steps">${html}</div>`;
    if (!k) $('#book .sticky').hidden = true;
  }
  function nextClassDay() {
    for (let i = 0; i < D.bookDays; i++) {
      const d = T.add(T.today(), i);
      if (classesOn(d).some((s) => canStart(d, s.time) && !cancelledOf(d, s.time, s.cls))) return d;
    }
    return T.today();
  }
  function bookSummary(b) {
    const k = kindOf(b), rows = [];
    const type = { group: 'Групповое занятие', personal: 'Персональная тренировка', massage: 'Массаж' }[k];
    rows.push(['Запись', (b.type === 'trial' ? 'Пробное занятие, ' + type.toLowerCase() : type)]);
    if (k === 'group') rows.push(['Занятие', CL[b.item].title], ['Тренер', TR[CL[b.item].trainer]?.name || '']);
    if (k === 'personal') rows.push(['Тренер', b.trainer ? TR[b.trainer].name : 'любой свободный']);
    if (k === 'massage') rows.push(['Процедура', `${MS[b.item].title}, ${MS[b.item].dur}`], ['Стоимость', rub(MS[b.item].price)]);
    rows.push(['Когда', `${dateLong(b.date)}, ${b.time}`]);
    return `<div class="summary">${rows.map(([a, v]) => `<div><span>${a}</span><span>${esc(v)}</span></div>`).join('')}</div>`;
  }
  function confirmSheet() {
    const b = st.book, k = kindOf(b);
    openSheet(`
      <h2>Проверьте запись</h2>
      ${bookSummary(b)}
      <label class="field"><span>Телефон для связи</span><input id="cPhone" type="tel" inputmode="tel" autocomplete="tel" placeholder="+7 900 000-00-00" value="${esc(phoneSaved())}"></label>
      <label class="field"><span>Комментарий, если нужно</span><textarea id="cComment" maxlength="300" placeholder="${k === 'group' ? 'Например: первый раз на групповом занятии' : 'Например: цель, ограничения по здоровью'}">${esc(b.comment)}</textarea></label>
      <div class="err" id="cErr" hidden></div>
      <button class="btn neon" id="cSend">${k === 'group' ? 'Записаться' : 'Отправить заявку'}</button>
      <p class="muted small center" style="margin-top:10px">${k === 'group' ? 'Место закрепится за вами сразу.' : 'Администратор проверит время и подтвердит запись, ответ придёт в чат с ботом.'}</p>`, (el) => {
      $('#cSend', el).addEventListener('click', async (e) => {
        const phone = $('#cPhone', el).value.trim(), comment = $('#cComment', el).value.trim();
        const err = $('#cErr', el);
        if (phone.replace(/\D/g, '').length < 6) { err.textContent = 'Укажите номер телефона'; err.hidden = false; return; }
        e.target.disabled = true; err.hidden = true;
        try { localStorage.setItem('fc-phone', phone); } catch {}
        try {
          const res = await API.book({ type: k, item: b.item, trainer: b.trainer || '', date: b.date, time: b.time, trial: b.type === 'trial', comment, phone });
          if (b.replace) { try { await API.cancel(b.replace); } catch {} }
          notifyH('success');
          successSheet(res.booking);
          resetBook(); loadMe(); loadSlots();
        } catch (x) { err.textContent = x.message; err.hidden = false; e.target.disabled = false; notifyH('error'); }
      });
    });
  }
  function successSheet(bk) {
    const ok = bk.status === 'confirmed';
    openSheet(`
      <div class="ok-ico">${icon('check')}</div>
      <h2 class="center">${ok ? 'Вы записаны!' : 'Заявка отправлена'}</h2>
      <p class="center muted">${esc(bk.title)}<br>${dateLong(bk.date)}, ${bk.time}</p>
      <div class="note">${icon('bell')}<div>${ok ? 'Напомним о занятии в Telegram за сутки и за 2 часа.' : 'Администратор подтвердит запись, сообщение придёт в чат с ботом. После подтверждения пришлём напоминания.'}</div></div>
      <button class="btn neon" data-close data-go="cabinet">Мои записи</button>
      <button class="btn ghost" data-close>Готово</button>`);
  }
  function startBook(preset) {
    resetBook(preset);
    go('book');
  }

  /* =========================================================
     ЦЕНЫ
     ========================================================= */
  function renderPrices() {
    const segs = [...(promoOn() ? [{ id: 'promo', title: 'Акция' }] : []), ...D.prices.map((s) => ({ id: s.id, title: s.title })), { id: 'massage', title: 'Массаж' }];
    if (!segs.some((s) => s.id === st.price)) st.price = segs[0].id;
    let body;
    const row = (it) => `<button class="prow" data-plan="${it.id}"><div class="n"><b>${esc(it.title)}</b>
      <small>${[it.time, it.sub, it.visits && !it.title.includes('посещ') ? `${it.visits} ${plural(it.visits, 'посещение', 'посещения', 'посещений')}` : '', it.days > 1 ? term(it.days) : ''].filter(Boolean).map(esc).join(' · ')}</small></div>
      <div class="p">${it.from ? '<small>от</small>' : ''}${rub(it.price)}</div>${icon('arrow')}</button>`;
    if (st.price === 'promo') {
      const p = D.promo;
      body = `<div class="promo" style="margin:0 0 16px"><span class="tag">${icon('gift')}С ${dateShort(p.from)} по ${dateShort(p.to)}</span><h3>${esc(p.title)}</h3><p>${esc(p.note)}</p></div>
        <div class="pgroup"><h3>Годовые абонементы</h3>${p.items.map(row).join('')}</div>`;
    } else if (st.price === 'massage') {
      body = `<div class="pgroup"><h3>Массаж</h3><p>Запись онлайн или по номеру ${esc(D.club.phone)}</p>${D.massage.map((m) => `
        <button class="prow" data-massage="${m.id}"><div class="n"><b>${esc(m.title)}</b><small>${esc(m.dur)}</small></div><div class="p">${rub(m.price)}</div>${icon('arrow')}</button>`).join('')}</div>`;
    } else {
      const sec = D.prices.find((s) => s.id === st.price);
      body = sec.groups.map((g) => `<div class="pgroup"><h3>${esc(g.title)}</h3>${g.note ? `<p>${esc(g.note)}</p>` : ''}${g.items.map(row).join('')}</div>`).join('');
    }
    $('#prices').innerHTML = `<h2>Цены</h2>
      <div class="seg">${segs.map((s) => `<button class="${s.id === st.price ? 'on' : ''}" data-pseg="${s.id}">${esc(s.title)}</button>`).join('')}</div>
      ${body}
      <div class="note">${icon('phone')}<div>Нажмите на абонемент, чтобы оставить заявку. Администратор свяжется с вами и расскажет об оплате. Вопросы по телефону <a href="tel:${D.club.phoneLink}">${esc(D.club.phone)}</a>.</div></div>`;
  }
  function planSheet(id) {
    const p = PLANS[id];
    openSheet(`
      <span class="chip">${esc(p.group)}</span>
      <h2 style="margin-top:10px">${esc(p.title)}</h2>
      <div class="summary">
        ${p.time ? `<div><span>Время посещения</span><span>${esc(p.time)}</span></div>` : ''}
        ${p.sub ? `<div><span>Формат</span><span>${esc(p.sub)}</span></div>` : ''}
        ${p.visits ? `<div><span>Посещений</span><span>${p.visits}</span></div>` : ''}
        <div><span>Срок действия</span><span>${term(p.days)}</span></div>
        <div><span>Цена</span><span>${p.from ? 'от ' : ''}${rub(p.price)}</span></div>
      </div>
      <label class="field"><span>Телефон для связи</span><input id="pPhone" type="tel" inputmode="tel" placeholder="+7 900 000-00-00" value="${esc(phoneSaved())}"></label>
      <div class="err" id="pErr" hidden></div>
      <button class="btn neon" id="pSend">Хочу этот абонемент</button>
      <p class="muted small center" style="margin-top:10px">Администратор свяжется с вами, чтобы договориться об оплате. После оплаты абонемент появится в вашем кабинете.</p>`, (el) => {
      $('#pSend', el).addEventListener('click', async (e) => {
        const phone = $('#pPhone', el).value.trim();
        e.target.disabled = true;
        try {
          localStorage.setItem('fc-phone', phone);
          await API.buy(id, phone);
          closeSheet(); toast('Заявка отправлена, администратор свяжется с вами');
        } catch (x) { $('#pErr', el).textContent = x.message; $('#pErr', el).hidden = false; e.target.disabled = false; }
      });
    });
  }

  /* =========================================================
     КАБИНЕТ
     ========================================================= */
  const STATUS = { new: ['ждёт подтверждения', 'warn'], confirmed: ['подтверждена', 'ok'], declined: ['отклонена', 'bad'], cancelled: ['отменена', 'dim'], done: ['состоялась', 'ok'], missed: ['пропущена', 'bad'] };
  const isUpcoming = (b) => ['new', 'confirmed'].includes(b.status) && b.start > T.now();
  function bookingCard(b, actions = true) {
    const [label, cls] = isUpcoming(b) || !['new', 'confirmed'].includes(b.status) ? STATUS[b.status] : ['прошла', 'dim'];
    return `<div class="bk${isUpcoming(b) ? '' : ' past'}"><div class="top-row"><h3>${esc(b.title)}</h3><span class="chip ${cls}">${label}</span></div>
      <div class="when">${icon('cal')}${relDay(b.date)}, ${b.time}</div>
      ${b.trainerName ? `<div class="sub">Тренер: ${esc(b.trainerName)}</div>` : b.type === 'personal' ? '<div class="sub">Тренер: любой свободный</div>' : ''}
      ${actions && isUpcoming(b) ? `<div class="btn-row"><button class="btn sm ghost" data-move="${b.id}">Перенести</button><button class="btn sm danger" data-cancel="${b.id}">Отменить</button></div>` : ''}
    </div>`;
  }
  function membershipCard(m, last) {
    if (!m) {
      return `<div class="card"><div class="lbl">Абонемент</div>
        <h3>${last ? 'Абонемент закончился' : 'Абонемента пока нет'}</h3>
        <p class="small" style="color:#bcd0cf">${last ? `«${esc(last.title)}» действовал до ${dateShort(last.ends)}.` : 'Выберите абонемент, администратор свяжется с вами для оплаты. После этого он появится здесь.'}</p>
        <button class="btn neon" data-go="prices">${last ? 'Продлить абонемент' : 'Выбрать абонемент'}</button></div>`;
    }
    const total = Math.max(1, T.diffDays(m.starts, m.ends) + 1), left = Math.max(0, T.diffDays(T.today(), m.ends) + 1);
    const notStarted = m.starts > T.today();
    return `<div class="card"><div class="lbl">Мой абонемент</div><h3>${esc(m.title)}</h3>
      <div class="meter"><div class="row"><span>${notStarted ? `Начнёт действовать ${dateShort(m.starts)}` : `Действует до ${dateShort(m.ends)}`}</span><b>${left} ${plural(left, 'день', 'дня', 'дней')}</b></div>
        <div class="bar${left <= 3 ? ' warn' : ''}"><i style="width:${Math.min(100, (left / total) * 100)}%"></i></div></div>
      ${m.visits_total ? `<div class="meter"><div class="row"><span>Осталось посещений</span><b>${m.visits_left} из ${m.visits_total}</b></div>
        <div class="bar${m.visits_left <= 1 ? ' warn' : ''}"><i style="width:${(m.visits_left / m.visits_total) * 100}%"></i></div></div>`
        : '<div class="meter"><div class="row"><span>Посещения</span><b>без ограничений</b></div></div>'}
      ${left <= 5 || (m.visits_total && m.visits_left <= 2) ? '<button class="btn neon" data-go="prices">Продлить абонемент</button>' : ''}
    </div>`;
  }
  function renderCabinet() {
    const el = $('#cabinet'), me = st.me;
    if (!me) {
      el.innerHTML = st.meErr ? `<div class="empty" style="margin-top:20px">${esc(st.meErr)}<button class="btn sm" id="meRetry" style="margin:14px auto 0">Попробовать ещё раз</button></div>`
        : '<div class="loading">Загружаем кабинет</div>';
      $('#meRetry')?.addEventListener('click', () => { st.meErr = ''; renderCabinet(); loadMe(); });
      return;
    }
    const tu = tg?.initDataUnsafe?.user, up = me.bookings.filter(isUpcoming).sort((a, b) => a.start - b.start);
    const past = me.bookings.filter((b) => !isUpcoming(b)).slice(0, 20);
    el.innerHTML = `
      <div class="me"><div class="ava">${tu?.photo_url ? `<img src="${esc(tu.photo_url)}" alt="">` : esc((me.user.name || '?')[0])}</div>
        <div><h2>${esc(me.user.name)}</h2><span class="muted small">${me.user.phone ? esc(me.user.phone) + ' · ' : ''}посещений: ${me.visits}</span></div></div>
      ${membershipCard(me.membership, me.lastMembership)}
      ${!me.trialUsed && !me.membership ? `<button class="btn ghost" data-trial style="margin-top:10px">${icon('gift')}Записаться на пробное занятие</button>` : ''}
      <section class="block"><div class="head-row"><h2>Мои записи</h2><button class="link" data-go="book">+ Записаться</button></div>
        ${up.length ? up.map((b) => bookingCard(b)).join('') : `<div class="empty">Нет предстоящих записей<button class="btn sm" data-go="book" style="margin:12px auto 0">Записаться на тренировку</button></div>`}
        <div class="note">${icon('bell')}<div>Подтверждения и напоминания приходят в чат с ботом: за сутки и за 2 часа до занятия.</div></div>
      </section>
      ${past.length ? `<section class="block"><h2>История</h2>${past.map((b) => bookingCard(b, false)).join('')}</section>` : ''}
      ${me.admin ? `<button class="admin-entry" data-go="admin">${icon('shield')}<div><b>Панель администратора</b><small class="muted" style="display:block;font-size:12px">${API.live ? 'заявки, клиенты, абонементы' : 'в демонстрации открыта всем'}</small></div>${icon('arrow', 'go')}</button>` : ''}
      ${!API.live ? '<button class="link" id="demoReset" style="display:block;margin:20px auto 0">Сбросить демонстрацию</button>' : ''}`;
    $('#demoReset')?.addEventListener('click', () => { API.reset(); st.me = null; renderCabinet(); loadMe(); loadSlots(); toast('Демонстрация сброшена'); });
  }
  async function cancelBooking(id) {
    if (!(await ask('Отменить эту запись?'))) return;
    try { await API.cancel(id); toast('Запись отменена'); await loadMe(); loadSlots(); } catch (e) { toast(e.message, true); }
  }
  function moveBooking(id) {
    const b = st.me.bookings.find((x) => x.id === id);
    const preset = { replace: id, date: b.date };
    if (b.trial) Object.assign(preset, { type: 'trial', trialKind: b.type });
    else preset.type = b.type;
    if (b.type === 'group') Object.assign(preset, { item: '', time: '' });
    if (b.type === 'personal') preset.trainer = b.trainer || '';
    if (b.type === 'massage') preset.item = b.item;
    startBook(preset);
  }

  /* =========================================================
     АДМИНИСТРАТОР
     ========================================================= */
  async function adminLoad() {
    try { st.admin.data = await API.admin('overview'); } catch (e) { toast(e.message, true); }
    if (st.tab === 'admin') renderAdmin();
  }
  async function adminClients() {
    try { st.admin.clients = (await API.admin('clients', { q: st.admin.q })).clients; } catch (e) { toast(e.message, true); }
    const box = $('#clientsBox'); if (box) box.innerHTML = clientsHtml();
  }
  const clientsHtml = () => !st.admin.clients ? '<div class="loading"></div>' : st.admin.clients.length ? st.admin.clients.map((c) => `
    <button class="client" data-client="${c.id}"><span class="ava">${esc((c.name || '?')[0])}</span><div><b>${esc(c.name)}</b>
      <small>${[c.phone, c.username ? '@' + c.username : '', c.membership ? 'абонемент до ' + dateShort(c.membership.ends) : 'без абонемента'].filter(Boolean).map(esc).join(' · ')}</small></div>${icon('arrow', 'go')}</button>`).join('')
    : '<div class="empty">Никого не нашли</div>';
  function adminBooking(b) {
    const u = b.user || {}, past = b.start <= T.now();
    return `<div class="bk"><div class="top-row"><h3>${esc(b.title)}</h3><span class="chip ${STATUS[b.status][1]}">${STATUS[b.status][0]}</span></div>
      <div class="when">${icon('cal')}${relDay(b.date)}, ${b.time}</div>
      ${b.trainerName ? `<div class="sub">Тренер: ${esc(b.trainerName)}</div>` : b.type === 'personal' ? '<div class="sub">Тренер: любой свободный</div>' : ''}
      <div class="sub">Клиент: <button class="link" data-client="${u.id}">${esc(u.name)}</button>${u.phone ? ` · <a href="tel:${esc(u.phone.replace(/[^\d+]/g, ''))}">${esc(u.phone)}</a>` : ''}</div>
      ${b.comment ? `<div class="sub">«${esc(b.comment)}»</div>` : ''}
      <div class="btn-row">${b.status === 'new' ? `<button class="btn sm" data-ab="confirm|${b.id}">Подтвердить</button><button class="btn sm danger" data-ab="decline|${b.id}">Отклонить</button>`
        : past || T.diffDays(T.today(), b.date) === 0 ? `<button class="btn sm" data-ab="done|${b.id}">Пришёл</button><button class="btn sm ghost" data-ab="missed|${b.id}">Не пришёл</button>`
          : `<button class="btn sm danger" data-ab="cancel|${b.id}">Отменить запись</button>`}</div></div>`;
  }
  function renderAdmin() {
    const a = st.admin, d = a.data, el = $('#admin');
    const segs = [['pending', `Заявки${d?.pending.length ? ' · ' + d.pending.length : ''}`], ['upcoming', 'Ближайшие'], ['clients', 'Клиенты'], ['reviews', `Отзывы${d?.reviews.length ? ' · ' + d.reviews.length : ''}`]];
    let body = '<div class="loading"></div>';
    if (a.seg === 'clients') {
      body = `<label class="field" style="margin:0 0 12px"><input id="cq" placeholder="Имя, телефон или ник" value="${esc(a.q)}"></label><div id="clientsBox">${clientsHtml()}</div>`;
    } else if (d && a.seg === 'pending') {
      body = d.pending.length ? d.pending.map(adminBooking).join('') : '<div class="empty">Новых заявок нет. Заявки на персональные тренировки, массаж и пробные занятия появятся здесь и придут в чат с ботом.</div>';
    } else if (d && a.seg === 'upcoming') {
      let last = '';
      body = d.upcoming.length ? d.upcoming.map((b) => { const h = b.date !== last ? `<h3 style="margin:16px 0 8px">${relDay(b.date)}</h3>` : ''; last = b.date; return h + adminBooking(b); }).join('') : '<div class="empty">На ближайшие две недели записей нет</div>';
    } else if (d && a.seg === 'reviews') {
      body = d.reviews.length ? d.reviews.map((r) => `<div class="review"><div class="stars">${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</div><p>${esc(r.text)}</p><div class="who">${esc(r.name)}</div>
        <div class="btn-row" style="margin-top:10px"><button class="btn sm" data-rv="ok|${r.id}">Опубликовать</button><button class="btn sm ghost" data-rv="no|${r.id}">Не показывать</button></div></div>`).join('')
        : '<div class="empty">Новых отзывов нет</div>';
    }
    el.innerHTML = `<h2>Администратор</h2>
      ${d ? `<div class="stat-row"><div class="fact"><b>${d.pending.length}</b><span>новых заявок</span></div><div class="fact"><b>${d.upcoming.filter((b) => b.date === T.today()).length}</b><span>записей сегодня</span></div><div class="fact"><b>${d.clients}</b><span>клиентов в боте</span></div></div>` : ''}
      <div class="seg">${segs.map(([id, t]) => `<button class="${a.seg === id ? 'on' : ''}" data-aseg="${id}">${t}</button>`).join('')}</div>${body}`;
    const q = $('#cq');
    if (q) q.addEventListener('input', () => { a.q = q.value; clearTimeout(q.t); q.t = setTimeout(adminClients, 300); });
  }
  async function clientSheet(uid) {
    openSheet('<div class="loading">Загружаем клиента</div>');
    let c;
    try { c = await API.admin('client', { userId: uid }); } catch (e) { closeSheet(); return toast(e.message, true); }
    showClient(c);
  }
  function showClient(c) {
    const u = c.client, m = c.membership;
    openSheet(`
      <div class="me"><div class="ava">${esc((u.name || '?')[0])}</div><div><h2>${esc(u.name)}</h2>
        <span class="muted small">${[u.phone ? `<a href="tel:${esc(u.phone.replace(/[^\d+]/g, ''))}">${esc(u.phone)}</a>` : 'телефон не указан', u.username ? `<a href="#" data-link="https://t.me/${esc(u.username)}">@${esc(u.username)}</a>` : ''].filter(Boolean).join(' · ')}</span></div></div>
      ${membershipCard(m, null).replace(/<button class="btn neon" data-go="prices">.*?<\/button>/, '')}
      <div class="btn-row" style="margin-top:12px"><button class="btn sm" id="aVisit">Отметить посещение</button><button class="btn sm ghost" id="aGive">Выдать абонемент</button></div>
      <p class="muted small" style="margin-top:8px">Всего посещений: ${c.visits}. «Отметить посещение» спишет одно посещение с абонемента, если в нём есть лимит.</p>
      <div id="giveBox"></div>
      ${c.memberships.length ? `<h3 style="margin:20px 0 8px">Абонементы</h3>${c.memberships.map((x) => `<div class="prow" style="padding:10px 0"><div class="n"><b>${esc(x.title)}</b>
        <small>${dateShort(x.starts)} – ${dateShort(x.ends)}${x.visits_total ? ` · осталось ${x.visits_left} из ${x.visits_total}` : ''}</small></div><button class="btn sm danger" data-mdel="${x.id}">Удалить</button></div>`).join('')}` : ''}
      ${c.bookings.length ? `<h3 style="margin:20px 0 8px">Записи</h3>${c.bookings.slice(0, 15).map((b) => bookingCard(b, false)).join('')}` : ''}`, (el) => {
      $('#aVisit', el).addEventListener('click', async (e) => {
        e.target.disabled = true;
        try { showClient(await API.admin('visit', { userId: u.id })); toast('Посещение отмечено'); } catch (x) { toast(x.message, true); e.target.disabled = false; }
      });
      $('#aGive', el).addEventListener('click', () => giveForm(el, u.id));
      $$('[data-mdel]', el).forEach((b) => b.addEventListener('click', async () => {
        if (!(await ask('Удалить этот абонемент у клиента?'))) return;
        try { showClient(await API.admin('mdelete', { userId: u.id, id: +b.dataset.mdel })); } catch (x) { toast(x.message, true); }
      }));
    });
  }
  function giveForm(el, uid) {
    const opts = [['promo', 'Годовой (акция)', D.promo.items], ...D.prices.flatMap((s) => s.groups.map((g) => [s.id, `${s.title}: ${g.title}`, g.items]))];
    $('#giveBox', el).innerHTML = `<div class="summary" style="margin-top:14px;display:block">
      <label class="field" style="margin-top:0"><span>Абонемент</span><select id="gPlan">${opts.map(([, t, items]) => `<optgroup label="${esc(t)}">${items.map((it) => `<option value="${it.id}">${esc(it.title)}${it.time ? ' ' + it.time : ''}, ${rub(it.price)}</option>`).join('')}</optgroup>`).join('')}</select></label>
      <label class="field"><span>Начало действия</span><input id="gStart" type="date" value="${T.today()}"></label>
      <div class="btn-row"><label class="field" style="flex:1"><span>Сколько дней</span><input id="gDays" type="number" min="1" max="800"></label>
        <label class="field" style="flex:1"><span>Посещений</span><input id="gVisits" type="number" min="0" placeholder="без ограничений"></label></div>
      <button class="btn neon" id="gSave">Выдать абонемент</button></div>`;
    const fill = () => { const p = PLANS[$('#gPlan', el).value]; $('#gDays', el).value = p.days; $('#gVisits', el).value = p.visits || ''; };
    $('#gPlan', el).addEventListener('change', fill); fill();
    $('#gSave', el).addEventListener('click', async (e) => {
      e.target.disabled = true;
      try {
        const c = await API.admin('membership', { userId: uid, plan: $('#gPlan', el).value, starts: $('#gStart', el).value, days: +$('#gDays', el).value, visits: $('#gVisits', el).value || null });
        showClient(c); toast('Абонемент выдан, клиенту пришло сообщение');
      } catch (x) { toast(x.message, true); e.target.disabled = false; }
    });
    $('#giveBox', el).scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  /* =========================================================
     нажатия
     ========================================================= */
  document.addEventListener('click', async (e) => {
    const t = e.target.closest('button, a[data-link]');
    if (!t) return;
    const ds = t.dataset;
    if (ds.go) { haptic(); if (ds.close !== undefined) closeSheet(); if (ds.go === 'admin') { st.admin.data = null; adminLoad(); } go(ds.go); return; }
    if (ds.link) { e.preventDefault(); return openLink(ds.link); }
    if (ds.trial !== undefined) { haptic(); return startBook({ type: 'trial' }); }
    if (ds.trainer) { haptic(); return trainerSheet(ds.trainer); }
    if (ds.bookTrainer) { closeSheet(); return startBook({ type: 'personal', trainer: ds.bookTrainer }); }
    if (ds.dir) {
      const d = D.directions.find((x) => x.id === ds.dir);
      const comment = { stretch: 'Хочу персональную тренировку по растяжке', kids: 'Тренировка для ребёнка' }[d.id] || '';
      return startBook({ type: d.book, comment });
    }
    if (ds.photo !== undefined) { const g = D.gallery[+ds.photo]; $('img', viewer).src = g.src; $('img', viewer).alt = g.alt; viewer.hidden = false; syncBack(); return; }
    if (ds.review !== undefined) return reviewSheet();
    if (ds.tour !== undefined) return tour(0);
    if (ds.map !== undefined) return openLink(`https://yandex.ru/maps/?text=${encodeURIComponent(D.club.city + ', ' + D.club.address)}`);
    if (ds.price) { st.price = ds.price; return go('prices'); }
    // расписание
    if (ds.sday) { haptic(); st.day = ds.sday; return render('schedule'); }
    if (ds.gbook) { const [date, time, item] = ds.gbook.split('|'); resetBook({ type: 'group', item, date, time }); return confirmSheet(); }
    // запись
    if (ds.btype) {
      haptic();
      const keep = { replace: st.book.replace, comment: st.book.comment };
      resetBook({ ...keep, type: ds.btype });
      return renderBook();
    }
    if (ds.tkind) { haptic(); Object.assign(st.book, { trialKind: ds.tkind, item: '', trainer: null, date: '', time: '' }); return renderBook(); }
    if (ds.bday) { haptic(); Object.assign(st.book, { date: ds.bday, time: '', ...(kindOf(st.book) === 'group' ? { item: '' } : {}) }); return renderBook(); }
    if (ds.gcls) { haptic(); const [item, time] = ds.gcls.split('|'); Object.assign(st.book, { item, time }); return renderBook(); }
    if (ds.trchange !== undefined) { Object.assign(st.book, { trainer: null, time: '' }); return renderBook(); }
    if (ds.tr !== undefined) { haptic(); Object.assign(st.book, { trainer: ds.tr, time: '' }); renderBook(); return $$('.step').at(-1)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    if (ds.ms) { haptic(); Object.assign(st.book, { item: ds.ms, time: '' }); renderBook(); return $$('.step').at(-1)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    if (ds.time) { haptic(); st.book.time = ds.time; renderBook(); return; }
    if (t.id === 'bNext') return confirmSheet();
    // цены
    if (ds.pseg) { haptic(); st.price = ds.pseg; return renderPrices(); }
    if (ds.plan) return planSheet(ds.plan);
    if (ds.massage) return startBook({ type: 'massage', item: ds.massage });
    // кабинет
    if (ds.cancel) return cancelBooking(+ds.cancel);
    if (ds.move) return moveBooking(+ds.move);
    // администратор
    if (ds.aseg) { st.admin.seg = ds.aseg; renderAdmin(); if (ds.aseg === 'clients') adminClients(); return; }
    if (ds.client) return clientSheet(+ds.client);
    if (ds.ab) {
      const [act, id] = ds.ab.split('|');
      if (['decline', 'cancel'].includes(act) && !(await ask(act === 'decline' ? 'Отклонить заявку? Клиенту придёт сообщение.' : 'Отменить запись? Клиенту придёт сообщение.'))) return;
      t.disabled = true;
      try {
        await API.admin('booking', { id: +id, do: act });
        toast({ confirm: 'Запись подтверждена, клиенту пришло сообщение', decline: 'Заявка отклонена', cancel: 'Запись отменена', done: 'Посещение отмечено', missed: 'Отмечено: не пришёл' }[act]);
        adminLoad(); loadSlots();
      } catch (x) { toast(x.message, true); t.disabled = false; }
      return;
    }
    if (ds.rv) {
      const [act, id] = ds.rv.split('|');
      try { await API.admin('review', { id: +id, do: act }); toast(act === 'ok' ? 'Отзыв опубликован' : 'Отзыв скрыт'); adminLoad(); loadReviews(); } catch (x) { toast(x.message, true); }
    }
  });


  /* =========================================================
     ОБУЧЕНИЕ при первом входе
     ========================================================= */
  const TOUR_KEY = 'fc-tour-1';
  const TOUR = [
    { title: 'Добро пожаловать!', text: `Здесь можно записаться на тренировку, посмотреть расписание, цены и свой абонемент. Покажем за полминуты, что где.`, logo: true },
    { tab: 'home', title: 'Клуб', text: 'Залы, направления, тренеры, фото, отзывы и контакты. Нажмите на тренера, чтобы узнать о нём больше.' },
    { tab: 'schedule', title: 'Расписание', text: 'Групповые занятия на две недели вперёд. Видно, сколько осталось мест. Записаться можно в одно касание.' },
    { tab: 'book', title: 'Запись', text: 'Групповое занятие, персональная тренировка, пробное занятие или массаж. Выберите тренера, день и время.' },
    { tab: 'prices', title: 'Цены', text: 'Все абонементы и акции. Нажмите на абонемент, оставьте телефон, и администратор свяжется с вами.' },
    { tab: 'cabinet', title: 'Кабинет', text: 'Ваш абонемент, сколько дней и посещений осталось, все записи. Здесь же можно отменить или перенести запись.' },
    { title: 'Напоминания в Telegram', text: 'Подтверждение записи и напоминания за сутки и за 2 часа до занятия придут в чат с ботом.', icon: 'bell' },
  ];
  // Окно обучения создаётся один раз: подсветка переезжает между вкладками, карточка плавно меняет текст
  let tourEl = null, tourStep = 0, tourBusy = false;
  function tourCard(i) {
    const s = TOUR[i];
    return `${s.logo ? `<svg class="tour-logo"><use href="#mark"/></svg>` : s.icon ? `<div class="ok-ico" style="background:#0d2a2b;color:var(--neon)">${icon(s.icon)}</div>` : ''}
      <h3>${esc(s.title)}</h3><p>${esc(s.text)}</p>
      <div class="tour-dots">${TOUR.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('')}</div>
      <div class="btn-row">${i < TOUR.length - 1 ? '<button class="btn ghost sm" data-tskip>Пропустить</button>' : ''}
        <button class="btn neon sm" data-tnext>${i === 0 ? 'Показать' : i === TOUR.length - 1 ? 'Начать' : 'Далее'}</button></div>`;
  }
  function tourPlace(i) {
    const s = TOUR[i], spot = $('.tour-spot', tourEl), card = $('.tour-card', tourEl);
    const btn = s.tab && $(`#tabs [data-tab="${s.tab}"]`);
    if (btn) {
      const r = btn.getBoundingClientRect(), big = s.tab === 'book';
      Object.assign(spot.style, { left: r.left + 1 + 'px', top: r.top - (big ? 12 : 2) + 'px', width: r.width - 2 + 'px', height: r.height + (big ? 14 : 4) + 'px' });
    } else {
      Object.assign(spot.style, { left: innerWidth / 2 + 'px', top: innerHeight / 2 + 'px', width: '0px', height: '0px' });
    }
    spot.classList.toggle('none', !btn);
    const h = card.offsetHeight, tabsTop = $('#tabs').getBoundingClientRect().top;
    card.style.top = (btn ? tabsTop - h - 26 : Math.max(16, (innerHeight - h) / 2)) + 'px';
    card.classList.toggle('center', !btn);
  }
  function tourShow(i) {
    if (tourBusy) return;
    if (i >= TOUR.length) return tourClose();
    const card = $('.tour-card', tourEl), first = !card.innerHTML;
    tourStep = i;
    if (TOUR[i].tab && TOUR[i].tab !== st.tab) go(TOUR[i].tab);
    if (first) { card.innerHTML = tourCard(i); tourPlace(i); return; }
    tourBusy = true;
    card.classList.add('swap');
    setTimeout(() => {
      card.innerHTML = tourCard(i);
      tourPlace(i);
      requestAnimationFrame(() => card.classList.remove('swap'));
      setTimeout(() => (tourBusy = false), 260);
    }, 200);
  }
  function tourClose() {
    try { localStorage.setItem(TOUR_KEY, '1'); } catch {}
    if (!tourEl) return;
    const el = tourEl;
    tourEl = null;
    el.classList.remove('in');
    setTimeout(() => el.remove(), 450);
    if (st.tab !== 'home') go('home');
  }
  function tour(i = 0) {
    if (tourEl) return tourShow(i);
    tourEl = document.createElement('div');
    tourEl.id = 'tour';
    tourEl.className = 'tour';
    tourEl.innerHTML = '<div class="tour-spot none"></div><div class="tour-card"></div>';
    document.body.appendChild(tourEl);
    tourEl.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target.closest('[data-tnext]')) { haptic(); tourShow(tourStep + 1); }
      else if (e.target.closest('[data-tskip]')) tourClose();
    });
    if (st.tab !== 'home' && !TOUR[i].tab) go('home');
    tourShow(i);
    requestAnimationFrame(() => requestAnimationFrame(() => tourEl?.classList.add('in')));
  }
  addEventListener('resize', () => tourEl && !tourBusy && tourPlace(tourStep));

  /* ---------- запуск ---------- */
  // Вкладка из ссылки бота (?tab=cabinet) или из старта (startapp=cabinet). В hash Telegram кладёт свои данные (#tgWebAppData=...)
  const TABS = ['schedule', 'book', 'prices', 'cabinet'];
  const wanted = [new URLSearchParams(location.search).get('tab'), tg?.initDataUnsafe?.start_param, location.hash.slice(1).split('&')[0]];
  const startTab = wanted.find((x) => TABS.includes(x)) || '';
  go(startTab || 'home');
  loadSlots(); loadMe(); loadReviews();
  let seen = false;
  try { seen = !!localStorage.getItem(TOUR_KEY); } catch {}
  if (!seen && !startTab) setTimeout(() => tour(0), 500);
  window.__tour = tour;
})();
