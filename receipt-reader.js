'use strict';
/* ═══════════════════════════════════════════════════════════════════
   قارئ وصل التسديد — داخل «حسابات مجهزين»
   يلتقط صورة وصل التسديد (من هاتف الماسح أو من الجهاز)، يقرأها بقارئَي ذكاء،
   يحدّد المذخر من اسم الوصل، يستخرج مبلغ التسديد والخصم ويحسب النسبة تلقائياً،
   ثم يقارن الرصيد السابق المطبوع على الوصل برصيد النظام المعاد احتسابه —
   ولا يمرّر أي فرق أو لبس بصمت: كل غموض يُحسم بيد المستخدم لا بالتخمين.
   الصورة تُحفظ محلياً وتُرفع للسحابة عبر مسار «النسخة الورقية» نفسه (pos/scans/{id}).
   ═══════════════════════════════════════════════════════════════════ */
const ReceiptReader = (() => {
  const INBOX = 'pos/receiptInbox';
  const READ_BUDGET = 70000;
  const TIT = ['مذاكر', 'مذاكي', 'مذخر', 'مخزن', 'مجهز', 'مجهزين', 'تجهيز', 'شركه', 'ادويه', 'ادوات', 'صيدليه', 'مؤسسه', 'وكيل'];
  const strip = s => String(s || '').split(' ').filter(w => w && !TIT.some(t => w.includes(t))).join(' ').trim();

  const PROMPT = [
    'You are an expert OCR system for Iraqi pharmacy payment receipts (وصل تسديد) issued by drug depots and suppliers.',
    'Read the attached image and return ONLY a JSON object (no markdown, no explanation) in this exact shape:',
    '{"supplier","supplier_raw","receipt_no","receipt_date","paid_amount","discount_amount","discount_percent","previous_debt","new_debt","total_before","currency","notes","confidence"}',
    'Rules:',
    '- "supplier": the depot/supplier name as printed, without titles such as مذخر مخزن شركة مجهز تجهيز أدوية مؤسسة وكيل.',
    '- "supplier_raw": the full printed header line exactly as written.',
    '- Money fields are plain numbers: no thousand separators, no currency symbols, no words. Use null when a value is not printed.',
    '- "paid_amount": the money actually paid/settled on this receipt (المبلغ المدفوع أو المسدد أو المقبوض).',
    '- "discount_amount": the discount granted on this receipt (الخصم أو الحسم أو التخفيض).',
    '- "discount_percent": the discount rate printed on the receipt, as a number without % (null when absent).',
    '- "previous_debt": the debt printed as owed BEFORE this payment (الرصيد أو الدين السابق).',
    '- "new_debt": the debt printed as remaining AFTER this payment (الرصيد الحالي أو المتبقي).',
    '- "total_before": the invoice or list total that this receipt settles, only if printed.',
    '- "receipt_date": ISO yyyy-mm-dd when readable, otherwise the printed text as-is.',
    '- "notes": any other money line worth auditing (Arabic, short).',
    '- "confidence": "hi" or "mid" or "low" for the whole read.',
    'If a value is unclear, partially hidden or ambiguous, use null — never guess and never invent a number.',
    'Output must start with { and end with } and nothing else.',
  ].join('\n');

  let pending = null;      /* قراءة بانتظار تنفيذ تسديد: { supplierId, supplierName, info, verify, dataUrl, origin } */
  let inboxOff = null;
  let session = 0;

  /* ───────────────────────── أدوات ───────────────────────── */
  const r2 = v => Math.round((Number(v) || 0) * 100) / 100;
  const C = () => window.AccountReconciliation;
  const money = v => C().num(v);
  const near = (a, b) => Math.abs(r2(a) - r2(b)) < 0.005;
  const live = () => (state.suppliers || []).filter(s => !s.deleted);
  const has = v => v !== null && v !== undefined && v !== '' && Number.isFinite(+v);

  /* نسبة الخصم: نفس معادلة نموذج التسديد في النظام (app.js) حتى لا يظهر رقمـان مختلفان */
  const pctOf = (paid, disc) => (+paid ? Math.round((+disc || 0) / +paid * 1000) / 10 : 0);

  function css() {
    if (document.getElementById('rr-style')) return;
    const s = document.createElement('style');
    s.id = 'rr-style';
    s.textContent = `
.rr-cap{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.rr-wait{display:flex;align-items:center;gap:10px;padding:12px 14px;border:1.5px dashed var(--line);border-radius:14px;font-weight:700}
.rr-shot{width:100%;max-height:260px;object-fit:contain;border-radius:14px;border:1px solid var(--line);background:#fff}
.rr-sup{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 14px;border-radius:14px;border:1px solid var(--line);background:var(--card)}
.rr-sup b{font-size:17px}
.rr-cand{display:flex;flex-direction:column;gap:8px}
.rr-cand button{text-align:right;padding:10px 14px;border-radius:12px;border:1.5px solid var(--line);background:var(--card);font-weight:800;cursor:pointer}
.rr-cand button:hover{border-color:var(--blue)}
.rr-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.rr-cell{padding:10px 12px;border-radius:12px;border:1px solid var(--line);background:var(--card)}
.rr-cell small{display:block;color:var(--muted);font-weight:700;font-size:11.5px;margin-bottom:4px}
.rr-cell b{font-size:16px}
.rr-checks{display:flex;flex-direction:column;gap:6px}
.rr-check{display:flex;gap:8px;align-items:flex-start;font-size:13px;font-weight:700;padding:8px 11px;border-radius:11px;border:1px solid var(--line)}
.rr-check.ok{border-color:var(--green);color:var(--green)}
.rr-check.warn{border-color:var(--orange,#e8a33d);color:var(--orange,#b57d1c)}
.rr-check.bad{border-color:var(--red);color:var(--red)}
.rr-check span{flex:none}
.rr-note{font-size:12.5px;color:var(--muted);font-weight:700}
.rr-strip{display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:11px 14px;border-radius:13px;border:1.5px solid var(--line);background:var(--card);font-weight:800;font-size:13px}
.rr-strip.ok{border-color:var(--green)}
.rr-strip.bad{border-color:var(--red)}
.rr-file{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none}`;
    document.head.append(s);
  }

  /* ───────────────────── 1) تحليل جواب الذكاء ───────────────────── */
  function parseReceipt(text) {
    const s = String(text == null ? '' : text).replace(/```json/gi, '```').trim();
    if (!s) return { ok: false, problem: 'لم يرجع القارئ أي نص' };
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    let obj = null;
    if (a >= 0 && b > a) { try { obj = JSON.parse(s.slice(a, b + 1)); } catch (_) { obj = null; } }
    if (!obj) {
      /* إنقاذ ما يمكن إنقاذه: حقول money تُلتقط من النص الخام بدل ضياع القراءة كلها */
      const pick = re => { const m = re.exec(s); return m ? m[1] : null; };
      const salv = {
        supplier: pick(/"supplier"\s*:\s*"([^"]{2,80})"/),
        receipt_no: pick(/"receipt_no"\s*:\s*"?([^",}\n]{1,40})"?/),
        paid_amount: pick(/"paid_amount"\s*:\s*"?([-0-9٠-٩.,() ]{1,24})"?/),
        discount_amount: pick(/"discount_amount"\s*:\s*"?([-0-9٠-٩.,() ]{1,24})"?/),
      };
      if (!salv.paid_amount && !salv.supplier) return { ok: false, problem: 'تعذّر استخراج بيانات الوصل من الصورة' };
      obj = salv; obj._salvaged = true;
    }
    const txt = k => { const v = obj[k]; return v == null ? '' : String(v).trim(); };
    const mny = k => { const v = obj[k]; if (v == null || v === '' || v === 'null') return null; const n = money(v); return n == null ? null : r2(n); };
    const info = {
      supplier: txt('supplier') || txt('supplier_raw'),
      supplierRaw: txt('supplier_raw') || txt('supplier'),
      receiptNo: txt('receipt_no'),
      receiptDate: txt('receipt_date'),
      paid: mny('paid_amount'),
      discount: mny('discount_amount'),
      printedPct: mny('discount_percent'),
      previousDebt: mny('previous_debt'),
      newDebt: mny('new_debt'),
      totalBefore: mny('total_before'),
      currency: txt('currency'),
      notes: txt('notes'),
      confidence: /^(hi|high|عالي)/i.test(txt('confidence')) ? 'hi' : /^(mid|medium|متوسط)/i.test(txt('confidence')) ? 'mid' : txt('confidence') ? 'low' : '',
      salvaged: !!obj._salvaged,
    };
    if (info.discount == null && info.paid != null) info.discount = 0;   /* لا خصم مطبوع = صفر، لا فراغ */
    return { ok: true, info };
  }

  /* ───────────────── 2) تحديد المذخر — إلزامي وبلا تخمين ───────────────── */
  function identify(text) {
    const q = arNorm(text);
    const out = { query: String(text || '').trim(), norm: q, hit: null, tier: '', candidates: [], ambiguous: false };
    if (!q) return out;
    const list = live();
    const exact = list.filter(s => arNorm(s.name) === q);
    if (exact.length === 1) { out.hit = exact[0]; out.tier = 'مطابقة تامة'; return out; }
    if (exact.length > 1) { out.ambiguous = true; out.candidates = exact; out.tier = 'أكثر من مذخر بالاسم نفسه'; return out; }

    const contain = list.filter(s => { const n = arNorm(s.name); return n.length >= 3 && (n.includes(q) || q.includes(n)); });
    if (contain.length === 1) { out.hit = contain[0]; out.tier = 'اسم ضمن اسم'; return out; }
    if (contain.length > 1) { out.ambiguous = true; out.candidates = contain; out.tier = 'عدة مذخرين يشملون الاسم'; return out; }

    const bq = strip(q);
    const titled = list.filter(s => { const a = strip(arNorm(s.name)); return a && bq && (a === bq || a.includes(bq) || bq.includes(a)); });
    if (titled.length === 1) { out.hit = titled[0]; out.tier = 'بعد تجريد الألقاب'; return out; }
    if (titled.length > 1) { out.ambiguous = true; out.candidates = titled; out.tier = 'تشابه بعد تجريد الألقاب'; return out; }

    /* الطبقة الأخيرة: نقاط التشابه لكل كلمة، ويُرفض الحسم عند تقارب مرشّحَين */
    const scored = list.map(s => {
      const a = strip(arNorm(s.name)).split(' ').filter(Boolean);
      const b = (bq || q).split(' ').filter(Boolean);
      let best = 0;
      b.forEach(t => { if (t.length < 3) return; a.forEach(w => { if (w.length < 3) return; best = Math.max(best, _tokScore(t, w, true)); }); });
      return { s, best };
    }).filter(x => x.best >= 45).sort((x, y) => y.best - x.best);
    if (!scored.length) { out.tier = 'لا مطابق'; return out; }
    if (scored.length > 1 && scored[0].best - scored[1].best < 15) {
      out.ambiguous = true; out.candidates = scored.map(x => x.s);
      out.tier = `تقارب مرشّحين (${scored[0].best} مقابل ${scored[1].best})`;
      return out;
    }
    out.hit = scored[0].s; out.tier = `تشابه ${scored[0].best}٪`;
    out.candidates = scored.slice(1, 4).map(x => x.s);
    return out;
  }

  /* ───────────────── 3) التدقيق: النسبة والرصيد السابق والفروقات ───────────────── */
  function verify(info, sup, ctx = {}) {
    const kind = ctx.kind || 'payment';
    const checks = [];
    const add = (key, label, state_, detail) => checks.push({ key, label, state: state_, detail });

    /* رصيد النظام قبل هذه العملية: يُعاد احتسابه من العمليات لا من الرقم المخزّن وحده */
    let replay = null;
    if (sup) {
      const opts = { openingDebt: sup.openingDebt || 0 };
      if (ctx.excludeId) opts.excludeId = ctx.excludeId;
      replay = r2(C().balance(sup.id, state.purchases || [], state.payments || [], opts));
    }
    const stored = sup ? r2(sup.debt || 0) : null;
    const prevSys = ctx.previousSystemDebt != null ? r2(ctx.previousSystemDebt) : (replay != null ? replay : stored);

    if (sup && replay != null && stored != null && !near(replay, stored))
      add('replay', 'سلامة رصيد النظام', 'bad', `الرصيد المخزّن ${fmt(stored)} لا يطابق إعادة احتساب العمليات ${fmt(replay)} ${cur()} — صحّح الرصيد قبل اعتماد أي وصل`);
    else if (sup) add('replay', 'سلامة رصيد النظام', 'ok', `الرصيد المخزّن مطابق لإعادة احتساب العمليات (${fmt(prevSys)} ${cur()})`);

    const paid = info.paid, disc = info.discount;
    if (paid == null || paid <= 0) add('paid', 'مبلغ التسديد', 'bad', 'لم يُقرأ مبلغ تسديد صالح من الوصل — أدخله يدوياً أو أعد التصوير');
    else add('paid', 'مبلغ التسديد', 'ok', `${fmt(paid)} ${cur()}`);

    if (disc == null) add('disc', 'مبلغ الخصم', 'warn', 'لا خصم مطبوع على الوصل — يُعامل كصفر');
    else if (disc < 0) add('disc', 'مبلغ الخصم', 'bad', `خصم سالب (${fmt(disc)}) — قراءة خاطئة، صحّحها يدوياً`);
    else if (paid != null && disc > paid) add('disc', 'مبلغ الخصم', 'warn', `الخصم ${fmt(disc)} أكبر من المسدد ${fmt(paid)} — تأكد من الوصل`);
    else add('disc', 'مبلغ الخصم', 'ok', `${fmt(disc)} ${cur()}`);

    const pct = pctOf(paid, disc);
    if (info.printedPct == null) add('pct', 'نسبة الخصم', paid ? 'ok' : 'warn', `محسوبة تلقائياً من الخصم والمسدد: ${pct}٪`);
    else {
      const d = Math.abs(r2(info.printedPct) - r2(pct));
      if (d <= 0.5) add('pct', 'نسبة الخصم', 'ok', `المطبوعة ${r2(info.printedPct)}٪ = المحسوبة ${pct}٪`);
      else add('pct', 'نسبة الخصم', d > 2 ? 'bad' : 'warn', `المطبوعة ${r2(info.printedPct)}٪ والمحسوبة من المبلغين ${pct}٪ — فرق ${r2(d)} نقطة`);
    }

    const expectedAfter = r2(prevSys - (kind === 'deposit' ? (+paid || 0) : (+paid || 0) + (+disc || 0)));
    let prevDiff = null, afterDiff = null;
    if (info.previousDebt == null) add('prev', 'الرصيد السابق', 'warn', 'الوصل لا يطبع رصيداً سابقاً — المقارنة غير ممكنة');
    else {
      prevDiff = r2(info.previousDebt - prevSys);
      if (near(info.previousDebt, prevSys)) add('prev', 'الرصيد السابق', 'ok', `الوصل ${fmt(info.previousDebt)} = النظام ${fmt(prevSys)} ${cur()}`);
      else add('prev', 'الرصيد السابق', 'bad', `الوصل ${fmt(info.previousDebt)} والنظام ${fmt(prevSys)} ${cur()} — الفرق ${prevDiff > 0 ? '+' : '−'}${fmt(Math.abs(prevDiff))}`);
    }
    if (info.newDebt == null) add('after', 'الرصيد بعد التسديد', 'warn', 'الوصل لا يطبع الرصيد المتبقي');
    else {
      afterDiff = r2(info.newDebt - expectedAfter);
      if (near(info.newDebt, expectedAfter)) add('after', 'الرصيد بعد التسديد', 'ok', `الوصل ${fmt(info.newDebt)} = المتوقع ${fmt(expectedAfter)} ${cur()}`);
      else add('after', 'الرصيد بعد التسديد', 'bad', `الوصل ${fmt(info.newDebt)} والمتوقع ${fmt(expectedAfter)} ${cur()} — الفرق ${afterDiff > 0 ? '+' : '−'}${fmt(Math.abs(afterDiff))}`);
    }

    if (ctx.readers === 1) add('readers', 'عدد القرّاء', 'warn', 'قارئ واحد فقط — المبالغ غير مؤيّدة بقارئ ثانٍ');
    else if (ctx.readers >= 2 && !(ctx.disputed || []).length) add('readers', 'عدد القرّاء', 'ok', `اتفق قارئان مستقلان على كل المبالغ`);
    (ctx.disputed || []).forEach(f => add('disputed:' + f.key, f.label, 'bad', `اختلف القارئان: ${f.a} مقابل ${f.b} — لا يُعتمد أيٌّ منهما قبل حسمه يدوياً`));

    if (info.receiptDate) {
      const iso = /^\d{4}-\d{2}-\d{2}$/.test(info.receiptDate) ? info.receiptDate : '';
      if (iso && iso > dateStr(Date.now() + 864e5)) add('date', 'تاريخ الوصل', 'warn', `التاريخ ${iso} في المستقبل — تأكد منه`);
      else add('date', 'تاريخ الوصل', 'ok', info.receiptDate);
    } else add('date', 'تاريخ الوصل', 'warn', 'لم يُقرأ تاريخ الوصل');

    if (info.confidence === 'low') add('conf', 'ثقة القارئ', 'warn', 'القارئ نفسه يصف القراءة بالضعيفة — راجع الصورة');
    if (info.salvaged) add('salv', 'سلامة الجواب', 'warn', 'جواب الذكاء لم يكن JSON سليماً — أُنقذت الحقول الأساسية فقط');

    const bad = checks.filter(c => c.state === 'bad');
    const status = bad.length ? 'mismatch' : (info.previousDebt == null && info.newDebt == null ? 'missing' : 'matched');
    return {
      checks, blocking: bad.length > 0, status, pct, prevSys, stored, replay, expectedAfter, prevDiff, afterDiff,
      summary: bad.length
        ? `يوجد ${bad.length} سبب يمنع الاعتماد: ${bad.map(c => c.label).join('، ')}`
        : status === 'missing' ? 'لا يوجد رصيد مطبوع على الوصل للمقارنة — بقية القراءات سليمة' : 'الوصل مطابق لحساب النظام',
    };
  }

  /* ───────────── 4) القراءة بالرؤية: قارئان مستقلان ولا يمرّ اختلافهما ───────────── */
  function dataUrlToFile(dataUrl, name) {
    const m = /^data:([^;,]+)[^,]*,([\s\S]+)$/.exec(String(dataUrl || ''));
    if (!m) return null;
    let bin; try { bin = atob(m[2].replace(/\s/g, '')); } catch (_) { return null; }
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new File([arr], name || 'receipt.jpg', { type: m[1] || 'image/jpeg' });
  }

  async function readImage(pic, signal, budgetMs) {
    const SC = window.InvoiceScanner;
    if (!SC || typeof SC.gemRun !== 'function') throw new Error('محرك قراءة الصور غير متوفر — تأكد من تحميل فاحص الفواتير');
    const ms = Math.max(20000, Math.min(+budgetMs || READ_BUDGET, 115000));
    const soft = p => p.catch(e => { if (e && e.cancelled) throw e; return { _err: String((e && e.message) || e).slice(0, 200) }; });
    const texts = await Promise.all([soft(SC.gemRun(pic, PROMPT, signal, ms)), soft(SC.otherRun(pic, PROMPT, signal, Math.min(ms, 60000)))]);
    const reads = texts.map(t => (t && t._err) ? { err: t._err } : parseReceipt(t)).filter(Boolean);
    const good = reads.filter(r => r.ok);
    if (!good.length) {
      const err = reads.map(r => r.problem || r.err).filter(Boolean).join(' ║ ') || texts.map(t => t && t._err).filter(Boolean).join(' ║ ');
      throw new Error(err || 'تعذّرت قراءة الوصل من الصورة');
    }

    /* دمج القراءتين: اتفاق → يُعتمد، اختلاف → متنازَع ولا يُحسم آلياً */
    const base = good[0].info;
    const info = Object.assign({}, base);
    const NUM = [['paid', 'مبلغ التسديد'], ['discount', 'مبلغ الخصم'], ['printedPct', 'النسبة المطبوعة'], ['previousDebt', 'الرصيد السابق'], ['newDebt', 'الرصيد المتبقي'], ['totalBefore', 'إجمالي القائمة']];
    const disputed = [];
    if (good.length > 1) {
      NUM.forEach(([k, label]) => {
        const vals = good.map(r => r.info[k]).filter(v => v != null);
        if (vals.length < 2) { if (vals.length === 1) info[k] = vals[0]; return; }
        if (vals.every(v => near(v, vals[0]))) { info[k] = r2(vals[0]); return; }
        const sorted = vals.slice().sort((a, b) => Math.abs(b) - Math.abs(a));
        info[k] = r2(sorted[0]);
        disputed.push({ key: k, label, a: fmt(r2(vals[0])), b: fmt(r2(vals[1])) });
      });
      ['supplier', 'receiptNo'].forEach(k => {
        const vals = good.map(r => String(r.info[k] || '').trim()).filter(Boolean);
        if (vals.length > 1 && arNorm(vals[0]) !== arNorm(vals[1])) {
          info[k] = vals[0];
          disputed.push({ key, label: k === 'supplier' ? 'اسم المذخر' : 'رقم الوصل', a: vals[0], b: vals[1] });
        }
      });
    }
    return { info, readers: good.length, disputed, errors: reads.map(r => r.err || r.problem).filter(Boolean) };
  }

  /* ───────────── 5) صندوق الهاتف: pos/receiptInbox (مستقل عن صندوقَي الفواتير والإدخال) ───────────── */
  function startInbox(onJob) {
    const my = ++session;
    let waited = 0;
    const attempt = () => {
      if (my !== session) return;
      /* Sync مُعلن بـ const في app.js فهو رابط lexical عام لا خاصية على window — نفس فحص cloudReady() */
      if (typeof Sync === 'undefined' || !Sync.ready || !Sync.db) {
        if (++waited === 20) toast('المزامنة مع السحابة غير جاهزة — تحقّق من الاتصال ثم أعد فتح القارئ', 'r');
        setTimeout(attempt, 1500);
        return;
      }
      if (inboxOff) return;
      const ref = Sync.db.ref(INBOX);
      const handler = snap => { if (my === session) void claim(snap, onJob); };
      ref.on('child_added', handler);
      inboxOff = () => { try { ref.off('child_added', handler); } catch (_) {} };
    };
    attempt();
  }
  function stopInbox() { session++; if (inboxOff) { inboxOff(); inboxOff = null; } }

  async function claim(snap, onJob) {
    const v = snap && snap.val();
    if (!v || v.status !== 'new' || !v.image) return;
    const ref = snap.ref;
    let won = false;
    try {
      const res = await ref.child('status').transaction(cur => (cur === 'new' ? 'processing' : undefined));
      won = !!(res && res.committed);
    } catch (_) { return; }
    if (!won) return;
    const finish = (status, message) => ref.update({ status, message: String(message || '').slice(0, 180), image: null, images: null }).catch(() => {});
    try {
      const file = dataUrlToFile(v.image);
      if (!file) throw new Error('الصورة المرسلة من الهاتف غير صالحة');
      const pic = await window.InvoiceScanner.prepImage(file);
      if (!pic || !pic.base64) throw new Error('تعذّر تجهيز الصورة للقراءة');
      const ctl = new AbortController();
      const read = await readImage(pic, ctl.signal, READ_BUDGET);
      onJob({ dataUrl: pic.dataUrl, read, node: v });
      finish('done', 'قُرئ الوصل في النظام — نفّذ الحفظ لتثبيت صورته');
    } catch (e) {
      if (e && e.cancelled) { finish('new', ''); return; }
      onJob({ error: String((e && e.message) || e).slice(0, 200), node: v });
      finish('failed', String((e && e.message) || e).slice(0, 180));
    }
  }

  /* ───────────── 6) حفظ الصورة بالسحابة مع التسديد ───────────── */
  function buildReceiptMeta(p, v) {
    return {
      no: p.info.receiptNo || '', date: p.info.receiptDate || '', readAt: Date.now(), origin: p.origin || 'desktop',
      supplierPrinted: p.info.supplier || '', confidence: p.info.confidence || '', readers: v.readers || 1,
      paid: p.info.paid, discount: p.info.discount, pct: v.pct, printedPct: p.info.printedPct,
      previousPrinted: p.info.previousDebt, previousSystem: v.prevSys, previousDiff: v.prevDiff,
      afterPrinted: p.info.newDebt, afterExpected: v.expectedAfter, afterDiff: v.afterDiff,
      status: v.status, summary: v.summary, disputed: (v.disputed || []).map(d => d.label),
    };
  }

  /* يُستدعى قبل save('payments', payDoc) داخل نموذج التسديد: يضيف الصورة والأرقام بلا حفظ مستقل */
  async function attachIfPending(payDoc) {
    const p = pending;
    if (!p || !p.dataUrl || !payDoc) return false;
    if (p.supplierId && payDoc.supplierId && p.supplierId !== payDoc.supplierId) {
      toast(`الوصل المقروء باسم «${p.supplierName || '—'}» بينما التسديد لـ«${payDoc.supplierName || '—'}» — لم تُرفق الصورة`, 'b');
      return false;
    }
    let doc = null;
    try {
      doc = await Paper.attach(
        { id: payDoc.id, listNum: p.info.receiptNo || '', supplierName: payDoc.supplierName || '', date: payDoc.date || dateStr() },
        p.dataUrl, 'receipt');
    } catch (e) {
      console.warn('receipt attach:', e);
      toast('تعذّر حفظ صورة الوصل على هذا الجهاز — سيُحفظ التسديد بلا صورة', 'r');
      return false;
    }
    if (!doc) return false;   /* Paper.attach يتكفّل برسالة السبب (صورة تالفة أو أكبر من السقف) */
    payDoc.papers = (Array.isArray(payDoc.papers) ? payDoc.papers : []).concat([doc.id]);
    payDoc.receipt = buildReceiptMeta(p, p.verify || {});
    pending = null;
    return true;
  }

  const pendingFor = supplierId => (pending && (!supplierId || !pending.supplierId || pending.supplierId === supplierId)) ? pending : null;
  const clearPending = () => { pending = null; };

  /* شريط ملخّص يُعرض داخل نموذج التسديد: يربط الوصل المقروء بعملية الحفظ الجارية */
  function pendingStrip(supplierId) {
    const p = pendingFor(supplierId);
    if (!p) return null;
    css();
    const v = p.verify || {};
    const st = v.status === 'matched' ? 'ok' : v.status === 'mismatch' ? 'bad' : 'warn';
    const strip = h('div', { class: 'rr-strip' + (st === 'warn' ? '' : ' ' + st) },
      h('span', { html: icon('receipt') }),
      h('b', {}, `وصل مقروء${p.info.receiptNo ? ' رقم ' + p.info.receiptNo : ''} — ${p.supplierName || 'بلا مذخر محدد'}`),
      h('span', { class: 'rr-check ' + st }, h('span', {}, st === 'ok' ? '✓' : st === 'warn' ? '•' : '!'), h('span', {}, v.summary || 'لم يُدقَّق بعد')),
      h('button', { class: 'mini-btn', onclick: () => { clearPending(); strip.remove(); toast('أُلغي الوصل المقروء — الأرقام تبقى كما عدّلتها', 'b'); } }, 'إلغاء الوصل'));
    return strip;
  }

  /* ───────────── 7) العرض: الوصل بنقرة واحدة ───────────── */
  function auditBlock(meta) {
    if (!meta) return null;
    const rows = [
      ['رقم الوصل', meta.no || '—'], ['تاريخ الوصل', meta.date || '—'],
      ['المبلغ المسدد', has(meta.paid) ? `${fmt(meta.paid)} ${cur()}` : '—'],
      ['الخصم', has(meta.discount) ? `${fmt(meta.discount)} ${cur()}` : '—'],
      ['النسبة المحسوبة', has(meta.pct) ? `${meta.pct}٪` : '—'],
      ['الرصيد السابق بالوصل', has(meta.previousPrinted) ? fmt(meta.previousPrinted) : 'غير مطبوع'],
      ['الرصيد السابق بالنظام', has(meta.previousSystem) ? fmt(meta.previousSystem) : '—'],
      ['الفرق', has(meta.previousDiff) ? `${meta.previousDiff > 0 ? '+' : '−'}${fmt(Math.abs(meta.previousDiff))}` : '—'],
    ];
    return h('div', { class: 'rr-grid' }, rows.map(([k, v]) => h('div', { class: 'rr-cell' }, h('small', {}, k), h('b', {}, String(v)))));
  }

  function viewer(payDoc) {
    const ids = Array.isArray(payDoc && payDoc.papers) ? payDoc.papers : [];
    const body = h('div', { class: 'pm-body' });
    if (payDoc && payDoc.receipt) body.append(h('div', { class: 'pm-card' }, auditBlock(payDoc.receipt)));
    if (!ids.length) {
      body.append(h('div', { class: 'pm-empty' }, h('span', { html: icon('paper') }),
        h('b', {}, 'لا توجد صورة وصل لهذا التسديد'),
        h('div', {}, 'تُحفظ صورة الوصل تلقائياً عند استخدام «قارئ وصل التسديد» ثم تنفيذ الحفظ في نموذج التسديد.')));
    } else {
      ids.forEach((id, i) => {
        const card = h('div', { class: 'pm-card' },
          h('div', { class: 'pm-load' }, h('span', { class: 'spinner' }), `جارٍ تحميل صورة الوصل ${i + 1} من ${ids.length}…`));
        body.append(card);
        Paper.get(id).then(d => {
          card.innerHTML = '';
          if (!d || !d.dataUrl) {
            card.append(h('div', { class: 'pm-empty' }, h('b', {}, 'تعذّر تحميل صورة الوصل'),
              h('div', {}, Sync.ready ? 'غير موجودة في السحابة ولا على هذا الجهاز.' : 'المزامنة متوقفة — افحص الاتصال بالسحابة ثم أعد المحاولة.')));
            return;
          }
          card.append(
            h('div', { class: 'pm-head' },
              h('b', {}, `وصل تسديد${(payDoc.receipt && payDoc.receipt.no) ? ' رقم ' + payDoc.receipt.no : ''} • ${payDoc.supplierName || '—'} • ${fmtDate(payDoc.ts)}`),
              h('span', {}, `${d.bytesKB || ''}KB • ${d.createdBy || '—'}`),
              h('a', { class: 'mini-btn blue', style: { flex: 'none' }, href: d.dataUrl, download: `وصل-${payDoc.supplierName || 'مذخر'}-${payDoc.date || dateStr()}.jpg` },
                h('span', { html: icon('download') }), 'تنزيل الصورة')),
            h('img', { class: 'pm-img', src: d.dataUrl, alt: 'صورة وصل التسديد' }));
        });
      });
    }
    openModal({
      title: `وصل التسديد — ${payDoc.supplierName || ''} ${fmt(payDoc.amount || 0)} ${cur()}`.trim(), icon: 'receipt', xwide: true, body,
      actions: [{ label: 'إغلاق', cls: 'g', onClick: c => c() }],
    });
  }

  /* كل وصولات مذخر ضمن فترة — تُفتح من «حسابات مجهزين» ومن «تقرير المشتريات» */
  function browser(filter = {}) {
    const sup = filter.supplierId ? findSup(filter.supplierId) : null;
    const rows = (state.payments || [])
      .filter(p => !p.deleted && (!filter.supplierId || p.supplierId === filter.supplierId))
      .filter(p => (!filter.from || p.date >= filter.from) && (!filter.to || p.date <= filter.to))
      .filter(p => Array.isArray(p.papers) && p.papers.length)
      .sort((a, b) => b.ts - a.ts);
    const body = h('div', { class: 'pm-body' });
    if (!rows.length) {
      body.append(h('div', { class: 'pm-empty' }, h('span', { html: icon('receipt') }),
        h('b', {}, 'لا وصولات محفوظة بعد'),
        h('div', {}, sup ? `لا توجد صورة وصل لأي تسديد للمذخر «${sup.name}»${filter.from ? ' ضمن الفترة المحددة' : ''}.` : 'اختر مذخراً أو وسّع الفترة، ثم اقرأ وصلاً جديداً من «قارئ وصل التسديد».')));
    } else {
      body.append(h('div', { class: 'tbl-scroll' }, h('table', { class: 'tbl' },
        h('thead', {}, h('tr', {}, h('th', {}, 'المذخر'), h('th', {}, 'التاريخ'), h('th', {}, 'رقم الوصل'), h('th', {}, 'المسدد'), h('th', {}, 'الخصم'), h('th', {}, 'النسبة'), h('th', {}, 'مطابقة الرصيد'), h('th', {}, 'الوصل'))),
        h('tbody', {}, rows.map(p => {
          const m = p.receipt || {};
          const st = m.status === 'matched' ? 'ok' : m.status === 'mismatch' ? 'bad' : '';
          return h('tr', {},
            h('td', { class: 'td-name' }, p.supplierName || '—'),
            h('td', { class: 'mono' }, fmtDate(p.ts)),
            h('td', { class: 'mono' }, m.no || '—'),
            h('td', { class: 'td-num' }, fmt(p.amount || 0)),
            h('td', { class: 'td-num' }, fmt(p.discount || 0)),
            h('td', { class: 'td-num' }, has(m.pct) ? `${m.pct}٪` : '—'),
            h('td', { class: 'recon-status-cell ' + (st || 'muted') }, st ? h('b', {}, m.status === 'matched' ? '✓ مطابق' : '! يوجد فرق') : '—'),
            h('td', {}, h('div', { class: 'row-act' },
              h('button', { class: 'icon-btn view', title: 'عرض صورة الوصل', html: icon('eye'), onclick: () => viewer(p) }))));
        })))));
    }
    openModal({
      title: sup ? `وصولات التسديد — ${sup.name}` : 'وصولات التسديد المحفوظة', icon: 'receipt', xwide: true, body,
      actions: [{ label: 'إغلاق', cls: 'g', onClick: c => c() }],
    });
  }

  /* ───────────── 8) النافذة الرئيسية ───────────── */
  async function analyze(dataUrl, origin, box, onDone) {
    box.innerHTML = '';
    box.append(h('div', { class: 'rr-wait' }, h('span', { class: 'spinner' }), 'جارٍ قراءة الوصل بقارئَي الذكاء… لا تغلق النافذة'));
    try {
      const file = dataUrlToFile(dataUrl);
      const pic = file ? await window.InvoiceScanner.prepImage(file) : null;
      if (!pic || !pic.base64) throw new Error('تعذّر تجهيز الصورة — أعد التقاطها');
      const ctl = new AbortController();
      const read = await readImage(pic, ctl.signal, READ_BUDGET);
      pending = null;
      onDone({ dataUrl: pic.dataUrl, read, origin });
    } catch (e) {
      box.innerHTML = '';
      box.append(h('div', { class: 'rr-check bad' }, h('span', {}, '!'), h('div', {}, String((e && e.message) || e))));
    }
  }

  function renderResult(box, res, opts) {
    const { read, dataUrl, origin } = res;
    const info = read.info;
    const idn = identify(info.supplier);
    let sup = idn.hit || (opts.supplierId ? findSup(opts.supplierId) : null);
    if (!sup && !idn.ambiguous && opts.supplierId) sup = findSup(opts.supplierId);
    let v = sup ? verify(info, sup, { kind: opts.kind, readers: read.readers, disputed: read.disputed }) : null;

    const draw = () => {
      box.innerHTML = '';
      /* المذخر: إما محسوم أو يُحسم باليد — لا يمرّ غموض */
      const supBox = h('div', { class: 'rr-sup' });
      if (sup && !idn.ambiguous) {
        supBox.append(h('span', { html: icon('suppliers') }), h('b', {}, sup.name),
          h('span', { class: 'rr-note' }, `حُدد بـ«${idn.tier || 'اختيارك'}» من اسم الوصل: ${info.supplier || '—'}`),
          h('div', { style: { flex: '1' } }),
          h('button', { class: 'mini-btn', onclick: () => pick() }, 'تغيير المذخر'));
        if (opts.supplierId && sup.id !== opts.supplierId)
          supBox.append(h('div', { class: 'rr-note', style: { color: 'var(--red)', width: '100%' } },
            `انتبه: الوصل باسم «${sup.name}» بينما النافذة مفتوحة لـ«${(findSup(opts.supplierId) || {}).name || '—'}»`));
      } else {
        supBox.append(h('span', { html: icon('warn') }),
          h('b', {}, idn.ambiguous ? `تحديد المذخر مطلوب — ${idn.tier}` : 'لم يُطابق اسم الوصل أي مذخر — حدده يدوياً'),
          h('div', { class: 'rr-note', style: { width: '100%' } }, `الاسم المقروء: ${info.supplier || info.supplierRaw || '—'}`));
      }
      box.append(supBox);

      /* الأرقام */
      box.append(h('div', { class: 'rr-grid' },
        h('div', { class: 'rr-cell' }, h('small', {}, 'مبلغ التسديد'), h('b', {}, has(info.paid) ? `${fmt(info.paid)} ${cur()}` : '—')),
        h('div', { class: 'rr-cell' }, h('small', {}, 'مبلغ الخصم'), h('b', {}, has(info.discount) ? `${fmt(info.discount)} ${cur()}` : '—')),
        h('div', { class: 'rr-cell' }, h('small', {}, 'النسبة (محسوبة تلقائياً)'), h('b', {}, `${v ? v.pct : pctOf(info.paid, info.discount)}٪`)),
        h('div', { class: 'rr-cell' }, h('small', {}, 'النسبة المطبوعة'), h('b', {}, has(info.printedPct) ? `${r2(info.printedPct)}٪` : 'غير مطبوعة')),
        h('div', { class: 'rr-cell' }, h('small', {}, 'الرصيد السابق بالوصل'), h('b', {}, has(info.previousDebt) ? `${fmt(info.previousDebt)} ${cur()}` : 'غير مطبوع')),
        h('div', { class: 'rr-cell' }, h('small', {}, 'الرصيد السابق بالنظام'), h('b', {}, v && has(v.prevSys) ? `${fmt(v.prevSys)} ${cur()}` : '—'))));

      /* المقارنة بنفس شكل تدقيق الحساب في النظام */
      if (v) {
        const matched = v.status === 'matched';
        box.append(h('div', { class: 'recon-status ' + (matched ? 'ok' : 'bad') },
          h('span', { class: 'recon-mark' }, matched ? '✓' : '!'),
          h('div', {}, h('b', {}, matched ? 'الوصل مطابق لحساب المذخر' : v.status === 'missing' ? 'لا يوجد رصيد مطبوع للمقارنة' : 'يوجد فرق في الحساب'),
            h('p', {}, v.summary))));
        box.append(h('div', { class: 'recon-grid' },
          h('div', {}, h('small', {}, 'رصيد الوصل السابق'), h('b', {}, has(info.previousDebt) ? fmt(info.previousDebt) : '—')),
          h('div', {}, h('small', {}, 'رصيد النظام السابق'), h('b', {}, fmt(v.prevSys))),
          h('div', { class: v.prevDiff > 0 ? 'up' : v.prevDiff < 0 ? 'down' : '' }, h('small', {}, 'الفرق'),
            h('b', {}, v.prevDiff == null ? '—' : `${v.prevDiff > 0 ? '+' : '−'}${fmt(Math.abs(v.prevDiff))}`)),
          h('div', {}, h('small', {}, 'المتوقع بعد التسديد'), h('b', {}, fmt(v.expectedAfter)))));
      }

      /* كل فحص على حدة */
      box.append(h('div', { class: 'rr-checks' }, (v ? v.checks : [{ key: 'sup', label: 'تحديد المذخر', state: 'bad', detail: 'لا يمكن تدقيق أي مبلغ قبل تحديد المذخر' }])
        .map(c => h('div', { class: 'rr-check ' + c.state }, h('span', {}, c.state === 'ok' ? '✓' : c.state === 'warn' ? '•' : '!'),
          h('div', {}, h('b', {}, c.label), ' — ', c.detail)))));

      if (info.notes) box.append(h('div', { class: 'rr-note' }, `ملاحظة الوصل: ${info.notes}`));
      box.append(h('img', { class: 'rr-shot', src: dataUrl, alt: 'صورة وصل التسديد' }));

      const blocked = !sup || (v && v.blocking);
      box.append(h('div', { class: 'rr-cap' },
        h('button', { class: 'btn g', disabled: blocked, onclick: () => accept() },
          h('span', { html: icon('cash') }), 'تعبئة نموذج التسديد ومتابعة الحفظ'),
        h('button', { class: 'btn n', onclick: () => analyze(dataUrl, origin, box, onDone2) }, h('span', { html: icon('refresh') }), 'إعادة التدقيق'),
        blocked ? h('span', { class: 'rr-note' }, sup ? 'لا يمكن المتابعة قبل حسم البنود الحمراء أعلاه' : 'حدد المذخر أولاً') : null));

      if (idn.candidates && idn.candidates.length && (!sup || idn.ambiguous)) box.append(pickList());
      function pickList() {
        return h('div', { class: 'rr-cand' },
          h('div', { class: 'rr-note' }, 'مرشّحون من قائمة المجهزين — اضغط الاسم الصحيح:'),
          idn.candidates.slice(0, 6).map(s => h('button', { onclick: () => { sup = s; idn.ambiguous = false; idn.tier = 'اختيار المستخدم'; draw(); } }, s.name)));
      }
      function pick() {
        const sel = h('select', {}, live().map(s => h('option', { value: s.id, selected: sup && s.id === sup.id }, s.name)));
        openModal({
          title: 'تحديد المذخر', icon: 'suppliers',
          body: h('div', { class: 'form-grid' }, h('div', { class: 'f-field full' }, h('label', {}, 'المذخر'), sel),
            h('div', { class: 'f-field full' }, h('div', { class: 'bn-tip' }, `الاسم المقروء من الوصل: ${info.supplier || '—'}`))),
          actions: [{ label: 'إلغاء', cls: 'n', onClick: c => c() },
            { label: 'اعتماد', cls: 'g', big: true, onClick: c => { sup = findSup(sel.value); idn.ambiguous = false; idn.tier = 'اختيار المستخدم'; c(); draw(); } }],
        });
      }
      function accept() {
        pending = { supplierId: sup.id, supplierName: sup.name, info, verify: v, dataUrl, origin };
        toast(`الوصل جاهز — المذخر «${sup.name}» • ${fmt(info.paid || 0)} ${cur()} • خصم ${fmt(info.discount || 0)} • ${v.pct}٪`, 'g');
        if (typeof opts.onAccept === 'function') opts.onAccept(pending);
        else openPaymentModal(sup.id);
      }
    };
    const onDone2 = r => { res = r; renderResult(box, r, opts); };
    draw();
  }

  function open(opts = {}) {
    css();
    const box = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '12px' } });
    const capBox = h('div', { class: 'rr-cap' });
    const fileIn = h('input', { class: 'rr-file', type: 'file', accept: 'image/*' });
    const wait = h('div', { class: 'rr-wait' }, h('span', { class: 'spinner' }), 'بانتظار صورة من هاتف الماسح… (اختر وضع «وصولات» في الهاتف)');
    wait.hidden = true;

    const onJob = job => {
      if (job.error) {
        wait.hidden = true;
        box.prepend(h('div', { class: 'rr-check bad' }, h('span', {}, '!'), h('div', {}, job.error)));
        toast('فشلت قراءة الوصل: ' + job.error, 'r');
        return;
      }
      wait.hidden = true;
      renderResult(box, job, Object.assign({}, opts, { onAccept: opts.onAccept }));
    };

    capBox.append(
      h('button', { class: 'btn b', onclick: () => { startInbox(onJob); wait.hidden = false; box.prepend(wait); toast('انتظر التصوير من الهاتف — الوضع: وصلات', 'b'); } },
        h('span', { html: icon('camera') }), 'التقاط من الهاتف'),
      h('button', { class: 'btn n', onclick: () => fileIn.click() }, h('span', { html: icon('paper') }), 'اختيار صورة من الجهاز'),
      fileIn,
      h('div', { class: 'rr-note' }, opts.supplierId ? `مفتوح للمذخر «${(findSup(opts.supplierId) || {}).name || '—'}» — التحديد النهائي يبقى من الوصل نفسه` : 'يُحدد المذخر تلقائياً من اسم الوصل، ويُطلب حسمه يدوياً عند أي لبس'));

    fileIn.addEventListener('change', () => {
      const f = fileIn.files && fileIn.files[0];
      fileIn.value = '';
      if (!f) return;
      const fr = new FileReader();
      fr.onload = () => analyze(String(fr.result), 'desktop', box, r => renderResult(box, r, opts));
      fr.onerror = () => toast('تعذّر فتح الصورة', 'r');
      fr.readAsDataURL(f);
    });

    box.append(capBox);
    openModal({
      title: 'قارئ وصل التسديد', icon: 'receipt', xwide: true, body: box,
      onClose: () => stopInbox(),
      actions: [{ label: 'إغلاق', cls: 'n', onClick: c => { stopInbox(); c(); } }],
    });
  }

  return { open, viewer, browser, identify, verify, parseReceipt, attachIfPending, pendingFor, pendingStrip, clearPending, startInbox, stopInbox };
})();
/* app.js يستدعي ReceiptReader مجرّداً وأحياناً عبر window.ReceiptReader — الربط المجرّد وحده لا يكفي */
window.ReceiptReader = ReceiptReader;
