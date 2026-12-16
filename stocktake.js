window.Stocktake = (() => {
  const views = new WeakMap();
  const r2 = v => Math.round((+v || 0) * 100) / 100;
  const cleanQty = v => String(v ?? '')
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٬,]/g, '').replace(/[٫.]/g, '.').trim();
  const qty = v => {
    const n = parseFloat(cleanQty(v));
    return Number.isFinite(n) ? Math.max(0, r2(n)) : 0;
  };
  const products = () => state.products.filter(p => !p.deleted);
  const costBase = p => r2((+p.purchasePriceTop || 0) / (baseFactor(p) || 1));
  const salesBase = p => r2(+p.salePriceBase || 0);
  const money = v => `${fmt(v)} ${cur()}`;
  const signedMoney = v => `${v > 0 ? '+' : v < 0 ? '−' : ''}${fmt(Math.abs(v))} ${cur()}`;
  const yearNow = () => new Date().getFullYear();
  const monthNow = () => dateStr().slice(0, 7);
  const view = tab => {
    let v = views.get(tab);
    if (!v) {
      v = {
        year: yearNow(), docId: '', mode: 'annual', filter: 'all', cartFilter: 'all', query: '',
        singleProductId: '', saveTimer: 0, checking: false, saving: false,
      };
      views.set(tab, v);
    }
    return v;
  };
  const cartId = () => String(typeof DEVICE_ID !== 'undefined' && DEVICE_ID || me() && me().id || 'device');
  const cartName = () => String(me() && me().name || '').trim() || `جهاز ${cartId().slice(-4)}`;
  const lineCartId = line => String(line && line.cartId || 'legacy');
  const lineTime = line => Math.max(+line.updatedAt || 0, +line.countedAt || 0, +line.appliedAt || 0);
  const removedKey = (line, productId = line && line.productId) => `${lineCartId(line)}|${productId}`;
  const lineRemoved = (doc, line) => +((doc.removedLines || {})[removedKey(line)]) > lineTime(line);
  const docById = id => state.stocktakes.find(d => d.id === id && d.type === 'annual');
  const linesOf = (doc, productId) => (doc.lines || []).filter(l => l.productId === productId && !lineRemoved(doc, l));
  const lineOf = (doc, productId, owner) => {
    const lines = linesOf(doc, productId);
    if (owner != null) return lines.find(l => lineCartId(l) === String(owner));
    return lines.find(l => l.counted && l.actualQty != null) || lines[0];
  };
  const lockedBy = (doc, line) => {
    if (!line) return null;
    return linesOf(doc, line.productId).find(other => other !== line
      && lineCartId(other) !== lineCartId(line) && other.counted && other.actualQty != null) || null;
  };
  const countedElsewhere = (doc, productId) => linesOf(doc, productId).find(line =>
    lineCartId(line) !== cartId() && line.counted && line.actualQty != null) || null;
  const canEditLine = (doc, line) => doc.status === 'draft'
    && (!line || lineCartId(line) === cartId()) && !(line && lockedBy(doc, line));
  const ownerName = (doc, owner, line) => {
    const current = line || selectedLines(doc, owner)[0];
    return String((doc.carts || {})[owner]?.name || current?.cartName || current?.countedByName
      || (owner === cartId() ? cartName() : '')).trim() || `جهاز ${String(owner).slice(-4)}`;
  };
  function selectedLines(doc, owner = 'all') {
    const selected = new Map();
    (doc.lines || []).forEach(line => {
      if (!line || !findProd(line.productId) || lineRemoved(doc, line)
        || (doc.carts || {})[lineCartId(line)]?.migratedTo) return;
      if (owner != null && owner !== 'all' && lineCartId(line) !== String(owner)) return;
      const key = removedKey(line), previous = selected.get(key);
      if (!previous || lineTime(line) > lineTime(previous)) selected.set(key, line);
    });
    return [...selected.values()];
  }
  function annualCarts(doc) {
    const carts = new Map();
    const add = (id, line) => {
      if (!(doc.carts || {})[id]?.migratedTo && !carts.has(id)) carts.set(id, { id, name: ownerName(doc, id, line) });
    };
    add(cartId());
    Object.keys(doc.carts || {}).forEach(id => add(id));
    selectedLines(doc).forEach(line => add(lineCartId(line), line));
    return [...carts.values()];
  }
  const blankLine = (p, owner = cartId()) => ({
    productId: p.id, cartId: String(owner), cartName: cartName(), systemAtCount: r2(p.stockBase), actualQty: null,
    counted: false, countedAt: 0, countedById: '', countedByName: '', countedByDevice: '',
    appliedActual: null, appliedStock: null, appliedAt: 0, saleEvents: [], expiryDates: [],
    pendingExpiries: [], pendingExpirySet: false, varianceAlertKey: '', batchPromptKey: '',
    lockedFrom: '', lockedFromName: '', lockedAt: 0, updatedAt: Date.now(),
  });
  const ensureLine = (doc, p, owner = cartId()) => {
    doc.lines = doc.lines || [];
    doc.removedLines = doc.removedLines || {};
    let line = lineOf(doc, p.id, owner);
    if (!line) {
      const key = `${String(owner)}|${p.id}`;
      doc.lines = doc.lines.filter(l => removedKey(l) !== key || !lineRemoved(doc, l));
      delete doc.removedLines[key];
      line = blankLine(p, owner);
      doc.lines.push(line);
    }
    line.cartId = lineCartId(line) === 'legacy' ? String(owner) : lineCartId(line);
    line.cartName = line.cartName || cartName();
    line.updatedAt = +line.updatedAt || +line.countedAt || Date.now();
    line.saleEvents = Array.isArray(line.saleEvents) ? line.saleEvents : [];
    line.saleEvents.forEach(e => {
      if (!e || !e.saleId || !/^[^:]+:\d+$/.test(String(e.key || ''))) return;
      e.key = stockEventKey('sales', e.saleId, 'create', 1);
      e.store = 'sales'; e.docId = e.saleId; e.kind = 'بيع'; e.version = 1;
      e.deltaBase = -qty(e.qtyBase); e.beforeBase = null; e.afterBase = null;
    });
    if (line.expiryDates != null && !Array.isArray(line.expiryDates)) line.expiryDates = Object.values(line.expiryDates);
    line.pendingExpiries = Array.isArray(line.pendingExpiries) ? line.pendingExpiries : [];
    line.pendingExpirySet = !!line.pendingExpirySet;
    line.varianceAlertKey = line.varianceAlertKey || '';
    line.batchPromptKey = line.batchPromptKey || '';
    return line;
  };
  function ensureCart(doc) {
    const id = cartId(), acc = me();
    doc.carts = doc.carts || {};
    const previous = doc.carts[id] || {};
    const userId = acc && acc.id || previous.userId || '';
    const name = cartName();
    const changed = !previous.id || previous.deviceId !== id || previous.userId !== userId || previous.name !== name;
    const next = { ...previous, id, deviceId: id, userId, name, updatedAt: changed ? Date.now() : previous.updatedAt || 0 };
    if (JSON.stringify(previous) !== JSON.stringify(next)) doc.carts[id] = next;
  }
  const newDoc = year => {
    const acc = me();
    const doc = {
      id: uid(), type: 'annual', year, status: 'draft', lines: [], carts: {}, removedLines: {}, selectionMode: 'selected', version: 2,
      note: '', createdAt: Date.now(), createdBy: acc && acc.name || '', createdByDevice: cartId(),
      savedAt: 0, savedBy: '', closedAt: 0, closedBy: '',
    };
    ensureCart(doc);
    return doc;
  };
  async function ensureDoc(tab) {
    const v = view(tab);
    if (v.ensuring) return v.ensuring;
    v.ensuring = (async () => {
      let doc = v.docId && docById(v.docId);
      if (!doc) {
        const docs = state.stocktakes.filter(d => d.type === 'annual' && +d.year === +v.year)
          .sort((a, b) => (+b.updatedAt || +b.createdAt || 0) - (+a.updatedAt || +a.createdAt || 0));
        doc = docs.find(d => d.status === 'draft') || docs[0];
        if (!doc) {
          doc = newDoc(v.year);
          await save('stocktakes', doc);
        }
        v.docId = doc.id;
        v.year = +doc.year;
      }
      if (doc.status === 'draft') {
        const beforeMigration = JSON.stringify({ lines: doc.lines, carts: doc.carts });
        doc.createdByDevice = doc.createdByDevice || cartId();
        ensureCart(doc);
        if (typeof Sync !== 'undefined' && typeof Sync.normalizeStocktake === 'function') Sync.normalizeStocktake(doc);
        if (beforeMigration !== JSON.stringify({ lines: doc.lines, carts: doc.carts })) {
          doc.updatedAt = Date.now();
          await save('stocktakes', doc);
        }
        const active = products();
        const activeIds = new Set(active.map(p => p.id));
        const legacyFull = doc.selectionMode !== 'selected' && active.length > 0
          && (doc.lines || []).length >= Math.max(1, Math.ceil(active.length * 0.8));
        const seen = new Set();
        const lines = (doc.lines || []).filter(line => {
          if (!line || !activeIds.has(line.productId) || lineRemoved(doc, line)) return false;
          const key = `${lineCartId(line)}|${line.productId}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return !legacyFull || (line.counted && line.actualQty != null);
        });
        if (legacyFull || lines.length !== (doc.lines || []).length) {
          doc.lines = lines;
          doc.selectionMode = 'selected';
          doc.version = 2;
          doc.updatedAt = Date.now();
          await save('stocktakes', doc);
        }
      }
      return doc;
    })();
    try { return await v.ensuring; }
    finally { v.ensuring = null; }
  }
  const expiryList = p => {
    const source = typeof wxReadBatches === 'function' ? wxReadBatches(p) : (p.batches || []);
    let list = source.map((b, i) => ({
      id: b.id && b.id !== '*' ? b.id : `st-exp-${p.id}-${i}`,
      expiry: String(b.expiry || '').slice(0, 7),
      qtyBase: qty(b.qtyBase),
    })).filter(b => b.expiry);
    if (!list.length && p.expiry) list.push({ id: `st-exp-${p.id}-legacy`, expiry: String(p.expiry).slice(0, 7), qtyBase: qty(p.stockBase) });
    return list.sort((a, b) => a.expiry.localeCompare(b.expiry));
  };
  const displayExpiries = (doc, line, p) => doc.status === 'closed' && Array.isArray(line.expiryDates) && line.expiryDates.length
    ? line.expiryDates
    : line.pendingExpirySet && Array.isArray(line.pendingExpiries)
      ? line.pendingExpiries
      : expiryList(p);
  const expiryLabel = expiry => String(expiry || '').replace('-', '/');
  const hasMultipleExpiries = p => expiryList(p).length > 1;
  const expiryTotal = entries => r2((entries || []).reduce((sum, e) => sum + qty(e.qtyBase), 0));
  const varianceKey = line => `${r2(line.systemAtCount)}:${r2(line.actualQty)}`;
  const varianceInfo = line => {
    const system = qty(line.systemAtCount), actual = qty(line.actualQty);
    const diff = r2(actual - system);
    const percent = system > 0 ? Math.abs(diff) / system * 100 : actual > 0 ? Infinity : 0;
    return {
      system, actual, diff, percent,
      large: line.counted && line.actualQty != null && (system > 0 ? Math.abs(diff) > system * 0.30 + 1e-9 : actual > 0),
    };
  };
  const pendingEvents = line => (line.saleEvents || []).filter(e => !e.handled);
  const stockEventKey = (store, id, operation, version) => `${store}:${id}:${operation}:v${+version || 1}`;
  const operationLabel = (store, type, operation) => {
    const label = store === 'purchases'
      ? (type === 'return' ? 'إرجاع شراء' : 'شراء')
      : (type === 'return' ? 'إرجاع بيع' : 'بيع');
    return operation === 'edit' ? `تعديل ${label}` : operation === 'delete' ? `حذف ${label}` : label;
  };
  const stockEventMeta = (doc, store, operation, version, ts) => ({
    key: stockEventKey(store, doc.id, operation, version), store, docId: doc.id,
    kind: operationLabel(store, doc.type, operation), operation, version: +version || 1,
    listNum: doc.listNum || (store === 'sales' ? String(doc.id || '').replace(/[^0-9a-zA-Z]/g, '').slice(-6).toUpperCase() : ''),
    party: store === 'purchases' ? doc.supplierName || '' : doc.customerName || '',
    ts: +ts || 0,
  });
  const documentDelta = (store, type, items) => {
    const sign = store === 'sales' ? (type === 'sale' ? -1 : 1) : (type === 'purchase' ? 1 : -1);
    const deltas = new Map();
    (items || []).forEach(it => {
      if (!it.productId) return;
      const p = findProd(it.productId);
      const fallback = p ? qty(it.qty) * unitFactor(p, Math.max(0, Math.min(p.units.length - 1, +it.unitIdx || 0))) : qty(it.qty);
      deltas.set(it.productId, (deltas.get(it.productId) || 0) + sign * qty(it.qtyBase != null ? it.qtyBase : fallback));
    });
    return deltas;
  };

  async function reconcileStockChanges(doc) {
    if (!doc || doc.status !== 'draft') return false;
    const events = [];
    for (const store of ['sales', 'purchases']) {
      (state[store] || []).forEach(source => {
        if (!source || !source.id) return;
        if (source.deleted) {
          events.push({ doc: source, store, operation: 'delete', version: source.version, ts: source.deletedAt || source.updatedAt, oldItems: source.items, newItems: [] });
          return;
        }
        const first = (source.versions || [])[0];
        const initialItems = source.versions && source.versions.length ? first && first.items || [] : source.items;
        events.push({ doc: source, store, operation: 'create', version: 1, ts: source.ts, oldItems: [], newItems: initialItems });
        if (+source.version > 1 && +source.editedAt) {
          const previous = (source.versions || []).at(-1);
          events.push({ doc: source, store, operation: 'edit', version: source.version, ts: source.editedAt, oldItems: previous && previous.items || [], newItems: source.items });
        }
      });
    }
    let changed = false;
    (doc.lines || []).forEach(line => {
      if (!line.counted || !line.countedAt) return;
      const known = new Set((line.saleEvents || []).map(e => e.key));
      events.forEach(entry => {
        if (!entry.ts || +entry.ts < line.countedAt) return;
        const meta = stockEventMeta(entry.doc, entry.store, entry.operation, entry.version, entry.ts);
        if (known.has(meta.key)) return;
        const before = documentDelta(entry.store, entry.doc.type, entry.oldItems);
        const after = documentDelta(entry.store, entry.doc.type, entry.newItems);
        const delta = r2((after.get(line.productId) || 0) - (before.get(line.productId) || 0));
        if (Math.abs(delta) < 0.005) return;
        line.saleEvents.push({ ...meta, deltaBase: delta, qtyBase: Math.abs(delta), beforeBase: null, afterBase: null, handled: false, action: '' });
        line.updatedAt = Date.now();
        known.add(meta.key);
        changed = true;
      });
    });
    if (changed) await ActionHistory.silent(() => save('stocktakes', doc));
    return changed;
  }

  async function noteStockChange(change) {
    if (!change || !change.id || !Array.isArray(change.changes)) return false;
    const store = change.store === 'purchases' ? 'purchases' : 'sales';
    const operation = ['create', 'edit', 'delete'].includes(change.operation) ? change.operation : 'create';
    const version = +change.version || 1, ts = +change.ts || Date.now();
    const meta = {
      key: stockEventKey(store, change.id, operation, version), store, docId: change.id,
      kind: operationLabel(store, change.type, operation), operation, version,
      listNum: change.listNum || '', party: change.party || '', ts,
    };
    for (const doc of state.stocktakes.filter(d => d.type === 'annual' && d.status === 'draft')) {
      let changed = false;
      change.changes.forEach(item => {
        if (!item || !item.productId) return;
        linesOf(doc, item.productId).forEach(line => {
          if (!line.counted || !line.countedAt || ts < line.countedAt) return;
          if ((line.saleEvents || []).some(e => e.key === meta.key)) return;
          const delta = r2(item.deltaBase != null ? item.deltaBase : (+item.afterBase || 0) - (+item.beforeBase || 0));
          if (Math.abs(delta) < 0.005) return;
          line.saleEvents = line.saleEvents || [];
          line.saleEvents.push({
            ...meta, deltaBase: delta, qtyBase: Math.abs(delta),
            beforeBase: item.beforeBase == null ? null : qty(item.beforeBase),
            afterBase: item.afterBase == null ? null : qty(item.afterBase),
            handled: false, action: '',
          });
          line.updatedAt = Date.now();
          changed = true;
        });
      });
      if (changed) await save('stocktakes', doc);
    }
    return true;
  }

  async function noteSale(sale) {
    if (!sale) return false;
    const sign = sale.type === 'return' ? 1 : -1;
    return noteStockChange({
      store: 'sales', id: sale.id, type: sale.type || 'sale', operation: 'create',
      version: sale.version || 1, ts: sale.ts, listNum: sale.listNum || '', party: sale.customerName || '',
      changes: (sale.items || []).filter(it => it.productId).map(it => ({
        productId: it.productId, deltaBase: sign * qty(it.qtyBase != null ? it.qtyBase : it.qty),
        beforeBase: null, afterBase: null,
      })),
    });
  }

  function calculate(doc, owner = 'all') {
    const all = products(), aggregate = owner == null || owner === 'all';
    const selected = new Map();
    selectedLines(doc, owner).forEach(line => {
      // Normalization keeps losing duplicate rows for review, not as pending work.
      if (lockedBy(doc, line)) return;
      const previous = selected.get(line.productId);
      if (!previous || (line.counted && line.actualQty != null
        && !(previous.counted && previous.actualQty != null))) selected.set(line.productId, line);
    });
    let counted = 0, purchase = 0, sales = 0, shortage = 0, surplus = 0;
    selected.forEach(line => {
      if (!line.counted || line.actualQty == null) return;
      const p = findProd(line.productId);
      const actual = qty(line.actualQty), cost = costBase(p);
      const diff = r2(actual - qty(line.systemAtCount));
      counted++;
      purchase += actual * cost;
      sales += actual * salesBase(p);
      if (diff < 0) shortage += -diff * cost;
      if (diff > 0) surplus += diff * cost;
    });
    return {
      total: selected.size, counted, purchase: r2(purchase), sales: r2(sales),
      shortage: r2(shortage), surplus: r2(surplus), net: r2(surplus - shortage),
      inventoryTotal: aggregate ? all.length : selected.size,
      remaining: aggregate ? Math.max(0, all.length - selected.size) : Math.max(0, selected.size - counted),
    };
  }

  async function applyLine(doc, line, note = '') {
    const p = findProd(line.productId);
    if (!p || !line.counted || line.actualQty == null) return;
    const baseline = line.appliedActual != null ? qty(line.appliedActual) : qty(line.systemAtCount);
    const correction = r2(qty(line.actualQty) - baseline);
    const current = r2(p.stockBase);
    const target = r2(Math.max(0, current + correction));
    const delta = r2(target - current);
    const pendingSet = !!line.pendingExpirySet;
    const pending = pendingSet && Array.isArray(line.pendingExpiries)
      ? line.pendingExpiries.map(e => ({ id: e.id && e.id !== '*' ? e.id : '*', expiry: e.expiry, qtyBase: qty(e.qtyBase) }))
      : [];
    if (pendingSet && Math.abs(expiryTotal(pending) - target) > 0.05) {
      throw new Error(`مجموع دفعات «${p.brandName}» يجب أن يساوي رصيد المخزون بعد المطابقة ${fmt(target)} ${smallUnitName(p)}`);
    }
    const before = expiryList(p);
    if (Math.abs(delta) > 0.005 || pendingSet) {
      p.stockBase = target;
      p.purchaseValueBase = r2(target * costBase(p));
      if (pendingSet) {
        if (typeof wxApplyBatches !== 'function' || !wxApplyBatches(p, pending)) {
          throw new Error(`تعذّر تطبيق توزيع دفعات «${p.brandName}»`);
        }
        if (!pending.length) p.expiry = '';
      } else if ((p.batches || []).length && typeof wxApplyBatches === 'function' && typeof wxSettle === 'function') {
        wxApplyBatches(p, wxSettle(p, target));
      }
      p.stockLog = p.stockLog || [];
      if (Math.abs(delta) > 0.005) {
        p.stockLog.push({
          ts: Date.now(), kind: 'stocktake', delta, stocktakeId: doc.id,
          note: `جرد ${doc.year} — العدد الفعلي ${fmt(line.actualQty)} ${smallUnitName(p)}${note ? ' — ' + note : ''}`,
          empId: me() && me().id || '', empName: me() && me().name || '',
        });
      }
      const after = expiryList(p);
      if (pendingSet && JSON.stringify(before) !== JSON.stringify(after)) {
        p.stockLog.push({
          ts: Date.now(), kind: 'expiry', delta: 0,
          note: `توزيع دفعات جرد ${doc.year}: ${after.map(e => `${e.expiry} (${fmt(e.qtyBase)})`).join('، ') || 'بلا تاريخ'}`,
          empId: me() && me().id || '', empName: me() && me().name || '',
        });
      }
      await save('products', p);
    }
    line.appliedActual = qty(line.actualQty);
    line.appliedStock = target;
    line.appliedAt = Date.now();
    line.expiryDates = expiryList(p);
    line.pendingExpiries = [];
    line.pendingExpirySet = false;
    line.updatedAt = Date.now();
    doc.updatedAt = line.updatedAt;
  }

  function askStockChange(p, line, events) {
    const total = r2(events.reduce((s, e) => s + (+e.deltaBase || 0), 0));
    const increase = total > 0, decrease = total < 0;
    const changeText = total > 0 ? `زاد بمقدار ${fmt(total)}` : total < 0 ? `انخفض بمقدار ${fmt(Math.abs(total))}` : 'لم يتغير صافياً';
    const after = r2(Math.max(0, qty(line.actualQty) + total));
    const details = h('div', { class: 'st-alert-events' }, events.map(e => h('div', { class: 'st-alert-event' },
      h('div', {}, h('b', {}, e.kind || 'تغيّر مخزون'), h('small', {}, [e.listNum ? `رقم ${e.listNum}` : '', e.party || '', +e.version > 1 ? `نسخة ${fmt(e.version)}` : '', e.ts ? `${fmtDate(e.ts)} — ${fmtTime(e.ts)}` : ''].filter(Boolean).join(' • '))),
      h('b', { class: e.deltaBase > 0 ? 'green-text' : e.deltaBase < 0 ? 'red-text' : '' }, `${e.deltaBase > 0 ? '+' : e.deltaBase < 0 ? '−' : ''}${fmt(Math.abs(e.deltaBase))} ${smallUnitName(p)}`),
      e.beforeBase != null && e.afterBase != null ? h('small', {}, `المخزون: ${fmt(e.beforeBase)} ← ${fmt(e.afterBase)}`) : null)));
    return new Promise(resolve => {
      let settled = false;
      const settle = value => {
        if (!settled) {
          settled = true;
          const current = [...document.querySelectorAll('#modal-root .modal-overlay')].at(-1);
          if (current) current.dataset.historySettled = '1';
          resolve(value);
        }
      };
      openModal({
        title: 'تنبيه جرد بعد تغيّر المخزون', icon: 'history', wide: true,
        body: h('div', { class: 'st-sale-alert' },
          h('div', { class: 'st-alert-icon', html: icon('history') }),
          h('h3', {}, p.brandName),
          h('p', {}, `تغيّر مخزون هذه المادة بعد العد: ${changeText} ${smallUnitName(p)}.`),
          details,
          h('p', { class: 'st-alert-question' }, increase
            ? `هل تريد زيادة العدد الفعلي في الجرد بمقدار ${fmt(total)} ${smallUnitName(p)}؟`
            : decrease ? `هل تريد إنقاص العدد الفعلي في الجرد بمقدار ${fmt(Math.abs(total))} ${smallUnitName(p)}؟` : 'لا يوجد فرق صافٍ يحتاج إلى تعديل العدد الفعلي.'),
          h('div', { class: 'st-alert-figures' },
            h('span', {}, 'العدد الفعلي الحالي', h('b', {}, `${fmt(line.actualQty)} ${smallUnitName(p)}`)),
            h('span', {}, 'سيصبح بعد التطبيق', h('b', {}, `${fmt(after)} ${smallUnitName(p)}`)))),
        actions: [
          { label: 'لا، اتركه كما هو', cls: 'n', onClick: c => { settle(false); c(); } },
          { label: increase ? 'نعم، زد العدد' : decrease ? 'نعم، أنقص العدد' : 'نعم، تابع', cls: 'g', icon: 'check', big: true, onClick: c => { settle(true); c(); } },
        ],
        onClose: () => settle(null),
      });
    });
  }

  async function checkSales(tab) {
    const v = view(tab);
    if (v.checking || activeTabId !== tab.id) return;
    const doc = v.docId && docById(v.docId);
    if (!doc || doc.status !== 'draft') return;
    return ActionHistory.perform('معالجة تنبيه تغيّر مخزون الجرد', tab, () => checkSalesRaw(tab));
  }
  async function checkSalesRaw(tab) {
    const v = view(tab);
    v.checking = true;
    try {
      let doc = v.docId && docById(v.docId);
      if (!doc || doc.status !== 'draft') return;
      await reconcileStockChanges(doc);
      const waiting = (doc.lines || []).filter(l => lineCartId(l) === cartId()
        && l.counted && pendingEvents(l).length && findProd(l.productId)).map(l => l.productId);
      for (const productId of waiting) {
        if (activeTabId !== tab.id) break;
        doc = docById(v.docId);
        if (!doc || doc.status !== 'draft') break;
        let line = lineOf(doc, productId, cartId());
        if (!line || lockedBy(doc, line)) continue;
        const p = findProd(productId);
        const events = pendingEvents(line);
        if (!p || !events.length) continue;
        const before = qty(line.actualQty);
        const delta = r2(events.reduce((s, e) => s + (+e.deltaBase || 0), 0));
        const answer = await askStockChange(p, line, events);
        if (answer === null) break;
        doc = docById(v.docId);
        if (!doc || doc.status !== 'draft') { paint(tab); continue; }
        line = lineOf(doc, productId, cartId());
        if (!line || lockedBy(doc, line)) { paint(tab); continue; }
        if (answer === true) {
          line.actualQty = r2(Math.max(0, before + delta));
          line.systemAtCount = r2(Math.max(0, qty(line.systemAtCount) + delta));
        }
        pendingEvents(line).forEach(e => { e.handled = true; e.handledAt = line.appliedAt; e.action = answer === true ? 'applied' : 'ignored'; });
        line.appliedActual = qty(line.actualQty);
        line.appliedStock = r2(p.stockBase);
        line.appliedAt = Date.now();
        line.updatedAt = line.appliedAt;
        doc.updatedAt = line.updatedAt;
        doc.savedAt = line.updatedAt;
        doc.savedBy = me() && me().name || '';
        await save('stocktakes', doc);
        paint(tab);
      }
    } finally {
      v.checking = false;
    }
  }

  function askLargeVariance(p, line) {
    const info = varianceInfo(line);
    const percent = info.system > 0 ? `${fmt(info.percent)}%` : 'غير محسوب لأن بداية العد صفر';
    const direction = info.diff < 0 ? 'نقصاً' : 'زيادة';
    return new Promise(resolve => {
      let settled = false;
      const settle = value => {
        if (!settled) {
          settled = true;
          const current = [...document.querySelectorAll('#modal-root .modal-overlay')].at(-1);
          if (current) current.dataset.historySettled = '1';
          resolve(value);
        }
      };
      openModal({
        title: 'تنبيه فرق كبير في الجرد', icon: 'warn', wide: true,
        body: h('div', { class: 'st-sale-alert st-variance-alert' },
          h('div', { class: 'st-alert-icon', html: icon('warn') }),
          h('h3', {}, p.brandName),
          h('p', {}, info.system > 0
            ? `الفرق بين العدد الفعلي وبداية العد يتجاوز 30% من العدد المسجل في النظام.`
            : 'بدأ العد من صفر، لذلك أي عدد فعلي موجود يُعتبر فرقاً كبيراً يحتاج تأكيداً.'),
          h('div', { class: 'st-alert-figures' },
            h('span', {}, 'بداية العد في النظام', h('b', {}, `${fmt(info.system)} ${smallUnitName(p)}`)),
            h('span', {}, 'العدد الفعلي', h('b', {}, `${fmt(info.actual)} ${smallUnitName(p)}`)),
            h('span', {}, `الفرق (${direction})`, h('b', { class: info.diff < 0 ? 'red-text' : 'green-text' }, `${info.diff > 0 ? '+' : info.diff < 0 ? '−' : ''}${fmt(Math.abs(info.diff))} ${smallUnitName(p)}`)),
            h('span', {}, 'نسبة الفرق', h('b', {}, percent))),
          h('p', { class: 'st-alert-question' }, 'راجع العدد قبل تثبيته.')),
        actions: [
          { label: 'تعديل العدد', cls: 'n', onClick: c => { settle(false); c(); } },
          { label: 'تأكيد العدد', cls: 'g', icon: 'check', big: true, onClick: c => { settle(true); c(); } },
        ],
        onClose: () => settle(false),
      });
    });
  }

  function askBatchDistribution(p, line) {
    return new Promise(resolve => {
      let settled = false;
      const settle = value => {
        if (!settled) {
          settled = true;
          const current = [...document.querySelectorAll('#modal-root .modal-overlay')].at(-1);
          if (current) current.dataset.historySettled = '1';
          resolve(value);
        }
      };
      openModal({
        title: 'تنبيه توزيع دفعات الانتهاء', icon: 'clock', wide: true,
        body: h('div', { class: 'st-sale-alert st-batch-alert' },
          h('div', { class: 'st-alert-icon', html: icon('clock') }),
          h('h3', {}, p.brandName),
          h('p', {}, `لهذه المادة ${fmt(expiryList(p).length)} دفعات انتهاء. العدد الفعلي المُدخل هو ${fmt(line.actualQty)} ${smallUnitName(p)}.`),
          h('p', { class: 'st-alert-question' }, 'افتح توزيع الدفعات واكتب يدوياً العدد الموجود من كل تاريخ انتهاء. يجب أن يساوي المجموع العدد الفعلي.')),
        actions: [
          { label: 'لاحقاً', cls: 'n', onClick: c => { settle(false); c(); } },
          { label: 'فتح توزيع الدفعات', cls: 'g', icon: 'clock', big: true, onClick: c => { settle(true); c(); } },
        ],
        onClose: () => settle(false),
      });
    });
  }

  async function reviewActual(tab, doc, p, line, input, returnToSearch) {
    const refresh = () => {
      const latest = docById(doc.id);
      const current = latest && lineOf(latest, p.id, lineCartId(line));
      return { latest, current, locked: current && lockedBy(latest, current) };
    };
    const lockMessage = state => {
      if (!state.latest || state.latest.status !== 'draft') {
        toast('هذا الجرد منتهٍ ولا يمكن تعديله', 'r');
        return true;
      }
      if (!state.current) return true;
      if (state.locked) {
        updateAnnualRow(input.closest('tr'), state.latest, state.current, p);
        toast(`تم جرد المادة من جهاز «${state.locked.countedByName || state.locked.cartName || 'آخر'}»`, 'r');
        return true;
      }
      return false;
    };
    let state = refresh();
    if (lockMessage(state)) return false;
    const key = varianceKey(state.current), info = varianceInfo(state.current);
    if (info.large && state.current.varianceAlertKey !== key) {
      const accepted = await askLargeVariance(p, state.current);
      if (!accepted) { input.focus(); input.select(); return false; }
      state = refresh();
      if (lockMessage(state)) return false;
      state.current.varianceAlertKey = key;
    }
    let openBatches = false;
    if (state.current.counted && state.current.actualQty != null && hasMultipleExpiries(p) && state.current.batchPromptKey !== key) {
      state.current.batchPromptKey = key;
      openBatches = await askBatchDistribution(p, state.current);
      state = refresh();
      if (lockMessage(state)) return false;
    }
    if (openBatches) openExpiryEditor(tab, state.latest, p, state.current);
    state = refresh();
    if (lockMessage(state)) return false;
    state.current.updatedAt = Date.now();
    state.latest.updatedAt = state.current.updatedAt;
    await save('stocktakes', state.latest).catch(e => console.warn('stocktake save:', e));
    if (returnToSearch) focusAdd(tab);
    return true;
  }

  function placeLockNotice(row) {
    if (!row) return;
    const host = row.closest('.st-table-scroll');
    const notice = host && host.querySelector(`[data-st-lock-for="${CSS.escape(row.dataset.stKey || row.dataset.stRow || '')}"]`);
    if (!host || !notice) return;
    notice.hidden = row.hidden;
    if (row.hidden) return;
    const rowRect = row.getBoundingClientRect(), hostRect = host.getBoundingClientRect();
    notice.style.top = `${rowRect.top - hostRect.top + host.scrollTop + rowRect.height / 2}px`;
  }

  function updateLockNotice(row, doc, line, p) {
    if (!row) return;
    row.querySelector('.st-lock-notice')?.remove();
    const host = row.closest('.st-table-scroll');
    if (!host) return;
    const key = row.dataset.stKey || p.id;
    const previous = host.querySelector(`[data-st-lock-for="${CSS.escape(key)}"]`);
    if (previous) previous.remove();
    const locked = lockedBy(doc, line);
    if (!locked) return;
    const notice = h('div', { class: 'st-lock-notice', dataset: { stLockFor: key } },
      h('span', { html: icon('lock') }),
      h('div', {}, h('b', {}, `تم جرد المادة من جهاز «${locked.countedByName || locked.cartName || 'آخر'}»`), h('small', {}, 'لا يمكن تعديلها من هذا الجهاز')));
    host.append(notice);
    placeLockNotice(row);
  }

  function updateAnnualRow(row, doc, line, p) {
    if (!row) return;
    const counted = line.counted && line.actualQty != null;
    const actual = counted ? qty(line.actualQty) : null;
    const diff = counted ? r2(actual - qty(line.systemAtCount)) : null;
    const cost = costBase(p);
    const locked = lockedBy(doc, line), foreign = lineCartId(line) !== cartId();
    const editable = canEditLine(doc, line);
    row.classList.toggle('is-counted', counted);
    row.classList.toggle('is-locked', !!locked);
    row.classList.toggle('is-foreign', foreign);
    row.dataset.stLocked = locked ? lineCartId(locked) : '';
    const input = row.querySelector('[data-st-actual]');
    if (input) {
      input.disabled = !editable;
      if (input !== document.activeElement || !editable) input.value = line.actualQty != null ? String(line.actualQty) : '';
    }
    const expiry = row.querySelector('[data-st-expiry-cell]');
    if (expiry && expiry.tagName === 'BUTTON') {
      expiry.disabled = !editable;
      expiry.querySelector('.st-expiry-chips')?.replaceWith(expiryChips(doc, p, line));
    } else if (expiry) expiry.replaceWith(expiryDisplay(doc, p, line));
    row.querySelectorAll('.st-product-actions button').forEach(button => { button.disabled = !editable; });
    const owner = row.querySelector('[data-st-owner]');
    if (owner) owner.textContent = `سلة ${ownerName(doc, lineCartId(line), line)}`;
    updateLockNotice(row, doc, line, p);
    const system = row.querySelector('[data-st-system]');
    if (system) {
      system.innerHTML = '';
      system.append(h('b', {}, fmt(p.stockBase)), h('small', {}, smallUnitName(p)));
      if (counted) system.title = `بداية العد: ${fmt(line.systemAtCount)} ${smallUnitName(p)}`;
    }
    const status = row.querySelector('[data-st-status]');
    if (status) status.textContent = locked ? 'مقفلة من سلة أخرى'
      : foreign ? (counted ? 'معدود — للعرض فقط' : 'لم يُجرد — للعرض فقط')
        : counted ? (doc.status === 'closed' ? 'مكتمل' : 'محفوظ في المسودة') : 'لم يُجرد';
    const purchase = row.querySelector('[data-st-purchase]');
    if (purchase) purchase.textContent = counted ? money(actual * cost) : '—';
    const unknown = row.querySelector('[data-st-unknown]');
    if (unknown) {
      unknown.innerHTML = '';
      unknown.classList.toggle('is-shortage', counted && diff < -0.005);
      unknown.classList.toggle('is-surplus', counted && diff > 0.005);
      if (!counted) unknown.append(h('span', { class: 'st-dash' }, '—'));
      else {
        unknown.append(h('b', {}, signedMoney(diff * cost)));
        unknown.append(h('small', {}, diff < -0.005 ? 'مجهول' : diff > 0.005 ? 'زيادة' : 'مطابق'));
      }
    }
  }

  function updateCartTabs(tab, doc) {
    const host = tab.el.querySelector('[data-st-cart-tabs]');
    if (!host) return;
    const v = view(tab), carts = annualCarts(doc);
    if (v.cartFilter !== 'all' && !carts.some(cart => cart.id === v.cartFilter)) v.cartFilter = 'all';
    const entries = [{ id: 'all', name: 'الكل' }, ...carts];
    const existing = new Map([...host.querySelectorAll('[data-st-cart-filter]')].map(button => [button.dataset.stCartFilter, button]));
    entries.forEach(({ id, name }) => {
      let button = existing.get(id);
      if (!button) {
        button = h('button', {
          type: 'button', class: 'st-cart-badge', 'data-st-cart-filter': id,
          onclick: async () => {
            if (view(tab).cartFilter === id) return;
            await flush(tab);
            view(tab).cartFilter = id;
            paint(tab);
          },
        }, h('span', { 'data-st-cart-name': '' }), h('b'));
        host.append(button);
      }
      existing.delete(id);
      const active = id === v.cartFilter;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
      button.querySelector('[data-st-cart-name]').textContent = name;
      button.querySelector('b').textContent = fmt(calculate(doc, id).total);
      button.title = id === 'all' ? 'مواد جميع السلال — تعديل سلة هذا الجهاز فقط'
        : `${name}${id === cartId() ? ' — سلة هذا الجهاز' : ' — للعرض فقط'}`;
    });
    existing.forEach(button => button.remove());
  }

  function updateSummary(tab, doc) {
    const aggregate = calculate(doc), own = calculate(doc, cartId());
    const sum = calculate(doc, view(tab).cartFilter);
    updateCartTabs(tab, doc);
    const root = tab.el.querySelector('.st-summary');
    if (!root) return;
    const set = (key, value) => {
      const node = root.querySelector(`[data-st-sum="${key}"]`);
      if (node) node.textContent = value;
    };
    set('scope', view(tab).cartFilter === 'all' ? 'تقدّم جرد جميع السلال'
      : `تقدّم سلة ${ownerName(doc, view(tab).cartFilter)}`);
    set('progress', `${fmt(sum.counted)} / ${fmt(sum.inventoryTotal)}`);
    set('percent', `${sum.inventoryTotal ? Math.min(100, Math.round(sum.counted / sum.inventoryTotal * 100)) : 0}%`);
    set('purchase', money(sum.purchase));
    set('sales', money(sum.sales));
    set('shortage', money(sum.shortage));
    set('surplus', money(sum.surplus));
    set('net', signedMoney(sum.net));
    const saved = root.querySelector('[data-st-saved]');
    if (saved) saved.textContent = doc.savedAt
      ? `آخر حفظ ${fmtDate(doc.savedAt)} — ${fmtTime(doc.savedAt)}${doc.savedBy ? ' — ' + doc.savedBy : ''}`
      : 'لم تُحفظ مسودة بعد';
    const bar = root.querySelector('.st-progress-bar i');
    if (bar) bar.style.width = `${sum.inventoryTotal ? Math.min(100, Math.round(sum.counted / sum.inventoryTotal * 100)) : 0}%`;
    const save = tab.el.querySelector('[data-st-save]');
    if (save) save.disabled = doc.status !== 'draft' || !own.counted;
    const finish = tab.el.querySelector('[data-st-finish]');
    if (finish) {
      finish.disabled = doc.status !== 'draft' || !aggregate.total || aggregate.counted !== aggregate.total;
      finish.title = aggregate.counted !== aggregate.total
        ? `بقي ${fmt(aggregate.total - aggregate.counted)} مادة مختارة في جميع السلال بدون جرد`
        : aggregate.remaining ? `يمكنك الإنهاء، وسيخبرك النظام أن ${fmt(aggregate.remaining)} مادة لم تُضف للجرد` : 'إنهاء جرد جميع السلال';
    }
  }

  function updateSingle(tab, doc, p, line) {
    const root = tab.el.querySelector('.st-single');
    if (!root || view(tab).singleProductId !== p.id) return;
    const counted = line.counted && line.actualQty != null;
    const actual = counted ? qty(line.actualQty) : null;
    const diff = counted ? r2(actual - qty(line.systemAtCount)) : null;
    const set = (key, value) => {
      const node = root.querySelector(`[data-st-single="${key}"]`);
      if (node) node.textContent = value;
    };
    set('system', `${fmt(p.stockBase)} ${smallUnitName(p)}`);
    set('actual', counted ? `${fmt(actual)} ${smallUnitName(p)}` : '—');
    set('diff', counted ? signedMoney(diff * costBase(p)) : '—');
    set('purchase', counted ? money(actual * costBase(p)) : '—');
    set('sales', counted ? money(actual * salesBase(p)) : '—');
    const diffNode = root.querySelector('[data-st-single="diff"]');
    if (diffNode) {
      diffNode.classList.toggle('is-shortage', counted && diff < -0.005);
      diffNode.classList.toggle('is-surplus', counted && diff > 0.005);
    }
    const locked = lockedBy(doc, line), foreign = lineCartId(line) !== cartId();
    const editable = canEditLine(doc, line);
    const input = root.querySelector('[data-st-single-actual]');
    if (input) {
      input.disabled = !editable;
      if (input !== document.activeElement || !editable) input.value = line.actualQty != null ? String(line.actualQty) : '';
    }
    const expiry = root.querySelector('[data-st-expiry-cell]');
    if (expiry && expiry.tagName === 'BUTTON') expiry.disabled = !editable;
    else if (expiry) expiry.replaceWith(expiryDisplay(doc, p, line));
    const match = root.querySelector('[data-st-single-match]');
    const save = root.querySelector('[data-st-single-save]');
    if (match) match.disabled = !editable;
    if (save) save.disabled = !editable || !counted;
    const notice = root.querySelector('.st-single-lock');
    if (notice) notice.remove();
    if (locked || foreign) {
      const product = root.querySelector('.st-single-product');
      const owner = locked || line;
      if (product) product.after(h('div', { class: 'st-single-lock' },
        h('span', { html: icon('lock') }),
        h('div', {}, h('b', {}, `المادة في سلة «${ownerName(doc, lineCartId(owner), owner)}»`), h('small', {}, 'للعرض فقط — لا يمكن تعديلها من هذا الجهاز'))));
    }
    updateSummary(tab, doc);
  }

  function updateAll(tab, doc, p, line) {
    const row = tab.el.querySelector(`[data-st-row="${CSS.escape(p.id)}"][data-st-cart="${CSS.escape(lineCartId(line))}"]`);
    updateAnnualRow(row, doc, line, p);
    updateSingle(tab, doc, p, line);
    updateSummary(tab, doc);
  }

  function schedulePersist(tab, doc, productId) {
    const v = view(tab);
    clearTimeout(v.saveTimer);
    const timer = setTimeout(() => {
      const current = view(tab);
      current.saveTimer = 0;
      if (views.get(tab) !== v || !tab.el.isConnected) return;
      const latest = docById(doc.id);
      if (!latest || latest !== doc) return;
      ActionHistory.perform('تعديل العدد الفعلي للجرد', tab, () => save('stocktakes', doc), `stocktake:${doc.id}:${cartId()}:${productId}`)
        .catch(e => console.warn('stocktake autosave:', e));
    }, 800);
    v.saveTimer = timer;
  }

  async function flush(tab) {
    const v = view(tab);
    clearTimeout(v.saveTimer);
    v.saveTimer = 0;
    const doc = v.docId && docById(v.docId);
    if (doc) await ActionHistory.perform('حفظ الجرد', tab, () => save('stocktakes', doc), `stocktake:${doc.id}:${cartId()}:flush`);
  }

  function markCounted(doc, p, line, value) {
    if (!line || !canEditLine(doc, line)) return false;
    const acc = me();
    if (!line.counted) {
      line.systemAtCount = r2(p.stockBase);
      line.countedAt = Date.now();
    }
    line.counted = true;
    line.actualQty = qty(value);
    line.countedById = acc && acc.id || '';
    line.countedByName = acc && acc.name || cartName();
    line.countedByDevice = lineCartId(line);
    line.updatedAt = Date.now();
    return true;
  }

  function setActual(tab, doc, p, line, input) {
    if (!line || doc.status !== 'draft' || lineCartId(line) !== cartId()) return false;
    const locked = lockedBy(doc, line);
    if (locked) {
      input.value = line.actualQty != null ? String(line.actualQty) : '';
      updateAnnualRow(input.closest('tr'), doc, line, p);
      toast(`تم جرد المادة من جهاز «${locked.countedByName || locked.cartName || 'آخر'}»`, 'r');
      return false;
    }
    if (cleanQty(input.value) === '') {
      line.actualQty = null;
      line.counted = false;
      line.updatedAt = Date.now();
    } else if (!markCounted(doc, p, line, input.value)) {
      return false;
    }
    doc.updatedAt = Date.now();
    updateAll(tab, doc, p, line);
    schedulePersist(tab, doc, p.id);
    return true;
  }

  function bindActual(tab, doc, p, line, input) {
    input.value = line && line.actualQty != null ? String(line.actualQty) : '';
    input.disabled = !canEditLine(doc, line) || !!(!line && countedElsewhere(doc, p.id));
    if (line && lineCartId(line) !== cartId()) return;
    let committing = false;
    const currentLine = () => line || lineOf(doc, p.id, cartId())
      || (!countedElsewhere(doc, p.id) ? ensureLine(doc, p, cartId()) : null);
    const commit = async returnToSearch => {
      if (committing || input.disabled) return false;
      committing = true;
      try {
        const result = await ActionHistory.perform('تعديل العدد الفعلي للجرد', tab, async () => {
          const current = currentLine();
          if (!setActual(tab, doc, p, current, input)) return false;
          clearTimeout(view(tab).saveTimer);
          view(tab).saveTimer = 0;
          return reviewActual(tab, doc, p, current, input, returnToSearch);
        }, `stocktake:${doc.id}:${cartId()}:${p.id}`);
        return result;
      } finally {
        committing = false;
      }
    };
    input.addEventListener('input', () => {
      if (input.disabled) return;
      const fields = [...tab.el.querySelectorAll('input:not([type=password]):not([type=file]),select,textarea,[contenteditable="true"]')];
      const index = fields.indexOf(input);
      input.dataset.historyField = String(index);
      input.dataset.historyValue = input.value == null ? '' : String(input.value);
      let value = input.value == null ? '' : String(input.value);
      const current = currentLine();
      const result = setActual(tab, doc, p, current, input);
      if (result) value = current && current.actualQty != null ? String(current.actualQty) : '';
      input.dataset.historyValue = value;
      ActionHistory.observe('تعديل العدد الفعلي للجرد', tab, 2000, `stocktake:${doc.id}:${cartId()}:${p.id}`);
      if (!result) return;
    });
    input.addEventListener('change', () => { commit(false); });
    input.addEventListener('blur', () => {
      if (!committing && !input.disabled) commit(false);
    });
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        commit(true);
      }
    });
  }

  function refreshExpiryCells(tab, doc, p) {
    document.querySelectorAll(`[data-st-expiry-cell="${CSS.escape(p.id)}"]`).forEach(node => {
      const owner = node.dataset.stExpiryCart || cartId();
      const line = lineOf(doc, p.id, owner) || blankLine(p, owner);
      node.replaceWith(expiryControl(tab, doc, p, line));
    });
  }

  async function persistExpiries(tab, doc, p, line, entries) {
    const latest = docById(doc.id), current = latest && lineOf(latest, p.id, lineCartId(line));
    if (!current || latest.status !== 'draft' || lineCartId(current) !== cartId()) {
      toast('لا يمكن تعديل دفعات مادة من سلة أخرى أو جرد منتهٍ', 'r'); return false;
    }
    doc = latest; line = current;
    const locked = lockedBy(doc, line);
    if (locked) { toast(`تم جرد المادة من جهاز «${locked.countedByName || locked.cartName || 'آخر'}»`, 'r'); return false; }
    const counted = line.counted && line.actualQty != null;
    const target = counted ? qty(line.actualQty) : qty(p.stockBase);
    const baseline = line.appliedActual != null ? qty(line.appliedActual) : qty(line.systemAtCount);
    const deferred = counted && (Math.abs(target - baseline) > 0.005 || Math.abs(target - qty(p.stockBase)) > 0.005);
    const before = expiryList(p);
    if (entries.length && entries.some(e => !/^\d{4}-(0[1-9]|1[0-2])$/.test(e.expiry || ''))) {
      toast('أدخل تاريخ انتهاء صحيحاً لكل دفعة', 'r');
      return false;
    }
    const clean = entries.filter(e => /^\d{4}-(0[1-9]|1[0-2])$/.test(e.expiry || '')).map(e => ({
      id: e.id && e.id !== '*' ? e.id : '*',
      expiry: e.expiry,
      qtyBase: qty(e.qtyBase),
    }));
    if (!clean.length && target > 0) { toast('أدخل تاريخ انتهاء صحيحاً للدفعة', 'r'); return false; }
    if (clean.some(e => e.qtyBase < 0 || (target > 0 && e.qtyBase <= 0))) {
      toast('كمية كل دفعة يجب أن تكون أكبر من صفر', 'r');
      return false;
    }
    if (counted && !deferred && Math.abs(target - qty(p.stockBase)) > 0.005) {
      toast('احفظ العدد الفعلي أولاً ثم حدّث دفعات الانتهاء', 'r');
      return false;
    }
    const total = expiryTotal(clean);
    if (Math.abs(total - target) > 0.05) { toast(`مجموع الدفعات يجب أن يساوي ${fmt(target)} ${smallUnitName(p)}`, 'r'); return false; }
    clean.sort((a, b) => a.expiry.localeCompare(b.expiry));
    if (deferred) {
      line.pendingExpiries = clean;
      line.pendingExpirySet = true;
      line.batchPromptKey = varianceKey(line);
      line.updatedAt = Date.now();
      doc.updatedAt = line.updatedAt;
      await save('stocktakes', doc);
      refreshExpiryCells(tab, doc, p);
      toast('تم حفظ توزيع الدفعات وسيُطبّق عند حفظ الجرد', 'g');
      return true;
    }
    if (typeof wxApplyBatches !== 'function') { toast('تعذّر حفظ الدفعات', 'r'); return false; }
    if (!wxApplyBatches(p, clean)) { toast('تعذّر حفظ الدفعات', 'r'); return false; }
    if (!clean.length) p.expiry = '';
    const after = expiryList(p);
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      p.stockLog = p.stockLog || [];
      p.stockLog.push({
        ts: Date.now(), kind: 'expiry', delta: 0,
        note: `تحديث تاريخ الانتهاء: ${after.map(e => e.expiry).join('، ') || 'بلا تاريخ'}`,
        empId: me() && me().id || '', empName: me() && me().name || '',
      });
    }
    await save('products', p);
    line.expiryDates = after;
    line.pendingExpiries = [];
    line.pendingExpirySet = false;
    line.batchPromptKey = varianceKey(line);
    line.updatedAt = Date.now();
    doc.updatedAt = line.updatedAt;
    await save('stocktakes', doc);
    refreshExpiryCells(tab, doc, p);
    toast('تم حفظ تواريخ الانتهاء في سجل المادة', 'g');
    return true;
  }

  function openExpiryEditor(tab, doc, p, line) {
    if (doc.status !== 'draft' || !line || lineCartId(line) !== cartId()) return;
    const locked = lockedBy(doc, line);
    if (locked) { toast(`تم جرد المادة من جهاز «${locked.countedByName || locked.cartName || 'آخر'}»`, 'r'); return; }
    const counted = line.counted && line.actualQty != null;
    const target = counted ? qty(line.actualQty) : qty(p.stockBase);
    if (counted) line.batchPromptKey = varianceKey(line);
    const body = h('div', { class: 'st-expiry-editor' });
    const rows = [];
    const list = h('div', { class: 'st-expiry-rows' });
    const total = h('div', { class: 'st-expiry-total' });
    const sync = () => {
      const sum = expiryTotal(rows.map(row => ({ qtyBase: row.qty.value })));
      const diff = r2(target - sum);
      total.classList.toggle('is-off', Math.abs(diff) > 0.05);
      total.textContent = `مجموع الدفعات: ${fmt(sum)} من ${fmt(target)} ${smallUnitName(p)}${Math.abs(diff) > 0.05 ? ` — ${diff > 0 ? 'بقي' : 'زائد'} ${fmt(Math.abs(diff))}` : ' — مطابق'}`;
    };
    const addRow = entry => {
      const date = h('input', { type: 'month', value: entry.expiry || (typeof wxDefaultExpiry === 'function' ? wxDefaultExpiry() : '') });
      const amount = h('input', { type: 'number', min: 0, step: 'any', value: entry.qtyBase == null ? '' : String(entry.qtyBase), placeholder: '0' });
      const row = { id: entry.id || '*', date, qty: amount };
      const remove = h('button', { class: 'icon-btn r', title: 'حذف الدفعة', html: icon('close'), onclick: () => {
        const i = rows.indexOf(row);
        if (i >= 0) rows.splice(i, 1);
        el.remove();
        sync();
      } });
      const el = h('div', { class: 'st-expiry-row' },
        h('div', { class: 'f-field' }, h('label', {}, 'تاريخ الانتهاء'), date),
        h('div', { class: 'f-field' }, h('label', {}, `كمية الدفعة (${smallUnitName(p)})`), amount),
        remove);
      date.addEventListener('input', sync);
      amount.addEventListener('input', sync);
      rows.push(row);
      list.append(el);
      sync();
    };
    const source = line.pendingExpirySet && Array.isArray(line.pendingExpiries) ? line.pendingExpiries : expiryList(p);
    source.forEach(addRow);
    if (!rows.length && target > 0) addRow({ expiry: p.expiry || '', qtyBase: target });
    const add = h('button', { class: 'btn n', onclick: () => addRow({ expiry: '', qtyBase: 0 }) }, h('span', { html: icon('plus') }), 'إضافة تاريخ آخر');
    const save = async () => {
      const entries = rows.map(row => ({ id: row.id, expiry: row.date.value, qtyBase: qty(row.qty.value) }));
      return persistExpiries(tab, doc, p, line, entries);
    };
    body.append(
      h('div', { class: 'st-expiry-product' }, h('b', {}, p.brandName), h('span', {}, counted ? `العدد الفعلي المراد توزيعه ${fmt(target)} ${smallUnitName(p)}` : `الرصيد الحالي ${fmt(target)} ${smallUnitName(p)}`)),
      h('p', { class: 'st-expiry-help' }, counted
        ? 'اكتب يدوياً كمية كل دفعة. التوزيع محفوظ في الجرد أولاً، ويُطبّق على المادة وسجلها عند حفظ الجرد.'
        : 'أدخل تاريخ كل دفعة وكميتها. يمكن حفظ أكثر من تاريخ لنفس المادة، وستظهر في سجل المادة والتلف والإكسباير.'),
      list, total,
      h('div', { class: 'st-expiry-actions' }, add));
    const modal = openModal({
      title: counted ? 'توزيع دفعات العدد الفعلي' : 'تواريخ انتهاء المادة', icon: 'clock', wide: true, body,
      actions: [
        { label: 'إغلاق', cls: 'n', onClick: c => c() },
        { label: 'حفظ التواريخ', cls: 'g', big: true, onClick: async c => { if (await save()) c(); } },
      ],
    });
    sync();
  }

  function expiryChips(doc, p, line) {
    const list = displayExpiries(doc, line || blankLine(p), p);
    const chips = list.length
      ? list.slice(0, 2).map(e => h('span', { class: 'st-expiry-chip' + (e.expiry <= monthNow() ? ' expired' : ''), title: `${fmt(e.qtyBase)} ${smallUnitName(p)}` }, expiryLabel(e.expiry)))
      : [h('span', { class: 'st-expiry-empty' }, 'لا يوجد تاريخ')];
    if (list.length > 2) chips.push(h('span', { class: 'st-expiry-more' }, `+${fmt(list.length - 2)}`));
    return h('span', { class: 'st-expiry-chips' }, chips);
  }

  function expiryDisplay(doc, p, line) {
    return h('span', {
      class: 'st-expiry-button st-expiry-readonly', 'data-st-expiry-cell': p.id,
      'data-st-expiry-cart': lineCartId(line), title: 'تواريخ الانتهاء — للعرض فقط',
    }, expiryChips(doc, p, line));
  }

  function expiryControl(tab, doc, p, line) {
    const current = line || lineOf(doc, p.id, cartId());
    if (doc.status !== 'draft' || (current && lineCartId(current) !== cartId())) return expiryDisplay(doc, p, current);
    const locked = current && lockedBy(doc, current);
    return h('button', {
      class: 'st-expiry-button', type: 'button', 'data-st-expiry-cell': p.id,
      'data-st-expiry-cart': current ? lineCartId(current) : cartId(),
      disabled: !canEditLine(doc, current) || !!(!current && countedElsewhere(doc, p.id)),
      title: locked ? 'تم جرد المادة من سلة أخرى' : 'تعديل تواريخ الانتهاء والدفعات',
      onclick: () => {
        const actualLine = current || lineOf(doc, p.id, cartId());
        if (!canEditLine(doc, actualLine) || (!actualLine && countedElsewhere(doc, p.id))) return;
        openExpiryEditor(tab, doc, p, actualLine || ensureLine(doc, p, cartId()));
      },
    }, expiryChips(doc, p, current), h('span', { class: 'st-expiry-edit', html: icon('edit') }));
  }

  const packagingInfo = p => {
    const units = Array.isArray(p.units) ? p.units : [];
    if (units.length < 2) return '';
    const small = units[units.length - 1].name || smallUnitName(p);
    return units.slice(0, -1).map((unit, index) => {
      const direct = Math.max(1, +unit.perNext || 1);
      const next = units[index + 1].name || small;
      const total = unitFactor(p, index) || direct;
      return direct !== total ? `${unit.name} = ${fmt(direct)} ${next} (${fmt(total)} ${small})` : `${unit.name} = ${fmt(total)} ${small}`;
    }).join(' • ');
  };

  function productCell(tab, doc, p, line, allowRemove = false) {
    const pack = packagingInfo(p);
    return h('div', { class: 'st-product' },
      h('div', { class: 'st-product-text' },
        h('b', {}, p.brandName),
        h('small', {}, (p.barcodes || []).join(' • ') || 'بلا باركود'),
        pack ? h('small', { class: 'st-pack-info' }, pack) : null,
        h('small', { class: 'st-owner', 'data-st-owner': '' }, '')),
      line && lineCartId(line) !== cartId() ? null : h('div', { class: 'st-product-actions' },
        h('button', { class: 'icon-btn edit', title: 'تعديل المنتج', html: icon('edit'), onclick: () => openTab('product', { productId: p.id, returnTab: tab.id, editOnly: true }) }),
        h('button', { class: 'icon-btn view', title: 'جرد هذه المادة', html: icon('check'), onclick: () => { view(tab).singleProductId = p.id; view(tab).mode = 'single'; paint(tab); } }),
        allowRemove && line ? h('button', { class: 'icon-btn r', title: 'إزالة من الجرد', html: icon('close'), onclick: () => removeProduct(tab, doc, p, line) }) : null));
  }

  async function removeProduct(tab, doc, p, line) {
    if (doc.status !== 'draft') return;
    if (lineCartId(line) !== cartId()) return toast('لا يمكن إزالة مادة من سلة صيدلي آخر', 'r');
    const locked = lockedBy(doc, line);
    if (locked) return toast(`تم جرد المادة من جهاز «${locked.countedByName || locked.cartName || 'آخر'}»`, 'r');
    if (line.counted || line.appliedActual != null) return toast('امسح العدد الفعلي أولاً قبل إزالة المادة من الجرد', 'r');
    return ActionHistory.perform('إزالة مادة من الجرد', tab, async () => {
      doc.lines = (doc.lines || []).filter(l => !(l.productId === p.id && lineCartId(l) === lineCartId(line)));
      doc.removedLines = doc.removedLines || {};
      doc.removedLines[removedKey(line)] = Date.now();
      doc.updatedAt = Date.now();
      await save('stocktakes', doc);
      paint(tab);
    });
  }

  function matchesFilter(line, p, filter) {
    if (filter === 'all') return true;
    if (filter === 'pending') return !line || !line.counted || line.actualQty == null;
    if (filter === 'expiry') return expiryList(p).some(e => e.expiry <= monthNow());
    if (!line || !line.counted || line.actualQty == null) return false;
    const diff = qty(line.actualQty) - qty(line.systemAtCount);
    return filter === 'shortage' ? diff < -0.005 : filter === 'surplus' ? diff > 0.005 : true;
  }

  function annualRow(tab, doc, p, line, index, remaining = false) {
    const current = line || blankLine(p);
    const actual = h('input', { class: 'st-qty-input st-actual-input', type: 'number', min: 0, step: 'any', placeholder: '0', 'data-st-actual': '', 'aria-label': `العدد الفعلي لـ ${p.brandName}` });
    bindActual(tab, doc, p, line, actual);
    const row = h('tr', { class: 'st-row', dataset: { stRow: p.id, stCart: lineCartId(current) } },
      h('td', { class: 'st-seq' }, String(index + 1)),
      h('td', { class: 'st-product-cell' }, productCell(tab, doc, p, line, !remaining)),
      h('td', { class: 'st-cost' }, h('b', {}, money(costBase(p))), h('small', {}, `لكل ${smallUnitName(p)}`)),
      h('td', { class: 'st-system', 'data-st-system': '' }),
      h('td', { class: 'st-actual' }, actual, h('small', { 'data-st-status': '' })),
      h('td', { class: 'st-expiry' }, expiryControl(tab, doc, p, current)),
      h('td', { class: 'st-purchase', 'data-st-purchase': '' }),
      h('td', { class: 'st-unknown', 'data-st-unknown': '' }));
    updateAnnualRow(row, doc, current, p);
    return row;
  }

  function tableHead() {
    return h('thead', {}, h('tr', {},
      h('th', {}, 'ت'), h('th', {}, 'المادة'), h('th', {}, 'سعر الشراء'),
      h('th', {}, 'في النظام'), h('th', {}, 'العدد الفعلي'), h('th', {}, 'تاريخ الانتهاء'),
      h('th', {}, 'مجموع الشراء'), h('th', {}, 'الفرق / المجهول')));
  }

  function focusAdd(tab, productId) {
    requestAnimationFrame(() => {
      const input = tab.el.querySelector('[data-st-add]');
      if (input) { input.focus({ preventScroll: true }); input.select(); }
      if (!productId) return;
      const row = tab.el.querySelector(`[data-st-row="${CSS.escape(productId)}"][data-st-cart="${CSS.escape(cartId())}"]`);
      if (row && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
  }

  function focusActual(tab, productId) {
    const v = view(tab);
    v.filter = 'all';
    applyFilters(tab);
    requestAnimationFrame(() => {
      const row = tab.el.querySelector(`[data-st-row="${CSS.escape(productId)}"][data-st-cart="${CSS.escape(cartId())}"]`);
      const input = row && row.querySelector('[data-st-actual]');
      if (row && row.dataset.stLocked) return toast('تم جرد المادة من جهاز آخر', 'r');
      if (!input || input.disabled) return;
      row.scrollIntoView({ block: 'center', behavior: 'smooth' });
      input.focus(); input.select();
    });
  }

  async function addProduct(tab, doc, p) {
    return ActionHistory.recordUIWork('إضافة مادة إلى الجرد', tab, () => addProductRaw(tab, doc, p));
  }
  async function addProductRaw(tab, doc, p) {
    if (doc.status !== 'draft') return;
    const claimed = countedElsewhere(doc, p.id);
    if (claimed) {
      toast(`«${p.brandName}» مجرودة بالفعل في سلة «${ownerName(doc, lineCartId(claimed), claimed)}» — لا يمكن جردها مرة أخرى`, 'r');
      return;
    }
    view(tab).lastAddedId = p.id;
    if (lineOf(doc, p.id, cartId())) {
      const row = tab.el.querySelector(`[data-st-row="${CSS.escape(p.id)}"][data-st-cart="${CSS.escape(cartId())}"]`);
      if (row) { row.scrollIntoView({ block: 'center', behavior: 'smooth' }); row.classList.add('flash'); setTimeout(() => row.classList.remove('flash'), 700); }
      return;
    }
    const line = ensureLine(doc, p, cartId());
    line.updatedAt = Date.now();
    doc.updatedAt = Date.now();
    view(tab).filter = 'all';
    if (view(tab).cartFilter !== 'all' && view(tab).cartFilter !== cartId()) view(tab).cartFilter = 'all';
    await save('stocktakes', doc);
    paint(tab);
    focusAdd(tab, p.id);
  }

  function smartSearch(tab, doc) {
    const input = h('input', { type: 'search', placeholder: 'أضف مادة بالاسم أو الباركود…', autocomplete: 'off', 'data-st-add': '', 'aria-label': 'إضافة مادة إلى الجرد' });
    const box = h('div', { class: 'suggestions st-suggestions' });
    let items = [], selected = -1;
    const close = () => { box.classList.remove('show'); items = []; selected = -1; };
    const draw = () => {
      const q = input.value;
      const found = searchProducts(q);
      items = found.filter(p => !countedElsewhere(doc, p.id));
      selected = -1;
      box.innerHTML = '';
      if (!q.trim()) { close(); return; }
      if (!found.length) box.append(h('div', { class: 'sug-empty' }, `لا توجد مادة مطابقة لـ «${q}»`));
      else found.forEach(p => {
        const lockLine = countedElsewhere(doc, p.id);
        if (lockLine) {
          box.append(h('div', { class: 'sug-item sug-locked', 'aria-disabled': 'true' },
            h('span', { class: 'sug-ic', html: icon('lock') }),
            h('div', { class: 'sug-name' }, p.brandName, coTag(p),
              h('small', {}, `مجرودة بالفعل في سلة «${ownerName(doc, lineCartId(lockLine), lockLine)}» — لا يمكن جردها مرة أخرى`)),
            h('span', { class: 'sug-stock' }, `${fmt(p.stockBase || 0)} ${smallUnitName(p)}`)));
          return;
        }
        const inCart = lineOf(doc, p.id, cartId());
        box.append(h('div', { class: 'sug-item' + (inCart ? ' sug-incart' : ''), 'data-st-suggest': p.id, onclick: () => pick(p) },
          h('span', { class: 'sug-ic', html: icon('pill') }),
          h('div', { class: 'sug-name' }, p.brandName, coTag(p),
            inCart ? h('span', { class: 'sug-lay', title: 'موجودة في سلة هذا الجهاز — اضغط للانتقال إلى صفها' }, '✓ مضافة بالفعل — الانتقال للصف')
              : _layHits.has(p.id)
                ? h('span', { class: 'sug-lay', title: 'حروف معكوسة أو لوحة مفاتيح مختلفة' }, '↔ كتابة معكوسة')
                : _smartHits.has(p.id) ? h('span', { class: 'sug-lay', title: 'تصحيح قريب من الاسم المسجل' }, '✦ اقتراح ذكي') : null,
            h('small', {}, [p.scientificName, p.form, p.dose].filter(Boolean).join(' • '))),
          h('span', { class: 'sug-stock' + ((p.stockBase || 0) <= (state.settings.lowStock ?? 10) ? ' low' : '') }, `المخزون: ${fmt(p.stockBase || 0)} ${smallUnitName(p)}`),
          h('span', { class: 'sug-price' }, money(costBase(p)))));
      });
      box.classList.add('show');
    };
    const pick = p => {
      input.value = '';
      items = []; selected = -1;
      close();
      ActionHistory.flush();
      addProduct(tab, doc, p);
    };
    bindProductSearch(input, draw);
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (items[selected]) pick(items[selected]);
        else if (items.length === 1 || (input.value.trim() && items.length)) pick(items[0]);
        else if (input.value.trim()) {
          const hit = searchProducts(input.value).find(p => countedElsewhere(doc, p.id));
          const hitLine = hit && countedElsewhere(doc, hit.id);
          toast(hit ? `«${hit.brandName}» مجرودة بالفعل في سلة «${ownerName(doc, lineCartId(hitLine), hitLine)}»` : 'لا توجد مادة مطابقة', 'r');
        }
      } else if (e.code === 'Space' || e.key === ' ') {
        if (input.value.trim()) return;
        e.preventDefault();
        const lines = doc.lines || [];
        const id = view(tab).lastAddedId || (lines.length ? lines[lines.length - 1].productId : '');
        if (!id || !findProd(id)) return toast('أضف مادة أولاً لكتابة عددها', 'b');
        focusActual(tab, id);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!items.length) return;
        selected = e.key === 'ArrowDown' ? Math.min(selected + 1, items.length - 1) : Math.max(selected - 1, 0);
        $$('.sug-item:not(.sug-locked)', box).forEach((el, i) => el.classList.toggle('sel', i === selected));
      } else if (e.key === 'Escape') close();
    });
    const outside = e => {
      if (!box.isConnected) { document.removeEventListener('mousedown', outside); return; }
      if (!box.contains(e.target) && e.target !== input) close();
    };
    document.addEventListener('mousedown', outside);
    const engine = h('div', { class: 'search-engine st-add-engine' },
      h('div', { class: 'search-box' }, h('span', { html: icon('search') }), input, h('span', { class: 'search-hint' }, 'Enter للإضافة • مسطرة للعدد')),
      box);
    return { engine, focus: () => input.focus() };
  }

  function renderAnnual(tab, doc) {
    const v = view(tab);
    const selected = selectedLines(doc, v.cartFilter)
      .map(line => ({ line, p: findProd(line.productId) })).filter(x => x.p);
    const sum = calculate(doc, v.cartFilter), closed = doc.status !== 'draft';
    const page = h('div', { class: 'page st-page' });
    const years = [...new Set([yearNow(), yearNow() - 1, yearNow() - 2, v.year, ...state.stocktakes.map(d => +d.year).filter(Boolean)])].sort((a, b) => b - a);
    const yearSelect = h('select', { class: 'st-year-select', 'aria-label': 'سنة الجرد' }, years.map(y => h('option', { value: y, selected: +y === +v.year }, String(y))));
    yearSelect.addEventListener('change', () => { v.year = +yearSelect.value; v.docId = ''; render(tab); });
    const saveBtn = h('button', { class: 'btn g', 'data-st-save': '', disabled: closed || !sum.counted, onclick: () => saveDraft(tab, true) }, h('span', { html: icon('check') }), 'حفظ الجرد');
    const finishBtn = h('button', { class: 'btn b', 'data-st-finish': '', disabled: closed || !sum.total || sum.counted !== sum.total, onclick: () => finalize(tab) }, h('span', { html: icon('paper') }), 'إنهاء الجرد');
    page.append(h('div', { class: 'page-head st-head' },
      h('div', { class: 'page-title' }, h('span', { html: icon('paper') }), h('div', {}, 'الجرد السنوي', h('small', {}, 'أضف المواد حسب ترتيب الصيدلية، واحفظ على مراحل'))),
      h('div', { class: 'spacer' }),
      h('span', { class: `badge ${closed ? 'n' : 'g'}` }, closed ? 'جرد منتهٍ' : 'مسودة جارية'),
      saveBtn, finishBtn, yearSelect,
      h('button', { class: 'btn n', onclick: () => showHistory(tab) }, h('span', { html: icon('history') }), 'السجل'),
      closed ? h('button', { class: 'btn b', onclick: () => startNew(tab) }, h('span', { html: icon('plus') }), 'جرد جديد') : null));

    const summary = h('div', { class: 'st-summary st-summary-inline' },
      h('div', { class: 'st-progress-card' },
        h('div', { class: 'st-progress-top' }, h('span', { 'data-st-sum': 'scope' }, 'تقدّم جرد جميع السلال'), h('b', { dir: 'ltr', 'data-st-sum': 'progress' }, `${fmt(sum.counted)} / ${fmt(sum.inventoryTotal)}`)),
        h('div', { class: 'st-progress-bar' }, h('i', { style: { width: `${sum.inventoryTotal ? Math.min(100, Math.round(sum.counted / sum.inventoryTotal * 100)) : 0}%` } })),
        h('small', { 'data-st-sum': 'percent' }, `${sum.inventoryTotal ? Math.min(100, Math.round(sum.counted / sum.inventoryTotal * 100)) : 0}%`),
        h('small', { class: 'st-saved', 'data-st-saved': '' }, 'لم تُحفظ مسودة بعد')),
      h('div', { class: 'st-metric g' }, h('label', {}, 'قيمة الجرد'), h('b', { 'data-st-sum': 'purchase' }, money(sum.purchase))),
      h('div', { class: 'st-metric b' }, h('label', {}, 'المبيعات التقديرية'), h('b', { 'data-st-sum': 'sales' }, money(sum.sales))),
      h('div', { class: 'st-metric r' }, h('label', {}, 'المجهول الكلي'), h('b', { 'data-st-sum': 'shortage' }, money(sum.shortage))),
      h('div', { class: 'st-metric g' }, h('label', {}, 'إجمالي الزيادة'), h('b', { 'data-st-sum': 'surplus' }, money(sum.surplus))),
      h('div', { class: 'st-metric' }, h('label', {}, 'صافي المجهول'), h('b', { 'data-st-sum': 'net' }, signedMoney(sum.net))));

    const search = smartSearch(tab, doc);
    const mode = h('div', { class: 'st-mode' },
      h('button', { class: 'active' }, h('span', { html: icon('paper') }), 'الجرد السنوي'),
      h('button', { onclick: () => { v.mode = 'single'; paint(tab); } }, h('span', { html: icon('pill') }), 'جرد مادة'));
    const filters = [['all', 'الكل'], ['pending', 'لم يُجرد'], ['shortage', 'مجهول'], ['surplus', 'زيادة'], ['expiry', 'منتهي']];
    const chips = h('div', { class: 'st-filter-chips' }, filters.map(([key, label]) =>
      h('button', { class: v.filter === key ? 'active' : '', 'data-st-filter': key, onclick: () => { v.filter = key; applyFilters(tab); } }, label)));
    const cartTabs = h('div', { class: 'st-cart-tabs', 'data-st-cart-tabs': '', role: 'group', 'aria-label': 'سلال الصيادلة المسجلة من الهواتف' });
    const toolbar = h('div', { class: 'st-toolbar' }, search.engine, mode, chips);

    const tbody = h('tbody');
    const table = h('table', { class: 'tbl st-table' }, tableHead(), tbody);
    selected.forEach(({ line, p }, index) => tbody.append(annualRow(tab, doc, p, line, index)));
    const foreignView = v.cartFilter !== 'all' && v.cartFilter !== cartId();
    const empty = h('div', { class: 'st-empty' },
      h('span', { class: 'st-empty-icon', html: icon('search') }),
      h('b', {}, foreignView ? 'لا توجد مواد في هذه السلة بعد' : 'ابدأ بإضافة المواد حسب ترتيب الصيدلية'),
      h('p', {}, foreignView ? 'عندما يجرد هذا الصيدلي مواد من هاتفه ستظهر هنا للعرض والإحصاء.' : 'ابحث بالاسم أو الباركود، ثم أضف المادة واكتب العدد الذي وجدته فعلاً.'),
      foreignView ? null : h('button', { class: 'btn b', onclick: search.focus }, h('span', { html: icon('plus') }), 'إضافة أول مادة'));
    const filterEmpty = h('div', { class: 'st-filter-empty', 'data-st-filter-empty': '', hidden: true }, 'لا توجد مواد مطابقة لهذا الفلتر');
    const body = h('div', { class: 'page-body st-table-body' },
      h('div', { class: 'tbl-scroll st-table-scroll' }, table, empty, filterEmpty), summary);
    page.append(toolbar, cartTabs, body);
    tab.el.append(page);
    tab.el.querySelectorAll('[data-st-actual],[data-st-single-actual]').forEach(node => {
      const fields = [...tab.el.querySelectorAll('input:not([type=password]):not([type=file]),select,textarea,[contenteditable="true"]')];
      node.dataset.historyField = String(fields.indexOf(node));
      node.dataset.historyValue = node.value == null ? '' : String(node.value);
      node.addEventListener('input', () => { node.dataset.historyValue = node.value == null ? '' : String(node.value); });
    });
    applyFilters(tab);
    updateSummary(tab, doc);
    if (!closed && !foreignView && !selected.length) setTimeout(() => { if (tab.el.isConnected) search.focus(); }, 80);
  }

  function applyFilters(tab) {
    const v = view(tab), doc = v.docId && docById(v.docId);
    if (!doc) return;
    const map = new Map(selectedLines(doc, v.cartFilter).map(l => [removedKey(l), l]));
    let visible = 0;
    tab.el.querySelectorAll('[data-st-row]').forEach(row => {
      const p = findProd(row.dataset.stRow);
      if (!p) { row.hidden = true; placeLockNotice(row); return; }
      const line = map.get(`${row.dataset.stCart || cartId()}|${p.id}`);
      const show = matchesFilter(line, p, v.filter);
      row.hidden = !show;
      updateLockNotice(row, doc, line, p);
      if (show) visible++;
    });
    tab.el.querySelectorAll('[data-st-filter]').forEach(btn => btn.classList.toggle('active', btn.dataset.stFilter === v.filter));
    const rows = tab.el.querySelectorAll('[data-st-row]').length;
    const empty = tab.el.querySelector('[data-st-filter-empty]');
    if (empty) empty.hidden = !rows || visible !== 0;
    const start = tab.el.querySelector('.st-empty');
    if (start) start.hidden = rows !== 0;
  }

  function renderSinglePicker(tab, doc) {
    const v = view(tab);
    const page = h('div', { class: 'page st-page' });
    const search = h('input', { type: 'search', placeholder: 'اكتب اسم المادة أو الباركود…', 'aria-label': 'بحث عن مادة للجرد' });
    const list = h('div', { class: 'st-picker-list' });
    const draw = () => {
      list.innerHTML = '';
      const found = searchProducts(search.value).slice(0, 24);
      if (!found.length) { list.append(h('div', { class: 'empty-note' }, 'لا توجد نتائج')); return; }
      found.forEach(p => list.append(h('button', { class: 'st-picker-item', onclick: () => ActionHistory.recordUIWork('اختيار مادة للجرد', tab, async () => {
        v.singleProductId = p.id;
        const line = ensureLine(doc, p, cartId());
        line.updatedAt = Date.now();
        doc.updatedAt = Date.now();
        await save('stocktakes', doc);
        paint(tab);
      }) },
        h('span', { class: 'st-picker-icon', html: icon('pill') }),
        h('span', {}, h('b', {}, p.brandName), h('small', {}, [p.scientificName, p.form, p.dose, p.company].filter(Boolean).join(' • '))),
        h('span', { class: 'st-picker-stock' }, `${fmt(p.stockBase)} ${smallUnitName(p)}`))));
    };
    bindProductSearch(search, draw);
    page.append(
      h('div', { class: 'page-head st-head' },
        h('div', { class: 'page-title' }, h('span', { html: icon('pill') }), h('div', {}, 'جرد مادة', h('small', {}, 'صفحة مستقلة لعدّ مادة واحدة ومطابقتها بسرعة'))),
        h('div', { class: 'spacer' }),
        h('button', { class: 'btn n', onclick: () => { v.mode = 'annual'; paint(tab); } }, h('span', { html: icon('paper') }), 'الجرد السنوي')),
      h('div', { class: 'st-single-intro' }, h('span', { html: icon('search') }), h('div', {}, h('b', {}, 'اختر المادة المطلوب جردها'), h('small', {}, 'سيُستخدم نفس مسودة الجرد السنوي، ويمكنك العودة للجدول في أي وقت.'))),
      h('div', { class: 'page-body st-picker' }, h('div', { class: 'st-search st-picker-search' }, h('span', { html: icon('search') }), search), list));
    tab.el.append(page);
    draw();
    setTimeout(() => { if (tab.el.isConnected) search.focus(); }, 80);
  }

  function renderSingle(tab, doc) {
    const v = view(tab), p = findProd(v.singleProductId);
    if (!p) { renderSinglePicker(tab, doc); return; }
    const line = ensureLine(doc, p, cartId()), closed = doc.status !== 'draft';
    const locked = lockedBy(doc, line);
    const page = h('div', { class: 'page st-page' });
    const actual = h('input', { class: 'st-qty-input st-single-actual', type: 'number', min: 0, step: 'any', placeholder: '0', 'data-st-single-actual': '', 'aria-label': `العدد الفعلي لـ ${p.brandName}` });
    bindActual(tab, doc, p, line, actual);
    const single = h('div', { class: 'st-single page-body' },
      h('div', { class: 'st-single-product' },
        h('div', { class: 'st-single-badge', html: icon('pill') }),
        h('div', { class: 'st-product-text' }, h('h2', {}, p.brandName), h('small', {}, [p.scientificName, p.form, p.dose, p.company].filter(Boolean).join(' • '))),
        h('div', { class: 'spacer' }),
        h('span', { class: 'badge n' }, (p.barcodes || []).join(' • ') || 'بلا باركود'),
        h('button', { class: 'btn n', onclick: () => openTab('product', { productId: p.id, returnTab: tab.id, editOnly: true }) }, h('span', { html: icon('edit') }), 'تعديل المنتج')),
      locked ? h('div', { class: 'st-single-lock' }, h('span', { html: icon('lock') }), h('div', {}, h('b', {}, `تم جرد المادة من جهاز «${locked.countedByName || locked.cartName || 'آخر'}»`), h('small', {}, 'لا يمكن تعديلها من هذا الجهاز'))) : null,
      h('div', { class: 'st-single-stats' },
        h('div', { class: 'st-stat b' }, h('label', {}, 'العدد في النظام'), h('b', { 'data-st-single': 'system' })),
        h('div', { class: 'st-stat g' }, h('label', {}, 'العدد الفعلي'), h('b', { 'data-st-single': 'actual' })),
        h('div', { class: 'st-stat' }, h('label', {}, 'الفرق / المجهول'), h('b', { 'data-st-single': 'diff' })),
        h('div', { class: 'st-stat g' }, h('label', {}, 'قيمة الشراء'), h('b', { 'data-st-single': 'purchase' })),
        h('div', { class: 'st-stat b' }, h('label', {}, 'قيمة البيع التقديرية'), h('b', { 'data-st-single': 'sales' }))),
      h('div', { class: 'st-single-form' },
        h('div', { class: 'f-field' }, h('label', {}, 'العدد الفعلي المعدود'), actual, h('small', { class: 'f-hint' }, `الوحدة الأساسية: ${smallUnitName(p)} — يمكن إدخال الكسور`)),
        h('div', { class: 'f-field' }, h('label', {}, 'تواريخ انتهاء المادة'), expiryControl(tab, doc, p, line), h('small', { class: 'f-hint' }, 'أضف أكثر من دفعة أو تاريخ، وحدد كمية كل دفعة.'))),
      h('div', { class: 'st-single-note' }, h('span', { html: icon('warn') }), h('div', {}, h('b', {}, 'المجهول يُحسب من بداية العد'), h('small', {}, 'الفرق = العدد الفعلي − العدد الذي كان في النظام عند بدء عدّ هذه المادة، مضروباً في سعر شراء الوحدة الصغرى.'))),
      h('div', { class: 'st-single-actions' },
        h('button', { class: 'btn n big', disabled: closed || !!locked, 'data-st-single-match': '', onclick: async () => {
          if (!markCounted(doc, p, line, p.stockBase)) return;
          actual.value = String(line.actualQty);
          actual.dataset.historyValue = actual.value;
          updateAll(tab, doc, p, line);
          await saveDraft(tab, true);
        } }, h('span', { html: icon('refresh') }), 'مطابقة مع النظام'),
        h('button', { class: 'btn g big', disabled: closed || !!locked || !line.counted, 'data-st-single-save': '', onclick: () => saveDraft(tab, true) }, h('span', { html: icon('check') }), 'حفظ الجرد')));
    page.append(
      h('div', { class: 'page-head st-head' },
        h('div', { class: 'page-title' }, h('span', { html: icon('pill') }), h('div', {}, 'جرد مادة', h('small', {}, `مسودة ${doc.year} • ${doc.status === 'draft' ? 'قيد العمل' : 'منتهية'}`))),
        h('div', { class: 'spacer' }),
        h('button', { class: 'btn n', onclick: () => { v.mode = 'annual'; paint(tab); } }, h('span', { html: icon('paper') }), 'العودة للجرد السنوي')),
      single);
    tab.el.append(page);
    tab.el.querySelectorAll('[data-st-actual],[data-st-single-actual]').forEach(node => {
      const fields = [...tab.el.querySelectorAll('input:not([type=password]):not([type=file]),select,textarea,[contenteditable="true"]')];
      node.dataset.historyField = String(fields.indexOf(node));
      node.dataset.historyValue = node.value == null ? '' : String(node.value);
      node.addEventListener('input', () => { node.dataset.historyValue = node.value == null ? '' : String(node.value); });
    });
    updateSingle(tab, doc, p, line);
  }

  function renderCurrent(tab) {
    const v = views.get(tab);
    if (!v || !tab.el.isConnected) return;
    const doc = v.docId && docById(v.docId);
    if (!doc) return;
    tab.el.innerHTML = '';
    if (v.mode === 'single') renderSingle(tab, doc);
    else renderAnnual(tab, doc);
  }

  function paint(tab) {
    const doc = view(tab).docId && docById(view(tab).docId);
    if (!doc) return;
    renderCurrent(tab);
    if (!view(tab).checking) setTimeout(() => checkSales(tab), 160);
  }

  function sync(tab) {
    const v = view(tab), doc = v.docId && docById(v.docId);
    if (!doc) { render(tab); return; }
    if (v.mode === 'single') {
      const p = findProd(v.singleProductId);
      const line = p && lineOf(doc, p.id, cartId());
      if (p && line) updateSingle(tab, doc, p, line);
      else paint(tab);
      return;
    }
    const expected = selectedLines(doc, v.cartFilter).filter(line => findProd(line.productId));
    const rows = [...tab.el.querySelectorAll('[data-st-row]')];
    if (rows.length !== expected.length) { paint(tab); return; }
    rows.forEach(row => {
      const p = findProd(row.dataset.stRow);
      const line = p && lineOf(doc, p.id, row.dataset.stCart || cartId());
      if (line) { row.dataset.stCart = lineCartId(line); updateAnnualRow(row, doc, line, p); }
    });
    updateSummary(tab, doc);
  }

  async function render(tab) {
    if (!tab.el.isConnected) return;
    const requested = view(tab);
    try {
      const doc = await ensureDoc(tab);
      if (views.get(tab) !== requested) return;
      await reconcileStockChanges(doc);
      if (views.get(tab) !== requested || docById(doc.id) !== doc) return;
      paint(tab);
    } catch (e) {
      if (views.get(tab) !== requested) return;
      console.error('stocktake render:', e);
      tab.el.innerHTML = '';
      tab.el.append(h('div', { class: 'page' }, h('div', { class: 'empty-note' }, 'تعذّر فتح الجرد', h('br'), String(e && e.message || e))));
    }
  }

  function showSummary(tab, doc, sum, finalized = false) {
    const body = h('div', { class: 'st-summary-modal' },
      h('div', { class: 'st-summary-hero' },
        h('span', { html: icon(finalized ? 'check' : 'paper') }),
        h('div', {}, h('h3', {}, finalized ? 'اكتمل الجرد السنوي' : 'حُفظت مسودة الجرد'), h('p', {}, `سنة ${doc.year} • ${fmt(sum.counted)} من ${fmt(sum.total)} مادة مختارة`))),
      h('div', { class: 'st-summary-grid' },
        h('span', {}, 'قيمة الجرد بالشراء', h('b', {}, money(sum.purchase))),
        h('span', {}, 'قيمة المبيعات التقديرية', h('b', {}, money(sum.sales))),
        h('span', {}, 'إجمالي المجهول', h('b', { class: 'red-text' }, money(sum.shortage))),
        h('span', {}, 'إجمالي الزيادة', h('b', { class: 'green-text' }, money(sum.surplus))),
        h('span', {}, 'صافي المجهول', h('b', { class: sum.net < 0 ? 'red-text' : 'green-text' }, signedMoney(sum.net)))),
      h('div', { class: 'st-summary-note' }, h('span', { html: icon('check') }), h('p', {}, finalized
        ? 'أُغلقت الجرد وأصبحت الأعداد الفعلية هي رصيد المخزون، وبقيت المواد المتبقية صفراً وفق اختيارك.'
        : `طُوبق المخزون مع العدد الفعلي للمواد المختارة فقط${sum.remaining ? `، وبقيت ${fmt(sum.remaining)} مادة غير مضافة للجرد` : ''}.`)));
    openModal({
      title: finalized ? 'ملخص الجرد النهائي' : 'ملخص حفظ الجرد', icon: finalized ? 'check' : 'paper', wide: true, body,
      actions: finalized
        ? [{ label: 'إغلاق', cls: 'g', big: true, onClick: c => c() }]
        : [
          { label: 'متابعة الجرد', cls: 'n', onClick: c => c() },
          { label: 'إنهاء الجرد', cls: 'g', big: true, onClick: c => { c(); finalize(tab); } },
        ],
    });
  }

  async function saveDraft(tab, show = true, allCarts = false) {
    return ActionHistory.perform('حفظ الجرد', tab, () => saveDraftRaw(tab, show, allCarts));
  }
  async function saveDraftRaw(tab, show = true, allCarts = false) {
    const v = view(tab);
    if (v.saving) return null;
    v.saving = true;
    clearTimeout(v.saveTimer);
    v.saveTimer = 0;
    try {
      let doc = await ensureDoc(tab);
      if (!views.has(tab)) return;
      if (doc.status !== 'draft') { toast('هذا الجرد منتهٍ ولا يمكن تعديله', 'r'); return null; }
      await reconcileStockChanges(doc);
      if ((doc.lines || []).some(l => lineCartId(l) === cartId() && l.counted && pendingEvents(l).length)) await checkSales(tab);
      doc = docById(v.docId);
      if (!doc || doc.status !== 'draft') { toast('هذا الجرد منتهٍ ولا يمكن تعديله', 'r'); return null; }
      if (typeof Sync !== 'undefined' && typeof Sync.normalizeStocktake === 'function') Sync.normalizeStocktake(doc);
      const counted = (doc.lines || []).filter(l => (allCarts || lineCartId(l) === cartId())
        && l.counted && l.actualQty != null && findProd(l.productId));
      if (!counted.length) { toast('أدخل العدد الفعلي لمادة واحدة على الأقل', 'r'); return null; }
      if (allCarts && counted.some(line => pendingEvents(line).length)) {
        toast('عالج أصحاب السلال تنبيهات تغيّر المخزون قبل إنهاء الجرد', 'r');
        return null;
      }
      const allocation = counted.find(line => {
        const p = findProd(line.productId);
        if (!hasMultipleExpiries(p)) return false;
        if (line.pendingExpirySet) return Math.abs(expiryTotal(line.pendingExpiries) - qty(line.actualQty)) > 0.05;
        const baseline = line.appliedActual != null ? qty(line.appliedActual) : qty(line.systemAtCount);
        return Math.abs(qty(line.actualQty) - baseline) > 0.005;
      });
      if (allocation) {
        const p = findProd(allocation.productId);
        toast('وزّع العدد الفعلي على دفعات الانتهاء يدوياً قبل حفظ الجرد', 'r');
        openExpiryEditor(tab, doc, p, allocation);
        return null;
      }
      for (const candidate of counted) {
        doc = docById(v.docId);
        if (!doc || doc.status !== 'draft') { toast('هذا الجرد منتهٍ ولا يمكن تعديله', 'r'); return null; }
        const line = lineOf(doc, candidate.productId, candidate.cartId);
        if (line && line.counted && line.actualQty != null) await applyLine(doc, line);
      }
      doc = docById(v.docId);
      if (!doc || doc.status !== 'draft') { toast('هذا الجرد منتهٍ ولا يمكن تعديله', 'r'); return null; }
      doc.savedAt = Date.now();
      doc.savedBy = me() && me().name || '';
      doc.lastSummary = calculate(doc);
      await save('stocktakes', doc);
      paint(tab);
      const sum = calculate(doc);
      if (show) showSummary(tab, doc, sum, false);
      return sum;
    } catch (e) {
      console.error('stocktake save:', e);
      toast('تعذّر حفظ الجرد: ' + (e && e.message || e), 'r');
      return null;
    } finally {
      v.saving = false;
    }
  }

  function askIncomplete(tab, doc, remaining) {
    const body = h('div', { class: 'st-incomplete' },
      h('span', { class: 'st-incomplete-icon', html: icon('warn') }),
      h('h3', {}, 'ما زالت هناك مواد لم تُضف للجرد'),
      h('div', { class: 'st-incomplete-count' }, h('b', {}, fmt(remaining)), h('span', {}, 'مادة متبقية')),
      h('p', {}, 'يمكنك إكمال الجرد بالطريقة المعتادة، أو عرض كل المواد المتبقية في جدول واحد، أو إنهاء الجرد واعتبار غير المعدود صفراً.'));
    openModal({
      title: 'إكمال أو إنهاء الجرد', icon: 'warn', wide: true, body,
      actions: [
        { label: 'إكمال الجرد', cls: 'n', onClick: c => { c(); focusAdd(tab); } },
        { label: 'عرض المواد', cls: 'b', onClick: c => { c(); showRemaining(tab, doc); } },
        { label: 'إنهاء الجرد', cls: 'r', big: true, onClick: c => { c(); finalize(tab, true); } },
      ],
    });
  }

  async function saveRemainingAsZero(tab, doc, remaining) {
    const latest = docById(view(tab).docId);
    if (!latest || latest.status !== 'draft') return;
    const pending = remaining.filter(p => !linesOf(latest, p.id).length);
    for (const p of pending) {
      const line = ensureLine(latest, p, cartId());
      if ((!line.counted || line.actualQty == null) && markCounted(latest, p, line, 0)) {
        line.pendingExpiries = [];
        line.pendingExpirySet = true;
      }
    }
    latest.updatedAt = Date.now();
    await saveDraft(tab, true);
  }

  function showRemaining(tab, doc) {
    const remaining = products().filter(p => !linesOf(doc, p.id).length);
    if (!remaining.length) return finalize(tab);
    const tbody = h('tbody');
    const table = h('table', { class: 'tbl st-table st-remaining-table' }, tableHead(), tbody);
    remaining.forEach((p, index) => tbody.append(annualRow(tab, doc, p, null, index, true)));
    const search = h('input', { type: 'search', placeholder: 'بحث داخل المواد المتبقية…', 'aria-label': 'بحث في المواد المتبقية' });
    search.addEventListener('input', () => {
      const q = search.value;
      tbody.querySelectorAll('[data-st-row]').forEach(row => {
        const p = findProd(row.dataset.stRow);
        row.hidden = !prodMatches(p, q);
      });
    });
    const body = h('div', { class: 'st-remaining' },
      h('div', { class: 'st-remaining-head' },
        h('div', {}, h('b', {}, `المواد المتبقية (${fmt(remaining.length)})`), h('small', {}, 'اكتب العدد الفعلي، وعند الحفظ تُعتبر الخانات الفارغة صفراً.')),
        h('div', { class: 'st-search' }, h('span', { html: icon('search') }), search)),
      h('div', { class: 'tbl-scroll st-remaining-scroll' }, table));
    openModal({
      title: 'عرض المواد المتبقية', icon: 'paper', xwide: true, noPad: true, body,
      actions: [
        { label: 'خروج مؤقت', cls: 'n', onClick: async c => { await flush(tab); c(); } },
        { label: 'حفظ واعتبار الباقي صفراً', cls: 'g', big: true, onClick: async c => { c(); await saveRemainingAsZero(tab, doc, remaining); } },
      ],
    });
    setTimeout(() => { if (tab.el.isConnected) search.focus(); }, 80);
  }

  async function finalize(tab, zeroRemaining = false) {
    return ActionHistory.perform('إنهاء الجرد', tab, () => finalizeRaw(tab, zeroRemaining));
  }
  async function finalizeRaw(tab, zeroRemaining = false) {
    const v = view(tab);
    if (v.saving) return;
    v.saving = true;
    clearTimeout(v.saveTimer);
    v.saveTimer = 0;
    try {
      const doc = await ensureDoc(tab), sum = calculate(doc);
      if (doc.status !== 'draft') return;
      if (!zeroRemaining && (!sum.total || sum.counted !== sum.total)) return toast(`بقي ${fmt(sum.total - sum.counted)} مادة مختارة بدون جرد`, 'r');
      const remaining = products().filter(p => !linesOf(doc, p.id).length);
      if (remaining.length && !zeroRemaining) return askIncomplete(tab, doc, remaining.length);
      const yes = await confirmBox(zeroRemaining
        ? `إنهاء جرد سنة ${doc.year}؟ كل المواد التي لم تُدخل أعدادها سيُعتبر عددها صفراً وسيُصفّر مخزونها.`
        : `إنهاء جرد سنة ${doc.year}؟ ستُقفل المسودة وتبقى محفوظة في السجل.`, { danger: zeroRemaining, okLabel: 'إنهاء الجرد', icon: 'paper' });
      if (!yes) return;

      let fresh = docById(v.docId);
      if (!fresh || fresh.status !== 'draft') return;
      if (zeroRemaining) await saveRemainingAsZero(tab, fresh, products().filter(p => !linesOf(fresh, p.id).length));
      v.saving = false;
      const saved = await saveDraft(tab, false, true);
      v.saving = true;
      fresh = docById(v.docId);
      if (!fresh) return;
      if (fresh.status !== 'draft') {
        paint(tab);
        showSummary(tab, fresh, calculate(fresh), true);
        return;
      }
      if (!saved) return;
      const finalSum = saved;
      if (finalSum.counted !== finalSum.total) {
        toast('تغيّر الجرد من جهاز آخر؛ أكمل المواد المتبقية ثم أعد المحاولة', 'r');
        paint(tab);
        return;
      }
      fresh.status = 'closed';
      fresh.closedAt = Date.now();
      fresh.closedBy = me() && me().name || '';
      fresh.finalSummary = finalSum;
      fresh.updatedAt = Date.now();
      await save('stocktakes', fresh);
      paint(tab);
      showSummary(tab, fresh, calculate(fresh), true);
    } finally {
      v.saving = false;
    }
  }

  async function startNew(tab) {
    const v = view(tab);
    const draft = state.stocktakes.find(d => d.type === 'annual' && +d.year === +v.year && d.status === 'draft');
    if (draft) { v.docId = draft.id; paint(tab); return; }
    const doc = newDoc(v.year);
    await save('stocktakes', doc);
    v.docId = doc.id;
    v.mode = 'annual';
    v.filter = 'all';
    v.query = '';
    v.singleProductId = '';
    paint(tab);
    focusAdd(tab);
    toast(`بدأ جرد سنة ${v.year}`, 'b');
  }

  function showHistory(tab) {
    const v = view(tab);
    const docs = state.stocktakes.filter(d => d.type === 'annual').sort((a, b) => (+b.year || 0) - (+a.year || 0) || (+b.updatedAt || 0) - (+a.updatedAt || 0));
    const list = h('div', { class: 'st-history-list' });
    if (!docs.length) list.append(h('div', { class: 'empty-note' }, 'لا يوجد سجل جرد بعد'));
    docs.forEach(doc => {
      const sum = calculate(doc);
      list.append(h('button', { class: 'st-history-item' + (doc.id === v.docId ? ' active' : ''), onclick: () => {
        v.docId = doc.id; v.year = +doc.year; v.mode = 'annual'; m.close(); paint(tab);
      } },
        h('span', { class: 'st-history-year', html: icon('paper') }, h('b', {}, `جرد ${doc.year}`), h('small', {}, doc.status === 'draft' ? 'مسودة جارية' : 'منتهٍ')),
        h('span', {}, `${fmt(sum.counted)} / ${fmt(sum.total)} مادة مختارة`, h('small', {}, doc.savedAt ? `آخر حفظ ${fmtDate(doc.savedAt)}` : 'لم يُحفظ بعد')),
        h('span', { class: `badge ${doc.status === 'draft' ? 'g' : 'n'}` }, doc.status === 'draft' ? 'متابعة' : 'عرض')));
    });
    const m = openModal({
      title: 'سجل الجرد السنوي', icon: 'history', wide: true,
      body: h('div', {}, list, h('div', { class: 'st-history-foot' }, h('button', { class: 'btn b', onclick: () => { m.close(); startNew(tab); } }, h('span', { html: icon('plus') }), `جرد جديد لسنة ${v.year}`))),
      actions: [{ label: 'إغلاق', cls: 'n', onClick: c => c() }],
    });
  }

  function capture(tab) {
    const v = view(tab);
    const values = {};
    tab.el.querySelectorAll('input:not([type=password]):not([type=file]),select,textarea,[contenteditable="true"]').forEach((node, index) => {
      if (node.dataset.historyField === undefined) return;
      values[index] = node.dataset.historyValue || '';
    });
    return { year: v.year, docId: v.docId, mode: v.mode, filter: v.filter, cartFilter: v.cartFilter, query: v.query, singleProductId: v.singleProductId, values };
  }
  async function restore(tab, saved) {
    const v = view(tab);
    if (!saved || typeof saved !== 'object') return;
    ['year','docId','mode','filter','cartFilter','query','singleProductId'].forEach(key => { if (saved[key] !== undefined) v[key] = saved[key]; });
    const doc = v.docId && docById(v.docId);
    if (!doc) { await render(tab); return; }
    renderCurrent(tab);
    tab.el.querySelectorAll('input:not([type=password]):not([type=file]),select,textarea,[contenteditable="true"]').forEach((node, index) => {
      if (node.dataset.historyField === undefined || saved.values?.[index] === undefined) return;
      node.dataset.historyValue = saved.values[index];
    });
  }
  function needsFlush(tab) {
    const v = views.get(tab);
    return !!v && !!v.saveTimer;
  }
  function discardView(tab) {
    const v = views.get(tab);
    if (!v) return;
    clearTimeout(v.saveTimer);
    v.saveTimer = 0;
    views.delete(tab);
  }
  function dispose(tab, persist = true) {
    const v = views.get(tab);
    if (!v) return;
    clearTimeout(v.saveTimer);
    v.saveTimer = 0;
    if (!persist) { discardView(tab); return; }
    const doc = v.docId && docById(v.docId);
    return Promise.resolve(doc ? save('stocktakes', doc).catch(e => console.warn('stocktake dispose:', e)) : null)
      .finally(() => discardView(tab));
  }
  return { render, paint, sync, dispose, discardView, capture, restore, noteSale, noteStockChange, checkSales, saveDraft, calculate, flush, needsFlush };
})();
