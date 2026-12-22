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

/* ---------- bulutcha ---------- */
// Faqat ko'rinish: serverga ham, AI'ga ham so'rov yubormaydi.
const bulut = $('#bulut');
const maslahat = $('#maslahat');
const tinch = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const HINT_AFTER_MS = 20000;
const Bulut = {
  state: '', timer: 0, hintShown: false,
  look(x, y) { bulut.style.setProperty('--lx', x); bulut.style.setProperty('--ly', y); },
  /** '' (atrofga qaraydi) | 'oqiydi' | 'oylaydi' | 'xursand' */
  set(state, ms) {
    clearTimeout(this.timer);
    this.state = state;
    bulut.dataset.holat = state;
    if (state === 'oqiydi') this.look(0, 1.4);
    else if (state === 'oylaydi') this.look(.9, -1.3);
    else this.look(0, 0);
    if (ms) this.timer = setTimeout(() => this.set(''), ms);
  },
  hint(on) { maslahat.hidden = !on; },
};
// bo'sh turganda atrofga qaraydi
(function around() {
  if (!Bulut.state && !tinch) {
    const spots = [[0, 0], [-1.3, 0], [1.3, 0], [-1, -.8], [1, .9], [0, 1.2]];
    const [x, y] = spots[Math.floor(Math.random() * spots.length)];
    Bulut.look(x, y);
  }
  setTimeout(around, 1100 + Math.random() * 1700);
})();
/** O'quvchi jim qolsa, bir marta "Yordam kerakmi?" deydi. */
let idle = 0;
function waitForStudent() {
  clearTimeout(idle);
  Bulut.hint(false);
  idle = setTimeout(() => {
    if (Bulut.hintShown || chips.hidden || S.busy || input.value) return;
    Bulut.hintShown = true;
    Bulut.hint(true);
  }, HINT_AFTER_MS);
}
function offerHelp() {
  Bulut.hint(false);
  if (chips.hidden) return;
  chips.classList.remove('chaqir'); void chips.offsetWidth; chips.classList.add('chaqir');
}
bulut.addEventListener('click', () => { if (maslahat.hidden) Bulut.hint(true); else offerHelp(); });
maslahat.addEventListener('click', offerHelp);
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.bulut-joy')) waitForStudent(); });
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
  Bulut.set(on ? 'oylaydi' : '');
  if (on) Bulut.hint(false);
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
    list.append(bubble(m));
    toEnd();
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
  lock(true);
  input.value = ''; autosize();
  const mine = bubble({ role: 'student', text }, true);
  list.append(mine);
  const t = typing();
  thinking(true); list.append(t); toEnd();
  try {
    const d = await api('/ask', { text });
    mine.remove(); t.remove(); thinking(false);
    const closed = S.open && !d.open; // vazifa yopildi — bulutcha xursand bo'ladi
    await show(d.messages, false);
    composer(d.open);
    if (closed) Bulut.set('xursand', 2300);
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
input.addEventListener('input', () => { autosize(); Bulut.set('oqiydi', 1200); waitForStudent(); });
input.addEventListener('keydown', (e) => {
  // kompyuterda Enter yuboradi; telefonda Enter — yangi qator (yuborish tugmasi bor)
  if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); sendQuestion(input.value); }
});
form.addEventListener('submit', (e) => { e.preventDefault(); sendQuestion(input.value); });

/* ---------- boshlash ---------- */
function intro(d) {
  clear(list); hideFooter();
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
  clear(list); hideFooter();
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
  await show(d.messages, animate);
  composer(d.open);
  if (!animate) jumpToEnd();
}

async function load() {
  try { await render(await api('/chat'), false); } catch (e) { fail(e); }
}

/** New lines from the mentor arrive while the page is open (the push brings the student back here too). */
async function refresh() {
  if (S.busy || document.hidden || !TOKEN || list.querySelector('.bosh-karta')) return;
  try {
    const d = await api('/chat');
    if (d.enrolled) { await show(d.messages, true); composer(d.open); }
  } catch { /* the next tick tries again */ }
}

$('#btnOrqa').addEventListener('click', () => {
  if (history.length > 1) history.back(); else location.href = `/?t=${encodeURIComponent(TOKEN)}`;
});
document.addEventListener('visibilitychange', refresh);
setInterval(refresh, 30000);
load();
