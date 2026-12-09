/* Live guidance only. Never call application renderers, actions, or persistence APIs. */
(() => {
  'use strict';
  let current = null;
  const ROUTES = { inventory: 'المخزن', pos: 'نقطة البيع', purchase: 'قائمة شراء', returnpurch: 'إرجاع شراء', returnsale: 'إرجاع بيع', sales: 'تقرير المبيعات', stocktake: 'الجرد', waste: 'التلف والإكسباير', product: 'محرر الصنف', suppliers: 'حسابات مجهزين', debts: 'الديون', statement: 'كشف حساب', mreport: 'تقرير مواد' };
  const CATALOG = [
    ['inventory', 'البحث في المخزن', 'ابحث في مخزنك واقرأ الرصيد والأسعار.'],
    ['product', 'إضافة صنف', 'أدخل بيانات صنف واحفظه بنفسك.'],
    ['pos', 'تنفيذ بيع', 'أضف أصنافك ثم اختر الزبون وطريقة البيع.'],
    ['purchase', 'قائمة شراء', 'اختر المذخر والأصناف ثم نفّذ التسديد.'],
    ['returnpurch', 'إرجاع شراء', 'راجع الأصناف والمذخر ثم سجّل المرتجع.'],
    ['returnsale', 'إرجاع بيع', 'اختر الفاتورة والزبون ثم أكّد الإرجاع.'],
    ['barcode', 'طباعة باركود', 'افتح باركود صنف وراجع الملصق والطابعة.'],
    ['reports', 'تقرير المبيعات', 'طبّق الفلاتر واقرأ تقريرك.'],
    ['stocktake', 'الجرد', 'اكتب العدد الفعلي وراجع الفرق ثم احفظ.'],
    ['waste', 'تسجيل التلف', 'اختر الصنف والعدد والسبب ثم سجّل التلف.'],
    ['expiry', 'تخريج دفعة إكسباير', 'اختر الدفعة والعدد وسجّل التخريج.'],
    ['suppliers', 'تسديد دين مذخر', 'اختَر المذخر والمبلغ ونفّذ التسوية.'],
    ['debts', 'تسديد دين زبون', 'ابحث عن الزبون وحدّد المبلغ ثم ثبّت التسديد.'],
    ['statement', 'كشف حساب مذخر', 'حدّد المذخر والفترة واقرأ الحركة والرصيد.'],
    ['mreport', 'تقرير مادة', 'اختَر المادة والفترة واقرأ حركتها ورصيدها.']
  ].map(([id, title, description]) => ({ id, title, description }));
  const q = (root, selector) => root?.querySelector(selector) || null;
  const all = (root, selector) => root ? [...root.querySelectorAll(selector)] : [];
  const text = node => node?.textContent.trim() || '';
  const visible = node => {
    if (!node?.isConnected || node.hidden) return false;
    for (let p = node; p; p = p.parentElement) if (p.hidden || p.classList.contains('hidden')) return false;
    const r = node.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(node).visibility !== 'hidden' && getComputedStyle(node).display !== 'none';
  };
  const button = (root, label) => all(root, 'button').find(n => visible(n) && text(n).startsWith(label)) || null;
  // app.js uses classic-script lexical globals, not window.state/window.tabs.
  const data = () => { try { return typeof state === 'object' ? state : null; } catch (_) { return null; } };
  const tabList = () => { try { return typeof tabs !== 'undefined' ? tabs : []; } catch (_) { return []; } };
  const active = () => tabList().find(t => t.el?.classList.contains('active')) || null;
  const modal = () => all(document, '#modal-root .modal-box').filter(visible).at(-1) || null;
  const titleOf = m => text(q(m, '.modal-head h3'));
  const make = (tag, cls, value) => { const n = document.createElement(tag); n.className = cls; if (value) n.textContent = value; return n; };
  const contains = (nodes, node) => nodes.some(n => n && (n === node || n.contains(node)));
  const recordType = id => ({ pos: ['sales', 'sale'], returnsale: ['sales', 'return'], purchase: ['purchases', 'purchase'], returnpurch: ['purchases', 'return'], waste: ['wastes', 'damage'], expiry: ['wastes', null], suppliers: ['payments', null], debts: ['payments', null], product: ['products', null] })[id];
  const successText = { pos: /^تمت عملية البيع بنجاح/, purchase: /^حُفظت قائمة الشراء/, returnpurch: /^حُفظ إرجاع الشراء/, returnsale: /^تم إرجاع البيع/, product: /^تمت إضافة «/, waste: /^تم تخريج .*الخصم الفعلي/, expiry: /^تم تخريج .*الخصم الفعلي/, suppliers: /^تمت العملية/, debts: /^تم تسديد/, barcode: /^طُبعت .*ملصقاً على/ };
  const storeAr = { sales: 'المبيعات', purchases: 'القوائم', wastes: 'التلف والإكسباير', payments: 'التسديدات', products: 'الأصناف' };
  const routeOf = id => id === 'product' || id === 'barcode' ? 'inventory' : id === 'reports' ? 'sales' : id === 'expiry' ? 'waste' : id;
  const cartItems = t => t?.state?.cart || t?.state?.items || [];
  const lineSignature = items => JSON.stringify(items.map(x => [x.productId, x.unitIdx, +x.qty]));
  const validItems = t => cartItems(t).length > 0 && cartItems(t).every(x => x.productId && Number.isFinite(+x.qty) && +x.qty > 0);
  const positiveMoney = n => {
    const value = String(n?.value || '').replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[٬,\s]/g, '').replace(/٫/g, '.');
    return Number.isFinite(+value) && +value > 0;
  };
  const step = (key, title, caption, targets, ready, extra = {}) => ({ key, title, caption, targets, ready, ...extra });
  const shortcuts = { next: 'Alt+N', pause: 'Alt+P', repeat: 'Alt+R', locate: 'Alt+L', exit: 'Alt+Esc' };
  const hotKeys = { n: 'next', p: 'pause', r: 'repeat', l: 'locate' };
  const fromPane = selector => s => all(s.tab?.el, selector).filter(visible);
  const searchNodes = fromPane('.search-engine, .wx-search');
  const rowAction = label => s => all(s.tab?.el, '.row-act button').filter(n => visible(n) && !n.disabled && text(n).startsWith(label));
  const inModal = selector => all(modal(), selector).filter(visible);
  const fieldInput = (root, label) => root ? all(root, 'input, select, textarea').find(n => {
    const field = n.closest('.f-field, .f-group, .wx-note, .mr-field');
    return field && text(q(field, 'label')).includes(label);
  }) : null;
  const editLines = fromPane('.cart-wrap input, .cart-wrap select, .cart-wrap button.del, .qty-ctl button, .totals-row input, .money-stepper button, .auto-reset');
  const stockModals = /^(تنبيه جرد بعد تغيّر المخزون|تنبيه فرق كبير في الجرد|تنبيه توزيع دفعات الانتهاء|توزيع دفعات العدد الفعلي|تواريخ انتهاء المادة|ملخص حفظ الجرد)$/;

  function buildSteps(s) {
    const id = s.id, buying = ['purchase', 'returnpurch'].includes(id);
    const route = routeOf(id);
    s.route = route;
    const routeStep = step('route', 'افتح الواجهة', `اضغط «${ROUTES[route]}» في المكان المضاء.`, () => [s.routeTarget(route)], () => {
      const t = active();
      return t?.type === route || (['product', 'barcode'].includes(id) && t?.type === 'product' && (id === 'barcode' || !t.props?.productId));
    }, { auto: true, route, note: 'النقرات لك، والعمليات على بياناتك الحقيقية.' });
    const result = step('review', 'راجع النتيجة', 'اقرأ النتيجة في المكان المضاء.', fromPane('.page-body, .page-footer'), () => true, { review: true, note: 'إنهاء الإرشاد لا يغيّر بياناتك.' });
    const commit = (targets, allow, modals, probe) => step('commit', 'نفّذ التأكيد', 'اضغط زر التأكيد المضاء.', targets, () => false,
      { allow, modals, probe, commit: true, note: 'عملية فعلية: راجع القيم أولاً. نجاح الحفظ من إشعار التطبيق، لا من النقر وحده.' });
    if (id === 'inventory') return [routeStep,
      step('search', 'ابحث في المخزن', 'اكتب اسم الصنف أو باركوده في الحقل المضاء.', fromPane('.filter-bar input'), () => !!s.tab?.state?.f?.q?.trim() && !!q(s.tab?.el, '.page-body table'), { allow: fromPane('.filter-bar input'), probe: '.filter-bar', note: 'انتظر جدول النتائج، وعدّل البحث إن لم تظهر.' }),
      { ...result, caption: 'اقرأ الاسم وسعر الشراء والبيع والعدد والإكسباير.', note: 'لا نتائج هي نتيجة حقيقية، وليست خطأ في البحث.' }];
    if (id === 'reports') return [routeStep,
      step('filters', 'اختر الفترة والفلاتر', 'حدد الفترة والزبون والموظف ونوع العملية.', fromPane('.filter-bar'), () => !!q(s.tab?.el, '.filter-bar'), { allow: fromPane('.filter-bar'), probe: '.filter-bar', note: 'الفلاتر لا تُطبَّق قبل زر «بحث / تحديث». يمكنك إبقاء القيم الحالية.' }),
      step('apply', 'طبّق الفلاتر', 'اضغط «بحث / تحديث» وانتظر شارة «مطبّق».', () => [button(s.tab?.el, 'بحث / تحديث')], () => s.acted && /^مطبَّق/.test(text(q(s.tab?.el, '.page-head .badge'))) && !!q(s.tab?.el, '.page-body table') && q(s.tab?.el, '.page-body table') !== s.applyBefore, { auto: true, probe: '.filter-bar' }),
      { ...result, caption: 'اقرأ السجل والإجماليات للفترة.', note: 'صافي الدخل يجمع الكاش والإلكتروني، والآجل خارج الدخل النقدي. قد يكون التقرير فارغاً.' }];
    if (id === 'product' || id === 'barcode') {
      const open = step('editor', id === 'product' ? 'افتح إضافة صنف' : 'اختر صنفاً موجوداً',
        id === 'product' ? 'اضغط «إضافة صنف»، أو تابع في المسودة المفتوحة.' : 'اضغط «تعديل المنتج» للصنف المطلوب.',
        () => id === 'product' ? [button(s.tab?.el, 'إضافة صنف')] : all(s.tab?.el, 'button[title="تعديل المنتج"]').filter(visible), () => active()?.type === 'product' && (id === 'barcode' || !active()?.props?.productId),
        { auto: true, route: 'inventory', grows: id === 'barcode', probe: '.page-head', allow: fromPane('.filter-bar input'), note: id === 'barcode' ? 'إن لم تظهر الاقتراحات ابحث بالاسم أو الباركود أولاً.' : 'نكمل في المحرر المفتوح، لا نعيد إنشاءه.' });
      if (id === 'barcode') return [routeStep, open,
        step('chip', 'افتح الباركود', 'اضغط شريحة باركود مضاءة لفتح المعاينة.', fromPane('.barcode-chip.clickable'), () => !!q(modal(), '.print-label'), { auto: true, grows: true, route: 'product', modals: /^طباعة باركود/, note: 'لا باركود للصنف؟ اخرج وأضف باركوداً أولاً.' }),
        step('label', 'راجع الملصق', 'راجع اسم الملصق وعدده والمعاينة.', () => [modal()], () => !!q(modal(), '.print-label') && +q(modal(), 'input[type="number"]')?.value > 0, { route: 'product', modals: /^طباعة باركود/, modalEditOnly: true, note: 'راجع الطابعة والمقاس؛ الزر التالي قد يطبع مباشرة.' })
        , commit(() => [button(modal(), 'طباعة')], () => all(modal(), 'input'), /^طباعة باركود/)];
      return [routeStep, open,
        step('identity', 'هوية الصنف', 'اكتب الاسم التجاري والبيانات الصحيحة.', fromPane('.product-id-section'), () => !!q(s.tab?.el, '.f-brand input')?.value.trim(), { route: 'product', probe: '.product-id-section', allow: fromPane('.product-id-section'), modals: /^إضافة شكل/, note: 'الحقول والقوائم والاقتراحات هي حقول التطبيق نفسه.' }),
        step('pricing', 'التعبئة والأسعار', 'حدد الوحدات ومعاملات التحويل وسعري الشراء والبيع.', fromPane('.product-pack-section'), () => positiveMoney(q(s.tab?.el, '.pq-buy input')) && positiveMoney(q(all(s.tab?.el, '.pq-sell').at(-1), 'input')), { route: 'product', probe: '.product-pack-section', allow: fromPane('.product-pack-section'), modals: /^إضافة وحدة تعبئة جديدة$/, note: 'لا تخلط سعر الكبرى بسعر الصغرى.' }),
        step('stock', 'الباركود والرصيد', 'أدخل الباركود ثم Enter أو إضافة، وراجع الرصيد الافتتاحي.', fromPane('.product-barcode-section, .product-stock-section'), () => !!q(s.tab?.el, '.product-save'), { route: 'product', probe: '.product-barcode-section', allow: fromPane('.product-barcode-section input, .product-stock-section input, .product-stock-section select'), extraButtons: ['إضافة'], note: 'الإكسباير والدفعات عند الحاجة. «توليد وطباعة» إجراء منفصل.' }),
        commit(fromPane('.product-save'), fromPane('.product-id-section, .product-pack-section, .product-stock-section input, .product-stock-section select, .product-barcode-section input'), /^(إضافة شكل علاجي جديد|إضافة وحدة تعبئة جديدة)$/)]
    }
    if (id === 'stocktake') return [routeStep,
      step('search', 'اختر مادة للجرد', 'أضف المادة من البحث أو تابع بالمواد الموجودة.', searchNodes, () => !!q(s.tab?.el, '.st-actual-input'), { allow: searchNodes, probe: '.search-engine', note: 'فتح الجرد قد يحفظ المسودة تلقائياً. الجرد المنتهي أو المقفل لا يُعدَّل هنا.' }),
      step('count', 'اكتب العدد الفعلي', 'اكتب ما وجدته فعلاً ثم غادر الحقل لتثبيت القيمة.', fromPane('.st-table, .st-summary'), () => all(s.tab?.el, '.st-actual-input').some(n => !n.disabled && n.value !== '') && !modal(), { allow: fromPane('.st-actual-input, .st-expiry-button, .search-engine'), modals: stockModals, grows: true, probe: '.search-engine', note: 'عالج تنبيهات الفرق ووزّع الدفعات إن طُلب. الحفظ يطبّق الأعداد على المخزون، و«إنهاء الجرد» إجراء آخر.' }),
      commit(fromPane('[data-st-save]'), fromPane('.st-actual-input, .st-expiry-button, .search-engine'), stockModals, '[data-st-save]')];
    if (id === 'waste') return [routeStep,
      step('damage', 'افتح تسجيل تلف', 'اضغط «تسجيل تلف».', () => [button(s.tab?.el, 'تسجيل تلف')], () => s.tab?.state?.view === 'damage' && !!q(s.tab?.el, '.wx-form'), { auto: true, probe: '.wx-seg-btn', note: 'ليست «تخريج دفعة إكسباير». مسودةك المفتوحة تبقى كما هي.' }),
      step('search', 'اختر الصنف التالف', 'ابحث بالاسم أو الباركود واختر الصنف.', searchNodes, () => !!s.tab?.state?.dmg?.productId && !!q(s.tab?.el, '.wx-picked'), { allow: searchNodes, probe: '.wx-form', note: 'اختر صنفاً برصيد موجب؛ الصنف بلا رصيد لا يُخَرَّج.' }),
      step('damageDetails', 'العدد والسبب', 'حدد الوحدة والعدد الحقيقي وسبب التلف والملاحظة.', fromPane('.wx-form-row, .wx-chips, .wx-summary'), () => +s.tab?.state?.dmg?.qty > 0 && !!s.tab?.state?.dmg?.reason, { allow: fromPane('.wx-form-row, .wx-chips, .wx-form textarea'), probe: '.wx-form', note: 'راجع المطلوب والخصم الفعلي والمتبقي؛ الخصم لا يتجاوز المتوفر.' }),
      commit(() => [button(s.tab?.el, 'تأكيد وتسجيل العدد التالف')], fromPane('.wx-form-row, .wx-chips, .wx-form textarea'), null, '.wx-form')];
    const paymentIn = () => fieldInput(modal(), 'المبلغ المسدد');
    const payStages = titleRe => [
      step('amount', 'اكتب المبلغ', 'اكتب المبلغ المسدد في الحقل المضاء.', () => [modal()], () => positiveMoney(paymentIn()),
        { modals: titleRe, modalEditOnly: true, note: 'راجع «الدين بعد العملية»: لا يقبل النظام تسديداً أكثر من الدين القائم.' }),
      commit(() => [button(modal(), 'تنفيذ وحفظ')], () => inModal('input, select, button'), titleRe)
    ];
    if (id === 'expiry') return [routeStep,
      step('entry', 'افتح تخريج إكسباير', 'اضغط «تخريج دفعة إكسباير».', () => [button(s.tab?.el, 'تخريج دفعة إكسباير')], () => s.tab?.state?.view === 'expiry' && !!q(s.tab?.el, '.wx-expiry-page'),
        { auto: true, probe: '.wx-seg-btn', note: 'هذه ليست «تسجيل تلف». سلّتك المفتوحة تبقى كما هي.' }),
      step('search', 'اختر الصنف المنتهي', 'ابحث بالاسم أو الباركود واختَر صنفاً.', searchNodes, () => !!s.tab?.state?.cart?.length,
        { allow: searchNodes, probe: '.wx-expiry-page', note: 'الصنف برصيد صفر لا يُضاف — راجع «المتوفر الآن».' }),
      step('qty', 'حدد الوحدة والعدد', 'راجع الوحدة واكتب العدد المطلوب لكل سطر.', fromPane('.wx-cart-row'), () => all(s.tab?.el, '.wx-cart-qty input').every(n => +n.value > 0) && all(s.tab?.el, '.wx-cart-qty input').length > 0,
        { allow: fromPane('.wx-cart-qty input, .wx-cart-row select, .wx-step, .wx-search, .wx-note input'), modals: /^تعديل الإكسباير والدفعات$/, grows: true, probe: '.wx-expiry-page', note: '«الكل» يدخل كل المتوفر. العدد المطلوب يبقى في المستند، والخصم لا ينزل المخزون تحت الصفر.' }),
      commit(() => [button(s.tab?.el, 'تأكيد وتسجيل العدد المطلوب')], fromPane('.wx-cart-qty input, .wx-cart-row select, .wx-search, .wx-note input'), /^تعديل الإكسباير والدفعات$/)];
    if (id === 'suppliers') return [routeStep,
      step('row', 'اختر المذخر', 'اضغط «تسديد» في صف المذخر المطلوب.', rowAction('تسديد'), () => titleOf(modal()).startsWith('تسديد المذخر'),
        { auto: true, grows: true, probe: '.row-act', modals: /^تسديد المذخر$/, note: 'الأرقام من سجلاتك: الدين الحالي بعد فتح النافذة هو الدين الحقيقي الآن.' }),
      ...payStages(/^تسديد المذخر$/)];
    if (id === 'debts') return [routeStep,
      step('find', 'ابحث عن الزبون', 'اكتب اسم الزبون أو هاتفه في البحث.', fromPane('.search-box input'), () => rowAction('تسديد')(s).length > 0,
        { allow: fromPane('.search-box input'), grows: true, probe: '.search-box', note: 'هذه الشاشة تعرض من عليهم دين فقط. لا نتيجة يعني لا دين مطابق، لا خطأ بحث.' }),
      step('row', 'افتح التسديد', 'اضغط «تسديد» في صف الزبون.', rowAction('تسديد'), () => titleOf(modal()).startsWith('تسديد دين —'),
        { auto: true, grows: true, probe: '.row-act', modals: /^تسديد دين —/, note: '«كشف حساب» شاشة أخرى؛ نحن الآن عند تسديد الدين.' }),
      ...payStages(/^تسديد دين —/)];
    if (id === 'statement') return [routeStep,
      step('pick', 'اختر المذخر', 'اختَر المذخر من القائمة المضاءة.', fromPane('.filter-bar select'), () => !!s.tab?.state?.f?.supplier && !!q(s.tab?.el, '.page-body table'),
        { allow: fromPane('.filter-bar select, .filter-bar input'), probe: '.filter-bar', note: 'بدون اختيار مذخر تظهر ملاحظة «اختر مذخراً من الأعلى».' }),
      step('period', 'حدّد الفترة أو اعرض الكل', 'اكتب تاريخ «من» أو «إلى»، أو اتركهما لحركة المذخر كاملة.', fromPane('.filter-bar input[type="date"]'), () => !!q(s.tab?.el, '.page-body table'),
        { allow: fromPane('.filter-bar select, .filter-bar input'), probe: '.filter-bar', note: 'الفلاتر هنا تسري فور التغيير، بلا زر بحث.' }),
      { ...result, caption: 'اقرأ الحركة والرصيد المتراكم لكل عملية.', note: 'عمود الرصيد متراكم بعد العملية، وليس مبلغ السطر. رتّب الرؤوس عند الحاجة.' }];
    if (id === 'mreport') return [routeStep,
      step('scope', 'اختر المواد أو ابحث', 'استخدم «اختيار المواد» أو اكتب في البحث السريع.', fromPane('.mr-filters'), () => !!q(s.tab?.el, '.mr-search') && !!q(s.tab?.el, '.mr-table'),
        { allow: fromPane('.mr-filters input, .mr-filters select, .mr-product-btn, .mr-picker input, .mr-chip button'), grows: true, probe: '.mr-filters', note: 'الأرقام من قوائمك، والتغيير يسري مباشرة بلا زر بحث.' }),
      step('period', 'اقرأ فترة أخرى', 'اضغط زر الفترة المضاء وقارن الصافي.', () => all(s.tab?.el, '.mr-period-btn').filter(visible), () => !!q(s.tab?.el, '.mr-period-btn.active'),
        { allow: fromPane('.mr-filters input, .mr-filters select, .mr-product-btn, .mr-period-btn'), probe: '.mr-filters', note: '«القوائم» تُحسب مرة واحدة لكل قائمة حتى لو تكرر الصنف.' }),
      { ...result, caption: 'اقرأ المخزن والصافي ومتوسط الصرف والتغطية.', note: 'صافي الفترة = صرف الفترة ناقص مرتجعاتها. الصافي السالب يعني مرتجعات أكثر من الصرف.' }];
    const stages = [routeStep];
    if (buying) stages.push(step('supplier', 'اختر المذخر', 'اختر المذخر من القائمة المضاءة.', fromPane('.filter-bar'), () => !!s.tab?.state?.supplierId, { allow: fromPane('.filter-bar select, .filter-bar input'), probe: '.filter-bar', note: buying && id === 'purchase' ? 'راجع رقم القائمة وتاريخها إن لزم.' : 'الاختيار الحالي يبقى حتى تغيّره.' }));
    stages.push(
      step('search', 'ابحث وأضف الصنف', 'اكتب الاسم أو الباركود واختر نتيجة من القائمة، أو استخدم Enter.', searchNodes, () => validItems(s.tab) && !!q(s.tab?.el, '.cart-wrap tbody tr'), { allow: searchNodes, probe: '.search-engine', note: 'أصناف مسودتك محفوظة؛ تابع بها دون إضافة مكررة.' }),
      step('lines', 'راجع الوحدة والعدد', buying ? 'راجع الوحدة والعدد وسعر الشراء لكل سطر.' : 'راجع الوحدة والكمية والسعر والخصم لكل سطر.', fromPane('.cart-wrap, .totals-row'), () => validItems(s.tab), { allow: s0 => [...editLines(s0), ...searchNodes(s0)], grows: true, probe: '.search-engine',
        note: id === 'purchase' ? 'صحّح الحقول عند الحاجة؛ راجع الإكسباير. الإرجاع للمذخر ينقص المخزون.' : 'صحّح الحقول عند الحاجة. إرجاع البيع يعيد الأصناف للمخزون ولا يلغي دين الزبون الآجل تلقائياً.' }),
      commit(fromPane('.pay-row'), s0 => [...editLines(s0), ...searchNodes(s0), ...all(s0.tab?.el, '.filter-bar select, .filter-bar input')], id === 'pos' ? /^(حفظ القائمة باسم…|بيع آجل — حساب زبون)$/ : id === 'returnsale' ? /^(حفظ إرجاع البيع باسم…|تأكيد العملية)$/ : id === 'purchase' ? /^طريقة تسديد قائمة الشراء$/ : /^تسوية إرجاع الشراء$/, '.pay-row')
    );
    return stages;
  }

  // A dynamic lesson holds a caller-validated DOM reference, never a selector or HTML.
  const guideProblem = target => {
    if (!target?.isConnected || !document.body.contains(target)) return 'target-missing';
    if (typeof target.getBoundingClientRect !== 'function' || typeof target.closest !== 'function') return 'target-invalid';
    if (!visible(target) || target.closest('[inert], [aria-hidden="true"]')) return 'target-hidden';
    for (let p = target; p; p = p.parentElement) {
      const css = getComputedStyle(p);
      if (css.display === 'none' || ['hidden', 'collapse'].includes(css.visibility) || css.opacity === '0') return 'target-hidden';
    }
    if (target.disabled || target.closest('fieldset[disabled], [aria-disabled="true"]')) return 'target-disabled';
    const type = String(target.type || target.getAttribute?.('type') || '').toLowerCase();
    if (target.tagName === 'INPUT' && ['password', 'file', 'hidden'].includes(type)) return 'sensitive-target';
    return '';
  };
  const guideField = target => /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName) && !['button', 'submit', 'reset', 'image'].includes(String(target.type || target.getAttribute?.('type') || '').toLowerCase()) || target.isContentEditable;
  const start = (id, options = {}) => run(id, options);
  const guide = (target, options = {}) => run('guide', options, target);

  function run(id, options = {}, guidedTarget) {
    const dynamic = arguments.length > 2;
    const c = dynamic ? { title: options.title || 'إرشاد مباشر' } : CATALOG.find(x => x.id === id);
    const answer = reason => Promise.resolve({ id, completed: false, canceled: true, reason, skippedSteps: [], stop: true });
    if (!c) return answer('unknown-course');
    if (options.signal?.aborted) return answer('aborted');
    const app = document.getElementById('app');
    if (!app || app.hidden || app.classList.contains('hidden')) return answer('logged-out');
    if (dynamic) {
      const problem = guideProblem(guidedTarget);
      if (problem) return answer(problem);
    } else if (!data() || !tabList().length) return answer('native-state-unavailable');
    const field = dynamic && guideField(guidedTarget);
    current?.finish(false, 'replaced');
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    const s = { id, index: 0, tab: active(), done: false, paused: false, acted: false, listeners: [], observers: [], raf: 0, epoch: 0, evidence: null, seenToasts: new WeakSet(), scrolled: new WeakSet(), target: null, missing: '', route: '', drift: [], proof: '', focus: document.activeElement };
    current = s;
    const live = () => current === s && !s.done;
    const notify = (type, detail = {}) => { try { options.onStatus?.({ type, id, step: s.index + 1, total: s.steps?.length || 0, title: s.steps?.[s.index]?.title || c.title, paused: s.paused, auto: false, ...detail }); } catch (_) {} };
    const listen = (node, type, fn, cfg = false) => { node.addEventListener(type, fn, cfg); s.listeners.push(() => node.removeEventListener(type, fn, cfg)); };
    const stopVoice = () => { ++s.epoch; try { options.stopSpeech?.(); } catch (_) {} };
    const root = make('section', 'mkt-root'); root.dir = 'rtl'; root.lang = 'ar'; root.setAttribute('aria-label', 'إرشاد ماركولو المباشر');
    const coach = make('aside', 'mkt-coach'); coach.setAttribute('role', 'region'); coach.setAttribute('aria-label', 'تعليمات الخطوة الحالية');
    const heading = make('h2', 'mkt-title'), count = make('small', 'mkt-count');
    const caption = make('p', 'mkt-caption'), note = make('p', 'mkt-note'), warning = make('p', 'mkt-warning'); warning.setAttribute('role', 'status'); warning.setAttribute('aria-live', 'polite');
    const proof = make('p', 'mkt-proof');
    const voice = make('small', 'mkt-voice'); const controls = make('div', 'mkt-controls');
    const control = (key, label) => { const b = make('button', 'mkt-control', label); b.type = 'button'; b.dataset.action = key; b.title = `${label} — ${shortcuts[key]}`; controls.append(b); return b; };
    const next = control('next', 'راجعت، متابعة'), pause = control('pause', 'إيقاف الإرشاد مؤقتاً'); control('repeat', 'إعادة الشرح'); control('locate', 'إظهار الهدف'); control('exit', 'خروج');
    coach.append(count, heading, caption, note, proof, warning, voice, controls);
    const shades = Array.from({ length: 4 }, () => make('div', 'mkt-shade'));
    const spot = make('div', 'mkt-spotlight'); spot.setAttribute('aria-hidden', 'true');
    const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); arrow.classList.add('mkt-arrow'); arrow.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(arrow.namespaceURI, 'path'); arrow.append(path); root.append(...shades, spot, arrow, coach);
    const bodyClassOwned = !document.body.classList.contains('mk-tutor-active');
    s.finish = (completed, reason) => {
      if (s.done) return;
      s.done = true; stopVoice(); cancelAnimationFrame(s.raf); clearInterval(s.poll); clearTimeout(s.interactionTimer);
      s.observers.forEach(o => o.disconnect()); s.listeners.splice(0).forEach(off => off());
      const tutorFocused = root.contains(document.activeElement);
      root.remove(); if (bodyClassOwned) document.body.classList.remove('mk-tutor-active');
      if (current === s) current = null;
      // Never move focus away from an in-progress native editor or modal.
      if (!dynamic && tutorFocused && reason !== 'logged-out' && visible(s.focus)) { try { s.focus.focus({ preventScroll: true }); } catch (_) {} }
      notify(completed ? 'completed' : 'canceled', { reason, proof: s.proof, drifted: s.drift.length });
      resolve({ id, completed, canceled: !completed, reason, skippedSteps: [], drift: s.drift, proof: s.proof, stop: true });
    };
    s.routeTarget = route => {
      const existing = tabList().find(t => t.id === s.tab?.id && t.type === route) || tabList().find(t => t.type === route);
      if (existing) { const index = tabList().indexOf(existing); const n = all(document, '#tabs .tab')[index]; if (visible(n)) return n; }
      return q(document, `#side-nav .nav-item[data-nav="${route}"]`);
    };
    const stage = () => s.steps[s.index];
    const stageRoute = () => stage().route || (['product', 'barcode'].includes(id) && s.index >= 2 ? 'product' : s.route);
    const onRoute = () => active()?.id === s.tab?.id && active()?.type === stageRoute();
    const modalAllowed = m => {
      if (!m || !stage().modals?.test(titleOf(m))) return false;
      // Generic confirmation is accepted only when its body names this operation.
      if (titleOf(m) === 'تأكيد العملية') return id === 'returnsale' && /تأكيد إرجاع البيع/.test(text(q(m, '.modal-body')));
      return true;
    };
    const guideCancel = node => {
      const m = modal();
      return !!m?.contains(node) && (!!node.closest('.modal-close') || !!button(m, 'إلغاء')?.contains(node));
    };
    const guideContains = node => {
      if (!guidedTarget?.contains(node) || (modal() && !modal().contains(guidedTarget))) return false;
      // A container reference must not authorize nested, unrelated native controls.
      const control = node.closest('button, a, input, select, textarea, [role="button"], [contenteditable="true"]');
      return !control || control === guidedTarget || control.contains(guidedTarget);
    };
    function targets() {
      const m = modal();
      if (dynamic) return !guideProblem(guidedTarget) && (!m || m.contains(guidedTarget)) ? [guidedTarget] : [];
      if (m) return modalAllowed(m) ? [m] : [q(m, '.modal-close')];
      if (stage().key !== 'route' && !onRoute()) return [s.routeTarget(stageRoute())].filter(Boolean);
      return stage().targets(s).filter(Boolean).filter(visible);
    }
    function allowed(node) {
      if (!node?.closest) return false;
      if (root.contains(node)) return true;
      if (dynamic) return guideCancel(node) || !s.paused && !guideProblem(guidedTarget) && guideContains(node);
      if (id === 'stocktake' && text(node.closest('button')).startsWith('إنهاء الجرد')) return false;
      const m = modal();
      if (m) {
        if (!m.contains(node)) return false;
        if (node.closest('.modal-close')) return true;
        if (button(m, 'إلغاء')?.contains(node)) return true;
        if (!modalAllowed(m)) return false;
        if (stage().modalEditOnly || id === 'barcode' && !stage().commit) return !!node.closest('input, select, textarea, option, .print-label');
        return true;
      }
      if (node.closest('.tab-close, .bc-del')) return false;
      if (stage().key === 'route' || !onRoute()) return contains(targets(), node);
      const st = stage();
      if (st.review) return contains(st.targets(s), node) && !node.closest('button, input, select, a, [role="button"], th.sortable');
      const nodes = st.allow ? st.allow(s) : st.targets(s);
      if (st.commit) nodes.push(...st.targets(s));
      if (st.extraButtons) for (const label of st.extraButtons) nodes.push(button(q(s.tab?.el, '.product-barcode-section'), label));
      return contains(nodes, node);
    }
    function narrate() {
      if (!live()) return;
      stopVoice(); if (s.paused || options.muted || !options.speak) { voice.textContent = options.muted ? 'إرشاد صامت — بانتظارك' : 'بانتظار إجراء المستخدم'; return; }
      const token = s.epoch;
      const update = value => { if (live() && token === s.epoch) voice.textContent = value; };
      try {
        const speech = options.speak(caption.textContent, { onStart: () => update('ماركولو يشرح…'), onEnd: () => update('بانتظار إجراء المستخدم'), onError: error => update(error?.message || 'الصوت غير متاح؛ اقرأ التعليمات') });
        if (speech?.catch) speech.catch(() => update('الصوت غير متاح؛ اقرأ التعليمات'));
      } catch (_) { update('الصوت غير متاح؛ اقرأ التعليمات'); }
      // Speech completion never advances a stage.
    }
    const proofPlan = () => {
      if (id === 'barcode') return 'دليل النجاح: إشعار الطباعة من التطبيق، لا النقر وحده.';
      if (id === 'stocktake') return 'دليل النجاح: وقت حفظ جديد لمسودة الجرد مع أعداد مطبَّقة.';
      const [store] = recordType(id) || [];
      return store ? `دليل النجاح: إشعار التطبيق + سجل جديد في ${storeAr[store] || store}.` : 'دليل النجاح: إشعار التطبيق بعد النقر.';
    };
    const proofText = () => {
      const line = [...(s.evidence?.toasts || [])].find(t => successText[id]?.test(t)) || '';
      const [store] = recordType(id) || [];
      if (id === 'stocktake') return 'حفظ مسودة الجرد بوقت جديد مع أعداد مطبَّقة.';
      if (id === 'barcode') return line ? `إشعار الطباعة: «${line.slice(0, 70)}».` : 'إشعار الطباعة من التطبيق.';
      return `إشعار: «${(line || 'نجاح الحفظ').slice(0, 70)}»${store ? ` + سجل جديد في ${storeAr[store] || store}` : ''}.`;
    };
    // A control the lesson knows but this build no longer renders is reported, never faked.
    const driftLine = st => st.probe && !q(s.tab?.el, st.probe)
      ? `عناصر خطوة «${st.title}» تغيّرت في هذا الإصدار، لذلك لن أضيء شيئاً وهمياً. اخرج من الإرشاد؛ هذه الخطوة تحتاج تحديثاً.`
      : `لم نجد هدف خطوة «${st.title}» في هذه الشاشة من هذا الإصدار. اخرج من الإرشاد؛ هذه الخطوة تحتاج تحديثاً.`;
    function paintStage() {
      if (!live()) return;
      heading.textContent = stage().title; count.textContent = `${c.title} — ${s.index + 1} / ${s.steps.length}`;
      caption.textContent = stage().caption; warning.textContent = ''; s.missing = '';
      note.textContent = stage().note || ''; note.hidden = !note.textContent;
      proof.textContent = stage().commit ? proofPlan() : ''; proof.hidden = !proof.textContent;
      next.hidden = !!stage().auto || !!stage().commit;
      next.textContent = stage().review ? 'إنهاء المراجعة' : 'راجعت، متابعة';
      narrate(); notify('step', { key: stage().key, caption: stage().caption }); schedule();
    }
    function advance() {
      if (s.paused || !live()) return;
      if (s.index === s.steps.length - 1) { s.finish(true, 'reviewed-native-ui'); return; }
      s.index++; s.acted = false; s.evidence = null; s.successObserved = false; s.tab = active() || s.tab; s.target = null; paintStage();
    }
    function arm() {
      if (s.evidence || !stage().commit) return;
      const [store, type] = recordType(id) || [];
      const db = data();
      s.evidence = { ids: new Set((db?.[store] || []).map(d => d.id)), store, type, items: lineSignature(cartItems(s.tab)), supplier: s.tab?.state?.supplierId, product: s.tab?.state?.dmg?.productId, name: q(s.tab?.el, '.f-brand input')?.value.trim(), stock: new Map((db?.stocktakes || []).map(d => [d.id, d.savedAt || 0])), toasts: new Set(), confirmed: false };
      all(document, '#toast-root .toast').forEach(n => s.seenToasts.add(n));
    }
    function saved() {
      const ev = s.evidence; if (!ev?.confirmed) return false;
      const db = data(); if (!db) return false;
      if (id === 'barcode') return [...ev.toasts].some(t => successText.barcode.test(t));
      if (id === 'stocktake') return text(q(modal(), '.modal-head h3')) === 'ملخص حفظ الجرد' && (db.stocktakes || []).some(d => d.status === 'draft' && d.savedAt > (ev.stock.get(d.id) || 0) && (d.lines || []).some(l => l.counted && l.appliedActual != null));
      const success = [...ev.toasts].some(t => successText[id]?.test(t));
      if (!success) return false;
      const record = (db[ev.store] || []).find(d => !ev.ids.has(d.id) && !d.deleted && (!ev.type || d.type === ev.type) && (id !== 'product' || d.brandName === ev.name) && (id !== 'waste' || d.items?.some(x => x.productId === ev.product)) && (!ev.supplier || d.supplierId === ev.supplier) && (!['pos', 'purchase', 'returnpurch', 'returnsale'].includes(id) || lineSignature(d.items || []) === ev.items));
      if (!record) return false;
      if (id === 'waste') return s.tab?.state?.view === 'log' && !s.tab?.state?.dmg?.productId;
      if (id === 'expiry') return s.tab?.state?.view === 'log' && !s.tab?.state?.cart?.length;
      if (id === 'product') return !tabList().some(t => t.id === s.tab?.id) || (!q(s.tab?.el, '.f-brand input')?.value.trim() && !s.tab?.state?.form?.brandName);
      return !cartItems(s.tab).length && !s.tab?.state?.processing && !s.tab?.state?.saving;
    }
    function observeToasts() {
      for (const n of all(document, '#toast-root .toast')) {
        if (s.seenToasts.has(n)) continue;
        s.seenToasts.add(n);
        const message = text(q(n, '.toast-msg'));
        if (s.evidence) s.evidence.toasts.add(message);
        if (n.classList.contains('r')) { warning.textContent = message; notify('native-error', { message }); }
      }
    }
    function check() {
      if (!live()) return;
      if (!app.isConnected || app.hidden || app.classList.contains('hidden')) { s.finish(false, 'logged-out'); return; }
      if (!root.isConnected) { s.finish(false, 'overlay-removed'); return; }
      if (dynamic) {
        const problem = guideProblem(guidedTarget);
        // A native handler may replace the target or navigate. Never route back.
        if (problem && !s.acted && !s.interactionTimer) { s.finish(false, problem); return; }
        next.disabled = s.paused || !s.acted;
        warning.textContent = modal() && !modal().contains(guidedTarget) ? 'أغلق النافذة أو اخرج من الإرشاد؛ لن أؤكدها عنك.' : '';
        position(targets());
        return;
      }
      observeToasts();
      if (saved()) s.successObserved = true;
      if (!s.paused && s.successObserved) { s.proof = proofText(); notify('native-success', { evidence: id === 'stocktake' ? 'savedAt-and-summary' : id === 'barcode' ? 'native-print-success' : 'new-record-success-toast-and-native-transition', proof: s.proof }); s.finish(true, id === 'barcode' ? 'native-print-confirmed' : 'native-save-confirmed'); return; }
      const st = stage(), a = active();
      if (st.key === 'route' && st.ready(s) && !modal()) { s.tab = a; if (!s.paused) advance(); return; }
      if (st.key === 'editor' && st.ready(s) && !modal()) { s.tab = a; if (!s.paused) advance(); return; }
      if (!s.paused && st.auto && (onRoute() || st.key === 'chip') && st.ready(s)) { advance(); return; }
      const nodes = targets();
      // Silent pre-flight: a known control that this build no longer renders is drift, not a user error.
      const drifted = !modal() && !nodes.length && !st.grows && (st.key === 'route' ? !s.routeTarget(stageRoute()) : onRoute() && !!s.tab?.el);
      if (drifted && !s.drift.includes(st.key)) { s.drift.push(st.key); notify('target-drift', { key: st.key, title: st.title }); }
      next.disabled = s.paused || (!onRoute() && st.key !== 'route') || (!!modal() && (!st.modalEditOnly || !modalAllowed(modal()))) || !st.ready(s);
      const stockInputs = id === 'stocktake' ? all(s.tab?.el, '.st-actual-input') : [];
      const stockLocked = id === 'stocktake' && onRoute() && !modal() && (/جرد منتهٍ/.test(text(q(s.tab?.el, '.st-head'))) || stockInputs.length > 0 && stockInputs.every(n => n.disabled));
      if (stockLocked) next.disabled = true;
      const unavailable = stockLocked ? 'الجرد المعروض منتهٍ أو حقول العد مقفلة. لا يمكن متابعة هذه الدورة في هذه الحالة. اخرج واختر مسودة جارية قابلة للتعديل؛ لن نفتح أو نعيد ضبط جرد عنك.' : drifted ? driftLine(st) : modal() && !modalAllowed(modal()) ? 'نافذة غير متوقعة: أغلقها من زر × أو اخرج من الإرشاد. لن أؤكدها عنك.' : !nodes.length || nodes.every(n => n.disabled) ? 'الهدف غير متاح أو مقفل الآن. أكمل البيانات المطلوبة أو مرّر الواجهة، ثم أعد إظهار الهدف. يمكنك الخروج دون تغيير المسودة.' : !onRoute() && st.key !== 'route' ? `ارجع إلى «${ROUTES[stageRoute()]}» من المكان المضاء لمتابعة مسودتك.` : '';
      if (unavailable !== s.missing) { s.missing = unavailable; warning.textContent = unavailable; if (unavailable) notify('unavailable', { key: st.key, message: unavailable }); }
      position(nodes);
    }
    function schedule() { if (live() && !s.raf) s.raf = requestAnimationFrame(() => { s.raf = 0; check(); }); }
    function locate() {
      const n = targets()[0];
      if (n) n.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      schedule();
    }
    function rect(node) {
      const r = node.getBoundingClientRect();
      let left = Math.max(0, r.left), top = Math.max(0, r.top), right = Math.min(innerWidth, r.right), bottom = Math.min(innerHeight, r.bottom);
      // Clip to every scrolling ancestor, including horizontally scrolled RTL tables.
      for (let p = node.parentElement; p && p !== document.body; p = p.parentElement) {
        const css = getComputedStyle(p), b = p.getBoundingClientRect();
        if (/(auto|scroll|hidden|clip)/.test(css.overflowX)) { left = Math.max(left, b.left); right = Math.min(right, b.right); }
        if (/(auto|scroll|hidden|clip)/.test(css.overflowY)) { top = Math.max(top, b.top); bottom = Math.min(bottom, b.bottom); }
      }
      return { left, top, right, bottom };
    }
    function position(nodes, narrowed = false) {
      const focus = document.activeElement;
      let n = contains(nodes, focus) && !root.contains(focus) && (!dynamic || guideContains(focus)) ? focus : nodes[0];
      // Keep expanded native suggestions inside the spotlight.
      const engine = !dynamic && n?.closest('.search-engine, .wx-search'); if (engine) n = engine;
      s.target = n;
      const vv = window.visualViewport, vx = vv?.offsetLeft || 0, vy = vv?.offsetTop || 0;
      const w = vv?.width || innerWidth, h = vv?.height || innerHeight;
      let b = n ? rect(n) : { left: vx, right: vx, top: vy, bottom: vy };
      if (engine) for (const suggestion of all(engine, '.suggestions.show, .wx-sugs.show')) { const r = rect(suggestion); b = { left: Math.min(b.left, r.left), right: Math.max(b.right, r.right), top: Math.min(b.top, r.top), bottom: Math.max(b.bottom, r.bottom) }; }
      const valid = n && b.right > b.left && b.bottom > b.top;
      if (!valid && n && !s.scrolled.has(n)) {
        s.scrolled.add(n);
        n.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
        schedule();
      }
      const l = valid ? Math.max(vx, b.left - 5) : vx, t = valid ? Math.max(vy, b.top - 5) : vy;
      const r = valid ? Math.min(vx + w, b.right + 5) : vx, bot = valid ? Math.min(vy + h, b.bottom + 5) : vy;
      const box = (node, x, y, width, height) => Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${Math.max(0, width)}px`, height: `${Math.max(0, height)}px` });
      box(shades[0], vx, vy, w, t - vy); box(shades[1], vx, t, l - vx, bot - t); box(shades[2], r, t, vx + w - r, bot - t); box(shades[3], vx, bot, w, vy + h - bot);
      spot.hidden = !valid || s.paused; box(spot, l, t, r - l, bot - t);
      const cw = Math.min(370, w - 24); coach.style.width = `${cw}px`;
      let ch = Math.min(coach.getBoundingClientRect().height || 260, h - 24), maxCoachHeight = h - 24;
      const corners = () => [[vx + 12, vy + 12], [vx + w - cw - 12, vy + 12], [vx + 12, vy + h - ch - 12], [vx + w - cw - 12, vy + h - ch - 12]];
      let candidates = corners();
      const overlap = ([x, y]) => Math.max(0, Math.min(x + cw, r) - Math.max(x, l)) * Math.max(0, Math.min(y + ch, bot) - Math.max(y, t));
      candidates.sort((a, b0) => overlap(a) - overlap(b0));
      if (!dynamic && !narrowed && overlap(candidates[0]) > 0 && n) {
        const smaller = all(n, 'input, select, textarea, button, tbody tr, .print-label').find(v => visible(v) && !v.disabled && !v.classList.contains('modal-close'));
        if (smaller) { position([smaller], true); return; }
      }
      if (overlap(candidates[0]) > 0) {
        const freeHeight = Math.max(t - vy - 24, vy + h - bot - 24);
        if (freeHeight >= 60) {
          ch = Math.min(ch, freeHeight); maxCoachHeight = freeHeight;
          candidates = corners().sort((a, b0) => overlap(a) - overlap(b0));
        }
      }
      const [x, y] = candidates[0];
      coach.style.left = `${x}px`; coach.style.top = `${y}px`; coach.style.maxHeight = `${maxCoachHeight}px`;
      // The compact control remains available for exceptionally small viewports.
      root.classList.toggle('mkt-overlap', overlap(candidates[0]) > 0);
      arrow.style.display = valid && !s.paused && overlap(candidates[0]) === 0 ? '' : 'none';
      arrow.setAttribute('viewBox', `0 0 ${innerWidth} ${innerHeight}`);
      const tx = (l + r) / 2, ty = t > y + ch ? t - 3 : bot < y ? bot + 3 : (t + bot) / 2;
      const sx = x + cw / 2, sy = ty > y + ch ? y + ch + 3 : y - 3;
      const dx = tx >= sx ? 6 : -6;
      path.setAttribute('d', `M ${sx} ${sy} Q ${sx} ${ty} ${tx} ${ty} m ${-dx} -5 l ${dx} 5 l ${-dx} 5`);
    }
    const actions = {
      next() {
        if (s.paused) return;
        if (dynamic) {
          if (field && s.acted) s.finish(true, 'user-interacted');
          else warning.textContent = 'أكمل الإجراء في التطبيق أولاً.';
          return;
        }
        if (stage().ready(s) && onRoute() && (!modal() || stage().modalEditOnly && modalAllowed(modal()))) advance();
        else warning.textContent = 'أكمل الإجراء في التطبيق أولاً.';
      },
      pause() {
        s.paused = !s.paused; stopVoice();
        pause.textContent = s.paused ? 'استئناف الإرشاد' : 'إيقاف الإرشاد مؤقتاً';
        pause.setAttribute('aria-pressed', String(s.paused));
        root.classList.toggle('mkt-paused', s.paused);
        notify(s.paused ? 'paused' : 'resumed'); schedule(); if (!s.paused) narrate();
      },
      repeat() { narrate(); },
      locate() { locate(); },
      exit() { s.finish(false, s.printUnverified ? 'print-unverified' : 'user-ended'); }
    };
    const altHot = e => e.altKey && !e.ctrlKey && !e.metaKey && e.key?.length === 1 ? hotKeys[e.key.toLowerCase()] : '';
    function wrong(e) {
      e.preventDefault(); e.stopImmediatePropagation();
      warning.textContent = 'ليس هذا الإجراء المطلوب الآن. استخدم المكان المضاء أو اخرج من الإرشاد للعمل بحرية.';
      notify('wrong-action', { key: stage().key }); schedule();
    }
    function guideGuard(e) {
      // Only a real user event can satisfy a dynamic step. Never replay it.
      if (e.isTrusted !== true) { wrong(e); return; }
      if (e.type.startsWith('key')) {
        const key = e.key || '';
        if (e.type === 'keydown' && key === 'Escape') {
          e.preventDefault(); e.stopImmediatePropagation(); s.finish(false, 'escape'); return;
        }
        const hot = altHot(e);
        if (hot) {
          e.preventDefault(); e.stopImmediatePropagation();
          if (e.type === 'keydown') actions[hot]();
          return;
        }
        if (e.altKey || (e.ctrlKey || e.metaKey) && !['a', 'c', 'v', 'x'].includes(key.toLowerCase()) || /^F\d+$/.test(key)) { wrong(e); return; }
        if (root.contains(e.target)) { e.stopPropagation(); return; }
        if (key === 'Tab' || key === 'Shift') return;
        // Prevent implicit form submission/global Enter-to-save while editing.
        if (field && guidedTarget.tagName === 'INPUT' && key === 'Enter') { wrong(e); return; }
      }
      if (root.contains(e.target)) return;
      const problem = guideProblem(guidedTarget);
      if (problem && !s.acted && !s.interactionTimer) { wrong(e); s.finish(false, problem); return; }
      // Preserve the selected submit/reset button's native default action only.
      if (s.interactionTimer && !field && (e.type === 'submit' && e.submitter === guidedTarget || e.type === 'reset' && guidedTarget.type === 'reset' && guidedTarget.form === e.target)) return;
      if (!allowed(e.target)) { wrong(e); return; }
      const targeted = guideContains(e.target);
      const canceled = !targeted && guideCancel(e.target) && e.type === 'click';
      const interacted = targeted && (field ? e.type === 'input' || e.type === 'change' : e.type === 'click');
      if (canceled || interacted) {
        clearTimeout(s.interactionTimer);
        // A task boundary lets native listeners and default actions run first.
        s.interactionTimer = setTimeout(() => {
          s.interactionTimer = 0;
          if (!live()) return;
          if (!app.isConnected || app.hidden || app.classList.contains('hidden')) { s.finish(false, 'logged-out'); return; }
          if (canceled) { s.finish(false, 'modal-closed'); return; }
          s.acted = true;
          if (!field) s.finish(true, 'user-interacted');
          else schedule();
        }, 0);
      }
      schedule();
    }
    function guard(e) {
      if (!live()) return;
      if (dynamic) { guideGuard(e); return; }
      if (root.contains(e.target)) {
        // Tutor keyboard events must not trigger POS's document-wide type-to-search.
        if (e.type.startsWith('key')) e.stopPropagation();
        if (e.type === 'keydown') {
          const hot = altHot(e);
          if (hot) { actions[hot](); return; }
          if (e.key === 'Escape') s.finish(false, 'escape');
        }
        return;
      }
      if (e.type === 'keydown') {
        if (e.key === 'Escape' && e.altKey) { e.preventDefault(); e.stopImmediatePropagation(); s.finish(false, 'escape'); return; }
        const hot = altHot(e);
        if (hot) { e.preventDefault(); e.stopImmediatePropagation(); actions[hot](); return; }
        if (e.key === 'Tab' || e.key === 'Shift') return;
        if (e.key === 'Escape') { if (modal() || e.target.closest('input, textarea, select')) return; e.preventDefault(); e.stopImmediatePropagation(); s.finish(false, 'escape'); return; }
        // Native save/delete/undo/global function shortcuts are outside the coached path.
        if ((e.ctrlKey || e.metaKey) && !['a', 'c', 'v', 'x'].includes(e.key.toLowerCase()) || /^F\d+$/.test(e.key)) { wrong(e); return; }
      }
      if (!allowed(e.target)) { wrong(e); return; }
      if (stage().commit && (e.type === 'click' || e.type === 'keydown' && (e.key === 'Enter' || e.key === ' ' || /^[1-9]$/.test(e.key)))) {
        const m = modal(), nativeButton = e.target.closest('button');
        const isCommit = contains(stage().targets(s), e.target) || (m && modalAllowed(m) && !e.target.closest('.modal-close') && !button(m, 'إلغاء')?.contains(e.target) && (nativeButton || e.target.closest('.cust-search')));
        if (isCommit) {
          // Refresh the submitted values after corrections/retries or payment choices.
          // Keep the original record baseline: a partially saved failed operation is not a new success.
          arm();
          s.evidence.items = lineSignature(cartItems(s.tab));
          s.evidence.supplier = s.tab?.state?.supplierId;
          s.evidence.product = s.tab?.state?.dmg?.productId;
          s.evidence.name = q(s.tab?.el, '.f-brand input')?.value.trim();
          s.evidence.confirmed = true;
        }
      }
      if (e.type === 'click' || e.type === 'keydown' && ['Enter', ' '].includes(e.key)) {
        if (stage().key === 'apply') s.applyBefore = q(s.tab?.el, '.page-body table');
        s.acted = true;
      }
      // Do not stop, replace, replay or synthesize the accepted native event.
      schedule();
    }
    try {
      s.steps = dynamic ? [step('guide', c.title, options.caption || 'نفّذ الخطوة في المكان المضاء.', () => [guidedTarget], () => s.acted, { auto: !field, note: options.note || 'الإجراء لك. التفاعل لا يثبت نجاح الحفظ أو الطباعة.' })] : buildSteps(s);
      // Store the later captions first, so each card speaks the moment it appears.
      try { options.prewarm?.(s.steps.slice(1).map(st => st.caption).filter(Boolean)); } catch (_) {}
      document.body.append(root); if (bodyClassOwned) document.body.classList.add('mk-tutor-active');
      for (const type of ['pointerdown', 'mousedown', 'click', 'dblclick', 'auxclick', 'keydown', 'submit', 'reset', 'beforeinput', 'paste', 'drop']) listen(window, type, guard, { capture: true, passive: false });
      if (dynamic) for (const type of ['input', 'change', 'keyup', 'keypress', 'pointerup', 'mouseup', 'touchstart', 'touchend', 'contextmenu', 'dragstart']) listen(window, type, guard, { capture: true, passive: false });
      for (const type of ['input', 'change', 'focusin', 'keyup']) listen(document, type, schedule, true);
      listen(controls, 'click', e => {
        const b = e.target.closest('button'); if (!b || b.disabled) return;
        e.stopPropagation();
        actions[b.dataset.action]?.();
      });
      const collapse = make('button', 'mkt-collapse', 'طيّ / توسيع الشرح'); collapse.type = 'button'; coach.prepend(collapse);
      listen(collapse, 'click', e => { e.stopPropagation(); root.classList.toggle('mkt-compact'); schedule(); });
      listen(window, 'resize', schedule); listen(document, 'scroll', schedule, true);
      listen(window, 'afterprint', () => {
        if (id !== 'barcode' || !s.evidence?.confirmed) return;
        s.printUnverified = true;
        warning.textContent = 'أُغلق حوار الطباعة، لكن لا يمكن إثبات الطباعة أو الإلغاء من المتصفح. تحقّق من الطابعة بنفسك ثم اخرج؛ لن أسجّل نجاحاً غير مثبت.';
        notify('print-unverified');
      });
      if (window.visualViewport) { listen(window.visualViewport, 'resize', schedule); listen(window.visualViewport, 'scroll', schedule); }
      listen(document, 'visibilitychange', () => { if (document.hidden && !s.paused) { s.paused = true; stopVoice(); pause.textContent = 'استئناف الإرشاد'; root.classList.add('mkt-paused'); notify('paused'); } schedule(); });
      if (options.signal) listen(options.signal, 'abort', () => s.finish(false, 'aborted'), { once: true });
      for (const name of ['logout', 'markolo:logout']) listen(window, name, () => s.finish(false, 'logged-out'));
      const observer = new MutationObserver(records => { if (records.some(r => !root.contains(r.target))) schedule(); });
      observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden', 'disabled', 'style'] }); s.observers.push(observer);
      if (window.ResizeObserver) { const resize = new ResizeObserver(schedule); resize.observe(app); resize.observe(coach); s.observers.push(resize); }
      // Read-only fallback for lexical state changes without DOM mutation. Never advances by time alone.
      s.poll = setInterval(schedule, 350);
      all(document, '#toast-root .toast').forEach(n => s.seenToasts.add(n));
      notify('started', { live: true }); paintStage();
      if (dynamic) next.disabled = true;
      if (options.signal?.aborted) s.finish(false, 'aborted');
    } catch (_) { s.finish(false, 'setup-error'); }
    return promise;
  }
  // Pure lesson outline: captions to speak, notes to display. No DOM or application state required.
  const outline = id => {
    if (!CATALOG.some(c => c.id === id)) return [];
    const s = { id };
    s.route = routeOf(id);
    return buildSteps(s).map(st => ({ key: st.key, title: st.title, caption: st.caption, note: st.note || '' }));
  };
  window.MarkoloTutor = Object.freeze({ catalog: () => CATALOG.map(c => ({ ...c })), outline, start, guide, stop: () => current?.finish(false, 'stopped') });
})();
