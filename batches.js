/* ═══════════════════════════════════════════════════════════════════════════
   نظام الدفعات (Batches) — ربط إكسباير كل دفعة بكل حركات المخزون
   كل دفعة: { id, expiry:'YYYY-MM', qtyBase }  بالوحدة الصغرى.
   قاعدة واحدة: مجموع الدفعات = رصيد المخزون (stockBase) دائماً.
   السحب التلقائي = FEFO (الأقرب إكسبايراً أولاً)، مع إمكانية اختيار الدفعة يدوياً.
   ═══════════════════════════════════════════════════════════════════════════ */
const BatchFlow = (() => {
  'use strict';

  const R2 = n => Math.round((+n || 0) * 100) / 100;
  const NEAR_DAYS = (typeof WX_NEAR_DAYS === 'number' && WX_NEAR_DAYS > 0) ? WX_NEAR_DAYS : 90;
  const newId = () => (typeof uid === 'function' ? uid() : 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
  const monthNow = () => dateStr().slice(0, 7);
  const monthSoon = () => dateStr(Date.now() + NEAR_DAYS * 864e5).slice(0, 7);
  const norm = e => (/^\d{4}-\d{2}$/.test(String(e || '')) ? String(e) : '');
  const exKey = b => norm(b && b.expiry) || '9999-12';
  const valid = b => !!(b && b.id && R2(b.qtyBase) > 0);
  const sorted = list => list.slice().sort((a, b) => (exKey(a) < exKey(b) ? -1 : exKey(a) > exKey(b) ? 1 : 0));
  const sum = list => R2(list.reduce((s, b) => s + R2(b.qtyBase), 0));

  /* ── الأساسيات: قراءة وتطبيق قائمة الدفعات ───────────────────────────── */

  function settle(p, total) {
    const t = R2(Math.max(0, total));
    if (typeof wxSettle === 'function') return wxSettle(p, t);
    const list = sorted((p.batches || []).filter(valid).map(b => ({ id: b.id, expiry: norm(b.expiry), qtyBase: R2(b.qtyBase) })));
    if (!list.length) return t > 0 ? [{ id: '*', expiry: norm(p.expiry), qtyBase: t }] : [];
    const s = sum(list);
    if (s > t) {
      let cut = R2(s - t);
      for (const b of list.slice().reverse()) { const c = Math.min(b.qtyBase, cut); b.qtyBase = R2(b.qtyBase - c); cut = R2(cut - c); if (cut <= 0.01) break; }
    } else if (t > s) list[list.length - 1].qtyBase = R2(list[list.length - 1].qtyBase + (t - s));
    return list.filter(b => b.qtyBase > 0.01);
  }

  function apply(p, list) {
    if (typeof wxApplyBatches === 'function') return wxApplyBatches(p, list);
    const clean = [];
    sorted((list || []).filter(b => b && R2(b.qtyBase) > 0.01)).forEach(b => {
      const same = clean.find(x => x.expiry === norm(b.expiry));
      if (same) same.qtyBase = R2(same.qtyBase + R2(b.qtyBase));
      else clean.push({ id: b.id, expiry: norm(b.expiry), qtyBase: R2(b.qtyBase) });
    });
    if (!clean.length) { p.batches = []; return true; }
    if (clean.length === 1) { p.batches = []; p.expiry = clean[0].expiry; return true; }
    p.batches = clean.map(b => ({ id: b.id === '*' ? newId() : b.id, expiry: b.expiry, qtyBase: b.qtyBase }));
    p.expiry = p.batches[0].expiry || p.expiry || '';
    return true;
  }

  /* القائمة الحالية مضبوطة على الرصيد — الدفعة الأولى هي الأقرب إكسبايراً */
  const list = p => (p ? settle(p, p.stockBase || 0) : []);
  const nearest = p => list(p)[0] || null;
  const count = p => list(p).length;
  const hasMany = p => list(p).length > 1;
  const qtyOf = (p, batchId) => {
    const b = batchId ? list(p).find(x => x.id === batchId) : null;
    return b ? R2(b.qtyBase) : 0;
  };
  /* معرّف الدفعة التي تحمل هذا الإكسباير — يُستخدم لربط سطور الشراء والإرجاع */
  const idByExpiry = (p, expiry) => {
    const e = norm(expiry);
    if (!e) return '';
    const b = list(p).find(x => x.expiry === e);
    return b ? b.id : '';
  };

  /* ── إدخال (شراء / بونص / جرد زيادة) ──────────────────────────────────
     يُستدعى بعد تحديث p.stockBase. نفس الإكسباير ⇒ يندمج بالدفعة،
     إكسباير مختلف ⇒ دفعة جديدة، والعدد الكلي يزيد بشكل صحيح.          */
  function addIn(p, qtyBase, expiry) {
    const q = R2(qtyBase);
    if (!p || !(q > 0)) return null;
    const ex = norm(expiry);
    const pre = R2(Math.max(0, (+p.stockBase || 0) - q));
    const before = settle(p, pre);
    const nearestBefore = before.length ? before[0] : null;
    const tgt = ex ? before.find(b => b.expiry === ex) : null;
    const merged = !!tgt;
    if (tgt) tgt.qtyBase = R2(tgt.qtyBase + q);
    else before.push({ id: newId(), expiry: ex, qtyBase: q });
    const okApply = apply(p, before);
    const after = list(p);
    return {
      ok: okApply !== false,
      expiry: ex,
      merged,
      created: !merged,
      qtyBase: q,
      nearestBefore: nearestBefore ? nearestBefore.expiry : '',
      nearestBeforeQty: nearestBefore ? R2(nearestBefore.qtyBase) : 0,
      /* التنبيه الصريح: الدفعة الجديدة أقرب إكسبايراً من الموجود بالمخزن */
      nearer: !!(ex && nearestBefore && nearestBefore.expiry && ex < nearestBefore.expiry),
      expired: !!(ex && ex <= monthNow()),
      soon: !!(ex && ex > monthNow() && ex <= monthSoon()),
      batchId: (after.find(b => b.expiry === ex) || {}).id || '',
      batches: after.length,
    };
  }

  /* ── سحب (بيع / تلف / إرجاع شراء) ─────────────────────────────────────
     يُستدعى بعد إنقاص p.stockBase. يسحب من الدفعة المختارة أولاً ثم
     يُكمل من الأقرب إكسبايراً، ويعيد توزيع ما سُحب فعلياً.             */
  function takeOut(p, qtyBase, batchId, expiry) {
    const q = R2(qtyBase);
    if (!p || !(q > 0)) return [];
    const pre = R2(Math.max(0, (+p.stockBase || 0) + q));
    const before = settle(p, pre);
    const allocs = [];
    const take = (b, want) => {
      const c = R2(Math.min(R2(b.qtyBase), want));
      if (!(c > 0)) return 0;
      b.qtyBase = R2(b.qtyBase - c);
      const hit = allocs.find(a => a.batchId === b.id && a.expiry === b.expiry);
      if (hit) hit.qtyBase = R2(hit.qtyBase + c);
      else allocs.push({ batchId: b.id, expiry: b.expiry || '', qtyBase: c });
      return c;
    };
    let left = q;
    /* الدفعة المستهدفة تُبحث في حالة ما قبل السحب — لأن stockBase يكون قد أُنقص أصلاً */
    let tgt = (batchId && batchId !== '*') ? before.find(x => x.id === batchId) : null;
    if (!tgt) { const ex = norm(expiry); if (ex) tgt = before.find(x => x.expiry === ex); }
    if (tgt) left = R2(left - take(tgt, left));
    for (const b of before) { if (left <= 0.01) break; left = R2(left - take(b, left)); }
    apply(p, before);
    return allocs;
  }

  /* ── إرجاع للمخزون (إرجاع بيع / تراجع تلف / تعديل) ────────────────────
     يُستدعى بعد زيادة p.stockBase. يرجع العدد لنفس دفعته الأصلية،
     وإذا اختفت الدفعة يرجع لدفعة بنفس الإكسباير أو ينشئ دفعة جديدة.   */
  function restore(p, qtyBase, batchId, expiry) {
    const q = R2(qtyBase);
    if (!p || !(q > 0)) return null;
    const ex = norm(expiry);
    const pre = R2(Math.max(0, (+p.stockBase || 0) - q));
    const before = settle(p, pre);
    let tgt = (batchId && batchId !== '*') ? before.find(b => b.id === batchId) : null;
    if (!tgt && ex) tgt = before.find(b => b.expiry === ex);
    if (tgt) tgt.qtyBase = R2(tgt.qtyBase + q);
    else before.push({ id: newId(), expiry: ex, qtyBase: q });
    apply(p, before);
    const back = list(p).find(b => b.expiry === (tgt ? tgt.expiry : ex)) || null;
    return { batchId: back ? back.id : (batchId || ''), expiry: back ? back.expiry : ex, qtyBase: q };
  }

  /* ── إرجاع متعدد الأجزاء لنفس الصنف (سطر مبيع سُحب من أكثر من دفعة) ──
     يُستدعى بعد زيادة p.stockBase بمجموع الأجزاء. تعديل واحد على الدفعات. */
  function restoreMany(p, parts) {
    if (!p || !Array.isArray(parts) || !parts.length) return null;
    const clean = [];
    parts.forEach(a => {
      const q = R2(a && a.qtyBase);
      if (!(q > 0)) return;
      const ex = norm(a.expiry);
      const hit = clean.find(x => x.expiry === ex && (x.batchId || '') === ((a.batchId && a.batchId !== '*') ? a.batchId : ''));
      if (hit) hit.qtyBase = R2(hit.qtyBase + q);
      else clean.push({ batchId: (a.batchId && a.batchId !== '*') ? a.batchId : '', expiry: ex, qtyBase: q });
    });
    const total = sum(clean);
    if (!(total > 0)) return null;
    const pre = R2(Math.max(0, (+p.stockBase || 0) - total));
    const before = settle(p, pre);
    clean.forEach(part => {
      let tgt = part.batchId ? before.find(b => b.id === part.batchId) : null;
      if (!tgt && part.expiry) tgt = before.find(b => b.expiry === part.expiry);
      if (tgt) tgt.qtyBase = R2(tgt.qtyBase + part.qtyBase);
      else before.push({ id: newId(), expiry: part.expiry, qtyBase: part.qtyBase });
    });
    apply(p, before);
    return { qtyBase: total, batches: list(p).length };
  }

  /* ── العرض: شارة الإكسباير ──────────────────────────────────────────── */
  const cls = expiry => {
    const e = norm(expiry);
    if (!e) return 'n';
    if (e <= monthNow()) return 'r';
    if (e <= monthSoon()) return 'amber';
    return 'g';
  };
  const daysLeft = expiry => {
    const e = norm(expiry);
    if (!e) return null;
    const d = new Date(e + '-01T00:00:00');
    const end = new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59);
    return Math.max(0, Math.ceil((end.getTime() - Date.now()) / 864e5));
  };
  const label = (p, batchId) => {
    const b = batchId ? list(p).find(x => x.id === batchId) : null;
    return b ? (b.expiry || 'بدون تاريخ') : (norm(p && p.expiry) || '—');
  };

  /* ── سطور السلة: تهيئة الدفعة الافتراضية (الأقرب إكسبايراً) ─────────── */
  function defaultLine(p, line) {
    if (!p || !line) return line;
    const bs = list(p);
    if (!bs.length) { line.batchId = ''; line.expiry = norm(p.expiry); return line; }
    if (!line.batchId || !bs.some(b => b.id === line.batchId)) {
      const b = bs[0];
      line.batchId = b.id;
      line.expiry = b.expiry || norm(p.expiry);
    }
    return line;
  }

  /* ── خلية «الإكسباير» في السلة: قائمة تبديل بين الدفعات ─────────────── */
  function cell(p, line, opts = {}) {
    const td = h('td', { class: 'bf-cell' });
    const box = opts.boxed ? h('div', { class: 'cell-box bf-box' }) : td;
    if (opts.boxed) td.append(box);
    if (!p) { box.append(h('span', { class: 'bf-none' }, '—')); return td; }
    const bs = list(p);
    if (!bs.length) { box.append(h('span', { class: 'bf-none' }, '—')); return td; }
    defaultLine(p, line);
    const qtyBase = R2(typeof opts.qtyBase === 'function' ? opts.qtyBase(line) : (opts.qtyBase || 0));

    if (bs.length === 1) {
      const b = bs[0];
      const d = daysLeft(b.expiry);
      box.append(h('span', { class: 'badge bf-badge ' + cls(b.expiry), title: 'دفعة واحدة — السحب منها تلقائياً' },
        b.expiry || 'بدون تاريخ'));
      if (qtyBase > R2(b.qtyBase) + 0.01)
        box.append(h('small', { class: 'bf-over' }, `المطلوب ${fmtNum(qtyBase)} — المتاح ${fmtNum(b.qtyBase)} ${unitWord(p)}`));
      return td;
    }

    const sel = h('select', {
      class: 'unit-select bf-select',
      title: 'اختر الدفعة — الافتراضي هو الأقرب إكسبايراً',
      'aria-label': 'دفعة الإكسباير',
    }, bs.map((b, i) => h('option', { value: b.id, selected: b.id === line.batchId },
      `${b.expiry || 'بدون تاريخ'} · ${fmtNum(b.qtyBase)}${i === 0 ? ' · الأقرب' : ''}`)));
    sel.addEventListener('change', () => {
      const b = bs.find(x => x.id === sel.value);
      line.batchId = sel.value;
      line.expiry = b ? (b.expiry || '') : line.expiry;
      sel.blur();
      if (typeof opts.onChange === 'function') opts.onChange(line);
    });
    box.append(sel);
    const cur = bs.find(b => b.id === line.batchId);
    if (cur && qtyBase > R2(cur.qtyBase) + 0.01)
      box.append(h('small', { class: 'bf-over' }, `الدفعة ${fmtNum(cur.qtyBase)} فقط — الباقي يُسحب من الأبعد`));
    else if (cur) {
      const d = daysLeft(cur.expiry);
      if (d != null && d <= NEAR_DAYS) box.append(h('small', { class: 'bf-near' }, d > 0 ? `باقٍ ${d} يوم` : 'منتهية'));
    }
    return td;
  }

  const fmtNum = v => (typeof fmt === 'function' ? fmt(v) : String(R2(v)));
  const unitWord = p => (typeof smallUnitName === 'function' ? smallUnitName(p) : '');

  /* ── التنبيه الصريح عند الشراء ──────────────────────────────────────── */
  function warnText(r, name) {
    if (!r) return '';
    if (r.expired) return `«${name}» — الدفعة الجديدة (${r.expiry}) منتهية الصلاحية!`;
    if (r.nearer) return `«${name}» — الدفعة الجديدة (${r.expiry}) أقرب من الموجودة بالمخزن (${r.nearestBefore}). تُسحب أولاً.`;
    if (r.soon) return `«${name}» — الدفعة الجديدة (${r.expiry}) قريبة الانتهاء.`;
    return '';
  }

  /* تنبيه فوري خفيف عند إضافة السطر للقائمة */
  function toastWarn(r, name) {
    const msg = warnText(r, name);
    if (!msg) return false;
    if (typeof toast === 'function') toast(msg, r.expired || r.nearer ? 'r' : 'b');
    return true;
  }

  /* نافذة صريحة تعرض كل الدفعات الأقرب في القائمة المحفوظة */
  function alertModal(rows) {
    const bad = (rows || []).filter(x => x && x.msg);
    if (!bad.length || typeof openModal !== 'function') return false;
    const critical = bad.filter(x => x.critical);
    openModal({
      title: critical.length ? 'تنبيه إكسباير — دفعات جديدة أقرب من المخزون' : 'تنبيه إكسباير',
      icon: 'calendar',
      body: h('div', { class: 'bf-alert' },
        h('div', { class: 'bf-alert-lead ' + (critical.length ? 'r' : 'b') },
          critical.length
            ? `هذه الأصناف دخلت بدفعة إكسبايرها أقرب من الموجود بالمخزن — النظام سيسحب منها أولاً تلقائياً.`
            : 'لاحظ تواريخ الانتهاء للدفعات التي أُضيفت:'),
        h('ul', { class: 'bf-alert-list' }, bad.map(x => h('li', { class: x.critical ? 'crit' : '' },
          h('b', {}, x.name), h('span', {}, x.msg),
          x.detail ? h('small', {}, x.detail) : null)))),
      actions: [{ label: 'فهمت', cls: critical.length ? 'r' : 'g', icon: 'check', big: true, onClick: c => c() }],
    });
    return true;
  }

  /* ── أنماط الميزة (تحقن مرة واحدة، تعتمد على متغيرات الثيم الموجودة) ── */
  let styled = false;
  function injectStyle() {
    if (styled || typeof document === 'undefined') return;
    styled = true;
    const css = `
.bf-cell{position:relative;min-width:0}
.bf-select{width:100%;max-width:158px;font-weight:800;font-size:12px;text-align:center}
.bf-badge{font-weight:900;font-size:12px;letter-spacing:.2px;white-space:nowrap}
.bf-none{color:var(--muted,#8a94a6);font-weight:700}
.bf-over,.bf-near{display:block;margin-top:3px;font-size:10.5px;font-weight:800;line-height:1.35}
.bf-over{color:var(--red,#e11d48)}
.bf-near{color:var(--amber,#d97706)}
.bf-alert{max-width:640px}
.bf-alert-lead{padding:11px 14px;border-radius:12px;font-weight:800;font-size:13.5px;line-height:1.7;margin-bottom:12px}
.bf-alert-lead.r{background:rgba(225,29,72,.10);color:var(--red,#e11d48);border:1px solid rgba(225,29,72,.28)}
.bf-alert-lead.b{background:rgba(37,99,235,.09);color:var(--blue,#2563eb);border:1px solid rgba(37,99,235,.24)}
.bf-alert-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px;max-height:46vh;overflow:auto}
.bf-alert-list li{display:flex;flex-direction:column;gap:2px;padding:10px 13px;border-radius:12px;background:var(--bg,#f6f8fc);border:1px solid var(--line,#e3e8f0)}
.bf-alert-list li.crit{background:rgba(225,29,72,.07);border-color:rgba(225,29,72,.26)}
.bf-alert-list li b{font-size:13.5px;font-weight:900}
.bf-alert-list li span{font-size:12.5px;font-weight:700;line-height:1.6}
.bf-alert-list li small{font-size:11px;opacity:.75;font-weight:700}
.bf-rowflag{box-shadow:inset 3px 0 0 var(--red,#e11d48)}
.bf-batches-line{display:flex;flex-wrap:wrap;gap:5px;margin-top:4px}
.bf-batches-line .badge{font-size:10.5px;font-weight:800}
`;
    const st = document.createElement('style');
    st.id = 'batchflow-style';
    st.textContent = css;
    (document.head || document.documentElement).append(st);
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', injectStyle);
    else injectStyle();
  }

  return {
    R2, norm, list, settle, apply, nearest, count, hasMany, qtyOf, idByExpiry,
    addIn, takeOut, restore, restoreMany, cls, daysLeft, label,
    defaultLine, cell, warnText, toastWarn, alertModal, injectStyle,
  };
})();

if (typeof window !== 'undefined') window.BatchFlow = BatchFlow;
