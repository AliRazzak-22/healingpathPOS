/* ═══════════════════════════════════════════════════════════════════
   نظام مبيعات صيدلية درب الشفاء — النواة البرمجية الكاملة
   البنية: Offline-First (IndexedDB) + مزامنة Firebase + أرشفة ذكية
   ═══════════════════════════════════════════════════════════════════ */
'use strict';

/* ───────────────────────── 1) أدوات عامة ───────────────────────── */
const $  = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}-${Math.random().toString(36).slice(2, 12)}`);
const DEVICE_ID = (() => { let d = localStorage.getItem('ds_device'); if (!d) { d = uid(); localStorage.setItem('ds_device', d); } return d; })();

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (let kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(kid));
  }
  return el;
}
const fmt  = n => (Math.round((+n || 0) * 100) / 100).toLocaleString('en-US');
const num  = v => { const n = parseFloat(v); return isNaN(n) ? 0 : n; };
const DAYS = ['الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'];
const pad2 = n => String(n).padStart(2, '0');
function dateStr(ts = Date.now()) { const d = new Date(ts); return `${d.getFullYear()}-${pad2(d.getMonth()+1)}-${pad2(d.getDate())}`; }
/* أول يوم وآخر يوم في الشهر الحالي (يُحسب لحظة الضغط) */
function monthRange(d = new Date()) { return [dateStr(new Date(d.getFullYear(), d.getMonth(), 1).getTime()), dateStr(new Date(d.getFullYear(), d.getMonth() + 1, 0).getTime())]; }
function timeStr(ts = Date.now()) { const d = new Date(ts); const h24 = d.getHours(); const h12 = h24 % 12 || 12; return `${pad2(h12)}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())} ${h24 < 12 ? 'صباحاً' : 'مساءً'}`; }
function fmtDate(ts) { if (!ts) return '—'; const d = new Date(ts); return `${pad2(d.getDate())}/${pad2(d.getMonth()+1)}/${d.getFullYear()}`; }
function fmtTime(ts) { return ts ? timeStr(ts).replace(/^(\d{2}:\d{2}):\d{2}( .*)$/, '$1$2') : '—'; }
function dayName(ts = Date.now()) { return DAYS[new Date(ts).getDay()]; }
const InvoiceDateTime = (() => {
  const digits = s => String(s == null ? '' : s)
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0))
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)).trim();
  function parse(value, time) {
    let v = digits(value), t = digits(time == null ? '' : time);
    if (!v) return null;
    if (!t && /^\d{4}-\d{1,2}-\d{1,2}T\d{1,2}:\d{2}/.test(v)) { t = v.slice(11); v = v.slice(0, 10); }
    let y, m, d, hasTime = false, hh = 0, mm = 0;
    if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(v)) {
      const parts = v.split('-').map(Number);
      y = parts[0]; m = parts[1]; d = parts[2];
    } else if (/^\d{1,2}[/.-]\d{1,2}[/.-]\d{4}$/.test(v)) {
      const parts = v.split(/[/.-]/).map(Number);
      d = parts[0]; m = parts[1]; y = parts[2];
    } else return null;
    if (y >= 0 && y < 100) y += 2000;
    const tm = /(?:[T\s]|^)(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i.exec(t || v);
    if (tm) {
      hh = +tm[1]; mm = +tm[2];
      if (/PM/i.test(tm[4] || '') && hh < 12) hh += 12;
      if (/AM/i.test(tm[4] || '') && hh === 12) hh = 0;
      hasTime = true;
    }
    if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31 || hh > 23 || mm > 59 || +(tm && tm[3] || 0) > 59) return null;
    const dt = new Date(y, m - 1, d, hh, mm, +(tm && tm[3] || 0));
    if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
    return { ts: dt.getTime(), timeKnown: hasTime };
  }
  const valid = ts => Number.isFinite(+ts) && +ts > 0 && !isNaN(new Date(+ts).getTime()) ? Math.round(+ts) : null;
  const inputValue = ts => { const n = valid(ts); if (!n) return ''; const d = new Date(n); return `${dateStr(n)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
  const fields = (ts, known = true) => { const n = valid(ts); return n ? { invoiceTs: n, invoiceDate: dateStr(n), invoiceTime: known ? timeStr(n) : '', invoiceTimeKnown: !!known } : { invoiceTs: null, invoiceDate: '', invoiceTime: '', invoiceTimeKnown: false }; };
  const display = (doc, withTime = true) => {
    const ts = valid(doc && doc.invoiceTs);
    if (!ts) return '—';
    return `${fmtDate(ts)}${withTime && (!doc || doc.invoiceTimeKnown !== false) ? ' • ' + fmtTime(ts) : ''}`;
  };
  const compare = (a, b) => { const x = valid(a), y = valid(b); return x && y ? x - y : x ? -1 : y ? 1 : 0; };
  return { parse, valid, inputValue, fields, display, compare };
})();
function purchaseInvoiceField(get, set, disabled = false) {
  const input = h('input', { type: 'datetime-local', value: InvoiceDateTime.inputValue(get()), disabled,
    title: 'تاريخ ووقت القائمة عند المذخر — مستقل عن وقت الحفظ بالنظام',
    style: { border: '1px solid var(--line)', borderRadius: '8px', padding: '7px', fontWeight: 800, background: 'var(--white)', color: 'var(--ink)' } });
  const clear = h('button', { class: 'mini-btn n', type: 'button', disabled, title: 'مسح تاريخ القائمة', onclick: () => { input.value = ''; set(null, false); } }, 'مسح');
  const apply = () => { const p = InvoiceDateTime.parse(input.value, ''); set(p ? p.ts : null, !!(p && p.timeKnown)); };
  input.addEventListener('input', apply);
  input.addEventListener('change', apply);
  return h('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, input, clear);
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cur = () => state.settings.currency || 'د.ع';
/* شارة الشركة المصنعة — تلاصق اسم البراند كنص واحد أينما عُرض */
const coTag = p => p && p.company ? h('small', { class: 'co-tag' }, p.company) : null;

/* ★ عداد تصاعدي/تنازلي ناعم لأرقام المجاميع — يتحرك تدريجياً (خصوصاً عند الخصم) بدل القفز المباشر */
const _animState = new WeakMap();
function animNum(node, val, suffix = '') {
  if (!node) return;
  val = Math.round((+val || 0) * 100) / 100;
  let st = _animState.get(node);
  if (!st) { st = { cur: 0, raf: 0 }; _animState.set(node, st); }
  cancelAnimationFrame(st.raf);
  if (st.cur === val) { node.textContent = fmt(val) + suffix; return; }
  const from = st.cur, diff = val - from, t0 = performance.now(), dur = 750;
  const step = now => {
    if (!node.isConnected) { st.raf = 0; return; }
    const k = Math.min(1, (now - t0) / dur);
    if (k >= 1) { st.cur = val; node.textContent = fmt(val) + suffix; return; }
    const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; /* easeInOutCubic */
    st.cur = from + diff * e;
    node.textContent = ((Math.round(st.cur) || 0).toLocaleString('en-US')) + suffix;
    st.raf = requestAnimationFrame(step);
  };
  st.raf = requestAnimationFrame(step);
}
const animSpan = (val, suffix = '') => { const s = h('span', {}, fmt(0) + suffix); animNum(s, val, suffix); return s; };

/* ★ أسهم المبالغ: 250 لكل نقرة، والحركة لا تعدّل القيمة الحقيقية حتى لا تضيع النقرات السريعة */
const MONEY_STEP = 250;
const _moneyInputState = new WeakMap();
const normalizeMoneyText = value => String(value ?? '')
  .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
  .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
  .replace(/,/g, '').replace(/[^\d.-]/g, '');
function moneyInputValue(input) { return num(normalizeMoneyText(input.value)); }
function setMoneyInputValue(input, value) {
  input.value = input.classList.contains('formatted-money-input') ? fmt(value) : value;
  if (input.getAttribute('role') === 'spinbutton') {
    input.setAttribute('aria-valuenow', String(value));
    input.setAttribute('aria-valuetext', fmt(value));
  }
}
/* ★ الصفر الوهمي: الحقل الفارغ يبقى فارغاً فيظهر الـ placeholder وحده،
   ولا ينكتب «0» حقيقي يلتصق بأول رقم يكتبه الصيدلي (1000 تصير 01000). */
function clearMoneyInput(input) {
  if (!input) return;
  input.value = '';
  if (input.getAttribute('role') === 'spinbutton') {
    input.setAttribute('aria-valuenow', '0');
    input.setAttribute('aria-valuetext', fmt(0));
  }
}
const isBlankMoneyInput = input => String((input && input.value) ?? '').trim() === '';
function formatMoneyInput(input) {
  const caret = input.selectionStart ?? input.value.length;
  const before = normalizeMoneyText(input.value.slice(0, caret));
  const raw = normalizeMoneyText(input.value);
  const match = raw.match(/^-?\d*(?:\.\d{0,2})?/);
  const text = match ? match[0] : '';
  if (!text || text === '-' || text === '.') {
    input.value = text;
    input.setSelectionRange(text.length, text.length);
    return;
  }
  const negative = text.startsWith('-');
  const [wholeRaw, decimalRaw] = text.replace('-', '').split('.');
  const whole = (wholeRaw.replace(/^0+(?=\d)/, '') || '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const formatted = (negative ? '-' : '') + whole + (text.includes('.') ? '.' + (decimalRaw || '') : '');
  input.value = formatted;
  let nextCaret = formatted.length;
  if (before.includes('.')) {
    const dot = formatted.indexOf('.');
    nextCaret = dot >= 0 ? dot + 1 : formatted.length;
  } else {
    const digits = before.replace(/\D/g, '').length;
    if (!digits) nextCaret = negative ? 1 : 0;
    else {
      let seen = 0;
      for (let i = 0; i < formatted.length; i++) {
        if (/\d/.test(formatted[i]) && ++seen === digits) { nextCaret = i + 1; break; }
      }
    }
  }
  input.setSelectionRange(nextCaret, nextCaret);
}
function moneyInput(attrs = {}) {
  const input = h('input', { ...attrs, type: 'number', step: MONEY_STEP, inputmode: 'decimal' });
  return setupMoneyInput(input);
}
function formattedMoneyInput(attrs = {}) {
  const input = h('input', { ...attrs, type: 'text', inputmode: 'decimal', autocomplete: 'off' });
  input.classList.add('formatted-money-input');
  if (!isBlankMoneyInput(input)) setMoneyInputValue(input, moneyInputValue(input));
  setupMoneyInput(input);
  input.addEventListener('input', () => formatMoneyInput(input));
  return input;
}
function moneyStepButtons(input) {
  const wrap = h('div', { class: 'money-spinner' });
  [1, -1].forEach(dir => {
    const button = h('button', {
      type: 'button', class: 'money-step', 'data-money-dir': String(dir), disabled: input.disabled,
      'aria-label': dir > 0 ? 'زيادة المبلغ 250' : 'تقليل المبلغ 250',
      title: dir > 0 ? 'زيادة 250' : 'تقليل 250',
      onmousedown: e => e.preventDefault(),
      onclick: e => { e.preventDefault(); input.focus(); stepMoneyInput(input, dir); }
    });
    wrap.append(button);
  });
  return wrap;
}
function setupMoneyInput(input) {
  const formatted = input && input.type === 'text' && input.classList.contains('formatted-money-input');
  if (!input || (!formatted && input.type !== 'number') || _moneyInputState.has(input)) return input;
  if (!formatted) input.step = String(MONEY_STEP);
  input.classList.add('money-input');
  input.dataset.moneyStep = String(MONEY_STEP);
  input.setAttribute('role', 'spinbutton');
  if (input.hasAttribute('min')) input.setAttribute('aria-valuemin', input.getAttribute('min'));
  if (input.hasAttribute('max')) input.setAttribute('aria-valuemax', input.getAttribute('max'));
  if (isBlankMoneyInput(input)) clearMoneyInput(input);
  else setMoneyInputValue(input, moneyInputValue(input));
  if (!input.title) input.title = `كل نقرة على السهم تغيّر المبلغ ${MONEY_STEP} ${cur()}`;
  const ms = { visual: moneyInputValue(input), raf: 0, echo: null, textFill: input.style.webkitTextFillColor, textColor: input.style.color };
  _moneyInputState.set(input, ms);
  input.addEventListener('keydown', e => {
    if (input.disabled || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    stepMoneyInput(input, e.key === 'ArrowUp' ? 1 : -1);
  });
  if (!formatted) input.addEventListener('mousedown', e => {
    if (input.disabled || e.button !== 0) return;
    const r = input.getBoundingClientRect();
    const rtl = getComputedStyle(input).direction === 'rtl';
    const onArrow = rtl ? e.clientX <= r.left + 18 : e.clientX >= r.right - 18;
    if (!onArrow || e.clientY < r.top || e.clientY > r.bottom) return;
    e.preventDefault(); e.stopImmediatePropagation();
    input.focus();
    stepMoneyInput(input, e.clientY < r.top + r.height / 2 ? 1 : -1);
  }, true);
  return input;
}
function stepMoneyInput(input, dir) {
  if (!input || input.disabled) return;
  setupMoneyInput(input);
  const old = moneyInputValue(input);
  let next = Math.round((old + dir * MONEY_STEP) * 100) / 100;
  const min = input.getAttribute('min'), max = input.getAttribute('max');
  if (min !== null) next = Math.max(next, num(min));
  if (max !== null) next = Math.min(next, num(max));
  if (next === old) return;
  setMoneyInputValue(input, next);
  animateMoneyInput(input, next, old);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}
function animateMoneyInput(input, target, old) {
  const ms = _moneyInputState.get(input);
  if (!ms || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const hadEcho = !!ms.echo;
  const restore = () => {
    input.style.webkitTextFillColor = ms.textFill;
    input.style.color = ms.textColor;
    input.classList.remove('is-counting');
  };
  cancelAnimationFrame(ms.raf);
  if (ms.echo) ms.echo.remove();
  if (hadEcho) restore();
  const from = hadEcho ? ms.visual : old, diff = target - from, t0 = performance.now(), dur = 750;
  const baseColor = getComputedStyle(input).color;
  input.style.webkitTextFillColor = 'transparent';
  input.style.color = 'transparent';
  const echo = h('span', { class: 'money-count', 'aria-hidden': 'true' });
  document.body.append(echo);
  ms.echo = echo;
  const savedEcho = echo;
  const place = () => {
    if (!input.isConnected || ms.echo !== savedEcho) return false;
    const r = input.getBoundingClientRect(), rtl = getComputedStyle(input).direction === 'rtl';
    const reserve = input.classList.contains('formatted-money-input') ? 28 : 18;
    const left = r.left + (rtl ? reserve : 0);
    Object.assign(echo.style, { left: left + 'px', top: r.top + 'px', width: Math.max(20, r.width - reserve) + 'px', height: r.height + 'px' });
    const cs = getComputedStyle(input);
    echo.style.fontFamily = cs.fontFamily;
    echo.style.fontSize = cs.fontSize;
    echo.style.fontWeight = cs.fontWeight;
    echo.style.fontStyle = cs.fontStyle;
    echo.style.lineHeight = cs.lineHeight;
    echo.style.letterSpacing = cs.letterSpacing;
    echo.style.color = baseColor;
    input.classList.add('is-counting');
    return true;
  };
  const step = now => {
    if (ms.echo !== savedEcho) return;
    if (!input.isConnected || moneyInputValue(input) !== target) {
      echo.remove(); restore(); ms.echo = null; ms.raf = 0; return;
    }
    place();
    const k = Math.min(1, (now - t0) / dur);
    const eased = k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    ms.visual = from + diff * eased;
    echo.textContent = fmt(Math.round(ms.visual));
    if (k >= 1) {
      ms.visual = target; echo.remove(); restore(); ms.echo = null; ms.raf = 0;
    } else ms.raf = requestAnimationFrame(step);
  };
  if (!place()) { echo.remove(); restore(); ms.echo = null; return; }
  ms.raf = requestAnimationFrame(step);
}

/* ───────────────────────── 1-ب) الأمن: PBKDF2 + حارس التخمين + صور آمنة ───────────────────────── */
const PBKDF2_ITER = 150000; // قوة التجزئة — ارفعها إلى 250000 إن كانت أجهزتك حديثة
const _b64e = b => btoa(String.fromCharCode(...new Uint8Array(b)));
const _b64d = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function pbkdf2(pass, saltB64, iter = PBKDF2_ITER) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(pass)), 'PBKDF2', false, ['deriveBits']);
  return _b64e(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: _b64d(saltB64), iterations: iter }, k, 256));
}
async function setPassword(acc, pass) { // يخزّن بصمة + ملحاً عشوائياً فقط — لا نص صريح أبداً
  acc.passSalt = _b64e(crypto.getRandomValues(new Uint8Array(16)));
  acc.passIter = PBKDF2_ITER;
  acc.passHash = await pbkdf2(pass, acc.passSalt, acc.passIter);
  delete acc.password;
  acc.mustChangePass = false;
}
async function verifyPassword(acc, pass) {
  if (acc.passHash) return (await pbkdf2(pass, acc.passSalt, acc.passIter || PBKDF2_ITER)) === acc.passHash;
  if (acc.password != null) { // حساب قديم بنص صريح: تحقق ثم ترحيل فوري للبصمة
    if (String(pass) !== String(acc.password)) return false;
    await setPassword(acc, pass);
    await save('accounts', acc);
    return true;
  }
  return false;
}
/* حارس التخمين: 5 محاولات فاشلة → قفل مؤقت يتضاعف (30ث ثم 60ث ثم 120ث… بحد أقصى 10 دقائق) */
const loginGuard = {};
const guardWait = id => { const g = loginGuard[id]; return g && g.lockUntil > Date.now() ? Math.ceil((g.lockUntil - Date.now()) / 1000) : 0; };
function guardFail(id) {
  const g = loginGuard[id] = loginGuard[id] || { fails: 0, lockUntil: 0 };
  g.fails++;
  if (g.fails >= 5) g.lockUntil = Date.now() + Math.min(600, 30 * 2 ** (g.fails - 5)) * 1000;
  return guardWait(id);
}
const guardOK = id => { delete loginGuard[id]; };
/* صورة الحساب تُبنى عبر DOM وتُقبل فقط إن كانت data:image حقيقية — يقفل ثغرة XSS في acc.photo */
const SAFE_PHOTO = /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;
function avatarNode(acc) {
  const w = document.createElement('span');
  w.style.cssText = 'display:inline-flex;width:100%;height:100%;border-radius:50%;overflow:hidden;align-items:center;justify-content:center;flex:none';
  if (acc && acc.photo && SAFE_PHOTO.test(acc.photo) && acc.photo.length <= 4 * 1024 * 1024) {
    const img = document.createElement('img');
    img.alt = ''; img.draggable = false; img.style.cssText = 'width:100%;height:100%;object-fit:cover';
    img.src = acc.photo; w.append(img);
  } else {
    /* الافتراضي: شعار الصيدلية logo.svg — وإن تعذّر تحميله يسقط على الرسم الطبي القديم */
    const img = document.createElement('img');
    img.alt = ''; img.draggable = false; img.style.cssText = 'width:100%;height:100%;object-fit:cover';
    img.src = 'logo.svg';
    img.onerror = () => { img.remove(); w.innerHTML = avatarSVG(acc && acc.gender); };
    w.append(img);
  }
  return w;
}
function readAvatarFile(fileInp, cb) { // تحقق موحّد لصور الحسابات المرفوعة
  const f = fileInp.files[0]; if (!f) return;
  if (!/^image\/(png|jpe?g|webp|gif)$/i.test(f.type)) return toast('اختر ملف صورة فقط (PNG / JPG / WebP)', 'r');
  if (f.size > 2.5 * 1024 * 1024) return toast('الصورة كبيرة — الحد الأقصى 2.5MB', 'r');
  const r = new FileReader();
  r.onload = () => cb(r.result);
  r.readAsDataURL(f);
}

/* ───────────────────────── 2) الأيقونات SVG ───────────────────────── */
const IC = (p, vb='0 0 24 24') => `<svg class="ic" viewBox="${vb}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
const ICONS = {
  print:    IC('<path d="M6 9V3h12v6"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8" rx="1.5"/>'),
  pos:      IC('<circle cx="9" cy="21" r="1.6"/><circle cx="19" cy="21" r="1.6"/><path d="M2.5 3h2l2.6 12.4a2 2 0 0 0 2 1.6h9.7a2 2 0 0 0 2-1.6L22.5 7H6"/>'),
  report:   IC('<path d="M3 3v18h18"/><path d="M7 15l4-5 3.5 3.5L19 8"/><circle cx="19" cy="8" r="1.4" fill="currentColor"/>'),
  store:    IC('<path d="M21 8l-9-5-9 5v8l9 5 9-5z"/><path d="M3.5 8.5L12 13l8.5-4.5M12 13v8"/>'),
  purchase: IC('<path d="M1.5 4h13v12h-13z"/><path d="M14.5 8h4l3.5 4v4h-8"/><circle cx="6" cy="18.5" r="1.8"/><circle cx="17.5" cy="18.5" r="1.8"/>'),
  suppliers:IC('<circle cx="9" cy="8" r="3.4"/><path d="M2.5 20c.7-3.6 3.4-5.5 6.5-5.5s5.8 1.9 6.5 5.5"/><circle cx="17.5" cy="9.5" r="2.6"/><path d="M16 14.6c2.9.3 5 2.1 5.5 5.4"/>'),
  settings: IC('<circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.55-1 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.09a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55h.09a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.09a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.55 1z"/>'),
  plus:     IC('<path d="M12 5v14M5 12h14"/>'),
  search:   IC('<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>'),
  filter:   IC('<path d="M3 5h18l-7 8.2V20l-4 1.6v-8.4z"/>'),
  edit:     IC('<path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z"/>'),
  trash:    IC('<path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/>'),
  eye:      IC('<path d="M1.5 12S5.5 4.5 12 4.5 22.5 12 22.5 12 18.5 19.5 12 19.5 1.5 12 1.5 12z"/><circle cx="12" cy="12" r="3"/>'),
  dollar:   IC('<circle cx="12" cy="12" r="9.5"/><path d="M12 6.5v11M15.5 9c-.7-1-1.9-1.5-3.5-1.5-2 0-3.2 1-3.2 2.5 0 3.5 7 1.7 7 5 0 1.6-1.4 2.5-3.5 2.5-1.8 0-3.1-.7-3.8-1.8"/>'),
  pill:     IC('<rect x="3" y="9" width="18" height="7" rx="3.5" transform="rotate(-45 12 12)"/><path d="M8.5 8.5l7 7"/>'),
  close:    IC('<path d="M18 6L6 18M6 6l12 12"/>'),
  user:     IC('<circle cx="12" cy="8" r="4"/><path d="M4 21c.9-4.4 4.2-6.5 8-6.5s7.1 2.1 8 6.5"/>'),
  logout:   IC('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5M21 12H9"/>'),
  check:    IC('<path d="M20 6L9 17l-5-5"/>'),
  warn:     IC('<path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>'),
  camera:   IC('<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>'),
  cash:     IC('<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M6 12h.01M18 12h.01"/>'),
  card:     IC('<rect x="2" y="5" width="20" height="14" rx="2.5"/><path d="M2 10h20M6 15h4"/>'),
  clock:    IC('<circle cx="12" cy="12" r="9.5"/><path d="M12 7v5l3.5 2"/>'),
  box:      IC('<path d="M21 8l-9-5-9 5v8l9 5 9-5z"/><path d="M3.5 8.5L12 13l8.5-4.5M12 13v8"/>'),
  star:     IC('<path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4 6.1 20.5l1.2-6.5L2.5 9.4l6.6-.9z"/>'),
  barcode:  IC('<path d="M3 5v14M7 5v14M10 5v14M13 5v10M16 5v14M19 5v10M21 5v14"/>'),
  refresh:  IC('<path d="M23 4v6h-6M1 20v-6h6"/><path d="M3.5 9a9 9 0 0 1 14.9-3.4L23 10M1 14l4.6 4.4A9 9 0 0 0 20.5 15"/>'),
  download: IC('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>'),
  upload:   IC('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>'),
  lock:     IC('<rect x="4" y="11" width="16" height="10" rx="2.5"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
  history:  IC('<path d="M3 3v5h5"/><path d="M3.05 13a9 9 0 1 0 .5-5L3 8"/><path d="M12 7v5l3.5 2"/>'),
  receipt:  IC('<path d="M5 2h14v20l-2.3-1.5L14.4 22l-2.4-1.5L9.6 22l-2.3-1.5L5 22z"/><path d="M9 7h6M9 11h6M9 15h4"/>'),
  users:    IC('<circle cx="9" cy="8" r="3.4"/><path d="M2.5 20c.7-3.6 3.4-5.5 6.5-5.5s5.8 1.9 6.5 5.5"/><circle cx="17.5" cy="9.5" r="2.6"/><path d="M16 14.6c2.9.3 5 2.1 5.5 5.4"/>'),
  gift:     IC('<path d="M20 12v7.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19.5V12"/><rect x="2" y="7.5" width="20" height="4.5" rx="1.2"/><path d="M12 7.5V21"/><path d="M12 7.5H7.6a2.05 2.05 0 1 1 0-4.1C10.4 3.4 12 7.5 12 7.5z"/><path d="M12 7.5h4.4a2.05 2.05 0 1 0 0-4.1C13.6 3.4 12 7.5 12 7.5z"/>'),
  paper:    IC('<path d="M14 2.5H6.5A1.5 1.5 0 0 0 5 4v16a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 20V7.5z"/><path d="M14 2.5V8h5"/><path d="M8.5 13h7M8.5 16.5h7M8.5 9.5h3"/>'),
  minimize: IC('<path d="M12 4v9"/><path d="M6 18h12"/>'),
};
const icon = n => ICONS[n] || ICONS.box;

/* ───────────────────────── 3) قاعدة البيانات المحلية (IndexedDB) ─────────────────────────
   صخرة صلبة: كل عملية تُحفظ محلياً فوراً قبل أي شيء، والمزامنة لاحقاً.
   معرفات فريدة عالمياً تمنع أي تعارض حتى مع بيع متزامن من جهازين.      */
const DB = (() => {
  const NAME = 'darb_alshifa_db', VER = 7; // v7: + جدول stocktakes (الجرد السنوي والمسودات)
  const STORES = ['accounts','products','sales','purchases','suppliers','payments','customers','bonuses','wastes','stocktakes','scans','settings','meta','outbox'];
  let db = null;
  const wrap = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
  function open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open(NAME, VER);
      r.onupgradeneeded = e => {
        const d = e.target.result;
        STORES.forEach(s => { if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' }); });
      };
      r.onsuccess = () => { db = r.result; res(db); };
      r.onerror = () => rej(r.error);
    });
  }
  const store = (s, m = 'readonly') => db.transaction(s, m).objectStore(s);
  return {
    open,
    put:    (s, v)    => ActionHistory.write(s, v.id, v, () => wrap(store(s, 'readwrite').put(v))),
    get:    (s, id)   => wrap(store(s).get(id)),
    all:    (s)       => wrap(store(s).getAll()),
    del:    (s, id)   => ActionHistory.remove(s, id, () => wrap(store(s, 'readwrite').delete(id))),
    clear:  (s)       => ActionHistory.clearStore(s, () => wrap(store(s, 'readwrite').clear())),
    bulk: async (s, arr) => ActionHistory.bulk(s, arr, async () => { for (const v of arr) await wrap(store(s, 'readwrite').put(v)); }),
  };
})();

/* ───────────────────────── 4) الحالة المركزية ───────────────────────── */
const state = {
  accounts: [], products: [], sales: [], purchases: [],
  suppliers: [], payments: [], customers: [],
  bonuses: [], wastes: [], stocktakes: [],
  settings: {}, session: null, customerId: null,
};

/* أشهر 30 شركة أدوية في السوق العراقي — تُزرع تلقائياً وتتعلم الشركات الجديدة */
const DEFAULT_COMPANIES = [
  { name: 'بايونير (Pioneer)', country: 'العراق' },
  { name: 'سامراء (SDI)', country: 'العراق' },
  { name: 'أواميديكا (Awamedica)', country: 'العراق' },
  { name: 'الجزيرة (Al-Jazeera)', country: 'العراق' },
  { name: 'هيكما (Hikma)', country: 'الأردن' },
  { name: 'دار الدواء (Dar Al Dawa)', country: 'الأردن' },
  { name: 'جلفار (Julphar)', country: 'الإمارات' },
  { name: 'سبيماكو (SPIMACO)', country: 'السعودية' },
  { name: 'جمجوم (Jamjoom)', country: 'السعودية' },
  { name: 'تبوك (Tabuk)', country: 'السعودية' },
  { name: 'أمون (Amoun)', country: 'مصر' },
  { name: 'إيبيكو (EPICO)', country: 'مصر' },
  { name: 'فاركو (Pharco)', country: 'مصر' },
  { name: 'بيليم (Bilim)', country: 'تركيا' },
  { name: 'عبدي إبراهيم (Abdi Ibrahim)', country: 'تركيا' },
  { name: 'وورلد ميديسن (World Medicine)', country: 'تركيا' },
  { name: 'نوبل (Nobel)', country: 'تركيا' },
  { name: 'مايكرو لابس (Micro Labs)', country: 'الهند' },
  { name: 'براون آند بيرك (Brown & Burk)', country: 'الهند' },
  { name: 'سيبلاز (Cipla)', country: 'الهند' },
  { name: 'أوروبيندو (Aurobindo)', country: 'الهند' },
  { name: 'صن فارما (Sun Pharma)', country: 'الهند' },
  { name: 'زايدوس (Zydus)', country: 'الهند' },
  { name: 'أجنتا (Ajanta)', country: 'الهند' },
  { name: 'ماكليودز (Macleods)', country: 'الهند' },
  { name: 'استرازينيكا (AstraZeneca)', country: 'بريطانيا' },
  { name: 'جلاكسو (GSK)', country: 'بريطانيا' },
  { name: 'سانوفي (Sanofi)', country: 'فرنسا' },
  { name: 'نوفارتس (Novartis)', country: 'سويسرا' },
  { name: 'باير (Bayer)', country: 'ألمانيا' },
];

const DEFAULT_SETTINGS = {
  id: 'app', pharmacyName: 'صيدلية درب الشفاء', profitPct: 30, lowStock: 10,
    currency: 'د.ع', geminiKey: '', unitNames: ['قطعة','باكيت','شريط','كرتون','علبة','قنينة','أمبول','فيال','كيس','لفافة'],
    formNames: ['Tab','Cap','Amp','Vial','Gum','Syrup','Susp','Supp'],
  generatedBarcode: 0,
  printer: { name: '', w: 38, h: 25 }, // ★ طابعة الملصقات: الاسم + الأبعاد بالمم (افتراضي Xprinter 38×25)
  invoicePrinter: { name: '' },        // ★ طابعة فواتير 80مم (فارغ = الطابعة الافتراضية للنظام)
  printInvoice: true,                  // ★ طباعة الفاتورة تلقائياً بعد كل بيع (تُبدَّل من مفتاح نقطة البيع)
  invoiceDesign: null,                 // ★ تصميم الفاتورة من «استوديو التصميم» (فارغ = التصميم الافتراضي)
};
const findAcc  = id => state.accounts.find(a => a.id === id);
const findProd = id => state.products.find(p => p.id === id && !p.deleted);

/* ★ إجراءات المنتج الموحّدة: عرض / تعديل / حذف */
function productActions(p, tab, extra = []) {
  const inCart = tab && (tab.type === 'pos' || tab.type === 'purchase');
  const canDelete = tab && tab.type === 'inventory';
  const dz = (tab && tab.type === 'pos' && typeof DoseCalc !== 'undefined') ? DoseCalc.button(p) : null;
  return h('div', { class: 'row-act' },
    dz,
    h('button', { class: 'icon-btn view', title: 'تفاصيل وحركة المادة', html: icon('eye'),
      onpointerdown: () => { if (inCart) captureCartView(tab); },
      onclick: () => openTab('details', inCart ? { productId: p.id, returnTab: tab.id } : { productId: p.id }) }),
    h('button', { class: 'icon-btn edit', title: 'تعديل المنتج', html: icon('edit'),
      onpointerdown: () => { if (inCart) captureCartView(tab); },
      onclick: () => {
        if (inCart && !tab.state.cartView) captureCartView(tab);
        openTab('product', inCart ? { productId: p.id, returnTab: tab.id, editOnly: true } : { productId: p.id });
      } }),
    canDelete ? h('button', { class: 'icon-btn del', title: 'حذف المنتج من النظام', html: icon('trash'),
      onclick: () => deleteProductEverywhere(p) }) : null,
    extra);
}
function syncProductEverywhere(f) {
  for (const t of tabs) {
    const s = t.state || {};
    if (t.type === 'pos' && Array.isArray(s.cart)) {
      let hit = false;
      s.cart.forEach(it => {
        if (it.productId !== f.id) return;
        hit = true;
        const nextUnit = Math.min(it.unitIdx, f.units.length - 1);
        const unitChanged = nextUnit !== it.unitIdx;
        it.name = f.brandName;
        it.unitIdx = nextUnit;
        if (unitChanged) it.saleOverride = false;
        if (!it.saleOverride) it.sale = salePerUnit(f, it.unitIdx);
        it.cost = costPerUnit(f, it.unitIdx);
      });
      if (hit) { s.renderCart && s.renderCart(); s.renderTotals && s.renderTotals(); }
    } else if (t.type === 'purchase' && Array.isArray(s.items)) {
      let hit = false;
      s.items.forEach(it => { if (it.productId !== f.id) return; hit = true;
        it.name = f.brandName; it.unitIdx = Math.min(it.unitIdx, f.units.length - 1); });
      if (hit) { s.renderItems && s.renderItems(); s.drawTotals && s.drawTotals(); }
    }
  }
}
async function deleteProductEverywhere(p) {
  return ActionHistory.perform('حذف مادة', null, async () => {
  const yes = await confirmBox(`حذف «${p.brandName}» من المخزن؟ (تبقى حركاته السابقة محفوظة)`, { danger: true, okLabel: 'حذف' });
  if (!yes) return false;
  p.deleted = true;
  await save('products', p);
  for (const t of tabs) {
    const s = t.state || {};
    if (t.type === 'pos' && Array.isArray(s.cart) && s.cart.some(it => it.productId === p.id)) {
      s.cart = s.cart.filter(it => it.productId !== p.id);
      s.renderCart && s.renderCart(); s.renderTotals && s.renderTotals();
    } else if (t.type === 'purchase' && Array.isArray(s.items) && s.items.some(it => it.productId === p.id)) {
      s.items = s.items.filter(it => it.productId !== p.id);
      s.renderItems && s.renderItems(); s.drawTotals && s.drawTotals();
    }
  }
  renderSideNav(); toast('تم الحذف', 'b');
  return true;
  });
}
const findSup  = id => state.suppliers.find(s => s.id === id);
const findCust = id => state.customers.find(c => c.id === id);
const me = () => findAcc(state.session);

let saveRefreshTimer = 0;
function queueSaveRefresh() {
  clearTimeout(saveRefreshTimer);
  saveRefreshTimer = setTimeout(() => { saveRefreshTimer = 0; refreshActiveTab(); }, 60);
}
async function save(storeName, obj, options = {}) {
  if (storeName === 'stocktakes' && typeof Sync !== 'undefined' && typeof Sync.mergeStocktakeDocs === 'function') {
    obj.updatedAt = Date.now();
    const current = state.stocktakes.find(d => d.id === obj.id && d.type === 'annual');
    if (current && current !== obj) {
      Sync.applyStocktakeState(Sync.mergeStocktakeDocs(current, obj));
      obj = current;
    } else Sync.normalizeStocktake(obj);
  } else obj.updatedAt = Date.now();
  const nextObj = storeName === 'products' ? JSON.parse(JSON.stringify(obj)) : obj;
  let release, locks, lock, snapshots, observed;
  if (storeName === 'products') {
    locks = save.productLocks ||= new Map();
    snapshots = save.productSnapshots ||= new Map();
    const pending = locks.get(obj.id), snapshot = snapshots.get(obj.id);
    observed = snapshot ? Promise.resolve(snapshot) : DB.get('products', obj.id);
    lock = new Promise(resolve => { release = resolve; });
    locks.set(obj.id, lock);
    snapshots.set(obj.id, JSON.parse(JSON.stringify(nextObj)));
    await pending;
  }
  try {
    const beforeEdit = observed ? await observed : null;
    const previous = await DB.get(storeName, obj.id);
    if (storeName === 'products' && previous && !nextObj.deleted) {
      const round = value => Math.round(value * 100) / 100;
      const baseline = beforeEdit || previous;
      const delta = round((+nextObj.stockBase || 0) - (+baseline.stockBase || 0));
      const deltaValue = round((+nextObj.purchaseValueBase || 0) - (+baseline.purchaseValueBase || 0));
      const logs = new Set((previous.stockLog || []).map(entry => JSON.stringify(entry)));
      const log = (nextObj.stockLog || []).filter(entry => !logs.has(JSON.stringify(entry)) && Math.abs(+entry.delta || 0) > 0.005).at(-1);
      const movements = new Map([...(previous.stocktakeMovements || []), ...(nextObj.stocktakeMovements || [])].map(event => [event.key, event]));
      const before = Sync.productBatches(baseline), after = Sync.productBatches(nextObj);
      const expiries = new Set([...before, ...after].map(batch => batch.expiry || ''));
      const batchChanges = [...expiries].map(expiry => ({
        id: after.find(batch => (batch.expiry || '') === expiry)?.id || before.find(batch => (batch.expiry || '') === expiry)?.id || '*', expiry,
        deltaBase: round(after.filter(batch => (batch.expiry || '') === expiry).reduce((sum, batch) => sum + (+batch.qtyBase || 0), 0) - before.filter(batch => (batch.expiry || '') === expiry).reduce((sum, batch) => sum + (+batch.qtyBase || 0), 0)),
      })).filter(batch => Math.abs(batch.deltaBase) > 0.005);
      const duplicate = options.movementKey && movements.has(options.movementKey);
      nextObj.stockBase = round((+previous.stockBase || 0) + (duplicate ? 0 : delta));
      nextObj.purchaseValueBase = round((+previous.purchaseValueBase || 0) + (duplicate ? 0 : deltaValue));
      if (baseline.stockBase !== previous.stockBase || duplicate) Sync.applyProductBatchChanges(nextObj, duplicate ? [] : batchChanges, previous);
      if (Math.abs(delta) > 0.005 && !duplicate) {
        const key = options.movementKey || `move:${uid()}`;
        movements.set(key, { key, ts: nextObj.updatedAt, deltaBase: delta, deltaValueBase: deltaValue, batchChanges, stocktake: !!options.stocktake || log?.kind === 'stocktake', kind: log?.note || 'حركة مخزون', beforeBase: +previous.stockBase || 0, afterBase: +nextObj.stockBase || 0 });
      }
      nextObj.stocktakeMovements = [...movements.values()];
      obj.stocktakeMovements = nextObj.stocktakeMovements;
    }
    await DB.put(storeName, nextObj);
    const coll = state[{accounts:'accounts',products:'products',sales:'sales',purchases:'purchases',suppliers:'suppliers',payments:'payments',customers:'customers',bonuses:'bonuses',wastes:'wastes',stocktakes:'stocktakes'}[storeName] || 'settings'];
    if (Array.isArray(coll)) {
      const i = coll.findIndex(x => x.id === nextObj.id);
      if (i >= 0) coll[i] = nextObj; else coll.push(nextObj);
    } else if (storeName === 'settings') state.settings = nextObj;
    Sync.push(storeName, nextObj, previous);
    if (storeName === 'products' && !options.stocktake && window.Stocktake) await window.Stocktake.noteProductChange(nextObj, previous);
    queueSaveRefresh();
    return nextObj;
  } finally {
    if (release) { if (locks.get(obj.id) === lock) { locks.delete(obj.id); snapshots.delete(obj.id); } release(); }
  }
}

/* ───────────────────────── 5) مزامنة Firebase ─────────────────────────
   تعمل فور وضع إعدادات المشروع في firebase-config.js.
   Firestore Offline Persistence = لا ضياع لأي بيانات حتى مع انقطاع النت.
   المزامنة ثنائية: أي جهازين يبيعان بنفس الثانية تُدمج بياناتهما تلقائياً. */
/* ───────────────────────── 5) مزامنة Firebase (Realtime Database) ─────────────────────────
   نفس نمط نظام التقارير/الأطباء: db.ref(path).set() للحفظ + db.ref(path).on() للمزامنة الحية.
   الطبقة المحلية: كل حفظ يُكتب أولاً في outbox (IndexedDB) ولا يُحذف منه إلا بعد تأكيد السحابة. */
const Sync = {
  COLLECTIONS: ['accounts','products','sales','purchases','suppliers','payments','customers','bonuses','wastes','stocktakes'],
  _n: 0,
  _chain: Promise.resolve(),
  _flushing: false,
  _again: false,
  _race(p, label, ms = 20000) {
    let to = 0;
    const timeout = new Promise((_, rej) => { to = setTimeout(() => rej(new Error('timeout:' + label)), ms); });
    return Promise.race([p, timeout]).finally(() => clearTimeout(to));
  },
  /* transaction() في نسخة الـ compat تُعيد { committed, snapshot } لا DataSnapshot */
  txValue(res) {
    if (!res) return null;
    if (typeof res.val === 'function') return res.val();
    return res.snapshot && typeof res.snapshot.val === 'function' ? res.snapshot.val() : null;
  },
  _q(fn) { return (this._chain = this._chain.then(fn).catch(e => console.warn('sync apply:', e))); },
  _dirty() {
    clearTimeout(this._rt);
    this._rt = setTimeout(() => {
      refreshActiveTab();
      const stocktakeTab = typeof tabs !== 'undefined' && tabs.find(t => t.id === activeTabId && t.type === 'stocktake');
      if (stocktakeTab && window.Stocktake && typeof window.Stocktake.sync === 'function') window.Stocktake.sync(stocktakeTab);
      if (!state.session) renderLogin();
    }, 150);
  },

  path(store, id) { return store === 'settings' ? 'pos/settings/app' : `pos/${store}/${id}`; },
  scanAliasId(key) {
    const raw = String(key || '');
    const safe = typeof raw.toWellFormed === 'function' ? raw.toWellFormed() : raw;
    const encoded = encodeURIComponent(safe).replace(/\./g, '%2E');
    if (encoded.length <= 180) return encoded;
    let a = 2166136261, b = 0x9e3779b9;
    for (let i = 0; i < safe.length; i++) {
      const c = safe.charCodeAt(i);
      a = Math.imul(a ^ c, 16777619);
      b = Math.imul(b ^ c, 2246822519);
    }
    return 'h' + (a >>> 0).toString(36) + (b >>> 0).toString(36);
  },
  scanAliasEntries(snap) {
    const all = snap && snap.val();
    return all && typeof all === 'object'
      ? Object.values(all).filter(e => e && +e.schema === 2 && e.key && (e.productId || e.deletedAt))
      : [];
  },
  scanAliasNewer(a, b) {
    const at = +a.updatedAt || 0, bt = +b.updatedAt || 0;
    if (at !== bt) return at > bt;
    const au = Math.floor(+a.uses || 0), bu = Math.floor(+b.uses || 0);
    if (au !== bu) return au > bu;
    const af = [a.productId, a.phraseKey, a.dose, a.productDose, a.form, a.sci, a.company, a.productForm, a.productCompany, a.productSci, a.supplier, a.origin, a.phrase, a.deletedAt || 0].map(v => String(v || ''));
    const bf = [b.productId, b.phraseKey, b.dose, b.productDose, b.form, b.sci, b.company, b.productForm, b.productCompany, b.productSci, b.supplier, b.origin, b.phrase, b.deletedAt || 0].map(v => String(v || ''));
    for (let i = 0; i < af.length; i++) if (af[i] !== bf[i]) return af[i] > bf[i];
    return false;
  },
  async fetchScanAliases() {
    if (!this.ready || !this.db) return null;
    try {
      const snap = await this._race(this.db.ref('pos/scanAliases').once('value'), 'scan-aliases', 6000);
      this.scanAliasesReady = true;
      return this.scanAliasEntries(snap);
    } catch (_) { return null; }
  },
  pushScanAlias(entry) {
    if (!entry || +entry.schema !== 2 || !entry.key || (!entry.productId && !entry.deletedAt)) return Promise.resolve(false);
    return this.push('scanAliases', { ...entry, id: this.scanAliasId(entry.key) });
  },
  purchaseMergeValue(base, local, remote, key, localStamp = 0, remoteStamp = 0) {
    if (JSON.stringify(local) === JSON.stringify(remote)) return local;
    if (JSON.stringify(base) === JSON.stringify(local)) return remote;
    if (JSON.stringify(base) === JSON.stringify(remote)) return local;
    const plain = value => value && typeof value === 'object' && !Array.isArray(value);
    if (plain(base) && plain(local) && plain(remote)) {
      const out = {};
      [...new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)])].forEach(k => {
        const value = this.purchaseMergeValue(base[k], local[k], remote[k], k, localStamp, remoteStamp);
        if (value !== undefined) out[k] = value;
      });
      return out;
    }
    if (key === 'reconciliationDecisions' || key === 'images' || key === 'rawReads') {
      const identity = item => key === 'reconciliationDecisions' ? item && item.id
        : key === 'images' ? [item && item.page, item && item.sha256, item && item.paperId].join('|') : item && item.reader;
      const merged = new Map();
      [...(Array.isArray(remote) ? remote : Object.values(remote || {})), ...(Array.isArray(local) ? local : Object.values(local || {}))].forEach(item => {
        const id = identity(item);
        if (id != null && id !== '') merged.set(id, item);
      });
      return [...merged.values()];
    }
    return localStamp >= remoteStamp ? local : remote;
  },
  mergePurchaseWrite(base, local, remote) {
    if (!remote) return local;
    if (!local) return remote;
    const merged = this.purchaseMergeValue(base || {}, local, remote, '', +local.updatedAt || 0, +remote.updatedAt || 0);
    merged.updatedAt = Math.max(+local.updatedAt || 0, +remote.updatedAt || 0);
    return merged;
  },
  supplierArrayValue(value) { return Array.isArray(value) ? value : Object.values(value || {}); },
  mergeSupplierDocs(local, remote) {
    if (!remote) return local;
    if (!local) return remote;
    const merged = { ...((+local.updatedAt || 0) >= (+remote.updatedAt || 0) ? local : remote) };
    const entries = new Map();
    [...this.supplierArrayValue(local.openingDebtHistory), ...this.supplierArrayValue(remote.openingDebtHistory)].forEach(entry => {
      if (!entry) return;
      entries.set(String(entry.id || `${entry.at || 0}:${entry.previousOpening ?? ''}:${entry.newOpening ?? ''}`), entry);
    });
    merged.openingDebtHistory = [...entries.values()].sort((a, b) => (+a.at || 0) - (+b.at || 0) || String(a.id || '').localeCompare(String(b.id || ''))).slice(-200);
    merged.updatedAt = Math.max(+local.updatedAt || 0, +remote.updatedAt || 0);
    return merged;
  },
  async applyPurchaseMerge(entry) {
    const queued = await DB.get('outbox', entry.id);
    if (queued && (queued.n !== entry.n || queued.ts !== entry.ts)) return;
    const stored = await DB.get('purchases', entry.docId);
    const local = stored && (+stored.updatedAt || 0) > (+entry.data.updatedAt || 0) ? stored : entry.data;
    const cloud = await this._race(this.db.ref(this.path('purchases', entry.docId)).once('value'), 'merge-read', 10000).then(s => this.hydrate('purchases', s.val()));
    const merged = this.mergePurchaseWrite(entry.base, local || cloud, cloud);
    if (!merged) return;
    await ActionHistory.silentCall(() => DB.put('purchases', merged));
    const arr = state.purchases, i = arr.findIndex(x => x.id === merged.id);
    if (i >= 0) arr[i] = merged; else arr.push(merged);
    this._dirty();
  },
  /* RTDB.set يرفض undefined → تنظيف عبر JSON. مفتاح Gemini لا يُرفع للسحابة إطلاقاً */
  cloudDoc(store, obj) {
    const d = JSON.parse(JSON.stringify(obj));
    if (store === 'settings') delete d.geminiKey;
    return d;
  },
  stocktakeLineTime(line) { return Math.max(+line.updatedAt || 0, +line.countedAt || 0, +line.appliedAt || 0); },
  productBatches(product) {
    return (product.batches?.length ? product.batches : [{ id: '*', expiry: product.expiry || '', qtyBase: Math.max(0, +product.stockBase || 0) }]).map(batch => ({ ...batch }));
  },
  applyProductBatchChanges(product, changes, source = product) {
    const round = value => Math.round(value * 100) / 100;
    const batches = this.productBatches(source);
    for (const change of changes) {
      let batch = batches.find(batch => (batch.expiry || '') === (change.expiry || ''));
      if (!batch) { batch = { id: change.id, expiry: change.expiry || '', qtyBase: 0 }; batches.push(batch); }
      batch.qtyBase = round((+batch.qtyBase || 0) + (+change.deltaBase || 0));
    }
    const active = batches.filter(batch => batch.qtyBase > 0.005).sort((x, y) => String(x.expiry || '9999-12').localeCompare(String(y.expiry || '9999-12')));
    let excess = round(active.reduce((sum, batch) => sum + batch.qtyBase, 0) - Math.max(0, +product.stockBase || 0));
    for (const batch of active) {
      if (excess <= 0.005) break;
      const cut = Math.min(batch.qtyBase, excess);
      batch.qtyBase = round(batch.qtyBase - cut);
      excess = round(excess - cut);
    }
    if (excess < -0.005) {
      if (!active.length) active.push({ id: '*', expiry: product.expiry || '', qtyBase: 0 });
      active.at(-1).qtyBase = round(active.at(-1).qtyBase - excess);
    }
    const retained = active.filter(batch => batch.qtyBase > 0.005);
    product.batches = retained.length > 1 ? retained : [];
    product.expiry = retained[0]?.expiry ?? product.expiry ?? '';
  },
  mergeProductDocs(a, b) {
    const local = a == null ? null : this.hydrate('products', JSON.parse(JSON.stringify(a)));
    const remote = b == null ? null : this.hydrate('products', JSON.parse(JSON.stringify(b)));
    if (!local || !remote) return local || remote;
    const localNewer = (+local.updatedAt || 0) !== (+remote.updatedAt || 0)
      ? (+local.updatedAt || 0) > (+remote.updatedAt || 0) : JSON.stringify(local) >= JSON.stringify(remote);
    const chosen = localNewer ? local : remote, other = localNewer ? remote : local;
    const merged = { ...other, ...chosen }, round = value => Math.round(value * 100) / 100;
    const known = new Set((chosen.stocktakeMovements || []).map(event => event.key));
    const events = new Map([...(other.stocktakeMovements || []), ...(chosen.stocktakeMovements || [])].map(event => [event.key, event]));
    const missing = [...events.values()].filter(event => !known.has(event.key));
    merged.stocktakeMovements = [...events.values()].sort((x, y) => (+x.ts || 0) - (+y.ts || 0) || String(x.key).localeCompare(String(y.key)));
    if (missing.length) {
      merged.stockBase = round((+chosen.stockBase || 0) + missing.reduce((sum, event) => sum + (+event.deltaBase || 0), 0));
      merged.purchaseValueBase = round(Math.max(0, (+chosen.purchaseValueBase || 0) + missing.reduce((sum, event) => sum + (+event.deltaValueBase || 0), 0)));
      if (merged.stockBase > 0 && merged.purchaseValueBase > 0) merged.purchasePriceTop = round(merged.purchaseValueBase / merged.stockBase * (merged.units || []).reduce((factor, unit) => factor * (+unit.perNext || 1), 1));
      if (missing.some(event => event.batchChanges?.length)) this.applyProductBatchChanges(merged, missing.flatMap(event => event.batchChanges || []), chosen);
    }
    merged.stockLog = [...new Map([...(other.stockLog || []), ...(chosen.stockLog || [])].map(entry => [JSON.stringify(entry), entry])).values()].sort((x, y) => (+x.ts || 0) - (+y.ts || 0) || JSON.stringify(x).localeCompare(JSON.stringify(y)));
    return merged;
  },
  async applyProductState(cloud) {
    const locks = save.productLocks ||= new Map(), snapshots = save.productSnapshots ||= new Map();
    const pending = locks.get(cloud.id), observed = snapshots.get(cloud.id) || state.products.find(product => product.id === cloud.id);
    let release;
    const lock = new Promise(resolve => { release = resolve; });
    locks.set(cloud.id, lock);
    if (observed) snapshots.set(cloud.id, JSON.parse(JSON.stringify(observed)));
    await pending;
    try {
      const local = await DB.get('products', cloud.id), merged = this.mergeProductDocs(local, cloud);
      if (JSON.stringify(local) === JSON.stringify(merged)) return merged;
      await ActionHistory.silentCall(() => DB.put('products', merged));
      const i = state.products.findIndex(product => product.id === cloud.id);
      if (i >= 0) state.products[i] = merged; else state.products.push(merged);
      if (window.Stocktake) await window.Stocktake.noteProductChange(merged, local);
      this._dirty();
      return merged;
    } finally {
      if (locks.get(cloud.id) === lock) { locks.delete(cloud.id); snapshots.delete(cloud.id); }
      release();
    }
  },
  reconcileStocktakeLine(line) {
    const base = line.movementBase;
    if (!base || !line.counted || line.actualQty == null) return;
    const known = new Set(Array.isArray(base.keys) ? base.keys : Object.values(base.keys || {}));
    const delta = (line.saleEvents || []).reduce((sum, event) => sum + (event.action === 'auto' && !known.has(event.key) ? +event.deltaBase || 0 : 0), 0);
    const round = value => Math.round(value * 100) / 100;
    const before = line.actualQty;
    line.actualQty = round(Math.max(0, base.actual + delta));
    line.systemAtCount = round(Math.max(0, base.system + delta));
    const applied = line.appliedMovementBase || (base.applied == null ? null : { actual: base.applied, keys: [...known] });
    if (applied) {
      const appliedKeys = new Set(Array.isArray(applied.keys) ? applied.keys : Object.values(applied.keys || {}));
      const appliedDelta = (line.saleEvents || []).reduce((sum, event) => sum + (event.action === 'auto' && !appliedKeys.has(event.key) ? +event.deltaBase || 0 : 0), 0);
      line.appliedActual = round(Math.max(0, applied.actual + appliedDelta));
    }
    if (Math.abs(before - line.actualQty) > 0.005) {
      line.pendingExpiries = [];
      line.pendingExpirySet = false;
      line.batchPromptKey = '';
    }
  },
  stocktakeLineNewer(a, b) {
    const at = this.stocktakeLineTime(a), bt = this.stocktakeLineTime(b);
    if (at !== bt) return at > bt;
    const aa = +a.appliedAt || 0, ba = +b.appliedAt || 0;
    if (aa !== ba) return aa > ba;
    const ac = +a.countedAt || 0, bc = +b.countedAt || 0;
    if (ac !== bc) return ac > bc;
    return String(a.cartId || '').localeCompare(String(b.cartId || '')) > 0;
  },
  /* العدد المجرود مقدّس: صفّ غير معدود لا يمحو عدداً محفوظاً إلا إذا كان تفريغاً متعمّداً أحدث من نفس الجهاز */
  stocktakeLinePreferred(a, b) {
    const ac = !!(a.counted && a.actualQty != null), bc = !!(b.counted && b.actualQty != null);
    if (ac === bc) return this.stocktakeLineNewer(a, b);
    const counted = ac ? a : b, empty = ac ? b : a;
    const deliberateClear = +empty.countedAt > +counted.countedAt
      && !!empty.countedByDevice && empty.countedByDevice === counted.countedByDevice
      && !!empty.countRevision && empty.countRevision !== counted.countRevision;
    return ac ? !deliberateClear : deliberateClear;
  },
  normalizeStocktake(doc) {
    if (!doc || typeof doc !== 'object') return doc;
    doc.carts = doc.carts && typeof doc.carts === 'object' && !Array.isArray(doc.carts) ? doc.carts : {};
    doc.removedLines = doc.removedLines && typeof doc.removedLines === 'object' && !Array.isArray(doc.removedLines) ? doc.removedLines : {};
    const lines = new Map();
    (Array.isArray(doc.lines) ? doc.lines : []).forEach(line => {
      if (!line || !line.productId) return;
      line.cartId = String(line.cartId || doc.createdByDevice || 'legacy');
      line.updatedAt = this.stocktakeLineTime(line);
      const key = `${line.cartId}|${line.productId}`;
      if (doc.carts[line.cartId]?.deletedAt || +doc.removedLines[key] > this.stocktakeLineTime(line)) return;
      const previous = lines.get(key);
      if (!previous || this.stocktakeLinePreferred(line, previous)) lines.set(key, line);
    });
    const all = [...lines.values()], groups = new Map();
    all.forEach(line => {
      if (!groups.has(line.productId)) groups.set(line.productId, []);
      groups.get(line.productId).push(line);
    });
    const countTime = line => +line.countedAt || +line.updatedAt || Number.MAX_SAFE_INTEGER;
    groups.forEach(group => {
      const winner = group.filter(line => line.counted && line.actualQty != null)
        .sort((a, b) => countTime(a) - countTime(b)
          || this.stocktakeLineTime(b) - this.stocktakeLineTime(a)
          || String(a.cartId).localeCompare(String(b.cartId)))[0];
      group.forEach(line => {
        if (winner && line !== winner) {
          line.counted = false;
          line.lockedFrom = winner.cartId;
          line.lockedFromName = winner.countedByName || winner.cartName || '';
          line.lockedAt = winner.countedAt || winner.updatedAt;
        } else {
          delete line.lockedFrom;
          delete line.lockedFromName;
          delete line.lockedAt;
        }
        const cart = doc.carts[line.cartId] || {};
        doc.carts[line.cartId] = {
          ...cart, id: line.cartId, deviceId: cart.deviceId || line.cartId,
          userId: cart.userId || line.countedById || '', name: cart.name || line.cartName || '',
          updatedAt: Math.max(+cart.updatedAt || 0, +line.updatedAt || 0),
        };
      });
    });
    all.forEach(line => {
      this.reconcileStocktakeLine(line);
      const key = `${line.cartId}|${line.productId}`;
      if (+doc.removedLines[key] <= this.stocktakeLineTime(line)) delete doc.removedLines[key];
    });
    doc.lines = all;
    const strip = v => {
      if (Array.isArray(v)) { v.forEach(strip); return v; }
      if (v && typeof v === 'object') for (const k of Object.keys(v)) { if (v[k] === undefined) delete v[k]; else strip(v[k]); }
      return v;
    };
    return strip(doc);
  },
  applyStocktakeState(next) {
    if (!next) return;
    const arr = state.stocktakes, i = arr.findIndex(d => d.id === next.id && d.type === 'annual');
    if (i < 0) { arr.push(next); return; }
    const current = arr[i];
    const previousLines = new Map((current.lines || []).map(line => [`${line.cartId || 'legacy'}|${line.productId}`, line]));
    const lines = (next.lines || []).map(line => {
      const previous = previousLines.get(`${line.cartId || 'legacy'}|${line.productId}`);
      if (!previous) return line;
      Object.keys(previous).forEach(key => { if (!(key in line)) delete previous[key]; });
      Object.assign(previous, line);
      return previous;
    });
    Object.assign(current, next);
    current.lines = lines;
  },
  mergeStocktakeDocs(a, b) {
    const clone = doc => doc == null ? null : this.hydrate('stocktakes', JSON.parse(JSON.stringify(doc)));
    const local = clone(a), remote = clone(b);
    if (!local) return this.normalizeStocktake(remote);
    if (!remote) return this.normalizeStocktake(local);
    const localNewer = (+local.updatedAt || 0) >= (+remote.updatedAt || 0);
    const merged = localNewer ? { ...remote, ...local } : { ...local, ...remote };
    const cartIds = new Set([...Object.keys(local.carts || {}), ...Object.keys(remote.carts || {})]);
    merged.carts = {};
    cartIds.forEach(id => {
      const lc = (local.carts || {})[id], rc = (remote.carts || {})[id];
      merged.carts[id] = lc && rc
        ? (+lc.updatedAt || 0) >= (+rc.updatedAt || 0) ? { ...rc, ...lc } : { ...lc, ...rc }
        : lc || rc;
      const deleted = (+lc?.deletedAt || 0) >= (+rc?.deletedAt || 0) ? lc : rc;
      if (deleted?.deletedAt) Object.assign(merged.carts[id], { deletedAt: deleted.deletedAt, deletedBy: deleted.deletedBy || merged.carts[id].deletedBy || '' });
    });
    merged.removedLines = {};
    const removedKeys = new Set([...Object.keys(local.removedLines || {}), ...Object.keys(remote.removedLines || {})]);
    removedKeys.forEach(key => {
      merged.removedLines[key] = Math.max(+((local.removedLines || {})[key]) || 0, +((remote.removedLines || {})[key]) || 0);
    });
    const lines = new Map();
    [local.lines || [], remote.lines || []].forEach(source => source.forEach(line => {
      if (!line || !line.productId) return;
      line.cartId = String(line.cartId || local.createdByDevice || remote.createdByDevice || 'legacy');
      const key = `${line.cartId}|${line.productId}`;
      if (+merged.removedLines[key] > this.stocktakeLineTime(line)) return;
      const previous = lines.get(key);
      if (!previous) { lines.set(key, line); return; }
      const chosen = this.stocktakeLinePreferred(line, previous) ? line : previous;
      const older = chosen === line ? previous : line;
      const combined = { ...older, ...chosen };
      if (older.counted && older.actualQty != null && !chosen.counted && !+chosen.countedAt) {
        ['actualQty', 'counted', 'countedAt', 'countedById', 'countedByName', 'countedByDevice', 'systemAtCount'].forEach(key => {
          combined[key] = older[key];
        });
      }
      if (+older.appliedAt > +chosen.appliedAt) {
        ['appliedActual', 'appliedStock', 'appliedAt', 'appliedMovementBase', 'appliedRevision'].forEach(key => { combined[key] = older[key]; });
        if (!combined.appliedMovementBase && older.appliedActual != null) combined.appliedMovementBase = { actual: older.appliedActual, keys: older.movementBase?.keys || (older.saleEvents || []).filter(event => event.handled).map(event => event.key) };
      }
      const events = new Map();
      [...(older.saleEvents || []), ...(chosen.saleEvents || [])].forEach(event => {
        if (!event || !event.key) return;
        const current = events.get(event.key);
        if (!current) { events.set(event.key, event); return; }
        if (current.handled && !event.handled) return;
        if (current.handled && event.handled && (+current.handledAt || 0) > (+event.handledAt || 0)) return;
        events.set(event.key, event);
      });
      combined.saleEvents = [...events.values()];
      lines.set(key, combined);
    }));
    merged.lines = [...lines.values()];
    const createdTimes = [+local.createdAt, +remote.createdAt].filter(value => value > 0);
    merged.createdAt = createdTimes.length ? Math.min(...createdTimes) : 0;
    const opening = [local.reportOpening, remote.reportOpening].filter(Boolean).sort((a, b) => +a.capturedAt - +b.capturedAt)[0];
    if (opening) merged.reportOpening = opening;
    merged.updatedAt = Math.max(+local.updatedAt || 0, +remote.updatedAt || 0);
    merged.version = Math.max(+local.version || 0, +remote.version || 0);
    const saved = (+local.savedAt || 0) >= (+remote.savedAt || 0) ? local : remote;
    merged.savedAt = +saved.savedAt || 0;
    merged.savedBy = saved.savedBy || '';
    if (local.status === 'closed' || remote.status === 'closed') {
      const closed = (+local.closedAt || 0) >= (+remote.closedAt || 0) ? local : remote;
      merged.status = 'closed';
      merged.closedAt = +closed.closedAt || 0;
      merged.closedBy = closed.closedBy || '';
      merged.finalSummary = closed.finalSummary || merged.finalSummary;
      const source = [local, remote].find(doc => doc.status === 'closed' && +doc.closedAt === merged.closedAt && doc.reportSource);
      if (source) merged.reportSource = source.reportSource;
      else delete merged.reportSource;
    }
    return this.normalizeStocktake(merged);
  },
  /* RTDB لا يحفظ المصفوفات الفارغة ويحوّل بعضها لكائنات → إعادتها لشكلها الأصلي */
  hydrate(store, d) {
    if (!d || typeof d !== 'object') return d;
      const keys = { products: ['barcodes', 'units', 'stockLog', 'batches', 'stocktakeMovements'], sales: ['items'], suppliers: ['openingDebtHistory'], purchases: ['items', 'papers', 'reconciliationDecisions'], payments: ['papers'], bonuses: ['meltedLog'], wastes: ['items'], stocktakes: ['lines'], settings: ['unitNames', 'formNames', 'companies', 'drHidden'] }[store] || [];
    keys.forEach(k => {
      if (d[k] == null) d[k] = [];
      else if (!Array.isArray(d[k])) d[k] = Object.values(d[k]);
    });
    if (store === 'products') (d.stocktakeMovements || []).forEach(event => {
      if (event.batchChanges != null && !Array.isArray(event.batchChanges)) event.batchChanges = Object.values(event.batchChanges);
    });
    if (store === 'purchases' && d.debtEvidenceRef && typeof d.debtEvidenceRef === 'object') {
      ['images', 'rawReads'].forEach(k => {
        const value = d.debtEvidenceRef[k];
        if (value == null) d.debtEvidenceRef[k] = [];
        else if (!Array.isArray(value)) d.debtEvidenceRef[k] = Object.values(value);
      });
    }
    if (store === 'stocktakes') (d.lines || []).forEach(line => {
      if (line.saleEvents != null && !Array.isArray(line.saleEvents)) line.saleEvents = Object.values(line.saleEvents);
      if (line.expiryDates != null && !Array.isArray(line.expiryDates)) line.expiryDates = Object.values(line.expiryDates);
      if (line.pendingExpiries != null && !Array.isArray(line.pendingExpiries)) line.pendingExpiries = Object.values(line.pendingExpiries);
    });
    return d;
  },

  async init() {
    if (this.ready) { this.flush(); return; }
    if (this._starting) return;
    const cfg = window.FIREBASE_CONFIG;
    if (!cfg || !cfg.apiKey || !cfg.databaseURL) { setSyncUI(false, 'إعدادات Firebase غير مضبوطة — راجع firebase-config.js'); return; }
    this._starting = true;
    try {
      setSyncUI(false, '① تحميل مكتبات Firebase…');
      if (!window.firebase)      await this._race(this.loadScript('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js'), 'sdk');
      if (!firebase.auth)        await this._race(this.loadScript('https://www.gstatic.com/firebasejs/10.12.2/firebase-auth-compat.js'), 'sdk');
      if (!firebase.database)    await this._race(this.loadScript('https://www.gstatic.com/firebasejs/10.12.2/firebase-database-compat.js'), 'sdk');
      if (!firebase.apps.length) firebase.initializeApp(cfg);
      setSyncUI(false, '② تسجيل الدخول المجهول…');
      this.auth = firebase.auth();
      if (!this.auth.currentUser) await this._race(this.auth.signInAnonymously(), 'auth', 25000);
            this.db = firebase.database();
      this.ready = true;
      this.db.ref('.info/connected').on('value', s => {
        if (s.val() === true) { setSyncUI(true); this.flush(); }
        else setSyncUI(false, 'لا اتصال بالسحابة — الحفظ محلي وسيُرفع تلقائياً عند عودة الاتصال');
      });
      if (!this._listening) { this._listening = true; this.listen(); }
      this.flush();
    } catch (e) {
      console.warn('Firebase sync error:', e);
      setSyncUI(false, syncErrorText(e));
      setTimeout(() => { if (!this.ready) this.init(); }, 15000);
    }
    this._starting = false;
  },
  loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.append(s); }); },

  /* إرسال مستند واحد: الحذف من الطابور فقط بعد التأكيد وبشرط أنه لم يُستبدل بنسخة أحدث */
  async send(entry) {
    try {
      const ref = this.db.ref(this.path(entry.store, entry.docId));
      const doc = this.cloudDoc(entry.store, entry.data);
      if (entry.store === 'scanAliases' && typeof ref.transaction === 'function') {
        const result = await ref.transaction(current => {
          if (current && !this.scanAliasNewer(doc, current)) return current;
          return doc;
        });
        if (result && result.committed === false) throw new Error('sync aborted: ' + entry.store);
      } else if (entry.store === 'products' && typeof ref.transaction === 'function') {
        const result = await ref.transaction(current => this.mergeProductDocs(current, doc));
        if (result && result.committed === false) throw new Error('sync aborted: ' + entry.store);
        const cloud = this.hydrate('products', this.txValue(result));
        await this.applyProductState(cloud);
      } else if (entry.store === 'stocktakes' && typeof ref.transaction === 'function') {
        const result = await ref.transaction(current => this.mergeStocktakeDocs(current, doc));
        if (result && result.committed === false) throw new Error('sync aborted: ' + entry.store);
        const cloud = this.hydrate('stocktakes', this.txValue(result));
        const local = await DB.get('stocktakes', entry.docId);
        const merged = this.mergeStocktakeDocs(local || cloud, cloud);
        await ActionHistory.silentCall(() => DB.put('stocktakes', merged));
        this.applyStocktakeState(merged);
        this._dirty();
      } else if (entry.store === 'suppliers' && typeof ref.transaction === 'function') {
        const result = await ref.transaction(current => this.mergeSupplierDocs(this.hydrate('suppliers', current), doc));
        if (result && result.committed === false) throw new Error('sync aborted: ' + entry.store);
        const cloud = this.hydrate('suppliers', this.txValue(result));
        const local = await DB.get('suppliers', entry.docId);
        const merged = this.mergeSupplierDocs(local || cloud, cloud);
        await ActionHistory.silentCall(() => DB.put('suppliers', merged));
        const arr = state.suppliers, i = arr.findIndex(x => x && x.id === entry.docId);
        if (i >= 0) arr[i] = merged; else if (merged) arr.push(merged);
        this._dirty();
      } else if (entry.store === 'purchases' && typeof ref.transaction === 'function') {
        const result = await ref.transaction(current => this.mergePurchaseWrite(entry.base, doc, current));
        if (result && result.committed === false) throw new Error('sync aborted: ' + entry.store);
        await this.applyPurchaseMerge(entry);
      } else await ref.set(doc);
      const cur = await DB.get('outbox', entry.id);
      if (cur && cur.ts === entry.ts && cur.n === entry.n) await DB.del('outbox', entry.id);
    } catch (e) {
      console.warn('push failed (kept in outbox):', entry.store, e);
      if (this.ready) setTimeout(() => this.flush(), 8000);
    }
  },
  async flush() {
    if (!this.ready) return;
    if (this._flushing) { this._again = true; return; }
    this._flushing = true;
    try {
      do {
        this._again = false;
        const q = await DB.all('outbox');
        q.sort((a, b) => a.ts - b.ts || a.n - b.n);
        for (const entry of q) await this.send(entry);
      } while (this._again);
    } catch (_) {}
    finally { this._flushing = false; }
  },
  /* كل حفظ يُكتب في الطابور المحلي أولاً (يصمد أمام إغلاق البرنامج بلا نت)، ثم يُرسل بالترتيب */
  push(storeName, obj, previous = null) {
    if (storeName === 'meta') return Promise.resolve(false);
    const entry = { id: `${storeName}__${obj.id || 'app'}`, store: storeName, docId: obj.id || 'app', data: this.cloudDoc(storeName, obj), ts: Date.now(), n: ++this._n };
    if (storeName === 'purchases') entry.base = previous ? this.cloudDoc(storeName, previous) : null;
    const queued = DB.put('outbox', entry).then(() => true).catch(e => { console.warn('outbox write failed:', storeName, e); return false; });
    if (this.ready) queued.then(ok => { if (ok) this.flush(); });
    return queued;
  },

  listen() {
    const onErr = coll => err => { console.warn('listen error:', coll, err); setSyncUI(false, syncErrorText(err)); };
    this.COLLECTIONS.forEach(coll => {
      const ref = this.db.ref('pos/' + coll);
      const apply = snap => this._q(async () => {
        const remote = this.hydrate(coll, snap.val());
        if (!remote || !remote.id) return;
        if (coll === 'products') { await this.applyProductState(remote); return; }
        const local = await DB.get(coll, remote.id);
        const next = coll === 'stocktakes' ? this.mergeStocktakeDocs(local, remote) : coll === 'suppliers' ? this.mergeSupplierDocs(local, remote) : remote;
        const stale = coll === 'stocktakes' || coll === 'suppliers'
          ? JSON.stringify(local) === JSON.stringify(next)
          : coll === 'purchases'
            ? (remote.updatedAt || 0) < ((local && local.updatedAt) || 0)
            : (remote.updatedAt || 0) <= ((local && local.updatedAt) || 0);
        if (local && stale) return;
        await ActionHistory.silentCall(() => DB.put(coll, next));
        if (coll === 'stocktakes') {
          this.applyStocktakeState(next);
          if (window.Stocktake) await window.Stocktake.reconcileStockChanges(next);
        } else {
          const arr = state[coll], i = arr.findIndex(x => x.id === next.id);
          if (i >= 0) arr[i] = next; else arr.push(next);
        }
        this._dirty();
      });
      ref.on('child_added', apply, onErr(coll));
      ref.on('child_changed', apply, onErr(coll));
    });
    /* ذاكرة الماسح: كل عبارة مستند مستقل حتى لا يمسح دمج جهازين عبارات الجهاز الآخر */
    this.db.ref('pos/scanAliases').on('value', snap => this._q(async () => {
      this.scanAliasesReady = true;
      if (window.InvoiceScanner && typeof window.InvoiceScanner.mergeAliases === 'function') {
        await window.InvoiceScanner.mergeAliases(this.scanAliasEntries(snap));
      }
    }), onErr('scanAliases'));
    /* مزامنة حية للإعدادات */
    this.db.ref('pos/settings/app').on('value', snap => this._q(async () => {
      const remote = snap.val();
      if (!remote || (remote.updatedAt || 0) <= (state.settings.updatedAt || 0)) return;
      state.settings = { ...state.settings, ...this.hydrate('settings', remote), id: 'app' };
      await ActionHistory.silentCall(() => DB.put('settings', state.settings));
      renderTopbar(); renderSideNav();
    }), onErr('settings'));
  },

  /* رفع كامل عبر db.ref().update({...}) دفعات متعددة المسارات */
  async uploadAll() {
    if (!this.ready) return { ok: 0, fail: 0, code: 'not-ready' };
    const jobs = [];
    for (const coll of this.COLLECTIONS) {
      if (coll === 'stocktakes' || coll === 'products') continue;
      for (const d of state[coll]) jobs.push([this.path(coll, d.id), this.cloudDoc(coll, d)]);
    }
    jobs.push([this.path('settings'), this.cloudDoc('settings', state.settings)]);
    let ok = 0, fail = 0, code = '';
    for (let i = 0; i < jobs.length; i += 200) {
      const chunk = jobs.slice(i, i + 200), upd = {};
      chunk.forEach(([p, d]) => { upd[p] = d; });
      try { await this._race(this.db.ref().update(upd), 'upload', 60000); ok += chunk.length; }
      catch (e) { fail += chunk.length; if (!code) { code = e.code || e.message || 'unknown'; console.warn('uploadAll failed:', e); } }
    }
    for (const doc of state.products) {
      try {
        const ref = this.db.ref(this.path('products', doc.id));
        const result = await this._race(ref.transaction(current => this.mergeProductDocs(current, doc)), 'upload', 60000);
        const cloud = this.hydrate('products', this.txValue(result));
        await this.applyProductState(cloud);
        ok++;
      } catch (e) { fail++; if (!code) { code = e.code || e.message || 'unknown'; console.warn('uploadAll product failed:', e); } }
    }
    for (const doc of state.stocktakes) {
      try {
        const ref = this.db.ref(this.path('stocktakes', doc.id));
        const result = await this._race(ref.transaction(current => this.mergeStocktakeDocs(current, doc)), 'upload', 60000);
        const cloud = this.hydrate('stocktakes', this.txValue(result));
        const local = await DB.get('stocktakes', doc.id);
        const merged = this.mergeStocktakeDocs(local || cloud, cloud);
        await ActionHistory.silentCall(() => DB.put('stocktakes', merged));
        this.applyStocktakeState(merged);
        ok++;
      } catch (e) { fail++; if (!code) { code = e.code || e.message || 'unknown'; console.warn('uploadAll stocktake failed:', e); } }
    }
    return { ok, fail, code };
  }
};
function setSyncUI(on, msg) {
  const d = $('#sync-dot'), l = $('#sync-label');
  if (d) d.classList.toggle('on', !!on);
  if (l) l.textContent = on ? 'متصل — مزامنة حية' : (msg || 'وضع محلي');
}
function syncErrorText(e) {
  const c = String((e && e.code) || ''), m = String((e && e.message) || '');
  if (m.startsWith('timeout:sdk'))    return 'تعذّر تحميل مكتبات Firebase — الإنترنت مقطوع أو gstatic محجوب';
  if (m.startsWith('timeout:auth'))   return 'المصادقة علّقت — فعّل Anonymous من Authentication في Console';
  if (m.startsWith('timeout:server')) return 'Realtime Database لا يرد — أنشئها من Console وراجع databaseURL';
  if (m.startsWith('timeout:'))       return 'انتهت مهلة الاتصال بالسحابة — إعادة محاولة…';
  if (/permission[_-]denied/i.test(c + m)) return 'قواعد Realtime Database ترفض الوصول — اجعلها: ".read": "auth != null", ".write": "auth != null"';
  if (c.includes('operation-not-allowed') || c.includes('admin-restricted') || c.includes('configuration-not-found'))
    return 'فعّل Anonymous من Authentication في Console';
  if (c.includes('api-key-not-valid')) return 'apiKey في firebase-config.js لا يطابق المشروع';
  if (!c && m) return 'خطأ تقني: ' + m;
  return 'لا اتصال بالسحابة — إعادة محاولة تلقائية…';
}

/* ───────────────────────── 6) التنبيهات والمودالات ───────────────────────── */
function toast(msg, type = 'g', duration = 3400, side = false) {
  const icons = { g: 'check', r: 'warn', b: 'refresh' };
  const t = h('div', { class: `toast ${type}` },
    h('span', { class: 'toast-ic', html: icon(icons[type] || 'check') }),
    h('span', { class: 'toast-msg' }, msg),
    h('i', { class: 'toast-bar' }));
  let root = $(side ? '#st-toast-root' : '#toast-root');
  if (!root && side) { root = h('div', { id: 'st-toast-root', role: 'status', 'aria-live': 'polite' }); document.body.append(root); }
  t.querySelector('.toast-bar').style.animationDuration = `${duration}ms`;
  root.append(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 450); }, duration);
}
function openModal({ title, icon: ic = 'box', body, actions = [], wide = false, xwide = false, onClose = null, noPad = false }) {
  const root = $('#modal-root');
  const overlay = h('div', { class: 'modal-overlay' });
  const box = h('div', { class: `modal-box${wide ? ' wide' : ''}${xwide ? ' xwide' : ''}` });
  const close = () => { overlay.remove(); if (onClose) onClose(); };
  box.append(
    h('div', { class: 'modal-head' },
      h('h3', {}, h('span', { html: icon(ic) }), title),
      h('button', { class: 'modal-close', html: icon('close'), onclick: close })),
    h('div', { class: 'modal-body', style: noPad ? { padding: 0 } : {} }, body),
  );
  if (actions.length) {
    box.append(h('div', { class: 'modal-foot' }, actions.map(a =>
      h('button', { class: `btn ${a.cls || 'n'}${a.big ? ' big' : ''}`, onclick: () => a.onClick && a.onClick(close) },
        a.icon ? h('span', { html: icon(a.icon) }) : null, a.label))));
  }
  overlay.append(box);
  overlay.addEventListener('mousedown', e => { if (e.target === overlay) close(); });
  root.append(overlay);
  return { close, box, overlay };
}
function confirmBox(msg, { danger = false, okLabel = 'تأكيد', icon: ic = 'warn', enterOk = false } = {}) {
  return new Promise(res => {
    let settled = false;
    const settle = v => {
      if (settled) return;
      settled = true;
      modal.overlay.dataset.historySettled = '1';
      res(v);
    };
    const modal = openModal({
      title: 'تأكيد العملية', icon: ic,
      body: h('div', {},
        h('p', { style: { fontWeight: 800, fontSize: '15px', lineHeight: 2 } }, msg),
        enterOk ? h('div', { class: 'f-hint', style: { marginTop: '6px' } }, 'اختصار: Enter = ', okLabel) : null),
      actions: [
        { label: 'إلغاء', cls: 'n', onClick: c => { settle(false); c(); } },
        { label: okLabel, cls: danger ? 'r' : 'g', onClick: c => { settle(true); c(); } },
      ],
      onClose: () => settle(false),
    });
    /* ★ Enter تأكيد سريع — يُطلب صراحةً للرسائل التي تتكرر كثيراً (مثل تأكيد إرجاع البيع) */
    if (enterOk) {
      const okBtn = modal.box.querySelector('.modal-foot .btn:last-child');
      const onKey = e => {
        if (settled) return;
        if (!modal.overlay.isConnected) { window.removeEventListener('keydown', onKey, true); return; }
        if (e.key !== 'Enter' || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
        if ((e.target && e.target.tagName) === 'TEXTAREA') return;
        e.preventDefault(); e.stopImmediatePropagation();
        settle(true); modal.close();
      };
      window.addEventListener('keydown', onKey, true);
      setTimeout(() => { if (!settled && okBtn) okBtn.focus(); }, 40);
    }
  });
}
function promptBox(title, { placeholder = '', value = '', type = 'text', okLabel = 'حفظ' } = {}) {
  return new Promise(res => {
    let settled = false;
    const settle = v => {
      if (settled) return;
      settled = true;
      modal.overlay.dataset.historySettled = '1';
      res(v);
    };
    const inp = h('input', { type, value, placeholder, style: { width: '100%', border: '1.5px solid var(--line)', borderRadius: '12px', padding: '11px 14px', fontWeight: 800, fontSize: '15px', outline: 'none' } });
    const done = (c) => { const v = inp.value.trim(); settle(v || null); c(); };
    const modal = openModal({
      title, icon: 'edit', body: inp,
      actions: [{ label: 'إلغاء', cls: 'n', onClick: c => { settle(null); c(); } }, { label: okLabel, cls: 'g', onClick: done }],
      onClose: () => settle(null),
    });
    inp.focus(); inp.select();
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); done(modal.close); } });
  });
}

/* ───────────────────────── 7) الصور الرمزية الافتراضية ───────────────────────── */
function avatarSVG(gender) {
  if (gender === 'female') {
    return `<svg viewBox="0 0 100 100"><defs><linearGradient id="avf" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#3b82f6"/><stop offset="1" stop-color="#1d4ed8"/></linearGradient></defs><circle cx="50" cy="50" r="50" fill="#eff6ff"/><path d="M50 18c-14 0-22 10-22 24 0 8 2 14 5 18-1 6-3 10-5 13h44c-2-3-4-7-5-13 3-4 5-10 5-18 0-14-8-24-22-24z" fill="url(#avf)"/><circle cx="50" cy="44" r="14" fill="#fde8d8"/><path d="M36 42c0-10 6-16 14-16s14 6 14 16c0 2 0 4-.6 6 1.4-3 .6-8-1.4-10-1 3-4 5-12 5s-11-2-12-5c-2 2-2.8 7-1.4 10-.6-2-.6-4-.6-6z" fill="url(#avf)"/><path d="M28 78c3-9 12-13 22-13s19 4 22 13v4H28z" fill="#fff"/><path d="M28 78c3-9 12-13 22-13s19 4 22 13" fill="none" stroke="#3b82f6" stroke-width="2"/><rect x="44" y="66" width="12" height="4" rx="2" fill="#3b82f6"/></svg>`;
  }
  return `<svg viewBox="0 0 100 100"><defs><linearGradient id="avm" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#22c55e"/><stop offset="1" stop-color="#15803d"/></linearGradient></defs><circle cx="50" cy="50" r="50" fill="#f0fdf4"/><circle cx="50" cy="42" r="15" fill="#fde8d8"/><path d="M35 40c0-9 7-15 15-15s15 6 15 15c0 1.5-.1 3-.4 4.4.8-3.4.2-8.4-2-10.8-1.2 2.8-4.6 4.4-12.6 4.4s-11.4-1.6-12.6-4.4c-2.2 2.4-2.8 7.4-2 10.8-.3-1.4-.4-2.9-.4-4.4z" fill="#334155"/><path d="M26 80c3-11 13-16 24-16s21 5 24 16v6H26z" fill="#fff"/><path d="M26 80c3-11 13-16 24-16s21 5 24 16" fill="none" stroke="url(#avm)" stroke-width="2.5"/><path d="M40 68l6 6 4-8 4 8 6-6" fill="none" stroke="url(#avm)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><rect x="43" y="64" width="14" height="4" rx="2" fill="url(#avm)"/></svg>`;
}
const PREGNANCY_SVG = `<svg viewBox="0 0 64 64" fill="currentColor"><circle cx="28.5" cy="9" r="6.8"/><ellipse cx="27" cy="30.5" rx="8.8" ry="12"/><circle cx="38.5" cy="36.5" r="8.2"/><path d="M21.5 39.5h6.8v16.8c0 1.7-1.4 3-3.1 3s-3.7-1.3-3.7-3z"/></svg>`;
function accountAvatar(acc, size = 40) {
  const s = avatarNode(acc);
  s.style.width = size + 'px'; s.style.height = size + 'px';
  return s;
}

/* ───────────────────────── 8) شاشة تسجيل الدخول ───────────────────────── */
function renderLogin() {
  const row = $('#accounts-row');
  row.innerHTML = '';
  const accs = state.accounts.filter(a => !a.deleted);
  accs.forEach(acc => {
    const c = h('div', { class: 'acc-circle', onclick: () => openPassword(acc) },
            h('div', { class: 'ring' }, h('div', { class: 'acc-face' }, avatarNode(acc))),
      h('div', { class: 'acc-name' }, acc.name),
      acc.role === 'admin' ? h('div', { class: 'acc-badge' }, 'مدير النظام') : null,
    );
    row.append(c);
  });
  row.append(h('div', { class: 'acc-circle add', onclick: openCreateAccount },
    h('div', { class: 'ring' }, h('div', { class: 'acc-face', html: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" style="width:44px;height:44px"><path d="M12 5v14M5 12h14"/></svg>` })),
    h('div', { class: 'acc-name' }, 'إنشاء حساب')));
  $('#login-pharmacy-name').textContent = state.settings.pharmacyName || 'صيدلية درب الشفاء';
}
function tickLoginClock() {
  const el = $('#login-clock'), d = $('#login-date');
  if (el) el.textContent = `${dayName()} • ${timeStr()}`;
  if (d) d.textContent = fmtDate(Date.now());
}
setInterval(tickLoginClock, 1000);

/* نافذة إنشاء حساب */
function openCreateAccount() {
  let photo = null;
  const nameInp = h('input', { placeholder: 'مثال: أحمد محمد' });
    const passInp = h('input', { type: 'password', placeholder: 'نص أو أرقام — أي طول مسموح', autocomplete: 'new-password', dir: 'ltr' });
  const fileInp = h('input', { type: 'file', accept: 'image/*' });
  const apInner = h('div', { class: 'ap-inner' }, avatarNode(null)); // الافتراضي: شعار الصيدلية
    fileInp.addEventListener('change', () => readAvatarFile(fileInp, data => {
    photo = data; apInner.innerHTML = ''; apInner.append(avatarNode({ photo }));
  }));
  const m = openModal({
    title: 'إنشاء حساب جديد', icon: 'user',
    body: h('div', { class: 'form-grid' },
      h('div', { class: 'f-field' }, h('label', {}, 'اسم الحساب ', h('span', { class: 'req' }, '*')), nameInp),
      h('div', { class: 'f-field' }, h('label', {}, 'كلمة المرور ', h('span', { class: 'req' }, '*')), passInp),
      h('div', { class: 'f-field full' },
        h('label', {}, 'صورة الحساب (اختياري)'),
        h('div', { class: 'avatar-preview' },
          h('div', { class: 'ap-frame' }, apInner,
            h('label', { class: 'ap-edit', html: icon('camera') }, fileInp))),
        h('div', { class: 'f-hint', style: { textAlign: 'center', color: 'var(--faint)', fontSize: '11.5px', fontWeight: 700 } },
          'إذا لم تختر صورة، سيُمنح الحساب شعار الصيدلية تلقائياً')),
    ),
    actions: [
      { label: 'إلغاء', cls: 'n', onClick: c => c() },
      { label: 'إنشاء الحساب', cls: 'g', icon: 'check', big: true, onClick: async c => {
                const name = nameInp.value.trim(), pass = passInp.value;
        if (!name) return toast('أدخل اسم الحساب', 'r');
        if (!pass) return toast('أدخل كلمة المرور (حتى حرف واحد يكفي)', 'r');
        if (state.accounts.some(a => !a.deleted && a.name === name)) return toast('يوجد حساب بهذا الاسم مسبقاً', 'r');
        const firstAdmin = !state.accounts.some(a => !a.deleted); // أول حساب بالنظام = مدير تلقائياً
        const acc = { id: uid(), name, photo, role: firstAdmin ? 'admin' : 'staff', createdAt: Date.now() };
        await setPassword(acc, pass); // بصمة PBKDF2 + ملح عشوائي — لا نص صريح
        await save('accounts', acc);
        c(); renderLogin();
        toast(`تم إنشاء حساب «${name}» بنجاح`);
      } },
    ],
  });
}

/* نافذة كلمة المرور — حقل نصي كامل (أحرف/أرقام/رموز وبأي طول حتى حرف واحد) + قفل ضد التخمين */
function openPassword(acc) {
  const lockMsg = h('div', { class: 'lock-msg', style: { display: 'none' } },
    h('span', { html: icon('warn') }), 'محاولات فاشلة كثيرة — الحساب مقفل مؤقتاً، تبقى ', h('b', {}, '0'), ' ثانية');
  const passInp = h('input', { type: 'password', class: 'pass-input', placeholder: 'كلمة المرور', autocomplete: 'current-password', dir: 'ltr' });
  const syncLock = () => {
    const w = guardWait(acc.id);
    lockMsg.style.display = w ? 'flex' : 'none';
    if (w) lockMsg.querySelector('b').textContent = w;
  };
  passInp.addEventListener('input', syncLock);
  let busy = false;
  const enterBtn = h('button', { class: 'btn g big', style: { width: '100%', marginTop: '14px' } }, h('span', { html: icon('check') }), 'دخول');
  const tryLogin = async () => {
    if (busy) return;
    if (guardWait(acc.id)) { syncLock(); return; }
    busy = true; enterBtn.disabled = true;
    try {
      if (await verifyPassword(acc, passInp.value)) {
        guardOK(acc.id); m.close(); await login(acc);
      } else {
        guardFail(acc.id); syncLock();
        passInp.value = ''; passInp.classList.add('err');
        setTimeout(() => passInp.classList.remove('err'), 450);
        if (!guardWait(acc.id)) toast('كلمة المرور غير صحيحة', 'r');
      }
    } finally { busy = false; enterBtn.disabled = false; if (document.body.contains(passInp)) passInp.focus(); }
  };
  enterBtn.addEventListener('click', tryLogin);
  passInp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); tryLogin(); } });
  const m = openModal({
    title: 'تسجيل الدخول', icon: 'lock',
    body: h('div', { style: { textAlign: 'center' } },
      h('div', { class: 'avatar-preview' }, h('div', { class: 'ap-frame' }, h('div', { class: 'ap-inner' }, avatarNode(acc)))),
      h('h3', { style: { fontWeight: 900, fontSize: '19px' } }, acc.name),
      h('p', { style: { color: 'var(--muted)', fontWeight: 700, fontSize: '13px' } }, 'أدخل كلمة المرور للمتابعة — أي أحرف أو أرقام وبأي طول'),
      h('div', { class: 'pass-row' }, passInp,
        h('button', { class: 'pass-eye', type: 'button', title: 'إظهار / إخفاء', html: icon('eye'),
          onclick: () => { passInp.type = passInp.type === 'password' ? 'text' : 'password'; passInp.focus(); } })),
      lockMsg, enterBtn),
  });
  syncLock();
  setTimeout(() => passInp.focus(), 60);
}
async function login(acc) {
  ActionHistory.setEnabled(false);
  state.session = acc.id;
  state.customerId = null;
  $('#login-screen').classList.add('hidden');
  const mustChange = acc.mustChangePass;
  $('#app').classList.remove('hidden');
  renderTopbar(); renderSideNav();
  tabs = [];
  openTab('pos');
  ActionHistory.setEnabled(true);
  toast(`مرحباً بك، ${acc.name}`);
  if (mustChange) setTimeout(() => { openTab('settings'); toast('كلمة مرورك افتراضية ومعروفة — غيّرها الآن من قسم «حسابي»', 'r'); }, 700);
}
function logout() {
  if (window.Markolo) window.Markolo.reset();
  ActionHistory.setEnabled(false);
  state.session = null;
  $('#app').classList.add('hidden');
  $('#login-screen').classList.remove('hidden');
  $('#content').innerHTML = ''; $('#tabs').innerHTML = '';
  if (window._scanInboxOff) {
    try { window._scanInboxOff(); } catch (_) {}
    window._scanInboxOff = null;
  }
  tabs.forEach(t => { if (t.type === 'stocktake' && window.Stocktake) window.Stocktake.discardView(t); });
  tabs.forEach(t => { if (t.type === 'mreport' && window.MaterialReport) window.MaterialReport.dispose(t); });
  tabs = [];
  renderLogin(); tickLoginClock();
}

/* ───────────────────────── 9) الهيكل: الشريط العلوي + الجانبي ───────────────────────── */
const NAV = [
  { type: 'pos',         label: 'نقطة البيع',      icon: 'pos' },
  { type: 'returnsale',  label: 'إرجاع بيع',       icon: 'refresh' },
  { type: 'sales',       label: 'تقرير المبيعات',   icon: 'report' },
  { type: 'inventory',   label: 'المخزن',           icon: 'store' },
  { type: 'stocktake',   label: 'الجرد',            icon: 'paper' },
  { type: 'mreport',     label: 'تقرير مواد',        icon: 'report' },
  { type: 'waste',       label: 'التلف والإكسباير',  icon: 'warn' },
  { type: 'bonus',       label: 'البونص',           icon: 'gift' },
  { type: 'purchase',    label: 'قائمة شراء',       icon: 'purchase' },
  { type: 'returnpurch', label: 'إرجاع شراء',       icon: 'refresh' },
  { type: 'preport',     label: 'تقرير المشتريات',  icon: 'history' },
  { type: 'suppliers',   label: 'حسابات مجهزين',    icon: 'suppliers' },
  { type: 'debts',       label: 'الديون',            icon: 'dollar' },
  { type: 'statement',   label: 'كشف حساب',         icon: 'receipt' },
  { type: 'settings',    label: 'الإعدادات',        icon: 'settings' },
];
function renderTopbar() {
  const acc = me(); if (!acc) return;
  $('#tb-pharmacy-name').textContent = state.settings.pharmacyName;
  const emp = $('#tb-employee');
  emp.innerHTML = '';
    emp.append(accountAvatar(acc, 28), h('b', {}, acc.name),
    acc.role === 'admin' ? h('span', { class: 'badge b' }, 'مدير') : null);
    const lo = $('#btn-logout');
  lo.innerHTML = icon('logout'); lo.onclick = logout;
  $$('.tb-info .win-ctl, .tb-info .theme-seg').forEach(n => n.remove());
  lo.after(themeToggle());
  const wc = winControls(); if (wc) lo.after(wc);
  tickTopClock();
}
function tickTopClock() {
  if (!state.session) return;
  $('#tb-day').textContent = dayName();
  $('#tb-date').textContent = fmtDate(Date.now());
  $('#tb-clock').textContent = timeStr();
}
setInterval(tickTopClock, 1000);
function renderSideNav() {
  const nav = $('#side-nav');
  nav.innerHTML = '';
  const lowCount = state.products.filter(p => !p.deleted && (p.stockBase || 0) <= (state.settings.lowStock ?? 10)).length;
  const debtCount = state.customers.filter(c => !c.deleted && (c.debt || 0) > 0).length;
  const bonusCount = (state.bonuses || []).filter(b => !b.deleted && !b.closedAt).length;
  const wxNow = dateStr().slice(0, 7), wxSoon = dateStr(Date.now() + 90 * 864e5).slice(0, 7);
  const wxExp = state.products.filter(p => !p.deleted && (p.stockBase || 0) > 0 && p.expiry && p.expiry <= wxNow).length;
  const wxNear = state.products.filter(p => !p.deleted && (p.stockBase || 0) > 0 && p.expiry && p.expiry > wxNow && p.expiry <= wxSoon).length;
  NAV.forEach(n => {
        const item = h('div', { class: 'nav-item', dataset: { nav: n.type }, onclick: () => {
      if (n.type === 'pos') { const first = tabs.find(t => t.type === 'pos'); if (first) { activateTab(first.id); return; } } // تنقّل لأول نقطة بيع مفتوحة — التبويب الجديد حصرياً من زر +
      openTab(n.type);
    } },
      h('span', { class: 'nav-main' },
        h('span', { html: icon(n.icon) }), h('span', { class: 'nav-label' }, n.label)),
      n.type === 'debts' && debtCount ? h('span', { class: 'nav-count' }, debtCount) : null,
      n.type === 'bonus' && bonusCount ? h('span', { class: 'nav-count g' }, bonusCount) : null,
      n.type === 'waste' && (wxExp + wxNear) ? h('span', { class: 'nav-count' + (wxExp ? '' : ' amber'), title: `${wxExp} صنف منتهي • ${wxNear} صنف يقترب من الانتهاء خلال 90 يوم` }, wxExp + wxNear) : null);
    nav.append(item);
  });
  markActiveNav();
}
function markActiveNav() {
  const act = tabs.find(t => t.id === activeTabId);
  $$('#side-nav .nav-item').forEach(el =>
        el.classList.toggle('active', !!act && el.dataset.nav === act.type && ['pos','returnsale','sales','inventory','stocktake','mreport','waste','bonus','purchase','returnpurch','preport','suppliers','statement','settings','debts'].includes(act.type)));
}

/* ───────────────────────── 10) مدير التبويبات (نمط المتصفح) ───────────────────────── */
let tabs = [], activeTabId = null, posCounter = 1;
const LIVE_TABS = ['sales','inventory','stocktake','mreport','waste','bonus','preport','suppliers','statement','debts']; // تبويبات تقريرية تُحدَّث تلقائياً عند فتحها
const TAB_META = {
  pos:       { title: () => `نقطة بيع ${'' + ''}`.trim() || 'نقطة بيع', icon: 'pos' },
  sales:     { title: () => 'تقرير المبيعات',  icon: 'report' },
  inventory: { title: () => 'المخزن',          icon: 'store' },
  stocktake: { title: () => 'الجرد',           icon: 'paper' },
  mreport:   { title: () => 'تقرير المواد',     icon: 'report' },
  waste:     { title: () => 'التلف والإكسباير', icon: 'warn' },
  bonus:     { title: () => 'البونص',          icon: 'gift' },
  purchase:  { title: () => 'قائمة شراء',      icon: 'purchase' },
  preport:   { title: () => 'تقرير المشتريات', icon: 'history' },
  suppliers: { title: () => 'حسابات مجهزين',   icon: 'suppliers' },
    settings:  { title: () => 'الإعدادات',       icon: 'settings' },
  returnsale:  { title: () => 'إرجاع بيع',     icon: 'refresh' },
  returnpurch: { title: () => 'إرجاع شراء',    icon: 'refresh' },
  statement:   { title: () => 'كشف حساب',      icon: 'receipt' },
  debts:       { title: () => 'الديون',          icon: 'dollar' },
  product:   { title: () => 'إضافة صنف',       icon: 'pill' },
  editsale:  { title: () => 'تعديل قائمة بيع', icon: 'edit' },
  editpurch: { title: () => 'تعديل قائمة شراء',icon: 'edit' },
  details:   { title: () => 'تفاصيل صنف',      icon: 'eye' },
  scanner:   { title: () => 'ماسح الفواتير',   icon: 'camera' },
};
const tabMotionMap = new WeakMap();
const TAB_MOTION_SELECTORS = [
  ':scope > .page > .page-head',
  ':scope > .page > .filter-bar',
  ':scope > .page > .page-body',
  ':scope > .page > .page-footer',
  ':scope > .page > .cart-wrap',
  ':scope > .page > .readonly-banner',
  ':scope > .page > .ep-actions',
  ':scope > .pos-layout > .pos-center > *',
  ':scope > .pos-layout > .pos-side > *',
  ':scope > .pos-layout > div > .pos-center > *',
  ':scope > .pos-layout > div > .pos-side > *',
  ':scope > .pos-layout > .pos-footer .total-card',
  ':scope > .pos-layout > .pos-footer .pay-btn',
].join(',');

function cancelTabMotion(pane) {
  const motions = pane && tabMotionMap.get(pane);
  if (!motions) return;
  motions.forEach(a => { try { a.cancel(); } catch (_) {} });
  tabMotionMap.delete(pane);
}

function animateTab(tab) {
  if (!tab || !tab.el) return;
  cancelTabMotion(tab.el);
  if (!tab.el.isConnected || !tab.el.classList.contains('active') || document.hidden) return;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const nodes = Array.from(tab.el.querySelectorAll(TAB_MOTION_SELECTORS)).slice(0, 16);
  const motions = [];
  nodes.forEach((el, i) => {
    if (!el || !el.isConnected || el.getAttribute('hidden') !== null) return;
    const anim = el.animate([
      { opacity: 0, transform: 'translateY(24px) scale(.982)' },
      { opacity: 1, transform: 'translateY(-3px) scale(1.002)', offset: .72 },
      { opacity: 1, transform: 'translateY(0) scale(1)' }
    ], {
      duration: 560,
      delay: Math.min(i, 14) * 55,
      easing: 'cubic-bezier(.22,1,.36,1)',
      fill: 'backwards'
    });
    motions.push(anim);
  });

  if (!motions.length) return;
  tabMotionMap.set(tab.el, motions);
  Promise.all(motions.map(a => a.finished)).then(() => {
    if (tabMotionMap.get(tab.el) !== motions) return;
    motions.forEach(a => { try { a.cancel(); } catch (_) {} });
    tabMotionMap.delete(tab.el);
  }).catch(() => {});
}

function disposeTab(tab, persist = true) {
  if (!tab) return;
  cancelTabMotion(tab.el);
  if (tab.type === 'scanner' && window._scanInboxOff) {
    try { window._scanInboxOff(); } catch (_) {}
    window._scanInboxOff = null;
  }
  if (tab.type === 'mreport' && window.MaterialReport) window.MaterialReport.dispose(tab, persist);
  if (tab.type === 'stocktake' && window.Stocktake) return window.Stocktake.dispose(tab, persist);
}

const LATEST_REPORT_TABS = new Set(['sales', 'mreport', 'waste', 'bonus', 'preport', 'statement', 'details']);
function scrollReportLatest(tab, force = false) {
  if (!tab || !LATEST_REPORT_TABS.has(tab.type) || activeTabId !== tab.id) return;
  if (tab.state.reportAtLatest && !force) return;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (activeTabId !== tab.id || tab.state.reportAtLatest && !force) return;
    const hosts = Array.from(tab.el.querySelectorAll('.mr-page .page-body, .tbl-scroll, .bn-body, .page-body'));
    const page = tab.el.querySelector('.page');
    if (!hosts.length && page) hosts.push(page);
    if (!hosts.length) return;
    if (tab.type === 'bonus') {
      hosts.forEach(el => { el.scrollTop = 0; });
      if (page) page.scrollTop = 0;
    } else {
      hosts.forEach(el => { el.scrollTop = el.scrollHeight; });
      if (page && page.scrollHeight > page.clientHeight) page.scrollTop = page.scrollHeight;
    }
    tab.state.reportAtLatest = true;
  }));
}

function openTabRaw(type, props = {}) {
  // التبويبات الفريدة: واحد من كل نوع (عدا نقطة البيع والتعديلات والتفاصيل)
    const singleton = ['sales','inventory','stocktake','mreport','waste','bonus','preport','suppliers','settings','purchase','scanner','returnsale','returnpurch','statement','debts'];
  if (singleton.includes(type)) {
    const ex = tabs.find(t => t.type === type);
    if (ex) { activateTab(ex.id); return ex; }
  }
  let title = props.title || TAB_META[type].title();
  if (type === 'pos' && !props.title) title = `نقطة بيع ${tabs.filter(t => t.type === 'pos').length + 1}`;
  const tab = { id: uid(), type, title, icon: TAB_META[type].icon, props, state: props.state || {} };
  tab.el = h('div', { class: 'tab-pane', dataset: { tab: tab.id } });
  $('#content').append(tab.el);
  tabs.push(tab);
  renderTabStrip();
  renderTabContent(tab);
  activateTab(tab.id, true);
  return tab;
}
function openTab(type, props = {}) {
  if (type === 'stocktake') {
    let opened;
    return ActionHistory.recordUIWork('فتح تبويب', null, async () => {
      opened = openTabRaw(type, props);
      await opened._renderPromise;
    }).then(() => opened);
  }
  return ActionHistory.recordUI('فتح تبويب', null, () => openTabRaw(type, props));
}
async function closeTabRaw(id) {
  const i = tabs.findIndex(t => t.id === id);
  if (i < 0) return;
  const closing = tabs[i];
  const disposal = disposeTab(closing);
  if (disposal && typeof disposal.then === 'function') await disposal;
  closing.el.remove();
  tabs.splice(i, 1);
  if (!tabs.length) { openTab('pos'); return; }
  if (activeTabId === id) {
    /* ★ تبويب فُتح من سلة (نقطة بيع / قائمة شراء / جرد) يرجع إليها عند الإغلاق، لا إلى التبويب الجانبي */
    const rt = closing.props && closing.props.returnTab && tabs.find(t => t.id === closing.props.returnTab);
    activateTab(rt ? rt.id : tabs[Math.max(0, i - 1)].id);
    if (rt) { restoreCartView(rt); renderSideNav(); }
  }
  renderTabStrip();
}
async function closeTab(id) {
  const closing = tabs.find(t => t.id === id);
  if (!closing) return;
  if (closing.type === 'stocktake' && window.Stocktake && Stocktake.needsFlush && Stocktake.needsFlush(closing)) {
    await Stocktake.flush(closing);
    ActionHistory.flush();
  }
  return ActionHistory.perform('إغلاق تبويب', closing, () => closeTabRaw(id));
}
function activateTab(id, contentReady = false) {
  activeTabId = id;
  tabs.forEach(t => t.el.classList.toggle('active', t.id === id));
  renderTabStrip(true);
  markActiveNav();
  const t = tabs.find(x => x.id === id);
  const keepLatest = !!(t && t.state.reportAtLatest);
  if (t && !contentReady && LIVE_TABS.includes(t.type)) {
    t.state.reportAtLatest = false;
    renderTabContent(t);
  }
  animateTab(t);
  if (keepLatest) scrollReportLatest(t, true); else scrollReportLatest(t);
}
function renderTabStrip(ensureActiveVisible = false) {
  const box = $('#tabs');
  const scrollLeft = box.scrollLeft;
  box.innerHTML = '';
  tabs.forEach(t => {
    box.append(h('div', { class: 'tab' + (t.id === activeTabId ? ' active' : ''), onclick: () => activateTab(t.id) },
      h('span', { html: icon(t.icon) }),
      h('span', { class: 'tab-title' }, t.title),
      h('span', { class: 'tab-close', html: icon('close'), onclick: e => { e.stopPropagation(); closeTab(t.id); } })));
  });
  box.scrollLeft = scrollLeft;
  const active = box.querySelector('.tab.active');
  if (ensureActiveVisible && active) {
    const ar = active.getBoundingClientRect(), br = box.getBoundingClientRect();
    if (ar.left < br.left || ar.right > br.right) active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  markActiveNav();
}
function renderTabContent(tab) {
  const R = {
    pos: renderPOS, sales: renderSalesReport, inventory: renderInventory, stocktake: tab => window.Stocktake.render(tab), mreport: tab => window.MaterialReport.render(tab),
    purchase: renderPurchase, preport: renderPurchaseReport, suppliers: renderSuppliers,
    settings: renderSettings, product: renderProductForm, editsale: renderEditSale,
        editpurch: renderEditPurchase, details: renderProductDetails, scanner: renderScannerTab,
    returnsale: renderReturnSale, returnpurch: renderReturnPurchase, statement: renderStatement, debts: renderDebts,
    bonus: renderBonus, waste: renderWaste,
  };
  tab.el.innerHTML = '';
  tab._renderPromise = (R[tab.type] || renderPOS)(tab);
  return tab._renderPromise;
}
function refreshActiveTab() {
  const t = tabs.find(x => x.id === activeTabId);
  if (t && t.type === 'waste' && t.state && !t.state.busy && typeof t.state.draw === 'function') t.state.draw();
  else if (t && !['pos','editsale','editpurch','product','purchase','scanner','returnsale','returnpurch','waste','stocktake'].includes(t.type)) {
    const keepLatest = !!t.state.reportAtLatest;
    t.state.reportAtLatest = false;
    renderTabContent(t);
    if (keepLatest) scrollReportLatest(t, true);
  }
  renderSideNav();
}

/* ───────────────────────── 11) مساعدات المنتجات والتعبئة ───────────────────────── */
// units: [{name, perNext}] من الأكبر للأصغر — الأخيرة هي الوحدة الصغرى (perNext=1)
function unitFactor(p, idx) { let f = 1; for (let i = idx; i < p.units.length; i++) f *= (p.units[i].perNext || 1); return f; }
function baseFactor(p) { return unitFactor(p, 0); }
function costPerUnit(p, idx) { return (p.purchasePriceTop / baseFactor(p)) * unitFactor(p, idx); }
/* سعر بيع الوحدة: تسعير خاص محفوظ لكل تعبئة، وإن لم يوجد يُشتق من الأساس بالمعامل */
function salePerUnit(p, idx) {
  const v = p.salePrices && +p.salePrices[idx];
  return v > 0 ? v : p.salePriceBase * unitFactor(p, idx);
}
function pieceProfit(p) { return p.salePriceBase - p.purchasePriceTop / (baseFactor(p) || 1); }
function stockInUnit(p, idx) { return Math.floor((p.stockBase || 0) / unitFactor(p, idx) * 100) / 100; }
function latestPurchaseCostBase(p) {
  const docs = state.purchases.filter(pu => pu.type === 'purchase' && !pu.deleted).sort((a, b) => (b.ts || 0) - (a.ts || 0));
  for (const pu of docs) {
    for (const it of pu.items || []) {
      if (it.productId !== p.id || !(+it.qtyBase > 0) || !(+it.total > 0)) continue;
      const cost = +it.total / +it.qtyBase;
      if (cost > 0) return cost;
    }
  }
  const bf = baseFactor(p) || 1;
  return Math.max(0, (+p.purchasePriceTop || 0) / bf);
}
function purchaseLineCostBase(it, p) {
  if (it.costBase != null && isFinite(+it.costBase)) return Math.max(0, +it.costBase);
  const ui = Math.max(0, Math.min(p.units.length - 1, +it.unitIdx || 0));
  const qb = +it.qtyBase || (num(it.qty) || 0) * unitFactor(p, ui);
  if (qb > 0 && +it.total > 0) return +it.total / qb;
  return Math.max(0, (+it.buyPrice || 0) / (unitFactor(p, ui) || 1));
}
function ensurePurchaseValueBase(p) {
  if (p.purchaseValueBase != null && isFinite(+p.purchaseValueBase)) return +p.purchaseValueBase;
  let qty = 0, value = 0, hasDocs = false;
  for (const pu of state.purchases.filter(x => !x.deleted && (x.type === 'purchase' || x.type === 'return'))) {
    for (const it of pu.items || []) {
      if (it.productId !== p.id) continue;
      const ui = Math.max(0, Math.min(p.units.length - 1, +it.unitIdx || 0));
      const qb = +it.qtyBase || (num(it.qty) || 0) * unitFactor(p, ui);
      const sign = pu.type === 'purchase' ? 1 : -1;
      qty += sign * qb; value += sign * qb * purchaseLineCostBase(it, p); hasDocs = true;
    }
  }
  const stock = Math.max(0, +p.stockBase || 0);
  p.purchaseValueBase = hasDocs && Math.abs(qty - stock) < 0.01
    ? value : stock * (+p.purchasePriceTop || 0) / (baseFactor(p) || 1);
  return p.purchaseValueBase;
}
function adjustStockKeepingAverage(p, deltaQtyBase, { syncBatches = true, batchId = '', expiry = '' } = {}) {
  const oldStock = Math.max(0, +p.stockBase || 0);
  const oldValue = ensurePurchaseValueBase(p);
  const nextStock = Math.max(0, Math.round((oldStock + deltaQtyBase) * 100) / 100);
  const avgBase = oldStock > 0 ? oldValue / oldStock : (+p.purchasePriceTop || 0) / (baseFactor(p) || 1);
  p.stockBase = nextStock;
  if (syncBatches) syncBatchMovement(p, deltaQtyBase, oldStock, { batchId, expiry });
  p.purchaseValueBase = nextStock * avgBase;
}
/* ★ حركة الدفعات: تُستدعى بعد تحديث stockBase مباشرة.
   السالب ⇒ سحب من الدفعة المحددة ثم الأقرب إكسبايراً (FEFO).
   الموجب ⇒ دمج بنفس إكسباير الدفعة الموجودة أو إنشاء دفعة جديدة. */
function syncBatchMovement(p, deltaQtyBase, oldStock, opts = {}) {
  const d = Math.round((+deltaQtyBase || 0) * 100) / 100;
  if (!p || !d) return null;
  const BF = (typeof BatchFlow !== 'undefined' && BatchFlow) ? BatchFlow : null;
  if (d < 0) {
    const q = Math.min(-d, Math.max(0, Math.round((+oldStock || 0) * 100) / 100));
    if (!(q > 0)) return null;
    if (BF) {
      let bid = opts.batchId || '';
      if (!bid && opts.expiry && typeof BF.idByExpiry === 'function') bid = BF.idByExpiry(p, opts.expiry);
      return { allocs: BF.takeOut(p, q, bid, opts.expiry) };
    }
    if ((p.batches || []).length && typeof wxDeductBatches === 'function') wxDeductBatches(p, q);
    return null;
  }
  if (BF) return { added: BF.addIn(p, d, opts.expiry) };
  return null;
}
/* ★ صرف مبيع من الدفعات: يسحب من الدفعة التي اختارها الصيدلي (أو الأقرب إكسبايراً
   تلقائياً) ويُسجّل ما سُحب فعلياً على السطر نفسه ليرجع لنفس دفعته عند الإرجاع. */
function applySaleStockOut(items) {
  const BF = (typeof BatchFlow !== 'undefined' && BatchFlow) ? BatchFlow : null;
  let touched = false;
  for (const it of items || []) {
    const p = findProd(it.productId);
    if (!p) continue;
    const oldStock = Math.max(0, +p.stockBase || 0);
    const q = Math.min(Math.max(0, +it.qtyBase || 0), oldStock);
    adjustStockKeepingAverage(p, -it.qtyBase, { syncBatches: !BF, batchId: it.batchId || '' });
    if (!BF || !(q > 0)) continue;
    const allocs = BF.takeOut(p, q, it.batchId || '', it.expiry || '');
    if (!allocs.length) continue;
    it.batchAlloc = allocs;
    it.batchId = allocs[0].batchId || it.batchId || '';
    it.expiry = allocs[0].expiry || it.expiry || p.expiry || '';
    touched = true;
  }
  return touched;
}
/* ★ إرجاع مبيع للمخزون: يرجع كل جزء لنفس دفعته الأصلية، وإذا اختفت الدفعة
   يرجع لدفعة بنفس الإكسباير أو ينشئ دفعة جديدة — لا يضيع تاريخ الانتهاء. */
function applySaleStockIn(items) {
  const BF = (typeof BatchFlow !== 'undefined' && BatchFlow) ? BatchFlow : null;
  let touched = false;
  for (const it of items || []) {
    const p = findProd(it.productId);
    if (!p) continue;
    const q = Math.max(0, +it.qtyBase || 0);
    adjustStockKeepingAverage(p, it.qtyBase, { syncBatches: !BF });
    if (!BF || !(q > 0)) continue;
    const parts = (Array.isArray(it.batchAlloc) && it.batchAlloc.length)
      ? it.batchAlloc
      : [{ batchId: it.batchId || '', expiry: it.expiry || p.expiry || '', qtyBase: q }];
    BF.restoreMany(p, parts);
    touched = true;
  }
  return touched;
}
function adjustPurchaseStockValue(p, deltaQtyBase, costBase, opts = {}) {
  const oldStock = Math.max(0, +p.stockBase || 0), oldAvg = Math.max(0, +p.purchasePriceTop || 0);
  const oldValue = ensurePurchaseValueBase(p);
  const nextStock = Math.round((oldStock + deltaQtyBase) * 100) / 100;
  p.stockBase = nextStock;
  if (opts.syncBatches !== false) syncBatchMovement(p, deltaQtyBase, oldStock, opts);
  if (!isFinite(+costBase)) return;
  const value = oldValue + deltaQtyBase * Math.max(0, +costBase || 0);
  p.purchaseValueBase = value;
  const avg = nextStock > 0 ? Math.max(0, value / nextStock) : 0;
  p.purchasePriceTop = Math.round(avg * (baseFactor(p) || 1) * 100) / 100;
}
function groupedPurchaseLines(items) {
  const groups = new Map();
  for (const it of items) {
    const p = findProd(it.productId);
    if (!p) continue;
    const ui = Math.max(0, Math.min(p.units.length - 1, +it.unitIdx || 0));
    const qtyBase = Math.max(0, +it.qtyBase || (num(it.qty) || 0) * unitFactor(p, ui));
    const g = groups.get(p.id) || { p, qtyBase: 0, value: 0 };
    g.qtyBase += qtyBase;
    g.value += qtyBase * purchaseLineCostBase(it, p);
    groups.set(p.id, g);
  }
  return groups;
}
function returnStockError(items, stockById = null) {
  for (const g of groupedPurchaseLines(items).values()) {
    const available = stockById ? (stockById.get(g.p.id) ?? g.p.stockBase ?? 0) : (g.p.stockBase || 0);
    if (g.qtyBase > available + 0.001) return `الكمية المرتجعة من «${g.p.brandName}» أكبر من المخزون المتاح`;
  }
  return '';
}
async function applyPurchaseStockLines(items, sign) {
  /* ★ سطر بسطر (لا تجميع) حتى تصل إكسباير/دفعة كل سطر لحركة المخزون */
  for (const it of items || []) {
    const p = findProd(it.productId);
    if (!p) continue;
    const ui = Math.max(0, Math.min(p.units.length - 1, +it.unitIdx || 0));
    const qtyBase = Math.max(0, +it.qtyBase || (num(it.qty) || 0) * unitFactor(p, ui));
    if (!(qtyBase > 0)) continue;
    adjustPurchaseStockValue(p, sign * qtyBase, purchaseLineCostBase(it, p),
      { expiry: it.expiry || '', batchId: it.batchId || '' });
    await save('products', p);
  }
}
function captureProductStock(items) {
  const balances = new Map();
  for (const it of items || []) {
    const p = it && it.productId && findProd(it.productId);
    if (p && !balances.has(p.id)) balances.set(p.id, Math.max(0, +p.stockBase || 0));
  }
  return balances;
}
async function notifyStocktakeChange(meta, before) {
  if (!window.Stocktake || typeof window.Stocktake.noteStockChange !== 'function') return;
  const changes = [];
  for (const [id, oldStock] of before) {
    const p = findProd(id);
    if (!p) continue;
    const newStock = Math.max(0, +p.stockBase || 0), delta = Math.round((newStock - oldStock) * 100) / 100;
    if (Math.abs(delta) > 0.004) changes.push({ productId: id, beforeBase: oldStock, afterBase: newStock, deltaBase: delta });
  }
  if (!changes.length) return;
  try { for (const item of changes) await window.Stocktake.noteProductChange(findProd(item.productId)); }
  catch (e) { console.warn('stocktake stock-change:', e); }
}
function smallUnitName(p) { return p.units[p.units.length - 1].name; }
function bigUnitName(p) { return p.units[0].name; }
/* ═══ محرك البحث العربي الذكي ═══ */
function arNorm(s) {
  return String(s == null ? '' : s).toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')            // تشكيل + تطويل
    .replace(/[أإآٱ]/g, 'ا').replace(/[ىيئی]/g, 'ي').replace(/ؤ/g, 'و').replace(/ة/g, 'ه').replace(/ک/g, 'ك')
    .replace(/[\u0660-\u0669]/g, d => d.charCodeAt(0) - 0x0660)
    .replace(/[\u06F0-\u06F9]/g, d => d.charCodeAt(0) - 0x06F0)
    .replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}
const _rawQ = q => String(q || '').trim().toLowerCase()
  .replace(/[\u0660-\u0669]/g, d => d.charCodeAt(0) - 0x0660)
  .replace(/[\u06F0-\u06F9]/g, d => d.charCodeAt(0) - 0x06F0);
const _stripAl = w => (w.length > 3 && w.startsWith('ال')) ? w.slice(2) : w;   // الاسبرين = اسبرين = أسبرين
const arTokens = s => arNorm(s).split(' ').filter(Boolean).map(_stripAl);
const _prodIdx = new WeakMap();   // WeakMap حتى لا تُخزَّن الفهارس داخل المنتج وتُرسَل إلى Firebase
function _prodIndex(p) {
  const sig = [p.brandName, p.scientificName, p.dose, p.company, p.form].join('\u0001');
  let c = _prodIdx.get(p);
  if (c && c.sig === sig) return c;
  const nameT = arTokens(p.brandName);
  c = { sig, nameT, sciT: arTokens(p.scientificName), otherT: arTokens([p.dose, p.company, p.form].join(' ')), full: nameT.join(' ') };
  _prodIdx.set(p, c);
  return c;
}
function _lev(a, b, max) {   // مسافة Damerau: تبديل حرفين متجاورين = خطأ واحد
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2 = null, prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur.push(v);
    }
    prev2 = prev; prev = cur;
  }
  return prev[b.length];
}
function _isSubseq(t, w) { let i = 0; for (let j = 0; j < w.length && i < t.length; j++) if (w[j] === t[i]) i++; return i === t.length; }
function _tokScore(t, w, fuzzy) {
  if (w === t) return 100;
  if (w.startsWith(t)) return 80;
  if (t.length >= 2 && w.includes(t)) return 60;          // نسيت الحرف الأول: «سبرين» ← «اسبرين»
  if (!fuzzy || t.length < 3 || w.length < 3) return 0;
  const max = t.length <= 5 ? 1 : 2;
  let best = _lev(t, w, max);
  if (best > max && w.length > t.length) best = Math.min(best, _lev(t, w.slice(0, t.length), max), _lev(t, w.slice(0, t.length + 1), max));
  if (best <= max) return 45 - best * 10;                  // خطأ إملائي أو حرفان معكوسان
  const gap = w.length - t.length;
  if (t.length >= 4 && gap >= 1 && gap <= 2 && _isSubseq(t, w)) return 30;
  return 0;
}
const _W = [['nameT', 1], ['sciT', .85], ['otherT', .6]];
function _scoreProduct(p, qt, fuzzy) {
  const ix = _prodIndex(p); let total = 0;
  for (const t of qt) {
    let best = 0;
    for (const [k, wt] of _W) for (const w of ix[k]) {
      const s = _tokScore(t, w, fuzzy && k !== 'otherT') * wt;
      if (s > best) best = s;
    }
    if (!best) return 0;
    total += best;
  }
  const phrase = qt.join(' ');
  if (ix.full === phrase) total += 140;
  else if (ix.full.startsWith(phrase)) total += 70;
  else if (phrase.length >= 3 && ix.full.includes(phrase)) total += 25;
  return total;
}
/* ═══ انعكاس لوحة المفاتيح: عربي ↔ إنكليزي على نفس الأزرار (تخطيط Arabic 101) ═══ */
const LAY_AR2EN = {
  'ض':'q','ص':'w','ث':'e','ق':'r','ف':'t','غ':'y','ع':'u','ه':'i','خ':'o','ح':'p','ج':'[','د':']',
  'ش':'a','س':'s','ي':'d','ب':'f','ل':'g','ا':'h','ت':'j','ن':'k','م':'l','ك':';','ط':"'",
  'ئ':'z','ء':'x','ؤ':'c','ر':'v','ى':'n','ة':'m','و':',','ز':'.','ظ':'/','ذ':'`',
  'أ':'h','إ':'h','آ':'h','ٱ':'h','ی':'d','ک':';'
};
const LAY_EN2AR = {};
for (const ar in LAY_AR2EN) if (!LAY_EN2AR[LAY_AR2EN[ar]]) LAY_EN2AR[LAY_AR2EN[ar]] = ar;
function layFlip(s) {                    // يبدّل كل حرف بحرف الزر نفسه في اللوحة الأخرى
  let out = '', hits = 0;
  for (const ch of String(s == null ? '' : s)) {
    const l = ch.toLowerCase();
    if (LAY_AR2EN[l] !== undefined) { out += LAY_AR2EN[l]; hits++; }
    else if (LAY_EN2AR[l] !== undefined) { out += LAY_EN2AR[l]; hits++; }
    else out += ch;
  }
  return hits ? out : '';
}
const _addVariant = (list, text, lay, rev) => {
  const t = arTokens(text);
  if (!t.length) return;
  const sig = `${lay}|${rev}|${t.join(' ')}`;
  if (!list.some(v => v.sig === sig)) list.push({ t, lay, rev, sig });
};
const _reverseToken = t => /^\d+$/.test(t) ? t : [...t].reverse().join('');
function _queryVariants(q) {             // الأصل + انعكاس اللوحة + عكس الحروف/الكلمات، مع دمجها
  const list = [], sources = [{ text: String(q || ''), lay: 0 }];
  const flip = layFlip(q);
  if (flip) sources.push({ text: flip, lay: 1 });
  for (const source of sources) {
    _addVariant(list, source.text, source.lay, 0);
    const tokens = arNorm(source.text).split(' ').filter(Boolean);
    if (!tokens.some(t => t.length >= 3 && /\p{L}/u.test(t))) continue;
    _addVariant(list, tokens.map(_reverseToken).join(' '), source.lay, 1);
    if (tokens.length > 1) _addVariant(list, [...tokens].reverse().join(' '), source.lay, 1);
  }
  return list;
}
const _layHits = new Set();              // أصناف جاءت عبر انعكاس اللوحة أو الحروف
const _smartHits = new Set();            // أصناف جاءت عبر تصحيح خطأ إملائي
const _bcEq  = (p, raw) => (p.barcodes || []).some(b => String(b).toLowerCase() === raw);
const _bcHit = (p, raw) => (p.barcodes || []).some(b => String(b).toLowerCase().includes(raw));
function prodMatches(p, q) {   // للفلاتر (المخزن…)
  const raw = _rawQ(q); if (!raw) return true;
  if (/^\d+$/.test(raw)) return _bcHit(p, raw);
  const vars = _queryVariants(q);
  if (!vars.length) return false;
  for (const v of vars) if (_scoreProduct(p, v.t, true) > 0) return true;
  return _bcHit(p, raw);
}
function searchProducts(q) {
  const raw = _rawQ(q);
  _layHits.clear(); _smartHits.clear();
  if (!raw) return [];
  const live = state.products.filter(p => !p.deleted);
  const exact = live.find(p => _bcEq(p, raw));
  if (exact) return [exact];
  if (/^\d+$/.test(raw)) return live.filter(p => _bcHit(p, raw)).slice(0, 12);
  const vars = _queryVariants(q);
  const rank = (a, b) => b.s - a.s || a.p.brandName.length - b.p.brandName.length || a.p.brandName.localeCompare(b.p.brandName, 'ar');
  if (!vars.length) return live.filter(p => _bcHit(p, raw)).slice(0, 12);
  const best = new Map(), strictIds = new Set();
  const feed = (arr, base, v, fuzzy) => arr.forEach(x => {
    const weight = v.lay ? .84 : v.rev ? .92 : 1;
    const s = base + Math.round(x.s * weight), cur = best.get(x.p.id);
    if (!cur || s > cur.s) best.set(x.p.id, { p: x.p, s, lay: v.lay, rev: v.rev, fuzzy });
  });
  for (const v of vars) {
    const strict = [];
    for (const p of live) {
      const s = _scoreProduct(p, v.t, false);
      if (s) strict.push({ p, s });
      else if (_bcHit(p, raw)) strict.push({ p, s: 50 });
    }
    strict.forEach(x => strictIds.add(x.p.id));
    const base = v.lay ? (v.rev ? 230 : 310) : (v.rev ? 270 : 600);
    feed(strict, base, v, false);
  }
  if (strictIds.size < 4 && vars.some(v => v.t.some(t => t.length >= 3))) {
    for (const v of vars) {
      const fz = [];
      for (const p of live) {
        if (strictIds.has(p.id)) continue;
        const s = _scoreProduct(p, v.t, true);
        if (s) fz.push({ p, s });
      }
      const base = v.lay ? (v.rev ? 130 : 150) : (v.rev ? 180 : 420);
      feed(fz, base, v, true);
    }
  }
  const out = [...best.values()].sort(rank).slice(0, 12);
  out.forEach(x => {
    if (x.lay || x.rev) _layHits.add(x.p.id);
    if (x.fuzzy) _smartHits.add(x.p.id);
  });
  return out.map(x => x.p);
}
function bindProductSearch(input, draw, delay = 120) {
  let timer = 0;
  const paint = () => { if (input.isConnected) draw(); };
  const flush = () => {
    if (timer) { clearTimeout(timer); timer = 0; }
    paint();
  };
  input.addEventListener('input', () => {
    if (timer) clearTimeout(timer);
    timer = 0;
    const raw = _rawQ(input.value);
    if (!raw || /^\d+$/.test(raw)) { flush(); return; }
    timer = setTimeout(() => { timer = 0; paint(); }, delay);
  });
  input.addEventListener('keydown', e => {
    if (e.key === 'Escape') { if (timer) clearTimeout(timer); timer = 0; return; }
    if (timer && (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp')) flush();
  }, true);
  return flush;
}

/* ───────────────────────── 12) نقطة البيع ───────────────────────── */
function saleRequiredAmount(st, items = st.cart) {
  return Math.max(0, items.reduce((s, it) => s + it.sale * it.qty, 0) - (st.discount || 0));
}
function saleCollectedAmount(st, items = st.cart) {
  return st.collectedTouched ? Math.max(0, num(st.collected)) : saleRequiredAmount(st, items);
}
function renderPOS(tab) {
  const st = tab.state;
  st.cart = st.cart || [];           // [{productId,name,unitIdx,qty,cost,sale}]
  st.discount = st.discount || 0;
  st.sideTab = st.sideTab || 'dr';

 const wrap = h('div', { class: 'pos-layout' }); // ★ سلة واحدة بشعار الصيدلية — الزبون يُختار لحظة الحفظ
  const center = h('div', { class: 'pos-center' });

  /* محرك البحث */
  const sInput = h('input', { placeholder: 'ابحث بالاسم أو أدخل الباركود…', autocomplete: 'off' });
  const sugBox = h('div', { class: 'suggestions' });
  st.searchInput = sInput;
  setupTransactionShortcuts(tab, sInput, {
    items: st.cart, kind: 'sale', sugBox,
    render: () => st.renderCart(), renderTotals: () => st.renderTotals()
  });
  let selIdx = -1, sugItems = [];
  function renderSugs() {
    const q = sInput.value;
    sugItems = searchProducts(q); selIdx = -1;
    sugBox.innerHTML = '';
    if (!q.trim()) { sugBox.classList.remove('show'); return; }
    if (!sugItems.length) {
      sugBox.append(h('div', { class: 'sug-empty' }, `لا نتائج لـ «${q}» — أضف الصنف من قائمة الشراء`));
    } else {
      sugItems.forEach((p, i) => {
        sugBox.append(h('div', { class: 'sug-item', onclick: () => { pickProduct(p); } },
          h('span', { class: 'sug-ic', html: icon('pill') }),
          h('div', { class: 'sug-name' }, p.brandName, coTag(p),
            _layHits.has(p.id)
              ? h('span', { class: 'sug-lay', title: 'حروف معكوسة أو لوحة مفاتيح مختلفة' }, '↔ كتابة معكوسة')
              : _smartHits.has(p.id) ? h('span', { class: 'sug-lay', title: 'تصحيح قريب من الاسم المسجل' }, '✦ اقتراح ذكي') : null,
            h('small', {}, `${p.scientificName || ''}${p.scientificName ? ' • ' : ''}${p.form || ''} ${p.dose || ''}`)),
          h('span', { class: 'sug-stock' + ((p.stockBase || 0) <= (state.settings.lowStock ?? 10) ? ' low' : '') },
            `المخزون: ${fmt(p.stockBase || 0)} ${smallUnitName(p)}`),
          h('span', { class: 'sug-price' }, `${fmt(salePerUnit(p, p.units.length - 1))} ${cur()}`)));
      });
    }
    sugBox.classList.add('show');
  }
  function pickProduct(p) {
    addToCart(tab, p);
    sInput.value = ''; sugBox.classList.remove('show'); sInput.focus();
  }
  bindProductSearch(sInput, renderSugs);
  sInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      const q = sInput.value.trim();
      if (selIdx >= 0 && sugItems[selIdx]) pickProduct(sugItems[selIdx]);
      else if (sugItems.length === 1 || (q && sugItems.length)) pickProduct(sugItems[0]);
      else if (q) toast('لا يوجد صنف مطابق', 'r');
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!sugItems.length) return;
      selIdx = e.key === 'ArrowDown' ? Math.min(selIdx + 1, sugItems.length - 1) : Math.max(selIdx - 1, 0);
      $$('.sug-item', sugBox).forEach((el, i) => el.classList.toggle('sel', i === selIdx));
    } else if (e.key === 'Escape') { sugBox.classList.remove('show'); }
  });
  const closeSugOnOutside = e => {
    if (!sugBox.isConnected) { document.removeEventListener('mousedown', closeSugOnOutside); return; }
    if (!sugBox.contains(e.target) && e.target !== sInput) sugBox.classList.remove('show');
  };
  document.addEventListener('mousedown', closeSugOnOutside);
  center.append(h('div', { class: 'search-engine' },
    h('div', { class: 'search-box' }, h('span', { html: icon('search') }), sInput,
      h('span', { class: 'search-hint' }, 'أي كتابة تذهب هنا تلقائياً')), sugBox));

  /* جدول السلة */
  const cartWrap = h('div', { class: 'cart-wrap cart-grid-wrap' });
  st.renderCart = () => {
    dsKeepView(cartWrap);
    cartWrap.innerHTML = '';
    if (!st.cart.length) {
      hideBar();
      cartWrap.append(h('div', { class: 'cart-empty', inert: true, 'aria-hidden': 'true' },
        h('span', { class: 'cart-watermark', inert: true,
          onmousedown: e => e.preventDefault(), ondragstart: e => e.preventDefault(),
          onselectstart: e => e.preventDefault(), oncontextmenu: e => e.preventDefault(),
          html: `<img src="logo.svg" alt="" draggable="false">` }))); // ★ شعار الصيدلية دائماً
      return;
    }
    const tbody = h('tbody');
    st.cart.forEach((it, i) => {
      const p = findProd(it.productId);
      const totalVal = h('span', { class: 'cell-val' }, fmt(it.sale * it.qty));
      const totalTd = h('td', { class: 'td-num td-total' }, h('div', { class: 'cell-box total-box' }, totalVal));
      const tr = h('tr', { dataset: { cartKey: `${it.productId}|${it.unitIdx}`, cartIndex: i } },
        h('td', { class: 'td-seq' }, i + 1),
        h('td', { class: 'td-name' }, h('span', { class: 'p-name' }, it.name)),
        h('td', { class: 'td-unit' }, (() => {
          const sel = h('select', { class: 'qp-unit', 'aria-label': 'التعبئة' },
            (p ? p.units : [{ name: it.unitName }]).map((u, ui) =>
              h('option', { value: ui, selected: ui === it.unitIdx }, u.name)));
          sel.addEventListener('change', () => {
            it.unitIdx = +sel.value;
            it.saleOverride = false;
            if (p) { it.sale = salePerUnit(p, it.unitIdx); it.cost = costPerUnit(p, it.unitIdx); }
            st.collectedTouched = false;
            sel.blur();
            st.renderCart(); st.renderTotals(); sInput.focus();
          });
          return h('div', { class: 'unit-box' }, sel);
        })()),
        h('td', { class: 'td-qty' }, (() => {
          const q = h('input', { class: 'qp-num', type: 'number', value: it.qty, min: 0.5, step: 'any', 'aria-label': 'العدد' });
          q.addEventListener('change', () => { it.qty = Math.max(0.5, num(q.value) || 1); st.collectedTouched = false; st.renderCart(); st.renderTotals(); });
          return h('div', { class: 'qty-box' },
            h('button', { type: 'button', class: 'qty-btn', title: 'نقصان العدد', 'aria-label': 'نقصان العدد', onclick: () => { if (it.qty > 1) { it.qty--; st.collectedTouched = false; st.renderCart(); st.renderTotals(); } } }, '−'),
            q,
            h('button', { type: 'button', class: 'qty-btn', title: 'زيادة العدد', 'aria-label': 'زيادة العدد', onclick: () => { it.qty++; st.collectedTouched = false; st.renderCart(); st.renderTotals(); } }, '+'));
        })()),
        h('td', { class: 'td-num td-cost' }, h('div', { class: 'cell-box cost-box' }, h('span', { class: 'cell-val' }, fmt(it.cost)))),
        h('td', { class: 'td-num td-sale' }, (() => {
          const price = moneyInput({ value: it.sale, min: 0, class: 'price-inp',
            title: 'سعر البيع لهذه القائمة فقط — كل نقرة 250', 'aria-label': 'سعر البيع لهذه القائمة فقط' });
          const apply = () => {
            it.sale = Math.max(0, num(price.value));
            it.saleOverride = true;
            st.collectedTouched = false;
            totalVal.textContent = fmt(it.sale * it.qty);
            st.renderTotals();
          };
          price.addEventListener('input', apply);
          price.addEventListener('change', () => { apply(); price.value = it.sale; });
          return price;
        })()),
        totalTd,
        /* ★ عمود الإكسباير: يعرض للصيدلي أي دفعة تُصرف، ويتيح التبديل بين الدفعات */
        (typeof BatchFlow !== 'undefined' && BatchFlow)
          ? BatchFlow.cell(p, it, {
            boxed: true,
            qtyBase: l => Math.max(0, num(l.qty) || 0) * (p ? unitFactor(p, l.unitIdx) : 1),
            onChange: () => { st.renderCart(); st.renderTotals(); sInput.focus(); },
          })
          : h('td', { class: 'bf-cell' }, h('div', { class: 'cell-box bf-box' }, '—')),
      );
      tr.addEventListener('mouseenter', () => showBar(i));
      tr.addEventListener('mouseleave', () => { if (!barHover) barPinned = false; scheduleHideBar(); });
      tbody.append(tr);
    });
    cartWrap.append(h('div', { class: 'tbl-scroll' },
      h('table', { class: 'tbl cart-tbl cart-grid cart-pos' },
        h('thead', {}, h('tr', {},
          h('th', {}, 'ت'), h('th', {}, 'اسم المنتج'), h('th', {}, 'الوحدة'), h('th', {}, 'العدد'),
          h('th', {}, 'سعر التكلفة'), h('th', {}, 'سعر البيع'), h('th', {}, 'المجموع'),
          h('th', { class: 'th-expiry' }, 'الإكسباير'))),
        tbody)));
    const scroller = cartWrap.querySelector('.tbl-scroll');
    if (scroller) scroller.addEventListener('scroll', () => { if (!barPinned) scheduleHideBar(); }, { passive: true });
    if (actBar.classList.contains('show')) {
      if (barPinned || st.cart[barIdx]) placeBar();
      else hideBar();
    }
  };

  /* ★ شريط الإجراءات العائم: يظهر فوق اللوحة اليسرى عند الوقوف على صف،
     ويثبت أثناء الحذف المتتابع حتى تصعد المادة التالية تحت المؤشر */
  const actBar = h('div', { class: 'cart-act-bar', 'aria-hidden': 'true' });
  let barIdx = -1, barHideT = 0, barPinned = false, barHover = false;
  const placeBar = () => {
    const row = cartWrap.querySelector(`tbody tr[data-cart-index="${barIdx}"]`);
    if (!row) return hideBar();
    const r = row.getBoundingClientRect(), wrapR = cartWrap.getBoundingClientRect();
    const bw = actBar.offsetWidth || 180, bh = actBar.offsetHeight || 46;
    let left = wrapR.left - bw - 14;
    if (left < 8) left = 8;
    let top = r.top + r.height / 2 - bh / 2;
    top = Math.max(8, Math.min(window.innerHeight - bh - 8, top));
    actBar.style.left = left + 'px';
    actBar.style.top = top + 'px';
  };
  const buildBar = i => {
    const it = st.cart[i];
    if (!it) return false;
    const p = findProd(it.productId);
    const rm = h('button', { class: 'icon-btn del', title: 'إزالة من السلة', 'aria-label': 'إزالة من السلة', html: icon('close'),
      onclick: () => {
        barPinned = true;
        st.cart.splice(i, 1); st.collectedTouched = false; zeroDiscount();
        st.renderCart(); st.renderTotals();
        if (st.cart[i]) { buildBar(i); placeBar(); } else hideBar();
      } });
    actBar.innerHTML = '';
    const rowEl = p ? productActions(p, tab, rm) : h('div', { class: 'row-act' }, rm);
    const dzEl = rowEl.querySelector('.dz-q, .dz-slot');
    if (dzEl) rowEl.append(dzEl);
    actBar.append(rowEl);
    return true;
  };
  const hideBar = () => {
    clearTimeout(barHideT); barHideT = 0;
    barPinned = false; barIdx = -1;
    actBar.classList.remove('show');
    actBar.setAttribute('aria-hidden', 'true');
  };
  const scheduleHideBar = () => {
    if (barPinned) return;
    clearTimeout(barHideT);
    barHideT = setTimeout(hideBar, 220);
  };
  const showBar = i => {
    clearTimeout(barHideT); barHideT = 0;
    if (barIdx !== i || !actBar.classList.contains('show')) {
      if (!buildBar(i)) return;
      barIdx = i;
    }
    placeBar();
    actBar.classList.add('show');
    actBar.setAttribute('aria-hidden', 'false');
  };
  actBar.addEventListener('mouseenter', () => { barHover = true; clearTimeout(barHideT); barHideT = 0; });
  actBar.addEventListener('mouseleave', () => { barHover = false; barPinned = false; scheduleHideBar(); });
  center.append(actBar);

  /* الإجماليات والأزرار */
  const subEl = h('div', { class: 'tval' }, '0');
  const discInp = moneyInput({ min: 0, placeholder: '0', value: st.discount || '' });
  /* ★ حذف أي صنف من السلة يصفّر الخصم معه — حتى لا يبقى خصم على قائمة تغيّرت فتحدث خسارة غير متعمدة */
  const zeroDiscount = () => { st.discount = 0; clearMoneyInput(discInp); };
  const requiredInp = formattedMoneyInput({
    min: 0,
    placeholder: '0',
    value: saleCollectedAmount(st),
    'aria-label': 'المبلغ المطلوب',
    title: 'المبلغ المطلوب — اكتب الرقم وسيُنسّق تلقائياً، وكل نقرة على السهم تغيّر المبلغ 250'
  });
  const requiredSteps = moneyStepButtons(requiredInp);
  const requiredReset = h('button', {
    type: 'button', class: 'auto-reset', title: 'إعادة المبلغ المطلوب إلى مجموع القائمة بعد الخصم',
    'aria-label': 'إعادة المبلغ المطلوب تلقائياً',
    onclick: () => { st.collectedTouched = false; st.renderTotals(); }
  }, 'تلقائي');
  const peekTip = h('div', { class: 'peek-tip' });
  discInp.addEventListener('input', () => { st.discount = num(discInp.value); st.renderTotals(); });
  discInp.addEventListener('blur', () => { if (tab.id === activeTabId) sInput.focus(); });
  requiredInp.addEventListener('input', () => {
    st.collectedTouched = true;
    st.collected = Math.max(0, moneyInputValue(requiredInp));
    st.renderTotals();
  });
  requiredInp.addEventListener('blur', () => {
    if (!requiredInp.value.trim()) {
      st.collectedTouched = false;
      st.renderTotals();
    } else setMoneyInputValue(requiredInp, st.collected || 0);
  });
  st.renderTotals = () => {
    const sub = st.cart.reduce((s, it) => s + it.sale * it.qty, 0);
    const required = Math.max(0, sub - (st.discount || 0));
    /* الصفر في مربع الخصم وهمي دائماً: متى صار الخصم صفراً يُفرَّغ الحقل ويبقى الـ placeholder */
    if (!st.discount && document.activeElement !== discInp && !isBlankMoneyInput(discInp)) clearMoneyInput(discInp);
    if (!st.cart.length) {
      const old = moneyInputValue(requiredInp);
      st.collectedTouched = false;
      st.collected = 0;
      setMoneyInputValue(requiredInp, 0);
      if (old !== 0) animateMoneyInput(requiredInp, 0, old);
    } else if (!st.collectedTouched) {
      const old = moneyInputValue(requiredInp);
      st.collected = required;
      setMoneyInputValue(requiredInp, required);
      if (old !== required) animateMoneyInput(requiredInp, required, old);
    }
    const collected = Math.max(0, num(st.collected));
    const cost = st.cart.reduce((s, it) => s + it.cost * it.qty, 0);
    const profit = collected - cost;
    animNum(subEl, sub);
    peekTip.innerHTML = `<small>الربح الصافي من المبلغ المطلوب بعد التعديل</small>${fmt(profit)} ${cur()}`;
  };

  /* ★ مفتاح طباعة الفاتورة — بجانب الخصم وعلامة الربح، يُحفظ فوراً ويُزامَن بين الأجهزة */
  const printSw = h('div', { class: 'pos-print-sw' + (state.settings.printInvoice !== false ? ' on' : ''), title: 'طباعة فاتورة 80مم تلقائياً بعد كل بيع', html: icon('print') });
  printSw.append(h('span', { class: 'sw' }));
  printSw.addEventListener('click', async () => {
    state.settings.printInvoice = !(state.settings.printInvoice !== false);
    printSw.classList.toggle('on', state.settings.printInvoice);
    await save('settings', state.settings);
    toast(state.settings.printInvoice ? 'طباعة الفاتورة: مفعّلة' : 'طباعة الفاتورة: متوقفة', 'b');
  });
  const footer = h('div', { class: 'pos-footer' },
    h('div', { class: 'totals-row' },
      h('div', { class: 'total-card' }, h('label', {}, 'مجموع القائمة'), subEl),
      h('div', { class: 'total-card' }, h('label', {}, 'الخصم'),
        h('div', { class: 'discount-wrap' }, discInp,
          h('div', { class: 'profit-peek', html: icon('dollar') }, peekTip), printSw)),
      h('div', { class: 'total-card grand' },
        h('div', { class: 'required-label' }, h('label', {}, 'المبلغ المطلوب'), requiredReset),
        h('div', { class: 'required-value' },
          h('div', { class: 'money-stepper' }, requiredInp, requiredSteps),
          h('small', {}, cur())))),
    h('div', { class: 'pay-row' },
      h('button', { class: 'pay-btn cash', onclick: () => checkout(tab, 'cash') },
        h('span', { html: icon('cash') }), 'بيع كاش ', h('kbd', {}, 'Ctrl+S')),
      h('button', { class: 'pay-btn electronic', onclick: () => checkout(tab, 'electronic') },
        h('span', { html: icon('card') }), 'بيع إلكتروني'),
      h('button', { class: 'pay-btn credit', onclick: () => checkout(tab, 'credit') },
        h('span', { html: icon('clock') }), 'بيع آجل')));

  center.append(cartWrap);
  const layoutInner = h('div', { style: { flex: 1, display: 'flex', minHeight: 0 } }, center, renderPOSSide(tab));
  wrap.append(layoutInner, footer);
  tab.el.append(wrap);
  st.renderCart(); st.renderTotals();
  setTimeout(() => sInput.focus(), 60);
}

function addToCart(tab, p) {
  const st = tab.state;
  const wasEmpty = !st.cart.length;
  const ex = st.cart.find(it => it.productId === p.id && it.unitIdx === p.units.length - 1);
  if (ex) { ex.qty++; st.lastAdded = ex; }
  else {
    const it = { productId: p.id, name: p.brandName, unitIdx: p.units.length - 1,
      qty: 1, cost: costPerUnit(p, p.units.length - 1), sale: salePerUnit(p, p.units.length - 1) };
    st.cart.push(it); st.lastAdded = it;
  }
  if (typeof BatchFlow !== 'undefined' && BatchFlow) BatchFlow.defaultLine(p, st.lastAdded); // الدفعة الأقرب إكسبايراً
  /* ★ أي إضافة للسلة تُرجع المبلغ المطلوب إلى وضعه التلقائي — لا يبقى على الرقم المرفوع يدوياً */
  st.collectedTouched = false;
  if (wasEmpty) st.collected = 0;
  st.renderCart(); st.renderTotals();
  stockWarn(tab, p);
}

/* تنفيذ البيع */
/* تنفيذ البيع — الخطوة 1: نافذة سرعة لاختيار الزبون */
async function checkout(tab, pay) {
  const st = tab.state;
  if (st.processing) return;
  if (!st.cart.length) return toast('السلة فارغة', 'r');
  if (pay === 'credit') return openCreditSaleModal(tab);
  openCheckoutCustomer(tab, pay);
}

/* ★ نافذة اختيار الزبون لحظة الحفظ (زر البيع أو Ctrl+S):
   زبون نقدي / دكتورة نادية بضغطة واحدة — أو ابحث عن أي زبون آخر. Enter = زبون نقدي */
function openCheckoutCustomer(tab, pay, onDone = cid => finalizeCheckout(tab, pay, cid)) {
  const isReturn = tab.type === 'returnsale';
  const q = h('input', { class: 'cust-search', placeholder: 'ابحث عن زبون آخر… (Enter = زبون نقدي) — أو اضغط رقماً: 1 نقدي، 2 د. نادية', autocomplete: 'off' });
  const list = h('div', { class: 'cust-list' });
  let m;
  const done = cid => { m.close(); onDone(cid); };
  const choose = id => {
    if (pay === 'credit' && !id) return toast('البيع الآجل يتطلب زبوناً مسجلاً — اختر دكتورة نادية أو زبوناً آخر', 'r');
    done(id);
  };
  const keyBadge = n => h('span', { class: 'cust-key' }, String(n));
  const bigRow = (id, name, logoHtml, sub, cls, n) => h('button', { class: 'cust-row co-big ' + (cls || ''), onclick: () => choose(id) },
    h('span', { class: 'cust-av', html: logoHtml }),
    h('div', { class: 'cust-nm' }, h('b', {}, name), h('small', {}, sub)),
    keyBadge(n));
  const nadia = findCust(DR_NADIA_ID);
  /* الزبائن المضافون: الأقدم أولاً — رقمهم 3 ثم 4 ثم 5 … */
  const others = () => state.customers.filter(c => !c.deleted && c.id !== DR_NADIA_ID).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  list.append(
    bigRow(null, 'زبون نقدي', icon('store'), isReturn ? 'إرجاع بدون حساب زبون' : 'بيع مباشر بدون حساب', '', 1),
    nadia ? bigRow(DR_NADIA_ID, 'دكتورة نادية', '<img src="nadia-logo.svg" alt="">', isReturn ? 'يُسجَّل الإرجاع في حسابها' : 'تُحفظ القائمة في حسابها', 'pink', 2) : null);
  const draw = () => {
    list.querySelectorAll('.cust-x').forEach(n => n.remove());
    const s = q.value.trim().toLowerCase();
    if (!s) return;
    others().forEach((c, i) => {
      if (!String(c.name).toLowerCase().includes(s)) return;
      list.append(h('button', { class: 'cust-row cust-x', onclick: () => done(c.id) },
        h('span', { class: 'cust-av' }, esc(String(c.name).trim().charAt(0) || '؟')),
        h('div', { class: 'cust-nm' }, h('b', {}, c.name)),
        i + 3 <= 9 ? keyBadge(i + 3) : null));
    });
  };
  q.addEventListener('input', draw);
  q.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    if (pay === 'credit') { const first = list.querySelector('.cust-x'); if (first) first.click(); else toast('البيع الآجل يتطلب زبوناً مسجلاً', 'r'); }
    else done(null);
  });
  m = openModal({ title: isReturn ? 'حفظ إرجاع البيع باسم…' : 'حفظ القائمة باسم…', icon: 'users', body: h('div', {}, list, q) });
  /* ★ اختصارات الأرقام: تعمل فقط حين يكون حقل البحث فارغاً (وإلا تُكتب الأرقام في البحث) */
  m.box.addEventListener('keydown', e => {
    if (q.value || e.ctrlKey || e.altKey || e.metaKey) return;
    const mt = /^(?:Digit|Numpad)([1-9])$/.exec(e.code || '');
    if (!mt) return;
    e.preventDefault();
    const n = +mt[1];
    if (n === 1) return choose(null);
    if (n === 2) { if (nadia) choose(DR_NADIA_ID); return; }
    const c = others()[n - 3];
    if (c) choose(c.id); else toast('لا يوجد زبون بهذا الرقم', 'r');
  });
  setTimeout(() => q.focus(), 60);
}

/* ★ بيع آجل: نافذة تطلب اسم الزبون ورقم هاتفه والمبلغ المدفوع — المتبقي يُحسب تلقائياً ويُسجَّل ديناً.
   اختيار اسم موجود يعرض دينه الحالي؛ أي اسم جديد يُحفظ تلقائياً كحساب زبون دائم في تبويب الديون */
function openCreditSaleModal(tab) {
  const st = tab.state;
  const net = saleCollectedAmount(st);
  const nameInp = h('input', { placeholder: 'اسم الزبون', autocomplete: 'off', list: 'credit-cust-list' });
  const dlist = h('datalist', { id: 'credit-cust-list' },
    state.customers.filter(c => !c.deleted).map(c => h('option', { value: c.name })));
  const phoneInp = h('input', { placeholder: 'رقم الهاتف', type: 'tel', dir: 'ltr', style: { textAlign: 'right' } });
  const paidInp = moneyInput({ min: 0, placeholder: '0' });
  const debtNote = h('div', { class: 'f-hint', style: { display: 'none', color: 'var(--red)', fontWeight: 900 } });
  const remEl = h('b', {}, fmt(net));
  const matchCust = () => {
    const n = nameInp.value.trim().toLowerCase();
    return n ? state.customers.find(c => !c.deleted && String(c.name).trim().toLowerCase() === n) : null;
  };
  const recalc = () => {
    const c = matchCust();
    if (c) {
      if (c.phone && !phoneInp.value) phoneInp.value = c.phone;
      debtNote.style.display = '';
      debtNote.textContent = `زبون مسجّل — دينه الحالي قبل هذه القائمة: ${fmt(c.debt || 0)} ${cur()}`;
    } else debtNote.style.display = 'none';
    animNum(remEl, Math.max(0, net - num(paidInp.value)));
  };
  nameInp.addEventListener('input', recalc);
  paidInp.addEventListener('input', recalc);
  openModal({
    title: 'بيع آجل — حساب زبون', icon: 'clock',
    body: h('div', { class: 'form-grid' },
      h('div', { class: 'f-field full' }, h('div', { class: 'sum-card big', style: { textAlign: 'center' } }, h('label', {}, 'إجمالي القائمة المستحصل'), h('b', {}, `${fmt(net)} ${cur()}`))),
      h('div', { class: 'f-field' }, h('label', {}, 'اسم الزبون ', h('span', { class: 'req' }, '*')), nameInp, dlist, debtNote),
      h('div', { class: 'f-field' }, h('label', {}, 'رقم الهاتف'), phoneInp),
      h('div', { class: 'f-field' }, h('label', {}, 'المبلغ المدفوع الآن'), paidInp),
      h('div', { class: 'f-field' }, h('div', { class: 'sum-card r', style: { textAlign: 'center' } }, h('label', {}, 'المتبقي (يُسجَّل ديناً)'), remEl))),
    actions: [
      { label: 'إلغاء', cls: 'n', onClick: c => c() },
      { label: 'حفظ البيع الآجل', cls: 'g', icon: 'check', big: true, onClick: async c => ActionHistory.perform('حفظ بيع آجل', tab, async () => {
        const name = nameInp.value.trim();
        if (!name) return toast('أدخل اسم الزبون أولاً', 'r');
        const paid = num(paidInp.value);
        if (paid < 0 || paid > net) return toast('المبلغ المدفوع يجب أن يكون بين 0 وإجمالي القائمة', 'r');
        let cust = matchCust();
        if (cust) {
          const ph = phoneInp.value.trim();
          if (ph && ph !== cust.phone) { cust.phone = ph; await save('customers', cust); }
        } else {
          cust = { id: uid(), name, phone: phoneInp.value.trim(), debt: 0, createdAt: Date.now() };
          await save('customers', cust);
          toast(`حُفظ «${name}» كحساب زبون جديد`, 'b');
        }
        c();
        await finalizeCheckout(tab, 'credit', cust.id, paid);
      }) },
    ],
  });
  setTimeout(() => nameInp.focus(), 60);
}

/* تنفيذ البيع — الخطوة 2: الحفظ الفعلي في حساب الزبون المختار */
async function finalizeCheckout(tab, pay, customerId, paidAmount) {
  return ActionHistory.perform('حفظ قائمة بيع', tab, async () => {
  const st = tab.state;
  if (st.processing || !st.cart.length) return;
  st.processing = true; // قفل مؤقت لمنع الضغط المزدوج
  try {
    const acc = me();
    const items = st.cart.map(it => {
      const p = findProd(it.productId);
      const line = { ...it };
      delete line.saleOverride;
      const out = { ...line, unitName: p ? p.units[it.unitIdx].name : it.unitName || '', qtyBase: p ? it.qty * unitFactor(p, it.unitIdx) : it.qty, total: it.sale * it.qty };
      /* ★ الدفعة المختارة — والافتراضي دائماً الأقرب إكسبايراً (FEFO) */
      if (p && typeof BatchFlow !== 'undefined' && BatchFlow) {
        const bs = BatchFlow.list(p);
        const pick = bs.length ? ((out.batchId && bs.find(b => b.id === out.batchId)) || bs[0]) : null;
        out.batchId = pick ? pick.id : '';
        out.expiry = pick ? (pick.expiry || p.expiry || '') : (p.expiry || '');
      }
      return out;
    });
    const subtotal = items.reduce((s, it) => s + it.total, 0);
    const cost = items.reduce((s, it) => s + it.cost * it.qty, 0);
    const net = saleCollectedAmount(st);
    const ts = Date.now();
    const sale = {
      id: uid(), type: 'sale', version: 1, versions: [],
      items, subtotal, discount: st.discount, collected: net, net, cost, profit: net - cost,
      pay, customerId: customerId || null, customerName: customerId ? (findCust(customerId) || {}).name : 'زبون نقدي',
      employeeId: acc.id, employeeName: acc.name,
      ts, date: dateStr(ts), time: timeStr(ts), deviceId: DEVICE_ID,
    };
    if (pay === 'credit') { // الآجل: المدفوع الآن + المتبقي ديناً على حساب الزبون
      sale.paid = Math.min(Math.max(0, num(paidAmount)), net);
      sale.remaining = net - sale.paid;
    } else { sale.paid = net; sale.remaining = 0; }
    await save('sales', sale);
    if (pay === 'credit' && sale.remaining > 0 && customerId) {
      const cust = findCust(customerId);
      if (cust) { cust.debt = (cust.debt || 0) + sale.remaining; await save('customers', cust); }
    }
    const stockBefore = captureProductStock(items);
    const batchRec = applySaleStockOut(items);   // خصم المخزون فوراً — من الدفعة التي اختارها الصيدلي
    for (const it of items) { const p = findProd(it.productId); if (p) await save('products', p); }
    if (batchRec) await save('sales', sale);     // تثبيت الدفعة المسحوبة على سطور القائمة
    await notifyStocktakeChange({ store: 'sales', id: sale.id, type: 'sale', operation: 'create', version: sale.version, ts: sale.ts, party: sale.customerName }, stockBefore);
    st.cart = []; st.discount = 0; st.collected = 0; st.collectedTouched = false;
    renderTabContent(tab);
    renderSideNav();
    toast(`تمت عملية البيع بنجاح — ${fmt(net)} ${cur()}${customerId ? ` — ${sale.customerName}` : ''}${pay === 'credit' && sale.remaining > 0 ? ` (المتبقي دين: ${fmt(sale.remaining)} ${cur()})` : ''}`);
    if (state.settings.printInvoice !== false) printSaleInvoice(sale);
  } catch (e) {
    console.error('finalizeCheckout:', e);
    toast('تعذّر إتمام البيع: ' + ((e && e.message) || e) + ' — السلة محفوظة، جرّب مرة أخرى', 'r');
  } finally {
    st.processing = false;
  }
  });
}

/* اللوح الجانبي لنقطة البيع */
/* ═══ زبون دكتورة نادية: زبون ثابت له تبويب مبيعات ذكي في نقطة البيع ═══ */
const DR_NADIA_ID = 'cust_dr_nadia';

function renderPOSSide(tab) {
  const st = tab.state;
  const side = h('div', { class: 'pos-side' });
  const body = h('div', { class: 'side-body' });
  const tabsBar = h('div', { class: 'side-tabs' });

  /* ★ تبويب دكتورة نادية دائم الظهور للإضافة السريعة — الزبون نفسه يُختار لحظة الحفظ */
  const TABS = [['dr', 'د. نادية'], ['featured', 'المميز'], ['invoices', 'الفواتير'], ['shortage', 'النواقص'], ['shift', 'الشفت']];
  if (!TABS.some(([k]) => k === st.sideTab)) st.sideTab = 'dr';

  function draw() {
    tabsBar.innerHTML = '';
    TABS.forEach(([k, l]) => tabsBar.append(
      h('div', { class: 'side-tab' + (st.sideTab === k ? ' active' : ''), onclick: () => { st.sideTab = k; draw(); } }, l)));
    body.innerHTML = '';
    if (st.sideTab === 'dr') drawDrNadia(tab, body);
    else if (st.sideTab === 'featured') drawFeatured(tab, body);
    else if (st.sideTab === 'invoices') drawInvoices(body);
    else if (st.sideTab === 'shortage') drawShortage(body);
    else drawShift(body);
  }
  side.append(tabsBar, body);
  draw();
  return side;
}

/* ★ تبويب دكتورة نادية — ترتيب وتسلسل وعدد قوائم كل صنف وسعر بيعه */
function drawDrNadia(tab, body) {
  const tally = new Map();
  state.sales.filter(s => s.type === 'sale' && s.customerId === DR_NADIA_ID)
    .forEach(s => (s.items || []).forEach(it => {
      if (!it.productId) return;
      const e = tally.get(it.productId) || { qty: 0, sales: new Set() };
      e.qty += (it.qtyBase != null ? it.qtyBase : it.qty) || 0;
      e.sales.add(s.id);
      tally.set(it.productId, e);
    }));
  const rows = [...tally.entries()]
    .filter(([pid]) => findProd(pid))
    .map(([pid, e]) => ({ p: findProd(pid), count: e.sales.size, qty: e.qty }))
    .sort((a, b) => (b.count - a.count) || (b.qty - a.qty));

  if (!rows.length) {
    body.append(h('div', { class: 'empty-note' }, 'لا مبيعات مسجّلة للدكتورة نادية بعد',
      h('br'), 'عند حفظ أي قائمة بيع اختر «دكتورة نادية» ليظهر ترتيب أصنافها هنا'));
    return;
  }
  const tbody = h('tbody');
  rows.forEach((r, index) => tbody.append(h('tr', { class: 'dr-row', title: r.p.brandName + ' — اضغط للإضافة للسلة', onclick: () => addToCart(tab, r.p) },
    h('td', { class: 'dr-seq' }, String(index + 1)),
    h('td', { class: 'dr-name' },
      h('b', {}, r.p.brandName),
      h('small', {}, [r.p.scientificName, r.p.form, r.p.dose, r.p.company].filter(Boolean).join(' • '))),
    h('td', { class: 'dr-count' },
      h('b', {}, fmt(r.count)),
      h('small', {}, r.count === 1 ? 'قائمة' : 'قوائم')),
    h('td', { class: 'dr-price' },
      h('b', {}, fmt(salePerUnit(r.p, r.p.units.length - 1))),
      h('small', {}, cur())))));
  body.append(h('div', { class: 'tbl-scroll dr-table' },
    h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {}, h('th', {}, '#'), h('th', {}, 'الصنف'), h('th', {}, 'القوائم'), h('th', {}, 'سعر البيع'))),
      tbody)));
}

function drawFeatured(tab, body) {
  body.append(h('div', { class: 'side-actions' },
    h('button', { class: 'mini-btn green', onclick: () => pickFeaturedModal() }, h('span', { html: icon('plus') }), 'إضافة'),
    h('button', { class: 'mini-btn red', onclick: () => removeFeaturedModal() }, h('span', { html: icon('trash') }), 'حذف')));
  const feats = state.products.filter(p => !p.deleted && p.featured);
  if (!feats.length) { body.append(h('div', { class: 'empty-note' }, 'لا أصناف مميزة بعد', h('br'), 'أضفها بزر الإضافة أعلاه')); return; }
  const grid = h('div', { class: 'feat-grid' });
  feats.forEach(p => grid.append(h('div', { class: 'feat-cell', onclick: () => { addToCart(tab, p); } },
    h('span', { html: icon('pill') }), p.brandName,
    h('span', { class: 'feat-price' }, `${fmt(salePerUnit(p, p.units.length - 1))} ${cur()}`))));
  body.append(grid);
}
function pickFeaturedModal() {
  const inp = h('input', { placeholder: 'ابحث عن الصنف…', style: { width: '100%', border: '1.5px solid var(--line)', borderRadius: '12px', padding: '11px 14px', fontWeight: 800, outline: 'none' } });
  const list = h('div', { style: { marginTop: '12px', maxHeight: '300px', overflowY: 'auto' } });
  const draw = () => {
    list.innerHTML = '';
    const res = searchProducts(inp.value).filter(p => !p.featured);
    if (!res.length) { list.append(h('div', { class: 'empty-note' }, inp.value ? 'لا نتائج' : 'اكتب للبحث')); return; }
    res.forEach(p => list.append(h('div', { class: 'inv-mini', onclick: async () => { p.featured = true; await save('products', p); m.close(); refreshActiveTab(); toast(`«${p.brandName}» أصبح مميزاً`); } },
      h('div', { class: 'im-top' }, h('span', {}, p.brandName), h('b', {}, `${fmt(salePerUnit(p, p.units.length - 1))}`)))));
  };
  bindProductSearch(inp, draw); draw();
  const m = openModal({ title: 'إضافة صنف للمميز', icon: 'star', body: h('div', {}, inp, list) });
  inp.focus();
}
function removeFeaturedModal() {
  const feats = state.products.filter(p => !p.deleted && p.featured);
  const list = h('div', { style: { maxHeight: '320px', overflowY: 'auto' } });
  if (!feats.length) list.append(h('div', { class: 'empty-note' }, 'لا أصناف مميزة'));
  feats.forEach(p => list.append(h('div', { class: 'inv-mini', onclick: async () => { p.featured = false; await save('products', p); m.close(); refreshActiveTab(); toast(`أُزيل «${p.brandName}» من المميز`, 'b'); } },
    h('div', { class: 'im-top' }, h('span', {}, p.brandName), h('span', { class: 'badge r' }, 'إزالة من المميز')))));
  const m = openModal({ title: 'حذف من المميز', icon: 'trash', body: list });
}
function drawInvoices(body) {
  const today = dateStr();
  const recent = state.sales.filter(s => s.type === 'sale').sort((a, b) => b.ts - a.ts).slice(0, 30);
  if (!recent.length) { body.append(h('div', { class: 'empty-note' }, 'لا فواتير بعد')); return; }
  recent.forEach(s => body.append(h('div', { class: 'inv-mini', onclick: () => viewSaleModal(s) },
    h('div', { class: 'im-top' }, h('span', {}, `${s.employeeName} • ${s.customerName || 'زبون نقدي'}`), h('b', {}, `${fmt(s.net)} ${cur()}`)),
    h('div', { class: 'im-sub' }, h('span', {}, `${fmtDate(s.ts)} ${fmtTime(s.ts)}`),
      h('span', { class: 'badge ' + (s.pay === 'cash' ? 'g' : s.pay === 'electronic' ? 'b' : 'r') },
        s.pay === 'cash' ? 'كاش' : s.pay === 'electronic' ? 'إلكتروني' : 'آجل')))));
}
function viewSaleModal(s) {
  const rows = s.items.map((it, i) => h('tr', {},
    h('td', { class: 'td-seq' }, i + 1), h('td', { class: 'td-name' }, it.name),
    h('td', {}, it.unitName), h('td', { class: 'td-num' }, fmt(it.qty)),
    h('td', { class: 'td-num' }, fmt(it.sale)), h('td', { class: 'td-num td-total' }, fmt(it.total))));
  const isCredit = s.pay === 'credit';
  const paid = s.paid != null ? s.paid : (isCredit ? 0 : s.net);
  const remaining = s.remaining != null ? s.remaining : (isCredit ? s.net : 0);
  openModal({
    title: `فاتورة — ${fmtDate(s.ts)} ${fmtTime(s.ts)}`, icon: 'receipt', wide: true,
    body: h('div', {},
      h('table', { class: 'tbl' }, h('thead', {}, h('tr', {},
        h('th', {}, 'ت'), h('th', {}, 'المنتج'), h('th', {}, 'الوحدة'), h('th', {}, 'العدد'), h('th', {}, 'السعر'), h('th', {}, 'المجموع'))),
        h('tbody', {}, rows)),
      h('div', { style: { display: 'flex', gap: '10px', marginTop: '14px' } },
        h('div', { class: 'sum-card n' }, h('label', {}, 'المجموع'), h('b', {}, animSpan(s.subtotal))),
        h('div', { class: 'sum-card r' }, h('label', {}, 'الخصم'), h('b', {}, animSpan(s.discount))),
        h('div', { class: 'sum-card big' }, h('label', {}, 'الصافي'), h('b', {}, animSpan(s.net, ' ' + cur()))),
        isCredit ? h('div', { class: 'sum-card g' }, h('label', {}, 'المدفوع'), h('b', {}, animSpan(paid, ' ' + cur()))) : null,
        isCredit ? h('div', { class: 'sum-card r' }, h('label', {}, 'المتبقي (دين)'), h('b', {}, animSpan(remaining, ' ' + cur()))) : null)),
    actions: [
      { label: 'إغلاق', cls: 'n', onClick: c => c() },
      { label: 'طباعة الفاتورة', cls: 'g', icon: 'print', big: true, onClick: () => printSaleInvoice(s) },
    ],
  });
}
function drawShortage(body) {
  const low = state.products.filter(p => !p.deleted && (p.stockBase || 0) <= (state.settings.lowStock ?? 10))
    .sort((a, b) => (a.stockBase || 0) - (b.stockBase || 0));
  if (!low.length) { body.append(h('div', { class: 'empty-note' }, 'ممتاز! لا نواقص حالياً')); return; }
  low.forEach(p => body.append(h('div', { class: 'inv-mini', onclick: () => openTab('details', { productId: p.id }) },
    h('div', { class: 'im-top' }, h('span', {}, p.brandName),
      h('span', { class: 'badge ' + ((p.stockBase || 0) <= 0 ? 'r' : 'amber') }, `${fmt(p.stockBase || 0)} ${smallUnitName(p)}`)),
    h('div', { class: 'im-sub' }, h('span', {}, p.scientificName || p.form || ''), h('span', {}, (p.stockBase || 0) <= 0 ? 'نافد' : 'شبه نافد')))));
}
function drawShift(body) {
  const acc = me();
  const today = dateStr();
  const mine = state.sales.filter(s => s.employeeId === acc.id && s.date === today);
  const sales = mine.filter(s => s.type === 'sale'), returns = mine.filter(s => s.type === 'return');
  const cash = sales.filter(s => s.pay === 'cash').reduce((x, s) => x + s.net, 0);
  const elec = sales.filter(s => s.pay === 'electronic').reduce((x, s) => x + s.net, 0);
  const cred = sales.filter(s => s.pay === 'credit').reduce((x, s) => x + s.net, 0);
  const ret = returns.reduce((x, s) => x + s.net, 0);
  const profit = mine.reduce((x, s) => x + s.profit, 0);
  body.append(h('div', { class: 'shift-cards' },
    h('div', { class: 'shift-card n' }, h('label', {}, `عدد قوائم اليوم (${acc.name})`), h('b', {}, animSpan(sales.length))),
    h('div', { class: 'shift-card g' }, h('label', {}, 'مبيعات كاش'), h('b', {}, animSpan(cash, ' ' + cur()))),
    h('div', { class: 'shift-card b' }, h('label', {}, 'مبيعات إلكترونية'), h('b', {}, animSpan(elec, ' ' + cur()))),
    h('div', { class: 'shift-card r' }, h('label', {}, 'مبيعات آجلة'), h('b', {}, animSpan(cred, ' ' + cur()))),
    h('div', { class: 'shift-card r' }, h('label', {}, 'المرتجعات'), h('b', {}, animSpan(ret, ' ' + cur()))),
    h('div', { class: 'shift-card g' }, h('label', {}, 'صافي الدخل (كاش + إلكتروني)'), h('b', {}, animSpan(cash + elec - ret, ' ' + cur()))),
    h('div', { class: 'shift-card b' }, h('label', {}, 'ربح الشفت'), h('b', {}, animSpan(profit, ' ' + cur()))),
  ));
}

/* ───────────────────────── 13) لوحة المفاتيح الذكية ─────────────────────────
   أي إدخال نصي/رقمي يذهب تلقائياً لمحرك البحث ما لم يكن المستخدم
   داخل حقل إدخال محدد — يعمل مع قارئ الباركود تلقائياً. */

const QTY_KEYS = new Set(['Space']);
let _lastAlt = 0;

function setupTransactionShortcuts(tab, input, opts) {
  const st = tab.state, items = opts.items, sugBox = opts.sugBox;
  const kind = opts.kind || 'sale', minQty = kind === 'sale' ? 0.5 : 1;
  const placeholder = input.placeholder;
  const r4 = v => Math.round((+v || 0) * 10000) / 10000;
  st.searchInput = input;
  st.qtyMode = false;
  const selectedItem = () => {
    const row = tab.el.querySelector('tbody tr.ds-cur[data-cart-index]');
    const i = row ? +row.dataset.cartIndex : -1;
    return i >= 0 && items[i] ? items[i] : null;
  };
  const lastItem = () => {
    const picked = selectedItem();
    if (picked) return picked;
    if (!items.includes(st.lastAdded)) st.lastAdded = items[items.length - 1];
    return st.lastAdded;
  };
  st.enterQtyMode = () => {
    const it = lastItem();
    if (!it) return toast('لا يوجد منتج مُضاف للتعديل', 'r');
    st.qtyMode = true;
    const bx = input.closest('.search-box');
    if (bx) bx.classList.add('qty-mode');
    input.setAttribute('inputmode', 'decimal');
    input.placeholder = `الكمية الجديدة لـ «${it.name || 'الصنف'}» — Enter للتأكيد`;
    input.value = '';
    if (sugBox) sugBox.classList.remove('show');
    input.focus(); input.select();
  };
  st.exitQtyMode = () => {
    st.qtyMode = false;
    const bx = input.closest('.search-box');
    if (bx) bx.classList.remove('qty-mode');
    input.removeAttribute('inputmode');
    input.placeholder = placeholder;
    input.value = '';
  };
  st.applyQty = () => {
    const v = num(input.value), it = lastItem();
    if (!it || !(v >= minQty)) return toast(`أدخل رقماً أكبر من أو يساوي ${minQty}`, 'r');
    it.qty = v;
    st.collectedTouched = false;
    st.exitQtyMode(); opts.render(); opts.renderTotals();
  };
  st.cyclePack = () => {
    const it = lastItem();
    if (!it) return;
    const p = findProd(it.productId);
    if (!p) return;
    const units = it.productPatch && Array.isArray(it.productPatch.units) && it.productPatch.units.length
      ? it.productPatch.units : p.units;
    if (!units || units.length < 2) return toast('هذا المنتج له تعبئة واحدة فقط', 'b');
    const rp = { ...p, units };
    const oldUi = Math.max(0, Math.min(units.length - 1, +it.unitIdx || 0));
    const ni = oldUi - 1 < 0 ? units.length - 1 : oldUi - 1;
    it.unitIdx = ni;
    if (kind === 'purchase') {
      const costBase = tab.type === 'returnpurch' ? latestPurchaseCostBase(rp) : costPerUnit(rp, ni);
      it.buyPrice = r4(costBase * unitFactor(rp, ni));
    } else {
      it.saleOverride = false;
      it.sale = salePerUnit(rp, ni);
      it.cost = costPerUnit(rp, ni);
    }
    if (it.unitName != null) it.unitName = units[ni].name;
    const dup = items.find(x => x !== it && x.productId === it.productId && (+x.unitIdx || 0) === ni);
    if (dup) {
      dup.qty = r4((+dup.qty || 0) + (+it.qty || 0));
      if (it.productPatch) dup.productPatch = mergeScannerProductPatch(dup.productPatch, it.productPatch);
      items.splice(items.indexOf(it), 1); st.lastAdded = dup;
    } else st.lastAdded = it;
    st.collectedTouched = false;
    opts.render(); opts.renderTotals();
    toast(`${p.brandName} ← ${units[ni].name} (${fmt(it.qty)})`, 'b');
  };
  st.transactionShortcuts = { input, kind };
  input.addEventListener('input', e => {
    if (!st.qtyMode) return;
    e.stopImmediatePropagation();
    input.value = input.value.replace(/[\u0660-\u0669]/g, d => d.charCodeAt(0) - 0x0660).replace(/[^\d.]/g, '');
  }, true);
  input.addEventListener('keydown', e => {
    if (st.qtyMode) {
      e.stopImmediatePropagation();
      if (e.key === 'Enter') { e.preventDefault(); st.applyQty(); }
      else if (e.key === 'Escape') { e.preventDefault(); st.exitQtyMode(); }
      else if (e.key.length === 1 && !/[0-9.\u0660-\u0669]/.test(e.key) && !e.ctrlKey && !e.metaKey) e.preventDefault();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.key.toLowerCase() !== 't') { st.lastPackT = 0; return; }
    const value = input.value.trim().toLowerCase();
    if (value === 't') {
      const now = performance.now();
      e.preventDefault(); e.stopImmediatePropagation();
      if (now - (st.lastPackT || 0) < 450) {
        st.lastPackT = 0; input.value = '';
        if (sugBox) sugBox.classList.remove('show');
        st.cyclePack();
      } else st.lastPackT = now;
    } else if (!value) st.lastPackT = performance.now();
  }, true);
  input.addEventListener('blur', () => { if (st.qtyMode) st.exitQtyMode(); });
}

/* ═══ تمييز دخول الماسح الضوئي عن الكتابة اليدوية ═══
   الماسح يرسل الرموز دفعة واحدة أسرع من أي يد (أقل من 40ms بين الرمز والآخر) ويختمها بـ Enter،
   بينما الاسم المكتوب فيه حروف ويصل ببطء. القرار يجمع الدليلين: شكل النص + سرعة وصوله. */
const SCAN_MAX_GAP = 40;
function toLatinDigits(s) {
  return String(s ?? '').replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
}
/* باركود = أرقام خالصة (بأي كتابة رقمية) طولها ٦ فأكثر */
function isBarcodeText(q) { return /^\d{6,}$/.test(toLatinDigits(q).trim().replace(/[\s-]/g, '')); }
function trackScanSpeed(input) {
  const stamps = [];
  input.addEventListener('keydown', e => {
    if (e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta' || e.key === 'CapsLock') return;
    stamps.push(performance.now());
    if (stamps.length > 48) stamps.shift();
  }, true);
  input.addEventListener('input', () => { if (!input.value) stamps.length = 0; });
  return {
    reset() { stamps.length = 0; },
    gap() {
      if (stamps.length < 2) return Infinity;
      let s = 0;
      for (let i = 1; i < stamps.length; i++) s += stamps[i] - stamps[i - 1];
      return s / (stamps.length - 1);
    },
    scanned(len) { return isBarcodeText(input.value) || (len >= 6 && this.gap() <= SCAN_MAX_GAP); },
  };
}

/* ═══ ① مسح الباركود تلقائياً: رقم خالص ٦ أرقام فأكثر بلا حروف، يختفي بعد ثانيتين من التوقف ═══ */
function bcAutoClear(inp) {
  if (!inp || inp.dataset.bcAuto === '1') return;
  inp.dataset.bcAuto = '1';
  let tm = 0;
  const pure = () => /^[\d\u0660-\u0669]{6,}$/.test(String(inp.value || '').trim());
  const kill = () => {
    tm = 0;
    if (!pure()) return;
    inp.value = '';
    const eng = inp.closest('.search-engine');
    const sug = eng ? eng.querySelector('.suggestions') : null;
    if (sug) { sug.classList.remove('show'); sug.innerHTML = ''; }
  };
  inp.addEventListener('input', () => {
    clearTimeout(tm); tm = 0;
    if (inp.getAttribute('inputmode') === 'decimal') return;          // وضع تعديل الكمية: لا يُمسّ
    if (pure()) tm = setTimeout(kill, 2000);
  });
  inp.addEventListener('blur', () => { clearTimeout(tm); tm = 0; });
}
function armBarcodeEverywhere(root = document) {
  if (!root || (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE)) return;
  if (root.matches && root.matches('.search-engine input')) bcAutoClear(root);
  root.querySelectorAll('.search-engine input').forEach(bcAutoClear);
}
armBarcodeEverywhere(document);
try {
  new MutationObserver(muts => muts.forEach(m => m.addedNodes.forEach(armBarcodeEverywhere)))
    .observe($('#content'), { childList: true, subtree: true });
} catch (e0) {}

/* ═══ ② تنبيه قفزة سعر الشراء (٢٠٠٠ د.ع فأكثر فوق السعر المسجّل) ═══ */
const PRICE_JUMP_WARN = 2000;
function warnPriceJump(p, unitIdx, newPrice) {
  if (!p || !(newPrice > 0)) return;
  const old = Math.round(costPerUnit(p, unitIdx) * 100) / 100;
  if (!(old > 0)) return;
  const gap = Math.round((newPrice - old) * 100) / 100;
  if (gap < PRICE_JUMP_WARN) return;
  toast(`تنبيه: «${p.brandName}» سعر شرائه الجديد أعلى من سعره المسجّل بـ ${fmt(gap)} ${cur()} — راجِع السعر قبل الحفظ`, 'r');
}

/* ═══ ③ تنبيه المخزون لحظة الإدخال للسلة: آخر قطعة / نافذ / تجاوز بالسالب ═══ */
function stockWarn(tab, p) {
  const st = tab.state;
  st._sw = st._sw || {};
  const prod = findProd(p.id);
  if (!prod) return;
  const base = Math.round((prod.stockBase || 0) * 100) / 100;
  let used = 0;
  (st.cart || []).forEach(it => { if (it.productId === prod.id) used += it.qty * unitFactor(prod, it.unitIdx); });
  used = Math.round(used * 100) / 100;
  const lvl = base <= 0 ? 'zero' : (used > base ? 'over' : (used === base ? 'last' : 'ok'));
  if (st._sw[prod.id] === lvl) return;
  st._sw[prod.id] = lvl;
  if (lvl === 'zero') toast(`تنبيه: «${prod.brandName}» نافذ من المخزن — إدخاله للسلة يجعل العدد بالسالب`, 'r');
  else if (lvl === 'last') toast(`تنبيه: «${prod.brandName}» — هذه آخر قطعة في المخزن (${fmt(base)} ${smallUnitName(prod)})`, 'b');
  else if (lvl === 'over') toast(`تنبيه: تجاوزت المتوفر في «${prod.brandName}» — العدد أصبح بالسالب`, 'r');
}

/* ═══ ④ الأسهم = تصفّح الصفحة أو التنقّل بين خلايا الجدول — لا تُغيّر رقماً ولا اختياراً ═══ */
function dsScope() {
  const mr = $('#modal-root');
  if (mr && mr.children.length) return mr.lastElementChild || mr;
  return $('.tab-pane.active') || $('#content') || document.body;
}
function dsScrollHost(el) {
  let n = el || null;
  while (n && n !== document.documentElement) {
    const ov = getComputedStyle(n).overflowY;
    if ((ov === 'auto' || ov === 'scroll') && n.scrollHeight > n.clientHeight + 2) return n;
    n = n.parentElement;
  }
  return null;
}
function dsScroll(dir) {
  const host = dsScrollHost(document.activeElement) || dsScrollHost(dsScope());
  if (host) { host.scrollTop += dir * 110; return; }
  const cand = [...dsScope().querySelectorAll('.tbl-scroll,.pos-center,.cart-wrap,.side-body,.page-body,.page,.modal-body')]
    .find(x => x.scrollHeight > x.clientHeight + 2);
  if (cand) { cand.scrollTop += dir * 110; return; }
  window.scrollBy(0, dir * 110);
}
function initTableScrollControls() {
  const root = h('div', { id: 'table-scroll-controls' });
  const arrow = dir => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${dir === 'up' ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'}"/></svg>`;
  const up = h('button', { class: 'table-jump-btn up', type: 'button', title: 'إلى أعلى الجدول', 'aria-label': 'إلى أعلى الجدول', html: arrow('up') });
  const down = h('button', { class: 'table-jump-btn down', type: 'button', title: 'إلى أسفل الجدول', 'aria-label': 'إلى أسفل الجدول', html: arrow('down') });
  root.append(up, down); document.body.append(root);
  let host = null, pointerX = 0, pointerY = 0;
  const hide = () => {
    host = null;
    up.classList.remove('show'); down.classList.remove('show');
  };
  const hostOf = table => {
    if (table.classList.contains('cart-grid')) return null;
    for (let el = table; el && el !== document.body; el = el.parentElement) {
      const ov = getComputedStyle(el).overflowY;
      if ((ov === 'auto' || ov === 'scroll') && el.scrollHeight > el.clientHeight + 2) return el;
    }
    return null;
  };
  const place = () => {
    if (!host || !host.isConnected) return hide();
    const r = host.getBoundingClientRect();
    const top = Math.max(0, r.top), bottom = Math.min(innerHeight, r.bottom);
    if (!r.width || bottom <= top || host.scrollHeight <= host.clientHeight + 2) return hide();
    const x = Math.max(22, Math.min(innerWidth - 22, r.left + r.width / 2));
    const zone = Math.min(64, (bottom - top) / 3);
    const inside = pointerX >= r.left && pointerX <= r.right && pointerY >= top && pointerY <= bottom;
    up.style.left = down.style.left = x + 'px';
    up.style.top = top + 8 + 'px';
    down.style.top = Math.max(top + 8, bottom - 40) + 'px';
    up.disabled = host.scrollTop <= 2;
    down.disabled = host.scrollTop + host.clientHeight >= host.scrollHeight - 2;
    up.classList.toggle('show', inside && pointerY <= top + zone && !up.disabled);
    down.classList.toggle('show', inside && pointerY >= bottom - zone && !down.disabled);
  };
  document.addEventListener('pointermove', e => {
    pointerX = e.clientX; pointerY = e.clientY;
    if (e.target.closest && e.target.closest('.table-jump-btn')) { place(); return; }
    const table = e.target.closest && (e.target.closest('table') || e.target.closest('.tbl-scroll')?.querySelector('table'));
    host = table ? hostOf(table) : null;
    place();
  });
  document.addEventListener('pointerout', e => { if (!e.relatedTarget) hide(); });
  window.addEventListener('blur', hide);
  const jump = dir => {
    if (!host) return;
    host.scrollTo({ top: dir === 'up' ? 0 : host.scrollHeight, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  up.addEventListener('click', () => jump('up'));
  down.addEventListener('click', () => jump('down'));
  document.addEventListener('scroll', place, true);
  window.addEventListener('resize', place);
}
initTableScrollControls();
/* يحفظ موضع التمرير والموضع المُركّز قبل إعادة رسم الجدول ويرجعهما بعده */
function dsKeepView(wrap) {
  const box = wrap ? wrap.querySelector('.tbl-scroll') : null;
  const af = document.activeElement;
  let spot = null;
  if (box && af && af !== document.body && box.contains(af)) {
    const tr = af.closest('tr'), td = af.closest('td');
    if (tr && td) spot = {
      i: [...tr.parentElement.children].indexOf(tr),
      j: [...td.parentElement.children].indexOf(td),
      k: [...td.querySelectorAll('input,select,textarea,button')].indexOf(af),
      s: (af.tagName === 'INPUT' && af.type !== 'number') ? af.selectionStart : null,
      e: (af.tagName === 'INPUT' && af.type !== 'number') ? af.selectionEnd : null
    };
  }
  const top = box ? box.scrollTop : 0, left = box ? box.scrollLeft : 0;
  requestAnimationFrame(() => {
    const nb = (wrap && wrap.isConnected) ? wrap.querySelector('.tbl-scroll') : null;
    if (!nb) return;
    nb.scrollTop = top; nb.scrollLeft = left;
    if (!spot || spot.i < 0 || spot.j < 0) return;
    const tr = nb.querySelector('tbody tr:nth-child(' + (spot.i + 1) + ')');
    const td = tr && tr.children[spot.j];
    const list = td ? [...td.querySelectorAll('input,select,textarea,button')] : [];
    const el = list[spot.k];
    if (!el || (el.tagName !== 'INPUT' && el.tagName !== 'SELECT')) return;   // الأزرار لا تُستعاد كي لا يتكرر الضغط
    el.focus({ preventScroll: true });
    if (el.setSelectionRange && spot.s != null) { try { el.setSelectionRange(spot.s, spot.e); } catch (_) {} }
  });
}
function captureCartView(tab) {
  if (!tab || !['pos', 'purchase'].includes(tab.type)) return;
  cancelTabMotion(tab.el);
  const box = tab.el.querySelector('.cart-wrap .tbl-scroll');
  if (!box) return;
  const rows = [...box.querySelectorAll('tbody tr[data-cart-key]')];
  const boxTop = box.getBoundingClientRect().top;
  let index = rows.findIndex(row => row.getBoundingClientRect().bottom > boxTop + 1);
  if (index < 0) index = 0;
  const row = rows[index];
  tab.state.cartView = {
    top: box.scrollTop, left: box.scrollLeft, index,
    key: row ? row.dataset.cartKey : '',
    offset: row ? row.getBoundingClientRect().top - boxTop : 0,
  };
}
function restoreCartView(tab) {
  const spot = tab && tab.state && tab.state.cartView;
  if (!spot) return;
  cancelTabMotion(tab.el);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const box = tab.el.querySelector('.cart-wrap .tbl-scroll');
    if (!box || activeTabId !== tab.id) return;
    const rows = [...box.querySelectorAll('tbody tr[data-cart-key]')];
    const row = rows.find(x => x.dataset.cartKey === spot.key) || rows[spot.index];
    let top = spot.top;
    if (row) top = box.scrollTop + row.getBoundingClientRect().top - box.getBoundingClientRect().top - spot.offset;
    box.scrollTop = Math.max(0, top);
    box.scrollLeft = spot.left;
    tab.state.cartView = null;
  }));
}
/* ★ مؤشر الخلية: الجدول الذي تمشي فيه الأسهم + العمود المحفوظ بعد كل إعادة رسم */
let dsCell = null, dsCol = 0;
function dsTds(tr) { return [...tr.children].filter(x => x.tagName === 'TD'); }
function dsTables(scope) {
  return [...scope.querySelectorAll('table.tbl')].filter(t => t.tBodies.length && t.tBodies[0].rows.length);
}
/* الجدول المقصود: جدول الخلية المركّز عليها ← الخلية المحددة ← جدول فيه تحديد ← أول جدول في الشاشة */
function dsPickTable(scope) {
  const ae = document.activeElement;
  const own = ae && ae.closest ? ae.closest('table.tbl') : null;
  if (own && scope.contains(own) && own.tBodies.length && own.tBodies[0].rows.length) return own;
  if (dsCell && (!dsCell.isConnected || !scope.contains(dsCell))) dsCell = null;
  if (dsCell) { const t = dsCell.closest('table.tbl'); if (t) return t; }
  const ts = dsTables(scope);
  return ts.find(t => t.querySelector('td.ds-cell, tr.ds-cur')) || ts[0] || null;
}
function dsTableRows(scope) {
  const t = dsPickTable(scope);
  return t ? [...t.tBodies[0].rows] : [];
}
/* الموضع الحالي: من التركيز ← من الخلية المحددة ← من صف التحديد ← أول صف */
function dsPos(t) {
  const rows = [...t.tBodies[0].rows];
  if (!rows.length) return null;
  const ae = document.activeElement;
  const c = ae && ae.closest ? ae.closest('td') : null;
  let ri = -1, ci = -1;
  if (c && t.contains(c)) { ri = rows.indexOf(c.parentElement); ci = dsTds(c.parentElement).indexOf(c); }
  else if (dsCell && dsCell.isConnected && t.contains(dsCell)) { ri = rows.indexOf(dsCell.parentElement); ci = dsTds(dsCell.parentElement).indexOf(dsCell); }
  else { ri = rows.findIndex(r => r.classList.contains('ds-cur')); ci = dsCol; }
  if (ri < 0) ri = 0;
  const tds = dsTds(rows[ri]);
  if (!tds.length) return null;
  if (ci < 0) ci = 0; else if (ci >= tds.length) ci = tds.length - 1;
  return { rows, ri, ci, cell: tds[ci] };
}
/* يكشف الصّف/الخلية كاملة أسفل الترويسة اللزجة (thead sticky) */
function dsReveal(el, horiz) {
  if (!el || !el.getBoundingClientRect) return;
  const host = (el.closest && el.closest('.tbl-scroll')) || dsScrollHost(el) || dsScrollHost(dsScope());
  if (!host) { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); return; }
  const box = host.getBoundingClientRect(), th = host.querySelector('thead');
  const r = el.getBoundingClientRect();
  const topEdge = box.top + (th ? th.getBoundingClientRect().height : 0) + 4;
  const botEdge = box.bottom - 4;
  if (r.top < topEdge) host.scrollTop -= (topEdge - r.top);
  else if (r.bottom > botEdge) host.scrollTop += (r.bottom - botEdge);
  if (horiz) {
    const rtl = getComputedStyle(host).direction === 'rtl', c = el.getBoundingClientRect();
    if (c.left < box.left + 2) host.scrollLeft += rtl ? (box.left + 2 - c.left) : (c.left - box.left - 2);
    else if (c.right > box.right - 2) host.scrollLeft += rtl ? (box.right - c.right - 2) : (c.right - box.right + 2);
  }
}
function dsColStep(K, el) {                     // يمين/يسار حسب اتجاه الجدول
  return (K === 'ArrowRight') === (getComputedStyle(el || document.body).direction !== 'rtl') ? 1 : -1;
}
function dsCaretAtEdge(inp, K) {                // النص داخل الخلية يأخذ السهم أولاً
  const t = inp.type || 'text';
  if (t === 'number' || !/^(text|search|tel|url|password|email)$/.test(t)) return true;
  const s = inp.selectionStart, e = inp.selectionEnd;
  if (s == null || e == null) return true;
  const rtl = getComputedStyle(inp).direction === 'rtl';
  const atStart = (s === 0 && e === 0), atEnd = (s >= inp.value.length && e >= inp.value.length);
  return (K === 'ArrowLeft') === rtl ? atEnd : atStart;
}
function dsMarkCell(td) {
  const row = td.closest('tr');
  if (!row) return;
  document.querySelectorAll('table.tbl td.ds-cell').forEach(x => x.classList.remove('ds-cell'));
  document.querySelectorAll('table.tbl tr.ds-cur').forEach(x => x.classList.remove('ds-cur'));
  td.classList.add('ds-cell');
  row.classList.add('ds-cur');
  dsCell = td;
  dsCol = Math.max(0, dsTds(row).indexOf(td));
}
function dsFocusCell(tc) {
  if (!tc) return false;
  dsMarkCell(tc);
  const f = tc.matches('input,select,textarea,button') ? tc : tc.querySelector('input:not([disabled]),select:not([disabled]),textarea,button');
  if (f) { f.focus({ preventScroll: true }); if (f.tagName === 'INPUT' && f.select) f.select(); }
  else { tc.tabIndex = -1; tc.focus({ preventScroll: true }); }   // الخلية النصية تُحدد: التركيز على الخلية نفسها
  dsReveal(tc, true);
  return true;
}
function dsHScroll(K, el) {                     // يمين/يسار عند حافة الجدول = تمرير الجدول نفسه فقط
  const host = (el && el.closest ? el.closest('.tbl-scroll') : null)
    || [...dsScope().querySelectorAll('.tbl-scroll')].find(x => x.scrollWidth > x.clientWidth + 2);
  if (!host || host.scrollWidth <= host.clientWidth + 2) return;
  host.scrollLeft += ((K === 'ArrowLeft') === (getComputedStyle(host).direction === 'rtl')) ? 110 : -110;
}
function dsArrowNav(e) {
  if (!state.session || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const K = e.key;
  const isRow = (K === 'ArrowDown' || K === 'ArrowUp');
  const isCol = (K === 'ArrowRight' || K === 'ArrowLeft');
  if (!isRow && !isCol) return;
  const ae = document.activeElement;
  if (ae && ae.classList.contains('money-input') && isRow) return;
  if (ae && ae.closest && (ae.closest('#calc-win') || ae.closest('.ds-stage'))) return;
  if (ae && (ae.tagName === 'TEXTAREA' || ae.isContentEditable)) return;
  if (ae && ae.tagName === 'INPUT' && /month|date|time|week/.test(ae.type || '')) return;   // الإكسباير: يبقى يدوّر الأشهر
  const scope = dsScope();
  if ([...document.querySelectorAll('.suggestions.show')].some(s => s.contains(ae) || scope.contains(s))) return;   // المقترحات مفتوحة: الأسهم لها
  const dir = K === 'ArrowDown' ? 1 : (K === 'ArrowUp' ? -1 : 0);
  const cell = ae && ae.closest ? ae.closest('td') : null;
  if (isCol && ae && (ae.tagName === 'SELECT' || (cell && ae.tagName === 'INPUT' && !dsCaretAtEdge(ae, K)))) return;   // Dropdown والنص: أسهمهما محفوظة
  if (isCol && !cell && ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName || '')) return;   // حقل كتابة خارج الجدول: السهم لمؤشر النص
  const t = dsPickTable(scope);
  const p = t ? dsPos(t) : null;
  if (p && p.cell) {
    e.preventDefault();
    const tds = dsTds(p.rows[p.ri]);
    if (isRow) {
      const nxt = p.rows[p.ri + dir];
      if (!nxt) { dsScroll(dir); return; }
      dsFocusCell(dsTds(nxt)[Math.min(p.ci, dsTds(nxt).length - 1)]);
      return;
    }
    const step = dsColStep(K, t);
    let tc = tds[p.ci + step];
    if (!tc) {                                  // آخر العمود ← أول عمود في صف مجاور مثل الإكسل
      const row = p.rows[p.ri + (step > 0 ? 1 : -1)];
      const r2 = row ? dsTds(row) : null;
      tc = r2 && r2.length ? r2[step > 0 ? 0 : r2.length - 1] : null;
    }
    if (tc) dsFocusCell(tc); else dsHScroll(K, p.cell);
    return;
  }
  if (isCol) { e.preventDefault(); dsHScroll(K, ae); return; }
  const rows = dsTableRows(scope);
  if (rows.length) {
    e.preventDefault();
    let i = -1;
    rows.forEach((r, k) => { if (r.classList.contains('ds-cur')) i = k; });
    const j = i < 0 ? (dir === 1 ? 0 : rows.length - 1) : Math.max(0, Math.min(rows.length - 1, i + dir));
    rows.forEach(r => r.classList.remove('ds-cur'));
    rows[j].classList.add('ds-cur');
    dsReveal(rows[j]);
    return;
  }
  e.preventDefault();
  dsScroll(dir);
}
document.addEventListener('keydown', dsArrowNav, true);

document.addEventListener('keydown', e => {
  if (e.repeat || e.ctrlKey || e.metaKey || $('#modal-root').children.length) return;
  const pt = tabs.find(x => x.id === activeTabId);
  const shortcuts = pt && pt.state && pt.state.transactionShortcuts;
  if (!shortcuts || !shortcuts.input || pt.state.qtyMode) return;
  const ae = document.activeElement, si = shortcuts.input;
  const isField = ae && (/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || ae.isContentEditable);
  if (si.value || (ae !== si && isField)) return;
  if (QTY_KEYS.has(e.code)) { e.preventDefault(); pt.state.enterQtyMode(); }
  else if (e.key === 'Alt') {
    e.preventDefault();
    const now = performance.now();
    if (now - _lastAlt < 450) { _lastAlt = 0; pt.state.cyclePack(); } else _lastAlt = now;
  }
}, true);

document.addEventListener('keydown', e => {
  if (e.ctrlKey && !e.altKey && !e.metaKey && (e.key === 's' || e.key === 'S' || e.code === 'KeyS')) {
    e.preventDefault();
    if ($('#modal-root').children.length) return;   // مودال مفتوح: لا حفظ تحته
    const t = tabs.find(x => x.id === activeTabId);
    if (!t) return;
    if (t.type === 'pos') checkout(t, 'cash');
    else if (t.type === 'purchase') savePurchaseModal(t);
    else if (t.type === 'returnsale') startReturnSale(t);
    else if (t.type === 'returnpurch') saveReturnPurchaseModal(t);
    else if (t.state && typeof t.state.runSave === 'function') t.state.runSave();
    return;
  }
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  if ($('#modal-root').children.length) return; // مودال مفتوح
  if (e.key === '+') return; // زر الزائد مخصص للحاسبة — لا يُسرَّب إلى بحث نقطة البيع
  const t = tabs.find(x => x.id === activeTabId);
  if (!t) return;
  const target = (t.state && t.state.searchInput) || (t.el ? t.el.querySelector('.search-engine input') : null);
  if (!target) return;
  const ae = document.activeElement;
  if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable)) return;
  if (e.key.length === 1) {
    target.focus();
    target.value += e.key;
    target.dispatchEvent(new Event('input'));
    e.preventDefault();
  } else if (e.key === 'Enter' && target.value.trim()) {
    target.focus();
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    e.preventDefault();
  }
});

/* ───────────────────────── 14) صفحة إضافة / تعديل صنف ───────────────────────── */
async function genBarcode() {
  state.settings.generatedBarcode = (state.settings.generatedBarcode || 0) + 1;
  const code = String(state.settings.generatedBarcode).padStart(6, '0');
  await DB.put('settings', state.settings);
  return code;
}
/* ═══ محرّك الباركود Code128B (أوفلاين، بلا مكتبات خارجية) + طباعة ملصق 38×25 مم ═══ */
const C128 = ['212222','222122','222221','121223','121322','131222','122213','122312','132212','221213','221312','231212','112232','122132','122231','113222','123122','123221','223211','221132','221231','213212','223112','312131','311222','321122','321221','312212','322112','322211','212123','212321','232121','111323','131123','131321','112313','132113','132311','211313','231113','231311','112133','112331','132131','113123','113321','133121','313121','211331','231131','213113','213311','213131','311123','311321','331121','312113','312311','332111','314111','221411','431111','111224','111422','121124','121421','141122','141221','112214','112412','122114','122411','142112','142211','241211','221114','413111','241112','134111','111242','121142','121241','114212','124112','124211','411212','421112','421211','212141','214121','412121','111143','111341','131141','114113','114311','411113','411311','113141','114131','311141','411131','211412','211214','211232','2331112'];

function code128Bits(text) {
  const s = String(text == null ? '0' : text);
  const vals = [104];                                   // START B
  for (const ch of s) { let c = ch.charCodeAt(0); if (c < 32 || c > 126) c = 63; vals.push(c - 32); }
  let sum = 104; for (let i = 1; i < vals.length; i++) sum += vals[i] * i;
  vals.push(sum % 103); vals.push(106);                 // CHECK + STOP
  return vals.map(v => C128[v].split('').map((w, i) => (i % 2 ? '0' : '1').repeat(+w)).join('')).join('');
}
/* يُعيد عنصر SVG لا يعتمد على أي صورة خارجية (يعمل أوفلاين ومطابق لـ CSP) */
function barcodeSVG(text, { height = 34, module = 2, quiet = 10 } = {}) {
  const bits = code128Bits(text);
  const w = bits.length * module + quiet * 2;
  let rects = '', i = 0;
  while (i < bits.length) {
    if (bits[i] === '1') {
      let j = i; while (j < bits.length && bits[j] === '1') j++;
      rects += `<rect x="${quiet + i * module}" y="0" width="${(j - i) * module}" height="${height}" fill="#000"/>`;
      i = j;
    } else i++;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${height}" preserveAspectRatio="none" style="width:100%;height:${height}px;display:block">${rects}</svg>`;
}

/* النص الافتراضي للملصق: اسم البراند + الشركة + الجرعة + الشكل (كل ما تريد طباعته تلقائياً) */
function barcodeDefaultLabel(p) {
  return [p && p.brandName, p && p.company, p && p.dose, p && p.form].filter(Boolean).join(' • ');
}

/* شاشة الطباعة — نقرة واحدة على أي باركود تفتحها */
function openBarcodePrint(p, code) {
  const defLabel = barcodeDefaultLabel(p) || String(code);
  const lblInp = h('input', { value: defLabel, placeholder: 'النص الظاهر على الملصق' });
  const qtyInp = h('input', { type: 'number', min: 1, value: 1, style: { width: '110px' } });
  const preview = h('div', { class: 'print-label' });
  const paint = () => {
    preview.innerHTML = '';
    preview.append(
      h('div', { class: 'pl-name' }, lblInp.value.trim() || defLabel),
      h('div', { class: 'pl-code', html: barcodeSVG(code) }),
      h('div', { class: 'pl-num' }, String(code)));
  };
  lblInp.addEventListener('input', paint); paint();
  openModal({
    title: `طباعة باركود — ${(p && p.brandName) || code}`, icon: 'barcode', wide: true,
    body: h('div', { class: 'form-grid' },
      h('div', { class: 'f-field full' }, h('label', {}, 'معاينة الملصق (بالأبعاد الحقيقية 38×25 مم)'),
        h('div', { style: { display: 'flex', justifyContent: 'center', padding: '18px', background: '#eef2f7', borderRadius: '14px' } }, preview)),
      h('div', { class: 'f-field full' }, h('label', {}, 'اسم الملصق (قابل للتعديل بالكامل)'), lblInp),
      h('div', { class: 'f-field' }, h('label', {}, 'عدد الملصقات المطبوعة'), qtyInp),
      h('div', { class: 'f-field' }, h('label', {}, 'رقم الباركود'), h('div', { style: { direction: 'ltr', fontWeight: 900, fontSize: '16px' } }, String(code))),
            h('div', { class: 'f-field full' }, h('div', { class: 'f-hint' },
        `طباعة صامتة مباشرة على «${(state.settings.printer || {}).name || 'الطابعة الافتراضية'}» بمقاس ${(state.settings.printer || {}).w || 38}×${(state.settings.printer || {}).h || 25} مم — الطابعة والأبعاد من: الإعدادات ← الطابعة والملصقات`))),
    actions: [
      { label: 'إلغاء', cls: 'n', onClick: c => c() },
      { label: 'طباعة', cls: 'g', icon: 'print', big: true,
        onClick: () => { printBarcodeLabels(lblInp.value.trim() || defLabel, code, Math.max(1, Math.round(num(qtyInp.value)) || 1)); } },
    ],
  });
  setTimeout(() => { lblInp.focus(); lblInp.select(); }, 80);
}

/* ★ يضبط مقاس صفحة الطباعة ديناميكياً حسب إعدادات الطابعة (يتغلب على قاعدة 38×25 الثابتة) */
function setLabelPage(wMm, hMm) {
  let st = document.getElementById('label-page-style');
  if (!st) { st = h('style', { id: 'label-page-style' }); document.head.append(st); }
  st.textContent = `@page{size:${wMm}mm ${hMm}mm;margin:0}
@media print{.print-area .print-label{width:${wMm}mm!important;height:${hMm}mm!important;border:0;page-break-after:always}
.print-area .print-label:last-child{page-break-after:auto}}`;
}

/* ★ طباعة صامتة مباشرة عبر Electron: الطابعة والأبعاد من الإعدادات — بلا نافذة إعدادات وبلا هدر ملصقات.
   في المتصفح (أو عند فشل الطباعة الصامتة) يسقط تلقائياً على نافذة النظام. */
async function printBarcodeLabels(name, code, qty) {
  const pr = state.settings.printer || {};
  const wMm = pr.w || 38, hMm = pr.h || 25;
  qty = Math.max(1, Math.min(500, Math.round(+qty) || 1));
  if (window.desktop && window.desktop.print) {
    try {
      const r = await window.desktop.print.silent({
        deviceName: pr.name || '', widthMm: wMm, heightMm: hMm, qty,
        name: String(name || ''), code: String(code), svg: barcodeSVG(code) });
      if (r && r.ok) toast(`طُبعت ${qty} ملصقاً على «${pr.name || 'الطابعة الافتراضية'}»`);
      else if (!(r && /cancel/i.test(r.reason || '')))
        toast(`فشلت الطباعة (${(r && r.reason) || 'غير معروف'}) — راجع الإعدادات ← الطابعة`, 'r');
      return { ok: !!(r && r.ok), mode: 'desktop', reason: (r && r.reason) || '' };
    } catch (e) { toast('تعذّر الوصول إلى الطابعة', 'r'); return { ok: false, mode: 'desktop', reason: 'تعذّر الوصول إلى الطابعة' }; }
  }
  /* المتصفح فقط */
  const old = document.getElementById('print-root'); if (old) old.remove();
  setLabelPage(wMm, hMm);
  const root = h('div', { id: 'print-root', class: 'print-area' });
  const svg = barcodeSVG(code);
  for (let i = 0; i < qty; i++) {
    const lb = h('div', { class: 'print-label' },
      h('div', { class: 'pl-name' }, name), h('div', { class: 'pl-code', html: svg }), h('div', { class: 'pl-num' }, String(code)));
    lb.style.width = wMm + 'mm'; lb.style.height = hMm + 'mm';
    root.append(lb);
  }
  document.body.append(root);
  window.print();
  setTimeout(() => root.remove(), 600);
  return { ok: true, mode: 'dialog', confirmed: false };
}

const FORMS = ['Tab','Cap','Amp','Vial','Gum','Syrup','Susp','Supp'];
const DOSE_UNITS = ['mg','mcg','g','IU','unit','%','ml'];
const VOLUME_UNITS = ['ml','L','mcL','drop'];
function formOptions(extra = '') {
  return [...new Set([...FORMS, ...((state.settings && state.settings.formNames) || []), extra].filter(Boolean))];
}
function renderProductForm(tab) {
  const P = tab.props;
  const existing = P.productId ? findProd(P.productId) : null;
    const f = tab.state.form = existing ? JSON.parse(JSON.stringify(existing)) : {
    brandName: P.prefillName || '', scientificName: '', barcodes: P.barcode ? [P.barcode] : [],
    form: 'Tab', dose: '', expiry: '', featured: false, company: '', country: '',
        units: [{ name: 'قطعة', perNext: 1 }],
    purchasePriceTop: 0, salePriceBase: 0, stockBase: 0, supplierId: P.supplierId || null,
  };
    if (!f.units || !f.units.length) f.units = [{ name: 'قطعة', perNext: 1 }];
  f.units[f.units.length - 1].perNext = 1;

  const page = h('div', { class: 'page product-page' });
  const cells = h('div', { class: 'product-cells' });
  const nameInp = h('input', { value: f.brandName, placeholder: 'اسم العلاج التجاري' });
  const sciInp = h('input', { value: f.scientificName || '', placeholder: 'اختياري' });
    /* الشركة المصنعة + البلد — قائمة ذكية: اختر منها، أو اكتب حرفاً للترشيح، أو اكتب اسماً جديداً فيُحفظ */
  if (!Array.isArray(state.settings.companies) || !state.settings.companies.length) state.settings.companies = DEFAULT_COMPANIES.map(c => ({ ...c }));
  const companies = state.settings.companies;
  const compInp = h('input', { value: f.company || '', placeholder: 'اختر من القائمة أو اكتب اسم شركة…', autocomplete: 'off' });
  const compSug = h('div', { class: 'suggestions' });
  const ctryListId = 'ctry-' + tab.id;
  const countryInp = h('input', { value: f.country || '', placeholder: 'تُملأ تلقائياً — ويمكن تعديلها أو كتابتها', list: ctryListId });
  const countryList = h('datalist', { id: ctryListId });
  function drawCountryList() {
    countryList.innerHTML = '';
    [...new Set(companies.map(c => c.country).filter(Boolean))].forEach(ct => countryList.append(h('option', { value: ct })));
  }
    function drawCompSug() {
    const q = compInp.value.trim().toLowerCase();
    compSug.innerHTML = '';
    const all = companies.filter(c => c && c.name);
    /* عند الكتابة: كل المطابقات. عند الفراغ: حتى 60 شركة (كان 30 فتُقطع الشركات الجديدة) */
    let res = q ? all.filter(c => c.name.toLowerCase().includes(q)) : all.slice(0, 60);
    /* الأدقّ أولاً: ما يبدأ بالحرف المكتوب ثم ما يحتويه */
    if (q) res = res.sort((a, b) => (a.name.toLowerCase().startsWith(q) ? 0 : 1) - (b.name.toLowerCase().startsWith(q) ? 0 : 1));
    res.forEach(c => compSug.append(h('div', { class: 'sug-item', onclick: () => {
      compInp.value = c.name; f.company = c.name;
      if (c.country) { countryInp.value = c.country; f.country = c.country; }
      compSug.classList.remove('show');
    } },
      h('span', { class: 'sug-ic', html: icon('store') }),
      h('div', { class: 'sug-name' }, c.name, h('small', {}, c.country || '')))));
    if (q && !res.length) compSug.append(h('div', { class: 'sug-empty' }, `«${compInp.value.trim()}» غير مسجّلة — ستُحفظ كشركة جديدة عند حفظ الصنف`));
    if (res.length || q) compSug.classList.add('show');
  }

  compInp.addEventListener('input', () => { f.company = compInp.value.trim(); drawCompSug(); });
  compInp.addEventListener('focus', drawCompSug);
  compInp.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const q = compInp.value.trim().toLowerCase();
    const hit = companies.find(c => c.name.trim().toLowerCase() === q) || companies.find(c => c.name.toLowerCase().includes(q));
    if (!hit) return;
    compInp.value = hit.name; f.company = hit.name;
    if (hit.country) { countryInp.value = hit.country; f.country = hit.country; }
    compSug.classList.remove('show');
  });

  compInp.addEventListener('blur', () => setTimeout(() => compSug.classList.remove('show'), 160));
  countryInp.addEventListener('input', () => f.country = countryInp.value.trim());
  drawCountryList();
  const formSel = h('select', {}, formOptions(f.form).map(x => h('option', { value: x, selected: f.form === x }, x)), h('option', { value: '__add' }, '＋ إضافة شكل جديد…'));
  formSel.addEventListener('change', async () => {
    if (formSel.value === '__add') {
      const v = String(await promptBox('إضافة شكل علاجي جديد', { placeholder: 'مثال: Drops' }) || '').trim();
      if (v) {
        const hit = formOptions().find(x => x.toLowerCase() === v.toLowerCase());
        const name = hit || v;
        if (!hit) await ActionHistory.perform('إضافة شكل علاجي', null, async () => {
          state.settings.formNames = formOptions(name);
          await save('settings', state.settings);
        });
        if (!FORMS.includes(name)) FORMS.push(name);
        const old = formSel.querySelector('option[value="__add"]');
        formSel.insertBefore(h('option', { value: name }, name), old);
        formSel.value = name;
      } else formSel.value = f.form;
      } else f.form = formSel.value;
    drawDose(); drawSummary();
  });
  const LIQUID_FORMS = ['Syrup', 'Susp', 'Amp', 'Vial', 'Drops', 'شراب', 'معلق', 'امبول', 'فيال', 'دروب'];
  const isLiquidForm = v => LIQUID_FORMS.some(x => String(v || '').toLowerCase() === String(x).toLowerCase());
  const currentForm = () => (formSel.value === '__add' ? f.form : formSel.value);
  /* الجرعة — وحدات إنكليزية واضحة قابلة للاختيار بدل نص عربي مقروء بالعين فقط */
  const DOSE_SIDE = /^(.+?)\s*([A-Za-z%]+)$/;
  function parseSide(t) {
    const s = String(t || '').trim();
    let m = s.match(DOSE_SIDE);
    if (m) return { num: m[1], unit: m[2] };
    m = s.match(/^([\d.]+)/);
    return m ? { num: m[1], unit: '' } : null;
  }
  function parseDoseStr(s) {
    const t = String(s || '').trim().replace(/÷/g, '/');
    const parts = t.split('/').map(x => x.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const a = parseSide(parts[0]), b = parseSide(parts[1]);
      /* تركيز: رقم+وحدة أمام رقم+وحدة حجم — «1/2» لا يُعامل كتراكيز */
      if (a && b && a.unit && b.unit && VOLUME_UNITS.some(u => u.toLowerCase() === b.unit.toLowerCase())) {
        return { conc: true, num: a.num, unit: normUnit(a.unit), num2: b.num, unit2: normVol(b.unit) };
      }
    }
    const one = parseSide(parts[0]) || parseSide(t.match(/^[\d.]+/)?.[0] || '');
    if (!one) return { conc: false, num: '', unit: 'mg' };
    const unit = one.unit ? normUnit(one.unit) : 'mg';
    return { conc: false, num: one.num, unit };
  }
  function normUnit(u) { return DOSE_UNITS.find(x => x.toLowerCase() === String(u || '').toLowerCase()) || String(u || '').trim() || 'mg'; }
  function normVol(u) { return VOLUME_UNITS.find(x => x.toLowerCase() === String(u || '').toLowerCase()) || 'ml'; }
  const isVolUnit = u => VOLUME_UNITS.some(x => x.toLowerCase() === String(u || '').toLowerCase());
  const doseBox = h('div', { class: 'product-dose-box' });
  /* عنوان الجرعة يحمل أسماء المواد بترتيب المربعات — مساحة المربع نفسها ما تكفي اسم ولا حرفين */
  const doseLbl = h('label', {}, 'الجرعة');
  const COMBO_MARKS = ['①', '②', '③'];
  const doseInp = h('input', { class: 'dose-num', type: 'number', min: 0, step: 'any', placeholder: '500' });
  const doseUnit = h('select', { class: 'dose-unit', title: 'وحدة الجرعة — اختر من القائمة (mg · mcg · g · IU · unit · %)' }, DOSE_UNITS.map(u => h('option', { value: u }, u)));
  const doseMg = h('input', { class: 'dose-num', type: 'number', min: 0, step: 'any', placeholder: '120' });
  const doseMl = h('input', { class: 'dose-num', type: 'number', min: 0, step: 'any', placeholder: '5' });
  const doseVolUnit = h('select', { class: 'dose-unit', title: 'وحدة الحجم' }, VOLUME_UNITS.map(u => h('option', { value: u }, u)));
  /* بلا عناوين داخل المربع — يبقى حافّة المربع بمستوى البلد والشكل */
  const dosePart = (input, unitSel) => h('div', { class: 'input-group dose-field' }, input, unitSel);
  /* ★ الجرعة المركّبة: صنف فيه أكثر من مادة فعّالة — لكل مادة مربعها وزر «＋» يفتحها */
  const MAX_COMBO = 3;
  let combo = false, comboDismissed = false, dismissedName = '', comboParts = [];
  function parseComboStr(s) {
    const t = String(s || '').trim();
    if (!t.includes('+')) return null;
    const parts = t.split('+').map(x => parseSide(x.trim())).filter(Boolean);
    return parts.length >= 2 ? parts.map(p => ({ num: p.num, unit: normUnit(p.unit), name: '' })) : null;
  }
  /* الاسم العلمي فيه مادتين؟ فاصل زائد أو سلاش أو ماينس أو «و» — والجزء الذي لا يشبه اسم مادة لا يُعدّ */
  function detectCombo(sci) {
    const t = String(sci || '').trim();
    if (!t) return null;
    const names = t.split(/[+/×،,]|\s*-\s*|\s+و\s+/)
      .map(s => String(s || '').trim().replace(/[\d.,]+\s*[A-Za-zµ%]*\s*$/, '').trim())
      .filter(s => s.replace(/[^\p{L}]/gu, '').length >= 3);
    return names.length >= 2 ? names.slice(0, MAX_COMBO) : null;
  }
  function markCombo() {
    const g = doseBox.closest('.product-form-grid');
    if (g) { g.classList.toggle('dose-combo', combo); g.classList.toggle('dose-combo-3', combo && comboParts.length >= 3); }
  }
  function enterCombo(n) {
    const det = detectCombo(sciInp.value) || [];
    const keep = combo ? comboParts.slice()
      : (doseInp.value ? [{ num: doseInp.value.replace(/[^\d.]/g, ''), unit: doseUnit.value, name: det[0] || '' }] : []);
    while (keep.length < n) keep.push({ num: '', unit: DOSE_UNITS[0], name: '' });
    comboParts = keep.slice(0, n);
    comboParts.forEach((p, i) => { if (det[i]) p.name = det[i]; });
    combo = true;
    drawDose(); drawSummary();
  }
  function exitCombo() {
    const first = comboParts[0];
    if (first && first.num) { doseInp.value = first.num; setDoseUnit(doseUnit, first.unit, DOSE_UNITS); }
    combo = false; comboDismissed = true; dismissedName = sciInp.value; comboParts = [];
    drawDose(); drawSummary();
  }
  /* «－» تشيل مادة واحدة كل نقرة، ولما يبقى مادة وحدة ترجع الجرعة مفردة */
  function shrinkCombo() {
    if (comboParts.length > 2) { comboParts.pop(); drawDose(); drawSummary(); return; }
    exitCombo();
  }
  /* خطوة النظام الذكية: الاسم العلمي يقول إن الصنف كومبنيشن — فتُفتح الجرعة المركّبة من نفسها.
     رفض المستخدم بيده يُحترم للاسم الحالي فقط، وأول اسم مركّب جديد يعيد فتحها. */
  function syncComboFromName() {
    const det = detectCombo(sciInp.value);
    if (!det) return;
    if (comboDismissed) {
      if (sciInp.value === dismissedName) return;
      comboDismissed = false;
    }
    if (det.length > (combo ? comboParts.length : 1)) enterCombo(det.length);
    else if (combo && det.length === comboParts.length) {
      const sig = () => comboParts.map(p => p.name).join('|');
      const before = sig();
      comboParts.forEach((p, i) => { p.name = det[i]; });
      if (sig() !== before) drawDose();
    }
  }
  /* وحدة قديمة غير موجودة بالقائمة تُبقى كما هي بدل أن تسقط — فلا تتلف بيانات صنف محفوظ */
  function setDoseUnit(sel, u, list) {
    const val = String(u || '').trim();
    if (val && ![...sel.options].some(o => o.value === val)) sel.append(h('option', { value: val }, val));
    sel.value = val && [...sel.options].some(o => o.value === val) ? val : list[0];
  }
  function drawDose() {
    doseBox.innerHTML = '';
    if (combo) {
      comboParts.forEach((p, i) => {
        if (i) doseBox.append(h('span', { class: 'product-dose-sep plus' }, '+'));
        const num = h('input', { class: 'dose-num', type: 'number', min: 0, step: 'any',
          placeholder: COMBO_MARKS[i] || String(i + 1), title: p.name ? `جرعة ${p.name}` : 'جرعة المادة' });
        const unit = h('select', { class: 'dose-unit', title: 'وحدة هذه المادة' }, DOSE_UNITS.map(u => h('option', { value: u }, u)));
        setDoseUnit(unit, p.unit, DOSE_UNITS);
        num.value = p.num;
        num.addEventListener('input', () => { p.num = num.value.replace(/[^\d.]/g, ''); drawSummary(); });
        unit.addEventListener('change', () => { p.unit = unit.value; drawSummary(); });
        doseBox.append(dosePart(num, unit));
      });
    } else if (isLiquidForm(currentForm())) {
      doseBox.append(dosePart(doseMg, doseUnit), h('span', { class: 'product-dose-sep' }, '/'), dosePart(doseMl, doseVolUnit));
    } else doseBox.append(dosePart(doseInp, doseUnit));
    doseBox.append(
      h('button', { class: 'dose-ctl dose-add', type: 'button', disabled: combo && comboParts.length >= MAX_COMBO,
        title: combo ? 'إضافة مادة أخرى إلى الجرعة المركّبة' : 'جرعة مركّبة — صنف فيه أكثر من مادة فعّالة',
        onclick: () => { comboDismissed = false; enterCombo(combo ? Math.min(MAX_COMBO, comboParts.length + 1) : 2); } },
        h('span', { html: icon('plus') })));
    /* حذار append(null): Element.append يكتب «null» كنص مرئي — المركّبة تُضاف بشرطها */
    if (combo) doseBox.append(h('button', { class: 'dose-ctl dose-del', type: 'button', title: 'إزالة المادة الأخيرة', onclick: shrinkCombo }, '−'));
    markCombo();
    drawDoseLabel();
  }
  /* ★ الأسماء بترتيب مربعاتها فوق العنوان، والمربع يعرض رقم مادته فقط — فمساحته ما تسع اسماً */
  function drawDoseLabel() {
    doseLbl.textContent = 'الجرعة';
    doseLbl.removeAttribute('title');
    if (!combo) return;
    const names = comboParts.map((p, i) => `${COMBO_MARKS[i] || i + 1} ${p.name || 'مادة'}`);
    doseLbl.append(h('span', { class: 'dose-lbl-parts' }, names.join('   ')));
    doseLbl.title = names.join('  •  ');
  }
  function loadDose() {
    const c = parseComboStr(f.dose);
    if (c) {
      combo = true; comboParts = c;
      const det = detectCombo(f.scientificName) || [];
      comboParts.forEach((p, i) => { if (det[i]) p.name = det[i]; });
      return;
    }
    if (f.combo) { combo = true; comboParts = [{ num: '', unit: 'mg', name: '' }, { num: '', unit: 'mg', name: '' }]; }
    const d = parseDoseStr(f.dose);
    if (d.conc) {
      doseMg.value = d.num; setDoseUnit(doseUnit, d.unit, DOSE_UNITS);
      doseMl.value = d.num2; setDoseUnit(doseVolUnit, d.unit2, VOLUME_UNITS);
      doseInp.value = d.num;
    } else {
      doseInp.value = d.num; setDoseUnit(doseUnit, d.unit, DOSE_UNITS);
      const vol = isVolUnit(d.unit);
      doseMg.value = vol ? '' : d.num; doseMl.value = vol ? d.num : '';
      if (vol) setDoseUnit(doseVolUnit, d.unit, VOLUME_UNITS);
    }
  }
  function doseText() {
    if (combo) return comboParts.map(p => p.num ? `${p.num} ${p.unit}` : '').filter(Boolean).join(' + ');
    if (isLiquidForm(currentForm())) {
      const a = doseMg.value.replace(/[^\d.]/g, ''), b = doseMl.value.replace(/[^\d.]/g, '');
      return [a ? `${a} ${doseUnit.value}` : '', b ? `${b} ${doseVolUnit.value}` : ''].filter(Boolean).join(' / ');
    }
    const n = doseInp.value.replace(/[^\d.]/g, '');
    return n ? `${n} ${doseUnit.value}` : '';
  }
  loadDose(); drawDose();
  const expiryInp = h('input', { type: 'month', value: f.expiry || '' });
  const stockInp = h('input', { type: 'number', min: 0, step: 'any', placeholder: '0' });
  const stockUnit = h('select', {});


  /* الباركودات */
  const bcInp = h('input', { placeholder: 'أدخل باركود ثم Enter', style: { direction: 'ltr' } });
  const bcList = h('div', { class: 'barcode-list' });
    const drawBarcodes = () => {
    bcList.innerHTML = '';
    f.barcodes.forEach((b, i) => bcList.append(
      h('span', { class: 'barcode-chip clickable', title: 'اضغط لطباعة ملصق هذا الباركود',
          onclick: () => openBarcodePrint({ ...f, brandName: (nameInp.value || f.brandName || '').trim() }, b) },
        b,
        h('button', { class: 'bc-print', title: 'طباعة الملصق', html: icon('print'),
          onclick: e => { e.stopPropagation(); openBarcodePrint({ ...f, brandName: (nameInp.value || f.brandName || '').trim() }, b); } }),
        h('button', { class: 'bc-del', title: 'حذف الباركود', html: icon('close'),
          onclick: e => { e.stopPropagation(); f.barcodes.splice(i, 1); drawBarcodes(); } }))));
    fitBarcodes();
  };
  /* ★ قاعدة الحصر: القسم ياخذ مساحة محددة، وزادت الرقائق عنها ينكمش خطها وهامشها داخلها — ما تأكل من التعبئة */
  function fitBarcodes() {
    if (!bcSec.isConnected) return;
    bcSec.classList.remove('bc-tight', 'bc-tighter');
    if (bcList.scrollHeight > bcList.clientHeight + 1) {
      bcSec.classList.add('bc-tight');
      if (bcList.scrollHeight > bcList.clientHeight + 1) bcSec.classList.add('bc-tighter');
    }
  }
  /* المساحة المحددة تتبدل مع حجم النافذة — فإعادة الحصر لازم تصير معاها */
  if (window.ResizeObserver) new ResizeObserver(() => fitBarcodes()).observe(bcList);
  const addBarcode = v => {
    v = v.trim();
    if (!v) return;
    if (state.products.some(p => !p.deleted && p.id !== f.id && (p.barcodes || []).includes(v))) return toast('هذا الباركود مستخدم لصنف آخر', 'r');
    if (!f.barcodes.includes(v)) { f.barcodes.push(v); drawBarcodes(); }
    bcInp.value = '';
  };
  bcInp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addBarcode(bcInp.value); } });

  /* بناء التعبئة */
    /* بناء التعبئة — أسماء الوحدات من قائمة اختيار (نفس فكرة الشكل العلاجي) */
  const packBox = h('div', { class: 'pack-builder' });
  /* زر الإضافة في رأس الأعمدة — لا يأخذ سطراً كاملاً تحت الصفوف */
  const packAddBtn = h('button', { class: 'pack-add', onclick: () => {
    if (f.units.length >= 4) return toast('الحد الأقصى 4 مستويات تعبئة', 'r');
    if (f.units.length === 1 && f.units[0].name === 'قطعة') f.units[0].name = 'باكيت'; // قطعة ← باكيت تلقائياً عند أول تقسيم
    f.units[f.units.length - 1].perNext = 10;
    f.units.push({ name: 'شريط', perNext: 1 });
    f.salePrices = null; drawPack(); drawStockUnit(); drawPricePreview();
  } }, h('span', { html: icon('plus') }), 'إضافة وحدة أصغر');
  function unitSelect(u) {
    const names = state.settings.unitNames || [];
    const sel = h('select', { class: 'pname' },
      names.map(n => h('option', { value: n, selected: u.name === n }, n)),
      !names.includes(u.name) ? h('option', { value: u.name, selected: true }, u.name) : null,
      h('option', { value: '__add' }, '＋ إضافة وحدة جديدة…'));
    sel.addEventListener('change', async () => {
      if (sel.value === '__add') {
        const v = String(await promptBox('إضافة وحدة تعبئة جديدة', { placeholder: 'مثال: علبة' }) || '').trim();
        if (v) {
          const name = names.find(n => n.toLowerCase() === v.toLowerCase()) || v;
          if (!names.includes(name)) await ActionHistory.perform('إضافة وحدة تعبئة', null, async () => { state.settings.unitNames.push(name); await save('settings', state.settings); });
          u.name = name;
        }
      } else u.name = sel.value;
      f.salePrices = null; drawPack(); drawStockUnit(); drawPricePreview();
    });
    return sel;
  }
  /* ★ صف واحد لكل تعبئة: الوحدة + معاملها + سعر شرائها + سعر بيعها — بدل هرم عمودي ومحرك أسعار منفصل */
  function drawPack() {
    packBox.innerHTML = '';
    rowVals = [];
    sellInps.length = 0;
    const last = f.units.length - 1;
    f.units.forEach((u, i) => {
      const isLast = i === last;
      const nameI = unitSelect(u);
      const qtyI = h('input', { class: 'pqty', type: 'number', min: 1, value: u.perNext, disabled: isLast, title: isLast ? 'الوحدة الصغرى — لا تحتوي على شيء' : `عدد ما تحتويه «${u.name}» من «${f.units[i + 1].name}»` });
      qtyI.addEventListener('change', () => { u.perNext = Math.max(1, Math.round(num(qtyI.value)) || 1); if (priceSync) f.salePrices = null; drawPricePreview(); });
      const buyVal = h('b', { class: 'pq-val' }, '0');
      rowVals.push({ buyVal });
      const buyCell = i === 0
        ? h('div', { class: 'pq-cell edit pq-buy' }, buyInp)
        : h('div', { class: 'pq-cell auto pq-buy' }, h('div', { class: 'pq-view' }, buyVal));
      /* ★ كل تعبئة لها مربع بيع مستقل: الصغرى هي الأساس والكبرى تُكتب مباشرة */
      const sellI = isLast ? sellInp : moneyInput({ min: 0, value: '', placeholder: '0' });
      sellInps[i] = sellI;
      if (!isLast) sellI.addEventListener('input', () => onSellInput(i));
      const sellCell = h('div', { class: 'pq-cell edit pq-sell' }, sellI,
        isLast ? h('div', { class: 'pq-profit', title: 'نسبة الربح — عدّلها ويُعاد حساب كل أسعار البيع' },
          h('span', { class: 'pq-profit-key' }, 'ربح'), pctInp, h('span', { class: 'pq-profit-p' }, '%')) : null);
      /* الاحتواء: عدد ما تحتويه هذه الوحدة من التي تحتها — بين الوحدتين ومعروف باسمه */
      const factorCell = isLast
        ? h('div', { class: 'pp-factor base', title: 'الوحدة الصغرى — أساس البيع والجرد' },
            h('span', { class: 'pf-key' }, 'الأساس'), h('b', { class: 'pf-tag' }, 'صغرى'))
        : h('div', { class: 'pp-factor', title: `«${u.name}» تحتوي على ${u.perNext || 1} من «${f.units[i + 1].name}»` },
            h('span', { class: 'pf-x' }, '×'), qtyI, h('b', { class: 'pf-name' }, f.units[i + 1].name));
      packBox.append(h('div', { class: 'pack-row price-row' },
        h('span', { class: 'pnum' }, i + 1),
        h('div', { class: 'pp-unit' }, nameI),
        factorCell,
        buyCell, sellCell,
        f.units.length > 1 ? h('button', { class: 'pdel', html: icon('trash'), onclick: () => {
          /* ★ حذف تعبئة بلا بقايا: معاملها يندمج في الوحدة الأعلى، والصغرى الجديدة تُصفَّر إلى 1 —
             هكذا يزول أثر التقسيم من الأسعار والمخزون نهائياً */
          if (i > 0) f.units[i - 1].perNext = (f.units[i - 1].perNext || 1) * (f.units[i].perNext || 1);
          f.units.splice(i, 1);
          f.units[f.units.length - 1].perNext = 1;
          f.salePrices = null; drawPack(); drawStockUnit(); drawPricePreview();
        } }) : null));
    });
    /* زر الإضافة أسفل آخر تعبئة — يبقى ملتصقاً بالصفوف وأينما توقّعت العين */
    packBox.append(h('div', { class: 'pack-foot' }, packAddBtn));
    /* ★ قاعدة الحصر لكل قسم: ضاقت المساحة المحددة عن محتواها ينكمش خطه وهامشه داخلها — لا على حساب جاره */
    fitPack();
    priceSig = f.units.map(u => u.name).join('|');
    updatePriceVals();
  }
  function fitPack() {
    if (!packBox.isConnected) return;
    packBox.classList.remove('many', 'more');
    const over = () => packBox.scrollHeight > packBox.clientHeight + 1;
    if (over()) packBox.classList.add('many');
    if (over()) packBox.classList.add('more');
  }
  /* المساحة المحددة تتبدل مع حجم النافذة — يعاد الحصر معها */
  if (window.ResizeObserver) new ResizeObserver(() => fitPack()).observe(packBox);

  function unitF(idx) { let x = 1; for (let i = idx; i < f.units.length; i++) x *= (f.units[i].perNext || 1); return x; }

  /* ★ محرك البيع: صف لكل وحدة تعبئة ومربع سعر بيع مستقل في كل صف.
     المزامنة تشتغل: تكتب سعر أي وحدة فيُوزَّع على البقية بالمعامل.
     المزامنة مطفأة: كل تعبئة بسعرها الحر، والمعامل لا يمسّها. */
  const buyInp = moneyInput({ min: 0, value: f.purchasePriceTop || '', placeholder: '0' });
  const pctInp = h('input', { class: 'product-profit-input', type: 'number', min: 0, step: '0.1', value: existing && num(existing.purchasePriceTop) && num(existing.salePriceBase)
    ? Math.round((num(existing.salePriceBase) / (num(existing.purchasePriceTop) / (baseFactor(existing) || 1)) - 1) * 1000) / 10
    : (state.settings.profitPct ?? 30), style: { width: '68px' } });
  const sellInp = moneyInput({ min: 0, value: f.salePriceBase || '', placeholder: '0' });
  let priceSig = null, rowVals = [];
  const sellInps = [];
  let priceSync = f.priceSync !== false;
  /* مصفوفة أسعار البيع لكل تعبئة — تُشتق من الأساس بالمعامل إذا لم تُكتب بعد */
  function salePrices() {
    if (!Array.isArray(f.salePrices)) f.salePrices = [];
    const base = +f.salePriceBase || 0;
    f.units.forEach((u, i) => { if (!(+f.salePrices[i] > 0)) f.salePrices[i] = Math.round(base * unitF(i)); });
    f.salePrices.length = f.units.length;
    return f.salePrices;
  }
  function refreshSellInputs() {
    const sp = f.salePrices || [];
    sellInps.forEach((el, i) => { if (el && el !== document.activeElement) el.value = sp[i] ? String(sp[i]) : ''; });
  }
  function updatePriceVals() {
    const buyBase = moneyInputValue(buyInp) / (unitF(0) || 1);
    f.units.forEach((u, i) => { if (rowVals[i] && i !== 0) rowVals[i].buyVal.textContent = `${fmt(buyBase * unitF(i))} ${cur()}`; });
    salePrices();
    f.salePriceBase = +f.salePrices[f.units.length - 1] || 0;
    refreshSellInputs();
    drawSummary();
  }
  /* نشر سعر وحدة واحدة على كل التعبئات بالمعامل — أو تركها حرّة لمكانها فقط */
  function spreadSell(idx, val) {
    const sp = salePrices(), f0 = unitF(idx) || 1;
    if (priceSync && val > 0) f.units.forEach((u, i) => { sp[i] = Math.round(val * (unitF(i) || 1) / f0); });
    else sp[idx] = val;
    f.salePriceBase = +sp[f.units.length - 1] || 0;
    const buyBase = moneyInputValue(buyInp) / (unitF(0) || 1);
    if (buyBase && f.salePriceBase) pctInp.value = Math.round((f.salePriceBase / buyBase - 1) * 1000) / 10;
    drawPriceRows();
  }
  function onSellInput(idx) { spreadSell(idx, moneyInputValue(sellInps[idx])); }
  function syncFromPct() {
    const buyBase = moneyInputValue(buyInp) / (unitF(0) || 1);
    const base = buyBase ? Math.round(buyBase * (1 + num(pctInp.value) / 100)) : 0;
    const sp = salePrices();
    if (priceSync) f.units.forEach((u, i) => { sp[i] = Math.round(base * unitF(i)); });
    else sp[f.units.length - 1] = base;
    f.salePriceBase = base;
    drawPriceRows();
  }
  function drawPriceRows() {
    if (f.units.map(u => u.name).join('|') !== priceSig) drawPack();
    else updatePriceVals();
  }
  const syncState = h('span', { class: 'pps-state' }, priceSync ? 'تلقائي' : 'حر');
  const syncBtn = h('button', { class: 'pp-sync' + (priceSync ? ' on' : ''), type: 'button',
    title: 'مزامنة أسعار البيع: كتابة سعر أي وحدة يوزّعه على البقية بالمعامل. أطفئه لتسعير كل تعبئة بشكل مستقل',
    onclick: () => {
      priceSync = !priceSync;
      syncBtn.classList.toggle('on', priceSync);
      syncState.textContent = priceSync ? 'تلقائي' : 'حر';
      if (priceSync) { const base = +f.salePriceBase || 0; salePrices().forEach((v, i) => { f.salePrices[i] = Math.round(base * unitF(i)); }); }
      updatePriceVals();
    } },
    h('span', { class: 'pps-ic', html: icon('refresh') }), h('b', {}, 'مزامنة البيع'), syncState);
  const drawPricePreview = drawPriceRows; // نفس الاسم القديم — لا ينكسر أي استدعاء سابق
  buyInp.addEventListener('input', syncFromPct);
  pctInp.addEventListener('input', syncFromPct);
  sellInp.addEventListener('input', () => onSellInput(f.units.length - 1));

  function drawStockUnit() {
    stockUnit.innerHTML = '';
    f.units.forEach((u, i) => stockUnit.append(h('option', { value: i }, u.name)));
    drawSummary();
  }
  /* ★ التعبئة الافتراضية: الوحدة الصغرى (أساس الجرد) + العدد الفعلي المتراكم الحالي */
  function prefillStock() {
    if (!existing) { stockInp.value = ''; return; }
    const idx = f.units.length - 1;
    stockUnit.value = String(idx);
    stockInp.value = String(Math.round((existing.stockBase || 0) * 100) / 100);
  }

  /* ★ مميز: زر نعم/لا بلا مقبض — وعنوانه يصف حالته، وذهبيّ اللون ليميزه بالشريط */
  const featTxt = h('b', {}, f.featured ? 'عنصر مميز' : 'صنف عادي');
  const featState = h('span', { class: 'ft-state' }, f.featured ? 'نعم' : 'لا');
  const featSw = h('button', { class: 'feat-toggle product-feat' + (f.featured ? ' on' : ''), type: 'button',
    'aria-pressed': f.featured ? 'true' : 'false', title: 'يظهر في تبويب المميز بنقطة البيع للوصول السريع', onclick: () => {
      f.featured = !f.featured;
      featSw.classList.toggle('on', f.featured);
      featSw.setAttribute('aria-pressed', f.featured ? 'true' : 'false');
      featTxt.textContent = f.featured ? 'عنصر مميز' : 'صنف عادي';
      featState.textContent = f.featured ? 'نعم' : 'لا';
    } }, h('span', { class: 'ft-ico', html: icon('star') }), featTxt, featState);

  const section = (title, subtitle, iconName, ...content) => h('section', { class: 'product-section' },
    h('div', { class: 'product-section-head' },
      h('span', { class: 'product-section-icon', html: icon(iconName) }),
      h('div', {}, h('h3', {}, title), subtitle ? h('p', {}, subtitle) : null)),
    ...content);

  const batchBox = h('div', { class: 'product-batches' });
  function batchPreviewTotal() {
    if (stockInp.value === '') return existing ? (existing.stockBase || 0) : 0;
    return num(stockInp.value) * (unitF(+stockUnit.value || 0) || 1);
  }
  function drawBatches() {
    const previewTotal = batchPreviewTotal();
    const list = typeof wxSettle === 'function' ? wxSettle(f, previewTotal) : (f.batches || []).map(b => ({ ...b }));
    const total = list.reduce((s, b) => s + (+b.qtyBase || 0), 0);
    batchBox.innerHTML = '';
    if (!list.length) {
      expiryInp.disabled = false;
      batchBox.append(h('div', { class: 'product-batch-empty' }, h('span', { html: icon('calendar') }), 'أضف تاريخ الانتهاء ليظهر تنبيه الدفعة تلقائياً'));
      return;
    }
    /* ★ قائمة طولية: ارتفاع كل بطاقة بنسبة حصتها من المخزون — فتتوزع الدفعات على العمود كاملاً
       وتبقى الأقرب في الأعلى كما هي بالترتيب. */
    list.forEach((b, i) => {
      const share = total > 0 ? Math.max(0, (+b.qtyBase || 0) / total * 100) : 0;
      const expired = b.expiry && b.expiry <= dateStr().slice(0, 7);
      const card = h('div', { class: 'product-batch' + (i === 0 ? ' nearest' : '') + (expired ? ' expired' : '') },
        h('div', { class: 'product-batch-top' },
          h('span', { class: 'product-batch-dot' }),
          h('b', {}, b.expiry || 'بدون تاريخ'),
          i === 0 ? h('span', { class: 'badge g' }, 'الأقرب أولاً') : null,
          expired ? h('span', { class: 'badge r' }, 'منتهية') : null),
        h('div', { class: 'product-batch-qty' }, h('strong', {}, fmt(b.qtyBase || 0)), h('span', {}, smallUnitName(f)),
          h('em', { class: 'product-batch-share' }, Math.round(share) + '%')),
        h('div', { class: 'product-batch-track', title: 'حصتها من المخزون' }, h('span', { style: { width: share + '%' } })));
      /* الأساس = ارتفاع المحتوى، فالبطاقات لا تُقصّ؛ والمساحة الفاضية تتوزع بنسبة الحصة. */
      card.style.flex = Math.max(18, Math.round(share)) + ' 1 auto';
      batchBox.append(card);
    });
    /* الرقم يتناسب مع ارتفاع البطاقة، ثم تصحيح ذاتي: إن ضاق الصندوق صغّرنا الرقم حتى يدخل فيه
       وأرضية 13px — تحتها يبقى الرقم مقروءاً وتتولى قائمة الدفعات التمرير داخل عمودها */
    requestAnimationFrame(() => {
      batchBox.querySelectorAll('.product-batch').forEach(cardEl => {
        const hh = cardEl.clientHeight || 72;
        let bn = Math.round(Math.min(52, Math.max(15, (hh - 26) / 2.2)));
        for (let i = 0; i < 6 && bn > 13 && cardEl.scrollHeight > cardEl.clientHeight; i++) {
          cardEl.style.setProperty('--bn', --bn + 'px');
          cardEl.style.setProperty('--bd', Math.round(Math.min(17, Math.max(10, bn * .6))) + 'px');
        }
        bn = Math.max(13, bn);
        cardEl.style.setProperty('--bn', bn + 'px');
        cardEl.style.setProperty('--bd', Math.round(Math.min(17, Math.max(10, bn * .6))) + 'px');
      });
    });
    if (list.length > 1) { expiryInp.value = list[0].expiry || ''; expiryInp.disabled = true; }
    else expiryInp.disabled = false;
    f.expiry = list[0]?.expiry || f.expiry || '';
  }
  expiryInp.addEventListener('input', () => { f.expiry = expiryInp.value; drawSummary(); });
  expiryInp.addEventListener('change', drawBatches);

  const sumName = h('b', { class: 'product-toolbar-name' }, f.brandName || 'صنف جديد');
  const sumStock = h('span', { class: 'product-count-hint' }, '—');
  const toolbar = h('div', { class: 'product-toolbar' },
    h('span', { class: 'product-toolbar-icon', html: icon('pill') }),
    h('div', { class: 'product-toolbar-id' }, sumName),
    h('div', { class: 'spacer' }),
    featSw,
    h('span', { class: 'product-toolbar-sep' }),
    h('button', { class: 'btn n product-cancel', onclick: () => {
      const rt = P.returnTab && tabs.find(t => t.id === P.returnTab);
      closeTab(tab.id);
      if (rt && (rt.type === 'purchase' || rt.type === 'pos' || rt.type === 'stocktake')) { activateTab(rt.id); restoreCartView(rt); renderSideNav(); }
    } }, 'إلغاء'),
    h('button', { class: 'btn g big product-save', onclick: () => saveIt() }, h('span', { html: icon('check') }), existing ? 'حفظ التعديلات' : 'حفظ الصنف'));
  function drawSummary() {
    sumName.textContent = nameInp.value.trim() || f.brandName || 'صنف جديد';
    sumName.title = sumName.textContent;
    sumStock.textContent = stockInp.value === '' ? 'أدخل العدد ليُحسب الرصيد بالوحدة الأساسية' : `= ${fmt(num(stockInp.value) * (unitF(+stockUnit.value || 0) || 1))} ${smallUnitName(f)} بالوحدة الأساسية`;
    sciInp.title = sciInp.value;
  }

  /* ★ التقسيم الجديد: عمود طولي عريض (75%) يميناً للثلاث فقرات، وعمود ضيّق (25%) يساراً للإكسباير والدفعات.
     الارتفاعات غير متساوية: التعبئة تأخذ النصيب الأكبر، والباركودات أقلها. */
  const idSec = section('هوية الصنف', 'البيانات الأساسية كما تظهر في المخزن والفواتير', 'pill',
    h('div', { class: 'form-grid product-form-grid' },
      h('div', { class: 'f-field f-brand' }, h('label', {}, 'اسم البراند ', h('span', { class: 'req' }, '*')), nameInp),
      h('div', { class: 'f-field f-sci' }, h('label', {}, 'الاسم العلمي'), sciInp),
      h('div', { class: 'f-field f-comp' }, h('label', {}, 'الشركة المصنعة'), h('div', { class: 'product-company-wrap' }, compInp, compSug)),
      h('div', { class: 'f-field f-ctry' }, h('label', {}, 'البلد المصنع'), countryInp, countryList),
      h('div', { class: 'f-field f-form' }, h('label', {}, 'الشكل العلاجي'), formSel),
      h('div', { class: 'f-field f-dose' }, doseLbl, doseBox)));
  idSec.classList.add('product-id-section');

  const packSec = section('التعبئة والأسعار', 'شراء الكبرى وبيع الصغرى؛ كل الوحدات الأخرى تُحسب مباشرة', 'layers',
    h('div', { class: 'product-pricing-layout' },
      h('div', { class: 'pp-head' }, h('span', { class: 'pp-n' }, '#'), h('span', { class: 'pp-u' }, 'الوحدة'),
        h('span', { class: 'pp-f' }, 'تحتوي'),
        h('span', { class: 'pp-b' }, 'سعر الشراء'), h('span', { class: 'pp-s' }, 'سعر البيع'), h('span', { class: 'pp-x' }, '')),
      packBox),    existing && existing.bonusPriceNote && num(existing.purchasePriceTop) === Math.round(num(existing.bonusPriceNote.meltedTop) * 100) / 100
      ? h('div', { class: 'bnp-note', style: { marginTop: '9px' } },
          `ملاحظة بونص: السعر الأصلي كان ${fmt(existing.bonusPriceNote.originalTop)} ${cur()} لكل ${existing.bonusPriceNote.topUnit || 'وحدة كبرى'} — وهذا السعر الحالي بعد إذابة ${fmt(existing.bonusPriceNote.meltedQtyBase)} ${existing.bonusPriceNote.smallUnit || 'وحدة صغرى'} من البونص في سعر الشراء (${fmtDate(existing.bonusPriceNote.at)}). العدد لم يتغيّر، والفرق ربح محفوظ في كل بيع قادم.`,
          h('button', { class: 'mini-btn blue', style: { flex: 'none', marginTop: '8px', padding: '6px 13px' }, onclick: () => Bonus.openFor(existing.id) }, h('span', { html: icon('gift') }), 'دفتر البونص')) : null);
  packSec.classList.add('product-pack-section');
  packSec.querySelector('.product-section-head').append(syncBtn);

  const stockSec = section('الإكسباير والدفعات', 'الأقرب أولاً والسحب منها تلقائياً', 'calendar',
    h('div', { class: 'f-field product-count-field' },
      h('label', {}, existing ? 'العدد في المخزون' : 'جرد افتتاحي'),
      h('div', { class: 'input-group product-count-input' }, stockInp, stockUnit),
      sumStock),
    h('div', { class: 'f-field product-expiry-field' }, h('label', {}, 'تاريخ الانتهاء'), expiryInp),
    h('div', { class: 'product-batch-head' }, h('b', {}, 'دفعات الإكسباير'), existing ? h('button', { class: 'mini-btn blue', onclick: () => wxBatchModal(tab, existing, () => {
      const current = findProd(existing.id);
      if (!current) return;
      f.stockBase = current.stockBase;
      f.batches = JSON.parse(JSON.stringify(current.batches || []));
      f.expiry = current.expiry || '';
      expiryInp.value = f.expiry;
      prefillStock(); drawBatches(); drawSummary();
    }) }, 'إدارة الدفعات') : h('span', { class: 'f-hint' }, 'بعد الإضافة')),
    batchBox);
  stockSec.classList.add('product-stock-section');

  const bcSec = section('الباركودات', 'أضف باركود أو ولّده واطبع الملصق', 'barcode',
    h('div', { class: 'product-barcode-area' },
      h('div', { class: 'input-group' }, bcInp,
        h('button', { class: 'btn n', onclick: () => addBarcode(bcInp.value) }, h('span', { html: icon('plus') }), 'إضافة'),
        h('button', { class: 'btn b', onclick: () => ActionHistory.perform('توليد باركود', tab, async () => { const c = await genBarcode(); f.barcodes.push(c); drawBarcodes(); toast(`باركود مولّد: ${c}`, 'b'); openBarcodePrint({ ...f, brandName: (nameInp.value || f.brandName || '').trim() }, c); }) }, h('span', { html: icon('barcode') }), 'توليد وطباعة')),
      bcList));
  bcSec.classList.add('product-barcode-section');

  cells.append(
    h('div', { class: 'product-col product-col-main' }, idSec, packSec, bcSec),
    h('div', { class: 'product-col product-col-side' }, stockSec));

  page.append(toolbar, cells);

  async function saveIt() {
    return ActionHistory.perform(existing ? 'حفظ تعديل مادة' : 'إضافة مادة', tab, () => saveItRaw());
  }
  async function saveItRaw() {
    const name = nameInp.value.trim();
    if (!name) return toast('أدخل اسم البراند', 'r');
        f.company = compInp.value.trim();

    f.country = countryInp.value.trim();
    /* ★ حفظ/توحيد الشركة: مقارنة غير حسّاسة لحالة الأحرف والمسافات — فلا يتكرر الاسم ولا يضيع */
    {
      const nm = f.company.trim();
      const ex = companies.find(c => c.name.trim().toLowerCase() === nm.toLowerCase());
      if (ex) {
        if (nm !== ex.name) ex.name = nm;
        if (f.country && ex.country !== f.country) ex.country = f.country;
      } else {
        companies.push({ name: nm, country: f.country || '' });
      }
      await save('settings', state.settings);
      drawCountryList();
    }
    if (!f.barcodes.length) f.barcodes.push(await genBarcode());
    if (!moneyInputValue(buyInp)) return toast('أدخل سعر الشراء', 'r');
        if (f.company) {
      const nm = f.company.trim();
      const ex = companies.find(c => c.name.trim().toLowerCase() === nm.toLowerCase());
      if (ex) {
        if (nm !== ex.name) ex.name = nm;
        if (f.country && ex.country !== f.country) ex.country = f.country;
      } else {
        companies.push({ name: nm, country: f.country || '' });
      }
      await save('settings', state.settings);
      drawCountryList();
    }
    if (!moneyInputValue(sellInp)) return toast('أدخل سعر البيع', 'r');
    f.brandName = name; f.scientificName = sciInp.value.trim();
    f.form = formSel.value === '__add' ? f.form : formSel.value;
    if (combo) {
      f.dose = comboParts.map(p => p.num ? `${p.num}${p.unit}` : '').filter(Boolean).join('+');
      f.combo = true;
    } else if (isLiquidForm(f.form)) {
      const mg = doseMg.value.replace(/[^\d.]/g, ''), ml = doseMl.value.replace(/[^\d.]/g, '');
      f.dose = (mg && ml) ? `${mg}${doseUnit.value}/${ml}${doseVolUnit.value}` : mg ? `${mg}${doseUnit.value}` : ml ? `${ml}${doseVolUnit.value}` : '';
      delete f.combo;
    } else {
      const n = doseInp.value.replace(/[^\d.]/g, '');
      f.dose = n ? `${n}${doseUnit.value}` : '';
      delete f.combo;
    }
    f.expiry = expiryInp.value;
    f.purchasePriceTop = moneyInputValue(buyInp);
    /* ★ كل مربع بيع يُقرأ في مكانه: الأساس سعر الصغرى، والتخزين الحرّ يكون عند إطفاء المزامنة فقط */
    {
      const sp = salePrices();
      sellInps.forEach((el, i) => { if (el) sp[i] = moneyInputValue(el) || sp[i]; });
      f.salePriceBase = +sp[f.units.length - 1] || 0;
      if (priceSync) delete f.salePrices; else f.salePrices = sp.slice();
      f.priceSync = priceSync;
    }
    f.units = f.units.filter(u => u.name.trim());
    if (existing) {
      const idx = +stockUnit.value || 0;
      const factor = unitF(idx) || 1;
      f.stockLog = Array.isArray(f.stockLog) ? f.stockLog : [];
            if (existing.brandName !== name) f.stockLog.push({ ts: Date.now(), kind: 'rename', delta: 0,
        note: `${existing.brandName} ← ${name}`, empId: me().id, empName: me().name });
      if (stockInp.value !== '') {
        /* ★ «العدد» يضبط المخزون مباشرةً (لا يضيف فوقه) ويُسجّل الفرق فقط */
        const target = Math.round(num(stockInp.value) * factor * 100) / 100;
        const delta  = Math.round((target - (existing.stockBase || 0)) * 100) / 100;
        if (delta !== 0) f.stockLog.push({ ts: Date.now(), kind: 'adjust', delta,
          note: `تعديل العدد إلى ${num(stockInp.value)} ${f.units[idx] ? f.units[idx].name : ''}`,
          empId: me().id, empName: me().name });
        f.stockBase = target;
      } else {
        f.stockBase = existing.stockBase || 0;
      }
      f.id = existing.id; f.createdAt = existing.createdAt;
    } else {
      f.id = uid(); f.createdAt = Date.now();
      const idx = +stockUnit.value || 0;
      f.stockBase = num(stockInp.value) * unitF(idx);
      f.stockLog = f.stockBase
        ? [{ ts: Date.now(), kind: 'opening', delta: f.stockBase, note: 'جرد افتتاحي', empId: me().id, empName: me().name }]
        : [];
    }
    if (!existing || existing.stockBase !== f.stockBase || existing.purchasePriceTop !== f.purchasePriceTop
      || JSON.stringify(existing.units) !== JSON.stringify(f.units))
      f.purchaseValueBase = Math.max(0, +f.stockBase || 0) * (+f.purchasePriceTop || 0) / (baseFactor(f) || 1);
    if (existing && (f.batches || []).length && typeof wxApplyBatches === 'function' && typeof wxSettle === 'function') {
      if (f.batches.length === 1) f.batches[0].expiry = expiryInp.value;
      if (!wxApplyBatches(f, wxSettle(f, f.stockBase))) return toast('تعذّر موازنة دفعات الإكسباير مع المخزون', 'r');
      f.expiry = f.batches[0]?.expiry || '';
    }
    await save('products', f);
    syncProductEverywhere(f);
    toast(existing ? 'تم حفظ التعديلات' : `تمت إضافة «${f.brandName}»`);
    if (P.returnTab) {
      const rt = tabs.find(t => t.id === P.returnTab);
      if (rt && (rt.type === 'purchase' || rt.type === 'pos' || rt.type === 'stocktake')) {
        if (!P.editOnly && rt.type === 'purchase') addPurchaseItem(rt, f, 1);
        await closeTab(tab.id); return;
      }
    }
    if (P.onSavedGo) { closeTab(tab.id); openTab(P.onSavedGo); renderSideNav(); return; }
    if (existing) closeTab(tab.id); else { tab.state.form = null; renderTabContent(tab); }
    renderSideNav();
  }
  sciInp.addEventListener('input', syncComboFromName);
  [nameInp, sciInp, compInp, countryInp, doseInp, doseMg, doseMl, stockInp].forEach(el => el.addEventListener('input', drawSummary));
  formSel.addEventListener('change', drawSummary);
  doseUnit.addEventListener('change', drawSummary);
  doseVolUnit.addEventListener('change', drawSummary);
  stockInp.addEventListener('input', drawBatches);
  stockUnit.addEventListener('change', () => { drawSummary(); drawBatches(); });
  tab.el.append(page);
  drawPack(); drawStockUnit(); prefillStock(); drawBarcodes(); drawBatches(); drawPricePreview(); drawSummary(); markCombo();
  tab.state.runSave = saveIt;
  setTimeout(() => nameInp.focus(), 80);
}

/* ───────────────────────── 15) قائمة الشراء ───────────────────────── */
function renderPurchase(tab) {
  const st = tab.state;
  st.items = st.items || [];  // [{productId,name,unitIdx,qty,buyPrice,expiry}]
  st.discount = st.discount || 0;
  const page = h('div', { class: 'pos-layout' });
  const center = h('div', { class: 'pos-center' });

  /* رأس القائمة: المذخر + رقم القائمة */
  const supSel = h('select', {}, h('option', { value: '' }, '— اختر المذخر —'),
    state.suppliers.filter(s => !s.deleted).map(s => h('option', { value: s.id, selected: st.supplierId === s.id }, s.name)));
  supSel.addEventListener('change', () => { st.supplierId = supSel.value || null; drawBalances(); });
  const listNum = h('input', { value: st.listNum || (state.purchases.length + 1), type: 'number', min: 1, style: { width: '110px' } });
  listNum.addEventListener('change', () => st.listNum = num(listNum.value));
  center.append(h('div', { class: 'filter-bar' },
    h('div', { class: 'f-group' }, h('label', {}, 'اسم المذخر'), supSel,
            h('button', { class: 'icon-btn edit', title: 'إضافة مذخر', html: icon('plus'), onclick: () => openAddSupplierModal(() => renderTabContent(tab)) })),
    h('div', { class: 'f-group' }, h('label', {}, 'رقم القائمة'), listNum),
    h('div', { class: 'f-group' }, h('label', {}, 'تاريخ ووقت القائمة عند المذخر'),
      purchaseInvoiceField(() => st.invoiceTs, (ts, known) => { st.invoiceTs = ts; st.invoiceTimeKnown = known; })),
    h('div', { class: 'spacer' }),
    h('button', { class: 'mini-btn blue', style: { flex: 'none', padding: '8px 16px' }, onclick: () => openTab('scanner', { returnTab: tab.id }) },
      h('span', { html: icon('camera') }), 'قراءة فاتورة ورقية بالصورة')));

  /* محرك البحث / الباركود */
  const sInput = h('input', { placeholder: 'أدخل باركود الصنف أو ابحث بالاسم…', autocomplete: 'off' });
  const sugBox = h('div', { class: 'suggestions' });
  const entry = trackScanSpeed(sInput);   // ★ يفرّق رمز الماسح عن الاسم المكتوب يدوياً
  setupTransactionShortcuts(tab, sInput, {
    items: st.items, kind: 'purchase', sugBox,
    render: () => st.renderItems(), renderTotals: () => st.drawTotals()
  });
  let sugItems = [], selIdx = -1;
  bindProductSearch(sInput, () => {
    const q = sInput.value;
    sugItems = searchProducts(q); selIdx = -1;
    sugBox.innerHTML = '';
    if (!q.trim()) { sugBox.classList.remove('show'); return; }
    if (!sugItems.length) sugBox.append(h('div', { class: 'sug-empty' }, 'غير موجود — اضغط Enter لإضافته كصنف جديد'));    else sugItems.forEach((p, i) => sugBox.append(h('div', { class: 'sug-item' + (i === selIdx ? ' sel' : ''), onclick: () => pick(p) },
      h('span', { class: 'sug-ic', html: icon('pill') }),
      h('div', { class: 'sug-name' }, p.brandName, coTag(p), h('small', {}, `${p.form || ''} ${p.dose || ''}`)),
      h('span', { class: 'sug-price' }, `شراء ${fmt(costPerUnit(p, 0))} / ${bigUnitName(p)}`))));
    sugBox.classList.add('show');
  });
  sInput.addEventListener('keydown', async e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!sugItems.length) return;
      selIdx = e.key === 'ArrowDown' ? Math.min(selIdx + 1, sugItems.length - 1) : Math.max(selIdx - 1, 0);
      $$('.sug-item', sugBox).forEach((el, i) => el.classList.toggle('sel', i === selIdx));
      return;
    }
    if (e.key === 'Escape') { sugBox.classList.remove('show'); return; }
    if (e.key !== 'Enter') return;
    const q = sInput.value.trim();
    if (!q) return;
    const exact = state.products.find(p => !p.deleted && (p.barcodes || []).some(b => b === q));
    if (exact) pick(exact);
    else if (selIdx >= 0 && sugItems[selIdx]) pick(sugItems[selIdx]);
    else if (sugItems.length === 1) pick(sugItems[0]);
    else if (sugItems.length > 1) toast('اختر الصنف بالأسهم أو من القائمة', 'b');
    else {
      sugBox.classList.remove('show');
      /* ★ النظام يقرّر بنفسه: باركود من الماسح ← يُملأ في خانة الباركود،
         اسم مكتوب باليد (حروف، أو وصول أبطأ من سرعة الماسح) ← يُملأ في خانة الاسم التجاري. */
      const scanned = entry.scanned(q.length);
      const yes = await confirmBox(scanned
        ? `لا يوجد صنف بالباركود «${q}». هل تريد إدخاله؟`
        : `لا يوجد صنف بالاسم «${q}». هل تريد إدخاله كصنف جديد؟`,
        { okLabel: 'نعم، إدخاله', icon: 'plus' });
      if (yes) openTab('product', scanned
        ? { barcode: q, returnTab: tab.id, supplierId: st.supplierId }
        : { prefillName: q, returnTab: tab.id, supplierId: st.supplierId });
    }
  });
  function pick(p) {
    addPurchaseItem(tab, p, 1);
    entry.reset();
    sInput.value = ''; sugBox.classList.remove('show'); sInput.focus();
  }
  center.append(h('div', { class: 'search-engine' },
    h('div', { class: 'search-box' }, h('span', { html: icon('barcode') }), sInput,
      h('span', { class: 'search-hint' }, 'باركود ← إدخال مباشر')), sugBox));

  /* جدول الأصناف */
  const cartWrap = h('div', { class: 'cart-wrap cart-grid-wrap' });
  st.renderItems = () => {
    dsKeepView(cartWrap);
    cartWrap.innerHTML = '';
    if (!st.items.length) {
      cartWrap.append(h('div', { class: 'cart-empty' }, h('span', { html: icon('purchase') }), h('p', {}, 'أدخل باركود الأصناف لبناء قائمة الشراء')));
      return;
    }
    const tbody = h('tbody');
    st.items.forEach((it, i) => {
      const p = findProd(it.productId);
      const totalTd = h('td', { class: 'td-num td-total' }, fmt(it.buyPrice * it.qty));
      const live = () => { totalTd.textContent = fmt(it.buyPrice * it.qty); drawTotals(); };
      const saleBadge = it.saleOverride != null
        ? h('small', { class: 'scanner-sale-badge' }, `بيع من الماسح: ${fmt(it.saleOverride)} — يُطبّق عند الحفظ`) : '';
      const productBadge = it.productPatch
        ? h('small', { class: 'scanner-sale-badge product' }, 'بيانات صنف من الماسح — تُطبّق عند الحفظ') : '';
      const rm = h('button', { class: 'icon-btn del', title: 'إزالة من القائمة', html: icon('close'),
        onclick: () => { st.items.splice(i, 1); st.renderItems(); drawTotals(); } });
      tbody.append(h('tr', { dataset: { cartKey: `${it.productId}|${it.unitIdx}`, cartIndex: i } },
        h('td', { class: 'td-seq' }, i + 1),
        h('td', { class: 'td-name' }, it.name, h('small', {}, p ? `${p.form || ''} ${p.dose || ''}` : ''), saleBadge, productBadge),
        h('td', { class: 'td-unit' }, p ? (() => {
          const units = it.productPatch && it.productPatch.units ? it.productPatch.units : p.units;
          const rp = units === p.units ? p : { ...p, units };
          const sel = h('select', { class: 'qp-unit', 'aria-label': 'التعبئة' }, units.map((u, ui) => h('option', { value: ui, selected: ui === it.unitIdx }, u.name)));
          sel.addEventListener('change', () => { it.unitIdx = +sel.value; it.buyPrice = Math.round(costPerUnit(rp, it.unitIdx) * 100) / 100; sel.blur(); st.renderItems(); drawTotals(); sInput.focus(); });
          return h('div', { class: 'unit-box' }, sel);
        })() : it.unitName || ''),
        h('td', { class: 'td-qty' }, (() => {
          const q = h('input', { class: 'qp-num', type: 'number', value: it.qty, min: 1, 'aria-label': 'العدد' });
          const apply = () => { it.qty = Math.max(1, num(q.value) || 1); live(); };
          q.addEventListener('input', apply); q.addEventListener('change', apply);
          return q;
        })()),
        h('td', { class: 'td-sale' }, (() => {
          const pr = moneyInput({ value: it.buyPrice, min: 0, class: 'price-inp', 'aria-label': 'سعر الشراء' });
          const apply = () => { it.buyPrice = num(pr.value); live(); };
          pr.addEventListener('input', apply);
          pr.addEventListener('change', () => { apply(); if (p) warnPriceJump(p, it.unitIdx, it.buyPrice); });
          return pr;
        })()),
        h('td', {}, (() => {
          const ex = h('input', { type: 'month', class: 'cart-expiry-input', 'aria-label': 'الإكسباير', value: it.expiry || (p ? p.expiry : '') || '' });
          ex.addEventListener('change', () => it.expiry = ex.value);
          return ex;
        })()),
        totalTd,
        h('td', {}, p ? productActions(p, tab, rm) : h('div', { class: 'row-act' }, rm)),
      ));
    });
    cartWrap.append(h('div', { class: 'tbl-scroll' },
      h('table', { class: 'tbl cart-tbl cart-grid cart-buy' },
        h('thead', {},
          h('tr', {},
            h('th', {}, 'ت'),
            h('th', {}, 'المنتج'),
            h('th', {}, 'الوحدة'),
            h('th', {}, 'العدد'),
            h('th', {}, 'سعر الشراء'),
            h('th', {}, 'الإكسباير'),
            h('th', {}, 'المجموع'),
            h('th', {}, 'إجراء'))),
        tbody)));
  };

  /* التذييل */
  const totalEl = h('div', { class: 'tval' }, h('span', {}, '0'), ' ', h('small', {}, cur()));
  const prevBalEl = h('div', { class: 'tval' }, h('span', {}, '0'), ' ', h('small', {}, cur()));
  const grandBalEl = h('div', { class: 'tval' }, h('span', {}, '0'), ' ', h('small', {}, cur()));
  const prevBalCard = h('div', { class: 'total-card', hidden: true }, h('label', {}, 'الرصيد السابق للمذخر'), prevBalEl);
  const grandBalCard = h('div', { class: 'total-card grand red-grand', hidden: true }, h('label', {}, 'الرصيد الكلي (السابق + القائمة)'), grandBalEl);
  const discInp = moneyInput({ min: 0, placeholder: '0', value: st.discount || '' });
  discInp.addEventListener('input', () => { st.discount = num(discInp.value); drawTotals(); });
  st.drawTotals = drawTotals;
  function listNet() { return Math.max(0, st.items.reduce((s, it) => s + it.buyPrice * it.qty, 0) - st.discount); }
  function drawBalances() {
    const sup = st.supplierId ? findSup(st.supplierId) : null;
    if (st.drawReconciliation) st.drawReconciliation();
    if (!sup) { prevBalCard.hidden = true; grandBalCard.hidden = true; return; }
    prevBalCard.hidden = false; grandBalCard.hidden = false;
    animNum(prevBalEl.firstChild, sup.debt || 0);
    animNum(grandBalEl.firstChild, (sup.debt || 0) + listNet());
  }
  function drawTotals() {
    animNum(totalEl.firstChild, listNet());
    drawBalances();
  }
  const footer = h('div', { class: 'pos-footer' },
    h('div', { class: 'totals-row' },
      h('div', { class: 'total-card' }, h('label', {}, 'خصم القائمة'), h('div', { class: 'discount-wrap' }, discInp)),
      prevBalCard,
      h('div', { class: 'total-card grand' }, h('label', {}, 'إجمالي قائمة الشراء'), totalEl),
      grandBalCard),
    h('div', { class: 'pay-row' },
      h('button', { class: 'pay-btn cash', onclick: () => { st.reconcilePay = 'cash'; savePurchaseModal(tab); } }, h('span', { html: icon('check') }), 'حفظ قائمة الشراء ', h('kbd', {}, 'Ctrl+S'))));

  center.append(cartWrap);
  /* الجانب: تقرير المطابقة يأخذ العمود كله */
  const side = h('div', { class: 'pos-side' });
  const reconHost = h('div', { class: 'recon-host', style: { flex: '1 1 auto', minHeight: 0, maxHeight: 'none', overflow: 'auto' } });
  side.append(reconHost);
  renderReconciliationPanel(tab, reconHost);
  page.append(h('div', { style: { flex: 1, display: 'flex', minHeight: 0 } }, center, side), footer);
  tab.el.append(page);
  st.renderItems(); drawTotals();
  setTimeout(() => sInput.focus(), 60);
}
const parsePrice = v => {
  const n = parseFloat(String(v == null ? '' : v)
    .replace(/[\u0660-\u0669]/g, d => d.charCodeAt(0) - 0x0660).replace(/\u066B/g, '.').replace(/[\u066C,\s]/g, ''));
  return isFinite(n) && n > 0 ? n : 0;
};
function cleanScannerProductPatch(patch) {
  if (!patch || typeof patch !== 'object') return null;
  const out = {};
  if (Array.isArray(patch.units) && patch.units.length) out.units = patch.units.slice(0, 3).map(u => ({
    name: String(u.name || 'قطعة').trim() || 'قطعة', perNext: Math.max(1, num(u.perNext) || 1)
  }));
  if (Array.isArray(patch.barcodes)) out.barcodes = [...new Set(patch.barcodes.map(b => String(b || '').trim()).filter(Boolean))];
  return Object.keys(out).length ? out : null;
}
function mergeScannerProductPatch(a, b) {
  a = cleanScannerProductPatch(a); b = cleanScannerProductPatch(b);
  if (!a) return b; if (!b) return a;
  return {
    ...a, ...b,
    units: b.units || a.units,
    barcodes: [...new Set([...(a.barcodes || []), ...(b.barcodes || [])])]
  };
}
function addPurchaseItem(tab, p, qty = 1, opts = {}) {
  const st = tab.state;
  st.items = st.items || [];
  qty = num(qty) > 0 ? num(qty) : 1;
  const price = parsePrice(opts.price);
  const saleOverride = opts.saleOverride == null ? null : Math.max(0, num(opts.saleOverride));
  const productPatch = cleanScannerProductPatch(opts.productPatch);
  const rp = productPatch && productPatch.units ? { ...p, units: productPatch.units } : p;
  /* ★ وحدة الشراء اختيارية (الماسح يحدّدها من تفاصيل السطر): بلا هذا يُفرض الكبرى فتُضرب تكلفة القطع في العلبة */
  const ui = Math.max(0, Math.min((rp.units || []).length - 1, +opts.unitIdx || 0));
  const ex = st.items.find(it => it.productId === p.id && it.unitIdx === ui);
  if (ex) {
    /* ★ متوسط مرجّح داخل نفس القائمة: لكل عددٍ وزنُه — السعر القديم لا يُمحى بكتابة جديدة */
    const q1 = Math.max(0, num(ex.qty) || 0), p1 = Math.max(0, num(ex.buyPrice) || 0);
    ex.qty = q1 + qty; st.lastAdded = ex;
    if (price > 0) {
      ex.buyPrice = p1 > 0 ? Math.round((p1 * q1 + price * qty) / Math.max(1e-6, q1 + qty) * 100) / 100 : price;
      warnPriceJump(p, ex.unitIdx, price);
    }
    if (opts.expiry) ex.expiry = opts.expiry;
    if (saleOverride != null) ex.saleOverride = saleOverride;
    if (productPatch) ex.productPatch = mergeScannerProductPatch(ex.productPatch, productPatch);
    if (opts.scanEvidence && !ex.scanEvidence) ex.scanEvidence = opts.scanEvidence;
  }
  else {
    const line = { productId: p.id, name: p.brandName, unitIdx: ui, qty,
      buyPrice: price || costPerUnit(rp, ui) || 0,
      expiry: opts.expiry || p.expiry || '', saleOverride, productPatch,
      scanEvidence: opts.scanEvidence || null };
    st.items.push(line); st.lastAdded = line;
    if (price > 0) warnPriceJump(p, ui, price);
  }
  if (st.renderItems) st.renderItems();
  if (st.drawTotals) st.drawTotals();
  /* ★ تنبيه صريح فوري: الإكسباير الداخل أقرب من الموجود حالياً بالمخزن */
  if (typeof BatchFlow !== 'undefined' && BatchFlow && (+p.stockBase || 0) > 0) {
    const exIn = BatchFlow.norm(opts.expiry || p.expiry || '');
    const near = exIn ? BatchFlow.nearest(p) : null;
    if (exIn && near && near.expiry && exIn < near.expiry)
      toast(`تنبيه إكسباير: «${p.brandName}» دخل بتاريخ ${exIn} وهو أقرب من الموجود بالمخزن (${near.expiry}) — سيُضاف كدفعة مستقلة ويُصرف أولاً`, 'r');
  }
  if (!opts.silent) toast(`أُضيف «${p.brandName}» للقائمة`, 'b');
}
async function savePurchaseModal(tab) {
  const st = tab.state;
  if (!st.items || !st.items.length) return toast('القائمة فارغة', 'r');
  if (!st.supplierId) return toast('اختر المذخر أولاً', 'r');
  const sup = findSup(st.supplierId);
  const total = st.items.reduce((s, it) => s + it.buyPrice * it.qty, 0);
  const discPctInp = h('input', { type: 'number', min: 0, max: 100, value: total ? Math.round(st.discount / total * 1000) / 10 : 0, style: { width: '90px' } });
  const m = openModal({
    title: 'طريقة تسديد قائمة الشراء', icon: 'cash',
    body: h('div', {},
      h('div', { class: 'sum-card n', style: { marginBottom: '14px' } }, h('label', {}, `إجمالي القائمة للمذخر «${sup.name}»`), h('b', {}, animSpan(total, ' ' + cur()))),
      h('div', { class: 'f-field' }, h('label', {}, 'خصم المذخر (نسبة %)'), h('div', { class: 'input-group' }, discPctInp,
        h('span', { style: { alignSelf: 'center', fontWeight: 900 } }, `% ≈ ${fmt(total * num(discPctInp.value) / 100)} ${cur()}`)))),
    actions: [
      { label: 'إلغاء', cls: 'n', onClick: c => c() },
      { label: 'آجل (دين متراكم)', cls: 'r', icon: 'clock', big: true, onClick: c => { st.reconcilePay = 'credit'; c(); finalizePurchase(tab, 'credit', total * num(discPctInp.value) / 100); } },
      { label: 'كاش مباشر', cls: 'g', icon: 'cash', big: true, onClick: c => { st.reconcilePay = 'cash'; c(); finalizePurchase(tab, 'cash', total * num(discPctInp.value) / 100); } },
    ],
  });
}
async function finalizePurchase(tab, pay, discount) {
  return ActionHistory.perform('حفظ قائمة شراء', tab, async () => {
  const st = tab.state;
  const sup = findSup(st.supplierId);
  const acc = me();
  const ts = Date.now();
  const patches = new Map();
  st.items.forEach(it => {
    const patch = cleanScannerProductPatch(it.productPatch);
    if (patch) patches.set(it.productId, mergeScannerProductPatch(patches.get(it.productId), patch));
  });
  const items = st.items.map(it => {
    const { productPatch, ...line } = it;
    const p = findProd(it.productId);
    const patch = patches.get(it.productId);
    const units = patch && patch.units ? patch.units : (p ? p.units : []);
    const rp = p ? { ...p, units } : null;
    const ui = Math.max(0, Math.min(Math.max(0, units.length - 1), +it.unitIdx || 0));
    const qtyBase = rp ? it.qty * unitFactor(rp, ui) : it.qty;
    const costBase = rp ? (+it.buyPrice || 0) / (unitFactor(rp, ui) || 1) : 0;
    return { ...line, unitIdx: ui, unitName: units[ui] ? units[ui].name : '', qtyBase,
      costBase: Math.round(costBase * 10000) / 10000, total: it.buyPrice * it.qty };
  });
  const total = Math.max(0, items.reduce((s, it) => s + it.total, 0) - discount);
  if (pay === 'credit') sup.debt = (sup.debt || 0) + total;
  sup.lastPurchase = { amount: total, ts };
  const pu = {
    id: uid(), type: 'purchase', version: 1, versions: [], papers: [],
    supplierId: sup.id, supplierName: sup.name, listNum: st.listNum || (state.purchases.length + 1),
    items, discount, total, pay, debtAfter: sup.debt || 0,
    previousDebt: AccountReconciliation.num(st.previousDebt), currentDebt: AccountReconciliation.num(st.currentDebt),
    previousDebtRaw: String(st.previousDebtRaw || ''), currentDebtRaw: String(st.currentDebtRaw || ''), debtEvidence: String(st.debtEvidence || ''),
    debtEvidenceRef: reconciliationEvidence(st), reconciliationDecisions: Array.isArray(st.reconciliationDecisions) ? JSON.parse(JSON.stringify(st.reconciliationDecisions)) : [],
    reconciliationIgnore: st.reconciliationIgnore ? JSON.parse(JSON.stringify(st.reconciliationIgnore)) : null,
    reconciliation: null,
    employeeId: acc.id, employeeName: acc.name,
    ts, date: dateStr(ts), time: timeStr(ts), deviceId: DEVICE_ID,
    ...InvoiceDateTime.fields(st.invoiceTs, st.invoiceTimeKnown !== false),
  };
  if (AccountReconciliation.num(st.previousDebt) !== null)
    pu.reconciliation = AccountReconciliation.analyze({ supplier: sup, invoice: pu, purchases: state.purchases, payments: state.payments, products: state.products, currency: cur(), ignore: st.reconciliationIgnore || null });
  await save('purchases', pu);
  await save('suppliers', sup);
  const stockBefore = captureProductStock(items);
  const batchAlerts = [];
  let batchTouched = false;
  for (const it of items) {  // ★ زيادة العدد + متوسط التكلفة المرجَّح — وبيانات الماسح المؤقتة تُطبَّق هنا فقط
    const p = findProd(it.productId);
    if (!p) continue;
    const patch = patches.get(it.productId);
    if (patch && patch.units) p.units = patch.units.map(u => ({ ...u }));
    if (patch && patch.barcodes) p.barcodes = [...patch.barcodes];
    const bf = baseFactor(p) || 1;
    const oldBase = Math.max(0, +p.stockBase || 0), oldTop = +p.purchasePriceTop || 0;
    const oldValue = ensurePurchaseValueBase(p);
    const inBase = Math.max(0, +it.qtyBase || 0);
    const inTop = it.buyPrice > 0 ? Math.round(it.buyPrice * bf / (unitFactor(p, it.unitIdx) || bf) * 100) / 100 : 0;
    const inCostBase = +it.costBase > 0 ? +it.costBase : oldTop / bf;
    const nextBase = oldBase + inBase;
    p.stockBase = Math.round(nextBase * 100) / 100;
    p.purchaseValueBase = oldValue + inBase * inCostBase;
    if (inTop > 0) p.purchasePriceTop = nextBase > 0
      ? Math.round(p.purchaseValueBase / nextBase * bf * 100) / 100
      : inTop;
    /* ★ الدفعات: نفس الإكسباير يندمج بالدفعة الحالية، والمختلف يدخل بدفعة جديدة —
       العدد الكلي يزيد بشكل صحيح، ويُسجَّل معرّف الدفعة على سطر القائمة للربط بالإرجاع. */
    if (inBase > 0 && typeof BatchFlow !== 'undefined' && BatchFlow) {
      const res = BatchFlow.addIn(p, inBase, it.expiry);
      if (res) {
        batchTouched = true;
        it.batchId = res.batchId || '';
        const msg = BatchFlow.warnText(res, p.brandName);
        if (msg) batchAlerts.push({
          name: p.brandName, msg, critical: !!(res.nearer || res.expired),
          detail: `دخول ${fmt(inBase)} ${smallUnitName(p)} — رصيد الدفعة صار ${fmt(BatchFlow.qtyOf(p, res.batchId))} ${smallUnitName(p)} من ${res.batches} دفعة`,
        });
      } else if (it.expiry) p.expiry = it.expiry;
    } else if (it.expiry) p.expiry = it.expiry;
    if (it.saleOverride != null) p.salePriceBase = Math.max(0, num(it.saleOverride));
    await save('products', p);
  }
  if (batchTouched) await save('purchases', pu);
  await notifyStocktakeChange({ store: 'purchases', id: pu.id, type: 'purchase', operation: 'create', version: pu.version, ts: pu.ts, listNum: pu.listNum, party: pu.supplierName }, stockBefore);
  /* ★ النسخة الورقية: صورة القائمة المصوَّرة تُلصق بالنسخة الإلكترونية وتُرفع للسحابة */
  for (const [index, pp] of (Array.isArray(st.papers) ? st.papers : []).entries()) {
    const doc = await Paper.attach(pu, pp.dataUrl, 'scanner');
    if (doc) {
      pu.papers.push(doc.id);
      if (pu.debtEvidenceRef && Array.isArray(pu.debtEvidenceRef.images)) {
        const image = pu.debtEvidenceRef.images.find(item => item.page === index + 1);
        if (image) image.paperId = doc.id;
      }
    }
  }
  if (pu.papers.length) await save('purchases', pu);
  /* ★ بونصات الورقة: أُضيفت بقرار المستخدم لحظة الاستيراد — تُنشأ الآن بعد أن صار للقائمة رقم ومعرّف */
  if (Array.isArray(st.bonusLots) && st.bonusLots.length) await Bonus.createFromPurchase(pu, st.bonusLots);
  st.items = []; st.discount = 0; st.listNum = null; st.supplierId = null; st.papers = []; st.bonusLots = [];
  st.invoiceTs = null; st.invoiceTimeKnown = false;
  st.previousDebt = null; st.currentDebt = null; st.previousDebtRaw = ''; st.currentDebtRaw = '';
  st.debtEvidence = ''; st.debtCaptured = false; st.debtEvidenceRef = null; st.debtManual = false;
  st.reconciliation = null; st.reconciliationDecisions = []; st.reconcilePay = null;
  renderTabContent(tab);
  renderSideNav();
  toast(`حُفظت قائمة الشراء — ${fmt(total)} ${cur()} ${pay === 'credit' ? '(دين متراكم)' : '(كاش)'}`);
  if (batchAlerts.length && typeof BatchFlow !== 'undefined' && BatchFlow) BatchFlow.alertModal(batchAlerts);
  });
}

/* ───────────────────────── 16) تقرير المبيعات ───────────────────────── */
function renderSalesReport(tab) {
  const st = tab.state;
  st.f = st.f || { customer: '', employee: me() ? me().id : '', from: dateStr(), to: dateStr(), type: '', sortKey: 'ts', sortDir: 1 };
  const page = h('div', { class: 'page' });

  const bodyBox = h('div', { class: 'page-body' });
  const footBox = h('div', { class: 'page-footer' });

  const applied = h('span', { class: 'badge amber', style: { flex: 'none' } }, 'الفلاتر غير مطبَّقة');
  const pp = () => { applied.className = 'badge amber'; applied.textContent = 'الفلاتر غير مطبَّقة — اضغط «بحث / تحديث»'; };

  /* الفلاتر — لا تُنفَّذ إلا بضغط «بحث / تحديث» */
  const custSel = h('select', {}, h('option', { value: '' }, 'الكل'),
    state.customers.map(c => h('option', { value: c.id, selected: st.f.customer === c.id }, c.name)));
  custSel.addEventListener('change', () => { st.f.customer = custSel.value; pp(); });
  const empSel = h('select', {}, h('option', { value: '' }, 'الكل'),
    state.accounts.filter(a => !a.deleted).map(a => h('option', { value: a.id, selected: st.f.employee === a.id }, a.name)));
  empSel.addEventListener('change', () => { st.f.employee = empSel.value; pp(); });
  const fromI = h('input', { type: 'date', value: st.f.from });
  const toI = h('input', { type: 'date', value: st.f.to });
  fromI.addEventListener('change', () => { st.f.from = fromI.value; pp(); });
  toI.addEventListener('change', () => { st.f.to = toI.value; pp(); });
  const typeSel = h('select', {}, h('option', { value: '' }, 'الكل'), h('option', { value: 'sale' }, 'بيع'), h('option', { value: 'return' }, 'استرجاع بيع'));
  typeSel.value = st.f.type;
  typeSel.addEventListener('change', () => { st.f.type = typeSel.value; pp(); });

  const searchBtn = h('button', { class: 'btn g', style: { flex: 'none' }, onclick: () => draw() },
    h('span', { html: icon('search') }), 'بحث / تحديث');
  const detailBtn = h('button', { class: 'mini-btn blue', style: { flex: 'none' }, onclick: () => {
    st.detail = !st.detail;
    detailBtn.textContent = st.detail ? 'رجوع إلى القوائم' : 'مفصل';
    draw();
  } });
  detailBtn.textContent = st.detail ? 'رجوع إلى القوائم' : 'مفصل';
  const quick = (label, from, to) => h('button', { class: 'mini-btn blue', style: { flex: 'none' },
    onclick: () => { st.f.from = from; st.f.to = to; fromI.value = from; toI.value = to; draw(); } }, label);

  page.append(h('div', { class: 'page-head' },
    h('div', { class: 'page-title' }, h('span', { html: icon('report') }), 'تقرير المبيعات'),
    h('div', { class: 'spacer' }),
    applied, searchBtn, detailBtn,
    quick('اليوم', dateStr(), dateStr()),
    quick('آخر 30 يوم', dateStr(Date.now() - 30 * 864e5), dateStr()),
        h('button', { class: 'mini-btn blue', style: { flex: 'none' }, onclick: () => { [st.f.from, st.f.to] = monthRange(); fromI.value = st.f.from; toI.value = st.f.to; draw(); } }, 'الشهر الحالي'),
    h('button', { class: 'mini-btn blue', style: { flex: 'none' }, onclick: () => {
      st.f = { customer: '', employee: '', from: '', to: '', type: '', sortKey: 'ts', sortDir: 1 };
      custSel.value = ''; empSel.value = ''; fromI.value = ''; toI.value = ''; typeSel.value = '';
      draw();
    } }, 'الكل من البداية')));
  page.append(h('div', { class: 'filter-bar' },
    h('div', { class: 'f-group' }, h('label', {}, 'الزبون'), custSel),
    h('div', { class: 'f-group' }, h('label', {}, 'الموظف'), empSel),
    h('div', { class: 'f-group' }, h('label', {}, 'من'), fromI, h('label', {}, 'إلى'), toI),
    h('div', { class: 'f-group' }, h('label', {}, 'نوع العملية'), typeSel)));
  page.append(bodyBox, footBox);

  const COLS = [
    ['type', 'نوع العملية'], ['employeeName', 'الموظف'], ['customerName', 'الزبون'],
    ['date', 'التاريخ'], ['time', 'الوقت'], ['pay', 'نوع الدفع'], ['cost', 'التكلفة'],
    ['subtotal', 'البيع'], ['profit', 'الربح'], ['discount', 'الخصم'], ['net', 'صافي البيع'], [null, 'تعديل'],
  ];

  /* ★★ الإصلاح الجذري: كان يقرأ state.purchases ويصفّي بمفتاح مورد. الآن يقرأ state.sales فعلاً. */
  function filtered() {
    return state.sales.filter(s =>
      (!st.f.customer || s.customerId === st.f.customer) &&
      (!st.f.employee || s.employeeId === st.f.employee) &&
      (!st.f.from || s.date >= st.f.from) && (!st.f.to || s.date <= st.f.to) &&
      (!st.f.type || s.type === st.f.type)
    ).sort((a, b) => {
      const k = st.f.sortKey; const va = a[k], vb = b[k];
      if (typeof va === 'string' || typeof vb === 'string')
        return String(va || '').localeCompare(String(vb || ''), 'ar') * st.f.sortDir;
      return ((va || 0) - (vb || 0)) * st.f.sortDir;
    });
  }

  function draw() {
    const rows = filtered();
    bodyBox.innerHTML = '';
    const headRow = cols => h('tr', {}, cols.map(([k, label]) =>
      h('th', { class: k ? 'sortable' : '', onclick: k ? () => { if (st.f.sortKey === k) st.f.sortDir *= -1; else { st.f.sortKey = k; st.f.sortDir = 1; } draw(); } : null },
        label, st.f.sortKey === k ? h('span', { class: 'sort-arw' }, st.f.sortDir === -1 ? ' ▼' : ' ▲') : null)));
    if (st.detail) {
      /* ★ مفصل: كل منتج صفٌّ خاص به، وأصناف نفس القائمة بتعبئة متناوبة تُميّز القائمة فوراً */
      const DCOLS = [[null, 'التاريخ'], [null, 'الوقت'], [null, 'الزبون'], [null, 'الموظف'], [null, 'نوع العملية'],
        [null, 'الصنف'], [null, 'الوحدة'], [null, 'العدد'], [null, 'سعر الوحدة'], [null, 'المجموع'], [null, 'التكلفة'], [null, 'الربح']];
      const db = h('tbody');
      let gi = -1, lastId = null;
      rows.forEach(s => {
        if (s.id !== lastId) { lastId = s.id; gi += 1; }
        const cls = 'sr-' + ['a', 'b', 'c', 'd'][gi % 4];
        const sign = s.type === 'sale' ? 1 : -1;
        const q = num(it0 => 0, 0);
        (s.items || []).forEach(it => {
          const qty = Math.abs(num(it.qty) || 0) * sign;
          const sale = num(it.sale) || 0, cost = num(it.cost) || 0;
          const tot = it.total != null ? num(it.total) : sale * (num(it.qty) || 0);
          db.append(h('tr', { class: cls },
            h('td', { class: 'mono' }, fmtDate(s.ts)),
            h('td', { class: 'mono' }, fmtTime(s.ts)),
            h('td', {}, s.customerName || 'زبون نقدي'),
            h('td', {}, s.employeeName),
            h('td', {}, h('span', { class: 'badge ' + (s.type === 'sale' ? 'g' : 'r') }, s.type === 'sale' ? 'بيع' : 'استرجاع')),
            h('td', { class: 'td-name' }, it.name),
            h('td', {}, it.unitName || ''),
            h('td', { class: 'td-num' }, fmt(qty)),
            h('td', { class: 'td-num' }, fmt(sale)),
            h('td', { class: 'td-num td-total' }, fmt(sign * Math.abs(tot))),
            h('td', { class: 'td-num td-cost' }, fmt(sign * Math.abs(cost) * Math.abs(num(it.qty) || 0))),
            h('td', { class: 'td-num', style: { color: (tot - cost * (num(it.qty) || 0)) >= 0 ? 'var(--green)' : 'var(--red)' } },
              fmt(sign * (Math.abs(tot) - Math.abs(cost) * Math.abs(num(it.qty) || 0))))));
        });
      });
      bodyBox.append(h('div', { class: 'tbl-scroll' }, h('table', { class: 'tbl det-tbl' }, h('thead', {}, headRow(DCOLS)), db)));
      if (!db.children.length) bodyBox.append(h('div', { class: 'empty-note' }, 'لا أصناف ضمن الفلاتر المحددة'));
    } else {
      const thead = headRow(COLS);
      const tbody = h('tbody');
      rows.forEach(s => tbody.append(h('tr', {},
        h('td', {}, h('span', { class: 'badge ' + (s.type === 'sale' ? 'g' : 'r') }, s.type === 'sale' ? 'بيع' : 'استرجاع'),
          s.version > 1 ? h('span', { class: 'badge n', title: 'عدد التعديلات' }, `ع${s.version}`) : null),
        h('td', {}, s.employeeName), h('td', {}, s.customerName || 'زبون نقدي'),
        h('td', { class: 'mono' }, fmtDate(s.ts)), h('td', { class: 'mono' }, fmtTime(s.ts)),
        h('td', {}, h('span', { class: 'badge ' + (s.pay === 'cash' ? 'g' : s.pay === 'electronic' ? 'b' : 'r') },
          s.pay === 'cash' ? 'كاش' : s.pay === 'electronic' ? 'إلكتروني' : 'آجل')),
        h('td', { class: 'td-num td-cost' }, fmt(s.cost)),
        h('td', { class: 'td-num td-sale' }, fmt(s.subtotal)),
        h('td', { class: 'td-num', style: { color: s.profit >= 0 ? 'var(--green)' : 'var(--red)' } }, fmt(s.profit)),
        h('td', { class: 'td-num', style: { color: 'var(--red)' } }, fmt(s.discount)),
        h('td', { class: 'td-num td-total', style: { fontSize: '16px' } }, fmt(s.net)),
        h('td', {}, h('button', { class: 'icon-btn edit', title: 'تعديل القائمة', html: icon('edit'), onclick: () => openTab('editsale', { saleId: s.id }) })),
      )));
      bodyBox.append(h('div', { class: 'tbl-scroll' }, h('table', { class: 'tbl' }, h('thead', {}, thead), tbody)));
      if (!rows.length) bodyBox.append(h('div', { class: 'empty-note' }, 'لا نتائج ضمن الفلاتر المحددة'));
    }

    applied.className = 'badge g';
    applied.textContent = `مطبَّق — ${rows.length} سجل`;

    /* الإجماليات — الإلكتروني منفصل، الآجل خارج الدخل */
    const sales = rows.filter(s => s.type === 'sale'), rets = rows.filter(s => s.type === 'return');
    const cashNet = sales.filter(s => s.pay === 'cash').reduce((x, s) => x + s.net, 0) - rets.filter(s => s.pay === 'cash').reduce((x, s) => x + s.net, 0);
    const elecNet = sales.filter(s => s.pay === 'electronic').reduce((x, s) => x + s.net, 0) - rets.filter(s => s.pay === 'electronic').reduce((x, s) => x + s.net, 0);
    const credNet = sales.filter(s => s.pay === 'credit').reduce((x, s) => x + s.net, 0) - rets.filter(s => s.pay === 'credit').reduce((x, s) => x + s.net, 0);
    const tCost = rows.reduce((x, s) => x + (s.type === 'sale' ? s.cost : -s.cost), 0);
    const tSale = rows.reduce((x, s) => x + (s.type === 'sale' ? s.subtotal : -s.subtotal), 0);
    const tDisc = rows.reduce((x, s) => x + s.discount, 0);
    const tRet = rets.reduce((x, s) => x + s.net, 0);
    footBox.innerHTML = '';
    footBox.append(
      h('div', { class: 'sum-card n' }, h('label', {}, 'التكلفة الكلية'), h('b', {}, animSpan(tCost))),
      h('div', { class: 'sum-card r' }, h('label', {}, 'مجموع المرتجعات'), h('b', {}, animSpan(tRet))),
      h('div', { class: 'sum-card b' }, h('label', {}, 'البيع الكلي (قبل الخصم)'), h('b', {}, animSpan(tSale))),
      h('div', { class: 'sum-card r' }, h('label', {}, 'الخصم الكلي'), h('b', {}, animSpan(tDisc))),
      h('div', { class: 'sum-card g' }, h('label', {}, 'كاش'), h('b', {}, animSpan(cashNet))),
      h('div', { class: 'sum-card b' }, h('label', {}, 'إلكتروني (منفصل)'), h('b', {}, animSpan(elecNet))),
      h('div', { class: 'sum-card r' }, h('label', {}, 'آجل (خارج الدخل)'), h('b', {}, animSpan(credNet))),
      h('div', { class: 'sum-card big' }, h('label', {}, 'صافي الدخل (كاش + إلكتروني)'), h('b', {}, animSpan(cashNet + elecNet, ' ' + cur()))));
  }
  draw();
  tab.el.append(page);
}

/* ───────────────────────── 17) تعديل قائمة بيع (نظام النسخ) ───────────────────────── */
function renderEditSale(tab) {
  const sale = state.sales.find(s => s.id === tab.props.saleId);
  if (!sale) { tab.el.append(h('div', { class: 'empty-note' }, 'القائمة غير موجودة')); return; }
  const st = tab.state;
  st.viewVer = st.viewVer || sale.version; // الافتراضي: آخر نسخة
  const isLatest = st.viewVer === sale.version;
  const snap = isLatest ? sale : sale.versions[st.viewVer - 1];
  if (!st.editItems || st.savedFor !== sale.version) {
    st.editItems = JSON.parse(JSON.stringify(snap.items));
    st.discount = snap.discount;
    const required = Math.max(0, st.editItems.reduce((s, it) => s + it.sale * it.qty, 0) - (st.discount || 0));
    st.collected = snap.net != null ? num(snap.net) : required;
    st.collectedTouched = Math.abs(st.collected - required) > 0.001;
    st.pay = snap.pay; st.customerId = snap.customerId;
    st.savedFor = null;
  }
  const page = h('div', { class: 'page' });
  page.append(h('div', { class: 'page-head' },
    h('div', { class: 'page-title' }, h('span', { html: icon('edit') }),
      `تعديل قائمة بيع — ${fmtDate(sale.ts)} ${fmtTime(sale.ts)}`),
    h('span', { class: 'badge n' }, `الموظف الأصلي: ${sale.employeeName}`),
    h('div', { class: 'spacer' }),
    h('div', { class: 'ver-pills' },
      h('span', { class: 'ver-note' }, 'النسخة:'),
      ...Array.from({ length: sale.version }, (_, i) => i + 1).map(v =>
        h('button', { class: 'ver-pill' + (v === st.viewVer ? ' cur' : ''), onclick: () => { st.viewVer = v; st.savedFor = null; renderTabContent(tab); } }, v)))),
  );
  if (!isLatest)
    page.append(h('div', { class: 'readonly-banner' }, h('span', { html: icon('lock') }),
      `أنت تعرض النسخة رقم ${st.viewVer} (قراءة فقط) — التعديل يتم دائماً على آخر نسخة (رقم ${sale.version})`));

  const center = h('div', { class: 'pos-center', style: { padding: 0 } });
  if (isLatest) {
    const sInput = h('input', { placeholder: 'أضف صنفاً للقائمة…', autocomplete: 'off' });
    const sugBox = h('div', { class: 'suggestions' });
    setupTransactionShortcuts(tab, sInput, {
      items: st.editItems, kind: 'sale', sugBox,
      render: drawItems, renderTotals: drawTotals
    });
    let sugItems = [], selIdx = -1;
    const pick = p => {
      const line = { productId: p.id, name: p.brandName, unitIdx: p.units.length - 1, unitName: p.units[p.units.length - 1].name, qty: 1, cost: costPerUnit(p, p.units.length - 1), sale: salePerUnit(p, p.units.length - 1) };
      st.editItems.push(line); st.lastAdded = line;
      sInput.value = ''; sugBox.classList.remove('show'); drawItems(); drawTotals();
    };
    bindProductSearch(sInput, () => {
      sugItems = searchProducts(sInput.value); selIdx = -1;
      sugBox.innerHTML = '';
      if (!sInput.value.trim()) { sugBox.classList.remove('show'); return; }
      sugItems.forEach((p, i) => sugBox.append(h('div', { class: 'sug-item' + (i === selIdx ? ' sel' : ''), onclick: () => pick(p) },
        h('span', { class: 'sug-ic', html: icon('pill') }), h('div', { class: 'sug-name' }, p.brandName, coTag(p)), h('span', { class: 'sug-price' }, fmt(salePerUnit(p, p.units.length - 1))))));
      sugBox.classList.toggle('show', !!sugItems.length);
    });
    sInput.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!sugItems.length) return;
        selIdx = e.key === 'ArrowDown' ? Math.min(selIdx + 1, sugItems.length - 1) : Math.max(selIdx - 1, 0);
        $$('.sug-item', sugBox).forEach((el, i) => el.classList.toggle('sel', i === selIdx));
      } else if (e.key === 'Enter' && sInput.value.trim()) {
        e.preventDefault();
        if (selIdx >= 0 && sugItems[selIdx]) pick(sugItems[selIdx]);
        else if (sugItems.length === 1) pick(sugItems[0]);
        else if (sugItems.length > 1) toast('اختر الصنف بالأسهم أو من القائمة', 'b');
      } else if (e.key === 'Escape') sugBox.classList.remove('show');
    });
    center.append(h('div', { class: 'search-engine' }, h('div', { class: 'search-box' }, h('span', { html: icon('search') }), sInput), sugBox));
  }
  const itemsBox = h('div', { class: 'cart-wrap', style: { flex: 'none', maxHeight: '46vh' } });
  function drawItems() {
    itemsBox.innerHTML = '';
    const tbody = h('tbody');
    st.editItems.forEach((it, i) => {
      const p = findProd(it.productId);
      tbody.append(h('tr', { dataset: { cartKey: `${it.productId}|${it.unitIdx}`, cartIndex: i } },
        h('td', { class: 'td-seq' }, i + 1),
        h('td', { class: 'td-name' }, it.name),
        h('td', {}, isLatest && p ? (() => {
          const sel = h('select', { class: 'unit-select' }, p.units.map((u, ui) => h('option', { value: ui, selected: ui === it.unitIdx }, u.name)));
          sel.addEventListener('change', () => { it.unitIdx = +sel.value; it.sale = salePerUnit(p, it.unitIdx); it.cost = costPerUnit(p, it.unitIdx); sel.blur(); drawItems(); drawTotals(); tab.state.transactionShortcuts.input.focus(); });
          return sel;
        })() : (it.unitName || '')),
        h('td', {}, isLatest ? (() => {
          const q = h('input', { type: 'number', value: it.qty, min: 0.5, style: { width: '70px', border: '1px solid var(--line)', borderRadius: '8px', padding: '5px', textAlign: 'center', fontWeight: 900 } });
          q.addEventListener('change', () => { it.qty = Math.max(0.5, num(q.value) || 1); drawTotals(); });
          return q;
        })() : fmt(it.qty)),
        h('td', { class: 'td-num td-sale' }, fmt(it.sale)),
        h('td', { class: 'td-num td-total' }, fmt(it.sale * it.qty)),
        isLatest ? h('td', {}, h('button', { class: 'icon-btn del', html: icon('trash'), onclick: () => { st.editItems.splice(i, 1); drawItems(); drawTotals(); } })) : h('td', {}, ''),
      ));
    });
    itemsBox.append(h('div', { class: 'tbl-scroll' }, h('table', { class: 'tbl cart-tbl cart-edit-sale' },
      h('thead', {}, h('tr', {}, h('th', {}, 'ت'), h('th', {}, 'المنتج'), h('th', {}, 'الوحدة'), h('th', {}, 'العدد'), h('th', {}, 'سعر البيع'), h('th', {}, 'المجموع'), h('th', {}, ''))), tbody)));
  }
  const discInp = moneyInput({ min: 0, value: st.discount, disabled: !isLatest, style: { width: '100px', border: '1.5px solid var(--line)', borderRadius: '10px', padding: '7px', fontWeight: 900, textAlign: 'center' } });
  const requiredInp = formattedMoneyInput({ min: 0, value: st.collected, disabled: !isLatest, 'aria-label': 'المبلغ المطلوب', title: 'المبلغ المطلوب — اكتب الرقم وسيُنسّق تلقائياً، وكل نقرة على السهم تغيّر المبلغ 250', style: { width: '150px', border: '1.5px solid var(--green-soft)', borderRadius: '10px', padding: '7px 30px 7px 7px', fontWeight: 900, textAlign: 'center' } });
  const requiredSteps = moneyStepButtons(requiredInp);
  const requiredReset = h('button', {
    type: 'button', class: 'auto-reset', disabled: !isLatest, title: 'إعادة المبلغ المطلوب إلى مجموع القائمة بعد الخصم',
    'aria-label': 'إعادة المبلغ المطلوب تلقائياً',
    onclick: () => { st.collectedTouched = false; drawTotals(); }
  }, 'تلقائي');
  discInp.addEventListener('input', () => { st.discount = num(discInp.value); drawTotals(); });
  requiredInp.addEventListener('input', () => {
    st.collectedTouched = true;
    st.collected = Math.max(0, moneyInputValue(requiredInp));
  });
  requiredInp.addEventListener('blur', () => {
    if (!requiredInp.value.trim()) {
      st.collectedTouched = false;
      drawTotals();
    } else setMoneyInputValue(requiredInp, st.collected || 0);
  });
  const paySel = h('select', { class: 'unit-select', disabled: !isLatest },
    h('option', { value: 'cash', selected: st.pay === 'cash' }, 'كاش'),
    h('option', { value: 'electronic', selected: st.pay === 'electronic' }, 'إلكتروني'),
    h('option', { value: 'credit', selected: st.pay === 'credit' }, 'آجل'));
  paySel.addEventListener('change', () => st.pay = paySel.value);
  const custSel = h('select', { class: 'unit-select', disabled: !isLatest },
    h('option', { value: '' }, 'زبون نقدي'), state.customers.map(c => h('option', { value: c.id, selected: st.customerId === c.id }, c.name)));
  custSel.addEventListener('change', () => st.customerId = custSel.value || null);
  function drawTotals() {
    const sub = st.editItems.reduce((s, it) => s + it.sale * it.qty, 0);
    const required = Math.max(0, sub - st.discount);
    if (!st.collectedTouched) {
      const old = moneyInputValue(requiredInp);
      st.collected = required;
      setMoneyInputValue(requiredInp, required);
      if (old !== required) animateMoneyInput(requiredInp, required, old);
    }
  }
  center.append(itemsBox,
    h('div', { class: 'filter-bar', style: { marginTop: '12px' } },
      h('div', { class: 'f-group' }, h('label', {}, 'الخصم'), discInp),
      h('div', { class: 'f-group' }, h('label', {}, 'نوع الدفع'), paySel),
      h('div', { class: 'f-group' }, h('label', {}, 'الزبون'), custSel),
      h('div', { class: 'f-group required-edit-group' },
        h('div', { class: 'required-label' }, h('label', {}, 'المبلغ المطلوب'), requiredReset),
        h('div', { class: 'required-value' }, h('div', { class: 'money-stepper edit-money-stepper' }, requiredInp, requiredSteps)))));
  if (isLatest) {
    center.append(h('div', { style: { display: 'flex', gap: '10px', marginTop: '12px' } },
      h('button', { class: 'btn g big', onclick: saveEdit }, h('span', { html: icon('check') }), 'حفظ التعديل (نسخة جديدة) '),
      sale.type === 'sale' ? h('button', { class: 'btn r', onclick: makeReturn }, h('span', { html: icon('refresh') }), 'استرجاع القائمة كاملة') : null));
  }
  page.append(center);
  tab.el.append(page);
  st.runSave = saveEdit;
  drawItems(); drawTotals();

  async function saveEdit() {
    return ActionHistory.perform('حفظ تعديل قائمة بيع', tab, saveEditRaw);
  }
  async function saveEditRaw() {
    if (!st.editItems.length) return toast('لا يمكن حفظ قائمة فارغة', 'r');
    // 1) خزّن النسخة الحالية في الأرشيف (لا تُمحى أبداً)
    const stockBefore = captureProductStock([...(sale.items || []), ...st.editItems]);
    sale.versions.push({ items: JSON.parse(JSON.stringify(sale.items)), subtotal: sale.subtotal, discount: sale.discount, collected: sale.collected != null ? sale.collected : sale.net, net: sale.net, cost: sale.cost, profit: sale.profit, pay: sale.pay, customerId: sale.customerId, customerName: sale.customerName, editedAt: Date.now() });
    // 2) صحّح المخزون: أعد القديم ثم طبّق الجديد مع حفظ كل المواد المتأثرة
    const isSale = sale.type === 'sale', touched = new Set();
    (sale.items || []).forEach(it => { if (it.productId) touched.add(it.productId); });
    /* ★ الدفعات: المبيع القديم يرجع لدفعته الأصلية، وقائمة الإرجاع القديمة يُعاد خصمها من دفعتها */
    (isSale ? applySaleStockIn : applySaleStockOut)(sale.items);
    const items = st.editItems.map(it => {
      const p = findProd(it.productId);
      return { ...it, unitName: p ? p.units[it.unitIdx].name : it.unitName, qtyBase: p ? it.qty * unitFactor(p, it.unitIdx) : it.qty, total: it.sale * it.qty };
    });
    items.forEach(it => { if (it.productId) touched.add(it.productId); });
    if (isSale) applySaleStockOut(items); else applySaleStockIn(items);
    for (const id of touched) await save('products', findProd(id));
    // 3) حدّث القائمة (نفس الوقت والتاريخ والموقع)
    sale.items = items;
    sale.subtotal = items.reduce((s, it) => s + it.total, 0);
    sale.discount = st.discount;
    sale.collected = Math.max(0, num(st.collected));
    sale.net = sale.collected;
    sale.cost = items.reduce((s, it) => s + it.cost * it.qty, 0);
    sale.profit = sale.net - sale.cost;
    sale.pay = st.pay;
    sale.customerId = st.customerId;
    sale.customerName = st.customerId ? (findCust(st.customerId) || {}).name : 'زبون نقدي';
    sale.version += 1;
    sale.editedBy = me().name; sale.editedAt = Date.now();
    await save('sales', sale);
    await notifyStocktakeChange({ store: 'sales', id: sale.id, type: sale.type, operation: 'edit', version: sale.version, ts: sale.editedAt, party: sale.customerName }, stockBefore);
    st.savedFor = sale.version;
    toast(`حُفظت النسخة ${sale.version} — القائمة بقت بوقتها الأصلي`);
    closeTab(tab.id);
  }
  async function makeReturn() {
    return ActionHistory.perform('استرجاع قائمة بيع', tab, makeReturnRaw);
  }
  async function makeReturnRaw() {
    const yes = await confirmBox('سيتم إنشاء قائمة استرجاع كاملة لهذه الفاتورة وإعادة الأصناف للمخزون. متابعة؟', { danger: true, okLabel: 'استرجاع', icon: 'refresh' });
    if (!yes) return;
    const ts = Date.now();
    const acc = me();
    const ret = {
      id: uid(), type: 'return', version: 1, versions: [], originalId: sale.id,
      items: JSON.parse(JSON.stringify(sale.items)), subtotal: sale.subtotal, discount: sale.discount,
      collected: sale.collected != null ? sale.collected : sale.net,
      net: sale.net, cost: sale.cost, profit: -sale.profit,
      pay: sale.pay, customerId: sale.customerId, customerName: sale.customerName,
      employeeId: acc.id, employeeName: acc.name, ts, date: dateStr(ts), time: timeStr(ts), deviceId: DEVICE_ID,
    };
    await save('sales', ret);
    const stockBefore = captureProductStock(ret.items);
    applySaleStockIn(ret.items);   // ★ كل صنف يرجع لدفعة الإكسباير التي بيع منها
    for (const it of ret.items) { const p = findProd(it.productId); if (p) await save('products', p); }
    await notifyStocktakeChange({ store: 'sales', id: ret.id, type: 'return', operation: 'create', version: ret.version, ts: ret.ts, party: ret.customerName }, stockBefore);
    toast('تم إنشاء قائمة الاسترجاع وإعادة المخزون', 'b');
    closeTab(tab.id);
  }
}

/* ───────────────────────── 18) تقرير المشتريات ───────────────────────── */
function renderPurchaseReport(tab) {
  const st = tab.state;
    st.f = st.f || { supplier: '', employee: '', from: dateStr(), to: dateStr(), type: '', sortKey: 'ts', sortDir: 1 }; // يفتح على اليوم مباشرة
  const page = h('div', { class: 'page' });
    page.append(h('div', { class: 'page-head' },
    h('div', { class: 'page-title' }, h('span', { html: icon('history') }), 'تقرير المشتريات'),
    h('div', { class: 'spacer' }),
    h('button', { class: 'btn g', style: { flex: 'none' }, onclick: () => draw() }, h('span', { html: icon('search') }), 'بحث / تحديث'),
    h('button', { class: 'btn b', style: { flex: 'none' }, title: 'وصولات التسديد ضمن المذخر والفترة المحددين أعلاه', onclick: () => ReceiptReader.browser({ supplierId: st.f.supplier || '', from: st.f.from || '', to: st.f.to || '' }) }, h('span', { html: icon('receipt') }), 'وصولات التسديد'),
        h('button', { class: 'mini-btn blue', style: { flex: 'none' }, onclick: () => { st.f.from = dateStr(); st.f.to = dateStr(); fromI.value = st.f.from; toI.value = st.f.to; draw(); } }, 'اليوم'),
    h('button', { class: 'mini-btn blue', style: { flex: 'none' }, onclick: () => { st.f.from = dateStr(Date.now() - 30 * 864e5); st.f.to = dateStr(); fromI.value = st.f.from; toI.value = st.f.to; draw(); } }, 'آخر 30 يوم'),
    h('button', { class: 'mini-btn blue', style: { flex: 'none' }, onclick: () => { [st.f.from, st.f.to] = monthRange(); fromI.value = st.f.from; toI.value = st.f.to; draw(); } }, 'الشهر الحالي'),
    h('button', { class: 'mini-btn blue', style: { flex: 'none' }, onclick: () => { st.f = { supplier: '', employee: '', from: '', to: '', type: '', sortKey: 'ts', sortDir: 1 }; supSel.value = ''; empSel.value = ''; fromI.value = ''; toI.value = ''; typeSel.value = ''; draw(); } }, 'الكل من البداية')));
  const supSel = h('select', {}, h('option', { value: '' }, 'الكل'), state.suppliers.filter(s => !s.deleted).map(s => h('option', { value: s.id, selected: st.f.supplier === s.id }, s.name)));
  supSel.addEventListener('change', () => { st.f.supplier = supSel.value; draw(); });
  const empSel = h('select', {}, h('option', { value: '' }, 'الكل'), state.accounts.filter(a => !a.deleted).map(a => h('option', { value: a.id, selected: st.f.employee === a.id }, a.name)));
  empSel.addEventListener('change', () => { st.f.employee = empSel.value; draw(); });
  const fromI = h('input', { type: 'date', value: st.f.from }), toI = h('input', { type: 'date', value: st.f.to });
  fromI.addEventListener('change', () => { st.f.from = fromI.value; draw(); });
  toI.addEventListener('change', () => { st.f.to = toI.value; draw(); });
  const typeSel = h('select', {}, h('option', { value: '' }, 'الكل'), h('option', { value: 'purchase' }, 'شراء'), h('option', { value: 'return' }, 'استرجاع شراء'));
  typeSel.value = st.f.type;
  typeSel.addEventListener('change', () => { st.f.type = typeSel.value; draw(); });
  page.append(h('div', { class: 'filter-bar' },
    h('div', { class: 'f-group' }, h('label', {}, 'المذخر'), supSel),
    h('div', { class: 'f-group' }, h('label', {}, 'الموظف'), empSel),
    h('div', { class: 'f-group' }, h('label', {}, 'من'), fromI, h('label', {}, 'إلى'), toI),
    h('div', { class: 'f-group' }, h('label', {}, 'نوع العملية'), typeSel)));
  const bodyBox = h('div', { class: 'page-body' });
  const footBox = h('div', { class: 'page-footer' });
  page.append(bodyBox, footBox);
  const COLS = [['type','نوع العملية'],['employeeName','الموظف'],['supplierName','المذخر'],['listNum','رقم القائمة'],['invoiceTs','تاريخ ووقت القائمة عند المذخر'],['ts','وقت الحفظ بالنظام'],['total','مبلغ القائمة'],['pay','نوع الدفع'],['debtAfter','الدين المتراكم'],[null,'تعديل']];
  function filtered() {
    return state.purchases.filter(p => !p.deleted &&
      (!st.f.supplier || p.supplierId === st.f.supplier) && (!st.f.employee || p.employeeId === st.f.employee) &&
      (!st.f.from || p.date >= st.f.from) && (!st.f.to || p.date <= st.f.to) && (!st.f.type || p.type === st.f.type)
    ).sort((a, b) => {
      const k = st.f.sortKey; const va = a[k], vb = b[k];
      if (k === 'listNum') {
        const x = +va || 0, y = +vb || 0;
        if (!x && !y) return a.ts - b.ts;
        if (!x) return 1;
        if (!y) return -1;
        return (x - y) * st.f.sortDir || a.ts - b.ts;
      }
      if (k === 'invoiceTs') {
        const x = InvoiceDateTime.valid(va), y = InvoiceDateTime.valid(vb);
        if (!x && !y) return a.ts - b.ts;
        if (!x) return 1;
        if (!y) return -1;
        return (x - y) * st.f.sortDir || a.ts - b.ts;
      }
      if (k === 'ts') return ((+a.ts || 0) - (+b.ts || 0)) * st.f.sortDir;
      if (typeof va === 'string' || typeof vb === 'string')
        return String(va || '').localeCompare(String(vb || ''), 'ar') * st.f.sortDir;
      return ((va || 0) - (vb || 0)) * st.f.sortDir;
    });
  }
  function draw() {
    const rows = filtered();
    bodyBox.innerHTML = '';
    const thead = h('tr', {}, COLS.map(([k, label]) =>
      h('th', { class: k ? 'sortable' : '', onclick: k ? () => { if (st.f.sortKey === k) st.f.sortDir *= -1; else { st.f.sortKey = k; st.f.sortDir = 1; } draw(); } : null },
        label, st.f.sortKey === k ? h('span', { class: 'sort-arw' }, st.f.sortDir === -1 ? ' ▼' : ' ▲') : null)));
    const tbody = h('tbody');
    rows.forEach(p => tbody.append(h('tr', {},
      h('td', {}, h('span', { class: 'badge ' + (p.type === 'purchase' ? 'b' : 'r') }, p.type === 'purchase' ? 'شراء' : 'استرجاع'),
        p.version > 1 ? h('span', { class: 'badge n' }, `ع${p.version}`) : null),
      h('td', {}, p.employeeName), h('td', {}, p.supplierName),
      h('td', { class: 'mono' }, p.listNum || '—'),
      h('td', { class: 'mono' }, InvoiceDateTime.display(p)), h('td', { class: 'mono' }, `${fmtDate(p.ts)} • ${fmtTime(p.ts)}`),
      h('td', { class: 'td-num td-total' }, fmt(p.total)),
      h('td', {}, h('span', { class: 'badge ' + (p.pay === 'cash' ? 'g' : 'r') }, p.pay === 'cash' ? 'كاش' : 'آجل')),
      h('td', { class: 'td-num', style: { color: 'var(--red)', fontWeight: 900 } }, p.pay === 'credit' ? fmt(p.debtAfter) : '—'),
      h('td', {}, h('button', { class: 'icon-btn edit', html: icon('edit'), onclick: () => openTab('editpurch', { purchaseId: p.id }) })),
    )));
    bodyBox.append(h('div', { class: 'tbl-scroll' }, h('table', { class: 'tbl' }, h('thead', {}, thead), tbody)));
    if (!rows.length) bodyBox.append(h('div', { class: 'empty-note' }, 'لا نتائج ضمن الفلاتر المحددة'));
    /* الإجماليات */
    const tBuy = rows.filter(r => r.type === 'purchase').reduce((x, r) => x + r.total, 0) - rows.filter(r => r.type === 'return').reduce((x, r) => x + r.total, 0);
    let sellVal = 0, costVal = 0;
    rows.forEach(r => r.items.forEach(it => {
      const p = findProd(it.productId);
      const sign = r.type === 'purchase' ? 1 : -1;
      costVal += sign * it.total;
      if (p) sellVal += sign * salePerUnit(p, it.unitIdx) * it.qty;
    }));
    footBox.innerHTML = '';
    footBox.append(
      h('div', { class: 'sum-card b' }, h('label', {}, 'مبلغ المشتريات الكلي'), h('b', {}, animSpan(tBuy))),
      h('div', { class: 'sum-card n' }, h('label', {}, 'قيمة بيع أصناف هذه القوائم'), h('b', {}, animSpan(sellVal))),
      h('div', { class: 'sum-card big' }, h('label', {}, 'الربح المتوقع من هذه المشتريات'), h('b', {}, animSpan(sellVal - costVal, ' ' + cur()))));
  }
  draw();
  tab.el.append(page);
}

/* ───────────────────────── 19) تعديل قائمة شراء ───────────────────────── */
function renderSavedReconciliation(tab, page, pu) {
  if (AccountReconciliation.num(pu.previousDebt) === null) return;
  const result = reconcileInvoiceDocument(pu);
  if (!result) return;
  const evidence = { ...(pu.debtEvidenceRef || {}), text: pu.debtEvidence || '', previousDebtRaw: pu.previousDebtRaw || '', currentDebtRaw: pu.currentDebtRaw || '' };
  const box = h('div', { class: 'recon-panel recon-saved' });
  const matched = result.status === 'matched';
  box.append(h('div', { class: 'recon-title' }, h('span', { html: icon('receipt') }), 'مطابقة محفوظة',
    h('span', { class: 'recon-party' }, `${pu.type === 'return' ? 'استرجاع' : 'شراء'} ${pu.listNum || ''}`)));
  box.append(h('div', { class: 'recon-grid' },
    h('div', {}, h('small', {}, 'دين الورقة'), h('b', {}, fmt(result.previousDebt))),
    h('div', {}, h('small', {}, 'دين النظام'), h('b', {}, fmt(result.expectedBefore))),
    h('div', { class: result.difference > 0 ? 'up' : result.difference < 0 ? 'down' : '' }, h('small', {}, 'الفرق'),
      h('b', {}, `${result.difference > 0 ? '+' : result.difference < 0 ? '−' : ''}${fmt(Math.abs(result.difference || 0))}`))));
  box.append(h('div', { class: 'recon-status ' + (matched ? 'ok' : 'bad') }, h('span', { class: 'recon-mark' }, matched ? '✓' : '!'),
    h('div', {}, h('b', {}, matched ? 'الحساب مطابق' : 'فرق في الحساب'), h('p', {}, result.summary))));
  if (!matched && Math.abs(result.difference || 0) < RECON_IGNORE_LIMIT)
    box.append(h('div', { class: 'recon-footer' },
      h('button', { class: 'mini-btn g', title: 'سجّل سبباً واعتبر الحساب مطابقاً لهذا المستند', onclick: () => ignoreReconciliationDifference(tab, result, pu) }, 'تجاهل الفرق ومطابقة الحساب')));
  const candidates = Array.isArray(result.candidates) ? result.candidates : [];
  if (candidates.length) box.append(h('details', { class: 'recon-details' }, h('summary', {}, `الاحتمالات المحسوبة (${candidates.length})`),
    ...candidates.slice(0, 8).map(candidate => h('div', { class: 'recon-cause' }, h('div', {}, h('b', {}, candidate.title),
      h('span', { class: 'recon-chip ' + (candidate.confidence || 'low') }, `${reconConfidenceLabel(candidate)} • ${candidate.amount >= 0 ? '+' : '−'}${fmt(Math.abs(candidate.amount))} ${cur()}`),
      h('p', {}, candidate.detail)),
      ['duplicate-payment', 'duplicate-return', 'movement-combo', 'timeline'].includes(candidate.type)
        ? h('button', { class: 'mini-btn n', onclick: () => {
            if (candidate.type === 'movement-combo') openMovementComboReview(tab, findSup(pu.supplierId), candidate);
            else if (state.purchases.some(p => p.id === candidate.docId && !p.deleted)) openTab('editpurch', { purchaseId: candidate.docId, readonly: true });
            else openTab('statement', { state: { f: { supplier: pu.supplierId } } });
          } }, 'مراجعة') : null))));
  const decisions = Array.isArray(pu.reconciliationDecisions) ? pu.reconciliationDecisions : [];
  if (decisions.length) box.append(h('details', { class: 'recon-details' }, h('summary', {}, `سجل القرارات (${decisions.length})`),
    ...decisions.slice().reverse().map(decision => h('div', { class: 'recon-decision' },
      h('b', {}, `${decision.type === 'contact' ? 'مراسلة' : decision.type === 'wait' ? 'انتظار' : decision.type === 'fix' ? 'إصلاح' : decision.type === 'export' ? 'تصدير ملف' : decision.type === 'ignore' ? 'تجاهل فرق' : 'اختيار احتمال'} • ${fmtDate(decision.at)} ${fmtTime(decision.at)}`),
      h('span', {}, `${decision.employeeName || '—'}${decision.candidateTitle ? ' • ' + decision.candidateTitle : ''}`),
      h('p', {}, decision.note || '—')))));
  if (evidence.text) box.append(h('details', { class: 'recon-details' }, h('summary', {}, 'شاهد الدين المطبوع'), h('div', { dir: 'auto' }, evidence.text)));
  page.append(box);
}

function renderEditPurchase(tab) {
  const pu = state.purchases.find(p => p.id === tab.props.purchaseId);
  if (!pu) { tab.el.append(h('div', { class: 'empty-note' }, 'القائمة غير موجودة')); return; }
  const r2 = v => Math.round((+v || 0) * 100) / 100;
  const readonly = tab.props.readonly;
  const st = tab.state;
  const versions = Array.isArray(pu.versions) ? pu.versions : (pu.versions = []);
  const lastVer = Math.max(1, +pu.version || 1);
  st.viewVer = Math.min(Math.max(1, +st.viewVer || lastVer), lastVer);
  const isLatest = !readonly && st.viewVer === lastVer;
  const snap = (isLatest || readonly && st.viewVer === lastVer) ? pu : (versions[st.viewVer - 1] || pu);
  const loadKey = `${lastVer}|${st.viewVer}|${readonly ? 1 : 0}`;
  if (!st.editItems || st.loadKey !== loadKey) {
    st.editItems = JSON.parse(JSON.stringify(snap.items || []));
    st.discount = Math.max(0, num(snap.discount) || 0);
    st.pay = snap.pay === 'credit' ? 'credit' : 'cash';
    st.editSupplierId = snap.supplierId || pu.supplierId || null;
    st.editListNum = Math.max(1, num(snap.listNum) || num(pu.listNum) || 1);
    st.editInvoiceTs = InvoiceDateTime.valid(snap.invoiceTs != null ? snap.invoiceTs : pu.invoiceTs);
    st.editInvoiceTimeKnown = (snap.invoiceTimeKnown != null ? snap.invoiceTimeKnown : pu.invoiceTimeKnown) !== false;
    st.loadKey = loadKey;
  }
  const supList = state.suppliers.filter(s => !s.deleted);
  if (st.editSupplierId && !supList.some(s => s.id === st.editSupplierId)) {
    const old = findSup(st.editSupplierId);
    if (old) supList.unshift(old);
  }
  const boxCss = { border: '1px solid var(--line)', borderRadius: '8px', padding: '5px', textAlign: 'center', fontWeight: 900, background: 'var(--white)', color: 'var(--ink)' };
  const page = h('div', { class: 'page' });
  page.append(h('div', { class: 'page-head' },
    h('div', { class: 'page-title' }, h('span', { html: icon(readonly ? 'eye' : 'edit') }),
      `${readonly ? 'عرض' : 'تعديل'} قائمة شراء رقم ${snap.listNum ?? pu.listNum} — ${snap.supplierName || pu.supplierName}`),
    h('div', { class: 'spacer' }),
    h('button', { class: 'mini-btn blue', style: { flex: 'none', padding: '8px 15px' }, title: 'صورة القائمة الورقية الأصلية',
      onclick: () => Paper.viewer(pu) }, h('span', { html: icon('paper') }), 'النسخة الورقية',
      (pu.papers && pu.papers.length) ? h('b', {}, ` (${pu.papers.length})`) : null),
    AccountReconciliation.num(pu.previousDebt) === null ? null : h('button', { class: 'mini-btn n', style: { flex: 'none', padding: '8px 15px' }, title: 'ملف تدقيق الحساب قبل/بعد هذه القائمة',
      onclick: () => exportReconciliationCase({ doc: pu }) }, h('span', { html: icon('download') }), 'ملف التدقيق'),
    h('div', { class: 'ver-pills' }, h('span', { class: 'ver-note' }, 'النسخة:'),
      ...Array.from({ length: lastVer }, (_, i) => i + 1).map(v =>
        h('button', { class: 'ver-pill' + (v === st.viewVer ? ' cur' : ''), onclick: () => { st.viewVer = v; st.loadKey = null; renderTabContent(tab); } }, v)))));
  if (!isLatest && !readonly)
    page.append(h('div', { class: 'readonly-banner' }, h('span', { html: icon('lock') }), `نسخة رقم ${st.viewVer} — قراءة فقط. التعديل على آخر نسخة فقط.`));

  /* رأس قابل للتعديل: المذخر ورقم القائمة — الحفظ يطبّق نقلهما على الدين والدفاتر المرتبطة */
  const supSel = h('select', { class: 'unit-select', disabled: !isLatest, style: { minWidth: '170px', maxWidth: '270px' } },
    h('option', { value: '' }, '— اختر المذخر —'),
    supList.map(s => h('option', { value: s.id, selected: s.id === st.editSupplierId }, s.name)));
  supSel.addEventListener('change', () => { st.editSupplierId = supSel.value || null; });
  const listInp = h('input', { type: 'number', min: 1, value: st.editListNum, disabled: !isLatest,
    style: { width: '92px', border: '1.5px solid var(--line)', borderRadius: '10px', padding: '8px 9px', fontWeight: 900, textAlign: 'center', background: 'var(--white)', color: 'var(--ink)' } });
  listInp.addEventListener('change', () => { st.editListNum = Math.max(1, num(listInp.value) || 1); listInp.value = st.editListNum; });

  /* إضافة مادة من المخزن: بحث أو باركود، مباشرة إلى القائمة */
  const addInp = h('input', { placeholder: 'أضف مادة من المخزن — اسم أو باركود…', autocomplete: 'off', disabled: !isLatest });
  const addSug = h('div', { class: 'suggestions' });
  setupTransactionShortcuts(tab, addInp, {
    items: st.editItems, kind: 'purchase', sugBox: addSug,
    render: drawItems, renderTotals: drawT
  });
  let addRes = [], addSel = -1;
  function addProduct(p) {
    if (!p) return;
    const prev = st.editItems.find(it => it.productId === p.id && (+it.unitIdx || 0) === 0);
    if (prev) { prev.qty = Math.max(1, (num(prev.qty) || 0) + 1); st.lastAdded = prev; }
    else {
      const line = { productId: p.id, name: p.brandName, unitIdx: 0,
        unitName: (p.units && p.units[0]) ? p.units[0].name : 'قطعة', qty: 1,
        buyPrice: Math.round((costPerUnit(p, 0) || 0) * 100) / 100, expiry: p.expiry || '', total: 0 };
      st.editItems.push(line); st.lastAdded = line;
    }
    addInp.value = ''; addSug.classList.remove('show'); addRes = [];
    drawItems(); drawT(); addInp.focus();
  }
  function drawAdd() {
    const q = addInp.value.trim();
    addRes = q ? searchProducts(q).slice(0, 20) : []; addSel = -1;
    addSug.innerHTML = '';
    if (!q) { addSug.classList.remove('show'); return; }
    if (!addRes.length) addSug.append(h('div', { class: 'sug-empty' }, 'لا يوجد صنف مطابق في المخزن'));
    else addRes.forEach((p, i) => addSug.append(h('div', { class: 'sug-item' + (i === addSel ? ' sel' : ''), onclick: () => addProduct(p) },
      h('span', { class: 'sug-ic', html: icon('pill') }),
      h('div', { class: 'sug-name' }, p.brandName, coTag(p),
        h('small', {}, `${p.form || ''} ${p.dose || ''} • متوفر ${fmt(p.stockBase || 0)} ${smallUnitName(p)}`)),
      h('span', { class: 'sug-price' }, `شراء ${fmt(costPerUnit(p, 0))}`))));
    addSug.classList.add('show');
  }
  bindProductSearch(addInp, drawAdd);
  addInp.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!addRes.length) return;
      addSel = e.key === 'ArrowDown' ? Math.min(addSel + 1, addRes.length - 1) : Math.max(addSel - 1, 0);
      $$('.sug-item', addSug).forEach((el, i) => el.classList.toggle('sel', i === addSel));
      return;
    }
    if (e.key === 'Escape') { addSug.classList.remove('show'); return; }
    if (e.key !== 'Enter') return;
    const q = addInp.value.trim();
    if (!q) return;
    const exact = state.products.find(p => !p.deleted && (p.barcodes || []).some(b => b === q));
    if (exact) return addProduct(exact);
    if (addSel >= 0 && addRes[addSel]) return addProduct(addRes[addSel]);
    if (addRes.length === 1) return addProduct(addRes[0]);
    toast(addRes.length ? 'اختر المادة بالأسهم أو من القائمة' : 'لا يوجد صنف مطابق في المخزن', 'r');
  });
  const addWrap = h('div', { class: 'search-engine', style: { flex: '1', minWidth: '250px' } },
    h('div', { class: 'search-box', style: { height: '46px', borderRadius: '12px', borderWidth: '1.5px', padding: '0 13px' } },
      h('span', { html: icon('search') }), addInp), addSug);
  if (isLatest) page.append(h('div', { class: 'filter-bar' },
    h('div', { class: 'f-group' }, h('label', {}, 'المذخر'), supSel),
    h('div', { class: 'f-group' }, h('label', {}, 'رقم القائمة'), listInp),
    h('div', { class: 'f-group' }, h('label', {}, 'تاريخ ووقت القائمة عند المذخر'),
      purchaseInvoiceField(() => st.editInvoiceTs, (ts, known) => { st.editInvoiceTs = ts; st.editInvoiceTimeKnown = known; })),
    h('div', { class: 'f-group', style: { flex: '1', minWidth: '250px' } }, addWrap)));
  else page.append(h('div', { class: 'filter-bar' },
    h('div', { class: 'f-group' }, h('label', {}, 'المذخر'), h('b', {}, snap.supplierName || pu.supplierName || '—')),
    h('div', { class: 'f-group' }, h('label', {}, 'رقم القائمة'), h('b', {}, snap.listNum ?? pu.listNum)),
    h('div', { class: 'f-group' }, h('label', {}, 'تاريخ ووقت القائمة عند المذخر'), h('b', {}, InvoiceDateTime.display({ invoiceTs: st.editInvoiceTs, invoiceTimeKnown: st.editInvoiceTimeKnown }))),
    h('div', { class: 'spacer' }),
    h('div', { class: 'f-group' }, h('label', {}, 'نوع الدفع'), h('b', {}, st.pay === 'credit' ? 'آجل' : 'كاش'))));

  const tbody = h('tbody');
  function drawItems() {
    tbody.innerHTML = '';
    st.editItems.forEach((it, i) => {
      const p = findProd(it.productId);
      const ui = p ? Math.max(0, Math.min(p.units.length - 1, +it.unitIdx || 0)) : Math.max(0, +it.unitIdx || 0);
      it.unitIdx = ui;
      const totalTd = h('td', { class: 'td-num td-total' }, fmt((num(it.buyPrice) || 0) * (num(it.qty) || 0)));
      const paint = () => { totalTd.textContent = fmt((num(it.buyPrice) || 0) * (num(it.qty) || 0)); drawT(); };
      const nameCell = isLatest
        ? (() => {
            const nm = h('input', { type: 'text', value: it.name || '', style: { width: '100%', minWidth: '160px', border: '1px solid var(--line)', borderRadius: '8px', padding: '5px 7px', fontWeight: 900, fontSize: '13px', background: 'var(--white)', color: 'var(--ink)' } });
            nm.addEventListener('input', () => { it.name = nm.value; });
            return nm;
          })()
        : (it.name || (p ? p.brandName : ''));
      const unitCell = isLatest && p ? (() => {
        const sel = h('select', { class: 'unit-select' }, p.units.map((u, x) => h('option', { value: x, selected: x === ui }, u.name)));
        sel.addEventListener('change', () => {
          it.unitIdx = Math.max(0, Math.min(p.units.length - 1, +sel.value || 0));
          it.unitName = p.units[it.unitIdx].name;
          it.buyPrice = Math.round((costPerUnit(p, it.unitIdx) || 0) * 100) / 100;
          sel.blur();
          drawItems(); drawT(); addInp.focus();
        });
        return sel;
      })() : (it.unitName || (p && p.units[ui] ? p.units[ui].name : ''));
      const qtyCell = isLatest ? (() => {
        const q = h('input', { type: 'number', value: it.qty, min: 1, style: { ...boxCss, width: '72px' } });
        const apply = fix => { it.qty = Math.max(1, num(q.value) || 1); if (fix) q.value = it.qty; paint(); };
        q.addEventListener('input', () => apply(false)); q.addEventListener('change', () => apply(true));
        return q;
      })() : fmt(it.qty);
      const priceCell = isLatest ? (() => {
        const pr = moneyInput({ value: it.buyPrice, min: 0, style: { ...boxCss, width: '92px' } });
        const apply = fix => { it.buyPrice = Math.max(0, num(pr.value) || 0); if (fix) pr.value = it.buyPrice; paint(); };
        pr.addEventListener('input', () => apply(false)); pr.addEventListener('change', () => apply(true));
        return pr;
      })() : fmt(it.buyPrice);
      const expCell = isLatest ? (() => {
        const ex = h('input', { type: 'month', value: it.expiry || '', style: { border: '1px solid var(--line)', borderRadius: '8px', padding: '4px 6px', fontWeight: 800, fontSize: '12.5px', background: 'var(--white)', color: 'var(--ink)' } });
        ex.addEventListener('change', () => { it.expiry = ex.value; });
        return ex;
      })() : (it.expiry || '—');
      const actCell = isLatest ? h('div', { class: 'row-act' },
        h('button', { class: 'icon-btn move', title: 'تحريك لأعلى', onclick: () => { if (i <= 0) return; const x = st.editItems.splice(i, 1)[0]; st.editItems.splice(i - 1, 0, x); drawItems(); } }, '▲'),
        h('button', { class: 'icon-btn move', title: 'تحريك لأسفل', onclick: () => { if (i >= st.editItems.length - 1) return; const x = st.editItems.splice(i, 1)[0]; st.editItems.splice(i + 1, 0, x); drawItems(); } }, '▼'),
        h('button', { class: 'icon-btn del', title: 'حذف السطر', html: icon('trash'), onclick: () => { st.editItems.splice(i, 1); drawItems(); drawT(); } }))
        : h('div', { class: 'row-act' });
      tbody.append(h('tr', { dataset: { cartKey: `${it.productId}|${it.unitIdx}`, cartIndex: i } },
        h('td', { class: 'td-seq' }, i + 1),
        h('td', { class: 'td-name' }, nameCell, p ? h('small', {}, `${p.form || ''} ${p.dose || ''}`.trim()) : null),
        h('td', {}, unitCell),
        h('td', {}, qtyCell),
        h('td', {}, priceCell),
        h('td', {}, expCell),
        totalTd,
        h('td', {}, actCell)));
    });
    if (!st.editItems.length)
      tbody.append(h('tr', {}, h('td', { colspan: 8 }, h('div', { class: 'empty-note' }, 'لا مواد في القائمة — أضف مادة من البحث أعلاه'))));
  }
  const netEl = h('b', {}, '0');
  function drawT() {
    const sub = st.editItems.reduce((s, it) => s + (num(it.buyPrice) || 0) * (num(it.qty) || 0), 0);
    netEl.textContent = `${fmt(Math.max(0, sub - (num(st.discount) || 0)))} ${cur()}`;
  }
  const discInp = moneyInput({ value: st.discount, min: 0, disabled: !isLatest,
    style: { width: '100px', border: '1.5px solid var(--line)', borderRadius: '10px', padding: '7px', fontWeight: 900, textAlign: 'center', background: 'var(--white)', color: 'var(--ink)' } });
  discInp.addEventListener('input', () => { st.discount = Math.max(0, num(discInp.value) || 0); drawT(); });
  const paySel = h('select', { class: 'unit-select', disabled: !isLatest },
    h('option', { value: 'cash', selected: st.pay === 'cash' }, 'كاش'), h('option', { value: 'credit', selected: st.pay === 'credit' }, 'آجل'));
  paySel.addEventListener('change', () => st.pay = paySel.value === 'credit' ? 'credit' : 'cash');
  page.append(
    h('div', { class: 'cart-wrap', style: { flex: 1, minHeight: 0 } },
      h('div', { class: 'tbl-scroll' }, h('table', { class: 'tbl cart-tbl cart-buy' },
        h('thead', {}, h('tr', {}, h('th', {}, 'ت'), h('th', {}, 'المنتج'), h('th', {}, 'الوحدة'), h('th', {}, 'العدد'), h('th', {}, 'سعر الشراء'), h('th', {}, 'الإكسباير'), h('th', {}, 'المجموع'), h('th', {}, ''))),
        tbody))),
    h('div', { class: 'filter-bar' },
      h('div', { class: 'f-group' }, h('label', {}, 'الخصم'), discInp),
      h('div', { class: 'f-group' }, h('label', {}, 'نوع الدفع'), paySel),
      h('div', { class: 'spacer' }),
      h('div', { class: 'f-group' }, h('label', {}, 'الصافي'), netEl)));
  renderSavedReconciliation(tab, page, pu);
  if (isLatest) page.append(h('div', { class: 'ep-actions', style: { display: 'flex', gap: '10px', flexWrap: 'wrap' } },
    h('button', { class: 'btn g big', onclick: saveEdit }, h('span', { html: icon('check') }), 'حفظ التعديل (نسخة جديدة)'),
    pu.type === 'purchase' ? h('button', { class: 'btn r', onclick: makeReturn }, h('span', { html: icon('refresh') }), 'استرجاع للمذخر') : null));
  tab.el.append(page);
  st.runSave = isLatest ? saveEdit : null;
  drawItems(); drawT();

  async function saveEdit() {
    return ActionHistory.perform('حفظ تعديل قائمة شراء', tab, saveEditRaw);
  }
  async function saveEditRaw() {
    if (!isLatest) return toast('التعديل على آخر نسخة فقط', 'r');
    if (!st.editItems.length) return toast('لا يمكن حفظ قائمة فارغة', 'r');
    const newSup = st.editSupplierId ? findSup(st.editSupplierId) : null;
    if (!newSup) return toast('اختر المذخر أولاً', 'r');
    if (window.Markolo) {
      const sourceError = window.Markolo.validatePurchaseEdit(pu, st);
      if (sourceError) return toast(sourceError, 'r');
    }
    const oldSupId = pu.supplierId || null;
    const oldItems = JSON.parse(JSON.stringify(pu.items || []));
    const stockBefore = captureProductStock([...oldItems, ...st.editItems]);
    if (pu.type === 'return') {
      const projected = new Map();
      for (const it of oldItems) {
        const p = findProd(it.productId);
        if (!p) continue;
        const ui = Math.max(0, Math.min(p.units.length - 1, +it.unitIdx || 0));
        const qb = +it.qtyBase || (num(it.qty) || 0) * unitFactor(p, ui);
        projected.set(p.id, (projected.get(p.id) ?? (+p.stockBase || 0)) + qb);
      }
      const editedQuantities = st.editItems.map(it => {
        const p = findProd(it.productId);
        const ui = p ? Math.max(0, Math.min(p.units.length - 1, +it.unitIdx || 0)) : 0;
        return { ...it, qtyBase: p ? r2(Math.max(1, num(it.qty) || 1) * unitFactor(p, ui)) : 0 };
      });
      const shortage = returnStockError(editedQuantities, projected);
      if (shortage) return toast(shortage, 'r');
    }
    for (const it of oldItems) {
      const p = findProd(it.productId);
      if (!p) continue;
      const ui = Math.max(0, Math.min(p.units.length - 1, +it.unitIdx || 0));
      const qb = +it.qtyBase || (num(it.qty) || 0) * unitFactor(p, ui);
      adjustPurchaseStockValue(p, (pu.type === 'purchase' ? -1 : 1) * qb, purchaseLineCostBase(it, p),
        { expiry: it.expiry || '', batchId: it.batchId || '' });
      await save('products', p);
    }
    versions.push({ items: oldItems, total: pu.total, discount: pu.discount, pay: pu.pay,
      supplierId: pu.supplierId || null, supplierName: pu.supplierName || '', listNum: pu.listNum,
      invoiceTs: pu.invoiceTs, invoiceTimeKnown: pu.invoiceTimeKnown,
      previousDebt: pu.previousDebt, currentDebt: pu.currentDebt, debtEvidence: pu.debtEvidence,
      debtEvidenceRef: pu.debtEvidenceRef, reconciliationDecisions: pu.reconciliationDecisions, reconciliation: pu.reconciliation });
    const items = st.editItems.map(it => {
      const p = findProd(it.productId);
      const ui = p ? Math.max(0, Math.min(p.units.length - 1, +it.unitIdx || 0)) : Math.max(0, +it.unitIdx || 0);
      const qty = Math.max(1, num(it.qty) || 1);
      const buyPrice = Math.max(0, num(it.buyPrice) || 0);
      return { ...(it.sourceDocId ? { sourceDocId: it.sourceDocId, sourceLineIndex: it.sourceLineIndex, sourceListNum: it.sourceListNum,
          ...(it.sourceVersion != null ? { sourceVersion: it.sourceVersion, sourceUnitFactor: it.sourceUnitFactor } : {}) } : {}),
        productId: it.productId, name: String(it.name || '').trim() || (p ? p.brandName : ''),
        unitIdx: ui, unitName: p && p.units[ui] ? p.units[ui].name : (it.unitName || ''),
        qty, buyPrice, expiry: it.expiry || '',
        qtyBase: p ? r2(qty * unitFactor(p, ui)) : r2(qty),
        costBase: p ? Math.round(buyPrice / (unitFactor(p, ui) || 1) * 10000) / 10000 : 0,
        total: r2(qty * buyPrice) };
    });
    for (const it of items) {
      const p = findProd(it.productId);
      if (!p) continue;
      adjustPurchaseStockValue(p, (pu.type === 'purchase' ? 1 : -1) * it.qtyBase, it.costBase,
        { expiry: it.expiry || '', batchId: it.batchId || '' });
      if (it.expiry && typeof BatchFlow === 'undefined') p.expiry = it.expiry;
      await save('products', p);
    }
    const sub = items.reduce((s, it) => s + it.total, 0);
    pu.items = items;
    pu.discount = r2(Math.min(Math.max(0, num(st.discount) || 0), sub));
    pu.total = r2(Math.max(0, sub - pu.discount));
    pu.pay = st.pay === 'credit' ? 'credit' : 'cash';
    pu.supplierId = newSup.id;
    pu.supplierName = newSup.name;
    pu.listNum = Math.max(1, num(st.editListNum) || pu.listNum || 1);
    Object.assign(pu, InvoiceDateTime.fields(st.editInvoiceTs, st.editInvoiceTimeKnown !== false));
    pu.version = lastVer + 1;
    const acc = me() || { name: '—' };
    pu.editedBy = acc.name; pu.editedAt = Date.now();
    await save('purchases', pu);
    await notifyStocktakeChange({ store: 'purchases', id: pu.id, type: pu.type, operation: 'edit', version: pu.version, ts: pu.editedAt, listNum: pu.listNum, party: pu.supplierName }, stockBefore);
    for (const b of state.bonuses.filter(x => !x.deleted && x.purchaseId === pu.id)) {
      b.supplierId = newSup.id; b.supplierName = newSup.name; b.listNum = pu.listNum;
      await save('bonuses', b);
    }
    await recomputeSupplierDebt(oldSupId);
    if (newSup.id !== oldSupId) await recomputeSupplierDebt(newSup.id);
    st.savedFor = pu.version;
    toast(`حُفظت النسخة ${pu.version} — رقم القائمة ${pu.listNum} والمذخر «${newSup.name}» وأُعيد حساب الدين`);
    closeTab(tab.id);
  }
  async function makeReturn() {
    return ActionHistory.perform('استرجاع قائمة شراء', tab, makeReturnRaw);
  }
  async function makeReturnRaw() {
    if (!isLatest) return;
    if (state.purchases.some(d => !d.deleted && d.type === 'return' && (d.items || []).some(it => it.sourceDocId === pu.id))) return toast('توجد إرجاعات مرتبطة بهذه الفاتورة. استخدم إرجاع شراء للكمية المتبقية بدل استرجاع الفاتورة كاملة.', 'r');
    const yes = await confirmBox('سيتم إنشاء استرجاع شراء (إنقاص المخزون وتعديل دين المذخر). متابعة؟', { danger: true, okLabel: 'استرجاع', icon: 'refresh' });
    if (!yes) return;
    const current = state.purchases.find(d => d.id === pu.id && !d.deleted);
    if (current !== pu || (+current.version || 1) !== lastVer) return toast('تغيّرت الفاتورة أثناء التأكيد. افتحها من جديد.', 'r');
    if (state.purchases.some(d => !d.deleted && d.type === 'return' && (d.items || []).some(it => it.sourceDocId === pu.id))) return toast('وصل إرجاع مرتبط أثناء التأكيد. راجع الكمية المتبقية أولاً.', 'r');
    const items = (pu.items || []).map(it => {
      const p = findProd(it.productId);
      return { ...JSON.parse(JSON.stringify(it)), costBase: p ? Math.round(purchaseLineCostBase(it, p) * 10000) / 10000 : 0 };
    });
    const shortage = returnStockError(items);
    if (shortage) return toast(shortage, 'r');
    const ts = Date.now(); const acc = me();
    const ret = { id: uid(), type: 'return', version: 1, versions: [], originalId: pu.id,
      supplierId: pu.supplierId, supplierName: pu.supplierName, listNum: pu.listNum,
      items, discount: pu.discount, total: pu.total, pay: pu.pay,
      previousDebt: pu.previousDebt, currentDebt: pu.currentDebt, previousDebtRaw: pu.previousDebtRaw,
      currentDebtRaw: pu.currentDebtRaw, debtEvidence: pu.debtEvidence, debtEvidenceRef: pu.debtEvidenceRef,
      reconciliationDecisions: pu.reconciliationDecisions, reconciliation: pu.reconciliation,
      employeeId: acc.id, employeeName: acc.name, ts, date: dateStr(ts), time: timeStr(ts), deviceId: DEVICE_ID };
    await save('purchases', ret);
    const stockBefore = captureProductStock(items);
    await applyPurchaseStockLines(items, -1);
    await notifyStocktakeChange({ store: 'purchases', id: ret.id, type: 'return', operation: 'create', version: ret.version, ts: ret.ts, listNum: ret.listNum, party: ret.supplierName }, stockBefore);
    await recomputeSupplierDebt(pu.supplierId);
    toast('تم إنشاء استرجاع الشراء', 'b');
    closeTab(tab.id);
  }
}
/* إعادة حساب الدين المتراكم لمذخر — تطابق حسابي كامل بعد أي تعديل */
async function recomputeSupplierDebt(supplierId) {
  const sup = findSup(supplierId);
  if (!sup) return;
  const events = [
    ...state.purchases.filter(p => p.supplierId === supplierId && !p.deleted).map(p => ({ ts: p.ts, kind: 'p', doc: p })),
    ...state.payments.filter(p => p.supplierId === supplierId && !p.deleted).map(p => ({ ts: p.ts, kind: 'pay', doc: p })),
  ].sort((a, b) => a.ts - b.ts);
    let debt = sup.openingDebt || 0; // يبدأ التراكم من الرصيد الافتتاحي
  for (const ev of events) {
    if (ev.kind === 'p') {
      if (ev.doc.pay === 'credit') debt += ev.doc.type === 'purchase' ? ev.doc.total : -ev.doc.total;
      ev.doc.debtAfter = debt;
      await save('purchases', ev.doc);
    } else {
      debt -= ev.doc.amount + (ev.doc.kind === 'payment' ? (ev.doc.discount || 0) : 0); // التسديد والإيداع كلاهما يُنقص الدين
      ev.doc.debtAfter = debt;
      await save('payments', ev.doc);
    }
  }
  sup.debt = debt;
  const ps = state.purchases.filter(p => p.supplierId === supplierId && p.type === 'purchase' && !p.deleted).sort((a, b) => b.ts - a.ts);
  sup.lastPurchase = ps[0] ? { amount: ps[0].total, ts: ps[0].ts } : null;
  const pays = state.payments.filter(p => p.supplierId === supplierId && p.kind === 'payment' && !p.deleted).sort((a, b) => b.ts - a.ts);
  sup.lastPayment = pays[0] ? { amount: pays[0].amount, ts: pays[0].ts } : null;
  await save('suppliers', sup);
}

function reconciliationInvoice(st, id) {
  const items = Array.isArray(st.items) ? st.items : [];
  return { id, ts: Date.now(), referenceTs: st.invoiceTs || null,
    total: items.reduce((sum, it) => sum + (+it.buyPrice || 0) * (+it.qty || 0), 0) - (+st.discount || 0),
    discount: +st.discount || 0, pay: st.reconcilePay || 'credit', previousDebt: st.previousDebt, currentDebt: st.currentDebt,
    items: JSON.parse(JSON.stringify(items)) };
}

function reconciliationEvidence(st) {
  const source = st.debtEvidenceRef && typeof st.debtEvidenceRef === 'object' ? st.debtEvidenceRef : {};
  return { ...source, previousDebtRaw: String(st.previousDebtRaw || ''), currentDebtRaw: String(st.currentDebtRaw || ''),
    text: String(st.debtEvidence || ''), disputed: !!st.debtDisputed, manual: !!st.debtManual,
    updatedAt: Date.now(), invoiceReferenceTs: st.invoiceTs || null };
}

function reconCandidateKey(candidate) {
  if (!candidate) return '';
  if (candidate.id) return String(candidate.id);
  const amountCents = Math.round((Number(candidate.amount) || 0) * 100);
  return [candidate.type || '', candidate.docId || '', candidate.lineIndex == null ? '' : candidate.lineIndex, amountCents].join('|');
}
const reconActionLabels = { 'return-price': 'اصلاح الأمر', 'return-qty': 'اصلاح الأمر', 'create-payment': 'تسجيل التسديد بعد التأكيد',
  'create-return': 'تسجيل الاسترجاع بعد التأكيد', 'create-return-multi': 'تسجيل الاسترجاع بعد التأكيد',
  'payment-mode': 'تصحيح طريقة الدفع بعد التأكيد', 'duplicate-payment': 'مراجعة العملية', 'duplicate-return': 'مراجعة العملية',
  'movement-combo': 'مراجعة الحركات', 'missing-purchase': 'فتح قائمة شراء', timeline: 'عرض العملية' };
const reconActionClass = type => ['return-price', 'return-qty', 'create-return', 'create-return-multi'].includes(type) ? 'red'
  : ['movement-combo', 'duplicate-payment', 'duplicate-return', 'timeline'].includes(type) ? 'n' : 'blue';
const reconConfidenceLabel = candidate => candidate.confidence === 'high' ? 'ثقة عالية'
  : candidate.confidence === 'medium' ? 'ثقة متوسطة' : candidate.confidence === 'low' ? 'تحتاج مراجعة' : 'احتمال';

function recordReconciliationDecision(tab, st, result, type, note, candidate = null) {
  const acc = me() || { id: null, name: '—' };
  const decision = { id: uid(), type, note: String(note || '').trim().slice(0, 1000), candidateType: candidate ? candidate.type : null,
    candidateTitle: candidate ? candidate.title : '', amount: candidate ? candidate.amount : null,
    difference: result.difference, expectedBefore: result.expectedBefore, referenceTs: result.chronology.referenceTs,
    at: Date.now(), date: dateStr(Date.now()), time: timeStr(Date.now()), employeeId: acc.id, employeeName: acc.name };
  st.reconciliationDecisions = Array.isArray(st.reconciliationDecisions) ? st.reconciliationDecisions : [];
  st.reconciliationDecisions.push(decision);
  return decision;
}

function reconcileInvoiceDocument(doc, override = {}) {
  const supplier = findSup(doc.supplierId);
  if (!supplier || !window.AccountReconciliation) return null;
  return AccountReconciliation.analyze({ supplier,
    invoice: { id: doc.id, ts: doc.ts, referenceTs: doc.invoiceTs || null, total: doc.total, discount: doc.discount || 0, pay: doc.pay,
      previousDebt: override.previousDebt !== undefined ? override.previousDebt : doc.previousDebt,
      currentDebt: override.currentDebt !== undefined ? override.currentDebt : doc.currentDebt,
      items: JSON.parse(JSON.stringify(doc.items || [])) },
    purchases: state.purchases, payments: state.payments, products: state.products, currency: cur(),
    ignore: doc.reconciliationIgnore || null });
}

const caseEsc = value => String(value == null ? '' : value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const caseLine = value => String(value == null ? '' : value).replace(/[\r\n]+/g, ' • ').trim().slice(0, 320);

function addCasePage(pages, heading, lines, images = []) {
  const clean = (Array.isArray(lines) ? lines : []).map(caseLine).filter(Boolean);
  const title = caseLine(heading).slice(0, 220);
  if (!clean.length && !images.length) return;
  if (!clean.length) { pages.push({ heading: title, lines: ['لا توجد بيانات نصية لهذه الصفحة'], images }); return; }
  for (let index = 0; index < clean.length; index += 10) {
    pages.push({ heading: index ? `${title} (تابع)` : title, lines: clean.slice(index, index + 10), images: index ? [] : images.slice(0, 8) });
  }
}

function reconciliationCaseTitle(data) {
  const supplier = data.supplier ? data.supplier.name : (data.doc && data.doc.supplierName) || (data.st && data.st.supplierName) || 'المذخر';
  const list = data.doc ? (data.doc.listNum || '') : (data.st && data.st.listNum) || '';
  return `ملف تدقيق حساب — ${supplier}${list ? ` • قائمة ${list}` : ''}`;
}

function buildReconciliationCasePages(data, images = []) {
  const pages = [];
  const result = data.result || {};
  const doc = data.doc || {};
  const st = data.st || {};
  const invoice = data.invoice || doc || {};
  const supplier = data.supplier || {};
  const evidence = data.evidence || {};
  const decisions = Array.isArray(data.decisions) ? data.decisions : [];
  const items = Array.isArray(invoice.items) ? invoice.items : [];
  const status = result.status === 'matched' ? 'مطابق' : result.status === 'missing' ? 'لم يُقرأ الدين السابق'
    : `${result.difference > 0 ? 'زيادة +' : 'نقصان −'}${fmt(Math.abs(result.difference || 0))} ${cur()}`;
  const sourceLabel = evidence.manual ? 'إدخال يدوي' : evidence.source === 'ocr' ? 'قراءة الماسح' : evidence.source || 'غير محدد';
  const reference = result.chronology && result.chronology.referenceTs;
  const timelineNet = Number(result.timelineNet || 0);

  addCasePage(pages, '١) خلاصة المطابقة', [
    `المذخر: ${supplier.name || doc.supplierName || '—'} • معرف المذخر: ${supplier.id || doc.supplierId || '—'}`,
    `القائمة: رقم ${invoice.listNum || doc.listNum || '—'} • نوع الحفظ: ${data.saved ? 'قائمة محفوظة' : 'مسودة قبل الحفظ'}`,
    `تاريخ الورقة: ${reference ? fmtDate(reference) + ' • ' + fmtTime(reference) : 'غير متوفر'} • تاريخ الحفظ: ${fmtDate(invoice.ts || Date.now())} • ${fmtTime(invoice.ts || Date.now())}`,
    `الموظف: ${invoice.employeeName || doc.employeeName || st.employeeName || me()?.name || '—'}`,
    `الحالة: ${status}`,
    `دين الورقة السابق: ${fmt(Number(result.previousDebt || 0))} ${cur()} • دين النظام قبل القائمة: ${fmt(Number(result.expectedBefore || 0))} ${cur()}`,
    `الفرق الموقّع: ${result.difference > 0 ? '+' : result.difference < 0 ? '−' : ''}${fmt(Math.abs(Number(result.difference || 0)))} ${cur()}`,
    `المتوقع بعد القائمة: ${fmt(Number(result.expectedAfter || 0))} ${cur()} • الدين الحالي المطبوع: ${result.currentDebt == null ? 'غير مقروء' : fmt(Number(result.currentDebt)) + ' ' + cur()}`,
    `فرق الدين الحالي: ${result.currentDifference == null ? 'غير محسوب' : (result.currentDifference > 0 ? '+' : result.currentDifference < 0 ? '−' : '') + fmt(Math.abs(Number(result.currentDifference))) + ' ' + cur()}`,
    `الدفع: ${invoice.pay === 'cash' ? 'كاش' : 'آجل'} • الإجمالي: ${fmt(Number(invoice.total || 0))} • الخصم: ${fmt(Number(invoice.discount || 0))} • عدد الأصناف: ${items.length}`,
    data.pending ? `حالة المزامنة: مسودة — يوجد ${data.pending} تعديل قوائم في طابور الرفع.` : 'حالة المزامنة: لا توجد تعديلات قوائم معلّقة في طابور الرفع.',
  ]);

  addCasePage(pages, '٢) شاهد الدين المطبوع', [
    `مصدر الشاهد: ${sourceLabel} • درجة الثقة: ${evidence.confidence || 'غير محددة'}${evidence.disputed ? ' • القارئان اختلفا' : ''}`,
    `النص المطبوع: ${evidence.text || 'غير متوفر'}`,
    `الدين السابق كما قُرئ: ${evidence.previousDebtRaw || '—'} • الدين الحالي كما قُرئ: ${evidence.currentDebtRaw || '—'}`,
    `صفحة الشاهد: ${evidence.page || 1}`,
    `النسخ الورقية المرفقة: ${images.length ? `أُرفقت ${images.length} صورة بهذا الملف` : 'لا توجد صور مرفقة — راجع النسخة الورقية من شاشة القائمة'}`,
    ...(Array.isArray(evidence.images) && evidence.images.length ? evidence.images.map((image, index) =>
      `بصمة صورة ${index + 1}: صفحة ${image.page || '—'} • ${image.sha256 || '—'}${image.paperId ? ` • نسخة ${image.paperId}` : ''}`) : ['لا توجد بصم صور محفوظة']),
    ...(Array.isArray(evidence.rawReads) && evidence.rawReads.length ? evidence.rawReads.map(read => `قارئ ${read.reader || '—'}: ${JSON.stringify(read.debt || {}).slice(0, 300)}`) : []),
  ], images);

  addCasePage(pages, '٣) المرجع الزمني وآخر قائمة مطابقة', [
    `أساس الحساب: ${result.chronology && result.chronology.basis === 'invoice' ? 'تاريخ الورقة المطبوع' : 'وقت الحفظ/التحليل'}`,
    result.anchor ? `آخر قائمة مطابقة: رقم ${result.anchor.listNum || '—'} • ${fmtDate(result.anchor.ts)} • دينها المطبوع ${fmt(Number(result.anchor.printedDebt || 0))} • فرقها وقتها ${fmt(Number(result.anchor.difference || 0))}` : 'لم يعثر النظام على قائمة مطابقة سابقة.',
    `مجموع الحركات بعد آخر مطابقة: ${timelineNet >= 0 ? '+' : '−'}${fmt(Math.abs(timelineNet))} ${cur()} • الفرق المتبقي: ${fmt(Math.abs(Number(result.residual || 0)))} ${cur()}`,
    result.summary || '',
    ...(Array.isArray(result.timeline) && result.timeline.length ? result.timeline.map((event, index) =>
      `${index + 1}. ${event.text} • ${event.effect >= 0 ? '+' : '−'}${fmt(Math.abs(event.effect))} • ${fmtDate(event.ts)} ${fmtTime(event.ts)} • قائمة/مستند ${event.listNum || event.docId || '—'}`) : ['لا توجد حركات مسجلة بعد آخر مطابقة.']),
  ]);

  const candidates = Array.isArray(result.candidates) ? result.candidates : [];
  addCasePage(pages, '٤) الاحتمالات والحلول المقترحة', candidates.length ? candidates.slice(0, 20).map((candidate, index) =>
    `${index + 1}. [${candidate.confidence === 'high' ? 'ثقة عالية' : candidate.confidence === 'medium' ? 'ثقة متوسطة' : 'تحتاج مراجعة'}] ${candidate.title} • أثر مقترح ${candidate.amount >= 0 ? '+' : '−'}${fmt(Math.abs(Number(candidate.amount || 0)))} ${cur()}${candidate.docId ? ` • مستند ${candidate.docId}` : ''}${Array.isArray(candidate.docIds) && candidate.docIds.length ? ` • مستندات ${candidate.docIds.join('، ')}` : ''} • ${candidate.detail}`) : ['لم ينتج النظام احتمالاً آمناً؛ يلزم مراجعة الورقة يدوياً.']);

  addCasePage(pages, '٥) سجل قرارات الصيدلي', decisions.length ? decisions.map((decision, index) =>
    `${index + 1}. ${decision.type === 'contact' ? 'مراسلة' : decision.type === 'wait' ? 'انتظار' : decision.type === 'fix' ? 'إصلاح مؤكد' : decision.type === 'export' ? 'تصدير ملف' : 'اختيار احتمال'} • ${fmtDate(decision.at)} ${fmtTime(decision.at)} • ${decision.employeeName || '—'}${decision.candidateTitle ? ` • ${decision.candidateTitle}` : ''} • ${decision.note || 'بلا سبب'}`) : ['لا توجد قرارات مسجلة لهذه القائمة.']);

  const history = Array.isArray(supplier.openingDebtHistory) ? supplier.openingDebtHistory.slice(-8) : [];
  addCasePage(pages, '٦) سلامة الوثيقة والسجل', [
    `معرّف القائمة: ${doc.id || invoice.id || '—'}`,
    `عدد الأصناف: ${items.length}${items.length ? ' • ' + items.slice(0, 10).map(item => `${item.name || findProd(item.productId)?.brandName || '—'} ×${fmt(item.qty || 0)}`).join('، ') : ''}`,
    `النسخ المحفوظة للقائمة: ${doc.version || 1} • آخر تعديل: ${doc.editedAt ? fmtDate(doc.editedAt) + ' ' + fmtTime(doc.editedAt) + ' • ' + (doc.editedBy || '—') : 'لا تعديل مسجل'}`,
    doc.reconciliationFix ? `آخر إصلاح: ${doc.reconciliationFix.type || '—'} • ${fmtDate(doc.reconciliationFix.at)} • ${doc.reconciliationFix.confirmedByName || '—'} • ${doc.reconciliationFix.reason || '—'}` : 'لم ينفّذ هذا المستند إصلاحاً من شاشة المطابقة.',
    `النسخ الورقية: ${(doc.papers || evidence.paperIds || []).length || images.length ? (doc.papers || evidence.paperIds || []).map(id => id).slice(0, 8).join('، ') || 'مضمنة في الملف' : 'لا توجد'}`,
    `جهاز التصدير: ${DEVICE_ID} • المزامنة: ${Sync.ready ? 'Firebase مهيأ' : 'محلي/غير مهيأ'}`,
    history.length ? `سجل الرصيد الافتتاحي (${history.length} من آخر ${supplier.openingDebtHistory.length}):` : 'لا يوجد سجل تعديلات رصيد افتتاحي محفوظ لهذا المذخر.',
    ...history.map(entry => `• ${fmtDate(entry.at)} ${fmtTime(entry.at)}: من ${fmt(entry.previousOpening || 0)} إلى ${fmt(entry.newOpening || 0)} • ${entry.employeeName || '—'} • ${entry.reason || '—'}`),
    `صُدِّر الملف: ${fmtDate(Date.now())} • ${fmtTime(Date.now())}`,
  ]);

  return pages;
}

function buildReconciliationCaseHtml(data, images = []) {
  const pages = buildReconciliationCasePages(data, images);
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${caseEsc(reconciliationCaseTitle(data))}</title><style>
body{font-family:Tahoma,Arial,sans-serif;color:#0f172a;background:#fff;margin:24px;line-height:1.8}h1{font-size:22px;color:#065f46;border-bottom:3px solid #16a34a;padding-bottom:10px}h2{font-size:15px;color:#065f46;margin:18px 0 8px}p{font-size:13px;margin:6px 0}img{max-width:100%;border:1px solid #cbd5e1;border-radius:8px;margin-top:10px}@media print{body{margin:0}h1,h2{break-after:avoid}section{break-inside:avoid}}</style></head><body><h1>${caseEsc(reconciliationCaseTitle(data))}</h1><p>${caseEsc(data.sub || '')}</p>${pages.map(page => `<section><h2>${caseEsc(page.heading)}</h2>${page.lines.map(line => `<p>${caseEsc(line)}</p>`).join('')}${page.images.map(image => `<img src="data:${caseEsc(image.mime)};base64,${caseEsc(image.data)}" alt="نسخة ورقية">`).join('')}</section>`).join('')}</body></html>`;
}

function reconciliationCaseImage(dataUrl) {
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/i.exec(String(dataUrl || ''));
  return m ? { mime: 'image/' + m[1].toLowerCase().replace('+', ''), data: m[2] } : null;
}

function downloadReconciliationCaseFile(data, pages, images) {
  const blob = new Blob([buildReconciliationCaseHtml(data, images)], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: `${data.fileName || 'تدقيق-حساب'}.html` });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 15000);
}

async function exportReconciliationCase(input) {
  const doc = input.doc || null;
  const st = input.st || null;
  const supplier = input.supplier || findSup((doc && doc.supplierId) || (st && st.supplierId));
  if (!supplier) return toast('اختر المذخر قبل تصدير ملف التدقيق', 'r');
  let result = input.result;
  if (!result) result = doc ? reconcileInvoiceDocument(doc) : (st && st.items ? AccountReconciliation.analyze({ supplier,
    invoice: reconciliationInvoice(st, 'draft:' + (input.tab && input.tab.id || 'draft')), purchases: state.purchases, payments: state.payments, products: state.products, currency: cur() }) : null);
  if (!result) return toast('لا يوجد تحليل حساب لهذا المستند', 'r');
  const evidence = doc ? { ...(doc.debtEvidenceRef || {}), text: doc.debtEvidence || '', previousDebtRaw: doc.previousDebtRaw || '', currentDebtRaw: doc.currentDebtRaw || '' } : reconciliationEvidence(st || {});
  const decisions = doc ? (Array.isArray(doc.reconciliationDecisions) ? doc.reconciliationDecisions : []) : (st && Array.isArray(st.reconciliationDecisions) ? st.reconciliationDecisions : []);
  const paperIds = [...new Set([...((doc && doc.papers) || []), ...((evidence.images || []).map(image => image.paperId).filter(Boolean))])].filter(Boolean);
  const images = [];
  for (const id of paperIds.slice(0, 8)) {
    try {
      const paper = await Paper.get(id);
      const image = reconciliationCaseImage(paper && paper.dataUrl);
      if (image) images.push(image);
    } catch (_) {}
  }
  /* المسودة: صورة الماسح لم تُربق بقائمة محفوظة بعد — تُقرأ من ذاكرة التبويب مباشرة */
  if (!doc) for (const paper of (Array.isArray(st && st.papers) ? st.papers : [])) {
    if (images.length >= 8) break;
    const image = reconciliationCaseImage(paper && paper.dataUrl);
    if (image) images.push(image);
  }
  const pending = st && !doc ? (await DB.all('outbox').catch(() => [])).filter(e => e.store === 'purchases').length : 0;
  const data = { saved: !!doc, doc, st, supplier, invoice: doc || reconciliationInvoice(st || {}, 'draft:' + (input.tab && input.tab.id || 'draft')), result, evidence, decisions, sub: `${state.settings.pharmacyName || 'صيدلية درب الشفاء'} • ${fmtDate(Date.now())} ${fmtTime(Date.now())} • ${result.status === 'matched' ? 'مطابق' : 'فرق ' + (result.difference > 0 ? '+' : '−') + fmt(Math.abs(result.difference || 0))}`, fileName: `تدقيق-${supplier.name}-${doc ? doc.listNum || 'draft' : st?.listNum || 'draft'}-${dateStr()}`, pending };
  const pages = buildReconciliationCasePages(data, images);
  if (window.desktop && window.desktop.pdf && window.desktop.pdf.export) {
    let res;
    try { res = await window.desktop.pdf.export({ fileName: data.fileName, title: reconciliationCaseTitle(data), sub: data.sub, pages }); }
    catch (error) { res = { ok: false, reason: String(error && error.message || error) }; }
    if (!res || !res.ok) { if (String(res && res.reason || '') !== 'canceled') toast('تعذّر إنشاء ملف التدقيق: ' + (res && res.reason || 'خطأ غير معروف'), 'r'); return false; }
    toast(`نُشئ ملف التدقيق «${data.fileName}.pdf»`);
  } else {
    downloadReconciliationCaseFile(data, pages, images);
    toast('نُزّل ملف التدقيق بصيغة HTML — استخدم تطبيق سطح المكتب للحصول على PDF');
  }
  const decision = { id: uid(), type: 'export', note: `صُدِّر ملف تدقيق الحساب بتاريخ ${fmtDate(Date.now())} ${fmtTime(Date.now())} للرجوع إليه مع المذخر.`, candidateType: 'export',
    candidateTitle: 'ملف تدقيق الحساب', amount: result.difference, difference: result.difference, expectedBefore: result.expectedBefore, referenceTs: result.chronology.referenceTs,
    at: Date.now(), date: dateStr(), time: timeStr(), employeeId: (me() || {}).id || null, employeeName: (me() || {}).name || '—' };
  if (doc) await ActionHistory.perform('تصدير ملف تدقيق حساب', null, async () => {
    doc.reconciliationDecisions = Array.isArray(doc.reconciliationDecisions) ? doc.reconciliationDecisions : [];
    doc.reconciliationDecisions.push(decision); await save('purchases', doc); refreshActiveTab();
  });
  else if (st) { st.reconciliationDecisions = Array.isArray(st.reconciliationDecisions) ? st.reconciliationDecisions : []; st.reconciliationDecisions.push(decision); if (input.tab) renderTabContent(input.tab); }
  return true;
}

function renderReconciliationPanel(tab, host) {
  const st = tab.state;
  const draw = () => {
    host.innerHTML = '';
    if (!st.debtCaptured && st.previousDebt === null && st.previousDebt === undefined) { host.hidden = true; return; }
    host.hidden = false;
    const box = h('div', { class: 'recon-panel' });
    const sup = st.supplierId ? findSup(st.supplierId) : null;
    if (!sup) {
      box.append(h('div', { class: 'recon-title' }, h('span', { html: icon('receipt') }), 'تحليل حساب المذخر'),
        h('div', { class: 'recon-muted' }, 'اختر المذخر المطابق لاسم الورقة لعرض المطابقة وتحليل الفرق.'));
      host.append(box); return;
    }
    const previousInput = moneyInput({ value: st.previousDebt === null || st.previousDebt === undefined ? '' : st.previousDebt, placeholder: 'الدين السابق', min: 0 });
    const currentInput = moneyInput({ value: st.currentDebt === null || st.currentDebt === undefined ? '' : st.currentDebt, placeholder: 'الدين الحالي', min: 0 });
    const applyDebt = () => {
      st.previousDebt = AccountReconciliation.num(previousInput.value); st.currentDebt = AccountReconciliation.num(currentInput.value);
      st.previousDebtRaw = previousInput.value; st.currentDebtRaw = currentInput.value; st.debtCaptured = true;
      st.debtManual = true;
      if (st.debtEvidenceRef) st.debtEvidenceRef = { ...st.debtEvidenceRef, source: 'manual', confidence: 'manual' };
      st.reconciliation = null; draw();
    };
    previousInput.addEventListener('change', applyDebt); currentInput.addEventListener('change', applyDebt);
    box.append(h('div', { class: 'recon-title' }, h('span', { html: icon('receipt') }), 'تحليل حساب المذخر', h('span', { class: 'recon-party' }, sup.name)));
    if (st.previousDebt === null || st.previousDebt === undefined) {
      box.append(h('div', { class: 'recon-muted' }, 'لم يظهر الدين السابق في القراءة. أدخله من الصورة ثم اضغط «تحليل الحساب».'),
        h('div', { class: 'recon-inputs' }, h('label', {}, 'الدين السابق', previousInput), h('label', {}, 'الدين الحالي', currentInput)),
        h('button', { class: 'btn b', onclick: applyDebt }, 'تحليل الحساب'));
      host.append(box); return;
    }
    const invoice = reconciliationInvoice(st, 'draft:' + tab.id);
    const result = AccountReconciliation.analyze({ supplier: sup, invoice, purchases: state.purchases, payments: state.payments, products: state.products, currency: cur(), ignore: st.reconciliationIgnore || null });
    st.reconciliation = result;
    box.append(h('div', { class: 'recon-summary' }, result.chronology.basis === 'invoice'
      ? `المطابقة محسوبة حتى تاريخ القائمة المطبوع: ${fmtDate(invoice.referenceTs)} • ${fmtTime(invoice.referenceTs)}. الحركات المسجلة بعد هذا التاريخ لا تدخل في الرصيد السابق.`
      : 'تاريخ القائمة غير متاح؛ المطابقة محسوبة حتى وقت الاستيراد، وقد تتأثر بالحركات اللاحقة.'));
    const evidence = reconciliationEvidence(st);
    const confidenceText = { high: 'ثقة عالية بالقراءة', medium: 'ثقة متوسطة بالقراءة', low: 'ثقة منخفضة — راجع الصورة', manual: 'إدخال يدوي' }[evidence.confidence] || 'درجة الثقة غير محددة';
    const evidenceImage = Array.isArray(evidence.images) ? evidence.images.find(image => image.page === evidence.page) : null;
    box.append(h('details', { class: 'recon-details' }, h('summary', {}, 'شاهد الدين ودرجة الثقة'),
      h('div', {}, `${confidenceText}${evidence.disputed ? ' — القارئان اختلفا' : ''}`,
        h('div', {}, `مصدر الشاهد: ${evidence.manual ? 'إدخال يدوي' : 'قراءة الماسح'} • صفحة ${evidence.page || 1} من القائمة`),
        evidenceImage && evidenceImage.sha256 ? h('div', { dir: 'ltr', class: 'recon-hash' }, `${evidenceImage.sha256.startsWith('fnv1a-') ? 'بصمة الصورة' : 'SHA-256'}: ${evidenceImage.sha256}`) : null,
        evidence.text ? h('div', { dir: 'auto' }, evidence.text) : null)));
    const matched = result.status === 'matched';
    box.append(h('div', { class: 'recon-status ' + (matched ? 'ok' : 'bad') },
      h('span', { class: 'recon-mark' }, matched ? '✓' : '!'),
      h('div', {}, h('b', {}, matched ? 'الحساب مطابق' : 'يوجد فرق في الحساب'),
        h('p', {}, matched ? 'الدين السابق على الورقة مطابق لرصيد النظام قبل القائمة.' : `دين المذخر ${result.difference > 0 ? 'أعلى' : 'أقل'} من النظام بمقدار ${fmt(Math.abs(result.difference))} ${cur()}.`))));
    box.append(h('div', { class: 'recon-grid' },
      h('div', {}, h('small', {}, 'دين الورقة'), h('b', {}, fmt(result.previousDebt))),
      h('div', {}, h('small', {}, 'دين النظام'), h('b', {}, fmt(result.expectedBefore))),
      h('div', { class: result.difference > 0 ? 'up' : result.difference < 0 ? 'down' : '' }, h('small', {}, 'الفرق'), h('b', {}, `${result.difference > 0 ? '+' : result.difference < 0 ? '−' : ''}${fmt(Math.abs(result.difference))}`))));
    if (result.currentDifference !== null && Math.abs(result.currentDifference) >= 0.005)
      box.append(h('div', { class: 'recon-warning' }, `الدين الحالي المطبوع يختلف عن المتوقع بعد القائمة بمقدار ${fmt(Math.abs(result.currentDifference))} ${cur()} — راجع الرقمين والصورة.`));
    if (result.anchor) box.append(h('div', { class: 'recon-section' }, h('b', {}, 'آخر قائمة مطابقة'),
      h('span', {}, `قائمة ${result.anchor.listNum || '—'} • ${fmtDate(result.anchor.ts)} • دينها السابق ${fmt(result.anchor.printedDebt)}`)));
    if (result.timeline.length) box.append(h('div', { class: 'recon-section' }, h('b', {}, 'الحركات بعد آخر مطابقة'),
      h('div', { class: 'recon-timeline' }, result.timeline.map(event => h('span', {}, `${event.text}: ${event.effect >= 0 ? '+' : '−'}${fmt(Math.abs(event.effect))}`)))));
    if (!matched) {
      box.append(h('div', { class: 'recon-section' }, h('b', {}, 'التحليل والاحتمالات'),
        h('p', { class: 'recon-summary' }, result.summary)));
      const actions = (result.candidates || []).filter((candidate, index, list) =>
        list.findIndex(x => reconCandidateKey(x) === reconCandidateKey(candidate)) === index).slice(0, 10);
      actions.forEach(candidate => {
        const label = reconActionLabels[candidate.type];
        box.append(h('div', { class: 'recon-cause' }, h('div', {}, h('b', {}, candidate.title),
          h('span', { class: 'recon-chip ' + (candidate.confidence || 'low') }, `${reconConfidenceLabel(candidate)} • ${candidate.amount >= 0 ? '+' : '−'}${fmt(Math.abs(candidate.amount))} ${cur()}`),
          h('p', {}, candidate.detail)),
          label ? h('button', { class: 'mini-btn ' + reconActionClass(candidate.type), onclick: () => applyReconciliationFix(tab, candidate) }, label) : null));
      });
      if (!actions.length) box.append(h('div', { class: 'recon-muted' }, 'لا يوجد إجراء آمن مؤكد. راجع صورة القائمة وكشف حساب المذخر قبل أي تعديل.'));
    }
    box.append(h('div', { class: 'recon-footer' },
      h('button', { class: 'mini-btn blue', title: 'ملف PDF/HTML بالفرق والاحتمالات وشاهد الدين وسجل القرارات', onclick: () => exportReconciliationCase({ tab, st, result }) },
        h('span', { html: icon('download') }), 'ملف التدقيق'),
      result.status === 'matched' || Math.abs(result.difference) >= RECON_IGNORE_LIMIT ? null
        : h('button', { class: 'mini-btn g', title: `الفرق أقل من ${fmt(RECON_IGNORE_LIMIT)} — سجّل سبباً واعتبر الحساب مطابقاً`, onclick: () => ignoreReconciliationDifference(tab, result, null) }, 'تجاهل الفرق ومطابقة الحساب'),
      result.status === 'matched' ? null
        : h('button', { class: 'mini-btn n', onclick: () => saveReconciliationDecisionPrompt(tab, 'wait') }, 'انتظار ومراقبة'),
      result.status === 'matched' ? null
        : h('button', { class: 'mini-btn n', onclick: () => saveReconciliationDecisionPrompt(tab, 'contact') }, 'مراسلة المذخر')));
    box.append(h('details', { class: 'recon-details' }, h('summary', {}, 'مراجعة أرقام الدين يدوياً'),
      h('div', { class: 'recon-inputs' }, h('label', {}, 'الدين السابق', previousInput), h('label', {}, 'الدين الحالي', currentInput))));
    if (st.debtEvidence) box.append(h('details', { class: 'recon-details' }, h('summary', {}, 'النص المطبوع للدين'), h('div', { dir: 'auto' }, st.debtEvidence)));
    const decisions = Array.isArray(st.reconciliationDecisions) ? st.reconciliationDecisions : [];
    if (decisions.length) box.append(h('details', { class: 'recon-details' }, h('summary', {}, `سجل القرارات (${decisions.length})`),
      decisions.slice().reverse().map(decision => h('div', { class: 'recon-decision' },
        h('b', {}, `${decision.type === 'contact' ? 'مراسلة المذخر' : decision.type === 'wait' ? 'انتظار ومراقبة' : decision.type === 'fix' ? 'إصلاح مؤكد' : decision.type === 'export' ? 'تصدير ملف تدقيق' : decision.type === 'ignore' ? 'تجاهل فرق ومطابقة' : 'اختيار احتمال'} — ${fmtDate(decision.at)} • ${fmtTime(decision.at)}`),
        h('span', {}, `${decision.employeeName || '—'}${decision.candidateTitle ? ' • ' + decision.candidateTitle : ''}`),
        h('p', {}, decision.note)))));
    host.append(box);
  };
  st.drawReconciliation = draw;
  draw();
}

const RECON_IGNORE_LIMIT = 5000;
async function ignoreReconciliationDifference(tab, result, doc) {
  if (!result || result.status !== 'mismatch' || Math.abs(result.difference) >= RECON_IGNORE_LIMIT) return;
  const note = await promptBox('تجاهل الفرق ومطابقة الحساب', { placeholder: 'سبب التجاهل: تأكيد شفوي من المذخر، تسوية ورقية، فرق مقبول…', okLabel: 'تجاهل ومطابقة' });
  if (!note || note.trim().length < 4) return toast('اكتب سبباً واضحاً لتجاهل الفرق (4 أحرف على الأقل)', 'r');
  const acc = me() || { id: null, name: '—' };
  const ignore = { difference: result.difference, at: Date.now(), by: acc.id, byName: acc.name, reason: note.trim() };
  await ActionHistory.perform('تجاهل فرق مطابقة حساب', tab, async () => {
    if (doc) {
      doc.reconciliationIgnore = ignore;
      doc.reconciliationDecisions = Array.isArray(doc.reconciliationDecisions) ? doc.reconciliationDecisions : [];
      doc.reconciliationDecisions.push({ id: uid(), type: 'ignore', note: note.trim(), at: ignore.at, employeeName: acc.name, difference: ignore.difference });
      doc.reconciliation = reconcileInvoiceDocument(doc);
      await save('purchases', doc); refreshActiveTab();
    } else if (tab && tab.state) {
      tab.state.reconciliationIgnore = ignore;
      recordReconciliationDecision(tab, tab.state, result, 'ignore', note.trim());
      renderTabContent(tab);
    }
  });
  toast('سُجل تجاهل الفرق وصار الحساب مطابقاً — السبب محفوظ مع القائمة', 'g');
}

async function saveReconciliationDecisionPrompt(tab, type) {
  const title = type === 'contact' ? 'سبب مراسلة المذخر' : 'سبب الانتظار والمراقبة';
  const note = await promptBox(title, { placeholder: 'اكتب ما لاحظته أو ما تنتظر تأكيده…', okLabel: 'حفظ القرار' });
  if (!note || note.trim().length < 4) return toast('اكتب سبباً واضحاً للقرار (4 أحرف على الأقل)', 'r');
  await ActionHistory.perform('حفظ قرار مطابقة حساب', tab, async () => {
    recordReconciliationDecision(tab, tab.state, tab.state.reconciliation, type, note);
    renderTabContent(tab);
  });
  toast('حُفظ القرار وسببه مع القائمة — لم يتغير الحساب', 'g');
}

async function confirmReconciliationFix(message, requiresReason) {
  if (!requiresReason) return confirmBox(message, { danger: true, okLabel: 'تأكيد الإصلاح', icon: 'refresh' });
  return new Promise(resolve => {
    const reason = h('textarea', { class: 'recon-reason', placeholder: 'سبب الإصلاح: ماذا تأكدت منه من الصورة أو السند أو العدد الفعلي؟', minlength: 4, maxlength: 1000 });
    const modal = openModal({ title: 'تأكيد إصلاح كمية الاسترجاع', icon: 'refresh',
      body: h('div', {}, h('p', { style: { fontWeight: 800, lineHeight: 1.8 } }, message),
        h('label', { class: 'recon-reason-label' }, 'سبب التأكيد (إلزامي)', reason),
        h('div', { class: 'recon-reason-error', hidden: true }, 'اكتب سبباً واضحاً قبل تأكيد تعديل الكمية.')),
      actions: [
        { label: 'إلغاء', cls: 'n', onClick: close => { resolve(null); close(); } },
        { label: 'تأكيد الإصلاح', cls: 'r', onClick: close => {
          const value = reason.value.trim();
          if (value.length < 4) { modal.box.querySelector('.recon-reason-error').hidden = false; reason.focus(); return; }
          resolve(value); close();
        } },
      ],
      onClose: () => resolve(null),
    });
  });
}

function openMovementComboReview(tab, supplier, candidate) {
  const rows = (candidate.docs || []).map(entry => {
    const purchase = state.purchases.find(p => p.id === entry.id && !p.deleted);
    const payment = state.payments.find(p => p.id === entry.id && !p.deleted);
    const doc = purchase || payment;
    return doc ? { ...entry, purchase: !!purchase, doc } : null;
  }).filter(Boolean);
  if (!rows.length) return toast('الحركات المقترحة لم تعد موجودة — أعد التحليل', 'r');
  const body = h('div', { class: 'recon-review' },
    h('p', { class: 'recon-warning' }, 'هذه المراجعة لا تحذف ولا تعدّل أي مستند تلقائياً. افتح كل حركة وقارنها بالسند والورقة قبل اتخاذ القرار.'),
    ...rows.map(row => h('div', { class: 'recon-cause' }, h('div', {}, h('b', {}, row.label),
      h('p', {}, `${row.purchase ? 'قائمة/استرجاع' : 'تسديد'} • ${fmtDate(row.doc.ts)} ${fmtTime(row.doc.ts)} • أثر مقترح ${row.amount >= 0 ? '+' : '−'}${fmt(Math.abs(row.amount))} ${cur()}`)),
      h('button', { class: 'mini-btn blue', onclick: () => { if (row.purchase) openTab('editpurch', { purchaseId: row.doc.id, readonly: true }); else openTab('statement', { state: { f: { supplier: supplier.id } } }); } }, 'فتح السند'))));
  return openModal({ title: `مراجعة ${rows.length} حركات قد تفسّر الفرق`, icon: 'receipt', body,
    actions: [{ label: 'إغلاق المراجعة', cls: 'n', onClick: close => close() }] });
}

function applyReconciliationFix(tab, candidate) {
  return ActionHistory.perform('إصلاح مطابقة حساب مذخر', tab, () => applyReconciliationFixRaw(tab, candidate));
}
async function applyReconciliationFixRaw(tab, candidate) {
  const st = tab.state;
  const supplier = findSup(st.supplierId);
  if (!supplier) return toast('اختر المذخر أولاً', 'r');
  if (candidate.type === 'missing-purchase') {
    const target = openTab('purchase', { state: { supplierId: supplier.id, previousDebt: st.previousDebt, debtCaptured: true,
      currentDebt: st.currentDebt, previousDebtRaw: st.previousDebtRaw, currentDebtRaw: st.currentDebtRaw, debtEvidence: st.debtEvidence,
      debtEvidenceRef: st.debtEvidenceRef, debtManual: st.debtManual, debtDisputed: st.debtDisputed } });
    activateTab(target.id); return;
  }
  if (candidate.type === 'movement-combo') return openMovementComboReview(tab, supplier, candidate);
  if (candidate.type === 'timeline' || candidate.type === 'duplicate-payment' || candidate.type === 'duplicate-return') {
    const doc = state.purchases.find(p => p.id === candidate.docId) || state.payments.find(p => p.id === candidate.docId);
    if (doc) openTab(state.purchases.includes(doc) ? 'editpurch' : 'statement', state.purchases.includes(doc) ? { purchaseId: doc.id, readonly: true } : { state: { f: { supplier: supplier.id } } });
    return;
  }
  const fresh = AccountReconciliation.analyze({ supplier,
    invoice: reconciliationInvoice(st, 'draft:' + tab.id), purchases: state.purchases, payments: state.payments, products: state.products, currency: cur(), ignore: st.reconciliationIgnore || null });
  const current = (fresh.candidates || []).find(c => reconCandidateKey(c) === reconCandidateKey(candidate) && c.type === candidate.type && AccountReconciliation.near(c.amount, candidate.amount));
  if (!current) return toast('تغير الحساب أو تغيرت القراءة — أعد التحليل قبل الإصلاح', 'r');
  const messages = {
    'return-price': `سيُعدل سعر ارتجاع الصنف إلى سعر شرائه السابق (${fmt(current.costBase)}) ويُعاد حساب الدين والمخزن. متابعة؟`,
    'return-qty': `ستُعدل كمية ارتجاع الصنف إلى ${fmt(current.qtyBase)} وحدة صغرى ويُعاد حساب الدين والمخزن. متابعة؟`,
    'create-payment': `سيُسجل تسديداً بقيمة ${fmt(current.paymentAmount)} ${cur()} على حساب المذخر بعد التأكد من وجود سند حقيقي. متابعة؟`,
    'create-return': `سيُسجل استرجاع شراء بقيمة ${fmt(current.paymentAmount)} ${cur()} ويُنقص المخزون والدين بعد التأكد من العدد الفعلي. متابعة؟`,
    'create-return-multi': `سيُسجل استرجاع متعدد الأصناف (${(current.items || []).length} أصناف) بقيمة ${fmt(current.paymentAmount)} ${cur()} من ${(current.sourceListNum || 'قوائم سابقة')}. راجع العدد الفعلي والمخزون قبل التأكيد. متابعة؟`,
    'payment-mode': 'ستتحول القائمة من كاش إلى آجل ويُعاد حساب دين المذخر. متابعة؟'
  };
  const requiresReason = ['return-qty', 'create-return', 'create-return-multi'].includes(current.type);
  const reason = await confirmReconciliationFix(messages[current.type] || 'تأكيد الإجراء؟', requiresReason);
  if (!reason) return;
  if (current.type === 'create-return' || current.type === 'create-return-multi') {
    const shortage = returnStockError(current.items);
    if (shortage) return toast(shortage, 'r');
  }
  if (current.type === 'return-price' || current.type === 'return-qty') {
    const targetDoc = state.purchases.find(p => p.id === current.docId && !p.deleted);
    const targetLine = targetDoc && (targetDoc.items || [])[current.lineIndex];
    const targetProduct = targetLine && findProd(targetLine.productId);
    if (!targetDoc || !targetLine || targetLine.productId !== current.productId || !targetProduct)
      return toast('سطر الاسترجاع تغير — أعد التحليل', 'r');
    const oldQty = AccountReconciliation.lineQtyBase(targetLine);
    const newQty = current.type === 'return-price' ? oldQty : current.qtyBase;
    if (newQty > oldQty && returnStockError([{ ...targetLine, qtyBase: newQty - oldQty, qty: (newQty - oldQty) / (unitFactor(targetProduct, targetLine.unitIdx) || 1) }]))
      return toast('المخزون لا يكفي لزيادة كمية الاسترجاع', 'r');
  }
  return ActionHistory.perform('إصلاح مطابقة حساب مذخر', tab, async () => {
    const acc = me() || { id: null, name: '—' };
    if (current.type === 'create-payment') {
      const ts = Date.now();
      const payment = { id: uid(), supplierId: supplier.id, supplierName: supplier.name, kind: 'payment', amount: current.paymentAmount, discount: 0,
        employeeId: acc.id, employeeName: acc.name, ts, date: dateStr(ts), time: timeStr(ts), deviceId: DEVICE_ID,
        reconciliationSource: fresh.invoiceId, reconciliationDifference: fresh.difference };
      await save('payments', payment); await recomputeSupplierDebt(supplier.id);
    } else if (current.type === 'create-return' || current.type === 'create-return-multi') {
      const items = (current.items || []).map(it => {
        const p = findProd(it.productId); if (!p) return null;
        const ui = Math.max(0, Math.min((p.units || []).length - 1, +it.unitIdx || 0));
        const factor = unitFactor(p, ui) || 1, qtyBase = AccountReconciliation.r2(Math.max(0, +it.qtyBase || (+it.qty || 0) * factor));
        const costBase = AccountReconciliation.r2(Math.max(0, +it.costBase || 0));
        if (qtyBase <= 0 || costBase <= 0) return null;
        return { ...it, productId: p.id, name: String(it.name || '').trim() || p.brandName, unitIdx: ui,
          unitName: (p.units && p.units[ui] && p.units[ui].name) || it.unitName || 'قطعة',
          qty: Math.round(qtyBase / factor * 10000) / 10000, qtyBase, costBase, buyPrice: AccountReconciliation.r2(costBase * factor), total: AccountReconciliation.r2(costBase * qtyBase) };
      }).filter(Boolean);
      if (!items.length || items.length !== (current.items || []).length) return toast('بعض أصناف الاسترجاع لم تعد صالحة — أعد التحليل', 'r');
      const total = AccountReconciliation.r2(items.reduce((sum, it) => sum + it.total, 0));
      if (!AccountReconciliation.near(total, current.paymentAmount)) return toast('قيمة أصناف الاسترجاع لم تعد تطابق الفرق بعد التحديث — أعد التحليل', 'r');
      const shortage = returnStockError(items);
      if (shortage) return toast(shortage, 'r');
      const ts = Date.now();
      const doc = { id: uid(), type: 'return', version: 1, versions: [], supplierId: supplier.id, supplierName: supplier.name,
        listNum: Math.max(1, ...state.purchases.map(p => +p.listNum || 0)) + 1, items, discount: 0, total, pay: 'credit',
        employeeId: acc.id, employeeName: acc.name, ts, date: dateStr(ts), time: timeStr(ts), deviceId: DEVICE_ID,
        reconciliationSource: fresh.invoiceId, reconciliationDifference: fresh.difference, reconciliationCandidateType: current.type };
      await save('purchases', doc);
      const before = captureProductStock(items); await applyPurchaseStockLines(items, -1);
      await notifyStocktakeChange({ store: 'purchases', id: doc.id, type: 'return', operation: 'create', version: 1, ts, listNum: doc.listNum, party: supplier.name }, before);
      await recomputeSupplierDebt(supplier.id);
    } else {
      const doc = state.purchases.find(p => p.id === current.docId && !p.deleted);
      if (!doc) return toast('القائمة لم تعد موجودة — أعد التحليل', 'r');
      if (current.type === 'payment-mode') {
        doc.pay = 'credit'; doc.version = (+doc.version || 1) + 1;
      } else {
        const oldLine = (doc.items || [])[current.lineIndex];
        const product = findProd(current.productId);
        if (!oldLine || oldLine.productId !== current.productId || !product) return toast('سطر الاسترجاع تغير — أعد التحليل', 'r');
        const oldQty = AccountReconciliation.lineQtyBase(oldLine);
        const newQty = current.type === 'return-price' ? oldQty : current.qtyBase;
        if (newQty > oldQty && returnStockError([{ ...oldLine, qtyBase: newQty - oldQty, qty: (newQty - oldQty) / (unitFactor(product, oldLine.unitIdx) || 1) }]))
          return toast('المخزون لا يكفي لزيادة كمية الاسترجاع', 'r');
        const versions = Array.isArray(doc.versions) ? doc.versions : (doc.versions = []);
        versions.push({ items: JSON.parse(JSON.stringify(doc.items || [])), total: doc.total, discount: doc.discount, pay: doc.pay, version: doc.version });
        const factor = unitFactor(product, oldLine.unitIdx) || 1;
        if (current.type === 'return-price') {
          const oldCost = purchaseLineCostBase(oldLine, product);
          const value = ensurePurchaseValueBase(product) - (current.costBase - oldCost) * oldQty;
          product.purchaseValueBase = value;
          product.purchasePriceTop = product.stockBase > 0 ? Math.round(value / product.stockBase * (baseFactor(product) || 1) * 100) / 100 : 0;
        } else adjustPurchaseStockValue(product, -(newQty - oldQty), current.costBase, { expiry: current.expiry || '', batchId: current.batchId || '' });
        oldLine.qty = Math.round(newQty / factor * 10000) / 10000; oldLine.qtyBase = newQty;
        /* المجموع يُحسب من السعر الصغرى الدقيق — تقريب سعر وحدة العرض قبل الضرب كان يولّد فروقاً مثل 0.25 */
        oldLine.costBase = current.costBase; oldLine.buyPrice = Math.round(current.costBase * factor * 100) / 100; oldLine.total = AccountReconciliation.r2(current.costBase * newQty);
        doc.total = AccountReconciliation.r2(Math.max(0, (doc.items || []).reduce((sum, line) => sum + (+line.total || 0), 0) - (+doc.discount || 0)));
        doc.version = (+doc.version || 1) + 1; await save('products', product);
      }
      doc.editedAt = Date.now(); doc.editedBy = acc.name;
      doc.reconciliationFix = { at: doc.editedAt, sourceInvoiceId: fresh.invoiceId, type: current.type,
        reason: typeof reason === 'string' ? reason : 'تأكيد الصيدلي', confirmedBy: acc.id, confirmedByName: acc.name };
      await save('purchases', doc); await recomputeSupplierDebt(supplier.id);
    }
    recordReconciliationDecision(tab, st, fresh, 'fix', typeof reason === 'string' ? reason : 'أُكد الإجراء من الصورة أو السند بعد مراجعة التحليل.', current);
    st.reconciliation = null; renderTabContent(tab); renderSideNav();
    toast('تم الإصلاح وأُعيد حساب الدين والمخزن — راجع المطابقة الجديدة', 'g');
  });
}

/* ───────────────────────── 20) المخزن ───────────────────────── */
function renderInventory(tab) {
  const st = tab.state;
  st.f = st.f || { q: '', sortKey: 'sequence', sortDir: 1 };
  if (st.f.sortKey === 'createdAt') st.f.sortKey = 'sequence';
  const page = h('div', { class: 'page' });
  page.append(h('div', { class: 'page-head' },
    h('div', { class: 'page-title' }, h('span', { html: icon('store') }), 'المخزن'),
    h('div', { class: 'spacer' }),
    h('button', { class: 'btn g', onclick: () => openTab('product') }, h('span', { html: icon('plus') }), 'إضافة صنف')));
  const qInp = h('input', { type: 'text', placeholder: 'بحث سريع بالاسم أو الباركود…', value: st.f.q });
  qInp.addEventListener('input', () => { st.f.q = qInp.value; draw(); });
  page.append(h('div', { class: 'filter-bar' }, h('div', { class: 'f-group', style: { flex: 1 } }, h('span', { html: icon('search') }), qInp)));
  const bodyBox = h('div', { class: 'page-body' });
  const footBox = h('div', { class: 'page-footer' });
  page.append(bodyBox, footBox);
  const COLS = [['sequence','ت'],['brandName','اسم المنتج'],[null,'سعر الشراء'],[null,'سعر البيع'],['profit','ربح القطعة'],['stockBase','العدد (وحدة صغرى)'],['expiry','الإكسباير'],[null,'إجراء']];
  function draw() {
    const scrollTop = bodyBox.firstElementChild?.scrollTop || 0;
    let rows = state.products.filter(p => !p.deleted);
    if (st.f.q.trim()) rows = rows.filter(p => prodMatches(p, st.f.q));
    const insertionOrder = new Map(rows.map((p, i) => [p.id, i]));
    rows.sort((a, b) => {
      const k = st.f.sortKey, dir = st.f.sortDir;
      if (k === 'sequence') return ((+a.createdAt || 0) - (+b.createdAt || 0) || (insertionOrder.get(a.id) - insertionOrder.get(b.id))) * dir;
      if (k === 'brandName') return a.brandName.localeCompare(b.brandName, 'ar') * dir || (insertionOrder.get(a.id) - insertionOrder.get(b.id));
      if (k === 'expiry') {
        const x = String(a.expiry || ''), y = String(b.expiry || '');
        if (!x && !y) return (insertionOrder.get(a.id) - insertionOrder.get(b.id)) * dir;
        if (!x) return 1;
        if (!y) return -1;
        return x.localeCompare(y) * dir;
      }
      const value = p => k === 'profit' ? pieceProfit(p) : (+p[k] || 0);
      return (value(a) - value(b)) * dir || (insertionOrder.get(a.id) - insertionOrder.get(b.id));
    });
    bodyBox.innerHTML = '';
    const tbody = h('tbody');
    rows.forEach((p, i) => {
      const cBase = p.purchasePriceTop / (baseFactor(p) || 1);
      const expired = p.expiry && p.expiry <= dateStr().slice(0, 7);
      const nearExp = !expired && p.expiry && p.expiry <= dateStr(Date.now() + 90 * 864e5).slice(0, 7);
      tbody.append(h('tr', {},
        h('td', { class: 'td-seq' }, i + 1),
        h('td', { class: 'td-name' }, p.brandName,coTag(p), h('small', {}, `${p.scientificName || ''} ${p.form || ''} ${p.dose || ''}`.trim())),
        h('td', { class: 'td-num td-cost' }, fmt(cBase)),
        h('td', { class: 'td-num td-sale' }, fmt(p.salePriceBase)),
        h('td', { class: 'td-num', style: { color: 'var(--green)' } }, fmt(pieceProfit(p))),
        h('td', {}, h('span', { class: 'badge ' + ((p.stockBase || 0) <= 0 ? 'r' : (p.stockBase || 0) <= (state.settings.lowStock ?? 10) ? 'amber' : 'g') },
          `${fmt(p.stockBase || 0)} ${smallUnitName(p)}`)),
        h('td', {}, p.expiry ? h('span', { class: 'badge ' + (expired ? 'r' : nearExp ? 'amber' : 'n') }, p.expiry) : '—'),
        h('td', {}, productActions(p, tab)),
      ));
    });
    const tableScroll = h('div', { class: 'tbl-scroll' }, h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {}, COLS.map(([k, label]) =>
        h('th', { class: k ? 'sortable' : '', title: k === 'sequence' ? 'الترتيب من الأقدم إضافة إلى الأحدث' : '', onclick: k ? () => { if (st.f.sortKey === k) st.f.sortDir *= -1; else { st.f.sortKey = k; st.f.sortDir = 1; } draw(); } : null },
          label, st.f.sortKey === k ? h('span', { class: 'sort-arw' }, st.f.sortDir === -1 ? ' ▼' : ' ▲') : null)))),
      tbody));
    bodyBox.append(tableScroll);
    tableScroll.scrollTop = scrollTop;
    if (!rows.length) bodyBox.append(h('div', { class: 'empty-note' }, 'المخزن فارغ — أضف الأصناف من قائمة الشراء'));
    let tCost = 0, tSale = 0;
    state.products.filter(p => !p.deleted).forEach(p => {
      const cBase = p.purchasePriceTop / (baseFactor(p) || 1);
      tCost += cBase * (p.stockBase || 0);
      tSale += p.salePriceBase * (p.stockBase || 0);
    });
    footBox.innerHTML = '';
    footBox.append(
      h('div', { class: 'sum-card b' }, h('label', {}, 'مجموع شراء المخزن'), h('b', {}, `${fmt(tCost)} ${cur()}`)),
      h('div', { class: 'sum-card n' }, h('label', {}, 'مجموع بيع المخزن'), h('b', {}, `${fmt(tSale)} ${cur()}`)),
      h('div', { class: 'sum-card big' }, h('label', {}, 'الربح المتوقع'), h('b', {}, `${fmt(tSale - tCost)} ${cur()}`)));
  }
  draw();
  tab.el.append(page);
}

/* ───────────────────────── 20-د) البونص: هدايا المجهزين وإذابتها في سعر الشراء ─────────────────────────
   دفتر واحد = عرض واحد (مادة + عدد شراء + عدد مجاني). كل الأرقام تُشتق لحظة العرض من حركة المخزون الحقيقية:
   التذويب يغيّر سعر الشراء فقط ولا يلمس العدد، والعدد لا يُزاد إلا مرة واحدة عند إنشاء الدفتر. */
const BONUS_KINDS = { opening: 'رصيد افتتاحي', adjust: 'تعديل عدد', rename: 'تغيير اسم',
  stocktake: 'جرد', expiry: 'إكسباير', damage: 'تلف', waste_cancel: 'تراجع تلف/إكسباير',
  bonus: 'بونص (هدية)', bonus_buy: 'عدد شراء البونص', bonus_melt: 'إذابة بونص في السعر', bonus_cancel: 'حذف بونص' };
const Bonus = (() => {
  const r2 = v => Math.round((+v || 0) * 100) / 100;
  const gcd = (a, b) => (b ? gcd(Math.abs(b), Math.abs(a) % Math.abs(b)) : Math.abs(a) || 1);
  const MAXQ = 1e7;
  const idxOf = (p, i) => Math.max(0, Math.min((p.units || []).length - 1, +i || 0));
  const prod0 = id => state.products.find(p => p.id === id) || null;
  const prod = b => prod0(b.productId);

  /* كل ما نزل من المخزون منذ إنشاء البونص: المبيعات صافيةً من المرتجعات + تخفيضات العدد اليدوية */
  function outBase(productId, sinceTs) {
    let out = 0;
    state.sales.forEach(s => {
      if (s.deleted || !(s.ts >= sinceTs)) return;
      (s.items || []).forEach(it => {
        if (it.productId !== productId) return;
        const q = +it.qtyBase || 0;
        out += s.type === 'sale' ? q : -q;
      });
    });
    const p = prod0(productId);
    ((p && p.stockLog) || []).forEach(g => {
      const d = +g.delta || 0;
      if ((g.ts || 0) >= sinceTs && d < 0 && !/^bonus/.test(String(g.kind || ''))) out -= d;
    });
    return Math.max(0, out);
  }

  function stats(b) {
    const p = prod(b);
    const bf = p ? (baseFactor(p) || 1) : (b.factor || 1);
    const bonusBase = r2(+b.bonusQtyBase || 0);
    const stockBase = p ? r2(+p.stockBase || 0) : 0;
    const costNow = p ? r2((+p.purchasePriceTop || 0) / bf) : r2(+b.buyPriceBase || 0);
    const saleNow = p ? r2(+p.salePriceBase || 0) : 0;
    const used = r2(Math.max(0, Math.min(bonusBase, outBase(b.productId, b.createdAt || 0) - r2(b.stockAtCreation || 0))));
    const remaining = r2(Math.max(0, Math.min(bonusBase - used, stockBase)));
    const melted = r2(Math.min(+b.meltedQtyBase || 0, bonusBase));
    const pureUsed = r2(Math.max(0, Math.min(used, bonusBase - melted)));
    const realized = r2(pureUsed * saleNow);
    const pending = r2(Math.max(0, Math.min(bonusBase - melted - pureUsed, remaining)));
    const expected = r2(pending * Math.max(0, saleNow));
    return { p, bf, bonusBase, stockBase, costNow, saleNow, used, remaining, melted, pureUsed, pending,
      realized, expected, net: r2(realized + expected), savedCost: r2(bonusBase * r2(+b.buyPriceBase || 0)),
      freeCost: r2(remaining * r2(+b.buyPriceBase || 0)), meltValue: r2(melted * r2(+b.buyPriceBase || 0)),
      empty: bonusBase > 0 && remaining <= 0 };
  }

  /* المذاب لا يتجاوز الحرّ غير المذاب، ولا ما هو موجود فعلاً على الرف */
  function meltCap(b) { const s = stats(b); return r2(Math.max(0, Math.min(s.bonusBase - s.melted, s.stockBase))); }

  /* سعر القطعة = (عدد الشراء × سعره) ÷ (عدد الشراء + المذاب)
     ★ السعر المستعمل هنا هو دائماً سعر الشراء الأصلي من القائمة الأولى (buyPriceBase) — لا السعر
     الناتج عن تذويب سابق. المعادلة تأخذ إجمالي المذاب مرة واحدة، فإذابة قطعة اليوم وقطعة بعد شهر
     تُحسبان من الأصل معاً ولا يُركَّب خفضٌ فوق خفض (بلا تآكل). */
  function costAfter(b, meltBase) {
    const bb = r2(+b.buyQtyBase || 0), price = r2(+b.buyPriceBase || 0);
    if (!bb || !price) return price;
    return Math.round(bb * price / Math.max(1e-4, bb + Math.max(0, +meltBase || 0)) * 100) / 100;
  }
  /* مقدار الخفض في سعر القطعة بسبب إذابة meltBase. يُستعمل كفرق يُطبَّق على السعر القائم،
     حتى لا يمحو التذويب أثراً آخر (شراء جديد بسعر مختلف، أو بونص آخر لنفس المادة). */
  function meltReduction(b, meltBase) { return r2(costAfter(b, 0) - costAfter(b, meltBase)); }
  function meltPriceAfter(p, b, prevMelt, totalMelt) {
    const bf = baseFactor(p) || 1;
    const baseNow = r2((+p.purchasePriceTop || 0) / bf);
    return Math.max(0, r2(baseNow - r2(meltReduction(b, totalMelt) - meltReduction(b, prevMelt))));
  }

  function ratioText(o) {
    const g = gcd(Math.round(+o.buyQty || 0), Math.round(+o.bonusQty || 0)) || 1;
    return `اشتري ${r2((+o.buyQty || 0) / g)} واحصل على ${r2((+o.bonusQty || 0) / g)}`;
  }
  const pctText = o => (+o.buyQty ? Math.round((+o.bonusQty || 0) / (+o.buyQty || 0) * 1000) / 10 : 0);

  /* النفاد الكامل ينقل الدفتر إلى «السابقة» مؤرَّخاً، وعودة المخزون (مرتجع) تعيده إلى «الجارية» */
  async function settle() {
    return ActionHistory.perform('تحديث حالة البونص', null, settleRaw);
  }
  async function settleRaw() {
    for (const b of state.bonuses.filter(x => !x.deleted)) {
      const empty = stats(b).empty;
      if (empty && !b.closedAt) { b.closedAt = Date.now(); await save('bonuses', b); }
      else if (!empty && b.closedAt) { delete b.closedAt; await save('bonuses', b); }
    }
  }

  async function applyMelt(b, qtyBase, note) {
    return ActionHistory.perform('إذابة بونص', null, () => applyMeltRaw(b, qtyBase, note));
  }
  async function applyMeltRaw(b, qtyBase, note) {
    const p = prod(b);
    if (!p) { toast('المادة غير موجودة في المخزن', 'r'); return false; }
    const cap = meltCap(b);
    const q = r2(Math.min(+qtyBase || 0, cap));
    if (q <= 0) { toast('لا توجد كمية بونص صالحة للتذويب', 'r'); return false; }
    const bf = baseFactor(p) || 1;
    const prevMelt = r2(+b.meltedQtyBase || 0);
    const totalMelt = r2(prevMelt + q);
    b.meltedQtyBase = totalMelt;
    const baseBefore = r2((+p.purchasePriceTop || 0) / bf);
    const baseAfter = meltPriceAfter(p, b, prevMelt, totalMelt);
    const topBefore = r2(+p.purchasePriceTop || 0);
    const topAfter = Math.max(0, r2(baseAfter * bf));
    const first = !(Array.isArray(b.meltedLog) && b.meltedLog.length);
    if (first) b.preMeltTop = topBefore;   // ★ سعر المادة قبل أول تذويب من هذا الدفتر — المرجع الثابت
    const origTop = r2(+b.preMeltTop || 0) || topBefore;
    const acc = me() || { id: null, name: '—' };
    p.purchasePriceTop = topAfter;
    p.purchaseValueBase = (+p.stockBase || 0) * topAfter / bf;
    p.bonusPriceNote = { bonusId: b.id, originalTop: origTop, originalBase: r2(origTop / bf), meltedTop: topAfter,
      meltedBase: baseAfter, meltedQtyBase: totalMelt, at: Date.now(), topUnit: bigUnitName(p), smallUnit: smallUnitName(p) };
    b.meltedLog = Array.isArray(b.meltedLog) ? b.meltedLog : [];
    b.meltedLog.push({ ts: Date.now(), qtyBase: q, baseBefore, baseAfter, topBefore, topAfter,
      empId: acc.id, empName: acc.name, note: String(note || '').slice(0, 300) });
    p.stockLog = Array.isArray(p.stockLog) ? p.stockLog : [];
    p.stockLog.push({ ts: Date.now(), kind: 'bonus_melt', delta: 0,
      note: `إذابة ${fmt(q)} ${smallUnitName(p)} من البونص في سعر الشراء — ${fmt(baseBefore)} ← ${fmt(baseAfter)}`,
      empId: acc.id, empName: acc.name });
    await save('bonuses', b);
    await save('products', p);
    toast(`أُذابت ${fmt(q)} ${smallUnitName(p)} — صار شراء القطعة ${fmt(baseAfter)} ${cur()}`);
    return true;
  }

  /* ★ بونصات مكتشفة في قائمة شراء مصوَّرة: تُنشأ تلقائياً بعد حفظ القائمة بلا أي إدخال يدوي.
     عدد الشراء لا يُزاد (القائمة زوّدتة) — يُزاد عدد البونص فقط، ويكون stockAtCreation بعد الشراء مباشرةً. */
  async function createFromPurchase(pu, lots) {
    const acc = me() || { id: null, name: '—' };
    const made = [];
    for (const L of (Array.isArray(lots) ? lots : [])) {
      const p = prod0(L && L.productId);
      if (!p) continue;
      const ui = idxOf(p, L.unitIdx);
      const f = unitFactor(p, ui) || 1;
      const buyQty = r2(+L.buyQty || 0), bonusQty = r2(+L.bonusQty || 0), price = r2(+L.buyPrice || 0);
      if (!(buyQty > 0) || !(bonusQty > 0) || buyQty > MAXQ || bonusQty > MAXQ) continue;
      const line = (pu.items || []).find(it => it.productId === p.id) || {};
      const b = { id: uid(), productId: p.id, productName: p.brandName, company: p.company || '',
        form: p.form || '', dose: p.dose || '', unitIdx: ui, unitName: p.units[ui].name, factor: f,
        buyQty, bonusQty, buyPrice: price, buyPriceBase: r2(price / f),
        buyQtyBase: r2(buyQty * f), bonusQtyBase: r2(bonusQty * f), meltedQtyBase: 0, meltedLog: [],
        stockAtCreation: r2(+p.stockBase || 0), supplierId: pu.supplierId || null,
        supplierName: pu.supplierName || '', purchaseId: pu.id, listNum: pu.listNum || '',
        addBuyToStock: false, expiry: line.expiry || p.expiry || '',
        note: String(L.note || `بونص مقروء من قائمة ورقية`).slice(0, 300),
        createdAt: Date.now(), createdBy: acc.id, createdByName: acc.name, deviceId: DEVICE_ID };
      p.stockLog = Array.isArray(p.stockLog) ? p.stockLog : [];
      adjustStockKeepingAverage(p, b.bonusQtyBase, { expiry: b.expiry || '' });
      p.stockLog.push({ ts: Date.now(), kind: 'bonus', delta: b.bonusQtyBase,
        note: `بونص ${fmt(b.bonusQty)} ${b.unitName} على شراء ${fmt(b.buyQty)} — قائمة ${b.listNum || '—'} (${b.supplierName || 'مذخر غير محدد'})`,
        empId: acc.id, empName: acc.name });
      await save('bonuses', b);
      await save('products', p);
      made.push(b);
    }
    if (made.length) toast(`أُضيفت ${made.length} بونصات إلى دفتر البونص تلقائياً`, 'g');
    return made;
  }

  function openMelt(b) {
    const p = prod(b);
    if (!p) return toast('المادة غير موجودة في المخزن', 'r');
    const cap = meltCap(b);
    if (cap <= 0) return toast('لا كمية بونص غير مذابة — أُذيب كامل البونص أو نفد من الرف', 'r');
    const s = stats(b);
    const unitSel = h('select', {}, p.units.map((u, i) => h('option', { value: i }, u.name)));
    const qtyI = h('input', { type: 'number', min: 0, step: 'any', placeholder: `الحد الأقصى ${fmt(r2(cap / (unitFactor(p, 0) || 1)))} ${p.units[0].name}` });
    const noteI = h('input', { placeholder: 'سبب التذويب (اختياري)' });
    const prev = h('div', { class: 'stat-cards', style: { marginTop: '4px' } });
    const hint = h('div', { class: 'bn-tip' }, 'العدد في المخزون لا يتغيّر بالتذويب — يتغيّر سعر الشراء فقط، فيرتفع الربح في كل عملية بيع قادم.');
    const eff = () => {
      const ui = idxOf(p, unitSel.value);
      const f = unitFactor(p, ui) || 1;
      return { ui, f, q: r2(Math.min((num(qtyI.value) || 0) * f, cap)) };
    };
    const drawPrev = () => {
      const e = eff(), bf = baseFactor(p) || 1;
      const prevMelt = r2(+b.meltedQtyBase || 0);
      const totalMelt = r2(prevMelt + e.q);
      const after = meltPriceAfter(p, b, prevMelt, totalMelt);
      prev.innerHTML = '';
      prev.append(
        h('div', { class: 'sum-card n' }, h('label', {}, 'شراء القطعة الآن'), h('b', {}, `${fmt(r2((+p.purchasePriceTop || 0) / bf))} ${cur()}`)),
        h('div', { class: 'sum-card b' }, h('label', {}, `المذاب (${p.units[e.ui].name})`), h('b', {}, fmt(r2(e.q / e.f)))),
        h('div', { class: 'sum-card g' }, h('label', {}, 'شراء القطعة بعد التذويب'), h('b', {}, `${fmt(after)} ${cur()}`)),
        h('div', { class: 'sum-card a' }, h('label', {}, 'إجمالي المذاب من البونص'), h('b', {}, `${fmt(totalMelt)} ${smallUnitName(p)}`)));
    };
    unitSel.addEventListener('change', drawPrev);
    qtyI.addEventListener('input', drawPrev);
    drawPrev();
    openModal({
      title: `إذابة بونص — ${p.brandName}`, icon: 'gift', wide: true,
      body: h('div', { class: 'form-grid' },
        h('div', { class: 'f-field full' }, h('div', { class: 'bn-sum' },
          h('span', {}, ratioText(b)), h('span', {}, `${pctText(b)}% مجاناً`),
          h('span', {}, `المتبقي الحر ${fmt(s.remaining)} ${smallUnitName(p)}`),
          h('span', {}, `قيمة البونص ${fmt(s.savedCost)} ${cur()}`))),
        h('div', { class: 'f-field' }, h('label', {}, 'وحدة الإدخال'), unitSel),
        h('div', { class: 'f-field' }, h('label', {}, 'عدد القطع المذابة ', h('span', { class: 'req' }, '*')), qtyI),
        h('div', { class: 'f-field full' }, h('label', {}, 'ملاحظة'), noteI),
        prev, hint),
      actions: [
        { label: 'إلغاء', cls: 'n', onClick: c => c() },
        { label: 'تذويب واحفظ', cls: 'g', icon: 'check', big: true, onClick: async c => {
            const e = eff();
            if (e.q <= 0) return toast('أدخل عدد القطع المذابة', 'r');
            const yes = await confirmBox(`تذويب ${fmt(r2(e.q / e.f))} ${p.units[e.ui].name} من بونص «${p.brandName}» في سعر الشراء؟`);
            if (!yes) return;
            if (await applyMelt(b, e.q, noteI.value.trim())) c();
          } },
      ],
    });
    setTimeout(() => qtyI.focus(), 60);
  }

  function pickProduct(cb) {
    const inp = h('input', { placeholder: 'ابحث بالاسم أو الباركود…', autocomplete: 'off' });
    const box = h('div', { class: 'suggestions show' });
    const draw = () => {
      const q = inp.value.trim();
      const res = q ? searchProducts(q) : state.products.filter(p => !p.deleted).slice(0, 25);
      box.innerHTML = '';
      if (!res.length) { box.append(h('div', { class: 'sug-empty' }, 'لا نتيجة — جرّب اسماً آخر أو باركود صحيح')); return; }
      res.forEach(p => box.append(h('div', { class: 'sug-item', onclick: () => { m.close(); cb(p); } },
        h('span', { class: 'sug-ic', html: icon('pill') }),
        h('div', { class: 'sug-name' }, p.brandName, coTag(p),
          h('small', {}, `رفّه ${fmt(p.stockBase || 0)} ${smallUnitName(p)} • شراء القطعة ${fmt(r2((+p.purchasePriceTop || 0) / (baseFactor(p) || 1)))} ${cur()}`)),
        h('span', { class: 'sug-price' }, `بيع ${fmt(p.salePriceBase)}`))));
    };
    bindProductSearch(inp, draw);
    const m = openModal({ title: 'اختر المادة التي أخذت بونصها', icon: 'gift', xwide: true,
      body: h('div', { class: 'bn-pick' },
        h('div', { class: 'bn-pick-hint' }, 'اكتب جزءاً من الاسم أو امسح الباركود — كل الأصناف ظاهرة هنا بالاسم والرفّه وسعر الشراء'),
        h('div', { class: 'search-box' }, h('span', { html: icon('search') }), inp), box),
      actions: [{ label: 'إلغاء', cls: 'n', onClick: c => c() }] });
    draw();
    setTimeout(() => inp.focus(), 60);
  }

  function openAdd(preId) {
    if (!state.products.some(p => !p.deleted)) return toast('لا أصناف في المخزن بعد — أضف الأصناف أولاً', 'r');
    if (preId) { const p = findProd(preId); return p ? form(p) : toast('المادة غير موجودة في المخزن', 'r'); }
    pickProduct(p => { const fresh = findProd(p.id); fresh ? form(fresh) : toast('المادة حُذفت من المخزن', 'r'); });
  }

  function form(p) {
    const sups = state.suppliers.filter(s => !s.deleted);
    const links = [];
    state.purchases.forEach(pu => {
      if (pu.deleted || pu.type !== 'purchase') return;
      (pu.items || []).forEach(it => { if (it.productId === p.id) links.push({ pu, it }); });
    });
    links.sort((a, b) => (b.pu.ts || 0) - (a.pu.ts || 0));

    const unitSel = h('select', {}, p.units.map((u, i) => h('option', { value: i }, u.name)));
    const buyI = moneyInput({ min: 0, placeholder: '0' });
    const bonI = h('input', { type: 'number', min: 0, step: 'any', placeholder: '0' });
    const priceI = moneyInput({ min: 0, placeholder: '0' });
    const expI = h('input', { type: 'month', value: p.expiry || '' });
    const noteI = h('input', { placeholder: 'مثال: عرض المذخر — فاتورة 45' });
    const supSel = h('select', {}, h('option', { value: '' }, '— غير محدد —'), sups.map(s => h('option', { value: s.id }, s.name)));
    const meltI = h('input', { type: 'number', min: 0, step: 'any', placeholder: '0', disabled: true });
    let meltOn = false, addBuyOn = false;
    let linkSel = null;
    priceI.value = String(r2(costPerUnit(p, 0)));

    const meltSw = h('div', { class: 'lux-switch' }, h('span', { class: 'sw' }),
      h('div', {}, h('b', {}, 'إذابة جزء من البونص فوراً'), h('small', {}, 'يخفض سعر الشراء المحفوظ — والتذويب متاح لاحقاً في أي وقت')));
    meltSw.addEventListener('click', () => {
      meltOn = !meltOn; meltSw.classList.toggle('on', meltOn);
      meltI.disabled = !meltOn; if (!meltOn) meltI.value = ''; drawPrev();
    });
    const addBuySw = h('div', { class: 'lux-switch' }, h('span', { class: 'sw' }),
      h('div', {}, h('b', {}, 'عدد الشراء غير مسجّل في قائمة شراء'), h('small', {}, 'ارفعه فقط إن لم يكن عدد الشراء أُدخل سابقاً — وإلا يُضاف فوقه مرتين')));
    addBuySw.addEventListener('click', () => { addBuyOn = !addBuyOn; addBuySw.classList.toggle('on', addBuyOn); });

    if (links.length) {
      linkSel = h('select', {}, h('option', { value: '' }, '— بدون ربط بقائمة شراء —'),
        links.slice(0, 60).map((l, i) => h('option', { value: i },
          `قائمة ${l.pu.listNum || '—'} • ${l.pu.supplierName || '—'} • ${fmt(l.it.qty)} ${l.it.unitName || ''} • ${fmtDate(l.pu.ts)}`)));
      linkSel.addEventListener('change', () => {
        const l = links[+linkSel.value];
        if (!l) return;
        unitSel.value = String(idxOf(p, l.it.unitIdx));
        buyI.value = String(r2(+l.it.qty || 0));
        priceI.value = String(r2(+l.it.buyPrice || 0));
        if (l.pu.supplierId) supSel.value = l.pu.supplierId;
        if (l.it.expiry) expI.value = l.it.expiry;
        drawPrev();
      });
    }

    const prev = h('div', { class: 'stat-cards', style: { marginTop: '6px' } });
    const warn = h('div', { class: 'bn-tip' });
    function vals() {
      const ui = idxOf(p, unitSel.value);
      const f = unitFactor(p, ui) || 1;
      const buyQty = r2(num(buyI.value)), bonusQty = r2(num(bonI.value)), price = r2(num(priceI.value));
      const meltQty = meltOn ? r2(num(meltI.value)) : 0;
      return { ui, f, buyQty, bonusQty, price, meltQty,
        buyBase: r2(buyQty * f), bonBase: r2(bonusQty * f), priceBase: r2(price / f),
        meltBase: r2(Math.min(meltQty * f, bonusQty * f)) };
    }
    function drawPrev() {
      const v = vals(), bf = baseFactor(p) || 1;
      const afterAll = costAfter({ buyQtyBase: v.buyBase, buyPriceBase: v.priceBase }, v.bonBase);
      const afterMelt = costAfter({ buyQtyBase: v.buyBase, buyPriceBase: v.priceBase }, v.meltBase);
      prev.innerHTML = '';
      prev.append(
        h('div', { class: 'sum-card n' }, h('label', {}, 'شراء الوحدة الصغرى'), h('b', {}, `${fmt(v.priceBase)} ${cur()}`)),
        h('div', { class: 'sum-card b' }, h('label', {}, 'نسبة البونص'), h('b', {}, `${pctText(v)}%`)),
        h('div', { class: 'sum-card a' }, h('label', {}, 'قيمة البونص (تكلفة)'), h('b', {}, `${fmt(r2(v.bonBase * v.priceBase))} ${cur()}`)),
        h('div', { class: 'sum-card big' }, h('label', {}, 'ربح البونص المتوقع (غير المذاب × سعر البيع)'),
          h('b', {}, `${fmt(r2(Math.max(0, v.bonBase - v.meltBase) * Math.max(0, +p.salePriceBase || 0)))} ${cur()}`)));
      const msgs = [];
      if (v.buyQty && v.bonusQty) msgs.push(`قاعدة العرض: ${ratioText(v)} (${p.units[v.ui].name}) — أي ${pctText(v)}% مجاناً.`);
      if (v.bonusQty) msgs.push(`لو أُذيب كامل البونص يصير شراء القطعة ${fmt(afterAll)} ${cur()} بدل ${fmt(v.priceBase)} — والوفر المحفوظ ${fmt(r2(v.bonBase * v.priceBase))} ${cur()}.`);
      if (meltOn) msgs.push(`المذاب الآن ${fmt(r2(v.meltBase / v.f))} ${p.units[v.ui].name} ← شراء القطعة ${fmt(afterMelt)} ${cur()}.`);
      if (v.buyBase + v.bonBase > 0 && (v.bonBase / (v.buyBase + v.bonBase)) > 0.5) msgs.push('تنبيه: البونص أكثر من نصف الدفعة — راجع الأرقام مع المذخر قبل الحفظ.');
      warn.innerHTML = '';
      msgs.forEach(t => warn.append(h('div', {}, t)));
      warn.style.display = msgs.length ? 'block' : 'none';
    }
    [buyI, bonI, priceI, meltI].forEach(i => i.addEventListener('input', drawPrev));
    unitSel.addEventListener('change', drawPrev);
    drawPrev();

    async function saveIt(close) {
      return ActionHistory.perform('حفظ بونص', null, () => saveItRaw(close));
    }
    async function saveItRaw(close) {
      const cur0 = findProd(p.id);
      if (!cur0) return toast('المادة حُذفت من المخزن — أعد المحاولة', 'r');
      const v = vals();
      if (!(v.buyQty > 0) || v.buyQty > MAXQ) return toast('أدخل عدد الشراء (رقماً منطقياً)', 'r');
      if (!(v.bonusQty > 0) || v.bonusQty > MAXQ) return toast('أدخل عدد البونص (رقماً منطقياً)', 'r');
      if (!(v.price > 0) || v.price > MAXQ) return toast('أدخل سعر الشراء', 'r');
      if (meltOn && !(v.meltQty > 0)) return toast('أدخل كمية التذويب أو ألغِ «إذابة فوراً»', 'r');
      const dup = state.bonuses.find(x => !x.deleted && x.productId === cur0.id && r2(x.buyQty) === v.buyQty &&
        r2(x.bonusQty) === v.bonusQty && r2(x.buyPrice) === v.price && Date.now() - (x.createdAt || 0) < 60000);
      if (dup) { const ok2 = await confirmBox('بونص مطابق لنفس المادة بنفس الأرقام أُضيف خلال آخر دقيقة — تريد إضافته مرة ثانية؟', { danger: true, okLabel: 'نعم، أضفه' }); if (!ok2) return; }
      const acc = me() || { id: null, name: '—' };
      const lk = linkSel ? links[+linkSel.value] : null;
      const b = { id: uid(), productId: cur0.id, productName: cur0.brandName, company: cur0.company || '',
        form: cur0.form || '', dose: cur0.dose || '', unitIdx: v.ui, unitName: cur0.units[v.ui].name, factor: v.f,
        buyQty: v.buyQty, bonusQty: v.bonusQty, buyPrice: v.price, buyPriceBase: v.priceBase,
        buyQtyBase: v.buyBase, bonusQtyBase: v.bonBase, meltedQtyBase: 0, meltedLog: [],
        stockAtCreation: r2(+cur0.stockBase || 0), supplierId: supSel.value || null,
        supplierName: (findSup(supSel.value) || {}).name || '', purchaseId: lk ? lk.pu.id : '',
        listNum: lk ? (lk.pu.listNum || '') : '', addBuyToStock: !!addBuyOn,
        expiry: expI.value || '', note: String(noteI.value || '').trim().slice(0, 300),
        createdAt: Date.now(), createdBy: acc.id, createdByName: acc.name, deviceId: DEVICE_ID };
      cur0.stockLog = Array.isArray(cur0.stockLog) ? cur0.stockLog : [];
      adjustStockKeepingAverage(cur0, v.bonBase + (addBuyOn ? v.buyBase : 0), { expiry: b.expiry || '' });
      cur0.stockLog.push({ ts: Date.now(), kind: 'bonus', delta: v.bonBase,
        note: `بونص ${fmt(v.bonusQty)} ${b.unitName} على شراء ${fmt(v.buyQty)} — ${b.supplierName || 'مذخر غير محدد'}`,
        empId: acc.id, empName: acc.name });
      if (addBuyOn) cur0.stockLog.push({ ts: Date.now(), kind: 'bonus_buy', delta: v.buyBase,
        note: `عدد شراء البونص (${fmt(v.buyQty)} ${b.unitName}) لم يكن مسجلاً في قائمة شراء`, empId: acc.id, empName: acc.name });
      if (typeof BatchFlow === 'undefined' && b.expiry && (!cur0.expiry || b.expiry > cur0.expiry)) cur0.expiry = b.expiry;
      await save('bonuses', b);
      await save('products', cur0);
      toast(`حُفظ بونص «${cur0.brandName}» — ${fmt(v.bonusQty)} ${b.unitName} مجاناً`);
      if (v.meltBase > 0) await applyMelt(b, v.meltBase, 'تذويب فوري عند الإضافة');
      close();
    }

    const grid = h('div', {},
      h('div', { class: 'bn-sum' }, h('b', {}, p.brandName), coTag(p),
        h('span', {}, `رفّه الآن ${fmt(p.stockBase || 0)} ${smallUnitName(p)}`),
        h('span', {}, `يُباع بـ ${fmt(p.salePriceBase)} ${cur()}`),
        h('span', {}, `شراء القطعة الحالي ${fmt(r2((+p.purchasePriceTop || 0) / (baseFactor(p) || 1)))} ${cur()}`)),
      h('div', { class: 'form-grid', style: { marginTop: '12px' } },
        linkSel ? h('div', { class: 'f-field full' }, h('label', {}, 'اربط بقائمة شراء (يملأ العدد والسعر والمذخر تلقائياً)'), linkSel) : null,
        h('div', { class: 'f-field' }, h('label', {}, 'وحدة العدد'), unitSel),
        h('div', { class: 'f-field' }, h('label', {}, 'المذخر'), supSel),
        h('div', { class: 'f-field' }, h('label', {}, 'عدد الشراء للحصول على البونص ', h('span', { class: 'req' }, '*')), buyI),
        h('div', { class: 'f-field' }, h('label', {}, 'عدد البونص (مجاني) ', h('span', { class: 'req' }, '*')), bonI),
        h('div', { class: 'f-field' }, h('label', {}, `سعر شراء الـ«${p.units[0].name}»`), priceI),
        h('div', { class: 'f-field' }, h('label', {}, 'إكسباير البونص'), expI),
        h('div', { class: 'f-field full' }, meltSw),
        h('div', { class: 'f-field' }, h('label', {}, 'كمية تُذاب فوراً (نفس الوحدة)'), meltI),
        h('div', { class: 'f-field full' }, addBuySw),
        h('div', { class: 'f-field full' }, h('label', {}, 'ملاحظة'), noteI)),
      warn, prev);

    openModal({ title: `إضافة بونص — ${p.brandName}`, icon: 'gift', xwide: true, body: grid,
      actions: [
        { label: 'إلغاء', cls: 'n', onClick: c => c() },
        { label: 'حفظ البونص', cls: 'g', icon: 'check', big: true, onClick: c => saveIt(c) },
      ] });
    setTimeout(() => buyI.focus(), 70);
  }

  async function remove(b) {
    return ActionHistory.perform('حذف بونص', null, () => removeBonusRaw(b));
  }
  async function removeBonusRaw(b) {
    const yes = await confirmBox(`حذف بونص «${b.productName}» (${fmt(b.bonusQty)} ${b.unitName})؟ يُنقص العدد الذي أضيف للمخزون ويعيد سعر الشراء إن لم يكن قد تغيّر.`, { danger: true, okLabel: 'حذف البونص' });
    if (!yes) return;
    const acc = me() || { id: null, name: '—' };
    const p = prod(b);
    b.deleted = true; b.deletedAt = Date.now(); b.deletedBy = acc.id; b.deletedByName = acc.name;
    if (p) {
      const back = r2((+b.bonusQtyBase || 0) + (b.addBuyToStock ? (+b.buyQtyBase || 0) : 0));
      const before = r2(+p.stockBase || 0);
      adjustStockKeepingAverage(p, -back, { expiry: b.expiry || '' });
      p.stockLog = Array.isArray(p.stockLog) ? p.stockLog : [];
      p.stockLog.push({ ts: Date.now(), kind: 'bonus_cancel', delta: r2(p.stockBase - before),
        note: `حذف بونص ${fmt(b.bonusQty)} ${b.unitName}`, empId: acc.id, empName: acc.name });
      /* ★ التراجع فرقٌ لا استبدال: يُعاد مقدار الخفض الذي سبّبه تذويب هذا الدفتر وحده،
         فيبقى أثر أي شراء جديد أو بونص آخر قائماً كما هو. */
      const melted = r2(+b.meltedQtyBase || 0);
      if (melted > 0) {
        const bf = baseFactor(p) || 1;
        const back = meltReduction(b, melted);
        p.purchasePriceTop = Math.max(0, r2(r2(r2(+p.purchasePriceTop || 0) / bf) + back) * bf);
        p.purchaseValueBase = (+p.stockBase || 0) * p.purchasePriceTop / bf;
        delete p.bonusPriceNote;
        b.meltedQtyBase = 0;
        b.meltedLog = [];
        delete b.preMeltTop;
        p.stockLog.push({ ts: Date.now(), kind: 'bonus_melt', delta: 0,
          note: `تراجع إذابة ${fmt(melted)} ${smallUnitName(p)} — رجع سعر الشراء إلى ${fmt(p.purchasePriceTop)}`, empId: acc.id, empName: acc.name });
      }
      await save('products', p);
    }
    await save('bonuses', b);
    toast('حُذف البونص وأُلغي أثره على المخزون والسعر');
  }

  function guide() {
    openModal({ title: 'كيف يعمل البونص؟', icon: 'gift', wide: true,
      body: h('div', { class: 'bn-guide' },
        h('div', {}, h('b', {}, '١ • الدفتر '), 'كل عرض بونص دفتر واحد: مادة + عدد شراء + عدد مجاني. عدد البونص يُزاد في المخزون فوراً ويُسجَّل في «حركة المادة».'),
        h('div', {}, h('b', {}, '٢ • النسبة '), 'تُحسب تلقائياً من عدد الشراء والعدد المجاني — مثال: اشتري ١٠ واحصل على ١ = ١٠٪ مجاناً.'),
        h('div', {}, h('b', {}, '٣ • الإذابة '), 'تُدخل عدد القطع التي تُدمج قيمتها في سعر الشراء: سعر القطعة = (عدد الشراء × سعره) ÷ (عدد الشراء + المذاب). العدد لا يتغيّر، سعر الشراء ينخفض فيرتفع ربح كل بيع قادم.'),
        h('div', {}, h('b', {}, '٤ • الربح '), 'القطع الحرة غير المذابة ربحها كامل سعر البيع لأنها بلا تكلفة، والمذاب لا يُحسب مرّتين لأن قيمته دخلت سعر الشراء وظهرت في تقارير المبيعات.'),
        h('div', {}, h('b', {}, '٥ • السابقة '), 'عندما ينفد المتبقي الحر ينتقل الدفتر تلقائياً إلى «البونصات السابقة» بختام مؤرَّخ، ويعود إلى «الجارية» إن رجع للمخزون مرتجع.'),
        h('div', {}, h('b', {}, '٦ • الأوفلاين '), 'كل حركة تُحفظ محلياً أولاً ثم تُرفع للسحابة عبر طابور outbox عند عودة الإنترنت.'),
        h('div', {}, h('b', {}, '٧ • الأمان '), 'الحذف المنطقي يبقي الدفتر للتدقيق مع أثر معكوس محسوب واسم الموظف والتاريخ.')),
      actions: [{ label: 'إغلاق', cls: 'g', onClick: c => c() }] });
  }

  /* التبويب فريد (singleton): إعادة التنشيط وحدها لا تُعيد الرسم — لذلك نفرض القفز ونُعيد الرسم يدوياً */
  function openFor(productId) {
    const t = openTab('bonus', { productId });
    if (t) { t.props = { productId }; t.state.jumpedFrom = null; renderTabContent(t); }
  }

  return { stats, settle, meltCap, costAfter, ratioText, pctText, openAdd, openFor, openMelt, remove, guide, applyMelt, outBase, createFromPurchase,
    list: () => state.bonuses.filter(b => !b.deleted).slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)) };
})();

function renderBonus(tab) {
  const st = tab.state;
  const r2 = v => Math.round((+v || 0) * 100) / 100;
  st.f = st.f || { q: '', status: 'active' };
  const page = h('div', { class: 'page det-page' });
  const kpi = h('div', { class: 'stat-cards' });
  const qI = h('input', { type: 'text', placeholder: 'بحث باسم المادة أو الشركة…', value: st.f.q });
  const stSel = h('select', {},
    h('option', { value: 'active' }, 'البونصات الجارية'),
    h('option', { value: 'closed' }, 'البونصات السابقة'),
    h('option', { value: 'all' }, 'كل البونصات'));
  const bodyBox = h('div', { class: 'page-body bn-body' });
  const footBox = h('div', { class: 'page-footer' });
  const chip = (label, val, cls) => h('div', { class: 'bn-chip ' + cls }, h('label', {}, label), h('b', {}, val));
  const sumCard = (label, val, cls) => h('div', { class: 'sum-card ' + cls }, h('label', {}, label), h('b', {}, val));
  const buyBase0 = b => r2((+b.buyPrice || 0) / (b.factor || 1));
  stSel.value = st.f.status;
  qI.addEventListener('input', () => { st.f.q = qI.value; draw(); });
  stSel.addEventListener('change', () => { st.f.status = stSel.value; draw(); });
  if (tab.props.productId && st.jumpedFrom !== tab.props.productId) {   // القفز من دفتر إلى إعدادات الصنف والعكس
    st.jumpedFrom = tab.props.productId;
    st.f.q = ''; st.f.status = 'all'; qI.value = ''; stSel.value = 'all';
    const jump = Bonus.list().find(b => b.productId === tab.props.productId);
    st.open = jump ? jump.id : null;
  }
  page.append(h('div', { class: 'page-head' },
    h('div', { class: 'page-title' }, h('span', { html: icon('gift') }), 'البونص'),
    h('div', { class: 'spacer' }),
    h('button', { class: 'btn n', onclick: () => Bonus.guide() }, h('span', { html: icon('star') }), 'كيف يعمل؟'),
    h('button', { class: 'btn g', onclick: () => Bonus.openAdd() }, h('span', { html: icon('plus') }), 'إضافة بونص')),
    kpi,
    h('div', { class: 'filter-bar' },
      h('div', { class: 'f-group', style: { flex: 1 } }, h('span', { html: icon('search') }), qI),
      h('div', { class: 'f-group' }, h('label', {}, 'الحالة'), stSel)),
    bodyBox, footBox);
  tab.el.append(page);
  draw();
  if (!renderBonus._settling) {
    renderBonus._settling = true;
    Bonus.settle().catch(() => {}).then(() => { renderBonus._settling = false; });
  }

  function detail(b, s) {
    const p = s.p;
    const small = p ? smallUnitName(p) : 'وحدة صغرى';
    const box = h('div', { class: 'bn-det' },
      sumCard('عدد الشراء (صغرى)', `${fmt(b.buyQtyBase || 0)} ${small}`, 'n'),
      sumCard('عدد البونص (صغرى)', `${fmt(s.bonusBase)} ${small}`, 'g'),
      sumCard('سعر الشراء الأصلي / قطعة', `${fmt(buyBase0(b))} ${cur()}`, 'n'),
      sumCard('سعر الشراء الحالي / قطعة', `${fmt(s.costNow)} ${cur()}`, s.costNow < buyBase0(b) ? 'g' : 'n'),
      sumCard('المباع من البونص', `${fmt(s.used)} ${small}`, 'b'),
      sumCard('المتبقي الحر على الرف', `${fmt(s.remaining)} ${small}`, s.remaining > 0 ? 'a' : 'r'),
      sumCard('المذاب في السعر', `${fmt(s.melted)} ${small}`, 'b'),
      sumCard('المتاح للتذويب', `${fmt(Bonus.meltCap(b))} ${small}`, 'n'),
      sumCard('قيمة البونص (تكلفة)', `${fmt(s.savedCost)} ${cur()}`, 'n'),
      sumCard('ربح محقق (بونص مباع)', `${fmt(s.realized)} ${cur()}`, 'g'),
      sumCard('ربح متوقع (المتبقي)', `${fmt(s.expected)} ${cur()}`, 'r'),
      sumCard('الربح الصافي الكلي', `${fmt(s.net)} ${cur()}`, 'big'));
    box.append(h('div', { class: 'bn-tip' },
      `المعادنة المحفوظة: (عدد الشراء ${fmt(b.buyQtyBase || 0)} × ${fmt(buyBase0(b))}) ÷ (عدد الشراء + المذاب ${fmt(s.melted)}) = ${fmt(s.costNow)} ${cur()} للقطعة. العدد لا يتغيّر بالإذابة، والسعر الجديد يدخل تلقائياً في تقارير ربح المبيعات القادمة.`),
      h('div', { class: 'bn-tip' },
        `الربح المحقق = القطع المبياعة من البونص وغير المذابة × سعر البيع الحالي (${fmt(s.pureUsed)} × ${fmt(s.saleNow)}). المذاب لا يُعدّ ربحاً مرّتين لأن قيمته دخلت سعر الشراء وصارت في تقارير المبيعات.`,
        'الفرض: أول القطع التي تخرج من الرف بعد إنشاء الدفتر تُحسب على البونص (FIFO)، ويضاف إليها ما يُنقص العدد يدوياً.',
        b.expiry ? ` إكسباير البونص: ${b.expiry}.` : '',
        b.addBuyToStock ? ' عدد الشراء أُضيف للمخزون مع البونص لأنه لم يكن في قائمة شراء.' : ' عدد الشراء مفترض أنه مسجّل في قائمة شراء — لا يُضاف مرتين.',
        b.note ? ` ملاحظة: ${b.note}.` : ''));
    const logs = Array.isArray(b.meltedLog) ? b.meltedLog : [];
    const rows = h('tbody');
    logs.slice().sort((a, b) => a.ts - b.ts).forEach((g, i) => rows.append(h('tr', {},
      h('td', { class: 'td-seq' }, i + 1),
      h('td', {}, `${fmtDate(g.ts)} • ${fmtTime(g.ts)}`),
      h('td', { class: 'td-num' }, `${fmt(g.qtyBase)} ${small}`),
      h('td', { class: 'td-num' }, fmt(g.baseBefore)),
      h('td', { class: 'td-num' }, fmt(g.baseAfter)),
      h('td', { class: 'td-num' }, `${fmt(g.topBefore)} ← ${fmt(g.topAfter)}`),
      h('td', {}, g.empName || '—'),
      h('td', {}, g.note || '—'))));
    box.append(h('div', { class: 'bn-rows' }, h('div', { class: 'tbl-scroll' }, h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {}, h('th', {}, 'ت'), h('th', {}, 'التاريخ والوقت'), h('th', {}, 'المذاب'),
        h('th', {}, 'قطعة قبل'), h('th', {}, 'قطعة بعد'), h('th', {}, 'الكبرى قبل ← بعد'),
        h('th', {}, 'الموظف'), h('th', {}, 'ملاحظة'))), rows))));
    if (!logs.length) box.append(h('div', { class: 'empty-note' }, 'لم تُذاب أي قطعة من هذا البونص بعد'));
    box.append(h('div', { class: 'bn-act' },
      h('button', { class: 'btn g', onclick: () => Bonus.openMelt(b) }, h('span', { html: icon('refresh') }), 'إذابة بونص'),
      p ? h('button', { class: 'btn b', onclick: () => openTab('details', { productId: p.id }) }, h('span', { html: icon('eye') }), 'حركة المادة') : null,
      p ? h('button', { class: 'btn n', onclick: () => openTab('product', { productId: p.id }) }, h('span', { html: icon('edit') }), 'إعدادات الصنف') : null,
      h('button', { class: 'btn r', onclick: () => Bonus.remove(b) }, h('span', { html: icon('trash') }), 'حذف البونص')));
    return box;
  }

  function card(b, s) {
    const p = s.p;
    const unit = b.unitName || (p ? p.units[0].name : 'وحدة');
    const small = p ? smallUnitName(p) : 'وحدة صغرى';
    const open = st.open === b.id;
    const tot = Math.max(1, +b.bonusQtyBase || 0);
    const usedPct = Math.min(100, Math.round((s.used / tot) * 100));
    const remPct = Math.min(100 - usedPct, Math.round((s.remaining / tot) * 100));
    const c = h('div', { class: 'bn-card' + (open ? ' open' : '') + (s.empty ? ' done' : '') });
    c.append(h('div', { class: 'bn-top' },
      h('div', { class: 'bn-name' }, p ? p.brandName : `${b.productName} (صنف محذوف)`, p ? coTag(p) : null,
        h('small', {}, `${b.supplierName || 'مذخر غير محدد'}${b.listNum ? ` • قائمة ${b.listNum}` : ''} • ${fmtDate(b.createdAt)} • ${b.createdByName || '—'}`)),
      h('span', { class: 'badge ' + (s.empty ? 'n' : 'g') }, s.empty ? 'سابقة' : 'جارية')));
    c.append(h('div', { class: 'bn-ratio' }, Bonus.ratioText(b), h('b', {}, `${Bonus.pctText(b)}% مجاناً`)));
    c.append(h('div', { class: 'bn-mid' },
      chip('شراء', `${fmt(b.buyQty)} ${unit}`, 'n'),
      chip('بونص', `${fmt(b.bonusQty)} ${unit}`, 'g'),
      chip('متبقٍ حر', `${fmt(s.remaining)} ${small}`, s.remaining > 0 ? 'a' : 'r'),
      chip('مذابة', `${fmt(s.melted)} ${small}`, 'b'),
      chip('ربح صافٍ', `${fmt(s.net)} ${cur()}`, 'g')));
    c.append(h('div', { class: 'bn-bar' }, h('i', { style: { width: usedPct + '%' } }), h('u', { style: { width: remPct + '%' } })));
    c.append(h('div', { class: 'bn-price' },
      h('span', {}, 'شراء القطعة:'), h('s', {}, fmt(buyBase0(b))), h('em', {}, `${fmt(s.costNow)} ${cur()}`),
      s.saleNow ? h('span', { class: 'bn-sep' }, `وبيعه ${fmt(s.saleNow)}`) : null));
    c.append(h('div', { class: 'bn-foot' },
      h('span', {}, s.empty ? `اكتمل ${b.closedAt ? fmtDate(b.closedAt) : '—'}` : `المباع من البونص ${fmt(s.used)} ${small}`),
      h('span', { class: 'bn-more' }, open ? 'إغلاق ▲' : 'التفاصيل ▼')));
    c.addEventListener('click', e => {
      if (e.target.closest('.bn-act')) return;
      st.open = open ? null : b.id;
      draw();
    });
    if (open) c.append(detail(b, s));
    return c;
  }

  function draw() {
    const q = st.f.q.trim();
    let rows = Bonus.list().map(b => ({ b, s: Bonus.stats(b) }));
    if (q) rows = rows.filter(x => prodMatches(x.s.p || { brandName: x.b.productName, company: x.b.company }, q));
    rows = rows.filter(x => st.f.status === 'all' || (st.f.status === 'closed' ? x.s.empty : !x.s.empty));
    const cards = h('div', { class: 'bn-list' });
    rows.forEach(x => cards.append(card(x.b, x.s)));
    bodyBox.innerHTML = '';
    bodyBox.append(cards);
    if (!cards.children.length) bodyBox.append(h('div', { class: 'empty-note' },
      q ? 'لا بونص مطابق للبحث' : (st.f.status === 'closed'
        ? 'لا بونصات سابقة بعد — ما ينفد عدده يُخزَّن هنا تلقائياً'
        : 'لا بونصات مسجّلة — اضغط «إضافة بونص» لتسجيل أول عرض من المذخر')));
    kpi.innerHTML = '';
    kpi.append(
      sumCard('بونصات جارية', String(rows.filter(x => !x.s.empty).length), 'b'),
      sumCard('بونصات منتهية', String(rows.filter(x => x.s.empty).length), 'n'),
      sumCard('قيمة البونص (تكلفة)', `${fmt(Math.round(rows.reduce((a, x) => a + x.s.savedCost, 0) * 100) / 100)} ${cur()}`, 'a'),
      sumCard('ربح محقق', `${fmt(Math.round(rows.reduce((a, x) => a + x.s.realized, 0) * 100) / 100)} ${cur()}`, 'g'),
      sumCard('ربح متوقع', `${fmt(Math.round(rows.reduce((a, x) => a + x.s.expected, 0) * 100) / 100)} ${cur()}`, 'r'),
      h('div', { class: 'sum-card big' }, h('label', {}, 'الربح الصافي الكلي'),
        h('b', {}, `${fmt(Math.round(rows.reduce((a, x) => a + x.s.net, 0) * 100) / 100)} ${cur()}`)));
    footBox.innerHTML = '';
    footBox.append(
      sumCard('دفاتر معروضة', String(rows.length), 'b'),
      sumCard('قيمة الحر المتبقي (تكلفة)', `${fmt(Math.round(rows.reduce((a, x) => a + x.s.freeCost, 0) * 100) / 100)} ${cur()}`, 'a'),
      sumCard('القيمة المذابة في الأسعار', `${fmt(Math.round(rows.reduce((a, x) => a + x.s.meltValue, 0) * 100) / 100)} ${cur()}`, 'n'),
      h('div', { class: 'sum-card big' }, h('label', {}, 'حرّ غير مذاب قابل للتذويب'),
        h('b', {}, `${fmt(Math.round(rows.reduce((a, x) => a + Math.max(0, x.s.bonusBase - x.s.melted - x.s.used), 0) * 100) / 100)} قطعة`)));
  }
}
/* ───────────────────────── 20-ب) مخزن مفاتيح الذكاء الاصطناعي: عدد غير محدود، يُرفع للسحابة، ويدور تلقائياً ───────────────────────── */
const KeyPool = (() => {
  let list = [], loaded = null, polling = false, listening = false, cssDone = false;
  const purged = new Set();
  const subs = new Set();
  const S = x => String(x == null ? '' : x).trim();
  const cloudReady = () => typeof Sync !== 'undefined' && Sync.ready && Sync.db;
  const notify = () => subs.forEach(f => { try { f(); } catch (_) {} });
  const persistLocal = () => ActionHistory.silent(() => DB.put('meta', { id: 'aikeys', list: JSON.parse(JSON.stringify(list)), purged: [...purged] })).catch(() => {});
    const norm = k => ({
    /* ★ هذا المخزن هو نفسه الذي يقرأه مركز الذكاء الاصطناعي (meta/aikeys + pos/aiKeys):
       حذف provider كان يمسح نوع المفتاح عند كل تحديث من الموسوعة، فيُحسب المفتاح Gemini
       وهو ليس كذلك، يُرفض من جوجل، ويوسم «مرفوض» على كل الأجهزة — فيموت الماسح والموسوعة معاً */
    id: S(k.id), key: S(k.key), provider: S(k.provider), label: S(k.label), addedAt: +k.addedAt || 0, disabled: !!k.disabled, bad: S(k.bad), used: +k.used || 0,
    noCredits: !!k.noCredits, updatedAt: +k.updatedAt || 0,
    ex: Object.fromEntries(Object.entries(k.ex || {}).map(([a, b]) => [a, +b || 0])),
    /* exAt = متى استُهلك (لترتيب الأولوية)، و ex = متى يعود — كان أحدهما ينسخ الآخر فيمحى الترتيب */
    exAt: Object.fromEntries(Object.entries(k.exAt || {}).map(([a, b]) => [a, +b || 0])),
  });
  const pushCloud = k => {
    if (!cloudReady()) return;
    try { Sync.db.ref('pos/aiKeys/' + k.id).set(JSON.parse(JSON.stringify(k))).catch(e => console.warn('aiKeys cloud:', e)); } catch (_) {}
  };
  const upsert = k => {
    const n = norm(k || {});
    if (!n.id || !n.key || purged.has(n.id)) return;
    const i = list.findIndex(x => x.id === n.id);
    /* نفس قاعدة مركز الذكاء: الأحدث يفوز، ونسخة قديمة (من هنا أو من جهاز آخر) لا تمسح حالة أحدث */
    if (i >= 0) { if ((+n.updatedAt || 0) < (list[i].updatedAt || 0)) return; list[i] = n; } else list.push(n);
  };

  /* الاستماع للسحابة: أي مفتاح يُضاف أو تتغير حالته على أي جهاز يصل لكل الأجهزة */
  function listen() {
    if (listening || polling) return;
    polling = true;
    const t = setInterval(() => {
      if (!cloudReady()) return;
      clearInterval(t); polling = false; listening = true;
      const ref = Sync.db.ref('pos/aiKeys');
      const apply = snap => { const v = snap.val(); if (v && v.id) ActionHistory.silentCall(() => { upsert(v); persistLocal(); notify(); }); };
      ref.on('child_added', apply, e => console.warn('aiKeys:', e));
      ref.on('child_changed', apply, e => console.warn('aiKeys:', e));
      ref.on('child_removed', snap => {
        const id = snap.key;
        /* مفتاح اختفى من السحابة ولم يحذفه أحد هنا: نعيدها إليه ولا نمسحه من القرص */
        const k = list.find(x => x.id === id);
        if (k) setTimeout(() => pushCloud(k), 1500);
      }, e => console.warn('aiKeys:', e));
      ref.once('value').then(s => { const c = s.val() || {}; list.forEach(k => { if (!c[k.id]) pushCloud(k); }); }).catch(() => {});
    }, 1500);
  }
  function load() {
    if (!loaded) loaded = (async () => {
      try {
        const [m, g] = await Promise.all([DB.get('meta', 'aikeys'), DB.get('meta', 'aiGone')]);
        arr(g && g.list).forEach(id => purged.add(S(id)));
        arr(m && m.purged).forEach(id => purged.add(S(id)));
        if (m && Array.isArray(m.list)) m.list.forEach(upsert);
      } catch (_) {}
      notify();
    })();
    listen();
    return loaded;
  }

  /* الأولوية: مفتاح استُهلك سابقاً وعاد متاحاً (الأقدم استهلاكاً أولاً)، ثم المفاتيح التي لم تُستهلك بترتيب إضافتها */
  function next(tried, tier, can) {
    const now = Date.now();
    const av = list.filter(k => !k.disabled && !k.bad && !tried.has(k.id) && (k.ex[tier] || 0) <= now && (!can || can(k)));
    const back = av.filter(k => (k.exAt[tier] || 0) > 0).sort((a, b) => a.exAt[tier] - b.exAt[tier]);
    const fresh = av.filter(k => !((k.exAt[tier] || 0) > 0)).sort((a, b) => a.addedAt - b.addedAt);
    return back[0] || fresh[0] || null;
  }
  const mark = (id, fn) => {
    const k = list.find(x => x.id === id); if (!k) return;
    return ActionHistory.silent(() => {
      fn(k); k.updatedAt = Date.now();
      return persistLocal().then(() => { pushCloud(k); notify(); });
    });
  };
  const exhaust = (id, tier, until) => mark(id, k => { k.ex[tier] = until; k.exAt[tier] = Date.now(); });
  const markBad = (id, why) => mark(id, k => { k.bad = S(why).slice(0, 80) || 'مرفوض'; });
  const touch = id => mark(id, k => { k.used = (k.used || 0) + 1; });
  const resetState = id => mark(id, k => { k.bad = ''; k.ex = { pro: 0, flash: 0 }; });
  const toggle = id => mark(id, k => { k.disabled = !k.disabled; if (!k.disabled) k.bad = ''; });
  const soonest = tier => {
    const now = Date.now();
    const t = list.filter(k => !k.disabled && !k.bad && k.ex[tier] > now).map(k => k.ex[tier]);
    return t.length ? Math.min(...t) : 0;
  };
  async function remove(id) {
    list = list.filter(x => x.id !== id);
    persistLocal(); notify();
    if (cloudReady()) { try { await Sync.db.ref('pos/aiKeys/' + id).remove(); } catch (e) { console.warn('aiKeys remove:', e); } }
  }
  async function addMany(text, label) {
    await load();
    const keys = String(text || '').split(/[\s,;]+/).map(S).filter(Boolean);
    let added = 0, dup = 0, bad = 0;
    for (const key of keys) {
      if (!/^[A-Za-z0-9_\-]{20,}$/.test(key)) { bad++; continue; }
      if (list.some(x => x.key === key)) { dup++; continue; }
      const k = norm({ id: uid(), key, label: keys.length === 1 ? label : '', addedAt: Date.now() + added });
      list.push(k); pushCloud(k); added++;
    }
    persistLocal(); notify();
    return { added, dup, bad };
  }

  function css() {
    if (cssDone) return; cssDone = true;
    const st = document.createElement('style'); st.id = 'kp-css';
    st.textContent = `
.kp-wrap{display:flex;flex-direction:column;gap:12px}
.kp-ta,.kp-in{width:100%;border:1.5px solid var(--line);border-radius:12px;padding:10px 13px;font-weight:700;outline:none;font-family:inherit}
.kp-ta{direction:ltr;resize:vertical}
.kp-list{display:flex;flex-direction:column;gap:8px;max-height:46vh;overflow:auto}
.kp-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;border:1px solid var(--line);border-radius:14px;padding:9px 12px}
.kp-row.cur{border-color:#14b8a6;box-shadow:0 0 0 3px rgba(20,184,166,.16)}
.kp-name{font-weight:900}
.kp-mask{direction:ltr;font-family:monospace;color:var(--muted);font-weight:700}
.kp-chip{display:inline-block;padding:0 10px;border-radius:999px;font-size:12px;font-weight:900;line-height:1.9}
.kp-chip.ok{background:#d9f7e6;color:#047857}.kp-chip.warn{background:#fff0c9;color:#a16207}.kp-chip.bad{background:#ffdcdc;color:#b91c1c}.kp-chip.na{background:#e6ecec;color:#52615f}.kp-chip.cur{background:#14b8a6;color:#fff}
.kp-sp{flex:1}
.kp-info{font-weight:800;font-size:13px;color:var(--muted);line-height:1.9}
`;
    document.head.append(st);
  }

  function openManager() {
    css();
    const ta = h('textarea', { class: 'kp-ta', rows: 3, dir: 'ltr', placeholder: 'AIza…  الصق مفتاحاً أو عدة مفاتيح (كل مفتاح في سطر)' });
    const lbl = h('input', { class: 'kp-in', placeholder: 'اسم اختياري للمفتاح (يُستعمل عند إضافة مفتاح واحد)' });
    const info = h('div', { class: 'kp-info' });
    const box = h('div', { class: 'kp-list' });
    const draw = () => {
      box.innerHTML = '';
      const now = Date.now();
      const cur = next(new Set(), 'pro');
      const rows = [...list].sort((a, b) => a.addedAt - b.addedAt);
      const ready = rows.filter(k => !k.disabled && !k.bad && k.ex.pro <= now).length;
      info.textContent = `${rows.length} مفتاح — جاهز الآن للموديل الأذكى: ${ready}. المفاتيح محفوظة في السحابة وتصل لكل الأجهزة، ويُستخدم أول مفتاح جاهز وعند استهلاكه يُنتقل للتالي تلقائياً، وأي مفتاح يعود متاحاً تكون له الأولوية.`;
      if (!rows.length) { box.append(h('div', { class: 'empty-note' }, 'لا توجد مفاتيح بعد — الصق مفاتيحك بالأعلى')); return; }
      rows.forEach((k, i) => {
        let chip;
        if (k.bad) chip = h('span', { class: 'kp-chip bad' }, 'مرفوض: ' + k.bad);
        else if (k.disabled) chip = h('span', { class: 'kp-chip na' }, 'معطّل');
        else if (k.ex.pro > now) chip = h('span', { class: 'kp-chip warn' }, `مستهلك حتى ${fmtDate(k.ex.pro)} ${fmtTime(k.ex.pro)}`);
        else chip = h('span', { class: 'kp-chip ok' }, k.exAt.pro > 0 ? 'عاد متاحاً — له الأولوية' : 'جاهز');
        box.append(h('div', { class: 'kp-row' + (cur && cur.id === k.id ? ' cur' : '') },
          h('span', { class: 'kp-name' }, k.label || `مفتاح ${i + 1}`),
          h('span', { class: 'kp-mask' }, k.key.slice(0, 6) + '…' + k.key.slice(-4)),
          chip,
          cur && cur.id === k.id ? h('span', { class: 'kp-chip cur' }, 'يُستخدم الآن') : null,
          h('span', { class: 'kp-chip na' }, `استُخدم ${k.used} مرة`),
          h('span', { class: 'kp-sp' }),
          (k.bad || k.ex.pro > now || k.ex.flash > now) ? h('button', { class: 'mini-btn blue', onclick: () => resetState(k.id) }, 'تصفير الحالة') : null,
          h('button', { class: 'mini-btn blue', onclick: () => toggle(k.id) }, k.disabled ? 'تفعيل' : 'تعطيل'),
          h('button', { class: 'mini-btn red', onclick: async () => {
            if (await confirmBox('حذف هذا المفتاح نهائياً من كل الأجهزة؟', { danger: true, okLabel: 'حذف' })) { await remove(k.id); toast('حُذف المفتاح', 'b'); }
          } }, 'حذف')));
      });
    };
    const addBtn = h('button', { class: 'btn g', onclick: async () => {
      if (!ta.value.trim()) return toast('الصق المفتاح أولاً', 'r');
      const r = await addMany(ta.value, lbl.value);
      if (!r.added && !r.dup) return toast('لم يُقبل أي مفتاح — تأكد من نسخه كاملاً', 'r');
      ta.value = ''; lbl.value = '';
      toast(`أُضيف ${r.added} مفتاح` + (r.dup ? ` — ${r.dup} مكرر` : '') + (r.bad ? ` — ${r.bad} غير صالح` : ''), r.added ? 'g' : 'r');
    } }, h('span', { html: icon('plus') }), 'إضافة وحفظ في السحابة');
    const body = h('div', { class: 'kp-wrap' }, ta, lbl, h('div', {}, addBtn), info, box);
    openModal({ title: 'مفاتيح الموسوعة الدوائية', icon: 'lock', body, wide: true, onClose: () => subs.delete(draw) });
    subs.add(draw);
    load().then(draw);
    draw();
  }

  /* ═════ تفضيلات مشتركة بين الأجهزة + اكتشاف النماذج + ترتيب الأذكى ═════ */
  const arr = x => Array.isArray(x) ? x : (x && typeof x === 'object' ? Object.values(x) : []);
  const mkey = n => String(n).replace(/[.#$\/\[\]]/g, '_');
  const unkey = s => String(s).replace(/_/g, '.');
  let prefs = { mode: 'auto', list: [], verify: true };
  let prefsP = null, prefsPoll = false, prefsListening = false;
  const normPrefs = p => ({ mode: p && p.mode === 'manual' ? 'manual' : 'auto', list: arr(p && p.list).map(S).filter(Boolean), verify: !(p && p.verify === false) });
  function loadPrefs() {
    if (!prefsP) prefsP = (async () => {
      try { const m = await DB.get('meta', 'aiprefs'); if (m && m.p) prefs = normPrefs(m.p); } catch (_) {}
      notify();
    })();
    if (!prefsListening && !prefsPoll) {
      prefsPoll = true;
      const t = setInterval(() => {
        if (!cloudReady()) return;
        clearInterval(t); prefsPoll = false; prefsListening = true;
        Sync.db.ref('pos/aiPrefs').on('value', s => {
          const v = s.val();
          if (v) ActionHistory.silentCall(() => { prefs = normPrefs(v); DB.put('meta', { id: 'aiprefs', p: prefs }).catch(() => {}); notify(); });
        }, e => console.warn('aiPrefs:', e));
      }, 1500);
    }
    return prefsP;
  }
  const loadAll = async () => { await load(); await loadPrefs(); };
  async function setPrefs(patch) {
    return ActionHistory.perform('تعديل تفضيلات الموسوعة', null, async () => {
      await loadPrefs();
      prefs = normPrefs({ ...prefs, ...patch });
      await DB.put('meta', { id: 'aiprefs', p: prefs }).catch(() => {});
      if (cloudReady()) { try { await Sync.db.ref('pos/aiPrefs').set(JSON.parse(JSON.stringify(prefs))); } catch (_) {} }
      notify();
    });
  }

  const mCache2 = new Map();
  const mErr = new Map();
  async function models(apiKey, force) {
    const c = mCache2.get(apiKey);
    if (!force && c && Date.now() - c.ts < 600000) return c.list;
    try {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000&key=' + encodeURIComponent(apiKey));
      if (!r.ok) {
        let msg = '';
        try { const e = await r.json(); msg = S(e && e.error && e.error.message).slice(0, 120); } catch (_) {}
        mErr.set(apiKey, `HTTP ${r.status}${msg ? ': ' + msg : ''}`);
        return null;
      }
      const d = await r.json();
      const names = (d.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent')).map(m => String(m.name || '').replace(/^models\//, ''));
      mCache2.set(apiKey, { list: names, ts: Date.now() });
      mErr.delete(apiKey);
      return names;
    } catch (e) {
      mErr.set(apiKey, 'تعذّر الاتصال بخوادم Google: ' + ((e && e.message) || ''));
      return null;
    }
  }
  const canUse = (k, model) => { const c = mCache2.get(k.key); return !c || !c.list || c.list.includes(model); };
  const BAD = /(tts|transcribe|speech|native-audio|image|live|audio|robotics|computer|embedding|learnlm|vision|gemma|nano|customtools|custom|tuned|veo|lyria|imagen|exp|thinking|aqa)/;
  const ver = n => { const m = /gemini-(\d+(?:\.\d+)?)/.exec(n); return m ? parseFloat(m[1]) : 0; };
  const isPro = n => /pro/.test(n);
  const cmp = (a, b) => (isPro(b) - isPro(a)) || (ver(b) - ver(a)) || (/preview/.test(a) - /preview/.test(b)) || a.localeCompare(b);
  const legacyGem = /^gemini-2\.(?:0|5)(?:-|$)/i;
  const rank = names => {
    const valid = [...new Set(names)].filter(n => /^gemini-/.test(n) && !BAD.test(n));
    const current = valid.filter(n => !legacyGem.test(n));
    return (current.length ? current : valid).sort(cmp);
  };
  const allCached = () => [...new Set([].concat(...list.map(k => (mCache2.get(k.key) || {}).list || [])))];
  const pickList = () => rank(allCached());

  /* ترتيب النماذج: تلقائي = الأذكى (Pro الأحدث) أولاً ثم Flash احتياطاً، أو يدوي بترتيبك */
  async function plan() {
    await loadPrefs();
    const keys = list.filter(k => !k.disabled && !k.bad);
    const lists = await Promise.all(keys.map(k => models(k.key)));
    const all = [].concat(...lists.filter(Boolean));
    let order = [];
    if (prefs.mode === 'manual' && prefs.list.length) order = all.length ? prefs.list.filter(n => all.includes(n)) : prefs.list.slice();
    if (!order.length) {
      const r = rank(all);
      order = [...r.filter(isPro).slice(0, 4), ...r.filter(n => !isPro(n)).slice(0, 2)];
    }
    if (!order.length) order = ['gemini-flash-latest', 'gemini-flash-lite-latest'];
    return order;
  }
  const soonestAny = () => {
    const now = Date.now(); let m = 0;
    list.forEach(k => { if (k.disabled || k.bad) return; Object.values(k.ex).forEach(u => { if (u > now && (!m || u < m)) m = u; }); });
    return m;
  };

  let css2Done = false;
  function css2() {
    if (css2Done) return; css2Done = true;
    const st = document.createElement('style'); st.id = 'kp-css2';
    st.textContent = `
.kp-card{border:1px solid var(--line);border-radius:16px;padding:14px 16px;display:flex;flex-direction:column;gap:10px}
.kp-h{font-weight:900;font-size:15px}
.kp-seg{display:flex;gap:8px;flex-wrap:wrap}
.kp-seg button{border:1.5px solid var(--line);background:transparent;color:inherit;font:inherit;font-weight:800;border-radius:12px;padding:8px 16px;cursor:pointer}
.kp-seg button.on{background:#14b8a6;border-color:#14b8a6;color:#fff}
.kp-chk{display:flex;align-items:center;gap:8px;font-weight:800;cursor:pointer;line-height:1.8}
.kp-ord{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.kp-m{display:flex;align-items:center;gap:6px;border:1px solid var(--line);border-radius:12px;padding:5px 10px;font-weight:800;direction:ltr}
.kp-m b{color:#14b8a6}
.kp-m button{border:0;background:transparent;color:inherit;cursor:pointer;font-weight:900;padding:0 4px}
.kp-sel{border:1.5px solid var(--line);border-radius:10px;padding:7px 10px;font:inherit;font-weight:700;background:transparent;color:inherit;direction:ltr}
`;
    document.head.append(st);
  }

  function renderPanel(box) {
    css(); css2();
    let seen = false, order = [], busy = false;
    const wrap = h('div', { class: 'kp-wrap', style: { maxWidth: '920px' } });
    box.append(wrap);
    const ta = h('textarea', { class: 'kp-ta', rows: 3, dir: 'ltr', placeholder: 'AIza…  الصق مفتاحاً أو عدة مفاتيح (كل مفتاح في سطر)' });
    const lbl = h('input', { class: 'kp-in', placeholder: 'اسم اختياري (يُستعمل عند إضافة مفتاح واحد)' });
    const scanBtn = h('button', { class: 'btn b', onclick: () => scan() }, 'فحص النماذج المتاحة لكل المفاتيح');
    const sum = h('div', { class: 'kp-info' });
    const stratBox = h('div', { class: 'kp-card' });
    const rowsBox = h('div', { class: 'kp-list', style: { maxHeight: 'none' } });
    const addBtn = h('button', { class: 'btn g', onclick: async () => {
      if (!ta.value.trim()) return toast('الصق المفتاح أولاً', 'r');
      const r = await addMany(ta.value, lbl.value);
      if (!r.added && !r.dup) return toast('لم يُقبل أي مفتاح — تأكد من نسخه كاملاً', 'r');
      ta.value = ''; lbl.value = '';
      toast(`أُضيف ${r.added} مفتاح` + (r.dup ? ` — ${r.dup} مكرر` : '') + (r.bad ? ` — ${r.bad} غير صالح` : ''), r.added ? 'g' : 'r');
      scan();
    } }, h('span', { html: icon('plus') }), 'إضافة وحفظ في السحابة');
    wrap.append(
      h('div', { class: 'kp-card' }, h('div', { class: 'kp-h' }, 'إضافة مفاتيح Gemini (30 مفتاحاً وأكثر)'), ta, lbl,
        h('div', { style: { display: 'flex', gap: '10px', flexWrap: 'wrap' } }, addBtn, scanBtn), sum),
      stratBox,
      h('div', { class: 'kp-card' }, h('div', { class: 'kp-h' }, 'المفاتيح المحفوظة'), rowsBox));

    const drawStrat = () => {
      stratBox.innerHTML = '';
      const chk = h('input', { type: 'checkbox', onchange: e => setPrefs({ verify: e.target.checked }) });
      chk.checked = prefs.verify;
      const modeBtn = (m, t) => h('button', { class: prefs.mode === m ? 'on' : '', onclick: () => {
        if (m === 'manual' && !prefs.list.length) setPrefs({ mode: 'manual', list: order.slice() }); else setPrefs({ mode: m });
      } }, t);
      const orderBox = h('div', { class: 'kp-ord' });
      if (prefs.mode === 'auto' || !prefs.list.length) {
        order.forEach((m, i) => orderBox.append(h('span', { class: 'kp-m' }, h('b', {}, String(i + 1)), m)));
      } else {
        const L = prefs.list;
        L.forEach((m, i) => orderBox.append(h('span', { class: 'kp-m' }, h('b', {}, String(i + 1)), m,
          h('button', { title: 'أعلى', onclick: () => { if (i) { const c = L.slice(); [c[i - 1], c[i]] = [c[i], c[i - 1]]; setPrefs({ list: c }); } } }, '▲'),
          h('button', { title: 'أسفل', onclick: () => { if (i < L.length - 1) { const c = L.slice(); [c[i + 1], c[i]] = [c[i], c[i + 1]]; setPrefs({ list: c }); } } }, '▼'),
          h('button', { title: 'حذف', onclick: () => setPrefs({ list: L.filter((_, j) => j !== i) }) }, '✕'))));
        const rest = pickList().filter(n => !L.includes(n));
        if (rest.length) {
          const sel = h('select', { class: 'kp-sel' }, h('option', { value: '' }, '+ إضافة نموذج…'), rest.map(n => h('option', { value: n }, n)));
          sel.onchange = () => { if (sel.value) setPrefs({ list: [...L, sel.value] }); };
          orderBox.append(sel);
        }
      }
      stratBox.append(
        h('div', { class: 'kp-h' }, 'استراتيجية اختيار النموذج'),
        h('div', { class: 'kp-seg' }, modeBtn('auto', 'تلقائي — الأذكى أولاً'), modeBtn('manual', 'يدوي — أرتّب بنفسي')),
        h('label', { class: 'kp-chk' }, chk, 'تدقيق مزدوج: كل نتيجة تُراجع مرة ثانية ببحث طبي مستقل قبل حفظها (يستهلك ضعف الحصة لكنه أدق)'),
        h('div', { class: 'kp-info' }, prefs.mode === 'auto' || !prefs.list.length
          ? 'يجرّب النظام أقوى نموذج متاح (Pro) عبر كل المفاتيح بالترتيب، ولا ينزل لنموذج أخف إلا إذا استُهلك الأقوى في كل المفاتيح. ترتيب الاستخدام الحالي:'
          : 'يجرّب النظام النماذج بالترتيب الذي تحدده، ولكل نموذج يدور على كل المفاتيح:'),
        orderBox);
    };

    const drawRows = () => {
      rowsBox.innerHTML = '';
      const now = Date.now(), top = order[0] ? mkey(order[0]) : '';
      const cur = top ? next(new Set(), top, k => canUse(k, order[0])) : null;
      const rows = [...list].sort((a, b) => a.addedAt - b.addedAt);
      const ready = rows.filter(k => !k.disabled && !k.bad && (!top || (k.ex[top] || 0) <= now)).length;
      sum.textContent = `${rows.length} مفتاح — جاهز للنموذج الأذكى (${order[0] || '—'}): ${ready}. كلها محفوظة في السحابة ومشتركة بين كل الأجهزة، وعند استهلاك مفتاح أثناء البحث يكمل التالي فوراً، وأي مفتاح يعود متاحاً تكون له الأولوية.`;
      if (!rows.length) { rowsBox.append(h('div', { class: 'empty-note' }, 'لا توجد مفاتيح بعد — الصق مفاتيحك بالأعلى')); return; }
      rows.forEach((k, i) => {
        const ml = (mCache2.get(k.key) || {}).list;
        const best = ml ? (rank(ml)[0] || '—') : '';
        let stc;
        if (k.bad) stc = h('span', { class: 'kp-chip bad' }, 'مرفوض: ' + k.bad);
        else if (k.disabled) stc = h('span', { class: 'kp-chip na' }, 'معطّل');
        else if (top && (k.ex[top] || 0) > now) stc = h('span', { class: 'kp-chip warn' }, `الأذكى مستهلك حتى ${fmtDate(k.ex[top])} ${fmtTime(k.ex[top])}`);
        else stc = h('span', { class: 'kp-chip ok' }, (top && (k.exAt[top] || 0) > 0) ? 'عاد متاحاً — له الأولوية' : 'جاهز');
        const others = Object.entries(k.ex).filter(([m, u]) => u > now && m !== top).map(([m, u]) => h('span', { class: 'kp-chip warn' }, `${unkey(m)} حتى ${fmtTime(u)}`));
        rowsBox.append(h('div', { class: 'kp-row' + (cur && cur.id === k.id ? ' cur' : '') },
          h('span', { class: 'kp-name' }, k.label || `مفتاح ${i + 1}`),
          h('span', { class: 'kp-mask' }, k.key.slice(0, 6) + '…' + k.key.slice(-4)),
          stc,
          cur && cur.id === k.id ? h('span', { class: 'kp-chip cur' }, 'يُستخدم الآن') : null,
          ml ? h('span', { class: 'kp-chip na' }, `${ml.length} نموذج — الأفضل: ${best}`) : h('span', { class: 'kp-chip na' }, 'لم يُفحص'),
          others,
          h('span', { class: 'kp-chip na' }, `استُخدم ${k.used} مرة`),
          h('span', { class: 'kp-sp' }),
          h('button', { class: 'mini-btn blue', onclick: async () => {
            const l = await models(k.key, true);
            toast(l ? `${l.length} نموذج متاح — الأفضل: ${rank(l)[0] || '—'}` : 'فشل الفحص — ' + (mErr.get(k.key) || 'سبب غير معروف'), l ? 'g' : 'r');
            refresh();
          } }, 'فحص'),
          (k.bad || Object.values(k.ex).some(u => u > now)) ? h('button', { class: 'mini-btn blue', onclick: () => resetState(k.id) }, 'تصفير الحالة') : null,
          h('button', { class: 'mini-btn blue', onclick: () => toggle(k.id) }, k.disabled ? 'تفعيل' : 'تعطيل'),
          h('button', { class: 'mini-btn red', onclick: async () => {
            if (await confirmBox('حذف هذا المفتاح نهائياً من كل الأجهزة؟', { danger: true, okLabel: 'حذف' })) { await remove(k.id); toast('حُذف المفتاح', 'b'); }
          } }, 'حذف')));
      });
    };

    const refresh = async () => {
      if (!seen && box.isConnected) seen = true;
      if (seen && !box.isConnected) { subs.delete(refresh); return; }
      order = await plan();
      drawStrat(); drawRows();
    };
    const scan = async () => {
      if (busy) return;
      busy = true; scanBtn.disabled = true; scanBtn.textContent = 'جارٍ الفحص…';
      try { await Promise.all(list.filter(k => !k.disabled).map(k => models(k.key, true))); } catch (_) {}
      busy = false; scanBtn.disabled = false; scanBtn.textContent = 'فحص النماذج المتاحة لكل المفاتيح';
      refresh();
    };
    subs.add(refresh);
    loadAll().then(() => scan());
    refresh();
  }

  function openManagerNew() {
    const body = h('div', {});
    renderPanel(body);
    const manager = openModal({ title: 'مفاتيح الذكاء الاصطناعي', icon: 'lock', body, wide: true });
    manager.overlay.dataset.assistantPrivate = 'true';
  }

  async function restoreMeta(rows) {
    if (!rows || typeof rows !== 'object') return;
    const has = key => Object.prototype.hasOwnProperty.call(rows, key);
    if (has('aikeys') || has('aiGone')) {
      const row = rows.aikeys;
      list = row && Array.isArray(row.list) ? row.list.map(norm).filter(k => k.id && k.key) : [];
      purged.clear();
      if (row) arr(row.purged).forEach(id => purged.add(S(id)));
      if (rows.aiGone && Array.isArray(rows.aiGone.list)) rows.aiGone.list.forEach(id => purged.add(S(id)));
      list = list.filter(k => !purged.has(k.id));
      loaded = Promise.resolve();
      notify();
    }
    if (has('aiprefs')) {
      prefs = rows.aiprefs && rows.aiprefs.p ? normPrefs(rows.aiprefs.p) : { mode: 'auto', list: [], verify: true };
      prefsP = Promise.resolve();
      notify();
    }
  }

  return { load: loadAll, next, exhaust, markBad, touch, soonest, soonestAny, openManager: openManagerNew, renderPanel, plan, models, canUse, mk: mkey, getPrefs: () => prefs, setPrefs, count: () => list.length, restoreMeta };
})();

/* ───────────────────────── 20-ب2) مركز الذكاء الاصطناعي: مفاتيح متعددة المزوّدين + ترتيب الأذكى + تدوير تلقائي ───────────────────────── */
const AIHub = (() => {
  const S = x => String(x == null ? '' : x).trim();
  const arr = x => Array.isArray(x) ? x : (x && typeof x === 'object' ? Object.values(x) : []);
  const cloudReady = () => typeof Sync !== 'undefined' && Sync.ready && Sync.db;
  const mkey = n => String(n).replace(/[.#$\/\[\]]/g, '_');
  const unkey = s => String(s).replace(/_/g, '.');
  const subs = new Set();
  const notify = () => subs.forEach(f => { try { f(); } catch (_) {} });

  function nextPTMidnight() {
    const now = Date.now();
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(now));
    const g = t => +parts.find(x => x.type === t).value;
    return now + (86400 - ((g('hour') % 24) * 3600 + g('minute') * 60 + g('second'))) * 1000 + 1000;
  }
  const nextUTCMidnight = () => { const d = new Date(); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) + 1000; };

  async function http(url, init, ms, signal) {
    const ctl = new AbortController();
    const abort = () => ctl.abort();
    if (signal && signal.aborted) abort();
    else if (signal && typeof signal.addEventListener === 'function') signal.addEventListener('abort', abort, { once: true });
    const to = setTimeout(abort, ms || 180000);
    try {
      const res = await fetch(url, { ...init, signal: ctl.signal });
      let data = null, txt = '';
      try { txt = await res.text(); data = JSON.parse(txt); } catch (_) {}
      return { res, data, txt };
    } finally {
      clearTimeout(to);
      if (signal && typeof signal.removeEventListener === 'function') signal.removeEventListener('abort', abort);
    }
  }

  /* تصنيف الأخطاء: مفتاح مرفوض / مفتاح مستهلك (حتى متى) / خطأ مؤقت / أداة بحث غير مدعومة */
  function fail(pid, res, data, txt) {
    const status = res.status, raw = String(txt || '').slice(0, 3000);
    const em = data && (data.error ? (data.error.message || (typeof data.error === 'string' ? data.error : '')) : (data.message || data.detail || ''));
    const msg = S(typeof em === 'string' ? em : '').slice(0, 160) || S(raw).slice(0, 160);
    const low = (msg + ' ' + raw).toLowerCase();
    const o = { ok: false, status, msg, retry: false };
    if (status === 401 || (status === 403 && /api ?key|authentic|leaked|invalid key|unauthor/.test(low)) || (status === 400 && /(api[ _-]?key|x-api-key)/.test(low) && /(invalid|not valid|incorrect)/.test(low))) { o.keyBad = true; return o; }
    /* 403 العام خطأ صلاحيات وليس حصة: لا يُخزَّن كاستهلاك حتى لا يُعلن نفاد المفاتيح ظلماً */
    if (status === 403) { o.permission = true; o.msg = msg || 'المزوّد رفض الطلب (صلاحيات/حساب)'; return o; }
    if (status === 402 || /insufficient[_ ]quota|credit balance|insufficient balance|out of credits/.test(low)) { o.until = Date.now() + 6 * 3600 * 1000; o.noCredits = true; return o; }
    if (status === 404 && /model|not found|no longer|does not exist/i.test(low)) { o.noModel = true; o.msg = 'هذا النموذج لم يعد متاحاً — تخطّاه'; return o; }
    if (status === 429 && /limit:\s*0\b/.test(low)) { o.noModel = true; o.msg = 'هذا النموذج غير مشمول بالحصة المجانية لهذا المفتاح (الحد 0)'; return o; }
    if (status === 429) {
      o.keyQuota = /generate_content_free_tier_requests|free_tier|quota exceeded for metric/i.test(low);
      if (/perday|per day|daily|requests per day|tokens per day|rpd/.test(low)) o.until = pid === 'gemini' ? nextPTMidnight() : nextUTCMidnight();
      else {
        const ra = parseFloat(res.headers && res.headers.get && res.headers.get('retry-after'));
        const m = /"retrydelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(low);
        o.until = Date.now() + ((isFinite(ra) ? Math.ceil(ra) : m ? Math.ceil(parseFloat(m[1])) + 2 : 65) * 1000);
      }
      return o;
    }
    if (status === 400 && /tool|search|ground|plugin|web_search/.test(low)) o.toolRejected = true;
    if ([500, 502, 503, 504, 529].includes(status)) o.retry = true;
    return o;
  }
  const listErr = (pid, res, data, txt) => { const f = fail(pid, res, data, txt); return new Error(`HTTP ${res.status}${f.msg ? ': ' + f.msg : ''}`); };

  /* ── المزوّدون ── */
  const GB = 'https://generativelanguage.googleapis.com/v1beta';
  const aHdr = key => ({ 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' });
  const listOA = (pid, base) => async (key, signal) => {
    const { res, data, txt } = await http(base + '/models', { headers: { Authorization: 'Bearer ' + key } }, 30000, signal);
    if (!res.ok) throw listErr(pid, res, data, txt);
    return arr(data && data.data).map(m => S(m.id)).filter(Boolean);
  };
  const chat = (pid, base, o = {}) => async (key, model, prompt, lite, noWeb, signal) => {
    const run = async search => {
      const body = { model, messages: [{ role: 'user', content: lite ? 'ping' : prompt }], max_tokens: lite ? 5 : (o.max || 8000) };
      if (search && !lite && o.search) Object.assign(body, o.search);
      const { res, data, txt } = await http(base + '/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }, body: JSON.stringify(body) }, lite ? 30000 : 180000, signal);
      if (!res.ok) return fail(pid, res, data, txt);
      const msg = data && data.choices && data.choices[0] && data.choices[0].message;
      const text = S(msg && (typeof msg.content === 'string' ? msg.content : arr(msg.content).map(x => x.text || '').join('')));
      if (!text) return { ok: false, status: 0, msg: 'ردّ فارغ', retry: false };
      const sources = [];
      arr(data.citations).forEach(u => { if (typeof u === 'string') sources.push({ t: '', u }); });
      arr(data.search_results).forEach(s => { if (s && s.url) sources.push({ t: S(s.title), u: S(s.url) }); });
      arr(msg && msg.annotations).forEach(a => { const c = a && (a.url_citation || a); if (c && c.url) sources.push({ t: S(c.title), u: S(c.url) }); });
      return { ok: true, text, sources };
    };
    let r = await run(!noWeb);
    if (!r.ok && r.toolRejected) r = await run(false);
    return r;
  };
  const vOf = (n, re) => { const m = re.exec(n); return m ? parseFloat(m[1]) : 0; };

  const P = {
    gemini: {
      label: 'Google Gemini', short: 'Gemini', grounded: true, top: 4, detect: /^AIza/,
      fallback: ['gemini-flash-latest', 'gemini-flash-lite-latest'],
      list: async (key, signal) => {
        const { res, data, txt } = await http(GB + '/models?pageSize=1000&key=' + encodeURIComponent(key), {}, 30000, signal);
        if (!res.ok) throw listErr('gemini', res, data, txt);
        return arr(data && data.models).filter(m => arr(m.supportedGenerationMethods).includes('generateContent')).map(m => String(m.name || '').replace(/^models\//, ''));
      },
      score: n => {
        if (!/^gemini-/.test(n) || /(tts|transcribe|speech|image|live|audio|robotics|computer|embedding|learnlm|vision|gemma|nano|custom|tuned|veo|lyria|imagen|exp|thinking|aqa|deep-research)/.test(n)) return -1;
        return (/pro/.test(n) ? 80 : 55) + vOf(n, /gemini-(\d+(?:\.\d+)?)/) * 3 - (/preview/.test(n) ? 1 : 0);
      },
      call: async (key, model, prompt, lite, noWeb, signal) => {
        const run = async (grounded, configured) => {
          const body = { contents: [{ role: 'user', parts: [{ text: prompt }] }] };
          if (configured) {
            const generationConfig = { temperature: 0.1, maxOutputTokens: 32000, responseMimeType: 'application/json' };
            if (/^gemini-3/i.test(model)) generationConfig.thinkingConfig = { thinkingLevel: 'LOW' };
            body.generationConfig = generationConfig;
          }
          if (grounded) body.tools = [{ google_search: {} }];
          const { res, data, txt } = await http(`${GB}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, 180000, signal);
          if (!res.ok) return fail('gemini', res, data, txt);
          const c0 = data && data.candidates && data.candidates[0];
          const text = arr(c0 && c0.content && c0.content.parts).filter(x => !x.thought).map(x => x.text || '').join('');
          if (!text.trim()) return { ok: false, status: 0, msg: (c0 && c0.finishReason) || 'ردّ فارغ', retry: false };
          const gm = (c0 && c0.groundingMetadata) || {};
          const sources = arr(gm.groundingChunks).map(g => g && g.web ? { t: S(g.web.title), u: S(g.web.uri) } : null).filter(Boolean);
          return { ok: true, text, sources };
        };
        let configured = true;
        let r = await run(!noWeb, configured);
        if (!r.ok && r.status === 400 && /responseMimeType|thinkingConfig|thinkingLevel/i.test(r.msg || '')) {
          configured = false;
          r = await run(!noWeb, configured);
        }
        if (!noWeb && !r.ok && r.toolRejected) {
          const fallback = await run(false, configured);
          if (fallback.ok) r = fallback;
        }
        return r;
      },
    },
    anthropic: {
      label: 'Anthropic Claude', short: 'Claude', grounded: true, top: 2, detect: /^sk-ant-/,
      fallback: ['claude-opus-5-5', 'claude-sonnet-5-5'],
      list: async (key, signal) => {
        const { res, data, txt } = await http('https://api.anthropic.com/v1/models?limit=100', { headers: aHdr(key) }, 30000, signal);
        if (!res.ok) throw listErr('anthropic', res, data, txt);
        return arr(data && data.data).map(m => S(m.id)).filter(Boolean);
      },
      score: n => {
        const f = /(mythos|fable|opus|sonnet|haiku)/.exec(n);
        if (!/^claude-/.test(n) || !f) return -1;
        const m = /claude-(?:(?:opus|sonnet|haiku|fable|mythos)-)?(\d+)(?:-(\d{1,2})(?=-|$))?/.exec(n);
        const v = m ? (+m[1] + (m[2] ? +m[2] / 10 : 0)) : 0;
        return { mythos: 99, fable: 96, opus: 94, sonnet: 84, haiku: 56 }[f[1]] + v * 2;
      },
      call: async (key, model, prompt, lite, noWeb, signal) => {
        const run = async tools => {
          const body = { model, max_tokens: lite ? 32 : 16000, messages: [{ role: 'user', content: prompt }] };
          if (tools) body.tools = [{ type: 'web_search_20250305', name: 'web_search', max_uses: 6 }];
          const { res, data, txt } = await http('https://api.anthropic.com/v1/messages', { method: 'POST', headers: aHdr(key), body: JSON.stringify(body) }, 180000, signal);
          if (!res.ok) return fail('anthropic', res, data, txt);
          const blocks = arr(data && data.content);
          const text = blocks.filter(b => b.type === 'text').map(b => b.text || '').join('');
          if (!text.trim()) return { ok: false, status: 0, msg: S(data && data.stop_reason) || 'ردّ فارغ', retry: false };
          const sources = [];
          blocks.forEach(b => { if (b.type === 'web_search_tool_result') arr(b.content).forEach(x => { if (x && x.url) sources.push({ t: S(x.title), u: S(x.url) }); }); });
          return { ok: true, text, sources };
        };
        let r = await run(!lite && !noWeb);
        if (!lite && !noWeb && !r.ok && r.toolRejected) {
          const fallback = await run(false);
          if (fallback.ok) r = fallback;
        }
        return r;
      },
    },
    openai: {
      label: 'OpenAI ChatGPT', short: 'ChatGPT', grounded: true, top: 2, detect: /^sk-(?!ant-|or-)[A-Za-z0-9_\-]{30,}$/,
      fallback: ['gpt-5', 'gpt-4.1'],
      list: listOA('openai', 'https://api.openai.com/v1'),
      score: n => {
        if (!/^(gpt-|o\d|chatgpt)/.test(n) || /(audio|realtime|tts|transcribe|image|embedding|moderation|instruct|search|vision|codex|dall|whisper|chat-latest|-16k|gpt-3|davinci|babbage)/.test(n)) return -1;
        let s;
        const g = /^gpt-(\d+(?:\.\d+)?)/.exec(n), o = /^o(\d)/.exec(n);
        if (g) { const v = parseFloat(g[1]); s = v >= 5 ? 88 + (v - 5) * 3 : v >= 4 ? 62 + (v - 4) * 10 : 40; }
        else if (o) s = 74 + (+o[1]) * 2;
        else s = 50;
        if (/pro/.test(n)) s += 6;
        if (/mini/.test(n)) s -= 22;
        if (/nano/.test(n)) s -= 35;
        return s;
      },
      call: async (key, model, prompt, lite, noWeb, signal) => {
        const run = async tool => {
          const body = { model, input: prompt, max_output_tokens: 16000 };
          if (tool) body.tools = [{ type: tool }];
          const { res, data, txt } = await http('https://api.openai.com/v1/responses', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }, body: JSON.stringify(body) }, 180000, signal);
          if (!res.ok) return fail('openai', res, data, txt);
          let text = ''; const sources = [];
          arr(data && data.output).forEach(o => { if (o.type === 'message') arr(o.content).forEach(c => { if (c.type === 'output_text') { text += c.text || ''; arr(c.annotations).forEach(a => { if (a && a.type === 'url_citation' && a.url) sources.push({ t: S(a.title), u: S(a.url) }); }); } }); });
          if (!text.trim()) return { ok: false, status: 0, msg: S(data && data.incomplete_details && data.incomplete_details.reason) || 'ردّ فارغ', retry: false };
          return { ok: true, text, sources };
        };
        let r = await run(!noWeb);
        if (!noWeb && !r.ok && r.toolRejected) r = await run(false);
        return r;
      },
    },
    perplexity: {
      label: 'Perplexity (بحث ويب مدمج)', short: 'Perplexity', grounded: true, top: 2, detect: /^pplx-/,
      static: ['sonar-reasoning-pro', 'sonar-pro', 'sonar'], fallback: ['sonar-reasoning-pro', 'sonar-pro'],
      score: n => ({ 'sonar-reasoning-pro': 84, 'sonar-pro': 80, 'sonar': 58 }[n] || -1),
      call: chat('perplexity', 'https://api.perplexity.ai', { max: 8000 }),
    },
    xai: {
      label: 'xAI Grok', short: 'Grok', grounded: false, top: 2, detect: /^xai-/,
      fallback: ['grok-4'], list: listOA('xai', 'https://api.x.ai/v1'),
      score: n => (!/^grok-/.test(n) || /(image|vision|imagine|video)/.test(n)) ? -1 : 70 + vOf(n, /grok-(\d+(?:\.\d+)?)/) * 4 - (/mini/.test(n) ? 15 : 0),
      call: chat('xai', 'https://api.x.ai/v1', { max: 12000 }),
    },
    deepseek: {
      label: 'DeepSeek', short: 'DeepSeek', grounded: false, top: 2, detect: /^sk-[0-9a-f]{32}$/,
      static: ['deepseek-reasoner', 'deepseek-chat'], fallback: ['deepseek-reasoner', 'deepseek-chat'],
      score: n => ({ 'deepseek-reasoner': 66, 'deepseek-chat': 58 }[n] || -1),
      call: chat('deepseek', 'https://api.deepseek.com', { max: 8000 }),
    },
    mistral: {
      label: 'Mistral', short: 'Mistral', grounded: false, top: 1, detect: null,
      fallback: ['mistral-large-latest'], list: listOA('mistral', 'https://api.mistral.ai/v1'),
      score: n => /mistral-large/.test(n) ? 68 : /mistral-medium/.test(n) ? 58 : -1,
      call: chat('mistral', 'https://api.mistral.ai/v1', { max: 8000 }),
    },
    groq: {
      label: 'Groq', short: 'Groq', grounded: false, top: 1, detect: /^gsk_/,
      fallback: ['openai/gpt-oss-120b'], list: listOA('groq', 'https://api.groq.com/openai/v1'),
      score: n => /gpt-oss-120b/.test(n) ? 62 : /llama-3\.3-70b/.test(n) ? 56 : -1,
      call: chat('groq', 'https://api.groq.com/openai/v1', { max: 8000 }),
    },
    openrouter: {
      label: 'OpenRouter', short: 'OpenRouter', grounded: true, top: 2, detect: /^sk-or-/,
      fallback: [], list: listOA('openrouter', 'https://openrouter.ai/api/v1'),
      score: n => {
        if (/:/.test(n)) return -1;
        if (/anthropic\/claude-(opus|fable)/.test(n)) return 92;
        if (/x-ai\/grok-4/.test(n)) return 84;
        if (/openai\/gpt-5(?!.*(mini|nano|chat|image|codex))/.test(n)) return 86;
        if (/google\/gemini-.*pro/.test(n) && !/image|preview-tts/.test(n)) return 82;
        if (/anthropic\/claude-sonnet/.test(n)) return 80;
        return -1;
      },
      call: chat('openrouter', 'https://openrouter.ai/api/v1', { max: 12000, search: { plugins: [{ id: 'web' }] } }),
    },
  };
  const DETECT = ['gemini', 'anthropic', 'openrouter', 'groq', 'perplexity', 'xai', 'deepseek', 'openai'];
  function detect(key) { for (const id of DETECT) { const p = P[id]; if (p.detect && p.detect.test(key)) return id; } return ''; }

  /* ── مخزن المفاتيح (محلي + سحابي مشترك بين الأجهزة) ──
     ★ الميراث المحلي هو الأساس: المفتاح يُقرأ من القرص فور فتح التطبيق، والسحابة تُضاف إليه لا العكس.
       كان الماسح يموت ثم يحيا لحظة فتح صفحة الإعدادات لأن أحداً لم يكن ينادي load() قبل ذلك،
       ولأن حدثَ حذفٍ من السحابة كان يمسح المفتاح الصالح من القرص بلا رجعة. */
  let list = [], loaded = null, polling = false, listening = false, arming = false, restoringMeta = false;
  const purged = new Set();          /* معرّفات حذفها المستخدم بيدِه — لا تُرجَع من السحابة أبداً */
  const persistLocal = () => ActionHistory.silent(() => DB.put('meta', { id: 'aikeys', list: JSON.parse(JSON.stringify(list)), purged: [...purged] })).catch(() => {});
  /* ★ سجلّ مستقل لشواهد الحذف: كان المخزن القديم (KeyPool) يعيد كتابة meta/aikeys من نسخته
     فيمسح قائمة المحذوفات معها، فترجع المفاتيح التي حذفها المستخدم من السحابة عند كل تشغيل */
  const persistGone = () => ActionHistory.silent(() => DB.put('meta', { id: 'aiGone', list: [...purged] })).catch(() => {});
  const norm = k => ({
    id: S(k.id), key: S(k.key), provider: S(k.provider) || detect(S(k.key)) || 'gemini', label: S(k.label),
    addedAt: +k.addedAt || 0, disabled: !!k.disabled, bad: S(k.bad), used: +k.used || 0,
    noCredits: !!k.noCredits, updatedAt: +k.updatedAt || 0,
    ex: Object.fromEntries(Object.entries(k.ex || {}).map(([a, b]) => [a, +b || 0])),
    exAt: Object.fromEntries(Object.entries(k.exAt || {}).map(([a, b]) => [a, +b || 0])),
  });
  const pushCloud = k => {
    if (!cloudReady()) return;
    try { Sync.db.ref('pos/aiKeys/' + k.id).set(JSON.parse(JSON.stringify(k))).catch(e => console.warn('aiKeys cloud:', e)); } catch (_) {}
  };
  const upsert = k => {
    const n = norm(k || {});
    if (!n.id || !n.key || purged.has(n.id)) return;
    const i = list.findIndex(x => x.id === n.id);
    /* الأحدث يفوز: نسخة سحابية قديمة لا تمسح حالة محليّة أحدث (عكسها كان يُعيد وسم «مرفوض» بعد تصفيره) */
    if (i >= 0) { if ((+n.updatedAt || 0) < (list[i].updatedAt || 0)) return; list[i] = n; } else list.push(n);
  };
  function listen() {
    if (listening || polling) return;
    polling = true;
    const t = setInterval(() => {
      if (!cloudReady()) return;
      clearInterval(t); polling = false; listening = true;
      const ref = Sync.db.ref('pos/aiKeys');
      const apply = snap => {
        if (restoringMeta) return;
        const v = snap.val();
        if (v && v.id) ActionHistory.silentCall(() => { upsert(v); persistLocal(); notify(); });
      };
      ref.on('child_added', apply, e => console.warn('aiKeys:', e));
      ref.on('child_changed', apply, e => console.warn('aiKeys:', e));
      ref.on('child_removed', snap => {
        if (restoringMeta) return;
        const id = snap.key;
        if (purged.has(id)) { list = list.filter(x => x.id !== id); ActionHistory.silentCall(() => { persistLocal(); notify(); }); return; }
        /* السحابة فقدت مفتاحاً لم يحذفه أحد هنا: لا نمسحه من القرص، بل نعيده إليها بعد لحظات */
        const k = list.find(x => x.id === id);
        if (k) setTimeout(() => pushCloud(k), 1500);
      }, e => console.warn('aiKeys:', e));
      ref.once('value').then(s => { const c = s.val() || {}; list.forEach(k => { if (!purged.has(k.id) && !c[k.id]) pushCloud(k); }); }).catch(() => {});
    }, 1500);
  }
  function load() {
    if (!loaded) loaded = (async () => {
      try {
        const [m, g] = await Promise.all([DB.get('meta', 'aikeys'), DB.get('meta', 'aiGone')]);
        arr(g && g.list).forEach(id => purged.add(S(id)));
        arr(m && m.purged).forEach(id => purged.add(S(id)));
        if (m && Array.isArray(m.list)) m.list.forEach(upsert);
      } catch (_) {}
      notify();
    })();
    listen();
    return loaded;
  }
  /* ★ الإقلاع: المرآة المحلية أولاً ثم سحبة سحابية واحدة ASAP — بلا انتظار صفحة الإعدادات ولا دوّار */
  function arm() {
    load();
    if (arming) return arming;
    if (arm.cloudDone) return loaded;
    arming = (async () => {
      let pullTimer = null;
      try {
        await load();
        const until = Date.now() + 30000;
        while (!cloudReady() && Date.now() < until) await new Promise(r => setTimeout(r, 250));
        if (!cloudReady()) return loaded;
        const pull = (async () => {
          const g = await Sync.db.ref('pos/aiGone').once('value').catch(() => null);
          if (restoringMeta) return loaded;
          if (g && g.val()) Object.keys(g.val()).forEach(id => purged.add(unkey(id)));
          const s = await Sync.db.ref('pos/aiKeys').once('value');
          if (restoringMeta) return loaded;
          const c = s.val() || {};
          Object.keys(c).forEach(id => { if (c[id] && c[id].id) upsert(c[id]); });
          /* ما عندنا ولا عند السحابة يُدفَع إليها — فلا يسبقنا جهاز بفارغ */
          list.forEach(k => { if (!purged.has(k.id) && !c[k.id]) pushCloud(k); });
          persistLocal(); notify();
          arm.cloudDone = true;
        })();
        await Promise.race([pull, new Promise(res => { pullTimer = setTimeout(res, Math.max(1, until - Date.now())); })]);
      } catch (e) { console.warn('aiKeys pull:', e); }
      finally { clearTimeout(pullTimer); arming = null; }
      return loaded;
    })();
    return arming;
  }

  /* ── التفضيلات المشتركة ── */
  let prefs = { mode: 'auto', list: [], verify: true }, prefsP = null, prefsPoll = false, prefsListening = false;
  const normPrefs = p => ({
    mode: p && p.mode === 'manual' ? 'manual' : 'auto',
    list: arr(p && p.list).map(S).filter(Boolean).map(n => n.includes(':') ? n : 'gemini:' + n),
    verify: !(p && p.verify === false),
  });
  function loadPrefs() {
    if (!prefsP) prefsP = (async () => {
      try { const m = await DB.get('meta', 'aiprefs'); if (m && m.p) prefs = normPrefs(m.p); } catch (_) {}
      notify();
    })();
    if (!prefsListening && !prefsPoll) {
      prefsPoll = true;
      const t = setInterval(() => {
        if (!cloudReady()) return;
        clearInterval(t); prefsPoll = false; prefsListening = true;
        Sync.db.ref('pos/aiPrefs').on('value', s => {
          const v = s.val();
          if (v) ActionHistory.silentCall(() => { prefs = normPrefs(v); DB.put('meta', { id: 'aiprefs', p: prefs }).catch(() => {}); notify(); });
        }, e => console.warn('aiPrefs:', e));
      }, 1500);
    }
    return prefsP;
  }
  const loadAll = async () => { await load(); await loadPrefs(); };
  /* ★ awaited: بلا انتظار كان أول تبديل (مثل «التدقيق المزدوج» في الإدخال السريع) يحفظ القيم الافتراضية
     فوق ترتيبك اليدوي قبل قراءته من قاعدة البيانات — فتُصفَّر قائمة النماذج ويُسحب الحذف إلى كل الأجهزة. */
  async function setPrefs(patch) {
    return ActionHistory.perform('تعديل تفضيلات الذكاء الاصطناعي', null, async () => {
      try { await loadPrefs(); } catch (_) {}
      prefs = normPrefs({ ...prefs, ...patch });
      await DB.put('meta', { id: 'aiprefs', p: prefs }).catch(() => {});
      if (cloudReady()) { try { await Sync.db.ref('pos/aiPrefs').set(JSON.parse(JSON.stringify(prefs))); } catch (_) {} }
      notify();
    });
  }

  /* ── حالة المفاتيح والاستهلاك لكل نموذج ── */
  function next(tried, modelId, can) {
    const t = mkey(modelId), now = Date.now();
    let av = list.filter(k => !k.disabled && !k.bad && !tried.has(k.id) && (k.ex[t] || 0) <= now && (!can || can(k)));
    /* ★ كل المفاتيح موسومة «مرفوض»؟ نجرّبها على أي حال — وسمٌ عابر من ميزة واحدة لا يُسكت الذكاء الاصطناعي كله (كمنطق keys) */
    if (!av.length) av = list.filter(k => !k.disabled && !tried.has(k.id) && (k.ex[t] || 0) <= now && (!can || can(k)));
    const back = av.filter(k => (k.exAt[t] || 0) > 0).sort((a, b) => a.exAt[t] - b.exAt[t]);
    const fresh = av.filter(k => !((k.exAt[t] || 0) > 0)).sort((a, b) => a.addedAt - b.addedAt);
    return back[0] || fresh[0] || null;
  }
  /* كل تعديل محلي يوسم بطابع زمني: به وحده تُعرف النسخة الأحدث عند دمج السحابة */
  const mark = (id, fn) => {
    const k = list.find(x => x.id === id); if (!k) return;
    return ActionHistory.silent(() => {
      fn(k); k.updatedAt = Date.now();
      return persistLocal().then(() => { pushCloud(k); notify(); });
    });
  };
  const exhaust = (id, modelId, until, noCredits) => mark(id, k => { const t = mkey(modelId); k.ex[t] = until; if (noCredits) k.noCredits = true; k.exAt[t] = Date.now(); });
  const markBad = (id, why) => mark(id, k => { k.bad = S(why).slice(0, 80) || 'مرفوض'; });
  const touch = id => mark(id, k => { k.used = (k.used || 0) + 1; });
  async function changeKey(id, label, fn) {
    return ActionHistory.perform(label, null, async () => {
      await load();
      const k = list.find(x => x.id === id); if (!k) return;
      fn(k); k.updatedAt = Date.now();
      await DB.put('meta', { id: 'aikeys', list: JSON.parse(JSON.stringify(list)), purged: [...purged] });
      pushCloud(k); notify();
    });
  }
  const resetState = id => changeKey(id, 'تصفير حالة مفتاح', k => { k.bad = ''; k.ex = {}; k.noCredits = false; });
  const toggle = id => changeKey(id, 'تغيير حالة مفتاح', k => { k.disabled = !k.disabled; if (!k.disabled) k.bad = ''; });
  const soonest = modelId => {
    const t = mkey(modelId), now = Date.now();
    const a = list.filter(k => !k.disabled && !k.bad && (k.ex[t] || 0) > now).map(k => k.ex[t]);
    return a.length ? Math.min(...a) : 0;
  };
  const soonestAny = () => {
    const now = Date.now(); let m = 0;
    list.forEach(k => { if (k.disabled || k.bad) return; Object.values(k.ex).forEach(u => { if (u > now && (!m || u < m)) m = u; }); });
    return m;
  };
  async function remove(id) {
    return ActionHistory.perform('حذف مفتاح ذكاء اصطناعي', null, async () => {
      list = list.filter(x => x.id !== id);
      purged.add(id);
      await Promise.all([
        DB.put('meta', { id: 'aikeys', list: JSON.parse(JSON.stringify(list)), purged: [...purged] }),
        DB.put('meta', { id: 'aiGone', list: [...purged] })
      ]); notify();
      /* شاهد حذف على السحابة: بلا هذا، أي ميراث سحابي أو جهاز يعيد المفتاح المحذوف فيومض «مرفوض» في كل مكان */
      if (cloudReady()) {
        try { await Sync.db.ref('pos/aiGone/' + id.replace(/[.#$[\]/]/g, '_')).set(Date.now()); } catch (_) {}
        try { await Sync.db.ref('pos/aiKeys/' + id).remove(); } catch (e) { console.warn('aiKeys remove:', e); } }
    });
  }
  async function addMany(text, provider, label) {
    return ActionHistory.perform('إضافة مفاتيح ذكاء اصطناعي', null, async () => {
      await load();
      const toks = String(text || '').replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '').split(/[\s,;]+/).map(x => x.replace(/^["'`]+|["'`]+$/g, '').trim()).filter(Boolean);
      const r = { added: 0, dup: 0, bad: 0, unknown: 0 };
      for (const key of toks) {
        if (!/^[\x21-\x7E]{12,}$/.test(key)) { r.bad++; continue; }
        if (list.some(x => x.key === key)) { r.dup++; continue; }
        const pid = provider || detect(key);
        if (!pid) { r.unknown++; continue; }
        const k = norm({ id: uid(), key, provider: pid, label: toks.length === 1 ? label : '', addedAt: Date.now() + r.added, updatedAt: Date.now() + r.added });
        list.push(k); pushCloud(k); r.added++;
      }
      await DB.put('meta', { id: 'aikeys', list: JSON.parse(JSON.stringify(list)), purged: [...purged] }); notify();
      return r;
    });
  }

  /* ── اكتشاف النماذج + الترتيب: الأذكى أولاً مع أفضلية للنماذج التي تبحث في الويب ── */
  const mCache = new Map(), mErr = new Map();
  async function call(k, m, prompt, lite, noWeb, signal) {
    const p = P[m.provider];
    try { return await p.call(k.key, m.model, prompt, lite, noWeb, signal); }
    catch (e) { return { ok: false, status: 0, retry: false, msg: e && e.name === 'AbortError' ? 'انتهت المهلة' : 'تعذّر الاتصال بـ ' + p.label }; }
  }
  async function models(k, force, signal) {
    const c = mCache.get(k.key);
    if (!force && c && Date.now() - c.ts < 600000) return c.list;
    const p = P[k.provider];
    if (!p) return null;
    try {
      let names;
      if (p.static) {
        const mm = p.static[p.static.length - 1];
        const r = await call(k, { provider: k.provider, model: mm }, 'ping', true, false, signal);
        if (!r.ok && !r.until) throw new Error(r.keyBad ? 'المفتاح مرفوض: ' + r.msg : `HTTP ${r.status || ''} ${r.msg || ''}`.trim());
        names = p.static.slice();
      } else names = await p.list(k.key, signal);
      mCache.set(k.key, { list: names, ts: Date.now() });
      mErr.delete(k.key);
      return names;
    } catch (e) {
      const m = (e && e.message) || '';
      mErr.set(k.key, e && e.name === 'AbortError' ? 'انتهت المهلة' : (/Failed to fetch|NetworkError|Load failed/i.test(m) ? `تعذّر الاتصال بـ ${p.label} (الإنترنت أو منع المتصفح لهذا المزوّد)` : m || 'خطأ'));
      return null;
    }
  }
  const mkM = (pid, model, score) => ({ id: pid + ':' + model, provider: pid, model, score: score || 0, grounded: !!P[pid].grounded, label: P[pid].short + ' · ' + model });
  const LEGACY_GEM = /^gemini-2\.(?:0|5)(?:-|$)/i;
  const preferCurrentGemini = (pid, names) => pid === 'gemini' && names.some(n => !LEGACY_GEM.test(n)) ? names.filter(n => !LEGACY_GEM.test(n)) : names;
  const parseId = id => { const i = id.indexOf(':'); return i < 0 ? null : { provider: id.slice(0, i), model: id.slice(i + 1) }; };
  const bannedPairs = new Set();
  const isBanned = x => bannedPairs.has(x);
  const banPair = (kid, mid) => bannedPairs.add(kid + '|' + mid);
  const canUse = (k, m) => { if (k.provider !== m.provider || isBanned(k.id + '|' + m.id)) return false; const c = mCache.get(k.key); return !c || !c.list || !c.list.length || c.list.includes(m.model); };

  async function plan(signal) {
    await loadPrefs();
    const keys = list.filter(k => !k.disabled).sort((a, b) => (a.bad ? 1 : 0) - (b.bad ? 1 : 0));
    const sets = {};
    const discover = async k => {
      const ctl = new AbortController();
      let stop;
      const stopped = new Promise(res => { stop = res; });
      const abort = () => { ctl.abort(); stop(null); };
      if (signal && signal.aborted) abort();
      else if (signal && typeof signal.addEventListener === 'function') signal.addEventListener('abort', abort, { once: true });
      const to = setTimeout(abort, 10000);
      try { return await Promise.race([models(k, false, ctl.signal), stopped]); }
      finally {
        clearTimeout(to);
        if (signal && typeof signal.removeEventListener === 'function') signal.removeEventListener('abort', abort);
      }
    };
    await Promise.all(keys.map(async k => { const l = preferCurrentGemini(k.provider, (await discover(k)) || []); sets[k.provider] = sets[k.provider] || new Set(); l.forEach(n => sets[k.provider].add(n)); }));
    if (signal && signal.aborted) return [];
    const cand = [];
    Object.keys(sets).forEach(pid => {
      const p = P[pid]; if (!p) return;
      let names = [...sets[pid]];
      if (!names.length) names = p.fallback.slice();
      const scored = names.map(n => ({ n, s: p.score(n) })).filter(x => x.s > 0).sort((a, b) => (b.s - a.s) || (a.n.length - b.n.length) || b.n.localeCompare(a.n));
      const seen = new Set();
      const dedup = [];
      for (const x of scored) {
        const base = x.n.replace(/-\d{8}$|-\d{4}-\d{2}-\d{2}$|-latest$/, '');
        if (seen.has(base)) continue;
        seen.add(base); dedup.push(x);
      }
      /* مزيج إلزامي: الأذكى أولاً ثم نموذجان اقتصاديان احتياطاً — حتى تعمل الموسوعة حتى لو كانت النماذج الذكية بلا حصة مجانية */
      const isLite = n => /(flash|lite|mini|haiku|small|instant|sonar$|8b)/i.test(n);
      dedup.filter(x => !isLite(x.n)).slice(0, Math.max(1, p.top - 2)).forEach(x => cand.push(mkM(pid, x.n, x.s + (p.grounded ? 30 : 0))));
      dedup.filter(x => isLite(x.n)).slice(0, 3).forEach(x => cand.push(mkM(pid, x.n, x.s + (p.grounded ? 30 : 0))));
    });
    cand.sort((a, b) => b.score - a.score);
    let order = cand;
    if (prefs.mode === 'manual' && prefs.list.length) {
      const man = prefs.list.map(parseId).filter(x => x && P[x.provider] && sets[x.provider] && (!sets[x.provider].size || sets[x.provider].has(x.model))).map(x => mkM(x.provider, x.model, 0));
      /* ★ الترتيب اليدوي لا يُسكِت الذكاء الاصطناعي: إذا لم يُطابق أيُّ عنصرٍ نموذجاً مكتshفاً فعلاً نبقى على الترتيب التلقائي، بدل قائمة فارغة تُنهي البحث بصمت */
      if (man.length) {
        const chosen = new Set(man.map(m => m.id));
        order = [...man, ...cand.filter(m => !chosen.has(m.id))];
      }
    }
    return order;
  }
  /* كل نماذج الرؤية المكتشفة لدى المفاتيح — سند احتياطي حين يستبعد الترتيب المفضّل النماذجَ الموسومة باستهلاك قديم */
  function visionPool() {
    const out = [];
    Object.keys(P).forEach(pid => {
      const p = P[pid];
      if (!p) return;
      const seen = new Set();
      list.filter(k => !k.disabled && !k.bad && k.provider === pid).forEach(k => {
        preferCurrentGemini(pid, (mCache.get(k.key) || {}).list || []).forEach(n => {
          if (seen.has(n)) return;
          seen.add(n);
          const s = p.score(n);
          if (s > 0) out.push(mkM(pid, n, s));
        });
      });
    });
    return out;
  }
  function pickList() {
    const out = [];
    Object.keys(P).forEach(pid => {
      const names = new Set();
      list.forEach(k => { if (k.provider === pid) ((mCache.get(k.key) || {}).list || []).forEach(n => names.add(n)); });
      [...names].map(n => ({ n, s: P[pid].score(n) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s).forEach(x => out.push(pid + ':' + x.n));
    });
    return out;
  }
  const labelOf = id => { const x = parseId(id); return x && P[x.provider] ? P[x.provider].short + ' · ' + x.model : id; };
  const bestOf = k => {
    const l = (mCache.get(k.key) || {}).list, p = P[k.provider];
    if (!l || !p) return '';
    const s = l.map(n => ({ n, s: p.score(n) })).filter(x => x.s > 0).sort((a, b) => (b.s - a.s) || (a.n.length - b.n.length));
    return s[0] ? s[0].n : '—';
  };

  /* ── واجهة التبويب ── */
  let cssDone = false;
  function css() {
    if (cssDone) return; cssDone = true;
    const st = document.createElement('style'); st.id = 'ah-css';
    st.textContent = `
.kp-wrap{display:flex;flex-direction:column;gap:12px}
.kp-ta,.kp-in{width:100%;border:1.5px solid var(--line);border-radius:12px;padding:10px 13px;font-weight:700;outline:none;font-family:inherit}
.kp-ta{direction:ltr;resize:vertical}
.kp-list{display:flex;flex-direction:column;gap:8px}
.kp-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;border:1px solid var(--line);border-radius:14px;padding:9px 12px}
.kp-row.cur{border-color:#14b8a6;box-shadow:0 0 0 3px rgba(20,184,166,.16)}
.kp-name{font-weight:900}
.kp-mask{direction:ltr;font-family:monospace;color:var(--muted);font-weight:700}
.kp-chip{display:inline-block;padding:0 10px;border-radius:999px;font-size:12px;font-weight:900;line-height:1.9}
.kp-chip.ok{background:#d9f7e6;color:#047857}.kp-chip.warn{background:#fff0c9;color:#a16207}.kp-chip.bad{background:#ffdcdc;color:#b91c1c}.kp-chip.na{background:#e6ecec;color:#52615f}.kp-chip.cur{background:#14b8a6;color:#fff}.kp-chip.prov{background:#e3e9ff;color:#3730a3}
.kp-sp{flex:1}
.kp-info{font-weight:800;font-size:13px;color:var(--muted);line-height:1.9}
.kp-card{border:1px solid var(--line);border-radius:16px;padding:14px 16px;display:flex;flex-direction:column;gap:10px}
.kp-h{font-weight:900;font-size:15px}
.kp-seg{display:flex;gap:8px;flex-wrap:wrap}
.kp-seg button{border:1.5px solid var(--line);background:transparent;color:inherit;font:inherit;font-weight:800;border-radius:12px;padding:8px 16px;cursor:pointer}
.kp-seg button.on{background:#14b8a6;border-color:#14b8a6;color:#fff}
.kp-chk{display:flex;align-items:center;gap:8px;font-weight:800;cursor:pointer;line-height:1.8}
.kp-ord{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.kp-m{display:flex;align-items:center;gap:6px;border:1px solid var(--line);border-radius:12px;padding:5px 10px;font-weight:800;direction:ltr}
.kp-m b{color:#14b8a6}
.kp-m button{border:0;background:transparent;color:inherit;cursor:pointer;font-weight:900;padding:0 4px}
.kp-sel{border:1.5px solid var(--line);border-radius:10px;padding:8px 10px;font:inherit;font-weight:700;background:transparent;color:inherit}
`;
    document.head.append(st);
  }

  function renderPanel(box) {
    css();
    let seen = false, order = [], busy = false;
    const wrap = h('div', { class: 'kp-wrap', style: { maxWidth: '940px' } });
    box.append(wrap);
    const ta = h('textarea', { class: 'kp-ta', rows: 3, dir: 'ltr', placeholder: 'الصق مفتاحاً أو عدة مفاتيح — كل مفتاح في سطر' });
    const sel = h('select', { class: 'kp-sel' }, h('option', { value: '' }, 'نوع المفتاح: تلقائي (اكتشاف من شكل المفتاح)'), Object.keys(P).map(id => h('option', { value: id }, P[id].label)));
    const lbl = h('input', { class: 'kp-in', placeholder: 'اسم اختياري (يُستعمل عند إضافة مفتاح واحد)' });
    const scanBtn = h('button', { class: 'btn b', onclick: () => scan() }, 'فحص كل المفاتيح والنماذج');
    const sum = h('div', { class: 'kp-info' });
    const stratBox = h('div', { class: 'kp-card' });
    const rowsBox = h('div', { class: 'kp-list' });
    const addBtn = h('button', { class: 'btn g', onclick: async () => {
      if (!ta.value.trim()) return toast('الصق المفتاح أولاً', 'r');
      const r = await addMany(ta.value, sel.value, lbl.value);
      const parts = [];
      if (r.added) parts.push(`أُضيف ${r.added}`);
      if (r.dup) parts.push(`${r.dup} مكرر`);
      if (r.unknown) parts.push(`${r.unknown} لم يُعرف نوعه — اختر نوع المفتاح من القائمة`);
      if (r.bad) parts.push(`${r.bad} غير صالح (حروف إنجليزية وأرقام فقط وبلا مسافات)`);
      toast(parts.join(' — ') || 'لم يُضَف شيء', r.added ? 'g' : 'r');
      if (r.added) { ta.value = ''; lbl.value = ''; scan(); }
    } }, h('span', { html: icon('plus') }), 'إضافة وحفظ في السحابة');
    wrap.append(
      h('div', { class: 'kp-card' }, h('div', { class: 'kp-h' }, 'إضافة مفاتيح ذكاء اصطناعي (أي عدد، ومن أي مزوّد)'), ta, sel, lbl,
        h('div', { style: { display: 'flex', gap: '10px', flexWrap: 'wrap' } }, addBtn, scanBtn),
        h('div', { class: 'kp-info' }, 'مفاتيح Gemini مجانية. مفاتيح Claude وChatGPT وPerplexity وGrok مدفوعة من رصيدك. النظام يرتّب كل النماذج المتاحة من كل المزوّدين ويبدأ بالأذكى والأقدر على البحث في الويب.'),
        sum),
      stratBox,
      h('div', { class: 'kp-card' }, h('div', { class: 'kp-h' }, 'المفاتيح المحفوظة'), rowsBox));

    const drawStrat = () => {
      stratBox.innerHTML = '';
      const chk = h('input', { type: 'checkbox', onchange: e => setPrefs({ verify: e.target.checked }) });
      chk.checked = prefs.verify;
      const modeBtn = (m, t) => h('button', { class: prefs.mode === m ? 'on' : '', onclick: () => {
        if (m === 'manual' && !prefs.list.length) setPrefs({ mode: 'manual', list: order.map(x => x.id) }); else setPrefs({ mode: m });
      } }, t);
      const auto = prefs.mode === 'auto' || !prefs.list.length;
      const orderBox = h('div', { class: 'kp-ord' });
      if (auto) {
        order.forEach((m, i) => orderBox.append(h('span', { class: 'kp-m' }, h('b', {}, String(i + 1)), m.label, m.grounded ? h('span', { class: 'kp-chip ok' }, 'بحث ويب') : null)));
        if (!order.length) orderBox.append(h('span', { class: 'kp-info' }, 'لا توجد نماذج بعد — أضف مفتاحاً'));
      } else {
        const L = prefs.list;
        L.forEach((id, i) => orderBox.append(h('span', { class: 'kp-m' }, h('b', {}, String(i + 1)), labelOf(id),
          h('button', { title: 'أعلى', onclick: () => { if (i) { const c = L.slice(); [c[i - 1], c[i]] = [c[i], c[i - 1]]; setPrefs({ list: c }); } } }, '▲'),
          h('button', { title: 'أسفل', onclick: () => { if (i < L.length - 1) { const c = L.slice(); [c[i + 1], c[i]] = [c[i], c[i + 1]]; setPrefs({ list: c }); } } }, '▼'),
          h('button', { title: 'حذف', onclick: () => setPrefs({ list: L.filter((_, j) => j !== i) }) }, '✕'))));
        const rest = pickList().filter(id => !L.includes(id));
        if (rest.length) {
          const s2 = h('select', { class: 'kp-sel' }, h('option', { value: '' }, '+ إضافة نموذج…'), rest.map(id => h('option', { value: id }, labelOf(id))));
          s2.onchange = () => { if (s2.value) setPrefs({ list: [...L, s2.value] }); };
          orderBox.append(s2);
        }
      }
      stratBox.append(
        h('div', { class: 'kp-h' }, 'استراتيجية اختيار النموذج'),
        h('div', { class: 'kp-seg' }, modeBtn('auto', 'تلقائي — الأذكى أولاً'), modeBtn('manual', 'يدوي — أرتّب بنفسي')),
        h('label', { class: 'kp-chk' }, chk, 'تدقيق مزدوج: كل نتيجة تُراجع مرة ثانية بنموذج من مزوّد مختلف (إن وُجد) ببحث مستقل قبل حفظها — يستهلك ضعف الحصة لكنه أدق'),
        h('div', { class: 'kp-info' }, auto
          ? 'يجرّب النظام النماذج بالترتيب: يبدأ بالأذكى، وعند استهلاك مفتاح يكمل بالتالي في نفس البحث، ولا ينزل لنموذج أضعف إلا بعد استهلاك الأقوى في كل المفاتيح. الترتيب الحالي:'
          : 'يجرّب النظام النماذج بالترتيب الذي تحدده، ولكل نموذج يدور على كل مفاتيحه:'),
        orderBox);
    };

    const drawRows = () => {
      rowsBox.innerHTML = '';
      const now = Date.now(), top = order[0];
      const cur = top ? next(new Set(), top.id, k => canUse(k, top)) : null;
      const rows = [...list].sort((a, b) => a.addedAt - b.addedAt);
      const ready = rows.filter(k => !k.disabled && !k.bad).length;
      sum.textContent = `${rows.length} مفتاح (${ready} فعّال). كلها محفوظة في السحابة ومشتركة بين كل الأجهزة، وأي مفتاح يعود متاحاً بعد استهلاكه تكون له الأولوية.`;
      if (!rows.length) { rowsBox.append(h('div', { class: 'empty-note' }, 'لا توجد مفاتيح بعد — الصق مفاتيحك بالأعلى')); return; }
      rows.forEach((k, i) => {
        const ml = (mCache.get(k.key) || {}).list;
        const kTop = order.find(m => m.provider === k.provider);
        let stc;
        if (k.bad) stc = h('span', { class: 'kp-chip bad' }, 'مرفوض: ' + k.bad);
        else if (k.disabled) stc = h('span', { class: 'kp-chip na' }, 'معطّل');
        else if (k.noCredits) stc = h('span', { class: 'kp-chip bad' }, 'بلا رصيد لدى المزوّد');
        else if (kTop && (k.ex[mkey(kTop.id)] || 0) > now) { const u = k.ex[mkey(kTop.id)]; stc = h('span', { class: 'kp-chip warn' }, `الأذكى مستهلك حتى ${fmtDate(u)} ${fmtTime(u)}`); }
        else if (!ml && mErr.get(k.key)) stc = h('span', { class: 'kp-chip bad' }, 'فشل الفحص: ' + mErr.get(k.key));
        else stc = h('span', { class: 'kp-chip ok' }, (kTop && (k.exAt[mkey(kTop.id)] || 0) > 0) ? 'عاد متاحاً — له الأولوية' : 'جاهز');
        const others = Object.entries(k.ex).filter(([m, u]) => u > now && !(kTop && m === mkey(kTop.id))).map(([m, u]) => h('span', { class: 'kp-chip warn' }, `${unkey(m)} حتى ${fmtTime(u)}`));
        rowsBox.append(h('div', { class: 'kp-row' + (cur && cur.id === k.id ? ' cur' : '') },
          h('span', { class: 'kp-chip prov' }, P[k.provider] ? P[k.provider].short : k.provider),
          h('span', { class: 'kp-name' }, k.label || `مفتاح ${i + 1}`),
          h('span', { class: 'kp-mask' }, k.key.slice(0, 6) + '…' + k.key.slice(-4)),
          stc,
          cur && cur.id === k.id ? h('span', { class: 'kp-chip cur' }, 'يُستخدم الآن') : null,
          ml ? h('span', { class: 'kp-chip na' }, `${ml.length} نموذج — الأفضل: ${bestOf(k)}`) : null,
          others,
          h('span', { class: 'kp-chip na' }, `استُخدم ${k.used} مرة`),
          h('span', { class: 'kp-sp' }),
          h('button', { class: 'mini-btn blue', onclick: async () => {
            const l = await models(k, true);
            toast(l ? `${l.length} نموذج متاح — الأفضل: ${bestOf(k)}` : 'فشل الفحص — ' + (mErr.get(k.key) || 'سبب غير معروف'), l ? 'g' : 'r');
            refresh();
          } }, 'فحص'),
          (k.bad || Object.values(k.ex).some(u => u > now)) ? h('button', { class: 'mini-btn blue', onclick: () => resetState(k.id) }, 'تصفير الحالة') : null,
          h('button', { class: 'mini-btn blue', onclick: () => toggle(k.id) }, k.disabled ? 'تفعيل' : 'تعطيل'),
          h('button', { class: 'mini-btn red', onclick: async () => {
            if (await confirmBox('حذف هذا المفتاح نهائياً من كل الأجهزة؟', { danger: true, okLabel: 'حذف' })) { await remove(k.id); toast('حُذف المفتاح', 'b'); }
          } }, 'حذف')));
      });
    };

    const refresh = async () => {
      if (!seen && box.isConnected) seen = true;
      if (seen && !box.isConnected) { subs.delete(refresh); return; }
      order = await plan();
      drawStrat(); drawRows();
    };
    const scan = async () => {
      if (busy) return;
      busy = true; scanBtn.disabled = true; scanBtn.textContent = 'جارٍ الفحص…';
      try { await Promise.all(list.filter(k => !k.disabled).map(k => models(k, true))); } catch (_) {}
      busy = false; scanBtn.disabled = false; scanBtn.textContent = 'فحص كل المفاتيح والنماذج';
      refresh();
    };
    subs.add(refresh);
    loadAll().then(() => scan());
    refresh();
  }

  function openManager() {
    const body = h('div', {});
    renderPanel(body);
    const manager = openModal({ title: 'مفاتيح الذكاء الاصطناعي', icon: 'lock', body, wide: true });
    manager.overlay.dataset.assistantPrivate = 'true';
  }

  /* ★ مفاتيح مزوّد بعينه جاهزة للاستعمال: المعطّل يخرج، و«المرفوض» يتأخّر في الطابور ولا يُحجب — يستعملها الماسح */
  function keys(pid) {
    const now = Date.now();
    const free = k => !Object.values(k.ex || {}).some(u => +u > now);
    /* الوسم لا يُقصي: المفتاح الموسوم «مرفوض» يبقى قابلاً للتجربة بعد الحيّ. كان الحجب قاتلاً للماسح:
       وسمٌ من ميزة أخرى (الموسوعة/الإدخال السريع) أو رفضٌ عابر من المزوّد كان يُخرج مفتاح Gemini الصالح
       من الحساب على كل الأجهزة، فيبقى الماسح على ما تبقّى من مفاتيح ميتة ويفشل، ثم ينجح فجأة لحظة
       أن يُطفّئ المستخدم مفاتيحه ويُعيد تشغيلها — لأن التصفير يمسح الوسم لا أكثر */
    const pool = list.filter(k => k && k.key && k.provider === pid && !k.disabled);
    return pool
      .sort((a, b) => ((a.bad ? 1 : 0) - (b.bad ? 1 : 0))
        || (free(a) === free(b) ? (+a.used || 0) - (+b.used || 0) : free(a) ? -1 : 1))
      .map(k => ({ id: k.id, key: k.key, provider: k.provider, bad: S(k.bad), label: S(k.label) || (P[k.provider] || { short: k.provider }).short }));
  }

  /* ★ نظرة الإدارة (لخانة «مفاتيح الماسح»): كل مفاتيح المزوّد — المعطّل والموسوم — مع حالة الاستهلاك،
     ولا تُعرض أسافير المفاتيح كاملة: آخر ستّ حروف فقط يكفي للتعرف على المفتاح */
  function overview(pid) {
    const now = Date.now();
    return list.filter(k => k && k.key && (!pid || k.provider === pid)).sort((a, b) => (+a.addedAt || 0) - (+b.addedAt || 0))
      .map(k => {
        const ups = Object.values(k.ex || {}).map(u => +u || 0).filter(u => u > now);
        return {
          id: k.id, provider: k.provider, label: S(k.label) || (P[k.provider] || { short: k.provider }).short,
          tail: String(k.key).slice(-6), bad: S(k.bad), disabled: !!k.disabled, used: +k.used || 0,
          noCredits: !!k.noCredits, until: ups.length ? Math.min(...ups) : 0
        };
      });
  }

  async function restoreMeta(rows) {
    if (!rows || typeof rows !== 'object') return;
    const has = key => Object.prototype.hasOwnProperty.call(rows, key);
    const keysChanged = has('aikeys');
    const goneChanged = has('aiGone');
    if (keysChanged || goneChanged) {
      const previous = list.slice(), previousGone = new Set(purged);
      const row = rows.aikeys;
      const next = row && Array.isArray(row.list) ? row.list.map(norm).filter(k => k.id && k.key) : [];
      const nextGone = new Set();
      if (row) arr(row.purged).forEach(id => nextGone.add(S(id)));
      if (rows.aiGone && Array.isArray(rows.aiGone.list)) rows.aiGone.list.forEach(id => nextGone.add(S(id)));
      restoringMeta = true;
      try {
        if (keysChanged) {
          list = next;
          purged.clear(); nextGone.forEach(id => purged.add(id));
          loaded = Promise.resolve();
          mCache.clear(); mErr.clear(); bannedPairs.clear();
        } else {
          purged.clear(); nextGone.forEach(id => purged.add(id));
        }
        if (cloudReady()) {
          const jobs = [];
          if (keysChanged) {
            next.forEach(k => jobs.push(Sync.db.ref('pos/aiKeys/' + k.id).set(JSON.parse(JSON.stringify(k))).catch(() => {})));
            previous.filter(k => !next.some(n => n.id === k.id)).forEach(k => jobs.push(Sync.db.ref('pos/aiKeys/' + k.id).remove().catch(() => {})));
          }
          nextGone.forEach(id => jobs.push(Sync.db.ref('pos/aiGone/' + id.replace(/[.#$[\]/]/g, '_')).set(Date.now()).catch(() => {})));
          previousGone.forEach(id => { if (!nextGone.has(id)) jobs.push(Sync.db.ref('pos/aiGone/' + id.replace(/[.#$[\]/]/g, '_')).remove().catch(() => {})); });
          await Promise.all(jobs);
        }
      } finally { restoringMeta = false; }
      notify();
    }
    if (has('aiprefs')) {
      prefs = rows.aiprefs && rows.aiprefs.p ? normPrefs(rows.aiprefs.p) : { mode: 'auto', list: [], verify: true };
      prefsP = Promise.resolve();
      if (cloudReady()) {
        try { await Sync.db.ref('pos/aiPrefs').set(JSON.parse(JSON.stringify(prefs))); } catch (_) {}
      }
      notify();
    }
  }

  return { load: loadAll, arm, plan, visionPool, next, call, touch, markBad, exhaust, soonest, soonestAny, openManager, renderPanel, banPair, canUse, keys, overview, addMany, remove, toggle, resetState, getPrefs: () => prefs, setPrefs, count: () => list.length, restoreMeta };
})();
/* تحويل كل الأزرار القديمة لمركز الذكاء الاصطناعي الجديد */
KeyPool.openManager = () => AIHub.openManager();
KeyPool.renderPanel = box => AIHub.renderPanel(box);

/* ───────────────────────── 20-أ) الموسوعة الدوائية الذكية: Gemini + بحث ويب موثّق + ذاكرة محلية وسحابية ───────────────────────── */
const DrugInfo = (() => {
  const A = x => Array.isArray(x) ? x : (x && typeof x === 'object' ? Object.values(x) : (x ? [x] : []));
  const S = x => String(x == null ? '' : x).trim();
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const inflight = new Map();
  let uidN = 0, cssDone = false;

  /* الاسم العلمي → مكوّناته (تركيبة إن وُجد + أو / أو &) ثم مفتاح تخزين موحّد مرتّب أبجدياً */
  const splitParts = sci => S(sci)
    .replace(/\(.*?\)/g, ' ')
    .split(/\s*(?:\+|\/|&|,|;|\band\b)\s*/i)
    .map(x => x.replace(/\d+(?:[.,]\d+)?\s*(?:mg|mcg|µg|ug|gm|g|ml|iu|%|units?)(?![a-z])/ig, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const keyOf = ps => ps.map(x => x.toLowerCase().replace(/[^a-z0-9\u0600-\u06FF]+/g, '_').replace(/^_+|_+$/g, '')).filter(Boolean).sort().join('__').slice(0, 200);

  /* ── اختيار أذكى موديل متاح للمفتاح: Pro أولاً ثم Flash احتياطاً ── */
  let mCache = { k: '', list: null, ts: 0 };
  async function listModels(apiKey) {
    if (mCache.list && mCache.k === apiKey && Date.now() - mCache.ts < 600000) return mCache.list;
    try {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', { headers: { 'x-goog-api-key': apiKey } });
      if (!r.ok) return null;
      const d = await r.json();
      const names = (d.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent')).map(m => String(m.name || '').replace(/^models\//, ''));
      mCache = { k: apiKey, list: names, ts: Date.now() };
      return names;
    } catch (_) { return null; }
  }
  function order(avail) {
    const FALL = ['gemini-flash-latest', 'gemini-flash-lite-latest'];
    if (!avail || !avail.length) return FALL;
    const bad = /(tts|transcribe|speech|native-audio|image|live|audio|robotics|computer|embedding|learnlm|vision|gemma|nano|customtools|custom|tuned|veo|lyria|imagen|exp)/;
    const ver = n => { const m = /gemini-(\d+(?:\.\d+)?)/.exec(n); return m ? parseFloat(m[1]) : 0; };
    const usable = avail.filter(n => /^gemini-/.test(n) && !bad.test(n));
    const legacy = /^gemini-2\.(?:0|5)(?:-|$)/i;
    const current = usable.filter(n => !legacy.test(n));
    const valid = current.length ? current : usable;
    const pros = valid.filter(n => /pro/.test(n))
      .sort((a, b) => ((b === 'gemini-pro-latest') - (a === 'gemini-pro-latest')) || (ver(b) - ver(a)) || (/preview/.test(a) - /preview/.test(b)));
    const flash = valid.filter(n => /flash/.test(n))
      .sort((a, b) => (/flash-lite/i.test(b) - /flash-lite/i.test(a)) || (ver(b) - ver(a)) || a.localeCompare(b));
    const out = [...pros.slice(0, 4), ...flash.slice(0, 4)];
    return out.length ? out : FALL;
  }

  function buildPrompt(p, ps) {
    const clean = v => S(v).replace(/["\r\n]+/g, ' ');
    const combo = ps.length > 1;
    return `You are a senior clinical pharmacist and drug-information specialist. Use Google Search to verify EVERY fact against authoritative sources only (FDA/DailyMed labels, EMA SmPC, MHRA/BNF, WHO, NHS, MedlinePlus, Mayo Clinic, Drugs.com professional monographs, LactMed, NICE). Never guess. If a fact cannot be verified, write "غير مؤكد" for that field instead of inventing it.

Drug (scientific name as entered by the pharmacy): "${clean(p.scientificName)}"
${combo ? 'This is a FIXED-DOSE COMBINATION of: ' + ps.join(' + ') + '. Describe the combination product as a whole (uses, dosing of the combination, safety of the combination). In "moa.steps" give one item per component. Mention component-specific warnings where they differ.' : 'This is a single active ingredient.'}
Local product for context only: trade name "${clean(p.brandName)}", form "${clean(p.form)}", strength "${clean(p.dose)}".

Write ALL text values in clear Arabic for a pharmacist. Keep drug names, doses, units and brand names in English (Latin) letters.
Strict brevity so everything fits on one screen: every string at most 200 characters; every array at most 6 items.
Rules:
- "brands": up to 8 brand names of this exact generic (or this exact combination) that are genuinely marketed in Iraq or commonly written in Iraqi prescriptions. "n" = brand name in English, "c" = manufacturer. Include only brands you are certain exist, otherwise return an empty array.
- "doses": one object per commercially available strength/form, with: f = form and strength, who = patient group (adult / child with age or weight), d = dose and frequency, how = route and timing (with or without food, etc.), tip = key counseling advice for the patient or "".
- "safe": for each of preg, lact, child, htn, dm, kid, liv, heart: s = one of "safe","caution","unsafe","unknown"; t = short reason with trimester or dose adjustment where relevant. For child also set "age" = minimum allowed age/weight (for example "≥ 12 سنة") or "غير مؤكد".
- "adv.contra": absolute contraindications (cases where the pharmacist must NOT dispense).
- Do not put markdown, citations, links or footnote marks inside any string.
Return ONLY one JSON object, starting with { and ending with }, in exactly this shape:
{"brands":[{"n":"","c":""}],"uses":{"sum":"","list":[""]},"doses":[{"f":"","who":"","d":"","how":"","tip":""}],"moa":{"sum":"","steps":[""]},"adv":{"common":[""],"serious":[""],"contra":[""]},"safe":{"preg":{"s":"","t":""},"lact":{"s":"","t":""},"child":{"s":"","age":"","t":""},"htn":{"s":"","t":""},"dm":{"s":"","t":""},"kid":{"s":"","t":""},"liv":{"s":"","t":""},"heart":{"s":"","t":""}},"extra":{"cls":"","onset":"","half":"","inter":[""],"tips":[""],"store":""}}`;
  }

  function parseJson(text) {
    const t = String(text || '').replace(/```json|```/g, '').trim();
    const s = t.indexOf('{'), e = t.lastIndexOf('}');
    if (s < 0 || e < 0) return null;
    try { return JSON.parse(t.slice(s, e + 1)); } catch (_) { return null; }
  }

  async function callModel(model, key, prompt, grounded) {
    const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 180000);
    try {
      const body = { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0.1, maxOutputTokens: 32000 } };
      if (grounded) body.tools = [{ google_search: {} }];
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal,
      });
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        const msg = S(e && e.error && e.error.message).slice(0, 160);
        let raw = ''; try { raw = JSON.stringify(e).slice(0, 3000); } catch (_) {}
        return { ok: false, status: res.status, msg, raw, fatal: res.status === 401 || res.status === 403 || (res.status === 400 && /api key/i.test(msg)) };
      }
      const data = await res.json();
      const c0 = data.candidates && data.candidates[0];
      const text = ((c0 && c0.content && c0.content.parts) || []).map(x => x.text || '').join('');
      const gm = (c0 && c0.groundingMetadata) || {};
      const sources = A(gm.groundingChunks).map(g => g && g.web ? { t: S(g.web.title), u: S(g.web.uri) } : null).filter(Boolean);
      if (!text.trim()) return { ok: false, status: 0, msg: (c0 && c0.finishReason) || 'ردّ فارغ' };
      return { ok: true, text, sources };
    } catch (e) {
      return { ok: false, status: 0, msg: e && e.name === 'AbortError' ? 'انتهت المهلة' : 'تعذّر الاتصال' };
    } finally { clearTimeout(to); }
  }

  /* التوليد: بحث ويب موثّق أولاً عبر كل الموديلات، ولا يُسمح بالتوليد بلا بحث إلا إذا رفضت الموديلات أداة البحث نفسها */
  /* منتصف ليل توقيت المحيط الهادئ = موعد تصفير الحصة اليومية لمفاتيح Gemini */
  function nextPTMidnight() {
    const now = Date.now();
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(now));
    const g = t => +parts.find(x => x.type === t).value;
    const hh = g('hour') % 24;
    return now + (86400 - (hh * 3600 + g('minute') * 60 + g('second'))) * 1000 + 1000;
  }
  function quotaUntil(r) {
    const raw = (r.raw || '') + ' ' + (r.msg || '');
    if (/PerDay|per day|daily/i.test(raw)) return nextPTMidnight();
    const m = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(raw);
    return Date.now() + ((m ? Math.ceil(parseFloat(m[1])) + 2 : 65) * 1000);
  }

  /* التوليد: يبدأ بأذكى موديل عبر المفاتيح بالترتيب؛ عند استهلاك مفتاح ينتقل للتالي، ولا ينزل لموديل أخف إلا بعد استهلاك كل المفاتيح */
  async function generate(p, ps, key) {
    if (navigator.onLine === false) throw new Error('لا يوجد اتصال بالإنترنت — أول بحث عن أي دواء يحتاج الإنترنت');
    await KeyPool.load();
    if (!KeyPool.count()) throw new Error('لا توجد مفاتيح — أضفها من: الإعدادات ← الماسح الذكي ← مفاتيح الموسوعة الدوائية');
    const prompt = buildPrompt(p, ps);
    const errs = [];
    for (const tier of ['pro', 'flash']) {
      const tried = new Set();
      for (let ent = KeyPool.next(tried, tier); ent; ent = KeyPool.next(tried, tier)) {
        tried.add(ent.id);
        const models = order(await listModels(ent.key)).filter(n => tier === 'pro' ? /pro/.test(n) : !/pro/.test(n)).slice(0, tier === 'pro' ? 4 : 2);
        let hits = 0, until = 0, dead = false;
        for (const model of models) {
          let quota = false;
          for (let attempt = 0; attempt < 2; attempt++) {
            let r = await callModel(model, ent.key, prompt, true);
            if (!r.ok && r.status === 400 && /tool|search|ground/i.test(r.msg)) r = await callModel(model, ent.key, prompt, false);
            if (r.ok) {
              const obj = parseJson(r.text);
              if (obj && (obj.uses || obj.doses)) {
                KeyPool.touch(ent.id);
                return { key, sci: S(p.scientificName), parts: ps, data: obj, sources: r.sources, grounded: r.sources.length > 0, model, createdAt: Date.now(), v: 1 };
              }
              errs.push(`${model}: ردّ غير صالح`); break;
            }
            if (r.fatal && /api key|leaked|expired|invalid|disabled/i.test(r.msg + ' ' + (r.raw || ''))) { KeyPool.markBad(ent.id, r.msg); dead = true; break; }
            if (r.status === 429) { quota = true; const u = quotaUntil(r); until = until ? Math.min(until, u) : u; break; }
            errs.push(`${model} (${r.status || '—'}): ${r.msg || 'خطأ'}`);
            if ([500, 503].includes(r.status) && attempt === 0) { await sleep(3000); continue; }
            break;
          }
          if (dead) break;
          if (quota) hits++;
        }
        if (!dead && models.length && hits === models.length) KeyPool.exhaust(ent.id, tier, until);
      }
    }
    const soon = KeyPool.soonest('pro');
    throw new Error((soon ? 'كل المفاتيح مستهلكة حالياً — أقربها يتوفر ' + fmtDate(soon) + ' ' + fmtTime(soon) + '. ' : '') + (errs.join(' ║ ') || 'لا يوجد مفتاح جاهز — راجع المفاتيح'));
  }

  function buildAudit(p, ps, obj) {
    const clean = v => S(v).replace(/["\r\n]+/g, ' ');
    return `You are an independent senior clinical pharmacist auditing a drug monograph written by a colleague. Re-verify EVERY statement with Google Search against authoritative sources only (FDA/DailyMed labels, EMA SmPC, MHRA/BNF, WHO, NHS, MedlinePlus, Mayo Clinic, Drugs.com professional monographs, LactMed, NICE). Correct every error, remove anything you cannot verify (write "غير مؤكد" instead), and fix any wrong or unsafe dose, contraindication, pregnancy, lactation, pediatric age limit or chronic-disease statement. Keep the SAME JSON shape, the same Arabic language, and the same length limits (every string at most 200 characters, every array at most 6 items). No markdown, links or citations inside strings. Return ONLY the corrected JSON object.
Drug: "${clean(p.scientificName)}"${ps.length > 1 ? ' (fixed-dose combination of ' + ps.join(' + ') + ')' : ''}
Draft JSON:
${JSON.stringify(obj)}`;
  }

  /* يجرّب النماذج بالترتيب (الأذكى أولاً)، ولكل نموذج يدور على المفاتيح؛ عند استهلاك مفتاح أثناء البحث يكمل التالي فوراً */
  async function ask(prompt, validate, say) {
    const order = await KeyPool.plan();
    const errs = [], waited = {};
    for (const model of order) {
      const mk = KeyPool.mk(model);
      let again = true;
      while (again) {
        again = false;
        const tried = new Set();
        const can = k => KeyPool.canUse(k, model);
        for (let ent = KeyPool.next(tried, mk, can); ent; ent = KeyPool.next(tried, mk, can)) {
          tried.add(ent.id);
          if (say) say('جارٍ البحث بالنموذج ' + model + '…');
          for (let attempt = 0; attempt < 2; attempt++) {
            let r = await callModel(model, ent.key, prompt, true);
            if (!r.ok && r.status === 400 && /tool|search|ground/i.test(r.msg)) r = await callModel(model, ent.key, prompt, false);
            if (r.ok) {
              const v = validate(r.text);
              if (v) { KeyPool.touch(ent.id); return { obj: v, sources: r.sources, model }; }
              errs.push(`${model}: ردّ غير صالح`); break;
            }
            if (r.fatal && /api key|leaked|expired|invalid|disabled/i.test(r.msg + ' ' + (r.raw || ''))) { KeyPool.markBad(ent.id, r.msg); break; }
            if (r.status === 429) { KeyPool.exhaust(ent.id, mk, quotaUntil(r)); break; }
            errs.push(`${model} (${r.status || '—'}): ${r.msg || 'خطأ'}`);
            if ([500, 503].includes(r.status) && attempt === 0) { await sleep(3000); continue; }
            break;
          }
        }
        const soon = KeyPool.soonest(mk);
        if (soon && soon - Date.now() <= 75000 && !waited[model]) {
          waited[model] = true; again = true;
          if (say) say('الحد اللحظي للنموذج الأذكى — انتظار ثوانٍ ثم المتابعة به…');
          await sleep(Math.max(1000, soon - Date.now() + 500));
        }
      }
    }
    const soon = KeyPool.soonestAny();
    throw new Error((soon ? 'كل المفاتيح مستهلكة للنماذج المتاحة — أقربها يتوفر ' + fmtDate(soon) + ' ' + fmtTime(soon) + '. ' : '') + ([...new Set(errs)].slice(-6).join(' ║ ') || 'لا يوجد مفتاح جاهز — راجع تبويب مفاتيح الذكاء الاصطناعي في الإعدادات'));
  }

  async function generateSmart(p, ps, key, say) {
    if (navigator.onLine === false) throw new Error('لا يوجد اتصال بالإنترنت — أول بحث عن أي دواء يحتاج الإنترنت');
    await KeyPool.load();
    if (!KeyPool.count()) throw new Error('لا توجد مفاتيح — أضفها من: الإعدادات ← مفاتيح الذكاء الاصطناعي');
    const valid = t => { const o = parseJson(t); return o && (o.uses || o.doses) ? o : null; };
    const first = await ask(buildPrompt(p, ps), valid, say);
    let data = first.obj, sources = first.sources, model = first.model, verified = false;
    if (KeyPool.getPrefs().verify) {
      try {
        if (say) say('جارٍ التدقيق المزدوج للمعلومات…');
        const second = await ask(buildAudit(p, ps, first.obj), valid, say);
        data = second.obj; model = second.model; verified = true;
        sources = [...first.sources, ...second.sources];
      } catch (e) { console.warn('verify:', e); }
    }
    const seen = new Set();
    sources = sources.filter(s => { const k = s.t || s.u; if (!k || seen.has(k)) return false; seen.add(k); return true; });
    return { key, sci: S(p.scientificName), parts: ps, data, sources, grounded: sources.length > 0, verified, model, createdAt: Date.now(), v: 1 };
  }

  const NO_SEARCH = 'IMPORTANT: you have NO web access in this session. Answer only from well-established, textbook-level pharmaceutical knowledge, and write "غير مؤكد" for every detail you are not completely certain about. Never invent brand names, doses or contraindications.\n\n';

  /* يجرّب النماذج بالترتيب (الأذكى أولاً)، ولكل نموذج يدور على مفاتيحه؛ عند استهلاك مفتاح أثناء البحث يكمل التالي فوراً.
     ★ الميزانية الزمنية: بلا سقفٍ كان كل طلبٍ ينتظر مهلة http الكاملة فيبقى المؤشر يدور بلا نهاية دون أن يُظهر سبباً. */
  async function askHub(prompt, validate, say, avoid, deadline, signal, blockedKeys = new Map()) {
    let order = await AIHub.plan(signal);
    if (signal && signal.aborted) throw new Error('أُلغي البحث');
    if (avoid) order = [...order.filter(m => m.provider !== avoid), ...order.filter(m => m.provider === avoid)];
    const prefs = AIHub.getPrefs();
    const wantsGemini = !prefs || prefs.mode !== 'manual' || prefs.list.some(id => String(id).startsWith('gemini:'));
    if (wantsGemini && typeof AIHub.keys === 'function' && AIHub.keys('gemini').length) {
      const stableGemini = ['gemini-flash-lite-latest', 'gemini-flash-latest']
        .map(model => ({ id: 'gemini:' + model, provider: 'gemini', model, score: 0, grounded: model !== 'gemini-flash-lite-latest', label: 'Gemini · ' + model }));
      order.splice(0, 0, ...stableGemini);
      order = order.filter((m, i) => order.findIndex(x => x.id === m.id) === i);
    }
    const providers = [...new Set(order.map(m => m.provider))];
    order = providers.flatMap(provider => order.filter(m => m.provider === provider));
    const errs = [];
    let limited = false;
    const DEAD = deadline || (Date.now() + 180000), t0 = Date.now(), CALL_CAP = 45000, FAST_CAP = 25000;
    const left = () => DEAD - Date.now();
    const late = () => left() < 6000 || !!(signal && signal.aborted);
    const spent = () => Math.round((Date.now() - t0) / 1000);
    const why = () => { const e = errs[errs.length - 1]; return e ? ' ═ ' + String(e).slice(0, 110) : ''; };
    const withMs = (start, ms, note) => {
      if (signal && signal.aborted) return Promise.resolve({ ok: false, status: 0, retry: false, cancelled: true, msg: 'أُلغي البحث' });
      const ctl = new AbortController();
      let to = 0, finish;
      const stopped = new Promise(res => { finish = res; });
      const abort = () => {
        ctl.abort();
        finish({ ok: false, status: 0, retry: false, cancelled: !!(signal && signal.aborted), msg: signal && signal.aborted ? 'أُلغي البحث' : note });
      };
      if (signal && typeof signal.addEventListener === 'function') signal.addEventListener('abort', abort, { once: true });
      to = setTimeout(abort, ms);
      return Promise.race([start(ctl.signal), stopped]).finally(() => {
        clearTimeout(to);
        if (signal && typeof signal.removeEventListener === 'function') signal.removeEventListener('abort', abort);
      });
    };
    if (!order.length) throw new Error('لا توجد نماذج مطابقة لمفاتيحك — افتح «الإعدادات ← مفاتيح الذكاء الاصطناعي» واضغط تحديث النماذج، أو حوّل الترتيب إلى تلقائي');
    for (const m of order) {
      if (late()) break;
      const tried = new Set();
      const can = k => k.provider === m.provider && (blockedKeys.get(k.id) || 0) <= Date.now() && (AIHub.canUse ? AIHub.canUse(k, m) : true);
      for (let ent = AIHub.next(tried, m.id, can); ent && !late(); ent = AIHub.next(tried, m.id, can)) {
        tried.add(ent.id);
        if (say) say('جارٍ البحث بـ ' + m.label + ' (' + spent() + 'ث)' + why());
        for (let attempt = 0; attempt < 2 && !late(); attempt++) {
          const r = await withMs(sig => AIHub.call(ent, m, m.grounded ? prompt : NO_SEARCH + prompt, false, m.grounded ? false : true, sig), Math.max(8000, Math.min(CALL_CAP, left())), 'انتهت مهلة ' + m.model);
          if (r.cancelled) throw new Error('أُلغي البحث');
          if (r.ok) {
            const v = validate(r.text);
            if (v) { AIHub.touch(ent.id); return { obj: v, sources: r.sources || [], model: m.id, provider: m.provider }; }
            errs.push(`${m.model}: ردّ غير صالح`); break;
          }
          if (r.keyBad) { AIHub.markBad(ent.id, r.msg); errs.push(`${m.model}: مفتاح مرفوض (${r.msg || '401'})`); break; }
          if (r.noModel) { AIHub.banPair(ent.id, m.id); errs.push(`${m.model}: غير مشمول بحصة هذا المفتاح — تخطّاه`); break; }
          if (m.grounded && (r.status === 429 || r.status === 503) && !late()) {
            errs.push(`${m.model} (${r.status}): ${r.msg || 'تعثّر بحث الويب'}`);
            if (say) say('تعثّر بحث الويب — يُعاد الطلب بلا بحثٍ على ' + m.label + '…');
            const rf = await withMs(sig => AIHub.call(ent, m, NO_SEARCH + prompt, false, true, sig), Math.max(8000, Math.min(FAST_CAP, left())), 'انتهت مهلة ' + m.model + ' (بلا بحث)');
            if (rf.cancelled) throw new Error('أُلغي البحث');
            if (rf.ok) {
              const v = validate(rf.text);
              if (v) { AIHub.touch(ent.id); return { obj: v, sources: [], model: m.id, provider: m.provider }; }
              errs.push(`${m.model}: ردّ غير صالح (بلا بحث)`); break;
            }
            if (rf.keyBad) { AIHub.markBad(ent.id, rf.msg); errs.push(`${m.model}: مفتاح مرفوض (${rf.msg || '401'})`); break; }
            if (rf.noModel) AIHub.banPair(ent.id, m.id);
            if (rf.until) { limited = true; AIHub.exhaust(ent.id, m.id, rf.until, rf.noCredits); if (rf.keyQuota) blockedKeys.set(ent.id, rf.until); }
            errs.push(`${m.model} (بلا بحث): ${rf.msg || 'خطأ'}`);
            break;
          }
          if (r.until) { limited = true; AIHub.exhaust(ent.id, m.id, r.until, r.noCredits); if (r.keyQuota) blockedKeys.set(ent.id, r.until); errs.push(`${m.model} (${r.status}): ${r.msg || 'حد الاستخدام'}`); break; }
          errs.push(`${m.model} (${r.status || '—'}): ${r.msg || 'خطأ'}`);
          if (r.status === 0 && !late()) {
            if (say) say('لا ردّ مع البحث — يُعاد الطلب بلا بحثٍ على ' + m.label + '…');
            const rf = await withMs(sig => AIHub.call(ent, m, NO_SEARCH + prompt, false, true, sig), Math.max(8000, Math.min(FAST_CAP, left())), 'انتهت مهلة ' + m.model + ' (بلا بحث)');
            if (rf.cancelled) throw new Error('أُلغي البحث');
            if (rf.ok) {
              const v = validate(rf.text);
              if (v) { AIHub.touch(ent.id); return { obj: v, sources: [], model: m.id, provider: m.provider }; }
              errs.push(`${m.model}: ردّ غير صالح (بلا بحث)`); break;
            }
            if (rf.keyBad) { AIHub.markBad(ent.id, rf.msg); errs.push(`${m.model}: مفتاح مرفوض (${rf.msg || '401'})`); break; }
            if (rf.until) { limited = true; AIHub.exhaust(ent.id, m.id, rf.until, rf.noCredits); if (rf.keyQuota) blockedKeys.set(ent.id, rf.until); }
            if (rf.noModel) AIHub.banPair(ent.id, m.id);
            errs.push(`${m.model} (بلا بحث): ${rf.msg || 'خطأ'}`);
          }
          if (r.retry && order.length === 1 && attempt === 0 && !late()) { await sleep(1500); continue; }
          break;
        }
      }
    }
    const times = limited ? order.map(m => AIHub.soonest(m.id)).filter(t => t > Date.now()) : [];
    const soon = times.length ? Math.min(...times) : 0;
    const availability = soon ? 'حصة النماذج المتاحة محدودة مؤقتاً — أقربها يتوفر ' + fmtDate(soon) + ' ' + fmtTime(soon) + '. ' : limited ? 'بعض النماذج غير متاحة مؤقتاً. ' : '';
    throw new Error((late() ? `انتهت مهلة البحث بعد ${spent()} ثانية على ${order.length} نموذجاً — آخر سبب: ${String(errs[errs.length - 1] || 'لا ردّ من المزوّد').slice(0, 140)}. ` : '') + availability + ([...new Set(errs)].slice(-6).join(' ║ ') || 'لا يوجد مفتاح جاهز — راجع تبويب مفاتيح الذكاء الاصطناعي في الإعدادات'));
  }

  async function generateHub(p, ps, key, say, signal) {
    if (navigator.onLine === false) throw new Error('لا يوجد اتصال بالإنترنت — أول بحث عن أي دواء يحتاج الإنترنت');
    await AIHub.load();
    if (!AIHub.count() && typeof AIHub.arm === 'function') await AIHub.arm();
    if (!AIHub.count()) throw new Error('لا توجد مفاتيح — أضفها من: الإعدادات ← مفاتيح الذكاء الاصطناعي');
    const valid = t => { const o = parseJson(t); return o && (o.uses || o.doses) ? o : null; };
    /* ★ سقف واحد للموسوعة كلها (البحث + التدقيق المزدوج معاً) — حتى لا تتراكم المهل ويبقى المؤشر يدور */
    const DEADLINE = Date.now() + 180000, blockedKeys = new Map();
    const first = await askHub(buildPrompt(p, ps), valid, say, '', DEADLINE, signal, blockedKeys);
    let data = first.obj, sources = first.sources, model = first.model, verified = false;
    if (AIHub.getPrefs().verify) {
      try {
        if (say) say('جارٍ التدقيق المزدوج للمعلومات…');
        const second = await askHub(buildAudit(p, ps, first.obj), valid, say, first.provider, DEADLINE, signal, blockedKeys);
        data = second.obj; model = second.model; verified = true;
        sources = [...first.sources, ...second.sources];
      } catch (e) { console.warn('verify:', e); }
    }
    const seen = new Set();
    sources = sources.filter(s => { const k = S(s.t) || S(s.u); if (!k || seen.has(k)) return false; seen.add(k); return true; });
    return { key, sci: S(p.scientificName), parts: ps, data, sources, grounded: sources.length > 0, verified, model, createdAt: Date.now(), v: 1 };
  }

  /* ── الذاكرة: محلية (IndexedDB) ثم سحابية (Firebase) — يُستدعى الذكاء الاصطناعي لأول بحث فقط ── */
  const cloudReady = () => typeof Sync !== 'undefined' && Sync.ready && Sync.db;
  async function lookup(key) {
    try {
      const loc = await DB.get('meta', 'drug:' + key);
      if (loc && loc.data) { if (loc.cloud === false) store(loc); return loc; }
    } catch (_) {}
    if (cloudReady()) {
      try {
        const snap = await Promise.race([Sync.db.ref('pos/drugInfo/' + key).once('value'), new Promise((_, rej) => setTimeout(() => rej(new Error('t')), 7000))]);
        const v = snap.val();
        if (v && v.data) {
          const rec = { ...v, id: 'drug:' + key, cloud: true };
          try { await DB.put('meta', rec); } catch (_) {}
          return rec;
        }
      } catch (_) {}
    }
    return null;
  }
  async function store(rec) {
    let ok = false;
    if (cloudReady()) {
      try {
        const doc = JSON.parse(JSON.stringify(rec)); delete doc.id; delete doc.cloud;
        await Promise.race([Sync.db.ref('pos/drugInfo/' + rec.key).set(doc), new Promise((_, rej) => setTimeout(() => rej(new Error('t')), 8000))]);
        ok = true;
      } catch (e) { console.warn('drugInfo cloud:', e); }
    }
    rec.cloud = ok;
    try { await DB.put('meta', { ...rec, id: 'drug:' + rec.key }); } catch (_) {}
  }

  /* ── الأيقونة المجسّمة ── */
  function capsule() {
    const n = ++uidN;
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><defs>
      <linearGradient id="dc1-${n}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8af0ff"/><stop offset="1" stop-color="#1f7ae0"/></linearGradient>
      <linearGradient id="dc2-${n}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff8a7a"/><stop offset="1" stop-color="#d4213d"/></linearGradient>
      <linearGradient id="dc3-${n}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff2a8"/><stop offset="1" stop-color="#f5a60b"/></linearGradient>
      <linearGradient id="dc4-${n}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".85"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>
      <ellipse cx="30" cy="57" rx="18" ry="3.2" fill="#0b2f2c" opacity=".22"/>
      <g transform="rotate(-38 30 31)">
        <rect x="6" y="20" width="48" height="22" rx="11" fill="url(#dc1-${n})"/>
        <path d="M30 20h13a11 11 0 0 1 0 22H30z" fill="url(#dc2-${n})"/>
        <rect x="10" y="23" width="40" height="6" rx="3" fill="url(#dc4-${n})"/>
        <rect x="6" y="20" width="48" height="22" rx="11" fill="none" stroke="#0b2f2c" stroke-opacity=".18"/>
      </g>
      <path d="M50 4l2.4 6.6 6.6 2.4-6.6 2.4L50 22l-2.4-6.6L41 13l6.6-2.4z" fill="url(#dc3-${n})" stroke="#c78400" stroke-width=".6"/>
    </svg>`;
  }

  function css() {
    if (cssDone) return; cssDone = true;
    const st = document.createElement('style'); st.id = 'di-css';
    st.textContent = `
.di-3d{width:46px;height:46px;border:0;border-radius:14px;padding:6px;cursor:pointer;display:grid;place-items:center;background:linear-gradient(145deg,#fff,#d9ebe8);box-shadow:0 5px 0 #aecbc7,0 12px 18px rgba(11,47,44,.28),inset 0 2px 0 #fff;transition:transform .18s ease,box-shadow .18s ease;animation:diFloat 3.2s ease-in-out infinite}
.di-3d svg{width:100%;height:100%;filter:drop-shadow(0 3px 3px rgba(0,0,0,.25))}
.di-3d:hover{transform:perspective(320px) rotateX(12deg) rotateY(-14deg) translateY(-3px);box-shadow:0 8px 0 #aecbc7,0 18px 24px rgba(11,47,44,.32),inset 0 2px 0 #fff;animation:none}
.di-3d:active{transform:translateY(4px);box-shadow:0 1px 0 #aecbc7,0 4px 8px rgba(11,47,44,.25),inset 0 2px 0 #fff}
.di-3d:focus-visible{outline:3px solid #14b8a6;outline-offset:3px}
@keyframes diFloat{0%,100%{translate:0 0}50%{translate:0 -3px}}
@keyframes diBlink{50%{opacity:0}}
@keyframes diSpin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.di-3d{animation:none}.di-spin{animation:none}}
.di-box{width:min(1340px,98vw)!important;max-width:none!important;height:93vh!important;max-height:93vh!important;display:flex!important;flex-direction:column}
.di-box .modal-body{flex:1;min-height:0;padding:0!important;overflow:hidden!important}
.di-root{height:100%;display:flex;flex-direction:column;background:#eaf3f1;color:#14302d;font-family:inherit;direction:rtl}
.di-top{flex:none;display:flex;gap:22px;align-items:center;padding:12px 20px;background:linear-gradient(120deg,#0b2f2c,#14544d);color:#effaf7}
.di-id{display:flex;gap:14px;align-items:center;flex:1.2;min-width:0}
.di-svg{width:62px;height:62px;flex:none;filter:drop-shadow(0 8px 8px rgba(0,0,0,.35));transform:perspective(300px) rotateY(-14deg) rotateX(6deg)}
.di-svg svg{width:100%;height:100%}
.di-lbl{font-size:11.5px;font-weight:800;color:#9fd8cf}
.di-trade{font-size:21px;font-weight:900;line-height:1.35;direction:ltr;text-align:right}
.di-trade small{font-size:12px;font-weight:700;color:#9fd8cf;margin-inline-start:8px}
.di-sci{font-size:14.5px;font-weight:800;direction:ltr;text-align:right;color:#d9fff7}
.di-sci .di-chip{margin-inline-start:8px;direction:rtl}
.di-brands{flex:1;min-width:0}
.di-bl{display:flex;flex-wrap:wrap;gap:6px;margin-top:5px}
.di-bchip{background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.22);border-radius:10px;padding:3px 10px;font-size:12.5px;font-weight:800;direction:ltr}
.di-bchip small{font-weight:700;color:#9fd8cf;margin-inline-start:6px}
.di-grid{flex:1;min-height:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));grid-template-rows:minmax(0,.86fr) minmax(0,1.14fr);gap:11px;padding:11px 14px}
.di-card{background:#fff;border-radius:16px;border:1px solid #d3e5e2;box-shadow:0 8px 22px rgba(11,47,44,.08);display:flex;flex-direction:column;min-height:0;overflow:hidden}
.di-card>header{flex:none;display:flex;align-items:center;gap:8px;padding:8px 13px;font-size:14px;color:#fff}
.di-card>header .ic{width:17px;height:17px}
.di-card.c1>header{background:linear-gradient(90deg,#0f766e,#14b8a6)}
.di-card.c2>header{background:linear-gradient(90deg,#1d4ed8,#3b82f6)}
.di-card.c3>header{background:linear-gradient(90deg,#6d28d9,#8b5cf6)}
.di-card.c4>header{background:linear-gradient(90deg,#b91c1c,#ef4444)}
.di-card.c5>header{background:linear-gradient(90deg,#047857,#10b981)}
.di-card.c6>header{background:linear-gradient(90deg,#b45309,#f59e0b)}
.di-cb{flex:1;min-height:0;overflow:auto;padding:9px 13px 11px;font-size:12.6px;line-height:1.72;font-weight:600;scrollbar-width:thin}
.di-p{margin-bottom:5px}
.di-li{position:relative;padding-inline-start:14px;margin-bottom:2px}
.di-li:before{content:"";position:absolute;inset-inline-start:2px;top:.72em;width:6px;height:6px;border-radius:50%;background:#14b8a6}
.di-lab{font-weight:900;font-size:12px;color:#0f766e;margin:6px 0 2px}
.di-lab.bad{color:#c0392b}
.di-dose{border:1px solid #dcebe8;border-radius:10px;padding:5px 9px;margin-bottom:6px;background:#f6fbfa}
.di-dh{font-weight:900;color:#1d4ed8;direction:ltr;text-align:right}
.di-tip{color:#0f766e}
.di-srow{display:flex;gap:8px;align-items:flex-start;padding:4px 0;border-bottom:1px dashed #dfebe8}
.di-srow>b{flex:none;width:74px;font-weight:900}
.di-srow>span{flex:1;min-width:0}
.di-chip{display:inline-block;flex:none;padding:0 9px;border-radius:999px;font-size:11.5px;font-weight:900;line-height:1.8}
.di-chip.ok{background:#d9f7e6;color:#047857}.di-chip.warn{background:#fff0c9;color:#a16207}.di-chip.bad{background:#ffdcdc;color:#b91c1c}.di-chip.na{background:#e6ecec;color:#52615f}
.di-chip.combo{background:#fff0c9;color:#7a4b00}
.di-meta{display:inline-block;background:#fdf3dc;color:#7a4b00;border-radius:9px;padding:0 9px;margin:0 0 4px 6px;font-size:11.8px;font-weight:800}
.di-foot{flex:none;display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:7px 16px 9px;font-size:11.5px;font-weight:700;color:#4a6764;border-top:1px solid #d3e5e2;background:#f4faf9}
.di-src{background:#e3f1ee;border-radius:8px;padding:0 8px;direction:ltr}
.di-foot .di-chip{font-size:11px}
.di-regen{margin-inline-start:auto;border:1px solid #b5d3ce;background:#fff;color:#0f766e;font:inherit;font-weight:900;font-size:11.5px;border-radius:9px;padding:3px 11px;cursor:pointer}
.di-regen:hover{background:#e3f1ee}
.di-caret{display:inline-block;width:2px;height:1em;background:#14b8a6;margin:0 2px;vertical-align:-2px;animation:diBlink .8s steps(1) infinite}
.di-load{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;text-align:center;padding:30px}
.di-spin{width:54px;height:54px;border-radius:50%;border:5px solid #cfe5e1;border-top-color:#14b8a6;animation:diSpin 1s linear infinite}
.di-lmsg{font-size:16px;font-weight:900;color:#0f766e}
.di-lsub{font-size:12.5px;font-weight:700;color:#4a6764;max-width:420px;line-height:1.8}
.di-err{background:#fff;border:1.5px solid #f3b4b4;color:#b91c1c;border-radius:14px;padding:14px 18px;font-weight:800;line-height:1.9;max-width:640px;direction:rtl;word-break:break-word}
.di-retry{border:0;background:#14b8a6;color:#fff;font:inherit;font-weight:900;border-radius:11px;padding:9px 22px;cursor:pointer}
@media (max-width:1000px){.di-grid{grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:repeat(3,minmax(0,1fr));overflow:auto}.di-top{flex-wrap:wrap}}
`;
    document.head.append(st);
  }

  /* ── الكتابة التدريجية: تظهر كل النصوص بالترتيب، والنقر على أي مكان يُظهرها فوراً ── */
  function typeInto(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = []; let n;
    while ((n = walker.nextNode())) {
      if (!n.nodeValue.trim()) continue;
      if (n.parentNode && n.parentNode.closest && n.parentNode.closest('button')) continue;
      nodes.push({ n, t: n.nodeValue });
    }
    const parents = [...new Set(nodes.map(o => o.n.parentNode))];
    parents.forEach(x => { x.style.visibility = 'hidden'; });
    nodes.forEach(o => { o.n.nodeValue = ''; });
    const total = nodes.reduce((s, o) => s + o.t.length, 0);
    const perFrame = Math.max(3, Math.ceil(total / 300));
    const caret = document.createElement('span'); caret.className = 'di-caret';
    let i = 0, c = 0, raf = 0, done = false;
    const finish = () => {
      if (done) return; done = true; cancelAnimationFrame(raf);
      nodes.forEach(o => { o.n.nodeValue = o.t; });
      parents.forEach(x => { x.style.visibility = ''; });
      caret.remove();
    };
    const step = () => {
      if (done) return;
      let k = perFrame;
      while (k > 0 && i < nodes.length) {
        const o = nodes[i];
        if (o.n.parentNode.style.visibility === 'hidden') o.n.parentNode.style.visibility = '';
        const take = Math.min(k, o.t.length - c);
        c += take; k -= take; o.n.nodeValue = o.t.slice(0, c);
        if (c >= o.t.length) { i++; c = 0; }
      }
      if (i >= nodes.length) { finish(); return; }
      const cur = nodes[i].n;
      if (cur.parentNode) cur.parentNode.insertBefore(caret, cur.nextSibling);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return { finish };
  }

  /* ── التصميم: كل الفقرات في شاشة واحدة ── */
  function render(p, ps, rec, onAgain) {
    const d = rec.data || {};
    const combo = ps.length > 1;
    const li = t => S(t) ? h('div', { class: 'di-li' }, S(t)) : null;
    const para = t => S(t) ? h('div', { class: 'di-p' }, S(t)) : null;
    const group = (label, arr, cls = '') => { const a = A(arr).map(S).filter(Boolean); return a.length ? [h('div', { class: 'di-lab ' + cls }, label), a.map(li)] : []; };
    const card = (c, title, ic, kids) => h('section', { class: 'di-card ' + c },
      h('header', {}, h('span', { html: icon(ic) }), h('b', {}, title)),
      h('div', { class: 'di-cb' }, kids));
    const chip = s => {
      const m = { safe: ['آمن', 'ok'], caution: ['بحذر', 'warn'], unsafe: ['ممنوع', 'bad'] }[S(s).toLowerCase()] || ['غير مؤكد', 'na'];
      return h('span', { class: 'di-chip ' + m[1] }, m[0]);
    };
    const obj = x => (x && typeof x === 'object') ? x : {};

    const brands = A(d.brands).map(b => (b && typeof b === 'object') ? { n: S(b.n), c: S(b.c) } : { n: S(b), c: '' }).filter(b => b.n);
    const top = h('div', { class: 'di-top' },
      h('div', { class: 'di-id' },
        h('div', { class: 'di-svg', html: capsule() }),
        h('div', { style: { minWidth: 0 } },
          h('div', { class: 'di-lbl' }, 'الاسم التجاري (من النظام)'),
          h('div', { class: 'di-trade' }, S(p.brandName), p.company ? h('small', {}, S(p.company)) : null),
          h('div', { class: 'di-lbl', style: { marginTop: '4px' } }, 'الاسم العلمي'),
          h('div', { class: 'di-sci' }, combo ? ps.join(' + ') : S(p.scientificName), combo ? h('span', { class: 'di-chip combo' }, 'تركيبة دوائية') : null))),
      h('div', { class: 'di-brands' },
        h('div', { class: 'di-lbl' }, 'الأسماء الشائعة في العراق (المكتوبة بالوصفات)'),
        h('div', { class: 'di-bl' }, brands.length
          ? brands.map(b => h('span', { class: 'di-bchip' }, b.n, b.c ? h('small', {}, b.c) : null))
          : h('span', { class: 'di-lbl' }, 'لا توجد أسماء مؤكدة'))));

    const uses = obj(d.uses), moa = obj(d.moa), adv = obj(d.adv), safe = obj(d.safe), extra = obj(d.extra);
    const doses = A(d.doses).map(x => (x && typeof x === 'object') ? x : { f: S(x) });
    const SAFE_ROWS = [['preg', 'الحامل'], ['lact', 'المرضعة'], ['child', 'الأطفال'], ['htn', 'مريض الضغط'], ['dm', 'مريض السكري'], ['kid', 'مريض الكلى'], ['liv', 'مريض الكبد'], ['heart', 'مريض القلب']];

    const grid = h('div', { class: 'di-grid' },
      card('c1', 'الاستخدامات', 'check', [para(uses.sum), A(uses.list).map(li)]),
      card('c2', 'الجرعات وطريقة الإعطاء', 'pill', doses.length ? doses.map(x => h('div', { class: 'di-dose' },
        h('div', { class: 'di-dh' }, S(x.f) + (S(x.who) ? ' — ' + S(x.who) : '')),
        S(x.d) ? h('div', {}, 'الجرعة: ' + S(x.d)) : null,
        S(x.how) ? h('div', {}, 'الإعطاء: ' + S(x.how)) : null,
        S(x.tip) ? h('div', { class: 'di-tip' }, 'نصيحة: ' + S(x.tip)) : null)) : para('غير مؤكد')),
      card('c3', 'آلية العمل (Mechanism of Action)', 'refresh', [para(moa.sum), A(moa.steps).map(li)]),
      card('c4', 'الآثار الجانبية وموانع الصرف', 'warn', [
        group('آثار شائعة', adv.common),
        group('آثار خطيرة — تستدعي مراجعة الطبيب', adv.serious, 'bad'),
        group('ممنوع الصرف / موانع الاستعمال', adv.contra, 'bad')]),
      card('c5', 'الأمان للحالات الخاصة', 'users', SAFE_ROWS.map(([k, label]) => {
        const o = obj(safe[k]);
        const txt = (k === 'child' && S(o.age) ? 'العمر: ' + S(o.age) + (S(o.t) ? ' — ' : '') : '') + S(o.t);
        return h('div', { class: 'di-srow' }, h('b', {}, label), chip(o.s), h('span', {}, txt));
      })),
      card('c6', 'تفاصيل أخرى مهمة', 'star', [
        S(extra.cls) ? h('span', { class: 'di-meta' }, 'الفئة: ' + S(extra.cls)) : null,
        S(extra.onset) ? h('span', { class: 'di-meta' }, 'بدء التأثير: ' + S(extra.onset)) : null,
        S(extra.half) ? h('span', { class: 'di-meta' }, 'عمر النصف: ' + S(extra.half)) : null,
        group('التداخلات الدوائية المهمة', extra.inter),
        group('نصائح للمريض', extra.tips),
        S(extra.store) ? h('div', { class: 'di-lab' }, 'التخزين') : null,
        S(extra.store) ? para(extra.store) : null]));

    const hostOf = s => { const t = S(s.t); if (t) return t; try { return new URL(s.u).hostname.replace(/^www\./, ''); } catch (_) { return ''; } };
    const srcs = [...new Set(A(rec.sources).map(hostOf).filter(Boolean))].slice(0, 6);
    const foot = h('div', { class: 'di-foot' },
      rec.grounded ? h('span', { class: 'di-chip ok' }, 'موثّق ببحث ويب') : h('span', { class: 'di-chip warn' }, 'بلا مصادر ويب — راجع النشرة الدوائية'),
      rec.verified ? h('span', { class: 'di-chip ok' }, 'دُقّق مرتين') : null,
      rec.model ? h('span', { class: 'di-src' }, rec.model) : null,
      srcs.length ? h('span', {}, 'المصادر:') : null,
      srcs.map(s => h('span', { class: 'di-src' }, s)),
      h('span', {}, 'حُفظ: ' + fmtDate(rec.createdAt)),
      h('button', { class: 'di-regen', onclick: onAgain }, 'تحديث بالذكاء الاصطناعي'),
      h('button', { class: 'di-regen', style: { marginInlineStart: '0' }, onclick: () => KeyPool.openManager() }, 'المفاتيح'));

    return [top, grid, foot];
  }

  /* ── الفتح ── */
  async function open(p) {
    const sci = S(p.scientificName);
    if (!sci) return toast('أدخل الاسم العلمي للصنف أولاً من «تعديل الصنف»', 'r');
    const ps = splitParts(sci), key = keyOf(ps);
    if (!key) return toast('الاسم العلمي غير صالح للبحث', 'r');
    css();
    let alive = true, typer = null, tm = 0;
    const ctl = new AbortController();
    const root = h('div', { class: 'di-root' });
    const m = openModal({ title: 'الموسوعة الدوائية الذكية', icon: 'pill', body: root, noPad: true,
      onClose: () => { alive = false; ctl.abort(); clearInterval(tm); if (typer) typer.finish(); } });
    m.box.classList.add('di-box');
    root.addEventListener('click', () => { if (typer) typer.finish(); });

    const loading = (msg, sub) => {
      clearInterval(tm);
      root.innerHTML = '';
      root.append(h('div', { class: 'di-load' }, h('div', { class: 'di-spin' }), h('div', { class: 'di-lmsg', id: 'di-lmsg' }, msg), h('div', { class: 'di-lsub' }, sub || '')));
    };
    const show = rec => {
      if (!alive) return;
      clearInterval(tm);
      root.innerHTML = '';
      root.append(...render(p, ps, rec, again));
      typer = typeInto(root);
    };
    const fail = e => {
      if (!alive) return;
      clearInterval(tm);
      root.innerHTML = '';
      root.append(h('div', { class: 'di-load' },
        h('div', { class: 'di-err' }, (e && e.message) || 'تعذّر جلب المعلومات'),
        h('button', { class: 'di-retry', onclick: () => run(false) }, 'إعادة المحاولة'),
        h('button', { class: 'di-regen', style: { margin: '0' }, onclick: () => KeyPool.openManager() }, 'إدارة المفاتيح')));
    };
    const run = async force => {
      if (!alive) return;
      loading('جارٍ تحضير المعلومات…');
      try {
        let rec = force ? null : await lookup(key);
        if (!rec) {
          loading('جارٍ البحث في المصادر الطبية الموثوقة…', 'أول بحث عن هذا الدواء يستغرق من 20 إلى 90 ثانية، وبعدها يُخزَّن ويظهر فوراً لكل الأجهزة.');
          const steps = ['جارٍ البحث في المصادر الطبية الموثوقة…', 'جارٍ مطابقة المعلومات مع النشرات الدوائية الرسمية…', 'جارٍ التحقق من الجرعات والأمان…', 'جارٍ ترتيب المعلومات…'];
          const tStart = Date.now();
          let si = 0, realMsg = '';
          const draw = t => { const el = root.querySelector('#di-lmsg'); if (el) el.textContent = t; };
          const cut = t => String(t).replace(/ \(\d+ث\)/g, '');
          /* ★ العبارة الحقيقية التي يرسلها الذكاء الاصطناعي تُظهرها فوراً، والدوران الوهمي لا يتجاوزها أبداً */
          tm = setInterval(() => { if (realMsg) draw(realMsg + ' — ' + Math.round((Date.now() - tStart) / 1000) + 'ث'); else { si = (si + 1) % steps.length; draw(steps[si]); } }, 3000);
          if (inflight.has(key)) rec = await inflight.get(key);
          else {
            const pr = generateHub(p, ps, key, t => { realMsg = cut(t); draw(realMsg + ' — ' + Math.round((Date.now() - tStart) / 1000) + 'ث'); }, ctl.signal);
            inflight.set(key, pr);
            try { rec = await pr; } finally { inflight.delete(key); }
            await store(rec);
          }
        }
        show(rec);
      } catch (e) { fail(e); }
    };
    const again = async () => {
      if (!(await confirmBox('سيُستهلك من الحصة اليومية للمفتاح ويستبدل المعلومات المخزنة لهذا الدواء في كل الأجهزة. متابعة؟', { okLabel: 'تحديث' }))) return;
      run(true);
    };
    run(false);
  }

  function button(p) {
    css();
    return h('button', { class: 'di-3d', title: 'معلومات الدواء الذكية', 'aria-label': 'معلومات الدواء الذكية', html: capsule(), onclick: () => open(p) });
  }

  return { button, open };
})();

/* ───────────────────────── 20-ج) حاسبة جرعات الأطفال الذكية: قاعدة الجرعة تُجلب من السحابة أو الذكاء مرة واحدة فقط، والحساب محلي فوري بلا استهلاك ───────────────────────── */
const DoseCalc = (() => {
  const A = x => Array.isArray(x) ? x : (x && typeof x === 'object' ? Object.values(x) : (x ? [x] : []));
  const S = x => String(x == null ? '' : x).trim();
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const inflight = new Map();
  let cssDone = false;

  /* الأشكال التي تُفتح لها الحاسبة: الشراب والمعلّق والنقط فقط — لا فيال ولا أمبول ولا أقراص ولا حقن */
  const SYRUP = /syrup|sirup|susp|linctus|elixir|gutt|drops?\b|قطرة|قطرات|نقط|شراب|معلق|معلّق/i;
  const EXCL = /vial|amp|inje|infusion|nebul|\btab|\bcap|supp|\bgum|granul|sachet|cream|oint|\bgel|patch|spray|pessary|فيال|امبول|أمبول|حقن|قرص|أقراص|اقراص|كبسول|لبوس|مرهم|كريم|بخاخ/i;
  const applicable = p => { const f = S(p && p.form); return !!f && SYRUP.test(f) && !EXCL.test(f); };

  /* تحليل الاسم العلمي: يفهم المركّبات من مادتين أو ثلاث ( + أو , أو & أو / أو and ) */
  const splitParts = sci => S(sci)
    .replace(/\(.*?\)/g, ' ')
    .split(/\s*(?:\+|\/|&|,|;|\band\b)\s*/i)
    .map(x => x.replace(/\d+(?:[.,]\d+)?\s*(?:mg|mcg|µg|ug|gm|g|ml|iu|%|units?)(?![a-z])/ig, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  /* أملاح الاسم واستراته لا تغيّر المادة: «Amoxicillin trihydrate» ← amoxicillin */
  const SALT = /^(tri.?hydrate|tetra.?hydrate|di.?hydrate|anhydrous|hydrochloride|hydrochlorid|dihydrochloride|hydrobromide|chloride|bromide|sulfate|sulphate|sulfuric|sodium|potassium|calcium|magnesium|ammonium|meglumine|maleate|mesylate|besylate|tartrate|citrate|acetate|propionate|valerate|pivalate|valinate|ascorbate|benzoate|pamoate|embonate|tannate|estolate|stearate|ethylsuccinate|succinate|gluconate|glucinate|naphthionate|tosilate|resinate|hydroxide|carbonate|phosphate|complex|oral|dry|powder|reconstitution)$/i;
  const ALIAS = {
    acetaminophen: 'paracetamol', clavulanate: 'clavulanic_acid', cephalexin: 'cefalexin', cefalexine: 'cefalexin',
    cefuroxime: 'cefuroxime_axetil', cefixim: 'cefixime', azithromycine: 'azithromycin', metronidazol: 'metronidazole',
    guaiphenesin: 'guaifenesin', glyceryl_guaiacolate: 'guaifenesin', phenoxymethylpenicillin: 'penicillin_v',
    penicillin_v_potassium: 'penicillin_v', n_acetylcysteine: 'acetylcysteine', acetylcystein: 'acetylcysteine',
    cotrimoxazole: 'co_trimoxazole', sulphamethoxazole: 'sulfamethoxazole', cholecalciferol: 'vitamin_d',
    colecalciferol: 'vitamin_d', ergocalciferol: 'vitamin_d', ascorbic_acid: 'vitamin_c', folicacid: 'folic_acid',
    ferrous: 'iron', ferric: 'iron', polymaltose: 'iron', iron_polymaltose: 'iron', pyrantel_pamoate: 'pyrantel',
    salbutamol_sulfate: 'salbutamol', ambroxol_hcl: 'ambroxol', bromhexine_hcl: 'bromhexine', cetirizine_hcl: 'cetirizine',
    l_lysine: 'lysine', aciclovir: 'acyclovir', sulphate_of_iron: 'iron'
  };
  /* الأسماء العربية في خانة الاسم العلمي أو اسم المنتج */
  const ARB = [
    [/باراسيتامول|اسيتامينوفين|أسيتامينوفين|بنادول|كالبول/, 'paracetamol'],
    [/بروفين|ايبوبروفين|إيبوبروفين/, 'ibuprofen'],
    [/اموكسيسيلين|أموكسيسيلين/, 'amoxicillin'],
    [/كلافولان|كلافولانيك|حمض الكلاف/, 'clavulanic_acid'],
    [/ازيترومايسين|أزيثرومايسين/, 'azithromycin'],
    [/كلاريثروميسين|كلاريثروميسن/, 'clarithromycin'],
    [/ايريتروميسين|اريثروميسين/, 'erythromycin'],
    [/سيفالكسين|سيفالوسين/, 'cefalexin'],
    [/سيفوروكسيم/, 'cefuroxime_axetil'],
    [/سيفيكيم|سيفيكسين/, 'cefixime'],
    [/ميترونيدازول|مترونيدازول/, 'metronidazole'],
    [/امبيسيلين|أمبيسيلين/, 'ampicillin'],
    [/سيبروفلوكساسين|سبروفلوكساسين/, 'ciprofloxacin'],
    [/سالبوتامول|فنتولين/, 'salbutamol'],
    [/بروم.كسين|بروهيكسين|بروهكسين|بيسولفون/, 'bromhexine'],
    [/امبروكسول|أمبروكسول/, 'ambroxol'],
    [/استيل سيستين|أسيتيل سيستين|ناك/, 'acetylcysteine'],
    [/سيتريزين|سيتيريزين/, 'cetirizine'],
    [/لوراتيدين|لوريتادين/, 'loratadine'],
    [/ديكلامير?|كلورفينامين|كلورفينيرامين/, 'chlorpheniramine'],
    [/بريدنيزولون|بردنيزولون/, 'prednisolone'],
    [/ديكساميثازون|ديساميثازون/, 'dexamethasone'],
    [/حديد|الكربونيل|بوليمالتوز/, 'iron'],
    [/زنك|خارصين/, 'zinc'],
    [/فوليك/, 'folic_acid'],
    [/نستاتين|نيستاتين/, 'nystatin'],
    [/فلوكونازول|ديفلوكان/, 'fluconazole'],
    [/اوميبرازول|أوميبرازول/, 'omeprazole'],
    [/اوندانسيترون|أوندانسيترون|زدفران/, 'ondansetron'],
    [/لكتولوز|دوفالاك/, 'lactulose'],
    [/سيميثيكون|مايكليكون/, 'simethicone'],
    [/مونتيلوكاست|سينغولير/, 'montelukast']
  ];
  /* علامات تجارية معروفة تُفهم حتى لو غاب الاسم العلمي */
  const BRAND = [
    [/augmentin|clamox|calamox|amorx|augmentes|أوغمنتين|اوجمنتين|كلاموكس/, 'amoxicillin__clavulanic_acid'],
    [/amoxil|amoxla|hapimox|simplicef|amoxitra/, 'amoxicillin'],
    [/keflex|cephalexin|cefapor|cefalexine|kefex|سيفالكسين|كيفلكس/, 'cefalexin'],
    [/zinnat|cefamox|xinat|zinnat/, 'cefuroxime_axetil'],
    [/cefodox|vantin|podox|suprax|cefix|cefixim/, 'cefixime'],
    [/klacid|biaxin|clarit|calyr|clarithro/, 'clarithromycin'],
    [/zithromax|zitromax|macrolen|sittomax|azithro/, 'azithromycin'],
    [/flagyl|metrogyl|amigyl|clindamet|metronidazol/, 'metronidazole'],
    [/fasigyn|tinidazol/, 'tinidazole'],
    [/septrin|bactrim|sultron|tymothol|cotrim|co.?trimox/, 'co_trimoxazole'],
    [/zovirax|viralex|aciclovir|acyclovir/, 'acyclovir'],
    [/tamiflu|oseltami|nomitres/, 'oseltamivir'],
    [/calpol|panadol|tempra|adol|fevadol|celcosi|abemol|paracin|arumol/, 'paracetamol'],
    [/brufen|nurofen|pediabur|burana|ibuprofen|brupron/, 'ibuprofen'],
    [/novalgin|metamil|analgin|dipiro|نوفالجين|ديبون/, 'metamizole'],
    [/ventolin|volmax|salbut|ventohex|سالبوتامول|فنتولين/, 'salbutamol'],
    [/bricanyl|terbutalin/, 'terbutaline'],
    [/singulair|montel|moneluk|singular/, 'montelukast'],
    [/zyrtec|setride|cetrizan|allertec|cetirizin/, 'cetirizine'],
    [/claridone|alarin|loramax|loratadin|clarityn/, 'loratadine'],
    [/xalaton|xyzal|levocetiriz|lcetirizin/, 'levocetirizine'],
    [/telfast|fexofenad|fesmit|fexo/, 'fexofenadine'],
    [/piriton|chlorphenir|pheniramine|aleron/, 'chlorpheniramine'],
    [/zaditen|ketotif|ketolen/, 'ketotifen'],
    [/atarax|hydroxyz|atara/, 'hydroxyzine'],
    [/periactin|peritol|cyhept|aptin|بيرياكتين|بيريتول/, 'cyproheptadine'],
    [/motilium|domperid|domeril|motinorm|موتيليوم|دومريل/, 'domperidone'],
    [/zofran|ondanset|odanon|emset|setron|زدفران/, 'ondansetron'],
    [/reglan|maxolon|metoclop|ريغلان/, 'metoclopramide'],
    [/losec|omepr|prilosec|omez|أوميبرازول|لوسك/, 'omeprazole'],
    [/purinol|famotidine|famox|quamatil/, 'famotidine'],
    [/mylicon|infacol|lebidim|air.?x|مايكليكون/, 'simethicone'],
    [/duphalac|normolac|portalac|lactulose|دوفالاك/, 'lactulose'],
    [/zincat|zolium|zinctron|زينك|زنكات/, 'zinc'],
    [/ferose|ferifor|sytron|hemafer|ferplex|tot.?hema|ferrograd|ferro/, 'iron'],
    [/abivit|devarol|sterogold|solliben|vitaminal|أبيفيت|ديفارول/, 'vitamin_d'],
    [/bisolvon|bromhex|solvin|flegicol|بروموكسين|بيسولفون/, 'bromhexine'],
    [/mucosolvan|ambrox|lazolvan|bronchovax|mucosol|أمبروكسل|موكوسول/, 'ambroxol'],
    [/fluimucil|mucomyst|acetem|n.?acetylcystein|فلويموسيل/, 'acetylcysteine'],
    [/sinecod|omnitus|butamir|سنيكود/, 'butamirate'],
    [/tussion|dextromethor|dexmeth|romilar|توسين/, 'dextromethorphan'],
    [/vermox|penvelope|minzol|mebendazol|فيموكس/, 'mebendazole'],
    [/zentel|albendazol|albendazole|اربيموكس|alidaz/, 'albendazole'],
    [/pyrantel|antamide|بيرانفوس/, 'pyrantel'],
    [/mycostatin|fungilin|nystatin|نيستاتين/, 'nystatin'],
    [/diflucan|flucol|fluconazol|ديفلوكان/, 'fluconazole'],
    [/xylometa|otrivin|nosol|nasal.?spray|زايلوتامول|أوتريفين/, 'xylometazoline'],
    [/benadryl|diphenhydram|ديفينهيدرامين/, 'diphenhydramine'],
    [/vigranon|surbedex?|kidxi|appetile|بيكوتان|سوربيكس/, 'multivitamin']
  ];
  /* المركّبات التي تحتاج معاملة خاصة: المكوّن المرجعي وكيف يُقرأ الرقم المطبوع على العبوة */
  const COMBO = {
    amoxicillin__clavulanic_acid: {
      drv: 'amoxicillin',
      merge: { 156: 125, 200: 200, 228: 200, 250: 250, 312: 250, 400: 400, 457: 400, 600: 600, 643: 600 },
      es: [228, 400, 457, 600, 643], gES: 40, tES: 2, gLo: 25, tLo: 3, clavCap: 10,
      src: 'DailyMed Augmentin (GSK): 228 = 200+28.5 ، 457 = 400+57 ، 643 = 600+42.9 لكل 5 مل',
      note: 'الأرقام 228/400/457/600/643 هي الصيغة المركّزة (7:1 و14:1) وتُقسّم مرتين على 40 ملغ/كغم يومياً؛ وأرقام 125/156/200/250/312 هي الصيغة المعتادة وتُقسّم ثلاث مرات على 25 ملغ/كغم يومياً — والكلافولانات لا تتجاوز 10 ملغ/كغم يومياً'
    },
    sulfamethoxazole__trimethoprim: {
      drv: 'trimethoprim', share: 1 / 6, merge: { 240: 40, 480: 80 }, g: 8, t: 2, minM: 2,
      src: 'DailyMed: الشراب 200 ملغ سلفاميثوكسازول + 40 ملغ تريميثوبريم لكل 5 مل (نسبة 5:1 ثابتة)',
      note: 'الحساب على التريميثوبريم 8 ملغ/كغم يومياً مقسّمة مرتين — ممنوع تحت شهرين من العمر'
    },
    co_trimoxazole: {
      drv: 'trimethoprim', share: 1 / 6, merge: { 240: 40, 480: 80 }, g: 8, t: 2, minM: 2,
      src: 'DailyMed: 200 + 40 ملغ لكل 5 مل', note: 'الحساب على التريميثوبريم 8 ملغ/كغم يومياً مقسّمة مرتين — ممنوع تحت شهرين من العمر'
    },
    amoxicillin__clavulanate: { drv: 'amoxicillin', merge: { 156: 125, 200: 200, 228: 200, 250: 250, 312: 250, 400: 400, 457: 400, 600: 600, 643: 600 }, es: [228, 400, 457, 600, 643], gES: 40, tES: 2, gLo: 25, tLo: 3, clavCap: 10, src: 'DailyMed Augmentin', note: 'الحساب على الأموكسيسيلين' },
    bromhexine__guaifenesin__salbutamol: { drv: 'salbutamol', note: 'المركّب: السالبوتامول هو المحدّد للجرعة، ويتبعه الغوايفينيزين والبرومهكسين بالحجم نفسه' },
    ambroxol__guaifenesin: { drv: 'ambroxol', note: 'المركّب: الأمبروكسول هو المحدّد — ولا يتجاوز الغوايفينيزين 200 ملغ للجرعة بين 6 و12 سنة' },
    bromhexine__dextromethorphan: { drv: 'dextromethorphan', note: 'المركّب: الديكستروميتورفان هو المحدّد — ولا يُعطى تحت 6 سنوات' },
    chlorpheniramine__paracetamol: { drv: 'paracetamol', note: 'المركّب: الجرعة تُحسب على الباراسيتامول — لا تُعطِ معها أي دواء آخر يحتوي باراسيتامول' },
    bromhexine__guaifenesin: { drv: 'bromhexine', note: 'المركّب: الجرعة تُحسب على البرومهكسين بحسب العمر، والغوايفينيزين مرفق بجرعة أمانه المعتادة' }
  };
  /* توحيد اسم المكوّن: إزالة الملح/الاستر ثم الترجمة إلى مفتاح القاعدة */
  function canon(t) {
    let x = S(t).toLowerCase().replace(/[^a-z0-9\u0600-\u06FF]+/g, '_').replace(/^_+|_+$/g, '');
    if (!x) return '';
    if (ALIAS[x]) return ALIAS[x];
    const keep = x.split('_').filter(w => w && !SALT.test(w) && !/^\d+$/.test(w));
    const y = keep.join('_') || x;
    if (ALIAS[y]) return ALIAS[y];
    for (const a of ARB) if (a[0].test(t)) return typeof a[1] === 'string' ? a[1] : y;
    return y;
  }
  /* المواد بترتيب ظهورها (مهم للمركّبات: أي رقم ينتمي لأي مكوّن) */
  const partsOf = sci => { const o = []; splitParts(sci).forEach(x => { const c = canon(x); if (c && o.indexOf(c) < 0) o.push(c); }); return o; };
  const brandOf = name => { const n = S(name).toLowerCase(); for (const b of BRAND) if (b[0].test(n)) return b[1]; return ''; };
  /* نفس فلسفة الموسوعة: مفتاح مرتّب أبجدياً — كل المنتجات بنفس المادة تشترك بقاعدة جرعة واحدة */
  const keyOf = ps => ps.slice().sort().join('__').slice(0, 200);

  /* قراءة التركيز التحليلية: تفهم «250mg/5ml» و«15mg/ml» و«125/31.25» والرقم المدمج «457» والنسبة المئوية والوحدات الدولية */
  const U2 = { mg: 1, mcg: 0.001, 'µg': 0.001, ug: 0.001, g: 1000, gm: 1000, gram: 1000, iu: 1, unit: 1, units: 1 };
  const VOLU = { ml: 1, cc: 1, 'سم3': 1, 'سم': 1, 'مل': 1, dl: 0.1, l: 1000, 'لتر': 1000 };
  const VOLWORD = /\b(ml|cc|سم3|سم|مل|l|لتر)\b/i;
  function concInfo(p, parts, drv) {
    const raw = S(p && p.dose).replace(/(\d),(\d)/g, '$1.$2').replace(/\s+/g, ' ');
    const r = { perMl: 0, unit: 'mg', list: [], base: 0, assumed: false, how: '', kind: '' };
    if (!raw) return r;
    const numRe = /(\d+(?:\.\d+)?)\s*(mcg|µg|ug|mg|g|gm|iu|units?)/gi;
    const volAt = t => { const m = /(\d+(?:\.\d+)?)\s*(ml|cc|سم3|سم|مل|dl|l|لتر)\b/i.exec(t || ''); return m ? parseFloat(m[1]) * (VOLU[m[2].toLowerCase()] || 1) : 0; };
    const pick = list => {
      if (!list.length) return null;
      let i = -1;
      if (drv) { if (parts.length === list.length) i = parts.indexOf(drv); if (i < 0) i = list.findIndex(x => x.tag === drv); }
      return list[i < 0 ? 0 : i];
    };
    const slash = raw.indexOf('/');
    const left = slash < 0 ? raw : raw.slice(0, slash), right = slash < 0 ? '' : raw.slice(slash + 1);
    let m, list = [];
    while ((m = numRe.exec(left))) {
      const u = m[2].toLowerCase(), f = U2[u] == null ? 1 : U2[u], v = parseFloat(m[1]);
      list.push({ v, u, mg: Math.round(v * f * 100000) / 100000, iu: /^iu|^unit/.test(u), tag: parts[list.length] || '' });
    }
    if (list.length) {
      let denom = volAt(right);
      if (!denom && VOLWORD.test(right)) denom = 1; else if (!denom) { denom = 5; r.assumed = true; }
      const c = pick(list);
      r.kind = 'unit'; r.list = list; r.base = denom; r.unit = c.iu ? 'iu' : 'mg';
      r.perMl = Math.round((c.mg / denom) * 10000) / 10000;
      r.how = `${c.v} ${c.u} لكل ${denom} مل ⇒ ${r.perMl} ${r.unit}/مل` + (r.assumed ? ' — فُهم الرقم على أنه لكل 5 مل' : '');
      return r;
    }
    const pm = /(\d+(?:\.\d+)?)\s*%/.exec(raw);
    if (pm) {
      const pct = parseFloat(pm[1]);
      r.kind = 'pct'; r.base = 1; r.list = [{ v: pct, u: '%', mg: Math.round(pct * 10 * 10000) / 10000, iu: false }];
      r.perMl = Math.round(pct * 10 * 10000) / 10000;
      r.how = `${pct}٪ (غ/100 مل) ⇒ ${r.perMl} ملغ/مل`;
      return r;
    }
    const digits = (raw.match(/\d+(?:\.\d+)?/g) || []).map(Number).filter(n => n > 0);
    if (digits.length >= 2) {
      r.kind = 'slash'; r.base = 5; r.assumed = true;
      r.list = digits.map((v, i) => ({ v, u: 'mg', mg: v, iu: false, tag: parts[i] || '' }));
      const c = pick(r.list);
      r.perMl = Math.round((c.mg / 5) * 10000) / 10000;
      r.how = `${digits.join(' / ')} ملغ لكل 5 مل (التقسيم بترتيب الاسم العلمي) ⇒ ${r.perMl} ملغ/مل`;
      return r;
    }
    if (digits.length === 1) {
      r.kind = 'one'; r.base = 5; r.assumed = true;
      r.list = [{ v: digits[0], u: 'mg', mg: digits[0], iu: false, tag: parts[0] || '' }];
      r.perMl = Math.round((digits[0] / 5) * 10000) / 10000;
      r.how = `${digits[0]} ملغ لكل 5 مل ⇒ ${r.perMl} ملغ/مل`;
      return r;
    }
    return r;
  }
  /* رقم العبوة المدمج (مثل 457 في أوجمنتين و 240 في سبتومين): يفكّه جدول المركّب إلى مكوّناته */
  const printedNum = p => Math.round(parseFloat((S(p && p.dose).replace(/(\d),(\d)/g, '$1.$2').match(/\d+(?:\.\d+)?/) || [0])[0]) || 0);
  function applyMerge(p, parts, combo, ci) {
    if (!combo || parts.length < 2) return ci;
    const n = printedNum(p), di = Math.max(0, parts.indexOf(combo.drv));
    let drv = combo.merge ? combo.merge[n] : undefined;
    if (drv == null && combo.share && ci.kind === 'one') drv = Math.round(n * combo.share * 100) / 100;
    if (drv == null) {
      if (ci.kind === 'one' && !ci.perMl) ci.unknown = true;
      if (ci.kind === 'one' && parts.length > 1 && combo.merge) { ci.unknown = true; ci.perMl = 0; ci.how = `الرقم ${n} لا يطابق تركيبة «${Object.keys(combo.merge).join(' / ')}» المعروفة للمركّب — لا يمكن اعتماد رقم واحد للسم³: اكتب التركيز يدوياً بالأسفل (جرعة الملغ نفسها لا تتأثر)`; }
      return ci;
    }
    ci.kind = 'merge'; ci.base = 5; ci.assumed = false; ci.unknown = false; ci.unit = 'mg';
    ci.perMl = Math.round((drv / 5) * 10000) / 10000;
    const co = Math.round((n - drv) * 100) / 100;
    ci.list = [{ v: drv, u: 'mg', mg: drv, iu: false, tag: parts[di] || combo.drv }];
    if (co > 0) ci.list.push({ v: co, u: 'mg', mg: co, iu: false, tag: parts[(di + 1) % parts.length] || '' });
    ci.how = `الرقم ${n} لكل 5 مل = ${drv} ملغ من ${S(parts[di] || combo.drv).replace(/_/g, ' ')}` +
      (co > 0 ? ` + ${co} ملغ من المكوّن الآخر` : ' — لم يُذكر المكوّن الثاني على العبوة فلم يُفصّل') +
      ` ⇒ ${ci.perMl} ملغ/مل`;
    return ci;
  }

  /* ── موسوعة الجرعات المحلية: كل رقم منقول عن مرجع مسمّى (BNFC / DailyMed / FDA / EMA / MHRA / TGA / WHO / MSF / NHS / HPRA / نشرة منتج) ── */
  /* k: wt = ملغ/كغم للجرعة | day = ملغ/كغم يومياً مقسّمة | band = ملغ ثابت للجرعة بفئة العمر | wb = بفئة الوزن | fx = جرعة ثابتة | no = ممنوع */
  /* cap = سقف الجرعة الواحدة (ملغ) | day = السقف اليومي (ملغ) | minM = أقل عمر بالأشهر | minKg = أقل وزن مسموح */
  const LIB = {
    paracetamol: { k: 'wt', g: 15, t: 4, cap: 1000, day: 4000, minM: 1,
      n: '15 ملغ/كغم لكل جرعة، كل 4–6 ساعات عند اللزوم، وبحد أقصى 4 جرعات في 24 ساعة.',
      w: ['لا يتجاوز 75 ملغ/كغم يومياً ولا 4000 ملغ في اليوم (BNFC)', 'تحت 3 أشهر: 10 ملغ/كغم للجرعة بسقف 30 ملغ/كغم يومياً وبوصفة طبيب', 'لا يجمع مع أي دواء آخر يحتوي باراسيتامول (كتمهيدات البرد)', 'لا يزيد على 3 أيام للحمى و5 أيام للألم دون مراجعة'],
      r: ['BNF for Children', 'MHRA', 'DailyMed'], s: 'BNFC: 20–30 mg/kg للجرعة الأولى ثم 15–20 mg/kg كل 4–6 ساعات بسقف 75 mg/kg/يوم؛ MHRA: لا أكثر من 4 جرعات في 24 ساعة' },
    ibuprofen: { k: 'wt', g: 10, t: 3, cap: 400, day: 1200, minM: 3, minKg: 5,
      n: '5–10 ملغ/كغم لكل جرعة حتى 3 مرات يومياً بفاصل 6–8 ساعات، مع الحليب.',
      w: ['لا يتجاوز 30 ملغ/كغم يومياً ولا 1200 ملغ في اليوم', 'يتجنب في الجفاف أو ضعف الكلى أو جدري الماء أو الربو الحساس للأسبرين', 'خطر خلط التركيزين: القطرات 40 ملغ/مل والشراب 100 ملغ/5 مل'],
      r: ['BNF for Children', 'MSF', 'Medscape', 'NHS'], s: 'MSF: فوق 3 أشهر 5–10 mg/kg ثلاثاً إلى أربع مرات يومياً بسقف 30 mg/kg/يوم؛ Medscape: أقصى جرعة واحدة 400 mg' },
    diclofenac: { k: 'day', g: 2, t: 3, cap: 50, day: 150, minM: 144,
      n: 'مضاد التهاب (التهاب المفاصل الأحداث) لا دواء حمى معتاد: 0.5–2 ملغ/كغم يومياً مقسّمة على 2–3 مرات.',
      w: ['السقف 150 ملغ يومياً ولمدة قصيرة', 'خطر تقرح المعدة والكلى'],
      r: ['BNF for Children', 'Egypt EDA SmPC', 'MIMS'], s: 'SmPC: 0.5–2 mg/kg يومياً مقسّمة على 2–3 جرعات بسقف 150 mg/يوم؛ UK JIA: 1–3 mg/kg/يوم مقسّمة' },
    mefenamic_acid: { k: 'wt', g: 6.5, t: 3, cap: 500, day: 1500, minM: 6,
      n: '4–6.5 ملغ/كغم لكل جرعة كل 8 ساعات، ولا تزيد على 3 جرعات يومياً.',
      w: ['المدة لا تتجاوز 7 أيام', 'الإسهال أكثر آثاره شيوعاً، وليس خطاً أول في BNFC'],
      r: ['MIMS', 'MAPP consensus', 'BNF'], s: 'MAPP: 4–6.5 mg/kg كل 8 ساعات بحد أقصى 3 مرات يومياً' },
    metamizole: { k: 'wt', g: 10, t: 3, cap: 1000, day: 4000, minM: 3, minKg: 5,
      n: '8–16 ملغ/كغم للجرعة الواحدة (خط ثانٍ للألم والحمى الشديدين)، وحتى 3–4 مرات يومياً.',
      w: ['ممنوع تحت 3 أشهر أو تحت 5 كغم (EMA)', 'خطر نقص المحبّات: يمنع مع من لديه سابق إصابة بنقص محبّات أو خلل في النقي، ولمدة لا تتجاوز 3–5 أيام', 'لا يُصرف إلا بوصفة واضحة'],
      r: ['EMA Annex III', 'MIMS'], s: 'EMA: 8–16 mg/kg كجرعة واحدة للأطفال حتى 14 سنة؛ السقف اليومي للبالغ 4000 mg' },
    aspirin: { k: 'no', n: 'لا يُستخدم للحمى أو الألم في الأطفال — لا تُحسب له جرعة في الحاسبة.',
      w: ['BNFC: الشركة الصانعة تنصح بعدم إعطاء المستحضرات المحتوية أسبرين للأطفال تحت 16 سنة لخطر متلازمة راي', 'يمنع تماماً مع الجدري أو الأعراض الإنفلونزية', 'الاستخدام القلبي/الصفيحاتي (1–5 ملغ/كغم يومياً) يحدده أخصائي فقط'],
      r: ['BNF for Children', 'Medsafe NZ'], s: 'BNFC: owing to an association with Reye\'s syndrome, aspirin-containing preparations should not be given to children under 16 years' },
    omeprazole: { k: 'wt', g: 0.7, t: 1, cap: 20, minM: 1,
      n: '700 ميكروغرام/كغم مرة يومياً قبل الفطور (من شهر إلى سنة)، وقد ترفعه الوصفة إلى 1.4–2.8 ملغ/كغم.',
      w: ['لا يوجد شراب جاهز مرخّص غالباً: المعلق المُعدّ أو MUPS يتطلب وصفة وطريقة تحضير محددة', 'المدة 4–8 أسابيع بمراجعة'],
      r: ['BNF for Children', 'DailyMed PriLOSEC'], s: 'BNFC: Child 1 month–1 year 700 micrograms/kg once daily' },
    famotidine: { k: 'wt', g: 0.5, t: 1, cap: 20, day: 40, minM: 12,
      n: '0.5 ملغ/كغم مرة يومياً قبل النوم (أو 0.25 ملغ/كغم مرتين يومياً)، بسقف 20 ملغ للجرعة.',
      w: ['تُخفض الجرعة في ضعف الكلى'],
      r: ['FDA label', 'NSHD paediatric guideline'], s: 'FDA: من سنة إلى أقل من 17 سنة — starting dosage 0.5 mg/kg once daily' },
    ranitidine: { k: 'no', n: 'مسحوب من الأسواق — لا تُحسب له جرعة.',
      w: ['FDA طلبت سحب كل منتجات رانيتيدين من السوق في 1 أبريل 2020 بسبب شوائب NDMA المسرطنة', 'إن وُجد في المخزون: لا يُصرف للأطفال وتُبلّغ الجهة الرقابية'],
      r: ['FDA press announcement 2020'], s: 'FDA: Requests Removal of All Ranitidine Products (Zantac) from the Market' },
    domperidone: { k: 'day', g: 0.75, t: 3, cap: 10, day: 30, minM: 0,
      n: '0.25 ملغ/كغم لكل جرعة حتى 3 مرات يومياً، بسقف 0.75 ملغ/كغم يومياً — قبل الأكل.',
      w: ['EMA/MHRA: لم يعد مشّراً للغثيان والقيء فيمن يقل عمره عن 12 سنة أو وزنه عن 35 كغم — الاستعمال تحت ذلك بوصفة اختصاصي', 'خطر تطاول QT واضطراب النظم: يمنع مع الأدوية المطاولَة QT ومثبطات CYP3A4', 'المدة أقل من أسبوع'],
      r: ['EMA Art.31', 'MHRA', 'BNF'], s: 'EMA: 0.25 mg/kg حتى 3 مرات يومياً، وأقصى 0.75 mg/kg/يوم' },
    metoclopramide: { k: 'wt', g: 0.15, t: 3, cap: 10, day: 30, minM: 12,
      n: '100–150 ميكروغرام/كغم لكل جرعة حتى 3 مرات يومياً، بسقف 10 ملغ للجرعة.',
      w: ['ممنوع تحت عمر سنة واحدة', 'المدة 48 ساعة (وحتى 5 أيام في بعض النشرات) — خطر عسر الحركة والاختلاج المبكر أعلى في الأطفال'],
      r: ['BNF for Children', 'Medsafe 2023'], s: 'BNFC: 1–17 سنة 100–150 micrograms/kg حتى 3 مرات يومياً (أقصى 10 mg لكل جرعة) لمدة 48 ساعة' },
    ondansetron: { k: 'wt', g: 0.15, t: 2, cap: 4, day: 8, minM: 6,
      n: '0.1–0.15 ملغ/كغم لكل جرعة (بسقف 4 ملغ) حتى مرتين يومياً في القيء الحاد.',
      w: ['انتبه للتركيز: 4 ملغ/مل يختلف عن 4 ملغ/5 مل (خمسة أضعاف)', 'تطاول QT مع الجرعات العالية', 'قد تكفي جرعة واحدة في نوبة واحدة'],
      r: ['MSF', 'CPS position statement', 'BNF for Children'], s: 'MSF: من 6 شهور إلى 12 سنة 0.1–0.15 mg/kg (أقصى 4 mg) حتى مرتين يومياً' },
    simethicone: { k: 'band', minM: 0, bands: [[2, 20, 4], [14, 40, 4]],
      n: '20 ملغ تحت السنتين و40 ملغ فوقهما، بعد كل وجبة وقبل النوم.',
      w: ['لا تُتجاوز 12 جرعة في اليوم (النشرة)', 'آمن لأنه لا يُمتص — لكن القطّارة حصراً لا الملعقة المنزلية'],
      r: ['DailyMed Mylicon'], s: 'DailyMed: تحت السنتين 0.3 ml (20 mg)؛ فوق السنتين 0.6 ml (40 mg)؛ لا أكثر من 12 جرعة/يوم' },
    lactulose: { k: 'band', minM: 0, bands: [[1, 1667, 2], [4, 3333, 2], [10, 6667, 2], [14, 10000, 2]],
      n: 'المرجع يذكرها بالحجم: 2.5 مل مرتين تحت السنة، و5 مل مرتين 1–4 سنوات، و10 مل مرتين 5–10 سنوات (محسوبة على محلول 10 غ/15 مل).',
      w: ['يلزم شرب ماء كافٍ', 'يمنع في انسداد الأمعاء وعدم تحمل الغالاكتوز', 'تعدّل الجرعة حتى تبرز مرة أو مرتين يومياً'],
      r: ['BNF for Children', 'BNF'], s: 'BNFC: 1–11 months 2.5 mL twice daily؛ 1–4 years 5 mL twice daily؛ 5–10 years 10 mL twice daily' },
    zinc: { k: 'band', minM: 0, bands: [[6, 10, 1], [14, 20, 1]],
      n: 'الإسهال: 10 ملغ يومياً تحت 6 أشهر، و20 ملغ يومياً فوقها، لمدة 10–14 يوماً كاملة.',
      w: ['يفصل عن الحديد والكالسيوم بساعتين', 'يُكمل الكورس حتى بعد توقف الإسهال'],
      r: ['WHO/UNICEF', 'WHO ELENA', 'TMDA SmPC'], s: 'WHO: 20 mg/day لمدة 10–14 يوماً (10 mg/day للرضع تحت 6 أشهر)' },
    iron: { k: 'day', g: 3, t: 1, cap: 100, day: 200, minM: 1,
      n: 'العلاج: 3–6 ملغ حديد عنصري/كغم يومياً (3 ملغ/كغم تكفي غالباً)، مرة واحدة أو مقسّمة على 1–3 مرات. الوقاية: 1 ملغ/كغم يومياً.',
      w: ['كل الأرقام هنا بالحديد العصري لا بملح الحديد — اقرأ العبوة', 'التسمم يبدأ من 20 ملغ/كغم عنصري (BNFC): أبده عن متناول الأطفال', 'يفصل عن الشاي والكالسيوم والزنك'],
      r: ['RCH', 'AMH/Royal Children', 'BNF for Children', 'MSF'], s: 'RCH/AMH: 3–6 mg/kg/day elemental iron in 1–3 divided doses (max 100–200 mg daily)؛ BNFC: سمية الحديد من 20 mg/kg' },
    vitamin_d: { k: 'band', minM: 0, unit: 'iu', bands: [[1, 400, 1], [11, 400, 1], [14, 600, 1]],
      n: 'الوقاية: 400 وحدة دولية يومياً من أول أيام العمر، و600 وحدة من 11 إلى 14 سنة — مرة يومياً مع وجبة فيها دسم.',
      w: ['سقف المكملات 4000 وحدة يومياً للأطفال (BNF) — لا تتجاوزه', 'لا تُستعمل كبسولة 50,000 وحدة كجرعة يومية للأطفال', 'عدد القطرات يختلف بين الشركات: لا بد من معرفة تركيز هذا المنتج بالتحديد', 'جرعات العلاج (نقص/لين العظام) غير هذا الرقم وتكون بوصفة'],
      r: ['BNF for Children', 'NHS', 'AAP'], s: 'BNFC: 1 month–11 years 400–600 units daily؛ NHS: من الولادة 300–400 وحدة' },
    vitamin_c: { k: 'band', minM: 1, bands: [[4, 125, 2], [12, 250, 2], [14, 500, 2]],
      n: 'العلاج: 125–250 ملغ يومياً مقسّمة على مرة إلى مرتين تحت 4 سنوات، و250–500 ملغ يومياً من 4 إلى 11 سنة.',
      w: ['لا تتجاوز 1 غرام يومياً — خطر بول الأوكسالات'],
      r: ['BNF for Children', 'MSF'], s: 'BNFC: 1 month–3 years 125–250 mg daily in 1–2 divided doses؛ 4–11 years 250–500 mg daily' },
    folic_acid: { k: 'wt', g: 0.5, t: 1, cap: 5, minM: 1,
      n: 'فقر الدم الضخم الأرومي: 500 ميكروغرام/كغم مرة يومياً (بسقف 5 ملغ) لمدة حتى 4 أشهر.',
      w: ['يستبعد نقص B12 قبل الجرعات العالية', 'شراب 2.5 ملغ/5 مل لا يعطي جرعات الرضّع بدقة'],
      r: ['BNF for Children', 'BNF'], s: 'BNFC: 1–11 months initially 500 micrograms/kg once daily (max. per dose 5 mg)' },
    cyproheptadine: { k: 'band', minM: 24, bands: [[6, 2, 3], [14, 4, 3]], day: 16,
      n: '2 ملغ للجرعة من 2 إلى 6 سنوات، و4 ملغ من 7 إلى 14 سنة، مرتين إلى ثلاث مرات يومياً.',
      w: ['ممنوع تحت السنتين (FDA): لم يثبت الأمان تحت هذا العمر', 'السقف 12 ملغ يومياً 2–6 سنوات و16 ملغ يومياً 7–14 سنة', 'تحفيز الشهية استعمال غير مرخّص — والنعاس والتأثر المضاد للكولين شائع'],
      r: ['DailyMed cyproheptadine', 'MIMS'], s: 'FDA: 2–6 years 2 mg مرتين إلى ثلاث مرات يومياً ولا تتجاوز 12 mg/يوم؛ 7–14 years 4 mg ولا تتجاوز 16 mg/يوم' },
    bilastine: { k: 'fx', f: 10, t: 1, minM: 72, minKg: 20,
      n: '10 ملغ مرة يومياً من 6 إلى 11 سنوات (بوزن 20 كغم فأكثر)، و20 ملغ من 12 سنة.',
      w: ['SmPC: لا يُستعمل تحت 6 سنوات وتحت 20 كغم', 'يؤخذ قبل الأكل بساعة أو بعده بساعتين (الأكل والعصير ينقصان الامتصاص 30٪)'],
      r: ['eMC bilastine SmPC'], s: 'SmPC: children 6–11 years with body weight of at least 20 kg — bilastine 10 mg orodispersible / 2.5 mg/mL oral solution' },
    ebastine: { k: 'band', minM: 24, bands: [[5, 2.5, 1], [12, 5, 1], [14, 10, 1]],
      n: 'المحلول 5 ملغ/5 مل: 2.5 ملغ مرة يومياً من 2 إلى 5 سنوات، و5 ملغ من 6 إلى 12 سنة.',
      w: ['النشرة تسمح بمضاعفة الجرعة في الحالات الشديدة (5 مل / 10 مل)'],
      r: ['Kenya PPB SmPC'], s: 'SmPC: children 2–5 years 2.5 mL once daily؛ 6–12 years 5 mL once daily' },
    cetirizine: { k: 'band', minM: 24, bands: [[5, 2.5, 2], [11, 5, 2], [14, 10, 1]],
      n: '2.5 ملغ مرتين يومياً من 2 إلى 5 سنوات، و5 ملغ مرتين من 6 إلى 11 سنة، و10 ملغ مرة واحدة من 12 سنة.',
      w: ['تحت السنتين بوصفة طبيب فقط', 'نعاس خفيف عند بعض الأطفال'],
      r: ['BNF for Children'], s: 'BNFC: 2–5 years 2.5 mg twice daily؛ 6–11 years 5 mg twice daily؛ 12+ 10 mg daily' },
    levocetirizine: { k: 'band', minM: 6, bands: [[5, 1.25, 1], [11, 2.5, 1], [14, 5, 1]],
      n: '1.25 ملغ (1.25 مل من محلول 5 ملغ/5 مل) مساءً من 6 أشهر إلى 5 سنوات، و2.5 ملغ 6–11 سنة، و5 ملغ من 12 سنة.',
      w: ['بعض النشرات الأمريكية تعطي 2–5 سنوات مرتين يومياً — تحقق من نشرة عبوتك قبل الصرف', 'نعاس'],
      r: ['Mayo Clinic/DailyMed label', 'TMDA SmPC'], s: 'Label: children 6 months–5 years 1.25 mg or 2.5 mL once daily in the evening؛ 6–11 years 2.5 mg once daily' },
    loratadine: { k: 'band', minM: 24, bands: [[5, 5, 1], [14, 10, 1]],
      n: 'الشراب 5 ملغ/5 مل: 5 ملغ (5 مل) مرة يومياً من 2 إلى 5 سنوات، و10 ملغ (10 مل) من 6 سنوات.',
      w: ['NVS/CDC: لا يُستعمل للحساسية تحت السنتين', 'يفضّل على الريق؛ الطعام يزيد امتصاصه قليلاً'],
      r: ['Children\'s Colorado dose table', 'Kaiser pediatric OTC guide'], s: '2–5 years 5 mg once daily؛ ≥6 years 10 mg once daily' },
    desloratadine: { k: 'band', minM: 12, bands: [[5, 1.25, 1], [11, 2.5, 1], [14, 5, 1]],
      n: 'الشراب 2.5 ملغ/5 مل: 1.25 ملغ (2.5 مل) من سنة إلى 5 سنوات، و2.5 ملغ (5 مل) 6–11 سنة، و5 ملغ (10 مل) من 12 سنة.',
      w: ['الاتحاد الأوروبي: مرخّص فوق سنة واحدة فقط', 'بعض المنتجات الأمريكية تغطي 6 أشهر — لا تقارن بينهما'],
      r: ['HPRA SmPC', 'Mayo Clinic'], s: 'SmPC: 1–5 years 1.25 mg once daily؛ 6–11 years 2.5 mg once daily' },
    fexofenadine: { k: 'band', minM: 6, bands: [[2, 15, 2], [11, 30, 2], [14, 60, 2]],
      n: 'العلق 30 ملغ/5 مل: 15 ملغ مرتين يومياً من 6 أشهر إلى سنتين، و30 ملغ مرتين 2–11 سنة، و60 ملغ مرتين من 12 سنة.',
      w: ['العصير (تفاح/برتقال/غريب فروت) ينقص الامتصاص — لا تعطه معه', 'يفصله عن مضاد الحموضة المحتوي ألومنيوم/ماغنسيوم بساعتين'],
      r: ['Texas HHS DUR (FDA label)', 'PMC review'], s: '6 months–2 years 15 mg twice daily؛ 2–11 years 30 mg twice daily؛ 12–17 years 60 mg twice daily' },
    chlorpheniramine: { k: 'band', minM: 12, bands: [[6, 1, 4], [12, 2, 4], [14, 4, 4]],
      n: '1 ملغ كل 4–6 ساعات (بحد أقصى 4 جرعات يومياً) من سنة إلى 6 سنوات، ثم 2 ملغ للجرعة.',
      w: ['جيل أول: نعاس وجفاف فم، وخطر تثبيط التنفس في الجرعة الزائدة', 'لا يُستعمل للسعال في الصغار دون وصفة'],
      r: ['NHS Piriton PIL', 'BNF'], s: 'Piriton: 1–6 years 1 mg كل 4–6 ساعات وأقصى 4 جرعات؛ 6–12 years 2 mg' },
    diphenhydramine: { k: 'band', minM: 72, bands: [[12, 25, 4], [14, 25, 4]], day: 150,
      n: 'الشراب 12.5 ملغ/5 مل: 25 ملغ (10 مل) كل 4–6 ساعات من 6 إلى 12 سنة، بسقف 150 ملغ يومياً.',
      w: ['OTC: تحت 6 سنوات لا يُستعمل للسعال/البرد، وفئات 2–6 سنوات غير موثقة من نشرة سائلة معتمدة', 'مضاد كولين قوي: جفاف، احتباس بول، تشوش، وتثبيط تنفسي في الجرعة الزائدة'],
      r: ['DailyMed', 'Malaysian formulary', 'EFDA SmPC'], s: 'Children 6–12 years 25–50 mg كل 6–8 ساعات (أقصى 150 mg/يوم)؛ لا أكثر من 6 جرعات في 24 ساعة' },
    hydroxyzine: { k: 'day', g: 2, t: 4, cap: 25, day: 100, minM: 12,
      n: 'الحكة والشرى: حتى 2 ملغ/كغم يومياً مقسّمة على 3–4 مرات.',
      w: ['نعاس شديد — لا يجمع مع مهدئات أخرى', 'تطاول QT في الجرعات العالية'],
      r: ['BNF for Children', 'Medscape'], s: 'Medscape: لا تزيد على 2 mg/kg/day مقسّمة' },
    promethazine: { k: 'no', n: 'ممنوع تحت 6 سنوات — لا تُحسب له جرعة.',
      w: ['EMA/MHRA: البروميثازين ممنوع تحت 6 سنوات لخطر تثبيط التنفس القاتل في الصغار', 'لا يجمع مع مهدئات أو موسّعات الشعب دون وصفة'],
      r: ['EMA', 'BNF for Children'], s: 'Promethazine is contraindicated in children under 6 years' },
    ketotifen: { k: 'band', minM: 6, bands: [[3, 1, 2], [14, 2, 2]],
      n: 'الوقاية من الربو التحسسي: 1 ملغ مرتين يومياً من 6 أشهر إلى 3 سنوات، و2 ملغ مرتين فوق 3 سنوات.',
      w: ['نعاس وزيادة وزن', 'لا يُستعمل لإسبات نوبة حادة'],
      r: ['BNF for Children', 'Zaditen SmPC'], s: 'BNFC: 6 months–3 years 1 mg twice daily؛ over 3 years 2 mg twice daily' },
    bromhexine: { k: 'band', minM: 24, bands: [[5, 4, 2], [12, 8, 3], [14, 8, 3]], day: 24,
      n: 'الشراب 4 ملغ/5 مل: 4 ملغ مرتين يومياً من 2 إلى 5 سنوات (5 مل مرتين)، و8 ملغ ثلاث مرات فوق 6 سنوات.',
      w: ['EMA PRAC: لا يُستعمل مقشعاً تحت سنتين', 'MedSafe/MHRA/TGA: مستحضرات السعال والبرد المحتوية برومهكسين تُعطى فقط من 6 سنوات فأكثر — تحت 6 سنوات بوصفة طبيب', 'السقف اليومي 24 ملغ في 6–11 سنة (MIMS)؛ فئات أعمار القطرات 4 ملغ/مل غير موثقة — لا تصرف قطرات برومهكسين لطفل دون التأكد من النشرة'],
      r: ['HPRA SPC', 'EMA PRAC Art.31', 'MedSafe NZ', 'MIMS'], s: 'HPRA SPC: Children 2 to ≤5 years recommended total daily dose 5 ml (4 mg) twice daily؛ MedSafe: only in children six years and over for cough/cold' },
    ambroxol: { k: 'band', minM: 24, bands: [[11, 15, 3], [14, 30, 3]], day: 90,
      n: 'الشراب 15 ملغ/5 مل: 15 ملغ (5 مل) مرتين إلى ثلاث مرات يومياً فوق السنتين؛ وصيغة 30 ملغ/5 مل لمن هم 12 سنة فأكثر.',
      w: ['EMA PRAC: أُزيل استعماله مقشعاً تحت السنتين — وتحت السنتين يكون بقرار طبي متخصص فقط', 'قطرات 7.5 ملغ/مل: فئات الأعمار غير موثقة عن مصدر نظامي — لا تُصرف دون نشرة العبوة', 'لا يجمع مع أدوية السعال المثبطة'],
      r: ['MT Medicines Authority SmPC', 'EMA PRAC Art.31', 'Dafrapharma SmPC'], s: 'SmPC: children over two years 5 ml of 15 mg/5 ml syrup 2 or 3 times a day؛ under 2 years only on specialised medical advice' },
    acetylcysteine: { k: 'band', minM: 0, bands: [[2, 100, 2], [4, 100, 2], [7, 100, 3], [14, 200, 3]], day: 600,
      n: 'محلّل المخاط حسب العمر: تحت سنتين 200 ملغ يومياً مقسّمة على مرتين، ومن 2 إلى 4 سنوات 200 ملغ يومياً، وفوق 4 سنوات 300 ملغ يومياً، ومن 6–7 سنوات 200 ملغ ثلاث مرات.',
      w: ['تحت السنتين: بوصفة طبيب فقط', 'لا يُطبع للمادة رقم ملغ/كغم — المراجع النظامية تعطيه بالفئات العمرية فقط', 'لا يجمع مع أدوية السعال المثبطة في نفس الوصفة', 'يفصله عن المضاد الحيوي بساعتين'],
      r: ['EFDA SmPC', 'PMC review', 'Vinmec'], s: 'SmPC: under 2 years 200 mg/day divided into two؛ 2–4 years 200 mg/day؛ over 4 years 300 mg/day؛ maximum 600 mg/day' },
    carbocisteine: { k: 'band', minM: 24, bands: [[5, 125, 3], [12, 250, 3], [14, 250, 3]], day: 750,
      n: 'الشراب 250 ملغ/5 مل: 125 ملغ (2.5 مل) ثلاث مرات من 2 إلى 5 سنوات، و250 ملغ (5 مل) ثلاث مرات من 6 إلى 12 سنة.',
      w: ['ممنوع تحت السنتين (SmPC: contraindicated in children aged less than 2)', 'يتجنب في القرحة الهضمية', 'لا يجمع مع أدوية السعال المثبطة، والمدة لا تتجاوز 8–10 أيام دون مراجعة'],
      r: ['HPRA SPC', 'FDA Ghana SmPC'], s: 'SmPC: 2–5 years 2.5 ml (125 mg) three times daily؛ 6–12 years 5 ml (250 mg) two to three times daily' },
    guaifenesin: { k: 'band', minM: 24, bands: [[6, 100, 4], [12, 200, 4], [14, 400, 4]], day: 1200,
      n: 'الشراب 100 ملغ/5 مل: 50–100 ملغ كل 4 ساعات من 2 إلى 6 سنوات، و100–200 ملغ 6–12 سنة، و200–400 ملغ من 12 سنة.',
      w: ['لا تزيد على 6 جرعات في 24 ساعة (DailyMed)', 'يلزم شرب ماء كافٍ', 'تحت السنتين: لا يُستعمل دون وصفة'],
      r: ['DailyMed'], s: 'Label: children 2 to under 6 years 50–100 mg كل 4 ساعات؛ 6 to under 12 years 100–200 mg؛ do not take more than 6 doses in 24 hours' },
    butamirate: { k: 'band', minM: 36, bands: [[6, 7.5, 3], [12, 15, 3], [14, 22.5, 3]], day: 45,
      n: 'شراب 7.5 ملغ/5 مل: 7.5 ملغ (5 مل) ثلاث مرات يومياً من 3 إلى 6 سنوات، و15 ملغ من 6 إلى 12 سنة، و22.5 ملغ فوق 12 سنة.',
      w: ['السقف 22.5 ملغ يومياً (3–6 سنوات) ثم 45 ملغ (6–12 سنة)', 'قطرات سينيكود: أقل عمر شهران، وفئات الأعمار للقطرات غير موثقة — وبعض الأسواق تركيزها 5 ملغ/مل بدل 7.5: اقرأ العبوة', 'لا يجمع مع أدوية سعال محتوية كودايين أو ديكستروميتورفان'],
      r: ['Novartis Sinecod PI (MIMS)', 'UAE Novartis leaflet'], s: 'PI: Children 3–6 years one teaspoonful (5 ml) three times daily, maximum daily dose 15 ml (22.5 mg)؛ 6–12 years 10 ml three times daily' },
    dextromethorphan: { k: 'band', minM: 72, bands: [[11, 15, 4], [14, 15, 4]], day: 60, cap: 15,
      n: 'الشراب 15 ملغ/5 مل: 15 ملغ (5 مل) كل 6–8 ساعات عند اللزوم من 6 إلى 11 سنة، وبحد أقصى 4 جرعات (60 ملغ) يومياً.',
      w: ['MHRA: مستحضرات السعال والبرد المحتوية ديكستروميتورفان لا تُستخدم تحت 6 سنوات', 'المدة لا تتجاوز 7 أيام دون مراجعة', 'يمنع مع مثبطات MAO، وخطر متلازمة السيروتونين مع أدوية نفسية'],
      r: ['MHRA drug safety update', 'TGA OTC monograph', 'DailyMed'], s: 'TGA: children 6–11 years 5 mL (15 mg) every 6–8 hours, max 4 doses (60 mg) per day؛ MHRA: no longer used in children under 6 years' },
    salbutamol: { k: 'wt', g: 0.1, t: 3, cap: 2, day: 24, minM: 24,
      n: 'الشراب 2 ملغ/5 مل: 0.1 ملغ/كغم للجرعة من 2 إلى 5 سنوات (بسقف 2 ملغ للجرعة)، و2 ملغ ثلاث إلى أربع مرات يومياً فوق 6 سنوات.',
      w: ['رعشة وتسارع نبض هي أكثر الأعراض شيوعاً — لا ترفع الجرعة بسببها', 'السقف 24 ملغ يومياً 6–14 سنة و32 ملغ فوق 14 سنة', 'لا يُستعمل بديلاً عن البخاخ في النوبة الحادة'],
      r: ['DailyMed albuterol oral solution'], s: 'Label: 2–5 years 0.1 mg/kg لا تتجاوز 2 mg (5 ml) ثلاث مرات يومياً؛ 6–14 years 2 mg ثلاث إلى أربع مرات ولا تتجاوز 24 mg/day؛ safety below 2 years not established' },
    prednisolone: { k: 'wt', g: 2, t: 1, cap: 40, minM: 0,
      n: 'الستيرويد الفموي: 1–2 ملغ/كغم مرة واحدة يومياً صباحاً (بسقف 40 ملغ) ولمدة قصيرة.',
      w: ['لا يوقف فجأة بعد أكثر من 5 أيام — يُخفَّض بالتدريج', 'يُعطى بعد الأكل', 'تكرار الكورسات يضر النمو والعظام — بوصفة فقط'],
      r: ['BNF for Children', 'NICE'], s: 'BNFC: 1–2 mg/kg once daily (max 40 mg)' },
    dexamethasone: { k: 'wt', g: 0.6, t: 1, cap: 16, minM: 1,
      n: 'الخناق (كرون): جرعة واحدة 0.6 ملغ/كغم (بسقف 16 ملغ)؛ وباقي الاستعمالات 0.15–0.6 ملغ/كغم بوصفة.',
      w: ['جرعة واحدة لا تعاد إلا بأمر الطبيب', 'يُعطى صباحاً لأنه يسبب الأرق'],
      r: ['BNF for Children', 'NICE'], s: '0.15–0.6 mg/kg، وأقصى 16 mg' },
    montelukast: { k: 'band', minM: 6, bands: [[5, 4, 1], [14, 5, 1]],
      n: '4 ملغ مساءً يومياً من 6 أشهر إلى 5 سنوات (كيس أو معيار 4 ملغ)، و5 ملغ من 6 إلى 14 سنة.',
      w: ['FDA (2020): تحذير في العنوان — أعراض عصبية-نفسية (تغيّر المزاج، كوابيس، أفكار انتحارية)؛ أوقفه وراجع الطبيب فور ظهورها', 'ليس علاجاً للنوبة الحادة'],
      r: ['NHS', 'HPRA SmPC', 'DailyMed', 'FDA boxed warning'], s: 'NHS: children 6 months–5 years 4 mg once a day؛ 6–14 years 5 mg؛ ≥15 years 10 mg' },
    amoxicillin: { k: 'day', g: 25, t: 3, cap: 875, minM: 1,
      n: '25 ملغ/كغم يومياً مقسّمة على 3 جرعات للالتهابات المعتادة.',
      w: ['التهاب الأذن الوسطى والجيوب: 40–45 ملغ/كغم يومياً مقسّمة على مرتين بصيغة مركّزة', 'يمنع مع حساسية البنسلين — أوقفه عند أي طفح أو تورم', 'الإسهال شائع؛ لا يُستعمل لالتهاب الحلق دون تأكيد عقدي'],
      r: ['Medscape', 'BNF for Children', 'DailyMed'], s: 'Medscape: 20–45 mg/kg/day مقسّمة؛ الالتهاب الحاد للأذن 40–45 mg/kg/day على مرتين' },
    cefalexin: { k: 'day', g: 50, t: 4, cap: 1000, day: 4000, minM: 12,
      n: '25–50 ملغ/كغم يومياً مقسّمة على جرعات متساوية كل 6 ساعات (نستخدم 50 كحد الأعلى)، وقد ترفع الوصفة إلى 100 ملغ/كغم في العدوى الشديدة.',
      w: ['تحت السنة: BNFC يسمح به لكن النشرة المقتبسة ذكرت سنة — راجع نشرة العبوة', 'حساسية السيفالوسبورين قد تتقاطع مع البنسلين', 'لا تُعطِ مع مضاد حيوي آخر دون وصفة'],
      r: ['DailyMed cefalexin label', 'BNF for Children'], s: 'Label: 25 to 50 mg/kg given in equally divided doses؛ in severe infections 50 to 100 mg/kg may be administered' },
    cefadroxil: { k: 'day', g: 30, t: 2, cap: 1000, day: 2000, minM: 1,
      n: '30 ملغ/كغم يومياً مقسّمة على مرتين.',
      w: ['حساسية السيفالوسبورين قد تتقاطع مع البنسلين'],
      r: ['Medscape', 'BNF for Children'], s: '30 mg/kg/day divided q12h' },
    cefuroxime_axetil: { k: 'day', g: 30, t: 2, cap: 500, day: 1000, minM: 3,
      n: '30 ملغ/كغم يومياً مقسّمة على مرتين، بعد الأكل لتحسين الامتصاص.',
      w: ['لا يمضغ ولا يسحق — الأغلفة حساسة والطعم مرير؛ اطلب المعلّق المحضر', 'السقف 1000 ملغ يومياً'],
      r: ['Medscape', 'Zinnat SmPC'], s: '30 mg/kg/day divided مرتين يومياً، وأقصى 1000 mg/day' },
    cefixime: { k: 'day', g: 8, t: 1, cap: 400, day: 400, minM: 6,
      n: '8 ملغ/كغم يومياً مرة واحدة (أو مقسّمة على مرتين)، ولمدة 5–10 أيام حسب العدوى.',
      w: ['الإسهال أكثر آثاره شيوعاً', 'لا يعالج التهاب الحلق العقدي بديلاً عن البنسلين'],
      r: ['Medscape', 'DailyMed'], s: '8 mg/kg/day مرة واحدة أو مقسّمة' },
    cefpodoxime: { k: 'day', g: 10, t: 2, cap: 200, day: 400, minM: 2,
      n: '10 ملغ/كغم يومياً مقسّمة على مرتين، مع الطعام.',
      w: ['المعلّق يفسد بعد 14 يوماً في الثلاجة'],
      r: ['Medscape', 'DailyMed'], s: '10 mg/kg/day divided q12h' },
    azithromycin: { k: 'wt', g: 10, t: 1, cap: 500, minM: 6,
      n: '10 ملغ/كغم مرة يومياً لمدة 3 أيام.',
      w: ['بروتوكول آخر: 10 mg/kg في اليوم الأول ثم 5 mg/kg أيام 2–5', 'التهاب الأذن الوسطى: جرعة واحدة 30 ملغ/كغم في بعض المراجع', 'تطاول QT — يحذر مع الأدوية المطاولَة QT', 'يفصله عن مضاد الحموضة بساعتين'],
      r: ['Medscape', 'DailyMed Zithromax'], s: '10 mg/kg يومياً لثلاثة أيام؛ أو 10 ثم 5 mg/kg؛ AOM: 30 mg/kg جرعة واحدة' },
    clarithromycin: { k: 'wt', g: 7.5, t: 2, cap: 250, day: 500, minM: 6,
      n: '7.5 ملغ/كغم كل 12 ساعة (أي 15 ملغ/كغم يومياً)، بسقف 500 ملغ يومياً.',
      w: ['تداخلات كثيرة عبر CYP3A4 — يمنع مع الإرجوتامين', 'طعم مرار وألم بطن'],
      r: ['Medscape', 'BNF for Children', 'DailyMed'], s: '7.5 mg/kg كل 12 ساعة، وأقصى 500 mg/day' },
    trimethoprim: { k: 'day', g: 8, t: 2, cap: 200, day: 400, minM: 2,
      n: 'التهاب البول: 8 ملغ/كغم يومياً مقسّمة على مرتين.',
      w: ['ممنوع تحت شهرين', 'يلزم شرب سوائل كافية، ويحذر في ضعف الكلى وقلة البول'],
      r: ['Medscape', 'BNF for Children', 'DailyMed'], s: 'Medscape trimethoprim (UTI): 8 mg/kg/day مقسّمة على مرتين' },
    nitrofurantoin: { k: 'day', g: 6, t: 4, cap: 100, day: 400, minM: 1,
      n: 'التهاب البول السفلي: 5–7 ملغ/كغم يومياً مقسّمة على 4 مرات.',
      w: ['ممنوع تحت شهر واحد وفي ضعف الكلى', 'لا يُستعمل لالتهاب الكلى (اختراق نسيجي ضعيف)', 'المعلّق يُحفظ مبرداً ويهزز قبل الصرف'],
      r: ['Medscape', 'BNF for Children'], s: '5–7 mg/kg/day in 4 divided doses' },
    ciprofloxacin: { k: 'wt', g: 10, t: 2, cap: 750, minM: 12,
      n: '10–20 ملغ/كغم لكل جرعة كل 12 ساعة (سقف 750 ملغ للجرعة) — لأخصائي فقط.',
      w: ['ليس خطاً أولاً: خطر غضاريف المفصل', 'يمنع مع الحليب والكالسيوم والحديد والزنك في نفس الوقت (ينقص الامتصاص)', 'يحذر مع الستيرويدات بسبب وتر أخيل'],
      r: ['Medscape', 'BNF for Children'], s: '10–20 mg/kg كل 12 ساعة، وأقصى 750 mg لكل جرعة' },
    doxycycline: { k: 'wt', g: 2.2, t: 2, cap: 100, day: 200, minM: 72,
      n: '2.2 ملغ/كغم كل 12 ساعة (سقف 100 ملغ للجرعة) ولمدة قصيرة.',
      w: ['يُستعمل بحذر تحت 8 سنوات (تصبغ الأسنان) — الكورات القصيرة حتى 21 يوماً مقبولة في المراجع الحديثة', 'يبتلع واقفاً مع ماء كافٍ — خطر تقرح المريء', 'يمنع مع الحليب/الكالسيوم/الحديد/مضاد الحموضة، ويسبب تحسساً ضوئياً'],
      r: ['Medscape', 'AAP', 'DailyMed'], s: '2.2 mg/kg كل 12 ساعة، وأقصى 100 mg لكل جرعة' },
    metronidazole: { k: 'day', g: 30, t: 3, cap: 500, day: 1500, minM: 1,
      n: 'الأميبا واللاهوائيات: 30–35 ملغ/كغم يومياً مقسّمة على 3 جرعات (البروتوكول المعتاد 7.5 ملغ/كغم كل 8 ساعات).',
      w: ['الجرعة العالية 35–50 ملغ/كغم يومياً تكون للعدوى الشديدة وبوصفة اختصاصي فقط', 'طعم معدني وغثيان — يُعطى بعد الأكل', 'يمنع مع الكحول (تفاعل ديسفيرام)'],
      r: ['MSF', 'BNF for Children', 'Medscape'], s: 'MSF: 7.5 mg/kg كل 8 ساعات؛ Medscape: 30–35 mg/kg/day in 3 divided doses' },
    oseltamivir: { k: 'wb', minM: 12, wbands: [[15, 30, 2], [23, 45, 2], [40, 60, 2], [200, 75, 2]],
      n: 'العلاج مرتين يومياً لمدة 5 أيام حسب فئة الوزن: حتى 15 كغم 30 ملغ (2.5 مل)، ثم 45 (3.75 مل)، ثم 60 (5 مل)، ثم 75 ملغ (6.25 مل).',
      w: ['تحت سنة واحدة: 3 ملغ/كغم لكل جرعة مرتين يومياً بوصفة طبيب (النشرة الأمريكية ترخّص العلاج من عمر سنة)', 'الوقاية: نفس الفئات مرة واحدة يومياً لمدة 7–10 أيام', 'يبدأ خلال 48 ساعة من ظهور الأعراض', 'المعلّق المحضر يفسد بعد 17 يوماً مبرداً و5 أيام بحرارة الغرفة'],
      r: ['CDC antiviral table', 'FDA Tamiflu label', 'RCH'], s: 'CDC/label: if younger than 1 year 3 mg/kg/dose twice daily؛ 15 kg or less 30 mg twice daily؛ 15.1–23 kg 45 mg؛ 23.1–40 kg 60 mg؛ over 40 kg 75 mg' },
    acyclovir: { k: 'wt', g: 20, t: 4, cap: 800, day: 3200, minM: 0,
      n: 'القوبل الفموي: 20 ملغ/كغم أربع مرات يومياً (كل 4 ساعات في اليقظة) لمدة 5 أيام.',
      w: ['يلزم إدرار بول جيد — خطر ترسب الأنبوبي الكلوي', 'التهاب الدماغ الهربسي يعالج وريدياً في المستشفى وليس بهذه الجرعة'],
      r: ['Medscape', 'BNF for Children', 'Zovirax label'], s: '20 mg/kg أربع مرات يومياً لمدة 5 أيام' },
    fluconazole: { k: 'day', g: 3, t: 1, cap: 200, day: 200, minM: 1,
      n: 'فطار الفم (القلاع): 3 ملغ/كغم يومياً مرة واحدة (3–6 ملغ/كغم في MSF، بسقف 200 ملغ).',
      w: ['الالتهابات الجهازية والمريئية: 6–12 ملغ/كغم يومياً بأخصائي (سقف 400–600 ملغ)', 'تطاول QT وتداخلات CYP — يحذر مع الوارفارين والفينيتين', 'تحقق من تركيز المحلول على العبوة (10 ملغ/مل أو 50 ملغ/5 مل)'],
      r: ['MSF', 'BNF for Children', 'Pfizer label', 'PCH monograph'], s: 'MSF: child 1 month and over 3 to 6 mg/kg (max. 200 mg) once daily؛ label: systemic candidiasis 6–12 mg/kg once daily' },
    albendazole: { k: 'band', minM: 12, bands: [[2, 200, 1], [14, 400, 1]],
      n: 'جرعة واحدة: 200 ملغ تحت سنتين و400 ملغ فوقها — وتعاد بعد أسبوعين في الديدان الدبوسية.',
      w: ['وزن أقل من 10 كغم: 200 ملغ مهما كان العمر', 'مع طعام دسم لتحسين الامتصاص في الديدان النسيجية'],
      r: ['WHO', 'BNF for Children', 'Medscape'], s: '400 mg جرعة واحدة؛ 200 mg تحت السنتين أو تحت 10 كغم' },
    mebendazole: { k: 'fx', f: 100, t: 2, cap: 500, day: 500, minM: 12,
      n: '100 ملغ مرتين يومياً لمدة 3 أيام (أو 500 ملغ جرعة واحدة حسب النشرة).',
      w: ['تحت السنتين بوصفة طبيب', 'الديدان الدبوسية: تعالج العائلة كلها وتعاد الجرعة بعد أسبوعين'],
      r: ['BNF for Children', 'Vermox label', 'Medscape'], s: '100 mg مرتين يومياً لثلاثة أيام (أو 500 mg جرعة واحدة)' },
    pyrantel: { k: 'wt', g: 10, t: 1, cap: 1000, minM: 6,
      n: '10 ملغ/كغم (بسقف 1 غرام) جرعة واحدة — وتعاد بعد أسبوعين في الديدان الدبوسية.',
      w: ['الجرعة تُحسب على الباز: تحقق من العبوة أيهما مكتوب (باز أم باموات) فالأرقام تختلف', 'لا يحتاج مليناً'],
      r: ['BNF for Children', 'Medscape'], s: '10–11 mg/kg (base) جرعة واحدة، وأقصى 1 g' },
    nystatin: { k: 'band', minM: 0, unit: 'iu', bands: [[2, 200000, 4], [14, 400000, 4]],
      n: 'فطار الفم (القلاع): المعلّق 100,000 وحدة/مل — الرضّع 200,000 وحدة (2 مل) أربع مرات يومياً، والأطفال 400,000 وحدة أربع مرات يومياً.',
      w: ['النسخة البريطانية (NHS/HPRA) تبدأ بـ 1 مل (100,000 وحدة) أربع مرات يومياً، وتصل إلى 6 مل فوق السنتين — صحّح حسب بلد المنتج', 'يُمسح الفم به ويُبتلع نصف الكمية يميناً ونصفها يساراً', 'لا يُمتص فلا يعالج عدوى جهازية'],
      r: ['DailyMed Mycostatin', 'NHS', 'HPRA PIL'], s: 'Label: for infants 2 mL (200,000 units) four times daily؛ NHS: 1 mL four times a day؛ children over 2 years 1–6 mL four times daily' },
    vitamin_b: { k: 'band', minM: 1, bands: [[1, 25, 1], [11, 25, 2], [14, 25, 2]],
      n: 'مكمل فيتامين B (نشرة Vigranon B وموسوعة BNFC مرتبطة بهذا المنتج): 5 مل مرة يومياً تحت السنة، و5 مل مرتين من سنة إلى 11 سنة.',
      w: ['الأرقام خاصة بعلامة Vigranon B — لا تُطبّق على أي شراب B مركّب آخر', 'انتبه لمجموع فيتامين A/D إذا كان معه متعدد الفيتامينات'],
      r: ['BNF for Children', 'eMC Vigranon-B PIL'], s: 'BNFC: 1–11 months 5 mL once daily (Vigranon B syrup)؛ 1–11 years 5 mL twice daily' },
    multivitamin: { k: 'no', minM: 0,
      n: 'متعدد الفيتامينات لا يُحسب بالملغ: تركيبة كل علامة مختلفة والجرعة حجمية بالعمر — BNFC: 0.3 مل يومياً للمولود والرضيع حتى 11 شهراً، و0.6 مل من سنة إلى 17 سنة. طبّق نشرة هذا المنتج بالذات.',
      w: ['لا يجمع مع قطرة فيتامين A أو D منفصلة دون إشراف طبي', 'استعمل القطّارة المرفقة لا الملعقة المنزلية', 'الأرقام أعلاه لعلامة Dalivit/متعدد الفيتامينات القياسي — غيّرها حسب المنتج'],
      r: ['BNF for Children (Dalivit)', 'EFDA multivitamin leaflet'], s: 'BNFC: preterm 0.6 mL daily؛ neonate 0.3 mL؛ 1–11 months 0.3 mL؛ 1–17 years 0.6 mL' }
  };
  /* تحويل الموسوعة إلى نفس شكل السجل المخزّن — متوافق مع القواعد القديمة في IndexedDB وفايربيس */
  function libToData(e) {
    const d = { unit: e.unit || 'mg', minMonths: +e.minM || 0, minKg: +e.minKg || 0, note: e.n || '', safety: A(e.w), refs: A(e.r), src: e.s || '' };
    if (e.k === 'no') return Object.assign(d, { mode: 'no', noText: e.n || '', note: '' });
    if (e.k === 'wt') return Object.assign(d, { mode: 'wt', mgPerKg: e.g, timesPerDay: e.t, maxDoseMg: e.cap || 0, maxDailyMg: e.day || 0 });
    if (e.k === 'day') return Object.assign(d, { mode: 'day', mgPerKg: e.g, timesPerDay: e.t, maxDoseMg: e.cap || 0, maxDailyMg: e.day || 0 });
    if (e.k === 'fx') return Object.assign(d, { mode: 'fx', f: e.f, timesPerDay: e.t, maxDoseMg: e.cap || 0, maxDailyMg: e.day || 0 });
    if (e.k === 'wb') return Object.assign(d, { mode: 'wb', wbands: A(e.wbands).map(b => ({ toKg: b[0], doseMg: b[1], timesPerDay: b[2] })), timesPerDay: 2, maxDoseMg: e.cap || 0, maxDailyMg: e.day || 0 });
    return Object.assign(d, { mode: 'band', bands: A(e.bands).map(b => ({ toYears: b[0], doseMg: b[1], timesPerDay: b[2] })), timesPerDay: 1, maxDoseMg: e.cap || 0, maxDailyMg: e.day || 0 });
  }
  /* قاعدة محلية للمادة المفردة أو للمركّب: المركّب يتبع المكوّن المحدّد للجرعة */
  function localRule(key, combo, printed) {
    const e = LIB[key];
    if (e) return { key, data: libToData(e), prov: 'local', createdAt: 0, v: 1 };
    if (!combo || !LIB[combo.drv]) return null;
    const d = libToData(LIB[combo.drv]);
    if (combo.es && combo.gES) {
      const isES = combo.es.indexOf(printed) >= 0;
      d.mode = 'day'; d.mgPerKg = isES ? combo.gES : combo.gLo; d.timesPerDay = isES ? combo.tES : combo.tLo;
      const esL = A(combo.es).join('/');
      const regL = Object.keys(combo.merge || {}).map(Number).filter(x => combo.es.indexOf(x) < 0).sort((a, b) => a - b).join('/');
      d.note = (isES ? 'الصيغة المركّزة (أرقام ' + esL + '): ' : 'الصيغة المعتادة (أرقام ' + regL + '): ')
        + d.mgPerKg + ' ملغ/كغم يومياً مقسّمة على ' + d.timesPerDay + ' — الحساب على الأموكسيسيلين';
      if (!printed) d.safety = ['لم يُقرأ رقم التركيبة من العبوة: إن كانت 228/400/457/600/643 فهي الصيغة المركّزة وتُقسّم مرتين، وإن كانت 125/250 فهي المعتادة وتُقسّم ثلاث مرات — صحّح رقم العبوة أو التركيز قبل الصرف'].concat(A(d.safety));
    } else if (combo.g != null) { d.mode = 'day'; d.mgPerKg = combo.g; d.timesPerDay = combo.t; }
    if (combo.clavCap) d.clavCap = combo.clavCap;
    if (combo.note) d.note = d.note ? combo.note + ' — ' + d.note : combo.note;
    if (combo.src) d.src = combo.src;
    return { key, data: d, prov: 'local', createdAt: 0, v: 1 };
  }
  /* أوزان وسيطة للأطفال حسب العمر والجنس (المرجعية المتبعة في الممارسة العراقية) — تُستعمل فقط عندما لا يُدخل الصيدلي وزناً فعلياً */
  const AGE_M = [0, 3, 6, 9, 12, 18, 24, 36, 48, 60, 72, 84, 96, 108, 120, 132, 144, 156, 168];
  const WT_B = [3.3, 6.4, 7.9, 8.9, 9.6, 10.9, 12.2, 14.3, 16.3, 18.3, 20.5, 22.9, 25.6, 28.6, 31.9, 35.7, 40, 45, 50];
  const WT_G = [3.2, 5.8, 7.3, 8.2, 8.9, 10.2, 11.5, 13.9, 16.1, 18.2, 20.2, 22.4, 24.8, 27.5, 30.9, 34.9, 39.5, 44.5, 50];
  function estWeight(months, sex) {
    const t = sex === 'f' ? WT_G : WT_B;
    if (months <= 0) return t[0];
    const last = AGE_M.length - 1;
    if (months >= AGE_M[last]) return t[last];
    let i = 1;
    while (i < last && AGE_M[i] < months) i++;
    const m0 = AGE_M[i - 1], m1 = AGE_M[i], w0 = t[i - 1], w1 = t[i];
    return Math.round((w0 + (w1 - w0) * (months - m0) / (m1 - m0)) * 10) / 10;
  }

  function parseJson(text) {
    const t = String(text || '').replace(/```json|```/g, '').trim();
    const s = t.indexOf('{'), e = t.lastIndexOf('}');
    if (s < 0 || e < 0) return null;
    try { return JSON.parse(t.slice(s, e + 1)); } catch (_) { return null; }
  }

  function buildPrompt(p, ps) {
    const clean = v => S(v).replace(/["\r\n]+/g, ' ');
    const combo = ps.length > 1
      ? `This is a FIXED-DOSE COMBINATION of ${ps.length} active ingredients, in label order: ${ps.join(' + ')}.
Return the regimen of the DOSE-DRIVING ingredient (the one whose mg/kg or age-band dose controls the volume given), and state in "note" which ingredient drives it and the ceiling of the others.
If the product is a known co-formulation (e.g. amoxicillin/clavulanate, co-trimoxazole, bromhexine+salbutamol+guaifenesin) use the licensed co-formulation regimen for that exact ratio, not the single-ingredient one.`
      : `Single active ingredient: ${ps.join(' + ')}.`;
    return `You are a pediatric clinical pharmacist. Verify EVERY number against BNF for Children, Medscape pediatric dosing and the official FDA/DailyMed label only. Never guess and never round a mg/kg figure from memory.
${combo}

Drug (generic name): "${clean(p.scientificName)}"
Product context (concentration only, do not re-derive it): form "${clean(p.form)}", strength as printed "${clean(p.dose)}".

Return ONLY one JSON object in exactly this shape:
{"mode":"wt","mgPerKg":0,"timesPerDay":1,"maxDoseMg":0,"maxDailyMg":0,"minMonths":0,"minKg":0,"unit":"mg","bands":[{"toYears":0,"doseMg":0,"timesPerDay":1}],"wbands":[{"toKg":0,"doseMg":0,"timesPerDay":1}],"f":0,"note":"","safety":[""],"refs":[""]}

Rules:
- mode "wt": weight-based per SINGLE dose. mgPerKg = mg/kg per dose, timesPerDay = doses per day, maxDoseMg = absolute single-dose ceiling (usually the adult single dose).
- mode "day": weight-based per TOTAL DAY. mgPerKg = mg/kg/day, timesPerDay = number of divided doses, maxDailyMg = absolute daily ceiling.
- mode "band": fixed mg per single dose by age band — fill "bands" ascending by toYears (last band must cover up to 12–14 years), timesPerDay per band.
- mode "wb": fixed mg per single dose by WEIGHT band — fill "wbands" ascending by toKg (use this for products licensed by weight bands, e.g. oseltamivir).
- mode "fx": one fixed dose for every child above minMonths — put it in "f" (mg per dose) and "timesPerDay".
- mode "none": ONLY when the drug has no pediatric oral dosing at all (withdrawn, contraindicated in children, or parenteral-only). Then also set "noText" to one short Arabic sentence naming the reason and the source.
- minMonths: lowest age allowed by the source (0 = from birth). minKg: lowest weight allowed (0 = none).
- unit: "mg" normally, "iu" for vitamin D / nystatin style products.
- note: one short Arabic sentence naming the dose-driving rule (max 140 characters). safety: up to 3 short Arabic warnings (max 90 characters each).
- refs: names of the sources you actually read for these numbers (e.g. "BNF for Children", "DailyMed label", "Medscape", "WHO/MSF").
- No markdown, no text outside the JSON.`;
  }

  const NO_WEB = 'IMPORTANT: you have NO web access in this session. Answer only from dosing references you are completely certain about (BNF for Children / official label); if not certain, return {"mode":"none"}. Never invent numbers.\n\n';

  /* التدوير: أذكى نموذج عبر كل المفاتيح، وعند استهلاك مفتاح يكمل التالي فوراً — نفس محرك الموسوعة */
  async function askAI(prompt, validate, say) {
    const order = await AIHub.plan();
    const errs = [], waited = {};
    for (const m of order) {
      let again = true;
      while (again) {
        again = false;
        const tried = new Set();
        const can = k => k.provider === m.provider && AIHub.canUse(k, m);
        for (let ent = AIHub.next(tried, m.id, can); ent; ent = AIHub.next(tried, m.id, can)) {
          tried.add(ent.id);
          if (say) say('جارٍ البحث بـ ' + m.label + '…');
          const r = await AIHub.call(ent, m, (m.grounded ? '' : NO_WEB) + prompt);
          if (r.ok) {
            const v = validate(r.text);
            if (v) { AIHub.touch(ent.id); return { obj: v, model: m.id }; }
            errs.push(m.model + ': ردّ غير صالح'); break;
          }
          if (r.keyBad) { AIHub.markBad(ent.id, r.msg); break; }
          if (r.noModel) { AIHub.banPair(ent.id, m.id); break; }
          if (r.until) { AIHub.exhaust(ent.id, m.id, r.until, r.noCredits); break; }
          errs.push(m.model + ' (' + (r.status || '—') + '): ' + (r.msg || 'خطأ')); break;
        }
        const soon = AIHub.soonest(m.id);
        if (soon && soon - Date.now() <= 130000 && (waited[m.id] || 0) < 2) {
          waited[m.id] = (waited[m.id] || 0) + 1; again = true;
          if (say) say('انتظار تصفّر الحد اللحظي ثم المتابعة تلقائياً…');
          await sleep(Math.max(1000, soon - Date.now() + 500));
        }
      }
    }
    const soon = AIHub.soonestAny();
    throw new Error((soon ? 'كل المفاتيح مستهلكة — أقربها يتوفر ' + fmtDate(soon) + ' ' + fmtTime(soon) + '. ' : '') + ([...new Set(errs)].slice(-4).join(' ║ ') || 'أضف مفاتيح من: الإعدادات ← مفاتيح الذكاء الاصطناعي'));
  }

  const cloudReady = () => typeof Sync !== 'undefined' && Sync.ready && Sync.db;
  async function lookup(key) {
    try {
      const loc = await DB.get('meta', 'dose:' + key);
      if (loc && loc.data) { if (loc.cloud === false) store(loc); return loc; }
    } catch (_) {}
    if (cloudReady()) {
      try {
        const snap = await Promise.race([Sync.db.ref('pos/doseInfo/' + key).once('value'), new Promise((_, rej) => setTimeout(() => rej(new Error('t')), 7000))]);
        const v = snap.val();
        if (v && v.data) {
          const rec = { ...v, id: 'dose:' + key, cloud: true };
          try { await DB.put('meta', rec); } catch (_) {}
          return rec;
        }
      } catch (_) {}
    }
    return null;
  }
  async function store(rec) {
    let ok = false;
    if (cloudReady()) {
      try {
        const doc = JSON.parse(JSON.stringify(rec)); delete doc.id; delete doc.cloud;
        await Promise.race([Sync.db.ref('pos/doseInfo/' + rec.key).set(doc), new Promise((_, rej) => setTimeout(() => rej(new Error('t')), 8000))]);
        ok = true;
      } catch (e) { console.warn('doseInfo cloud:', e); }
    }
    rec.cloud = ok;
    try { await DB.put('meta', { ...rec, id: 'dose:' + rec.key }); } catch (_) {}
  }

  /* الحساب المحلي الدقيق: ملغ (أو وحدة) للجرعة الواحدة مع السقوف، ثم التحويل إلى سم³ حسب تركيز المنتج */
  function calcDose(rule, months, kg) {
    const d = (rule && rule.data) || {};
    if (d.mode === 'no') return { no: d.noText || 'هذه المادة لا تُصرف للأطفال في هذا العمر حسب المرجع المعتمد', unit: d.unit || 'mg' };
    if (d.mode === 'none') return { none: true };
    let doseMg = 0, perDay = 0, capped = false, daily = 0, dailyCapped = false, bandLabel = '';
    const minM = +d.minMonths || 0, minKg = +d.minKg || 0;
    const A2 = arr => A(arr).filter(x => x && (+x.doseMg > 0)).slice().sort((a, b) => (+a.toYears || 0) - (+b.toYears || 0) || (+a.toKg || 0) - (+b.toKg || 0));
    if (d.mode === 'wt') {
      doseMg = (+d.mgPerKg || 0) * kg; perDay = +d.timesPerDay || 0;
      if (+d.maxDoseMg > 0 && doseMg > +d.maxDoseMg) { doseMg = +d.maxDoseMg; capped = true; }
    } else if (d.mode === 'day') {
      perDay = +d.timesPerDay || 1;
      daily = (+d.mgPerKg || 0) * kg;
      if (+d.maxDailyMg > 0 && daily > +d.maxDailyMg) { daily = +d.maxDailyMg; dailyCapped = true; }
      doseMg = daily / Math.max(1, perDay);
      if (+d.maxDoseMg > 0 && doseMg > +d.maxDoseMg) { doseMg = +d.maxDoseMg; capped = true; daily = doseMg * perDay; }
    } else if (d.mode === 'fx') {
      doseMg = +d.f || 0; perDay = +d.timesPerDay || 1;
      if (+d.maxDoseMg > 0 && doseMg > +d.maxDoseMg) { doseMg = +d.maxDoseMg; capped = true; }
    } else if (d.mode === 'wb') {
      const bs = A2(d.wbands);
      if (!bs.length) return { none: true };
      let b = bs.find(x => kg <= (+x.toKg || 0)) || bs[bs.length - 1];
      doseMg = +b.doseMg; perDay = +b.timesPerDay || +d.timesPerDay || 1;
      bandLabel = `فئة الوزن: حتى ${+b.toKg} كغم`;
      if (+d.maxDoseMg > 0 && doseMg > +d.maxDoseMg) { doseMg = +d.maxDoseMg; capped = true; }
    } else {
      const yrs = months / 12;
      const bs = A2(d.bands);
      if (!bs.length) return { none: true };
      let b = bs.find(x => yrs <= (+x.toYears || 0)) || bs[bs.length - 1];
      doseMg = +b.doseMg; perDay = +b.timesPerDay || +d.timesPerDay || 1;
      bandLabel = yrs > (+b.toYears || 0) ? `لا توجد فئة عمرية مطابقة — طُبّقت أكبر فئة متوفرة (حتى ${+b.toYears} سنة)` : `فئة العمر: حتى ${+b.toYears} سنة`;
      if (+d.maxDoseMg > 0 && doseMg > +d.maxDoseMg) { doseMg = +d.maxDoseMg; capped = true; }
    }
    doseMg = Math.round(doseMg * 10) / 10;
    daily = Math.round((daily || doseMg * (perDay || 1)) * 10) / 10;
    return { doseMg, perDay, capped, daily, dailyCapped, bandLabel, minM, minKg, unit: d.unit || 'mg' };
  }

  const dayTimes = n => n === 1 ? 'مرة واحدة يومياً' : n === 2 ? 'مرتين يومياً' : n > 0 ? n + ' مرات يومياً' : '';

  /* الشعار الهندسي: قطرة بمدرّج قياس — مسطّح بلا ظل ولا بُعد ثالث */
  function glyph() {
    return `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
<path d="M12 3.6c3.3 3.7 5.2 6.3 5.2 8.6a5.2 5.2 0 1 1-10.4 0c0-2.3 1.9-4.9 5.2-8.6z"/>
<path d="M9.4 12.1h1.5M11.2 15.2h1.9M13.6 11.2h1.3"/>
<circle cx="18.4" cy="5.2" r="1.5" class="dzq-dot"/></svg>`;
  }
  /* واجهة النافذة: ستة أضلاع + قطرة + نواة نابضة */
  function hero() {
    return `<svg viewBox="0 0 72 72" aria-hidden="true" fill="none">
<path d="M36 5l24 14v24L36 67 12 43V19z" stroke="rgba(255,255,255,.55)" stroke-width="2" stroke-linejoin="round"/>
<path d="M36 20c7 8.2 11 13.6 11 18.6a11 11 0 1 1-22 0C25 33.6 29 28.2 36 20z" fill="rgba(255,255,255,.92)"/>
<circle cx="36" cy="40" r="4" fill="#2563eb" opacity=".75"/>
<circle class="dzh-o" cx="36" cy="40" r="16" stroke="rgba(255,255,255,.5)" stroke-width="1.4" stroke-dasharray="5 7"/>
<circle class="dzh-p" cx="36" cy="24" r="2.6" fill="#fff"/></svg>`;
  }

  function css() {
    if (cssDone) return; cssDone = true;
    const st = document.createElement('style'); st.id = 'dz-css';
    st.textContent = `
/* ── الحاسبة: موضع ثابت في صف الإجراءات حتى لا تنزاح أزرار عرض/تعديل/حذف ── */
.dz-slot{width:32px;height:32px;flex:none;border-radius:11px;background:transparent}
.dz-q{position:relative;isolation:isolate;width:32px;height:32px;flex:none;border:1px solid var(--line);border-radius:11px;background:var(--white);color:var(--ink-2);display:grid;place-items:center;cursor:pointer;overflow:hidden;padding:0;transition:color .25s ease,border-color .25s ease,transform .25s var(--tr-b),box-shadow .25s ease}
.dz-q::before{content:"";position:absolute;inset:0;z-index:-1;background:linear-gradient(115deg,#2563eb,#0ea5a0 28%,#16a34a 52%,#7c3aed 76%,#2563eb);background-size:320% 100%;background-position:0% 0;opacity:.14;transition:opacity .3s ease}
.dz-q svg{width:19px;height:19px;position:relative;z-index:1}
.dz-q .dzq-dot{opacity:0;transition:opacity .3s}
.dz-q:hover{color:#fff;border-color:transparent;transform:translateY(-2px);box-shadow:0 8px 18px -6px rgba(37,99,235,.55),0 0 0 3px rgba(124,58,237,.13)}
.dz-q:hover::before{opacity:1;animation:dzFlow 4.6s linear infinite}
.dz-q:hover .dzq-dot{opacity:1;animation:dzBlink 1.15s ease-in-out infinite}
.dz-q:active{transform:translateY(0) scale(.95)}
.dz-q:focus-visible{outline:2px solid #7c3aed;outline-offset:2px}
@keyframes dzFlow{from{background-position:0% 0}to{background-position:320% 0}}
@keyframes dzBlink{0%,100%{opacity:.25}50%{opacity:1}}
/* ── النافذة ── */
.dzx{border-radius:24px;overflow:hidden;box-shadow:var(--shadow-lg),0 0 0 1px rgba(124,58,237,.16);border:0}
.dzx .modal-head{position:relative;border:0;padding:15px 20px;color:#fff;background:linear-gradient(115deg,#1d4ed8,#0f9488 34%,#16a34a 62%,#7c3aed);background-size:230% 100%;animation:dzFlow 14s linear infinite}
.dzx .modal-head h3{color:#fff;font-size:16.5px;letter-spacing:.2px;gap:12px}
.dzx .modal-head h3 svg{width:24px;height:24px;color:rgba(255,255,255,.9)}
.dzx .modal-close{background:rgba(255,255,255,.18);color:#fff}
.dzx .modal-close:hover{background:rgba(255,255,255,.34);color:#fff;transform:rotate(90deg)}
.dzx .modal-body{padding:18px 20px 20px;background:radial-gradient(120% 60% at 100% 0%,rgba(124,58,237,.08),transparent 60%),linear-gradient(180deg,#f6f9ff,var(--bg))}
.dzx-head{display:flex;align-items:center;gap:14px;margin:-4px 0 14px}
.dzx-head>span{width:60px;height:60px;flex:none;display:grid;place-items:center;border-radius:19px;background:linear-gradient(115deg,#1d4ed8,#0f9488 38%,#16a34a 68%,#7c3aed);background-size:250% 100%;animation:dzFlow 9s linear infinite;box-shadow:0 12px 24px -12px rgba(37,99,235,.8)}
.dzx-head svg{width:40px;height:40px}
.dzx-head .dzh-o{animation:dzSpin 9s linear infinite;transform-origin:36px 40px}
.dzx-head .dzh-p{animation:dzOrb 3.4s linear infinite;transform-origin:36px 40px}
@keyframes dzOrb{to{transform:rotate(360deg)}}
.dz-id{min-width:0;display:flex;flex-direction:column;gap:3px}
.dz-id b{font-size:16px;line-height:1.35}
.dz-id .dz-chip{display:inline-flex;gap:6px;align-items:center;font-size:11.5px;font-weight:900;color:var(--muted);background:#fff;border:1px solid var(--line);border-radius:99px;padding:2px 9px;width:max-content}
/* ── المدخلات ── */
.dz-wrap{display:flex;flex-direction:column;gap:13px}
.dz-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:9px}
.dz-field{display:flex;flex-direction:column;gap:5px}
.dz-field label{font-weight:900;font-size:11.5px;color:var(--muted)}
.dz-field input{border:1.5px solid var(--line);border-radius:12px;padding:9px 11px;font:inherit;font-weight:900;outline:none;background:var(--white);color:var(--ink);transition:border-color .2s,box-shadow .2s;direction:ltr;text-align:center}
.dz-field input:focus{border-color:#7c3aed;box-shadow:0 0 0 3px rgba(124,58,237,.15)}
.dz-seg{display:flex;gap:7px}
.dz-sex{flex:1;border:1.5px solid var(--line);background:var(--white);color:var(--muted);font:inherit;font-weight:900;font-size:13px;border-radius:12px;padding:8px 0;cursor:pointer;transition:all .2s}
.dz-sex.on{background:linear-gradient(120deg,#2563eb,#7c3aed);border-color:transparent;color:#fff;box-shadow:0 6px 14px -6px rgba(37,99,235,.6)}
.dz-go{position:relative;border:0;border-radius:14px;padding:12px 16px;font:inherit;font-weight:900;font-size:14.5px;color:#fff;cursor:pointer;overflow:hidden;background:linear-gradient(115deg,#1d4ed8,#0f9488 40%,#16a34a 68%,#7c3aed);background-size:250% 100%;animation:dzFlow 7s linear infinite;box-shadow:0 12px 24px -12px rgba(22,163,74,.75);transition:transform .2s var(--tr-b),box-shadow .2s}
.dz-go:hover{transform:translateY(-2px);box-shadow:0 16px 30px -12px rgba(37,99,235,.8)}
.dz-go:active{transform:translateY(0) scale(.98)}
/* ── النتائج ─ */
.dz-res{display:flex;flex-direction:column;gap:11px}
.dz-big{position:relative;overflow:hidden;color:#fff;border-radius:20px;padding:18px 18px 16px;text-align:center;background:linear-gradient(115deg,#1e40af,#0e9488 38%,#16a34a 66%,#7c3aed);background-size:240% 100%;animation:dzFlow 10s linear infinite;box-shadow:0 18px 34px -18px rgba(124,58,237,.8)}
.dz-big::after{content:"";position:absolute;inset:auto -20% -60% -20%;height:110%;background:radial-gradient(50% 50% at 50% 50%,rgba(255,255,255,.22),transparent 70%);pointer-events:none}
.dz-big b{font-size:40px;font-weight:900;direction:ltr;display:block;line-height:1.05;letter-spacing:-1px;text-shadow:0 2px 10px rgba(0,0,0,.22)}
.dz-big small{font-weight:800;opacity:.95;font-size:12.5px}
.dz-cards{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.dz-card{background:var(--white);border:1px solid var(--line);border-radius:14px;padding:9px 8px;text-align:center;display:flex;flex-direction:column;gap:3px;box-shadow:var(--shadow-sm)}
.dz-card i{font-style:normal;font-size:10.5px;font-weight:900;color:var(--muted);letter-spacing:.2px}
.dz-card b{font-size:15.5px;font-weight:900;direction:ltr;color:var(--ink)}
.dz-card span{font-size:10.5px;font-weight:800;color:var(--faint)}
.dz-line{background:var(--white);border:1px solid var(--line);border-radius:14px;padding:10px 13px;font-weight:800;line-height:1.85;box-shadow:var(--shadow-sm)}
.dz-warn{background:#fff8e6;color:#7a4b00;border:1px solid #f0d48a;border-radius:14px;padding:9px 13px;font-weight:800;line-height:1.8}
.dz-stop{background:#fff1f1;color:#b91c1c;border:1px solid #f3b4b4;border-radius:14px;padding:10px 13px;font-weight:900;line-height:1.8}
.dz-parts{display:flex;flex-direction:column;gap:6px;background:var(--white);border:1px dashed var(--line-2);border-radius:14px;padding:10px 12px}
.dz-part{display:flex;align-items:center;justify-content:space-between;gap:10px;font-weight:900;font-size:12.5px}
.dz-part em{font-style:normal;color:var(--muted);font-weight:800}
.dz-part b{direction:ltr;color:#1d4ed8}
.dz-src{direction:ltr;display:inline-block;background:#eef2ff;border:1px solid #dbe3ff;border-radius:8px;padding:1px 8px;font-size:11px;font-weight:800;margin:2px 2px 0 0;color:#3730a3}
.dz-prov{display:inline-flex;align-items:center;gap:6px;font-size:11px;font-weight:900;border-radius:99px;padding:3px 10px;background:#ecfdf5;color:#047857;border:1px solid #a7f3d0}
.dz-prov.ai{background:#eef2ff;color:#4338ca;border-color:#dbe3ff}
.dz-prov.man{background:#fff7ed;color:#9a3412;border-color:#fed7aa}
.dz-note{font-size:11.5px;font-weight:700;color:var(--muted);line-height:1.9}
.dz-load{display:flex;flex-direction:column;align-items:center;gap:10px;padding:16px;text-align:center}
.dz-spin{width:38px;height:38px;border-radius:50%;border:4px solid #dfe7f5;border-top-color:#7c3aed;border-right-color:#16a34a;animation:dzSpin 1s linear infinite}
@keyframes dzSpin{to{transform:rotate(360deg)}}
.dz-adv{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.dz-mini{border:1px solid var(--line);background:var(--white);color:var(--ink-2);font:inherit;font-size:11.5px;font-weight:900;border-radius:99px;padding:5px 12px;cursor:pointer;transition:all .2s}
.dz-mini:hover{border-color:#7c3aed;color:#7c3aed;transform:translateY(-1px)}
@media (prefers-reduced-motion:reduce){.dz-q::before,.dz-go,.dz-big,.dzx .modal-head,.dz-spin,.dzx-head svg{animation:none}.dz-q:hover{transform:none}}
`;
    document.head.append(st);
  }

  function open(p) {
    if (!applicable(p)) return;
    css();
    const sci = S(p.scientificName);
    const bKey = brandOf(p.brandName);                       /* العلامة التجارية تُغني عن الاسم العلمي عند غيابه */
    const psRaw = partsOf(sci);
    const ps = psRaw.length ? psRaw : (bKey ? bKey.split('__') : []);
    const key = keyOf(ps) || bKey;
    const combo = COMBO[keyOf(ps)] || COMBO[bKey] || null;   /* المركّبات: المكوّن المحدّد للجرعة وكيف يُفكّ رقم العبوة */
    const drv = (combo && combo.drv) || ps[0] || '';
    const ci = applyMerge(p, ps, combo, concInfo(p, ps, drv));
    const nameOf = t => S(t).replace(/_/g, ' ');
    let sex = 'm';

    const yInp = h('input', { type: 'number', min: 0, max: 14, step: 'any', placeholder: '0', dir: 'ltr' });
    const mInp = h('input', { type: 'number', min: 0, max: 11, step: 'any', placeholder: '0', dir: 'ltr' });
    const wInp = h('input', { type: 'number', min: 0, step: 'any', placeholder: 'اختياري', dir: 'ltr' });
    const cInp = h('input', { type: 'number', min: 0, step: 'any', placeholder: ci.perMl ? String(Math.round(ci.perMl * 5 * 100) / 100) : 'مثال: 250', dir: 'ltr' });
    const concLine = h('div', { class: 'dz-note', style: { paddingTop: '9px', lineHeight: '1.8' } },
      ci.how || 'لم يُقرأ التركيز من خانة الجرعة — اكتبه بالملغ لكل 5 مل لعرض الحجم بالسم³ (الملغ يُحسب في كل الأحوال)');
    const res = h('div', { class: 'dz-res' });
    const bBtn = h('button', { class: 'dz-sex on' }, 'ذكر');
    const gBtn = h('button', { class: 'dz-sex' }, 'أنثى');
    bBtn.onclick = () => { sex = 'm'; bBtn.classList.add('on'); gBtn.classList.remove('on'); };
    gBtn.onclick = () => { sex = 'f'; gBtn.classList.add('on'); bBtn.classList.remove('on'); };
    const monthsNow = () => Math.max(0, (+yInp.value || 0) * 12 + (+mInp.value || 0));

    const mo = openModal({ title: 'حاسبة جرعات الأطفال', icon: 'pill', wide: true, body: h('div', { class: 'dz-wrap' },
      h('div', { class: 'dzx-head' },
        h('span', { html: hero() }),
        h('div', { class: 'dz-id' },
          h('b', {}, S(p.brandName) || 'بدون اسم منتج'),
          h('span', { class: 'dz-chip' }, (S(p.form) || 'شكل غير محدد') + (S(p.dose) ? ' • ' + S(p.dose) : '')),
          h('div', { class: 'dz-note' }, ps.length
            ? 'المكوّنات: ' + ps.map(nameOf).join(' + ') + (drv && ps.length > 1 ? ' — المحدّد للجرعة: ' + nameOf(drv) : '')
            : 'لا يوجد اسم علمي — أدخله من «تعديل الصنف» لتحديد المادة'))),
      h('div', { class: 'dz-grid' },
        h('div', { class: 'dz-field' }, h('label', {}, 'الجنس'), h('div', { class: 'dz-seg' }, bBtn, gBtn)),
        h('div', { class: 'dz-field' }, h('label', {}, 'سنوات'), yInp),
        h('div', { class: 'dz-field' }, h('label', {}, 'أشهر'), mInp),
        h('div', { class: 'dz-field' }, h('label', {}, 'الوزن (كغم)'), wInp)),
      h('div', { class: 'dz-grid', style: { gridTemplateColumns: '1fr 2fr' } },
        h('div', { class: 'dz-field' }, h('label', {}, 'ملغ لكل 5 مل'), cInp),
        h('div', { class: 'dz-field' }, h('label', {}, 'كيف قرأنا العبوة'), concLine)),
      h('button', { class: 'dz-go', onclick: () => run() }, 'احسب الجرعة'),
      res) });
    mo.box.classList.add('dzx');
    setTimeout(() => yInp.focus(), 60);
    cInp.oninput = () => { if (lastRule) renderRes(lastRule); };

    const say = t => { const el = res.querySelector('.dz-lmsg'); if (el) el.textContent = t; };
    /* وسائط آمنة: أي قيمة فارغة تُتجاهل ولا تُرسل إلى append فتُحوَّل نصاً */
    const add = (...k) => k.flat(Infinity).forEach(x => { if (x != null && x !== false && x !== true) res.append(x); });
    let lastRule = null;

    function validRule(t) {
      const o = parseJson(t);
      if (!o || typeof o !== 'object') return null;
      if (o.mode === 'none' || o.mode === 'no') return o;
      if ((o.mode === 'wt' || o.mode === 'day') && +o.mgPerKg > 0 && +o.timesPerDay > 0) return o;
      if (o.mode === 'fx' && +o.f > 0 && +o.timesPerDay > 0) return o;
      if (o.mode === 'band' && A(o.bands).some(b => +b.toYears > 0 && +b.doseMg > 0)) return o;
      if (o.mode === 'wb' && A(o.wbands).some(b => +b.toKg > 0 && +b.doseMg > 0)) return o;
      return null;
    }

    /* سلّم الحل: قاعدة الصيدلي اليدوية ← موسوعة الجرعات الداخلية الموثّقة ← القاعدة المخزّنة ← الذكاء الاصطناعي ← إدخال يدوي */
    async function ensureRule(forceAI) {
      if (!key) throw new Error('لا توجد مادة للبحث — أدخل الاسم العلمي من «تعديل الصنف»');
      let cached = null;
      if (!forceAI) { try { cached = await lookup(key); } catch (_) { cached = null; } }
      if (cached && cached.data && (cached.man === true || cached.override === true)) return cached;
      if (!forceAI) { const loc = localRule(key, combo, printedNum(p)); if (loc) return loc; }
      if (cached && cached.data) return cached;
      if (!ps.length) throw new Error('الاسم العلمي مطلوب ليبحث الذكاء الاصطناعي عن المادة');
      const k = key;
      if (inflight.has(k)) return inflight.get(k);
      const pr = (async () => {
        const r = await askAI(buildPrompt(p, ps), validRule, say);
        const rec = { key: k, sci: sci || k, parts: ps, data: r.obj, model: r.model, override: !!forceAI, createdAt: Date.now(), v: 2 };
        await store(rec);
        return rec;
      })();
      inflight.set(k, pr);
      try { return await pr; } finally { inflight.delete(k); }
    }

    async function run(force) {
      const months = monthsNow();
      if (!months && !+wInp.value) { toast('أدخل العمر (سنوات أو أشهر) أو الوزن', 'r'); return; }
      if (months > 168) { toast('الحاسبة مخصصة للأطفال حتى 14 سنة', 'r'); return; }
      res.innerHTML = '';
      lastRule = null;
      res.append(h('div', { class: 'dz-load' }, h('div', { class: 'dz-spin' }),
        h('div', { class: 'dz-lmsg', style: { fontWeight: '900' } }, 'جارٍ تجهيز قاعدة الجرعة…')));
      try { renderRes(await ensureRule(!!force)); } catch (e) { renderFail(e); }
    }

    function renderFail(e) {
      lastRule = null;
      res.innerHTML = '';
      add(
        h('div', { class: 'dz-stop' }, 'تعذّر إكمال البحث الآلي: ' + ((e && e.message) || 'خطأ غير معروف')),
        h('div', { class: 'dz-note' }, 'لا تُترك الجرعة بلا نتيجة: أدخلها يدوياً فتُحفظ على الجهاز وفي السحابة وتُطبّق فوراً.'),
        h('div', { class: 'dz-adv' },
          h('button', { class: 'dz-mini', onclick: () => run(true) }, 'إعادة البحث الآلي'),
          h('button', { class: 'dz-mini', onclick: () => manualCard() }, 'إدخال جرعة يدوية')));
    }

    function provRow(rule) {
      return h('div', { class: 'dz-adv' },
        h('span', { class: 'dz-prov' + (rule.man ? ' man' : rule.prov === 'local' ? '' : ' ai') },
          rule.man ? 'قاعدة أدخلها الصيدلي'
            : rule.prov === 'local' ? 'موسوعة الجرعات الداخلية — منقولة عن المصادر المعتمدة'
              : 'قاعدة ذكاء اصطناعي' + (rule.model ? ' • ' + S(rule.model) : '')
                + (rule.createdAt ? ' • ' + fmtDate(rule.createdAt) + ' ' + fmtTime(rule.createdAt) : '')),
        h('button', { class: 'dz-mini', onclick: () => manualCard() }, rule.man ? 'تعديل القاعدة' : 'قاعدة يدوية'),
        (rule.man || rule.override) ? h('button', { class: 'dz-mini', onclick: async () => {
          if (!(await confirmBox('إلغاء اعتماد هذه القاعدة والرجوع إلى موسوعة الجرعات الداخلية؟', { okLabel: 'إلغاء الاعتماد' }))) return;
          const rec = { ...rule, man: false, override: false };
          try { await store(rec); } catch (_) {}
          const loc = localRule(key, combo, printedNum(p));
          renderRes(loc || rec);
        } }, 'الرجوع للموسوعة الداخلية') : null,
        h('button', { class: 'dz-mini', onclick: async () => {
          if (!(await confirmBox('إعادة جلب قاعدة الجرعة بالذكاء الاصطناعي؟ تُستهلك حصة وتُستبدل القاعدة لكل الأجهزة.', { okLabel: 'تحديث' }))) return;
          run(true);
        } }, 'تحديث بالذكاء الاصطناعي'));
    }

    const srcRow = d => h('div', { class: 'dz-note' },
      'المصادر: ', A(d.refs).length ? A(d.refs).map(r => h('span', { class: 'dz-src' }, S(r))) : '—',
      d.src ? h('div', { style: { marginTop: '4px' } }, S(d.src)) : null);

    function renderRes(rule) {
      lastRule = rule;
      const months = monthsNow();
      const kgReal = +wInp.value || 0;
      const kg = kgReal || estWeight(months, sex);
      const out = calcDose(rule, months, kg);
      const d = (rule && rule.data) || {};
      const un = out.unit === 'iu' ? 'وحدة دولية' : 'ملغ';
      res.innerHTML = '';

      if (out.no) {
        add(
          h('div', { class: 'dz-stop' }, S(out.no)),
          A(d.safety).slice(0, 3).map(w => h('div', { class: 'dz-warn' }, S(w))),
          d.note ? h('div', { class: 'dz-line' }, S(d.note)) : null,
          srcRow(d), provRow(rule));
        return;
      }
      if (out.none || !(out.doseMg > 0)) {
        manualCard('لم تُسجَّل جرعة أطفال موثّقة لهذه المادة بعد — أدخلها الصيدلي أدناه فتُحفظ وتُطبّق فوراً.');
        return;
      }

      const manPer5 = +cInp.value || 0;
      const perMl = manPer5 > 0 ? manPer5 / 5 : (ci.perMl || 0);
      const unitOk = (out.unit || 'mg') === (ci.unit || 'mg');
      const canVol = perMl > 0 && unitOk && !ci.unknown;
      const rawMl = canVol ? out.doseMg / perMl : 0;
      const ml = rawMl ? (rawMl < 1 ? Math.round(rawMl * 20) / 20 : Math.round(rawMl * 10) / 10) : 0;
      const interval = out.perDay >= 1 ? 'كل ' + (Math.round((24 / out.perDay) * 10) / 10) + ' ساعة' : '';
      const base = ci.base || 5;

      add(
        h('div', { class: 'dz-big' },
          h('b', {}, ml ? String(ml) : String(out.doseMg)),
          h('div', {}, h('small', {}, ml ? `مل (سم³) للجرعة الواحدة — يعادل ${out.doseMg} ${un}` : `${un} للجرعة الواحدة`)),
          out.perDay ? h('div', { style: { marginTop: '5px', fontWeight: '900' } }, dayTimes(out.perDay) + (interval ? ' • ' + interval : '')) : null),

        h('div', { class: 'dz-cards' },
          h('div', { class: 'dz-card' }, h('i', {}, 'الحجم للجرعة'), h('b', {}, ml ? ml + ' مل' : '—'), h('span', {}, ml ? 'حسب تركيز العبوة' : 'أكمل التركيز')),
          h('div', { class: 'dz-card' }, h('i', {}, 'مرات اليوم'), h('b', {}, out.perDay ? out.perDay + '×' : '—'), h('span', {}, interval || 'غير محدد')),
          h('div', { class: 'dz-card' }, h('i', {}, 'المجموع اليومي'), h('b', {}, `${out.daily} ${un}`), h('span', {}, 'خلال 24 ساعة'))),

        out.bandLabel && /لا توجد/.test(out.bandLabel) ? h('div', { class: 'dz-warn' }, S(out.bandLabel)) : null,
        out.minM && months && months < out.minM
          ? h('div', { class: 'dz-stop' }, `المصادر تشترط عمراً لا يقل عن ${out.minM} شهراً — الصرف تحت هذا العمر بأمر طبيب فقط.`) : null,
        out.minKg && kg < out.minKg
          ? h('div', { class: 'dz-stop' }, `المصادر تشترط وزناً لا يقل عن ${out.minKg} كغم — لا تُصرف تحت هذا الوزن.`) : null,
        kgReal ? null : h('div', { class: 'dz-warn' }, `استُخدم وزن تقديري ${kg} كغم من العمر والجنس — الوزن الفعلي أدق.`),
        out.capped ? h('div', { class: 'dz-warn' }, `بلغت جرعة الوزن سقف الجرعة الواحدة (${d.maxDoseMg} ملغ) فطُبّق السقف.`) : null,
        out.dailyCapped ? h('div', { class: 'dz-warn' }, `بلغ مجموع اليوم سقف ${d.maxDailyMg} ملغ فطُبّق السقف وقُسّم على عدد الجرعات.`) : null,
        ci.unknown ? h('div', { class: 'dz-warn' }, S(ci.how)) : null,
        !ci.unknown && ci.assumed && !manPer5 ? h('div', { class: 'dz-warn' }, 'لم يحدَّد حجم المجرى في خانة الجرعة، فُهِم الرقم على أنه لكل 5 مل — صحّحه من حقل «ملغ لكل 5 مل» إن كان غير ذلك.') : null,
        !canVol && !ci.unknown ? h('div', { class: 'dz-warn' }, ci.perMl && !unitOk
          ? `وحدة التركيز (${ci.unit === 'iu' ? 'وحدة دولية' : 'ملغ'}) لا تطابق وحدة الجرعة (${un}) — يُعرض الملغ فقط حتى تصحّح التركيز.`
          : 'لا يوجد تركيز مقروء — أكمل حقل «ملغ لكل 5 مل» لعرض الحجم بالسم³.') : null,
        canVol && ml && ml < 0.2 ? h('div', { class: 'dz-warn' }, 'الحجم أقل من 0.2 مل — استخدم القطّارة المدرّجة ولا تستخدم الملعقة المنزلية.') : null,

        ps.length > 1 && A(ci.list).length && !ci.unknown ? h('div', { class: 'dz-parts' },
          A(ci.list).map((e, i) => h('div', { class: 'dz-part' },
            h('em', {}, nameOf(e.tag || ps[i]) + (e.tag === drv ? ' — المحدّد للجرعة' : '')),
            h('b', {}, `${Math.round((e.mg / base) * 5 * 100) / 100} ${e.iu ? 'وحدة' : 'ملغ'}/5 مل` +
              (canVol ? ` • في الجرعة ${Math.round((e.mg / base) * ml * 100) / 100}` : ''))))
        ) : null,

        combo && combo.clavCap && canVol ? (() => {
          const co = A(ci.list).find(e => e.tag && e.tag !== drv);
          if (!co) return null;
          const perDayCo = Math.round(((co.mg / base) * ml * (out.perDay || 1)) * 10) / 10;
          const cap = combo.clavCap * kg;
          return perDayCo > cap
            ? h('div', { class: 'dz-stop' }, `مجموع ${nameOf(co.tag)} اليومي ${perDayCo} ملغ يتجاوز سقف ${combo.clavCap} ملغ/كغم (${cap} ملغ) — خفّف الجرعة أو بدّل الصيغة.`)
            : h('div', { class: 'dz-line' }, `المكوّن الثاني ${nameOf(co.tag)}: ${perDayCo} ملغ يومياً — ضمن السقف المسموح ${cap} ملغ`);
        })() : null,

        A(d.safety).slice(0, 3).map(w => h('div', { class: 'dz-warn' }, S(w))),

        h('div', { class: 'dz-line' },
          d.mode === 'wt' ? `القاعدة: ${d.mgPerKg} ملغ/كغم للجرعة الواحدة ${dayTimes(d.timesPerDay)}` + (d.maxDoseMg ? ` — سقف ${d.maxDoseMg} ملغ` : '')
            : d.mode === 'day' ? `القاعدة: ${d.mgPerKg} ملغ/كغم يومياً مقسّمة على ${d.timesPerDay}` + (d.maxDailyMg ? ` — سقف يومي ${d.maxDailyMg} ملغ` : '')
              : d.mode === 'fx' ? `القاعدة: جرعة ثابتة ${d.f} ملغ ${dayTimes(d.timesPerDay)}`
                : d.mode === 'wb' ? `القاعدة: فئات وزن بعدد ${A(d.wbands).length} فئة`
                  : `القاعدة: فئات عمرية بعدد ${A(d.bands).length} فئة`,
          out.bandLabel && !/لا توجد/.test(out.bandLabel) ? h('div', { class: 'dz-note' }, S(out.bandLabel)) : null,
          d.note ? h('div', { class: 'dz-note' }, S(d.note)) : null),
        srcRow(d),
        h('div', { class: 'dz-note' }, 'نتيجة استرشادية محسوبة من العمر والوزن — لا تغني عن مراجعة النشرة الرسمية والصيدلي المسؤول.'),
        provRow(rule));
    }

    function manualCard(reason) {
      lastRule = null;
      res.innerHTML = '';
      let mm = 'wt';
      const v1 = h('input', { type: 'number', min: 0, step: 'any', placeholder: 'ملغ/كغم للجرعة', dir: 'ltr' });
      const v2 = h('input', { type: 'number', min: 0, step: 'any', placeholder: 'عدد المرات', dir: 'ltr' });
      const v3 = h('input', { type: 'number', min: 0, step: 'any', placeholder: 'سقف الجرعة', dir: 'ltr' });
      const v4 = h('input', { type: 'number', min: 0, step: 'any', placeholder: 'أقل عمر (شهر)', dir: 'ltr' });
      const w1 = h('button', { class: 'dz-sex on' }, 'حسب الوزن');
      const w2 = h('button', { class: 'dz-sex' }, 'جرعة ثابتة');
      w1.onclick = () => { mm = 'wt'; w1.classList.add('on'); w2.classList.remove('on'); v1.placeholder = 'ملغ/كغم للجرعة'; };
      w2.onclick = () => { mm = 'fx'; w2.classList.add('on'); w1.classList.remove('on'); v1.placeholder = 'ملغ لكل جرعة'; };
      res.append(
        h('div', { class: 'dz-line' }, h('b', {}, 'قاعدة يدوية للصيدلي'),
          h('div', { class: 'dz-note' }, reason ? S(reason) + ' ' : '',
            'تُحفظ باسم المادة وتُطبّق على كل منتجاتها في هذا الجهاز وفي كل الأجهزة المرتبطة.')),
        h('div', { class: 'dz-field' }, h('label', {}, 'نوع القاعدة'), h('div', { class: 'dz-seg' }, w1, w2)),
        h('div', { class: 'dz-grid' },
          h('div', { class: 'dz-field' }, h('label', {}, 'الجرعة'), v1),
          h('div', { class: 'dz-field' }, h('label', {}, 'مرات اليوم'), v2),
          h('div', { class: 'dz-field' }, h('label', {}, 'سقف ملغ'), v3),
          h('div', { class: 'dz-field' }, h('label', {}, 'أقل عمر'), v4)),
        h('div', { class: 'dz-adv' },
          h('button', { class: 'dz-go', style: { padding: '10px 16px', fontSize: '14px' }, onclick: async () => {
            const a = +v1.value || 0, t = +v2.value || 0;
            if (!(a > 0) || !(t > 0)) { toast('اكتب الجرعة وعدد المرات', 'r'); return; }
            if (!key) { toast('أدخل الاسم العلمي أولاً من «تعديل الصنف»', 'r'); return; }
            const data = mm === 'wt'
              ? { mode: 'wt', mgPerKg: a, timesPerDay: t, maxDoseMg: +v3.value || 0, maxDailyMg: 0, minMonths: +v4.value || 0, minKg: 0, unit: 'mg', note: 'قاعدة حسب الوزن أدخلها الصيدلي يدوياً — راجع نشرة المنتج', safety: [], refs: ['إدخال صيدلاني يدوي'] }
              : { mode: 'fx', f: a, timesPerDay: t, maxDoseMg: +v3.value || 0, maxDailyMg: 0, minMonths: +v4.value || 0, minKg: 0, unit: 'mg', note: 'جرعة ثابتة أدخلها الصيدلي يدوياً — راجع نشرة المنتج', safety: [], refs: ['إدخال صيدلاني يدوي'] };
            const rec = { key, sci: sci || key, parts: ps, data, man: true, createdAt: Date.now(), v: 2 };
            try { await store(rec); } catch (_) {}
            toast('حُفظت القاعدة اليدوية وطُبّقت', 'g');
            renderRes(rec);
          } }, 'حفظ وتطبيق'),
          h('button', { class: 'dz-mini', onclick: () => run(false) }, 'رجوع')));
      setTimeout(() => v1.focus(), 50);
    }
  }

  /* الزر يحجز موضعه دائماً (32×32) حتى لا تنزاح أزرار عرض/تعديل/حذف بين منتج له حاسبة وآخر ليس له */
  function button(p) {
    css();
    if (!applicable(p)) return h('span', { class: 'dz-slot', 'aria-hidden': 'true' });
    return h('button', { class: 'dz-q', type: 'button', title: 'حاسبة جرعات الأطفال', 'aria-label': 'حاسبة جرعات الأطفال', html: glyph(), onclick: () => open(p) });
  }

  return { button, open, applicable };
})();

/* ───────────────────────── 21) تفاصيل الصنف + حركة المادة ───────────────────────── */
function renderProductDetails(tab) {
  const p = findProd(tab.props.productId);
  if (!p) { tab.el.append(h('div', { class: 'empty-note' }, 'الصنف غير موجود')); return; }
  const st = tab.state;
    /* ★ الافتراضي: منذ بداية النظام (بلا ترشيح بالتاريخ)، مع إمكانية ترشيح نوع الحركة من رأس العمود */
    st.f = st.f || { from: '', to: '', kind: 'all' };
    if (!st.f.kind) st.f.kind = 'all';
  const cBase = p.purchasePriceTop / (baseFactor(p) || 1);
  const page = h('div', { class: 'page', style: { overflowY: 'auto' } });
  page.append(h('div', { class: 'page-head' },
    h('div', { class: 'page-title' }, h('span', { html: icon('pill') }), p.brandName , coTag(p)),
    p.featured ? h('span', { class: 'badge g' }, 'مميز') : null,
    DrugInfo.button(p),
    h('div', { class: 'spacer' }),
    h('button', { class: 'btn n', onclick: () => Paper.openInvoices(p) }, h('span', { html: icon('paper') }), 'الفواتير الورقية'),
    h('button', { class: 'btn b', onclick: () => openTab('product', tab.props.returnTab ? { productId: p.id, returnTab: tab.id, editOnly: true } : { productId: p.id }) }, h('span', { html: icon('edit') }), 'تعديل الصنف')));
  page.append(h('div', { class: 'stat-cards' },
    h('div', { class: 'sum-card n' }, h('label', {}, 'الاسم العلمي'), h('b', { style: { fontSize: '15px' } }, p.scientificName || '—')),
    h('div', { class: 'sum-card n' }, h('label', {}, 'الشكل / الجرعة'), h('b', { style: { fontSize: '15px' } }, `${p.form || '—'} ${p.dose || ''}`)),
    h('div', { class: 'sum-card b' }, h('label', {}, 'شراء الوحدة الصغرى'), h('b', {}, fmt(cBase))),
    h('div', { class: 'sum-card g' }, h('label', {}, 'بيع الوحدة الصغرى'), h('b', {}, fmt(p.salePriceBase))),
    h('div', { class: 'sum-card ' + ((p.stockBase || 0) <= (state.settings.lowStock ?? 10) ? 'r' : 'g') }, h('label', {}, 'المخزون الحالي'), h('b', {}, `${fmt(p.stockBase || 0)} ${smallUnitName(p)}`)),
    h('div', { class: 'sum-card n' }, h('label', {}, 'الإكسباير'), h('b', {}, p.expiry || '—')),
    (p.bonusPriceNote && num(p.purchasePriceTop) === Math.round(num(p.bonusPriceNote.meltedTop) * 100) / 100
      ? h('div', { class: 'sum-card a' }, h('label', {}, 'شراء الصغرى قبل إذابة البونص'),
          h('b', {}, `${fmt(Math.round(num(p.bonusPriceNote.originalTop) / (baseFactor(p) || 1) * 100) / 100)} ${cur()}`))
      : null)));
  page.append(h('div', { class: 'det-meta' },
    h('div', { class: 'det-cell' }, h('label', {}, 'الباركودات'),
      h('div', { class: 'barcode-list' }, (p.barcodes || []).map(b =>
        h('span', { class: 'barcode-chip clickable', title: 'اضغط لطباعة ملصق هذا الباركود', onclick: () => openBarcodePrint(p, b) }, b)))),
    h('div', { class: 'det-cell' }, h('label', {}, 'التعبئة والأرصدة'),
      h('div', { class: 'price-preview' }, p.units.map((u, i) =>
        h('span', { class: 'price-chip' }, `${u.name} ×${unitFactor(p, i)}`, h('b', {}, `${fmt(stockInUnit(p, i))} متوفر`)))))));

  /* حركة المادة */
  const fromI = h('input', { type: 'date', value: st.f.from }), toI = h('input', { type: 'date', value: st.f.to });
  fromI.addEventListener('change', () => { st.f.from = fromI.value; drawMov(); });
  toI.addEventListener('change', () => { st.f.to = toI.value; drawMov(); });
  const movBox = h('div', { class: 'page-body det-mov' });
    page.append(h('div', { class: 'filter-bar', style: { marginTop: '4px' } },
    h('span', { html: icon('history'), style: { color: 'var(--green)', display: 'flex' } }),
    h('label', { style: { fontWeight: 900 } }, 'حركة المادة'),
    h('div', { class: 'f-group' }, h('label', {}, 'من'), fromI, h('label', {}, 'إلى'), toI),
    h('button', { class: 'btn n', style: { padding: '7px 14px', fontSize: '12.5px' }, onclick: () => { st.f.from = ''; st.f.to = ''; fromI.value = ''; toI.value = ''; drawMov(); } }, 'منذ بداية النظام')));
    page.append(movBox);
      function drawMov() {
    const all = [];
    state.sales.forEach(s => (s.items || []).forEach(it => {
      if (it.productId !== p.id) return;
      all.push({ ts: s.ts, date: s.date, kind: s.type === 'sale' ? 'بيع' : 'استرجاع بيع', emp: s.employeeName,
        party: s.customerName || 'زبون نقدي',
        qty: s.type === 'sale' ? -it.qty : it.qty, qtyBase: s.type === 'sale' ? -it.qtyBase : it.qtyBase,
        price: it.sale, docType: 'sale', docId: s.id });
    }));
    state.purchases.forEach(pu => (pu.items || []).forEach(it => {
      if (pu.deleted || it.productId !== p.id) return;
      all.push({ ts: pu.ts, date: pu.date, kind: pu.type === 'purchase' ? 'شراء' : 'استرجاع شراء', emp: pu.employeeName,
        party: pu.supplierName || '—',
        qty: pu.type === 'purchase' ? it.qty : -it.qty, qtyBase: pu.type === 'purchase' ? it.qtyBase : -it.qtyBase,
        price: it.buyPrice, docType: 'purchase', docId: pu.id });
    }));
    /* سجل التعديلات اليدوية على العدد (جرد افتتاحي + تعديل العدد) — يُسجَّل مع كل حفظ للصنف */
    (p.stockLog || []).forEach(g => all.push({ ts: g.ts, date: dateStr(g.ts),
    kind: BONUS_KINDS[g.kind] || 'تعديل عدد', note: g.note || '', emp: g.empName || '—',
      party: '', qty: g.delta, qtyBase: g.delta, price: 0, docType: null, docId: null }));
    all.sort((a, b) => a.ts - b.ts);

    /* ★ الرصيد الافتتاحي الصحيح = المخزون الحالي ناقص مجموع كل الحركات (بلا أي ترشيح بالتاريخ) */
    const initial = Math.round(((p.stockBase || 0) - all.reduce((s, m) => s + m.qtyBase, 0)) * 100) / 100;

    /* الرصيد التراكمي يُحسب عبر كل الحركات، ثم يُعرض ما يقع داخل الفترة فقط */
    let cum = initial;
    const shown = [];
    const kindOk = m => {
      const g = st.f.kind || 'all';
      if (g === 'all') return true;
      if (g === 'buy') return m.kind === 'شراء' || m.kind === 'استرجاع شراء';
      return m.kind === 'بيع' || m.kind === 'استرجاع بيع';
    };
    all.forEach(m => { cum += m.qtyBase; if (kindOk(m) && (!st.f.from || m.date >= st.f.from) && (!st.f.to || m.date <= st.f.to)) shown.push({ ...m, cum }); });

    /* الوحدة الأساسية للعرض = الباكيت (الوحدة الكبرى)؛ الشريط يظهر ككسر عشري منه */
    const bf = baseFactor(p) || 1;
    const topName = p.units[0].name;
    const pk = v => (Math.round(v / bf * 1000) / 1000 || 0).toLocaleString('en-US', { maximumFractionDigits: 3 });
    const signed = v => (v > 0 ? '+' : '') + pk(v);
    const kindCls = k => k === 'بيع' ? 'g' : (k === 'شراء' || k === 'جرد') ? 'b' : k === 'تعديل عدد' ? 'amber' : (k === 'رصيد افتتاحي' || k === 'تغيير اسم' || k === 'تراجع تلف/إكسباير') ? 'n' : 'r';
    const dash = () => h('span', { class: 'mv-dash' }, '—');

    movBox.innerHTML = '';
    const tbody = h('tbody');
    if (initial) tbody.append(h('tr', { class: 'mv-open' },
      h('td', {}, dash()),
      h('td', {}, dash()),
      h('td', {}, h('span', { class: 'badge n mv-kind' }, 'رصيد افتتاحي')),
      h('td', {}, dash()),
      h('td', { class: 'mv-qty', title: `${fmt(initial)} ${smallUnitName(p)}` }, pk(initial)),
      h('td', { class: 'td-num' }, dash()),
      h('td', { class: 'mv-cum' }, pk(initial)),
      h('td', {}, '')));
    shown.forEach(m => {
      const isName = m.kind === 'تغيير اسم';
      const empName = m.emp || '—';
      tbody.append(h('tr', {},
        h('td', { class: 'mv-emp' }, h('span', { class: 'mv-avatar' }, empName.charAt(0)), h('span', {}, empName)),
        h('td', { class: 'mv-when' }, h('b', {}, `${DAYS[new Date(m.ts).getDay()]} ${fmtDate(m.ts)}`), h('small', {}, fmtTime(m.ts))),
        h('td', {}, h('span', { class: 'badge mv-kind ' + kindCls(m.kind) }, m.kind)),
        h('td', {}, m.docType ? m.party : (m.note ? h('small', { class: 'mv-note' }, m.note) : dash())),
        h('td', { class: 'mv-qty ' + (isName ? '' : m.qtyBase >= 0 ? 'up' : 'down'), title: isName ? null : `${fmt(m.qtyBase)} ${smallUnitName(p)}` }, isName ? '—' : signed(m.qtyBase)),
        h('td', { class: 'td-num' }, m.docType && Number.isFinite(+m.price) ? fmt(m.price) : dash()),
        h('td', { class: 'mv-cum' }, pk(m.cum)),
        h('td', {}, m.docId ? h('div', { class: 'mv-act' },
          h('button', { class: 'icon-btn view', html: icon('eye'), title: 'عرض القائمة',
            onclick: () => {
              if (m.docType === 'purchase') return openTab('editpurch', { purchaseId: m.docId, readonly: true });
              const doc = state.sales.find(s => s.id === m.docId);
              if (doc) viewSaleModal(doc); else toast('القائمة غير موجودة', 'r');
            } }),
          h('button', { class: 'icon-btn edit', html: icon('edit'), title: 'فتح القائمة للتعديل',
            onclick: () => openTab(m.docType === 'sale' ? 'editsale' : 'editpurch', m.docType === 'sale' ? { saleId: m.docId } : { purchaseId: m.docId }) })) : '')));
    });
    movBox.append(h('div', { class: 'tbl-scroll' }, h('table', { class: 'tbl mov-tbl' },
      h('thead', {}, h('tr', {}, h('th', {}, 'الحساب / الموظف'), h('th', {}, 'التاريخ والوقت'),
        h('th', {}, (() => {
          const g = st.f.kind || 'all';
          const label = g === 'buy' ? 'نوع الحركة: شراء' : g === 'sell' ? 'نوع الحركة: بيع' : 'نوع الحركة';
          const title = g === 'all' ? 'انقر للترشيح: الشراء فقط (يشمل استرجاع الشراء)'
            : g === 'buy' ? 'انقر للترشيح: البيع فقط (يشمل استرجاع البيع)'
            : 'انقر لإلغاء الترشيح وعرض كل الحركات';
          return h('button', { type: 'button', class: 'th-filter' + (g === 'all' ? '' : ' on'), title,
            onclick: () => { st.f.kind = g === 'all' ? 'buy' : g === 'buy' ? 'sell' : 'all'; drawMov(); } },
            label, h('span', { class: 'th-filter-ic', html: icon('filter') }));
        })()),
        h('th', {}, 'الزبون / المذخر'),
        h('th', {}, `العدد (${topName})`), h('th', {}, 'السعر'), h('th', {}, `العدد المتراكم (${topName})`), h('th', {}, 'الإجراء'))), tbody)));
    if (!shown.length) movBox.append(h('div', { class: 'empty-note' }, 'لا حركات لهذا الصنف في الفترة المحددة'));
  }
  drawMov();
  tab.el.append(page);
}

/* إضافة مذخر مع رصيد افتتاحي (دين سابق قبل النظام) — موحّدة لكل الأزرار */
function openAddSupplierModal(onDone) {
  const nameInp = h('input', { placeholder: 'اسم المذخر / الشركة' });
  const debtInp = moneyInput({ min: 0, placeholder: '0' });
  openModal({
    title: 'إضافة مذخر جديد', icon: 'suppliers',
    body: h('div', { class: 'form-grid' },
      h('div', { class: 'f-field full' }, h('label', {}, 'اسم المذخر ', h('span', { class: 'req' }, '*')), nameInp),
      h('div', { class: 'f-field full' }, h('label', {}, 'الرصيد الافتتاحي — دين سابق علينا (اختياري)'), debtInp,
        h('div', { class: 'f-hint' }, 'إن كان للمذخر دين قديم قبل النظام فأدخله هنا؛ يظهر في كشف الحساب كرصيد افتتاحي ويُحسب ضمن الدين المتراكم'))),
    actions: [
      { label: 'إلغاء', cls: 'n', onClick: c => c() },
      { label: 'إضافة', cls: 'g', icon: 'check', big: true, onClick: async c => {
        const name = nameInp.value.trim();
        if (!name) return toast('أدخل اسم المذخر', 'r');
        const opening = num(debtInp.value);
        const acc = me() || { id: null, name: '—' };
        const now = Date.now();
        const s = { id: uid(), name, debt: opening, openingDebt: opening, createdAt: now,
          openingDebtHistory: opening ? [{ id: uid(), previousOpening: 0, newOpening: opening, reason: 'رصيد افتتاحي عند إنشاء المذخر',
            employeeId: acc.id, employeeName: acc.name, at: now, date: dateStr(now), time: timeStr(now) }] : [] };
        await save('suppliers', s);
        c();
        toast(`تمت إضافة المذخر «${name}»${opening ? ` برصيد افتتاحي ${fmt(opening)} ${cur()}` : ''}`);
        if (onDone) onDone(s);
      } },
    ],
  });
  nameInp.focus();
}

function supplierOpeningHistoryPanel(sup) {
  const history = Array.isArray(sup.openingDebtHistory) ? sup.openingDebtHistory : [];
  const rows = history.length
    ? history.slice(-10).reverse().map(entry => h('div', { class: 'recon-decision' },
        h('b', {}, `${fmtDate(entry.at)} ${fmtTime(entry.at)} • ${entry.employeeName || '—'}`),
        h('p', {}, `من ${fmt(entry.previousOpening || 0)} إلى ${fmt(entry.newOpening || 0)} ${cur()} • ${entry.reason || 'بلا سبب'}`)))
    : [h('div', { class: 'recon-muted' }, 'لا توجد تعديلات سابقة مسجلة')];
  return h('details', { class: 'recon-details' }, h('summary', {}, `سجل تعديلات الرصيد (${history.length})`), ...rows);
}

/* ★ تعديل رصيد المجهز يدوياً: الفرق يُسجَّل في الرصيد الافتتاحي ثم يُعاد حساب الدين المتراكم كاملاً */
function openSupplierBalanceModal(sup, onDone) {
  const balInp = moneyInput({ value: sup.debt || 0 });
  const reasonInp = h('textarea', { class: 'recon-reason', placeholder: 'سبب التصحيح: سند، كشف ورقي، جرد، أو خطأ افتتاحي…', maxlength: 1000 });
  const history = Array.isArray(sup.openingDebtHistory) ? sup.openingDebtHistory : [];
  const error = h('div', { class: 'recon-reason-error', hidden: true }, 'اكتب سبباً واضحاً قبل تعديل الرصيد (4 أحرف على الأقل).');
  openModal({
    title: `تعديل الرصيد — ${sup.name}`, icon: 'edit',
    body: h('div', { class: 'form-grid' },
      h('div', { class: 'f-field full' }, h('div', { class: 'sum-card r', style: { textAlign: 'center' } }, h('label', {}, 'الرصيد الحالي'), h('b', {}, `${fmt(sup.debt || 0)} ${cur()}`))),
      h('div', { class: 'f-field full' }, h('label', {}, 'الرصيد الجديد الصحيح ', h('span', { class: 'req' }, '*')), balInp,
        h('div', { class: 'f-hint' }, 'يُصحَّح عبر الرصيد الافتتاحي مع إعادة حساب كامل السجل — موجب = دين علينا، سالب = رصيد لنا')),
      h('div', { class: 'f-field full' }, h('label', {}, 'سبب التصحيح ', h('span', { class: 'req' }, '*')), reasonInp, error),
      h('div', { class: 'f-field full' }, supplierOpeningHistoryPanel(sup))),
    actions: [
      { label: 'إلغاء', cls: 'n', onClick: c => c() },
      { label: 'حفظ الرصيد', cls: 'g', icon: 'check', big: true, onClick: async c => {
        const target = num(balInp.value), reason = reasonInp.value.trim();
        if (reason.length < 4) { error.hidden = false; reasonInp.focus(); return toast('اكتب سبب تعديل الرصيد', 'r'); }
        const previousOpening = +sup.openingDebt || 0;
        const newOpening = previousOpening + (target - (+sup.debt || 0));
        if (newOpening === previousOpening) { c(); return toast('لا تغيير في الرصيد', 'b'); }
        await ActionHistory.perform('تعديل رصيد مذخر', null, async () => {
          const acc = me() || { id: null, name: '—' }, now = Date.now();
          sup.openingDebt = newOpening;
          const entries = Array.isArray(sup.openingDebtHistory) ? sup.openingDebtHistory : [];
          entries.push({ id: uid(), previousOpening, newOpening, reason, employeeId: acc.id, employeeName: acc.name, at: now, date: dateStr(now), time: timeStr(now) });
          sup.openingDebtHistory = entries.slice(-100);
          await save('suppliers', sup);
          await recomputeSupplierDebt(sup.id);
          c(); if (onDone) onDone();
          toast(`عُدّل رصيد «${sup.name}» إلى ${fmt(sup.debt || 0)} ${cur()} وسُجِّل السبب`);
        });
      } },
    ],
  });
  setTimeout(() => { balInp.focus(); balInp.select(); }, 60);
}

/* ───────────────────────── 22) حسابات المجهزين ───────────────────────── */
function renderSuppliers(tab) {
  const page = h('div', { class: 'page' });
  page.append(h('div', { class: 'page-head' },
    h('div', { class: 'page-title' }, h('span', { html: icon('suppliers') }), 'حسابات مجهزين'),
    h('div', { class: 'spacer' }),
        h('button', { class: 'btn b', onclick: () => ReceiptReader.open({}) }, h('span', { html: icon('receipt') }), 'قارئ وصل التسديد'),
        h('button', { class: 'btn g', onclick: () => openAddSupplierModal(() => renderTabContent(tab)) }, h('span', { html: icon('plus') }), 'إضافة مذخر')));
  const bodyBox = h('div', { class: 'page-body' });
  const tbody = h('tbody');
  state.suppliers.filter(s => !s.deleted).forEach(s => tbody.append(h('tr', {},
    h('td', { class: 'td-name' }, s.name),
    h('td', { class: 'td-num', style: { color: (s.debt || 0) > 0 ? 'var(--red)' : 'var(--green)', fontWeight: 900, fontSize: '15px' },
      title: (() => { const h = Array.isArray(s.openingDebtHistory) ? s.openingDebtHistory : []; const l = h[h.length - 1];
        return `رصيد افتتاحي: ${fmt(s.openingDebt || 0)} ${cur()} • سجل: ${h.length}${l ? `\nآخر تصحيح: ${fmtDate(l.at)} ${fmtTime(l.at)} • ${l.employeeName || '—'} • ${l.reason || '—'}` : ''}`; })() }, animSpan(s.debt || 0, ' ' + cur())),
    h('td', { class: 'td-num' }, s.lastPurchase ? fmt(s.lastPurchase.amount) : '—'),
    h('td', { class: 'mono' }, s.lastPurchase ? fmtDate(s.lastPurchase.ts) : '—'),
    h('td', { class: 'td-num', style: { color: 'var(--green)' } }, s.lastPayment ? fmt(s.lastPayment.amount) : '—'),
    h('td', { class: 'mono' }, s.lastPayment ? fmtDate(s.lastPayment.ts) : '—'),
    h('td', {}, h('div', { class: 'row-act' },
      h('button', { class: 'btn g', style: { padding: '8px 16px', fontSize: '13px' }, onclick: () => openPaymentModal(s.id) }, h('span', { html: icon('cash') }), 'تسديد'),
      h('button', { class: 'btn b', style: { padding: '8px 16px', fontSize: '13px' }, title: 'وصولات التسديد المحفوظة في السحابة لهذا المذخر', onclick: () => ReceiptReader.browser({ supplierId: s.id }) }, h('span', { html: icon('eye') }), 'الوصولات'),
      h('button', { class: 'btn b', style: { padding: '8px 16px', fontSize: '13px' }, onclick: () => openSupplierBalanceModal(s, () => renderTabContent(tab)) }, h('span', { html: icon('edit') }), 'تعديل الرصيد'),
      h('button', { class: 'icon-btn del', title: 'حذف المذخر', html: icon('trash'), onclick: async () => {
        const yes = await confirmBox(`حذف المذخر «${s.name}»؟ (تبقى قوائمه محفوظة)`, { danger: true, okLabel: 'حذف' });
        if (yes) await ActionHistory.perform('حذف مذخر', tab, async () => { s.deleted = true; await save('suppliers', s); renderTabContent(tab); });
      } }))),
  )));
  bodyBox.append(h('div', { class: 'tbl-scroll' }, h('table', { class: 'tbl' },
    h('thead', {}, h('tr', {}, h('th', {}, 'اسم المذخر'), h('th', {}, 'الدين المتراكم'), h('th', {}, 'آخر عملية شراء'), h('th', {}, 'تاريخها'), h('th', {}, 'آخر تسديد'), h('th', {}, 'تاريخه'), h('th', {}, 'إجراء'))), tbody)));
  if (!state.suppliers.filter(s => !s.deleted).length) bodyBox.append(h('div', { class: 'empty-note' }, 'لا مذخرين بعد — أضفهم من الزر أعلاه أو من قائمة الشراء'));
  page.append(bodyBox);
  tab.el.append(page);
}
function openPaymentModal(supplierId) {
  let kind = 'payment'; // payment = تسديد (ينزل الدين) | deposit = إيداع (يرفع الرصيد لصالحنا)
  const supSel = h('select', { style: { width: '100%', border: '1.5px solid var(--line)', borderRadius: '12px', padding: '11px 14px', fontWeight: 800, outline: 'none' } },
    state.suppliers.filter(s => !s.deleted).map(s => h('option', { value: s.id, selected: s.id === supplierId }, s.name)));
  const debtEl = h('b', { style: { fontSize: '26px', color: 'var(--red)' } }, '0');
  const afterEl = h('b', { style: { fontSize: '17px' } }, '0');
  const amtInp = moneyInput({ min: 0, placeholder: '0' });
  const discAmt = moneyInput({ min: 0, placeholder: '0' });
  const discPct = h('input', { type: 'number', min: 0, placeholder: '0', style: { width: '80px' } });
  const rrBox = h('div', { class: 'f-field full' });   /* شريط الوصل المقروء — يملأه ReceiptReader */
  function current() { return (findSup(supSel.value) || { debt: 0 }).debt || 0; }
  function recalc(fromPct) {
    const amt = num(amtInp.value);
    if (fromPct) discAmt.value = Math.round(amt * num(discPct.value) / 100);
    else discPct.value = amt ? Math.round(num(discAmt.value) / amt * 1000) / 10 : 0;
    const total = amt + num(discAmt.value);
    const after = kind === 'payment' ? current() - total : current() - amt;
    animNum(afterEl, after, ' ' + cur());
    afterEl.style.color = after > 0 ? 'var(--red)' : 'var(--green)';
    animNum(debtEl, current(), ' ' + cur());
  }
  function applyPending() {
    const strip = window.ReceiptReader ? ReceiptReader.pendingStrip(supSel.value) : null;
    rrBox.textContent = '';
    if (strip) rrBox.append(strip);
    const p = window.ReceiptReader ? ReceiptReader.pendingFor(supSel.value) : null;
    if (!p) return;
    if (p.info.paid != null) amtInp.value = p.info.paid;
    if (p.info.discount != null) discAmt.value = p.info.discount;
  }
  supSel.addEventListener('change', () => { applyPending(); recalc(); });
  amtInp.addEventListener('input', () => recalc(true));
  discPct.addEventListener('input', () => recalc(true));
  discAmt.addEventListener('input', () => recalc(false));
  const kindBtns = h('div', { class: 'pay-row' },
    h('button', { class: 'pay-btn cash', style: { height: '46px', fontSize: '14px' }, onclick: function () { kind = 'payment'; selKind(this); recalc(); } }, 'تسديد (تخفيض الدين)'),
    h('button', { class: 'pay-btn electronic', style: { height: '46px', fontSize: '14px', opacity: .55 }, onclick: function () { kind = 'deposit'; selKind(this); recalc(); } }, 'إيداع (دفعة مقدمة)'));
  function selKind(btn) { $$('.pay-btn', kindBtns).forEach(b => b.style.opacity = .55); btn.style.opacity = 1; }
  openModal({
    title: 'تسديد المذخر', icon: 'cash', wide: true,
    body: h('div', { class: 'form-grid' },
      h('div', { class: 'f-field full' }, h('label', {}, 'المذخر'), supSel),
      rrBox,
      h('div', { class: 'f-field full' }, h('div', { class: 'sum-card r', style: { textAlign: 'center' } }, h('label', {}, 'الدين المتراكم الحالي'), debtEl)),
      h('div', { class: 'f-field full' }, kindBtns),
      h('div', { class: 'f-field' }, h('label', {}, 'المبلغ المسدد ', h('span', { class: 'req' }, '*')), amtInp),
      h('div', { class: 'f-field' }, h('label', {}, 'الخصم الحاصل'), h('div', { class: 'input-group' }, discAmt, discPct, h('span', { style: { alignSelf: 'center', fontWeight: 900 } }, '%'))),
      h('div', { class: 'f-field full' }, h('div', { class: 'sum-card n', style: { textAlign: 'center' } }, h('label', {}, 'الدين بعد العملية'), afterEl))),
    actions: [
      { label: 'إلغاء', cls: 'n', onClick: c => c() },
      { label: 'قارئ وصل التسديد', cls: 'b', icon: 'receipt', onClick: c => { const sid = supSel.value; c(); ReceiptReader.open({ supplierId: sid }); } },
      { label: 'تنفيذ وحفظ', cls: 'g', icon: 'check', big: true, onClick: async c => ActionHistory.perform('حفظ تسديد مذخر', null, async () => {
        const amt = num(amtInp.value);
        if (!amt) return toast('أدخل المبلغ المسدد', 'r');
        const sup = findSup(supSel.value);
        const ts = Date.now(); const acc = me();
        const payDoc = { id: uid(), supplierId: sup.id, supplierName: sup.name, amount: amt, discount: num(discAmt.value),
          kind, employeeId: acc.id, employeeName: acc.name, ts, date: dateStr(ts), time: timeStr(ts) };
        sup.debt = kind === 'payment' ? (sup.debt || 0) - (amt + payDoc.discount) : (sup.debt || 0) - amt;
        payDoc.debtAfter = sup.debt;
        if (kind === 'payment') sup.lastPayment = { amount: amt, ts };
        if (window.ReceiptReader) await ReceiptReader.attachIfPending(payDoc);   /* الصورة والأرقام تُرفق قبل الحفظ لا بعده */
        await save('payments', payDoc);
        await save('suppliers', sup);
        c(); refreshActiveTab();
        toast(`تمت العملية — الدين الحالي: ${fmt(sup.debt)} ${cur()}`);
      }) },
    ],
  });
  applyPending();
  recalc();
  amtInp.focus();
}

/* ───────────────────────── 22-ب) الديون — حسابات الزبائن الآجلة ─────────────────────────
   كل زبون بيع له آجل له حساب: دينه المتراكم + تسديد يُنقص الدين ويوزَّع على فواتيره من الأقدم أولاً */
function renderDebts(tab) {
  const st = tab.state;
  st.q = st.q || '';
  const page = h('div', { class: 'page' });
  const qInp = h('input', { placeholder: 'ابحث باسم الزبون أو هاتفه…', value: st.q, autocomplete: 'off', style: { flex: 1, border: 'none', outline: 'none', fontWeight: 800 } });
  qInp.addEventListener('input', () => { st.q = qInp.value; draw(); });
  page.append(h('div', { class: 'page-head' },
    h('div', { class: 'page-title' }, h('span', { html: icon('dollar') }), 'الديون — حسابات الآجل'),
    h('div', { class: 'spacer' }),
    h('div', { class: 'search-box', style: { height: '44px', maxWidth: '320px' } }, h('span', { html: icon('search') }), qInp)));
  const bodyBox = h('div', { class: 'page-body' });
  const footBox = h('div', { class: 'page-footer' });
  page.append(bodyBox, footBox);
  function draw() {
    const q = st.q.trim().toLowerCase();
    const rows = state.customers
      .filter(c => !c.deleted && (c.debt || 0) > 0)
      .filter(c => !q || String(c.name).toLowerCase().includes(q) || String(c.phone || '').includes(q))
      .sort((a, b) => (b.debt || 0) - (a.debt || 0));
    bodyBox.innerHTML = ''; footBox.innerHTML = '';
    const tbody = h('tbody');
    rows.forEach(c => {
      const lists = state.sales.filter(s => s.type === 'sale' && s.pay === 'credit' && s.customerId === c.id && (s.remaining || 0) > 0).sort((a, b) => a.ts - b.ts);
      tbody.append(h('tr', {},
        h('td', { class: 'td-name' }, c.name, c.phone ? h('small', {}, c.phone) : null),
        h('td', { class: 'td-num' }, lists.length),
        h('td', { class: 'mono' }, lists.length ? fmtDate(lists[0].ts) : '—'),
        h('td', { class: 'td-num', style: { color: 'var(--red)', fontWeight: 900, fontSize: '16px' } }, animSpan(c.debt || 0, ' ' + cur())),
        h('td', {}, h('div', { class: 'row-act' },
          h('button', { class: 'btn g', style: { padding: '8px 16px', fontSize: '13px' }, onclick: () => openCustomerPayModal(c, () => renderTabContent(tab)) }, h('span', { html: icon('cash') }), 'تسديد'),
          h('button', { class: 'btn b', style: { padding: '8px 16px', fontSize: '13px' }, onclick: () => openCustomerStatement(c) }, h('span', { html: icon('receipt') }), 'كشف حساب')))));
    });
    bodyBox.append(h('div', { class: 'tbl-scroll' }, h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {}, h('th', {}, 'الزبون'), h('th', {}, 'فواتير عليها متبقٍ'), h('th', {}, 'أقدم فاتورة'), h('th', {}, 'الدين المتراكم'), h('th', {}, 'إجراء'))), tbody)));
    if (!rows.length) bodyBox.append(h('div', { class: 'empty-note' }, q ? 'لا نتائج مطابقة للبحث' : 'لا ديون مستحقة — كل الزبائن مسدّدون'));
    const total = state.customers.filter(c => !c.deleted).reduce((s, c) => s + (c.debt || 0), 0);
    const debtors = state.customers.filter(c => !c.deleted && (c.debt || 0) > 0).length;
    footBox.append(
      h('div', { class: 'sum-card n' }, h('label', {}, 'زبائن عليهم دين'), h('b', {}, animSpan(debtors))),
      h('div', { class: 'sum-card big' }, h('label', {}, 'إجمالي الديون المستحقة'), h('b', {}, animSpan(total, ' ' + cur()))));
  }
  draw();
  tab.el.append(page);
}

/* تسديد دين زبون: لا يقبل أكثر من الدين، ويُوزَّع على فواتيره الآجلة من الأقدم للأحدث */
function openCustomerPayModal(cust, onDone) {
  const amtInp = moneyInput({ min: 0, placeholder: '0' });
  const debtEl = h('b', { style: { fontSize: '26px', color: 'var(--red)' } }, `${fmt(cust.debt || 0)} ${cur()}`);
  const afterEl = h('b', { style: { fontSize: '17px' } }, `${fmt(cust.debt || 0)} ${cur()}`);
  const recalc = () => {
    const after = (cust.debt || 0) - num(amtInp.value);
    animNum(afterEl, after, ' ' + cur());
    afterEl.style.color = after > 0 ? 'var(--red)' : 'var(--green)';
    animNum(debtEl, cust.debt || 0, ' ' + cur());
  };
  amtInp.addEventListener('input', recalc);
  openModal({
    title: `تسديد دين — ${cust.name}`, icon: 'cash',
    body: h('div', { class: 'form-grid' },
      h('div', { class: 'f-field full' }, h('div', { class: 'sum-card r', style: { textAlign: 'center' } }, h('label', {}, 'الدين المتراكم الحالي'), debtEl)),
      h('div', { class: 'f-field full' }, h('label', {}, 'المبلغ المسدد ', h('span', { class: 'req' }, '*')), amtInp),
      h('div', { class: 'f-field full' }, h('div', { class: 'sum-card n', style: { textAlign: 'center' } }, h('label', {}, 'الدين بعد التسديد'), afterEl))),
    actions: [
      { label: 'إلغاء', cls: 'n', onClick: c => c() },
      { label: 'تنفيذ وحفظ', cls: 'g', icon: 'check', big: true, onClick: async c => ActionHistory.perform('حفظ تسديد زبون', null, async () => {
        let amt = num(amtInp.value);
        if (amt <= 0) return toast('أدخل المبلغ المسدد', 'r');
        if (amt > (cust.debt || 0)) amt = cust.debt || 0; // لا يُقبل أكثر من الدين
        const ts = Date.now(); const acc = me();
        await save('payments', { id: uid(), customerId: cust.id, customerName: cust.name, amount: amt, kind: 'customer',
          employeeId: acc.id, employeeName: acc.name, ts, date: dateStr(ts), time: timeStr(ts) });
        let left = amt;
        const openSales = state.sales.filter(s => s.type === 'sale' && s.pay === 'credit' && s.customerId === cust.id && (s.remaining || 0) > 0).sort((a, b) => a.ts - b.ts);
        for (const s of openSales) {
          if (left <= 0) break;
          const cut = Math.min(s.remaining, left);
          s.remaining -= cut; left -= cut;
          await save('sales', s);
        }
        cust.debt = (cust.debt || 0) - amt;
        await save('customers', cust);
        c(); if (onDone) onDone();
        toast(`تم تسديد ${fmt(amt)} ${cur()} من دين «${cust.name}» — المتبقي: ${fmt(cust.debt || 0)} ${cur()}`);
      }) },
    ],
  });
  recalc();
  setTimeout(() => amtInp.focus(), 60);
}

/* كشف حساب زبون: كل فواتيره الآجلة وتسديداته برصيد متراكم متحرك */
function openCustomerStatement(cust) {
  const evs = [];
  state.sales.filter(s => s.type === 'sale' && s.pay === 'credit' && s.customerId === cust.id)
    .forEach(s => evs.push({ ts: s.ts, kind: 'sale', doc: s, amount: (s.net || 0) - (s.paid || 0) }));
  state.payments.filter(p => p.kind === 'customer' && p.customerId === cust.id && !p.deleted)
    .forEach(p => evs.push({ ts: p.ts, kind: 'pay', doc: p, amount: p.amount }));
  evs.sort((a, b) => a.ts - b.ts);
  let run = 0; evs.forEach(e => { run += e.kind === 'sale' ? e.amount : -e.amount; e.after = run; });
  const tbody = h('tbody');
  evs.forEach(e => tbody.append(h('tr', {},
    h('td', {}, h('span', { class: 'badge ' + (e.kind === 'sale' ? 'r' : 'g') }, e.kind === 'sale' ? 'فاتورة آجلة' : 'تسديد')),
    h('td', { class: 'mono' }, fmtDate(e.ts)), h('td', { class: 'mono' }, fmtTime(e.ts)),
    h('td', {}, e.doc.employeeName || '—'),
    h('td', { class: 'td-num', style: { color: e.kind === 'sale' ? 'var(--red)' : 'var(--green)' } }, `${e.kind === 'sale' ? '+' : '−'} ${fmt(e.amount)}`),
    h('td', { class: 'td-num', style: { fontWeight: 900, color: e.after > 0 ? 'var(--red)' : 'var(--green)' } }, fmt(e.after)))));
  const statementModal = openModal({
    title: `كشف حساب — ${cust.name}`, icon: 'receipt', xwide: true,
    body: h('div', {},
      h('div', { class: 'sum-card r', style: { textAlign: 'center', marginBottom: '14px' } }, h('label', {}, 'الدين المتراكم الحالي'), h('b', {}, animSpan(cust.debt || 0, ' ' + cur()))),
      evs.length ? h('div', { class: 'tbl-scroll' }, h('table', { class: 'tbl' },
        h('thead', {}, h('tr', {}, h('th', {}, 'العملية'), h('th', {}, 'التاريخ'), h('th', {}, 'الوقت'), h('th', {}, 'الموظف'), h('th', {}, 'المبلغ'), h('th', {}, 'الرصيد المتراكم'))), tbody))
        : h('div', { class: 'empty-note' }, 'لا حركات آجلة لهذا الزبون بعد')),
  });
  requestAnimationFrame(() => {
    const scroll = statementModal.box.querySelector('.tbl-scroll');
    if (scroll) scroll.scrollTop = scroll.scrollHeight;
  });
}

/* ───────────────────────── 23) الإعدادات ───────────────────────── */
function renderSettings(tab) {
  const st = tab.state;
  st.section = st.section || 'profile';
  const acc = me();
  const page = h('div', { class: 'page', style: { overflowY: 'auto' } });
  page.append(h('div', { class: 'page-head' }, h('div', { class: 'page-title' }, h('span', { html: icon('settings') }), 'الإعدادات')));
    const SECTIONS = [['markolo','ماركولو'],['profile','حسابي'],['pharmacy','الصيدلية والنظام'],['printer','الطابعة والملصقات'],['studio','استوديو التصميم'],['accounts','إدارة الحسابات'],['companies','الشركات'],['scankeys','مفاتيح الماسح'],['ai','مفاتيح الذكاء الاصطناعي'],['backup','النسخ الاحتياطي']];
    const qeChip = h('div', { class: 'set-chip', style: { border: '1.5px solid var(--green)', color: 'var(--green)', fontWeight: '900' },
      title: 'تبقى مفتوحة بمحتواها حتى بعد التصغير — تفتحها من هنا في أي وقت',
      onclick: () => {
        if (typeof QuickEntry === 'undefined') return toast('ملف quick-entry.js غير محمّل — أرجع سطر تحميله في index.html', 'r');
        QuickEntry.open();
      } }, 'الإدخال السريع');
    const nav = h('div', { class: 'settings-nav' }, SECTIONS // الصلاحيات مفتوحة: كل الحسابات ترى كل الأقسام حالياً (بطلبك)
    .map(([k, l]) => h(k === 'markolo' ? 'button' : 'div', { type: k === 'markolo' ? 'button' : null, class: 'set-chip' + (st.section === k ? ' active' : ''), onclick: () => { st.section = k; renderTabContent(tab); } }, l)), qeChip);
  page.append(nav);
  const box = h('div', { class: 'page-body', style: { padding: '20px', overflowY: 'auto' } });
  page.append(box);

  if (st.section === 'markolo') {
    if (window.Markolo) window.Markolo.renderSettings(box);
    else box.append(h('div', { class: 'empty-note' }, 'تعذّر تحميل ماركولو. أعد فتح التطبيق.'));
  }
  else if (st.section === 'profile') {
    const nameInp = h('input', { value: acc.name });
        const passInp = h('input', { type: 'password', placeholder: 'اتركه فارغاً لإبقاء الحالية', autocomplete: 'new-password', dir: 'ltr' });
    const fileInp = h('input', { type: 'file', accept: 'image/*' });
    let photo = acc.photo;
        const apInner = h('div', { class: 'ap-inner' }, avatarNode(acc));
        fileInp.addEventListener('change', () => readAvatarFile(fileInp, data => {
      photo = data; apInner.innerHTML = ''; apInner.append(avatarNode({ photo, gender: acc.gender }));
    }));
    box.append(h('div', { class: 'form-grid', style: { maxWidth: '560px' } },
      h('div', { class: 'f-field full' }, h('div', { class: 'avatar-preview' },
        h('div', { class: 'ap-frame' }, apInner, h('label', { class: 'ap-edit', html: icon('camera') }, fileInp)))),
      h('div', { class: 'f-field' }, h('label', {}, 'اسم الحساب'), nameInp),
      h('div', { class: 'f-field' }, h('label', {}, 'كلمة المرور'), passInp),
      h('div', { class: 'f-field full' },
                h('button', { class: 'btn g', onclick: async () => {
          const n = nameInp.value.trim(), pw = passInp.value;
          if (!n) return toast('أدخل اسم الحساب', 'r');
          await ActionHistory.perform('حفظ بيانات الحساب', tab, async () => {
            acc.name = n; acc.photo = photo;
            if (pw.trim()) await setPassword(acc, pw); // فارغ = لا تغيير على كلمة المرور
            await save('accounts', acc);
            renderTopbar(); toast('تم حفظ بيانات حسابك');
          });
        } }, h('span', { html: icon('check') }), 'حفظ التعديلات'))));
   }     
  else if (st.section === 'pharmacy') {
    const phInp = h('input', { value: state.settings.pharmacyName });
    const pctInp = h('input', { type: 'number', min: 0, value: state.settings.profitPct ?? 30 });
    const lowInp = h('input', { type: 'number', min: 0, value: state.settings.lowStock ?? 10 });
    const curInp = h('input', { value: state.settings.currency || 'د.ع' });
    box.append(h('div', { class: 'form-grid', style: { maxWidth: '620px' } },
      h('div', { class: 'f-field' }, h('label', {}, 'اسم الصيدلية'), phInp),
      h('div', { class: 'f-field' }, h('label', {}, 'العملة'), curInp),
      h('div', { class: 'f-field' }, h('label', {}, 'نسبة الربح الافتراضية %'), pctInp, h('div', { class: 'f-hint' }, 'تُطبق تلقائياً عند إضافة صنف جديد')),
      h('div', { class: 'f-field' }, h('label', {}, 'حد النواقص (بالوحدة الصغرى)'), lowInp, h('div', { class: 'f-hint' }, 'تنبيه عند بلوغ المخزون هذا الحد')),
      h('div', { class: 'f-field full' },
        h('button', { class: 'btn g', onclick: async () => {
          await ActionHistory.perform('حفظ إعدادات الصيدلية', tab, async () => {
            state.settings.pharmacyName = phInp.value.trim() || 'صيدلية درب الشفاء';
            state.settings.profitPct = num(pctInp.value);
            state.settings.lowStock = num(lowInp.value);
            state.settings.currency = curInp.value.trim() || 'د.ع';
            await save('settings', state.settings);
            renderTopbar(); renderSideNav(); toast('تم حفظ إعدادات النظام');
          });
        } }, h('span', { html: icon('check') }), 'حفظ الإعدادات'))));
  }
    else if (st.section === 'printer') {
    /* ★ إعدادات طابعة الملصقات: كل شيء من داخل التطبيق — الطباعة بعدها صامتة بضغطة واحدة */
    state.settings.printer = state.settings.printer || { name: '', w: 38, h: 25 };
    state.settings.invoicePrinter = state.settings.invoicePrinter || { name: '' };
    const pr = state.settings.printer;
    const invPr = state.settings.invoicePrinter;
    const prSel = h('select', {}, h('option', { value: '' }, '— الطابعة الافتراضية للنظام —'));
    const invPrSel = h('select', {}, h('option', { value: '' }, '— الطابعة الافتراضية للنظام —'));
    const statusEl = h('div', { class: 'f-hint' }, 'جارٍ قراءة طابعات النظام…');
    (async () => {
      if (!(window.desktop && window.desktop.print)) { statusEl.textContent = 'قائمة الطابعات متاحة داخل تطبيق سطح المكتب فقط'; return; }
      const list = await window.desktop.print.list();
      statusEl.textContent = list.length ? `تم العثور على ${list.length} طابعة في النظام` : 'لم يُعثر على أي طابعة مثبتة';
      list.forEach(x => prSel.append(h('option', { value: x.name, selected: pr.name === x.name },
        x.name + (x.isDefault ? ' (افتراضية)' : ''))));
      list.forEach(x => invPrSel.append(h('option', { value: x.name, selected: invPr.name === x.name },
        x.name + (x.isDefault ? ' (افتراضية)' : ''))));
    })();
    const wInp = h('input', { type: 'number', min: 20, max: 120, value: pr.w || 38 });
    const hInp = h('input', { type: 'number', min: 10, max: 120, value: pr.h || 25 });
    const savePr = () => ActionHistory.perform('حفظ إعدادات الطابعة', tab, async () => {
      pr.name = prSel.value; pr.w = num(wInp.value) || 38; pr.h = num(hInp.value) || 25;
      invPr.name = invPrSel.value;
      await save('settings', state.settings);
    });
    box.append(h('div', { class: 'form-grid', style: { maxWidth: '620px' } },
      h('div', { class: 'f-field full' }, h('label', {}, 'طابعة الملصقات (Xprinter)'), prSel, statusEl),
      h('div', { class: 'f-field' }, h('label', {}, 'عرض الملصق (مم)'), wInp),
      h('div', { class: 'f-field' }, h('label', {}, 'ارتفاع الملصق (مم)'), hInp),
      h('div', { class: 'f-field full' }, h('label', {}, 'طابعة الفواتير (80مم)'), invPrSel,
        h('div', { class: 'f-hint' }, 'تُطبع عليها فاتورة البيع المصمَّمة في «استوديو التصميم». التشغيل/الإيقاف من مفتاح الطباعة بجانب الخصم في نقطة البيع.')),
      h('div', { class: 'f-field full' }, h('div', { class: 'f-hint' },
        'لملصقاتك الحالية: العرض 38 والارتفاع 25. الاتجاه يُفرض عمودياً تلقائياً لكل ملصق — لن تُطبع صفحة عرضية ولن يُهدر أي ملصق. تأكد أيضاً أن مقاس الورق في تعريف الطابعة بويندوز هو 38×25مم.')),
      h('div', { class: 'f-field full', style: { display: 'flex', gap: '10px', flexWrap: 'wrap' } },
        h('button', { class: 'btn g', onclick: async () => { await savePr(); toast('حُفظت إعدادات الطابعة — الطباعة الآن صامتة دائماً'); } },
          h('span', { html: icon('check') }), 'حفظ إعدادات الطابعة'),
        h('button', { class: 'btn b', onclick: async () => { await savePr(); printBarcodeLabels('اختبار طباعة — ' + (state.settings.pharmacyName || ''), '000001', 1); } },
          h('span', { html: icon('print') }), 'طباعة ملصق تجريبي'),
        h('button', { class: 'btn b', onclick: async () => { await savePr(); printSaleInvoice(invDemoSale()); } },
          h('span', { html: icon('receipt') }), 'طباعة فاتورة تجريبية'),
        h('button', { class: 'btn n', onclick: () => { st.section = 'studio'; renderTabContent(tab); } },
          h('span', { html: icon('edit') }), 'فتح استوديو التصميم'))));
  }
  else if (st.section === 'accounts') {
    const list = h('div', {});
    state.accounts.filter(a => !a.deleted).forEach(a => list.append(h('div', { class: 'inv-mini', style: { display: 'flex', alignItems: 'center', gap: '12px' } },
            accountAvatar(a, 38),
      h('div', { style: { flex: 1 } }, h('b', {}, a.name), ' ', a.role === 'admin' ? h('span', { class: 'badge b' }, 'مدير') : h('span', { class: 'badge n' }, 'موظف')),
      h('button', { class: 'mini-btn blue', style: { flex: 'none' }, onclick: async () => {
                const pw = await promptBox(`كلمة مرور جديدة لـ «${a.name}» — أي طول مسموح`, { type: 'password' });
        if (pw) await ActionHistory.perform('تغيير كلمة مرور حساب', tab, async () => { await setPassword(a, pw); await save('accounts', a); toast('تم تغيير كلمة المرور'); });
      } }, 'تغيير كلمة المرور'),
      a.role !== 'admin' ? h('button', { class: 'mini-btn ' + (a.role === 'admin' ? 'n' : 'green'), style: { flex: 'none' }, onclick: async () => {
        await ActionHistory.perform('تغيير دور حساب', tab, async () => {
          a.role = a.role === 'admin' ? 'staff' : 'admin';
          await save('accounts', a); renderTabContent(tab);
        });
      } }, a.role === 'admin' ? 'إلغاء الإدارة' : 'جعله مديراً') : null,
      a.id !== acc.id ? h('button', { class: 'mini-btn red', style: { flex: 'none' }, onclick: async () => {
        const yes = await confirmBox(`حذف حساب «${a.name}» نهائياً؟`, { danger: true, okLabel: 'حذف' });
        if (yes) await ActionHistory.perform('حذف حساب', tab, async () => { a.deleted = true; await save('accounts', a); renderTabContent(tab); toast('تم حذف الحساب', 'b'); });
      } }, 'حذف') : h('span', { class: 'badge g' }, 'أنت'))));
    box.append(h('h4', { style: { fontWeight: 900, marginBottom: '12px' } }, 'الحسابات المسجلة'), list);
  }
    else if (st.section === 'companies') {
    if (!Array.isArray(state.settings.companies) || !state.settings.companies.length)
      state.settings.companies = DEFAULT_COMPANIES.map(c => ({ ...c }));
    const qInp = h('input', { placeholder: 'ابحث عن شركة…', style: { width: '100%', border: '1.5px solid var(--line)', borderRadius: '12px', padding: '11px 14px', fontWeight: 800, outline: 'none' } });
    const list = h('div', {});
    const drawList = () => {
      list.innerHTML = '';
      const q = qInp.value.trim().toLowerCase();
      const arr = state.settings.companies.filter(c => !q || c.name.toLowerCase().includes(q));
      if (!arr.length) { list.append(h('div', { class: 'empty-note' }, 'لا نتائج')); return; }
      arr.forEach(c => list.append(h('div', { class: 'inv-mini', style: { display: 'flex', alignItems: 'center', gap: '12px' } },
        h('span', { html: icon('store'), style: { display: 'flex', color: 'var(--blue)' } }),
        h('div', { style: { flex: 1 } }, h('b', {}, c.name),
          c.country ? h('small', { style: { color: 'var(--muted)', fontWeight: 700, display: 'block' } }, c.country) : null),
        h('button', { class: 'mini-btn blue', style: { flex: 'none' }, onclick: async () => {
          const v = await promptBox('اسم الشركة', { value: c.name });
          if (!v) return;
          await ActionHistory.perform('تعديل شركة', tab, async () => {
            c.name = v.trim();
            await save('settings', state.settings); drawList(); toast('حُفظ التعديل');
          });
        } }, 'تعديل'),
        h('button', { class: 'mini-btn red', style: { flex: 'none' }, onclick: async () => {
          const yes = await confirmBox(`حذف «${c.name}» من قائمة الشركات؟`, { danger: true, okLabel: 'حذف' });
          if (!yes) return;
          await ActionHistory.perform('حذف شركة', tab, async () => {
            state.settings.companies = state.settings.companies.filter(x => x.name !== c.name);
            await save('settings', state.settings); drawList(); toast('حُذفت الشركة', 'b');
          });
        } }, 'حذف'))));
    };
    qInp.addEventListener('input', drawList);
    box.append(h('div', { class: 'form-grid', style: { maxWidth: '640px' } },
      h('div', { class: 'f-field full' }, h('label', {}, 'قائمة الشركات المصنعة'), qInp),
      h('div', { class: 'f-field full' }, list),
      h('div', { class: 'f-field full' }, h('span', { class: 'f-hint' },
        `الإجمالي: ${state.settings.companies.length} شركة — أي شركة تكتبها في صفحة الصنف أو يكتشفها الماسح تُضاف هنا تلقائياً`))));
    drawList();
  }
  else if (st.section === 'scankeys') {
    if (typeof InvoiceScanner === 'undefined' || !InvoiceScanner.renderKeysPanel) box.append(h('div', { class: 'empty-note' }, 'ملف invoice-scanner.js غير محمّل — لا يمكن عرض مفاتيح الماسح.'));
    else InvoiceScanner.renderKeysPanel(box);
  }
  else if (st.section === 'ai') {
    AIHub.renderPanel(box);
    box.append(h('div', { class: 'kp-card', style: { marginTop: '16px', maxWidth: '940px' } },
      h('div', { class: 'kp-h' }, 'إعدادات الماسح الذكي'),
      h('div', { class: 'kp-info' }, 'مفاتيح الماسح ونماذجها والتدقيق المزدوج في خانة «مفاتيح الماسح» — كل المفاتيح هنا مشتركة مع هذا المركز ومحفوظة محلياً على الحاسوب وتصل لكل الأجهزة.'),
      h('div', { style: { display: 'flex', gap: '10px', marginTop: '10px', flexWrap: 'wrap' } },
        h('button', { class: 'btn g', onclick: () => { st.section = 'scankeys'; renderTabContent(tab); } }, h('span', { html: icon('camera') }), 'فتح خانة مفاتيح الماسح'),
        h('button', { class: 'btn b', onclick: () => { if (typeof QuickEntry !== 'undefined') QuickEntry.open(); } }, h('span', { html: icon('pill') }), 'فتح الإدخال السريع'))));
  }
  else if (st.section === 'studio') { renderDesignStudio(box); }
  else if (st.section === 'backup') {
    const backupStores = ['accounts','products','sales','purchases','suppliers','payments','customers','bonuses','wastes','stocktakes'];
    const fileInp = h('input', { type: 'file', accept: '.json', style: { display: 'none' } });
    fileInp.addEventListener('change', () => {
      const f = fileInp.files[0]; if (!f) return;
      const r = new FileReader();
      r.onload = async () => {
        try {
          const data = JSON.parse(r.result);
          await ActionHistory.perform('استعادة نسخة احتياطية', tab, async () => {
            const previous = {};
            for (const k of backupStores) {
              previous[k] = await DB.all(k);
              await DB.clear(k);
              if (Array.isArray(data[k])) await DB.bulk(k, data[k]);
            }
            if (data.settings) {
              previous.settings = await DB.all('settings');
              await DB.clear('settings');
              await DB.put('settings', data.settings);
            }
            await ActionHistory.reloadState();
            const jobs = [];
            for (const k of backupStores) {
              const next = new Map((Array.isArray(data[k]) ? data[k] : []).map(row => [String(row.id), row]));
              previous[k].filter(row => !next.has(String(row.id))).forEach(row => jobs.push(Sync.push(k, { id: row.id, deleted: true, updatedAt: Date.now() })));
              next.forEach(row => jobs.push(Sync.push(k, row)));
            }
            if (data.settings) jobs.push(Sync.push('settings', data.settings));
            await Promise.allSettled(jobs);
            tabs.slice().forEach(t => disposeTab(t, false));
            tabs = []; activeTabId = null;
            $('#content').innerHTML = ''; $('#tabs').innerHTML = '';
            if (!findAcc(state.session)) {
              state.session = null;
              $('#app').classList.add('hidden'); $('#login-screen').classList.remove('hidden');
              renderLogin(); tickLoginClock();
            } else {
              renderTopbar(); renderSideNav(); openTabRaw('pos');
            }
            toast('تمت الاستعادة — يمكنك التراجع عنها بـ Ctrl+Z', 'b');
          });
        } catch (e) { toast('ملف غير صالح', 'r'); }
      };
      r.readAsText(f);
    });
    box.append(h('div', { class: 'form-grid', style: { maxWidth: '560px' } },
      h('div', { class: 'f-field full' }, h('div', { class: 'sum-card g', style: { textAlign: 'center' } },
        h('label', {}, 'إحصائيات البيانات'),
        h('b', { style: { fontSize: '15px' } }, `${state.products.filter(p=>!p.deleted).length} صنف • ${state.sales.length} قائمة بيع • ${state.purchases.length} قائمة شراء • ${state.suppliers.filter(s=>!s.deleted).length} مذخر`))),
      h('div', { class: 'f-field full' }, h('button', { class: 'btn b big', onclick: async () => {
        const data = {};
        for (const k of backupStores) data[k] = await DB.all(k);
        data.settings = state.settings;
        const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
        const a = h('a', { href: URL.createObjectURL(blob), download: `نسخة-احتياطية-درب-الشفاء-${dateStr()}.json` });
        a.click();
        toast('تم تصدير النسخة الاحتياطية');
      } }, h('span', { html: icon('download') }), 'تصدير نسخة احتياطية كاملة')),
      h('div', { class: 'f-field full' }, h('button', { class: 'btn n big', onclick: () => fileInp.click() }, h('span', { html: icon('upload') }), 'استعادة من نسخة احتياطية'), fileInp),
            Sync.ready ? h('div', { class: 'f-field full' }, h('button', { class: 'btn g big', onclick: async () => {
        toast('جارٍ الرفع إلى السحابة…', 'b');
        const r = await Sync.uploadAll();
        if (r.code === 'not-ready') return toast('المزامنة غير جاهزة — لا اتصال بالسحابة', 'r');
        if (r.fail) return toast(`فشل رفع ${r.fail} من ${r.ok + r.fail} مستنداً — كود الخطأ: ${r.code}`, 'r');
        toast(`تم رفع ${r.ok} مستنداً إلى السحابة بنجاح`);
      } }, h('span', { html: icon('upload') }), 'رفع كل البيانات المحلية إلى السحابة')) : null));
  }
  tab.el.append(page);
}

/* ════════════════════════════════════════════════════════════════════
   استوديو تصميم الفاتورة — محرر مرئي لطابعات 80مم (ورق بطول مفتوح)
   الرأس والتذييل ثابتان، وجدول الأصناف يتمدد من الوسط بين خطّي «بداية/نهاية الجدول»
   ════════════════════════════════════════════════════════════════════ */
const INV_FONTS = ['Cairo','Alexandria','Tajawal','Almarai','Amiri','Changa','El Messiri','Noto Kufi Arabic','Lateef','Scheherazade New','Aref Ruqaa','Marhey'];
const INV_VARS = [
  ['pharmacyName','اسم الصيدلية'],['invNo','رقم الفاتورة'],['date','التاريخ'],['time','الوقت'],
  ['customerName','اسم الزبون'],['employeeName','الموظف'],['itemCount','عدد الأصناف'],
  ['subtotal','المجموع'],['discount','الخصم'],['net','المطلوب'],['paid','المدفوع'],['remaining','المتبقي']
];
const INV_COLS = [['التسلسل',7],['العلاج',26],['التعبئة',11],['العدد',9],['السعر',10],['المجموع',11]]; // العرض الكلي 74مم داخل ورقة 76مم

function invDefaultDesign() {
  let n = 0; const id = () => 'el' + Date.now().toString(36) + '_' + (n++);
  const txt = (t, y, size, bold, font, align) => ({ id: id(), t: 'text', x: 2, y, w: 76, h: Math.max(4, size * 0.55), txt: t, font: font || 'Cairo', size, bold: !!bold, color: '#111111', align: align || 'center' });
  const line = y => ({ id: id(), t: 'shape', shape: 'hline', x: 2, y, w: 76, h: 0.4, stroke: '#111111', fill: 'none', radius: 0 });
  return {
    pageW: 80, pageH: 92, tableTop: 33, tableBottom: 50, rowH: 6.5,
    elements: [
      txt('صيدلية درب الشفاء', 2, 15, true, 'Alexandria'),
      txt('{{date}}   {{time}}', 10.5, 9, false),
      txt('فاتورة رقم: {{invNo}}', 16, 9.5, true),
      txt('الزبون: {{customerName}}', 21.5, 9, false, 'Cairo', 'right'),
      txt('الكاشير: {{employeeName}}', 26.5, 9, false, 'Cairo', 'right'),
      line(31.8),
      line(51.4),
      txt('المجموع: {{subtotal}}', 52.6, 10, false, 'Cairo', 'right'),
      txt('الخصم: {{discount}}', 58.2, 10, false, 'Cairo', 'right'),
      txt('المطلوب: {{net}}', 63.8, 12.5, true, 'Alexandria', 'right'),
      txt('المدفوع: {{paid}}   المتبقي: {{remaining}}', 70.4, 9.5, false, 'Cairo', 'right'),
      line(76.4),
      txt('شكراً لثقتكم — نتمنى لكم دوام الصحة', 78, 9, false),
      txt('عدد الأصناف: {{itemCount}}', 84, 8.5, false),
    ]
  };
}
/* قراءة التصميم مع ترميم دفاعي (RTDB قد يحوّل مصفوفة العناصر إلى كائن مفهرس) */
function invDesign() {
  const raw = (state.settings && state.settings.invoiceDesign) || null;
  const d = (raw && typeof raw === 'object' && raw.elements) ? raw : invDefaultDesign();
  let els = d.elements; if (!Array.isArray(els)) els = els && typeof els === 'object' ? Object.values(els) : [];
  const cl = (v, lo, hi, df) => { v = +v; return isFinite(v) ? Math.min(hi, Math.max(lo, v)) : df; };
  const out = {
    pageW: cl(d.pageW, 50, 120, 80), pageH: cl(d.pageH, 40, 400, 92),
    tableTop: cl(d.tableTop, 4, 390, 33), tableBottom: cl(d.tableBottom, 6, 395, 50),
    rowH: cl(d.rowH, 4, 20, 6.5),
    elements: els.filter(e => e && typeof e === 'object').map(e => ({ ...e })),
  };
  if (out.tableBottom <= out.tableTop + 4) out.tableBottom = out.tableTop + 8;
  return out;
}
function invVarMap(sale) {
  const items = Array.isArray(sale.items) ? sale.items : [];
  const net = sale.net != null ? num(sale.net) : Math.max(0, (sale.subtotal || 0) - (sale.discount || 0));
  return {
    pharmacyName: (state.settings && state.settings.pharmacyName) || 'صيدلية درب الشفاء',
    invNo: String(sale.id || '').replace(/[^0-9a-zA-Z]/g, '').slice(-6).toUpperCase() || '—',
    date: sale.date || dateStr(sale.ts), time: fmtTime(sale.ts),
    customerName: sale.customerName || 'زبون نقدي', employeeName: sale.employeeName || '—',
    itemCount: items.length,
    subtotal: fmt(sale.subtotal || 0), discount: fmt(sale.discount || 0), net: fmt(net),
    paid: fmt(sale.paid != null ? sale.paid : net), remaining: fmt(sale.remaining || 0),
  };
}
/* بناء مستند الفاتورة: الرأس ثابت، التذييل ينزاح بمقدار تمدد الجدول، والطول مفتوح (قص تلقائي) */
function invBuildInvoice(sale) {
  const d = invDesign();
  const items = Array.isArray(sale.items) ? sale.items : [];
  const vals = invVarMap(sale);
  const fillVars = s => String(s == null ? '' : s).replace(/\{\{(\w+)\}\}/g, (m, k) => vals[k] != null ? esc(vals[k]) : m);
  const mm = n => (+n).toFixed(2) + 'mm';
  const tableH = d.rowH * (items.length + 1);
  const delta = Math.max(0, tableH - (d.tableBottom - d.tableTop)); // التمدد من الوسط فقط
  const elHtml = (e, yOff) => {
    const pos = `position:absolute;right:${mm(e.x || 0)};top:${mm((e.y || 0) + yOff)};width:${mm(e.w || 10)};height:${mm(e.h || 5)};box-sizing:border-box;`;
    if (e.t === 'img') return e.src ? `<img src="${esc(e.src)}" style="${pos}object-fit:contain;display:block" alt="">` : '';
    if (e.t === 'shape') {
      if (e.shape === 'hline') return `<div style="${pos}height:0;border-top:0.4mm solid ${esc(e.stroke || '#111')}"></div>`;
      if (e.shape === 'vline') return `<div style="${pos}width:0;border-right:0.4mm solid ${esc(e.stroke || '#111')}"></div>`;
      const rad = e.shape === 'ellipse' ? '50%' : (e.shape === 'rrect' ? mm(e.radius || 1.2) : '0');
      return `<div style="${pos}border:0.35mm solid ${esc(e.stroke || '#111')};border-radius:${rad};background:${e.fill && e.fill !== 'none' ? esc(e.fill) : 'transparent'}"></div>`;
    }
    return `<div style="${pos}font-family:'${esc(e.font || 'Cairo')}',sans-serif;font-size:${(+e.size || 9).toFixed(1)}pt;font-weight:${e.bold ? 800 : 400};color:${esc(e.color || '#111')};text-align:${e.align === 'right' ? 'right' : e.align === 'left' ? 'left' : 'center'};line-height:1.15;overflow:hidden;word-break:break-word">${fillVars(e.txt)}</div>`;
  };
  const center = e => (e.y || 0) + (e.h || 0) / 2;
  const header = d.elements.filter(e => center(e) < d.tableTop).map(e => elHtml(e, 0)).join('');
  const footer = d.elements.filter(e => center(e) >= d.tableBottom).map(e => elHtml(e, delta)).join('');
  /* جدول الأصناف: مستطيلات مدورة مرصوصة — العناوين بتعبئة غامقة قليلاً والخلايا رصاصي فاتح وكلها بتحديد أسود */
  const cellCss = `box-sizing:border-box;border:0.35mm solid #000;border-radius:1.1mm;margin:0.3mm;padding:0.4mm 0.6mm;display:flex;align-items:center;justify-content:center;text-align:center;overflow:hidden;line-height:1.1;font-size:8.5pt;font-family:'Cairo',sans-serif`;
  const rowHtml = (cells, hdr) => `<div style="display:flex;direction:rtl;height:${mm(d.rowH)}">${cells.map((c, i) =>
    `<div style="width:${mm(INV_COLS[i][1])};${cellCss};background:${hdr ? '#d9dee5' : '#f3f4f6'};font-weight:${hdr ? 800 : 400}">${c}</div>`).join('')}</div>`;
  let rowsHtml = rowHtml(INV_COLS.map(c => esc(c[0])), true);
  items.forEach((it, i) => {
    rowsHtml += rowHtml([String(i + 1), esc(it.name || ''), esc(it.unitName || ''), esc(fmt(it.qty)), esc(fmt(it.sale)), esc(fmt(it.total != null ? it.total : it.sale * it.qty))], false);
  });
  const table = `<div style="position:absolute;right:2mm;top:${mm(d.tableTop)};width:76mm">${rowsHtml}</div>`;
  const hMm = d.pageH + delta;
  const css = `*{margin:0;padding:0}html,body{background:#fff}.invpage{position:relative;width:${mm(d.pageW)};height:${mm(hMm)};background:#fff;direction:rtl;overflow:hidden}`;
  const body = `<div class="invpage">${header}${table}${footer}</div>`;
  const doc = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline' https://fonts.googleapis.com;font-src https://fonts.gstatic.com;img-src data:">
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;700;800;900&family=Alexandria:wght@700;800;900&family=Tajawal:wght@400;700;800&family=Almarai:wght@400;700;800&family=Amiri:wght@400;700&family=Changa:wght@400;700;800&family=El+Messiri:wght@400;700&family=Noto+Kufi+Arabic:wght@400;700;800&family=Lateef:wght@400;700&family=Scheherazade+New:wght@400;700&family=Aref+Ruqaa:wght@400;700&family=Marhey:wght@400;700&display=swap" rel="stylesheet">
<style>${css}</style></head><body>${body}</body></html>`;
  return { doc, body, css, hMm, wMm: d.pageW };
}
/* فاتورة تجريبية للمعاينة والاختبار */
function invDemoSale() {
  const ts = Date.now();
  return {
    id: 'demo123456', type: 'sale', ts, date: dateStr(ts),
    customerName: 'زبون تجريبي', employeeName: (me() || {}).name || 'الموظف',
    subtotal: 23500, discount: 500, net: 23000, paid: 20000, remaining: 3000,
    items: [
      { name: 'بنادول إكسترا 24 قرص', unitName: 'علبة', qty: 2, sale: 3000, total: 6000 },
      { name: 'أموكسيسيلين 500mg كبسول', unitName: 'شريط', qty: 1, sale: 4500, total: 4500 },
      { name: 'فيتامين C فوار 1000', unitName: 'قطعة', qty: 3, sale: 2500, total: 7500 },
      { name: 'شراب كحة للأطفال 120ml', unitName: 'قنينة', qty: 1, sale: 5500, total: 5500 },
    ],
  };
}
/* سقوط المتصفح: طباعة عبر نافذة النظام بمقاس صفحة ديناميكي 80مم × الطول المحسوب */
function browserPrintInvoice(bodyHtml, css, hMm, wMm) {
  const old = document.getElementById('print-root'); if (old) old.remove();
  const oldSt = document.getElementById('inv-print-style'); if (oldSt) oldSt.remove();
  const st = h('style', { id: 'inv-print-style' });
  st.textContent = `@page{size:${wMm}mm ${Math.ceil(hMm)}mm;margin:0}\n@media print{#print-root{display:block;position:absolute;inset:0}}\n#print-root{width:${wMm}mm}\n` + css;
  document.head.append(st);
  const root = h('div', { id: 'print-root', class: 'print-area' });
  root.innerHTML = bodyHtml;
  document.body.append(root);
  setTimeout(() => { window.print(); setTimeout(() => { root.remove(); st.remove(); }, 600); }, 150);
}
/* طباعة الفاتورة: صامتة على طابعة الفواتير المختارة داخل Electron، وتسقط على نافذة النظام عند الفشل */
function printSaleInvoice(sale) {
  try {
    const { doc, body, css, hMm, wMm } = invBuildInvoice(sale);
    const devName = ((state.settings && state.settings.invoicePrinter) || {}).name || '';
    if (window.desktop && window.desktop.print && typeof window.desktop.print.silent === 'function') {
      window.desktop.print.silent({ deviceName: devName, widthMm: wMm, heightMm: Math.ceil(hMm), qty: 1, html: doc })
        .then(r => { if (!r || !r.ok) { console.warn('invoice print:', r && r.reason); browserPrintInvoice(body, css, hMm, wMm); } })
        .catch(() => browserPrintInvoice(body, css, hMm, wMm));
      return;
    }
    browserPrintInvoice(body, css, hMm, wMm);
  } catch (err) { console.error(err); toast('تعذّرت طباعة الفاتورة', 'r'); }
}

/* المحرر المرئي: ورقة بيضاء على سطح رمادي — سحب/تحجيم/تكبير بعجلة Ctrl — تراجع/إعادة — خطّا الجدول قابلان للسحب */
function renderDesignStudio(host) {
  let d = invDesign();
  const tabId = host.closest('.tab-pane')?.dataset.tab;
  const studioTab = typeof tabs !== 'undefined' ? tabs.find(t => t.id === tabId) : null;
  const savedView = studioTab && studioTab.state && studioTab.state.designStudio || {};
  let zoom = Math.min(3, Math.max(0.5, +savedView.zoom || 1.35));
  let selId = d.elements.some(e => e.id === savedView.selId) ? savedView.selId : null;
  const PX = 96 / 25.4; /* بكسل لكل ملم */
  const mmpx = v => (v * PX * zoom) + 'px';

  host.innerHTML = '';
  host.style.padding = '0';
  host.style.overflow = 'hidden';

  const persist = async () => {
    state.settings.invoiceDesign = d;
    await DB.put('settings', state.settings);
    if (typeof Sync !== 'undefined' && Sync.push) Sync.push('settings', state.settings);
  };
  const edit = (label, work) => ActionHistory.perform(label, studioTab || null, async () => {
    const result = work();
    await persist();
    drawAll();
    return result;
  });

  const newId = () => 'el' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const sel = () => d.elements.find(x => x.id === selId) || null;

  /* ── عنصر مرسوم داخل الورقة ── */
  function elNode(e) {
    const n = h('div', { class: 'ds-el' + (e.id === selId ? ' sel' : ''), dataset: { id: e.id } });
    n.style.right = mmpx(e.x); n.style.top = mmpx(e.y); n.style.width = mmpx(e.w); n.style.height = mmpx(e.h);
    if (e.t === 'img') {
      n.append(h('img', { src: e.src, draggable: false, style: { width: '100%', height: '100%', objectFit: 'contain', display: 'block', pointerEvents: 'none' } }));
    } else if (e.t === 'shape') {
      if (e.shape === 'hline') { n.style.height = '0'; n.style.borderTop = '1.5px solid ' + (e.stroke || '#111'); }
      else if (e.shape === 'vline') { n.style.width = '0'; n.style.borderRight = '1.5px solid ' + (e.stroke || '#111'); }
      else {
        n.style.border = '1.5px solid ' + (e.stroke || '#111');
        n.style.borderRadius = e.shape === 'ellipse' ? '50%' : (e.shape === 'rrect' ? mmpx(e.radius || 1.2) : '0');
        if (e.fill && e.fill !== 'none') n.style.background = e.fill;
      }
    } else {
      n.style.cssText += `font-family:'${e.font || 'Cairo'}',sans-serif;font-size:${((+e.size || 9) * 1.333 * zoom).toFixed(1)}px;font-weight:${e.bold ? 800 : 400};color:${e.color || '#111'};text-align:${e.align || 'center'};line-height:1.15;overflow:hidden;word-break:break-word;`;
      n.textContent = e.txt || '';
    }
    /* سحب العنصر (right-based: السحب يميناً يُنقص الإزاحة) */
    n.addEventListener('pointerdown', ev => {
      if (ev.target.classList.contains('rs')) return;
      ev.preventDefault(); ev.stopPropagation();
      if (selId !== e.id) { selId = e.id; drawAll(); }
      const node = pageEl.querySelector(`[data-id="${e.id}"]`);
      const x0 = ev.clientX, y0 = ev.clientY, sx = e.x, sy = e.y;
      let moved = false;
      ActionHistory.perform('تحريك عنصر في الفاتورة', studioTab || null, async () => {
        let finishGesture;
        const done = new Promise(resolve => { finishGesture = resolve; });
        const mv = e2 => {
          const dx = (e2.clientX - x0) / (PX * zoom), dy = (e2.clientY - y0) / (PX * zoom);
          if (!moved && Math.abs(dx) + Math.abs(dy) < 0.15) return;
          moved = true;
          e.x = Math.min(d.pageW - 1, Math.max(-1, sx - dx));
          e.y = Math.min(d.pageH - 1, Math.max(0, sy + dy));
          if (node) { node.style.right = mmpx(e.x); node.style.top = mmpx(e.y); }
        };
        const up = () => {
          document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up);
          finishGesture(moved);
        };
        document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up);
        const changed = await done;
        if (!changed) return;
        await persist();
        drawAll();
      });
    });
    /* مقابض التحجيم الأربعة */
    [['nw', 'nwse-resize'], ['se', 'nwse-resize'], ['ne', 'nesw-resize'], ['sw', 'nesw-resize']].forEach(([corner, cur2]) => {
      const rs = h('span', { class: 'rs', style: {
        ...(corner.includes('n') ? { top: '-5px' } : { bottom: '-5px' }),
        ...(corner.includes('e') ? { right: '-5px' } : { left: '-5px' }), cursor: cur2 } });
      rs.addEventListener('pointerdown', ev => {
        ev.preventDefault(); ev.stopPropagation();
        const x0 = ev.clientX, y0 = ev.clientY, sx = e.x, sy = e.y, sw = e.w, sh = e.h;
        const isLineH = e.shape === 'hline', isLineV = e.shape === 'vline';
        ActionHistory.perform('تحجيم عنصر في الفاتورة', studioTab || null, async () => {
          let finishGesture;
          const done = new Promise(resolve => { finishGesture = resolve; });
          const mv = e2 => {
            const dx = (e2.clientX - x0) / (PX * zoom), dy = (e2.clientY - y0) / (PX * zoom);
            const west = corner.includes('w'), north = corner.includes('n');
            if (!isLineV) {
              if (west) { e.w = Math.max(1, sw - dx); }
              else { const nx = Math.min(sx + sw - 1, Math.max(0, sx - dx)); e.w = sx + sw - nx; e.x = nx; }
            }
            if (!isLineH) {
              if (north) { e.y = Math.max(0, sy + dy); e.h = Math.max(1, sh - dy); }
              else e.h = Math.max(1, sh + dy);
            }
            const node = pageEl.querySelector(`[data-id="${e.id}"]`);
            if (node) { node.style.right = mmpx(e.x); node.style.top = mmpx(e.y); node.style.width = mmpx(e.w); node.style.height = mmpx(e.h); }
          };
          const up = () => {
            document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up);
            finishGesture(e.x !== sx || e.y !== sy || e.w !== sw || e.h !== sh);
          };
          document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up);
          const changed = await done;
          if (!changed) return;
          await persist();
          drawAll();
        });
      });
      n.append(rs);
    });
    return n;
  }

  /* ── شريطا الأدوات ── */
  const bar1 = h('div', { class: 'ds-toolbar' });
  const bar2 = h('div', { class: 'ds-toolbar', style: { borderTop: '1px solid var(--line)' } });
  const mkBtn = (label, onclick, cls, title) => h('button', { class: 'ds-btn' + (cls ? ' ' + cls : ''), title: title || '', onclick }, label);
  const addEl = el => edit('إضافة عنصر إلى الفاتورة', () => { d.elements.push(el); selId = el.id; });
  const addText = txt => addEl({ id: newId(), t: 'text', x: 6, y: 6, w: 68, h: 7, txt: txt || 'نص جديد', font: 'Cairo', size: 10, bold: false, color: '#111111', align: 'center' });
  const addShape = shape => addEl({ id: newId(), t: 'shape', shape, x: 10, y: 10, w: shape === 'vline' ? 0.4 : 40, h: shape === 'hline' ? 0.4 : 14, fill: 'none', stroke: '#111111', radius: 2 });
  const delSel = () => { if (!selId) return; edit('حذف عنصر من الفاتورة', () => { d.elements = d.elements.filter(x => x.id !== selId); selId = null; }); };
  const dupSel = () => {
    const s = sel(); if (!s) return;
    edit('تكرار عنصر في الفاتورة', () => {
      const cp = { ...JSON.parse(JSON.stringify(s)), id: newId(), x: s.x + 2, y: s.y + 2 };
      d.elements.push(cp); selId = cp.id;
    });
  };

  const imgInp = h('input', { type: 'file', accept: 'image/*,.svg', style: { display: 'none' } });
  imgInp.addEventListener('change', () => {
    const f = imgInp.files[0]; imgInp.value = '';
    if (!f) return;
    if (/svg/i.test(f.type) || /\.svg$/i.test(f.name)) {
      const r = new FileReader();
      r.onload = () => {
        let s = String(r.result || '');
        if (s.length > 400000) return toast('ملف SVG كبير جداً', 'r');
        s = s.replace(/<script[\s\S]*?(<\/script\s*>|$)/gi, '').replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '').replace(/javascript\s*:/gi, '');
        if (!/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(s)) return toast('ملف SVG غير صالح', 'r');
        addEl({ id: newId(), t: 'img', x: 25, y: 5, w: 30, h: 12, src: 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(s))) });
      };
      r.readAsText(f);
      return;
    }
    if (!/^image\/(png|jpe?g|webp|gif)$/i.test(f.type)) return toast('اختر صورة PNG/JPG/WebP أو ملف SVG', 'r');
    if (f.size > 3 * 1024 * 1024) return toast('الصورة كبيرة — الحد الأقصى 3MB', 'r');
    const r = new FileReader();
    r.onload = () => {
      const im = new Image();
      im.onload = () => {
        const k = Math.min(1, 400 / Math.max(im.width, im.height));
        const cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(im.width * k)); cv.height = Math.max(1, Math.round(im.height * k));
        cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
        const url = cv.toDataURL('image/png');
        if (url.length > 400000) return toast('الصورة كبيرة بعد الضغط — جرّب أصغر', 'r');
        addEl({ id: newId(), t: 'img', x: 25, y: 5, w: 30, h: Math.max(5, 30 * im.height / im.width), src: url });
      };
      im.onerror = () => toast('تعذّر فتح الصورة', 'r');
      im.src = r.result;
    };
    r.readAsDataURL(f);
  });

  const pageHInp = h('input', { class: 'ds-inp', type: 'number', min: 40, max: 400, value: d.pageH, title: 'ارتفاع الورقة بالملم — يتمدد تلقائياً مع عدد الأصناف' });
  pageHInp.addEventListener('change', () => {
    edit('تعديل ارتفاع ورقة الفاتورة', () => {
      d.pageH = Math.min(400, Math.max(40, num(pageHInp.value) || 92));
      if (d.tableTop > d.pageH - 10) d.tableTop = d.pageH - 10;
      if (d.tableBottom > d.pageH - 4) d.tableBottom = d.pageH - 4;
    });
  });
  const preview = () => {
    const { body, css } = invBuildInvoice(invDemoSale());
    openModal({ title: 'معاينة الفاتورة (ببيانات تجريبية)', icon: 'eye', wide: true,
      body: h('div', { style: { display: 'flex', justifyContent: 'center', background: '#6b7686', borderRadius: '12px', padding: '18px' } },
        h('div', { html: `<style>${css}</style>${body}`, style: { boxShadow: '0 8px 30px rgba(0,0,0,.4)' } })) });
  };

  bar1.append(
    mkBtn('＋ نص', () => addText(), '', 'إضافة نص'),
    mkBtn('🖼 صورة / SVG', () => imgInp.click(), '', 'إضافة صورة أو شكل SVG والتحكم به مثل الورد'),
    mkBtn('▭ مستطيل', () => addShape('rect')),
    mkBtn('▢ مدوّر الحواف', () => addShape('rrect')),
    mkBtn('◯ دائرة', () => addShape('ellipse')),
    mkBtn('― خط أفقي', () => addShape('hline')),
    mkBtn('│ خط عمودي', () => addShape('vline')),
    h('span', { class: 'ds-sep' }),
    mkBtn('حذف', delSel, 'danger', 'حذف العنصر المحدد (Delete)'),
    mkBtn('تكرار', dupSel, '', 'Ctrl+D'),
    h('span', { class: 'ds-sep' }),
    mkBtn('↩ تراجع', () => ActionHistory.undo(), '', 'Ctrl+Z'),
    mkBtn('↪ إعادة', () => ActionHistory.redo(), '', 'Ctrl+Y'),
    h('span', { class: 'ds-sep' }),
    h('label', { style: { fontSize: '11.5px', fontWeight: 800, color: 'var(--muted)' } }, 'ارتفاع الورقة (مم):'), pageHInp,
    h('span', { class: 'ds-sep' }),
    mkBtn('استعادة الافتراضي', async () => {
      const yes = await confirmBox('استعادة التصميم الافتراضي؟ سيُفقد التصميم الحالي.', { danger: true, okLabel: 'استعادة' });
      if (!yes) return;
      edit('استعادة تصميم الفاتورة الافتراضي', () => { d = invDefaultDesign(); selId = null; });
      toast('استُعيد التصميم الافتراضي', 'b');
    }, 'danger'),
    h('span', { style: { flex: 1 } }),
    mkBtn('حفظ التصميم', () => toast('حُفظ تصميم الفاتورة ويُزامَن مع الأجهزة'), 'primary'),
    mkBtn('معاينة', preview),
    mkBtn('طباعة تجريبية', () => printSaleInvoice(invDemoSale())));

  /* خصائص العنصر المحدد */
  const fontSel = h('select', { class: 'ds-sel' }, INV_FONTS.map(f => h('option', { value: f }, f)));
  const sizeInp = h('input', { class: 'ds-inp', type: 'number', min: 5, max: 40, step: 0.5, title: 'حجم الخط (pt)' });
  const boldBtn = mkBtn('B', () => { const s = sel(); if (!s) return; edit('تغيير نمط نص الفاتورة', () => { s.bold = !s.bold; }); }, '', 'عريض');
  const colorInp = h('input', { class: 'ds-color', type: 'color', title: 'لون النص' });
  const alignSel = h('select', { class: 'ds-sel' }, h('option', { value: 'right' }, 'يمين'), h('option', { value: 'center' }, 'وسط'), h('option', { value: 'left' }, 'يسار'));
  const fillInp = h('input', { class: 'ds-color', type: 'color', title: 'لون التعبئة' });
  const fillNoneBtn = mkBtn('بلا تعبئة', () => { const s = sel(); if (!s) return; edit('إزالة تعبئة عنصر الفاتورة', () => { s.fill = 'none'; }); });
  const strokeInp = h('input', { class: 'ds-color', type: 'color', title: 'لون الحدود' });
  const radiusInp = h('input', { class: 'ds-inp', type: 'number', min: 0, max: 20, step: 0.5, title: 'نصف قطر التدوير (مم)' });
  const wInp = h('input', { class: 'ds-inp', type: 'number', min: 1, max: 120, step: 0.5, title: 'العرض (مم)' });
  const hInp = h('input', { class: 'ds-inp', type: 'number', min: 1, max: 400, step: 0.5, title: 'الارتفاع (مم)' });
  const txtInp = h('input', { class: 'ds-sel', style: { minWidth: '180px' }, placeholder: 'محتوى النص…' });
  const bind = (inp, fn) => inp.addEventListener('change', () => { const s = sel(); if (!s) return; edit('تعديل خصائص عنصر الفاتورة', () => fn(s)); });
  bind(fontSel, s => s.font = fontSel.value);
  bind(sizeInp, s => s.size = Math.min(40, Math.max(5, num(sizeInp.value) || 9)));
  bind(colorInp, s => s.color = colorInp.value);
  bind(alignSel, s => s.align = alignSel.value);
  bind(fillInp, s => s.fill = fillInp.value);
  bind(strokeInp, s => s.stroke = strokeInp.value);
  bind(radiusInp, s => s.radius = Math.max(0, num(radiusInp.value)));
  bind(wInp, s => s.w = Math.max(1, num(wInp.value) || s.w));
  bind(hInp, s => s.h = Math.max(1, num(hInp.value) || s.h));
  txtInp.addEventListener('input', () => {
    const s = sel(); if (!s || s.t !== 'text') return;
    const value = txtInp.value;
    edit('تعديل نص الفاتورة', () => { s.txt = value; });
  });

  bar2.append(
    h('label', { style: { fontSize: '11.5px', fontWeight: 800, color: 'var(--muted)' } }, 'متغيرات الفاتورة:'),
    ...INV_VARS.map(([k, label]) => h('button', { class: 'ds-var', title: 'إضافة متغير «' + label + '» كنص قابل للسحب', onclick: () => addText('{{' + k + '}}') }, label)),
    h('span', { class: 'ds-sep' }),
    fontSel, sizeInp, boldBtn, colorInp, alignSel, txtInp,
    h('span', { class: 'ds-sep' }),
    h('label', { style: { fontSize: '11.5px', fontWeight: 800, color: 'var(--muted)' } }, 'تعبئة:'), fillInp, fillNoneBtn,
    h('label', { style: { fontSize: '11.5px', fontWeight: 800, color: 'var(--muted)' } }, 'حدود:'), strokeInp,
    h('label', { style: { fontSize: '11.5px', fontWeight: 800, color: 'var(--muted)' } }, 'تدوير:'), radiusInp,
    h('label', { style: { fontSize: '11.5px', fontWeight: 800, color: 'var(--muted)' } }, 'ع×ا:'), wInp, hInp);

  const stage = h('div', { class: 'ds-stage' });
  const pageEl = h('div', { class: 'ds-page' });
  stage.append(pageEl);
  const status = h('div', { class: 'ds-status' });
  host.append(bar1, bar2, stage, status, imgInp);

  function updateProps() {
    const s = sel();
    [fontSel, sizeInp, boldBtn, colorInp, alignSel, fillInp, fillNoneBtn, strokeInp, radiusInp, wInp, hInp, txtInp].forEach(x => x.disabled = !s);
    if (!s) { txtInp.value = ''; return; }
    fontSel.value = s.font || 'Cairo';
    sizeInp.value = s.size || 9;
    colorInp.value = s.color || '#111111';
    alignSel.value = s.align || 'center';
    fillInp.value = s.fill && s.fill !== 'none' ? s.fill : '#ffffff';
    strokeInp.value = s.stroke || '#111111';
    radiusInp.value = s.radius || 0;
    wInp.value = Math.round((s.w || 0) * 10) / 10;
    hInp.value = Math.round((s.h || 0) * 10) / 10;
    txtInp.value = s.t === 'text' ? (s.txt || '') : '';
    txtInp.style.display = s.t === 'text' ? '' : 'none';
    fontSel.style.display = sizeInp.style.display = boldBtn.style.display = colorInp.style.display = alignSel.style.display = s.t === 'text' ? '' : 'none';
    fillInp.style.display = fillNoneBtn.style.display = radiusInp.style.display = s.t === 'shape' && s.shape !== 'hline' && s.shape !== 'vline' ? '' : 'none';
    radiusInp.style.display = s.t === 'shape' && s.shape === 'rrect' ? '' : 'none';
    strokeInp.style.display = s.t === 'shape' ? '' : 'none';
  }

  function drawAll() {
    pageEl.innerHTML = '';
    pageEl.style.width = (d.pageW * PX * zoom) + 'px';
    pageEl.style.height = (d.pageH * PX * zoom) + 'px';
    pageEl.append(h('div', { class: 'ds-band', style: { top: (d.tableTop * PX * zoom) + 'px', height: ((d.tableBottom - d.tableTop) * PX * zoom) + 'px' } }));
    d.elements.forEach(e => pageEl.append(elNode(e)));
    [['tableTop', 'بداية جدول الأصناف — اسحبني'], ['tableBottom', 'نهاية الجدول — اسحبني']].forEach(([k, label]) => {
      const mk = h('div', { class: 'ds-marker', style: { top: (d[k] * PX * zoom) + 'px' } }, h('span', {}, label));
      mk.addEventListener('pointerdown', ev => {
        ev.preventDefault(); ev.stopPropagation();
        const y0 = ev.clientY, v0 = d[k];
        const band = pageEl.querySelector('.ds-band');
        ActionHistory.perform('تحريك حدود جدول الفاتورة', studioTab || null, async () => {
          let moved = false, finishGesture;
          const done = new Promise(resolve => { finishGesture = resolve; });
          const mv = e2 => {
            d[k] = Math.min(d.pageH - 4, Math.max(4, v0 + (e2.clientY - y0) / (PX * zoom)));
            if (d.tableBottom <= d.tableTop + 5) { if (k === 'tableTop') d.tableBottom = d.tableTop + 5; else d.tableTop = d.tableBottom - 5; }
            moved = moved || d[k] !== v0;
            mk.style.top = (d[k] * PX * zoom) + 'px';
            if (band) { band.style.top = (d.tableTop * PX * zoom) + 'px'; band.style.height = ((d.tableBottom - d.tableTop) * PX * zoom) + 'px'; }
          };
          const up = () => { document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up); finishGesture(moved); };
          document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up);
          const changed = await done;
          if (!changed) return;
          await persist();
          drawAll();
        });
      });
      pageEl.append(mk);
    });
    updateProps();
    if (studioTab) {
      studioTab.state = studioTab.state || {};
      studioTab.state.designStudio = { zoom, selId };
    }
    status.textContent = `الورقة ${d.pageW}×${d.pageH}مم • ${d.elements.length} عنصر • التكبير ${Math.round(zoom * 100)}% — Ctrl+عجلة الماوس: تكبير/تصغير • Ctrl+Z تراجع • Ctrl+Y إعادة • Ctrl+D تكرار • Delete حذف • الأسهم تحريك (Shift أسرع)`;
  }

  /* Ctrl + عجلة الماوس = تكبير/تصغير */
  stage.addEventListener('wheel', e => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    ActionHistory.recordUI('تكبير محرر الفاتورة', studioTab || null, () => {
      zoom = Math.min(3, Math.max(0.5, zoom * (e.deltaY < 0 ? 1.12 : 0.89)));
      drawAll();
    });
  }, { passive: false });
  /* نقرة على الخلفية تلغي التحديد */
  stage.addEventListener('pointerdown', e => { if (e.target === stage) { selId = null; drawAll(); } });
  /* اختصارات لوحة المفاتيح — تتوقف تلقائياً عند مغادرة الاستوديو */
  const onKey = e => {
    if (!host.isConnected) { document.removeEventListener('keydown', onKey); return; }
    if ($('#modal-root').children.length) return;
    const ae = document.activeElement;
    if (ae && (/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || ae.isContentEditable)) return;
    if (e.ctrlKey && (e.key === 'd' || e.key === 'D')) { e.preventDefault(); dupSel(); return; }
    const s = sel(); if (!s) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); delSel(); return; }
    if (e.key === 'Escape') { selId = null; drawAll(); return; }
    if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      const step = e.shiftKey ? 2 : 0.5;
      edit('تحريك عنصر في الفاتورة', () => {
        if (e.key === 'ArrowUp') s.y = Math.max(0, s.y - step);
        if (e.key === 'ArrowDown') s.y = Math.min(d.pageH, s.y + step);
        if (e.key === 'ArrowLeft') s.x = Math.min(d.pageW, s.x + step);
        if (e.key === 'ArrowRight') s.x = Math.max(0, s.x - step);
      });
    }
  };
  document.addEventListener('keydown', onKey);
  drawAll();
}

/* ───────────────────────── 23-د) النسخة الورقية: صورة قائمة الشراء تلزم نسختها الإلكترونية ─────────────────────────
   الصور تُحفظ في جدول scans محلياً وتُرفع للسحابة عبر طابور outbox نفسه (pos/scans/{id}).
   لا تُسحب من السحابة عند التشغيل — تُطلب لحظة الضغط على «النسخة الورقية» فقط، فتبقى ذاكرة الجهاز خفيفة. */
const Paper = (() => {
  const MAX_B64 = 6000000;                                   // سقف صورة واحدة بعد الضغط (≈ 4.5MB)
  const okType = d => /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]{120,}$/i.test(String(d || ''));
  const bad64  = d => { const s = String(d || ''); const i = s.indexOf(','); return i >= 0 ? s.slice(i + 1) : s; };
  const mimeOf = d => { const m = /^data:image\/([a-z+.-]+);base64,/i.exec(String(d || '')); return m ? 'image/' + m[1].toLowerCase().replace('+', '') : 'image/jpeg'; };
  const kb = chars => Math.max(1, Math.round((+chars || 0) * 0.75 / 1024));

  async function attach(pu, dataUrl, source) {
    if (!okType(dataUrl)) { toast('الصورة المصوَّرة غير صالحة — أعد التصوير', 'r'); return null; }
    const b = bad64(dataUrl);
    if (b.length > MAX_B64) { toast(`الصورة كبيرة (${kb(b.length)}KB) — الحد ${kb(MAX_B64)}KB`, 'r'); return null; }
    const acc = me() || { id: null, name: '—' };
    const doc = { id: uid(), purchaseId: pu.id, listNum: pu.listNum || '', supplierName: pu.supplierName || '',
      listDate: pu.date || dateStr(), dataUrl: String(dataUrl).slice(0, String(dataUrl).indexOf(',') + 1) + b,
      bytesKB: kb(b.length), source: source || 'manual', createdAt: Date.now(),
      createdBy: acc.name, createdById: acc.id, deviceId: DEVICE_ID };
    await DB.put('scans', doc);
    Sync.push('scans', doc);                                 // pos/scans/{id} — يُعاد إرساله تلقائياً عند عودة الإنترنت
    return doc;
  }

  async function get(id) {
    const safe = String(id || '').replace(/[^0-9a-zA-Z_-]/g, '');
    if (!safe) return null;
    const local = await DB.get('scans', safe);
    if (local && local.dataUrl) return local;
    if (!Sync.ready) return null;
    try {
      const snap = await Sync._race(Sync.db.ref('pos/scans/' + safe).once('value'), 'paper', 45000);
      const v = snap && snap.val();
      if (v && v.dataUrl) { await ActionHistory.silent(() => DB.put('scans', v)); return v; }
    } catch (e) { console.warn('paper pull:', e); }
    return null;
  }

  function viewer(pu) {
    const ids = Array.isArray(pu.papers) ? pu.papers : [];
    const body = h('div', { class: 'pm-body' });
    if (!ids.length) {
      body.append(h('div', { class: 'pm-empty' }, h('span', { html: icon('paper') }),
        h('b', {}, 'لا توجد نسخة ورقية لهذه القائمة'),
        h('div', {}, 'النسخة الورقية تُلتقط من «قائمة شراء» ← «قراءة فاتورة ورقية بالصورة»: صورة الماسح تُحفظ تلقائياً مع القائمة عند الحفظ وتُرفع للسحابة.')));
    } else {
      ids.forEach((id, i) => {
        const card = h('div', { class: 'pm-card' },
          h('div', { class: 'pm-load' }, h('span', { class: 'spinner' }), `جارٍ تحميل الصورة ${i + 1} من ${ids.length}…`));
        body.append(card);
        get(id).then(d => {
          card.innerHTML = '';
          if (!d || !d.dataUrl) {
            card.append(h('div', { class: 'pm-empty' }, h('b', {}, 'تعذّر تحميل هذه النسخة'),
              h('div', {}, Sync.ready ? 'غير موجودة في السحابة ولا على هذا الجهاز — أعد تصوير القائمة وأرفقها.' : 'المزامنة متوقفة — افحص الاتصال بالسحابة ثم أعد المحاولة.')));
            return;
          }
          card.append(
            h('div', { class: 'pm-head' },
              h('b', {}, `نسخة ${i + 1} — قائمة رقم ${d.listNum || pu.listNum || '—'} • ${d.supplierName || pu.supplierName || '—'} • ${fmtDate(d.createdAt || pu.ts)}`),
              h('span', {}, `${d.bytesKB || kb(bad64(d.dataUrl).length)}KB • ${d.createdBy || '—'}`),
              h('a', { class: 'mini-btn blue', style: { flex: 'none' }, href: d.dataUrl, download: `قائمة-${d.listNum || pu.listNum || 'شراء'}-${d.listDate || dateStr()}.jpg` },
                h('span', { html: icon('download') }), 'تنزيل الصورة')),
            h('img', { class: 'pm-img', src: d.dataUrl, alt: 'النسخة الورقية للقائمة' }));
        });
      });
    }
    openModal({ title: `النسخة الورقية — قائمة ${pu.listNum || ''} ${pu.supplierName || ''}`.trim(), icon: 'paper', xwide: true, body,
      actions: [{ label: 'إغلاق', cls: 'g', onClick: c => c() }] });
  }

  /* كل قوائم الشراء التي تحتوي المادة ضمن المدة — بحث دقيق بالمعرّف لا بالاسم */
  function listsFor(p, from, to) {
    return state.purchases
      .filter(pu => !pu.deleted && pu.type === 'purchase' && Array.isArray(pu.items) && pu.items.some(it => it.productId === p.id))
      .filter(pu => (!from || pu.date >= from) && (!to || pu.date <= to))
      .sort((a, b) => a.ts - b.ts);
  }

  function openInvoices(p) {
    const fromI = h('input', { type: 'date', value: dateStr(Date.now() - 180 * 864e5) });
    const toI = h('input', { type: 'date', value: dateStr() });
    const info = h('div', { class: 'f-hint' });
    const draw = () => {
      const ls = listsFor(p, fromI.value, toI.value);
      const withPaper = ls.filter(pu => Array.isArray(pu.papers) && pu.papers.length);
      info.textContent = ls.length
        ? `ضمن المدة: ${ls.length} قائمة شراء تحتوي المادة — ${withPaper.length} منها بنسخة ورقية، و${ls.length - withPaper.length} بلا نسخة (تُطبع ببياناتها مع ملاحظة ذلك).`
        : 'لا قوائم شراء لهذه المادة ضمن المدة — وسّع المدة أو اضغط «منذ بداية النظام».';
      return ls;
    };
    fromI.addEventListener('change', draw); toI.addEventListener('change', draw);
    draw();
    openModal({ title: `الفواتير الورقية — ${p.brandName}`, icon: 'paper', wide: true,
      body: h('div', { class: 'form-grid' },
        h('div', { class: 'f-field' }, h('label', {}, 'من'), fromI),
        h('div', { class: 'f-field' }, h('label', {}, 'إلى'), toI),
        h('div', { class: 'f-field full' },
          h('div', { class: 'pm-tools' },
            h('button', { class: 'mini-btn blue', style: { flex: 'none' }, onclick: () => { fromI.value = ''; toI.value = ''; draw(); } }, 'منذ بداية النظام'),
            h('button', { class: 'mini-btn blue', style: { flex: 'none' }, onclick: () => { fromI.value = dateStr(Date.now() - 30 * 864e5); toI.value = dateStr(); draw(); } }, 'آخر 30 يوماً'),
            h('button', { class: 'mini-btn blue', style: { flex: 'none' }, onclick: () => { fromI.value = dateStr(Date.now() - 365 * 864e5); toI.value = dateStr(); draw(); } }, 'آخر سنة'))),
        h('div', { class: 'f-field full' }, info),
        h('div', { class: 'f-field full' }, h('div', { class: 'bn-tip' },
          'يبحث النظام في كل قوائم الشراء التي وردت فيها هذه المادة ضمن المدة، ثم يجمع نسخها الورقية في ملف PDF واحد باسم المادة والتاريخ.'))),
      actions: [
        { label: 'إلغاء', cls: 'n', onClick: c => c() },
        { label: 'تصدير pdf', cls: 'g', icon: 'download', big: true, onClick: c => {
            const ls = draw();
            exportPdf(p, fromI.value, toI.value, ls).then(ok => { if (ok) c(); });
          } },
      ] });
    setTimeout(() => fromI.focus(), 60);
  }

  async function exportPdf(p, from, to, ls) {
    if (!ls.length) { toast('لا قوائم ضمن المدة المحددة', 'r'); return false; }
    if (!(window.desktop && window.desktop.pdf && window.desktop.pdf.export)) {
      toast('تصدير PDF يعمل داخل تطبيق سطح المكتب فقط', 'r'); return false;
    }
    toast('جارٍ جمع النسخ الورقية وتجهيز الـ PDF…', 'b');
    const pages = [];
    for (const pu of ls) {
      if (pages.length >= 80) break;
      const it = (pu.items || []).find(x => x.productId === p.id) || {};
      const images = [];
      for (const id of (Array.isArray(pu.papers) ? pu.papers : [])) {
        const d = await get(id);
        if (d && okType(d.dataUrl)) images.push({ mime: mimeOf(d.dataUrl), data: bad64(d.dataUrl) });
      }
      pages.push({
        heading: `قائمة شراء رقم ${pu.listNum || '—'} — ${pu.supplierName || '—'} — ${fmtDate(pu.ts)} ${fmtTime(pu.ts)}`,
        lines: [
          `الصنف: ${p.brandName}${p.company ? ' — ' + p.company : ''}${p.dose ? ' — ' + p.dose : ''}${p.form ? ' ' + p.form : ''}`,
          `العدد من هذه المادة: ${fmt(it.qty || 0)} ${it.unitName || ''} (= ${fmt(it.qtyBase || 0)} ${smallUnitName(p)})`,
          `سعر الشراء: ${fmt(it.buyPrice || 0)} ${cur()} للـ${it.unitName || bigUnitName(p)} • المجموع: ${fmt(it.total || 0)} ${cur()}`,
          `إجمالي القائمة: ${fmt(pu.total || 0)} ${cur()} (${pu.pay === 'cash' ? 'كاش' : 'آجل'}) • الخصم: ${fmt(pu.discount || 0)} ${cur()}`,
          `الموظف: ${pu.employeeName || '—'} • النسخ الورقية: ${images.length ? images.length : 'لا توجد نسخة ورقية لهذه القائمة'}`,
        ],
        images,
      });
    }
    const fileName = `${p.brandName}-${from || 'بداية'}_${to || dateStr()}`;
    let res;
    try {
      res = await window.desktop.pdf.export({ fileName,
        title: `الفواتير الورقية — ${p.brandName}`,
        sub: `${state.settings.pharmacyName || 'صيدلية درب الشفاء'} • المدة: ${from || 'بداية النظام'} إلى ${to || dateStr()} • ${pages.length} قائمة • صُدِّر في ${fmtDate(Date.now())} ${fmtTime(Date.now())}`,
        pages });
    } catch (e) { res = { ok: false, reason: String((e && e.message) || e) }; }
    if (!res || !res.ok) {
      if (String((res && res.reason) || '') !== 'canceled') toast('تعذّر إنشاء ملف PDF: ' + ((res && res.reason) || 'خطأ غير معروف'), 'r');
      return false;
    }
    toast(`نزل الملف «${fileName}.pdf» — ${pages.length} قائمة`);
    return true;
  }

  return { attach, get, viewer, listsFor, openInvoices };
})();

/* ───────────────────────── 24) تبويب الماسح الذكي ───────────────────────── */
function renderScannerTab(tab) {
  const page = h('div', { class: 'page', style: { overflowY: 'auto' } });
  page.append(h('div', { class: 'page-head' }, h('div', { class: 'page-title' }, h('span', { html: icon('camera') }), 'قراءة الفواتير الورقية بالصور')));
  const mount = h('div', { class: 'page-body', style: { padding: '18px', overflowY: 'auto' } });
  page.append(mount);
  tab.el.append(page);
  InvoiceScanner.mount(mount, {
    /* ★ لحظة «استيراد إلى قائمة الشراء»: الماسح يُغلق، والمذخر ورقم القائمة يملآن مكانهما في قائمة الشراء كما هو مطبوع على الورقة */
    onImport: (items, meta) => {
      const info = meta || {};
      const rt = tab.props.returnTab && tabs.find(t => t.id === tab.props.returnTab);
      const target = (rt && rt.type === 'purchase') ? rt : openTab('purchase');
      const st = target.state;
      let added = 0, missed = 0, noQty = 0;
      items.forEach(it => {
        const p = (it.productId && findProd(it.productId)) ||
          state.products.find(x => !x.deleted && x.brandName.trim().toLowerCase() === String(it.name || '').trim().toLowerCase());
        if (!p) { missed++; return; }
        if (!(+it.qty > 0)) { noQty++; return; }   /* سطر بونص بلا عدد شراء: لا يُضاف للقائمة */
        addPurchaseItem(target, p, +it.qty, {
          price: it.price ?? it.unitPrice ?? it.buyPrice ?? it.cost,
          expiry: (InvoiceScanner.normExpiry && InvoiceScanner.normExpiry(it.expiry)) || '',
          unitIdx: it.unitIdx || 0,
          saleOverride: it.saleOverride ?? null,
          productPatch: it.productPatch || null,
          scanEvidence: it.scanEvidence || null,
          silent: true,
        });
        added++;
      });
      /* ★ المذخر من رأس الورقة: مقارنة عربية مجرّدة (تشكيل/همزات/«ال»/ألقاب مثل مذخر وتجهيز أدوية) */
      const TIT = ['مذاكر', 'مذاكي', 'مذخر', 'مخزن', 'مجهز', 'مجهزين', 'تجهيز', 'شركه', 'ادويه', 'ادوات', 'صيدليه', 'مؤسسه', 'وكيل'];
      const strip = s => String(s || '').split(' ').filter(w => w && !TIT.some(t => w.includes(t))).join(' ').trim();
      const arNum = s => String(s == null ? '' : s)
        .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0))
        .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
        .replace(/[^0-9]+/g, ' ').trim().split(' ')[0] || '';
      const live = state.suppliers.filter(s => !s.deleted);
      let supMsg = '';
      const q = arNorm(info.supplier);
      if (q) {
        const hit = live.find(s => arNorm(s.name) === q)
          || live.find(s => { const n = arNorm(s.name); return n.length >= 3 && (n.includes(q) || q.includes(n)); })
          || live.find(s => { const a = strip(arNorm(s.name)), b = strip(q); return a && b && (a === b || a.includes(b) || b.includes(a)); })
          || live.find(s => { const a = strip(arNorm(s.name)).split(' ')[0] || '', b = strip(q).split(' ')[0] || '';
            return a.length >= 3 && b.length >= 3 && _tokScore(b, a, true) >= 45; });
        if (hit) { st.supplierId = hit.id; supMsg = `المذخر «${hit.name}»`; }
        else supMsg = `لم يُطابق المذخر «${String(info.supplier).trim()}» — اختره`;
      }
      /* ★ رقم القائمة من رأس الورقة: رقم صحيح كما هو مطبوع، لا يسبقه تخمين */
      let numMsg = '';
      const dn = arNum(info.listNum);
      if (num(dn) > 0) { st.listNum = num(dn); numMsg = `رقم قائمة ${st.listNum}`; }
      else if (dn) numMsg = `رقم «${dn}» غير مقبول`;
      st.invoiceTs = InvoiceDateTime.valid(info.invoiceTs);
      st.invoiceTimeKnown = info.invoiceTimeKnown !== false;
      st.previousDebt = AccountReconciliation.num(info.previousDebt);
      st.currentDebt = AccountReconciliation.num(info.currentDebt);
      st.previousDebtRaw = String(info.previousDebtRaw || (st.previousDebt === null ? '' : st.previousDebt));
      st.currentDebtRaw = String(info.currentDebtRaw || (st.currentDebt === null ? '' : st.currentDebt));
      st.debtEvidence = String(info.debtEvidence || '');
      st.debtEvidenceRef = info.debtEvidenceRef && typeof info.debtEvidenceRef === 'object' ? JSON.parse(JSON.stringify(info.debtEvidenceRef)) : null;
      st.debtManual = !!info.debtManual;
      st.debtDisputed = !!info.debtDisputed;
      st.debtCaptured = st.previousDebt !== null || st.currentDebt !== null || !!st.debtEvidence;
      /* ★ النسخة الورقية: صورة واحدة أو صفحتا القائمة بالترتيب، وتُلصقان رسمياً عند «حفظ القائمة» */
      const scannedPages = (Array.isArray(info.images) ? info.images : [info.image]).filter(Boolean).slice(0, 2);
      if (scannedPages.length) {
        st.papers = Array.isArray(st.papers) ? st.papers : [];
        scannedPages.forEach(dataUrl => {
          if (!st.papers.some(x => x && x.dataUrl === dataUrl)) st.papers.push({ dataUrl });
        });
      }
      const lots = Array.isArray(info.bonusLots) ? info.bonusLots : [];
      if (lots.length) st.bonusLots = (Array.isArray(st.bonusLots) ? st.bonusLots : []).concat(lots);
      renderTabContent(target);            /* الرأس يُحدَّث فوراً: المذخر مختار ورقم القائمة ظاهر */
      activateTab(target.id);
      closeTab(tab.id);
      toast(`استُوردت ${added} مادة إلى قائمة الشراء`
        + (supMsg ? ` — ${supMsg}` : '')
        + (numMsg ? ` — ${numMsg}` : '')
        + (lots.length ? ` — ${lots.length} بونص يُحفظ مع القائمة` : '')
        + (missed ? ` — ${missed} لم تُطابق مخزنك` : '')
        + (noQty ? ` — ${noQty} سطر بلا عدد شراء` : ''),
        (missed || noQty || supMsg.startsWith('لم') || numMsg.startsWith('رقم «')) ? 'r' : 'g');
    },
  });
}

/* ───────────────────────── 24-أ) إرجاع بيع (واجهة نقطة البيع + لوح ذكي) ───────────────────────── */
function renderReturnSale(tab) {
  const st = tab.state;
  st.cart = st.cart || [];
  st.discount = st.discount || 0;
  const wrap = h('div', { class: 'pos-layout' });
  const center = h('div', { class: 'pos-center' });

  /* محرك البحث */
  const sInput = h('input', { placeholder: 'ابحث عن الصنف المُرجَع أو امسح باركوده…', autocomplete: 'off' });
  const sugBox = h('div', { class: 'suggestions' });
  setupTransactionShortcuts(tab, sInput, {
    items: st.cart, kind: 'sale', sugBox,
    render: () => st.renderCart(), renderTotals: () => st.renderTotals()
  });
  let sugItems = [], selIdx = -1;
  bindProductSearch(sInput, () => {
    const q = sInput.value;
    sugItems = searchProducts(q); selIdx = -1;
    sugBox.innerHTML = '';
    if (!q.trim()) { sugBox.classList.remove('show'); return; }
    if (!sugItems.length) sugBox.append(h('div', { class: 'sug-empty' }, `لا نتائج لـ «${q}»`));
    else sugItems.forEach((p, i) => sugBox.append(h('div', { class: 'sug-item' + (i === selIdx ? ' sel' : ''), onclick: () => pick(p) },
      h('span', { class: 'sug-ic', html: icon('pill') }),
      h('div', { class: 'sug-name' }, p.brandName, coTag(p),h('small', {}, `${p.scientificName || ''}${p.scientificName ? ' • ' : ''}${p.form || ''} ${p.dose || ''}`)),
      h('span', { class: 'sug-price' }, `${fmt(salePerUnit(p, p.units.length - 1))} ${cur()}`))));
    sugBox.classList.add('show');
  });
  sInput.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!sugItems.length) return;
      selIdx = e.key === 'ArrowDown' ? Math.min(selIdx + 1, sugItems.length - 1) : Math.max(selIdx - 1, 0);
      $$('.sug-item', sugBox).forEach((el, i) => el.classList.toggle('sel', i === selIdx));
    } else if (e.key === 'Enter') {
      if (selIdx >= 0 && sugItems[selIdx]) pick(sugItems[selIdx]);
      else if (sugItems.length) pick(sugItems[0]);
      else if (sInput.value.trim()) toast('لا يوجد صنف مطابق', 'r');
    } else if (e.key === 'Escape') sugBox.classList.remove('show');
  });
  const closeRetSugOnOutside = e => {
    if (!sugBox.isConnected) { document.removeEventListener('mousedown', closeRetSugOnOutside); return; }
    if (!sugBox.contains(e.target) && e.target !== sInput) sugBox.classList.remove('show');
  };
  document.addEventListener('mousedown', closeRetSugOnOutside);
  function pick(p) { addRetItem(tab, p); sInput.value = ''; sugBox.classList.remove('show'); sInput.focus(); }
  center.append(h('div', { class: 'search-engine' },
    h('div', { class: 'search-box' }, h('span', { html: icon('search') }), sInput,
      h('span', { class: 'search-hint' }, 'المُرجَع يعود للمخزون تلقائياً')), sugBox));

  const cartWrap = h('div', { class: 'cart-wrap cart-grid-wrap' });
  st.renderCart = () => {
    dsKeepView(cartWrap);
    cartWrap.innerHTML = '';
    if (!st.cart.length) {
      hideBar();
      cartWrap.append(h('div', { class: 'cart-empty', inert: true, 'aria-hidden': 'true' },
        h('span', { class: 'cart-watermark', inert: true,
          onmousedown: e => e.preventDefault(), ondragstart: e => e.preventDefault(),
          onselectstart: e => e.preventDefault(), oncontextmenu: e => e.preventDefault(),
          html: `<img src="logo.svg" alt="" draggable="false">` })));
      return;
    }
    const tbody = h('tbody');
    st.cart.forEach((it, i) => {
      const p = findProd(it.productId);
      const totalVal = h('span', { class: 'cell-val' }, fmt(it.sale * it.qty));
      const totalTd = h('td', { class: 'td-num td-total' }, h('div', { class: 'cell-box total-box' }, totalVal));
      const tr = h('tr', { dataset: { cartKey: `${it.productId}|${it.unitIdx}`, cartIndex: i } },
        h('td', { class: 'td-seq' }, i + 1),
        h('td', { class: 'td-name', style: { cursor: 'pointer' }, title: 'اضغط لعرض سجل بيع هذا الصنف في اللوح الجانبي',
          onclick: () => { st.activeProductId = it.productId; st.drawSide(); } }, h('span', { class: 'p-name' }, it.name)),
        h('td', { class: 'td-unit' }, (() => {
          const sel = h('select', { class: 'qp-unit', 'aria-label': 'التعبئة' },
            (p ? p.units : [{ name: it.unitName }]).map((u, ui) =>
              h('option', { value: ui, selected: ui === it.unitIdx }, u.name)));
          sel.addEventListener('change', () => {
            it.unitIdx = +sel.value;
            it.saleOverride = false;
            if (p) { it.sale = salePerUnit(p, it.unitIdx); it.cost = costPerUnit(p, it.unitIdx); }
            st.collectedTouched = false;
            sel.blur();
            st.renderCart(); st.renderTotals(); sInput.focus();
          });
          return h('div', { class: 'unit-box' }, sel);
        })()),
        h('td', { class: 'td-qty' }, (() => {
          const q = h('input', { class: 'qp-num', type: 'number', value: it.qty, min: 0.5, step: 'any', 'aria-label': 'العدد' });
          q.addEventListener('change', () => { it.qty = Math.max(0.5, num(q.value) || 1); st.renderCart(); st.renderTotals(); });
          return h('div', { class: 'qty-box' },
            h('button', { type: 'button', class: 'qty-btn', title: 'نقصان العدد', 'aria-label': 'نقصان العدد', onclick: () => { if (it.qty > 1) { it.qty--; st.renderCart(); st.renderTotals(); } } }, '−'),
            q,
            h('button', { type: 'button', class: 'qty-btn', title: 'زيادة العدد', 'aria-label': 'زيادة العدد', onclick: () => { it.qty++; st.renderCart(); st.renderTotals(); } }, '+'));
        })()),
        h('td', { class: 'td-num td-cost' }, h('div', { class: 'cell-box cost-box' }, h('span', { class: 'cell-val' }, fmt(it.cost)))),
        h('td', { class: 'td-num td-sale' }, (() => {
          const price = moneyInput({ value: it.sale, min: 0, class: 'price-inp',
            title: 'سعر البيع لهذه القائمة فقط — كل نقرة 250', 'aria-label': 'سعر البيع لهذه القائمة فقط' });
          const apply = () => {
            it.sale = Math.max(0, num(price.value));
            it.saleOverride = true;
            st.collectedTouched = false;
            totalVal.textContent = fmt(it.sale * it.qty);
            st.renderTotals();
          };
          price.addEventListener('input', apply);
          price.addEventListener('change', () => { apply(); price.value = it.sale; });
          return price;
        })()),
        totalTd,
        (typeof BatchFlow !== 'undefined' && BatchFlow)
          ? BatchFlow.cell(p, it, {
            boxed: true,
            qtyBase: l => Math.max(0, num(l.qty) || 0) * (p ? unitFactor(p, l.unitIdx) : 1),
            onChange: () => { st.renderCart(); st.renderTotals(); sInput.focus(); },
          })
          : h('td', { class: 'bf-cell' }, h('div', { class: 'cell-box bf-box' }, '—')),
      );
      tr.addEventListener('mouseenter', () => showBar(i));
      tr.addEventListener('mouseleave', () => { if (!barHover) barPinned = false; scheduleHideBar(); });
      tbody.append(tr);
    });
    cartWrap.append(h('div', { class: 'tbl-scroll' },
      h('table', { class: 'tbl cart-tbl cart-grid cart-pos' },
        h('thead', {}, h('tr', {},
          h('th', {}, 'ت'), h('th', {}, 'اسم المنتج'), h('th', {}, 'الوحدة'), h('th', {}, 'العدد'),
          h('th', {}, 'سعر التكلفة'), h('th', {}, 'سعر البيع'), h('th', {}, 'المجموع'),
          h('th', { class: 'th-expiry' }, 'الإكسباير'))),
        tbody)));
    const scroller = cartWrap.querySelector('.tbl-scroll');
    if (scroller) scroller.addEventListener('scroll', () => { if (!barPinned) scheduleHideBar(); }, { passive: true });
    if (actBar.classList.contains('show')) {
      if (barPinned || st.cart[barIdx]) placeBar();
      else hideBar();
    }
  };

  const actBar = h('div', { class: 'cart-act-bar', 'aria-hidden': 'true' });
  let barIdx = -1, barHideT = 0, barPinned = false, barHover = false;
  const placeBar = () => {
    const row = cartWrap.querySelector(`tbody tr[data-cart-index="${barIdx}"]`);
    if (!row) return hideBar();
    const r = row.getBoundingClientRect(), wrapR = cartWrap.getBoundingClientRect();
    const bw = actBar.offsetWidth || 180, bh = actBar.offsetHeight || 46;
    let left = wrapR.left - bw - 14;
    if (left < 8) left = 8;
    let top = r.top + r.height / 2 - bh / 2;
    top = Math.max(8, Math.min(window.innerHeight - bh - 8, top));
    actBar.style.left = left + 'px';
    actBar.style.top = top + 'px';
  };
  const buildBar = i => {
    const it = st.cart[i];
    if (!it) return false;
    const rm = h('button', { class: 'icon-btn del', title: 'إزالة من السلة', 'aria-label': 'إزالة من السلة', html: icon('close'),
      onclick: () => {
        const keyboardFocus = actBar.contains(document.activeElement);
        barPinned = true;
        st.cart.splice(i, 1);
        st.renderCart(); st.renderTotals();
        if (st.cart[i]) { buildBar(i); placeBar(); } else hideBar();
        if (keyboardFocus) (cartWrap.querySelector(`tr[data-cart-index="${Math.min(i, st.cart.length - 1)}"] select`) || sInput).focus();
      } });
    actBar.innerHTML = '';
    const rowEl = h('div', { class: 'row-act' },
      h('button', { class: 'icon-btn view', title: 'تفاصيل المنتج', 'aria-label': 'تفاصيل المنتج', html: icon('eye'), onclick: () => openTab('details', { productId: it.productId }) }), rm);
    actBar.append(rowEl);
    return true;
  };
  const hideBar = () => {
    clearTimeout(barHideT); barHideT = 0;
    barPinned = false; barIdx = -1;
    actBar.classList.remove('show');
    actBar.setAttribute('aria-hidden', 'true');
  };
  const scheduleHideBar = () => {
    if (barPinned || actBar.contains(document.activeElement) || cartWrap.contains(document.activeElement)) return;
    clearTimeout(barHideT);
    barHideT = setTimeout(hideBar, 220);
  };
  const showBar = i => {
    clearTimeout(barHideT); barHideT = 0;
    if (barIdx !== i || !actBar.classList.contains('show')) {
      if (!buildBar(i)) return;
      barIdx = i;
    }
    placeBar();
    actBar.classList.add('show');
    actBar.setAttribute('aria-hidden', 'false');
  };
  cartWrap.addEventListener('focusin', e => {
    const row = e.target.closest('tr[data-cart-index]');
    if (row) showBar(+row.dataset.cartIndex);
  });
  cartWrap.addEventListener('focusout', () => { barPinned = false; setTimeout(scheduleHideBar, 0); });
  cartWrap.addEventListener('keydown', e => {
    const row = e.target.closest('tr[data-cart-index]');
    if (!row || e.key !== 'Tab' || e.shiftKey) return;
    const controls = row.querySelectorAll('input:not([disabled]),select:not([disabled]),button:not([disabled])');
    if (e.target !== controls[controls.length - 1]) return;
    e.preventDefault();
    showBar(+row.dataset.cartIndex);
    actBar.querySelector('button').focus();
  });
  actBar.addEventListener('keydown', e => {
    if (e.key !== 'Tab') return;
    const buttons = actBar.querySelectorAll('button');
    const row = cartWrap.querySelector(`tr[data-cart-index="${barIdx}"]`);
    if (e.shiftKey && e.target === buttons[0]) {
      e.preventDefault();
      const controls = row?.querySelectorAll('input:not([disabled]),select:not([disabled]),button:not([disabled])');
      (controls?.[controls.length - 1] || sInput).focus();
    } else if (!e.shiftKey && e.target === buttons[buttons.length - 1]) {
      e.preventDefault();
      (row?.nextElementSibling?.querySelector('select,input,button') || discInp).focus();
    }
  });
  actBar.addEventListener('focusin', () => { clearTimeout(barHideT); barHideT = 0; });
  actBar.addEventListener('focusout', () => { barPinned = false; setTimeout(scheduleHideBar, 0); });
  actBar.addEventListener('mouseenter', () => { barHover = true; clearTimeout(barHideT); barHideT = 0; });
  actBar.addEventListener('mouseleave', () => { barHover = false; barPinned = false; scheduleHideBar(); });
  center.append(actBar);

  /* الإجماليات + زر الإرجاع الوحيد */
  const subEl = h('div', { class: 'tval' }, '0');
  const grandEl = h('div', { class: 'tval' }, h('span', {}, '0'), ' ', h('small', {}, cur()));
  const discInp = moneyInput({ min: 0, placeholder: '0', value: st.discount || '' });
  discInp.addEventListener('input', () => { st.discount = num(discInp.value); st.renderTotals(); });
  st.renderTotals = () => {
    const sub = st.cart.reduce((s, it) => s + it.sale * it.qty, 0);
    animNum(subEl, sub);
    animNum(grandEl.firstChild, Math.max(0, sub - st.discount));
  };
  const footer = h('div', { class: 'pos-footer' },
    h('div', { class: 'totals-row' },
      h('div', { class: 'total-card' }, h('label', {}, 'مجموع المسترجع'), subEl),
      h('div', { class: 'total-card' }, h('label', {}, 'الخصم'), h('div', { class: 'discount-wrap' }, discInp)),
      h('div', { class: 'total-card grand red-grand' }, h('label', {}, 'المبلغ المسترجع للزبون'), grandEl)),
    h('div', { class: 'pay-row' },
      h('button', { class: 'pay-btn credit', onclick: () => startReturnSale(tab) },
        h('span', { html: icon('refresh') }), 'إرجاع البيع ', h('kbd', {}, 'Ctrl+S'))));

  /* اللوح الذكي (25%): آخر 5 فواتير بيع لآخر صنف أُدخل — ويتبدل تلقائياً مع كل صنف جديد */
  const side = h('div', { class: 'pos-side' });
  side.append(h('div', { class: 'side-tabs' }, h('div', { class: 'side-tab active' }, 'سجل بيع الصنف')));
  const sideBody = h('div', { class: 'side-body' });
  st.drawSide = () => {
    sideBody.innerHTML = '';
    const pid = st.activeProductId;
    if (!pid) { sideBody.append(h('div', { class: 'empty-note' }, 'أدخل أي صنف لسلة الإرجاع', h('br'), 'وستظهر هنا آخر 5 قوائم بيع له')); return; }
    const p = findProd(pid);
    sideBody.append(h('div', { class: 'inv-mini', style: { cursor: 'default', borderColor: 'var(--green-soft)', background: 'var(--green-ghost)' } },
      h('div', { class: 'im-top' }, h('span', {}, p ? p.brandName : '—'), h('span', { class: 'badge g' }, 'آخر 5 مبيعات'))));
    const sales = state.sales.filter(s => s.type === 'sale' && (s.items || []).some(x => x.productId === pid)).sort((a, b) => b.ts - a.ts).slice(0, 5);
    if (!sales.length) { sideBody.append(h('div', { class: 'empty-note' }, 'لم يُبع هذا الصنف سابقاً')); return; }
    sales.forEach(s => {
      const itm = s.items.find(x => x.productId === pid);
      sideBody.append(h('div', { class: 'inv-mini', style: { cursor: 'default' } },
        h('div', { class: 'im-top' }, h('span', {}, `${fmtDate(s.ts)} • ${fmtTime(s.ts)}`), h('b', {}, `${fmt(itm.qty)} ${itm.unitName || ''}`)),
        h('div', { class: 'im-sub' }, h('span', {}, `${s.employeeName} • ${s.customerName || 'زبون نقدي'}`), h('span', { class: 'badge g' }, `${fmt(itm.total)} ${cur()}`)),
        h('div', { class: 'side-actions', style: { margin: '8px 0 0' } },
          h('button', { class: 'mini-btn blue', onclick: () => viewSaleModal(s) }, h('span', { html: icon('eye') }), 'عرض'),
                    h('button', { class: 'mini-btn green', onclick: () => openTab('editsale', { saleId: s.id }) }, h('span', { html: icon('edit') }), 'تعديل'))));
    });
  };
  side.append(sideBody);

  center.append(cartWrap);
  wrap.append(h('div', { style: { flex: 1, display: 'flex', minHeight: 0 } }, center, side), footer);
  tab.el.append(wrap);
  st.renderCart(); st.renderTotals(); st.drawSide();
  setTimeout(() => sInput.focus(), 60);
}
function addRetItem(tab, p) {
  const st = tab.state;
  const ex = st.cart.find(it => it.productId === p.id && it.unitIdx === p.units.length - 1);
  if (ex) { ex.qty++; st.lastAdded = ex; }
  else {
    const line = { productId: p.id, name: p.brandName, unitIdx: p.units.length - 1, qty: 1,
      cost: costPerUnit(p, p.units.length - 1), sale: salePerUnit(p, p.units.length - 1) };
    st.cart.push(line); st.lastAdded = line;
  }
  if (typeof BatchFlow !== 'undefined' && BatchFlow) BatchFlow.defaultLine(p, st.lastAdded); // ترجع لدفعتها الأقرب
  st.activeProductId = p.id; // اللوح الذكي يتبع آخر صنف مُدخل
  st.renderCart(); st.renderTotals(); st.drawSide();
}
function startReturnSale(tab) {
  const st = tab.state;
  if (st.processing) return;
  if (!st.cart.length) return toast('سلة الإرجاع فارغة', 'r');
  openCheckoutCustomer(tab, 'return', customerId => finalizeReturnSale(tab, customerId));
}
async function finalizeReturnSale(tab, customerId) {
  return ActionHistory.perform('حفظ إرجاع بيع', tab, () => finalizeReturnSaleRaw(tab, customerId));
}
async function finalizeReturnSaleRaw(tab, customerId) {
  const st = tab.state;
  if (st.processing) return;
  if (!st.cart.length) return toast('سلة الإرجاع فارغة', 'r');
  const yes = await confirmBox('تأكيد إرجاع البيع؟ ستعود الأصناف إلى المخزون وتُسجَّل العملية في تقرير المبيعات كاسترجاع بيع.', { okLabel: 'إرجاع البيع', icon: 'refresh', danger: true, enterOk: true });
  if (!yes) return;
  st.processing = true;
  try {
    const acc = me();
    const items = st.cart.map(it => {
      const p = findProd(it.productId);
      return { ...it, unitName: p ? p.units[it.unitIdx].name : it.unitName || '', qtyBase: p ? it.qty * unitFactor(p, it.unitIdx) : it.qty, total: it.sale * it.qty };
    });
    const subtotal = items.reduce((s, it) => s + it.total, 0);
    const cost = items.reduce((s, it) => s + it.cost * it.qty, 0);
    const net = Math.max(0, subtotal - st.discount);
    const ts = Date.now();
    const ret = {
      id: uid(), type: 'return', version: 1, versions: [],
      items, subtotal, discount: st.discount, net, cost, profit: -(net - cost),
      pay: 'cash', customerId: customerId || null, customerName: customerId ? (findCust(customerId) || {}).name : 'زبون نقدي',
      employeeId: acc.id, employeeName: acc.name,
      ts, date: dateStr(ts), time: timeStr(ts), deviceId: DEVICE_ID,
    };
    await save('sales', ret);
    const stockBefore = captureProductStock(items);
    applySaleStockIn(items);       // ★ المرتجع يدخل لدفعة الإكسباير المختارة في السلة
    for (const it of items) { const p = findProd(it.productId); if (p) await save('products', p); }
    await notifyStocktakeChange({ store: 'sales', id: ret.id, type: 'return', operation: 'create', version: ret.version, ts: ret.ts, party: ret.customerName }, stockBefore);
    st.cart = []; st.discount = 0; st.activeProductId = null;
    renderTabContent(tab); renderSideNav();
    toast(`تم إرجاع البيع — ${fmt(net)} ${cur()} وعادت الأصناف للمخزون`, 'b');
  } catch (e) {
    console.error('finalizeReturnSale:', e);
    toast('تعذّر إتمام الإرجاع: ' + ((e && e.message) || e) + ' — السلة محفوظة', 'r');
  } finally {
    st.processing = false;
  }
}

/* ───────────────────────── 24-ب) إرجاع شراء ───────────────────────── */
function renderReturnPurchase(tab) {
  const st = tab.state;
  st.items = st.items || [];
  const page = h('div', { class: 'pos-layout' });
  const center = h('div', { class: 'pos-center' });

  const supSel = h('select', {}, h('option', { value: '' }, '— اختر المذخر —'),
    state.suppliers.filter(s => !s.deleted).map(s => h('option', { value: s.id, selected: st.supplierId === s.id }, s.name)));
  const debtEl = h('b', { style: { color: 'var(--red)', fontSize: '15px' } }, '—');
  const drawDebt = () => { const s = findSup(st.supplierId); if (s) animNum(debtEl, s.debt || 0, ' ' + cur()); else debtEl.textContent = '—'; };
  supSel.addEventListener('change', () => { st.supplierId = supSel.value || null; drawDebt(); });
  drawDebt();
  center.append(h('div', { class: 'filter-bar' },
    h('div', { class: 'f-group' }, h('label', {}, 'المذخر'), supSel),
    h('div', { class: 'f-group' }, h('label', {}, 'الدين الحالي'), debtEl),
    h('div', { class: 'spacer' })));

  const sInput = h('input', { placeholder: 'أدخل باركود الصنف المُرجَع أو ابحث بالاسم…', autocomplete: 'off' });
  const sugBox = h('div', { class: 'suggestions' });
  setupTransactionShortcuts(tab, sInput, {
    items: st.items, kind: 'purchase', sugBox,
    render: () => st.renderItems(), renderTotals: () => drawTotals()
  });
  let sugItems = [], selIdx = -1;
  bindProductSearch(sInput, () => {
    const q = sInput.value;
    sugItems = searchProducts(q); selIdx = -1;
    sugBox.innerHTML = '';
    if (!q.trim()) { sugBox.classList.remove('show'); return; }
    if (!sugItems.length) sugBox.append(h('div', { class: 'sug-empty' }, 'غير موجود في المخزن'));
    else sugItems.forEach((p, i) => sugBox.append(h('div', { class: 'sug-item' + (i === selIdx ? ' sel' : ''), onclick: () => pick(p) },
      h('span', { class: 'sug-ic', html: icon('pill') }),
      h('div', { class: 'sug-name' }, p.brandName,coTag(p), h('small', {}, `${p.form || ''} ${p.dose || ''}`)),
      h('span', { class: 'sug-price' }, `آخر شراء ${fmt(latestPurchaseCostBase(p) * unitFactor(p, 0))} / ${bigUnitName(p)}`))));
    sugBox.classList.add('show');
  });
  sInput.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!sugItems.length) return;
      selIdx = e.key === 'ArrowDown' ? Math.min(selIdx + 1, sugItems.length - 1) : Math.max(selIdx - 1, 0);
      $$('.sug-item', sugBox).forEach((el, i) => el.classList.toggle('sel', i === selIdx));
    } else if (e.key === 'Enter') {
      if (selIdx >= 0 && sugItems[selIdx]) pick(sugItems[selIdx]);
      else if (sugItems.length) pick(sugItems[0]);
    } else if (e.key === 'Escape') sugBox.classList.remove('show');
  });
  function pick(p) { addRetPurchItem(tab, p); sInput.value = ''; sugBox.classList.remove('show'); sInput.focus(); }
  center.append(h('div', { class: 'search-engine' },
    h('div', { class: 'search-box' }, h('span', { html: icon('barcode') }), sInput,
      h('span', { class: 'search-hint' }, 'الإرجاع يُنقص المخزون')), sugBox));

  const cartWrap = h('div', { class: 'cart-wrap cart-grid-wrap' });
  st.renderItems = () => {
    dsKeepView(cartWrap);
    cartWrap.innerHTML = '';
    if (!st.items.length) {
      cartWrap.append(h('div', { class: 'cart-empty' }, h('span', { html: icon('purchase') }), h('p', {}, 'أدخل الأصناف المُرجعة للمذخر')));
      return;
    }
    const tbody = h('tbody');
    st.items.forEach((it, i) => {
      const p = findProd(it.productId);
      const totalTd = h('td', { class: 'td-num td-total' }, fmt(it.buyPrice * it.qty));
      const live = () => { totalTd.textContent = fmt(it.buyPrice * it.qty); drawTotals(); };
      tbody.append(h('tr', { dataset: { cartKey: `${it.productId}|${it.unitIdx}`, cartIndex: i } },
        h('td', { class: 'td-seq' }, i + 1),
        h('td', { class: 'td-name' }, it.name, h('small', {}, p ? `${p.form || ''} ${p.dose || ''}` : '')),
        h('td', { class: 'td-unit' }, p ? (() => {
          const sel = h('select', { class: 'qp-unit', 'aria-label': 'التعبئة' }, p.units.map((u, ui) => h('option', { value: ui, selected: ui === it.unitIdx }, u.name)));
          sel.addEventListener('change', () => { it.unitIdx = +sel.value; it.buyPrice = Math.round(latestPurchaseCostBase(p) * unitFactor(p, it.unitIdx) * 100) / 100; sel.blur(); st.renderItems(); drawTotals(); sInput.focus(); });
          return h('div', { class: 'unit-box' }, sel);
        })() : (it.unitName || '')),
        h('td', { class: 'td-qty' }, (() => {
          const q = h('input', { class: 'qp-num', type: 'number', value: it.qty, min: 1, 'aria-label': 'العدد' });
          const apply = () => { it.qty = Math.max(1, num(q.value) || 1); live(); };
          q.addEventListener('input', apply); q.addEventListener('change', apply);
          return q;
        })()),
        h('td', { class: 'td-sale' }, (() => {
          const pr = moneyInput({ value: it.buyPrice, min: 0, class: 'price-inp', 'aria-label': 'سعر الشراء' });
          const apply = () => { it.buyPrice = num(pr.value); live(); };
          pr.addEventListener('input', apply); pr.addEventListener('change', apply);
          return pr;
        })()),
        totalTd,
        h('td', {}, h('button', { class: 'icon-btn del', html: icon('trash'), onclick: () => { st.items.splice(i, 1); st.renderItems(); drawTotals(); } })),
      ));
    });
    cartWrap.append(h('div', { class: 'tbl-scroll' },
      h('table', { class: 'tbl cart-tbl cart-grid cart-ret-buy' },
        h('thead', {}, h('tr', {}, h('th', {}, 'ت'), h('th', {}, 'المنتج'), h('th', {}, 'الوحدة'), h('th', {}, 'العدد'), h('th', {}, 'سعر الشراء'), h('th', {}, 'المجموع'), h('th', {}, 'حذف'))),
        tbody)));
  };

  const totalEl = h('div', { class: 'tval' }, h('span', {}, '0'), ' ', h('small', {}, cur()));
  function drawTotals() { animNum(totalEl.firstChild, st.items.reduce((s, it) => s + it.buyPrice * it.qty, 0)); }
  st.drawTotals = drawTotals;
  const footer = h('div', { class: 'pos-footer' },
    h('div', { class: 'totals-row' },
      h('div', { class: 'total-card grand red-grand' }, h('label', {}, 'إجمالي المُرجَع للمذخر'), totalEl)),
    h('div', { class: 'pay-row' },
      h('button', { class: 'pay-btn credit', onclick: () => saveReturnPurchaseModal(tab) }, h('span', { html: icon('refresh') }), 'حفظ إرجاع الشراء ', h('kbd', {}, 'Ctrl+S'))));

  center.append(cartWrap);
  const side = h('div', { class: 'pos-side' });
  side.append(h('div', { class: 'side-tabs' }, h('div', { class: 'side-tab active' }, 'استرجاعات الشراء السابقة')));
  const sideBody = h('div', { class: 'side-body' });
    state.purchases.filter(p => p.type === 'purchase' && !p.deleted).sort((a, b) => b.ts - a.ts).slice(0, 30).forEach(pu =>
    sideBody.append(h('div', { class: 'inv-mini', onclick: () => openTab('editpurch', { purchaseId: pu.id, readonly: true }) },
      h('div', { class: 'im-top' }, h('span', {}, pu.supplierName), h('b', {}, `${fmt(pu.total)} ${cur()}`)),
      h('div', { class: 'im-sub' }, h('span', {}, `${fmtDate(pu.ts)} ${fmtTime(pu.ts)}`),
        h('span', { class: 'badge ' + (pu.pay === 'cash' ? 'g' : 'r') }, pu.pay === 'cash' ? 'كاش مسترد' : 'أُنقص من الدين')))));
  if (!sideBody.children.length) sideBody.append(h('div', { class: 'empty-note' }, 'لا استرجاعات سابقة'));
  side.append(sideBody);
  page.append(h('div', { style: { flex: 1, display: 'flex', minHeight: 0 } }, center, side), footer);
  tab.el.append(page);
  st.renderItems(); drawTotals();
  setTimeout(() => sInput.focus(), 60);
}
function addRetPurchItem(tab, p) {
  const st = tab.state;
  st.items = st.items || [];
  const ex = st.items.find(it => it.productId === p.id && it.unitIdx === 0);
  if (ex) { ex.qty += 1; st.lastAdded = ex; }
  else {
    const line = { productId: p.id, name: p.brandName, unitIdx: 0, qty: 1,
      buyPrice: Math.round(latestPurchaseCostBase(p) * unitFactor(p, 0) * 100) / 100 };
    st.items.push(line); st.lastAdded = line;
  }
  if (st.renderItems) st.renderItems();
  if (st.drawTotals) st.drawTotals();
}
async function saveReturnPurchaseModal(tab) {
  const st = tab.state;
  if (!st.items.length) return toast('القائمة فارغة', 'r');
  if (!st.supplierId) return toast('اختر المذخر أولاً', 'r');
  const sup = findSup(st.supplierId);
  const total = st.items.reduce((s, it) => s + it.buyPrice * it.qty, 0);
  openModal({
    title: 'تسوية إرجاع الشراء', icon: 'refresh',
    body: h('div', {},
      h('div', { class: 'sum-card r', style: { marginBottom: '10px' } }, h('label', {}, `قيمة الأصناف المُرجعة للمذخر «${sup.name}»`), h('b', {}, animSpan(total, ' ' + cur()))),
      h('div', { class: 'sum-card n' }, h('label', {}, 'الدين الحالي قبل الإرجاع'), h('b', {}, animSpan(sup.debt || 0, ' ' + cur())))),
    actions: [
      { label: 'إلغاء', cls: 'n', onClick: c => c() },
      { label: 'آجل (يُنقص الدين)', cls: 'r', icon: 'clock', big: true, onClick: c => { c(); finalizeReturnPurchase(tab, 'credit'); } },
      { label: 'كاش (مبلغ مسترد)', cls: 'g', icon: 'cash', big: true, onClick: c => { c(); finalizeReturnPurchase(tab, 'cash'); } },
    ],
  });
}
async function finalizeReturnPurchase(tab, pay) {
  return ActionHistory.perform('حفظ إرجاع شراء', tab, () => finalizeReturnPurchaseRaw(tab, pay));
}
async function finalizeReturnPurchaseRaw(tab, pay) {
  const st = tab.state;
  if (st.saving) return;
  if ((st.items || []).some(it => it.sourceDocId) && window.Markolo) {
    const sourceError = window.Markolo.validateReturn(st.items, st.supplierId);
    if (sourceError) { toast(sourceError, 'r'); return; }
  }
  const shortage = returnStockError(st.items || []);
  if (shortage) return toast(shortage, 'r');
  const sup = findSup(st.supplierId);
  const acc = me();
  const ts = Date.now();
  const items = st.items.map(it => {
    const p = findProd(it.productId);
    const ui = p ? Math.max(0, Math.min(p.units.length - 1, +it.unitIdx || 0)) : 0;
    const qtyBase = p ? Math.round((+it.qty || 0) * unitFactor(p, ui) * 100) / 100 : (+it.qty || 0);
    const factor = p ? unitFactor(p, ui) : 1;
    const costBase = it.sourceDocId ? Math.max(0, +it.buyPrice) / (factor || 1) : (+it.buyPrice > 0 ? (+it.buyPrice / (factor || 1)) : latestPurchaseCostBase(p));
    return { ...it, unitIdx: ui, unitName: p ? p.units[ui].name : '',
      qtyBase, costBase: Math.round(costBase * 10000) / 10000, total: (+it.buyPrice || 0) * (+it.qty || 0) };
  });
  const total = items.reduce((s, it) => s + it.total, 0);
  const pu = {
    id: uid(), type: 'return', version: 1, versions: [],
    supplierId: sup.id, supplierName: sup.name, listNum: state.purchases.length + 1,
    items, discount: 0, total, pay, debtAfter: sup.debt || 0,
    employeeId: acc.id, employeeName: acc.name,
    ts, date: dateStr(ts), time: timeStr(ts), deviceId: DEVICE_ID,
  };
  st.saving = true;
  try {
    await save('purchases', pu);
    const stockBefore = captureProductStock(items);
    await applyPurchaseStockLines(items, -1);
    await notifyStocktakeChange({ store: 'purchases', id: pu.id, type: 'return', operation: 'create', version: pu.version, ts: pu.ts, listNum: pu.listNum, party: pu.supplierName }, stockBefore);
    await recomputeSupplierDebt(sup.id);
    st.items = []; st.supplierId = null;
    renderTabContent(tab); renderSideNav();
    toast(`حُفظ إرجاع الشراء — ${fmt(total)} ${cur()} ${pay === 'credit' ? '(أُنقص من دين المذخر)' : '(مبلغ مسترد نقداً)'}`, 'b');
    return pu;
  } finally { st.saving = false; }
}

/* ───────────────────────── 24-ج) كشف حساب مذخر ───────────────────────── */
function renderStatement(tab) {
  const st = tab.state;
  st.f = st.f || { supplier: '', from: '', to: '', sortKey: 'ts', sortDir: 1 };
  const page = h('div', { class: 'page' });
  page.append(h('div', { class: 'page-head' }, h('div', { class: 'page-title' }, h('span', { html: icon('receipt') }), 'كشف حساب مذخر')));
  const supSel = h('select', {}, h('option', { value: '' }, '— اختر المذخر —'),
    state.suppliers.filter(s => !s.deleted).map(s => h('option', { value: s.id, selected: st.f.supplier === s.id }, s.name)));
  supSel.addEventListener('change', () => { st.f.supplier = supSel.value; draw(); });
  const fromI = h('input', { type: 'date', value: st.f.from }), toI = h('input', { type: 'date', value: st.f.to });
  fromI.addEventListener('change', () => { st.f.from = fromI.value; draw(); });
  toI.addEventListener('change', () => { st.f.to = toI.value; draw(); });
  page.append(h('div', { class: 'filter-bar' },
    h('div', { class: 'f-group' }, h('label', {}, 'المذخر'), supSel),
    h('div', { class: 'f-group' }, h('label', {}, 'من'), fromI, h('label', {}, 'إلى'), toI)));
  const bodyBox = h('div', { class: 'page-body' });
  const footBox = h('div', { class: 'page-footer' });
  page.append(bodyBox, footBox);

    function allEvents() { /* كل حركات المذخر مرتبة تصاعدياً لحساب الرصيد المتراكم الصحيح */
    if (!st.f.supplier) return [];
    const evs = [];
    const sup0 = findSup(st.f.supplier);
    if (sup0 && sup0.openingDebt) evs.push({ kind: 'opening', ts: sup0.createdAt || 0,
      doc: { supplierName: sup0.name, amount: sup0.openingDebt, ts: sup0.createdAt || Date.now(), date: dateStr(sup0.createdAt || Date.now()), time: timeStr(sup0.createdAt || Date.now()) } });
    state.purchases.filter(p => p.supplierId === st.f.supplier && !p.deleted)
      .forEach(p => evs.push({ kind: p.type === 'purchase' ? 'buy' : 'buyret', doc: p, ts: p.ts }));
    state.payments.filter(p => p.supplierId === st.f.supplier && !p.deleted)
      .forEach(p => evs.push({ kind: p.kind === 'deposit' ? 'deposit' : 'pay', doc: p, ts: p.ts }));
    evs.sort((a, b) => a.ts - b.ts);
    let run = 0;
    evs.forEach(e => {
      const d = e.doc;
      if (e.kind === 'opening') run += d.amount;
      else if (e.kind === 'buy') run += d.pay === 'credit' ? d.total : 0;
      else if (e.kind === 'buyret') run -= d.pay === 'credit' ? d.total : 0;
      else if (e.kind === 'pay') run -= d.amount + (d.discount || 0);
      else run -= d.amount;
      e.after = run; // الرصيد المتراكم بعد العملية مباشرة
    });
    return evs;
  }
  function draw() {
    bodyBox.innerHTML = ''; footBox.innerHTML = '';
    if (!st.f.supplier) { bodyBox.append(h('div', { class: 'empty-note' }, 'اختر مذخراً من الأعلى لعرض كشف حسابه الكامل')); return; }
    const sup = findSup(st.f.supplier);
    const evs = allEvents().filter(e => {
      const d = e.doc;
      return (!st.f.from || d.date >= st.f.from) && (!st.f.to || d.date <= st.f.to);
    });
    const sort = st.f.sortKey || 'ts', dir = st.f.sortDir || 1;
    evs.sort((a, b) => {
      if (sort === 'listNum') {
        const x = +a.doc.listNum || 0, y = +b.doc.listNum || 0;
        if (!x && !y) return a.ts - b.ts;
        if (!x) return 1;
        if (!y) return -1;
        return (x - y) * dir || a.ts - b.ts;
      }
      if (sort === 'invoiceTs') {
        const x = InvoiceDateTime.valid(a.doc.invoiceTs), y = InvoiceDateTime.valid(b.doc.invoiceTs);
        if (!x && !y) return a.ts - b.ts;
        if (!x) return 1;
        if (!y) return -1;
        return (x - y) * dir || a.ts - b.ts;
      }
      return (a.ts - b.ts) * dir || a.ts - b.ts;
    });
    const sortHead = (key, label) => h('th', { class: 'sortable', title: 'ترتيب العرض فقط — الرصيد المتراكم يبقى محسوباً بوقت الحفظ',
      onclick: () => { if (st.f.sortKey === key) st.f.sortDir *= -1; else { st.f.sortKey = key; st.f.sortDir = 1; } draw(); } },
      label, st.f.sortKey === key ? h('span', { class: 'sort-arw' }, st.f.sortDir === -1 ? ' ▼' : ' ▲') : null);
    const tbody = h('tbody');
    evs.forEach(e => {
      const d = e.doc;
            const isDoc = e.kind === 'buy' || e.kind === 'buyret';
      const label = e.kind === 'opening' ? 'رصيد افتتاحي' : e.kind === 'buy' ? 'شراء' : e.kind === 'buyret' ? 'استرجاع شراء' : e.kind === 'pay' ? 'تسديد' : 'إيداع';
      const badgeCls = e.kind === 'opening' ? 'n' : e.kind === 'buy' ? 'b' : e.kind === 'buyret' ? 'r' : e.kind === 'pay' ? 'g' : 'n';
      const amount = isDoc ? d.total : (e.kind === 'pay' ? d.amount + (d.discount || 0) : d.amount);
      const sign = (e.kind === 'buy' || e.kind === 'opening') ? '+' : '−';
      const edited = isDoc && (d.version || 1) > 1;
      const recon = e.kind === 'buy' && AccountReconciliation.num(d.previousDebt) !== null ? reconcileInvoiceDocument(d) : null;
      const statusCell = !recon ? h('td', { class: 'recon-status-cell muted' }, '—') : recon.status === 'matched'
        ? h('td', { class: 'recon-status-cell ok', title: recon.summary }, h('span', {}, '✓ مطابق'))
        : h('td', { class: 'recon-status-cell bad', title: recon.summary + '\n' + (recon.candidates || []).map(c => c.title).join(' • ') },
          h('span', { class: 'recon-alert', title: recon.summary }, '!'),
          h('b', { dir: 'ltr' }, AccountReconciliation.statusText(recon)),
          h('small', {}, AccountReconciliation.subtitle(recon)));
      tbody.append(h('tr', {},
        h('td', { class: 'td-name' }, d.supplierName || (sup ? sup.name : '—')),
        h('td', {}, h('span', { class: 'badge ' + badgeCls }, label),
          edited ? h('span', { class: 'badge n', title: 'عُدّلت — عدد التعديلات' }, `ع${d.version}`) : null),
        h('td', { class: 'mono' }, d.listNum || '—'),
        h('td', { class: 'mono' }, InvoiceDateTime.display(d)),
        h('td', { class: 'mono' }, `${fmtDate(d.ts)} • ${fmtTime(d.ts)}`),
        h('td', { class: 'td-num', style: { color: e.kind === 'buy' ? 'var(--red)' : 'var(--green)' } }, `${sign} ${fmt(amount)}`),
        h('td', { class: 'td-num', style: { fontWeight: 900, color: e.after > 0 ? 'var(--red)' : 'var(--green)' } }, fmt(e.after)),
        statusCell,
                h('td', {}, e.kind === 'opening' ? '' : h('div', { class: 'row-act' },
          isDoc ? h('button', { class: 'icon-btn view', title: 'عرض القائمة', html: icon('eye'), onclick: () => openTab('editpurch', { purchaseId: d.id, readonly: true }) }) : null,
          !isDoc && Array.isArray(d.papers) && d.papers.length ? h('button', { class: 'icon-btn view', title: 'عرض صورة وصل التسديد', html: icon('receipt'), onclick: () => ReceiptReader.viewer(d) }) : null,
          e.kind === 'buy' && recon ? h('button', { class: 'icon-btn view', title: 'ملف تدقيق الحساب', html: icon('download'), onclick: () => exportReconciliationCase({ doc: d, result: recon }) }) : null,
          isDoc
            ? h('button', { class: 'icon-btn edit', title: 'تعديل القائمة', html: icon('edit'), onclick: () => openTab('editpurch', { purchaseId: d.id }) })
            : h('button', { class: 'icon-btn edit', title: 'تعديل المبلغ', html: icon('edit'), onclick: () => editPaymentModal(d) }),
          h('button', { class: 'icon-btn del', title: 'حذف نهائي', html: icon('trash'), onclick: () => isDoc ? deletePurchaseDoc(d) : deletePaymentDoc(d) }))),
      ));
    });
    bodyBox.append(h('div', { class: 'tbl-scroll' }, h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {}, h('th', {}, 'اسم المذخر'), h('th', {}, 'نوع العملية'), sortHead('listNum', 'رقم القائمة'), sortHead('invoiceTs', 'تاريخ ووقت القائمة عند المذخر'), sortHead('ts', 'وقت الحفظ بالنظام'),
        h('th', {}, 'المبلغ'), h('th', {}, 'الرصيد المتراكم'), h('th', {}, 'حالة المطابقة'), h('th', {}, 'إجراء'))), tbody)));
    if (!evs.length) bodyBox.append(h('div', { class: 'empty-note' }, 'لا عمليات لهذا المذخر في الفترة المحددة'));
    const buys = evs.filter(e => e.kind === 'buy').reduce((s, e) => s + e.doc.total, 0);
    const rets = evs.filter(e => e.kind === 'buyret').reduce((s, e) => s + e.doc.total, 0);
    const pays = evs.filter(e => e.kind === 'pay' || e.kind === 'deposit').reduce((s, e) => s + e.doc.amount + (e.doc.discount || 0), 0);
    footBox.append(
      h('div', { class: 'sum-card b' }, h('label', {}, 'إجمالي المشتريات'), h('b', {}, animSpan(buys))),
      h('div', { class: 'sum-card r' }, h('label', {}, 'إجمالي الاسترجاعات'), h('b', {}, animSpan(rets))),
      h('div', { class: 'sum-card g' }, h('label', {}, 'إجمالي التسديدات والإيداعات'), h('b', {}, animSpan(pays))),
      h('div', { class: 'sum-card big' }, h('label', {}, 'الدين المتراكم الحالي'), h('b', {}, animSpan(sup ? sup.debt || 0 : 0, ' ' + cur()))));
  }
  draw();
  tab.el.append(page);
}

/* عرض/تعديل/حذف عمليات كشف الحساب — الحذف يعكس أثره على المخزون والدين */
function editPaymentModal(pay) {
  const amtInp = moneyInput({ min: 0, value: pay.amount });
  const discInp = moneyInput({ min: 0, value: pay.discount || 0 });
  openModal({
    title: `تعديل ${pay.kind === 'deposit' ? 'إيداع' : 'تسديد'} — ${pay.supplierName || ''}`, icon: 'edit',
    body: h('div', { class: 'form-grid' },
      h('div', { class: 'f-field' }, h('label', {}, 'المبلغ'), amtInp),
      h('div', { class: 'f-field' }, h('label', {}, 'الخصم'), discInp)),
    actions: [
      { label: 'إلغاء', cls: 'n', onClick: c => c() },
      { label: 'حفظ التعديل', cls: 'g', icon: 'check', big: true, onClick: async c => {
        await ActionHistory.perform('تعديل تسديد مذخر', null, async () => {
          pay.amount = num(amtInp.value); pay.discount = num(discInp.value);
          await save('payments', pay);
          await recomputeSupplierDebt(pay.supplierId);
          c(); refreshActiveTab(); toast('حُفظ التعديل وأُعيد حساب الدين المتراكم');
        });
      } },
    ],
  });
}
async function deletePurchaseDoc(pu) {
  return ActionHistory.perform('حذف قائمة شراء', null, () => deletePurchaseDocRaw(pu));
}
async function deletePurchaseDocRaw(pu) {
  if (pu.type === 'purchase' && state.purchases.some(d => !d.deleted && d.type === 'return' && (d.items || []).some(it => it.sourceDocId === pu.id))) return toast('لا يمكن حذف فاتورة لها إرجاعات مرتبطة. سوِّ الإرجاعات أولاً.', 'r');
  const version = +pu.version || 1;
  const yes = await confirmBox(`حذف ${pu.type === 'purchase' ? 'قائمة الشراء' : 'استرجاع الشراء'} رقم ${pu.listNum} نهائياً؟ سيُعكس أثرها على المخزون ويُعاد حساب دين المذخر.`, { danger: true, okLabel: 'حذف نهائي' });
  if (!yes) return;
  const current = state.purchases.find(d => d.id === pu.id && !d.deleted);
  if (current !== pu || (+current.version || 1) !== version) return toast('تغيّرت الفاتورة أثناء التأكيد. افتحها من جديد.', 'r');
  if (pu.type === 'purchase' && state.purchases.some(d => !d.deleted && d.type === 'return' && (d.items || []).some(it => it.sourceDocId === pu.id))) return toast('وصل إرجاع مرتبط أثناء التأكيد. لا يمكن حذف فاتورة المصدر.', 'r');
  const stockBefore = captureProductStock(pu.items);
  for (const it of pu.items || []) {
    const p = findProd(it.productId);
    if (p) {
      adjustPurchaseStockValue(p, (pu.type === 'purchase' ? -1 : 1) * (+it.qtyBase || 0), purchaseLineCostBase(it, p),
        { expiry: it.expiry || '', batchId: it.batchId || '' });
      await save('products', p);
    }
  }
  pu.deleted = true; // حذف منطقي — يُزامن لكل الأجهزة عبر save→push، يُخفى من التقارير، ويبقى قابلاً للتدقيق
  pu.deletedAt = Date.now();
  await save('purchases', pu);
  await notifyStocktakeChange({ store: 'purchases', id: pu.id, type: pu.type, operation: 'delete', version: pu.version, ts: pu.deletedAt, listNum: pu.listNum, party: pu.supplierName }, stockBefore);
  await recomputeSupplierDebt(pu.supplierId);
  refreshActiveTab(); renderSideNav();
  toast('حُذفت القائمة وعُكس أثرها على المخزون والدين', 'b');
}
async function deletePaymentDoc(pay) {
  return ActionHistory.perform('حذف تسديد', null, () => deletePaymentDocRaw(pay));
}
async function deletePaymentDocRaw(pay) {
  const yes = await confirmBox('حذف عملية التسديد/الإيداع نهائياً؟ سيُعاد حساب دين المذخر.', { danger: true, okLabel: 'حذف نهائي' });
  if (!yes) return;
  pay.deleted = true;
  await save('payments', pay);
  await recomputeSupplierDebt(pay.supplierId);
  refreshActiveTab();
  toast('حُذفت العملية وأُعيد حساب الدين', 'b');
}

/* ───────────────────────── 25) الإقلاع ───────────────────────── */
async function init() {
  $('#tab-add').innerHTML = icon('plus');
  $('#tab-add').onclick = () => openTab('pos');
  try {
    await DB.open();
    const [accounts, products, sales, purchases, suppliers, payments, customers, bonuses, wastes, stocktakes, settingsArr] = await Promise.all(
      ['accounts','products','sales','purchases','suppliers','payments','customers','bonuses','wastes','stocktakes','settings'].map(s => DB.all(s)));
    state.accounts = accounts; state.products = products; state.sales = sales; state.purchases = purchases;
    state.suppliers = suppliers; state.payments = payments; state.customers = customers; state.bonuses = bonuses;
    state.wastes = wastes; state.stocktakes = stocktakes;
        /* ★ زبون دائم: دكتورة نادية — يُنشأ مرة واحدة فقط إن لم يكن موجوداً */
    if (!state.customers.some(c => c.id === DR_NADIA_ID)) {
      await save('customers', { id: DR_NADIA_ID, name: 'دكتورة نادية', createdAt: Date.now() });
    }
    state.settings = settingsArr.find(s => s.id === 'app') || { ...DEFAULT_SETTINGS };
    const savedForms = [...new Set([...FORMS, ...(state.settings.formNames || []), ...state.products.map(p => p.form).filter(Boolean)])];
    if (JSON.stringify(savedForms) !== JSON.stringify(state.settings.formNames || [])) {
      state.settings.formNames = savedForms;
      await save('settings', state.settings);
    }
    if (!settingsArr.find(s => s.id === 'app')) await DB.put('settings', state.settings);
        /* ترحيل لمرة واحدة: أي كلمة مرور صريحة قديمة → بصمة PBKDF2. لا توجد كلمة مرور افتراضية في الكود إطلاقاً —
       تثبيت جديد بلا حسابات؟ زر «إنشاء حساب» بشاشة الدخول يصنع أول حساب ويمنحه دور المدير تلقائياً */
    for (const a of state.accounts) {
      if (a.password != null) {
        const wasDefault = a.id === 'acc_default_admin' && String(a.password) === '2005';
        await setPassword(a, a.password);
        if (wasDefault) a.mustChangePass = true; // كلمة 2005 المعروفة: إجبار على التغيير عند أول دخول
        await save('accounts', a);
      }
    }
  } catch (e) {
    console.error('init failed:', e);
    const row = $('#accounts-row'); row.innerHTML = '';
    row.append(h('div', { style: { textAlign: 'center', color: 'var(--red)', fontWeight: 800, lineHeight: 2.2 } },
      'تعذّر تحميل قاعدة البيانات المحلية', h('br'), String((e && e.message) || e), h('br'),
      h('button', { class: 'btn g', onclick: () => location.reload() }, 'إعادة المحاولة')));
    return;
  }
     renderLogin(); tickLoginClock();
  Sync.init();
  /* ★ الإقلاع: المرآة المحلية فوراً ثم سحبة السحابة — لا يُنتظر فتح الإعدادات، وإلا يستيقظ الماسح بلا مفاتيح */
  AIHub.arm();
  if (window.InvoiceScanner && typeof InvoiceScanner.loadAliases === 'function') InvoiceScanner.loadAliases().catch(() => {});
  window.addEventListener('online', () => Sync.init());
}
document.addEventListener('DOMContentLoaded', init);

/* ═══════════════ الحاسبة العلمية العائمة — اضغط + للفتح و Esc للإغلاق ═══════════════ */
const CalcEngine = (() => {
  const S = { deg: true, ans: 0 };
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const rad = x => (S.deg ? x * Math.PI / 180 : x);
  const deg = r => (S.deg ? r * 180 / Math.PI : r);
  const FN = {
    sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, exp: Math.exp, ln: Math.log, log: Math.log10,
    sin: x => Math.sin(rad(x)), cos: x => Math.cos(rad(x)), tan: x => Math.tan(rad(x)),
    asin: x => deg(Math.asin(x)), acos: x => deg(Math.acos(x)), atan: x => deg(Math.atan(x)),
  };
  const CONST = { pi: Math.PI, e: Math.E };
  const fact = n => {
    if (!Number.isInteger(n) || n < 0 || n > 170) throw new Error('المضروب للأعداد الصحيحة 0–170 فقط');
    let r = 1; for (let i = 2; i <= n; i++) r *= i; return r;
  };
  function tokenize(src) {
    const s = String(src)
      .replace(/[\u0660-\u0669]/g, d => d.charCodeAt(0) - 0x0660)
      .replace(/[\u06F0-\u06F9]/g, d => d.charCodeAt(0) - 0x06F0)
      .replace(/\u066B/g, '.').replace(/[\u066C,]/g, '')
      .replace(/×/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-')
      .replace(/π/g, 'pi').replace(/√/g, 'sqrt');
    const out = []; let i = 0, m;
    while (i < s.length) {
      const c = s[i], rest = s.slice(i);
      if (/\s/.test(c)) { i++; continue; }
      if ((m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest))) { out.push({ t: 'n', v: parseFloat(m[0]) }); i += m[0].length; continue; }
      if ((m = /^[a-zA-Z]+/.exec(rest))) { out.push({ t: 'i', v: m[0].toLowerCase() }); i += m[0].length; continue; }
      if ('+-*/^%!()'.includes(c)) { out.push({ t: 'o', v: c }); i++; continue; }
      throw new Error('رمز غير مفهوم: ' + c);
    }
    return out;
  }
  function parse(tk) {
    let p = 0;
    const peek = () => tk[p], next = () => tk[p++];
    const isOp = v => peek() && peek().t === 'o' && peek().v === v;
    const startsPrimary = () => { const t = peek(); return t && (t.t === 'n' || t.t === 'i' || (t.t === 'o' && t.v === '(')); };
    const close = () => { if (isOp(')')) next(); else if (peek()) throw new Error('قوس ناقص'); };
    function expr() { let v = term(); while (isOp('+') || isOp('-')) { const o = next().v; const r = term(); v = o === '+' ? v + r : v - r; } return v; }
    function term() {
      let v = unary();
      for (;;) {
        if (isOp('*')) { next(); v *= unary(); }
        else if (isOp('/')) { next(); v /= unary(); }
        else if (startsPrimary()) v *= unary();
        else return v;
      }
    }
    function unary() { if (isOp('-')) { next(); return -unary(); } if (isOp('+')) { next(); return unary(); } return power(); }
    function power() { const b = postfix(); if (isOp('^')) { next(); return Math.pow(b, unary()); } return b; }
    function postfix() {
      let v = primary();
      for (;;) {
        if (isOp('!')) { next(); v = fact(v); }
        else if (isOp('%')) { next(); v = v / 100; }
        else return v;
      }
    }
    function primary() {
      const t = next();
      if (!t) throw new Error('العملية ناقصة');
      if (t.t === 'n') return t.v;
      if (t.t === 'o' && t.v === '(') { const v = expr(); close(); return v; }
      if (t.t === 'i') {
        if (t.v === 'ans') return S.ans;
        if (own(CONST, t.v)) return CONST[t.v];
        if (own(FN, t.v)) {
          let a;
          if (isOp('(')) { next(); a = expr(); close(); } else a = postfix();
          return FN[t.v](a);
        }
        throw new Error('دالة غير معروفة: ' + t.v);
      }
      throw new Error('رمز في غير مكانه');
    }
    const v = expr();
    if (p < tk.length) throw new Error('رمز زائد في العملية');
    return v;
  }
  function run(src) {
    try {
      let v = parse(tokenize(src));
      if (typeof v !== 'number' || !isFinite(v)) throw new Error('نتيجة غير معرّفة');
      if (Math.abs(v) < 1e-12) v = 0;
      return { ok: true, value: v };
    } catch (e) { return { ok: false, msg: String((e && e.message) || e) }; }
  }
  const raw = n => String(+n.toPrecision(12));
  const fmtN = n => n.toLocaleString('en-US', { maximumFractionDigits: 10 });
  return { S, run, raw, fmt: fmtN };
})();

let _calcGeo = null, _calcExpr = '';
function closeCalc() {
  const w = document.getElementById('calc-win'); if (!w) return;
  _calcGeo = { x: w._x, y: w._y, w: w.offsetWidth, h: w.offsetHeight };
  _calcExpr = w._inp ? w._inp.value : '';
  w.remove();
}
function openCalc() {
  const g = _calcGeo || { x: 60, y: 90, w: 330, h: 470 };
  const win = h('div', { id: 'calc-win', class: 'calc-win', role: 'dialog', 'aria-label': 'الحاسبة' });
  win.style.width = g.w + 'px'; win.style.height = g.h + 'px';
  let x = g.x, y = g.y, just = false;
  const place = () => {
    x = Math.min(Math.max(0, x), Math.max(0, window.innerWidth - 90));
    y = Math.min(Math.max(0, y), Math.max(0, window.innerHeight - 44));
    win._x = x; win._y = y;
    win.style.transform = `translate(${x}px, ${y}px)`;
  };
  win._place = place;
  const inp = h('input', { class: 'calc-in', type: 'text', dir: 'ltr', spellcheck: 'false', autocomplete: 'off', placeholder: '0' });
  win._inp = inp;
  const res = h('div', { class: 'calc-res' }, '');
  const refresh = () => {
    res.classList.remove('err');
    const src = inp.value.trim();
    if (!src) { res.textContent = ''; return; }
    const r = CalcEngine.run(src);
    res.textContent = r.ok ? '= ' + CalcEngine.fmt(r.value) : '';
  };
  const equals = () => {
    const src = inp.value.trim(); if (!src) return;
    const r = CalcEngine.run(src);
    if (!r.ok) { res.textContent = r.msg; res.classList.add('err'); return; }
    CalcEngine.S.ans = r.value;
    inp.value = CalcEngine.raw(r.value);
    res.textContent = '= ' + CalcEngine.fmt(r.value);
    res.classList.remove('err');
    just = true;
  };
  const ins = t => {
    if (just) { if (!/^[+\-*\/^!%×÷−]/.test(t)) inp.value = ''; just = false; }
    const a = inp.selectionStart == null ? inp.value.length : inp.selectionStart;
    const b = inp.selectionEnd == null ? a : inp.selectionEnd;
    inp.value = inp.value.slice(0, a) + t + inp.value.slice(b);
    const c = a + t.length; inp.setSelectionRange(c, c);
    refresh(); inp.focus();
  };
  const back = () => {
    just = false;
    const a = inp.selectionStart == null ? inp.value.length : inp.selectionStart;
    const b = inp.selectionEnd == null ? a : inp.selectionEnd;
    if (a !== b) { inp.value = inp.value.slice(0, a) + inp.value.slice(b); inp.setSelectionRange(a, a); }
    else if (a > 0) { inp.value = inp.value.slice(0, a - 1) + inp.value.slice(a); inp.setSelectionRange(a - 1, a - 1); }
    refresh(); inp.focus();
  };
  inp.addEventListener('input', () => { just = false; refresh(); });
  inp.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); equals(); return; }
    if (just && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !/[+\-*\/^!%]/.test(e.key)) inp.value = '';
    if (e.key.length === 1 || e.key === 'Backspace' || e.key === 'Delete') just = false;
  });

  const D = d => [d, d, 'n'];
  const KEYS = [
    ['DEG', 'deg', 'fn'], ['(', '(', 'fn'], [')', ')', 'fn'], ['⌫', 'bs', 'op'], ['C', 'clr', 'clr'],
    ['sin', 'sin(', 'fn'], ['cos', 'cos(', 'fn'], ['tan', 'tan(', 'fn'], ['π', 'π', 'fn'], ['e', 'e', 'fn'],
    ['√', '√(', 'fn'], ['x²', '^2', 'fn'], ['xʸ', '^', 'fn'], ['ln', 'ln(', 'fn'], ['log', 'log(', 'fn'],
    D('7'), D('8'), D('9'), ['÷', '÷', 'op'], ['n!', '!', 'fn'],
    D('4'), D('5'), D('6'), ['×', '×', 'op'], ['%', '%', 'fn'],
    D('1'), D('2'), D('3'), ['−', '−', 'op'], ['Ans', 'Ans', 'fn'],
    D('0'), ['.', '.', 'n'], ['00', '00', 'n'], ['+', '+', 'op'], ['=', '=', 'eq'],
  ];
  const keys = h('div', { class: 'calc-keys' });
  KEYS.forEach(([label, act, cls]) => {
    const b = h('button', { type: 'button', tabindex: '-1', class: 'calc-k ' + cls }, label);
    if (act === 'deg') b.textContent = CalcEngine.S.deg ? 'DEG' : 'RAD';
    b.addEventListener('click', () => {
      if (act === 'bs') back();
      else if (act === 'clr') { inp.value = ''; just = false; refresh(); inp.focus(); }
      else if (act === '=') { equals(); inp.focus(); }
      else if (act === 'deg') { CalcEngine.S.deg = !CalcEngine.S.deg; b.textContent = CalcEngine.S.deg ? 'DEG' : 'RAD'; refresh(); inp.focus(); }
      else ins(act);
    });
    keys.append(b);
  });

  const head = h('div', { class: 'calc-head' },
    h('span', { class: 'calc-title' }, 'الحاسبة'),
    h('small', {}, '+ للفتح • Esc للإغلاق'),
    h('button', { type: 'button', tabindex: '-1', class: 'calc-x', title: 'إغلاق', html: icon('close'), onclick: closeCalc }));
  head.addEventListener('pointerdown', e => {
    if (e.target.closest('.calc-x')) return;
    e.preventDefault();
    head.setPointerCapture(e.pointerId);
    const sx = e.clientX - x, sy = e.clientY - y;
    const mv = ev => { x = ev.clientX - sx; y = ev.clientY - sy; place(); };
    const up = () => {
      head.removeEventListener('pointermove', mv);
      head.removeEventListener('pointerup', up);
      head.removeEventListener('pointercancel', up);
      inp.focus();
    };
    head.addEventListener('pointermove', mv);
    head.addEventListener('pointerup', up);
    head.addEventListener('pointercancel', up);
  });
  win.addEventListener('keydown', e => {
    if (e.key === '+') return;            /* يمر للمستمع العام — ويُحجب هناك داخل الحقول فيُكتب عادياً */
    e.stopPropagation();                   /* لا يتسرّب أي ضغط إلى نقطة البيع */
    if (e.key === 'Escape') { e.preventDefault(); closeCalc(); }
  });
  win.addEventListener('mousedown', e => { if (e.target.closest('.calc-k')) e.preventDefault(); });
  win.addEventListener('mouseup', () => { if (document.activeElement !== inp) inp.focus(); });

  win.append(head, h('div', { class: 'calc-disp' }, inp, res), keys);
  document.body.append(win);
  place();
  inp.value = _calcExpr || '';
  refresh();
  setTimeout(() => inp.focus(), 0);
}
function toggleCalc() { if (document.getElementById('calc-win')) closeCalc(); else openCalc(); }
document.addEventListener('keydown', e => {
  if (e.key !== '+' || e.ctrlKey || e.altKey || e.metaKey) return;
  const ae2 = e.target;
  if (ae2 && ae2.closest && ae2.closest('#calc-win')) return;   /* داخل الحاسبة: يُكتب + كعادته */
  const tag2 = ae2 && ae2.tagName ? ae2.tagName : '';
  const typ2 = ae2 && ae2.type ? String(ae2.type) : '';
  const freeText = tag2 === 'TEXTAREA' || (tag2 === 'INPUT' && ['text', 'email', 'tel', 'url', 'password', ''].indexOf(typ2) >= 0) || (ae2 && ae2.isContentEditable);
  const inSearch = !!(ae2 && ae2.closest && ae2.closest('.search-engine'));
  if (freeText && !inSearch) return;   /* الحقول النصية الحرة (اسم صنف، ملاحظة…) تحتفظ بالبلس للمستخدم */
  e.preventDefault();
  if (!state.session && !document.getElementById('calc-win')) return;   /* لا تفتح قبل تسجيل الدخول */
  toggleCalc();
});
window.addEventListener('resize', () => { const w = document.getElementById('calc-win'); if (w && w._place) w._place(); });
const THEME_ORDER = ['light', 'glass'];
const THEME_ICONS = {
  light: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.4M12 19.1v2.4M2.5 12h2.4M19.1 12h2.4M4.9 4.9l1.7 1.7M17.4 17.4l1.7 1.7M19.1 4.9l-1.7 1.7M6.6 17.4l-1.7 1.7"/></svg>',
  glass: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.3l2.2 4.7 5.1.6-3.8 3.5 1 5.1-4.5-2.5-4.5 2.5 1-5.1L4.7 8.6l5.1-.6z"/><path d="M18.9 16.2l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/></svg>'
};
const THEME_NAMES = { light: 'الوضع النهاري', glass: 'الوضع الزجاجي' };
function currentTheme() { const t = document.documentElement.getAttribute('data-theme'); return THEME_ORDER.indexOf(t) >= 0 ? t : 'light'; }
function applyTheme(t) {
  if (t !== 'glass') t = 'light';
  if (t === 'light') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t);
  try { localStorage.setItem('ds_theme', t); } catch (e) {}
}
function themeToggle() {
  const seg = h('div', { class: 'theme-seg', role: 'radiogroup', 'aria-label': 'اختيار مظهر الواجهة' });
  const btns = {};
  seg.append(h('span', { class: 'ts-thumb' }));
  THEME_ORDER.forEach(t => {
    btns[t] = h('button', {
      type: 'button', class: 'ts-opt', role: 'radio', dataset: { theme: t },
      title: THEME_NAMES[t], 'aria-label': THEME_NAMES[t], 'aria-checked': 'false', tabindex: '-1',
      html: THEME_ICONS[t], onclick: () => ActionHistory.recordUI('تغيير مظهر الواجهة', tabs.find(item => item.id === activeTabId) || null, () => { applyTheme(t); paint(); })
    });
    seg.append(btns[t]);
  });
  function paint() {
    const t = currentTheme();
    seg.dataset.pos = THEME_ORDER.indexOf(t);
    THEME_ORDER.forEach(x => {
      const on = x === t;
      btns[x].classList.toggle('on', on);
      btns[x].setAttribute('aria-checked', on ? 'true' : 'false');
      btns[x].tabIndex = on ? 0 : -1;
    });
  }
  seg.addEventListener('keydown', e => {
    const rtl = getComputedStyle(document.documentElement).direction === 'rtl';
    const k = e.key === 'ArrowRight' ? (rtl ? -1 : 1)
            : e.key === 'ArrowLeft'  ? (rtl ? 1 : -1)
            : e.key === 'ArrowDown'  ? 1
            : e.key === 'ArrowUp'    ? -1 : 0;
    if (!k) return;
    e.preventDefault();
    const i = (THEME_ORDER.indexOf(currentTheme()) + k + THEME_ORDER.length) % THEME_ORDER.length;
    ActionHistory.recordUI('تغيير مظهر الواجهة', tabs.find(item => item.id === activeTabId) || null, () => { applyTheme(THEME_ORDER[i]); paint(); });
    btns[THEME_ORDER[i]].focus();
  });
  paint();
  return seg;
}

/* ═══ أزرار النافذة (تصغير / إغلاق) ═══ */
const WIN_MIN_IC = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M5 18h14"/></svg>';
function winControls() {
  if (!window.desktop) return null;   // خارج Electron لا تظهر
  return h('div', { class: 'win-ctl' },
    h('button', { class: 'tb-win tb-min', title: 'تصغير إلى سطح المكتب', html: WIN_MIN_IC, onclick: () => window.desktop.minimize() }),
    h('button', { class: 'tb-win tb-quit', title: 'إغلاق البرنامج', html: icon('close'), onclick: async () => {
      if (await confirmBox('إغلاق البرنامج؟', { danger: true, okLabel: 'إغلاق' })) window.desktop.close();
    } }));
}
(function mountLoginWinControls() {
  const ls = $('#login-screen'), wc = winControls();
  if (ls && wc && !ls.querySelector('.win-ctl')) { wc.classList.add('floating'); ls.append(wc); }
})();

/* ═══ التحديث التلقائي — الواجهة ═══ */
(function initUpdater() {
  const U = window.desktop && window.desktop.update; if (!U) return;
  let box = null;
  const closeBox = () => { if (box) { box.remove(); box = null; } };
  function show(info) {
    closeBox();
    const fill = h('i'), bar = h('div', { class: 'upd-bar hidden' }, fill);
    const msg = h('p', {}, 'يتوفر تحديث جديد لنظام المبيعات. يُنصح بالتحديث للحصول على آخر التحسينات.');
    const bUpd = h('button', { class: 'btn g big' }, 'تحديث');
    const bIgn = h('button', { class: 'btn n' }, 'تجاهل');
    bIgn.onclick = () => { U.ignore(); closeBox(); toast('سيظهر التحديث مجدداً بعد 15 دقيقة', 'b'); };
    bUpd.onclick = async () => {
      const busy = tabs.some(t => t.type === 'pos' && t.state.cart && t.state.cart.length);
      if (busy && !(await confirmBox('توجد قوائم بيع غير منتهية ستُفقد عند إعادة التشغيل. المتابعة؟', { danger: true, okLabel: 'متابعة' }))) return;
      bUpd.disabled = bIgn.disabled = true; bar.classList.remove('hidden');
      msg.textContent = 'جارٍ تنزيل التحديث… لا تُغلق البرنامج.';
      U.download();
    };
    box = h('div', { id: 'upd-overlay' }, h('div', { class: 'upd-card', role: 'dialog' },
      h('h3', {}, `تحديث جديد — الإصدار ${info.version}`), msg,
      info.notes ? h('pre', { class: 'upd-notes' }, info.notes) : null, bar,
      h('div', { class: 'upd-act' }, bIgn, bUpd)));
    box._fill = fill; box._msg = msg; box._btns = [bUpd, bIgn];
    document.body.append(box);
  }
  U.onAvailable(show);
  U.onProgress(p => { if (box) box._fill.style.width = p.percent + '%'; });
  U.onReady(() => { if (box) box._msg.textContent = 'اكتمل التنزيل — سيُعاد تشغيل البرنامج الآن…'; });
  U.onError(m => { if (box) { box._msg.textContent = 'تعذّر التحديث: ' + m; box._btns.forEach(b => b.disabled = false); } });
  U.getPending().then(i => { if (i) show(i); }).catch(() => {});
})();

