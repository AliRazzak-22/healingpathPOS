window.MarkoloGuard = (() => {
  'use strict';
  const NUM = value => (typeof value === 'number' && Number.isFinite(value) ? value : NaN);
  const round = value => Math.round(value * 100) / 100;
  // Only slips that keep the other digits exactly are called out: a different first digit is a different decision.
  function keystroke(value, reference) {
    const a = String(value), b = String(reference);
    if (a === b || !value || !reference) return '';
    if (a.length === b.length) {
      for (let i = 0; i + 1 < a.length; i++) if ((b.slice(0, i) + b[i + 1] + b[i] + b.slice(i + 2)) === a) return 'رقمان مقلوبان';
      return '';
    }
    if (a.length === b.length + 1) {
      for (let i = 0; i < a.length; i++) if (a.slice(0, i) + a.slice(i + 1) === b) return 'رقم زائد';
    }
    if (b.length === a.length + 1) {
      for (let i = 0; i < b.length; i++) if (b.slice(0, i) + b.slice(i + 1) === a) return 'رقم ناقص';
    }
    return '';
  }
  // One row per requested line; the caller supplies only facts it read from the database.
  // available/typical/fair stay NaN when the system has no trustworthy number for them.
  function review(rows) {
    const flags = [], seen = new Map();
    for (const row of Array.isArray(rows) ? rows : []) {
      const name = String(row?.name || 'الصنف'), qty = NUM(row?.qty);
      const available = NUM(row?.available), typical = NUM(row?.typical), price = NUM(row?.price), fair = NUM(row?.fair);
      if (!Number.isFinite(qty) || qty <= 0) { flags.push({ level: 'block', name, field: 'quantity', text: 'الكمية غير مفهومة أو صفراً' }); continue; }
      if (row.integer && !Number.isInteger(qty)) flags.push({ level: 'block', name, field: 'quantity', text: `الكمية ${qty} كسر، و${row.integerWith || 'هذا الإجراء'} يطلب عدداً كاملاً` });
      const key = String(row.productId || name);
      seen.set(key, (seen.get(key) || 0) + 1);
      if (seen.get(key) === 2) flags.push({ level: 'warn', name, field: 'line', text: 'هذا الصنف مكرر في نفس الطلب؛ ممكن يطبع أو يُرجع مرتين' });
      if (Number.isFinite(available) && available >= 0 && qty > available + .001) {
        // Printing spare labels is legal; returning more than the invoice holds is not — the caller picks the severity.
        flags.push({ level: row.softAvailable ? 'warn' : 'block', name, field: 'quantity', text: `مطلوب ${qty} لكن المتاح ${round(available)}${row.unit ? ' ' + row.unit : ''}` });
      }
      if (Number.isFinite(typical) && typical > 0 && qty !== typical) {
        const slip = keystroke(qty, typical);
        if (slip) flags.push({ level: 'warn', name, field: 'quantity', text: `${qty} تشبه ${typical} (${slip.trim()}) — غلطة كيبورد؟` });
        else if (typical >= 3 && qty >= typical * 6) flags.push({ level: 'warn', name, field: 'quantity', text: `${qty} أكبر من المعتاد (${typical}) بـ${Math.round(qty / typical)}×` });
      }
      if (Number.isFinite(price) && Number.isFinite(fair) && fair > 0 && price > 0 && Math.abs(price - fair) / fair > .1) {
        flags.push({ level: 'warn', name, field: 'price', text: `السعر ${round(price)} خارج المرجع ${round(fair)} بأكثر من 10%` });
      }
    }
    const order = { block: 0, warn: 1 };
    return { flags: flags.sort((a, b) => order[a.level] - order[b.level]), blocked: flags.some(f => f.level === 'block'), clean: !flags.length };
  }
  function describe(flags, limit = 6) {
    return (flags || []).slice(0, limit).map(f => '• ' + f.name + ': ' + f.text).join('\n');
  }
  return Object.freeze({ review, describe, keystroke });
})();
