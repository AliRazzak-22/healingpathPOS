/* ═══════════════════════════════════════════════════════════════════
   التلف والإكسباير — تبويب مستقل (waste.js)
   لوحة إحصائيات + تخريج دفعة إكسباير + تسجيل تلف + سجل العمليات.
   كل عملية: خصم فوري من stockBase + سطر في stockLog (يظهر في حركة المادة)
   + مستند في مخزن wastes (IndexedDB) يُزامَن إلى Firebase عبر نفس طابور outbox.
   ═══════════════════════════════════════════════════════════════════ */
'use strict';

const WX_NEAR_DAYS = 90;
const WX_REASONS = ['تالف / مكسور', 'انسكاب أو تسرب', 'سرقة أو فقدان', 'خطأ في الجرد', 'أخرى'];
const WX_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const WX_VIEWS = [
  ['dash', 'الرئيسية', 'report'],
  ['expiry', 'تخريج إكسباير', 'clock'],
  ['damage', 'تسجيل تلف', 'warn'],
  ['log', 'سجل العمليات', 'history'],
];

const wxR2 = v => Math.round((+v || 0) * 100) / 100;
const wxCostBase = p => (num(p.purchasePriceTop) / (baseFactor(p) || 1));
const wxTypeAr = t => (t === 'expiry' ? 'إكسباير' : 'تلف');
const wxDocs = () => (state.wastes || []).filter(w => !w.deleted);
const wxLiveDocs = () => wxDocs().filter(w => !w.cancelled);

/* بداية شهر الصلاحية هي حد الانتهاء — 11/26 تعني منتهي منذ أول نوفمبر */
const wxNowM = () => dateStr().slice(0, 7);
const wxSoonM = () => dateStr(Date.now() + WX_NEAR_DAYS * 864e5).slice(0, 7);
const wxExpCls = e => (!e ? 'n' : e <= wxNowM() ? 'r' : e <= wxSoonM() ? 'amber' : 'n');
const wxDayAr = n => (n === 1 ? 'يوم' : n === 2 ? 'يومين' : n <= 10 ? `${n} أيام` : `${n} يوم`);
function wxDaysLeft(expiry) {
  if (!expiry || !/^\d{4}-\d{2}$/.test(expiry)) return null;
  const y = +expiry.slice(0, 4), m = +expiry.slice(5, 7);
  const first = new Date(y, m - 1, 1);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const d = Math.round((first.getTime() - today.getTime()) / 864e5);
  return d > 0 ? d : d - 1;
}
function wxLeft(p) {
  const d = wxDaysLeft(p.expiry);
  if (d == null) return { t: '—', cls: 'n' };
  if (d < 0) return { t: `منتهي منذ ${wxDayAr(Math.abs(d))}`, cls: 'r' };
  return { t: `${d} يوم متبقٍ`, cls: d <= 30 ? 'r' : d <= WX_NEAR_DAYS ? 'amber' : 'n' };
}
function wxExpBadge(p) {
  if (!p.expiry) return h('span', { class: 'badge n' }, 'بلا صلاحية');
  return h('span', { class: 'badge ' + wxExpCls(p.expiry) }, p.expiry);
}
function wxEmp() { const e = me(); return { id: e ? e.id : '', name: e ? e.name : '—' }; }

function wxAgg() {
  const nowM = wxNowM();
  const expired = [], near = [];
  state.products.forEach(p => {
    if (p.deleted || !(p.stockBase > 0) || !p.expiry) return;
    const cls = wxExpCls(p.expiry);
    if (cls === 'r') expired.push(p);
    else if (cls === 'amber') near.push(p);
  });
  const val = arr => arr.reduce((s, p) => s + wxCostBase(p) * p.stockBase, 0);
  const live = wxLiveDocs();
  const monthDocs = live.filter(w => (w.date || '').startsWith(nowM));
  const sum = (arr, t) => arr.filter(w => w.type === t).reduce((s, w) => s + (w.totalCost || 0), 0);
  return {
    expired, near, live, monthDocs,
    expiredVal: val(expired), nearVal: val(near),
    mExpiry: sum(monthDocs, 'expiry'), mDamage: sum(monthDocs, 'damage'),
    mExpiryN: monthDocs.filter(w => w.type === 'expiry').length,
    mDamageN: monthDocs.filter(w => w.type === 'damage').length,
    allExpiry: sum(live, 'expiry'), allDamage: sum(live, 'damage'),
  };
}

/* تنفيذ العملية: خصم + دفعات + حركة مادة + مستند */
async function wxCommit(type, items, opts = {}) {
  if (!items.length) { toast('أضف صنفاً واحداً على الأقل', 'r'); return false; }
  const label = wxTypeAr(type);
  const lines = [], need = new Map();
  for (const it of items) {
    const p = findProd(it.productId);
    if (!p) { toast('أحد الأصناف لم يعد موجوداً — أعد فتح التبويب', 'r'); return false; }
    const qty = num(it.qty);
    if (!(qty > 0)) { toast(`العدد غير صحيح لـ «${p.brandName}»`, 'r'); return false; }
    const unitIdx = Math.max(0, Math.min(p.units.length - 1, +it.unitIdx || 0));
    const qtyBase = wxR2(qty * unitFactor(p, unitIdx));
    if (!(qtyBase > 0)) { toast(`العدد غير صحيح لـ «${p.brandName}»`, 'r'); return false; }
    const bid = it.batchId && it.batchId !== '*' ? it.batchId : '';
    const bat = bid ? wxReadBatches(p).find(b => b.id === bid) : null;
    if (bid && !bat) { toast(`دفعة «${p.brandName}» لم تعد موجودة — أعد فتح الدفعات`, 'r'); return false; }
    if (bat && qtyBase > wxR2(bat.qtyBase + 0.05)) { toast(`العدد أكبر من دفعة ${bat.expiry || '—'} (${fmt(bat.qtyBase)} ${smallUnitName(p)})`, 'r'); return false; }
    need.set(p.id, wxR2((need.get(p.id) || 0) + qtyBase));
    const cost = costPerUnit(p, unitIdx);
    lines.push({
      productId: p.id, name: p.brandName, unitIdx, unitName: p.units[unitIdx].name,
      qty, qtyBase, cost: wxR2(cost), total: wxR2(cost * qty),
      expiry: (bat && bat.expiry) || p.expiry || '', batchId: bid,
    });
  }
  for (const [pid, q] of need) {
    const p = findProd(pid);
    if (!p || q > (p.stockBase || 0) + 1e-9) {
      toast(`العدد المطلوب من «${p ? p.brandName : ''}» أكبر من المتوفر بالمخزن (${p ? fmt(p.stockBase || 0) : 0} ${p ? smallUnitName(p) : ''})`, 'r');
      return false;
    }
  }
  const emp = wxEmp();
  const doc = {
    id: uid(), type, ts: Date.now(), date: dateStr(), items: lines,
    totalCost: wxR2(lines.reduce((s, l) => s + l.total, 0)),
    totalBase: wxR2(lines.reduce((s, l) => s + l.qtyBase, 0)),
    reason: opts.reason || '', note: opts.note || '',
    employeeId: emp.id, employeeName: emp.name,
    cancelled: false, createdAt: Date.now(),
  };
  const yes = await confirmBox(
    `تأكيد تخريج ${lines.length} صنف كـ«${label}» بقيمة تكلفة ${fmt(doc.totalCost)} ${cur()}؟ سيُخصم العدد من المخزن فوراً ويُسجَّل في حركة المادة.`,
    { danger: true, okLabel: 'تأكيد التخريج' });
  if (!yes) return false;
  const ts = Date.now();
  for (const l of lines) {
    const p = findProd(l.productId);
    if (!p) continue;
    p.stockBase = wxR2((p.stockBase || 0) - l.qtyBase);
    wxDeductBatches(p, l.qtyBase, l.batchId);
    p.stockLog = p.stockLog || [];
    p.stockLog.push({
      ts, kind: type, delta: -l.qtyBase, wasteId: doc.id,
      note: `${fmt(l.qty)} ${l.unitName} ${label}${l.batchId ? ' — دفعة ' + l.expiry : ''}${doc.reason ? ' — ' + doc.reason : ''}${doc.note ? ' — ' + doc.note : ''}`,
      empId: emp.id, empName: emp.name,
    });
    await save('products', p);
  }
  await save('wastes', doc);
  toast(`تم تخريج ${label} — ${fmt(doc.totalCost)} ${cur()}`, 'g');
  return doc;
}

async function wxCancel(doc) {
  if (!doc || doc.cancelled) return false;
  const yes = await confirmBox('التراجع عن هذه العملية؟ ستعود كل الكميات إلى المخزن وتُسجَّل حركة تراجع.', { okLabel: 'تراجع وإرجاع العدد' });
  if (!yes) return false;
  const ts = Date.now(), emp = wxEmp();
  for (const l of doc.items || []) {
    const p = state.products.find(x => x.id === l.productId);
    if (!p) continue;
    p.stockBase = wxR2((p.stockBase || 0) + l.qtyBase);
    wxRestoreBatch(p, l);
    p.stockLog = p.stockLog || [];
    p.stockLog.push({
      ts, kind: 'waste_cancel', delta: l.qtyBase, wasteId: doc.id,
      note: `تراجع عن ${wxTypeAr(doc.type)} — ${fmt(l.qty)} ${l.unitName}${l.batchId ? ' — دفعة ' + l.expiry : ''}`,
      empId: emp.id, empName: emp.name,
    });
    await save('products', p);
  }
  doc.cancelled = true; doc.cancelledAt = ts; doc.cancelBy = emp.name;
  await save('wastes', doc);
  toast('تم التراجع وأُرجع العدد إلى المخزن', 'b');
  return true;
}

/* ─────────── مكوّنات واجهة صغيرة ─────────── */
function wxPanel(title, ic, ...kids) {
  return h('div', { class: 'wx-panel' },
    title ? h('div', { class: 'wx-panel-head' }, h('span', { html: icon(ic || 'box') }), h('b', {}, title)) : null,
    ...kids);
}
function wxCard(cls, label, big, sub) {
  return h('div', { class: 'sum-card ' + cls }, h('label', {}, label), h('b', {}, big),
    sub ? h('small', { class: 'wx-sub' }, sub) : null);
}
function wxAct(label, cls, onclick, title) {
  return h('button', { class: 'wx-act ' + (cls || ''), title: title || null, onclick }, label);
}

/* بحث مستقل بنفس محرك بحث نقطة البيع، لكن بتنسيق خاص لا يلمس تنسيقات البيع */
function wxSearch(onPick, placeholder) {
  const inp = h('input', { placeholder: placeholder || 'ابحث بالاسم أو أدخل الباركود…', autocomplete: 'off' });
  const sugs = h('div', { class: 'wx-sugs' });
  let items = [], sel = -1;
  const hide = () => { sugs.classList.remove('show'); sel = -1; };
  function draw() {
    const q = inp.value;
    items = searchProducts(q); sel = -1;
    sugs.innerHTML = '';
    if (!q.trim()) return hide();
    if (!items.length) sugs.append(h('div', { class: 'wx-sug-empty' }, `لا نتائج لـ «${q}»`));
    items.forEach((p, i) => {
      sugs.append(h('div', { class: 'wx-sug', dataset: { i }, onmousedown: e => { e.preventDefault(); pick(p); } },
        h('span', { class: 'wx-sug-ic', html: icon('pill') }),
        h('div', { class: 'wx-sug-name' }, p.brandName, coTag(p),
          h('small', {}, `${p.scientificName || ''}${p.scientificName ? ' • ' : ''}${p.form || ''} ${p.dose || ''}`)),
        wxExpBadge(p),
        h('span', { class: 'wx-sug-stock' + ((p.stockBase || 0) <= 0 ? ' zero' : '') }, `${fmt(p.stockBase || 0)} ${smallUnitName(p)}`)));
    });
    sugs.classList.add('show');
  }
  function pick(p) { hide(); inp.value = ''; onPick(p); }
  inp.addEventListener('input', draw);
  inp.addEventListener('blur', () => setTimeout(hide, 120));
  inp.addEventListener('focus', () => { if (inp.value.trim()) draw(); });
  inp.addEventListener('keydown', e => {
    if (e.key === 'Escape') return hide();
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!items.length) return;
      e.preventDefault();
      sel = e.key === 'ArrowDown' ? Math.min(sel + 1, items.length - 1) : Math.max(sel - 1, 0);
      [...sugs.children].forEach((el, i) => el.classList.toggle('sel', i === sel));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const p = (sel >= 0 && items[sel]) || items[0];
      if (p) pick(p);
      else if (inp.value.trim()) toast('لا يوجد صنف مطابق', 'r');
    }
  });
  const root = h('div', { class: 'wx-search' },
    h('div', { class: 'wx-search-box' }, h('span', { html: icon('search') }), inp), sugs);
  root.focus = () => inp.focus();
  return root;
}

/* ─────────── التبويب الرئيسي ─────────── */
function renderWaste(tab) {
  const st = tab.state;
  st.view = st.view || 'dash';
  st.cart = st.cart || [];
  st.note = st.note || '';
  st.dmg = st.dmg || { productId: '', unitIdx: 0, qty: 1, reason: WX_REASONS[0], note: '' };
  st.logF = st.logF || { type: 'all', month: '', q: '' };

  const body = h('div', { class: 'wx-body' });
  const segBtns = {};
  const seg = h('div', { class: 'wx-seg' }, WX_VIEWS.map(([v, label, ic]) => {
    const b = h('button', { class: 'wx-seg-btn', onclick: () => { st.view = v; st.draw(); } },
      h('span', { html: icon(ic) }), label);
    segBtns[v] = b;
    return b;
  }));
  const go = v => () => { st.view = v; st.draw(); };
  const page = h('div', { class: 'page wx-page' },
    h('div', { class: 'page-head' },
      h('div', { class: 'page-title' }, h('span', { html: icon('warn') }), 'التلف والإكسباير'),
      h('div', { class: 'spacer' }),
      h('button', { class: 'btn n', onclick: go('log') }, h('span', { html: icon('history') }), 'السجل'),
      h('button', { class: 'btn r', onclick: go('damage') }, h('span', { html: icon('warn') }), 'تسجيل تلف'),
      h('button', { class: 'btn g', onclick: go('expiry') }, h('span', { html: icon('plus') }), 'تخريج دفعة إكسباير')),
    seg, body);

  st.draw = () => {
    Object.entries(segBtns).forEach(([v, b]) => b.classList.toggle('on', v === st.view));
    body.innerHTML = '';
    body.dataset.view = st.view;
    ({ dash: wxDrawDash, expiry: wxDrawExpiry, damage: wxDrawDamage, log: wxDrawLog }[st.view] || wxDrawDash)(tab, body);
  };
  tab.el.append(page);
  st.draw();
}

/* ─────────── 1) الرئيسية: إحصائيات + أقرب الصلاحيات ─────────── */
function wxDrawDash(tab, box) {
  const st = tab.state, a = wxAgg();
  const scroll = h('div', { class: 'wx-scroll' });
  box.append(scroll);

  scroll.append(h('div', { class: 'wx-cards' },
    wxCard('r', 'أصناف منتهية الصلاحية', `${a.expired.length} صنف`, `قيمة تكلفتها ${fmt(a.expiredVal)} ${cur()}`),
    wxCard('a', `تنتهي خلال ${WX_NEAR_DAYS} يوم`, `${a.near.length} صنف`, `قيمة تكلفتها ${fmt(a.nearVal)} ${cur()}`),
    wxCard('n', 'إكسباير هذا الشهر', `${fmt(a.mExpiry)} ${cur()}`, `${a.mExpiryN} عملية`),
    wxCard('n', 'تلف هذا الشهر', `${fmt(a.mDamage)} ${cur()}`, `${a.mDamageN} عملية`),
    wxCard('b', 'إجمالي الخسارة المسجلة', `${fmt(a.allExpiry + a.allDamage)} ${cur()}`, `${a.live.length} عملية غير متراجع عنها`)));

  scroll.append(h('div', { class: 'wx-quick' },
    h('button', { class: 'btn g', onclick: () => { st.view = 'expiry'; st.draw(); } }, h('span', { html: icon('plus') }), 'تخريج دفعة إكسباير'),
    h('button', { class: 'btn r', onclick: () => { st.view = 'damage'; st.draw(); } }, h('span', { html: icon('warn') }), 'تسجيل تلف'),
    h('button', {
      class: 'btn n', disabled: !a.expired.length,
      title: 'إضافة كل الأصناف المنتهية بكامل أعدادها إلى سلة التخريج',
      onclick: () => wxAddAllExpired(tab),
    }, h('span', { html: icon('clock') }), `تخريج كل المنتهي (${a.expired.length})`)));

  const grid = h('div', { class: 'wx-grid' });
  scroll.append(grid);

  /* أقرب الأصناف للإكسباير */
  const upcoming = state.products
    .filter(p => !p.deleted && (p.stockBase || 0) > 0 && p.expiry)
    .sort((x, y) => (x.expiry < y.expiry ? -1 : x.expiry > y.expiry ? 1 : 0))
    .slice(0, 14);
  const tbody = h('tbody');
  upcoming.forEach((p, i) => {
    const left = wxLeft(p);
    tbody.append(h('tr', {},
      h('td', { class: 'td-seq' }, i + 1),
      h('td', { class: 'td-name' }, p.brandName, coTag(p), h('small', {}, `${p.form || ''} ${p.dose || ''}`.trim())),
      h('td', {}, wxExpBadge(p)),
      h('td', {}, h('span', { class: 'badge ' + left.cls }, left.t)),
      h('td', { class: 'td-num' }, `${fmt(p.stockBase || 0)} ${smallUnitName(p)}`),
      h('td', { class: 'td-num td-cost' }, fmt(wxCostBase(p) * (p.stockBase || 0))),
      h('td', {}, h('div', { class: 'wx-row-act' },
        wxAct('تخريج', 'g', () => wxQuickExpiry(tab, p), 'إضافة إلى سلة الإكسباير'),
        wxAct('تلف', 'r', () => wxQuickDamage(tab, p), 'تسجيل تلف لهذا الصنف'),
        wxAct('تعديل', 'n', () => wxBatchModal(tab, p), 'عدّل الإكسباير الحقيقي وقسّم العدد إلى دفعات')))));
  });
  grid.append(wxPanel('أقرب الأصناف للإكسباير', 'clock',
    h('div', { class: 'tbl-scroll wx-tbl' }, h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {},
        h('th', {}, 'ت'), h('th', {}, 'اسم المنتج'), h('th', {}, 'الإكسباير'), h('th', {}, 'المتبقي'),
        h('th', {}, 'العدد'), h('th', {}, 'قيمة التكلفة'), h('th', {}, 'إجراء'))), tbody)),
    upcoming.length ? null : h('div', { class: 'empty-note' }, 'لا توجد أصناف لها تاريخ صلاحية مسجّل')));

  const side = h('div', { class: 'wx-side' });
  grid.append(side);
  side.append(wxChartPanel());
  side.append(wxTopLossPanel());
  side.append(wxRecentPanel(tab));
}

function wxAddAllExpired(tab) {
  const st = tab.state, a = wxAgg();
  if (!a.expired.length) return toast('لا توجد أصناف منتهية', 'b');
  a.expired.forEach(p => {
    st.cart = st.cart.filter(it => it.productId !== p.id);
    st.cart.push({ productId: p.id, unitIdx: p.units.length - 1, qty: p.stockBase || 0 });
  });
  st.view = 'expiry'; st.draw();
  toast(`أُضيف ${a.expired.length} صنف منتهٍ بكامل أعدادها — راجع ثم أكّد`, 'b');
}
function wxQuickExpiry(tab, p) {
  const st = tab.state;
  const unitIdx = p.units.length - 1;
  const ex = st.cart.find(it => it.productId === p.id && it.unitIdx === unitIdx);
  if (ex) ex.qty = wxR2(ex.qty + 1);
  else st.cart.push({ productId: p.id, unitIdx, qty: 1 });
  st.view = 'expiry'; st.draw();
}
function wxQuickDamage(tab, p) {
  const st = tab.state;
  st.dmg = { productId: p.id, unitIdx: p.units.length - 1, qty: 1, reason: st.dmg.reason || WX_REASONS[0], note: '' };
  st.view = 'damage'; st.draw();
}

/* رسم أعمدة آخر 6 أشهر — CSS خالص بلا مكتبات */
function wxChartPanel() {
  const now = new Date();
  const data = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const m = dateStr(d.getTime()).slice(0, 7);
    const docs = wxLiveDocs().filter(w => (w.date || '').startsWith(m));
    data.push({
      m, label: WX_MONTHS[+m.slice(5, 7) - 1],
      e: docs.filter(w => w.type === 'expiry').reduce((s, w) => s + (w.totalCost || 0), 0),
      d: docs.filter(w => w.type === 'damage').reduce((s, w) => s + (w.totalCost || 0), 0),
    });
  }
  const max = Math.max(1, ...data.map(x => Math.max(x.e, x.d)));
  return wxPanel('خسارة آخر 6 أشهر', 'report',
    h('div', { class: 'wx-chart' }, data.map(x => h('div', { class: 'wx-col', title: `${x.label} ${x.m.slice(0, 4)} — إكسباير ${fmt(x.e)} • تلف ${fmt(x.d)} ${cur()}` },
      h('div', { class: 'wx-bars' },
        h('i', { class: 'wx-bar e', style: { height: (x.e / max * 100) + '%' } }),
        h('i', { class: 'wx-bar d', style: { height: (x.d / max * 100) + '%' } })),
      h('small', {}, x.label)))),
    h('div', { class: 'wx-legend' },
      h('span', {}, h('i', { class: 'wx-dot e' }), 'إكسباير'),
      h('span', {}, h('i', { class: 'wx-dot d' }), 'تلف')));
}

function wxTopLossPanel() {
  const map = new Map();
  wxLiveDocs().forEach(w => (w.items || []).forEach(it => {
    const cur = map.get(it.productId) || { name: it.name, total: 0, n: 0 };
    cur.total += it.total || 0; cur.n += 1;
    map.set(it.productId, cur);
  }));
  const top = [...map.values()].sort((a, b) => b.total - a.total).slice(0, 5);
  const max = Math.max(1, ...top.map(t => t.total));
  return wxPanel('أكثر الأصناف خسارة', 'warn',
    top.length ? h('div', { class: 'wx-top' }, top.map(t => h('div', { class: 'wx-top-row' },
      h('div', { class: 'wx-top-info' }, h('b', {}, t.name), h('small', {}, `${t.n} عملية`)),
      h('div', { class: 'wx-top-val' }, h('b', {}, `${fmt(t.total)} ${cur()}`),
        h('div', { class: 'wx-top-track' }, h('i', { style: { width: (t.total / max * 100) + '%' } }))))))
      : h('div', { class: 'empty-note' }, 'لا خسائر مسجلة بعد'));
}

function wxRecentPanel(tab, type) {
  const docs = wxDocs().filter(w => !type || w.type === type).sort((a, b) => b.ts - a.ts).slice(0, 5);
  return wxPanel(type === 'damage' ? 'آخر عمليات التلف' : 'آخر العمليات', 'history',
    docs.length ? h('div', { class: 'wx-recent' }, docs.map(w => h('div', {
      class: 'wx-recent-row' + (w.cancelled ? ' off' : ''), onclick: () => wxViewDoc(tab, w),
    },
      h('span', { class: 'badge ' + (w.type === 'expiry' ? 'amber' : 'r') }, wxTypeAr(w.type)),
      h('div', { class: 'wx-recent-info' }, h('b', {}, `${(w.items || []).length} صنف • ${fmt(w.totalCost)} ${cur()}`),
        h('small', {}, `${fmtDate(w.ts)} ${fmtTime(w.ts)} • ${w.employeeName || '—'}`)),
      h('span', { class: 'wx-recent-ic', html: icon('eye') }))))
      : h('div', { class: 'empty-note' }, 'لا عمليات مسجلة بعد'));
}

/* ─────────── 2) تخريج دفعة إكسباير ─────────── */
function wxDrawExpiry(tab, box) {
  const st = tab.state;
  const scroll = h('div', { class: 'wx-scroll' });
  box.append(scroll);

  scroll.append(wxSearch(p => {
    const unitIdx = p.units.length - 1;
    if ((p.stockBase || 0) <= 0) return toast(`«${p.brandName}» رصيده صفر`, 'r');
    const ex = st.cart.find(it => it.productId === p.id && it.unitIdx === unitIdx);
    if (ex) ex.qty = wxR2(ex.qty + 1);
    else st.cart.push({ productId: p.id, unitIdx, qty: 1 });
    st.draw();
  }, 'ابحث عن الصنف أو امسح الباركود لإضافته إلى دفعة الإكسباير…'));

  const list = h('div', { class: 'wx-panel' },
    h('div', { class: 'wx-panel-head' }, h('span', { html: icon('clock') }), h('b', {}, `أصناف الدفعة (${st.cart.length})`),
      h('div', { class: 'spacer' }),
      st.cart.length ? wxAct('إفراغ السلة', 'r', () => { st.cart = []; st.draw(); }) : null));
  if (!st.cart.length) {
    list.append(h('div', { class: 'empty-note' }, 'السلة فارغة — ابحث عن صنف بالأعلى أو استخدم زر «تخريج كل المنتهي» من الرئيسية'));
  } else {
    const tbody = h('tbody');
    st.cart.forEach((it, i) => {
      const p = findProd(it.productId);
      if (!p) return;
      const avail = (p.stockBase || 0) / unitFactor(p, it.unitIdx);
      const qtyInp = h('input', { type: 'number', value: it.qty, min: 0.01, step: 'any' });
      qtyInp.addEventListener('change', () => {
        let v = num(qtyInp.value);
        if (!(v > 0)) v = 1;
        if (v > avail) { v = wxR2(avail); toast(`الحد الأقصى المتوفر ${fmt(avail)} ${p.units[it.unitIdx].name}`, 'r'); }
        it.qty = v; st.draw();
      });
      const unitSel = h('select', {}, p.units.map((u, ui) => h('option', { value: ui, selected: ui === it.unitIdx }, u.name)));
      unitSel.addEventListener('change', () => { it.unitIdx = +unitSel.value; it.qty = 1; st.draw(); });
      tbody.append(h('tr', {},
        h('td', { class: 'td-seq' }, i + 1),
        h('td', { class: 'td-name' }, p.brandName, coTag(p), h('small', {}, `${p.form || ''} ${p.dose || ''}`.trim())),
        h('td', {}, wxExpBadge(p)),
        h('td', {}, unitSel),
        h('td', {}, h('div', { class: 'wx-qty' }, qtyInp,
          wxAct('الكل', 'n', () => { it.qty = wxR2(avail); st.draw(); }, 'تخريج كامل الكمية المتوفرة'))),
        h('td', { class: 'td-num' }, fmt(avail)),
        h('td', { class: 'td-num td-cost' }, fmt(costPerUnit(p, it.unitIdx) * it.qty)),
        h('td', {}, h('button', { class: 'icon-btn del', title: 'إزالة', html: icon('close'), onclick: () => { st.cart.splice(i, 1); st.draw(); } }))));
    });
    list.append(h('div', { class: 'tbl-scroll wx-tbl' }, h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {},
        h('th', {}, 'ت'), h('th', {}, 'اسم المنتج'), h('th', {}, 'الإكسباير'), h('th', {}, 'الوحدة'),
        h('th', {}, 'العدد'), h('th', {}, 'المتوفر'), h('th', {}, 'قيمة التكلفة'), h('th', {}, 'إجراء'))), tbody)));
  }
  scroll.append(list);

  const cost = st.cart.reduce((s, it) => { const p = findProd(it.productId); return s + (p ? costPerUnit(p, it.unitIdx) * it.qty : 0); }, 0);
  const lost = st.cart.reduce((s, it) => { const p = findProd(it.productId); return s + (p ? salePerUnit(p, it.unitIdx) * it.qty : 0); }, 0);
  const noteInp = h('input', { type: 'text', value: st.note, placeholder: 'ملاحظة تظهر في حركة المادة (اختياري)…' });
  noteInp.addEventListener('input', () => { st.note = noteInp.value; });
  const okBtn = h('button', { class: 'btn r big', disabled: !st.cart.length }, h('span', { html: icon('check') }), 'تأكيد تخريج الإكسباير');
  okBtn.addEventListener('click', async () => {
    if (st.busy) return;
    st.busy = true; okBtn.disabled = true;
    try {
      const doc = await wxCommit('expiry', st.cart, { note: st.note });
      if (doc) { st.cart = []; st.note = ''; st.view = 'log'; }
    } finally { st.busy = false; st.draw(); }
  });
  scroll.append(h('div', { class: 'wx-foot' },
    h('div', { class: 'wx-cards' },
      wxCard('n', 'عدد الأصناف', st.cart.length),
      wxCard('r', 'قيمة التكلفة المُخرَجة', `${fmt(cost)} ${cur()}`),
      wxCard('a', 'قيمة البيع المفقودة', `${fmt(lost)} ${cur()}`)),
    h('div', { class: 'wx-note' }, noteInp), okBtn));
}

/* ─────────── 3) تسجيل تلف ─────────── */
function wxDrawDamage(tab, box) {
  const st = tab.state, d = st.dmg;
  const grid = h('div', { class: 'wx-grid wx-grid-form wx-scroll' });
  box.append(grid);
  const form = h('div', { class: 'wx-panel wx-form' });
  grid.append(form);
  form.append(h('div', { class: 'wx-panel-head' }, h('span', { html: icon('warn') }), h('b', {}, 'تحديد الصنف والعدد')));

  const p = d.productId ? findProd(d.productId) : null;
  if (!p) {
    form.append(wxSearch(np => {
      st.dmg = { productId: np.id, unitIdx: np.units.length - 1, qty: 1, reason: d.reason, note: d.note };
      st.draw();
    }, 'ابحث عن الصنف التالف أو امسح الباركود…'));
    form.append(h('div', { class: 'empty-note' }, 'اختر الصنف أولاً ثم حدّد الوحدة والعدد وسبب التلف'));
    grid.append(wxRecentPanel(tab, 'damage'));
    return;
  }

  const avail = (p.stockBase || 0) / unitFactor(p, d.unitIdx);
  const picked = h('div', { class: 'wx-picked' },
    h('div', { class: 'wx-picked-info' },
      h('b', {}, p.brandName), coTag(p),
      h('small', {}, `${p.scientificName || ''} ${p.form || ''} ${p.dose || ''}`.trim()),
      h('div', { class: 'wx-picked-badges' }, wxExpBadge(p),
        h('span', { class: 'badge ' + ((p.stockBase || 0) > 0 ? 'g' : 'r') }, `المتوفر ${fmt(p.stockBase || 0)} ${smallUnitName(p)}`),
        h('span', { class: 'badge n' }, `تكلفة ${fmt(wxCostBase(p))} ${cur()}`))),
    wxAct('تغيير', 'n', () => { d.productId = ''; st.draw(); }));
  form.append(picked);

  const unitSel = h('select', {}, p.units.map((u, ui) => h('option', { value: ui, selected: ui === d.unitIdx }, u.name)));
  unitSel.addEventListener('change', () => { d.unitIdx = +unitSel.value; d.qty = 1; st.draw(); });
  const qtyInp = h('input', { type: 'number', value: d.qty, min: 0.01, step: 'any' });
  qtyInp.addEventListener('change', () => {
    let v = num(qtyInp.value);
    if (!(v > 0)) v = 1;
    if (v > avail) { v = wxR2(avail); toast(`الحد الأقصى المتوفر ${fmt(avail)}`, 'r'); }
    d.qty = v; st.draw();
  });
  form.append(h('div', { class: 'wx-form-row' },
    h('div', { class: 'f-field' }, h('label', {}, 'الوحدة'), unitSel),
    h('div', { class: 'f-field' }, h('label', {}, 'العدد التالف'),
      h('div', { class: 'wx-qty' },
        h('button', { class: 'wx-step', onclick: () => { d.qty = Math.max(1, wxR2(d.qty - 1)); st.draw(); } }, '−'),
        qtyInp,
        h('button', { class: 'wx-step', onclick: () => { d.qty = wxR2(Math.min(avail, d.qty + 1)); st.draw(); } }, '+'),
        wxAct('الكل', 'n', () => { d.qty = wxR2(avail); st.draw(); })))));

  form.append(h('div', { class: 'f-field' }, h('label', {}, 'سبب التلف'),
    h('div', { class: 'wx-chips' }, WX_REASONS.map(r => h('button', {
      class: 'wx-chip' + (d.reason === r ? ' on' : ''), onclick: () => { d.reason = r; st.draw(); },
    }, r)))));

  const noteInp = h('textarea', { rows: 2, placeholder: 'تفاصيل إضافية (اختياري)…' }, d.note || '');
  noteInp.addEventListener('input', () => { d.note = noteInp.value; });
  form.append(h('div', { class: 'f-field' }, h('label', {}, 'ملاحظة'), noteInp));

  const cost = costPerUnit(p, d.unitIdx) * d.qty;
  const bad = !(d.qty > 0) || d.qty > avail || avail <= 0;
  form.append(h('div', { class: 'wx-summary' },
    wxCard('r', 'قيمة التكلفة التي ستُخصم', `${fmt(cost)} ${cur()}`),
    wxCard('n', 'العدد بالوحدة الصغرى', `${fmt(wxR2(d.qty * unitFactor(p, d.unitIdx)))} ${smallUnitName(p)}`)));
  if (bad) form.append(h('div', { class: 'wx-warnline' }, avail <= 0 ? 'رصيد هذا الصنف صفر — لا يمكن تسجيل تلف عليه' : 'العدد المطلوب أكبر من المتوفر بالمخزن'));
  const okBtn = h('button', { class: 'btn r big', disabled: bad }, h('span', { html: icon('check') }), 'تأكيد التلف وخصم العدد');
  okBtn.addEventListener('click', async () => {
    if (st.busy) return;
    st.busy = true; okBtn.disabled = true;
    try {
      const doc = await wxCommit('damage', [{ productId: p.id, unitIdx: d.unitIdx, qty: d.qty }], { reason: d.reason, note: d.note });
      if (doc) { st.dmg = { productId: '', unitIdx: 0, qty: 1, reason: WX_REASONS[0], note: '' }; st.view = 'log'; }
    } finally { st.busy = false; st.draw(); }
  });
  form.append(okBtn);
  grid.append(wxRecentPanel(tab, 'damage'));
}

/* ─────────── 4) سجل العمليات ─────────── */
function wxFilteredDocs(st) {
  const f = st.logF;
  return wxDocs().filter(w => {
    if (f.type !== 'all' && w.type !== f.type) return false;
    if (f.month && !(w.date || '').startsWith(f.month)) return false;
    if (f.q.trim()) {
      const q = f.q.trim();
      const hit = (w.items || []).some(it => prodMatches(findProd(it.productId) || { brandName: it.name, barcodes: [] }, q));
      if (!hit && !(w.employeeName || '').includes(q) && !(w.note || '').includes(q)) return false;
    }
    return true;
  }).sort((a, b) => b.ts - a.ts);
}

function wxDrawLog(tab, box) {
  const st = tab.state, f = st.logF;
  const wrap = h('div', { class: 'wx-log' });
  box.append(wrap);
  const typeSel = h('select', {},
    h('option', { value: 'all', selected: f.type === 'all' }, 'كل العمليات'),
    h('option', { value: 'expiry', selected: f.type === 'expiry' }, 'إكسباير فقط'),
    h('option', { value: 'damage', selected: f.type === 'damage' }, 'تلف فقط'));
  typeSel.addEventListener('change', () => { f.type = typeSel.value; st.draw(); });
  const monthInp = h('input', { type: 'month', value: f.month });
  monthInp.addEventListener('change', () => { f.month = monthInp.value; st.draw(); });
  const qInp = h('input', { type: 'text', placeholder: 'بحث باسم صنف أو موظف…', value: f.q });
  qInp.addEventListener('input', () => { f.q = qInp.value; st.draw(); });
  const docs = wxFilteredDocs(st);
  wrap.append(h('div', { class: 'filter-bar' },
    h('span', { html: icon('history'), style: { color: 'var(--green)', display: 'flex' } }),
    h('div', { class: 'f-group' }, h('label', {}, 'النوع'), typeSel),
    h('div', { class: 'f-group' }, h('label', {}, 'الشهر'), monthInp),
    h('div', { class: 'f-group', style: { flex: 1 } }, h('span', { html: icon('search') }), qInp),
    h('button', { class: 'btn n', disabled: !docs.length, onclick: () => wxCsv(docs) }, h('span', { html: icon('download') }), 'تصدير Excel')));

  const tbody = h('tbody');
  docs.forEach((w, i) => {
    tbody.append(h('tr', { class: w.cancelled ? 'wx-off' : '' },
      h('td', { class: 'td-seq' }, i + 1),
      h('td', { class: 'mv-when' }, h('b', {}, fmtDate(w.ts)), h('small', {}, fmtTime(w.ts))),
      h('td', {}, h('span', { class: 'badge ' + (w.type === 'expiry' ? 'amber' : 'r') }, wxTypeAr(w.type))),
      h('td', { class: 'td-name' }, (w.items || []).map(it => it.name).join('، '),
        h('small', {}, `${(w.items || []).length} صنف${w.reason ? ' • ' + w.reason : ''}${w.note ? ' • ' + w.note : ''}`)),
      h('td', { class: 'td-num td-cost' }, `${fmt(w.totalCost)} ${cur()}`),
      h('td', {}, w.employeeName || '—'),
      h('td', {}, w.cancelled ? h('span', { class: 'badge n' }, 'متراجع عنها') : h('span', { class: 'badge g' }, 'مؤكدة')),
      h('td', {}, h('div', { class: 'wx-row-act' },
        h('button', { class: 'icon-btn view', title: 'عرض التفاصيل', html: icon('eye'), onclick: () => wxViewDoc(tab, w) }),
        w.cancelled ? null : wxAct('تراجع', 'r', async () => { if (await wxCancel(w)) st.draw(); }, 'إرجاع الكميات إلى المخزن')))));
  });
  const panel = h('div', { class: 'wx-panel wx-log-panel' },
    h('div', { class: 'tbl-scroll wx-tbl' }, h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {},
        h('th', {}, 'ت'), h('th', {}, 'التاريخ'), h('th', {}, 'النوع'), h('th', {}, 'الأصناف'),
        h('th', {}, 'القيمة'), h('th', {}, 'الموظف'), h('th', {}, 'الحالة'), h('th', {}, 'إجراء'))), tbody)),
    docs.length ? null : h('div', { class: 'empty-note' }, 'لا عمليات مطابقة — ابدأ من «تخريج دفعة إكسباير» أو «تسجيل تلف»'));
  wrap.append(panel);
  const act = docs.filter(w => !w.cancelled);
  const sum = t => act.filter(w => w.type === t).reduce((s, w) => s + (w.totalCost || 0), 0);
  wrap.append(h('div', { class: 'wx-cards' },
    wxCard('n', 'عدد العمليات', docs.length),
    wxCard('a', 'إجمالي الإكسباير', `${fmt(sum('expiry'))} ${cur()}`),
    wxCard('r', 'إجمالي التلف', `${fmt(sum('damage'))} ${cur()}`),
    wxCard('b', 'الإجمالي (بدون المتراجع عنه)', `${fmt(sum('expiry') + sum('damage'))} ${cur()}`)));
}

function wxViewDoc(tab, w) {
  const body = h('div', {},
    h('div', { class: 'wx-cards', style: { marginBottom: '12px' } },
      wxCard(w.type === 'expiry' ? 'a' : 'r', 'نوع العملية', wxTypeAr(w.type)),
      wxCard('n', 'التاريخ', `${fmtDate(w.ts)} ${fmtTime(w.ts)}`),
      wxCard('n', 'الموظف', w.employeeName || '—'),
      wxCard('b', 'القيمة الإجمالية', `${fmt(w.totalCost)} ${cur()}`)),
    h('div', { class: 'tbl-scroll' }, h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {},
        h('th', {}, 'الصنف'), h('th', {}, 'الإكسباير'), h('th', {}, 'الوحدة'), h('th', {}, 'العدد'), h('th', {}, 'قيمة التكلفة'))),
      h('tbody', {}, (w.items || []).map(it => h('tr', {},
        h('td', { class: 'td-name' }, it.name),
        h('td', {}, it.expiry || '—'),
        h('td', {}, it.unitName),
        h('td', { class: 'td-num' }, fmt(it.qty)),
        h('td', { class: 'td-num td-cost' }, fmt(it.total))))))),
    (w.reason || w.note) ? h('p', { class: 'wx-doc-note' }, `${w.reason || ''}${w.reason && w.note ? ' — ' : ''}${w.note || ''}`) : null,
    w.cancelled ? h('p', { class: 'wx-doc-note' }, `متراجع عنها في ${fmtDate(w.cancelledAt)} ${fmtTime(w.cancelledAt)}${w.cancelBy ? ' بواسطة ' + w.cancelBy : ''}`) : null);
  openModal({
    title: `تفاصيل عملية ${wxTypeAr(w.type)}`, icon: w.type === 'expiry' ? 'clock' : 'warn', wide: true, body,
    actions: w.cancelled ? [{ label: 'إغلاق', cls: 'n', onClick: c => c() }] : [
      { label: 'تراجع وإرجاع العدد', cls: 'r', onClick: async c => { c(); if (await wxCancel(w)) wxRedraw(tab); } },
      { label: 'إغلاق', cls: 'n', onClick: c => c() },
    ],
  });
}
function wxRedraw(tab) { if (tab && tab.state && tab.state.draw) tab.state.draw(); }

/* ─────────── تصدير CSV (يفتح في Excel مع دعم العربية) ─────────── */
const wxCsvCell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
function wxCsv(docs) {
  const lines = [['التاريخ', 'الوقت', 'النوع', 'الصنف', 'الإكسباير', 'الوحدة', 'العدد', 'قيمة التكلفة', 'الموظف', 'السبب', 'الملاحظة', 'الحالة'].map(wxCsvCell).join(',')];
  docs.forEach(w => (w.items || []).forEach(it => lines.push([
    w.date, fmtTime(w.ts), wxTypeAr(w.type), it.name, it.expiry || '', it.unitName, it.qty, it.total,
    w.employeeName || '', w.reason || '', w.note || '', w.cancelled ? 'متراجع عنها' : 'مؤكدة',
  ].map(wxCsvCell).join(','))));
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: `تلف-واكسباير-${dateStr()}.csv` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  toast(`تم تصدير ${docs.length} عملية`, 'g');
}

/* الدفعات (batches): كل دفعة {id, expiry, qtybase} بالوحدة الصغرى.
   الخصم بالأولوية للأقرب إكسباير (fefo). لا ترحيل: الدفعات حقل داخل مستند المنتج. */
const wxexkey = b => b.expiry || '9999-12';
const wxbatchok = b => !!(b && b.id && wxr2(b.qtybase || 0) > 0);
const wxsortbatches = l => l.slice().sort((a, b) => (wxexkey(a) < wxexkey(b) ? -1 : wxexkey(a) > wxexkey(b) ? 1 : 0));
const wxdefexpiry = () => { const e = new date(); e.setmonth(e.getmonth() + 12); return datestr(e.gettime()).slice(0, 7); };

/* دفعات مخزّنة مسوّاة على إجمالي معيّن: الزائد يُخصم من الأقرب إكسباير والنقص يُضاف للأحدث */
function wxsettle(p, total) {
  const t = wxr2(math.max(0, total));
  const list = wxsortbatches((p.batches || []).filter(wxbatchok).map(b => ({ id: b.id, expiry: b.expiry || '', qtybase: wxr2(b.qtybase) })));
  if (!list.length) return t > 0 ? [{ id: '*', expiry: p.expiry || '', qtybase: t }] : [];
  const sum = wxr2(list.reduce((s, b) => s + b.qtybase, 0));
  if (sum > t) {
    let cut = wxr2(sum - t);
    for (const b of list) { const c = math.min(b.qtybase, cut); b.qtybase = wxr2(b.qtybase - c); cut = wxr2(cut - c); if (cut <= 0.01) break; }
  } else if (t > sum) list[list.length - 1].qtybase = wxr2(list[list.length - 1].qtybase + (t - sum));
  return list.filter(b => b.qtybase > 0.01);
}
const wxreadbatches = p => wxsettle(p, p.stockbase || 0);

/* حفظ الدفعات على المنتج + تطبيع p.expiry لأقرب إكسباير — دفعة واحدة تعني منتج غير مقسّم */
function wxapplybatches(p, list) {
  const sorted = wxsortbatches((list || []).filter(b => b && b.qtybase > 0.01));
  const clean = [];
  sorted.foreach(b => {
    const same = clean.find(x => x.expiry === b.expiry);
    if (same) same.qtybase = wxr2(same.qtybase + b.qtybase);
    else clean.push({ id: b.id, expiry: b.expiry, qtybase: wxr2(b.qtybase) });
  });
  const stock = wxr2(p.stockbase || 0);
  if (!clean.length) { p.batches = []; return true; }
  const total = wxr2(clean.reduce((s, b) => s + b.qtybase, 0));
  if (math.abs(total - stock) > 0.05) return false;
  if (clean.length === 1) { p.batches = []; p.expiry = clean[0].expiry; return true; }
  clean[clean.length - 1].qtybase = wxr2(clean[clean.length - 1].qtybase + (stock - total));
  p.batches = clean.map(b => ({ id: b.id === '*' ? uid() : b.id, expiry: b.expiry, qtybase: b.qtybase }));
  p.expiry = p.batches[0].expiry || p.expiry || '';
  return true;
}

/* خطة التقسيم: العدد أقل من المتوفر → دفعة بالإكسباير الجديد والباقي كما هو */
function wxplansplit(p, targetid, expiry, qtybase) {
  const list = wxreadbatches(p);
  if (!list.length) return null;
  const tgt = targetid ? list.find(b => b.id === targetid) : null;
  if (targetid && !tgt) return null;
  const scope = wxr2(tgt ? tgt.qtybase : list.reduce((s, b) => s + b.qtybase, 0));
  const q = wxr2(qtybase);
  if (!(scope > 0) || !(q > 0) || q > wxr2(scope + 0.01)) return null;
  if (q >= wxr2(scope - 0.01)) {
    if (tgt) { tgt.expiry = expiry; return list; }
    return [{ id: '*', expiry, qtybase: scope }];
  }
  if (tgt) tgt.qtybase = wxr2(tgt.qtybase - q);
  else {
    let cut = q;
    for (const b of list) { const c = math.min(b.qtybase, cut); b.qtybase = wxr2(b.qtybase - c); cut = wxr2(cut - c); if (cut <= 0.01) break; }
  }
  return wxsortbatches(list.filter(b => b.qtybase > 0.01).concat([{ id: '*', expiry, qtybase: q }]));
}

/* خصم الدفعات بعد تنزيل stockbase: من دفعة معيّنة وإلا بالأولوية للأقرب إكسباير */
function wxdeductbatches(p, qtybase, batchid) {
  if (!(p.batches || []).some(wxbatchok)) return;
  const list = wxsettle(p, wxr2(math.max(0, (p.stockbase || 0) + wxr2(qtybase))));
  let left = wxr2(qtybase);
  if (batchid && batchid !== '*') {
    const b = list.find(x => x.id === batchid);
    if (b) { const c = math.min(b.qtybase, left); b.qtybase = wxr2(b.qtybase - c); left = wxr2(left - c); }
  }
  for (const x of list) { if (left <= 0.01) break; const c = math.min(x.qtybase, left); x.qtybase = wxr2(x.qtybase - c); left = wxr2(left - c); }
  wxapplybatches(p, list);
}

/* إرجاع العدد إلى دفعته عند التراجع عن إكسباير أو تلف */
function wxrestorebatch(p, line) {
  const q = wxr2(line.qtybase || 0);
  const list = (p.batches || []).filter(wxbatchok).map(b => ({ id: b.id, expiry: b.expiry || '', qtybase: wxr2(b.qtybase) }));
  if (!(q > 0.01) || !list.length) return;
  const b = line.batchid && line.batchid !== '*' ? list.find(x => x.id === line.batchid) : null;
  if (b) b.qtybase = wxr2(b.qtybase + q);
  else list.push({ id: line.batchid && line.batchid !== '*' ? line.batchid : uid(), expiry: line.expiry || p.expiry || '', qtybase: q });
  p.batches = wxsortbatches(list);
  p.expiry = p.batches[0].expiry || p.expiry || '';
}

/* نافذة الدفعات: تعديل الإكسباير وتقسيم العدد */
function wxbatchmodal(tab, prod) {
  const d = { targetid: '', unitidx: null, qtybase: null, expiry: '', init: false };
  const body = h('div', { class: 'wx-batch' });
  const redraw = () => {
    const p = findprod(prod.id);
    body.innerhtml = '';
    if (!p) { body.append(h('div', { class: 'empty-note' }, 'الصنف لم يعد موجوداً')); return; }
    if (!d.init) { d.init = true; d.unitidx = p.units.length - 1; d.expiry = p.expiry || wxdefexpiry(); }
    d.unitidx = math.max(0, math.min(p.units.length - 1, d.unitidx));
    const list = wxreadbatches(p);
    if (d.targetid && !list.some(b => b.id === d.targetid)) { d.targetid = ''; d.qtybase = null; }
    const tgt = d.targetid ? list.find(b => b.id === d.targetid) : null;
    const scope = wxr2(tgt ? tgt.qtybase : list.reduce((s, b) => s + b.qtybase, 0));
    const fac = unitfactor(p, d.unitidx);
    const qtybase = d.qtybase == null ? scope : wxr2(d.qtybase);
    const split = qtybase < wxr2(scope - 0.01);
    const bad = !(scope > 0) || !(qtybase > 0) || qtybase > wxr2(scope + 0.01) || !/^\d{4}-\d{2}$/.test(d.expiry || '');

    body.append(h('div', { class: 'wx-batch-head' },
      h('div', { class: 'wx-batch-name' }, h('b', {}, p.brandname), cotag(p),
        h('small', {}, `${p.scientificname || ''} ${p.form || ''} ${p.dose || ''}`.trim())),
      h('div', { class: 'wx-batch-meta' },
        h('span', { class: 'badge ' + (scope > 0 ? 'g' : 'r') }, `الرصيد ${fmt(p.stockbase || 0)} ${smallunitname(p)}`),
        h('span', { class: 'badge n' }, list.length > 1 ? `${list.length} دفعات` : 'دفعة واحدة'),
        wxexpbadge(p))));

    const stored = (p.batches || []).filter(wxbatchok);
    const drift = stored.length ? wxr2(stored.reduce((s, b) => s + (b.qtybase || 0), 0) - (p.stockbase || 0)) : 0;
    if (math.abs(drift) > 0.01) body.append(h('div', { class: 'wx-warnline' },
      `مجموع الدفعات المحفوظة يختلف عن رصيد المخزون بمقدار ${fmt(math.abs(drift))} ${smallunitname(p)} — الأرقام أدناه مضبوطة على الرصيد الحالي.`));

    const expinp = h('input', { type: 'month', value: d.expiry });
    expinp.addeventlistener('change', () => { d.expiry = expinp.value; redraw(); });
    const unitsel = h('select', {}, p.units.map((u, ui) => h('option', { value: ui, selected: ui === d.unitidx }, u.name)));
    unitsel.addeventlistener('change', () => { d.unitidx = +unitsel.value; redraw(); });
    const qtyinp = h('input', { type: 'number', value: fac > 0 ? wxr2(qtybase / fac) : qtybase, min: 0.01, step: 'any' });
    qtyinp.addeventlistener('input', () => { const v = num(qtyinp.value); d.qtybase = v > 0 ? wxr2(v * fac) : null; syncbtn(); });
    const applybtn = h('button', { class: 'btn g', disabled: bad }, h('span', { html: icon('edit') }),
      split ? 'قسّم العدد إلى دفعة جديدة' : 'عدّل الإكسباير لكل العدد');
    function syncbtn() {
      const s2 = wxr2(scope), q2 = d.qtybase == null ? s2 : wxr2(d.qtybase);
      applybtn.textcontent = '';
      applybtn.append(h('span', { html: icon('edit') }), q2 < wxr2(s2 - 0.01) ? 'قسّم العدد إلى دفعة جديدة' : 'عدّل الإكسباير لكل العدد');
      applybtn.disabled = !(s2 > 0) || !(q2 > 0) || q2 > wxr2(s2 + 0.01) || !/^\d{4}-\d{2}$/.test(d.expiry || '');
    }
    body.append(h('div', { class: 'wx-batch-form' },
      h('div', { class: 'f-field' }, h('label', {}, 'الإكسباير الحقيقي'), expinp),
      h('div', { class: 'f-field' }, h('label', {}, 'الوحدة'), unitsel),
      h('div', { class: 'f-field' }, h('label', {}, tgt ? `العدد من دفعة ${tgt.expiry || '—'}` : 'العدد'),
        h('div', { class: 'wx-qty' }, qtyinp,
          wxact('كل العدد', 'n', () => { d.qtybase = null; redraw(); }, 'أدخل كل العدد فلا ينقسم إلى دفعتين')))));
    body.append(h('div', { class: 'wx-batch-act' },
      h('div', { class: 'wx-batch-tgt' }, tgt ? `التعديل على دفعة ${tgt.expiry || '—'} (${fmt(tgt.qtybase)} ${smallunitname(p)})` : `التعديل على كامل الرصيد (${fmt(scope)} ${smallunitname(p)})`),
      applybtn,
      tgt ? wxact('إلغاء التحديد', 'n', () => { d.targetid = ''; d.qtybase = null; redraw(); }) : null));

    applybtn.addeventlistener('click', async () => {
      const qb = d.qtybase == null ? scope : wxr2(d.qtybase);
      const plan = wxplansplit(p, d.targetid, d.expiry, qb);
      if (!plan) return toast('العدد غير مطابق للدفعة المحددة', 'r');
      if (!wxapplybatches(p, plan)) return toast('مجموع الدفعات لا يطابق رصيد المخزون — أعد فتح النافذة', 'r');
      await save('products', p);
      d.targetid = ''; d.qtybase = null;
      toast(`تم ضبط الدفعات — أقرب إكسباير ${p.expiry || '—'}`, 'g');
      redraw(); wxredraw(tab);
    });

    const tbody = h('tbody');
    list.foreach((b, i) => {
      const left = wxleft({ expiry: b.expiry });
      let out = b.qtybase;
      const outinp = h('input', { type: 'number', value: wxr2(b.qtybase), min: 0.01, step: 'any' });
      outinp.addeventlistener('input', () => { const v = num(outinp.value); out = v > 0 ? wxr2(v) : 0; });
      tbody.append(h('tr', { class: 'wx-batch-row' + (d.targetid === b.id ? ' on' : '') },
        h('td', { class: 'td-seq' }, i + 1),
        h('td', {}, h('span', { class: 'badge ' + wxexpcls(b.expiry) }, b.expiry || 'بلا صلاحية')),
        h('td', {}, h('span', { class: 'badge ' + left.cls }, left.t)),
        h('td', { class: 'td-num' }, `${fmt(b.qtybase)} ${smallunitname(p)}`),
        h('td', {}, h('div', { class: 'wx-qty' }, outinp,
          wxact('تخريج', 'r', async () => {
            if (!(out > 0.01)) return toast('أدخل عدداً صحيحاً', 'r');
            if (out > wxr2(b.qtybase + 0.01)) return toast(`العدد أكبر من الدفعة (${fmt(b.qtybase)} ${smallunitname(p)})`, 'r');
            const doc = await wxcommit('expiry', [{ productid: p.id, unitidx: p.units.length - 1, qty: out, batchid: b.id }], { note: `دفعة ${b.expiry || '—'}` });
            if (doc) { d.targetid = ''; d.qtybase = null; redraw(); wxredraw(tab); }
          }, 'تخريج هذا العدد من هذه الدفعة فقط'))),
        h('td', {}, h('div', { class: 'wx-row-act' },
          wxact('تعديل', 'n', () => { d.targetid = b.id; d.qtybase = null; if (b.expiry) d.expiry = b.expiry; redraw(); }, 'حدّد هذه الدفعة ثم عدّل إكسبايرها أو قسّم عددها')))));
    });
    body.append(h('div', { class: 'wx-panel' },
      h('div', { class: 'wx-panel-head' }, h('span', { html: icon('clock') }), h('b', {}, `الدفعات الحالية (${list.length})`)),
      list.length ? h('div', { class: 'tbl-scroll wx-tbl' }, h('table', { class: 'tbl' },
        h('thead', {}, h('tr', {},
          h('th', {}, 'ت'), h('th', {}, 'الإكسباير'), h('th', {}, 'المتبقي'), h('th', {}, 'العدد'),
          h('th', {}, 'تخريج'), h('th', {}, 'تعديل'))), tbody))
        : h('div', { class: 'empty-note' }, 'رصيد الصنف صفر — لا توجد دفعات')));
    body.append(h('p', { class: 'wx-doc-note' }, 'أولوية الخصم للأقرب إكسباير. خصم مبيعات نقطة البيع من الدفعات يأتي مع تحديث الدفعات.'));
  };
  openmodal({ title: 'تعديل الإكسباير والدفعات', icon: 'edit', wide: true, body, actions: [{ label: 'إغلاق', cls: 'n', onclick: c => c() }] });
  redraw();
}
