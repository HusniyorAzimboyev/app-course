/* Uyga vazifa (kitob) — chatdagi AI ustoz bergan vazifalar ro'yxati va ularni bajarish.
 * Kurslar tab'idagi sahifa kaliti (?t=) bilan kiradi — ilovani yangilash shart emas. Javoblar serverda kodda
 * tekshiriladi. Savol-javob chatda qoladi. Barcha matnlar textContent bilan qo'yiladi (XSS yo'q). */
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
const view = $('#view');
const S = { task: null, data: null, answers: {}, graded: false, busy: false };

function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') e.style.cssText = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
}
const clear = (el) => { while (el.firstChild) el.removeChild(el.firstChild); };

function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.hidden = true; }, ms);
}
const msgOf = (e, fallback) => (e && e.data && e.data.message) || fallback;

async function api(path, body) {
  if (!TOKEN) throw Object.assign(new Error('token'), { status: 401 });
  const url = `${KAPI}/book-mentor/page${path}${body ? '' : `${path.includes('?') ? '&' : '?'}t=${encodeURIComponent(TOKEN)}`}`;
  const r = await fetch(url, body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, t: TOKEN }) }
    : undefined);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error('xato'), { status: r.status, data: { message: Array.isArray(d.message) ? '' : d.message } });
  return d;
}

/* ---------- ro'yxat ---------- */
function holat(emoji, title, text, btn) {
  clear(view);
  view.append(h('div', { class: 'karta holat' }, h('div', { class: 'e', text: emoji }), h('h2', { text: title }), h('p', { text }), btn || null));
}

async function load() {
  clear(view); view.append(h('div', { class: 'skelet' }), h('div', { class: 'skelet' }), h('div', { class: 'skelet' }));
  try { render(await api('/todo')); } catch (e) { xato(e); }
}

function xato(e) {
  if (e.status === 401) return holat('🔒', 'Sahifani qayta oching', 'Kurslar bo‘limidan qayta kiring — vazifalar shu yerda turibdi.');
  if (e.status === 403) return holat('📘', 'Tez orada', msgOf(e, 'Bu bo‘lim hozircha hamma uchun ochilmagan.'));
  holat('📡', 'Aloqa uzildi', 'Internetni tekshirib, qayta urinib ko‘ring.', h('button', { class: 'btn', type: 'button', onclick: load, text: 'Qayta urinish' }));
}

function render(d) {
  $('#kitobNom').textContent = (d.book && d.book.title) || 'Kitob';
  clear(view);
  if (!d.enrolled) {
    if (!d.book) return holat('📚', 'Kitob tez orada', 'Kitob tayyor bo‘lishi bilan vazifalar shu yerda chiqadi.');
    return view.append(h('div', { class: 'karta' },
      h('h2', { text: `Salom, ${d.name}!` }),
      h('p', { class: 'mut', text: 'Ustoz sizga kitobdan kichik vazifalar beradi: chatda yozadi, bu yerda esa ro‘yxati turadi. Javobingiz shu zahoti tekshiriladi.' }),
      h('button', { class: 'btn', type: 'button', style: 'margin-top:16px', text: 'Boshlaymiz', onclick: async (ev) => {
        ev.currentTarget.disabled = true;
        try { render(await api('/enroll', {})); } catch (e) { ev.currentTarget.disabled = false; toast(msgOf(e, 'Boshlab bo‘lmadi, qayta urinib ko‘ring')); }
      } })));
  }

  view.append(h('div', { class: 'qism', text: `Bajarish kerak${d.open.length ? ` · ${d.open.length}` : ''}` }));
  if (!d.open.length) {
    view.append(h('div', { class: 'karta holat' }, h('div', { class: 'e', text: '🙂' }), h('h2', { text: 'Hozircha vazifa yo‘q' }),
      h('p', { text: `${d.name}, yangi vazifani ustoz chatda yozadi — bu yerda ham ko‘rinadi.` })));
  } else {
    view.append(h('div', { class: 'ro' }, ...d.open.map(vazifaQator)));
  }
  if (d.done.length) {
    view.append(h('div', { class: 'qism', text: 'Bajarilgan' }), h('div', { class: 'ro' }, ...d.done.map(vazifaQator)));
  }
  view.append(h('p', { class: 'izoh', text: 'Savolingiz bo‘lsa — ustozga chatda yozing 💬' }));
}

function vazifaQator(t) {
  const done = t.status === 'done';
  return h('button', { class: `vz${done ? ' bajarilgan' : ''}`, type: 'button', onclick: () => openTask(t) },
    h('span', { class: 'belgi', 'aria-hidden': 'true', text: done ? '✓' : '' }),
    h('span', { class: 'matn' }, h('b', { text: t.instruction || `${t.mission}-mashq` }), h('span', { text: `${t.unit}-bo‘lim · ${t.unitTitle} · ${t.questions} ta savol` })),
    done && t.score != null ? h('span', { class: `ball${t.score < 60 ? ' past' : ''}`, text: `${t.score}%` }) : h('span', { class: 'o', 'aria-hidden': 'true', text: '›' }));
}

/* ---------- vazifani bajarish ---------- */
async function openTask(t) {
  S.task = t;
  try { S.data = await api(`/mission/${t.unit}/${t.mission}`); } catch (e) { return toast(msgOf(e, 'Ochib bo‘lmadi, qayta urinib ko‘ring')); }
  S.answers = {}; S.graded = false;
  $('#sheet').hidden = false; document.body.style.overflow = 'hidden';
  renderTask();
}
function closeTask() { $('#sheet').hidden = true; document.body.style.overflow = ''; load(); }
$('#btnYop').addEventListener('click', () => {
  if (!S.graded && filled() > 0 && !confirm('Chiqsangiz, yozganlaringiz saqlanmaydi. Chiqamizmi?')) return;
  closeTask();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#sheet').hidden) $('#btnYop').click(); });

const filled = () => S.data.items.filter((it) => (S.answers[it.n] || '').replace(/[|\s]/g, '') !== '').length;

function renderTask() {
  const d = S.data, body = $('#shBody'), foot = $('#shFoot');
  clear(body); clear(foot);
  $('#shTitle').textContent = `${d.unit}-bo‘lim · ${d.unitTitle}`;
  if (d.rule) {
    body.append(h('div', { class: 'qoida' }, h('b', { text: 'Qoida' }), h('div', { text: d.rule }),
      d.examples && d.examples.length ? h('div', { class: 'mis', text: d.examples.slice(0, 2).join('  ·  ') }) : null));
  }
  body.append(h('div', { class: 'topshiriq', text: d.instruction }));
  S.nodes = new Map();
  for (const it of d.items) {
    const kart = h('div', { class: 'savol' }, savolSatri(it));
    if (it.options && it.options.length) {
      const vs = h('div', { class: 'variantlar', role: 'group', 'aria-label': 'Variantlar' });
      for (const o of it.options) {
        vs.append(h('button', { class: 'variant', type: 'button', text: o, onclick: (ev) => {
          if (S.graded) return;
          S.answers[it.n] = o;
          vs.querySelectorAll('.variant').forEach((b) => { b.classList.toggle('tanlangan', b === ev.currentTarget); b.setAttribute('aria-pressed', String(b === ev.currentTarget)); });
          const slot = kart.querySelector('.slot'); if (slot) { slot.textContent = o; slot.classList.remove('bosh'); }
          sync();
        } }));
      }
      kart.append(vs);
    }
    S.nodes.set(it.n, kart); body.append(kart);
  }
  const btn = h('button', { class: 'btn', type: 'button', id: 'btnTekshir', text: 'Tekshirish', disabled: true, onclick: submit });
  foot.append(btn);
  function sync() {
    const k = filled();
    btn.disabled = k === 0 || S.busy;
    btn.textContent = k === d.items.length ? 'Tekshirish' : `Tekshirish (${k}/${d.items.length})`;
  }
  S.sync = sync; sync();
  const first = body.querySelector('input.gap'); if (first) setTimeout(() => first.focus({ preventScroll: true }), 80);
}

/** savol matni: "___" o'rniga yozish joyi; variantli savolda — bo'sh slot */
function savolSatri(it) {
  const row = h('div', { class: 'sb' }, h('span', { class: 'n', text: String(it.n) }));
  const text = h('div', { class: 'sm' });
  const parts = String(it.prompt || '').split(/_{2,}/);
  const hasOptions = it.options && it.options.length;
  const blanks = hasOptions ? 1 : Math.max(it.blanks || 1, parts.length - 1, 1);
  const vals = new Array(blanks).fill('');
  const push = () => { S.answers[it.n] = vals.map((v) => v.trim()).join(' | '); if (S.sync) S.sync(); };
  const mkInput = (i) => h('input', {
    class: 'gap', type: 'text', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'next',
    'aria-label': `${it.n}-savol, ${i + 1}-bo‘sh joy`, style: `--w:${blanks > 2 ? 70 : 96}px`,
    oninput: (ev) => { vals[i] = ev.target.value; push(); },
    onkeydown: (ev) => {
      if (ev.key !== 'Enter') return;
      ev.preventDefault();
      const all = [...document.querySelectorAll('#shBody input.gap')], k = all.indexOf(ev.target);
      if (all[k + 1]) all[k + 1].focus(); else { ev.target.blur(); const b = $('#btnTekshir'); if (b && !b.disabled) b.focus(); }
    },
  });
  if (hasOptions) {
    parts.forEach((p, i) => { text.append(p); if (i < parts.length - 1) text.append(h('span', { class: 'slot bosh', text: '___' })); });
    if (parts.length === 1) text.append(' ', h('span', { class: 'slot bosh', text: '___' }));
  } else if (parts.length === 1) {
    text.append(parts[0], ' ', mkInput(0));
  } else {
    let bi = 0;
    parts.forEach((p, i) => { text.append(p); if (i < parts.length - 1) text.append(mkInput(bi++)); });
    while (bi < blanks) text.append(' ', mkInput(bi++));
  }
  row.append(text);
  return row;
}

async function submit() {
  if (S.busy || S.graded) return;
  S.busy = true;
  const btn = $('#btnTekshir'); btn.disabled = true; btn.textContent = 'Tekshirilmoqda…';
  try {
    const r = await api('/answer', { unit: S.data.unit, mission: S.data.no, answers: S.answers });
    S.graded = true; S.busy = false;
    showResult(r);
  } catch (e) {
    S.busy = false; btn.disabled = false; btn.textContent = 'Tekshirish';
    toast(msgOf(e, 'Tekshirib bo‘lmadi — qayta bosing 🙏'));
  }
}

function showResult(r) {
  const body = $('#shBody'), foot = $('#shFoot');
  document.querySelectorAll('#shBody input, #shBody .variant').forEach((el) => { el.disabled = true; });
  for (const it of r.items) {
    const kart = S.nodes.get(it.n); if (!kart) continue;
    kart.classList.add(it.ok ? 'togri' : 'xato');
    kart.append(it.ok
      ? h('div', { class: 'javob t', text: '✓ To‘g‘ri' })
      : h('div', { class: 'javob x' }, 'To‘g‘ri javob: ', h('em', { text: String(it.answer || '').replace(/\s*\|\s*/g, ', ') })));
  }
  const nom = r.score === 100 ? 'Hammasi to‘g‘ri, barakalla!' : r.score >= 60 ? 'Yaxshi natija' : 'Yana bir urinib ko‘ramizmi?';
  const izoh = r.score === 100 ? 'Vazifa bajarildi ✓' : r.score >= 60 ? 'Xatolarni ko‘rib chiqing — vazifa bajarildi ✓' : 'Qoidani yana bir o‘qib, qayta urinib ko‘rishingiz mumkin.';
  body.prepend(h('div', { class: 'natija', role: 'status' }, h('h3', { text: nom }), h('p', { text: `${r.correct} / ${r.total} to‘g‘ri (${r.score}%) · ${izoh}` })));
  body.scrollTo({ top: 0 });
  clear(foot);
  if (r.score < 100) foot.append(h('button', { class: 'btn och', type: 'button', text: 'Qayta urinish', onclick: () => { S.answers = {}; S.graded = false; renderTask(); } }));
  foot.append(h('button', { class: 'btn', type: 'button', text: 'Ro‘yxatga qaytish', onclick: closeTask }));
}

/* ---------- orqaga: Kurslar sahifasiga ---------- */
$('#btnOrqa').addEventListener('click', () => { location.href = TOKEN ? `/?t=${encodeURIComponent(TOKEN)}` : '/'; });

load();
