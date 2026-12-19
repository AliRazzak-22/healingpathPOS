window.StocktakeReport = (() => {
  const array = v => Array.isArray(v) ? v : Object.values(v || {});
  const number = v => v == null || v === '' || !Number.isFinite(+v) ? null : +v;
  const round = v => Math.round(v * 100) / 100;
  const copy = v => JSON.parse(JSON.stringify(v));
  const time = line => Math.max(+line.updatedAt || 0, +line.countedAt || 0, +line.appliedAt || 0);
  const counted = line => !!line.counted && number(line.actualQty) != null;
  function preferred(a, b) {
    if (counted(a) !== counted(b)) {
      const filled = counted(a) ? a : b, empty = counted(a) ? b : a;
      const cleared = +empty.countedAt > +filled.countedAt && !!empty.countedByDevice
        && empty.countedByDevice === filled.countedByDevice && !!empty.countRevision && empty.countRevision !== filled.countRevision;
      return counted(a) ? !cleared : cleared;
    }
    return time(a) > time(b) || (time(a) === time(b) && (+a.appliedAt || 0) > (+b.appliedAt || 0));
  }
  function winningLines(doc) {
    const carts = new Map();
    array(doc.lines).forEach(line => {
      if (!line?.productId) return;
      const owner = String(line.cartId || doc.createdByDevice || 'legacy'), key = `${owner}|${line.productId}`;
      if (doc.carts?.[owner]?.deletedAt || doc.carts?.[owner]?.migratedTo || +(doc.removedLines?.[key] || 0) > time(line)) return;
      const previous = carts.get(key);
      if (!previous || preferred(line, previous)) carts.set(key, line);
    });
    const products = new Map();
    [...carts.values()].sort((a, b) => (+a.countedAt || +a.updatedAt || Number.MAX_SAFE_INTEGER) - (+b.countedAt || +b.updatedAt || Number.MAX_SAFE_INTEGER)
      || time(b) - time(a) || String(a.cartId || '').localeCompare(String(b.cartId || ''))).forEach(line => {
      const previous = products.get(line.productId);
      if (!previous || (counted(line) && !counted(previous))) products.set(line.productId, line);
    });
    return [...products.values()];
  }
  function period(doc, asOf) {
    const year = +doc.year || new Date(+doc.closedAt || +doc.createdAt || asOf).getFullYear();
    const halfYear = /semi|half|نصف/i.test(String(doc.type || ''));
    const half = number(doc.half || doc.semester) || (new Date(+doc.closedAt || +doc.createdAt || asOf).getMonth() < 6 ? 1 : 2);
    const start = number(doc.periodStart) || new Date(year, halfYear && half === 2 ? 6 : 0, 1).getTime();
    const boundary = number(doc.periodEnd) || new Date(year, halfYear && half === 1 ? 6 : 12, 1).getTime() - 1;
    return { year, halfYear, half, start, end: Math.min(boundary, asOf) };
  }
  function transactionDate(doc, purchase = false) {
    if (purchase && number(doc.invoiceTs) > 0) return +doc.invoiceTs;
    if (number(doc.ts) > 0) return +doc.ts;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(purchase && doc.invoiceDate || doc.date || ''));
    return match ? new Date(+match[1], +match[2] - 1, +match[3]).getTime() : null;
  }
  function transactions(data, range) {
    const notes = [], records = { sales: [], purchases: [], bonuses: [] };
    for (const store of Object.keys(records)) {
      let undated = 0;
      array(data[store]).filter(d => d && !d.deleted).forEach(d => {
        const at = store === 'bonuses' ? number(d.createdAt) : transactionDate(d, store === 'purchases');
        if (!(at > 0)) { undated++; return; }
        if (at < range.start || at > range.end) return;
        if (store === 'bonuses') {
          const purchase = array(data.purchases).find(p => p.id === d.purchaseId);
          if (purchase?.deleted) { notes.push('استُبعد بونص مرتبط بقائمة شراء محذوفة.'); return; }
          records.bonuses.push({ id: d.id, productId: d.productId || '', purchaseId: d.purchaseId || '', createdAt: at,
            bonusQtyBase: number(d.bonusQtyBase), buyQtyBase: number(d.buyQtyBase), buyPriceBase: number(d.buyPriceBase),
            buyPrice: number(d.buyPrice), factor: number(d.factor), meltedQtyBase: number(d.meltedQtyBase), meltedLog: copy(array(d.meltedLog)) });
        } else records[store].push({ id: d.id, type: d.type, version: +d.version || 1, ts: at,
          net: number(d.net), cost: number(d.cost), total: number(d.total), subtotal: number(d.subtotal), discount: number(d.discount),
          items: array(d.items).map(it => ({ productId: it.productId || '', qty: number(it.qty), qtyBase: number(it.qtyBase),
            unitIdx: number(it.unitIdx), unitName: it.unitName || '', cost: number(it.cost), costBase: number(it.costBase),
            buyPrice: number(it.buyPrice), sale: number(it.sale), total: number(it.total), expiry: it.expiry || '' })) });
      });
      if (undated) notes.push(`${undated} سجل بلا تاريخ في ${store === 'sales' ? 'المبيعات' : store === 'purchases' ? 'المشتريات' : 'البونص'}؛ مجاميع الفترة تشمل المؤرخ فقط.`);
    }
    return { ...records, notes: [...new Set(notes)] };
  }
  function captureOpening(data, asOf = Date.now()) {
    return { capturedAt: asOf, rows: array(data.products).filter(p => !p.deleted).map(p => ({ productId: p.id,
      quantity: number(p.stockBase), cost: number(p.purchasePriceTop) == null ? null : round(+p.purchasePriceTop / (array(p.units).reduce((f, u) => f * (+u.perNext || 1), 1) || 1)) })) };
  }
  function capture(doc, data, asOf = Date.now()) {
    const range = period(doc, asOf);
    const live = array(data.products).filter(p => !p.deleted), lines = winningLines(doc);
    return {
      schema: 1, capturedAt: asOf, period: range, currency: typeof cur === 'function' ? cur() : 'د.ع',
      pharmacy: data.settings?.pharmacyName || 'صيدلية درب الشفاء', total: live.length,
      opening: doc.reportOpening ? copy(doc.reportOpening) : null,
      rows: lines.map(line => {
        const p = array(data.products).find(p => p.id === line.productId);
        const factor = p ? array(p.units).reduce((f, u) => f * (+u.perNext || 1), 1) : null;
        return { productId: line.productId, productName: p?.brandName || '', cartId: String(line.cartId || 'legacy'),
          counted: counted(line), actual: number(line.actualQty), system: number(line.systemAtCount), countedAt: +line.countedAt || 0,
          cost: p && number(p.purchasePriceTop) != null ? round(+p.purchasePriceTop / (factor || 1)) : null,
          selling: number(p?.salePriceBase), factor, units: copy(array(p?.units)), expiryDates: copy(array(line.expiryDates)),
          movementBase: line.movementBase ? copy(line.movementBase) : null, saleEvents: copy(array(line.saleEvents)) };
      }),
      activity: transactions(data, range),
    };
  }
  function total(records, value) {
    let sum = 0;
    for (const record of array(records)) {
      const amount = value(record);
      if (amount == null || !Number.isFinite(amount)) return null;
      sum += amount;
    }
    return round(sum);
  }
  function build(doc, data, now = Date.now()) {
    const closed = doc.status === 'closed', source = doc.reportSource;
    const asOf = +source?.capturedAt || (closed ? +doc.closedAt || +doc.savedAt || +doc.updatedAt || +doc.createdAt : now) || now;
    const facts = source || (!closed ? capture(doc, data, asOf) : null);
    const range = facts?.period || period(doc, asOf);
    const values = { inventory: null, raw: null, selling: null, projected: null, before: null, shortage: null, surplus: null, net: null,
      sales: null, purchases: null, profit: null, bonus: null };
    const inventoryNotes = [], activityNotes = [];
    let selected = winningLines(doc), count = selected.filter(counted).length, all = null;
    if (facts) {
      const rows = array(facts.rows).filter(row => row.counted && row.actual != null);
      count = rows.length; all = facts.total;
      values.inventory = total(rows, row => row.cost == null ? null : row.actual * row.cost);
      values.selling = total(rows, row => row.selling == null ? null : row.actual * row.selling);
      values.before = total(rows, row => row.system == null || row.cost == null ? null : row.system * row.cost);
      values.shortage = total(rows, row => row.system == null || row.cost == null ? null : Math.max(0, row.system - row.actual) * row.cost);
      values.surplus = total(rows, row => row.system == null || row.cost == null ? null : Math.max(0, row.actual - row.system) * row.cost);
      if (!count) {
        ['inventory', 'selling', 'before', 'shortage', 'surplus'].forEach(key => { values[key] = null; });
        inventoryNotes.push('لم تُعدّ أي مادة بعد؛ الأرقام المالية ليست صفراً.');
      } else if (values.inventory == null || values.selling == null) inventoryNotes.push('توجد مواد بلا سعر محفوظ؛ لم نعرض مجموعاً مالياً ناقصاً.');
    } else {
      const summary = doc.finalSummary;
      if (summary) {
        values.inventory = number(summary.purchase); values.selling = number(summary.sales);
        values.shortage = number(summary.shortage); values.surplus = number(summary.surplus);
        count = number(summary.counted) ?? count; all = number(summary.inventoryTotal);
      }
      inventoryNotes.push('جرد قديم: القيم من الملخص المحفوظ، لا من أسعار اليوم؛ تفاصيل الأسعار التاريخية غير محفوظة.');
    }
    if (values.inventory != null && values.selling != null) values.projected = round(values.selling - values.inventory);
    if (values.shortage != null && values.surplus != null) values.net = round(values.surplus - values.shortage);
    if (!facts && values.inventory != null && values.net != null) values.before = round(values.inventory - values.net);
    const opening = facts?.opening;
    if (opening) {
      values.before = total(opening.rows, row => row.quantity == null || row.cost == null ? null : row.quantity * row.cost);
      inventoryNotes.push('قبل الجرد: كامل المخزن بأسعاره ورصيده عند بدء الجرد؛ النقص والزيادة يخصّان المواد المعدودة.');
      if (values.before == null) inventoryNotes.push('لقطة البداية تحتوي رصيداً أو سعراً غير محفوظ؛ قيمة المخزن قبل الجرد غير متاحة.');
    } else inventoryNotes.push('قبل الجرد: الرصيد المرجعي للمواد عند عدّها، لا لقطة موحّدة في أول يوم.');
    inventoryNotes.push('قيمة المواد الخام غير متاحة بدقة: رصيد المخزن لا يفصل الكمية المدفوعة المتبقية عن البونص.');
    if (!closed) inventoryNotes.push('تقرير مرحلي للمواد المعدودة فقط، بأسعار وقت العرض.');
    else if (all != null && count < all) inventoryNotes.push('القيم تخص المواد المجرودة فقط، وليست كامل المخزن.');
    const activity = facts?.activity || transactions(data, range);
    values.sales = total(activity.sales, d => d.net == null ? null : (d.type === 'return' ? -1 : 1) * d.net);
    values.purchases = total(activity.purchases, d => d.total == null ? null : (d.type === 'return' ? -1 : 1) * d.total);
    values.profit = total(activity.sales, d => d.net == null || d.cost == null ? null : (d.type === 'return' ? -1 : 1) * (d.net - d.cost));
    values.bonus = total(activity.bonuses, b => b.bonusQtyBase == null || b.buyPriceBase == null ? null : b.bonusQtyBase * b.buyPriceBase);
    activityNotes.push(...array(activity.notes));
    if (!facts && closed) activityNotes.push('نشاط الجرد القديم محسوب من السجلات المتاحة الآن؛ التعديلات والحذف اللاحق قد يغيّران المجاميع.');
    if (values.profit == null) activityNotes.push('الربح غير متاح لوجود مبيعات بلا تكلفة محفوظة.');
    if (values.bonus == null) activityNotes.push('قيمة البونص غير مكتملة لغياب سعره الأصلي أو كميته.');
    activityNotes.push('الربح قبل المصروفات. تاريخ البونص هو تاريخ تسجيل الاستلام؛ قيمته مكافئ شراء وليست مبلغاً مدفوعاً.');
    return { id: doc.id, closed, title: label(doc), asOf, period: range, currency: facts?.currency || (typeof cur === 'function' ? cur() : 'د.ع'),
      pharmacy: facts?.pharmacy || data.settings?.pharmacyName || 'صيدلية درب الشفاء', counted: count, total: all, values,
      inventoryNotes, activityNotes, openingCaptured: !!opening, saleCount: array(activity.sales).length, purchaseCount: array(activity.purchases).length };
  }
  const definitions = [
    'قيمة المخزن: العدد الفعلي المجرود × تكلفة الوحدة المحفوظة وقت التقرير؛ لا تُستبدل بأسعار اليوم في الجرد المغلق.',
    'المواد الخام: قيمة الكمية المشتراة المتبقية بسعرها الأصلي قبل تذويب البونص. لا تُستنتج الكمية المدفوعة من الرصيد المختلط بالبونص.',
    'قيمة البيع: العدد الفعلي × سعر بيع الوحدة. الربح المتوقع = قيمة البيع − قيمة المخزن، قبل المصروفات.',
    'قبل الجرد: في الجردات الجديدة لقطة كامل المخزن ورصيده وأسعاره عند البداية؛ في القديم رصيد النظام المرجعي للمواد عند عدّها × تكلفتها، وليس لقطة أول يوم.',
    'المجهول = قيمة النقص، والزائد = قيمة الزيادة، وصافي الفرق = الزائد − المجهول؛ لنفس المواد المجرودة.',
    'نشاط الفترة يتبع تاريخ الفاتورة؛ تُخصم الإرجاعات وتُستبعد السجلات المحذوفة. الربح المحقق إجمالي ربح المبيعات وليس صافي الربح بعد المصروفات.',
    'تصميم التقرير وحساباته تُطبّق عند الفتح على كل الجردات؛ بيانات المصدر المالية للجرد المغلق تُحفظ مستقلة عن شكل الصفحات.',
  ];
  const label = doc => `${/semi|half|نصف/i.test(String(doc.type || '')) ? 'جرد نصف سنوي' : 'جرد سنوي'} ${doc.year || new Date(+doc.createdAt || Date.now()).getFullYear()}`;
  const metrics = [
    { key: 'inventory', name: 'القيمة المالية للمخزن', note: 'قيمة الموجود فعلياً بتكلفة الشراء', cls: 'is-hero' },
    { key: 'raw', name: 'القيمة المالية للمواد الخام', note: 'المشتراة فقط · قبل تذويب البونص' },
    { key: 'selling', name: 'القيمة المالية لبيع المخزن', note: 'قيمة البيع التقديرية للموجود' },
    { key: 'projected', name: 'الأرباح المتوقعة', note: 'قيمة البيع ناقص تكلفة المخزن', cls: 'is-profit' },
    { key: 'before', name: 'قيمة المخزن قبل الجرد', note: 'الرصيد المرجعي للمواد المجرودة' },
    { key: 'shortage', name: 'المال المجهول', note: 'قيمة النقص في المخزون', cls: 'is-negative' },
    { key: 'surplus', name: 'المال الزائد', note: 'قيمة الزيادة في المخزون' },
    { key: 'net', name: 'صافي الفرق', note: 'الزائد − المجهول' },
    { key: 'sales', name: 'قيمة المبيعات خلال الفترة', note: 'صافي المبيعات بعد إرجاع البيع' },
    { key: 'purchases', name: 'قيمة المشتريات خلال الفترة', note: 'صافي المشتريات بعد إرجاع الشراء' },
    { key: 'profit', name: 'قيمة الربح المحقق', note: 'إجمالي ربح البيع · قبل المصروفات' },
    { key: 'bonus', name: 'قيمة البونص المحصّل', note: 'قيمة البونص المستلم بسعر الشراء الأصلي', cls: 'is-gold' },
  ];
  const metricName = (meta, report) => meta.name.replace('خلال الفترة', report.period.halfYear ? 'خلال نصف السنة' : 'خلال السنة');
  const metricNote = (meta, report) => meta.key === 'before' && report.openingCaptured ? 'كامل المخزن عند بدء الجرد' : meta.note;
  function metricNode(meta, report) {
    const value = report.values[meta.key], negative = value != null && value < 0;
    const text = value == null ? 'غير متاح' : format(value, meta.key === 'net');
    const num = h('b', { dir: 'ltr', 'data-sr-number': meta.key, 'aria-label': text }, text);
    if (text.length > 12) num.style.setProperty('--sr-size', 'clamp(22px,2.5vw,38px)');
    return h('div', { class: `st-report-metric ${meta.cls || ''} ${negative ? 'is-negative' : ''}`, 'data-sr-metric': meta.key },
      h('div', {}, h('label', {}, metricName(meta, report)), h('p', {}, metricNote(meta, report))),
      h('div', { class: 'st-report-value' }, num, value == null ? null : h('small', {}, report.currency)));
  }
  const format = (v, signed = false) => `${v < 0 ? '−' : signed && v > 0 ? '+' : ''}${new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(Math.abs(v))}`;
  const displayDate = ts => new Intl.DateTimeFormat('ar-IQ', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(ts));
  function slideNode(report, page) {
    const heading = page === 0 ? 'صورة المخزن المالية' : 'حصاد الفترة المالية';
    const slide = h('section', { class: 'st-report-slide', 'aria-label': heading, 'data-sr-slide': page },
      h('header', { class: 'st-report-heading' },
        h('div', {}, h('div', { class: 'st-report-eyebrow' }, report.pharmacy), h('h2', {}, heading),
          h('p', {}, `${report.title} · ${displayDate(report.period.start)} — ${displayDate(report.period.end)}`)),
        h('span', { class: 'st-report-folio', 'aria-hidden': 'true' }, page === 0 ? '01' : '02')));
    if (page === 0) slide.append(
      h('div', { class: 'st-report-finances' }, metrics.slice(0, 4).map(m => metricNode(m, report))),
      h('div', { class: 'st-report-variance' }, metrics.slice(4, 8).map(m => metricNode(m, report))));
    else slide.append(h('div', { class: 'st-report-activity' }, metrics.slice(8).map(m => metricNode(m, report))));
    slide.append(h('div', { class: 'st-report-caption' },
      h('strong', {}, page === 0 ? `${report.counted} مادة مجرودة${report.total == null ? '' : ` من ${report.total}`} · ${report.closed ? 'جرد مغلق' : 'تقرير مرحلي'}` : `${report.saleCount} فاتورة بيع وإرجاع · ${report.purchaseCount} قائمة شراء وإرجاع`),
      h('span', {}, `البيانات حتى ${displayDate(report.asOf)} · ${page + 1} / 2`)));
    const notices = page === 0 ? report.inventoryNotes : report.activityNotes;
    if (notices.length) slide.append(h('div', { class: 'st-report-notice', role: 'note' }, notices.join(' ')));
    return slide;
  }
  function animate(stage, report, page, motions) {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const nodes = [...stage.querySelectorAll('[data-sr-metric]')];
    nodes.forEach((node, i) => {
      const animation = node.animate([{ opacity: 0, transform: 'translateY(16px)' }, { opacity: 1, transform: 'translateY(0)' }],
        { duration: 700, delay: i * 170, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'backwards' });
      motions.push(animation);
    });
    const start = performance.now();
    function frame(now) {
      nodes.forEach((node, i) => {
        const key = node.dataset.srMetric, value = report.values[key];
        if (value == null) return;
        const t = Math.min(1, Math.max(0, (now - start - i * 170) / 1100));
        node.querySelector('[data-sr-number]').textContent = format(round(value * (1 - (1 - t) ** 3)), key === 'net');
      });
      if (now - start < nodes.length * 170 + 1100) motions.frame = requestAnimationFrame(frame);
    }
    motions.frame = requestAnimationFrame(frame);
  }
  function stop(motions) {
    cancelAnimationFrame(motions.frame);
    motions.splice(0).forEach(a => a.cancel());
  }
  function open() {
    const docs = array(state.stocktakes).filter(d => d && !d.deleted && (d.type === 'annual' || /semi|half|نصف/i.test(String(d.type || ''))))
      .sort((a, b) => (+b.createdAt || +b.closedAt || +b.updatedAt || 0) - (+a.createdAt || +a.closedAt || +a.updatedAt || 0));
    const root = h('div', { class: 'st-report' });
    let page = 0, report, current = docs[0], modal, sharing = false;
    const motions = [], focusBefore = document.activeElement;
    const keydown = e => {
      if (e.key === 'Escape' && !sharing) { e.preventDefault(); e.stopPropagation(); modal.close(); }
      if (e.key === 'Tab') {
        const focusable = [...modal.box.querySelectorAll('button:not([disabled]),select,summary')].filter(el => !el.hidden);
        const first = focusable[0], last = focusable.at(-1);
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    modal = openModal({ title: 'تقرير الجرد', icon: 'report', xwide: true, noPad: true, body: root,
      onClose: () => { stop(motions); document.removeEventListener('keydown', keydown, true); focusBefore?.focus(); } });
    modal.box.classList.add('st-report-modal');
    modal.box.querySelector('.modal-close').setAttribute('aria-label', 'إغلاق تقرير الجرد');
    modal.box.setAttribute('role', 'dialog'); modal.box.setAttribute('aria-modal', 'true'); modal.box.setAttribute('aria-label', 'تقرير الجرد');
    document.addEventListener('keydown', keydown, true);
    if (!docs.length) {
      root.append(h('div', { class: 'st-report-empty' }, h('span', { html: icon('report') }), h('h2', {}, 'لا يوجد جرد لعرض تقريره بعد'), h('p', {}, 'ابدأ الجرد أولاً، وستظهر هنا تقارير كل الجردات.')));
      modal.box.querySelector('.modal-close').focus();
      return modal;
    }
    const picker = h('select', { 'aria-label': 'اختيار تقرير جرد', 'data-sr-picker': '' }, docs.map(d =>
      h('option', { value: d.id }, `${label(d)} · ${d.status === 'closed' ? 'منتهٍ' : 'مسودة'} · ${displayDate(+d.closedAt || +d.createdAt || Date.now())}`)));
    const status = h('span', { class: 'st-report-status', 'aria-live': 'polite' });
    const stage = h('div', { class: 'st-report-stage' });
    const previous = h('button', { class: 'btn n', 'data-sr-prev': '', onclick: () => { if (page > 0) { page--; paint(); } } }, 'السابق');
    const next = h('button', { class: 'btn g', 'data-sr-next': '', onclick: () => { if (page === 0) { page++; paint(); } } }, 'التالي');
    const share = h('button', { class: 'btn g', 'data-sr-share': '', onclick: async () => {
      sharing = true; share.disabled = true; picker.disabled = true;
      share.textContent = 'تجهيز صور التقرير…';
      try { await shareReport(report); }
      catch (e) { if (e.name !== 'AbortError') toast('تعذّر تجهيز صور التقرير: ' + (e.message || e), 'r'); }
      finally { sharing = false; share.disabled = false; picker.disabled = false; share.textContent = 'مشاركة التقرير'; }
    } }, h('span', { html: icon('paper') }), 'مشاركة التقرير');
    const steps = ['المخزن والفروقات', 'نشاط الفترة'].map((name, index) => h('button', { class: 'st-report-step', 'data-sr-step': index,
      onclick: () => { page = index; paint(); } }, name));
    const foundation = h('button', { class: 'btn n', onclick: () => {
      const details = stage.querySelector('.st-report-foundations');
      if (details) { details.remove(); return; }
      stage.append(h('details', { class: 'st-report-foundations', open: true }, h('summary', {}, 'أسس الحساب ودقة البيانات'), h('ul', {}, definitions.map(s => h('li', {}, s)))));
    } }, 'أسس الحساب');
    root.append(h('div', { class: 'st-report-toolbar' }, h('label', { class: 'st-report-picker' }, 'اختر الجرد', picker), status), stage,
      h('footer', { class: 'st-report-footer' }, h('div', { class: 'st-report-nav' }, steps), h('div', { class: 'st-report-nav' }, foundation, previous, next, share)));
    function paint() {
      stop(motions);
      report = build(current, state);
      stage.replaceChildren(slideNode(report, page)); stage.scrollTop = 0;
      status.textContent = report.closed ? 'بيانات الجرد المحفوظة' : 'تقرير مرحلي · الجرد مستمر';
      previous.hidden = page === 0; next.hidden = page === 1; share.hidden = page === 0;
      steps.forEach((button, i) => { if (i === page) button.setAttribute('aria-current', 'step'); else button.removeAttribute('aria-current'); });
      animate(stage, report, page, motions);
    }
    picker.addEventListener('change', () => { current = docs.find(d => d.id === picker.value); page = 0; paint(); });
    paint(); picker.focus();
    return modal;
  }
  async function pageImage(report, page) {
    await document.fonts.ready;
    const canvas = document.createElement('canvas'); canvas.width = 1920; canvas.height = 1080;
    const ctx = canvas.getContext('2d'), W = canvas.width;
    const background = ctx.createLinearGradient(0, 0, W, 1080); background.addColorStop(0, '#fffdf7'); background.addColorStop(1, '#eaf4ef');
    ctx.fillStyle = background; ctx.fillRect(0, 0, W, 1080); ctx.direction = 'rtl';
    function text(s, x, y, size, color, weight = 700, max = 1700, numeric = false) {
      ctx.direction = numeric ? 'ltr' : 'rtl';
      ctx.fillStyle = color; ctx.font = `${weight} ${size}px Cairo, 'Segoe UI', sans-serif`; ctx.textAlign = 'right'; ctx.fillText(s, x, y, max);
    }
    function box(x, y, width, height, fill, stroke) {
      ctx.beginPath(); ctx.roundRect(x, y, width, height, 20); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = stroke; ctx.lineWidth = 1.5; ctx.stroke();
    }
    text(report.pharmacy, 1810, 76, 24, '#99713b');
    text(page === 0 ? 'صورة المخزن المالية' : 'حصاد الفترة المالية', 1810, 143, 48, '#173b37', 900);
    text(`${report.title} · ${displayDate(report.period.start)} — ${displayDate(report.period.end)}`, 1810, 193, 23, '#60736f');
    text(page === 0 ? '01' : '02', 145, 135, 72, '#b0c5b8', 400, 110);
    function card(meta, x, y, width, height, hero = false, strip = false) {
      const value = report.values[meta.key];
      const fill = hero ? '#e5f2e9' : meta.key === 'profit' || meta.key === 'projected' || meta.key === 'sales' ? '#edf5ff' : meta.key === 'bonus' ? '#fbf5e8' : '#ffffffd9';
      if (!strip) box(x, y, width, height, fill, '#cbded2');
      if (meta.key === 'projected') {
        text(metricName(meta, report), x + width - 28, y + 62, 27, '#526f62', 800, width / 2 - 40);
        text(metricNote(meta, report), x + width - 28, y + 107, 18, '#60736f', 600, width / 2 - 40);
        text(value == null ? 'غير متاح' : format(value), x + width / 2 - 24, y + 85, 62, value < 0 ? '#b8404b' : '#285e96', 900, width / 2 - 50, value != null);
        if (value != null) text(report.currency, x + width / 2 - 24, y + 124, 18, '#60736f');
        return;
      }
      text(metricName(meta, report), x + width - 28, y + 48, hero ? 29 : 25, '#526f62', 800, width - 56);
      const color = value < 0 || meta.key === 'shortage' ? '#b8404b' : meta.key === 'bonus' ? '#99713b' : '#117466';
      text(value == null ? 'غير متاح' : format(value, meta.key === 'net'), x + width - 28, y + (hero ? 166 : strip ? 105 : 132), hero ? 82 : strip ? 43 : 62, color, 900, width - 56, value != null);
      if (value != null) text(report.currency, x + width - 30, y + (hero ? 211 : strip ? 138 : 173), 18, '#60736f');
      text(metricNote(meta, report), x + width - 28, y + height - 26, 18, '#60736f', 600, width - 56);
    }
    if (page === 0) {
      card(metrics[0], 1190, 244, 630, 410, true);
      card(metrics[1], 645, 244, 525, 232); card(metrics[2], 100, 244, 525, 232);
      card(metrics[3], 100, 496, 1070, 158);
      ctx.strokeStyle = '#cadcd1'; ctx.beginPath(); ctx.moveTo(100, 685); ctx.lineTo(1820, 685); ctx.stroke();
      metrics.slice(4, 8).forEach((m, i) => card(m, 1390 - i * 430, 704, 430, 191, false, true));
    } else metrics.slice(8).forEach((m, i) => card(m, i % 2 ? 100 : 980, i < 2 ? 245 : 546, 840, 278));
    const notices = page === 0 ? report.inventoryNotes : report.activityNotes;
    if (notices.length) {
      box(100, 920, 1720, 64, '#f6efdf', '#e6d7b9');
      text(notices.join(' '), 1796, 960, 18, '#765b32', 600, 1670);
    }
    text(page === 0 ? `${report.counted} مادة مجرودة${report.total == null ? '' : ` من ${report.total}`} · ${report.closed ? 'جرد مغلق' : 'تقرير مرحلي'}` : `${report.saleCount} فاتورة بيع وإرجاع · ${report.purchaseCount} قائمة شراء وإرجاع`, 1810, 1030, 21, '#173b37');
    text(`البيانات حتى ${displayDate(report.asOf)} · ${page + 1} / 2`, 650, 1030, 21, '#60736f');
    return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('لم يتم إنشاء صورة التقرير')), 'image/png'));
  }
  async function shareReport(report) {
    const images = await Promise.all([pageImage(report, 0), pageImage(report, 1)]);
    const files = images.map((blob, i) => new File([blob], `stocktake-${report.period.year}-${report.id}-${i + 1}.png`, { type: 'image/png' }));
    if (navigator.canShare?.({ files })) {
      await navigator.share({ title: report.title, files });
      return;
    }
    for (const file of files) {
      const url = URL.createObjectURL(file), a = h('a', { href: url, download: file.name });
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
    toast('جُهّزت صورتا التقرير للتنزيل بجودة عالية؛ يمكنك مشاركتهما بعد الحفظ', 'g');
  }
  return { open, winningLines, captureOpening, capture, build, period, pageImage };
})();
