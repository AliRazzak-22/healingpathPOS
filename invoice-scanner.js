/* ═══════════════════════════════════════════════════════════════
   الماسح الذكي — قراءة الفواتير الورقية بالصور (Gemini API)
   • يرفع الصورة → يستخرج (الاسم، الشركة، الكمية، السعر) بصيغة JSON
   • يبحث في مخزن الصيدلية أولاً ويمنع إنشاء أي صنف مكرر
   • الأصناف غير الموجودة تُنشأ بنفس أسلوب أصنافك (براند/شركة/شكل/وحدة/سعر + باركود مولّد)
   • جدول مراجعة قابل للتعديل → استيراد مباشر إلى قائمة الشراء
   ═══════════════════════════════════════════════════════════════ */
window.InvoiceScanner = (() => {
  let mounted = null;

  
  const PROMPT = `You are an expert pharmaceutical invoice OCR system for an Iraqi pharmacy.
Analyze the attached invoice page image(s) and extract EVERY product line item into ONE combined invoice.
When TWO pages are supplied, page 1 contains the first items and page 2 is its continuation/appendix. Read both in order, keep every distinct line, and never repeat a line just because it appears in a table header or footer. Prefer supplier and list_no from page 1; use page 2 only when page 1 does not show them.
Return ONLY a JSON object (no markdown, no explanation) in this exact shape:
{"supplier":"","list_no":"","invoice_date":"","invoice_time":"","previous_debt":null,"current_debt":null,"debt_evidence":"","debt_page":1,"debt_confidence":"","items":[{"name":"","sci":"","dose_value":"","dose_unit":"","form":"","expiry":"","company":"","quantity":0,"bonus_qty":0,"bonus_on":"","unit_price":0,"total":0,"read":""}]}
Header rules — both are printed at the TOP of the first sheet, outside the item table, and are the most valuable data on the invoice:
- invoice_date: the supplier's PRINTED list date near the list number (usually top-left), normalized to YYYY-MM-DD. Never use today's date or the scan date. Use "" when absent.
- invoice_time: the PRINTED list clock time beside that date/number in 24-hour HH:mm format. Never use the scan/upload time. Use "" when absent. If only the date is printed, keep invoice_date and leave invoice_time empty.
- supplier: the wholesaler name exactly as printed. Keep its own script (Arabic stays Arabic, English stays English). Copy ONLY the name — no address, phone, date, slogan or logo text. Use "" when absent.
- list_no: the list / bill number printed at the top after words like رقم القائمة، قائمة رقم، سند رقم، رقم الفاتورة، INV NO، BILL NO، INVOICE NO، NO:. Output digits only exactly as printed (Arabic-Indic ١٢٣ is fine), e.g. "154". Never use a date, a phone number or a money total as list_no. Use "" when absent.
Debt rules — read the account summary near the BOTTOM of the invoice, beside or below the final money total:
- previous_debt: the supplier's balance BEFORE this invoice. Labels include الدين السابق، الدين القديم، الرصيد السابق، حساب سابق، previous balance، old balance، previous debt، brought forward، credit from last bill. Output a plain number or null. Zero is a valid value; never convert an explicit zero to null.
- current_debt: the balance AFTER adding this invoice, labels such as الدين الحالي، الدين الجديد، الرصيد الحالي، إجمالي الدين، current balance، new balance، total debt، balance after. Output a plain number or null.
- Never use the invoice grand total, amount paid, or a product line total as either debt. If both printed balances exist, current_debt normally equals previous_debt plus this invoice's net total; use this only to detect a doubtful read, never to invent a missing printed balance.
- debt_evidence: copy the complete printed debt-summary text verbatim, including both labels and amounts. This is required for manual review.
- debt_page: the supplied page number (1 or 2) containing the printed debt summary. Use 1 when there is only one page.
- debt_confidence: your own reading confidence for the debt values: "high", "medium", or "low". Use "low" when the text is blurred, cropped, or ambiguous. Never guess a numeric confidence.
- Ignore other footer content, but NEVER ignore these debt balances merely because they are in the footer.
Splitting rules — these are the most important rules:
- Every printed strength and dosage form belongs to its OWN field, NEVER inside "name".
  "GLUCOPHAGE 850 MG TAB" -> name:"Glucophage", dose_value:"850", dose_unit:"mg", form:"Tab".
  "AMOXICILLIN 500MG CAPS" -> name:"Amoxicillin", dose_value:"500", dose_unit:"mg", form:"Cap".
  "CTILAXIN 1GR INJ"       -> name:"Ctilaxin", dose_value:"1", dose_unit:"g", form:"Amp".
  "DERMOBELNE CREAM 15G"   -> name:"Dermobelne", dose_value:"", dose_unit:"", form:"Cream" (15G is pack size, not strength).
- name: trade/brand name ONLY, in English (Latin) letters exactly as printed, Left-to-Right. No Arabic, no company, no strength, no form, no pack size.
- If the manufacturer looks glued to the front or back of the brand string, put ONLY the brand in name and the manufacturer in company.
- If one brand appears several times with different strengths, keep each as its own line and fill dose_value + dose_unit for each.
Field rules:
- dose_value: digits only as a string (e.g. "850", "0.25", "10"). Use "" when no strength is printed.
- dose_unit: exactly one of mg, mcg, g, ml, %, IU (lowercase except IU). For "250mg/5ml" use dose_value "250" + dose_unit "mg". Use "" when unknown.
- form: one of Tab, Cap, Amp, Vial, Gum, Syrup, Susp, Supp, Drops, Cream, Oint, Gel, Sachet, Spray, Inhaler, Patch, Infusion. Otherwise "".
- sci: scientific (generic) name if printed, else "".
- expiry: printed expiry for this line normalized to "YYYY-MM", else "".
- company: manufacturer/brand owner as printed, else "".
- read: copy the COMPLETE printed product line verbatim, including trade/scientific name, manufacturer, strength, dosage form, pack size, quantity and price. This raw line is retained for deterministic token auditing and must never be replaced by a summary.
- quantity: PAID pieces only (the bonus pieces must NOT be inside it). unit_price: price per paid piece. total: line total. Plain numbers, 0 when unreadable.
Bonus rules:
- Written inline like "10+1", "12(1)", "24+2 free": quantity = the paid number, bonus_qty = the free number.
- Printed on its own line (under words like BONUS, FREE, GIFT, OFFER, هدية, مجاني, بونص) or a line that has quantity but NO unit_price and NO total: keep it as a line with unit_price 0, total 0, bonus_qty = its free pieces, bonus_on = the brand name of the paid line it belongs to (same brand, usually the line above).
- Never count bonus pieces as purchased quantity and never invent a price for a bonus line.
Ignore other footers, item-table numbers, taxes, shipping and any non-product line. Never invent a product that is not printed.
Output must start with { and end with } and nothing else.`;

  /* تطبيع النص: توحيد الهمزات والتاء والياء + إزالة التشكيل والرموز — لمطابقة دقيقة */
  const norm = s => String(s == null ? '' : s)
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640\u0670]/g, '')
    .replace(/[إأآٱا]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/[^a-z0-9\u0600-\u06FF]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  /* تشابه توكني (Dice) — للتغلب على اختلاف ترتيب الكلمات والحروف الزائدة */
  function sim(a, b) {
    const A = new Set(String(a).split(' ').filter(Boolean));
    const B = new Set(String(b).split(' ').filter(Boolean));
    if (!A.size || !B.size) return 0;
    let inter = 0; A.forEach(t => { if (B.has(t)) inter++; });
    return (2 * inter) / (A.size + B.size);
  }

    /* ★ استخراج النص اللاتيني داخل الأقواس: «بايونير (Pioneer)» ← pioneer */
  const latinOf = s => { const m = String(s || '').match(/[(\[]([A-Za-z][A-Za-z0-9&.\- ]{1,40})[)\]]/); return m ? norm(m[1]) : ''; };

  /* ★ حل مشكلة الشركات: المقروء إنكليزي والمسجّل «عربي (إنكليزي)» —
     المطابقة على النص الكامل + على اللاتيني داخل الأقواس معاً */
  function resolveCompany(scanned) {
    const raw = String(scanned || '').trim();
    if (!raw) return '';
    const cn = norm(raw);
    const cs = state.settings.companies || [];
    let hit = cs.find(c => norm(c.name) === cn);
    if (!hit) hit = cs.find(c => { const l = latinOf(c.name); return l && (l === cn || l.includes(cn) || cn.includes(l)); });
    if (!hit) hit = cs.find(c => { const n2 = norm(c.name); return n2 && (n2.includes(cn) || cn.includes(n2)); });
    return hit ? hit.name : raw;
  }

  /* نقاط إضافية عند تطابق الشركة (تكسر التعادل بين أسماء متشابهة) */
  function companyBonus(p, company) {
    const cn = norm(company); if (!cn) return 0;
    const full = norm(p.company), lat = latinOf(p.company);
    if (full && full === cn) return 20;
    if (lat && (lat === cn || lat.includes(cn) || cn.includes(lat))) return 20;
    if (full && (full.includes(cn) || cn.includes(full))) return 10;
    return 0;
  }

  /* ★ توحيد الإكسباير إلى YYYY-MM من أي صيغة مكتوبة في ورقة المذخر (05/2027، 2027-05، 05-27…) */
  function normExpiry(v) {
    const s = String(v || '').trim();
    if (!s) return '';
    let y, mo;
    const m = s.match(/(\d{4})[\s\/\-.](\d{1,2})/) || s.match(/(\d{1,2})[\s\/\-.](\d{2,4})/);
    if (m) {
      if (m[1].length === 4) { y = +m[1]; mo = +m[2]; }
      else { mo = +m[1]; y = +m[2]; if (y < 100) y += 2000; }
    } else {
      const y4 = s.match(/(20\d{2})/);
      if (y4) { y = +y4[1]; mo = 12; } else return '';
    }
    if (!(y >= 2020 && y <= 2060) || !(mo >= 1 && mo <= 12)) return '';
    return `${y}-${String(mo).padStart(2, '0')}`;
  }

  /* ★ الاسم التجاري المجرَّد: تُحذف الجرعة والشكل الصيدلاني وكل نص بين قوسين —
     فيُطابَق «Glucophage 850 mg Tab» (المكتوب في خانة الاسم) على «Glucophage 850mg Tab» المسجَّل بالمخزن،
     ولا تُحاسب الشركة لو كُتبت خطأً داخل حقل الاسم */
  const BRACKET_RE = /\([^)]*\)|\[[^\]]*\]/g;
  const STRENGTH_RE = /\d+(?:[.,]\d+)?\s*(?:mg|mcg|ug|gram|grams|g|ml|iu|ui|units?|kiu|%)+(?:\s*\/\s*\d+\s*(?:ml|dose|doses|tab|s)?)?%?/gi;
  const FORMTXT_RE = /\b(?:tablets?|tabs?|capsules?|caps?|ampoules?|ampuls?|amps?|vials?|syrups?|suspensions?|susp|drops?|cream|ointment|oint|gel|suppositories?|supp|sachets?|sprays?|inhalers?|patches?|infusions?|solution|sln|soln|inj|injection|rotacap|mdi|odt|films?|pessaries?|inserts?|kit)\b/gi;
  const FORM_SYNS = { tab: 'tab', tabs: 'tab', tablet: 'tab', cap: 'cap', caps: 'cap', capsule: 'cap', gum: 'gum',
    amp: 'amp', ampul: 'amp', ampoule: 'amp', vial: 'vial', syrup: 'syrup', sirup: 'syrup', syp: 'syrup',
    susp: 'susp', suspension: 'susp', drops: 'drops', drop: 'drops', cream: 'cream', oint: 'oint', ointment: 'oint',
    gel: 'gel', supp: 'supp', suppository: 'supp', sachet: 'sachet', spray: 'spray', inhaler: 'inhaler',
    patch: 'patch', infusion: 'infusion', solution: 'solution', sln: 'solution', soln: 'solution', inj: 'solution',
    injection: 'solution', rotacap: 'rotacap', mdi: 'mdi', odt: 'odt', film: 'film', pessary: 'pessary', kit: 'kit' };
  /* ★ شركة كُتبت داخل حقل الاسم: تُنقل إلى حقل الشركة فلا تُفقد المطابقة (ولا تُمسح من الاسم المعروض) */
  function liftCompanyFromName(brand, company) {
    const cs = new Set(norm(company).split(' ').filter(w => w.length >= 4));
    if (!cs.size) return String(brand || '');
    const keep = String(brand || '').split(/\s+/).filter(w => w && !cs.has(norm(w)));
    return keep.length ? keep.join(' ') : String(brand || '');
  }
  const formKey = s => { const k = norm(s).split(' ')[0] || ''; return FORM_SYNS[k] || k; };
  function brandCore(s) {
    return norm(String(s || '').replace(BRACKET_RE, ' ').replace(STRENGTH_RE, ' ').replace(FORMTXT_RE, ' '))
      .replace(/\s+/g, ' ').trim();
  }
  /* رقم الجرعة ووحدها من أي نص: «850mg»، «250mg/5ml»، «10 %» (بلا norm — لأن norm يمسح علامة %) */
  function doseParts(s) {
    const m = String(s || '').toLowerCase().match(/(\d+(?:[.,]\d+)?)\s*(mg|mcg|ug|iu|ui|ml|g|%)/);
    if (!m) return { v: 0, u: '' };
    return { v: parseFloat(m[1].replace(',', '.')), u: (m[2] === 'ui' ? 'iu' : m[2] === 'ug' ? 'mcg' : m[2]) };
  }

  /* ★ المطابقة بذكاء كامل: (١) الاسم التجاري وحده يجلب كل المرشحين — كل جرعات الغلوكوفاج تدخل معاً،
     (٢) الاسم العلمي + الشركة + الجرعة + الشكل + سعر المذخر تحسم أيها المقصود،
     (٣) لا يُقال «جديد» إلا بعد استنفاد الاسم العلمي واللاتيني داخل الأقواس والخطأ الإملائي — فيكون غير موجود فعلاً */
  /* ★ قرينة السعر: مقاربته لسعر المذخر المسجَّل قرينة قوية، والبون الشاسع يعني أن المرشح خطأ */
  /* ★ قرينة السعر: ورقة المذخر تسعّر القطعة غالباً والمخزن يسعّر العلبة — فلا مقارنة إلا بالأرخص
     احتمالاً (سعر الوحدة الصغرى) وإلا غُلِّطت أصناف التعبئة الثنائية بصحيحها */
  function priceBonus(p, price) {
    const pr = +price || 0;
    const top = +p.purchasePriceTop || 0;
    if (!(pr > 0) || !(top > 0)) return 0;
    let base = top;
    try { if (typeof baseFactor === 'function') base = Math.min(top, top / Math.max(1, baseFactor(p))); } catch (_) {}
    let best = -8;
    [top, base].forEach(B => {
      const r = pr / B;
      const v = r >= 0.85 && r <= 1.75 ? 16 : r >= 0.55 && r <= 2.8 ? 6 : -8;
      if (v > best) best = v;
    });
    return best;
  }
  /* ★ الاسم العلمي يقود إلى الصنف ولو اختلف البراند: «Metformin» ← Glucophage 500mg */
  function sciBonus(p, sci) {
    const q = norm(sci);
    if (!q) return 0;
    const a = norm(p.scientificName), b = brandCore(p.brandName);
    if (a && (a === q || a.includes(q) || q.includes(a))) return 30;
    const qs = q.split(' ')[0] || '', as = a ? a.split(' ')[0] : '';
    if (qs.length >= 4 && as.length >= 4) { const t = _tokScore(qs, as, true); if (t >= 45) return 22; }
    if (b && (b === q || b.includes(q) || q.includes(b))) return 14;
    return 0;
  }
  /* ★ اسم الفاتورة قد يكون لاتينياً والصنف مسجَّل بالعربي: نبحث اللاتيني في الاسم العلمي وفي الأقواس */
  function nameSciBonus(p, name) {
    const c = brandCore(name);
    if (!c) return 0;
    const cands = [norm(p.scientificName), latinOf(p.scientificName), latinOf(p.brandName)].filter(Boolean);
    let best = 0;
    cands.forEach(a => {
      let v = 0;
      if (a === c || a.includes(c) || c.includes(a)) v = 34;
      else { const t = _tokScore(c.split(' ')[0] || '', a.split(' ')[0] || '', true);
        v = t >= 60 ? 30 : t >= 45 ? 22 : t >= 25 ? 12 : 0; }
      if (v > best) best = v;
    });
    return best;
  }
  /* ═══ بصمة الصنف ═══
     المخزن الحقيقي لا يملأ «الحرعة» ولا الشركة: التفاصيل كلها مكتوبة داخل الاسم التجاري —
     «AMOXILLIN-500MG» و«ASPIRIN 100MG BAYER» و«Betaloc ZOK 50mg Tab» و«Atacand Plus 16/12.5mg Tab».
     لذا يُفكَّك الاسم نفسه: جرعاته، أشكاله، مُتميِّزاته (XR/SR/PLUS)، حجم علبته، وكلمات شركته. */
  const MASS = { mg: 1, mcg: 0.001, g: 1000 };
  const unitNorm = u => ({ ui: 'iu', ug: 'mcg', 'µg': 'mcg', unit: 'iu', units: 'iu' }[String(u || '').toLowerCase()] || String(u || '').toLowerCase());
  const DOSE_TAIL = /\d+(?:[.,]\d+)?\s*(?:mg|mcg|ug|µg|iu|ui|units?|g|gram|grams|ml|%)(?:\s*\/\s*\d+(?:[.,]\d+)?\s*(?:ml|dose|doses|tab|s)?(?:\s*(?:mg|mcg|g|iu|%))?)?/gi;
  /* كل الجرعات من أي نص: «16/12.5mg» جرعتان، «100mg/5ml» جرعة + حجم مُخفِّف */
  function doseList(txt) {
    const re = /(\d+(?:[.,]\d+)?)\s*(?:\/\s*(\d+(?:[.,]\d+)?)\s*)?(mg|mcg|ug|µg|iu|ui|units?|g|gram|grams|ml|%)/gi, out = [];
    let m;
    /* الجرعة الواحدة قد تُقرأ مرتين: «500mg» في حقل الحرعة و«Panadol 500mg Tab» في الاسم —
       وحدهما جرعة واحدة. بلا هذا التطبيع يظن المحرّك أن المسجَّل مركّب الجرعتين فيرفض السطر. */
    const push = (v, u) => {
      if (!(v > 0)) return;
      const d = { v, u }, k = MASS[u] ? 'm' + massOf(d) : u + ':' + v;
      if (!out.some(o => (MASS[o.u] ? 'm' + massOf(o) : o.u + ':' + o.v) === k)) out.push(d);
    };
    while ((m = re.exec(String(txt || '')))) {
      const u = unitNorm(m[3]);
      push(parseFloat(m[1].replace(',', '.')), u);
      if (m[2]) push(parseFloat(m[2].replace(',', '.')), u);
    }
    return out;
  }
  const massOf = d => d.v * (MASS[d.u] || 0);
  const isMassish = d => !!MASS[d.u] || d.u === 'iu';
  const NUM_TOK = /^\d+(?:[.,]\d+)?$/;
  function doseEq(a, b) {
    if (!a || !b) return false;
    if (!a.u || !b.u) return Math.abs(a.v - b.v) < 1e-9;                       /* رقم بلا وحدة: الرقم وحده يحكم */
    if (MASS[a.u] && MASS[b.u]) return Math.abs(massOf(a) - massOf(b)) < 1e-9; /* 0.5g = 500mg */
    return a.u === b.u && Math.abs(a.v - b.v) < 1e-9;                          /* ml مع ml، ٪ مع ٪، IU مع IU */
  }
  const sameDose = (X, Y) => X.some(a => Y.some(b => doseEq(a, b)));
  /* الحجم المطبوع على العلبة: 100ml / 500ml / 30g — هو الفاصل بين نورمل سلاين 100 و500 */
  const volList = txt => doseList(txt).filter(d => d.u === 'ml').map(d => d.v);
  const pctList = txt => doseList(txt).filter(d => d.u === '%').map(d => d.v);
  /* المُتميِّزات التي تُنتج صنفاً آخر باسمٍ شبه نفسه: XR غير SR غير PLUS غير العادي */
  const MOD_MAP = { xr: 'xr', sx: 'xr', sr: 'sr', cr: 'sr', er: 'sr', retard: 'sr', zok: 'sr', cont: 'sr',
    plus: 'plus', forte: 'forte', fort: 'forte', extra: 'extra', max: 'max', intense: 'intense', pro: 'pro',
    odt: 'odt', mdi: 'mdi', depot: 'depot', long: 'long', ultra: 'ultra', duo: 'duo', combo: 'combo', comp: 'combo' };
  function modSet(txt) {
    const o = new Set();
    String(txt || '').replace(DOSE_TAIL, ' ').toLowerCase()
      .split(/[^a-z0-9\u0600-\u06FF]+/).forEach(w => { if (MOD_MAP[w]) o.add(MOD_MAP[w]); });
    return o;
  }
  function formSet(txt) {
    const o = new Set();
    String(txt || '').toLowerCase().split(/[^a-z0-9\u0600-\u06FF]+/)
      .forEach(w => { if (FORM_SYNS[w]) o.add(FORM_SYNS[w]); });
    return o;
  }
  /* كلمات الشركة داخل الاسم: من حقل الشركة ومن قائمة الشركات المسجّلة — فلا تُحسب فرقاً في الاسم */
  function companyWords() {
    const o = new Set();
    const add = s => {
      norm(s).split(' ').forEach(w => { if (w.length >= 4) o.add(w); });
      latinOf(s).split(' ').forEach(w => { if (w.length >= 4) o.add(w); });
    };
    (state.settings.companies || []).forEach(c => c && add(c.name));
    return o;
  }
  const FORM_LABEL = { tab: 'Tab', cap: 'Cap', amp: 'Amp', vial: 'Vial', syrup: 'Syrup', susp: 'Susp', drops: 'Drops', cream: 'Cream', oint: 'Oint', gel: 'Gel', supp: 'Supp', sachet: 'Sachet', spray: 'Spray', inhaler: 'Inhaler', patch: 'Patch', infusion: 'Infusion', solution: 'Solution', rotacap: 'Rotacap', mdi: 'MDI', odt: 'ODT', film: 'Film', pessary: 'Pessary', kit: 'Kit', gum: 'Gum' };
  const NAME_NOISE = new Set(['box', 'boxes', 'pack', 'packs', 'packet', 'strip', 'strips', 'pc', 'pcs', 'piece', 'pieces', 'qty', 'quantity', 'price', 'total', 'exp', 'expiry', 'bonus', 'free', 'gift', 'offer', 'invoice', 'list', 'no']);
  function companyWordSet(company) {
    const out = new Set();
    [company, ...(state.settings.companies || []).map(c => c && c.name)].filter(Boolean).forEach(value => {
      norm(value).split(' ').forEach(w => { if (w.length >= 3) out.add(w); });
    });
    return out;
  }
  function isCompanyOnly(name, company = '') {
    const key = norm(name);
    if (!key) return true;
    const phrases = [company, ...(state.settings.companies || []).map(c => c && c.name)].map(norm).filter(Boolean);
    if (phrases.some(p => p === key || (key.split(' ').length === 1 && (p.includes(key) || key.includes(p))))) return true;
    const words = companyWordSet(company);
    return key.split(' ').every(w => words.has(w));
  }
  function medicineName(value, company = '') {
    const companyWords = companyWordSet(company);
    return String(value || '')
      .replace(BRACKET_RE, ' ').replace(STRENGTH_RE, ' ').replace(FORMTXT_RE, ' ')
      .split(/\s+/)
      .map(w => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
      .filter(w => {
        const key = norm(w);
        return key && !NUM_TOK.test(key) && !companyWords.has(key) && !NAME_NOISE.has(key);
      })
      .join(' ').trim();
  }
  function lineEvidence(it) {
    const out = [];
    const add = value => { const s = String(value || '').trim(); if (s && !out.includes(s)) out.push(s); };
    add(it.read); add(it.rawLine); add(it.name); add(it.sci); add(lineDose(it)); add(it.form); add(it.company);
    Object.values((it && it.src) || {}).forEach(x => {
      if (!x) return;
      add(x.read); add(x.rawLine); add(x.name); add(x.sci); add(x.dose || (String(x.doseV || '') + String(x.doseU || ''))); add(x.form); add(x.company);
    });
    return out;
  }
  function auditLine(it) {
    if (!it || typeof it !== 'object') return it;
    const evidence = lineEvidence(it);
    const text = unitize(evidence.join(' '));
    const doses = doseList(text), forms = formSet(text), companyWords = companyWordSet(it.company);
    const before = { name: String(it.name || ''), dose: lineDose(it), form: String(it.form || '') };
    let doseRecovered = false, formRecovered = false, recoveredName = '';
    if (!lineDose(it) && doses.length) {
      if (doses.length === 1) {
        it.doseV = String(doses[0].v); it.doseU = doses[0].u; doseRecovered = true;
      } else if (doses.length === 2 && doses[0].u === doses[1].u) {
        it.doseV = String(doses[0].v) + '/' + String(doses[1].v); it.doseU = doses[0].u; doseRecovered = true;
      }
      it.dose = String(it.doseV || '') + String(it.doseU || '');
    }
    if (!formKey(it.form) && forms.size === 1) {
      it.form = FORM_LABEL[[...forms][0]] || [...forms][0]; formRecovered = true;
    }
    if (!it.manual && !it.nameTouched && isCompanyOnly(it.name, it.company)) {
      const candidates = [it.read, it.rawLine, ...Object.values((it && it.src) || {}).flatMap(x => [x && x.read, x && x.name])];
      recoveredName = candidates.map(v => medicineName(v, it.company)).filter(Boolean)
        .sort((a, b) => b.length - a.length)[0] || '';
      if (recoveredName && !isCompanyOnly(recoveredName, it.company)) it.name = recoveredName;
    }
    const tokens = text.split(/\s+/).filter(Boolean).slice(0, 120).map(token => {
      const role = doseList(token).length ? 'strength' : formSet(token).size ? 'form'
        : companyWords.has(norm(token)) ? 'company' : MOD_MAP[norm(token)] ? 'modifier'
        : NUM_TOK.test(norm(token)) ? 'number' : 'name';
      return { token, role };
    });
    it.audit = { version: 1, evidence: evidence.join('\n').slice(0, 2400), tokens, before,
      recoveredName, doseRecovered, formRecovered, dose: lineDose(it), form: String(it.form || '') };
    it.audited = true;
    return it;
  }
  function matchAuditedNames(it) {
    const dose = lineDose(it);
    const names = [...new Set([it.name, it.audit && it.audit.recoveredName, medicineName(it.read, it.company),
      ...Object.values((it && it.src) || {}).flatMap(x => [x && x.name, x && x.read])]
      .map(v => medicineName(v, it.company)).filter(Boolean))];
    const pool = new Map();
    let best = null;
    names.forEach((name, index) => {
      const rows = matchList(name, it.company, dose, it.form, it.sci, it.price);
      rows.forEach(row => {
        const old = pool.get(row.p.id);
        if (!old || row.score > old.score) pool.set(row.p.id, row);
      });
      const score = rows.length ? rows[0].score : -1;
      if (!best || score > best.score || (score === best.score && index === 0)) best = { name, rows, score };
    });
    return { name: best ? best.name : String(it.name || ''), rows: best ? best.rows : [],
      all: [...pool.values()].sort((a, b) => b.score - a.score || a.p.brandName.length - b.p.brandName.length).slice(0, 8) };
  }
  const profCache = new WeakMap();
  function sigOf(p) {
    return [p.brandName, p.company, p.dose, p.form, p.scientificName, (state.settings.companies || []).length].join('\u0001');
  }
  /* الأرقام المجرّدة في الاسم («LISNOP-5»، «GLUCOPHAGE 500 XR») قرينة جرعة لا قرينة اسم */
  function coreParts(core, doses) {
    const toks = String(core || '').split(' ').filter(Boolean);
    const nameT = new Set(toks.filter(w => !NUM_TOK.test(w)));
    const nums = new Set(toks.filter(w => NUM_TOK.test(w)).map(w => parseFloat(w.replace(',', '.'))));
    doses.forEach(d => { if (isMassish(d)) nums.add(d.v); });
    return { nameT, nums };
  }
  /* بصمة جاهزة لكل صنف مسجَّل (مخزَّنة على نفس كائن الصنف ولا تُعاد ما لم تتغير بياناته) */
  function profOf(p) {
    const sig = sigOf(p);
    let v = profCache.get(p);
    if (v && v.sig === sig) return v;
    const cw = companyWords();
    const coreFull = brandCore(p.brandName);
    const kept = coreFull.split(' ').filter(w => w && !cw.has(w)).join(' ').trim();
    const raw = [String(p.dose || ''), String(p.brandName || '')].join(' ');
    const doses = doseList(raw);
    v = { sig, p, core: kept || coreFull, doses, nameT: null, nums: null,
      forms: formSet([String(p.form || ''), String(p.brandName || '')].join(' ')),
      mods: modSet(raw),
      vols: new Set(volList(raw)), pcts: new Set(pctList(raw)),
      sci: norm(p.scientificName) };
    const parts = coreParts(kept || coreFull, doses);
    v.nameT = parts.nameT; v.nums = parts.nums;
    profCache.set(p, v);
    return v;
  }
  /* بصمة السطر المقروء — نفس البنية، فيقارَن المقروء بالمسجَّل بميزانٍ واحد */
  function scanProf(name, company, dose, form, sci) {
    const bare = liftCompanyFromName(String(name || ''), String(company || ''));
    const coreFull = brandCore(name);
    const kept = brandCore(bare) || coreFull;
    const cw = companyWords();
    const core = kept.split(' ').filter(w => w && !cw.has(w)).join(' ').trim() || coreFull;
    const txt = [String(name || ''), String(dose || ''), String(form || '')].join(' ');
    const doses = doseList([String(name || ''), String(dose || '')].join(' '));
    const forms = new Set([...formSet(txt), ...(formKey(form) ? [formKey(form)] : [])]);
    const mods = modSet(txt);
    const parts = coreParts(core, doses);
    return { name, company, sci, core, nameT: parts.nameT, nums: parts.nums,
      doses, forms, mods, vols: new Set(volList(txt)), pcts: new Set(pctList(txt)) };
  }
  /* (١) الاسم التجاري: كم من كلمات المقروء موجودة في المسجَّل — والزيادة على المسجَّل لا تُفقد المطابقة */
  const scriptOf = t => /[a-z]/.test(t) ? 'l' : /[\u0600-\u06FF]/.test(t) ? 'a' : 'n';
  const tokSim = (a, b) => { const L = Math.max(a.length, b.length); return L ? 1 - _lev(a, b, L) / L : 0; };
  function namePts(sp, vp) {
    const A = sp.nameT, B = vp.nameT;
    if (!A.size || !B.size) return 0;
    let inter = 0; A.forEach(t => { if (B.has(t)) inter++; });
    const cover = inter / A.size, extra = B.size - inter;
    let ns = 0;
    if (vp.core === sp.core) ns = 70;
    else if (cover === 1) ns = extra ? 54 : 70;
    else if (cover >= 0.5) ns = 40;
    else if (inter > 0) ns = 24;
    /* الخطأ الإملائي: مقياس تشابه مُطهَّر بطول الحروف، ولا يُقارَن عربي بلاتينّي (لا شيء يعني كل شيء) */
    if (ns < 54) {
      let best = 0, min = 0;
      A.forEach(x => B.forEach(y => {
        const s1 = scriptOf(x), s2 = scriptOf(y);
        if (s1 !== s2 || s1 === 'n') return;
        const t = Math.max(tokSim(x, y),
          x.length >= 4 && y.startsWith(x) ? .86 : 0,
          y.length >= 5 && x.startsWith(y) ? .84 : 0);
        if (t > best) { best = t; min = Math.min(x.length, y.length); }
      }));
      if (best >= .82 && min >= 6) ns = Math.max(ns, 54);
      else if (best >= .70 && min >= 5) ns = Math.max(ns, 40);
      else if (best >= .55 && min >= 4) ns = Math.max(ns, 24);
    }
    /* الزيادة في اسم المخزن (شركة/شكل) مغفورة، والزيادة في اسم الفاتورة قرينة على صنف أدقّ */
    if (ns >= 40 && extra >= 2) ns -= 8;
    return ns;
  }
  /* (٢) المُتميِّزات: «Glucophage XR 1000» ليس «Glucophage 1000» — الفرق صنف كامل في المخزن */
  function modPts(sp, vp, ns) {
    let hit = 0, miss = 0;
    sp.mods.forEach(m => { if (vp.mods.has(m)) hit++; else miss++; });
    let extra = 0;
    vp.mods.forEach(m => { if (!sp.mods.has(m)) extra++; });
    return { hit, miss, extra, v: hit * 12 - (miss ? 34 : 0) - (extra && ns < 70 ? 12 : 0) };
  }
  /* (٣) الجرعة: وحدة-بوحدة عند توفّر الوحدات، وبالأرقام المجرّدة عندما يكتب المخزن «500 XR» بلا ملغ.
     الصنف المُركَّب (جرعتان في سطر واحد مثل «أتاكاند بلص 16/12.5») لا يُقارَن بسطر جرعة واحدة،
     إلا إذا كُتبت المُتميِّزة نفسها في الورقة («Atacand Plus 16») — وإلا فالجواب صنف آخر. */
  function doseMark(sp, vp, md) {
    const su = sp.doses.filter(isMassish), vu = vp.doses.filter(isMassish);
    if (su.length && vu.length) {
      if (vu.length > su.length && !(md && md.hit && !md.miss)) return false;
      return sameDose(su, vu);
    }
    if (sp.nums.size && vp.nums.size) { let hit = false; sp.nums.forEach(v => { if (vp.nums.has(v)) hit = true; }); return hit; }
    return null;
  }
  function matchList(name, company, dose, form, sci, price) {
    const sp = scanProf(name, company, dose, form, sci);
    if (!sp.core && !sp.doses.length && !norm(sci)) return [];
    const rows = [];
    state.products.filter(p => !p.deleted).forEach(p => {
      const vp = profOf(p);
      const ns = namePts(sp, vp);
      const sb = sciBonus(p, sci), nb = nameSciBonus(p, name);
      if (!ns && !sb && !nb) return;
      const md = modPts(sp, vp, ns);
      const dm = doseMark(sp, vp, md);
      const fm = (sp.forms.size && vp.forms.size) ? [...sp.forms].some(f => vp.forms.has(f)) : null;
      const cb = companyBonus(p, company), pb = priceBonus(p, price);
      const volSame = !sp.vols.size || !vp.vols.size ? null : !!([...sp.vols].some(v => vp.vols.has(v)));
      const marks = { name: Math.max(ns, sb >= 22 ? 32 : 0, nb >= 30 ? 36 : 0), company: cb >= 10,
        sci: (sb >= 22 || nb >= 30), dose: dm, form: fm, mod: md.miss ? false : (md.hit ? true : null),
        modExtra: !!md.extra, vol: volSame,
        /* الورقة لم تكتب حرعة ولا رقماً البتة: فلا يُطلب دليل حرعة، ويحكم الاسم وحده */
        noLineDose: !sp.doses.length && !sp.nums.size };
      rows.push({ p, marks, score: ns + Math.round(sb * 0.7) + Math.round(nb * 0.7) + cb + pb + md.v
        + (dm === true ? 38 : dm === false ? -70 : 0)
        + (fm === true ? 14 : fm === false ? -20 : 0)
        + (volSame === false ? -26 : 0) });
    });
    rows.sort((a, b) => b.score - a.score || a.p.brandName.length - b.p.brandName.length);
    /* الصفوف المرفوضة جرعةً تبقى في قائمة «اختر» إن كان اسمها مطابقاً — فلا يُنشأ بديل مكرّر وهو موجود */
    return rows.filter(r => r.score > 0 || r.marks.name >= 40).slice(0, 8);
  }
  /* القرار: لا اختيار إلا بحجّة — تعادل بلا قرينة حاسمة يعني «سؤالك»، لا تخمين ولا حذف */
  function bestMatch(name, company, dose, form, sci, price) {
    const ls = matchList(name, company, dose, form, sci, price);
    if (!ls.length) return null;
    const t = ls[0], n = ls[1];
    /* الجرعة ناقضة، أو المُتميِّز المكتوب في الورقة غير موجود في المسجَّل = هذا ليس صنفاً، بل سؤال.
       أما زيادة مُتميِّز في اسم المخزن وحدها («Betaloc» مقابل «Betaloc ZOK») فلا ترفض الرابط. */
    if (t.marks.dose === false || t.marks.mod === false) return null;
    /* الاسم العلمي + الجرعة يحسمان ولو اختلف البراند تماماً (الورقة مكتوبة بالعلمي أو أخطأ الذكاء في القراءة) */
    if (t.marks.sci && t.marks.dose === true && t.marks.form !== false) return t.p;
    if (!n) return (t.score >= 52 && t.marks.name >= 40) || (t.marks.sci && t.marks.dose === true) ? t.p : null;
    /* الجرعة تطابق عند الأول ولم تطابق عند الثاني = الحسم */
    if (t.marks.dose === true && n.marks.dose !== true && t.marks.name >= 40) return t.p;
    /* اسم مطابق حرفياً + جرعة مطابِقة وفارق بيّن على الأخ */
    if (t.marks.dose === true && t.score - n.score >= 16) return t.p;
    /* الشكل قد يُقرأ خطأً في الورقة، فلا يكون نقضاً حين يقوى الاسم والجرعة */
    if (t.marks.dose === true && t.marks.name >= 46 && t.score - n.score >= 20) return t.p;
    if (t.marks.dose === true && t.score - n.score >= 34) return t.p;
    /* الورقة بلا حرعة ولا رقم، والاسم مطابق حرفياً بتمام مُتميِّزاته، والآخر اسمٌ أنقص:
       «PANADOL EXTRA» هو «Panadol Extra» لا «Panadol 500mg Tab» — الحسم للاسم لأنه الدليل الوحيد */
    if (t.marks.noLineDose && t.marks.name >= 70 && t.marks.mod !== false
      && n.marks.name < 70 && t.score - n.score >= 16) return t.p;
    return null;
  }
  /* ★ الأصناف الثابتة: تسعة أصناف تدخل المخزن دائماً باسم واحد مهما كتبت المذاخر — بالتحليل لا بالاسم:
     النسبة (0.9٪ / 5٪)، الحجم (100 مل / 500 مل)، التركيب (ملح وحده ≠ سكر وحده ≠ ملح+sكر = DNS)،
     واللاكتيت الذي يفصل رنجر لاكتيت عن رنجر العادي، واللون (أو القياس) الذي يفصل الكانيولا. */
  const RE_NS = /(saline|normal|sodium|chloride|\bns\b|nss)|نورم?ال|نورمل|سلاين|سالين|محلول ملحي|ملحي|كلوريد/;
  const RE_GLU = /(glucose|glucos|dextrose|dns|\bgw\b|sugar|honey)/;
  const RE_GLU_AR = /غلوكو[سز]|جلوكو[سز]|كلوكو[سز]|دكستروز|سكري|السكر|عسل/;
  const RE_DNS = /\bd\.?\s?n\.?\s?s\b|د\s*ن\s*س/;
  const RE_RIN = /ringer|ringwer|ringr|رين?جر|رن?جر|رنگر|رينغر|رنغر|ينجر/;
  const RE_LAC = /lactated?|lactate|لاكتيت|لاكتات|لاكات|لكت/;
  const RE_SET = /(giving\s*sets?|iv\s*sets?|ivset|infusion\s*sets?|anflex|macrolen|scalp\s*vein|extention)/;
  const RE_SET_AR = /سيت|سيته|جهاز.{0,14}(سوائل|محلول|تسريب|وريد|اعطاء|إعطاء)|تسريب|كيوت/;
  const RE_CAN = /cannula|canula|كانيولا|كانولا|كنولا|قنية/;
  const RE_YEL = /yellow|اصفر|أصفر|صفرا|صفير/;
  const RE_BLU = /blue|زرق|ازرق|أزرق/;
  /* الكانيولا بالألوان معايير عالمية: 20G أصفر و22G أزرق — تُقرأ من القياس إن لم يُكتب اللون */
  const GAUGE_COLOUR = { 20: 'yellow', 22: 'blue' };
  function codeProd(code) {
    const c = norm(code);
    if (!c) return null;
    const exact = state.products.filter(p => !p.deleted && norm(p.brandName) === c);
    if (exact.length) return exact[0];
    return state.products.find(p => !p.deleted && norm(p.brandName).startsWith(c + ' ')) || null;
  }
  /* الوحدات العربية كما تُطبع على أوراق المذاخر: «500 مل» و«0.9٪» — بلا تحويل لا يُقرأ حجم ولا نسبة
     (\b لا يعمل بعد الحرف العربي، فاستُعمل lookahead يمنع انضمام الكلمة لما بعدها) */
  const arU = w => new RegExp(String.raw`(\d)\s*(?:` + w + String.raw`)(?![0-9a-z\u0600-\u06FF])`, 'g');
  const AR_UNIT_STEPS = [[arU('مل|ميلي|مليتر|ميليلتر'), '$1 ml'], [arU('ميكروغرام|مايكروغرام|مكغ'), '$1 mcg'],
    [arU('ملغ|مغم|ميليغرام'), '$1 mg'], [arU('غرام|جرام|غم'), '$1 g'], [arU('وحدة|وحدات'), '$1 iu']];
  function unitize(s) {
    let out = String(s || '').replace(/٪/g, '%');
    AR_UNIT_STEPS.forEach(([re, to]) => { out = out.replace(re, to); });
    return out;
  }
  /* كل سطر يُفحص على النص الخام (لا norm يمسح النقطة من «0.9» ولا الأقواس من «(100ml)») */
  function specialTarget(it) {
    const raw = unitize([it.name, it.sci, it.form, it.doseV, it.doseU, it.dose, it.pack].join(' '));
    const low = String(raw || '').toLowerCase();
    const ar = norm(raw);
    const vols = new Set(volList(raw)), pcts = new Set(pctList(raw));
    const near = (S, v) => [...S].some(x => Math.abs(x - v) < 1e-6);
    const put = (code, why) => { const p = codeProd(code); return p ? { id: p.id, why, code } : null; };
    const gaugeM = /(\d{2})\s*(?:g|gauge|ch)\b/.exec(low);
    const gauge = gaugeM ? +gaugeM[1] : 0;
    /* جهاز السوائل يُشترى بالعلبة (25 أو 45 أو 50 قطعة) وسعرها مكتوب للعلبة كلها */
    const pcsM = /(\d{1,3})\s*(?:p(?:cs?|ieces?|c)\b|set\b|cut\b|قطعة|قطع|كوت)/.exec(low + ' ' + ar);

    if (RE_CAN.test(low) || RE_CAN.test(ar)) {
      const col = RE_YEL.test(low) || RE_YEL.test(ar) ? 'yellow'
        : RE_BLU.test(low) || RE_BLU.test(ar) ? 'blue' : (GAUGE_COLOUR[gauge] || '');
      if (col === 'yellow') return put('كانيولا صفراء', 'كانيولا صفراء' + (gauge ? ' ' + gauge + 'G' : ''));
      if (col === 'blue') return put('كانيولا زرقاء', 'كانيولا زرقاء' + (gauge ? ' ' + gauge + 'G' : ''));
      return null;
    }
    if ((RE_SET.test(low) && !RE_CAN.test(low)) || RE_SET_AR.test(ar)) {
      const s = put('ivset', 'جهاز إعطاء سوائل');
      if (s) { s.split = true; s.pieces = pcsM ? +pcsM[1] : 0; }   /* سعر العلبة ÷ القطع المطبوع في الاسم */
      return s;
    }
    if (RE_RIN.test(low) || RE_RIN.test(ar)) {
      if (RE_LAC.test(low) || RE_LAC.test(ar)) return put('rl', 'رنجر لاكتيت');
      return put('rs', 'رنجر سليوشن');
    }
    /* DNS = ملح + سكر معاً، ويُكتب أحياناً بالحروف لا بالكلمة */
    const dns = RE_GLU.test(low) && /\bdns\b/.test(low) || RE_DNS.test(low) || RE_DNS.test(ar);
    const glu = RE_GLU.test(low) || RE_GLU_AR.test(ar) || dns;
    const sal = RE_NS.test(low) || RE_NS.test(ar) || dns;
    if (glu && sal) return dns || near(pcts, 0.9) || near(vols, 500) || near(pcts, 5)
      ? put('gs', 'غلوكوس سلاين DNS') : null;
    if (sal && !glu) {
      /* الحجم هو الفاصل بين ns100 وns500: بلا حجم مكتوب لا تُخمَّن واحدة منهما — اسأل */
      if (near(vols, 100)) return put('ns100', 'نورمل سلاين 0.9٪ 100 مل');
      if (near(vols, 500)) return put('ns500', 'نورمل سلاين 0.9٪ 500 مل');
      return null;                                            /* الحجم غير مكتوب: لا تخمّن — اسأل */
    }
    if (glu && !sal) {
      if (near(vols, 500) && (near(pcts, 5) || !pcts.size)) return put('gw', 'غلوكوس وتر 5٪ 500 مل');
      if (!vols.size && near(pcts, 5)) return put('gw', 'غلوكوس وتر 5٪');
      return null;
    }
    return null;
  }
  /* ★ ربط حيّ لكل سطر: المرشحون + علاماته (✓شركة ✓جرعة ✓شكل ✓علمي) + مستوى الثقة hi/mid/ask/new */
  /* السطر قد يحمل الجرعة نصاً في «dose» أو مقسومة في «doseV/doseU» (الإدخال السريع) — كلاهما يُقرأ */
  const lineDose = it => String(it.dose || '').trim() || (String(it.doseV || '').trim() + String(it.doseU || '').trim());
  function autoLink(it) {
    if (!it.audited) auditLine(it);
    if (it.manual) {
      it.productId = it.forceNew ? null : (it.productId || null);
      it.conf = it.forceNew ? 'new' : (it.productId ? 'hi' : 'ask');
      return prodForRow(it);
    }
    const setMatch = id => {
      if (id !== it.productId) {
        it.productPatch = null; it.extraBarcodes = []; it.saleTouched = false; it.unitIdx = null;
      }
      it.productId = id;
    };
    const sp = specialTarget(it);                       /* ★ الأصناف الثابتة تسبق كل تحليل */
    if (sp) {
      it.special = sp.why; it.splitPack = !!sp.split; it.pieces = +sp.pieces || 0;
      it.marks = { name: 70, company: null, sci: null, dose: null, form: null, mod: null, special: sp.why };
      it.alts = [sp.id]; it.ambiguous = false;
      if (!it.forceNew) { setMatch(sp.id); it.conf = 'hi'; return findProd(sp.id); }
      setMatch(null); it.conf = 'new'; return null;
    }
    it.special = ''; it.splitPack = false; it.pieces = 0;
    const dt = lineDose(it);
    const found = matchAuditedNames(it);
    const ls = found.rows;
    const m = !it.forceNew ? bestMatch(found.name, it.company, dt, it.form, it.sci, it.price) : null;
    const learned = !it.forceNew ? learnedProduct(it) : null;
    const chosen = learned && learned.e.origin === 'manual' ? learned.p : (m || (learned && learned.p) || null);
    const learnedUsed = !!(learned && chosen && chosen.id === learned.p.id);
    if (chosen) setMatch(chosen.id); else if (it.forceNew) setMatch(null);
    const chosenRow = chosen && found.all.find(row => row.p.id === chosen.id);
    it.marks = chosenRow ? chosenRow.marks : learnedUsed ? {
      name: 70, company: it.company ? companyBonus(chosen, it.company) >= 10 : null,
      sci: it.sci ? sciBonus(chosen, it.sci) >= 22 : null,
      dose: dt ? true : null, form: it.form && formKey(chosen.form) ? formKey(it.form) === formKey(chosen.form) : null,
      mod: null, learned: true,
    } : (ls.length ? ls[0].marks : null);
    if (learnedUsed) it.marks = { ...(it.marks || {}), learned: true };
    it.alts = [...new Set([...found.all.map(o => o.p.id), ...(learned ? [learned.p.id] : [])])].slice(0, 8);
    it.ambiguous = !chosen && (found.all.length > 1 || !!learned);
    const k = it.marks;
    it.conf = chosen ? (learnedUsed && learned.e.origin === 'manual' ? 'hi'
      : (learnedUsed && !m ? 'mid'
        : (k && k.name >= 60 && (k.dose === true || k.sci) && (k.company || k.form === true) ? 'hi' : 'mid')))
      : (found.all.length ? 'ask' : 'new');
    return chosen;
  }

  /* ★ بونص الورقة («10+1» أو صف مجاني بلا سعر): يبقى سطر شراء واحداً ونسأل مرة واحدة —
     «نعم» تبني دفتر البونص تلقائياً بعد حفظ القائمة، و«لا» يتركها شراءً عادياً */
  function askBonus(lots) {
    return new Promise(res => {
      if (!lots || !lots.length) return res([]);
      /* الإغلاق يستدعي onClose فوراً — لذلك يُحسم الوعد قبل الإغلاق ومرة واحدة فقط */
      let settled = false;
      const settle = v => { if (!settled) { settled = true; res(v); } };
      const body = h('div', { class: 'pm-bonus' },
        h('div', { class: 'bn-tip' }, 'عدد البونص لا يُضاف إلى عدد الشراء في القائمة — يُسجَّل في دفتر البونص، يُزاد في المخزون، ويظهر في تقارير البونص وربيحه.'),
        ...lots.map(L => h('div', { class: 'pm-brow' },
          h('b', {}, L.productName),
          h('span', { dir: 'ltr' }, `${fmt(L.buyQty)} ${L.unitName || ''} → ${fmt(L.bonusQty)} مجاناً`),
          h('span', {}, `${Math.round(L.bonusQty / Math.max(1e-6, L.buyQty) * 10000) / 100}% مجاناً`))));
      openModal({ title: 'رُصد بونص في القائمة الورقية', icon: 'gift', wide: true, body,
        actions: [
          { label: 'لا، شراء عادي', cls: 'n', onClick: c => { settle([]); c(); } },
          { label: 'نعم، أضف البونص', cls: 'g', icon: 'gift', big: true, onClick: c => { settle(lots); c(); } },
        ],
        onClose: () => settle([]) });
    });
  }

  /* شركة جديدة تُسجَّل في قائمة الشركات (نفس مصدر صفحة الصنف) */
  async function rememberCompany(name) {
    const nm = String(name || '').trim();
    if (!nm) return;
    const cs = state.settings.companies = state.settings.companies || [];
    if (cs.some(c => c.name.trim().toLowerCase() === nm.toLowerCase())) return;
    cs.push({ name: nm, country: '' });
    await save('settings', state.settings);
  }

  /* ★ صنف جديد من الماسح — الاسم: التجاري + الجرعة + الشكل (إنكليزي LTR)، والجرعة رقم + وحدة كما في صفحة الصنف،
     والشركة لا تدخل حقل الاسم أبداً. الصنف الموجود لا يُلمَس هنا: زيادته ومتوسط تكلفتهما تحدث في «حفظ قائمة الشراء» */
  const pkInt = v => Math.max(0, Math.round(+v || 0));
  const baseF = us => (us || []).reduce((x, u) => x * Math.max(1, +u.perNext || 1), 1);
  const unitIdxOf = (it, p) => Math.max(0, Math.min((p.units || []).length - 1, +it.unitIdx || 0));
  /* التعبئة كما يبنيها الإدخال السريع: الكبرى أولاً والصغرى أخيراً، وperNext = عدد الأصغر داخل الأكبر.
     بلا أرقام = قطعة واحدة، فلا يتغيّر سلوك الماسح لمن لا يعبّئ الخانات */
  function pkUnits(pk) {
    if (!pk) return null;
    const small = { name: String(pk.uSmall || '').trim() || 'قطعة', perNext: 1 };
    const big = String(pk.uBig || '').trim(), mid = String(pk.uMid || '').trim();
    const nMid = pkInt(pk.nMid), nSmall = pkInt(pk.nSmall);
    if (mid && nMid > 1 && nSmall > 1) return [{ name: big || 'كرتون', perNext: nMid }, { name: mid, perNext: nSmall }, small];
    if (big && nMid > 1) return [{ name: big, perNext: nMid }, small];
    return [small];
  }
  const scannerProfit = () => {
    const v = +(state.settings.profitPct ?? 30);
    return Number.isFinite(v) ? v : 30;
  };
  const scannerPk = it => it.pk || (it.pk = { uBig: '', nMid: '', uMid: '', nSmall: '', uSmall: 'قطعة', sale: '' });
  const scannerUnits = it => pkUnits(scannerPk(it)) || [{ name: 'قطعة', perNext: 1 }];
  const prodForRow = it => (!it.forceNew && it.productId) ? findProd(it.productId) : null;
  const scannerRowUnits = (it, p) => p
    ? (it.productPatch && Array.isArray(it.productPatch.units) && it.productPatch.units.length ? it.productPatch.units : p.units)
    : scannerUnits(it);
  const scannerRowProduct = (it, p) => p && it.productPatch && Array.isArray(it.productPatch.units) && it.productPatch.units.length
    ? { ...p, units: it.productPatch.units } : p;
  const scannerUnitIdxOf = (it, p) => Math.max(0, Math.min(scannerRowUnits(it, p).length - 1, +it.unitIdx || 0));
  const scannerBarcodeOf = p => String((p && p.barcodes || [])[0] || '').trim();
  const scannerBarcodeList = it => {
    const p = prodForRow(it);
    const raw = p
      ? (it.productPatch && Array.isArray(it.productPatch.barcodes) ? it.productPatch.barcodes : p.barcodes || [])
      : [String(it.barcode || '').trim(), ...(it.extraBarcodes || [])];
    return [...new Set(raw.map(b => String(b || '').trim()).filter(Boolean))];
  };
  const scannerSetBarcodeList = (it, list) => {
    const codes = [...new Set((list || []).map(b => String(b || '').trim()).filter(Boolean))];
    const p = prodForRow(it);
    if (p) {
      it.productPatch = it.productPatch || {};
      it.productPatch.barcodes = codes;
    } else {
      it.barcode = codes[0] || '';
      it.extraBarcodes = codes.slice(1);
    }
    return codes;
  };
  const scannerBarcodeConflict = (it, raw, rows = []) => {
    const code = String(raw || '').trim().toLowerCase();
    if (!code) return false;
    const own = prodForRow(it);
    if (state.products.some(p => !p.deleted && (!own || p.id !== own.id)
      && (p.barcodes || []).some(b => String(b).trim().toLowerCase() === code))) return true;
    return rows.some(other => other !== it && (!own || !prodForRow(other) || prodForRow(other).id !== own.id)
      && scannerBarcodeList(other).some(b => b.toLowerCase() === code));
  };
  function scannerCostBase(it, p) {
    const price = Math.max(0, +it.price || 0);
    if (price > 0) return p ? price / unitFactor(scannerRowProduct(it, p), scannerUnitIdxOf(it, p)) : price / baseF(scannerUnits(it));
    const rp = scannerRowProduct(it, p);
    return rp ? costPerUnit(rp, rp.units.length - 1) : 0;
  }
  const scannerPct = (cost, sale) => cost > 0 ? Math.round(((+sale || 0) / cost - 1) * 1000) / 10 : 0;
  function scannerSuggestedSale(it) {
    const cost = scannerCostBase(it, prodForRow(it));
    return cost > 0 ? Math.round(cost * (1 + scannerProfit() / 100)) : 0;
  }
  function scannerPkFromUnits(units) {
    const us = (units || []).map(u => ({ ...u }));
    if (us.length < 2) return { uBig: '', nMid: '', uMid: '', nSmall: '', uSmall: us[0]?.name || 'قطعة', sale: '' };
    if (us.length === 2) return { uBig: us[0].name, nMid: us[0].perNext, uMid: '', nSmall: '', uSmall: us[1].name, sale: '' };
    return { uBig: us[0].name, nMid: us[0].perNext, uMid: us[1].name, nSmall: us[1].perNext, uSmall: us[us.length - 1].name, sale: '' };
  }
  if (typeof document !== 'undefined') {
    const closeUnitMenus = () => {
      if (document.activeElement?.classList.contains('sc-pack-unit')) return;
      document.querySelectorAll('.sc-unit-menu.show').forEach(el => el.classList.remove('show'));
    };
    document.addEventListener('scroll', closeUnitMenus, true);
    document.addEventListener('wheel', () => document.querySelectorAll('.sc-unit-menu.show').forEach(el => el.classList.remove('show')), { passive: true });
    window.addEventListener('resize', closeUnitMenus);
  }
  function scannerUnitCombo(value, label, onPick, extra = []) {
    const input = h('input', { class: 'sc-pack-unit', value: value || '', placeholder: label, dir: 'auto', autocomplete: 'off', 'aria-label': label });
    const wrap = h('div', { class: 'sc-unit-combo' }, input);
    const menu = h('div', { class: 'sc-unit-menu', role: 'listbox' });
    document.body.append(menu);
    let hideTimer = null;
    const close = () => { clearTimeout(hideTimer); menu.classList.remove('show'); };
    const scheduleHide = () => { clearTimeout(hideTimer); hideTimer = setTimeout(close, 120); };
    const draw = (showAll = false) => {
      const q = input.value.trim().toLowerCase();
      const names = [...new Set([...(state.settings.unitNames || []), 'قطعة', 'شريط', 'باكيت', 'كرتون', 'علبة', ...extra, value].filter(Boolean))];
      const matches = names.filter(name => showAll || !q || name.toLowerCase().includes(q));
      menu.innerHTML = '';
      matches.forEach(name => menu.append(h('button', {
        type: 'button', role: 'option', class: 'sc-unit-option' + (name === input.value.trim() ? ' selected' : ''),
        onpointerdown: e => e.preventDefault(),
        onclick: () => { input.value = name; onPick(name); close(); }
      }, name, name === input.value.trim() ? h('span', {}, '✓') : null)));
      if (q && !names.some(name => name.toLowerCase() === q)) menu.append(h('button', {
        type: 'button', role: 'option', class: 'sc-unit-option custom',
        onpointerdown: e => e.preventDefault(),
        onclick: () => { onPick(input.value.trim()); close(); }
      }, `استخدام «${input.value.trim()}»`));
      if (!matches.length && !q) menu.append(h('div', { class: 'sc-unit-empty' }, 'اكتب اسم تعبئة جديداً'));
    };
    const open = () => {
      document.querySelectorAll('.sc-unit-menu.show').forEach(el => el.classList.remove('show'));
      clearTimeout(hideTimer); draw(true);
      menu.classList.add('show'); menu.style.visibility = 'hidden';
      const r = input.getBoundingClientRect(), width = Math.max(180, r.width);
      menu.style.width = Math.min(width, innerWidth - 16) + 'px';
      menu.style.left = Math.max(8, Math.min(innerWidth - Math.min(width, innerWidth - 16) - 8, r.left)) + 'px';
      const height = menu.getBoundingClientRect().height;
      menu.style.top = (r.bottom + height + 8 > innerHeight ? Math.max(8, r.top - height - 4) : r.bottom + 4) + 'px';
      menu.style.visibility = '';
    };
    input.addEventListener('focus', open);
    input.addEventListener('click', open);
    input.addEventListener('input', () => { onPick(input.value.trim()); if (menu.classList.contains('show')) draw(); });
    input.addEventListener('change', () => {
      const name = input.value.trim();
      if (!name) return;
      const names = state.settings.unitNames = state.settings.unitNames || [];
      if (!names.some(x => x.toLowerCase() === name.toLowerCase())) {
        names.push(name);
        save('settings', state.settings).catch(() => {});
      }
    });
    input.addEventListener('blur', scheduleHide);
    input.addEventListener('keydown', e => {
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowDown') { e.preventDefault(); open(); }
      else if (e.key === 'Enter') { e.preventDefault(); close(); }
    });
    menu.addEventListener('pointerenter', () => clearTimeout(hideTimer));
    menu.addEventListener('pointerleave', scheduleHide);
    return wrap;
  }
  function syncScannerRow(it) {
    const p = prodForRow(it);
    scannerPk(it);
    if (!it.packMode) it.packMode = it.pk.uMid && +it.pk.nSmall > 1 ? 'packet' : (+it.pk.nMid > 1 ? 'strip' : 'piece');
    if (p) {
      if (it.unitIdx == null) it.unitIdx = 0;
      it.unitIdx = scannerUnitIdxOf(it, p);
      if (!it.saleTouched) it.saleBase = +p.salePriceBase > 0 ? +p.salePriceBase : scannerSuggestedSale(it);
    } else {
      it.unitIdx = 0;
      if (!it.saleTouched) it.saleBase = scannerSuggestedSale(it);
    }
    it.saleBase = Math.max(0, +it.saleBase || 0);
    it.salePct = scannerPct(scannerCostBase(it, p), it.saleBase);
    it.pk.sale = it.saleBase;
    return p;
  }
  function setScannerPackMode(it, mode) {
    const pk = scannerPk(it);
    if (mode === 'packet') {
      pk.uBig = 'كرتون'; pk.nMid = pkInt(pk.nMid) > 1 ? pkInt(pk.nMid) : 10;
      pk.uMid = 'باكيت'; pk.nSmall = pkInt(pk.nSmall) > 1 ? pkInt(pk.nSmall) : 10; pk.uSmall = 'شريط';
    } else if (mode === 'strip') {
      pk.uBig = 'باكيت'; pk.nMid = pkInt(pk.nMid) > 1 ? pkInt(pk.nMid) : 10;
      pk.uMid = ''; pk.nSmall = ''; pk.uSmall = 'شريط';
    } else {
      pk.uBig = ''; pk.nMid = ''; pk.uMid = ''; pk.nSmall = ''; pk.uSmall = 'قطعة';
    }
    it.packMode = mode;
    if (!it.saleTouched) it.saleBase = scannerSuggestedSale(it);
    it.salePct = scannerPct(scannerCostBase(it, prodForRow(it)), it.saleBase);
    pk.sale = it.saleBase;
  }
  async function createProduct(it) {
    const price = +it.price || 0;
    const profit = +(state.settings.profitPct ?? 30);
    const company = resolveCompany(it.company);
    const brand = liftCompanyFromName(String(it.name || '').trim(), company);
    const doseV = String(it.doseV || '').replace(/[^\d.]/g, '');
    const doseU = String(it.doseU || '').replace(/[^\w%/.+-]/g, '');
    const dose = doseV ? doseV + doseU : String(it.dose || '').trim();
    let form = String(it.form || '').trim();
    if (form && !FORMS.includes(form)) FORMS.push(form); // شكل جديد يُضاف لقائمة الأشكال تلقائياً
    /* ★ سعر الفاتورة للوحدة الكبرى دائماً، والبيع للوحدة الصغرى: بقسمة التعبئة يُبنى الصنف مكتملاً من الماسح */
    const units = pkUnits(it.pk) || [{ name: 'قطعة', perNext: 1 }];
    const bf = baseF(units);
    const sale = Math.max(0, +it.saleBase || 0);
    const barcodes = scannerBarcodeList(it);
    const badBarcode = barcodes.find(code => scannerBarcodeConflict(it, code));
    if (badBarcode) throw new Error(`الباركود «${badBarcode}» مستخدم لصنف آخر`);
    const p = {
      id: uid(),
      brandName: [brand, dose, form].filter(Boolean).join(' '),
      scientificName: String(it.sci || '').trim(),
      barcodes: barcodes.length ? barcodes : [await genBarcode()],
      form: form || 'Tab', dose, expiry: normExpiry(it.expiry), featured: false,
      company, country: '',
      units,
      purchasePriceTop: price,
      salePriceBase: sale > 0 ? sale : (price ? Math.round(price / bf * (1 + profit / 100)) : 0),
      stockBase: 0, createdAt: Date.now(), fromScanner: true,
      stockLog: [],
    };
    await rememberCompany(p.company);
    await save('products', p);
    it.productId = p.id;
    it.forceNew = false;
    return p;
  }

  /* ★ لا موديلات ثابتة: تُقرأ قائمة الموديلات المتاحة فعلاً لمفتاحك ثم تُرتَّب بالأفضلية */
  const GB = 'https://generativelanguage.googleapis.com/v1beta';
  const XB = 'https://api.x.ai/v1';
  /* واجهات المزوّدين المتوافقة مع OpenAI — للقارئ الثاني (نفس مفاتيح مركز الذكاء الاصطناعي) */
  const OAI = {
    xai: 'https://api.x.ai/v1',
    groq: 'https://api.groq.com/openai/v1',
    openai: 'https://api.openai.com/v1',
    mistral: 'https://api.mistral.ai/v1',
    openrouter: 'https://openrouter.ai/api/v1',
  };
  const PROV_LAB = { gemini: 'Gemini', xai: 'Grok', groq: 'Groq', openai: 'ChatGPT', mistral: 'Pixtral', openrouter: 'OpenRouter', anthropic: 'Claude', deepseek: 'DeepSeek', perplexity: 'Perplexity' };
  /* من يقرأ الصور فعلاً عند كل مزوّد — الفلترة على أسماء نماذج مفتاحك الحقيقي */
  const GEM_IMG = n => /^gemini-/i.test(n) && !/(embedding|tts|transcribe|audio|speech|native-audio|live|robotics|computer|aqa|image|imagen|gemma|veo|lyria|learnlm|custom|tuned)/i.test(n);
  const LEGACY_GEM = /^gemini-2\.(?:0|5)(?:-|$)/i;
  const selectableGemini = names => {
    const img = (names || []).filter(GEM_IMG);
    const current = img.filter(n => !LEGACY_GEM.test(n));
    return current.length ? current : img;
  };
  const VIMG = {
    gemini: GEM_IMG,
    xai: n => /^grok-/i.test(n) && !/(imagine|video|audio)/i.test(n),
    groq: n => /vision|llama-4-scout|-vl-|pixtral|qwen.*vl/i.test(n),
    openai: n => /gpt-4o|gpt-4\.1|gpt-4\.5|vision/i.test(n),
    mistral: n => /pixtral|vision/i.test(n),
    openrouter: n => !/(embedding|tts|transcribe|audio|speech|image|gemma|veo|lyria)/i.test(n) && /gemini|claude|gpt-4o|gpt-4\.1|gpt-5|pixtral|vision|-vl-|llama-4|grok/i.test(n),
  };
  let oaiCache = Object.create(null);
  const GROK_IMG = n => /^grok-/i.test(n) && !/(imagine|video|audio)/i.test(n);
  const FALLBACK = ['gemini-flash-lite-latest', 'gemini-flash-latest'];
  const modelSpeed = n => /flash-lite|flash.*lite/i.test(n) ? 0 : /flash/i.test(n) ? 1 : /pro/i.test(n) ? 3 : 2;
  const modelVersion = n => +((/^gemini-(\d+(?:\.\d+)?)/i.exec(n) || [])[1] || 0);
  const visionRank = (a, b) => modelSpeed(a) - modelSpeed(b) || modelVersion(b) - modelVersion(a) || a.localeCompare(b);
  const GROK_PREF = ['grok-4-1-fast-reasoning', 'grok-4', 'grok-4-0709', 'grok-4-1-fast', 'grok-2-vision-1212', 'grok-2-vision-latest'];
  /* ★ وسم المجاني للمساعدة فقط؛ ترتيب القراءة نفسه يعتمد على السرعة والإصدار من القائمة الحية. */
  const FREE_GEM = n => /^gemini-(?:\d+(?:\.\d+)?-)?flash(?:-lite)?(?:-|$)/i.test(n) || /^gemini-flash(?:-lite)?-latest$/i.test(n);
  const OPEN_CHAT = {
    groq: n => /llama-4-scout|gpt-oss|qwen[0-9.]*-vl|pixtral|-vl-/i.test(n),
    mistral: n => /pixtral-12b|pixtral-24|mistral-small|open/i.test(n),
    openrouter: n => /:free$/i.test(n) || /llama-4|qwen[0-9.]*-vl|pixtral|gemini-2\.[05]-flash/i.test(n),
    openai: () => false,
    xai: () => false,
  };
  const isFreeModel = (pid, n) => pid === 'gemini' ? (FREE_GEM(n) && GEM_IMG(n)) : !!(OPEN_CHAT[pid] && OPEN_CHAT[pid](n));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  /* ★ قوائم النماذج تُخزَّن لكل مفتاح على حدة، وبطلب واحدٍ جارٍ لكل مفتاح.
     كانت خانة واحدة يتبادلها مفتاحان: كل تبديل يمسح القائمة، فتُسحب من الإنترنت قبل كل محاولة
     وتضيع اثنتا عشرة ثانية من المهلة في غير القراءة، وتصير المحاولة الأولى غير الثانية على نفس الصورة */
  const LIST_OK_MS = 900000, LIST_BAD_MS = 120000;
  const listCache = Object.create(null), listBusy = Object.create(null);
  const cacheHit = ck => {
    const c = listCache[ck];
    if (!c) return undefined;
    if (Date.now() - (+c.ts || 0) > (c.list ? LIST_OK_MS : LIST_BAD_MS)) return undefined;
    return c.list;
  };
  const listOnce = (ck, job) => {
    if (listBusy[ck]) return listBusy[ck];
    listBusy[ck] = Promise.resolve().then(job).then(
      names => { const l = Array.isArray(names) && names.length ? names : null; listCache[ck] = { list: l, ts: Date.now() }; return l; },
      () => { listCache[ck] = { list: null, ts: Date.now() }; return null; }
    ).then(v => { delete listBusy[ck]; return v; });
    return listBusy[ck];
  };
  /* ★ كتم القارئ الثاني لكل مفتاح بنفسه، ثلاث دقائق، لا لعشر دقائق على المزوّد كله:
     مفتاح Groq واحد بلا رصيد كان يُسكت كل قارئ ثانٍ فيسقط التدقيق المزدوج وتختلف المحاولة عن أختها */
  const MUTE_MS = 180000;
  const muteMap = Object.create(null);
  const muteKey = (ent, why) => {
    const id = String((ent && ent.id) || '');
    if (!id) return;
    muteMap[id] = { until: Date.now() + MUTE_MS, why: String(why || 'بلا رصيد'), label: String((ent && (ent.label || ent.provider)) || id) };
  };
  const isMuted = ent => {
    const m = ent && ent.id ? muteMap[String(ent.id)] : null;
    return m && +m.until > Date.now() ? m : null;
  };
  const mutedNotes = () => Object.keys(muteMap)
    .map(id => muteMap[id])
    .filter(m => m && +m.until > Date.now())
    .map(m => `${m.label}: ${m.why} — يعود بعد ${Math.max(1, Math.round((+m.until - Date.now()) / 60000))} دقيقة`);
  const clearMutes = () => { Object.keys(muteMap).forEach(id => { delete muteMap[id]; }); };

  /* ★ إعدادات الماسح (نماذج + مفتاح Grok) تُحفظ في IndexedDB داخل مخزن «meta»:
     لا تُرفع إلى Firebase إطلاقاً لأن Sync.push يتجاهل مخزن meta أصلاً */
  const cfg = { geminiModel: '', grokKey: '', grokModel: '', secProv: '', dual: true, verify: true };
  let cfgLoaded = false;
  async function loadCfg() {
    if (cfgLoaded) return cfg;
    cfgLoaded = true;
    try {
      const m = await DB.get('meta', 'scanCfg');
      if (m) Object.keys(cfg).forEach(k => { if (m[k] !== undefined && m[k] !== null) cfg[k] = m[k]; });
    } catch (_) {}
    return cfg;
  }
  async function saveCfg(patch) {
    return ActionHistory.perform('حفظ إعدادات الماسح', null, () => saveCfgRaw(patch));
  }
  async function saveCfgRaw(patch) {
    await loadCfg();
    const p = patch || {};
    /* مفتاح Grok جديد أو مزوّد ثانٍ جديد أو نموذج ثانٍ جديد = فرصة جديدة: يُلغى كتم القارئ الثاني فوراً */
    if ((p.grokKey !== undefined && p.grokKey !== cfg.grokKey) || (p.secProv !== undefined && p.secProv !== cfg.secProv) || (p.grokModel !== undefined && p.grokModel !== cfg.grokModel)) clearMutes();
    Object.assign(cfg, p);
    try { await DB.put('meta', Object.assign({ id: 'scanCfg' }, cfg)); } catch (_) {}
    return cfg;
  }
  const ALIAS_ID = 'scanAliases', ALIAS_SCHEMA = 2;
  let aliases = [], aliasLocalLoad = null, aliasCloudLoad = null, aliasCloudDone = false, aliasChain = Promise.resolve();
  const aliasTask = fn => {
    const run = aliasChain.then(fn, fn);
    aliasChain = run.catch(() => {});
    return run;
  };
  const aliasDoseText = txt => doseList(txt).map(d =>
    MASS[d.u] ? 'mg:' + Math.round(massOf(d) / MASS.mg * 1000) / 1000 : d.u + ':' + d.v
  ).sort().join('+');
  const aliasItemDose = it => aliasDoseText([String(it.name || ''), lineDose(it)].join(' '));
  const aliasPhraseKey = phrase => (brandCore(phrase) || norm(phrase) || '').slice(0, 180);
  const aliasKey = (phrase, dose = '') => {
    const key = aliasPhraseKey(phrase);
    return key ? key + '|' + String(dose || '').slice(0, 160) : '';
  };
  function aliasPhrases(it) {
    const out = [], seen = new Set();
    const add = value => {
      const phrase = medicineName(value, it && it.company);
      const key = aliasPhraseKey(phrase);
      if (phrase && key && !seen.has(key) && !isCompanyOnly(phrase, it && it.company)) { seen.add(key); out.push(phrase); }
    };
    add(it && it.name);
    add(it && it.audit && it.audit.recoveredName);
    Object.values((it && it.src) || {}).forEach(x => { add(x && x.name); add(x && x.read); });
    add(it && it.read);
    return out;
  }
  const cleanAlias = e => {
    if (!e || typeof e !== 'object' || +e.schema !== ALIAS_SCHEMA || !e.key || (!e.productId && !e.deletedAt) || String(e.key).length > 500) return null;
    const text = (v, max) => String(v == null ? '' : v).slice(0, max);
    const out = {
      schema: ALIAS_SCHEMA, key: String(e.key), phraseKey: text(e.phraseKey, 180), phrase: text(e.phrase, 180),
      dose: text(e.dose, 160), productDose: text(e.productDose, 160), form: text(e.form, 80), sci: text(e.sci, 160),
      company: text(e.company, 160), productId: text(e.productId, 200),
      productForm: text(e.productForm, 80), productCompany: text(e.productCompany, 160), productSci: text(e.productSci, 160),
      supplier: text(e.supplier, 160), origin: e.origin === 'import' ? 'import' : 'manual',
      evidence: text(e.evidence, 2400),
      updatedAt: Math.max(0, +e.updatedAt || 0), uses: Math.max(0, Math.floor(+e.uses || 0)),
    };
    if (+e.deletedAt > 0) out.deletedAt = +e.deletedAt;
    return out;
  };
  const aliasTextCmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  const aliasNewer = (a, b) => {
    const at = +a.updatedAt || 0, bt = +b.updatedAt || 0;
    if (at !== bt) return at > bt;
    const au = Math.floor(+a.uses || 0), bu = Math.floor(+b.uses || 0);
    if (au !== bu) return au > bu;
    const af = [a.productId, a.phraseKey, a.dose, a.productDose, a.form, a.sci, a.company, a.productForm, a.productCompany, a.productSci, a.supplier, a.origin, a.phrase, a.deletedAt || 0].map(v => String(v || ''));
    const bf = [b.productId, b.phraseKey, b.dose, b.productDose, b.form, b.sci, b.company, b.productForm, b.productCompany, b.productSci, b.supplier, b.origin, b.phrase, b.deletedAt || 0].map(v => String(v || ''));
    for (let i = 0; i < af.length; i++) if (af[i] !== bf[i]) return af[i] > bf[i];
    return false;
  };
  const aliasSort = (a, b) => aliasNewer(b, a) ? 1 : aliasNewer(a, b) ? -1 : aliasTextCmp(a.key, b.key);
  async function ensureAliasesLoaded() {
    if (!aliasLocalLoad) aliasLocalLoad = (async () => {
      try {
        const rec = await DB.get('meta', ALIAS_ID);
        if (rec && Array.isArray(rec.entries)) aliases = rec.entries.map(cleanAlias).filter(Boolean).sort(aliasSort).slice(0, 2000);
        if (rec && rec.v !== ALIAS_SCHEMA) {
          try { await ActionHistory.silent(() => DB.put('meta', { id: ALIAS_ID, v: ALIAS_SCHEMA, entries: aliases })); } catch (_) {}
        }
      } catch (_) { aliasLocalLoad = null; }
      return aliases;
    })();
    return aliasLocalLoad;
  }
  async function applyRemoteAliases(incoming) {
    const remoteByKey = new Map();
    (Array.isArray(incoming) ? incoming : []).forEach(raw => {
      const e = cleanAlias(raw);
      if (!e) return;
      const old = remoteByKey.get(e.key);
      if (!old || aliasNewer(e, old)) remoteByKey.set(e.key, e);
    });
    const before = aliases;
    const byKey = new Map(before.map(e => [e.key, e]));
    let changed = false;
    remoteByKey.forEach((e, key) => {
      const old = byKey.get(key);
      if (!old || aliasNewer(e, old)) { byKey.set(key, e); changed = true; }
    });
    aliases = [...byKey.values()].sort(aliasSort).slice(0, 2000);
    if (changed) {
      try { await ActionHistory.silent(() => DB.put('meta', { id: ALIAS_ID, v: ALIAS_SCHEMA, entries: aliases })); }
      catch (_) { aliases = before; return { changed: false, repair: [], saved: false }; }
    }
    const repair = aliases.filter(e => {
      const remote = remoteByKey.get(e.key);
      return !remote || aliasNewer(e, remote);
    });
    return { changed, repair, saved: true };
  }
  async function queueAliasRepairs(repair) {
    if (typeof Sync === 'undefined' || !Sync || typeof Sync.pushScanAlias !== 'function') return false;
    const queued = await Promise.all(repair.map(e => Sync.pushScanAlias(e)));
    return queued.every(Boolean);
  }
  async function mergeAliases(incoming) {
    if (!Array.isArray(incoming)) return false;
    await ensureAliasesLoaded();
    const result = await aliasTask(() => applyRemoteAliases(incoming));
    if (result.saved && result.repair.length) {
      if (await queueAliasRepairs(result.repair)) aliasCloudDone = true;
    } else if (result.saved) aliasCloudDone = true;
    return result.changed;
  }
  async function loadAliases() {
    await ensureAliasesLoaded();
    if (aliasCloudDone) return aliases;
    if (aliasCloudLoad) return aliasCloudLoad;
    aliasCloudLoad = (async () => {
      if (typeof Sync !== 'undefined' && Sync && typeof Sync.fetchScanAliases === 'function') {
        try {
          const remote = await Sync.fetchScanAliases();
          if (Array.isArray(remote)) {
            const result = await aliasTask(() => applyRemoteAliases(remote));
            if (result.saved && (!result.repair.length || await queueAliasRepairs(result.repair))) aliasCloudDone = true;
          }
        } catch (_) {}
      }
      return aliases;
    })().finally(() => { aliasCloudLoad = null; });
    return aliasCloudLoad;
  }
  function productFormOf(p) {
    return formKey(p && p.form) || [...formSet(String(p && p.brandName || ''))][0] || '';
  }
  function companySame(a, b) {
    const x = norm(a), y = norm(b);
    if (!x || !y) return true;
    const lx = latinOf(a), ly = latinOf(b);
    return x === y || x.includes(y) || y.includes(x) || !!(lx && ly && (lx === ly || lx.includes(ly) || ly.includes(lx)));
  }
  function sciSame(a, b) {
    const x = norm(a), y = norm(b);
    if (!x || !y) return true;
    if (x === y || x.includes(y) || y.includes(x)) return true;
    const xs = new Set(x.split(' ').filter(w => w.length >= 4)), ys = new Set(y.split(' ').filter(w => w.length >= 4));
    return [...xs].some(w => ys.has(w));
  }
  function aliasCompatible(it, e, p) {
    if (!p || p.deleted || isCompanyOnly(e.phrase, e.company)) return false;
    if (e.supplier && it.supplier && norm(e.supplier) !== norm(it.supplier)) return false;
    if (e.productDose && aliasDoseText([String(p.dose || ''), String(p.brandName || '')].join(' ')) !== e.productDose) return false;
    if (e.productForm && productFormOf(p) && e.productForm !== productFormOf(p)) return false;
    if (e.productCompany && norm(p.company) && !companySame(e.productCompany, p.company)) return false;
    if (e.productSci && norm(p.scientificName) && !sciSame(e.productSci, p.scientificName)) return false;
    if (e.origin === 'manual') {
      if (it.form && formKey(it.form) !== (e.form || e.productForm)) return false;
      if (it.company && !companySame(it.company, e.company || e.productCompany)) return false;
      if (it.sci && !sciSame(it.sci, e.sci || e.productSci)) return false;
      const got = aliasItemDose(it), want = e.dose || aliasDoseText([String(p.dose || ''), String(p.brandName || '')].join(' '));
      if (got && want && got !== want) return false;
      return true;
    }
    if (it.form && e.productForm && formKey(it.form) !== e.productForm) return false;
    if (it.company && e.productCompany && !companySame(it.company, p.company)) return false;
    if (it.sci && e.productSci && !sciSame(it.sci, p.scientificName)) return false;
    const got = doseList([String(it.name || ''), lineDose(it)].join(' '));
    const want = doseList([String(p.dose || ''), String(p.brandName || '')].join(' '));
    if (got.length && want.length && !sameDose(got, want)) return false;
    return true;
  }
  async function rememberAlias(it, p, origin = 'manual', wrap = true) {
    const run = async () => {
      const entries = await rememberAliasRaw(it, p, origin);
      if (entries && typeof Sync !== 'undefined' && Sync && typeof Sync.pushScanAlias === 'function') {
        await Promise.all(entries.map(e => Sync.pushScanAlias(e)));
      }
      return entries;
    };
    const learned = wrap ? await ActionHistory.perform('تعليم الماسح من اختيار مادة', null, run) : await run();
    return !!learned;
  }
  async function rememberAliasRaw(it, p, origin = 'manual') {
    if (!it || !p) return false;
    await ensureAliasesLoaded();
    return aliasTask(async () => {
      const before = aliases.map(e => ({ ...e }));
      const dose = aliasItemDose(it), productDose = aliasDoseText([String(p.dose || ''), String(p.brandName || '')].join(' '));
      const learned = [];
      aliasPhrases(it).forEach(phrase => {
        const key = aliasKey(phrase, dose);
        if (!key) return;
        const i = aliases.findIndex(e => e.key === key), old = i >= 0 ? aliases[i] : null;
        if (old && old.origin === 'manual' && origin === 'import') { learned.push(old); return; }
        const entry = {
          schema: ALIAS_SCHEMA, key, phraseKey: aliasPhraseKey(phrase), phrase: phrase.slice(0, 180), dose, productDose,
          form: formKey(it.form), sci: norm(it.sci), company: norm(it.company), productId: p.id,
          productForm: productFormOf(p), productCompany: norm(p.company), productSci: norm(p.scientificName),
          supplier: norm(it.supplier), origin: origin === 'import' ? 'import' : 'manual',
          evidence: String(it.read || (it.audit && it.audit.evidence) || '').slice(0, 2400),
          updatedAt: Date.now(),
          uses: old && old.productId === p.id ? (+old.uses || 0) + 1 : 1,
        };
        if (i >= 0) aliases[i] = entry; else aliases.push(entry);
        learned.push(entry);
      });
      if (!learned.length) return false;
      aliases.sort(aliasSort);
      if (aliases.length > 2000) aliases.length = 2000;
      try { await DB.put('meta', { id: ALIAS_ID, v: ALIAS_SCHEMA, entries: aliases }); }
      catch (_) { aliases = before; return false; }
      return learned;
    });
  }
  function learnedProduct(it) {
    if (!aliases.length) return null;
    const phraseKeys = new Set(aliasPhrases(it).map(aliasPhraseKey).filter(Boolean));
    const pool = aliases.filter(e => !e.deletedAt && phraseKeys.has(e.phraseKey));
    if (!pool.length) return null;
    const dose = aliasItemDose(it), exact = pool.filter(e => e.dose === dose);
    let candidates = (exact.length ? exact : pool).filter(e => aliasCompatible(it, e, findProd(e.productId)));
    if (!candidates.length && exact.length) candidates = pool.filter(e => aliasCompatible(it, e, findProd(e.productId)));
    const manual = candidates.filter(e => e.origin === 'manual');
    if (manual.length) candidates = manual;
    const ids = [...new Set(candidates.map(e => e.productId))];
    if (ids.length !== 1) return null;
    const e = candidates.find(row => row.productId === ids[0]);
    return { p: findProd(ids[0]), e };
  }

  async function fetchT(url, init, ms) {
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), ms || 20000);
    try {
      const res = await fetch(url, Object.assign({}, init, { signal: ctl.signal }));
      const text = await res.text();
      let data = null;
      try { data = JSON.parse(text); } catch (_) {}
      return { ok: res.ok, status: res.status, data, text };
    } finally { clearTimeout(to); }
  }

  /* ★ كل مفتاح وقائمته: تُحفظ النتيجة كما هي (ولو فارغة) خمس عشرة دقيقة، ويحفظ الفشل دقيقتين —
     فلا يُعاد السحب البطيء قبل كل قراءة وكل تدقيق، ولا يتبدّل ترتيب النماذج بين المحاولات */
  async function listModels(apiKey) {
    const k = String(apiKey || '').trim();
    if (!k) return null;
    const ck = 'gemini|' + k, hit = cacheHit(ck);
    if (hit !== undefined) return hit;
    return listOnce(ck, async () => {
      const r = await fetchT(`${GB}/models?pageSize=200&key=${encodeURIComponent(k)}`, {}, 12000);
      if (!r.ok) return null;
      const d = r.data;
      return (d.models || [])
        .filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
        .map(m => String(m.name || '').replace(/^models\//, ''));
    });
  }
  /* ★ نماذج Grok المتاحة لمفتاحك فعلاً (واجهة xAI المتوافقة مع OpenAI) */
  async function listGrokModels(apiKey) {
    const k = String(apiKey || '').trim();
    if (!k) return null;
    const ck = 'xai|' + k, hit = cacheHit(ck);
    if (hit !== undefined) return hit;
    return listOnce(ck, async () => {
      const r = await fetchT(`${XB}/models`, { headers: { Authorization: 'Bearer ' + k } }, 12000);
      if (!r.ok) return null;
      const d = r.data;
      return ((d && (d.data || d.models)) || []).map(m => String(m.id || m.name || '')).filter(GROK_IMG);
    });
  }
  /* ★ نماذج أي مزوّد (واجهة OpenAI) المرشَّحة لمن يقرأ الصور فعلاً — قائمة حيّة من مفتاحك لا أسماء متخيَّلة */
  async function chatModels(pid, apiKey) {
    const base = OAI[pid];
    const k = String(apiKey || '').trim();
    if (!base || !k) return null;
    const ck = pid + '|' + k, old = oaiCache[ck], ttl = old && old.list ? 900000 : 60000;
    if (old && Date.now() - old.ts < ttl) return old.list;
    try {
      const r = await fetchT(base + '/models', { headers: { Authorization: 'Bearer ' + k } }, 12000);
      if (!r.ok) { oaiCache[ck] = { list: null, ts: Date.now() }; return null; }
      const d = r.data;
      const ok = VIMG[pid] || (() => true);
      const names = ((d && (d.data || d.models)) || []).map(m => String((m && (m.id || m.name)) || '')).filter(n => n && ok(n));
      oaiCache[ck] = { list: names.length ? names : null, ts: Date.now() };
      return oaiCache[ck].list;
    } catch (_) { oaiCache[ck] = { list: null, ts: Date.now() }; return null; }
  }
  /* ★ قوائم الإعدادات: كل نموذج يقدر يقرأ الصور تحت مفتاحك، لا أسماء متخيَّلة */
  async function geminiChoices(apiKey) {
    const avail = await listModels(apiKey);
    if (!avail || !avail.length) return FALLBACK.slice();
    return selectableGemini(avail).sort(visionRank);
  }
  async function grokChoices(apiKey) {
    const avail = await listGrokModels(apiKey);
    if (!avail || !avail.length) return GROK_PREF.slice();
    const pref = GROK_PREF.filter(n => avail.includes(n));
    return [...pref, ...avail.filter(n => !pref.includes(n)).sort()];
  }
  function orderModels(avail) {
    const pool = selectableGemini(avail).sort(visionRank);
    return pool.length ? pool.slice(0, 6) : FALLBACK.slice();
  }
  const textOf = d => {
    const c0 = d && d.candidates && d.candidates[0];
    return ((c0 && c0.content && c0.content.parts) || []).map(p => p.text || '').join('');
  };

  /* القراءة: الدليل يُسجَّل على المفتاح ونموذجِه معاً، والمهلة تترك فرصة حقيقية للنموذج التالي */
  const DEAD_MS = 10800000;   /* 404: هذا النموذج ليس تحت هذا المفتاح — يُترك ثلاث ساعات */
  const SLOW_MS = 300000;     /* بطيء أو 503 أو ردّ فارغ أو تعارض صور: خمس دقائق ثم يعود من تلقاء نفسه */
  const deadMap = Object.create(null), slowMap = Object.create(null);
  const pairOf = (ent, m) => String((ent && ent.id) || 'anon') + '|' + String(m || '');
  const gateOf = (tbl, ent, m) => { const t = +tbl[pairOf(ent, m)] || 0; return t > Date.now() ? t : 0; };
  const gateOn = (tbl, ent, m, ms) => { tbl[pairOf(ent, m)] = Date.now() + ms; };
  const gateLeft = t => Math.max(1, Math.round(((+t || 0) - Date.now()) / 60000));
  const heavyModel = m => /pro|deepseek|reasoner|o1|o3|thinking|grok-4/.test(String(m || ''));
  /* ★ سقف 45 ثانية للنموذج السريع: لا يستحوذ واحدٌ منها على المهلة كلها ويترك البقية حبراً على ورق */
  function modelMs(m, left, rank) {
    const l = Math.max(6000, +left || 60000);
    const reserve = Math.min(10000, Math.max(4000, l * 0.1));
    const cap = heavyModel(m) ? 60000 : 45000;
    if (l <= reserve + 8000) return Math.max(6000, Math.round(l - reserve));
    if (!(+rank > 0)) return Math.round(Math.min(cap, Math.max(15000, l - reserve)));
    return Math.round(Math.min(cap, Math.max(12000, (l - reserve) / (rank + 1)), Math.max(6000, l - reserve)));
  }
  /* ★ المختار يُقدَّم فقط إن كان موجوداً في القائمة الحية؛ المحظور بالدليل في آخر الطابور
     ولا يُحذف أبداً — قد يكون كل ما عند المفتاح محظوراً مؤقتاً، فيُجرَّب ولا يُغلق الماسح */
  function candidates(pool, want, ent) {
    const all = (pool || []).slice();
    const w = String(want || '').trim();
    if (w && all.includes(w)) { const i = all.indexOf(w); if (i > 0) { all.splice(i, 1); all.unshift(w); } }
    const live = all.filter(n => !gateOf(deadMap, ent, n) && !gateOf(slowMap, ent, n));
    return live.length ? live : all;
  }
  function resetTemporary() {
    Object.keys(slowMap).forEach(k => { delete slowMap[k]; });
    Object.keys(listCache).forEach(k => { delete listCache[k]; });
    oaiCache = Object.create(null);
  }
  const gateInfo = (ent, model) => ({ dead: gateOf(deadMap, ent, model), slow: gateOf(slowMap, ent, model) });
  /* الاسم القديم الباقي للتدقيق: كل مفاتيح القارئ الثاني مكتمومة الآن، لا مزوّد Grok وحده */
  const grokDead = () => mutedNotes().length > 0;
  async function httpVision(url, init, model, signal, ms) {
    const budget = Math.max(8000, Math.min(+ms || 55000, 115000));
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), budget);
    const relay = () => ctl.abort();
    if (signal) signal.addEventListener('abort', relay, { once: true });
    let res, data = null, txt = '';
    try {
      res = await fetch(url, Object.assign({}, init, { signal: ctl.signal }));
      txt = await res.text();
      try { data = JSON.parse(txt); } catch (_) { data = null; }
    } catch (e) {
      if (signal && signal.aborted) { const er = new Error('أُلغيت القراءة'); er.cancelled = true; throw er; }
      const slow = !!(e && e.name === 'AbortError');
      const er = new Error(`${model}: ${slow ? `انتهت مهلة ${Math.round(budget / 1000)} ثانية (نموذج بطيء أو اتصال ضعيف)` : 'تعذّر الاتصال بالإنترنت'}`);
      er.slow = slow; er.retryable = !slow;
      throw er;
    } finally {
      clearTimeout(to);
      if (signal) signal.removeEventListener('abort', relay);
    }
    if (!res.ok) {
      const msg = String((data && data.error && data.error.message) || txt || '').replace(/\s+/g, ' ').slice(0, 150);
      const low = msg.toLowerCase();
      const er = new Error(`${model} (${res.status}): ${msg || 'خطأ'}`);
      er.noCredits = (res.status === 402 || res.status === 403) && /(credit|billing|licence|license|payment|purchase|insufficient|permission[_ -]?denied|disabled|has not been used|not been enabled|quota)/.test(low);
      er.noModel = res.status === 404 || (res.status === 400 && /(not found|no longer|end of its life|stopped working|unknown model|unsupported model)/.test(low));
      /* ★ خطأ 403 لا يثبت موت المفتاح: أغلب حالاته إعدادات المشروع (الـ API معطّل أو بلا فوترة).
         جوجل يكتب الرفض بصيغة PERMISSION_DENIED بخط سفلي، وال pattern القديم كان يبحث بشرطة
         فلا يجده، ويوسم المفتاح «مرفوض» نهائيًا ويسري على كل الأجهزة — وهذا أصل تعطل الماسح المتقطع.
         الموت الحقيقي هو 401 أو نص صريح داخل 400، وسوم الإعدام يبقى لهما وحدهما */
      er.badKey = !er.noCredits && !er.noModel && (res.status === 401 || (res.status === 400 && /(api ?key|invalid key|unauthor|revoked|leaked)/.test(low)));
      er.noVision = res.status === 400 && /(image|vision|multimodal|content type|does not support|unsupported)/.test(low);
      er.status = res.status;
      er.configRejected = res.status === 400 && /(generationconfig|thinkingconfig|thinkinglevel|thinkingbudget|mediaresolution|maxoutputtokens|candidatecount|responsemimetype|unknown name)/.test(low);
      er.overloaded = [500, 502, 503, 504, 529].includes(res.status);
      er.retryable = er.overloaded || [402, 403, 429].includes(res.status);
      throw er;
    }
    return data;
  }
  async function geminiRead(base64, mime, apiKey, model, prompt, signal, ms, extra) {
    const gen = { temperature: 0, maxOutputTokens: 16384, candidateCount: 1, responseMimeType: 'application/json' };
    if (/^gemini-(?:3|4)/i.test(model)) {
      const minimal = /flash-lite|^gemini-3-flash(?:-|$)|^gemini-3\.6-flash(?:-|$)/i.test(model);
      gen.thinkingConfig = { thinkingLevel: minimal ? 'MINIMAL' : 'LOW' };
      gen.mediaResolution = 'MEDIA_RESOLUTION_MEDIUM';
    } else if (/^gemini-2\.5-(?:flash|flash-lite)(?:-|$)/.test(model)) gen.thinkingConfig = { thinkingBudget: 0 };
    else if (/^gemini-2\.5-pro(?:-|$)/.test(model)) gen.thinkingConfig = { thinkingBudget: 512 };
    const pages = [{ base64, mime }].concat(Array.isArray(extra) ? extra : []);
    const parts = [{ text: prompt }];
    pages.forEach((p, i) => {
      if (i) parts.push({ text: `Invoice page ${i + 1}` });
      parts.push({ inlineData: { mimeType: p.mime || 'image/jpeg', data: p.base64 } });
    });
    const send = config => httpVision(`${GB}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ role: 'user', parts }], ...(config ? { generationConfig: config } : {}) }),
    }, model, signal, ms);
    let data;
    try { data = await send(gen); }
    catch (e) {
      if (!e || !e.configRejected) throw e;
      data = await send(null);
    }
    const text = textOf(data);
    if (!text.trim()) {
      const why = (data.promptFeedback && data.promptFeedback.blockReason) || (data.candidates && data.candidates[0] && data.candidates[0].finishReason) || 'ردّ فارغ';
      const er = new Error(`${model}: ${why}`); er.retryable = true; throw er;
    }
    return text;
  }
  async function chatRead(pid, dataUrl, apiKey, model, prompt, signal, ms, extra) {
    const hdr = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey };
    if (pid === 'openrouter') { hdr['HTTP-Referer'] = 'https://localhost'; hdr['X-Title'] = 'DarbAlShifa POS'; }
    const images = [dataUrl].concat((Array.isArray(extra) ? extra : []).map(p => p.dataUrl).filter(Boolean));
    const content = [{ type: 'text', text: prompt }].concat(images.map((url, i) =>
      ({ type: 'text', text: `Invoice page ${i + 1}` }, { type: 'image_url', image_url: { url } })));
    const data = await httpVision(OAI[pid] + '/chat/completions', {
      method: 'POST',
      headers: hdr,
      body: JSON.stringify({ model, temperature: 0, max_tokens: 16000,
        messages: [{ role: 'user', content }] }),
    }, model, signal, ms);
    const c = (data.choices || [])[0];
    const cc = c && c.message && c.message.content;
    const text = typeof cc === 'string' ? cc : (Array.isArray(cc) ? cc.map(x => x.text || '').join('') : '');
    if (!text.trim()) { const er = new Error(`${model}: ردّ فارغ`); er.retryable = true; throw er; }
    return text;
  }
  /* ★ القائمة الحيّة وحدها: لا ترتيب مركز المفاتيح ولا انتظار. كان plan() يسأل كل مفتاح عند
     كل مزوّد في الشبكة قبل كل محاولة، فتضيع ثوانٍ من المهلة وتتبدّل القائمة بين محاولة وأخرى */
  async function gemModels(ent) {
    const out = [];
    const push = n => { const s = String(n || ''); if (s && GEM_IMG(s.toLowerCase()) && !out.includes(s)) out.push(s); };
    try { (await geminiChoices(ent ? ent.key : '')).forEach(push); } catch (_) {}
    if (!out.length) FALLBACK.forEach(push);
    out.sort(visionRank);
    const want = String(cfg.geminiModel || '').trim();
    const staleLegacy = /^gemini-2\./i.test(want) && out.some(n => /^gemini-(?:3|4)\./i.test(n));
    const chosen = out.includes(want) && !staleLegacy ? want : '';
    return candidates(out, chosen, ent).filter(GEM_IMG).slice(0, 8);
  }
  /* ★ المتعثّر يسقط فوراً إلى التالي، والدليل يبقى على هذا المفتاح وحده فلا يُعاقب بقية المفاتيح */
  async function geminiAttempt(base64, mime, apiKey, prompt, signal, budgetMs, ent, extra) {
    const primary = await gemModels(ent);
    const pool = [];
    primary.concat(FALLBACK).forEach(n => { if (n && GEM_IMG(n) && !pool.includes(n)) pool.push(n); });
    const models = candidates(pool, '', ent).slice(0, 9);
    const t0 = Date.now();
    const left = () => (+budgetMs || 90000) - (Date.now() - t0);
    const errors = [], notes = [];
    for (let mi = 0; mi < models.length; mi++) {
      const model = models[mi];
      if (left() < 9000) { errors.push('اقتربت المهلة الكلية'); break; }
      let text;
      try {
        text = await geminiRead(base64, mime, apiKey, model, prompt, signal, modelMs(model, left(), mi), extra);
      } catch (e) {
        if (e && e.cancelled) throw e;
        if (e && e.overloaded && left() > 22000) {
          notes.push(`${model}: ضغط مؤقت — إعادة واحدة`);
          await sleep(900);
          try { text = await geminiRead(base64, mime, apiKey, model, prompt, signal, modelMs(model, left(), mi), extra); }
          catch (retryErr) { e = retryErr; }
          if (e && e.cancelled) throw e;
        }
        if (text !== undefined) {
          if (ent && ent.bad && typeof AIHub !== 'undefined' && AIHub.resetState) { try { AIHub.resetState(ent.id); } catch (_) {} }
          return text;
        }
        if (e && e.badKey) { const bk = new Error('مفتاح ' + ((ent && ent.label) || 'Gemini') + ' مرفوض — ' + e.message); bk.keyBad = true; throw bk; }
        errors.push((e && e.message) || String(e));
        if (e && e.noModel) { gateOn(deadMap, ent, model, DEAD_MS); notes.push(`${model}: ليس تحت مفتاحك — يُترك ${gateLeft(gateOf(deadMap, ent, model))} دقيقة`); }
        else if (e && e.noVision) { gateOn(slowMap, ent, model, SLOW_MS); notes.push(`${model}: تعارض مؤقت في قراءة الصور — يُترك ${gateLeft(gateOf(slowMap, ent, model))} دقائق`); }
        else if (e && (e.slow || e.retryable)) { gateOn(slowMap, ent, model, SLOW_MS); notes.push(`${model}: بطيء هذه المرة — يُترك ${gateLeft(gateOf(slowMap, ent, model))} دقيقة`); }
        continue;
      }
      /* ★ شفاء ذاتي: مفتاحٌ قرأ فعلاً يُمسح عنه وسم «مرفوض» ومنه وسم الاستهلاك — لا يحتاج المستخدم
         أن يُطفّئ مفاتيحه ويُعيد تشغيلها ليشتغل الماسح */
      if (ent && ent.bad && typeof AIHub !== 'undefined' && AIHub.resetState) { try { AIHub.resetState(ent.id); } catch (_) {} }
      return text;
    }
    const er = new Error(errors.length ? errors.join(' ║ ') : 'تعذّر الاتصال بخدمة Gemini');
    er.allFailed = true; er.notes = notes;
    er.slow = /مهلة/.test(er.message); er.noModel = /\(404\)/.test(er.message);
    throw er;
  }
  /* ★ القارئ الثاني عند مزوّد بعينه: نماذج الصور الحيّة تحت مفتاحه، والدليل على مفتاحه وحده */
  async function otherAttempt(ent, pic, prompt, signal, budgetMs, extra) {
    let pool = (await chatModels(ent.provider, ent.key)) || [];
    /* المجاني/مفتوح الوزن أولاً: المدفوع المغلَق لا يتقدّم عليه ما دام موجوداً تحت نفس المفتاح */
    pool = pool.filter(n => isFreeModel(ent.provider, n)).concat(pool.filter(n => !isFreeModel(ent.provider, n)));
    const pref = String(cfg.grokModel || '').trim();
    const models = candidates(pool, pool.includes(pref) ? pref : '', ent).slice(0, 3);
    if (!models.length) { const er = new Error(`لا نموذج صور تحت مفتاح ${ent.label}`); er.noModel = true; throw er; }
    const t0 = Date.now();
    const left = () => (+budgetMs || 60000) - (Date.now() - t0);
    const errors = [];
    for (let mi = 0; mi < models.length; mi++) {
      const model = models[mi];
      if (left() < 9000) break;
      try {
        const text = await chatRead(ent.provider, pic.dataUrl, ent.key, model, prompt, signal, modelMs(model, left(), mi), extra);
        if (ent.bad && typeof AIHub !== 'undefined' && AIHub.resetState) { try { AIHub.resetState(ent.id); } catch (_) {} }
        return text;
      } catch (e) {
        if (e && e.cancelled) throw e;
        if (e && e.noCredits) { muteKey(ent, 'بلا رصيد'); const er = new Error(`مفتاح ${ent.label} بلا رصيد — يُترك ثلاث دقائق`); er.mute = er.message; throw er; }
        if (e && e.badKey) { const er = new Error(`مفتاح ${ent.label} مرفوض من مزوّده`); er.keyBad = true; throw er; }
        errors.push(e.message);
        if (e && e.noModel) gateOn(deadMap, ent, model, DEAD_MS);
        else if (e && (e.slow || e.noVision)) gateOn(slowMap, ent, model, SLOW_MS);
        else if (e && e.retryable && left() > 25000) { await sleep(1200); continue; }
      }
    }
    const er = new Error(errors.length ? errors.join(' ║ ') : `تعذّر الاتصال بخدمة ${PROV_LAB[ent.provider] || ent.provider}`);
    er.slow = /مهلة/.test(er.message);
    throw er;
  }

  /* ★ كل المفاتيح من مركز «مفاتيح الذكاء الاصطناعي» السحابي المشترك — الماسح لا يملك مفتاحاً خاصاً به.
     المرآة المحلية فوراً، وحين لا يوجد مفتاح لهذا المزوّد ننتظر سحبة السحابة نفسها بدل مهلة ثانيتين عشوائية */
  async function entries(pid) {
    if (typeof AIHub === 'undefined' || !AIHub.keys) return [];
    try { await AIHub.load(); } catch (_) {}
    const pick = () => {
      const out = [];
      (AIHub.keys(pid) || []).forEach(k => { if (k && k.key && !out.some(x => x.key === k.key)) out.push(k); });
      return out;
    };
    let ks = pick();
    if (!ks.length && typeof AIHub.arm === 'function') {
      try {
        const armed = AIHub.arm();
        if (pid === 'gemini') await armed;
        else armed.catch(() => {});
      } catch (_) {}
      ks = pick();
    }
    /* مفتاح هذا الحاسوب القديم (محلي فقط، لا يُرفع للسحابة) يُستعمل احتياطاً بلا ظهور */
    if (!ks.length && pid === 'gemini') {
      const lk = String((typeof state !== 'undefined' && state.settings && state.settings.geminiKey) || '').trim();
      if (lk && !ks.some(x => x.key === lk)) ks.push({ id: 'local-gemini', key: lk, provider: 'gemini', label: 'مفتاح هذا الحاسوب' });
    }
    return ks;
  }
  /* مفاتيح القارئ الثاني: Groq ثم Grok ثم ChatGPT ثم Pixtral ثم OpenRouter — والمكتموم يُتخطّى وحده،
     ومزوّد بلا نموذج صور لم يعد يُحرم بقية المزاود (كان الحظر على المزوّد كله بلا رجوع في الجلسة) */
  async function secEntries() {
    const out = [];
    /* المزوّد المحدَّد في «مفاتيح الماسح» مقدَّم على غيره؛ الاختيار التلقائي يبقي الجميع في الطابور */
    const want = String(cfg.secProv || '').trim();
    const order = ['groq', 'xai', 'openai', 'mistral', 'openrouter'];
    const pids = want && order.includes(want) ? [want, ...order.filter(p => p !== want)] : order;
    for (const pid of pids) out.push(...(await entries(pid)));
    return out.filter(k => !isMuted(k));
  }
  /* جمناي = الكاتب الأساسي: يمرّ على كل المفاتيح وكل نماذجها، والمهلة الكلية واحدة لا تتجزّأ */
  async function gemRun(pic, prompt, signal, budgetMs, pre, extra) {
    const ks = (pre && pre.gem) || await entries('gemini');
    if (!ks.length) throw new Error('لا يوجد مفتاح Gemini — أضفه من: الإعدادات ← مفاتيح الذكاء الاصطناعي');
    const t0 = Date.now(), total = +budgetMs || 90000;
    const left = () => Math.max(0, total - (Date.now() - t0));
    const errs = [], notes = [];
    for (const k of ks) {
      if (left() < 12000) { errs.push('انتهت المهلة المخصّصة لجمناي قبل تجربة بقية المفاتيح'); break; }
      try {
        return await geminiAttempt(pic.base64, pic.mime, k.key, prompt, signal, left(), k, extra);
      } catch (e) {
        if (e && e.cancelled) throw e;
        if (e && e.keyBad && typeof AIHub !== 'undefined' && AIHub.markBad) AIHub.markBad(k.id, e.message);
        if (e && e.notes) e.notes.forEach(n => { if (!notes.includes(n)) notes.push(n); });
        errs.push(`${k.label}: ${(e && e.message) || e}`);
      }
    }
    const er = new Error(errs.join(' ║ ') || 'كل مفاتيح Gemini تعثّرت');
    er.notes = notes;
    er.slow = /مهلة|انتهت المهلة/.test(er.message); er.noModel = /\(404\)/.test(er.message);
    throw er;
  }
  /* القارئ الثاني: لا يكرّر مفتاحاً ولا ينافس جمناي، والكتم على المفتاح نفسه ثلاث دقائق */
  async function otherRun(pic, prompt, signal, budgetMs, pre, extra) {
    const ks = (pre && pre.sec) || await secEntries();
    if (!ks.length) throw new Error(mutedNotes().length ? mutedNotes()[0] : 'لا مفتاح مزوّد صور ثانٍ (Groq أو Grok) — اختياري لكنه يرفع الدقة');
    const errs = [];
    for (const k of ks) {
      try { return await otherAttempt(k, pic, prompt, signal, budgetMs, extra); }
      catch (e) {
        if (e && e.cancelled) throw e;
        if (e && e.keyBad && typeof AIHub !== 'undefined' && AIHub.markBad) AIHub.markBad(k.id, e.message);
        errs.push(`${k.label}: ${(e && e.message) || e}`);
      }
    }
    const er = new Error(errs.join(' ║ ') || 'القارئ الثاني تعثّر');
    er.slow = /مهلة/.test(er.message);
    throw er;
  }
  /* ★ تصويت الأغلبية بين القراءات: لا يُبدَّل شيء إلا باتفاق مصدرَين */
  function majority(list, numeric) {
    const key = x => numeric ? String(+x || 0) : norm(String(x == null ? '' : x));
    const cnt = new Map();
    list.forEach(x => { const k = key(x); if (!k || k === '0') return; cnt.set(k, (cnt.get(k) || 0) + 1); });
    if (!cnt.size) return null;
    let best = '', bn = 0;
    cnt.forEach((n, k) => { if (n > bn) { bn = n; best = k; } });
    return { v: list.find(x => key(x) === best), agree: bn >= 2 || list.length <= 1 };
  }
  const itDose = it => String(it.doseV || '') + String(it.doseU || '');
  /* ★ سطرٌ واحد فقط عند تطابق الاسم المكتوب 100%: لا تجريد ولا تخمين —
     «بندول اخضر» و«بندول كولد فلو» سطران، ونفس الاسم بجرعتين مختلفتين سطران.
     الدمج داخل الماسح فقط بين القارئَين لنفس السطر المؤكَّد؛ وغير ذلك يبقى سطرين
     حتى الاستيراد، حيث تدمجهما قائمة الشراء إن ثبت أنهما نفس الصنف. */
  function sameLine(a, b) {
    const na = norm(a.name), nb = norm(b.name);
    if (!na || !nb || na !== nb) return false;
    const da = doseList([a.name, itDose(a), a.dose].join(' '));
    const db = doseList([b.name, itDose(b), b.dose].join(' '));
    if (da.length && db.length && !sameDose(da, db)) return false;
    return true;
  }
  function foldInto(hit, x, tag) {
    hit.src = hit.src || {};
    hit.src[tag] = x;
    if (!hit.readers.includes(tag)) hit.readers.push(tag);
    if (!hit.read && x.read) hit.read = x.read;
    hit.audited = false;
    hit.audit = null;
    const FNUM = ['qty', 'price', 'bonusQty', 'total'];
    FNUM.forEach(f => {
      const a = +hit[f] || 0, b = +x[f] || 0;
      if (!a && !b) return;
      if (!a) { hit[f] = b; return; }
      if (b && a !== b) (hit.diff = hit.diff || []).push(f);
    });
    ['sci', 'form', 'company', 'expiry'].forEach(f => { if (!String(hit[f] || '').trim() && String(x[f] || '').trim()) hit[f] = x[f]; });
    const h1 = formKey(hit.form), h2 = formKey(x.form);
    if (h1 && h2 && h1 !== h2) (hit.diff = hit.diff || []).push('form');   /* الشكل اختلف: يُراجَع ولا يُحسم */
    if (!String(hit.doseV || '').trim() && String(x.doseV || '').trim()) hit.doseV = String(x.doseV);
    if (!String(hit.doseU || '').trim() && String(x.doseU || '').trim()) hit.doseU = String(x.doseU);
    hit.dose = String(hit.doseV || '') + String(hit.doseU || '');
    if (brandCore(hit.name) !== brandCore(x.name)) (hit.diff = hit.diff || []).push('name');
    const lat = s => (String(s || '').match(/[A-Za-z]/g) || []).length;
    if (lat(x.name) > lat(hit.name)) hit.name = x.name;
  }
  /* ★ دمج القارئَين سطراً بسطر: الاسم المجرَّد + الجرعة + الشكل تحسم التطابق، وكل اختلاف يبقى موسوماً للمراجعة */
  function debtNumber(value) {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    const text = String(value).replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
      .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0)).replace(/[٫٬,]/g, m => m === '٫' ? '.' : '').replace(/\s/g, '');
    const negative = /^\(.*\)$/.test(text);
    const matches = (negative ? text.slice(1, -1) : text).match(/-?\d+(?:\.\d+)?/g);
    if (!matches || !matches.length) return null;
    const parsed = Number(matches[matches.length - 1]);
    return Number.isFinite(parsed) ? (negative ? -parsed : parsed) : null;
  }
  function printedDebt(obj, kind) {
    const keys = kind === 'current'
      ? ['current_debt', 'currentDebt', 'debt_after', 'debtAfter', 'new_debt', 'newDebt', 'current_balance', 'total_debt']
      : ['previous_debt', 'previousDebt', 'old_debt', 'oldDebt', 'debt_before', 'debtBefore', 'previous_balance', 'prior_debt'];
    for (const key of keys) { const value = debtNumber(obj[key]); if (value !== null) return value; }
    return null;
  }
  function mergeReads(books) {
    const out = {
      supplier: '', listNum: '', invoiceTs: null, invoiceTimeKnown: false, items: [], readers: books.map(b => b.tag),
      rawReads: books.map(b => ({ reader: b.tag, text: String((b.out && b.out.rawText) || b.rawText || ''), at: Date.now() }))
    };
    const sup = books.map(b => b.out.supplier).filter(Boolean);
    const ln = books.map(b => b.out.listNum).filter(Boolean);
    if (sup.length) { const m = majority(sup, false); out.supplier = String(m ? m.v : sup[0]); }
    if (ln.length) { const m = majority(ln, false); out.listNum = String(m ? m.v : ln[0]); }
    const dates = books.map(b => b.out.invoiceTs).filter(ts => InvoiceDateTime.valid(ts));
    if (dates.length) {
      const m = majority(dates, true);
      out.invoiceTs = m ? +m.v : dates[0];
      out.invoiceTimeKnown = books.some(b => +b.out.invoiceTs === out.invoiceTs && b.out.invoiceTimeKnown);
    }
    ['previous', 'current'].forEach(kind => {
      const values = books.map(b => printedDebt(b.out, kind));
      const present = values.filter(v => v !== null);
      out[kind + 'Debt'] = present.length ? present[0] : null;
      out[kind + 'DebtDisputed'] = present.length > 1 && present.some(v => Math.abs(v - present[0]) > 0.005);
      out[kind + 'DebtRaw'] = present.length ? String(present[0]) : '';
    });
    const debtMetas = books.map(b => ({ page: Math.max(1, Math.min(2, Number(b.out.debtPage) || 1)),
      confidence: ['high', 'medium', 'low'].includes(String(b.out.debtConfidence || '').toLowerCase()) ? String(b.out.debtConfidence).toLowerCase() : '' }));
    out.debtPage = debtMetas[0] ? debtMetas[0].page : 1;
    out.debtConfidence = debtMetas.map(x => x.confidence).find(Boolean) || '';
    out.debtReadersAgree = books.length < 2 || !(out.previousDebtDisputed || out.currentDebtDisputed);
    out.rawReads = out.rawReads.map((read, index) => ({ ...read, debt: {
      previousDebt: printedDebt(books[index].out, 'previous'), currentDebt: printedDebt(books[index].out, 'current'),
      evidence: String(books[index].out.debtEvidence || ''), ...debtMetas[index]
    } }));
    const evidence = books.map(b => String(b.out.debtEvidence || '')).filter(Boolean);
    out.debtEvidence = evidence[0] || '';
    const two = books.length > 1;
    const merged = [];
    books.forEach(b => {
      (b.out.items || []).forEach(x => {
        /* الدمج عبر القارئَين فقط: سطران متطابقان من نفس القارئ قد يكونان دفعتين على الورقة — يبقيان سطرين */
        const hit = merged.find(mg => !mg.readers.includes(b.tag) && sameLine(mg, x));
        if (hit) foldInto(hit, x, b.tag);
        else {
          const c = Object.assign({}, x, { readers: [b.tag], src: {}, diff: [], solo: two });
          c.src[b.tag] = x;
          merged.push(c);
        }
      });
    });
    merged.forEach(it => { it.solo = two && it.readers.length < 2; it.dose = itDose(it); out.items.push(it); });
    return out;
  }
  async function rememberScanRead(merged) {
    try {
      const old = await DB.get('meta', 'scanReads');
      const reads = Array.isArray(old && old.reads) ? old.reads : [];
      reads.unshift({
        id: 'read-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
        at: Date.now(), supplier: merged.supplier || '', listNum: merged.listNum || '',
        itemCount: (merged.items || []).length, rawReads: merged.rawReads || [],
      });
      await DB.put('meta', { id: 'scanReads', v: 1, reads: reads.slice(0, 12) });
    } catch (_) {}
  }
  /* ★ القارئان معاً: جمناي أساسي والثاني من مفاتيحك — أول نتيجة تكفي والثاني يُنتظر 12 ثانية فقط.
     المفاتيح تُقرأ مرة واحدة في الأعلى وتُمرَّر هنا، فلا ينتظر الماسح مركز المفاتيح مرتين في المحاولة */
  async function readBoth(pic, signal, budgetMs, pre) {
    await loadCfg();
    const pages = (Array.isArray(pic) ? pic : [pic]).filter(Boolean).slice(0, 2);
    const first = pages[0];
    if (!first) throw new Error('لا توجد صورة للقراءة');
    const extra = pages.slice(1);
    const g = +budgetMs || 90000;
    const gem = (pre && pre.gem) || await entries('gemini');
    const sec = (pre && pre.sec) || (cfg.dual ? await secEntries() : []);
    const jobs = [];
    if (gem.length) jobs.push({ tag: 'Gemini', run: () => gemRun(first, PROMPT, signal, g, { gem }, extra) });
    if (cfg.dual && sec.length) jobs.push({ tag: PROV_LAB[sec[0].provider] || sec[0].provider, soft: true, run: () => otherRun(first, PROMPT, signal, Math.min(g, 60000), { sec }, extra) });
    if (!jobs.length) throw new Error(mutedNotes().length
      ? `${mutedNotes()[0]} — ولا يوجد مفتاح Gemini: أضفه من الإعدادات ← مفاتيح الذكاء الاصطناعي`
      : 'لا مفتاح قراءة — أضف مفتاح Gemini من: الإعدادات ← مفاتيح الذكاء الاصطناعي');
    const books = [], fails = [], notes = [];
    let done = 0;
    const pokes = [];
    const collect = e => { if (e && e.notes) e.notes.forEach(n => { if (!notes.includes(n)) notes.push(n); }); };
    const track = jobs.map(j => Promise.resolve().then(j.run).then(
      text => { try { books.push({ tag: j.tag, out: parseText(text) }); } catch (e) { collect(e); fails.push({ soft: !!j.soft, msg: `${j.tag}: ${(e && e.message) || e}` }); } },
      e => { collect(e); fails.push({ soft: !!j.soft, msg: `${j.tag}: ${e && e.cancelled ? 'أُلغيت القراءة' : ((e && e.message) || e)}` }); }
    ).then(() => { done++; pokes.forEach(f => f()); }, () => { done++; pokes.forEach(f => f()); }));
    const all = Promise.allSettled(track);
    await new Promise(res => {
      const check = () => { if (books.length || done >= jobs.length) res(); };
      pokes.push(check); check();
    });
    if (done < jobs.length) await Promise.race([all, sleep(12000)]);
    if (!books.length) {
      const hard = fails.filter(f => !f.soft).map(f => f.msg);
      const why = (hard.length ? hard : fails.map(f => f.msg)).join(' ║ ') || 'تعذّر الاتصال بخدمة القراءة';
      const er = new Error(why);
      er.slow = /مهلة|انتهت المهلة/.test(why); er.noModel = /404/.test(why); er.notes = notes;
      throw er;
    }
    const merged = mergeReads(books);
    merged.fails = fails.map(f => f.msg);
    merged.notes = notes.concat(mutedNotes());
    await rememberScanRead(merged);
    return merged;
  }
  /* ═══ جولة تدقيق ثانية على الأسطر المريبة فقط ═══ */
  const VP = `You are re-checking SPECIFIC lines of the attached Iraqi pharmacy invoice. A previous OCR may have mis-read them.
For each line below look at the printed paper again very carefully (zoom the digits) and return the CORRECT values.
Return ONLY JSON: {"items":[{"idx":0,"seen":true,"name":"","sci":"","dose_value":"","dose_unit":"","form":"","expiry":"","company":"","quantity":0,"bonus_qty":0,"unit_price":0,"total":0}]}
- "idx" must be exactly the idx given for that line.
- seen:false ONLY when that product line is NOT really printed on the sheet (then use "" and 0 for every other field).
- name: Latin trade brand only (no strength, no form, no company). quantity = PAID pieces only, bonus_qty = free pieces.
- If the printed value equals the given one, return it unchanged. Never invent a product.`;
  function uncertainIdx(list) {
    const out = [];
    list.forEach((it, i) => { if (it.solo || (it.diff || []).length || it.conf === 'ask') out.push(i); });
    return out.slice(0, 24);
  }
  async function verifyUncertain(items, idxs, pic, signal, budgetMs) {
    const pages = (Array.isArray(pic) ? pic : [pic]).filter(Boolean).slice(0, 2);
    const first = pages[0], extra = pages.slice(1);
    if (!first) return;
    const lines = idxs.map(i => {
      const it = items[i];
      return `idx=${i} name="${it.name}" sci="${it.sci || ''}" dose="${itDose(it)}" form="${it.form || ''}" expiry="${it.expiry || ''}" company="${it.company || ''}" qty=${+it.qty || 0} bonus=${+it.bonusQty || 0} price=${+it.price || 0}`;
    }).join('\n');
    const prompt = VP + '\n' + lines;
    const ms = Math.max(15000, Math.min(+budgetMs || 40000, 40000));
    const jobs = [];
    if ((await entries('gemini')).length) jobs.push(gemRun(first, prompt, signal, ms, null, extra).catch(e => { if (e && e.cancelled) throw e; return ''; }));
    if (cfg.dual && !grokDead()) jobs.push(otherRun(first, prompt, signal, ms, null, extra).catch(e => { if (e && e.cancelled) throw e; return ''; }));
    if (!jobs.length) return;
    const texts = await Promise.all(jobs);
    const votes = Object.create(null);
    texts.forEach(t => {
      const s = String(t || '');
      if (!s.trim()) return;
      const a = s.indexOf('{'), b = s.lastIndexOf('}');
      if (a < 0 || b <= a) return;
      let obj = null;
      try { obj = JSON.parse(s.slice(a, b + 1)); } catch (_) { return; }
      (obj.items || []).forEach(x => {
        const i = +x.idx;
        if (!Number.isInteger(i) || !items[i]) return;
        const v = votes[i] = votes[i] || Object.create(null);
        Object.keys(x).forEach(k => { if (k === 'idx') return; (v[k] = v[k] || []).push(x[k]); });
      });
    });
    const NUM = { qty: 'quantity', price: 'unit_price', total: 'total', bonusQty: 'bonus_qty' };
    const TXT = { name: 'name', sci: 'sci', form: 'form', expiry: 'expiry', company: 'company' };
    Object.keys(votes).forEach(ks => {
      const it = items[+ks], v = votes[ks];
      it.audited = false; it.audit = null;
      const seen = (v.seen || []).map(x => x === false || x === 'false' || x === 0);
      if (seen.length >= 2 && seen.every(Boolean)) { it.dropped = true; return; }
      const apply = (field, key, numeric) => {
        const raw = (v[key] || []).map(x => x == null ? '' : String(x).trim()).filter(s2 => s2 && !(numeric && +s2 <= 0));
        if (!raw.length) return;
        const base = numeric ? (+it[field] || 0) : String(it[field] || '').trim();
        const all = numeric ? [+base, ...raw.map(x => +x || 0)].filter(n2 => n2 > 0) : [base, ...raw].filter(Boolean);
        const w = majority(all, numeric);
        if (!w) return;
        if (!w.agree) { it.disputed = true; return; }
        const win = numeric ? (+w.v || 0) : String(w.v).trim();
        if (win && win !== base) { it[field] = win; (it.checked = it.checked || []).push(field); }
      };
      Object.keys(NUM).forEach(f => apply(f, NUM[f], true));
      Object.keys(TXT).forEach(f => apply(f, TXT[f], false));
      const dv = (v.dose_value || []).map(x => String(x == null ? '' : x).replace(/[^\d.]/g, '')).filter(Boolean);
      if (dv.length) {
        const w = majority([String(it.doseV || ''), ...dv].filter(Boolean), true);
        if (w && w.agree && String(w.v) !== String(it.doseV)) { it.doseV = String(w.v); it.dose = itDose(it); (it.checked = it.checked || []).push('dose'); }
      }
      const du = (v.dose_unit || []).map(x => String(x == null ? '' : x).replace(/[^\w/%+-]/g, '')).filter(Boolean);
      if (du.length) {
        const w = majority([String(it.doseU || ''), ...du].filter(Boolean), false);
        if (w && w.agree && String(w.v) !== String(it.doseU)) { it.doseU = String(w.v); it.dose = itDose(it); (it.checked = it.checked || []).push('dose'); }
      }
    });
    for (let i = items.length - 1; i >= 0; i--) if (items[i].dropped) items.splice(i, 1);
  }

  /* ★ صورة واحدة تكفي للغرضين: تقرأها Gemini وتُحفظ «نسخة ورقية» للقائمة —
     تُضغط تلقائياً حتى تنزل تحت سقف خفيف (≈1.8MB) فيبقى رفعها وسحبها من السحابة سريعاً */
  function prepImage(file) {
    return new Promise(resolve => {
      const raw = () => {
        const r = new FileReader();
        r.onload = () => resolve({ dataUrl: r.result, base64: String(r.result).split(',')[1], mime: file.type || 'image/jpeg' });
        r.onerror = () => resolve(null);
        r.readAsDataURL(file);
      };
      const url = URL.createObjectURL(file);
      const img = new Image();
      const shot = (side, q) => {
        try {
          const k = Math.min(1, side / Math.max(img.naturalWidth || side, img.naturalHeight || side));
          const c = document.createElement('canvas');
          c.width = Math.round((img.naturalWidth || side) * k); c.height = Math.round((img.naturalHeight || side) * k);
          const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
          ctx.drawImage(img, 0, 0, c.width, c.height);
          return c.toDataURL('image/jpeg', q);
        } catch (_) { return null; }
      };
      img.onload = () => {
        let out = null;
        for (const [side, q] of [[1700, .82], [1400, .74], [1100, .66]]) {
          out = shot(side, q);
          if (!out) break;
          if (out.length <= 2400000) break;   /* صورة أقصر ضلعاً = نص أصعب: نبدأ بالأكبر وننزل فقط عند الحاجة */
        }
        URL.revokeObjectURL(url);
        if (!out) return raw();
        resolve({ dataUrl: out, base64: String(out).split(',')[1], mime: 'image/jpeg' });
      };
      img.onerror = () => { URL.revokeObjectURL(url); raw(); };
      img.src = url;
    });
  }
  /* ★ نص القارئ (Gemini أو Grok) → نفس بنية الأسطر، فتُقارَن القراءتان سطرًا بسطر */
  /* ★ الردّ المقصوص يُستعاد منه ما كُتب كاملاً: حدّ التوكنز يقطع الإجابة أحياناً في منتصف آخر سطر،
     وكان JSON.parse يرفض الردّ كله برسالة «تعذّر استخراج بيانات من الصورة» — فتفشل فاتورة طويلة
     وتنجح النسخة الأخف منها. هنا يُقرأ كل سطر مغلق قوسه وحده، والمقطوع في آخره يُترك بسلام */
  function jsonObjects(s) {
    const out = [];
    let depth = 0, start = -1, inStr = false, es = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (inStr) { if (es) es = false; else if (ch === '\\') es = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') { inStr = true; continue; }
      if (ch === '{') { if (depth === 0) start = i; depth++; continue; }
      if (ch === '}') { if (!depth) continue; depth--; if (depth === 0 && start >= 0) { out.push(s.slice(start, i + 1)); start = -1; } }
    }
    return out;
  }
  function printedInvoiceTime(obj, raw) {
    const explicit = InvoiceDateTime.parse(obj.invoice_date || obj.invoiceDate || obj.date || '', obj.invoice_time || obj.invoiceTime || obj.time || '');
    if (explicit) return explicit;
    const header = String(raw || '').split(/"items"\s*:/)[0].slice(0, 1800);
    const dateRe = /(\d{4}[/.-]\d{1,2}[/.-]\d{1,2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{4})/g;
    const dates = [...header.matchAll(dateRe)];
    if (!dates.length) return null;
    const labeled = dates.find(m => /(?:تاريخ|التاريخ|date)\s*[:\-]?\s*$/i.test(header.slice(Math.max(0, m.index - 30), m.index)));
    const match = labeled || dates[0];
    const nearby = header.slice(match.index + match[0].length, match.index + match[0].length + 45);
    const clock = /(?:[T\s,:|-]|^)(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i.exec(nearby);
    const parsed = InvoiceDateTime.parse(match[0], clock ? clock[0].trim() : '');
    if (!parsed) return null;
    parsed.timeKnown = !!clock;
    return parsed;
  }
  function parseText(text) {
    let raw = String(text || '').replace(/```json|```/g, '').trim();
    let obj = null;
    const s = raw.indexOf('{'), e = raw.lastIndexOf('}');
    if (s >= 0 && e > s) { try { obj = JSON.parse(raw.slice(s, e + 1)); } catch (_) { obj = null; } }
    if (!obj) { /* احتياط: بعض الردود مصفوفة مجرّدة */
      const as = raw.indexOf('['), ae = raw.lastIndexOf(']');
      if (as >= 0 && ae > as) { try { obj = { supplier: '', items: JSON.parse(raw.slice(as, ae + 1)) }; } catch (_) { obj = null; } }
    }
    if (!obj) { /* ★ لم يكتمل الجسون: أسطر الأسطح المغلقة وحدها، والرأس من النص الخام */
      const ab = raw.indexOf('[');
      const body = ab >= 0 ? raw.slice(ab + 1) : raw;
      const got = jsonObjects(body).map(x => { try { return JSON.parse(x); } catch (_) { return null; } }).filter(x => x && typeof x === 'object');
      if (got.length) obj = {
        supplier: String((/"supplier"\s*:\s*"([^"]*)"/.exec(raw) || [])[1] || ''),
        list_no: String((/"(?:list_no|listNo|list_num)"\s*:\s*"([^"]*)"/.exec(raw) || [])[1] || ''),
        items: got,
      };
    }
    if (!obj) throw new Error('تعذّر استخراج بيانات من الصورة');
    /* ★ الجرعة تُخزَّن رقماً + وحدة (نفس خانة «الجرعة» في صفحة الصنف): «850» + «mg» */
    const items = (Array.isArray(obj.items) ? obj.items : []).map(x => {
      x = (x && typeof x === 'object') ? x : {};
      let dv = String(x.dose_value != null ? x.dose_value : (x.doseValue != null ? x.doseValue : '')).trim();
      let du = String(x.dose_unit != null ? x.dose_unit : (x.doseUnit != null ? x.doseUnit : '')).trim();
      if (!dv && !du) {
        const t = String(x.dose || '').trim(); const p = doseParts(t);
        if (p.v) { dv = String(p.v); du = p.u; }
        else if (/^\d+(?:[.,]\d+)?$/.test(t)) dv = t.replace(',', '.');
      }
      dv = dv.replace(/[^\d.]/g, '');
      du = du.replace(/[^\w/%+-]/g, '');
      return {
        name: String(x.name || '').trim(),
        sci: String(x.sci || x.scientific || '').trim(),
        doseV: dv, doseU: du, dose: dv + du,
        form: String(x.form || '').trim(),
        expiry: String(x.expiry || '').trim(),
        company: String(x.company || '').trim(),
        qty: +x.quantity || +x.qty || 0,
        bonusQty: Math.max(0, +x.bonus_qty || +x.bonusQty || 0),
        bonusOn: String(x.bonus_on || x.bonusOn || '').trim(),
        price: +x.unit_price || +x.price || 0,
        total: +x.total || 0,
        read: String(x.read || '').trim(),
        raw: x,
      };
    }).filter(x => x.name);
    const invoice = printedInvoiceTime(obj, raw);
    return { supplier: String(obj.supplier || '').trim(), listNum: String(obj.list_no || obj.listNo || obj.list_num || '').trim(),
      invoiceTs: invoice ? invoice.ts : null, invoiceTimeKnown: !!(invoice && invoice.timeKnown), items, rawText: raw,
      previousDebt: printedDebt(obj, 'previous'), currentDebt: printedDebt(obj, 'current'),
      previousDebtRaw: obj.previous_debt != null ? String(obj.previous_debt) : '',
      currentDebtRaw: obj.current_debt != null ? String(obj.current_debt) : '',
      debtEvidence: String(obj.debt_evidence || obj.debtEvidence || '').trim(),
      debtPage: Math.max(1, Math.min(2, Number(obj.debt_page) || 1)),
      debtConfidence: ['high', 'medium', 'low'].includes(String(obj.debt_confidence || obj.debtConfidence || '').toLowerCase()) ? String(obj.debt_confidence || obj.debtConfidence).toLowerCase() : '' };
  }

  function scanEvidenceOf(it) {
    return {
      read: String(it.read || ''),
      name: String(it.name || ''), sci: String(it.sci || ''), dose: lineDose(it),
      form: String(it.form || ''), company: String(it.company || ''),
      audit: it.audit || null,
    };
  }
  /* ★ البونص يرجع إلى سطر الشراء: صف مجاني بلا سعر أو «10+1» → سطر واحد في القائمة فقط */
  /* ★ البونص يعود إلى سطر الشراء نفسه — لا إلى أي سطر بنفس البراند:
     بونص «غلوكوفاج 500» لا يُلصَق بشراء «غلوكوفاج 1000»، وإلا ضاع سطر من الورقة.
     التطابق هنا أيضاً 100% بالاسم المكتوب (كلمات البونص وحدها تُستبعد لأنها ليست من اسم الصنف). */
  function bonusParent(free, paid) {
    const strip = s => norm(String(s || '').replace(/(?:\b(?:bonus|free|gift|offer)\b|هدية|مجاني|مجانا|بونص)/gi, ' '));
    const a = strip(free.bonusOn || free.name), b = norm(paid.name);
    if (!a || !b || a !== b) return false;
    const da = doseList([free.name, itDose(free)].join(' ')), db = doseList([paid.name, itDose(paid)].join(' '));
    if (da.length && db.length && !sameDose(da, db)) return false;
    return true;
  }
  function mergeBonus(list) {
    const out = [];
    const paid = list.filter(it => (+it.price || 0) > 0 || (+it.total || 0) > 0);
    list.forEach(it => {
      if (it.folded) return;                                       /* السطر المدموج سابقاً لا يُدمج مرتين */
      const free = Math.max(0, +it.bonusQty || 0);
      const noCost = !(+it.price > 0) && !(+it.total > 0);
      const worded = /(?:\b(?:bonus|free|gift|offer)\b|هدية|مجاني|مجانا|بونص)/i.test(`${it.name} ${it.bonusOn}`);
      if (!free && !noCost) { out.push(it); return; }
      const parent = paid.find(p => p !== it && !p.folded && bonusParent(it, p));
      /* سطر بسعرٍ مقروء وكمية شراء ليس بونص — يبقى سطراً مستقلاً ولو شارك أباه الاسم والجرعة */
      if (parent && (free > 0 || worded || it.bonusOn || !(+it.qty > 0))) {
        parent.bonusQty = free + Math.max(0, +it.qty || 0) + Math.max(0, +parent.bonusQty || 0);
        if (!parent.expiry && it.expiry) parent.expiry = it.expiry;
        if (!parent.company && it.company) parent.company = it.company;
        it.folded = true;
        return;
      }
      out.push(it);
    });
    return out;
  }
  /* دفتر البونص الجاهز للحفظ: بعد أن تُحدَّد المواد (موجودة أو جديدة) */
  function lotsOf(list) {
    return list.reduce((a, it) => {
      const bq = Math.max(0, +it.bonusQty || 0);
      if (!(bq > 0) || !it.productId) return a;
      const p = findProd(it.productId);
      if (!(+it.qty > 0)) { toast(`سطر «${it.name}» فيه بونص بلا عدد شراء — أكمل الكمية ليُسجَّل البونص`, 'r'); return a; }
      const ui = p ? scannerUnitIdxOf(it, p) : 0;
      const units = scannerRowUnits(it, p);
      a.push({ productId: it.productId, productName: (p && p.brandName) || it.name,
        unitIdx: ui, unitName: (units[ui] && units[ui].name) || 'قطعة', buyQty: +it.qty, bonusQty: bq,
        buyPrice: Math.max(0, +it.price || 0), note: 'بونص مقروء من قائمة ورقية' });
      return a;
    }, []);
  }

  async function imageFingerprint(dataUrl) {
    const raw = atob(String(dataUrl).split(',')[1] || '');
    const bytes = Uint8Array.from(raw, c => c.charCodeAt(0));
    if (window.crypto && crypto.subtle) {
      const hash = await crypto.subtle.digest('SHA-256', bytes);
      return [...new Uint8Array(hash)].map(x => x.toString(16).padStart(2, '0')).join('');
    }
    let hash = 2166136261;
    bytes.forEach(byte => { hash ^= byte; hash = Math.imul(hash, 16777619); });
    return 'fnv1a-' + (hash >>> 0).toString(16);
  }

  function mount(rootEl, { onImport }) {
    let items = [], supplier = '', listNum = '', invoiceTs = null, invoiceTimeKnown = false, rawReads = [], lastImage = '', lastImages = [];
    let previousDebt = null, currentDebt = null, previousDebtRaw = '', currentDebtRaw = '', debtEvidence = '', debtDisputed = false;
    let debtEvidenceRef = null, debtManual = false;
    const resetDebt = () => {
      resetDebt();
      debtEvidenceRef = null; debtManual = false;
    };
    rootEl.innerHTML = '';
    const copyDraft = () => ({
      items: JSON.parse(JSON.stringify(items)), supplier, listNum, invoiceTs, invoiceTimeKnown, rawReads: JSON.parse(JSON.stringify(rawReads)),
      lastImage, lastImages: [...lastImages], previousDebt, currentDebt, previousDebtRaw, currentDebtRaw, debtEvidence, debtDisputed,
      debtEvidenceRef: debtEvidenceRef ? JSON.parse(JSON.stringify(debtEvidenceRef)) : null, debtManual
    });
    mounted = {
      capture: () => rootEl.isConnected ? copyDraft() : null,
      restore: saved => {
        if (!rootEl.isConnected || !saved || typeof saved !== 'object') return;
        abortCur();
        items = Array.isArray(saved.items) ? JSON.parse(JSON.stringify(saved.items)) : [];
        supplier = String(saved.supplier || '');
        listNum = String(saved.listNum || '');
        invoiceTs = InvoiceDateTime.valid(saved.invoiceTs);
        invoiceTimeKnown = saved.invoiceTimeKnown !== false;
        rawReads = Array.isArray(saved.rawReads) ? JSON.parse(JSON.stringify(saved.rawReads)) : [];
        lastImage = String(saved.lastImage || '');
        lastImages = Array.isArray(saved.lastImages) ? [...saved.lastImages] : [];
        previousDebt = debtNumber(saved.previousDebt); currentDebt = debtNumber(saved.currentDebt);
        previousDebtRaw = String(saved.previousDebtRaw || (previousDebt === null ? '' : previousDebt));
        currentDebtRaw = String(saved.currentDebtRaw || (currentDebt === null ? '' : currentDebt));
        debtEvidence = String(saved.debtEvidence || ''); debtDisputed = !!saved.debtDisputed;
        debtEvidenceRef = saved.debtEvidenceRef ? JSON.parse(JSON.stringify(saved.debtEvidenceRef)) : null;
        debtManual = !!saved.debtManual;
        if (items.length) drawTable(lastImages, {});
        else { stage.innerHTML = ''; fileInp.value = ''; }
      }
    };

    const fileInp = document.createElement('input');
    fileInp.type = 'file'; fileInp.accept = 'image/*'; fileInp.multiple = true; fileInp.style.display = 'none';

    const drop = document.createElement('div');
    drop.className = 'scan-drop';
    drop.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
      <div style="font-weight:900;font-size:16px">ارفع صورة الفاتورة أو صفحتَي قائمة واحدة</div>
      <div style="font-weight:700;font-size:12.5px;margin-top:4px">اختر صورتين معاً أو اسحبهما هنا — الأولى لبداية القائمة والثانية للملحق، وتُقرآن كقائمة واحدة</div>`;
    drop.onclick = () => fileInp.click();
    drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
    drop.ondragleave = () => drop.classList.remove('over');
    drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files.length) handle([...e.dataTransfer.files].slice(0, 2)); };
    fileInp.onchange = () => { if (fileInp.files.length) handle([...fileInp.files].slice(0, 2)); };

    const stage = document.createElement('div');
    stage.style.marginTop = '16px';
    rootEl.append(drop, fileInp, stage);

    /* ★ صندوق وارد الجوال: الصور المرفوعة من تطبيق الجوال تصل هنا وتُقرأ تلقائياً */
    if (window._scanInboxOff) { try { window._scanInboxOff(); } catch (_) {} window._scanInboxOff = null; }
    (() => {
      let ref = null, stopped = false, seen = false, chain = Promise.resolve();
      const gone = () => { if (rootEl.isConnected) seen = true; return seen && !rootEl.isConnected; };
      const wait = ms => new Promise(r => setTimeout(r, ms));
      /* ★ إغلاق التبويب يُسقط القراءة الجارية: كانت تبقى تحرق المهلة والرصيد وتكتب في صفحة ميتة */
      const stop = () => { stopped = true; try { abortCur(); } catch (_) {} if (ref) { try { ref.off(); } catch (_) {} ref = null; } };
      window._scanInboxOff = stop;
      const toFile = (dataUrl, name) => {
        const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || '');
        if (!m) return null;
        const bin = atob(m[2]), arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        return new File([arr], name, { type: m[1] });
      };
      const onPhoto = snap => { chain = chain.then(async () => {
        if (stopped) return;
        const r = snap.ref, v = snap.val() || {};
        if (v.status !== 'new') {
          if (Date.now() - (v.createdAt || 0) > 86400000) await r.remove();
          return;
        }
        const claim = await r.child('status').transaction(cur => cur === 'new' ? 'processing' : undefined);
        if (!claim.committed) return;
        try {
          const rawPages = Array.isArray(v.images) ? v.images
            : (v.images && typeof v.images === 'object' ? Object.values(v.images) : []);
          const pages = (rawPages.length ? rawPages : [v.image]).slice(0, 2);
          const files = pages.map((p, i) => toFile(p, `phone-scan-page-${i + 1}.jpg`)).filter(Boolean);
          if (!files.length) { await r.update({ status: 'failed', message: 'الصور الواصلة من الجوال غير صالحة', image: null, images: null }); return; }
          while (!stopped && !gone() && stage.querySelector('.editable-table')) await wait(1500);
          if (stopped || gone()) { await r.child('status').set('new'); return; }
          await r.update({ status: 'processing', message: files.length > 1 ? 'الحاسوب يقرأ صفحتَي القائمة معاً…' : 'الحاسوب يقرأ صورة القائمة…' });
          toast(files.length > 1 ? 'وصلت قائمة من صفحتين من الجوال — جارٍ القراءة…' : 'وصلت صورة من الجوال — جارٍ القراءة…');
          const ok = await handle(files);
          if (stopped || gone()) { await r.child('status').set('new'); return; }
          if (ok && stage.querySelector('.editable-table')) await r.update({ status: 'done', message: 'ظهرت نتائج القائمة في الماسح', finishedAt: Date.now(), image: null, images: null });
          else await r.update({ status: 'failed', message: 'لم تكتمل قراءة القائمة في الحاسوب', finishedAt: Date.now(), image: null, images: null });
        } catch (e) {
          console.warn('scanInbox:', e);
          if (!stopped && !gone()) await r.update({ status: 'failed', message: 'تعذّرت قراءة القائمة في الحاسوب', finishedAt: Date.now(), image: null, images: null }).catch(() => {});
        }
      }).catch(e => console.warn('scanInbox:', e)); };
      (async () => {
        while (!stopped && !gone() && !(typeof Sync !== 'undefined' && Sync.ready && Sync.db)) await wait(1500);
        if (stopped || gone()) return;
        ref = Sync.db.ref('pos/scanInbox');
        ref.on('child_added', onPhoto, e => { console.warn('scanInbox:', e); toast('تعذّر استقبال صور الجوال: ' + ((e && (e.code || e.message)) || 'خطأ'), 'r'); });
      })();
    })();

    /* ★ قراءة واحدة في نفس اللحظة: كانت المحاولة الثانية تُطلق والأولى لم تنتهِ، فتتزاحم قراءتان
       على المهلة والرصيد نفسهما ولا تكفي واحدة — والثالثة تنجح لأن السابقتين انتهتا أصلاً */
    let cur = null, token = 0;
    const newToken = () => ++token;
    const isNow = t => t === token && stage.isConnected;
    const abortCur = () => { const c = cur; cur = null; if (c) { try { c.ctl.abort(); } catch (_) {} } };

    async function handle(input) {
      const tabId = rootEl.closest('.tab-pane')?.dataset.tab;
      const tab = (typeof tabs !== 'undefined' ? tabs : []).find(t => t.id === tabId);
      return ActionHistory.perform('قراءة فاتورة', tab, () => handleRaw(input));
    }
    async function handleRaw(input) {
      const files = (Array.isArray(input) ? input : [input]).filter(Boolean).slice(0, 2);
      if (!files.length) return false;
      await loadCfg();
      await loadAliases();
      abortCur();
      lastImage = ''; lastImages = [];
      const my = newToken();
      stage.innerHTML = `<div class="readonly-banner" style="margin-top:4px">جارٍ فحص ${files.length > 1 ? 'صفحتَي القائمة' : 'الصورة'} والمفاتيح…</div>`;
      const gem = await entries('gemini');
      const sec = cfg.dual ? await secEntries() : [];
      if (!isNow(my)) return false;
      if (!gem.length && !sec.length) {
        stage.innerHTML = `<div class="readonly-banner" style="border-color:var(--red-soft);background:var(--red-ghost);color:var(--red)">
          <b>${files.length > 1 ? 'صفحتا القائمة مقبولتان' : 'الصورة مقبولة'}، لكن لا يوجد مفتاح قراءة جاهز</b> — ضعه في: الإعدادات ← مفاتيح الذكاء الاصطناعي (نفس المفاتيح تُستعمل في الماسح والإدخال السريع والموسوعة).
          <br>عدد المفاتيح المسجّلة عندك الآن: <b>${(typeof AIHub !== 'undefined' && AIHub.count) ? AIHub.count() : 0}</b> — والمفتاح الموسوم «مرفوض» يُجرَّب على أي حال بعد المفاتيح الحيّة، فلا تحجبُه تصفيراً ولا تعطيلاً.</div>`;
        stage.append(h('div', { style: { display: 'flex', gap: '10px', marginTop: '10px', flexWrap: 'wrap' } },
          h('button', { class: 'btn b', onclick: () => {
            try {
              const t = (typeof tabs === 'undefined' ? [] : tabs).find(x => x.type === 'settings');
              if (t) { t.state.section = 'ai'; renderTabContent(t); activateTab(t.id); }
              else openTab('settings', { state: { section: 'ai' } });
            } catch (_) { toast('افتح الإعدادات ثم قسم «مفاتيح الذكاء الاصطناعي»', 'b'); }
          } }, h('span', { html: icon('lock') }), 'مفاتيح الذكاء الاصطناعي'),
          h('button', { class: 'btn g', onclick: () => { resetTemporary(); handle(files); } }, h('span', { html: icon('refresh') }), 'إعادة المحاولة بنفس الصورة'),
          h('button', { class: 'btn n', onclick: () => { stage.innerHTML = ''; fileInp.value = ''; } }, 'إلغاء')));
        return false;
      }
      const pics = (await Promise.all(files.map(prepImage))).filter(Boolean);
      if (!isNow(my)) return false;
      if (pics.length !== files.length) { stage.innerHTML = `<div class="readonly-banner"><b>تعذّر فتح إحدى الصور — أعد اختيار صفحتَي القائمة معاً</b></div>`; return false; }
      lastImages = pics.map(p => p.dataUrl);
      lastImage = lastImages[0];
      return await run(pics, { gem, sec });
    }

    /* ★ القراءة الفعلية: مهلة كلية واحدة، ميزانية محسوبة على قدر النموذج، والدليل على المفتاح ونموذجِه */
    async function run(input, pre) {
      const pics = (Array.isArray(input) ? input : [input]).filter(Boolean).slice(0, 2);
      const pic = pics[0];
      if (!pic) return false;
      await loadCfg();
      await loadAliases();
      abortCur();
      const my = newToken();
      const gem = (pre && pre.gem) || await entries('gemini');
      const sec = (pre && pre.sec) || (cfg.dual ? await secEntries() : []);
      if (!isNow(my)) return false;
      const both = !!(gem.length && sec.length);
      const LIMIT = pics.length > 1 ? 150000 : 120000;
      const t0 = Date.now();
      const left = () => Math.max(0, LIMIT - (Date.now() - t0));
      const who = [gem.length ? 'Gemini' : '', sec.length ? (PROV_LAB[sec[0].provider] || sec[0].provider) : ''].filter(Boolean).join('  ✕  ') || 'الذكاء';
      const ctl = new AbortController();
      cur = { ctl, my };
      let secs = 0, notes = [];
      const tick = setInterval(() => {
        secs++;
        const t = stage.querySelector('#scTime');
        if (t) t.textContent = secs <= 20 ? `مرّت ${secs} ثانية…`
          : secs <= 55 ? `مرّت ${secs} ثانية — النموذج يقرأ، قليلاً من الصبر`
          : `مرّت ${secs} ثانية — إن طالت اضغط «إلغاء» ثم «إعادة المحاولة بنفس الصورة»`;
      }, 1000);
      const stop = setTimeout(() => { try { ctl.abort(); } catch (_) {} }, LIMIT);
      const previews = pics.map((p, i) => `<div style="flex:1;min-width:220px;text-align:center"><img class="scan-preview" src="${p.dataUrl}"><div style="font-size:12px;font-weight:800;color:var(--muted);margin-top:5px">${pics.length > 1 ? `صفحة ${i + 1} — ${i ? 'الملحق / بقية المواد' : 'بداية القائمة'}` : 'صورة القائمة'}</div></div>`).join('');
      stage.innerHTML = `
        <div style="display:flex;gap:18px;flex-wrap:wrap">
          ${previews}
          <div style="flex:1;min-width:260px;display:flex;flex-direction:column;gap:12px;justify-content:center">
            <div class="spinner"></div>
            <div id="scMsg" style="text-align:center;font-weight:800;color:var(--muted)">${esc(who)} يقرأ ${pics.length > 1 ? 'صفحتَي القائمة كقائمة واحدة' : 'الفاتورة'}${both ? ' (قارئان في نفس اللحظة)' : ''} ثم يطابقها مع مخزنك…<br><span id="scTime" dir="ltr">تم رفع ${pics.length > 1 ? 'الصورتين' : 'الصورة'} — جارٍ القراءة…</span></div>
            <div style="display:flex;justify-content:center"><button id="scCancel" class="btn n">إلغاء</button></div>
          </div>
        </div>`;
      const cb = stage.querySelector('#scCancel');
      if (cb) cb.onclick = () => { try { ctl.abort(); } catch (_) {} };
      const say = t => { if (!isNow(my)) return; const n = stage.querySelector('#scMsg'); if (n) n.innerHTML = t; };
      try {
        const res = await readBoth(pics, ctl.signal, cfg.verify ? Math.min(left(), 85000) : left(), { gem, sec });
        if (!isNow(my)) return;
        notes = res.notes || [];
        say('تحليل الأسماء ومطابقتها مع مخزنك…');
        supplier = res.supplier; listNum = res.listNum;
        invoiceTs = InvoiceDateTime.valid(res.invoiceTs);
        invoiceTimeKnown = !!res.invoiceTimeKnown;
        previousDebt = debtNumber(res.previousDebt); currentDebt = debtNumber(res.currentDebt);
        previousDebtRaw = String(res.previousDebtRaw || (previousDebt === null ? '' : previousDebt));
        currentDebtRaw = String(res.currentDebtRaw || (currentDebt === null ? '' : currentDebt));
        debtEvidence = String(res.debtEvidence || '');
        debtDisputed = !!(res.previousDebtDisputed || res.currentDebtDisputed);
        debtManual = false;
        debtEvidenceRef = { source: 'ocr', page: Number(res.debtPage) || 1,
          confidence: res.debtReadersAgree === false ? 'low' : (res.debtConfidence || ''),
          readersAgree: res.debtReadersAgree !== false,
          images: await Promise.all(pics.map(async (page, index) => ({ page: index + 1, sha256: await imageFingerprint(page.dataUrl) }))),
          rawReads: (res.rawReads || []).map(read => ({ reader: read.reader, debt: read.debt || null })) };
        rawReads = Array.isArray(res.rawReads) ? res.rawReads : [];
        res.items.forEach(it => { it.company = resolveCompany(it.company); });
        items = mergeBonus(res.items);
        items.forEach(it => { autoLink(it); syncScannerRow(it); });
        if (cfg.verify) {
          const un = uncertainIdx(items);
          if (un.length && left() > 30000) {
            say(`تدقيق ثانٍ على ${un.length} من الأسطر المريبة (${esc(res.readers.join(' + '))})…`);
            try { await verifyUncertain(items, un, pics, ctl.signal, Math.max(15000, left() - 10000)); } catch (e) { if (e && e.cancelled) throw e; }
            items.forEach(it => { autoLink(it); syncScannerRow(it); });
          } else if (un.length) {
            say(`الوقت كاد ينتهي — تجاوزت التدقيق (${un.length} سطراً تحتاج مراجعتك)…`);
          }
        }
        if (!items.length) throw new Error('لم يُعثر على مواد في الفاتورة');
        drawTable(pics.map(p => p.dataUrl), res);
        return true;
      } catch (e) {
        if (!isNow(my)) return;
        const cancelled = !!(e && e.cancelled) || ctl.signal.aborted;
        const em = String((e && e.message) || '');
        const slow = !!(e && e.slow) || /مهلة/.test(em);
        const dead = !!(e && e.noModel) || /\(404\)/.test(em);
        const noKey = /لا مفتاح|لا يوجد مفتاح/.test(em);
        const msg = em.slice(0, 300);
        const seen = (e && e.notes) || [];
        seen.forEach(n => { if (!notes.includes(n)) notes.push(n); });
        stage.innerHTML = `<div class="readonly-banner" style="border-color:var(--red-soft);background:var(--red-ghost);color:var(--red)">
          <b>${cancelled ? 'أُلغيت القراءة بعد ' + secs + ' ثانية' : 'فشلت القراءة:'}</b> <span style="direction:ltr;unicode-bidi:plaintext;display:inline-block">${esc(msg)}</span><br>
          ${cancelled ? 'إن كانت الصورة واضحة جرّب «إعادة المحاولة بنفس الصورة».' : 'الصورة محفوظة عندك — اضغط «إعادة المحاولة بنفس الصورة» لتبدأ من جديد بقائمة نماذج حديثة وبلا تأخير مؤقت.'}
          ${notes.length ? '<br><b>ملاحظة:</b> ' + esc(notes.join(' — ')) : ''}
          ${noKey ? '<br><b>السبب:</b> لا يوجد مفتاح Gemini — ضعه من: الإعدادات ← مفاتيح الذكاء الاصطناعي (يُستعمل في الموسوعة والماسح والإدخال السريع معاً).'
          : dead ? '<br><b>السبب:</b> النموذج غير متاح لمفتاحك (404) — سُحب من قائمة هذا المفتاح ثلاث ساعات، وبقية نماذج مفتاحك تعمل.'
          : slow ? '<br><b>الحل:</b> النماذج التي جُرِّبت كانت بطيئة هذه المرة. اضغط «إعادة المحاولة بنفس الصورة» الآن؛ تُصفّر التأخيرات وتُحدَّث قائمة النماذج.'
          : (both ? '<br>ولو تكرّر الخطأ: اضغط «إعادة المحاولة بنفس الصورة» — القارئ الثاني لا يُنتظر مرتين.'
            : '<br>ولأقصى دقة: أضف مفتاح Groq أو Grok في صفحة المفاتيح ليقرأ مع Gemini قارئٌ ثانٍ وتُحسم الخلافات.')}</div>`;
        stage.append(h('div', { style: { display: 'flex', gap: '10px', marginTop: '10px', flexWrap: 'wrap' } },
          h('button', { class: 'btn g', onclick: () => { resetTemporary(); run(pics); } }, h('span', { html: icon('refresh') }), 'إعادة المحاولة بنفس الصورة'),
          h('button', { class: 'btn b', onclick: () => {
            try {
              const t = (typeof tabs === 'undefined' ? [] : tabs).find(x => x.type === 'settings');
              if (t) { t.state.section = 'ai'; renderTabContent(t); activateTab(t.id); }
              else openTab('settings', { state: { section: 'ai' } });
            } catch (_) { toast('افتح الإعدادات ثم قسم «مفاتيح الذكاء الاصطناعي»', 'b'); }
          } }, h('span', { html: icon('lock') }), 'مفاتيح الذكاء الاصطناعي'),
          h('button', { class: 'btn n', onclick: () => { abortCur(); items = []; supplier = ''; listNum = ''; lastImage = ''; lastImages = [];
            resetDebt();
            stage.innerHTML = ''; fileInp.value = ''; } }, 'صورة أخرى')));
        return false;
      } finally {
        clearInterval(tick);
        clearTimeout(stop);
        if (cur && cur.my === my) cur = null;
        try { ctl.abort(); } catch (_) {}
      }
    }

        function drawTable(imgUrl, scan) {
      const previews = (Array.isArray(imgUrl) ? imgUrl : [imgUrl]).filter(Boolean);
      stage.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.style.display = 'flex'; wrap.style.flexDirection = 'column'; wrap.style.gap = '14px';

      const D_UNITS = ['mg', 'g', 'ml', 'mcg', 'IU', '%', 'mg/5ml', 'g/5ml', 'IU/ml', 'mcg/dose', 'ml/syringe'];
      const matched = items.filter(it => it.productId && !it.forceNew).length;
      const fresh = items.length - matched;
      const bLines = items.filter(it => (+it.bonusQty || 0) > 0).length;
      const askN = items.filter(it => !it.productId && (it.conf === 'ask' || (it.alts || []).length > 1)).length;
      const head = document.createElement('div');
      head.style.cssText = 'display:flex;align-items:center;gap:12px;flex-wrap:wrap';
      head.innerHTML = `<span class="badge g">${items.length} مادة</span>
        <span class="badge b">مطابقة للمخزن: ${matched}</span>
        ${fresh ? `<span class="badge n">جديدة: ${fresh}</span>` : ''}
        ${askN ? `<span class="badge amber">تحتاج اختياراً: ${askN}</span>` : ''}
        ${bLines ? `<span class="badge n">سطور فيها بونص: ${bLines}</span>` : ''}`;

      /* ★ رأس الورقة كما قرأه الذكاء: المذخر ورقم القائمة — يصحّحهما هنا إن شاء، ويُملآن قائمة الشراء لحظة الاستيراد */
      const supI = h('input', { value: supplier, placeholder: 'اسم المذخر كما هو مطبوع فوق الورقة' });
      const lnI  = h('input', { value: listNum, placeholder: 'رقم القائمة', dir: 'ltr' });
      const dtI = h('input', { type: 'datetime-local', value: InvoiceDateTime.inputValue(invoiceTs), title: 'تاريخ ووقت القائمة المطبوعان على الورقة — ليس وقت الحفظ' });
      const clearDt = h('button', { class: 'mini-btn n', type: 'button', title: 'مسح تاريخ القائمة', onclick: () => { invoiceTs = null; invoiceTimeKnown = false; dtI.value = ''; } }, 'مسح');
      const applyDt = () => {
        const parsed = InvoiceDateTime.parse(dtI.value, '');
        invoiceTs = parsed ? parsed.ts : null;
        invoiceTimeKnown = !!(parsed && parsed.timeKnown);
      };
      dtI.addEventListener('input', applyDt);
      dtI.addEventListener('change', applyDt);
      const prevDebtI = moneyInput({ value: previousDebt === null ? '' : previousDebt, placeholder: 'الدين قبل القائمة', min: 0 });
      const currDebtI = moneyInput({ value: currentDebt === null ? '' : currentDebt, placeholder: 'الدين بعد القائمة', min: 0 });
      const applyPrevDebt = () => { previousDebt = debtNumber(prevDebtI.value); previousDebtRaw = prevDebtI.value; debtDisputed = false; debtManual = true;
        if (debtEvidenceRef) debtEvidenceRef = { ...debtEvidenceRef, source: 'manual', confidence: 'manual' }; };
      const applyCurrDebt = () => { currentDebt = debtNumber(currDebtI.value); currentDebtRaw = currDebtI.value; debtDisputed = false; debtManual = true;
        if (debtEvidenceRef) debtEvidenceRef = { ...debtEvidenceRef, source: 'manual', confidence: 'manual' }; };
      prevDebtI.addEventListener('input', applyPrevDebt); prevDebtI.addEventListener('change', applyPrevDebt);
      currDebtI.addEventListener('input', applyCurrDebt); currDebtI.addEventListener('change', applyCurrDebt);
      supI.addEventListener('input', () => { supplier = supI.value.trim(); });
      lnI.addEventListener('input', () => { listNum = lnI.value.trim(); });
      const debtNote = h('div', { class: 'sc-debt-note' }, debtDisputed ? 'اختلف القارئان في الدين المطبوع — راجع الصورة وأدخل الرقم الصحيح.' : 'يُقارن الدين السابق بحساب المذخر بعد الاستيراد، وتظهر النتيجة وتحليل الفرق في جانب قائمة الشراء.');
      const headRow = h('div', { class: 'sc-headno' },
        h('label', {}, 'المذخر', supI),
        h('label', {}, 'رقم القائمة', lnI),
        h('label', {}, 'تاريخ ووقت القائمة على الورقة', h('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, dtI, clearDt)),
        h('label', {}, 'الدين السابق المطبوع', prevDebtI),
        h('label', {}, 'الدين الحالي المطبوع', currDebtI),
        h('span', {}, 'رأس الورقة يُنقل إلى قائمة الشراء — وقت الحفظ بالنظام يُسجَّل منفصلاً عند الحفظ'),
        debtNote);

      const tbl = document.createElement('table');
      tbl.className = 'tbl editable-table sc-tbl';
      tbl.innerHTML = `<thead><tr><th>ت</th><th>المادة</th><th>الباركود</th><th>التعبئة</th><th>العدد</th><th>سعر الشراء</th><th>سعر بيع الوحدة الصغرى</th><th>المطابقة</th><th>إجراء</th></tr></thead>`;
      const tbody = document.createElement('tbody');

      /* المطابقة تختار بصمت — لا علامات حقول ولا ملاحظات تدقيق */
      const CHEV = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>`;
      const TRASH = `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg>`;
      const f = (lab, ...nodes) => h('div', { class: 'sc-f' }, h('span', {}, lab), ...nodes);
      const inp = (key, attrs) => { const e = h('input', Object.assign({ 'data-f': key }, attrs || {})); return e; };

      items.forEach((it, i) => {
        syncScannerRow(it);
        /* الصنف الموجود: إن لم تقرأ الفاتورة سعراً يُملأ من سعر الشراء الحالي لوحدته — لا صفر في قائمة الشراء */
        const p0 = (!it.forceNew && it.productId) ? findProd(it.productId) : null;
        if (p0 && !(+it.price > 0)) it.price = Math.round(costPerUnit(p0, unitIdxOf(it, p0)) * 100) / 100;
        const u = String(it.doseU || '');
        const opts = (u && !D_UNITS.includes(u) ? [u, ...D_UNITS] : D_UNITS)
          .map(x => `<option value="${esc(x)}"${x === u ? ' selected' : ''}>${esc(x)}</option>`).join('');

        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td class="td-seq">${i + 1}</td>
          <td class="sc-material"><input class="sc-name" data-f="name" dir="ltr" value="${esc(it.name)}"><div class="sc-sum"></div></td>
          <td class="sc-barcode"><div class="sc-barcode-box"></div></td>
          <td class="sc-pack-inline"></td>
          <td class="sc-qty"><input class="sc-num" data-f="qty" type="number" min="0" step="any" dir="ltr" value="${it.qty}"></td>
          <td class="sc-price"><input class="sc-num" data-f="price" type="number" min="0" step="any" dir="ltr" value="${it.price}"><div class="sc-hint"></div><div class="sc-line-total td-total">${(it.qty * it.price || it.total).toLocaleString('en-US')}</div></td>
          <td class="sc-sale"><div class="sc-sale-box"></div></td>
          <td class="td-match"><div class="sc-chips-box"></div></td>
          <td class="sc-acts"><button class="sc-open" title="تفاصيل المادة">${CHEV}</button><button class="icon-btn del" title="حذف السطر">${TRASH}</button></td>`;

        const det = document.createElement('tr');
        det.className = 'sc-det';
        det.append(h('td', { colSpan: 9 }));

        const sumEl = tr.querySelector('.sc-sum');
        const hintEl = tr.querySelector('.sc-hint'), chipsTd = tr.querySelector('.sc-chips-box');
        const barcodeHost = tr.querySelector('.sc-barcode-box'), packHost = tr.querySelector('.sc-pack-inline'), saleHost = tr.querySelector('.sc-sale-box');
        const detailPackHost = h('div', { class: 'sc-detail-pack' });
        const detailBarcodeHost = h('div', { class: 'sc-detail-barcodes' });
        let saleCost = 0;
        const qtyEl = tr.querySelector('[data-f=qty]'), priceEl = setupMoneyInput(tr.querySelector('[data-f=price]'));
        const arrow = tr.querySelector('.sc-open'), totalEl = tr.querySelector('.sc-line-total');

        const prod = () => prodForRow(it);
        const drawSum = () => { sumEl.textContent = [String(it.sci || '').trim(), lineDose(it), String(it.form || '').trim()].filter(Boolean).join('  •  '); };
        const drawTotal = () => { totalEl.textContent = (it.qty * it.price || it.total || 0).toLocaleString('en-US'); };

        /* ★ خانة السعر ترى سعر المخزن: للموجود يظهر سعر الشراء الحالي للوحدة الكبرى تحت السعر مباشرة،
           ولو لم تقرأ الفاتورة رقماً يُملأ منه — فلا يُستورد صنف بسعر صفر ولا يضيع المتوسط المرجّح */
        const drawHint = () => {
          const p = prod();
          if (p) {
            const ui = unitIdxOf(it, p);
            hintEl.innerHTML = `المخزن: <b>${fmt(Math.round(costPerUnit(p, ui)))}</b> / ${esc(p.units[ui].name)} — والبيع <b>${fmt(Math.round(salePerUnit(p, ui)))}</b>`;
          } else {
            const cost = scannerCostBase(it, null);
            hintEl.innerHTML = cost > 0
              ? `تكلفة الوحدة الصغرى: <b>${fmt(Math.round(cost))}</b>`
              : 'سعر الشراء من الفاتورة';
          }
        };

        /* خلية الحالة: الصنف الذي اختاره النظام وحده — بلا علامات ولا ملاحظات */
        const paintMatch = () => {
          const m = prod();
          chipsTd.innerHTML = '';
          const box = h('div', { style: { display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' } });
          const BS = 'flex:none;padding:5px 9px;font-size:11px';
          box.append(h('span', { class: 'badge ' + (m ? 'g' : 'n') }, m ? m.brandName : 'صنف جديد'));
          if (m) {
            box.append(h('button', { class: 'mini-btn red', style: { cssText: BS }, onclick: () => {
              it.forceNew = true; it.productId = null; it.manual = true; it.productPatch = null; it.extraBarcodes = []; it.saleTouched = false; it.barcode = ''; refreshRow();
            } }, 'ليس هو — أنشئ جديد'));
            if ((it.alts || []).length > 1) box.append(h('button', { class: 'mini-btn blue', style: { cssText: BS }, onclick: () => openPickProduct(it, refreshRow) }, 'اختيار آخر'));
          } else {
            box.append(h('button', { class: 'mini-btn blue', style: { cssText: BS }, onclick: () => openPickProduct(it, refreshRow) }, 'ليس هو — اختر من المخزن'));
          }
          chipsTd.append(box);
          drawHint(); drawFlags();
        };

        const flagsBox = h('div', { class: 'sc-flags' });
        const drawFlags = () => {
          flagsBox.innerHTML = '';
          const k = it.marks;
          if (k) {
            const chip = (lab, v) => (v === null || v === undefined) ? '' : h('i', { class: 'sc-chip ' + (v ? 'ok' : 'no') }, (v ? '✓' : '✕') + lab);
            [chip('الجرعة', k.dose), chip('الشكل', k.form), chip('الشركة', k.company), chip('العلمي', k.sci),
             k.learned ? h('i', { class: 'sc-chip ok' }, '✓ تعلّم من تصحيح سابق') : '',
             k.special ? h('i', { class: 'sc-chip ok' }, '★ ' + k.special) : ''].filter(Boolean).forEach(c => flagsBox.append(c));
          }
          if (it.conf === 'ask') flagsBox.append(h('i', { class: 'sc-chip warn' }, 'يحتاج اختيارك'));
          if (it.conf === 'new' && !it.forceNew && !it.productId) flagsBox.append(h('i', { class: 'sc-chip warn' }, 'لا مثيل في المخزن'));
          /* ★ أثر القارئَين على السطر: رآه واحد فقط، أو اختلفا على حقل — فالسطر للمراجعة لا للحذف */
          if (it.solo) flagsBox.append(h('i', { class: 'sc-chip warn' }, 'رآه قارئ واحد'));
          if ((it.diff || []).length) {
            const DL = { qty: 'العدد', price: 'السعر', bonusQty: 'البونص', total: 'المجموع', form: 'الشكل', name: 'الاسم' };
            flagsBox.append(h('i', { class: 'sc-chip no' }, 'اختلف القارئان: '
              + [...new Set(it.diff.map(f => DL[f] || f))].join(' + ')));
          }
          if (it.packText) flagsBox.append(h('i', { class: 'sc-chip warn' }, 'مطبوع: ' + String(it.packText).slice(0, 46)));
        };

        const paintBarcode = () => {
          barcodeHost.innerHTML = '';
          const p = prod();
          const input = h('input', { class: 'sc-barcode-input', dir: 'ltr', autocomplete: 'off', placeholder: 'أدخل الباركود' });
          const note = h('div', { class: 'sc-field-note' });
          const more = h('button', { type: 'button', class: 'sc-barcode-more', title: 'إدارة الباركودات المتعددة', 'aria-label': 'إدارة الباركودات' }, '＋');
          input.value = scannerBarcodeList(it)[0] || '';
          const draw = () => {
            const codes = scannerBarcodeList(it);
            if (p) scannerSetBarcodeList(it, [input.value.trim(), ...codes.slice(1)]);
            else it.barcode = input.value.trim();
            const all = scannerBarcodeList(it);
            const bad = all.find(code => scannerBarcodeConflict(it, code, items));
            note.textContent = p ? (all.length ? 'قابل للتعديل' : 'أدخل باركوداً') : (bad ? 'مستخدم لصنف آخر' : (all.length > 1 ? `${all.length} باركودات` : ''));
            note.classList.toggle('bad', !!bad);
            input.classList.toggle('bad', !!bad);
          };
          input.addEventListener('input', draw);
          more.addEventListener('click', () => {
            setOpen(true);
            requestAnimationFrame(() => detailBarcodeHost.querySelector('.sc-barcode-add')?.focus());
          });
          barcodeHost.append(input, h('div', { class: 'sc-barcode-foot' }, note, more));
          draw();
        };

        let salePriceEl = null, salePctEl = null, saleNoteEl = null;
        const refreshSaleFields = () => {
          const p = prod();
          saleCost = scannerCostBase(it, p);
          it.salePct = scannerPct(saleCost, it.saleBase);
          if (salePriceEl) salePriceEl.value = it.saleBase;
          if (salePctEl) {
            salePctEl.value = it.salePct;
            salePctEl.disabled = !(saleCost > 0);
          }
          if (saleNoteEl) saleNoteEl.textContent = saleCost > 0
            ? (it.saleTouched ? 'سعر معدّل يدوياً' : `تكلفة الوحدة الصغرى ${fmt(Math.round(saleCost))}`)
            : 'أدخل سعر الشراء أولاً';
        };
        const paintSale = () => {
          saleHost.innerHTML = '';
          salePriceEl = moneyInput({ class: 'sc-sale-price', min: '0', dir: 'ltr', 'aria-label': 'سعر بيع الوحدة الصغرى' });
          salePctEl = h('input', { class: 'sc-sale-pct', type: 'number', step: 'any', dir: 'ltr', 'aria-label': 'نسبة الربح' });
          saleNoteEl = h('div', { class: 'sc-field-note' });
          salePriceEl.addEventListener('input', () => {
            it.saleTouched = true;
            it.saleBase = Math.max(0, +salePriceEl.value || 0);
            syncScannerRow(it);
            refreshSaleFields();
          });
          salePctEl.addEventListener('input', () => {
            if (!(saleCost > 0)) return;
            it.saleTouched = true;
            it.saleBase = Math.round(saleCost * (1 + Math.max(0, +salePctEl.value || 0) / 100) * 100) / 100;
            syncScannerRow(it);
            refreshSaleFields();
          });
          saleHost.append(salePriceEl,
            h('div', { class: 'sc-sale-percent-row' }, h('span', {}, 'نسبة الربح'),
              h('label', { class: 'sc-sale-percent' }, salePctEl, h('span', {}, '%'))), saleNoteEl);
          refreshSaleFields();
        };

        const paintPackInline = () => {
          document.querySelectorAll('.sc-unit-menu.show').forEach(el => el.classList.remove('show'));
          packHost.innerHTML = '';
          const p = prod();
          const round4 = v => Math.round(v * 10000) / 10000;
          if (p) {
            const rp = scannerRowProduct(it, p);
            const us = scannerRowUnits(it, p);
            const ui = scannerUnitIdxOf(it, p);
            packHost.append(h('div', { class: 'sc-pack-static' }, us.length > 1
              ? us.map((x, k) => k === us.length - 1 ? x.name : `${x.name} = ${x.perNext || 1} × ${us[k + 1].name}`).join(' ← ')
              : us[0].name));
            if (us.length > 1) {
              const select = h('select', { class: 'sc-pack-select', 'aria-label': 'وحدة العدد في الفاتورة' },
                us.map((x, k) => h('option', { value: k, selected: k === ui }, x.name)));
              select.addEventListener('change', () => {
                const oldUi = scannerUnitIdxOf(it, p), nextUi = Math.max(0, Math.min(us.length - 1, +select.value || 0));
                const oldFactor = unitFactor(rp, oldUi), nextFactor = unitFactor(rp, nextUi);
                if (oldFactor > 0 && nextFactor > 0) {
                  it.qty = round4((+it.qty || 0) * oldFactor / nextFactor);
                  it.price = (+it.price > 0)
                    ? round4((+it.price || 0) * nextFactor / oldFactor)
                    : Math.round(costPerUnit(rp, nextUi) * 100) / 100;
                  qtyEl.value = it.qty; priceEl.value = it.price;
                }
                it.unitIdx = nextUi;
                syncScannerRow(it); refreshSaleFields(); drawTotal(); drawHint();
                if (it.open) paintDetailPack();
              });
              packHost.append(select);
            }
            const edit = h('button', { type: 'button', class: 'sc-pack-edit', title: 'تعديل تعبئة الصنف' }, 'تعديل التعبئة');
            edit.addEventListener('click', () => {
              setOpen(true);
              requestAnimationFrame(() => detailPackHost.querySelector('[data-product-unit-factor]')?.focus());
            });
            packHost.append(edit);
            if (it.splitPack && +it.pieces > 1 && us.length === 1) {
              const cb = h('input', { type: 'checkbox', class: 'sc-split-check' }); cb.checked = it.split !== false;
              cb.addEventListener('change', () => { it.split = cb.checked; drawHint(); });
              packHost.append(h('label', { class: 'sc-split-inline' }, cb, `علبة ${it.pieces} قطعة`));
            }
            return;
          }
          const pk = scannerPk(it);
          const box = h('div', { class: 'sc-pack-builder', 'data-pack-mode': it.packMode || 'piece' });
          const names = [...new Set([...(state.settings.unitNames || []), 'قطعة', 'شريط', 'باكيت', 'علبة', 'كرتون', pk.uBig, pk.uMid, pk.uSmall].filter(Boolean))];
          const factor = h('div', { class: 'sc-field-note sc-pack-factor' });
          const drawFactor = () => { factor.textContent = baseF(scannerUnits(it)) > 1 ? `الوحدة الكبرى = ${baseF(scannerUnits(it))} قطعة` : 'وحدة واحدة'; };
          const changed = () => {
            it.packMode = pk.uMid ? 'packet' : (pk.uBig ? 'strip' : 'piece');
            box.dataset.packMode = it.packMode;
            syncScannerRow(it); refreshSaleFields(); drawFactor(); drawHint();
            if (it.open) paintDetailPack();
          };
          const unit = (key, value, label) => {
            const combo = scannerUnitCombo(value, label, name => { pk[key] = name; changed(); }, names);
            combo.querySelector('input').dataset.packUnit = key;
            return combo;
          };
          const count = (key, label) => {
            const input = h('input', { class: 'sc-pack-num', type: 'number', min: '1', step: '1', dir: 'ltr', value: pk[key] || 10, 'aria-label': label, 'data-pack-count': key });
            input.addEventListener('input', () => { pk[key] = Math.max(1, pkInt(input.value)); changed(); });
            return input;
          };
          const line = (...kids) => box.append(h('div', { class: 'sc-pack-line' }, ...kids));
          const word = text => h('span', { class: 'sc-pack-word' }, text);
          if (pk.uBig) {
            line(unit('uBig', pk.uBig, 'الوحدة الكبرى'), word('فيه'), count('nMid', 'عدد الوحدات الأصغر'));
            if (pk.uMid) line(unit('uMid', pk.uMid, 'الوحدة الوسطى'), word('فيه'), count('nSmall', 'عدد الوحدات الأصغر'));
            line(word('الصغرى'), unit('uSmall', pk.uSmall || 'قطعة', 'الوحدة الصغرى'));
          } else {
            line(h('span', { class: 'sc-pack-single' }, pk.uSmall || 'قطعة'));
          }
          box.append(factor);
          const actions = h('div', { class: 'sc-pack-actions' });
          const action = (key, label, title) => {
            const button = h('button', { type: 'button', class: 'sc-pack-action', 'data-pack-action': key, title }, label);
            button.addEventListener('click', () => {
              if (key === 'dropMid') {
                pk.nMid = Math.max(1, pkInt(pk.nMid)) * Math.max(1, pkInt(pk.nSmall));
                pk.uBig = 'باكيت'; pk.uSmall = 'شريط'; pk.uMid = ''; pk.nSmall = ''; it.packMode = 'strip';
                syncScannerRow(it);
              } else setScannerPackMode(it, key);
              paintPackInline(); refreshSaleFields(); drawHint();
              if (it.open) paintDetailPack();
            });
            return button;
          };
          if (!pk.uBig) actions.append(action('strip', '＋ إضافة تعبئة', 'إضافة شريط أو وحدة كبرى'));
          else if (!pk.uMid) actions.append(action('packet', '＋ مستوى ثالث', 'إضافة باكيت أو مستوى وسطي'), action('piece', 'حذف التعبئة', 'الرجوع إلى قطعة واحدة'));
          else actions.append(action('dropMid', 'حذف الوسطى', 'دمج عدد الوسطى في الكبرى'), action('piece', 'حذف التعبئة', 'الرجوع إلى قطعة واحدة'));
          box.append(actions);
          packHost.append(box);
          drawFactor();
        };

        const paintDetailBarcodes = () => {
          detailBarcodeHost.innerHTML = '';
          const p = prod();
          const list = h('div', { class: 'sc-barcode-list' });
          const error = h('div', { class: 'sc-field-note sc-barcode-error' });
          const drawList = () => {
            list.innerHTML = '';
            scannerBarcodeList(it).forEach((code, index) => {
              const remove = h('button', { type: 'button', class: 'sc-barcode-remove', title: 'حذف الباركود', 'aria-label': `حذف ${code}` }, '×');
              remove.addEventListener('click', () => {
                const next = scannerBarcodeList(it).filter((_, k) => k !== index);
                scannerSetBarcodeList(it, next);
                paintBarcode(); paintDetailBarcodes();
              });
              list.append(h('span', { class: 'sc-barcode-tag' },
                h('span', { class: 'sc-barcode-primary' }, index === 0 ? 'أساسي • ' : ''), code, remove));
            });
            if (!scannerBarcodeList(it).length) list.append(h('span', { class: 'sc-note' }, 'لا يوجد باركود بعد'));
          };
          const input = h('input', { class: 'sc-barcode-add', dir: 'ltr', autocomplete: 'off', placeholder: 'أضف باركوداً آخر' });
          const add = h('button', { type: 'button', class: 'sc-barcode-add-btn' }, 'إضافة');
          const addCode = () => {
            const code = input.value.trim();
            if (!code) return;
            const current = scannerBarcodeList(it);
            if (current.some(b => b.toLowerCase() === code.toLowerCase())) {
              error.textContent = 'هذا الباركود موجود في القائمة نفسها'; error.classList.add('bad'); return;
            }
            if (scannerBarcodeConflict(it, code, items)) {
              error.textContent = 'هذا الباركود مستخدم لصنف آخر أو في سطر آخر'; error.classList.add('bad'); return;
            }
            scannerSetBarcodeList(it, [...current, code]);
            input.value = ''; error.textContent = ''; error.classList.remove('bad');
            paintBarcode(); drawList();
          };
          add.addEventListener('click', addCode);
          input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addCode(); } });
          input.addEventListener('input', () => { error.textContent = ''; error.classList.remove('bad'); });
          detailBarcodeHost.append(h('div', { class: 'pk-t' }, 'باركودات الصنف'),
            h('div', { class: 'sc-note' }, p ? 'الأول أساسي، ويمكن إضافة عدة باركودات. تُحفظ التعديلات عند حفظ قائمة الشراء.' : 'الأول أساسي، ويمكن إضافة عدة باركودات للصنف الجديد.'),
            list, h('div', { class: 'sc-barcode-add-row' }, input, add), error);
          drawList();
        };

        const paintDetailPack = () => {
          document.querySelectorAll('.sc-unit-menu.show').forEach(el => el.classList.remove('show'));
          detailPackHost.innerHTML = '';
          const p = prod();
          if (p) {
            const clean = units => units.slice(0, 3).map((u, i, all) => ({
              name: String(u.name || '').trim() || (i === all.length - 1 ? 'قطعة' : 'وحدة'),
              perNext: i === all.length - 1 ? 1 : Math.max(1, pkInt(u.perNext))
            }));
            const current = clean(scannerRowUnits(it, p));
            const box = h('div', { class: 'sc-pack-builder sc-product-pack', 'data-pack-mode': current.length === 1 ? 'piece' : current.length === 2 ? 'strip' : 'packet' });
            const factorNote = h('div', { class: 'sc-field-note sc-pack-factor', 'data-product-pack-factor-note': '' });
            const names = [...new Set([...(state.settings.unitNames || []), 'قطعة', 'شريط', 'باكيت', 'علبة', 'كرتون', ...current.map(u => u.name)].filter(Boolean))];
            const drawFactor = () => {
              const n = baseF(scannerRowUnits(it, p));
              factorNote.textContent = n > 1 ? `الوحدة الكبرى = ${n} قطعة` : 'وحدة واحدة';
            };
            const commit = (nextRaw, preserveSelection = false) => {
              const oldUnits = clean(scannerRowUnits(it, p));
              const oldUi = scannerUnitIdxOf(it, p), oldName = oldUnits[oldUi]?.name;
              const next = clean(nextRaw);
              let nextUi = Math.min(oldUi, Math.max(0, next.length - 1));
              if (!preserveSelection) {
                const same = next.findIndex(u => u.name === oldName);
                if (same >= 0) nextUi = same;
              }
              const oldFactor = unitFactor({ units: oldUnits }, oldUi);
              const nextFactor = unitFactor({ units: next }, nextUi);
              if (!preserveSelection && oldName && next[nextUi]?.name !== oldName && oldFactor > 0 && nextFactor > 0) {
                it.qty = Math.round((+it.qty || 0) * oldFactor / nextFactor * 10000) / 10000;
                it.price = +it.price > 0
                  ? Math.round((+it.price || 0) * nextFactor / oldFactor * 10000) / 10000
                  : Math.round(costPerUnit(p, p.units.length - 1) * nextFactor * 100) / 100;
              }
              it.productPatch = { ...(it.productPatch || {}), units: next };
              it.unitIdx = nextUi;
              qtyEl.value = it.qty; priceEl.value = it.price;
              syncScannerRow(it); paintPackInline(); refreshSaleFields(); drawTotal(); drawHint(); drawFactor();
            };
            const line = (...kids) => box.append(h('div', { class: 'sc-pack-line' }, ...kids));
            const word = text => h('span', { class: 'sc-pack-word' }, text);
            current.slice(0, -1).forEach((u, index) => {
              const name = scannerUnitCombo(u.name, 'اسم الوحدة', value => {
                const next = clean(scannerRowUnits(it, p)); next[index].name = value;
                commit(next, true);
              }, names);
              name.querySelector('input').dataset.productUnitName = index;
              const count = h('input', { class: 'sc-pack-num', type: 'number', min: '1', step: '1', dir: 'ltr', value: u.perNext, 'aria-label': 'عدد الوحدات الأصغر', 'data-product-unit-factor': index });
              count.addEventListener('input', () => {
                const next = clean(scannerRowUnits(it, p)); next[index].perNext = Math.max(1, pkInt(count.value));
                commit(next, true);
              });
              line(name, word('فيه'), count);
            });
            line(word('الصغرى'), h('span', { class: 'sc-pack-single' }, current[current.length - 1].name));
            box.append(factorNote);
            const actions = h('div', { class: 'sc-pack-actions' });
            const action = (key, label, title) => {
              const button = h('button', { type: 'button', class: 'sc-pack-action', 'data-product-pack-action': key, title }, label);
              button.addEventListener('click', () => {
                const now = clean(scannerRowUnits(it, p)), small = now[now.length - 1];
                if (key === 'add') commit([{ name: 'باكيت', perNext: 10 }, small]);
                else if (key === 'addMid') commit([{ name: 'كرتون', perNext: 10 }, { name: 'باكيت', perNext: 10 }, small]);
                else if (key === 'dropMid') commit([{ ...now[0], perNext: now[0].perNext * now[1].perNext }, small]);
                else if (key === 'piece') commit([small]);
                paintDetailPack();
              });
              return button;
            };
            if (current.length === 1) actions.append(action('add', '＋ إضافة تعبئة', 'إضافة شريط أو وحدة كبرى'));
            else if (current.length === 2) actions.append(action('addMid', '＋ مستوى ثالث', 'إضافة باكيت أو مستوى وسطي'), action('piece', 'حذف التعبئة', 'الرجوع إلى قطعة واحدة'));
            else actions.append(action('dropMid', 'حذف الوسطى', 'دمج عدد الوسطى في الكبرى'), action('piece', 'حذف التعبئة', 'الرجوع إلى قطعة واحدة'));
            box.append(actions);
            detailPackHost.append(h('div', { class: 'pk-t' }, 'تعديل تعبئة المخزن'),
              h('div', { class: 'sc-note' }, 'التعديل مؤقت ويُحفظ عند حفظ قائمة الشراء. الوحدة الصغرى ثابتة لأن رصيد المخزن محسوب بها.'),
              box, h('div', { class: 'sc-note' }, `المخزون ${fmt(p.stockBase || 0)} • إكسباير ${p.expiry || '—'} • سعر الوحدة المختارة محسوب من الفاتورة`));
            drawFactor();
          } else {
            detailPackHost.append(h('div', { class: 'sc-note' }, `التعبئة الجديدة: ${scannerUnits(it).map(x => x.name).join(' ← ')} • سعر الشراء للوحدة الكبرى وسعر البيع للوحدة الصغرى.`));
          }
        };

        const refreshRow = () => {
          syncScannerRow(it);
          paintBarcode(); paintPackInline(); paintSale(); paintMatch();
          if (it.open) { paintDetailBarcodes(); paintDetailPack(); }
        };

        const mk = (key, attrs, val) => { const e = inp(key, attrs); if (val != null) e.value = val; return e; };
        const dGrid = h('div', { class: 'sc-det-in' },
          f('الاسم العلمي', mk('sci', { dir: 'ltr', placeholder: 'Amoxicillin' }, it.sci || '')),
          f('الجرعة', h('div', { class: 'sc-dose' },
            mk('doseV', { dir: 'ltr', inputmode: 'decimal', placeholder: '850' }, it.doseV || ''),
            h('select', { 'data-f': 'doseU', dir: 'ltr', html: opts }))),
          f('الشكل', mk('form', { dir: 'ltr', placeholder: 'Tab' }, it.form || '')),
          f('الإكسباير', mk('expiry', { dir: 'ltr', placeholder: 'YYYY-MM' }, normExpiry(it.expiry) || it.expiry || '')),
          f('الشركة', mk('company', {}, it.company || '')),
          f('بونص (عدد مجاني)', mk('bonusQty', { type: 'number', min: '0', step: '1', dir: 'ltr' }, +it.bonusQty || 0)),
          flagsBox, detailBarcodeHost, detailPackHost);
        det.children[0].append(dGrid);

        /* السهم: يفتح التفاصيل ويغلقها، والحالة محفوظة في السطر فلا تُفقد عند إعادة الرسم */
        const setOpen = on => { it.open = on; arrow.classList.toggle('on', on); det.classList.toggle('on', on); if (on) { paintDetailBarcodes(); paintDetailPack(); } };
        arrow.onclick = () => setOpen(!it.open);
        if (it.open) setOpen(true);

        const onIn = e2 => {
          const el = e2.target, fkey = el.dataset.f;
          if (!fkey) return;
          if (fkey === 'qty' || fkey === 'price' || fkey === 'bonusQty') it[fkey] = Math.max(0, +el.value || 0);
          else it[fkey] = el.value;
          if (fkey === 'doseV') it.doseV = String(el.value).replace(/[^\d.]/g, '');
          if (fkey === 'doseU') it.doseU = String(el.value).trim();
          if (fkey === 'doseV' || fkey === 'doseU') it.dose = String(it.doseV || '') + String(it.doseU || '');
          drawTotal();
          if (fkey === 'price') { syncScannerRow(it); refreshSaleFields(); drawHint(); }
          drawSum();
          /* إعادة مطابقة حيّة عند كل تغيير في الاسم/الشركة/الجرعة/الشكل — إلا بقرار المستخدم */
          if ((fkey === 'name' || fkey === 'company' || fkey === 'doseV' || fkey === 'doseU' || fkey === 'form') && !it.forceNew && !it.manual) {
            it.audited = false; it.audit = null;
            it.company = resolveCompany(it.company);
            autoLink(it); refreshRow();
          }
        };
        tr.addEventListener('input', onIn);
        det.addEventListener('input', onIn);

        tr.querySelector('.icon-btn').onclick = () => { items.splice(i, 1); drawTable(imgUrl); };
        tbody.append(tr, det);
        drawSum(); paintBarcode(); paintPackInline(); paintSale(); paintMatch();
      });
      tbl.append(tbody);
      const tableWrap = h('div', { class: 'sc-table-wrap' }, tbl);

      const foot = document.createElement('div');
      foot.style.cssText = 'display:flex;gap:10px;align-items:center;flex-wrap:wrap';
      const previewBox = document.createElement('div');
      previewBox.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap';
      previews.forEach((url, i) => {
        const box = h('div', { style: { textAlign: 'center' } },
          h('img', { class: 'scan-preview', src: url, style: { maxHeight: '120px', maxWidth: '210px' } }),
          h('div', { style: { fontSize: '11px', fontWeight: 800, color: 'var(--muted)' } }, previews.length > 1 ? `صفحة ${i + 1}` : 'صورة القائمة'));
        previewBox.append(box);
      });
      const importBtn = document.createElement('button');
      importBtn.className = 'btn g big';
      importBtn.innerHTML = 'استيراد إلى قائمة الشراء';
      importBtn.onclick = async () => {
        const tabId = rootEl.closest('.tab-pane')?.dataset.tab;
        const tab = (typeof tabs !== 'undefined' ? tabs : []).find(t => t.id === tabId);
        await ActionHistory.perform('استيراد فاتورة إلى الشراء', tab, async () => {
        /* ★ الاستيراد كله في حماية: كان أي خطأ في منتصفه يترك الزر «جارٍ التجهيز…» إلى الأبد
           ويُبقي نصف المواد منشأة بلا قائمة — الآن يرجع الزر ويُقال أين توقّف */
        const back = importBtn.innerHTML;
        importBtn.disabled = true; importBtn.innerHTML = 'جارٍ التجهيز…';
        try {
          for (const it of items) {
            const codes = scannerBarcodeList(it);
            if (prodForRow(it) && !codes.length) throw new Error('الصنف المطابق يحتاج باركوداً واحداً على الأقل');
            const bad = codes.find(code => scannerBarcodeConflict(it, code, items));
            if (bad) throw new Error(`الباركود «${bad}» مستخدم لصنف آخر أو مكرر في القائمة`);
            it.barcode = codes[0] || '';
          }
          for (const it of items) {
            /* ★ تعديل الصنف الموجود يبقى مؤقتاً حتى يُحفظ سجل الشراء */
            let p = (!it.forceNew && it.productId) ? findProd(it.productId) : null;
            /* ★ بلا إعادة مطابقة ضبابية عند الاستيراد: سطر جديد لا يُعتبر نفس صنفٍ أنشأته
               هذه القائمة إلا بتطابق الاسم المكتوب 100% — وإلا «كولد فلو» يضيع داخل «اخضر» */
            if (!p && !it.forceNew && !it.manual) {
              const twin = items.find(o => o !== it && o.productId && sameLine(o, it));
              p = twin ? findProd(twin.productId) : null;
            }
            if (!p) { p = await createProduct(it); if (!p || !p.id) throw new Error(`تعذّر إنشاء «${it.name || 'السطر'}»`); }
            it.productId = p.id;
          }
          const lots = lotsOf(items);
          const chosen = await askBonus(lots);
          /* ★ وحدة الشراء عند الاستيراد: الصنف الموجود بالوحدة المختارة في تفاصيله، وجهاز السوائل
             بالقطعة (سعر العلبة ÷ العدد المطبوع عليها) — فلا تُضرب التكلفة في عدد القطع والمجموع لا يتغيّر */
          const rows = items.map(it => {
            const p = findProd(it.productId);
            if (!p) return it;
            const ui = scannerUnitIdxOf(it, p);
            const pcs = (it.splitPack && it.split !== false && +it.pieces > 1 && scannerRowUnits(it, p).length === 1) ? +it.pieces : 0;
            const saleOverride = it.saleTouched ? Math.max(0, +it.saleBase || 0) : null;
            if (!pcs) return Object.assign({}, it, { unitIdx: ui, saleOverride, scanEvidence: scanEvidenceOf(it) });
            return Object.assign({}, it, { unitIdx: scannerRowUnits(it, p).length - 1, saleOverride, scanEvidence: scanEvidenceOf(it),
              price: Math.round((+it.price || 0) / pcs * 100) / 100, qty: (+it.qty || 0) * pcs });
          });
          await onImport(rows, { image: lastImage, images: lastImages.slice(), supplier, listNum, invoiceTs, invoiceTimeKnown, bonusLots: chosen,
            previousDebt, currentDebt, previousDebtRaw, currentDebtRaw, debtEvidence,
            debtEvidenceRef: debtEvidenceRef ? JSON.parse(JSON.stringify(debtEvidenceRef)) : null, debtManual });
          await Promise.all(items.filter(it => +it.qty > 0 && it.productId).map(async it => {
            const p = findProd(it.productId);
            if (!p) return;
            try { await rememberAlias(it, p, it.manual ? 'manual' : 'import', false); } catch (_) {}
          }));
        } catch (e) {
          toast('توقّف الاستيراد: ' + String((e && e.message) || 'خطأ').slice(0, 140), 'r');
        } finally {
          importBtn.disabled = false; importBtn.innerHTML = back;
        }
        });
      };
      const newBtn = document.createElement('button');
      newBtn.className = 'btn n';
      newBtn.textContent = 'فاتورة أخرى';
      newBtn.onclick = () => { items = []; supplier = ''; listNum = ''; rawReads = []; lastImage = ''; lastImages = [];
        resetDebt();
        stage.innerHTML = ''; fileInp.value = ''; };
      const paper = document.createElement('span');
      paper.className = 'sc-paper';
      paper.textContent = lastImages.length > 1
        ? 'صورتا هذه القائمة تُلزمان نسخة القائمة الورقية — تُحفظان مع القائمة وترتفعان للسحابة'
        : lastImage ? 'صورة هذه القائمة تُلزم نسخة القائمة الورقية — تُحفظ مع القائمة وتُرفع للسحابة' : '';
      const sp = document.createElement('span');
      foot.append(importBtn, newBtn, sp, paper, previewBox);
      sp.style.flex = 1;

      wrap.append(head, headRow, tableWrap, foot);
      stage.append(wrap);
    }

    /* ★ منتقي «موجود بالمخزن»: يبدأ بمرشّحات الماسح نفسها (تجاري + علمي + جرعة + شكل + شركة + سعر)
       ثم بحث حيّ بمحرك التطبيق، وكل بطاقة تعرض بيانات الصنف كاملة لاختيار بنقرة واحدة */
    function openPickProduct(it, onDone) {
      const inp = h('input', { placeholder: 'ابحث عن الصنف الموجود فعلاً…', value: it.name || '',
        style: { width: '100%', border: '1.5px solid var(--line)', borderRadius: '12px', padding: '11px 14px', fontWeight: 800, outline: 'none' } });
      const list = h('div', { style: { marginTop: '12px', maxHeight: '340px', overflowY: 'auto' } });
      const chip = (lab, v) => (v === null || v === undefined) ? '' : `<i class="sc-chip ${v ? 'ok' : 'no'}">${v ? '✓' : '✕'}${lab}</i>`;
      const card = (p, mk, sc) => h('div', { class: 'inv-mini', onclick: () => {
          it.productId = p.id; it.forceNew = false; it.manual = true; it.conf = 'hi';
          it.productPatch = null; it.extraBarcodes = []; it.saleTouched = false; it.unitIdx = null;
          m.close(); onDone();
          toast(`رُبط بـ «${p.brandName}»`);
        } },
        h('div', { class: 'im-top' }, h('span', {}, p.brandName), h('b', {}, fmt(salePerUnit(p, p.units.length - 1)))),
        h('div', { class: 'im-sub' }, h('span', {}, `${p.company || '—'} • ${p.dose || '—'} • ${p.form || '—'} • إكسباير ${p.expiry || '—'}`),
          h('span', {}, `المخزون: ${fmt(p.stockBase || 0)} • شراء ${fmt(+p.purchasePriceTop || 0)}`)),
        h('div', { style: { marginTop: '4px' }, html: `<span class="sc-chips">${mk ? chip('الجرعة', mk.dose) + chip('الشكل', mk.form) + chip('الشركة', mk.company) + chip('العلمي', mk.sci) : ''}${sc ? `<i class="sc-chip ok">قوته ${sc}</i>` : ''}</span>` }));
      const draw = live => {
        list.innerHTML = '';
        const rows = live
          ? searchProducts(inp.value).map(p => ({ p, marks: null, score: 0 }))
          : matchList(it.name, it.company, lineDose(it), it.form, it.sci, it.price);
        if (!rows.length) { list.append(h('div', { class: 'empty-note' }, 'لا نتائج — اكتب جزءاً من الاسم أو من الاسم العلمي')); return; }
        rows.forEach(o => list.append(card(o.p, o.marks, live ? 0 : o.score)));
      };
      bindProductSearch(inp, () => draw(true));
      const m = openModal({ title: `اختيار الصنف الموجود — «${it.name || ''}${it.dose ? ' ' + it.dose : ''}»`, icon: 'search', body: h('div', {},
        h('div', { class: 'f-hint', style: { marginBottom: '8px' } }, 'المرشّحات مرتّبة بالتحليل الكامل للمخزن: الاسم التجاري ثم العلمي فالجرعة والشكل والشركة وسعر المذخر — اختر الأنسب بلمسة واحدة'),
        inp, list) });
      draw(false);
      inp.focus();
    }
  }

  /* ═══ خانة «مفاتيح الماسح» (الإعدادات ← مفاتيح الماسح) ═══
     جمناي (القارئ والكاتب الأساسي) والقارئ الثاني (Grok/Groq/Pixtral/OpenRouter) في شاشة واحدة:
     المفاتيح، التدقيق المزدوج، ترتيب القارئَين، نماذج مجانية/مفتوحة فقط، وتجربة حيّة بضغطة.
     ★ المخزن واحد مع مركز الذكاء الاصطناعي: لا نسخة ثانية من المفاتيح تتصارع عليها، فالثانية هي
       ما كان يميت الماسح (كل مخزن يعيد كتابة meta/aikeys بنسخته). */
  let skCss = false;
  function skCssOn() {
    if (skCss) return; skCss = true;
    const st = document.createElement('style'); st.id = 'sk-css';
    st.textContent = `
.sk-wrap{display:flex;flex-direction:column;gap:14px;max-width:960px}
.sk-card{border:1px solid var(--line);border-radius:16px;padding:14px 16px;display:flex;flex-direction:column;gap:10px}
.sk-h{font-weight:900;font-size:15px}
.sk-sub{font-weight:700;font-size:12.5px;color:var(--muted);line-height:2}
.sk-ta,.sk-in{width:100%;border:1.5px solid var(--line);border-radius:12px;padding:10px 13px;font-weight:700;outline:none;font-family:inherit;background:transparent;color:inherit}
.sk-ta{direction:ltr;resize:vertical}
.sk-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;border:1px solid var(--line);border-radius:13px;padding:8px 11px}
.sk-name{font-weight:900}
.sk-mask{direction:ltr;font-family:monospace;color:var(--muted);font-weight:800}
.sk-chip{display:inline-block;padding:1px 9px;border-radius:999px;font-size:11.5px;font-weight:900}
.sk-chip.ok{background:#d9f7e6;color:#047857}.sk-chip.warn{background:#fff0c9;color:#a16207}
.sk-chip.bad{background:#ffdcdc;color:#b91c1c}.sk-chip.na{background:#e6ecec;color:#52615f}
.sk-sp{flex:1}
.sk-list{display:flex;flex-direction:column;gap:8px}
.sk-btns{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.sk-mini{border:1.5px solid var(--line);background:transparent;color:inherit;font:inherit;font-weight:800;font-size:12px;border-radius:10px;padding:5px 10px;cursor:pointer}
.sk-mini:hover{border-color:#14b8a6}
.sk-sel{border:1.5px solid var(--line);border-radius:11px;padding:8px 10px;font:inherit;font-weight:800;background:transparent;color:inherit;direction:ltr}
.sk-chk{display:flex;align-items:center;gap:9px;font-weight:800;cursor:pointer;line-height:1.9}
`;
    document.head.append(st);
  }
  const SEC_PIDS = ['groq', 'xai', 'openai', 'mistral', 'openrouter'];
  const skTime = t => { try { return typeof fmtTime === 'function' ? fmtTime(t) : new Date(t).toLocaleTimeString('ar-IQ'); } catch (_) { return ''; } };
  async function modelNames(pid, apiKey) {
    if (!apiKey) return [];
    try {
      if (pid === 'gemini') return (await geminiChoices(apiKey)) || [];
      if (pid === 'xai') return (await grokChoices(apiKey)) || [];
      return (await chatModels(pid, apiKey)) || [];
    } catch (_) { return []; }
  }
  /* صورة صغيرة حيّة للتجربة: يولدها الكانفس — فلا ملف مرفق ولا صورة وهمية ترفضها جوجل */
  function testPic() {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, 64, 64);
    x.fillStyle = '#000'; x.font = 'bold 22px sans-serif'; x.fillText('OK', 10, 40);
    const url = c.toDataURL('image/png');
    return { dataUrl: url, base64: String(url).split(',')[1] || '', mime: 'image/png' };
  }
  function renderKeysPanel(box) {
    skCssOn();
    const wrap = h('div', { class: 'sk-wrap' }, h('div', { class: 'sk-sub' }, 'جارٍ قراءة المفاتيح والنماذج…'));
    box.append(wrap);
    buildKeysPanel(wrap).catch(e => {
      wrap.innerHTML = '';
      wrap.append(h('div', { class: 'sk-sub' }, 'تعذّر تجهيز الخانة: ' + String((e && e.message) || e)));
    });
  }
  async function buildKeysPanel(wrap) {
    wrap.innerHTML = '';
    await loadCfg();
    if (typeof AIHub === 'undefined' || !AIHub.overview) {
      wrap.append(h('div', { class: 'sk-sub' }, 'مركز الذكاء الاصطناعي غير متاح — ملف app.js لم يكتمل تحميله.')); return;
    }
    try { await AIHub.load(); } catch (_) {}

    const status = h('div', { class: 'sk-sub' });
    const gemList = h('div', { class: 'sk-list' });
    const secList = h('div', { class: 'sk-list' });
    const gemSel = h('select', { class: 'sk-sel' });
    const provSel = h('select', { class: 'sk-sel' },
      h('option', { value: '' }, 'تلقائي — كل المفاتيح الأخرى'),
      ...SEC_PIDS.map(p => h('option', { value: p }, PROV_LAB[p] || p)));
    const secSel = h('select', { class: 'sk-sel' });
    const secNote = h('div', { class: 'sk-sub' });
    const dual = h('input', { type: 'checkbox' }), veri = h('input', { type: 'checkbox' });
    const testOut = h('div', { class: 'sk-sub' });
    dual.checked = cfg.dual !== false; veri.checked = cfg.verify !== false;
    provSel.value = String(cfg.secProv || '');

    const opt = (v, t, sel) => { const o = h('option', { value: v }, t); if (v === sel) o.selected = true; return o; };
    const fillSel = (sel, names, pid, want, autoLabel) => {
      sel.innerHTML = '';
      const free = names.filter(n => isFreeModel(pid, n));
      sel.append(opt('', autoLabel, want));
      free.forEach(n => sel.append(opt(n, n, want)));
      if (want && !free.includes(want)) sel.append(opt(want, want + '  (محفوظ)', want));
      return free.length;
    };
    const fillGemini = (sel, names, want) => {
      sel.innerHTML = '';
      const chosen = names.includes(want) ? want : '';
      sel.append(opt('', 'تلقائي — الأسرع المتاح أولاً', chosen));
      names.forEach(n => sel.append(opt(n, n, chosen)));
      if (want && !names.includes(want) && GEM_IMG(want)) sel.append(opt(want, want + '  (محفوظ — غير موجود الآن)', chosen));
    };
    /* مجموعة مفاتيح مزوّد داخل قائمة القارئ الثاني */
    const keyRows = (pid, host) => {
      const now = Date.now();
      AIHub.overview(pid).forEach(k => {
        const st = k.disabled ? h('i', { class: 'sk-chip na' }, 'معطّل')
          : k.bad ? h('i', { class: 'sk-chip bad' }, 'مرفوض: ' + k.bad)
          : k.noCredits ? h('i', { class: 'sk-chip bad' }, 'بلا رصيد لدى المزوّد')
          : k.until > now ? h('i', { class: 'sk-chip warn' }, 'مستهلك حتى ' + skTime(k.until))
          : h('i', { class: 'sk-chip ok' }, 'جاهز');
        host.append(h('div', { class: 'sk-row' },
          h('span', { class: 'sk-name' }, k.label), h('span', { class: 'sk-mask' }, '••••' + k.tail), st,
          h('i', { class: 'sk-chip na' }, `${k.used || 0} قراءة`), h('span', { class: 'sk-sp' }),
          h('button', { class: 'sk-mini', onclick: () => { AIHub.toggle(k.id); refresh(); } }, k.disabled ? 'تفعيل' : 'تعطيل'),
          h('button', { class: 'sk-mini', onclick: () => { AIHub.resetState(k.id); refresh(); } }, 'تصفير الحالة'),
          h('button', { class: 'sk-mini', onclick: async () => {
            if (typeof confirmBox === 'function' && !(await confirmBox(`حذف مفتاح «${k.label}» نهائيًا؟ يُحذف من كل الأجهزة ولا يرجع من السحابة.`))) return;
            await AIHub.remove(k.id); refresh();
          } }, 'حذف')));
      });
    };
    const drawKeys = pid => {
      const host = pid === 'gemini' ? gemList : secList;
      host.innerHTML = '';
      const pids = pid === 'gemini' ? ['gemini'] : SEC_PIDS;
      const rows = pids.reduce((a, p) => a + AIHub.overview(p).length, 0);
      if (!rows) {
        host.append(h('div', { class: 'sk-sub' }, pid === 'gemini'
          ? 'لا مفتاح Gemini — الماسح لا يقرأ بدونه.'
          : 'لا مفتاح ثانٍ بعد — اختياري، لكنه أساس التدقيق المزدوج.'));
        return;
      }
      pids.forEach(p => {
        const some = AIHub.overview(p);
        if (!some.length) return;
        if (pids.length > 1) host.append(h('div', { class: 'sk-sub' }, PROV_LAB[p] || p));
        keyRows(p, host);
      });
    };
    const refresh = () => {
      drawKeys('gemini'); drawKeys('xai');
      const ready = pid => (AIHub.keys(pid) || []).length;
      status.textContent = `جاهز الآن: ${ready('gemini')} مفتاح Gemini • ${SEC_PIDS.reduce((a, p) => a + ready(p), 0)} مفتاح للقارئ الثاني. `
        + 'المفتاح الذي استُهلك يعود تلقائياً حين تنتهي حدّه، والموسوم «مرفوض» لا يُحجب بل يتأخّر في الطابور.';
      models();
    };
    /* القوائم الحيّة: نموذج جمناي ونموذج القارئ الثاني من مفاتيح هذا الحاسوب فعلاً */
    async function models() {
      const gk = (await entries('gemini'))[0];
      const gn = await modelNames('gemini', gk && gk.key);
      fillGemini(gemSel, gn, String(cfg.geminiModel || '').trim());
      const pid = String(cfg.secProv || '').trim() || SEC_PIDS.find(p => ready(p)) || 'xai';
      const sk = (await entries(pid))[0];
      const sn = await modelNames(pid, sk && sk.key);
      const hasFree = fillSel(secSel, sn, pid, String(cfg.grokModel || '').trim(), 'تلقائي — المجاني/المفتوح أولاً');
      secNote.textContent = !sk ? `لا مفتاح ${PROV_LAB[pid]} — اختر مزوّداً آخر أو أضف مفتاحاً.`
        : hasFree ? `قارئ ثانٍ: ${PROV_LAB[pid]} — ${sn.filter(n => isFreeModel(pid, n)).length} نموذج مجاني/مفتوح تحت مفتاحك.`
        : `قارئ ثانٍ: ${PROV_LAB[pid]} — لا نموذج مجاني تحت هذا المفتاح؛ سيُستعمل أرخص نموذج صور متاح، والاختيار التلقائي يقدّم المجاني أينما وُجد.`;
    }
    const ready = pid => (AIHub.keys(pid) || []).length;

    const addCard = (pid, title, hint) => {
      const ta = h('textarea', { class: 'sk-ta', rows: 2, dir: 'ltr', placeholder: 'AIza… / gsk_… — الصق مفتاحاً أو عدة مفاتيح، كل مفتاح في سطر' });
      const lb = h('input', { class: 'sk-in', placeholder: 'اسم اختياري للمفتاح (يُستعمل عند إضافة مفتاح واحد)' });
      const btn = h('button', { class: 'btn g', onclick: async () => {
        const t = String(ta.value || '').trim();
        if (!t) return toast('الصق المفتاح أولاً', 'r');
        btn.disabled = true;
        try {
          const r = await AIHub.addMany(t, pid, String(lb.value || '').trim());
          if (!r.added) return toast(r.dup ? 'هذه المفاتيح مضافة مسبقاً' : r.unknown ? 'مزوّد غير معروف — تأكد أنك تلصق مفتاح ' + title : 'لم يُقبل أي مفتاح — تحقق من طوله', 'r');
          ta.value = ''; lb.value = '';
          toast(`أُضيف ${r.added} مفتاح` + (r.dup ? ` — ${r.dup} مكرر` : '') + (r.bad ? ` — ${r.bad} غير صالح` : ''), r.added ? 'g' : 'r');
          refresh();
        } finally { btn.disabled = false; }
      } }, h('span', { html: icon('plus') }), 'إضافة وحفظ');
      return h('div', { class: 'sk-card' }, h('div', { class: 'sk-h' }, title), h('div', { class: 'sk-sub' }, hint), ta, lb, h('div', { class: 'sk-btns' }, btn), pid === 'gemini' ? gemList : secList);
    };

    gemSel.addEventListener('change', () => saveCfg({ geminiModel: gemSel.value }).then(models));
    provSel.addEventListener('change', () => saveCfg({ secProv: provSel.value }).then(models));
    secSel.addEventListener('change', () => saveCfg({ grokModel: secSel.value }).then(models));

    const testBtn = h('button', { class: 'btn b', onclick: async () => {
      testBtn.disabled = true; testOut.textContent = 'جارٍ التجربة الحيّة على القارئَين…';
      const pic = testPic(), prompt = 'اكتب كلمة واحدة فقط: ok';
      const out = [];
      try {
        const ks = await entries('gemini');
        if (!ks.length) throw new Error('لا مفتاح Gemini');
        const t0 = Date.now();
        const txt = await geminiAttempt(pic.base64, pic.mime, ks[0].key, prompt, null, 40000, ks[0]);
        out.push(`جمناي ✓ (${Math.round((Date.now() - t0) / 100) / 10}) ثانية — «${String(txt).trim().slice(0, 24)}»`);
      } catch (e) { out.push('جمناي ✕ ' + String((e && e.message) || e).slice(0, 120)); }
      if (cfg.dual !== false) {
        try {
          const sec = await secEntries();
          if (!sec.length) throw new Error('لا مفتاح ثانٍ');
          const t0 = Date.now();
          const txt = await otherAttempt(sec[0], pic, prompt, null, 30000);
          out.push(`${sec[0].label} ✓ (${Math.round((Date.now() - t0) / 100) / 10}) ثانية — «${String(txt).trim().slice(0, 24)}»`);
        } catch (e) { out.push('القارئ الثاني ✕ ' + String((e && e.message) || e).slice(0, 120)); }
      } else out.push('التدقيق المزدوج مطفأ — فعّله لتجربة القارئ الثاني.');
      testOut.textContent = out.join('  ║  ');
      testBtn.disabled = false;
      drawKeys('gemini'); drawKeys('xai');
    } }, h('span', { html: icon('refresh') }), 'تجربة حيّة الآن');

    const saveBtn = h('button', { class: 'btn g', onclick: () => saveCfg({ dual: dual.checked, verify: veri.checked })
      .then(() => toast('حُفظت إعدادات الماسح', 'g')).catch(() => toast('تعذّر الحفظ', 'r')) }, h('span', { html: icon('check') }), 'حفظ الإعدادات');

    wrap.append(
      h('div', { class: 'sk-card' }, h('div', { class: 'sk-h' }, 'حالة المفاتيح'), status),
      addCard('gemini', 'مفاتيح Gemini — القارئ والكاتب الأساسي', 'الماسح يمرّ على كل المفاتيح حتى ينجح واحد؛ والمفتاح الذي يقرأ فعلاً يُمسح عنه وسم الرفض تلقائياً. المفاتيح مشتركة مع مركز الذكاء الاصطناعي ومزامَنة لكل الأجهزة وتبقى محفوظة محلياً.'),
      addCard('', 'مفاتيح القارئ الثاني (Grok أو Groq أو Pixtral أو OpenRouter)', 'يتعرّف الماسح على نوع المفتاح تلقائياً ويحفظه عند مزوّده الصحيح. القارئ الثاني يقرأ نفس الصورة في نفس اللحظة، والخلاف بين القارئَين يُحسم بالأغلبية لا بالتخمين. أي مزوّد من مفاتيحك يقرأ الصور يصلح له، والمفتاح المعطّل أو المكتموم يُتخطّى وحده.'),
      h('div', { class: 'sk-card' },
        h('div', { class: 'sk-h' }, 'النماذج — المجانية والمفتوحة فقط'),
        h('div', { class: 'sk-grid' },
          h('label', { class: 'sk-sub' }, 'نموذج Gemini', h('div', {}, gemSel)),
          h('label', { class: 'sk-sub' }, 'مزوّد القارئ الثاني', h('div', {}, provSel)),
          h('label', { class: 'sk-sub' }, 'نموذج القارئ الثاني', h('div', {}, secSel))),
        secNote,
        h('div', { class: 'sk-sub' }, '«تلقائي» يقدّم النماذج المجانية/مفتوحة الوزن على المدفوعة، ويرتّبها بالأذكى فالأسرع، ويتخطّى ما تثبّت عدم قراءته للصور على مفتاحك.')),
      h('div', { class: 'sk-card' },
        h('div', { class: 'sk-h' }, 'التدقيق'),
        h('label', { class: 'sk-chk' }, dual, 'قارئان معاً في نفس اللحظة (جمناي + مزوّد ثانٍ) — بلا هذا يعتمد الماسح على رأي واحد'),
        h('label', { class: 'sk-chk' }, veri, 'جولة تدقيق ثانية على الأسطر المريبة فقط (خلاف بين القارئَين أو تشابه في المخزن)'),
        h('div', { class: 'sk-btns' }, saveBtn, testBtn, h('button', { class: 'btn b', onclick: () => openTab('scanner') }, 'فتح الماسح')),
        testOut));
    refresh();
  }

  async function restoreMeta(rows) {
    if (!rows || typeof rows !== 'object') return;
    const saved = {};
    const has = key => Object.prototype.hasOwnProperty.call(rows, key);
    if (has('scanAliases')) saved.scanAliases = rows.scanAliases;
    if (aliasCloudLoad) await aliasCloudLoad.catch(() => {});
    await aliasChain.catch(() => {});
    const previous = aliases.slice();
    if (has('scanCfg')) {
      const defaults = { geminiModel: '', grokKey: '', grokModel: '', secProv: '', dual: true, verify: true };
      Object.assign(cfg, defaults);
      if (rows.scanCfg) Object.keys(cfg).forEach(k => { if (rows.scanCfg[k] !== undefined && rows.scanCfg[k] !== null) cfg[k] = rows.scanCfg[k]; });
      cfgLoaded = true;
      clearMutes();
    }
    if (has('scanAliases')) {
      const row = saved.scanAliases;
      aliases = row && Array.isArray(row.entries) ? row.entries.map(cleanAlias).filter(Boolean).sort(aliasSort).slice(0, 2000) : [];
      aliasLocalLoad = Promise.resolve(aliases);
      aliasCloudDone = true;
      if (typeof Sync !== 'undefined' && Sync && typeof Sync.pushScanAlias === 'function') {
        const now = Date.now(), jobs = [];
        aliases.forEach(e => jobs.push(Sync.pushScanAlias({ ...e, deletedAt: 0 })));
        previous.forEach(e => {
          if (aliases.some(n => n.key === e.key)) return;
          jobs.push(Sync.pushScanAlias({ ...e, productId: '', updatedAt: now, deletedAt: now, uses: 0 }));
        });
        await Promise.all(jobs);
      }
    }
  }

  async function readMemory() {
    const rec = await DB.get('meta', 'scanReads');
    return rec && Array.isArray(rec.reads) ? rec.reads : [];
  }

    return { mount, usableModels: async k => orderModels(await listModels(k)), normExpiry, resolveCompany, prepImage, autoLink, gemRun, otherRun,
      cfg: () => cfg, loadCfg, loadAliases, ensureAliasesLoaded, mergeAliases, rememberAlias, aliasKey, aliasNewer, saveCfg, listModels, listGrokModels, geminiChoices, grokChoices, chatModels, entries, secEntries, renderKeysPanel,
      capture: () => mounted && mounted.capture(), restore: saved => mounted && mounted.restore(saved), restoreMeta, readMemory };
})();
