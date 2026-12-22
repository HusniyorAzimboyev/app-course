/* Rockie — kitob bo'yicha AI sherik bilan alohida suhbat. AI kitobdan qaysi mashqni bajarishni aytadi va "bajardingizmi?" deb
 * so'raydi; o'quvchi shunchaki yozadi — "bajardim" / "hali yo'q" yoki savol (AI qoida va misollar asosida javob beradi).
 * Kurslar tab'idagi sahifa kaliti (?t=) bilan kiradi — ilovani yangilash shart emas. Barcha matnlar textContent bilan
 * qo'yiladi (XSS yo'q). */
'use strict';

const Q = new URLSearchParams(location.search);
// Kalit index.html bilan bir xil joyda saqlanadi (kurs_t) — orqaga qaytganda ham ishlaydi
const TOKEN = (() => {
  const t = Q.get('t');
  try {
    if (t) { sessionStorage.setItem('kurs_t', t); return t; }
    return sessionStorage.getItem('kurs_t') || '';
  } catch { return t || ''; }
})();
const KAPI = /^(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+)$/.test(location.hostname)
  ? `${location.protocol}//${location.hostname}:8000/api` : 'https://ai.myteacher.uz/api';

const $ = (s) => document.querySelector(s);
const list = $('#list');
const chips = $('#chips');
const form = $('#askForm');
const input = $('#askText');
const sendBtn = $('#askBtn');
const S = { shown: new Set(), busy: false, open: false, day: '' };

// Tez savollar: bosilganda shu matn yuboriladi
const CHIPS = [
  ['🤔 Mashqni tushunmadim', 'Mashqni tushunmadim, oddiyroq tushuntiring'],
  ['📖 Qoidani eslating', 'Shu mavzu qoidasini eslatib bering'],
  ['✏️ Misol bering', 'Shu mavzudan misol keltiring'],
  ['💪 Qiynalyapman', 'Qiynalyapman'],
];

function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
}
const clear = (el) => { while (el.firstChild) el.removeChild(el.firstChild); };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

function toast(msg, ms = 2800) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.hidden = true; }, ms);
}

async function api(path, body) {
  if (!TOKEN) throw Object.assign(new Error('token'), { status: 401 });
  const url = `${KAPI}/book-mentor/page${path}${body ? '' : `?t=${encodeURIComponent(TOKEN)}`}`;
  const r = await fetch(url, body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, t: TOKEN }) }
    : undefined);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error('xato'), { status: r.status, text: Array.isArray(d.message) ? '' : d.message });
  return d;
}

const hhmm = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit', hour12: false });
};

/* ---------- rakun ---------- */
// Faqat ko'rinish: serverga ham, AI'ga ham so'rov yubormaydi.
const rakun = $('#rakun');
const maslahat = $('#maslahat');
const tinch = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const HINT_AFTER_MS = 20000;
const YAWN_AFTER_MS = 50000;
const SLEEP_AFTER_MS = 65000;
// bo'sh turganda navbat bilan bajaradigan "nayranglari": [holat, davomiyligi]
const ACTS = [['qiziq', 2600], ['kitob', 4200], ['koz', 1800], ['berkinadi', 3200], ['quloq', 1600], ['salom', 2200]];
/* ---------- silliq almashish ---------- */
// CSS animatsiyasi boshlanganda yoki to'xtaganda qism bir kadrda sakraydi. Shuni yashiramiz:
// eski va yangi ko'rinish orasidagi farq ustiga qo'shiladi va qisqa vaqtda nolga tushadi.
const blends = new WeakMap();
const px = (v) => (v === 'none' ? [0, 0] : [parseFloat(v) || 0, parseFloat(v.split(' ')[1]) || 0]);
const pair = (v) => (v === 'none' ? [1, 1] : [parseFloat(v), parseFloat(v.split(' ')[1] ?? v)]);
function pose(el) {
  const c = getComputedStyle(el);
  const m = c.transform === 'none' ? new DOMMatrix() : new DOMMatrix(c.transform);
  const sx = Math.hypot(m.a, m.b) || 1;
  return {
    t: [m.e, m.f], a: Math.atan2(m.b, m.a) * 180 / Math.PI, k: [sx, (m.a * m.d - m.b * m.c) / sx],
    rotate: c.rotate === 'none' ? 0 : parseFloat(c.rotate), translate: px(c.translate), scale: pair(c.scale),
  };
}
const ratio = (a, b) => (Math.abs(b) < .01 ? 1 : a / b);
function smooth(els, change, duration = 260) {
  if (tinch || !Element.prototype.animate) { change(); return; }
  const before = els.map(pose);
  els.forEach((el) => blends.get(el)?.cancel());
  change();
  els.forEach((el, i) => {
    const was = before[i];
    const now = pose(el);
    const far = (x, y, min) => Math.abs(x - y) > min;
    const from = {};
    const to = {};
    if (far(was.t[0], now.t[0], .3) || far(was.t[1], now.t[1], .3) || far(was.a, now.a, .5) || far(was.k[0], now.k[0], .01) || far(was.k[1], now.k[1], .01)) {
      from.transform = `translate(${was.t[0] - now.t[0]}px, ${was.t[1] - now.t[1]}px) rotate(${was.a - now.a}deg) scale(${ratio(was.k[0], now.k[0])}, ${ratio(was.k[1], now.k[1])})`;
      to.transform = 'translate(0px, 0px) rotate(0deg) scale(1, 1)';
    }
    if (far(was.rotate, now.rotate, .5)) { from.rotate = `${was.rotate - now.rotate}deg`; to.rotate = '0deg'; }
    if (far(was.translate[0], now.translate[0], .3) || far(was.translate[1], now.translate[1], .3)) {
      from.translate = `${was.translate[0] - now.translate[0]}px ${was.translate[1] - now.translate[1]}px`;
      to.translate = '0px 0px';
    }
    if (far(was.scale[0], now.scale[0], .01) || far(was.scale[1], now.scale[1], .01)) {
      from.scale = `${ratio(was.scale[0], now.scale[0])} ${ratio(was.scale[1], now.scale[1])}`;
      to.scale = '1 1';
    }
    if (from.transform || from.rotate || from.translate || from.scale) {
      blends.set(el, el.animate([from, to], { duration, easing: 'cubic-bezier(.3,.7,.3,1)', composite: 'add' }));
    }
  });
}
const parts = (root) => [root, ...root.querySelectorAll('.kalla, .quloq, .qol, .qorachiq')];
/** To'lqinni yoqadi/o'chiradi — ustunchalar birdan tushib ketmaydi. */
function wave(el, on, me) {
  smooth([...el.children], () => {
    el.classList.toggle('faol', on);
    if (me !== undefined) el.classList.toggle('siz', me);
  }, 220);
}

const Rakun = {
  state: '', timer: 0, hintShown: false,
  look(x, y) { rakun.style.setProperty('--lx', x); rakun.style.setProperty('--ly', y); },
  set(state, ms) {
    clearTimeout(this.timer);
    this.state = state;
    const change = () => {
      rakun.dataset.holat = state;
      if (state === 'oqiydi') this.look(0, 1.4);
      else if (state === 'oylaydi') this.look(.9, -1.3);
      else this.look(0, 0);
    };
    if (rakun.dataset.holat === state) change(); else smooth(parts(rakun), change);
    if (ms) this.timer = setTimeout(() => this.set(''), ms);
  },
  hint(on) { maslahat.hidden = !on; },
};
// bo'sh turganda atrofga qaraydi
(function around() {
  if (!Rakun.state && !tinch) {
    const spots = [[0, 0], [-1.3, 0], [1.3, 0], [-1, -.8], [1, .9], [0, 1.2]];
    const [x, y] = spots[Math.floor(Math.random() * spots.length)];
    Rakun.look(x, y);
  }
  setTimeout(around, 1100 + Math.random() * 1700);
})();
// har 5–7 soniyada bitta nayrang
let act = 0;
(function play() {
  setTimeout(() => {
    if (!Rakun.state && !tinch && !document.hidden) Rakun.set(...ACTS[act++ % ACTS.length]);
    play();
  }, 5000 + Math.random() * 2000);
})();
/** O'quvchi jim qolsa: avval bir marta "Yordam kerakmi?" deydi, keyin esnab uxlab qoladi. */
let helpTimer = 0;
let yawnTimer = 0;
let sleepTimer = 0;
const busy = () => S.busy || Boolean(input.value);
function waitForStudent() {
  [helpTimer, yawnTimer, sleepTimer].forEach(clearTimeout);
  Rakun.hint(false);
  if (Rakun.state === 'uyqu' || Rakun.state === 'esnaydi') Rakun.set('uygondi', 900);
  helpTimer = setTimeout(() => {
    if (Rakun.hintShown || chips.hidden || busy()) return;
    Rakun.hintShown = true;
    Rakun.hint(true);
  }, HINT_AFTER_MS);
  yawnTimer = setTimeout(() => { if (!busy()) Rakun.set('esnaydi', 2200); }, YAWN_AFTER_MS);
  sleepTimer = setTimeout(() => {
    if (busy()) return;
    Rakun.hint(false);
    Rakun.set('uyqu');
  }, SLEEP_AFTER_MS);
}
function offerHelp() {
  Rakun.hint(false);
  if (chips.hidden) return;
  chips.classList.remove('chaqir'); void chips.offsetWidth; chips.classList.add('chaqir');
}
rakun.addEventListener('click', () => {
  const asleep = Rakun.state === 'uyqu';
  waitForStudent();
  if (asleep) return;
  Rakun.set('salom', 1600);
  Rakun.hint(true);
});
maslahat.addEventListener('click', offerHelp);
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.rakun-joy')) waitForStudent(); });
waitForStudent();

/* ---------- xabarlar ---------- */
/** "Bugun" / "Kecha" / "21.12" — tarixda faqat soat ko'rinsa, kechagi xabar bugungidek tuyuladi. */
function dayLabel(iso) {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  const same = (x) => d.toDateString() === x.toDateString();
  const now = new Date();
  if (same(now)) return 'Bugun';
  if (same(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return 'Kecha';
  return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// "📘 Unit — 3-mashq / Kitobning 7–14-betlarida: “…” / Kitobdagi … savollarni …" qismi yopishqoq qog'oz bo'lib chiqadi
function body(text) {
  const out = [];
  for (const part of String(text).split(/\n{2,}/)) {
    const lines = part.split('\n');
    if (lines[0].startsWith('📘')) {
      out.push(h('div', { class: 'mashq' },
        // “16-mashq” ikki qatorga bo'linmasin (uzilmas chiziqcha)
        h('b', { text: `📌 ${lines[0].replace(/^📘\s*/, '').replace(/(\d)-mashq/, '$1\u2011mashq')}` }),
        lines[1] ? h('span', { class: 'j', text: lines[1] }) : null,
        lines[2] ? h('span', { class: 'k', text: lines[2] }) : null));
    } else {
      out.push(h('p', { text: part }));
    }
  }
  return out;
}

function bubble(m, temp) {
  const ai = m.role === 'ai';
  return h('div', { class: `qator ${ai ? 'ai' : 'men'}${temp ? ' vaqtincha' : ''}` },
    ai ? h('span', { class: 'mini', 'aria-hidden': 'true' }) : null,
    h('div', { class: 'pufak' }, body(m.text), h('span', { class: 'vaqt', text: hhmm(m.createdAt || new Date().toISOString()) })));
}

function typing() {
  return h('div', { class: 'qator ai' },
    h('span', { class: 'mini', 'aria-hidden': 'true' }),
    h('div', { class: 'pufak yozmoqda', 'aria-label': 'Ustoz yozmoqda' }, h('i'), h('i'), h('i')));
}

const toEnd = () => { list.scrollTop = list.scrollHeight; };
/** Tarix ochilganda silliq aylantirishsiz: u yarim yo'lda to'xtab, oxirgi javob ko'rinmay qolishi mumkin. */
function jumpToEnd() {
  list.style.scrollBehavior = 'auto';
  toEnd();
  list.style.scrollBehavior = '';
}

function thinking(on) {
  Rakun.set(on ? 'oylaydi' : '');
  if (on) Rakun.hint(false);
  const s = $('#holat');
  s.classList.toggle('faol', on);
  s.textContent = on ? 'o‘ylayapman…' : 'o‘qishdagi sherigingiz';
}

/** Adds the messages not shown yet; with `animate` the mentor's lines come after a short "typing…". */
async function show(messages, animate) {
  for (const m of messages) {
    if (S.shown.has(m.id)) continue;
    S.shown.add(m.id);
    if (animate && m.role === 'ai') {
      const t = typing();
      thinking(true); list.append(t); toEnd();
      await pause(750);
      t.remove(); thinking(false);
    }
    const day = dayLabel(m.createdAt);
    if (day && day !== S.day) { S.day = day; list.append(h('div', { class: 'kun', text: day })); }
    const line = bubble(m);
    if (!animate && m.role !== 'ai') line.classList.add('jim'); // vaqtinchalik nusxasi allaqachon ekranda edi
    list.append(line);
    toEnd();
    if (animate && m.role === 'ai') Rakun.set('gapiradi', 1800);
  }
}

/* ---------- pastki qism ---------- */
function lock(on) {
  S.busy = on;
  chips.querySelectorAll('button').forEach((x) => { x.disabled = on; });
  input.disabled = on;
  sendBtn.disabled = on || !input.value.trim();
}

/** Shows the chips and the text box; `open` — whether a task is still waiting. */
function composer(open) {
  const foot = $('#foot');
  const before = foot.offsetHeight;
  S.open = open;
  if (!chips.firstChild) {
    for (const [label, text] of CHIPS) chips.append(h('button', { class: 'chip', type: 'button', text: label, onclick: () => sendQuestion(text) }));
  }
  chips.hidden = false;
  form.hidden = false;
  // pastki qism balandlashsa, oxirgi xabar uning ostida qolib ketmasin
  if (foot.offsetHeight !== before) toEnd();
}

function hideFooter() {
  chips.hidden = true; form.hidden = true;
}

/** What the student typed: the line appears at once, the mentor "thinks", then answers. */
async function sendQuestion(text) {
  text = String(text || '').trim();
  if (!text || S.busy) return;
  // suhbat paytida pastga yozilgani — Rockie'ga ko'rsatilayotgan yozuv ("bajardim" odatdagidek ishlaydi)
  if (Call.live && !/^(ha )?(bajardim|qildim|tugatdim|hali yo.q)\b/i.test(text)) { askCheck(); return; }
  lock(true);
  input.value = ''; autosize();
  const mine = bubble({ role: 'student', text }, true);
  list.append(mine);
  const t = typing();
  thinking(true); list.append(t); toEnd();
  try {
    const d = await api('/ask', { text });
    mine.remove(); t.remove(); thinking(false);
    const closed = S.open && !d.open; // vazifa yopildi — rakun xursand bo'ladi
    await show(d.messages, false);
    composer(d.open);
    waitForStudent();
    Rakun.set(closed ? 'xursand' : 'gapiradi', closed ? 3200 : 2200);
  } catch (e) {
    mine.remove(); t.remove(); thinking(false);
    input.value = text; autosize();
    toast(e.text || 'Kechirasiz, hozir javob bera olmadim. Birozdan keyin qayta yozib ko‘ring.');
  } finally { lock(false); input.focus({ preventScroll: true }); }
}

function autosize() {
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight, 112)}px`;
  sendBtn.disabled = S.busy || !input.value.trim();
}
input.addEventListener('input', () => { autosize(); waitForStudent(); Rakun.set('oqiydi', 1200); });
input.addEventListener('keydown', (e) => {
  // kompyuterda Enter yuboradi; telefonda Enter — yangi qator (yuborish tugmasi bor)
  if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); sendQuestion(input.value); }
});
form.addEventListener('submit', (e) => { e.preventDefault(); sendQuestion(input.value); });

/* ---------- boshlash ---------- */
function intro(d) {
  clear(list); hideFooter(); $('#btnCall').hidden = true;
  const book = d.book && d.book.title ? d.book.title : 'ingliz tili kitobi';
  list.append(h('div', { class: 'bosh-karta' },
    h('div', { class: 'e', text: '📘' }),
    h('h2', { text: `Salom, ${d.name || 'do‘stim'}!` }),
    h('p', { text: `Men Rockie — ingliz tilidagi sherigingizman. Har kuni “${book}” dan mashq aytaman, tushunmagan joyingizni tushuntiraman.` }),
    h('button', { class: 'btn asosiy', type: 'button', text: 'Boshlaymiz', onclick: start })));
}

async function start() {
  try { await render(await api('/enroll', {}), true); } catch (e) { fail(e); }
}

function fail(e) {
  clear(list); hideFooter(); $('#btnCall').hidden = true;
  const expired = e && e.status === 401;
  const closed = e && e.status === 403;
  list.append(h('div', { class: 'bosh-karta' },
    h('div', { class: 'e', text: closed ? '🔒' : '😕' }),
    h('h2', { text: closed ? 'Bu bo‘lim hali ochilmagan' : expired ? 'Sahifa eskirdi' : 'Ulanib bo‘lmadi' }),
    h('p', { text: closed ? 'Tez orada sizga ham ochiladi.' : expired ? 'Iltimos, Kurslar bo‘limiga qaytib, “Mening dars xonam”ni qayta oching.' : 'Kechirasiz, hozir ulanib bo‘lmadi. Birozdan keyin qayta urinib ko‘ring.' }),
    closed || expired ? null : h('button', { class: 'btn asosiy', type: 'button', text: 'Qayta urinish', onclick: load })));
}

async function render(d, animate) {
  if (!d.enrolled) { intro(d); return; }
  if (list.querySelector('.bosh-karta')) clear(list);
  $('#btnCall').hidden = !d.call;
  await show(d.messages, animate);
  composer(d.open);
  if (!animate) jumpToEnd();
}

async function load() {
  try {
    await render(await api('/chat'), false);
    Rakun.set('salom', 2600);
  } catch (e) { fail(e); }
}

/** New lines from the mentor arrive while the page is open (the push brings the student back here too). */
async function refresh() {
  if (S.busy || document.hidden || !TOKEN || list.querySelector('.bosh-karta')) return;
  try {
    const d = await api('/chat');
    if (d.enrolled) { $('#btnCall').hidden = !d.call; await show(d.messages, true); composer(d.open); }
  } catch { /* the next tick tries again */ }
}

/* ---------- ovozli suhbat ---------- */
// Bitta gap = bitta so'rov: mikrofon gapni yozib oladi, server uni eshitib javob beradi va javobni ovozga aylantiradi.
// Tugma faqat server ruxsat bergan akkauntda ko'rinadi (chat javobidagi `call`).
const Call = {
  id: 0, turn: 0, session: 0, muted: false, silent: false, clock: 0, seconds: 0, fx: [], mini: false, done: false,
  live: false, writing: false, pending: false, phase: '', history: [], said: false, mic: null, hear: null, cancelRec: null,
};
const callBox = $('#call');
const callStage = $('#callStage');
const callWave = $('#callWave');
const callRakun = rakun.cloneNode(true);
callRakun.removeAttribute('id');
callRakun.setAttribute('tabindex', '-1');
callRakun.setAttribute('aria-hidden', 'true');
const callBig = $('#callBig');
callBig.append(callRakun);
for (let i = 0; i < 25; i++) {
  const bar = h('b');
  const tall = 12 + Math.round(Math.random() * 28);
  bar.style.setProperty('--b', `${tall}px`);
  bar.style.setProperty('--s', (6 / tall).toFixed(2)); // tinch holatdagi 6px
  bar.style.animationDelay = `${-Math.random()}s`;
  callWave.append(bar);
}

// ochilish/yopilish: Rockie sarlavhadagi joyidan kattalashib o'rtaga chiqadi va qaytib boradi
function fx(el, frames, options) { Call.fx.push(el.animate(frames, { fill: 'both', ...options })); }
function clearFx() { Call.fx.splice(0).forEach((a) => a.cancel()); }
const callParts = () => [...callBox.querySelectorAll('.q-bosh, .q-tolqin, .q-matn, .q-tugma, .q-qaytish')];
const center = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width }; };
/** Katta rakunni sarlavhadagi kichigining ustiga aniq qo'yadigan transform. */
function onto(target) {
  const small = center(target);
  const big = center(callBig.firstElementChild);
  return `translate(${small.x - big.x}px, ${small.y - big.y}px) scale(${small.w / big.w})`;
}
function growIn() {
  clearFx();
  rakun.style.visibility = 'hidden'; // bitta Rockie: kichigi "uchib ketadi"
  if (tinch) return;
  // halqalar Rockie joyiga yetib kelgach boshlanadi
  callStage.classList.remove('faol');
  const id = Call.id;
  setTimeout(() => { if (Call.id === id) callStage.classList.add('faol'); }, 950);
  const from = center($('#btnCall'));
  const at = `${from.x}px ${from.y}px`;
  const flight = onto(rakun);
  fx($('#callBg'), [{ clipPath: `circle(0px at ${at})` }, { clipPath: `circle(150% at ${at})` }],
    { duration: 700, easing: 'cubic-bezier(.65,0,.35,1)' });
  fx(callBig, [{ transform: flight }, { transform: 'none' }],
    { duration: 950, delay: 80, easing: 'cubic-bezier(.34,1.32,.5,1)' });
  callParts().forEach((el, i) => fx(el, [{ opacity: 0, transform: 'translateY(28px)' }, { opacity: 1, transform: 'none' }],
    { duration: 480, delay: 420 + i * 100, easing: 'cubic-bezier(.22,1,.36,1)' }));
}
async function shrinkOut() {
  clearFx();
  callStage.classList.remove('faol');
  if (tinch) return;
  const to = center(rakun);
  const at = `${to.x}px ${to.y}px`;
  const flight = onto(rakun);
  callParts().forEach((el) => fx(el, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(20px)' }],
    { duration: 220, easing: 'ease-in' }));
  fx(callBig, [{ transform: 'none' }, { transform: flight }],
    { duration: 600, delay: 60, easing: 'cubic-bezier(.6,0,.2,1)' });
  fx($('#callBg'), [{ clipPath: `circle(150% at ${at})` }, { clipPath: `circle(0px at ${at})` }],
    { duration: 560, delay: 140, easing: 'cubic-bezier(.65,0,.35,1)' });
  await pause(720);
}

// kichraytirilgan ko'rinish: tepadagi "orol"
const miniBox = $('#mini');
const app = $('.app');
const miniRakun = rakun.cloneNode(true);
miniRakun.removeAttribute('id');
miniRakun.style.visibility = '';
miniRakun.setAttribute('tabindex', '-1');
miniRakun.setAttribute('aria-hidden', 'true');
$('#miniBig').append(miniRakun);
/** Orol katta ekrandagi holatni takrorlaydi: rakun, to'lqin, matn. */
function syncMini() {
  if (miniRakun.dataset.holat !== callRakun.dataset.holat) smooth(parts(miniRakun), () => { miniRakun.dataset.holat = callRakun.dataset.holat; });
  wave($('#miniWave'), callWave.classList.contains('faol'), callWave.classList.contains('siz'));
  const line = $('#callText span');
  // Rockie gapirayotganda uning jumlasi, qolgan paytda holat ko'rinadi
  $('#miniText').textContent = callRakun.dataset.holat === 'gapiradi' && line ? line.textContent : $('#callStatus').textContent;
}
/** Katta ekran fonini orol shakliga "yig'adigan" clip-path. */
function pillClip() {
  const r = miniBox.getBoundingClientRect();
  return `inset(${r.top}px ${innerWidth - r.right}px ${innerHeight - r.bottom}px ${r.left}px round 36px)`;
}
const FULL = 'inset(0px 0px 0px 0px round 0px)';
const SMOOTH = 'cubic-bezier(.6,0,.2,1)';

async function minimize() {
  if (Call.mini) return;
  const turn = ++Call.turn;
  Call.mini = true;
  clearFx();
  callStage.classList.remove('faol');
  miniBox.hidden = false;
  app.classList.add('orolda');
  syncMini();
  if (!tinch) {
    const flight = onto(miniRakun);
    callParts().concat($('#callMin')).forEach((el) => fx(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 180 }));
    fx(callBig, [{ transform: 'none' }, { transform: flight }], { duration: 560, easing: SMOOTH });
    fx($('#callBg'), [{ clipPath: FULL }, { clipPath: pillClip() }], { duration: 560, easing: SMOOTH });
    fx(miniBox, [{ opacity: 0 }, { opacity: 1 }], { duration: 220, delay: 400 });
    await pause(640);
  }
  if (Call.turn !== turn) return;
  callBox.hidden = true;
  clearFx();
  toEnd();
}

async function expand() {
  if (!Call.mini) return;
  const turn = ++Call.turn;
  Call.mini = false;
  input.blur();
  callBox.hidden = false;
  clearFx();
  if (!tinch) {
    const flight = onto(miniRakun);
    fx($('#callBg'), [{ clipPath: pillClip() }, { clipPath: FULL }], { duration: 600, easing: SMOOTH });
    fx(callBig, [{ transform: flight }, { transform: 'none' }], { duration: 700, easing: 'cubic-bezier(.34,1.25,.5,1)' });
    callParts().concat($('#callMin')).forEach((el, i) => fx(el, [{ opacity: 0, transform: 'translateY(20px)' }, { opacity: 1, transform: 'none' }],
      { duration: 360, delay: 260 + i * 60, easing: 'ease-out' }));
    fx(miniBox, [{ opacity: 1 }, { opacity: 0 }], { duration: 140 });
    await pause(760);
  }
  if (Call.turn !== turn) return;
  miniBox.hidden = true;
  app.classList.remove('orolda');
  clearFx();
  if (callWave.classList.contains('faol')) callStage.classList.add('faol');
}

// matn yoki tugmalar balandligi o'zgarsa, katta Rockie yangi joyiga sakramay, siljib boradi
if (window.ResizeObserver && !tinch) {
  let last = null;
  new ResizeObserver(() => {
    const now = callStage.getBoundingClientRect();
    const mid = now.height ? now.top + now.height / 2 : null;
    if (mid !== null && last !== null && Math.abs(mid - last) > 2 && !Call.fx.some((x) => x.playState === 'running')) {
      callBig.animate([{ translate: `0 ${last - mid}px` }, { translate: '0 0' }], { duration: 300, easing: SMOOTH });
    }
    last = mid;
  }).observe(callStage);
}

function setMuted(on) {
  Call.muted = on;
  $('#callMic').setAttribute('aria-pressed', String(on));
  $('#miniMic').setAttribute('aria-pressed', String(on));
  $('#callMic span').textContent = on ? 'Mikrofon o‘chiq' : 'Mikrofon yoniq';
  $('#miniMic').setAttribute('aria-label', on ? 'Mikrofon o‘chiq' : 'Mikrofon yoniq');
  if (Call.phase !== 'tinglaydi') return;
  phase('tinglaydi');
  if (!on) return;
  $('#callStatus').textContent = 'Mikrofon o‘chiq — yoqsangiz tinglayman';
  wave(callWave, false); callStage.classList.remove('faol');
  syncMini();
}

/* ---------- tekshirilgan gap ---------- */
/** Ikkala gapda ham bor so'zlarning o'rinlari (eng uzun umumiy ketma-ketlik) — qolgani o'zgargan hisoblanadi. */
function kept(a, b) {
  // faqat nuqta qo'shilgan so'z o'zgargan hisoblanmaydi (sababi ro'yxatda aytiladi)
  const bare = (w) => w.replace(/[.?!,]+$/, '');
  const d = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) d[i][j] = bare(a[i]) === bare(b[j]) ? d[i + 1][j + 1] + 1 : Math.max(d[i + 1][j], d[i][j + 1]);
  }
  const same = new Set();
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (bare(a[i]) === bare(b[j])) { same.add(i); i++; j++; } else if (d[i + 1][j] >= d[i][j + 1]) i++; else j++;
  }
  return same;
}
function marked(words, other, tag) {
  const same = kept(words, other);
  return words.flatMap((w, i) => [same.has(i) ? w : h(tag, { text: w }), ' ']);
}
/** Gapdan keyin chatda qoladigan qog'oz: nima edi, qanday bo'ladi va nega. */
function checkCard(said, fix) {
  const card = h('div', { class: 'tekshir' });
  if (fix) {
    const before = said.split(/\s+/);
    const after = fix.better.split(/\s+/);
    card.append(h('b', { text: 'Deyarli to‘g‘ri 👏 Mana shunday:' }),
      h('p', { class: 'eski' }, marked(before, after, 's')),
      h('p', { class: 'yangi' }, marked(after, before, 'mark')),
      fix.notes.length ? h('ul', null, fix.notes.map((t) => h('li', { text: t }))) : null);
  } else {
    card.append(h('b', { text: 'Zo‘r! Xato ko‘rmadim 👍' }), h('p', { class: 'yangi', text: said }));
  }
  return h('div', { class: 'qator ai' }, h('div', { class: 'pufak' }, card));
}

/** Pastki qism: suhbat paytida tez savollar o'rniga "to'g'rimi?" tugmasi. */
function callComposer(on) {
  Call.live = on;
  app.classList.toggle('suhbatda', on);
  $('#btnAsk').hidden = !on;
  input.placeholder = on ? 'Inglizcha gap yozing…' : 'Savol yoki “bajardim” deb yozing…';
}
function startClock() {
  if (Call.clock) return;
  Call.clock = setInterval(() => {
    Call.seconds += 1;
    $('#callTime').textContent = $('#miniTime').textContent = `${Math.floor(Call.seconds / 60)}:${String(Call.seconds % 60).padStart(2, '0')}`;
  }, 1000);
}
function stopClock() { clearInterval(Call.clock); Call.clock = 0; }

const PHASES = {
  yozmoqda: ['Yozishingizni kutyapman ✍️', 'oqiydi'],
  ulanmoqda: ['Ulanmoqda…', 'salom'],
  gapiradi: ['Rockie gapiryapti', 'gapiradi'],
  tinglaydi: ['Sizni tinglayapman', 'tinglaydi'],
  oylaydi: ['O‘ylayapman…', 'oylaydi'],
  tugadi: ['Suhbat tugadi', 'xursand'],
};
function phase(name) {
  Call.phase = name;
  const [label, holat] = PHASES[name];
  $('#callStatus').textContent = label;
  const change = () => {
    callRakun.dataset.holat = holat;
    callRakun.style.setProperty('--lx', name === 'oylaydi' ? .9 : 0);
    callRakun.style.setProperty('--ly', name === 'oylaydi' ? -1.3 : 0);
  };
  if (callRakun.dataset.holat === holat) change(); else smooth(parts(callRakun), change);
  callStage.classList.toggle('faol', name === 'gapiradi' || name === 'tinglaydi' || name === 'ulanmoqda');
  wave(callWave, name === 'gapiradi' || name === 'tinglaydi', name === 'tinglaydi');
  syncMini();
}
function caption(who, text, more = {}) {
  const box = $('#callText');
  clear(box);
  if (more.heard) box.append(h('p', { class: 'dedingiz', text: `Siz: ${more.heard}` }));
  if (text) box.append(h('small', { text: who }), h('span', { text }));
  if (more.fix) box.append(h('p', { class: 'tuzat', text: `✍️ To‘g‘risi: ${more.fix.better}` }));
  syncMini();
}

/* ---------- Rockie ovozi ---------- */
// Ovoz birinchi qo'ng'iroqdan oldin bir marta tanlanadi va keyin doim shu bo'ladi. Server ovozi chiqmasa telefonning
// boshqa ovoziga o'tilmaydi — jumla ekranda o'qiladi.
const VOICES = ['Sulafat', 'Achird'];
const VOICE_KEY = 'rockie_ovoz';
let voice = (() => {
  try {
    const v = localStorage.getItem(VOICE_KEY);
    return VOICES.includes(v) ? v : '';
  } catch { return ''; }
})();
const player = new Audio();
const SILENCE = `data:audio/wav;base64,${btoa('RIFF\x44\x03\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x40\x1f\x00\x00\x40\x1f\x00\x00\x01\x00\x08\x00data\x20\x03\x00\x00' + '\x80'.repeat(800))}`;
const clips = new Map();
const NO_VOICE = {
  limit: 'Bugungi ovoz limiti tugadi — Rockie javobini o‘qib turing 🙂',
  xato: 'Rockie ovozi hozir chiqmadi — javobini o‘qib turing 🙂',
};
let noVoice = NO_VOICE.xato;
/** Telefonlar ovozni faqat bosishdan keyin chalishga ruxsat beradi — tugma bosilganda "ochib" qo'yiladi. */
function unlockVoice() {
  player.src = SILENCE;
  player.play().catch(() => {});
}
function stopVoice() {
  player.pause();
}
function clip(sayId) {
  if (!clips.has(sayId)) {
    const url = `${KAPI}/book-mentor/page/call/voice?t=${encodeURIComponent(TOKEN)}&id=${sayId}&v=${voice}`;
    const got = fetch(url, { signal: limited(20000) })
      .then((r) => {
        if (r.ok) return r.blob();
        noVoice = r.status === 429 ? NO_VOICE.limit : NO_VOICE.xato;
        return null;
      })
      .then((b) => (b ? URL.createObjectURL(b) : null))
      .catch(() => null);
    clips.set(sayId, got);
    got.then((src) => { if (!src) clips.delete(sayId); }); // keyingi safar qayta so'raladi
  }
  return clips.get(sayId);
}

/** Rockie'ning jumlasi: eshittiradi (ovoz o'chiq yoki chiqmasa, o'qib ulgurguncha kutadi). */
async function speak(line, sayId) {
  const need = 900 + line.split(' ').length * 380;
  if (Call.silent) { await pause(need); return; }
  const turn = Call.id;
  const src = await clip(sayId);
  if (Call.id !== turn) return;
  $('#voiceNote').textContent = noVoice;
  $('#voiceNote').hidden = Boolean(src);
  if (!src) { await pause(need); return; }
  await new Promise((done) => {
    player.onended = done; player.onerror = done;
    player.onpause = () => { if (player.paused) done(); };
    player.src = src;
    player.play().catch(async () => { await pause(need); done(); });
  });
}

/* ---------- ovoz tanlash (bir marta) ---------- */
const pick = $('#pick');
const sample = new Audio();
let picked = '';
function openPicker() {
  picked = '';
  $('#pickOk').disabled = true;
  pick.querySelectorAll('[data-v]').forEach((x) => x.setAttribute('aria-pressed', 'false'));
  pick.hidden = false;
}
function closePicker() {
  sample.pause();
  pick.hidden = true;
}
function hearSample(name) {
  picked = name;
  pick.querySelectorAll('[data-v]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.v === name)));
  $('#pickOk').disabled = false;
  sample.src = `/ovoz/${name.toLowerCase()}.wav`;
  sample.play().catch(() => toast('Namuna ijro etilmadi — yana bir marta bosib ko‘ring'));
}
function keepVoice() {
  if (!picked) return;
  voice = picked;
  try { localStorage.setItem(VOICE_KEY, voice); } catch { /* shu safargi sahifada baribir shu ovoz qoladi */ }
  closePicker();
  startCall();
}

/* ---------- mikrofon ---------- */
/** Tugma bosilgan zahoti chaqiriladi (iPhone ovozni faqat shunda ochadi). Ruxsat bo'lmasa Call.mic bo'sh qoladi. */
function openMic() {
  if (Call.opening?.session !== Call.session) {
    const opening = { session: Call.session };
    opening.done = askMic(opening.session).finally(() => { if (Call.opening === opening) Call.opening = null; });
    Call.opening = opening;
  }
  return Call.opening.done;
}
async function askMic(session) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx || !navigator.mediaDevices?.getUserMedia) return;
  const ctx = new Ctx();
  ctx.resume?.();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    if (session !== Call.session) { stream.getTracks().forEach((t) => t.stop()); ctx.close(); return; }
    const source = ctx.createMediaStreamSource(stream);
    const tap = ctx.createScriptProcessor(4096, 1, 1);
    tap.onaudioprocess = (e) => Call.hear?.(e.inputBuffer.getChannelData(0), ctx.sampleRate);
    source.connect(tap);
    tap.connect(ctx.destination); // chiqishga hech narsa yozilmaydi — eshitilmaydi
    Call.mic = { ctx, stream, source, tap };
  } catch { ctx.close(); }
}
function releaseMic() {
  Call.session += 1;
  Call.cancelRec?.();
  const m = Call.mic;
  Call.mic = null;
  if (!m) return;
  m.tap.disconnect(); m.source.disconnect();
  m.stream.getTracks().forEach((t) => t.stop());
  m.ctx.close().catch(() => {});
}
/** 16 kHz mono WAV — 20 soniyalik gap ham 650 KB dan oshmaydi. */
function toWav(chunks, rate) {
  const all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
  chunks.reduce((at, c) => { all.set(c, at); return at + c.length; }, 0);
  const step = rate / 16000;
  const n = Math.floor(all.length / step);
  const view = new DataView(new ArrayBuffer(44 + n * 2));
  const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, 36 + n * 2, true); text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true); view.setUint32(28, 32000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const from = Math.floor(i * step);
    const to = Math.max(from + 1, Math.floor((i + 1) * step));
    let sum = 0;
    for (let k = from; k < to; k++) sum += all[k];
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sum / (to - from))) * 0x7fff, true);
  }
  return new Blob([view], { type: 'audio/wav' });
}
/** Bitta gapni kutadi: ovoz boshlanishini sezadi, 1,3 soniya jimlikda tugatadi. Bekor qilinsa — null. */
function record() {
  return new Promise((done) => {
    let chunks = [];
    let before = []; // gap boshi kesilib qolmasin
    let floor = .01; // xonaning shovqini
    let loudRun = 0; let quiet = 0; let waited = 0; let length = 0; let speaking = false; let alive = false;
    // ovoz umuman kelmasa (iPhone ba'zan mikrofonni "uxlatib" qo'yadi) — tugmani bosib uyg'otish so'raladi
    const stuck = setTimeout(() => {
      if (alive || Call.muted) return;
      setMuted(true);
      toast('Mikrofonni yoqish uchun tugmasini bosing 🎤', 4000);
    }, 3000);
    const finish = (value) => { clearTimeout(stuck); Call.hear = null; Call.cancelRec = null; done(value); };
    Call.cancelRec = () => finish(null);
    Call.mic.ctx.resume?.();
    Call.hear = (data, rate) => {
      alive = true;
      const sec = data.length / rate;
      if (Call.muted) { speaking = false; chunks = []; before = []; loudRun = 0; waited = 0; return; }
      let sum = 0;
      for (const v of data) sum += v * v;
      const level = Math.sqrt(sum / data.length);
      floor = level < floor ? level : Math.min(floor * 1.03, level);
      const loud = level > Math.max(.015, floor * 3);
      if (!speaking) {
        before.push(new Float32Array(data));
        if (before.length > 5) before.shift();
        loudRun = loud ? loudRun + 1 : 0;
        waited += sec;
        if (loudRun >= 2) { speaking = true; chunks = before; quiet = 0; length = 0; }
        else if (waited > 30) { setMuted(true); toast('Tayyor bo‘lganingizda mikrofonni yoqing 🙂'); }
        else if (waited > 9) $('#callStatus').textContent = 'Eshitmayapman — balandroq gapiring yoki “Yozish”';
        return;
      }
      chunks.push(new Float32Array(data));
      length += sec;
      quiet = loud ? 0 : quiet + sec;
      if (quiet > 1.3 || length > 20) finish(toWav(chunks, rate));
    };
  });
}

/* ---------- suhbat ---------- */
/** Internet "osilib qolsa", so'rov abadiy kutilmaydi. */
function limited(ms) {
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}
async function callApi(path, body) {
  const form = body instanceof FormData;
  if (form) body.append('t', TOKEN);
  const r = await fetch(`${KAPI}/book-mentor/page/call/${path}`, form
    ? { method: 'POST', body, signal: limited(30000) }
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ t: TOKEN }), signal: limited(15000) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error('xato'), { status: r.status, text: Array.isArray(d.message) ? '' : d.message });
  return d;
}
const alive = (id) => Call.id === id && Call.live;
/** Hozir bo'layotgan gapirish yoki tinglashni to'xtatadi va yangi navbat raqamini beradi. */
function interrupt() {
  const id = ++Call.id;
  Call.cancelRec?.();
  stopVoice();
  return id;
}

async function rockieSays(id, line, sayId, more) {
  Call.said = true; // Rockie birinchi jumlasini aytdi — endi tinglash yoki yozish mumkin
  caption('Rockie', line, more);
  if (!Call.silent) {
    phase('oylaydi');
    await clip(sayId);
    if (!alive(id)) return;
  }
  phase('gapiradi');
  await speak(line, sayId);
  if (!alive(id)) return;
  await yourTurn(id);
}

async function yourTurn(id) {
  if (Call.writing) { phase('yozmoqda'); return; }
  if (!Call.mic) {
    phase('yozmoqda');
    setMuted(true);
    $('#callStatus').textContent = 'Mikrofon yo‘q — “Yozish”ni bosing';
    syncMini();
    toast('Ovozingizni eshitishim uchun ilovaga mikrofon ruxsatini bering 🎤', 5000);
    return;
  }
  phase('tinglaydi');
  if (Call.muted) setMuted(true);
  const wav = await record();
  if (!alive(id) || !wav) return;
  await takeTurn(id, { audio: wav });
}

async function takeTurn(id, { audio, written }) {
  const form = new FormData();
  if (audio) form.append('audio', audio, 'gap.wav');
  if (written) form.append('written', written);
  form.append('history', JSON.stringify(Call.history.slice(-6)));
  Call.pending = true;
  phase('oylaydi');
  let d;
  try {
    d = await callApi('turn', form);
  } catch (e) {
    Call.pending = false;
    if (alive(id)) await turnFailed(e, id, written);
    return;
  }
  Call.pending = false;
  if (!alive(id)) return;
  const said = written || d.heard;
  Call.unheard = said ? 0 : Call.unheard + 1;
  if (Call.unheard >= 2) {
    // shovqin yoki uzoqdagi gap: mikrofon o'chadi, o'quvchi tayyor bo'lganda o'zi yoqadi
    Call.unheard = 0;
    setMuted(true);
    toast('Sizni yaxshi eshitmadim. Tinchroq joyda mikrofonni qayta yoqing 🙂', 4500);
  }
  if (said) Call.history.push({ r: 's', t: said });
  Call.history.push({ r: 'r', t: d.reply });
  if (said && (d.fix || written)) { list.append(checkCard(said, d.fix)); toEnd(); }
  await rockieSays(id, d.reply, d.say, { heard: written ? '' : d.heard, fix: d.fix });
}

async function turnFailed(e, id, written) {
  if (written) { input.value = written; autosize(); }
  if (e.status === 401 || e.status === 403) { closeCall(); toast(e.text || 'Iltimos, Kurslar bo‘limidan qayta kiring.'); return; }
  if (e.status === 429) { finishCall(e.text); return; }
  const sorry = e.text || 'Kechirasiz, internet uzildi shekilli. Yana bir marta urinib ko‘ring 🙂';
  caption('Rockie', sorry);
  if (written) toast(sorry);
  await pause(1500);
  if (alive(id)) await yourTurn(id);
}

/** Yozish rejimi: mikrofon tinglamaydi, Rockie yozuvingizni kutadi (vaqt o'tishda davom etadi). */
function enterWriting() {
  if (!Call.live || Call.writing) return;
  Call.writing = true;
  if (Call.pending || !Call.said) return; // javob yo'lda — u aytilgach yozishga o'tiladi
  interrupt();
  phase('yozmoqda');
  caption('Rockie', 'Pastga inglizcha gap yozing, keyin so‘rang.');
}
function leaveWriting() {
  Call.writing = false;
  if (!Call.live || Call.phase !== 'yozmoqda' || Call.pending) return;
  yourTurn(interrupt());
}
async function askCheck() {
  const text = input.value.trim();
  if (!text) { toast('Avval pastga inglizcha gap yozing ✍️'); input.focus(); return; }
  if (Call.pending) { toast('Rockie javob beryapti, bir zum kuting 🙂'); return; }
  Call.writing = true;
  const id = interrupt();
  if (!Call.silent) unlockVoice();
  startClock();
  input.value = ''; autosize(); input.blur();
  list.append(bubble({ role: 'student', text })); toEnd();
  caption('', '', { heard: text });
  await takeTurn(id, { written: text.slice(0, 300) });
}

async function startCall() {
  const id = ++Call.id;
  Call.turn += 1;
  releaseMic();
  Object.assign(Call, { seconds: 0, mini: false, done: false, writing: false, pending: false, history: [], said: false, unheard: 0 });
  Call.phase = '';
  setMuted(false);
  stopClock();
  callComposer(true);
  miniBox.hidden = true;
  app.classList.remove('orolda');
  $('#miniMic').hidden = false;
  $('#callMin').hidden = false;
  $('#voiceNote').hidden = true;
  $('#callTime').textContent = $('#miniTime').textContent = '0:00';
  callBox.querySelector('.q-qaytish')?.remove();
  callBox.querySelector('.q-tugma').hidden = false;
  callBox.hidden = false;
  caption('', '');
  input.blur();
  if (!Call.silent) unlockVoice();
  const mic = openMic();
  phase('ulanmoqda');
  growIn();
  let first;
  try {
    [first] = await Promise.all([callApi('start'), pause(1200), mic]);
  } catch (e) {
    if (!alive(id)) return;
    closeCall();
    toast(e.text || 'Kechirasiz, hozir ulanib bo‘lmadi. Birozdan keyin qayta urinib ko‘ring.');
    return;
  }
  if (!alive(id)) return;
  startClock();
  Call.history.push({ r: 'r', t: first.line });
  await rockieSays(id, first.line, first.say);
}

/** Suhbat oxiri: rakun xursand, davomiyligi va chatga qaytish tugmasi. */
function finishCall(note) {
  const id = interrupt();
  releaseMic();
  Call.done = true;
  Call.writing = false;
  Call.pending = false;
  stopClock();
  callComposer(false);
  $('#miniMic').hidden = true;
  $('#callMin').hidden = true;
  phase('tugadi');
  caption('Zo‘r mashq bo‘ldi 👏', note || `Siz ${$('#callTime').textContent} davomida inglizcha mashq qildingiz.`);
  const actions = callBox.querySelector('.q-tugma');
  actions.hidden = true;
  if (!callBox.querySelector('.q-qaytish')) {
    actions.after(h('button', { class: 'q-qaytish', type: 'button', text: 'Chatga qaytish', onclick: closeCall }));
  }
  // kichik holatda tugagan bo'lsa, natijani ko'rsatib o'zi yopiladi
  if (Call.mini) setTimeout(() => { if (Call.id === id && Call.mini) closeCall(); }, 3000);
}
/** Orol yopilganda sarlavha va chat birdan sakramasin. */
function restoreHeader() {
  if (!app.classList.contains('orolda')) return;
  const bar = $('.bosh');
  const from = bar.offsetHeight;
  app.classList.remove('orolda');
  if (tinch) return;
  bar.animate([{ height: `${from}px` }, { height: `${bar.offsetHeight}px` }], { duration: 340, easing: SMOOTH });
  [...bar.children].forEach((el) => el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 340, easing: 'ease-in' }));
}
async function closeCall() {
  const id = interrupt();
  Call.turn += 1;
  releaseMic();
  Call.writing = false;
  Call.pending = false;
  stopClock();
  callComposer(false);
  if (Call.mini) {
    clearFx();
    if (!tinch) {
      fx(miniBox, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-90px) scale(.85)' }], { duration: 320, easing: 'ease-in' });
      await pause(340);
    }
  } else {
    await shrinkOut();
  }
  if (Call.id !== id) return; // shu orada yana qo'ng'iroq qilingan
  Call.mini = false;
  miniBox.hidden = true;
  restoreHeader();
  callBox.hidden = true;
  clearFx();
  rakun.style.visibility = '';
  waitForStudent();
  Rakun.set('salom', 1600);
}

/** Mikrofon tugmasi: ruxsat hali olinmagan bo'lsa, bosilganda qayta so'raladi. */
async function toggleMic() {
  const m = Call.mic;
  const dead = m?.stream.getAudioTracks().every((t) => t.readyState === 'ended');
  if (!Call.live || (m && !dead)) {
    if (m && Call.muted) m.ctx.resume?.();
    setMuted(!Call.muted);
    return;
  }
  if (dead) { releaseMic(); interrupt(); Call.phase = 'yozmoqda'; }
  await openMic();
  if (!Call.mic) { toast('Mikrofonga ruxsat yo‘q — telefon sozlamasida ilovaga ruxsat bering 🎤', 5000); return; }
  setMuted(false);
  leaveWriting();
}

$('#btnCall').addEventListener('click', () => { if (voice) startCall(); else openPicker(); });
$('#pickList').addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) hearSample(b.dataset.v); });
$('#pickOk').addEventListener('click', keepVoice);
$('#pickClose').addEventListener('click', closePicker);
// gaplashilgan bo'lsa natija ko'rsatiladi, ulanayotganda bosilsa shunchaki yopiladi
const hangUp = () => { if (Call.seconds && !Call.done) finishCall(); else closeCall(); };
$('#callEnd').addEventListener('click', hangUp);
$('#miniEnd').addEventListener('click', hangUp);
$('#callMic').addEventListener('click', toggleMic);
$('#miniMic').addEventListener('click', toggleMic);
$('#callMin').addEventListener('click', minimize);
$('#miniOpen').addEventListener('click', () => { expand(); leaveWriting(); });
$('#btnAsk').addEventListener('click', askCheck);
$('#callWrite').addEventListener('click', () => {
  enterWriting();
  minimize();
  input.focus({ preventScroll: true });
});
input.addEventListener('focus', () => { if (Call.mini) enterWriting(); });
$('#callSound').addEventListener('click', (e) => {
  Call.silent = !Call.silent;
  e.currentTarget.setAttribute('aria-pressed', String(Call.silent));
  e.currentTarget.querySelector('span').textContent = Call.silent ? 'Ovoz o‘chiq' : 'Ovoz yoniq';
  if (Call.silent) stopVoice(); else unlockVoice();
});
// sahifa yashirilsa mikrofon o'zi o'chadi — o'quvchi bilmagan holda yozib olinmasin
document.addEventListener('visibilitychange', () => { if (document.hidden && Call.live && Call.mic && !Call.muted) setMuted(true); });

// iPhone klaviaturasi ochilganda sahifa yuqoriga suriladi — kichik "orol" ko'rinib tursin
const viewport = window.visualViewport;
const follow = () => document.documentElement.style.setProperty('--vv', `${Math.max(0, viewport.offsetTop)}px`);
viewport?.addEventListener('scroll', follow);
viewport?.addEventListener('resize', follow);

$('#btnOrqa').addEventListener('click', () => {
  if (history.length > 1) history.back(); else location.href = `/?t=${encodeURIComponent(TOKEN)}`;
});
document.addEventListener('visibilitychange', refresh);
setInterval(refresh, 30000);
load();
