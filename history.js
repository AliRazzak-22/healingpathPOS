window.ActionHistory = (() => {
  const STORES = new Set(['accounts','products','sales','purchases','suppliers','payments','customers','bonuses','wastes','stocktakes','settings','meta','scans']);
  const STATE_STORES = ['accounts','products','sales','purchases','suppliers','payments','customers','bonuses','wastes','stocktakes'];
  let past = [], future = [], active = null, observed = null, observedTimer = 0, enabled = false, restoring = false, silentDepth = 0, busy = false, modalSeq = 0, pendingUI = 0, entrySeq = 0, revision = 0;
  const undoQueue = [];

  const clone = value => {
    if (value == null || typeof value !== 'object') return value;
    if (typeof structuredClone === 'function') {
      try { return structuredClone(value); } catch (_) {}
    }
    return JSON.parse(JSON.stringify(value));
  };
  const same = (a, b) => JSON.stringify({ ...a, modalNodes: undefined }) === JSON.stringify({ ...b, modalNodes: undefined });
  const currentTab = () => {
    try { return (typeof tabs !== 'undefined' ? tabs : []).find(t => t.id === activeTabId) || null; }
    catch (_) { return null; }
  };
  const pack = (value, depth = 0, seen = new WeakSet()) => {
    if (value == null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
    if (typeof value === 'function' || typeof value === 'symbol' || depth > 12) return undefined;
    if (typeof value !== 'object') return undefined;
    if (value.nodeType || value instanceof Blob || value instanceof File) return undefined;
    if (value instanceof Date) return value.toISOString();
    if (value instanceof Set) return { __historySet: [...value].map(v => pack(v, depth + 1, seen)).filter(v => v !== undefined) };
    if (seen.has(value)) return undefined;
    seen.add(value);
    if (Array.isArray(value)) {
      const out = value.map(v => pack(v, depth + 1, seen)).filter(v => v !== undefined);
      seen.delete(value);
      return out;
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return undefined;
    const out = {};
    Object.keys(value).forEach(key => {
      if (['el','searchInput','transactionShortcuts','lastData','viewData','printRoot','renderCart','renderItems','drawTotals','runSave'].includes(key)) return;
      const next = pack(value[key], depth + 1, seen);
      if (next !== undefined) out[key] = next;
    });
    seen.delete(value);
    return out;
  };
  const unpack = value => {
    if (Array.isArray(value)) return value.map(unpack);
    if (!value || typeof value !== 'object') return value;
    if (Array.isArray(value.__historySet)) return new Set(value.__historySet.map(unpack));
    const out = {};
    Object.keys(value).forEach(key => { out[key] = unpack(value[key]); });
    return out;
  };
  const fieldsOf = el => {
    const nodes = [...el.querySelectorAll('input:not([type=password]):not([type=file]),select,textarea,[contenteditable="true"]')];
    const historyInputs = new Set();
    el.querySelectorAll('[data-history-field]').forEach(node => {
      const index = Number(node.dataset.historyField);
      if (!Number.isInteger(index) || !nodes[index] || nodes[index] !== node) return;
      historyInputs.add(index);
    });
    return nodes.map((node, index) => ({
    index, tag: node.tagName, type: node.type || '', id: node.id || '', name: node.name || '',
    value: node.value == null ? '' : String(historyInputs.has(index) ? node.dataset.historyValue || '' : node.value), checked: !!node.checked,
    selected: node.tagName === 'SELECT' ? node.selectedIndex : -1,
    text: node.isContentEditable ? node.textContent : ''
  }));
  };
  const scrollOf = el => [...el.querySelectorAll('.tbl-scroll,.page-body,.side-body,.cart-viewport,.st-table-scroll,.wx-scroll')].map(node => ({
    cls: node.className || '', top: node.scrollTop, left: node.scrollLeft
  }));
  const moduleState = tab => {
    try {
      if (tab.type === 'stocktake' && window.Stocktake && Stocktake.capture) return pack(Stocktake.capture(tab));
      if (tab.type === 'mreport' && window.MaterialReport && MaterialReport.capture) return pack(MaterialReport.capture(tab));
      if (tab.type === 'scanner' && window.InvoiceScanner && InvoiceScanner.capture) return pack(InvoiceScanner.capture());
    } catch (_) {}
    return null;
  };
  const captureUI = () => {
    let list = [];
    try { list = typeof tabs !== 'undefined' ? tabs : []; } catch (_) {}
    let modals = [];
    try { modals = [...(document.getElementById('modal-root')?.children || [])]; } catch (_) {}
    const snapshot = {
      activeTabId: typeof activeTabId !== 'undefined' ? activeTabId : null,
      theme: document.documentElement.getAttribute('data-theme') || 'light',
      loggedIn: typeof state !== 'undefined' && !!state.session && !!document.getElementById('app') && !document.getElementById('app').classList.contains('hidden'),
      sessionId: typeof state !== 'undefined' ? state.session : null,
      customerId: typeof state !== 'undefined' ? state.customerId : null,
      tabs: list.map(tab => ({
        id: tab.id, type: tab.type, title: tab.title, icon: tab.icon,
        props: pack(tab.props || {}), state: pack(tab.state || {}),
        fields: tab.el ? fieldsOf(tab.el) : [], scroll: tab.el ? scrollOf(tab.el) : [],
        module: moduleState(tab)
      })),
      modals: modals.map(modal => {
        if (!modal.dataset.historyModalId) modal.dataset.historyModalId = 'hm' + (++modalSeq);
        return {
          id: modal.dataset.historyModalId,
          fields: fieldsOf(modal), scroll: scrollOf(modal)
        };
      }),
      quickEntry: window.QuickEntry && QuickEntry.capture ? pack(QuickEntry.capture()) : null
    };
    Object.defineProperty(snapshot, 'modalNodes', { value: modals, configurable: true });
    return snapshot;
  };
  const tracks = (store, id) => {
    if (!STORES.has(store) || !enabled || restoring || silentDepth) return false;
    if (store === 'meta' && /^(?:drug:|dose:)/.test(String(id || ''))) return false;
    return true;
  };
  const labelFor = store => ({ products:'حفظ مادة', sales:'حفظ قائمة بيع', purchases:'حفظ قائمة شراء', suppliers:'حفظ مذخر', payments:'حفظ تسديد', customers:'حفظ زبون', accounts:'حفظ حساب', bonuses:'حفظ بونص', wastes:'حفظ تلف/إكسباير', stocktakes:'حفظ الجرد', settings:'حفظ الإعدادات', meta:'حفظ بيانات', scans:'حفظ صورة' }[store] || 'حفظ');
  const newEntry = (label, tab) => ({ seq: ++entrySeq, revision, label, tabId: tab && tab.id || currentTab() && currentTab().id || null, before: {}, after: {}, beforeUI: captureUI() });
  const hasRows = side => Object.keys(side).some(store => Object.keys(side[store]).length > 0);
  const finish = entry => {
    entry.afterUI = captureUI();
    if (!hasRows(entry.before) && same(entry.beforeUI, entry.afterUI)) return;
    entry.doneAt = Date.now();
    if (entry.revision !== revision) return;
    if (mergePrevious(entry)) return;
    past.push(entry);
    past.sort((a, b) => a.seq - b.seq);
    future = [];
  }
  function mergePrevious(entry) {
    const previous = past[past.length - 1];
    if (!previous || !entry.mergeKey || previous.mergeKey !== entry.mergeKey
      || previous.revision !== entry.revision || previous.tabId !== entry.tabId
      || Date.now() - (entry.mergeAt || 0) > 2000) return false;
    previous.after = entry.after;
    previous.afterUI = entry.afterUI;
    previous.label = entry.label;
    previous.doneAt = entry.doneAt;
    for (const [store, rows] of Object.entries(entry.before)) {
      if (!previous.before[store]) previous.before[store] = {};
      for (const [id, value] of Object.entries(rows)) {
        if (!Object.prototype.hasOwnProperty.call(previous.before[store], id)) previous.before[store][id] = value;
      }
    }
    return true;
  }
  function clearObserved() {
    clearTimeout(observedTimer);
    observedTimer = 0;
    observed = null;
  }
  function flushObserved() {
    if (!observed) return;
    const entry = observed;
    clearObserved();
    finish(entry);
  }
  function observe(label, tab, delay = 0, mergeKey = '') {
    if (!enabled || restoring || silentDepth || busy) return;
    if (active || pendingUI) return;
    if (observed) {
      const previous = observed;
      clearObserved();
      if (delay) {
        previous.label = label;
        if (mergeKey) previous.mergeKey = mergeKey;
        observed = previous;
        observedTimer = setTimeout(flushObserved, delay);
        return;
      }
      finish(previous);
    }
    const entry = newEntry(label, tab);
    entry.mergeKey = mergeKey || '';
    observed = entry;
    if (delay) observedTimer = setTimeout(flushObserved, delay);
    else queueMicrotask(() => { if (observed === entry) flushObserved(); });
  }
  const inFlight = new Set();
  function perform(label, tab, work, mergeKey = '') {
    const job = performRaw(label, tab, work, mergeKey);
    inFlight.add(job);
    job.then(() => inFlight.delete(job), () => inFlight.delete(job));
    return job;
  }
  async function whenIdle() {
    while (inFlight.size) await Promise.allSettled([...inFlight]);
  }
  async function performRaw(label, tab, work, mergeKey = '') {
    if (!enabled || restoring || silentDepth) return work();
    if (active) return work();
    const entry = observed || newEntry(label, tab);
    const destination = tab || currentTab();
    if (destination) entry.tabId = destination.id;
    clearObserved();
    entry.label = label;
    entry.doneAt = 0;
    entry.mergeKey = mergeKey || entry.mergeKey || '';
    if (entry.mergeKey) entry.mergeAt = Date.now();
    if (tab) entry.tabId = tab.id;
    active = entry;
    try { return await work(); }
    finally {
      active = null;
      finish(entry);
      queueMicrotask(drainUIWork);
    }
  }
  function recordUI(label, tab, work) {
    if (!enabled || restoring || silentDepth || active || observed) return work();
    const entry = newEntry(label, tab);
    let result;
    try { result = work(); }
    catch (e) { finish(entry); throw e; }
    if (result && typeof result.then === 'function') {
      return Promise.resolve(result).then(value => { finish(entry); return value; }, e => { finish(entry); throw e; });
    }
    finish(entry);
    return result;
  }
  function observedUI(label, tab, work) {
    if (!enabled || restoring || silentDepth || busy || active) return work();
    if (!observed) {
      observed = newEntry(label, tab);
      observed.mergeKey = `ui:${tab && tab.id || activeTabId}`;
      observedTimer = setTimeout(flushObserved, 400);
    }
    observed.label = label;
    if (tab) observed.tabId = tab.id;
    return work();
  }
  function observedAsyncUI(label, tab, work) {
    if (!enabled || restoring || silentDepth || busy || active) return work();
    if (!observed) {
      observed = newEntry(label, tab);
      observed.mergeKey = `ui:${tab && tab.id || activeTabId}`;
      observedTimer = setTimeout(flushObserved, 2500);
    }
    clearTimeout(observedTimer);
    observedTimer = setTimeout(flushObserved, 2500);
    observed.label = label;
    if (tab) observed.tabId = tab.id;
    return work().then(value => { if (observed) flushObserved(); return value; }, e => { if (observed) flushObserved(); throw e; });
  }
  async function recordUIWork(label, tab, work) {
    if (!enabled || restoring || silentDepth || active) return work();
    const entry = observed || newEntry(label, tab);
    const destination = tab || currentTab();
    if (destination) entry.tabId = destination.id;
    clearObserved();
    entry.label = label;
    entry.doneAt = 0;
    pendingUI++;
    active = entry;
    try { return await work(); }
    finally {
      active = null;
      pendingUI--;
      finish(entry);
      queueMicrotask(drainUIWork);
    }
  }
  async function drainUIWork() {
    while (undoQueue.length && enabled && !restoring && !silentDepth && !active) {
      const { resolve, reject, direction } = undoQueue.shift();
      try { resolve(await travel(direction)); }
      catch (e) { reject(e); }
    }
  }
  async function noteBefore(store, id) {
    if (!active) return;
    const entry = active;
    if (!entry.before[store]) entry.before[store] = {};
    const key = String(id);
    if (Object.prototype.hasOwnProperty.call(entry.before[store], key)) return;
    entry.before[store][key] = clone(await DB.get(store, id));
  }
  function noteAfter(store, id, value) {
    if (!active) return;
    if (!active.after[store]) active.after[store] = {};
    active.after[store][String(id)] = clone(value);
  }
  async function write(store, id, value, work) {
    if (!tracks(store, id)) return work();
    return perform(labelFor(store), null, async () => {
      await noteBefore(store, id);
      const result = await work();
      noteAfter(store, id, value);
      return result;
    });
  }
  async function remove(store, id, work) {
    if (!tracks(store, id)) return work();
    return perform('حذف ' + ({ meta:'بيانات', scans:'صورة' }[store] || 'سجل'), null, async () => {
      await noteBefore(store, id);
      const result = await work();
      noteAfter(store, id, null);
      return result;
    });
  }
  async function clearStore(store, work) {
    if (!tracks(store, '')) return work();
    return perform('مسح ' + store, null, async () => {
      const rows = await DB.all(store);
      for (const row of rows) await noteBefore(store, row.id);
      const result = await work();
      for (const row of rows) noteAfter(store, row.id, null);
      return result;
    });
  }
  async function bulk(store, rows, work) {
    if (!tracks(store, '')) return work();
    return perform('استيراد ' + store, null, async () => {
      for (const row of rows) await noteBefore(store, row.id);
      const result = await work();
      for (const row of rows) noteAfter(store, row.id, row);
      return result;
    });
  }
  function silent(work) {
    silentDepth++;
    try {
      const result = work();
      if (result && typeof result.then === 'function') return result.finally(() => { silentDepth--; });
      silentDepth--;
      return result;
    } catch (e) { silentDepth--; throw e; }
  }
  function silentCall(work) {
    silentDepth++;
    try { return work(); }
    finally { silentDepth--; }
  }
  async function reloadState() {
    const loaded = await Promise.all(STATE_STORES.map(store => DB.all(store)));
    STATE_STORES.forEach((store, i) => { state[store] = loaded[i]; });
    const settings = await DB.all('settings');
    state.settings = settings.find(row => row.id === 'app') || state.settings;
  }
  async function applyRows(target) {
    const syncJobs = [];
    const now = Date.now();
    for (const [store, rows] of Object.entries(target)) {
      for (const [id, value] of Object.entries(rows)) {
        const queued = await DB.all('outbox');
        for (const entry of queued) if (entry.store === store && String(entry.docId) === id) await DB.del('outbox', entry.id);
        if (store === 'products' && value != null) {
          await save('products', clone(value), { stocktake: !!target.stocktakes });
          continue;
        }
        const doc = value == null ? { id, deleted: true, updatedAt: now } : clone(value);
        if (store === 'stocktakes' && value != null) {
          doc.updatedAt = now;
          (doc.lines || []).forEach(line => { line.updatedAt = now; if (line.counted) line.countRevision = `history:${now}:${uid()}`; });
          Object.keys(doc.removedLines || {}).forEach(key => { doc.removedLines[key] = now; });
        }
        if (value == null) await DB.del(store, id);
        else await DB.put(store, doc);
        if (store === 'meta') continue;
        if (typeof Sync !== 'undefined' && Sync.push) syncJobs.push(Sync.push(store, doc));
      }
    }
    await reloadState();
    if (target.meta) {
      try { if (typeof AIHub !== 'undefined' && AIHub.restoreMeta) await AIHub.restoreMeta(target.meta); } catch (_) {}
      try { if (typeof KeyPool !== 'undefined' && KeyPool.restoreMeta) await KeyPool.restoreMeta(target.meta); } catch (_) {}
      try { if (typeof InvoiceScanner !== 'undefined' && InvoiceScanner.restoreMeta) await InvoiceScanner.restoreMeta(target.meta); } catch (_) {}
    }
    await Promise.allSettled(syncJobs);
  }
  async function restoreUI(snapshot, entry) {
    const root = document.getElementById('content');
    const modalRoot = document.getElementById('modal-root');
    const app = document.getElementById('app');
    const loginScreen = document.getElementById('login-screen');
    const loggedIn = snapshot.loggedIn !== false;
    if (typeof state !== 'undefined') state.session = snapshot.sessionId ?? null;
    if (loggedIn) {
      if (app) app.classList.remove('hidden');
      if (loginScreen) loginScreen.classList.add('hidden');
    } else {
      if (app) app.classList.add('hidden');
      if (loginScreen) loginScreen.classList.remove('hidden');
    }
    if (typeof applyTheme === 'function' && snapshot.theme) applyTheme(snapshot.theme);
    if (modalRoot) modalRoot.innerHTML = '';
    try { (typeof tabs !== 'undefined' ? tabs : []).forEach(tab => disposeTab(tab, false)); } catch (_) {}
    for (const tab of typeof tabs !== 'undefined' ? tabs : []) {
      if (tab.type === 'stocktake' && window.Stocktake && Stocktake.discardView) Stocktake.discardView(tab);
    }
    clearTimeout(observedTimer);
    observed = null;
    if (root) root.innerHTML = '';
    tabs = [];
    activeTabId = null;
    state.customerId = snapshot.customerId;
    for (const saved of snapshot.tabs || []) {
      const tab = {
        id: saved.id, type: saved.type, title: saved.title, icon: saved.icon,
        props: unpack(saved.props || {}), state: unpack(saved.state || {})
      };
      tab.el = h('div', { class: 'tab-pane', dataset: { tab: tab.id } });
      root.append(tab.el);
      tabs.push(tab);
      renderTabContent(tab);
    }
    renderTabStrip();
    const focus = (snapshot.tabs || []).some(tab => tab.id === entry.tabId) ? entry.tabId : snapshot.activeTabId;
    if (focus && tabs.some(tab => tab.id === focus)) activateTab(focus, true);
    for (const saved of snapshot.tabs || []) {
      const tab = tabs.find(t => t.id === saved.id);
      if (!tab || !saved.module) continue;
      try {
        if (tab.type === 'stocktake' && window.Stocktake && Stocktake.restore) await Stocktake.restore(tab, unpack(saved.module));
        else if (tab.type === 'mreport' && window.MaterialReport && MaterialReport.restore) await MaterialReport.restore(tab, unpack(saved.module));
        else if (tab.type === 'scanner' && window.InvoiceScanner && InvoiceScanner.restore) await InvoiceScanner.restore(unpack(saved.module));
      } catch (e) { console.warn('history module restore:', e); }
    }
    if (snapshot.quickEntry !== undefined && window.QuickEntry && QuickEntry.restore) {
      await QuickEntry.restore(unpack(snapshot.quickEntry));
    }
    const restoredModals = new Map();
    for (const node of snapshot.modalNodes || []) {
      if (!modalRoot || !node || node.dataset.historySettled === '1' || node.classList.contains('qe-stage')) continue;
      modalRoot.append(node);
      restoredModals.set(node.dataset.historyModalId, node);
    }
    for (const saved of snapshot.modals || []) {
      const modal = restoredModals.get(saved.id);
      if (!modal) continue;
      const nodes = [...modal.querySelectorAll('input:not([type=password]):not([type=file]),select,textarea,[contenteditable="true"]')];
      (saved.fields || []).forEach(field => {
        const node = nodes[field.index];
        if (!node || node.tagName !== field.tag || node.type !== field.type) return;
        if (node.isContentEditable) node.textContent = field.text;
        else node.value = field.value;
        if (node.dataset.historyField !== undefined) node.dataset.historyValue = field.value;
        if ('checked' in node) node.checked = field.checked;
        if (node.tagName === 'SELECT' && field.selected >= 0) node.selectedIndex = field.selected;
      });
      const hosts = [...modal.querySelectorAll('.tbl-scroll,.page-body,.side-body,.cart-viewport,.st-table-scroll,.wx-scroll')];
      (saved.scroll || []).forEach((savedScroll, i) => {
        if (!hosts[i] || String(hosts[i].className) !== savedScroll.cls) return;
        hosts[i].scrollTop = savedScroll.top;
        hosts[i].scrollLeft = savedScroll.left;
      });
    }
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    for (const saved of snapshot.tabs || []) {
      const tab = tabs.find(t => t.id === saved.id);
      if (!tab || !tab.el) continue;
      if (!saved.module && typeof renderTabContent === 'function') renderTabContent(tab);
      const nodes = [...tab.el.querySelectorAll('input:not([type=password]):not([type=file]),select,textarea,[contenteditable="true"]')];
      (saved.fields || []).forEach(field => {
        const node = nodes[field.index];
        if (!node || node.tagName !== field.tag || node.type !== field.type) return;
        if (node.isContentEditable) node.textContent = field.text;
        else node.value = field.value;
        if (node.dataset.historyField !== undefined) node.dataset.historyValue = field.value;
        if ('checked' in node) node.checked = field.checked;
        if (node.tagName === 'SELECT' && field.selected >= 0) node.selectedIndex = field.selected;
      });
      const hosts = [...tab.el.querySelectorAll('.tbl-scroll,.page-body,.side-body,.cart-viewport,.st-table-scroll,.wx-scroll')];
      (saved.scroll || []).forEach((savedScroll, i) => {
        if (!hosts[i] || String(hosts[i].className) !== savedScroll.cls) return;
        hosts[i].scrollTop = savedScroll.top;
        hosts[i].scrollLeft = savedScroll.left;
      });
    }
    renderSideNav();
    renderTopbar();
    if (!loggedIn && typeof renderLogin === 'function') { renderLogin(); tickLoginClock(); }
  }
  async function travel(direction) {
    if (!enabled || busy || restoring) return false;
    flushObserved();
    if (active || pendingUI) return new Promise(resolve => { undoQueue.push({ resolve, direction }); });
    refreshFuture();
    const entry = direction === 'undo' ? past[past.length - 1] : future[future.length - 1];
    if (!entry) return false;
    const target = direction === 'undo' ? entry.before : entry.after;
    const targetUI = direction === 'undo' ? entry.beforeUI : entry.afterUI;
    busy = true; restoring = true; revision++;
    let restored = false;
    try {
      if (direction === 'undo') { past.pop(); future.push(entry); }
      else { future.pop(); past.push(entry); }
      await applyRows(target);
      try { await restoreUI(targetUI, entry); }
      catch (error) {
        await applyRows(direction === 'undo' ? entry.after : entry.before);
        throw error;
      }
      restored = true;
      return true;
    } catch (e) {
      console.error('history restore:', e);
      if (!restored) {
        if (direction === 'undo') { future = future.filter(x => x !== entry); past.push(entry); }
        else { past = past.filter(x => x !== entry); future.push(entry); }
      }
      if (typeof toast === 'function') toast('تعذّر استرجاع الحركة: ' + ((e && e.message) || e), 'r');
      return false;
    } finally {
      restoring = false; busy = false;
      if (entry) {
        if (direction === 'undo' && restored) resumeFuture(entry);
        else if (direction === 'redo' && !restored) past = past.filter(other => other !== entry);
      }
    }
  }
  function queueUndo(direction) {
    if (busy || restoring) return;
    if (active || pendingUI) {
      travel(direction).catch(() => {});
      return;
    }
    travel(direction).catch(() => {});
  }
  const undo = () => travel('undo');
  const redo = () => travel('redo');
  function reset() { past = []; future = []; active = null; clearObserved(); undoQueue.length = 0; revision++; }
  function setEnabled(value) { enabled = !!value; if (!enabled) reset(); else queueMicrotask(drainUIWork); }
  const refreshFuture = () => {};
  const resumeFuture = entry => {};

  document.addEventListener('click', e => {
    if (e.target && e.target.closest && e.target.closest('.ds-stage, #markolo-panel')) return;
    const target = e.target && e.target.closest ? e.target : null;
    // التنقّل وحده لا يجب أن يستهلك حركة تراجع خاصة بتعديل البيانات.
    if (target && (target.closest('.side-tab') || target.closest('.nav-item'))) return;
    const strip = target && target.closest('.tab');
    if (strip && !target.closest('.tab-close')) return;
    if (target && target.closest('.tab-close')) {
      const index = strip && strip.parentElement ? [...strip.parentElement.children].indexOf(strip) : -1;
      const closing = index >= 0 && typeof tabs !== 'undefined' ? tabs[index] : null;
      if (closing && closing.type === 'stocktake' && window.Stocktake && Stocktake.needsFlush && Stocktake.needsFlush(closing)) return;
    }
    observe('تعديل الواجهة', null);
  }, true);
  document.addEventListener('change', e => {
    if (e.target && e.target.closest && e.target.closest('.ds-stage, #markolo-panel')) return;
    observe('تغيير خيار', null);
  }, true);
  document.addEventListener('beforeinput', e => {
    if (e.target && e.target.closest && e.target.closest('.ds-stage, #markolo-panel')) return;
    if (e.target && ['checkbox','radio','button','submit','file'].includes(e.target.type)) return;
    observe('تعديل إدخال', null, 400);
  }, true);
  document.addEventListener('input', e => {
    if (e.target && e.target.closest && e.target.closest('.ds-stage, #markolo-panel')) return;
    if (e.target && ['checkbox','radio','button','submit','file'].includes(e.target.type)) return;
    observe('تعديل إدخال', null, 400);
  }, true);

  document.addEventListener('keydown', e => {
    if (!enabled || restoring || busy || e.repeat) return;
    const ae = document.activeElement;
    if (ae && ae.closest && ae.closest('.ds-stage, #markolo-panel')) return;
    const key = e.code === 'KeyZ' ? 'z' : e.code === 'KeyY' ? 'y' : String(e.key || '').toLowerCase();
    if (e.ctrlKey && !e.metaKey && !e.altKey && ['z','y'].includes(key)) {
      e.preventDefault();
      if (key === 'z' && !e.shiftKey) queueUndo('undo');
    else if (key === 'y' || key === 'z' && e.shiftKey) queueUndo('redo');
      return;
    }
    observe('اختصار لوحة المفاتيح', null, 400);
  }, true);

  return {
    perform, whenIdle, recordUI, recordUIWork, write, remove, clearStore, bulk, silent, silentCall, undo, redo, reset, setEnabled,
    reloadState, flush: flushObserved, observe, observedUI, observedAsyncUI,
    canUndo: () => past.length > 0, canRedo: () => future.length > 0,
    running: () => busy || restoring || !!active || pendingUI > 0,
    counts: () => ({ past: past.length, future: future.length }),
    labels: () => ({ undo: past[past.length - 1]?.label || '', redo: future[future.length - 1]?.label || '' })
  };
})();
