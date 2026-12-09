'use strict';

const MaterialReport = (() => {
  const PREF_ID = 'materialReportPrefs';
  const REPS_ID = 'materialReportReps';
  const PERIODS = {
    today: { label: 'اليوم', short: 'اليوم' },
    yesterday: { label: 'أمس', short: 'أمس' },
    last7: { label: 'آخر 7 أيام', short: '7 أيام' },
    month: { label: 'الشهر الحالي', short: 'الشهر' }
  };
  const SORT_KEYS = ['brandName', 'stock', 'expiry', 'today', 'yesterday', 'last7', 'month', 'returns', 'net', 'avg', 'cover'];
  let cssDone = false;
  let writeChain = Promise.resolve();

  const r2 = v => Math.round((+v || 0) * 100) / 100;
  const pad2 = n => String(n).padStart(2, '0');
  const dateKey = ts => {
    const d = new Date(ts);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  };
  const addDays = (ts, days) => new Date(new Date(ts).getFullYear(), new Date(ts).getMonth(), new Date(ts).getDate() + days).getTime();
  const validDate = value => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
    const [y, m, d] = String(value).split('-').map(Number);
    const check = new Date(y, m - 1, d);
    return check.getFullYear() === y && check.getMonth() === m - 1 && check.getDate() === d;
  };
  const inRange = (day, range) => day >= range.from && day <= range.to;
  const rangeFor = (period, now) => {
    const d = new Date(now), today = dateKey(now);
    if (period === 'yesterday') {
      const day = dateKey(addDays(now, -1));
      return { from: day, to: day, days: 1 };
    }
    if (period === 'last7') return { from: dateKey(addDays(now, -6)), to: today, days: 7 };
    if (period === 'month') return { from: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-01`, to: today, days: d.getDate() };
    return { from: today, to: today, days: 1 };
  };
  const eachDay = (from, to) => {
    const out = [];
    const [y, m, d] = from.split('-').map(Number);
    const end = new Date(...to.split('-').map((v, i) => i === 1 ? Number(v) - 1 : Number(v)));
    for (let ts = new Date(y, m - 1, d).getTime(); ts <= end.getTime(); ts = addDays(ts, 1)) out.push(dateKey(ts));
    return out;
  };
  const unitFactor = (p, idx) => {
    const units = Array.isArray(p && p.units) ? p.units : [];
    let f = 1;
    for (let i = Math.max(0, +idx || 0); i < units.length; i++) f *= Math.max(1, +units[i].perNext || 1);
    return f || 1;
  };
  const smallUnit = p => {
    const units = Array.isArray(p && p.units) ? p.units : [];
    return (units.length && units[units.length - 1].name) || 'قطعة';
  };
  const expiryInfo = (p, now) => {
    const expiry = String(p.expiry || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(expiry)) return { expiry: '', state: 'none', label: '—' };
    const month = dateKey(now).slice(0, 7), soon = dateKey(addDays(now, 90)).slice(0, 7);
    if (expiry <= month) return { expiry, state: 'expired', label: 'منتهي' };
    if (expiry <= soon) return { expiry, state: 'near', label: 'قريب الانتهاء' };
    return { expiry, state: 'ok', label: expiry };
  };
  const normalizePrefs = raw => {
    const p = raw && raw.prefs ? raw.prefs : (raw || {});
    return {
      rep: typeof p.rep === 'string' ? p.rep : '',
      selected: Array.isArray(p.selected) ? [...new Set(p.selected.filter(x => typeof x === 'string' && x))] : null,
      period: Object.hasOwn(PERIODS, p.period) ? p.period : 'today',
      double: p.double === true,
      sortKey: SORT_KEYS.includes(p.sortKey) ? p.sortKey : 'today',
      sortDir: p.sortDir === 1 ? 1 : -1
    };
  };
  const normalizeReps = raw => {
    const list = raw && Array.isArray(raw.reps) ? raw.reps : [];
    return list.filter(r => r && typeof r.id === 'string' && r.id && typeof r.name === 'string' && r.name.trim())
      .map(r => ({ id: r.id, name: r.name.trim(), productIds: [...new Set((Array.isArray(r.productIds) ? r.productIds : []).filter(x => typeof x === 'string' && x))], updatedAt: +r.updatedAt || 0 }));
  };
  const prefSnapshot = st => JSON.parse(JSON.stringify(st.prefs));
  const persist = st => {
    if (!st || !st.prefs) return Promise.resolve();
    const snap = prefSnapshot(st);
    writeChain = writeChain.catch(() => {}).then(() => ActionHistory.silentCall(() => DB.put('meta', { id: PREF_ID, version: 1, prefs: snap }))).catch(e => console.warn('materialReportPrefs:', e));
    return writeChain;
  };
  const persistReps = reps => {
    writeChain = writeChain.catch(() => {}).then(() => DB.put('meta', { id: REPS_ID, version: 1, reps: JSON.parse(JSON.stringify(reps)) }));
    return writeChain;
  };
  const flush = st => {
    if (!st) return;
    clearTimeout(st.prefTimer);
    st.prefTimer = null;
    persist(st);
  };
  const setPref = (st, key, value) => {
    st.prefs[key] = value;
    clearTimeout(st.prefTimer);
    st.prefTimer = setTimeout(() => { st.prefTimer = null; persist(st); }, 250);
  };

  function css() {
    if (cssDone || document.getElementById('mr-css')) return;
    cssDone = true;
    const style = document.createElement('style');
    style.id = 'mr-css';
    style.textContent = `
.mr-page{position:relative;gap:11px;padding:14px}
.mr-head{gap:9px}
.mr-title{border:0;background:transparent;color:inherit;font:inherit;font-weight:900;font-size:21px;display:inline-flex;align-items:center;gap:10px;padding:0;cursor:default;user-select:none}
.mr-title svg{width:25px;height:25px;color:var(--green)}
.mr-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.mr-secret{background:var(--bg);border:1px solid var(--line);border-radius:14px;padding:10px 13px;display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.mr-secret[hidden]{display:none}
.mr-switch{display:inline-flex;align-items:center;gap:9px;cursor:pointer;font-size:12.5px;font-weight:900}
.mr-switch input{width:18px;height:18px;accent-color:var(--green);cursor:pointer}
.mr-secret small{color:var(--muted);font-weight:700;font-size:11px}
.mr-filters{align-items:flex-end;gap:9px;padding:10px 12px}
.mr-field{display:flex;flex-direction:column;gap:5px;min-width:0}
.mr-field>label{font-size:11px;color:var(--muted);font-weight:800}
.mr-field select,.mr-field input[type=text],.mr-field input[type=search]{border:1.5px solid var(--line);border-radius:10px;padding:7px 10px;font-weight:800;font-size:12.5px;background:var(--white);color:var(--ink-2);outline:none;min-width:0}
.mr-field select:focus,.mr-field input:focus{border-color:var(--green)}
.mr-search{width:min(320px,100%)}
.mr-rep-switch{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.mr-rep-switch select{max-width:220px}
.mr-periods{display:flex;gap:5px;flex-wrap:wrap}
.mr-period-btn{border:1px solid var(--line);background:var(--white);color:var(--muted);border-radius:9px;padding:7px 11px;font:inherit;font-size:12px;font-weight:900;cursor:pointer}
.mr-period-btn.active{background:var(--green-ghost);border-color:var(--green);color:var(--green)}
.mr-product-btn{max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mr-chips{display:flex;gap:5px;flex-wrap:wrap;min-width:0}
.mr-chip{display:inline-flex;align-items:center;gap:5px;max-width:170px;background:var(--bg);border:1px solid var(--line);border-radius:99px;padding:4px 8px;font-size:10.5px;font-weight:800}
.mr-chip span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mr-chip button{border:0;background:transparent;color:var(--red);padding:0;font-size:14px;line-height:1;cursor:pointer}
.mr-picker{background:var(--white);border:1px solid var(--line);border-radius:16px;box-shadow:var(--shadow-sm);padding:12px;display:flex;flex-direction:column;gap:9px;flex:none}
.mr-picker[hidden]{display:none}
.mr-picker-tools{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
.mr-picker-tools input{flex:1;min-width:180px}
.mr-picker-list{max-height:310px;overflow:auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:6px;padding:2px}
.mr-pick{display:flex;align-items:flex-start;gap:8px;border:1px solid var(--line);border-radius:10px;padding:8px 9px;cursor:pointer;background:var(--bg);min-width:0}
.mr-pick:hover{border-color:var(--green-soft);background:var(--green-ghost)}
.mr-pick input{margin-top:3px;accent-color:var(--green);flex:none}
.mr-pick b{display:block;font-size:11.5px;line-height:1.5}
.mr-pick small{display:block;color:var(--muted);font-size:10px;line-height:1.5}
.mr-rep-editor{display:flex;flex-direction:column;gap:10px}
.mr-rep-editor input[type=text],.mr-rep-editor input[type=search]{border:1.5px solid var(--line);border-radius:10px;padding:9px 11px;font:inherit;font-weight:800;background:var(--white);color:var(--ink-2);outline:none;min-width:0}
.mr-rep-editor input:focus{border-color:var(--green)}
.mr-rep-tools{display:flex;gap:7px;flex-wrap:wrap;align-items:center}
.mr-rep-tools input{flex:1;min-width:190px}
.mr-rep-count{font-size:12px;font-weight:900;color:var(--green)}
.mr-rep-list{max-height:360px;overflow:auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(235px,1fr));gap:6px;padding:2px}
.mr-rep-error{background:var(--red-ghost);border:1px solid var(--red-soft);color:var(--red);border-radius:10px;padding:8px 10px;font-size:12px;font-weight:800}
.mr-rep-error[hidden]{display:none}
.mr-more{width:100%;justify-content:center;margin:8px}
.mr-summary{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px;flex:none}
.mr-card{background:var(--white);border:1px solid var(--line);border-radius:14px;padding:9px 12px;box-shadow:var(--shadow-sm);min-width:0}
.mr-card label{display:block;color:var(--muted);font-size:10.5px;font-weight:800;margin-bottom:2px}
.mr-card b{font-size:18px;font-weight:900;font-variant-numeric:tabular-nums;display:block;line-height:1.45}
.mr-card small{color:var(--muted);font-size:10px;font-weight:700}
.mr-card.g b{color:var(--green)}.mr-card.b b{color:var(--blue)}.mr-card.r b{color:var(--red)}.mr-card.a b{color:#b45309}
.mr-note{display:flex;align-items:center;gap:7px;flex-wrap:wrap;color:var(--muted);font-size:10.5px;font-weight:700;padding:0 3px}
.mr-warn{background:#fff7e6;border:1px solid #f3d19c;color:#8a5300;border-radius:10px;padding:7px 10px;font-size:11px;font-weight:800}
.mr-table-wrap{flex:1;min-height:0;overflow:auto;border-radius:14px}
.mr-table{border-collapse:separate;border-spacing:0;width:100%;min-width:1180px;font-size:11.5px}
.mr-table th,.mr-table td{border-bottom:1px solid var(--line);padding:8px 9px;text-align:right;vertical-align:middle;background:var(--white)}
.mr-table thead th{position:sticky;top:0;z-index:2;background:var(--bg);color:var(--muted);font-size:10.5px;font-weight:900;white-space:nowrap}
.mr-table .mr-stick{position:sticky;right:0;z-index:1;min-width:210px;max-width:260px;box-shadow:-5px 0 12px rgba(15,23,42,.04)}
.mr-table thead .mr-stick{z-index:3}
.mr-table tbody tr:hover td{background:var(--green-ghost)}
.mr-table tbody tr.mr-open td{background:var(--green-ghost)}
.mr-name{font-weight:900;line-height:1.5;display:block}
.mr-sub{display:block;color:var(--muted);font-size:9.5px;line-height:1.5;margin-top:2px}
.mr-sort{border:0;background:transparent;color:inherit;font:inherit;font-weight:900;cursor:pointer;padding:0;white-space:nowrap}
.mr-qty{font-weight:900;font-size:12.5px;font-variant-numeric:tabular-nums;white-space:nowrap;direction:ltr;text-align:right}
.mr-count{display:block;color:var(--muted);font-size:9.5px;margin-top:2px;white-space:nowrap}
.mr-neg{color:var(--red)}
.mr-page.has-detail .page-body{overflow:auto}
.mr-page.has-detail .mr-table-wrap{flex:0 0 220px;min-height:220px}
.mr-detail{border-top:2px solid var(--green-soft);background:var(--bg);padding:13px;display:flex;flex-direction:column;gap:11px;flex:none}
.mr-detail-head{display:flex;align-items:center;gap:9px;flex-wrap:wrap}
.mr-detail-head b{font-size:14px}
.mr-info-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:7px}
.mr-info{background:var(--white);border:1px solid var(--line);border-radius:10px;padding:7px 9px}
.mr-info label{display:block;color:var(--muted);font-size:9.5px;font-weight:800}
.mr-info b{font-size:12.5px;font-weight:900}
.mr-mini-scroll{overflow:auto;background:var(--white);border:1px solid var(--line);border-radius:11px}
.mr-mini{width:100%;border-collapse:collapse;font-size:10.5px;white-space:nowrap}
.mr-mini th,.mr-mini td{padding:6px 8px;border-bottom:1px solid var(--line);text-align:right}
.mr-mini th{background:var(--bg);color:var(--muted);position:sticky;top:0}
.mr-loading{flex:1;display:grid;place-items:center;color:var(--muted);font-weight:800}
.mr-print{display:none}
@page mr-report{size:A4 landscape;margin:9mm}
@media print{
  body *{visibility:hidden}
  .mr-print,.mr-print *{visibility:visible}
  #content,#content .tab-pane,#content .mr-page{height:auto;overflow:visible;padding:0}
  .mr-print{display:block;position:fixed;inset:0;width:100%;height:auto;overflow:visible;background:#fff;color:#000;padding:0;page:mr-report;font-family:'Cairo',sans-serif}
  .mr-print-head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #000;padding-bottom:7px;margin-bottom:8px}
  .mr-print-head h1{font-size:17px;margin:0 0 3px}
  .mr-print-head p{font-size:9px;margin:2px 0}
  .mr-print-badge{border:1px solid #000;padding:4px 8px;font-size:10px;font-weight:900}
  .mr-print-table{width:100%;border-collapse:collapse;font-size:8px;direction:rtl}
  .mr-print-table th,.mr-print-table td{border:1px solid #777;padding:4px;text-align:right;white-space:nowrap}
  .mr-print-table th{background:#eee}
  .mr-print-table tr{break-inside:avoid}
  .mr-print-foot{font-size:8px;margin-top:7px;display:flex;justify-content:space-between}
}
@media (max-width:900px){
  .mr-page{padding:10px}
  .mr-title{font-size:18px}
  .mr-filters{align-items:stretch}
  .mr-field{flex:1;min-width:150px}
  .mr-summary{grid-template-columns:repeat(2,minmax(0,1fr))}
}
`;
    document.head.append(style);
  }

  function compute(products, sales, prefsInput, now = Date.now(), settings = {}) {
    const prefs = normalizePrefs(prefsInput);
    const ranges = Object.fromEntries(Object.keys(PERIODS).map(k => [k, rangeFor(k, now)]));
    const today = dateKey(now);
    const lowStock = Math.max(0, +settings.lowStock ?? 10);
    const live = (Array.isArray(products) ? products : []).filter(p => p && !p.deleted);
    const liveMap = new Map(live.map(p => [p.id, p]));
    const wanted = prefs.selected === null ? null : new Set(prefs.selected);
    const rows = [], rowMap = new Map();
    const emptyPeriod = () => ({ gross: 0, returned: 0, saleIds: new Set() });
    for (const p of live) {
      if (wanted && !wanted.has(p.id)) continue;
      const exp = expiryInfo(p, now);
      const factor = unitFactor(p, 0);
      const costBase = (+p.purchasePriceTop || 0) / factor;
      const row = {
        product: p, id: p.id, name: p.brandName || p.scientificName || p.id,
        unit: smallUnit(p), stock: +p.stockBase || 0, costBase, saleBase: +p.salePriceBase || 0,
        stockValue: (+p.stockBase || 0) * costBase, saleValue: (+p.stockBase || 0) * (+p.salePriceBase || 0),
        expiry: exp.expiry, expiryState: exp.state, expiryLabel: exp.label,
        low: (+p.stockBase || 0) <= lowStock,
        periods: { today: emptyPeriod(), yesterday: emptyPeriod(), last7: emptyPeriod(), month: emptyPeriod() },
        daily: {}, lastSaleTs: 0
      };
      rows.push(row); rowMap.set(p.id, row);
    }
    const summary = {
      invoiceSets: { today: new Set(), yesterday: new Set(), last7: new Set(), month: new Set() },
      invalidQty: 0, invalidDate: 0, legacyDate: 0, deletedLines: 0, matchedLines: 0
    };
    for (const s of Array.isArray(sales) ? sales : []) {
      if (!s || s.deleted || (s.type !== 'sale' && s.type !== 'return')) continue;
      let day = validDate(s.date) ? s.date : '';
      if (!day && Number.isFinite(+s.ts)) { day = dateKey(+s.ts); summary.legacyDate++; }
      if (!validDate(day)) { summary.invalidDate++; continue; }
      if (day > today) continue;
      const activePeriods = Object.keys(ranges).filter(k => inRange(day, ranges[k]));
      for (const it of Array.isArray(s.items) ? s.items : []) {
        if (!it || !it.productId) continue;
        const row = rowMap.get(it.productId);
        if (!row) { if (!wanted && activePeriods.length) summary.deletedLines++; continue; }
        const qty = +it.qtyBase;
        if (!Number.isFinite(qty) || qty < 0) { if (activePeriods.length) summary.invalidQty++; continue; }
        const isSale = s.type === 'sale';
        if (isSale && (+s.ts || 0) > row.lastSaleTs) row.lastSaleTs = +s.ts || 0;
        if (!activePeriods.length) continue;
        summary.matchedLines++;
        for (const key of activePeriods) {
          const cell = row.periods[key];
          if (isSale) { cell.gross += qty; cell.saleIds.add(s.id); summary.invoiceSets[key].add(s.id); }
          else cell.returned += qty;
        }
        if (inRange(day, ranges[prefs.period])) {
          const d = row.daily[day] || (row.daily[day] = { gross: 0, returned: 0, saleIds: new Set() });
          if (isSale) { d.gross += qty; d.saleIds.add(s.id); }
          else d.returned += qty;
        }
      }
    }
    for (const row of rows) {
      for (const key of Object.keys(row.periods)) row.periods[key].count = row.periods[key].saleIds.size;
      for (const d of Object.values(row.daily)) d.count = d.saleIds.size;
      const sel = row.periods[prefs.period];
      row.selected = {
        returns: sel.returned, net: sel.gross - sel.returned, count: sel.count,
        avg: (sel.gross - sel.returned) / ranges[prefs.period].days
      };
      row.selected.cover = row.selected.avg > 0 && row.stock >= 0 ? row.stock / row.selected.avg : null;
    }
    summary.selectedCount = rows.length;
    summary.noSaleToday = rows.filter(r => !r.periods.today.count).length;
    summary.returnsOverSales = rows.filter(r => r.selected.net < 0).length;
    summary.low = rows.filter(r => r.low).length;
    summary.expired = rows.filter(r => r.expiryState === 'expired').length;
    summary.near = rows.filter(r => r.expiryState === 'near').length;
    summary.stockValue = rows.reduce((n, r) => n + r.stockValue, 0);
    summary.saleValue = rows.reduce((n, r) => n + r.saleValue, 0);
    return { rows, summary, ranges, period: prefs.period, prefs, generatedAt: now };
  }

  const disp = (value, prefs) => r2((+value || 0) * (prefs.double ? 2 : 1));
  const qtyText = (value, unit, prefs) => `${fmt(disp(value, prefs))} ${unit}`;
  const sortValue = (row, key) => {
    if (key === 'brandName') return row.name;
    if (key === 'stock') return row.stock;
    if (key === 'expiry') return row.expiry || null;
    if (Object.hasOwn(row.periods, key)) return row.periods[key].gross;
    if (key === 'returns') return row.selected.returns;
    if (key === 'net') return row.selected.net;
    if (key === 'avg') return row.selected.avg;
    if (key === 'cover') return row.selected.cover;
    return null;
  };
  const sortedRows = data => [...data.rows].sort((a, b) => {
    const key = data.prefs.sortKey, dir = data.prefs.sortDir;
    const av = sortValue(a, key), bv = sortValue(b, key);
    if (av == null && bv == null) return a.name.localeCompare(b.name, 'ar');
    if (av == null) return 1;
    if (bv == null) return -1;
    const cmp = typeof av === 'string' ? av.localeCompare(bv, 'ar') : av - bv;
    return cmp * dir || a.name.localeCompare(b.name, 'ar');
  });
  const activeRep = st => (st.reps || []).find(r => r.id === st.prefs.rep) || null;
  const productScopeLabel = (prefs, rep = null) => {
    if (rep) return `${rep.name} • ${prefs.selected.length} صنف`;
    if (prefs.selected === null) return 'كل المواد';
    if (!prefs.selected.length) return 'لا أصناف محددة';
    return `${prefs.selected.length} صنف محدد`;
  };
  const filterData = (data, rows) => {
    const invoiceSets = { today: new Set(), yesterday: new Set(), last7: new Set(), month: new Set() };
    rows.forEach(row => Object.keys(invoiceSets).forEach(key => row.periods[key].saleIds.forEach(id => invoiceSets[key].add(id))));
    const summary = {
      ...data.summary, invoiceSets,
      selectedCount: rows.length,
      noSaleToday: rows.filter(r => !r.periods.today.count).length,
      returnsOverSales: rows.filter(r => r.selected.net < 0).length,
      low: rows.filter(r => r.low).length,
      expired: rows.filter(r => r.expiryState === 'expired').length,
      near: rows.filter(r => r.expiryState === 'near').length,
      stockValue: rows.reduce((n, r) => n + r.stockValue, 0),
      saleValue: rows.reduce((n, r) => n + r.saleValue, 0)
    };
    return { ...data, rows, summary };
  };
  const badge = (text, cls = 'n') => h('span', { class: 'badge ' + cls }, text);
  const card = (label, value, cls = 'n', sub = '') => h('div', { class: 'mr-card ' + cls, dataset: { mrCard: label } },
    h('label', {}, label), h('b', {}, value), sub ? h('small', {}, sub) : null);
  const periodCell = (row, key, prefs) => {
    const p = row.periods[key];
    return h('div', { dataset: { mrPeriod: key } },
      h('b', { class: 'mr-qty', dataset: { mrQty: key } }, qtyText(p.gross, row.unit, prefs)),
      h('small', { class: 'mr-count', dataset: { mrCount: key } }, `${fmt(p.count)} قوائم`));
  };

  function collectDocs(row, prefs, range, now) {
    const map = new Map();
    const today = dateKey(now);
    for (const s of state.sales || []) {
      if (!s || s.deleted || (s.type !== 'sale' && s.type !== 'return')) continue;
      const day = validDate(s.date) ? s.date : (Number.isFinite(+s.ts) ? dateKey(+s.ts) : '');
      if (!validDate(day) || day > today || !inRange(day, range)) continue;
      let qty = 0, valid = false;
      for (const it of Array.isArray(s.items) ? s.items : []) {
        if (it && it.productId === row.id && Number.isFinite(+it.qtyBase) && +it.qtyBase >= 0) { qty += +it.qtyBase; valid = true; }
      }
      if (!valid) continue;
      const old = map.get(s.id);
      if (old) { old.qty += qty; continue; }
      map.set(s.id, {
        id: s.id, type: s.type, ts: +s.ts || 0, day, qty,
        employee: s.employeeName || '—', customer: s.customerName || '—',
        originalId: s.originalId || ''
      });
    }
    return [...map.values()].sort((a, b) => b.ts - a.ts).slice(0, 30).sort((a, b) => a.ts - b.ts);
  }

  function drawDetails(tab, row) {
    const st = tab.state, prefs = st.prefs, data = st.lastData;
    const range = data.ranges[prefs.period], p = row.product;
    const days = eachDay(range.from, range.to);
    const daily = h('tbody');
    for (const day of days) {
      const d = row.daily[day] || { gross: 0, returned: 0, count: 0 };
      daily.append(h('tr', {},
        h('td', { class: 'mono' }, day),
        h('td', {}, qtyText(d.gross, row.unit, prefs)),
        h('td', {}, qtyText(d.returned, row.unit, prefs)),
        h('td', { class: d.gross - d.returned < 0 ? 'mr-neg' : '' }, qtyText(d.gross - d.returned, row.unit, prefs)),
        h('td', {}, `${fmt(d.count)} قوائم`)));
    }
    const docs = collectDocs(row, prefs, range, data.generatedAt);
    const docBody = h('tbody');
    docs.forEach(d => docBody.append(h('tr', {},
      h('td', { class: 'mono' }, d.day),
      h('td', {}, badge(d.type === 'sale' ? 'بيع' : 'استرجاع', d.type === 'sale' ? 'g' : 'r')),
      h('td', {}, d.employee), h('td', {}, d.customer),
      h('td', {}, qtyText(d.qty, row.unit, prefs)),
      h('td', { class: 'mono' }, d.originalId || '—'))));
    const info = (label, value) => h('div', { class: 'mr-info' }, h('label', {}, label), h('b', {}, value));
    return h('section', { class: 'mr-detail', dataset: { mrDetail: row.id } },
      h('div', { class: 'mr-detail-head' },
        h('b', {}, `تفاصيل ${row.name}`), badge(PERIODS[prefs.period].label, 'b'),
        prefs.double ? badge('عرض مضاعف ×2', 'amber') : null,
        h('span', { class: 'spacer' }),
        h('button', { class: 'mini-btn blue', onclick: () => toggleDetail(tab, row.id) }, 'إغلاق التفاصيل')),
      h('div', { class: 'mr-info-grid' },
        info('المخزن الحالي', `${fmt(row.stock)} ${row.unit}`),
        info('تكلفة الوحدة', `${fmt(row.costBase)} ${cur()}`),
        info('سعر البيع', `${fmt(row.saleBase)} ${cur()}`),
        info('قيمة المخزن بالتكلفة', `${fmt(row.stockValue)} ${cur()}`),
        info('آخر صرف', row.lastSaleTs ? `${dateKey(row.lastSaleTs)} ${timeStr(row.lastSaleTs)}` : '—'),
        info('الشركة', p.company || '—')),
      h('div', { class: 'mr-mini-scroll' }, h('table', { class: 'mr-mini' },
        h('thead', {}, h('tr', {}, ['التاريخ', 'الصرف الإجمالي', 'المرتجعات', 'الصافي', 'عدد القوائم'].map(x => h('th', {}, x)))), daily)),
      h('div', { class: 'mr-detail-head' }, h('b', {}, 'آخر القوائم والمرتجعات'), h('small', { style: { color: 'var(--muted)' } }, 'حتى 30 قائمة — الكميات اليومية أعلاه تشمل الكل')),
      docs.length
        ? h('div', { class: 'mr-mini-scroll' }, h('table', { class: 'mr-mini' },
          h('thead', {}, h('tr', {}, ['التاريخ', 'النوع', 'الموظف', 'الزبون', 'الكمية', 'القائمة الأصلية'].map(x => h('th', {}, x)))), docBody))
        : h('div', { class: 'empty-note' }, 'لا قوائم ضمن الفترة المحددة'));
  }

  function openRepModal(tab, rep = null) {
    const st = tab.state;
    const all = (state.products || []).filter(p => !p.deleted);
    const live = new Set(all.map(p => p.id));
    const chosen = new Set((rep ? rep.productIds : []).filter(id => live.has(id)));
    const name = h('input', { type: 'text', dataset: { mrRepName: '1' }, value: rep ? rep.name : '', placeholder: 'مثال: مندوب منطقة الكرادة', autocomplete: 'off' });
    const search = h('input', { type: 'search', dataset: { mrRepSearch: '1' }, placeholder: 'ابحث بالاسم أو الباركود…', autocomplete: 'off' });
    const list = h('div', { class: 'mr-rep-list' });
    const count = h('div', { class: 'mr-rep-count' }, `${chosen.size} مواد محددة`);
    const error = h('div', { class: 'mr-rep-error', hidden: true }, '');
    let limit = 150, saving = false;
    const filtered = () => {
      const q = search.value.trim();
      return q ? all.filter(p => prodMatches(p, q)) : all;
    };
    const showError = msg => { error.textContent = msg; error.hidden = false; };
    const renderList = () => {
      const items = filtered();
      list.innerHTML = '';
      items.slice(0, limit).forEach(p => {
        const cb = h('input', { type: 'checkbox', checked: chosen.has(p.id), dataset: { mrRepPick: p.id } });
        cb.addEventListener('change', () => {
          if (cb.checked) chosen.add(p.id); else chosen.delete(p.id);
          count.textContent = `${chosen.size} مواد محددة`;
          error.hidden = true;
        });
        list.append(h('label', { class: 'mr-pick' }, cb,
          h('span', {}, h('b', {}, p.brandName), h('small', {}, `${p.scientificName || ''} ${p.dose || ''} ${p.form || ''}`.trim()))));
      });
      if (!items.length) list.append(h('div', { class: 'empty-note' }, 'لا نتائج للبحث'));
      if (items.length > limit) list.append(h('button', { class: 'mini-btn blue', onclick: () => { limit += 150; renderList(); } }, `عرض ${Math.min(150, items.length - limit)} أخرى`));
    };
    search.addEventListener('input', () => { limit = 150; });
    bindProductSearch(search, renderList);
    const body = h('div', { class: 'mr-rep-editor' },
      h('div', { class: 'mr-field' }, h('label', {}, 'اسم المندوب'), name),
      h('div', { class: 'mr-rep-tools' }, search,
        h('button', { class: 'mini-btn blue', onclick: () => { all.forEach(p => chosen.add(p.id)); count.textContent = `${chosen.size} مواد محددة`; renderList(); } }, 'كل المواد'),
        h('button', { class: 'mini-btn blue', onclick: () => { filtered().forEach(p => chosen.add(p.id)); count.textContent = `${chosen.size} مواد محددة`; renderList(); } }, 'تحديد الظاهر'),
        h('button', { class: 'mini-btn blue', onclick: () => { chosen.clear(); count.textContent = '0 مواد محددة'; renderList(); } }, 'مسح التحديد')),
      count, error, list);
    const saveRep = async close => ActionHistory.perform(rep ? 'تعديل مندوب' : 'إضافة مندوب', tab, () => saveRepRaw(close));
    const saveRepRaw = async close => {
      if (saving) return;
      const label = name.value.trim();
      if (!label) { showError('اكتب اسم المندوب أولاً.'); name.focus(); return; }
      if (!chosen.size) { showError('اختر مادة واحدة على الأقل للمندوب.'); return; }
      if ((st.reps || []).some(r => r.id !== (rep && rep.id) && r.name.toLocaleLowerCase('ar') === label.toLocaleLowerCase('ar'))) {
        showError('يوجد مندوب آخر بهذا الاسم.'); name.focus(); return;
      }
      const nextRep = { id: rep ? rep.id : uid(), name: label, productIds: [...chosen], updatedAt: Date.now() };
      const next = rep ? (st.reps || []).map(r => r.id === rep.id ? nextRep : r) : [...(st.reps || []), nextRep];
      saving = true;
      try {
        await persistReps(next);
        st.reps = next;
        setPref(st, 'rep', nextRep.id);
        st.searchQ = ''; st.detailId = ''; st.pickerOpen = false; st.pickDraft = null; st.rowLimit = 100;
        close(); draw(tab); toast(`تم حفظ مندوب «${label}»`, 'g');
      } catch (e) { showError('تعذر حفظ المندوب محلياً. حاول مرة أخرى.'); }
      finally { saving = false; }
    };
    const deleteRep = async close => ActionHistory.perform('حذف مندوب', tab, () => deleteRepRaw(close));
    const deleteRepRaw = async close => {
      if (!rep) return;
      const yes = await confirmBox(`حذف مندوب «${rep.name}»؟ لن تُحذف مواده من المخزن.`, { danger: true, okLabel: 'حذف' });
      if (!yes) return;
      try {
        const next = (st.reps || []).filter(r => r.id !== rep.id);
        await persistReps(next);
        st.reps = next;
        if (st.prefs.rep === rep.id) { setPref(st, 'rep', ''); setPref(st, 'selected', null); }
        st.searchQ = ''; st.detailId = ''; st.pickerOpen = false; st.pickDraft = null; st.rowLimit = 100;
        close(); draw(tab); toast('تم حذف المندوب', 'b');
      } catch (e) { toast('تعذر حذف المندوب', 'r'); }
    };
    const actions = [{ label: 'إلغاء', cls: 'n', onClick: close => close() }];
    if (rep) actions.push({ label: 'حذف', cls: 'r', onClick: deleteRep });
    actions.push({ label: rep ? 'حفظ التعديلات' : 'حفظ المندوب', cls: 'g', onClick: saveRep });
    openModal({ title: rep ? 'تعديل المندوب' : 'إضافة مندوب', icon: 'user', body, actions, wide: true });
    renderList();
    name.focus();
  }

  function picker(tab) {
    const st = tab.state, prefs = st.prefs;
    const all = state.products.filter(p => !p.deleted);
    let limit = st.pickerLimit || 150;
    const list = h('div', { class: 'mr-picker-list' });
    const count = h('div', { class: 'mr-note' }, '');
    const filtered = () => {
      const q = String(st.pickerQ || '').trim();
      return q ? all.filter(p => prodMatches(p, q)) : all;
    };
    const updateCount = items => {
      const n = st.pickDraft === null ? all.length : st.pickDraft.size;
      count.textContent = `${items.length} صنف ظاهر • ${n} محدد`;
    };
    const renderList = () => {
      const items = filtered();
      list.innerHTML = '';
      items.slice(0, limit).forEach(p => {
        const checked = st.pickDraft === null || st.pickDraft.has(p.id);
        const cb = h('input', { type: 'checkbox', checked, dataset: { mrPick: p.id } });
        cb.addEventListener('change', () => {
          const next = st.pickDraft === null ? new Set(all.map(x => x.id)) : new Set(st.pickDraft);
          if (cb.checked) next.add(p.id); else next.delete(p.id);
          st.pickDraft = next;
          updateCount(items);
        });
        list.append(h('label', { class: 'mr-pick' }, cb,
          h('span', {}, h('b', {}, p.brandName), h('small', {}, `${p.scientificName || ''} ${p.dose || ''} ${p.form || ''}`.trim()))));
      });
      if (!items.length) list.append(h('div', { class: 'empty-note' }, 'لا نتائج للبحث'));
      if (items.length > limit) list.append(h('button', { class: 'mini-btn blue', onclick: () => { limit += 150; st.pickerLimit = limit; renderList(); } }, `عرض ${Math.min(150, items.length - limit)} أخرى`));
      updateCount(items);
    };
    const setDraft = next => { st.pickDraft = next; renderList(); };
    const search = h('input', { type: 'search', placeholder: 'ابحث بالاسم أو العلمي أو الباركود…', value: st.pickerQ || '', autocomplete: 'off' });
    search.addEventListener('input', () => { st.pickerQ = search.value; limit = 150; st.pickerLimit = 150; });
    bindProductSearch(search, renderList);
    const apply = () => {
      setPref(st, 'selected', st.pickDraft === null ? null : [...st.pickDraft]);
      st.pickerOpen = false; st.pickDraft = null; st.searchQ = ''; st.detailId = ''; st.rowLimit = 100;
      draw(tab);
    };
    const cancel = () => {
      st.pickerOpen = false; st.pickDraft = null;
      const section = document.querySelector('.mr-picker');
      if (section) section.hidden = true;
    };
    const section = h('section', { class: 'mr-picker', hidden: !st.pickerOpen },
      h('div', { class: 'mr-picker-tools' }, search,
        h('button', { class: 'mini-btn blue', onclick: () => setDraft(null) }, 'كل المواد'),
        h('button', { class: 'mini-btn blue', onclick: () => {
          const next = st.pickDraft === null ? new Set(all.map(x => x.id)) : new Set(st.pickDraft);
          filtered().forEach(p => next.add(p.id)); setDraft(next);
        } }, 'تحديد الظاهر'),
        h('button', { class: 'mini-btn blue', onclick: () => setDraft(new Set()) }, 'مسح التحديد'),
        h('button', { class: 'mini-btn g', dataset: { mrPickApply: '1' }, onclick: apply }, 'تطبيق التحديد'),
        h('button', { class: 'mini-btn', onclick: cancel }, 'إلغاء')),
      count, list);
    renderList();
    return section;
  }

  function productChips(tab) {
    const st = tab.state, prefs = st.prefs;
    const rep = activeRep(st);
    if (rep) return badge(`${rep.name} • ${rep.productIds.length} مواد`, 'g');
    if (prefs.selected === null) return badge('كل المواد', 'g');
    if (!prefs.selected.length) return badge('لا أصناف محددة', 'r');
    const live = new Map(state.products.filter(p => !p.deleted).map(p => [p.id, p]));
    const ids = prefs.selected.filter(id => live.has(id));
    const chips = ids.slice(0, 6).map(id => h('span', { class: 'mr-chip' }, h('span', {}, live.get(id).brandName),
      h('button', { title: 'إزالة', onclick: () => {
        setPref(st, 'selected', prefs.selected.filter(x => x !== id));
        st.searchQ = ''; st.detailId = ''; st.rowLimit = 100; draw(tab);
      } }, '×')));
    if (ids.length > 6) chips.push(badge(`+${ids.length - 6}`, 'n'));
    return h('div', { class: 'mr-chips' }, chips);
  }

  const csvCell = (v, numeric = false) => {
    if (numeric) return String(Number.isFinite(+v) ? r2(+v) : 0);
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return `"${s.replace(/"/g, '""')}"`;
  };
  function exportCsv(tab) {
    const st = tab.state, data = st.viewData || st.lastData;
    if (!data) return;
    const prefs = data.prefs, rows = sortedRows(data), rep = activeRep(st);
    const lines = [
      ['تقرير مواد', state.settings.pharmacyName || 'صيدلية درب الشفاء'],
      ['الفترة المختارة', PERIODS[prefs.period].label],
      ['المندوب', rep ? rep.name : 'كل المواد'],
      ['نطاق المواد', productScopeLabel(prefs, rep)],
      ['وضع العرض', prefs.double ? 'مضاعف ×2 لأرقام الصرف فقط' : 'طبيعي'],
      ['تاريخ الإنشاء', `${dateKey(data.generatedAt)} ${timeStr(data.generatedAt)}`],
      []
    ];
    lines.push(['الصنف', 'الاسم العلمي', 'الوحدة الصغرى', 'المخزن', 'الإكسباير',
      'اليوم كمية', 'اليوم قوائم', 'أمس كمية', 'أمس قوائم', '7 أيام كمية', '7 أيام قوائم', 'الشهر كمية', 'الشهر قوائم',
      'مرتجعات الفترة', 'صافي الفترة', 'متوسط يومي', 'تغطية بالأيام', 'قيمة المخزن بالتكلفة']);
    rows.forEach(r => lines.push([
      r.name, r.product.scientificName || '', r.unit, r.stock, r.expiry || '—',
      disp(r.periods.today.gross, prefs), r.periods.today.count,
      disp(r.periods.yesterday.gross, prefs), r.periods.yesterday.count,
      disp(r.periods.last7.gross, prefs), r.periods.last7.count,
      disp(r.periods.month.gross, prefs), r.periods.month.count,
      disp(r.selected.returns, prefs), disp(r.selected.net, prefs), disp(r.selected.avg, prefs),
      r.selected.cover == null ? '—' : r2(r.selected.cover), r.stockValue
    ]));
    const blob = new Blob(['\uFEFF' + lines.map(line => line.map((v, i) => csvCell(v, i > 0 && typeof v === 'number')).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: `تقرير-مواد-${dateKey(data.generatedAt)}${prefs.double ? '-x2' : ''}.csv` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast(`تم تصدير ${rows.length} صنف`, 'g');
  }

  function printReport(tab) {
    const st = tab.state, data = st.viewData || st.lastData;
    if (!data) return;
    const prefs = data.prefs, rows = sortedRows(data), rep = activeRep(st);
    const root = st.printRoot;
    root.innerHTML = '';
    root.append(
      h('div', { class: 'mr-print-head' },
        h('div', {}, h('h1', {}, 'تقرير المواد'), h('p', {}, state.settings.pharmacyName || 'صيدلية درب الشفاء'),
          h('p', {}, `الفترة المختارة: ${PERIODS[prefs.period].label} • المندوب: ${rep ? rep.name : 'كل المواد'} • ${productScopeLabel(prefs, rep)}`)),
        prefs.double ? h('div', { class: 'mr-print-badge' }, 'عرض مضاعف ×2') : null),
      h('table', { class: 'mr-print-table' },
        h('thead', {}, h('tr', {}, ['الصنف', 'الوحدة', 'المخزن', 'الإكسباير', 'اليوم', 'أمس', '7 أيام', 'الشهر', 'المرتجعات', 'الصافي', 'متوسط يومي', 'تغطية'].map(x => h('th', {}, x)))),
        h('tbody', {}, rows.map(r => h('tr', {},
          h('td', {}, r.name), h('td', {}, r.unit), h('td', {}, fmt(r.stock)), h('td', {}, r.expiry || '—'),
          h('td', {}, qtyText(r.periods.today.gross, r.unit, prefs)), h('td', {}, qtyText(r.periods.yesterday.gross, r.unit, prefs)),
          h('td', {}, qtyText(r.periods.last7.gross, r.unit, prefs)), h('td', {}, qtyText(r.periods.month.gross, r.unit, prefs)),
          h('td', {}, qtyText(r.selected.returns, r.unit, prefs)), h('td', {}, qtyText(r.selected.net, r.unit, prefs)),
          h('td', {}, qtyText(r.selected.avg, r.unit, prefs)), h('td', {}, r.selected.cover == null ? '—' : fmt(r.selected.cover)))))),
      h('div', { class: 'mr-print-foot' }, h('span', {}, `تاريخ الطباعة: ${dateKey(data.generatedAt)} ${timeStr(data.generatedAt)}`),
        h('span', {}, prefs.double ? 'أرقام الصرف فقط مضاعفة؛ المخزن والأسعار وأعداد القوائم أصلية.' : 'الصرف الإجمالي قبل المرتجعات؛ الصافي للفترة المختارة.')));
    setTimeout(() => window.print(), 60);
  }

  function scheduleRollover(tab) {
    const st = tab.state;
    clearTimeout(st.rollTimer);
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
    st.rollTimer = setTimeout(() => {
      st.rollTimer = null;
      if (!tab.el.isConnected) return;
      if (activeTabId === tab.id) render(tab);
    }, Math.max(1000, next - Date.now()));
  }

  function toggleDetail(tab, id) {
    const st = tab.state;
    const page = tab.el.querySelector('.mr-page');
    const body = page && page.querySelector('.page-body');
    if (!body) return;
    const previous = st.detailId;
    const closing = previous === id;
    st.detailId = closing ? '' : id;
    page.classList.toggle('has-detail', !closing);
    body.querySelector('.mr-detail')?.remove();
    [...new Set([previous, id])].filter(Boolean).forEach(rowId => {
      const rowEl = body.querySelector(`[data-mr-row="${rowId}"]`);
      if (!rowEl) return;
      const open = rowId === st.detailId;
      rowEl.classList.toggle('mr-open', open);
      const btn = rowEl.querySelector('[data-mr-detail-btn]');
      if (btn) btn.textContent = open ? 'إخفاء' : 'عرض';
    });
    if (closing) return;
    const data = st.viewData || st.lastData;
    const row = data && data.rows.find(r => r.id === id);
    if (!row) { st.detailId = ''; page.classList.remove('has-detail'); return; }
    const detail = drawDetails(tab, row);
    body.append(detail);
    detail.scrollIntoView({ block: 'nearest' });
  }

  function draw(tab, options = {}) {
    const st = tab.state, prefs = st.prefs, rep = activeRep(st);
    const effective = { ...prefs, selected: rep ? rep.productIds : prefs.selected };
    const data = options.reuseData && st.lastData
      ? { ...st.lastData, prefs: effective }
      : compute(state.products || [], state.sales || [], effective, Date.now(), state.settings || {});
    data.rep = rep;
    st.lastData = data;
    const allRows = sortedRows(data);
    const query = String(st.searchQ || '').trim();
    const matchedRows = query ? allRows.filter(row => prodMatches(row.product, query)) : allRows;
    const viewData = query ? filterData(data, matchedRows) : data;
    st.viewData = viewData;
    const rows = viewData.rows;
    st.rowLimit = Math.max(100, +st.rowLimit || 100);
    const tableRows = rows.slice(0, st.rowLimit);
    const detailRow = rows.find(r => r.id === st.detailId);
    const page = h('div', { class: 'page mr-page' + (detailRow ? ' has-detail' : '') });
    let clicks = 0, firstClick = 0;
    const title = h('button', { class: 'mr-title', title: 'تقرير المواد', onclick: () => {
      const now = Date.now();
      if (!firstClick || now - firstClick > 2000) { firstClick = now; clicks = 0; }
      clicks++;
      if (clicks >= 5) {
        clicks = 0; firstClick = 0; st.secretOpen = !st.secretOpen; draw(tab);
        toast(st.secretOpen ? 'تم إظهار خيارات العرض المخفية' : 'تم إخفاء خيارات العرض', 'b');
      }
    } }, h('span', { html: icon('report') }), 'تقرير المواد');
    const csvBtn = h('button', { class: 'btn g', onclick: () => exportCsv(tab) }, h('span', { html: icon('download') }), 'CSV');
    const printBtn = h('button', { class: 'btn b', onclick: () => printReport(tab) }, h('span', { html: icon('print') }), 'طباعة');
    page.append(h('div', { class: 'page-head mr-head' }, title, h('span', { class: 'spacer' }),
      prefs.double ? badge('عرض مضاعف ×2', 'amber') : null, h('div', { class: 'mr-actions' }, csvBtn, printBtn)));
    const secret = h('div', { class: 'mr-secret', hidden: !st.secretOpen },
      h('label', { class: 'mr-switch' }, h('input', { type: 'checkbox', checked: prefs.double, dataset: { mrDouble: '1' },
        onchange: e => { setPref(st, 'double', e.target.checked); draw(tab); } }), 'مضاعفة أرقام الصرف ×2'),
      h('small', {}, 'لا يغيّر المخزن أو الأسعار أو أعداد القوائم؛ يظهر التأثير في التقرير والتصدير والطباعة.'));
    page.append(secret);

    const reps = [...(st.reps || [])].sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    const repSel = h('select', { dataset: { mrRep: '1' } },
      h('option', { value: '' }, 'كل المواد'),
      ...reps.map(r => h('option', { value: r.id, selected: prefs.rep === r.id }, r.name)));
    repSel.addEventListener('change', () => {
      setPref(st, 'rep', repSel.value);
      st.searchQ = ''; st.detailId = ''; st.pickerOpen = false; st.pickDraft = null; st.rowLimit = 100;
      draw(tab);
    });
    const repControls = h('div', { class: 'mr-rep-switch' }, repSel,
      h('button', { class: 'mini-btn g', dataset: { mrRepAdd: '1' }, onclick: () => openRepModal(tab) }, '+ إضافة مندوب'),
      rep ? h('button', { class: 'mini-btn blue', dataset: { mrRepEdit: '1' }, onclick: () => openRepModal(tab, rep) }, 'تعديل') : null);
    const search = h('input', { type: 'search', class: 'mr-search', dataset: { mrSearch: '1' }, value: st.searchQ || '', placeholder: 'ابحث بالاسم أو الباركود…', autocomplete: 'off' });
    const runSearch = () => {
      clearTimeout(st.searchTimer);
      st.searchTimer = setTimeout(() => {
        st.searchTimer = null;
        st.searchFocus = document.activeElement === search;
        if (st.searchFocus) st.searchCaret = search.selectionStart;
        draw(tab, { reuseData: true });
      }, 140);
    };
    search.addEventListener('input', () => {
      st.searchQ = search.value; st.searchFocus = true; st.searchCaret = search.selectionStart; st.detailId = ''; st.rowLimit = 100;
      runSearch();
    });
    search.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); clearTimeout(st.searchTimer); draw(tab, { reuseData: true }); }
      if (e.key === 'Escape') { search.value = ''; st.searchQ = ''; st.detailId = ''; st.rowLimit = 100; runSearch(); }
    });
    const prodBtn = rep ? null : h('button', { class: 'btn g mr-product-btn', onclick: () => {
      st.pickerOpen = !st.pickerOpen; st.pickerLimit = 150;
      st.pickDraft = st.pickerOpen ? (prefs.selected === null ? null : new Set(prefs.selected)) : null;
      draw(tab, { reuseData: true });
    } }, h('span', { html: icon('search') }), prefs.selected === null ? 'اختيار المواد: الكل' : `اختيار المواد: ${prefs.selected.length}`);
    const filters = h('div', { class: 'filter-bar mr-filters' },
      h('div', { class: 'mr-field' }, h('label', {}, 'فترة الصافي والتفاصيل'), h('div', { class: 'mr-periods' },
        ...Object.entries(PERIODS).map(([key, p]) => h('button', { class: 'mr-period-btn' + (prefs.period === key ? ' active' : ''), dataset: { mrPeriodBtn: key },
          onclick: () => { setPref(st, 'period', key); st.detailId = ''; draw(tab); } }, p.label)))),
      h('div', { class: 'mr-field' }, h('label', {}, 'المندوب'), repControls),
      h('div', { class: 'mr-field' }, h('label', {}, 'بحث سريع بالاسم أو الباركود'), search),
      prodBtn ? h('div', { class: 'mr-field' }, h('label', {}, 'المواد'), prodBtn) : null,
      productChips(tab));
    page.append(filters);
    if (!rep) page.append(picker(tab));

    const single = viewData.rows.length === 1 ? viewData.rows[0] : null;
    page.append(h('div', { class: 'mr-summary' },
      card('الأصناف المختارة', fmt(viewData.summary.selectedCount), 'b'),
      card('قوائم الصرف اليوم', fmt(viewData.summary.invoiceSets.today.size), 'g'),
      card('أصناف بلا صرف اليوم', fmt(viewData.summary.noSaleToday), 'n'),
      card('قيمة المخزن بالتكلفة', `${fmt(viewData.summary.stockValue)} ${cur()}`, 'b'),
      card('تنبيهات المخزن', fmt(viewData.summary.low + viewData.summary.expired + viewData.summary.near), 'a', `${viewData.summary.expired} منتهي • ${viewData.summary.near} قريب • ${viewData.summary.low} منخفض`),
      single ? card(`صافي ${PERIODS[prefs.period].label}`, qtyText(single.selected.net, single.unit, prefs), single.selected.net < 0 ? 'r' : 'g') : null));
    const quality = [];
    if (data.summary.invalidQty) quality.push(`${data.summary.invalidQty} سطر بكمية غير صالحة`);
    if (data.summary.invalidDate) quality.push(`${data.summary.invalidDate} قائمة بتاريخ غير صالح`);
    if (data.summary.legacyDate) quality.push(`${data.summary.legacyDate} قائمة استُخدم تاريخ وقتها`);
    if (data.summary.deletedLines) quality.push(`${data.summary.deletedLines} سطر لأصناف محذوفة أو غير موجودة`);
    page.append(h('div', { class: 'mr-note' },
      h('span', {}, 'أرقام الفترات صرف إجمالي قبل المرتجعات؛ المرتجعات والصافي للفترة المختارة.'),
      h('span', {}, '«القوائم» تُحسب مرة واحدة لكل قائمة حتى لو تكرر الصنف فيها.'),
      quality.length ? h('span', { class: 'mr-warn' }, `تنبيه بيانات: ${quality.join(' • ')}`) : null));

    const body = h('div', { class: 'page-body' });
    const table = h('table', { class: 'mr-table' });
    const head = h('tr', {},
      h('th', { class: 'mr-stick' }, h('button', { class: 'mr-sort', onclick: () => sortBy(tab, 'brandName') }, 'الصنف', arrow(prefs, 'brandName'))),
      h('th', {}, h('button', { class: 'mr-sort', onclick: () => sortBy(tab, 'stock') }, 'المخزن', arrow(prefs, 'stock'))),
      h('th', {}, h('button', { class: 'mr-sort', onclick: () => sortBy(tab, 'expiry') }, 'الإكسباير', arrow(prefs, 'expiry'))),
      ...Object.entries(PERIODS).map(([key, p]) => h('th', {}, h('button', { class: 'mr-sort', onclick: () => sortBy(tab, key) }, p.short, arrow(prefs, key)))),
      h('th', {}, h('button', { class: 'mr-sort', onclick: () => sortBy(tab, 'returns') }, 'المرتجعات', arrow(prefs, 'returns'))),
      h('th', {}, h('button', { class: 'mr-sort', onclick: () => sortBy(tab, 'net') }, 'الصافي', arrow(prefs, 'net'))),
      h('th', {}, h('button', { class: 'mr-sort', onclick: () => sortBy(tab, 'avg') }, 'متوسط يومي', arrow(prefs, 'avg'))),
      h('th', {}, h('button', { class: 'mr-sort', onclick: () => sortBy(tab, 'cover') }, 'تغطية', arrow(prefs, 'cover'))),
      h('th', {}, 'تفاصيل'));
    const tbody = h('tbody');
    tableRows.forEach(row => {
      const stockCls = row.stock <= 0 ? 'r' : row.low ? 'amber' : 'g';
      const expCls = row.expiryState === 'expired' ? 'r' : row.expiryState === 'near' ? 'amber' : 'n';
      tbody.append(h('tr', { class: st.detailId === row.id ? 'mr-open' : '', dataset: { mrRow: row.id } },
        h('td', { class: 'mr-stick' }, h('b', { class: 'mr-name' }, row.name),
          h('small', { class: 'mr-sub' }, `${row.product.scientificName || ''} ${row.product.dose || ''} ${row.product.form || ''}`.trim())),
        h('td', {}, badge(`${fmt(row.stock)} ${row.unit}`, stockCls)),
        h('td', {}, badge(row.expiryLabel, expCls)),
        ...Object.keys(PERIODS).map(key => h('td', {}, periodCell(row, key, prefs))),
        h('td', { class: row.selected.returns ? 'mr-neg' : '' }, qtyText(row.selected.returns, row.unit, prefs)),
        h('td', { class: row.selected.net < 0 ? 'mr-neg' : '' }, qtyText(row.selected.net, row.unit, prefs)),
        h('td', {}, qtyText(row.selected.avg, row.unit, prefs)),
        h('td', {}, row.selected.cover == null ? '—' : `${fmt(row.selected.cover)} يوم`),
        h('td', {}, h('button', { class: 'mini-btn blue', dataset: { mrDetailBtn: row.id }, onclick: () => toggleDetail(tab, row.id) }, st.detailId === row.id ? 'إخفاء' : 'عرض'))));
    });
    table.append(h('thead', {}, head), tbody);
    const tableWrap = h('div', { class: 'mr-table-wrap' }, table);
    body.append(tableWrap);
    if (rows.length > tableRows.length) body.append(h('button', { class: 'mini-btn blue mr-more', dataset: { mrMore: '1' }, onclick: () => { st.rowLimit += 100; draw(tab, { reuseData: true }); } }, `عرض ${Math.min(100, rows.length - tableRows.length)} أخرى`));
    if (!rows.length) body.append(h('div', { class: 'empty-note' }, prefs.selected && !prefs.selected.length ? 'حدّد صنفاً واحداً أو أكثر لعرض التقرير' : 'لا مواد مطابقة للفلاتر'));
    if (detailRow) body.append(drawDetails(tab, detailRow));
    else st.detailId = '';
    const printRoot = h('div', { class: 'mr-print', dataset: { mrPrint: '1' } });
    st.printRoot = printRoot;
    page.append(body, printRoot);
    tab.el.innerHTML = '';
    tab.el.append(page);
    if (st.searchFocus) {
      const nextSearch = page.querySelector('[data-mr-search]');
      if (nextSearch) {
        nextSearch.focus({ preventScroll: true });
        const caret = Math.min(Number.isFinite(+st.searchCaret) ? +st.searchCaret : nextSearch.value.length, nextSearch.value.length);
        nextSearch.setSelectionRange(caret, caret);
      }
      st.searchFocus = false;
    }
    scheduleRollover(tab);
  }

  const arrow = (prefs, key) => prefs.sortKey === key ? (prefs.sortDir === -1 ? ' ▼' : ' ▲') : '';
  function sortBy(tab, key) {
    const st = tab.state;
    if (st.prefs.sortKey === key) st.prefs.sortDir *= -1;
    else { st.prefs.sortKey = key; st.prefs.sortDir = key === 'brandName' ? 1 : -1; }
    persist(st); draw(tab);
  }

  async function render(tab, options = {}) {
    css();
    const st = tab.state;
    const focusedSearch = tab.el.querySelector('[data-mr-search]');
    if (focusedSearch && document.activeElement === focusedSearch) {
      st.searchQ = focusedSearch.value;
      st.searchFocus = true;
      st.searchCaret = focusedSearch.selectionStart;
    }
    clearTimeout(st.prefTimer);
    clearTimeout(st.rollTimer);
    clearTimeout(st.searchTimer);
    st.searchTimer = null;
    if (!options.preservePicker) {
      st.pickerOpen = false;
      st.pickDraft = null;
    }
    st.searchQ = st.searchQ || '';
    st.detailId = st.detailId || '';
    st.rowLimit = Math.max(100, +st.rowLimit || 100);
    const token = (st.loadToken || 0) + 1;
    st.loadToken = token;
    if (!st.loaded) {
      tab.el.innerHTML = '';
      tab.el.append(h('div', { class: 'page mr-loading' }, 'جارٍ تحضير تقرير المواد…'));
      let rec = null;
      try { rec = await DB.get('meta', PREF_ID); } catch (e) { console.warn('materialReportPrefs load:', e); }
      if (token !== st.loadToken || !tab.el.isConnected) return;
      st.prefs = normalizePrefs(rec);
      if (Array.isArray(st.prefs.selected)) {
        const live = new Set((state.products || []).filter(p => !p.deleted).map(p => p.id));
        st.prefs.selected = st.prefs.selected.filter(id => live.has(id));
      }
      st.loaded = true;
    }
    if (!st.repsLoaded) {
      let repsRec = null;
      try { repsRec = await DB.get('meta', REPS_ID); } catch (e) { console.warn('materialReportReps load:', e); }
      if (token !== st.loadToken || !tab.el.isConnected) return;
      const live = new Set((state.products || []).filter(p => !p.deleted).map(p => p.id));
      st.reps = normalizeReps(repsRec).map(r => ({ ...r, productIds: r.productIds.filter(id => live.has(id)) })).filter(r => r.productIds.length);
      if (st.prefs.rep && !st.reps.some(r => r.id === st.prefs.rep)) st.prefs.rep = '';
      st.repsLoaded = true;
    }
    if (token !== st.loadToken || !tab.el.isConnected) return;
    draw(tab);
    if (typeof scrollReportLatest === 'function') scrollReportLatest(tab);
  }

  function capture(tab) {
    const st = tab.state || {};
    return {
      prefs: st.prefs, reps: st.reps, searchQ: st.searchQ, detailId: st.detailId,
      pickerOpen: st.pickerOpen, pickerQ: st.pickerQ, pickerLimit: st.pickerLimit,
      pickDraft: st.pickDraft == null ? null : [...st.pickDraft], rowLimit: st.rowLimit,
      secretOpen: st.secretOpen, loaded: st.loaded, repsLoaded: st.repsLoaded,
      searchFocus: st.searchFocus, searchCaret: st.searchCaret
    };
  }
  async function restore(tab, saved) {
    if (!saved || typeof saved !== 'object') return;
    const st = tab.state;
    Object.keys(saved).forEach(key => {
      if (key === 'pickDraft') st.pickDraft = saved.pickDraft == null ? null : new Set(saved.pickDraft);
      else st[key] = saved[key];
    });
    await render(tab, { preservePicker: true });
    if (tab.el.isConnected) await persist(st);
  }
  function dispose(tab, persist = true) {
    if (!tab || !tab.state) return;
    clearTimeout(tab.state.prefTimer);
    clearTimeout(tab.state.rollTimer);
    clearTimeout(tab.state.searchTimer);
    if (persist) flush(tab.state);
  }

  return { render, compute, dispose, capture, restore };
})();
window.MaterialReport = MaterialReport;
