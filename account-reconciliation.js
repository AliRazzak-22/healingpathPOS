window.AccountReconciliation = (() => {
  const VERSION = 1;
  const EPS = 0.005;
  const r2 = value => Math.round((Number(value) || 0) * 100) / 100;
  const near = (a, b) => Math.abs(r2(a) - r2(b)) < EPS;
  const num = value => {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
    if (typeof value === 'number') return Number.isFinite(value) ? r2(value) : null;
    let text = String(value).trim().replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
      .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
      .replace(/[٫٬,]/g, m => m === '٫' ? '.' : '').replace(/\s/g, '');
    const negative = /^\(.*\)$/.test(text);
    if (negative) text = text.slice(1, -1);
    const matches = text.match(/-?\d+(?:\.\d+)?/g);
    if (!matches || !matches.length) return null;
    const parsed = Number(matches[matches.length - 1]);
    return Number.isFinite(parsed) ? r2(negative ? -parsed : parsed) : null;
  };
  const label = value => String(value == null ? '' : value).trim();
  const debt = (invoice, kind = 'previousDebt') => {
    if (!invoice) return null;
    const keys = kind === 'currentDebt'
      ? ['currentDebt', 'current_debt', 'debtAfter', 'debt_after', 'newDebt', 'totalDebt']
      : ['previousDebt', 'previous_debt', 'oldDebt', 'old_debt', 'previousBalance', 'priorDebt', 'debtBefore'];
    for (const key of keys) {
      const value = num(invoice[key]);
      if (value !== null) return value;
    }
    return null;
  };
  const eventTs = doc => Number(doc && (doc.invoiceTs || doc.ts)) || Number(doc && doc.ts) || 0;
  const stableOrder = (a, b) => eventTs(a) - eventTs(b) || String(a.id || '').localeCompare(String(b.id || ''));
  const referenceOf = (invoice, input) => {
    const ts = Number(input.referenceTs || invoice.referenceTs || invoice.invoiceTs || invoice.ts);
    return { referenceTs: Number.isFinite(ts) && ts > 0 ? ts : Date.now(),
      basis: input.referenceTs || invoice.referenceTs || invoice.invoiceTs ? 'invoice' : 'saved' };
  };
  const lineQtyBase = line => Math.max(0, Number(line && line.qtyBase) || 0);
  const unitFactor = (product, index) => {
    const units = product && Array.isArray(product.units) ? product.units : [];
    return units.slice(Math.max(0, Number(index) || 0)).reduce((value, unit) => value * (Number(unit && unit.perNext) || 1), 1) || 1;
  };
  const cents = value => Math.round(r2(value) * 100);
  const amountFromCents = value => r2(value / 100);
  /* سلسلة الدين المطبوع أصدق من تاريخ الورقة: الماسح قد يقرأ التاريخ معكوساً بين قائمتين،
     بينما الدين السابق/الحالي المطبوعان لا يكذبان — القائمة الأقدم دينها السابق أصغر. */
  const chainBefore = (doc, ref, refTs) => {
    const printed = debt(ref, 'previousDebt');
    const docPrinted = debt(doc, 'previousDebt');
    if (printed === null || docPrinted === null) return null;
    if (doc.id && ref.id && doc.id === ref.id) return false;
    const docAfter = debt(doc, 'currentDebt');
    if (docAfter !== null && near(docAfter, printed)) return true;   /* سابق مباشر: دينه الحالي = دين الورقة السابق */
    const gap = r2(docPrinted - printed);
    if (gap < -EPS) return true;
    if (gap > EPS) return false;
    return eventTs(doc) < (Number(refTs) || eventTs(ref));           /* تعادل السلسلة (استرجاع أعاد الرصيد) يُحسم بالتاريخ */
  };
  const tsBefore = (doc, beforeTs, afterTs) =>
    (!Number.isFinite(beforeTs) || eventTs(doc) < beforeTs) && (!Number.isFinite(afterTs) || eventTs(doc) > afterTs);
  const includeDoc = (doc, options) => {
    const chained = options.refDoc ? chainBefore(doc, options.refDoc, options.refTs) : null;
    if (chained !== null) {
      if (!chained) return false;
      if (options.afterDoc) return chainBefore(doc, options.afterDoc) === false;
      return true;
    }
    return tsBefore(doc, Number(options.beforeTs), Number(options.afterTs));
  };
  const beforeInvoice = (doc, invoice, referenceTs) => {
    const chained = chainBefore(doc, invoice, referenceTs);
    return chained === null ? eventTs(doc) < referenceTs : chained;
  };
  const lineCostBase = (line, product) => {
    const direct = num(line && line.costBase);
    if (direct !== null && direct >= 0) return direct;
    const qty = lineQtyBase(line);
    if (qty > 0 && Number(line && line.total) > 0) return Number(line.total) / qty;
    const factor = product && product.units && Number(product.units[line.unitIdx] && product.units[line.unitIdx].perNext) || 1;
    return Math.max(0, Number(line && line.buyPrice) || 0) / factor;
  };
  function events(supplierId, purchases, payments, options = {}) {
    const before = Number(options.beforeTs);
    const after = Number(options.afterTs);
    const excludeId = options.excludeId || null;
    const rows = [];
    for (const doc of purchases || []) {
      if (!doc || doc.deleted || doc.supplierId !== supplierId || doc.id === excludeId) continue;
      if (!includeDoc(doc, options)) continue;
      const credit = doc.pay !== 'cash';
      const amount = credit ? r2(doc.type === 'return' ? -Number(doc.total || 0) : Number(doc.total || 0)) : 0;
      rows.push({ key: 'purchase:' + doc.id, kind: doc.type === 'return' ? 'buyret' : 'buy', doc, effect: amount, eventTs: eventTs(doc) });
    }
    for (const doc of payments || []) {
      if (!doc || doc.deleted || doc.supplierId !== supplierId || doc.id === excludeId) continue;
      if (Number.isFinite(before) && eventTs(doc) >= before) continue;
      if (Number.isFinite(after) && eventTs(doc) <= after) continue;
      const amount = -r2(Number(doc.amount || 0) + (doc.kind === 'payment' ? Number(doc.discount || 0) : 0));
      rows.push({ key: 'payment:' + doc.id, kind: doc.kind === 'deposit' ? 'deposit' : 'pay', doc, effect: amount, eventTs: eventTs(doc) });
    }
    return rows.sort((a, b) => stableOrder(a.doc, b.doc));
  }
  function balance(supplierId, purchases, payments, options = {}) {
    const rows = events(supplierId, purchases, payments, options);
    return r2(Number(options.openingDebt || 0) + rows.reduce((sum, row) => sum + row.effect, 0));
  }
  function eventText(row) {
    const doc = row.doc;
    if (row.kind === 'buyret') return `استرجاع شراء${doc.listNum ? ' قائمة ' + doc.listNum : ''}`;
    if (row.kind === 'buy') return `قائمة شراء${doc.listNum ? ' رقم ' + doc.listNum : ''}`;
    if (row.kind === 'deposit') return 'إيداع للمذخر';
    return `تسديد${doc.discount ? ' مع خصم' : ''}`;
  }
  function sourceLinesForReturn(returnDoc, returnLine, purchases, products, limit = 4) {
    const candidates = (purchases || []).filter(doc => doc && !doc.deleted && doc.type === 'purchase' &&
      doc.supplierId === returnDoc.supplierId && eventTs(doc) < eventTs(returnDoc));
    candidates.sort((a, b) => stableOrder(b, a));
    const out = [];
    for (const doc of candidates) {
      const lines = (doc.items || []).map((line, index) => ({ line, index }))
        .filter(entry => entry.line.productId === returnLine.productId && lineQtyBase(entry.line) > 0)
        .sort((a, b) => lineQtyBase(b.line) - lineQtyBase(a.line) || stableOrder(b, a));
      for (const entry of lines) {
        const product = (products || []).find(p => p.id === returnLine.productId);
        out.push({ doc, line: entry.line, lineIndex: entry.index, costBase: lineCostBase(entry.line, product) });
        if (out.length >= limit) return out;
      }
    }
    return out;
  }
  function sourcePurchase(returnDoc, returnLine, purchases, products) {
    return sourceLinesForReturn(returnDoc, returnLine, purchases, products, 1)[0] || null;
  }
  function returnedQuantityByProduct(supplierId, purchases, referenceTs, excludeId) {
    const counts = new Map();
    for (const doc of purchases || []) {
      if (!doc || doc.deleted || doc.type !== 'return' || doc.supplierId !== supplierId) continue;
      if (doc.id === excludeId || eventTs(doc) >= referenceTs) continue;
      for (const line of doc.items || []) {
        const qty = lineQtyBase(line);
        if (qty <= EPS) continue;
        counts.set(line.productId, r2((counts.get(line.productId) || 0) + qty));
      }
    }
    return counts;
  }
  function returnableSources(input) {
    const counts = returnedQuantityByProduct(input.supplier.id, input.purchases, input.referenceTs, input.invoice && input.invoice.id);
    const docs = (input.purchases || []).filter(doc => doc && !doc.deleted && doc.type === 'purchase' &&
      doc.supplierId === input.supplier.id && eventTs(doc) < input.referenceTs && doc.id !== (input.invoice && input.invoice.id))
      .sort((a, b) => stableOrder(b, a)).slice(0, 80);
    const out = [];
    for (const doc of docs) {
      for (let index = 0; index < (doc.items || []).length; index++) {
        const line = doc.items[index];
        const qty = lineQtyBase(line);
        if (qty <= EPS) continue;
        const product = (input.products || []).find(p => p.id === line.productId);
        const costBase = lineCostBase(line, product);
        if (!(costBase > EPS)) continue;
        const availableQtyBase = r2(Math.max(0, qty - (counts.get(line.productId) || 0)));
        if (availableQtyBase <= EPS) continue;
        out.push({ docId: doc.id, doc, line, lineIndex: index, sourceListNum: doc.listNum || null, eventTs: eventTs(doc),
          productId: line.productId, name: line.name || (product && product.brandName) || 'صنف', unitIdx: line.unitIdx || 0,
          unitName: line.unitName || '', expiry: line.expiry || '', costBase: r2(costBase), availableQtyBase,
          factor: unitFactor(product, line.unitIdx) });
        if (out.length >= 120) return out;
      }
    }
    return out;
  }
  const boundedPlanKey = items => items.map(item => `${item.docId}:${item.lineIndex}:${item.qtyBase}`).sort().join('+');
  const subsetPlanKey = items => items.map(item => String(item.id ?? item.docId ?? item.label ?? '')).sort().join('+');
  function offerPlan(states, sum, plan, maxPaths, keyFor) {
    const key = keyFor(plan);
    const paths = states.get(sum) || [];
    if (paths.some(path => keyFor(path) === key)) return states;
    paths.push(plan);
    paths.sort((a, b) => a.length - b.length || keyFor(a).localeCompare(keyFor(b)));
    if (paths.length > maxPaths) paths.length = maxPaths;
    states.set(sum, paths);
    return states;
  }
  function exactBoundedPlans(targetValue, sources, options = {}) {
    const target = cents(Math.abs(targetValue));
    const maxItems = Math.max(2, Number(options.maxItems) || 4);
    const maxResults = Math.max(1, Number(options.maxResults) || 2);
    const maxPaths = Math.max(2, Number(options.maxPaths) || 4);
    const stateLimit = Math.max(100, Number(options.stateLimit) || 12000);
    if (target <= 0 || !Array.isArray(sources) || !sources.length) return [];
    const ranked = sources.map(source => ({ ...source, unitCents: cents(source.costBase) }))
      .filter(source => source.unitCents > 0 && source.availableQtyBase > EPS)
      .sort((a, b) => b.unitCents - a.unitCents || b.eventTs - a.eventTs).slice(0, Math.max(4, Number(options.maxSources) || 40));
    const states = new Map([[0, [[]]]]);
    const results = [];
    const seen = new Set();
    for (const source of ranked) {
      const maxQty = Math.min(Math.floor(source.availableQtyBase), Math.floor(target / source.unitCents));
      if (maxQty <= 0) continue;
      const additions = [];
      for (const [sum, paths] of states) {
        for (const items of paths) {
          if (items.length >= maxItems) continue;
          for (let qty = 1; qty <= maxQty && sum + qty * source.unitCents <= target; qty++) {
            additions.push({ sum: sum + qty * source.unitCents, items: [...items, { ...source, qtyBase: r2(qty) }] });
            if (additions.length >= 18000) break;
          }
          if (additions.length >= 18000) break;
        }
        if (additions.length >= 18000) break;
      }
      for (const addition of additions) offerPlan(states, addition.sum, addition.items, maxPaths, boundedPlanKey);
      for (const solution of states.get(target) || []) {
        if (solution.length < 2) continue;
        const key = boundedPlanKey(solution);
        if (seen.has(key)) continue;
        seen.add(key);
        results.push(solution.map(item => ({ ...item, amount: amountFromCents(item.unitCents * item.qtyBase) })));
        if (results.length >= maxResults) break;
      }
      if (states.size > stateLimit || results.length >= maxResults) break;
    }
    return results;
  }
  function exactSubsetPlans(targetValue, items, options = {}) {
    const target = cents(Math.abs(targetValue));
    const sign = targetValue >= 0 ? 1 : -1;
    const maxItems = Math.max(2, Number(options.maxItems) || 4);
    const maxResults = Math.max(1, Number(options.maxResults) || 2);
    const maxPaths = Math.max(2, Number(options.maxPaths) || 4);
    if (target <= 0 || !Array.isArray(items) || !items.length) return [];
    const pool = items.map(item => ({ ...item, signedCents: cents(item.amount) }))
      .filter(item => item.signedCents * sign > 0 && Math.abs(item.signedCents) <= target)
      .sort((a, b) => Math.abs(b.signedCents) - Math.abs(a.signedCents)).slice(0, 30);
    const states = new Map([[0, [[]]]]);
    const results = [];
    const seen = new Set();
    for (const item of pool) {
      const additions = [];
      for (const [sum, paths] of states) {
        for (const chosen of paths) {
          if (chosen.length >= maxItems) continue;
          const nextSum = sum + Math.abs(item.signedCents);
          if (nextSum <= target) additions.push({ sum: nextSum, chosen: [...chosen, item] });
        }
      }
      for (const addition of additions) offerPlan(states, addition.sum, addition.chosen, maxPaths, subsetPlanKey);
      for (const solution of states.get(target) || []) {
        if (solution.length < 2) continue;
        const key = subsetPlanKey(solution);
        if (seen.has(key)) continue;
        seen.add(key);
        results.push(solution);
        if (results.length >= maxResults) break;
      }
      if (results.length >= maxResults || states.size > 12000) break;
    }
    return results;
  }
  function candidatesFor(input) {
    const { supplier, invoice, purchases, payments, products, expectedBefore, difference, timeline, residual } = input;
    const referenceTs = input.referenceTs;
    const out = [];
    const seenCandidate = new Set();
    const candidateIdentity = candidate => {
      const items = (candidate.items || []).map(item => `${item.sourceDocId || item.docId || ''}:${item.sourceLineIndex ?? item.lineIndex ?? ''}:${item.productId || ''}:${item.qtyBase ?? ''}:${item.costBase ?? ''}`).sort().join('+');
      return [candidate.type, candidate.docId || '', (candidate.docIds || []).slice().sort().join('+'), candidate.lineIndex ?? '',
        candidate.sourceDocId || '', candidate.sourceListNum ?? '', items, cents(candidate.amount)].join('|');
    };
    const add = candidate => {
      if (!candidate || candidate.amount === undefined) return;
      const identity = candidateIdentity(candidate);
      if (seenCandidate.has(identity)) return;
      seenCandidate.add(identity);
      candidate.id = identity;
      candidate.score = near(candidate.amount, residual) ? 100 : near(candidate.amount, difference) ? 90 : 35;
      candidate.confidence = candidate.score === 100 ? 'high' : candidate.score === 90 ? 'medium' : 'low';
      out.push(candidate);
    };
    for (const row of timeline) {
      add({ type: 'timeline', title: eventText(row), detail: `أثر مسجل في كشف الحساب: ${row.effect >= 0 ? '+' : ''}${r2(row.effect)} ${input.currency || ''}`.trim(),
        amount: row.effect, docId: row.doc.id, kind: row.kind });
    }
    const returnDocs = (purchases || []).filter(doc => doc && !doc.deleted && doc.type === 'return' &&
      doc.supplierId === supplier.id && beforeInvoice(doc, invoice, referenceTs)).sort((a, b) => stableOrder(b, a));
    for (const doc of returnDocs) {
      if (doc.pay !== 'cash') {
        add({ type: 'duplicate-return', title: `احتمال تكرار استرجاع شراء${doc.listNum ? ' رقم ' + doc.listNum : ''}`,
          detail: 'حذف هذا الاسترجاع أو تصحيحه يرفع دين النظام بمقدار قيمته؛ راجع ورقة المذخر قبل أي حذف.', amount: r2(Number(doc.total || 0)), docId: doc.id });
      }
      for (let index = 0; index < (doc.items || []).length; index++) {
        const line = doc.items[index];
        const sources = sourceLinesForReturn(doc, line, purchases, products, 4);
        if (!sources.length) continue;
        const source = sources[0];
        const recordedCost = lineCostBase(line, (products || []).find(p => p.id === line.productId));
        const qty = lineQtyBase(line);
        if (doc.pay !== 'cash' && qty > 0) {
          add({ type: 'return-price', title: `فرق سعر ارتجاع «${line.name || 'صنف'}»`,
            detail: `سعر الشراء السابق ${r2(source.costBase)} والمرتجع المسجل ${r2(recordedCost)} لكل وحدة صغرى. تصحيح السعر إلى سعر الشراء يغيّر الدين بمقدار الفرق.`,
            amount: r2((recordedCost - source.costBase) * qty), docId: doc.id, lineIndex: index, productId: line.productId,
            costBase: r2(source.costBase), qtyBase: qty, sourceListNum: source.doc.listNum, sourceDocId: source.doc.id });
          const purchaseQty = lineQtyBase(source.line);
          const missingQty = purchaseQty - qty;
          if (missingQty > EPS) add({ type: 'return-qty', title: `عدد ارتجاع ناقص لـ «${line.name || 'صنف'}»`,
            detail: `المسجل ${r2(qty)} والشراء السابق ${r2(purchaseQty)} وحدة صغرى. الناقص ${r2(missingQty)} وقد يفسر انخفاض دين المذخر.`,
            amount: r2(-missingQty * source.costBase), docId: doc.id, lineIndex: index, productId: line.productId,
            qtyBase: r2(purchaseQty), missingQtyBase: r2(missingQty), costBase: r2(source.costBase), sourceListNum: source.doc.listNum, sourceDocId: source.doc.id });
          if (qty > purchaseQty) add({ type: 'return-qty', title: `عدد ارتجاع زائد لـ «${line.name || 'صنف'}»`,
            detail: `المسجل ${r2(qty)} والشراء السابق ${r2(purchaseQty)} وحدة صغرى. الزيادة قد تكون خطأ إدخال أو ارتجاعاً من قائمة أخرى.`,
            amount: r2((qty - purchaseQty) * source.costBase), docId: doc.id, lineIndex: index, productId: line.productId,
            qtyBase: r2(purchaseQty), excessQtyBase: r2(qty - purchaseQty), costBase: r2(source.costBase), sourceListNum: source.doc.listNum, sourceDocId: source.doc.id });
          const seenAlternateCost = new Set([cents(source.costBase)]);
          for (const alternate of sources.slice(1)) {
            const alternateCost = r2(alternate.costBase);
            if (seenAlternateCost.has(cents(alternateCost))) continue;
            seenAlternateCost.add(cents(alternateCost));
            const alternateAmount = r2((recordedCost - alternateCost) * qty);
            if (Math.abs(alternateAmount) > EPS) add({ type: 'return-price', title: `فرق سعر «${line.name || 'صنف'}» مقابل قائمة ${alternate.doc.listNum || 'سابقة'}`,
              detail: `سعر هذه القائمة السابقة ${r2(alternateCost)} بدل القائمة الأحدث. قد يكون المذخر احتسب المرتجع بسعر هذه القائمة.`,
              amount: alternateAmount, docId: doc.id, lineIndex: index, productId: line.productId, costBase: alternateCost,
              qtyBase: qty, sourceListNum: alternate.doc.listNum, sourceDocId: alternate.doc.id });
          }
        }
      }
    }
    const priorRows = events(supplier.id, purchases, payments, { beforeTs: referenceTs, excludeId: invoice.id, refDoc: invoice, refTs: referenceTs });
    for (const row of priorRows) {
      if (row.kind === 'buy' || row.kind === 'buyret') {
        if (row.doc.pay === 'cash') add({ type: 'payment-mode', title: `قائمة مسجلة كاش وتأثيرها على الدين صفر`,
          detail: `إذا كانت ${eventText(row)} آجلة فعلاً فإن تحويلها إلى آجل يغيّر دين النظام بمقدار قيمتها.`,
          amount: row.kind === 'buy' ? r2(row.doc.total) : r2(-row.doc.total), docId: row.doc.id, pay: 'credit' });
      } else {
        add({ type: 'duplicate-payment', title: `احتمال تكرار ${eventText(row)}`,
          detail: 'قد يكون التسديد مسجلاً مرتين أو أن المذخر لم يحتسبه؛ قارن سند التسديد قبل التعديل.', amount: -row.effect, docId: row.doc.id });
      }
    }
    const paymentAmount = r2(-residual);
    const movementRows = timeline.length ? timeline : priorRows;
    const movementPlans = exactSubsetPlans(residual, movementRows.filter(row => !near(row.effect, 0)).map(row => ({
      id: row.key, docId: row.doc.id, label: eventText(row), amount: r2(-row.effect), kind: row.kind, eventTs: eventTs(row.doc)
    })), { maxItems: 4, maxResults: 2 });
    movementPlans.forEach(plan => {
      const labels = plan.map(item => item.label);
      add({ type: 'movement-combo', title: `مجموعة ${plan.length} حركات مسجلة قد تفسّر الفرق`,
        detail: `إلغاء أثر ${labels.join(' + ')} يعادل ${fmt(Math.abs(residual))} ${input.currency || ''}. راجع كل سند وورقة قبل أي تصحيح—لا يحذف النظام شيئاً تلقائياً.`.trim(),
        amount: residual, docIds: plan.map(item => item.docId), docs: plan.map(item => ({ id: item.docId, label: item.label, amount: item.amount })) });
    });
    if (paymentAmount > EPS) add({ type: 'create-payment', title: 'تسديد أو إيداع غير مسجل',
      detail: `قد يكون المذخر خصم ${paymentAmount} من رصيده ولم يُسجل في النظام. لا يُنشأ السند تلقائياً قبل التأكد من إيصال المذخر.`,
      amount: -paymentAmount, paymentAmount, kind: 'payment' });
    if (paymentAmount > EPS) {
      const sources = (purchases || []).filter(doc => doc && !doc.deleted && doc.type === 'purchase' &&
        doc.supplierId === supplier.id && beforeInvoice(doc, invoice, referenceTs)).sort((a, b) => stableOrder(b, a));
      let found = null;
      for (const doc of sources) {
        for (let index = 0; index < (doc.items || []).length; index++) {
          const line = doc.items[index];
          const product = (products || []).find(p => p.id === line.productId);
          const cost = lineCostBase(line, product);
          if (cost <= 0) continue;
          const baseQty = r2(paymentAmount / cost);
          const factor = product && product.units ? product.units.slice(line.unitIdx || 0).reduce((value, unit) => value * (Number(unit.perNext) || 1), 1) : 1;
          if (baseQty > 0 && lineQtyBase(line) > 0 && baseQty <= lineQtyBase(line) + EPS) { found = { doc, line, index, product, qty: baseQty / factor, baseQty, factor, cost }; break; }
        }
        if (found) break;
      }
      if (found) add({ type: 'create-return', title: `استرجاع شراء غير مسجل لـ «${found.line.name || 'صنف'}»`,
        detail: `فرق النقصان يطابق ${r2(found.baseQty)} وحدة صغرى بسعر الشراء ${r2(found.cost)}. يجب التأكد من العدد الفعلي والمخزون قبل الحفظ.`,
        amount: -paymentAmount, items: [{ productId: found.line.productId, name: found.line.name, qty: found.qty,
          qtyBase: found.baseQty, costBase: found.cost, buyPrice: r2(found.cost * found.factor), unitIdx: found.line.unitIdx || 0, unitName: found.line.unitName || '' }],
        sourceListNum: found.doc.listNum, paymentAmount });
      const multiPlans = exactBoundedPlans(paymentAmount, returnableSources({ supplier, purchases, products, referenceTs, invoice }),
        { maxItems: 4, maxResults: 2, maxSources: 40 });
      multiPlans.forEach(plan => {
        const lists = [...new Set(plan.map(item => item.sourceListNum).filter(Boolean))];
        const items = plan.map(item => ({ productId: item.productId, name: item.name, qty: r2(item.qtyBase / item.factor),
          qtyBase: item.qtyBase, costBase: item.costBase, buyPrice: r2(item.costBase * item.factor), total: r2(item.amount),
          unitIdx: item.unitIdx, unitName: item.unitName, expiry: item.expiry, sourceDocId: item.docId, sourceLineIndex: item.lineIndex, sourceListNum: item.sourceListNum }));
        add({ type: 'create-return-multi', title: `استرجاع متعدد الأصناف (${items.length} أصناف) غير مسجل`,
          detail: `مجموع القيم الصغرى للأصناف ${items.map(item => `${item.name} ×${fmt(item.qtyBase)}`).join(' + ')} يطابق الفرق ${fmt(paymentAmount)} ${input.currency || ''} من ${lists.length ? `القائمة/القوائم ${lists.join('، ')}` : 'قوائم سابقة'}. يجب مطابقة العدد الفعلي والمخزون قبل الحفظ.`.trim(),
          amount: -paymentAmount, items, paymentAmount, sourceListNum: lists.join('، '), docIds: plan.map(item => item.docId) });
      });
    }
    if (residual > EPS) add({ type: 'missing-purchase', title: 'قائمة شراء أو دين سابق غير مسجل',
      detail: 'دين المذخر أعلى من النظام؛ قد توجد قائمة شراء آجلة لم تُحفظ أو رصيد افتتاحي ناقص أو خطأ في قراءة الدين السابق.',
      amount: residual, paymentAmount: residual });
    return out.sort((a, b) => b.score - a.score || Math.abs(r2(a.amount - residual)) - Math.abs(r2(b.amount - residual)));
  }
  function analyze(input) {
    const supplier = input.supplier;
    const invoice = input.invoice || {};
    const purchases = input.purchases || [];
    const payments = input.payments || [];
    const products = input.products || [];
    const reference = referenceOf(invoice, input);
    const referenceTs = reference.referenceTs;
    const previousDebt = debt(invoice, 'previousDebt');
    const currentDebt = debt(invoice, 'currentDebt');
    const expectedBefore = balance(supplier.id, purchases, payments, { beforeTs: referenceTs, excludeId: invoice.id, refDoc: invoice, refTs: referenceTs,
      openingDebt: supplier.openingDebt || 0 });
    const difference = previousDebt === null ? null : r2(previousDebt - expectedBefore);
    let status = previousDebt === null ? 'missing' : near(difference, 0) ? 'matched' : 'mismatch';
    let ignored = null;
    if (status === 'mismatch' && input.ignore && input.ignore.difference !== undefined && near(r2(input.ignore.difference), difference)) {
      status = 'matched';
      ignored = { difference: r2(input.ignore.difference), at: input.ignore.at || null, byName: input.ignore.byName || '', reason: input.ignore.reason || '' };
    }
    const expectedAfter = r2(expectedBefore + (invoice.pay === 'cash' ? 0 : Number(invoice.total || 0)));
    const currentDifference = currentDebt === null ? null : r2(currentDebt - expectedAfter);
    const anchors = (purchases || []).filter(doc => doc && !doc.deleted && doc.type === 'purchase' &&
      doc.supplierId === supplier.id && beforeInvoice(doc, invoice, referenceTs) && debt(doc, 'previousDebt') !== null)
      .sort((a, b) => stableOrder(b, a));
    let anchor = null;
    for (const doc of anchors) {
      const before = balance(supplier.id, purchases, payments, { beforeTs: eventTs(doc), excludeId: doc.id, refDoc: doc, refTs: eventTs(doc), openingDebt: supplier.openingDebt || 0 });
      const printed = debt(doc, 'previousDebt');
      const delta = r2(printed - before);
      if (!anchor || near(delta, 0) || Math.abs(delta) < Math.abs(anchor.delta)) anchor = { doc, before, printed, delta, matched: near(delta, 0) };
      if (near(delta, 0)) break;
    }
    const timeline = anchor ? events(supplier.id, purchases, payments, { beforeTs: referenceTs, afterTs: eventTs(anchor.doc), excludeId: invoice.id, refDoc: invoice, refTs: referenceTs, afterDoc: anchor.doc }) : [];
    const timelineNet = r2(timeline.reduce((sum, row) => sum + row.effect, 0));
    const residual = status === 'mismatch' && anchor ? r2(difference - timelineNet) : difference;
    const candidates = status === 'mismatch' ? candidatesFor({ supplier, invoice, purchases, payments, products,
      referenceTs, expectedBefore, difference, timeline, residual, currency: input.currency || '' }) : [];
    let summary = 'لم يُقرأ الدين السابق من القائمة؛ أدخله يدوياً لإجراء المطابقة.';
    if (status === 'matched') {
      summary = ignored
        ? `الحساب مطابق بقرار محفوظ: تجاهل فرق ${fmt(Math.abs(ignored.difference))} ${input.currency || ''} بموافقة ${ignored.byName || 'المستخدم'} — ${ignored.reason || ''}`.trim()
        : 'الحساب مطابق: الدين السابق المطبوع يطابق رصيد النظام قبل هذه القائمة.';
      if (currentDifference !== null && !near(currentDifference, 0)) summary += ` لكن الدين الحالي المطبوع يختلف عن المتوقع بعد القائمة بمقدار ${fmt(Math.abs(currentDifference))}؛ راجع الرقم والصورة.`;
    }
    if (status === 'mismatch') {
      const side = difference > 0 ? 'أعلى من النظام' : 'أقل من النظام';
      summary = `دين المذخر ${side} بمقدار ${fmt(Math.abs(difference))} ${input.currency || ''}`.trim() + '.';
      if (anchor && anchor.matched) summary += ` آخر مطابقة: قائمة${anchor.doc.listNum ? ' رقم ' + anchor.doc.listNum : ''}.`;
      if (near(residual, 0) && timeline.length) summary += ' الفرق مشروح بالحركات المسجلة بعد آخر مطابقة.';
      else if (near(residual, difference)) summary += ' توجد حركة غير مسجلة أو قراءة أو خطأ إدخال يحتاج المراجعة.';
      else summary += ' الحركات المسجلة لا تفسر كامل الفرق؛ يتبقى فرق يحتاج المراجعة.';
      if (currentDifference !== null && !near(currentDifference, 0)) summary += ` كما أن الدين الحالي المطبوع يختلف عن المتوقع بعد القائمة بمقدار ${fmt(Math.abs(currentDifference))}.`;
    }
    return { version: VERSION, at: Date.now(), status, ignored, supplierId: supplier.id, invoiceId: invoice.id || null,
      previousDebt, expectedBefore, difference, expectedAfter, currentDebt, currentDifference,
      anchor: anchor ? { id: anchor.doc.id, listNum: anchor.doc.listNum || null, ts: anchor.doc.ts, expectedBefore: anchor.before,
        printedDebt: anchor.printed, difference: anchor.delta, matched: anchor.matched } : null,
      timeline: timeline.map(row => ({ kind: row.kind, docId: row.doc.id, listNum: row.doc.listNum || null, ts: row.doc.ts, effect: row.effect, text: eventText(row) })),
      timelineNet, residual, candidates, chronology: { referenceTs, basis: reference.basis }, summary };
  }
  function fmt(value) {
    return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 0 }).format(Math.abs(Number(value) || 0));
  }
  function statusText(result) {
    if (!result || result.status === 'matched') return 'مطابق';
    if (!result || result.status === 'missing') return 'لم يُقرأ الدين';
    return `${result.difference > 0 ? '+' : '−'}${fmt(result.difference)}`;
  }
  function subtitle(result) {
    if (!result || result.status !== 'mismatch') return '';
    return result.difference > 0 ? 'زيادة' : 'نقصان';
  }
  return { VERSION, num, debt, r2, near, events, balance, analyze, statusText, subtitle, lineCostBase, lineQtyBase };
})();
