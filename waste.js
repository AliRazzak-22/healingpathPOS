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
const wxLineActual = l => l.deductedQtyBase == null ? (l.qtyBase == null ? num(l.qty) : l.qtyBase) : l.deductedQtyBase;
const wxLineShort = l => wxR2(wxLineActual(l)) + 0.01 < wxR2(l.qtyBase == null ? num(l.qty) : l.qtyBase);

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

/* تنفيذ العملية: العدد المطلوب يبقى في المستند، والخصم الفعلي لا يتجاوز الرصيد */
async function wxCommit(type, items, opts = {}) {
  return ActionHistory.perform('حفظ التلف/الإكسباير', null, () => wxCommitRaw(type, items, opts));
}
async function wxCommitRaw(type, items, opts = {}) {
  if (!items.length) { toast('أضف صنفاً واحداً على الأقل', 'r'); return false; }
  const label = wxTypeAr(type);
  const lines = [], usedByProduct = new Map(), usedByBatch = new Map();
  for (const it of items) {
    const p = findProd(it.productId);
    if (!p) { toast('أحد الأصناف لم يعد موجوداً — أعد فتح التبويب', 'r'); return false; }
    const qty = num(it.qty);
    if (!(qty > 0)) { toast(`العدد غير صحيح لـ «${p.brandName}»`, 'r'); return false; }
    const unitIdx = Math.max(0, Math.min(p.units.length - 1, +it.unitIdx || 0));
    const qtyBase = wxR2(qty * unitFactor(p, unitIdx));
    if (!(qtyBase > 0)) { toast(`العدد غير صحيح لـ «${p.brandName}»`, 'r'); return false; }
    const bid = it.batchId && it.batchId !== '*' ? it.batchId : '';
    const bat = bid ? wxReadBatches({ ...p, batches: (p.batches || []).map(b => ({ ...b })) }).find(b => b.id === bid) : null;
    if (bid && !bat) { toast(`دفعة «${p.brandName}» لم تعد موجوداً — أعد فتح الدفعات`, 'r'); return false; }
    const used = usedByProduct.get(p.id) || 0;
    const available = Math.max(0, wxR2((p.stockBase || 0) - used));
    let deducted = Math.min(qtyBase, available);
    if (bat) {
      const bk = p.id + '|' + bid, batchUsed = usedByBatch.get(bk) || 0;
      deducted = Math.min(deducted, Math.max(0, wxR2(bat.qtyBase - batchUsed)));
      usedByBatch.set(bk, wxR2(batchUsed + deducted));
    }
    usedByProduct.set(p.id, wxR2(used + deducted));
    const cost = costPerUnit(p, unitIdx);
    lines.push({
      productId: p.id, name: p.brandName, unitIdx, unitName: p.units[unitIdx].name,
      qty, qtyBase, deductedQtyBase: wxR2(deducted), availableQtyBase: available,
      cost: wxR2(cost), total: wxR2(cost * deducted),
      expiry: (bat && bat.expiry) || p.expiry || '', batchId: bid,
    });
  }
  const emp = wxEmp();
  const doc = {
    id: uid(), type, ts: Date.now(), date: dateStr(), items: lines,
    totalCost: wxR2(lines.reduce((s, l) => s + l.total, 0)),
    totalBase: wxR2(lines.reduce((s, l) => s + l.qtyBase, 0)),
    deductedBase: wxR2(lines.reduce((s, l) => s + l.deductedQtyBase, 0)),
    reason: opts.reason || '', note: opts.note || '',
    employeeId: emp.id, employeeName: emp.name,
    cancelled: false, createdAt: Date.now(),
  };
  const shortages = lines.filter(l => l.deductedQtyBase + 0.01 < l.qtyBase);
  const shortNote = shortages.length
    ? ` تنبيه: ${shortages.length} سطر يفوق المتوفر؛ سيُسجَّل العدد المطلوب ${fmt(doc.totalBase)} وحدة صغرى كاملاً، لكن الخصم الفعلي ${fmt(doc.deductedBase)} وحدة صغرى فقط والرصيد لن يصبح سالباً.`
    : '';
  const yes = await confirmBox(
    `تأكيد تخريج ${lines.length} صنف كـ«${label}» بقيمة تكلفة فعلية ${fmt(doc.totalCost)} ${cur()}؟${shortNote}`,
    { danger: true, okLabel: 'تأكيد التخريج' });
  if (!yes) return false;
  const ts = Date.now();
  for (const l of lines) {
    const p = findProd(l.productId);
    if (!p) continue;
    adjustStockKeepingAverage(p, -l.deductedQtyBase, { syncBatches: false });
    wxDeductBatches(p, l.deductedQtyBase, l.batchId);
    p.stockLog = p.stockLog || [];
    const extra = l.deductedQtyBase + 0.01 < l.qtyBase
      ? ` — طلب ${fmt(l.qtyBase)} ${smallUnitName(p)}، خُصم المتوفر ${fmt(l.deductedQtyBase)} فقط` : '';
    p.stockLog.push({
      ts, kind: type, delta: -l.deductedQtyBase, wasteId: doc.id,
      note: `${fmt(l.qty)} ${l.unitName} ${label}${l.batchId ? ' — دفعة ' + l.expiry : ''}${extra}${doc.reason ? ' — ' + doc.reason : ''}${doc.note ? ' — ' + doc.note : ''}`,
      empId: emp.id, empName: emp.name,
    });
    await save('products', p);
  }
  await save('wastes', doc);
  toast(`تم تخريج ${label} — الخصم الفعلي ${fmt(doc.deductedBase)} وحدة صغرى`, 'g');
  return doc;
}

async function wxCancel(doc) {
  return ActionHistory.perform('إلغاء التلف/الإكسباير', null, () => wxCancelRaw(doc));
}
async function wxCancelRaw(doc) {
  if (!doc || doc.cancelled) return false;
  const yes = await confirmBox('التراجع عن هذه العملية؟ سيعود العدد المخصوم فعلياً إلى المخزن وتُسجَّل حركة تراجع.', { okLabel: 'تراجع وإرجاع العدد' });
  if (!yes) return false;
  const ts = Date.now(), emp = wxEmp();
  for (const l of doc.items || []) {
    const p = state.products.find(x => x.id === l.productId);
    if (!p) continue;
    const q = l.deductedQtyBase == null ? (l.qtyBase || 0) : l.deductedQtyBase;
    adjustStockKeepingAverage(p, q, { syncBatches: false });
    wxRestoreBatch(p, { ...l, qtyBase: q });
    p.stockLog = p.stockLog || [];
    p.stockLog.push({
      ts, kind: 'waste_cancel', delta: q, wasteId: doc.id,
      note: `تراجع عن ${wxTypeAr(doc.type)} — أُرجع ${fmt(q)} ${smallUnitName(p)} فعلياً`,
      empId: emp.id, empName: emp.name,
    });
    await save('products', p);
  }
  doc.cancelled = true; doc.cancelledAt = ts; doc.cancelBy = emp.name;
  await save('wastes', doc);
  toast('تم التراجع وأُرجع العدد المخصوم فعلياً إلى المخزن', 'b');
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
  bindProductSearch(inp, draw);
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
    const viewChanged = st.renderedView !== st.view;
    st.renderedView = st.view;
    Object.entries(segBtns).forEach(([v, b]) => b.classList.toggle('on', v === st.view));
    body.innerHTML = '';
    body.dataset.view = st.view;
    ({ dash: wxDrawDash, expiry: wxDrawExpiry, damage: wxDrawDamage, log: wxDrawLog }[st.view] || wxDrawDash)(tab, body);
    if (viewChanged && st.view === 'log') {
      st.reportAtLatest = false;
      requestAnimationFrame(() => {
        if (typeof scrollReportLatest === 'function') scrollReportLatest(tab, true);
      });
    }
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

function wxPreviewLines(items) {
  const usedByProduct = new Map(), usedByBatch = new Map(), lines = [];
  for (const it of items) {
    const p = findProd(it.productId);
    if (!p) continue;
    const unitIdx = Math.max(0, Math.min(p.units.length - 1, +it.unitIdx || 0));
    const qty = Math.max(0, num(it.qty));
    const qtyBase = wxR2(qty * unitFactor(p, unitIdx));
    const bid = it.batchId && it.batchId !== '*' ? it.batchId : '';
    const bat = bid ? wxReadBatches({ ...p, batches: (p.batches || []).map(b => ({ ...b })) }).find(b => b.id === bid) : null;
    const used = usedByProduct.get(p.id) || 0;
    const availableQtyBase = Math.max(0, wxR2((p.stockBase || 0) - used));
    let deductedQtyBase = Math.min(qtyBase, availableQtyBase);
    if (bat) {
      const bk = p.id + '|' + bid, batchUsed = usedByBatch.get(bk) || 0;
      deductedQtyBase = Math.min(deductedQtyBase, Math.max(0, wxR2(bat.qtyBase - batchUsed)));
      usedByBatch.set(bk, wxR2(batchUsed + deductedQtyBase));
    }
    usedByProduct.set(p.id, wxR2(used + deductedQtyBase));
    lines.push({
      it, p, unitIdx, qty, qtyBase, availableQtyBase, deductedQtyBase,
      remainingQtyBase: wxR2(Math.max(0, availableQtyBase - deductedQtyBase)),
      shortage: deductedQtyBase + 0.01 < qtyBase,
    });
  }
  return lines;
}

/* ─────────── 2) تخريج دفعة إكسباير ─────────── */
function wxDrawExpiry(tab, box) {
  const st = tab.state;
  const scroll = h('div', { class: 'wx-scroll wx-expiry-page' });
  box.append(scroll);

  scroll.append(wxSearch(p => {
    const unitIdx = p.units.length - 1;
    if ((p.stockBase || 0) <= 0) return toast(`«${p.brandName}» رصيده صفر`, 'r');
    const ex = st.cart.find(it => it.productId === p.id && it.unitIdx === unitIdx);
    if (ex) ex.qty = wxR2(ex.qty + 1);
    else st.cart.push({ productId: p.id, unitIdx, qty: 1 });
    st.draw();
  }, 'ابحث عن الصنف أو امسح الباركود لإضافته إلى دفعة الإكسباير…'));

  const preview = wxPreviewLines(st.cart);
  const requestedBase = wxR2(preview.reduce((s, l) => s + l.qtyBase, 0));
  const actualBase = wxR2(preview.reduce((s, l) => s + l.deductedQtyBase, 0));
  const actualCost = wxR2(preview.reduce((s, l) => s + costPerUnit(l.p, l.unitIdx) * l.deductedQtyBase, 0));
  const lost = wxR2(preview.reduce((s, l) => s + salePerUnit(l.p, l.unitIdx) * l.deductedQtyBase, 0));
  const shortages = preview.filter(l => l.shortage);

  const list = h('div', { class: 'wx-panel wx-cart-panel' },
    h('div', { class: 'wx-panel-head' }, h('span', { html: icon('clock') }), h('b', {}, `سلّة تخريج الإكسباير (${st.cart.length})`),
      h('div', { class: 'spacer' }),
      st.cart.length ? wxAct('إفراغ السلة', 'r', () => { st.cart = []; st.draw(); }) : null));
  if (!st.cart.length) {
    list.append(h('div', { class: 'empty-note' }, 'السلة فارغة — ابحث عن صنف بالأعلى أو استخدم زر «تخريج كل المنتهي» من الرئيسية'));
  } else {
    const cards = h('div', { class: 'wx-cart-list' });
    preview.forEach((line, i) => {
      const { it, p, unitIdx, qty, qtyBase, availableQtyBase, deductedQtyBase, remainingQtyBase, shortage } = line;
      const qtyInp = h('input', { type: 'number', value: qty, min: 0.01, step: 'any' });
      qtyInp.addEventListener('change', () => {
        const v = num(qtyInp.value);
        it.qty = v > 0 ? wxR2(v) : 1;
        st.draw();
      });
      const unitSel = h('select', {}, p.units.map((u, ui) => h('option', { value: ui, selected: ui === unitIdx }, u.name)));
      unitSel.addEventListener('change', () => {
        const next = +unitSel.value, oldBase = wxR2(num(it.qty) * unitFactor(p, it.unitIdx));
        it.unitIdx = next;
        it.qty = Math.max(0.01, wxR2(oldBase / unitFactor(p, next)));
        st.draw();
      });
      const avail = availableQtyBase / unitFactor(p, unitIdx);
      cards.append(h('div', { class: 'wx-cart-row' + (shortage ? ' short' : '') },
        h('div', { class: 'wx-cart-main' },
          h('span', { class: 'wx-cart-seq' }, i + 1),
          h('div', { class: 'wx-cart-id' },
            h('div', { class: 'wx-cart-name' }, h('b', {}, p.brandName), coTag(p)),
            h('small', {}, `${p.scientificName || ''}${p.scientificName ? ' • ' : ''}${p.form || ''} ${p.dose || ''}`.trim()),
            h('div', { class: 'wx-cart-badges' }, wxExpBadge(p),
              h('span', { class: 'badge ' + (availableQtyBase > 0 ? 'g' : 'r') }, `المتوفر الآن ${fmt(availableQtyBase)} ${smallUnitName(p)}`)))),
        h('div', { class: 'wx-cart-controls' },
          h('div', { class: 'f-field' }, h('label', {}, 'الوحدة'), unitSel),
          h('div', { class: 'f-field wx-cart-qty' }, h('label', {}, 'العدد المطلوب'),
            h('div', { class: 'wx-qty' },
              h('button', { class: 'wx-step', onclick: () => { it.qty = Math.max(0.01, wxR2(num(it.qty) - 1)); st.draw(); } }, '−'),
              qtyInp,
              h('button', { class: 'wx-step', onclick: () => { it.qty = wxR2(num(it.qty) + 1); st.draw(); } }, '+'),
              wxAct('الكل', 'n', () => { it.qty = wxR2(avail); st.draw(); }, 'إدخال كل الكمية المتوفرة')))),
        h('div', { class: 'wx-cart-result' },
          shortage ? h('div', { class: 'wx-warnline' },
            `طلبت ${fmt(qty)} ${p.units[unitIdx].name}، والمتوفر ${fmt(avail)} فقط؛ سيُسجَّل العدد المطلوب ويُخصم الموجود.`) : null,
          h('div', { class: 'wx-cart-meta' },
            h('span', {}, `المطلوب: `, h('b', {}, `${fmt(qtyBase)} ${smallUnitName(p)}`)),
            h('span', {}, `سيُخصم: `, h('b', {}, `${fmt(deductedQtyBase)} ${smallUnitName(p)}`)),
            h('span', {}, `سيبقى: `, h('b', {}, `${fmt(remainingQtyBase)} ${smallUnitName(p)}`))),
          h('div', { class: 'wx-cart-cost' }, `تكلفة فعلية: `, h('b', {}, `${fmt(costPerUnit(p, unitIdx) * deductedQtyBase)} ${cur()}`))),
        h('div', { class: 'wx-cart-actions' },
          wxAct('الدفعات', 'n', () => wxBatchModal(tab, p), 'عرض وتعديل دفعات الإكسباير'),
          h('button', { class: 'icon-btn del', title: 'إزالة من السلة', html: icon('close'), onclick: () => { st.cart.splice(i, 1); st.draw(); } }))));
    });
    list.append(cards);
  }
  scroll.append(list);

  if (shortages.length) scroll.append(h('div', { class: 'wx-cart-alert' },
    h('span', { html: icon('warn') }),
    h('div', {}, h('b', {}, `${shortages.length} سطر يفوق المتوفر`),
      'سيحتفظ المستند بالعدد الذي كتبته، لكن المخزون لن ينزل تحت الصفر.')));

  const noteInp = h('input', { type: 'text', value: st.note, placeholder: 'ملاحظة تظهر في حركة المادة (اختياري)…' });
  noteInp.addEventListener('input', () => { st.note = noteInp.value; });
  const okBtn = h('button', { class: 'btn r big', disabled: !st.cart.length }, h('span', { html: icon('check') }), 'تأكيد وتسجيل العدد المطلوب');
  okBtn.addEventListener('click', async () => {
    if (st.busy) return;
    st.busy = true; okBtn.disabled = true;
    try {
      const doc = await wxCommit('expiry', st.cart, { note: st.note });
      if (doc) { st.cart = []; st.note = ''; st.view = 'log'; }
    } finally { st.busy = false; st.draw(); }
  });
  scroll.append(h('div', { class: 'wx-foot wx-cart-foot' },
    h('div', { class: 'wx-cards' },
      wxCard('n', 'إجمالي العدد المطلوب', `${fmt(requestedBase)} وحدة صغرى`),
      wxCard('r', 'الخصم الفعلي من المخزن', `${fmt(actualBase)} وحدة صغرى`),
      wxCard('a', 'قيمة التكلفة الفعلية', `${fmt(actualCost)} ${cur()}`),
      wxCard('b', 'قيمة البيع المفقودة', `${fmt(lost)} ${cur()}`)),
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

  const unitIdx = Math.max(0, Math.min(p.units.length - 1, +d.unitIdx || 0));
  const requestedBase = wxR2(Math.max(0, num(d.qty)) * unitFactor(p, unitIdx));
  const availableBase = Math.max(0, wxR2(p.stockBase || 0));
  const actualBase = Math.min(requestedBase, availableBase);
  const remainingBase = wxR2(Math.max(0, availableBase - actualBase));
  const shortage = actualBase + 0.01 < requestedBase;
  const avail = availableBase / unitFactor(p, unitIdx);
  const picked = h('div', { class: 'wx-picked' },
    h('div', { class: 'wx-picked-info' },
      h('b', {}, p.brandName), coTag(p),
      h('small', {}, `${p.scientificName || ''} ${p.form || ''} ${p.dose || ''}`.trim()),
      h('div', { class: 'wx-picked-badges' }, wxExpBadge(p),
        h('span', { class: 'badge ' + ((p.stockBase || 0) > 0 ? 'g' : 'r') }, `المتوفر ${fmt(p.stockBase || 0)} ${smallUnitName(p)}`),
        h('span', { class: 'badge n' }, `تكلفة ${fmt(wxCostBase(p))} ${cur()}`))),
    wxAct('تغيير', 'n', () => { d.productId = ''; st.draw(); }));
  form.append(picked);

  const unitSel = h('select', {}, p.units.map((u, ui) => h('option', { value: ui, selected: ui === unitIdx }, u.name)));
  unitSel.addEventListener('change', () => {
    const next = +unitSel.value, oldBase = wxR2(num(d.qty) * unitFactor(p, d.unitIdx));
    d.unitIdx = next;
    d.qty = Math.max(0.01, wxR2(oldBase / unitFactor(p, next)));
    st.draw();
  });
  const qtyInp = h('input', { type: 'number', value: d.qty, min: 0.01, step: 'any' });
  qtyInp.addEventListener('change', () => {
    const v = num(qtyInp.value);
    d.qty = v > 0 ? wxR2(v) : 1;
    st.draw();
  });
  form.append(h('div', { class: 'wx-form-row' },
    h('div', { class: 'f-field' }, h('label', {}, 'الوحدة'), unitSel),
    h('div', { class: 'f-field' }, h('label', {}, 'العدد التالف'),
      h('div', { class: 'wx-qty' },
        h('button', { class: 'wx-step', onclick: () => { d.qty = Math.max(0.01, wxR2(d.qty - 1)); st.draw(); } }, '−'),
        qtyInp,
        h('button', { class: 'wx-step', onclick: () => { d.qty = wxR2(d.qty + 1); st.draw(); } }, '+'),
        wxAct('الكل', 'n', () => {
          if (!(avail > 0)) return toast('رصيد الصنف صفر', 'r');
          d.qty = wxR2(avail); st.draw();
        }, 'إدخال كل الكمية المتوفرة')))));

  form.append(h('div', { class: 'f-field' }, h('label', {}, 'سبب التلف'),
    h('div', { class: 'wx-chips' }, WX_REASONS.map(r => h('button', {
      class: 'wx-chip' + (d.reason === r ? ' on' : ''), onclick: () => { d.reason = r; st.draw(); },
    }, r)))));

  const noteInp = h('textarea', { rows: 2, placeholder: 'تفاصيل إضافية (اختياري)…' }, d.note || '');
  noteInp.addEventListener('input', () => { d.note = noteInp.value; });
  form.append(h('div', { class: 'f-field' }, h('label', {}, 'ملاحظة'), noteInp));

  if (shortage) form.append(h('div', { class: 'wx-warnline' },
    availableBase <= 0
      ? 'المتوفر صفر؛ سيُسجَّل العدد المطلوب كما كتبته ولن يصبح الرصيد سالباً.'
      : `العدد المطلوب أكبر من المتوفر؛ سيُسجَّل ${fmt(requestedBase)} ${smallUnitName(p)} ويُخصم ${fmt(actualBase)} فقط.`));
  form.append(h('div', { class: 'wx-summary' },
    wxCard('n', 'العدد المطلوب', `${fmt(requestedBase)} ${smallUnitName(p)}`),
    wxCard('r', 'الخصم الفعلي', `${fmt(actualBase)} ${smallUnitName(p)}`),
    wxCard('a', 'الرصيد بعد العملية', `${fmt(remainingBase)} ${smallUnitName(p)}`),
    wxCard('b', 'قيمة التكلفة الفعلية', `${fmt(costPerUnit(p, unitIdx) * actualBase)} ${cur()}`)));
  const okBtn = h('button', { class: 'btn r big', disabled: !(d.qty > 0) }, h('span', { html: icon('check') }), 'تأكيد وتسجيل العدد التالف');
  okBtn.addEventListener('click', async () => {
    if (st.busy) return;
    st.busy = true; okBtn.disabled = true;
    try {
      const doc = await wxCommit('damage', [{ productId: p.id, unitIdx, qty: d.qty }], { reason: d.reason, note: d.note });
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
  }).sort((a, b) => a.ts - b.ts);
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
        h('small', {}, `${(w.items || []).length} صنف${(w.items || []).some(wxLineShort) ? ' • فيها عدد يتجاوز المتوفر' : ''}${w.reason ? ' • ' + w.reason : ''}${w.note ? ' • ' + w.note : ''}`)),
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
  const requested = wxR2((w.items || []).reduce((s, it) => s + (it.qtyBase == null ? num(it.qty) : it.qtyBase), 0));
  const actual = wxR2((w.items || []).reduce((s, it) => s + wxLineActual(it), 0));
  const body = h('div', {},
    h('div', { class: 'wx-cards', style: { marginBottom: '12px' } },
      wxCard(w.type === 'expiry' ? 'a' : 'r', 'نوع العملية', wxTypeAr(w.type)),
      wxCard('n', 'التاريخ', `${fmtDate(w.ts)} ${fmtTime(w.ts)}`),
      wxCard('n', 'الموظف', w.employeeName || '—'),
      wxCard('n', 'العدد المطلوب', `${fmt(requested)} وحدة صغرى`),
      wxCard('r', 'الخصم الفعلي', `${fmt(actual)} وحدة صغرى`),
      wxCard('b', 'القيمة الإجمالية', `${fmt(w.totalCost)} ${cur()}`)),
    h('div', { class: 'tbl-scroll' }, h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {},
        h('th', {}, 'الصنف'), h('th', {}, 'الإكسباير'), h('th', {}, 'الوحدة'), h('th', {}, 'العدد المطلوب'),
        h('th', {}, 'المخصوم فعلياً'), h('th', {}, 'المتبقي بعد العملية'), h('th', {}, 'التكلفة الفعلية'))),
      h('tbody', {}, (w.items || []).map(it => {
        const p = findProd(it.productId), unit = p ? smallUnitName(p) : 'وحدة صغرى';
        const deducted = wxR2(wxLineActual(it));
        const remaining = it.availableQtyBase == null ? null : wxR2(Math.max(0, it.availableQtyBase - deducted));
        return h('tr', { class: wxLineShort(it) ? 'wx-short-row' : '' },
          h('td', { class: 'td-name' }, it.name, wxLineShort(it) ? h('small', {}, 'العدد المطلوب أكبر من المتوفر') : null),
          h('td', {}, it.expiry || '—'),
          h('td', {}, `${it.unitName || ''}${wxLineShort(it) ? ' • ' + unit : ''}`),
          h('td', { class: 'td-num' }, `${fmt(it.qty)} ${it.unitName || ''}`),
          h('td', { class: 'td-num' }, `${fmt(deducted)} ${unit}`),
          h('td', { class: 'td-num' }, remaining == null ? '—' : `${fmt(remaining)} ${unit}`),
          h('td', { class: 'td-num td-cost' }, fmt(it.total)));
      })))),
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
  const lines = [['التاريخ', 'الوقت', 'النوع', 'الصنف', 'الإكسباير', 'الوحدة', 'العدد المطلوب', 'المخصوم فعلياً', 'المتبقي بعد العملية', 'قيمة التكلفة الفعلية', 'الموظف', 'السبب', 'الملاحظة', 'الحالة'].map(wxCsvCell).join(',')];
  docs.forEach(w => (w.items || []).forEach(it => {
    const actual = wxLineActual(it);
    const remaining = it.availableQtyBase == null ? '' : wxR2(Math.max(0, it.availableQtyBase - actual));
    lines.push([
      w.date, fmtTime(w.ts), wxTypeAr(w.type), it.name, it.expiry || '', it.unitName, it.qty, actual, remaining, it.total,
      w.employeeName || '', w.reason || '', w.note || '', w.cancelled ? 'متراجع عنها' : 'مؤكدة',
    ].map(wxCsvCell).join(','));
  }));
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: `تلف-واكسباير-${dateStr()}.csv` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  toast(`تم تصدير ${docs.length} عملية`, 'g');
}

/* الدفعات (batches): كل دفعة {id, expiry, qtyBase} بالوحدة الصغرى. */
const wxExKey = b => b.expiry || '9999-12';
const wxBatchOk = b => !!(b && b.id && wxR2(b.qtyBase || 0) > 0);
const wxSortBatches = list => list.slice().sort((a, b) => (wxExKey(a) < wxExKey(b) ? -1 : wxExKey(a) > wxExKey(b) ? 1 : 0));
const wxDefaultExpiry = () => { const e = new Date(); e.setMonth(e.getMonth() + 12); return dateStr(e.getTime()).slice(0, 7); };

function wxSettle(p, total) {
  const t = wxR2(Math.max(0, total));
  const list = wxSortBatches((p.batches || []).filter(wxBatchOk).map(b => ({ id: b.id, expiry: b.expiry || '', qtyBase: wxR2(b.qtyBase) })));
  if (!list.length) return t > 0 ? [{ id: '*', expiry: p.expiry || '', qtyBase: t }] : [];
  const sum = wxR2(list.reduce((s, b) => s + b.qtyBase, 0));
  if (sum > t) {
    let cut = wxR2(sum - t);
    for (const b of list.slice().reverse()) { const c = Math.min(b.qtyBase, cut); b.qtyBase = wxR2(b.qtyBase - c); cut = wxR2(cut - c); if (cut <= 0.01) break; }
  } else if (t > sum) list[list.length - 1].qtyBase = wxR2(list[list.length - 1].qtyBase + (t - sum));
  return list.filter(b => b.qtyBase > 0.01);
}
const wxReadBatches = p => wxSettle(p, p.stockBase || 0);

function wxApplyBatches(p, list) {
  const sorted = wxSortBatches((list || []).filter(b => b && b.qtyBase > 0.01));
  const clean = [];
  sorted.forEach(b => {
    const same = clean.find(x => x.expiry === b.expiry);
    if (same) same.qtyBase = wxR2(same.qtyBase + b.qtyBase);
    else clean.push({ id: b.id, expiry: b.expiry, qtyBase: wxR2(b.qtyBase) });
  });
  const stock = wxR2(p.stockBase || 0);
  if (!clean.length) { p.batches = []; return true; }
  const total = wxR2(clean.reduce((s, b) => s + b.qtyBase, 0));
  if (Math.abs(total - stock) > 0.05) return false;
  if (clean.length === 1) { p.batches = []; p.expiry = clean[0].expiry; return true; }
  clean[clean.length - 1].qtyBase = wxR2(clean[clean.length - 1].qtyBase + (stock - total));
  p.batches = clean.map(b => ({ id: b.id === '*' ? uid() : b.id, expiry: b.expiry, qtyBase: b.qtyBase }));
  p.expiry = p.batches[0].expiry || p.expiry || '';
  return true;
}

function wxPlanSplit(p, targetId, expiry, qtyBase) {
  const list = wxReadBatches(p);
  if (!list.length) return null;
  const tgt = targetId ? list.find(b => b.id === targetId) : null;
  if (targetId && !tgt) return null;
  const scope = wxR2(tgt ? tgt.qtyBase : list.reduce((s, b) => s + b.qtyBase, 0));
  const q = wxR2(qtyBase);
  if (!(scope > 0) || !(q > 0) || q > wxR2(scope + 0.01)) return null;
  if (q >= wxR2(scope - 0.01)) {
    if (tgt) { tgt.expiry = expiry; return list; }
    return [{ id: '*', expiry, qtyBase: scope }];
  }
  if (tgt) tgt.qtyBase = wxR2(tgt.qtyBase - q);
  else {
    let cut = q;
    for (const b of list) { const c = Math.min(b.qtyBase, cut); b.qtyBase = wxR2(b.qtyBase - c); cut = wxR2(cut - c); if (cut <= 0.01) break; }
  }
  return wxSortBatches(list.filter(b => b.qtyBase > 0.01).concat([{ id: '*', expiry, qtyBase: q }]));
}

function wxDeductBatches(p, qtyBase, batchId) {
  if (!(p.batches || []).some(wxBatchOk)) return;
  const list = wxSettle(p, wxR2(Math.max(0, (p.stockBase || 0) + wxR2(qtyBase))));
  let left = wxR2(qtyBase);
  if (batchId && batchId !== '*') {
    const b = list.find(x => x.id === batchId);
    if (b) { const c = Math.min(b.qtyBase, left); b.qtyBase = wxR2(b.qtyBase - c); left = wxR2(left - c); }
  }
  for (const x of list) { if (left <= 0.01) break; const c = Math.min(x.qtyBase, left); x.qtyBase = wxR2(x.qtyBase - c); left = wxR2(left - c); }
  wxApplyBatches(p, list);
}

function wxRestoreBatch(p, line) {
  const q = wxR2(line.qtyBase || 0);
  if (!(q > 0.01) || !(p.batches || []).some(wxBatchOk)) return;
  const list = wxReadBatches(p);
  const b = line.batchId && line.batchId !== '*' ? list.find(x => x.id === line.batchId) : null;
  if (b) b.qtyBase = wxR2(b.qtyBase + q);
  else list.push({ id: line.batchId && line.batchId !== '*' ? line.batchId : uid(), expiry: line.expiry || p.expiry || '', qtyBase: q });
  wxApplyBatches(p, wxSortBatches(list));
}

/* نافذة الدفعات: تعديل الإكسباير وتقسيم العدد */
function wxBatchModal(tab, prod, onClose = null) {
  const d = { targetId: '', unitIdx: null, qtyBase: null, expiry: '', init: false };
  const body = h('div', { class: 'wx-batch' });
  const redraw = () => {
    const p = findProd(prod.id);
    body.innerHTML = '';
    if (!p) { body.append(h('div', { class: 'empty-note' }, 'الصنف لم يعد موجوداً')); return; }
    if (!d.init) { d.init = true; d.unitIdx = p.units.length - 1; d.expiry = p.expiry || wxDefaultExpiry(); }
    d.unitIdx = Math.max(0, Math.min(p.units.length - 1, d.unitIdx));
    const list = wxReadBatches(p);
    if (d.targetId && !list.some(b => b.id === d.targetId)) { d.targetId = ''; d.qtyBase = null; }
    const tgt = d.targetId ? list.find(b => b.id === d.targetId) : null;
    const scope = wxR2(tgt ? tgt.qtyBase : list.reduce((s, b) => s + b.qtyBase, 0));
    const fac = unitFactor(p, d.unitIdx);
    const qtyBase = d.qtyBase == null ? scope : wxR2(d.qtyBase);
    const split = qtyBase < wxR2(scope - 0.01);
    const bad = !(scope > 0) || !(qtyBase > 0) || qtyBase > wxR2(scope + 0.01) || !/^\d{4}-\d{2}$/.test(d.expiry || '');

    body.append(h('div', { class: 'wx-batch-head' },
      h('div', { class: 'wx-batch-name' }, h('b', {}, p.brandName), coTag(p),
        h('small', {}, `${p.scientificName || ''} ${p.form || ''} ${p.dose || ''}`.trim())),
      h('div', { class: 'wx-batch-meta' },
        h('span', { class: 'badge ' + (scope > 0 ? 'g' : 'r') }, `الرصيد ${fmt(p.stockBase || 0)} ${smallUnitName(p)}`),
        h('span', { class: 'badge n' }, list.length > 1 ? `${list.length} دفعات` : 'دفعة واحدة'),
        wxExpBadge(p))));

    const stored = (p.batches || []).filter(wxBatchOk);
    const drift = stored.length ? wxR2(stored.reduce((s, b) => s + (b.qtyBase || 0), 0) - (p.stockBase || 0)) : 0;
    if (Math.abs(drift) > 0.01) body.append(h('div', { class: 'wx-warnline' },
      `مجموع الدفعات المحفوظة يختلف عن رصيد المخزون بمقدار ${fmt(Math.abs(drift))} ${smallUnitName(p)} — الأرقام أدناه مضبوطة على الرصيد الحالي.`));

    const expInp = h('input', { type: 'month', value: d.expiry });
    expInp.addEventListener('change', () => { d.expiry = expInp.value; redraw(); });
    const unitSel = h('select', {}, p.units.map((u, ui) => h('option', { value: ui, selected: ui === d.unitIdx }, u.name)));
    unitSel.addEventListener('change', () => { d.unitIdx = +unitSel.value; redraw(); });
    const qtyInp = h('input', { type: 'number', value: fac > 0 ? wxR2(qtyBase / fac) : qtyBase, min: 0.01, step: 'any' });
    qtyInp.addEventListener('input', () => { const v = num(qtyInp.value); d.qtyBase = v > 0 ? wxR2(v * fac) : null; syncBtn(); });
    const applyBtn = h('button', { class: 'btn g', disabled: bad }, h('span', { html: icon('edit') }),
      split ? 'قسّم العدد إلى دفعة جديدة' : 'عدّل الإكسباير لكل العدد');
    function syncBtn() {
      const s2 = wxR2(scope), q2 = d.qtyBase == null ? s2 : wxR2(d.qtyBase);
      applyBtn.textContent = '';
      applyBtn.append(h('span', { html: icon('edit') }), q2 < wxR2(s2 - 0.01) ? 'قسّم العدد إلى دفعة جديدة' : 'عدّل الإكسباير لكل العدد');
      applyBtn.disabled = !(s2 > 0) || !(q2 > 0) || q2 > wxR2(s2 + 0.01) || !/^\d{4}-\d{2}$/.test(d.expiry || '');
    }
    body.append(h('div', { class: 'wx-batch-form' },
      h('div', { class: 'f-field' }, h('label', {}, 'الإكسباير الحقيقي'), expInp),
      h('div', { class: 'f-field' }, h('label', {}, 'الوحدة'), unitSel),
      h('div', { class: 'f-field' }, h('label', {}, tgt ? `العدد من دفعة ${tgt.expiry || '—'}` : 'العدد'),
        h('div', { class: 'wx-qty' }, qtyInp,
          wxAct('كل العدد', 'n', () => { d.qtyBase = null; redraw(); }, 'أدخل كل العدد فلا ينقسم إلى دفعتين')))));
    body.append(h('div', { class: 'wx-batch-act' },
      h('div', { class: 'wx-batch-tgt' }, tgt ? `التعديل على دفعة ${tgt.expiry || '—'} (${fmt(tgt.qtyBase)} ${smallUnitName(p)})` : `التعديل على كامل الرصيد (${fmt(scope)} ${smallUnitName(p)})`),
      applyBtn,
      tgt ? wxAct('إلغاء التحديد', 'n', () => { d.targetId = ''; d.qtyBase = null; redraw(); }) : null));

    applyBtn.addEventListener('click', async () => {
      const qb = d.qtyBase == null ? scope : wxR2(d.qtyBase);
      const plan = wxPlanSplit(p, d.targetId, d.expiry, qb);
      if (!plan) return toast('العدد غير مطابق للدفعة المحددة', 'r');
      if (!wxApplyBatches(p, plan)) return toast('مجموع الدفعات لا يطابق رصيد المخزون — أعد فتح النافذة', 'r');
      await save('products', p);
      d.targetId = ''; d.qtyBase = null;
      toast(`تم ضبط الدفعات — أقرب إكسباير ${p.expiry || '—'}`, 'g');
      redraw(); wxRedraw(tab);
    });

    const tbody = h('tbody');
    list.forEach((b, i) => {
      const left = wxLeft({ expiry: b.expiry });
      let out = b.qtyBase;
      const outInp = h('input', { type: 'number', value: wxR2(b.qtyBase), min: 0.01, step: 'any' });
      outInp.addEventListener('input', () => { const v = num(outInp.value); out = v > 0 ? wxR2(v) : 0; });
      tbody.append(h('tr', { class: 'wx-batch-row' + (d.targetId === b.id ? ' on' : '') },
        h('td', { class: 'td-seq' }, i + 1),
        h('td', {}, h('span', { class: 'badge ' + wxExpCls(b.expiry) }, b.expiry || 'بلا صلاحية')),
        h('td', {}, h('span', { class: 'badge ' + left.cls }, left.t)),
        h('td', { class: 'td-num' }, `${fmt(b.qtyBase)} ${smallUnitName(p)}`),
        h('td', {}, h('div', { class: 'wx-qty' }, outInp,
          wxAct('تخريج', 'r', async () => {
            if (!(out > 0.01)) return toast('أدخل عدداً صحيحاً', 'r');
            const doc = await wxCommit('expiry', [{ productId: p.id, unitIdx: p.units.length - 1, qty: out, batchId: b.id }], { note: `دفعة ${b.expiry || '—'}` });
            if (doc) {
              d.targetId = ''; d.qtyBase = null;
              const current = findProd(p.id);
              redraw(); wxRedraw(tab);
              if (!current || wxR2(current.stockBase || 0) <= 0.01) modal.close();
            }
          }, 'تخريج هذا العدد من هذه الدفعة فقط'))),
        h('td', {}, h('div', { class: 'wx-row-act' },
          wxAct('تعديل', 'n', () => { d.targetId = b.id; d.qtyBase = null; if (b.expiry) d.expiry = b.expiry; redraw(); }, 'حدّد هذه الدفعة ثم عدّل إكسبايرها أو قسّم عددها')))));
    });
    body.append(h('div', { class: 'wx-panel' },
      h('div', { class: 'wx-panel-head' }, h('span', { html: icon('clock') }), h('b', {}, `الدفعات الحالية (${list.length})`)),
      list.length ? h('div', { class: 'tbl-scroll wx-tbl' }, h('table', { class: 'tbl' },
        h('thead', {}, h('tr', {},
          h('th', {}, 'ت'), h('th', {}, 'الإكسباير'), h('th', {}, 'المتبقي'), h('th', {}, 'العدد'),
          h('th', {}, 'تخريج'), h('th', {}, 'تعديل'))), tbody))
        : h('div', { class: 'empty-note' }, 'رصيد الصنف صفر — لا توجد دفعات')));
    body.append(h('p', { class: 'wx-doc-note' }, 'عند التخريج دون تحديد دفعة تكون الأولوية للأقرب إكسباير. إذا زاد العدد المكتوب على المتوفر يُسجَّل العدد كاملاً ويُخصم الموجود فقط.'));
  };
  const modal = openModal({ title: 'تعديل الإكسباير والدفعات', icon: 'edit', wide: true, body, onClose, actions: [{ label: 'إغلاق', cls: 'n', onClick: c => c() }] });
  redraw();
}
