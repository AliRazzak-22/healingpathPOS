import { array, round, parseQuantity, createSearch, pharmacistName, pharmacistIdentity, costBase, smallUnit, packing, expiries, visibleLines, ownLines, ownerOf, summary } from './core.mjs';
import { StocktakeStore } from './data.mjs';

const $ = id => document.getElementById(id);
const fmt = n => new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(round(n));
const money = n => `${fmt(n)} د.ع`;
const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text != null) node.textContent = text; return node; };
const safeRead = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const safeWrite = (key, value) => { try { if (value == null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)); } catch { toast('المتصفح يمنع الحفظ المحلي؛ لا تغلق الصفحة قبل تأكيد الحفظ.'); } };
const DEVICE_KEY = 'stocktake-phone-device';
const deviceId = safeRead(DEVICE_KEY, null) || `phone-${crypto.randomUUID()}`;
safeWrite(DEVICE_KEY, deviceId);
const cartId = () => model.identity?.cartId || deviceId;
const model = { products: [], docs: [], accounts: [], identity: null, connected: false, docId: '', selected: '', dirty: false, saving: false, found: [], cursor: -1, batchTouched: false, view: 'count', generation: 0, registeredDoc: '', registering: false, registrationPromise: null, registrationErrorDoc: '' };
let searchProducts = () => [], store, toastTimer, installPrompt, confirmPending = false;
const doc = () => model.docs.find(d => d.id === model.docId);
const product = () => model.products.find(p => p.id === model.selected);
const line = () => ownLines(doc() || {}, cartId()).find(l => l.productId === model.selected);
const pendingEvents = () => array(line()?.saleEvents).filter(e => !e.handled);
const draftKey = () => model.identity && model.docId && model.selected ? `stocktake-phone-draft:${model.identity.id}:${cartId()}:${model.docId}:${model.selected}` : '';
const errorText = error => ({ name: 'اكتب اسم الصيدلي الحقيقي من حرفين إلى 60 حرفاً؛ نفس الاسم يسترجع نفس السلة.', offline: 'الاتصال مقطوع؛ عدّك محفوظ على هذا الهاتف ولم يُرفع بعد.', closed: 'أُغلقت هذه المسودة من السستم الأم. لا يمكن تعديلها.', locked: 'تم جرد هذه المادة من جهاز آخر؛ حدّثنا حالتها بدون تغيير عدّهم.', invalid: 'اكتب عدداً صحيحاً أو عشرياً، بدون سالب.', expiries: 'وزّع العدد الفعلي كاملاً على تواريخ انتهاء صحيحة.', removed: 'هذه المادة أُزيلت من المسودة. اختارها من جديد.', missing: 'المسودة أو المادة لم تعد موجودة في السستم.', 'events-changed': 'ظهرت حركات جديدة؛ راجع التغيّر مرة ثانية قبل تأكيده.', account: 'الحساب غير متاح؛ سجّل الدخول بحساب فعال.', uncommitted: 'لم يؤكد الخادم الحفظ؛ عدّك بقي محفوظاً على الهاتف.' }[error?.code] || 'تعذّر تأكيد الحفظ. راجع الاتصال وحاول مرة ثانية؛ عدّك محفوظ على الهاتف.');

function toast(text) { clearTimeout(toastTimer); $('toast').textContent = text; $('toast').hidden = false; toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4200); }
function showError(target, text) { $(target).textContent = text; $(target).hidden = !text; }
function persistDraft() {
  const key = draftKey();
  if (!key || !model.dirty) return;
  safeWrite(key, { actual: $('actual').value, entries: readBatchRows(), batchTouched: model.batchTouched, baseline: model.draftBaseline ?? (+line()?.updatedAt || 0), at: Date.now() });
}
function refreshConnection(connected) {
  model.connected = connected;
  $('connection-dot').className = `status-dot ${connected ? 'online' : 'offline'}`;
  $('connection-text').textContent = connected ? (isDemo ? 'معاينة محلية — بدون اتصال بالسحابة' : 'متصل بالسحابة · حفظ متزامن') : 'غير متصل · العدّ يبقى على الهاتف لحين الحفظ';
  $('retry').hidden = connected;
  $('login-button').disabled = !connected || !model.accounts.length;
  if (model.identity) { refreshCardState(); renderSessions(); }
}
function renderAccounts(accounts) {
  model.accounts = accounts.filter(a => !a.deleted && !a.disabled && a.active !== false && a.enabled !== false);
  const selected = $('account').value;
  $('account').replaceChildren(new Option(model.accounts.length ? 'اختر اسمك' : 'لا توجد حسابات متاحة', ''));
  model.accounts.forEach(a => $('account').append(new Option(a.name || 'حساب الكادر', a.id)));
  if (model.accounts.some(a => a.id === selected)) $('account').value = selected;
  $('account').disabled = !model.accounts.length;
  $('login-button').disabled = !model.connected || !model.accounts.length;
  if (model.identity && !model.accounts.some(a => a.id === model.identity.id)) { logout(); showError('login-error', 'حسابك لم يعد فعالاً؛ راجع مسؤول السستم.'); }
}
async function registerSession() {
  const current = doc(), identity = model.identity, generation = model.generation;
  if (!identity || !current || current.status !== 'draft' || model.registeredDoc === current.id) return;
  if (model.registering || model.registrationPromise) return model.registrationPromise;
  model.registering = true; $('session').disabled = true; showError('registration-error', ''); $('register-retry').hidden = true; refreshCardState();
  model.registrationPromise = (async () => {
    try {
      const saved = await store.register(current.id, identity, deviceId);
      if (generation !== model.generation || identity !== model.identity) return;
      const index = model.docs.findIndex(d => d.id === saved.id); if (index >= 0) model.docs[index] = saved;
      model.registeredDoc = current.id; model.registrationErrorDoc = '';
      identity.name = saved.carts[identity.cartId].name;
      $('operator-name').textContent = identity.name; $('cart-name').textContent = `سلة ${identity.name}`;
      $('cart-title').textContent = `مواد ${identity.name}`;
    } catch (error) {
      if (generation !== model.generation || identity !== model.identity) return;
      model.registrationErrorDoc = current.id; showError('registration-error', errorText(error)); $('register-retry').hidden = false;
    } finally {
      model.registering = false; model.registrationPromise = null; $('session').disabled = model.saving;
      if (model.revoked && generation === model.generation) { logout(); showError('login-error', 'تغيّر حسابك أثناء التسجيل؛ سجّل الدخول من جديد.'); }
      renderSessions();
    }
  })();
  return model.registrationPromise;
}
function renderSessions() {
  if (!model.identity) return;
  const sessions = model.docs.slice().sort((a, b) => (a.status === 'draft' ? 0 : 1) - (b.status === 'draft' ? 0 : 1) || (+b.year || 0) - (+a.year || 0) || (+b.createdAt || 0) - (+a.createdAt || 0));
  if (!sessions.some(d => d.id === model.docId)) { persistDraft(); model.docId = sessions.find(d => d.status === 'draft')?.id || sessions[0]?.id || ''; model.selected = ''; model.dirty = false; }
  $('session').replaceChildren(...sessions.map(d => new Option(`جرد ${d.year} · ${d.status === 'draft' ? 'مسودة' : 'منتهٍ'}${sessions.filter(s => +s.year === +d.year).length > 1 ? ` · ${new Date(d.createdAt || 0).toLocaleDateString('ar-IQ')}` : ''}`, d.id)));
  $('session').value = model.docId;
  $('no-session').hidden = !!doc();
  $('counting-area').hidden = !doc();
  $('session-status').textContent = doc()?.status === 'draft' ? 'قيد العمل' : 'منتهٍ';
  $('session-status').classList.toggle('closed', doc()?.status !== 'draft');
  renderProgress(); renderCart();
  if (model.selected && !model.dirty && !model.saving) renderProduct();
  else refreshCardState();
  $('search').disabled = !model.connected || model.registering || doc()?.status !== 'draft' || model.registeredDoc !== model.docId;
  if (model.connected && doc()?.status === 'draft' && model.registeredDoc !== model.docId && model.registrationErrorDoc !== model.docId) void registerSession();
}
function renderProgress() {
  const current = doc();
  if (!current) return;
  const stats = summary(current, model.products);
  $('progress-text').textContent = `${fmt(stats.counted)} / ${fmt(stats.total)} مادة`;
  $('progress').max = Math.max(1, stats.total); $('progress').value = stats.counted;
  $('mine-count').textContent = fmt(ownLines(current, cartId()).filter(l => l.counted && l.actualQty != null).length);
  $('total-value').textContent = money(stats.purchase);
  $('cart-badge').textContent = fmt(ownLines(current, cartId()).filter(l => !l.lockedFrom).length);
  const mine = summary({ ...current, lines: ownLines(current, cartId()).filter(l => !l.lockedFrom) }, model.products);
  $('mine-value').textContent = money(mine.purchase); $('mine-shortage').textContent = money(mine.shortage); $('mine-surplus').textContent = money(mine.surplus); $('mine-total').textContent = fmt(mine.counted);
}
function closeSuggestions() { model.found = []; model.cursor = -1; $('suggestions').hidden = true; $('search').setAttribute('aria-expanded', 'false'); $('search').removeAttribute('aria-activedescendant'); }
function renderSuggestions() {
  const query = $('search').value.trim();
  $('clear-search').hidden = !query;
  if (query.length < 2) { closeSuggestions(); return; }
  const owners = new Map(visibleLines(doc() || {}).filter(l => l.counted && l.actualQty != null).map(l => [l.productId, l]));
  const matches = searchProducts(query, model.products.length);
  const blocked = matches.filter(p => owners.has(p.id) && owners.get(p.id).cartId !== cartId());
  model.found = matches.filter(p => !owners.has(p.id) || owners.get(p.id).cartId === cartId()).slice(0, 10); model.cursor = -1;
  const list = $('suggestions'); list.replaceChildren();
  if (!model.found.length) list.append(el('div', 'suggestion-empty', blocked.length ? `المواد المطابقة معدودة عند ${[...new Set(blocked.map(p => owners.get(p.id).countedByName || owners.get(p.id).cartName || 'صيدلي آخر'))].join('، ')}؛ لا يمكن إدخالها مرة ثانية.` : 'ماكو مادة مطابقة. جرّب الاسم العلمي أو الباركود.'));
  model.found.forEach((p, index) => {
    const item = el('button', 'suggestion'); item.type = 'button'; item.id = `suggestion-${index}`; item.setAttribute('role', 'option'); item.setAttribute('aria-selected', 'false');
    const text = el('div'); const name = el('b', '', p.brandName); name.dir = 'auto'; text.append(name, el('small', '', [p.scientificName, p.dose, p.form, p.company].filter(Boolean).join(' · ')));
    const stock = el('span', 'suggestion-stock', fmt(p.stockBase)); stock.append(el('small', '', smallUnit(p)));
    const owner = ownerOf(doc() || {}, p.id); if (owner) text.append(el('small', '', String(owner.cartId) === cartId() ? 'معدودة في سلتك' : `جردها ${owner.countedByName || owner.cartName || 'جهاز آخر'}`));
    item.append(text, stock); item.addEventListener('click', () => selectProduct(p.id)); list.append(item);
  });
  list.hidden = false; $('search').setAttribute('aria-expanded', 'true');
}
function selectProduct(id) {
  if (model.saving || model.registering || !model.identity) return;
  const owner = ownerOf(doc() || {}, id);
  if (owner && owner.cartId !== cartId()) { toast(`المادة معدودة عند «${owner.countedByName || owner.cartName || 'صيدلي آخر'}»؛ لا يمكن إدخالها مرة ثانية.`); renderSuggestions(); return; }
  persistDraft(); model.selected = id; model.dirty = false; model.batchTouched = false;
  $('search').value = ''; $('clear-search').hidden = true; closeSuggestions(); setView('count'); renderProduct();
  requestAnimationFrame(() => { if (!$('actual').disabled) { $('actual').focus({ preventScroll: true }); $('actual').select(); } $('product-card').scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' }); });
}
function addBatchRow(entry = {}) {
  const row = el('div', 'batch-row'); row.dataset.id = entry.id || `batch-${crypto.randomUUID()}`;
  const date = el('input'); date.type = 'month'; date.value = entry.expiry || ''; date.setAttribute('aria-label', 'تاريخ انتهاء الدفعة');
  const qty = el('input'); qty.type = 'text'; qty.inputMode = 'decimal'; qty.placeholder = 'العدد'; qty.value = entry.qtyBase == null ? '' : String(entry.qtyBase); qty.setAttribute('aria-label', 'عدد الدفعة');
  const remove = el('button', 'icon-button', '×'); remove.type = 'button'; remove.setAttribute('aria-label', 'إزالة تاريخ الانتهاء');
  row.append(date, qty, remove); $('batch-rows').append(row);
  const changed = () => { model.dirty = true; model.batchTouched = true; persistDraft(); updatePreview(); };
  date.addEventListener('input', changed); qty.addEventListener('input', changed); remove.addEventListener('click', () => { row.remove(); changed(); });
}
function readBatchRows() { return [...$('batch-rows').children].map(row => ({ id: row.dataset.id, expiry: row.querySelector('input[type="month"]').value, qtyBase: row.querySelector('input[type="text"]').value })); }
function renderProduct() {
  const p = product(); $('product-card').hidden = !p; $('selection-empty').hidden = !!p;
  if (!p) return;
  const currentLine = line();
  $('product-name').textContent = p.brandName || 'مادة بدون اسم'; $('product-detail').textContent = [p.scientificName, p.form, p.dose, p.company].filter(Boolean).join(' · ');
  $('purchase-price').replaceChildren(document.createTextNode(money(costBase(p))), el('small', '', `لكل ${smallUnit(p)}`));
  $('system-quantity').replaceChildren(document.createTextNode(fmt(p.stockBase)), el('small', '', smallUnit(p)));
  const entries = currentLine?.pendingExpirySet ? array(currentLine.pendingExpiries) : (doc()?.status === 'closed' && array(currentLine?.expiryDates).length ? array(currentLine.expiryDates) : expiries(p));
  $('expiry-chips').replaceChildren(...(entries.length ? entries.map(e => el('span', `expiry-chip${e.expiry <= new Date().toISOString().slice(0, 7) ? ' expired' : ''}`, `${String(e.expiry || '').replace('-', '/')} · ${fmt(e.qtyBase)}`)) : [el('span', 'expiry-chip', 'لا يوجد تاريخ مسجّل')]));
  $('unit-label').textContent = `بالـ${smallUnit(p)}`; $('packing-help').textContent = packing(p) || `العدّ بالوحدة الصغرى: ${smallUnit(p)}`;
  $('actual').value = currentLine?.counted && currentLine.actualQty != null ? String(currentLine.actualQty) : '';
  $('batch-rows').replaceChildren(); entries.forEach(addBatchRow); $('batch-editor').open = false;
  const draft = safeRead(draftKey(), null);
  model.draftBaseline = draft ? (+draft.baseline || 0) : (+currentLine?.updatedAt || 0);
  const draftConflict = draft && (+currentLine?.updatedAt || 0) > (+draft.baseline || 0);
  if (draft) { $('actual').value = draft.actual; $('batch-rows').replaceChildren(); array(draft.entries).forEach(addBatchRow); model.dirty = true; model.batchTouched = !!draft.batchTouched; }
  showError('count-error', draftConflict ? 'وصل تحديث من السستم بعد عدّك غير المحفوظ. احتفظنا بعددك ودفعاتك؛ راجع الحالة قبل الحفظ.' : ''); updatePreview(); refreshCardState();
}
function updatePreview() {
  const p = product(); if (!p) return;
  const actual = parseQuantity($('actual').value), baseline = line()?.counted ? +line().systemAtCount || 0 : +p.stockBase || 0;
  const delta = actual == null ? null : round(actual - baseline);
  $('variance').textContent = delta == null ? '—' : `${delta > 0 ? '+' : ''}${fmt(delta)}`; $('variance').classList.toggle('negative', delta != null && delta < 0);
  $('purchase-total').textContent = actual == null ? '—' : money(actual * costBase(p));
  const total = round(readBatchRows().reduce((sum, e) => sum + (parseQuantity(e.qtyBase) || 0), 0));
  $('batch-total').textContent = `مجموع الدفعات: ${fmt(total)}${actual != null ? ` / العدد الفعلي: ${fmt(actual)}` : ''}`;
  const multiple = expiries(p).length > 1;
  $('batch-required').textContent = multiple ? '· مطلوب عند اختلاف العدد' : '';
  if (multiple && actual != null && Math.abs(actual - (line()?.appliedActual ?? baseline)) > .005) $('batch-editor').open = true;
}
function refreshCardState() {
  const p = product(); if (!p || !model.identity) return;
  const current = doc(), owner = ownerOf(current || {}, p.id), locked = owner && String(owner.cartId) !== cartId();
  const unavailable = !current || !model.products.some(item => item.id === model.selected);
  const disabled = current?.status !== 'draft' || !!locked || unavailable || model.saving || model.revoked || model.registering || model.registeredDoc !== model.docId;
  $('lock-notice').hidden = !locked; $('lock-notice').textContent = locked ? `جردها «${owner.countedByName || owner.cartName || 'جهاز آخر'}». هذه المادة محجوزة لعدّهم ولا يمكن تعديلها من هاتفك.` : '';
  $('product-card').classList.toggle('locked', !!locked);
  $('count-form').querySelectorAll('input,button').forEach(node => { node.disabled = disabled; });
  $('save-count').disabled = disabled || !model.connected || pendingEvents().length > 0;
  $('save-count').textContent = model.saving ? 'جارِ تأكيد الحفظ… لا تغلق الصفحة' : current?.status !== 'draft' ? 'الجرد منتهٍ · للعرض فقط' : 'حفظ العدد والانتقال للتالي ←';
  $('events-notice').hidden = !pendingEvents().length;
  $('events-detail').textContent = `${pendingEvents().length} حركة بيع أو شراء. التغيّر: ${fmt(pendingEvents().reduce((s, e) => s + (+e.deltaBase || 0), 0))} ${smallUnit(p)}. اختار إذا التغيّر صار بعد عدّك حتى ينحسب.`;
  $('apply-events').disabled = disabled || !model.connected; $('ignore-events').disabled = disabled || !model.connected;
  if (unavailable) showError('count-error', 'المادة لم تعد متاحة؛ عدّك محفوظ محلياً. اختار مادة أخرى.');
}
function renderCart() {
  const current = doc(); if (!current) return;
  const list = $('cart-list'); list.replaceChildren(); const lines = ownLines(current, cartId()).filter(l => !l.lockedFrom);
  $('cart-description').textContent = `${fmt(lines.length)} مادة`;
  if (!lines.length) { const empty = el('div', 'surface empty-state'); empty.append(el('h3', '', 'سلتك تنتظر أول مادة'), el('p', '', 'المواد تظهر هنا بعد تأكيد حفظ عددها بالسحابة.')); list.append(empty); return; }
  lines.slice().reverse().forEach((l, index) => {
    const p = model.products.find(p => p.id === l.productId); if (!p) return;
    const owner = ownerOf(current, p.id), locked = owner && String(owner.cartId) !== cartId();
    const card = el('article', `surface cart-card${locked ? ' locked' : ''}`); const top = el('div', 'cart-top'); const text = el('div'); const name = el('b', '', p.brandName); name.dir = 'auto'; text.append(name, el('small', '', [p.form, p.dose].filter(Boolean).join(' · '))); top.append(el('span', 'cart-number', fmt(lines.length - index)), text);
    const info = el('div', 'cart-info'); [['في النظام', l.systemAtCount], ['العدد الفعلي', l.actualQty], ['الفرق', round((+l.actualQty || 0) - (+l.systemAtCount || 0))]].forEach(([label, value]) => { const cell = el('span', '', label); cell.append(el('b', '', value == null ? '—' : fmt(value))); info.append(cell); });
    const actions = el('div', 'cart-actions'); actions.append(el('span', 'cart-status', locked ? `جردها ${owner.countedByName || owner.cartName || 'جهاز آخر'}` : array(l.saleEvents).some(e => !e.handled) ? 'حركات تحتاج مراجعة' : 'محفوظة بالسحابة'));
    const edit = el('button', 'text-button', current.status === 'draft' && !locked ? 'مراجعة / تعديل ←' : 'عرض ←'); edit.type = 'button'; edit.disabled = model.saving; edit.addEventListener('click', () => selectProduct(p.id)); actions.append(edit);
    if (current.status === 'draft' && !locked && !l.appliedAt) { const remove = el('button', 'text-button', 'إزالة'); remove.type = 'button'; remove.disabled = model.saving || !model.connected; remove.addEventListener('click', () => removeLine(p)); actions.append(remove); }
    card.append(top, info, actions); list.append(card);
  });
}
function setView(view) {
  model.view = view; $('count-view').hidden = view !== 'count'; $('cart-view').hidden = view !== 'cart';
  ['count', 'cart'].forEach(name => { $(`tab-${name}`).classList.toggle('active', name === view); $(`tab-${name}`).setAttribute('aria-selected', String(name === view)); });
  if (view === 'cart') { persistDraft(); closeSuggestions(); renderCart(); }
}
function ask(title, message) {
  if (confirmPending) return Promise.resolve(false);
  confirmPending = true; const dialog = $('confirm-dialog'); $('confirm-title').textContent = title; $('confirm-message').textContent = message;
  return new Promise(resolve => { dialog.addEventListener('close', () => { confirmPending = false; resolve(dialog.returnValue === 'confirm'); }, { once: true }); dialog.returnValue = ''; dialog.showModal(); });
}
async function removeLine(p) {
  const id = model.docId;
  if (!await ask('إزالة من سلتك؟', `تُزال «${p.brandName}» من عدّ هاتفك فقط، بدون حذف العلاج أو تعديل مخزونه.`)) return;
  if (id !== model.docId || model.saving) return;
  model.saving = true; refreshCardState(); renderCart();
  try { await store.removeLine(id, p.id, model.identity); if (model.selected === p.id) { safeWrite(draftKey(), null); model.selected = ''; model.dirty = false; renderProduct(); } toast('أُزيلت المادة من سلتك فقط.'); }
  catch (error) { toast(errorText(error)); }
  finally { model.saving = false; if (model.revoked) { logout(); showError('login-error', 'سجّل الدخول من جديد؛ حسابك تغيّر أثناء العملية.'); } refreshCardState(); renderCart(); }
}
async function resolveEvents(apply) {
  if (model.saving || !model.selected) return;
  const keys = pendingEvents().map(e => e.key), id = model.docId, productId = model.selected;
  const message = apply ? `سيُضاف التغيّر إلى آخر عدد محفوظ (${fmt(line()?.actualQty)}) وبداية العد، بدون تغيير مخزون المبيعات.` : `سيبقى آخر عدد محفوظ (${fmt(line()?.actualQty)}) وتُعلّم الحركات كمراجَعة.`;
  if (!await ask('تأكيد حركات المخزون', message + (model.dirty ? ' العدد غير المحفوظ في الخانة سيُستبدل بالنتيجة المؤكدة.' : ''))) return;
  if (id !== model.docId || productId !== model.selected) return;
  model.saving = true; refreshCardState();
  try { await store.resolveEvents(id, productId, model.identity, keys, apply); safeWrite(draftKey(), null); model.dirty = false; model.batchTouched = false; renderProduct(); toast('تمت مراجعة الحركات.'); }
  catch (error) { showError('count-error', errorText(error)); }
  finally { model.saving = false; if (model.revoked) { logout(); showError('login-error', 'سجّل الدخول من جديد؛ حسابك تغيّر أثناء العملية.'); } refreshCardState(); }
}
function logout() {
  if (model.saving || model.registering) { toast('انتظر تأكيد العملية قبل الخروج.'); return; }
  persistDraft(); model.registeredDoc = ''; model.registrationErrorDoc = ''; showError('registration-error', ''); $('register-retry').hidden = true; model.identity = null; model.selected = ''; model.dirty = false; model.generation++; $('workspace').hidden = true; $('login-view').hidden = false; $('password').value = ''; closeSuggestions();
}
function revokeAccount() {
  model.revoked = true;
  persistDraft();
  if (model.saving || model.registering) { showError('count-error', 'تغيّر حسابك؛ ننتظر نتيجة العملية ثم تحتاج تسجيل الدخول من جديد.'); refreshCardState(); }
  else { logout(); showError('login-error', 'تغيّر حسابك أو كلمة مروره؛ سجّل الدخول من جديد.'); }
}
$('login-form').addEventListener('submit', async event => {
  event.preventDefault(); showError('login-error', ''); const account = model.accounts.find(a => a.id === $('account').value); if (!account || !model.connected) return;
  let named; try { named = pharmacistName($('pharmacist-name').value); } catch (error) { showError('login-error', errorText(error)); $('pharmacist-name').focus(); return; }
  const guardKey = `stocktake-phone-login:${account.id}`, guard = safeRead(guardKey, { fails: 0, until: 0 });
  if (guard.until > Date.now()) { showError('login-error', `انتظر ${Math.ceil((guard.until - Date.now()) / 1000)} ثانية قبل المحاولة.`); return; }
  $('login-button').disabled = true; $('login-button').textContent = 'جارِ التحقق…';
  try {
    if (!await store.verify(account, $('password').value)) { guard.fails++; if (guard.fails >= 5) guard.until = Date.now() + Math.min(600000, 30000 * 2 ** (guard.fails - 5)); safeWrite(guardKey, guard); showError('login-error', 'كلمة المرور غير صحيحة.'); return; }
    safeWrite(guardKey, null); model.revoked = false; model.identity = await pharmacistIdentity(account.id, named.name, deviceId); model.registeredDoc = ''; model.registrationErrorDoc = '';
    safeWrite('stocktake-phone-name', named.name); $('password').value = ''; $('operator-name').textContent = model.identity.name; $('cart-name').textContent = `سلة ${model.identity.name}`; $('cart-title').textContent = `مواد ${model.identity.name}`; $('login-view').hidden = true; $('workspace').hidden = false; renderSessions(); await registerSession();
  } catch { showError('login-error', 'تعذّر التحقق. تأكد من الاتصال وفتح التطبيق عبر HTTPS.'); }
  finally { $('login-button').disabled = !model.connected; $('login-button').textContent = 'دخول إلى الجرد ←'; }
});
$('count-form').addEventListener('submit', async event => {
  event.preventDefault(); if (model.saving || model.registering || model.registeredDoc !== model.docId || !model.connected || !model.identity || model.revoked) return;
  if (pendingEvents().length) { showError('count-error', 'راجع حركات المخزون قبل حفظ عدد جديد.'); return; }
  const quantity = parseQuantity($('actual').value), p = product(), current = doc(); if (!p || !current) return;
  if (quantity == null) { showError('count-error', 'اكتب العدد الفعلي؛ الصفر مقبول، والسالب أو النص غير مقبول.'); $('actual').focus(); return; }
  const raw = readBatchRows(), explicit = model.batchTouched || !!line()?.pendingExpirySet;
  let entries = explicit ? raw.map(e => ({ ...e, qtyBase: parseQuantity(e.qtyBase) })) : null;
  if (quantity === 0) entries = [];
  if (entries?.some(e => e.qtyBase == null || !/^\d{4}-(0[1-9]|1[0-2])$/.test(e.expiry)) || (entries && Math.abs(round(entries.reduce((s, e) => s + (e.qtyBase || 0), 0)) - quantity) > .05)) { showError('count-error', 'أكمل تاريخ وكمية كل دفعة؛ مجموعها لازم يساوي العدد الفعلي.'); $('batch-editor').open = true; return; }
  const baseline = line()?.counted ? +line().systemAtCount || 0 : +p.stockBase || 0;
  const id = current.id, productId = p.id;
  if ((baseline > 0 && Math.abs(quantity - baseline) > baseline * .30) || (baseline === 0 && quantity > 0)) { if (!await ask('تأكيد فرق العدد', `عدد السستم ${fmt(baseline)}، وعدّك ${fmt(quantity)} ${smallUnit(p)}. الفرق أكثر من 30٪؛ متأكد من العدد؟`)) return; }
  if (id !== model.docId || productId !== model.selected || model.saving) return;
  model.saving = true; model.dirty = true; persistDraft(); refreshCardState(); showError('count-error', ''); $('session').disabled = true; $('logout').disabled = true;
  try {
    const saved = await store.saveCount(id, productId, model.identity, quantity, entries);
    if (saved?.id) { const index = model.docs.findIndex(d => d.id === saved.id); if (index >= 0) model.docs[index] = saved; }
    safeWrite(draftKey(), null); model.dirty = false; model.batchTouched = false; model.selected = ''; renderProduct(); renderProgress(); renderCart(); toast(`حُفظ عدّ «${p.brandName}» بالسحابة.`); $('search').focus({ preventScroll: true });
  } catch (error) { showError('count-error', errorText(error)); persistDraft(); }
  finally { model.saving = false; $('session').disabled = false; $('logout').disabled = false; if (model.revoked) { logout(); showError('login-error', 'سجّل الدخول من جديد؛ حسابك تغيّر أثناء العملية.'); } refreshCardState(); }
});
$('actual').addEventListener('input', () => { model.dirty = true; persistDraft(); updatePreview(); showError('count-error', ''); });
$('match-system').addEventListener('click', () => { if (!product()) return; $('actual').value = String(round(product().stockBase)); model.dirty = true; persistDraft(); updatePreview(); });
$('search').addEventListener('input', renderSuggestions); $('search').addEventListener('focus', renderSuggestions);
$('search').addEventListener('keydown', event => {
  if (event.key === 'Escape') { closeSuggestions(); return; }
  if (['ArrowDown', 'ArrowUp'].includes(event.key) && model.found.length) { event.preventDefault(); model.cursor = (model.cursor + (event.key === 'ArrowDown' ? 1 : -1) + model.found.length) % model.found.length; [...$('suggestions').querySelectorAll('[role="option"]')].forEach((node, i) => node.setAttribute('aria-selected', String(i === model.cursor))); $('search').setAttribute('aria-activedescendant', `suggestion-${model.cursor}`); $(`suggestion-${model.cursor}`).scrollIntoView({ block: 'nearest' }); }
  if (event.key === 'Enter' && model.found.length) { event.preventDefault(); selectProduct(model.found[Math.max(0, model.cursor)].id); }
});
$('clear-search').addEventListener('click', () => { $('search').value = ''; $('clear-search').hidden = true; closeSuggestions(); $('search').focus(); });
$('close-product').addEventListener('click', () => { if (model.saving) return; persistDraft(); model.selected = ''; model.dirty = false; renderProduct(); $('search').focus(); });
$('add-batch').addEventListener('click', () => { model.batchTouched = true; model.dirty = true; addBatchRow(); persistDraft(); updatePreview(); });
$('apply-events').addEventListener('click', () => resolveEvents(true)); $('ignore-events').addEventListener('click', () => resolveEvents(false));
$('session').addEventListener('change', () => { persistDraft(); model.docId = $('session').value; model.selected = ''; model.dirty = false; closeSuggestions(); $('search').value = ''; renderProduct(); renderSessions(); setView('count'); });
$('tab-count').addEventListener('click', () => setView('count')); $('tab-cart').addEventListener('click', () => setView('cart')); $('logout').addEventListener('click', logout);
$('show-password').addEventListener('click', () => { const visible = $('password').type === 'password'; $('password').type = visible ? 'text' : 'password'; $('show-password').textContent = visible ? 'إخفاء' : 'إظهار'; $('show-password').setAttribute('aria-label', visible ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'); });
$('theme').addEventListener('click', () => { const theme = document.documentElement.dataset.theme === 'glass' ? 'light' : 'glass'; document.documentElement.dataset.theme = theme; safeWrite('stocktake-phone-theme', theme); $('theme').setAttribute('aria-label', theme === 'glass' ? 'التبديل إلى المظهر الفاتح' : 'التبديل إلى المظهر الزجاجي'); });
const savedTheme = safeRead('stocktake-phone-theme', 'glass'); document.documentElement.dataset.theme = savedTheme === 'light' ? 'light' : 'glass';
document.addEventListener('pointerdown', event => { if (!event.target.closest('.search-section')) closeSuggestions(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) persistDraft(); });
window.addEventListener('pagehide', persistDraft); window.addEventListener('beforeunload', event => { if (model.saving) { event.preventDefault(); event.returnValue = ''; } });
window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); installPrompt = event; $('install').hidden = false; });
$('install').addEventListener('click', async () => { if (installPrompt) { await installPrompt.prompt(); await installPrompt.userChoice; installPrompt = null; $('install').hidden = true; } });
window.addEventListener('appinstalled', () => { $('install').hidden = true; });
document.querySelectorAll('.app-logo').forEach(img => img.addEventListener('error', () => { if (img.getAttribute('src') === './logo.png') img.src = './logo.svg'; }, { once: true }));
const isDemo = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) && new URLSearchParams(location.search).get('demo') === '1';
const callbacks = {
  onProducts: products => { model.products = products.filter(p => !p.deleted); searchProducts = createSearch(model.products); renderProgress(); if (model.selected && !model.dirty && !model.saving) renderProduct(); else refreshCardState(); if ($('search').value.length >= 2) renderSuggestions(); },
  onDocs: docs => { model.docs = docs.filter(d => d.type === 'annual' && !d.deleted); renderSessions(); if ($('search').value.length >= 2) renderSuggestions(); },
  onAccounts: renderAccounts, onConnection: refreshConnection, onAccountRevoked: revokeAccount,
  onError: error => { $('connection-text').textContent = 'تعذّر الاتصال بالسحابة؛ راجع الإنترنت وأعد المحاولة.'; $('retry').hidden = false; refreshConnection(false); if (model.identity) toast(errorText(error)); },
};
async function start() {
  if (store) store.stop();
  try {
    if (isDemo) { const { DemoStore } = await import('./demo.mjs'); store = new DemoStore(callbacks); $('demo-banner').hidden = false; }
    else { if (!window.firebase || !window.FIREBASE_CONFIG) throw new Error('sdk'); store = new StocktakeStore(callbacks); }
    await store.start();
  } catch { refreshConnection(false); $('connection-text').textContent = 'تعذّر الاتصال. تأكد من الإنترنت وافتح التطبيق عبر HTTPS.'; }
}
$('pharmacist-name').value = safeRead('stocktake-phone-name', '');
$('register-retry').addEventListener('click', () => { model.registrationErrorDoc = ''; void registerSession(); });
$('retry').addEventListener('click', () => { if (model.saving) return toast('الحفظ لا يزال بانتظار تأكيد السحابة.'); if (model.identity) { logout(); toast('أعد تسجيل الدخول بعد تجديد الاتصال؛ عدّك غير المحفوظ بقي على الهاتف.'); } start(); });
if (!isDemo && 'serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => toast('التثبيت دون إنترنت غير متاح بهذا المتصفح.'));
await start();
