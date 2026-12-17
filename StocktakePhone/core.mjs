export function array(value) {
  return (Array.isArray(value) ? value : value && typeof value === 'object' ? Object.values(value) : [])
    .filter(item => item != null);
}

export function round(n) {
  const value = Number(n);
  return Number.isFinite(value) ? Math.round(value * 100) / 100 : 0;
}

const digits = text => String(text).replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
  .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06f0));

export function parseQuantity(text) {
  if (typeof text === 'number') return Number.isFinite(text) && text >= 0 ? text : null;
  if (typeof text !== 'string') return null;
  const value = digits(text).trim().replace(/٫/g, '.');
  if (!/^(?:\d+|\d{1,3}(?:[,٬]\d{3})+)(?:\.\d+)?$|^\.\d+$/.test(value)) return null;
  const number = Number(value.replace(/[,٬]/g, ''));
  return Number.isFinite(number) && number >= 0 ? number : null;
}

export function normalize(text) {
  return digits(text ?? '').toLowerCase().replace(/[\u064b-\u065f\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/[ىيئی]/g, 'ي').replace(/ؤ/g, 'و')
    .replace(/ة/g, 'ه').replace(/ک/g, 'ك').replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ').trim();
}

const nameKey = name => String(name || '').normalize('NFKC').toLowerCase().replace(/[\u064b-\u065f\u0670\u0640\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/\s+/g, ' ').trim();
export function pharmacistName(value) {
  if (typeof value !== 'string') fail('name', 'Enter the pharmacist name.');
  const name = value.normalize('NFKC').replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim();
  if (name.length > 60 || (name.match(/\p{L}/gu) || []).length < 2 || !/^[\p{L}\p{M}\p{N} ._'’-]+$/u.test(name)) fail('name', 'Enter a pharmacist name of 2 to 60 characters.');
  const key = nameKey(name);
  return { name, key };
}

export async function pharmacistIdentity(accountId, value, deviceId) {
  const { name, key } = pharmacistName(value);
  const bytes = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([accountId, key])));
  return { id: accountId, name, pharmacistKey: key, cartId: `ph-${[...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('')}`, deviceId };
}

const tokens = text => normalize(text).split(' ').filter(Boolean)
  .map(word => word.length > 3 && word.startsWith('ال') ? word.slice(2) : word);
const keyboard = [
  ['q', 'ض'], ['w', 'ص'], ['e', 'ث'], ['r', 'ق'], ['t', 'ف'], ['y', 'غ'], ['u', 'ع'],
  ['i', 'ه'], ['o', 'خ'], ['p', 'ح'], ['[', 'ج'], [']', 'د'], ['a', 'ش'], ['s', 'س'],
  ['d', 'ي'], ['f', 'ب'], ['g', 'ل'], ['h', 'ا'], ['j', 'ت'], ['k', 'ن'], ['l', 'م'],
  [';', 'ك'], ["'", 'ط'], ['z', 'ئ'], ['x', 'ء'], ['c', 'ؤ'], ['v', 'ر'], ['b', 'لا'],
  ['n', 'ى'], ['m', 'ة'], [',', 'و'], ['.', 'ز'], ['/', 'ظ'],
];
const toArabic = new Map(keyboard), toEnglish = new Map(keyboard.map(([a, b]) => [b, a]));
function flipKeyboard(text) {
  const raw = String(text).toLowerCase();
  if (/[a-z]/.test(raw)) return [...raw].map(c => toArabic.get(c) || c).join('');
  return [...raw.replace(/لا/g, 'b')].map(c => toEnglish.get(c) || c).join('');
}

function distance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before = null, previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      let n = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) n = Math.min(n, before[j - 2] + 1);
      current.push(n);
    }
    before = previous;
    previous = current;
  }
  return previous[b.length];
}

function wordScore(query, word, fuzzy) {
  if (word === query) return 100;
  if (word.startsWith(query)) return 80;
  if (word.includes(query)) return 60;
  if (!fuzzy || query.length < 3 || word.length < 3) return 0;
  const max = query.length <= 5 ? 1 : 2;
  const error = Math.min(distance(query, word, max), distance(query, word.slice(0, query.length), max),
    distance(query, word.slice(0, query.length + 1), max));
  return error <= max ? 40 - error * 10 : 0;
}

export function createSearch(products) {
  const indexed = array(products).filter(p => p && !p.deleted).map((product, index) => ({
    product, index,
    brand: tokens(product.brandName).join(' '),
    fields: [['brandName', 1], ['scientificName', .85], ['dose', .65], ['company', .6], ['form', .6]]
      .map(([field, weight]) => [tokens(product[field]), weight]),
    barcodes: array(product.barcodes).map(b => digits(b).trim().toLowerCase()),
  }));
  function score(item, queryTokens, fuzzy) {
    let total = 0;
    for (const query of queryTokens) {
      let best = 0;
      for (const [words, weight] of item.fields) for (const word of words) best = Math.max(best, wordScore(query, word, fuzzy) * weight);
      if (!best) return 0;
      total += best;
    }
    const phrase = queryTokens.join(' ');
    return total + (item.brand === phrase ? 140 : item.brand.startsWith(phrase) ? 70 : 0);
  }
  return (query, limit = 10) => {
    const raw = digits(query ?? '').trim().toLowerCase();
    if (raw.length < 2) return [];
    const count = Number.isFinite(Number(limit)) ? Math.max(0, Math.floor(Number(limit))) : 10;
    const normal = tokens(raw), flipped = tokens(flipKeyboard(raw));
    const matches = [];
    for (const item of indexed) {
      const exactBarcode = item.barcodes.includes(raw);
      let value = exactBarcode ? 100000 : item.barcodes.some(b => b.includes(raw)) ? 500 : 0;
      if (normal.length) value = Math.max(value, score(item, normal, false));
      if (!value && flipped.length) value = score(item, flipped, false) * .8;
      if (!value && raw.length >= 3 && normal.length) value = score(item, normal, true) * .5;
      if (value) matches.push({ item, value });
    }
    return matches.sort((a, b) => b.value - a.value || a.item.index - b.item.index).slice(0, count).map(m => m.item.product);
  };
}

const unitsOf = p => array(p?.units).filter(u => u && typeof u === 'object');
const factor = (units, index = 0) => units.slice(index).reduce((total, unit) => {
  const n = Number(unit.perNext);
  return total * (Number.isFinite(n) && n > 0 ? n : 1);
}, 1);
export function costBase(p) { return round((Number(p?.purchasePriceTop) || 0) / (factor(unitsOf(p)) || 1)); }
export function smallUnit(p) { return String(unitsOf(p).at(-1)?.name || 'وحدة'); }
export function packing(p) {
  const units = unitsOf(p), small = smallUnit(p);
  return units.slice(0, -1).map((unit, index) => {
    const direct = Number(unit.perNext) > 0 ? Number(unit.perNext) : 1;
    const total = factor(units, index), next = String(units[index + 1]?.name || small);
    return direct !== total ? `${unit.name || 'وحدة'} = ${direct} ${next} (${total} ${small})`
      : `${unit.name || 'وحدة'} = ${total} ${small}`;
  }).join(' • ');
}

const monthValid = text => /^\d{4}-(0[1-9]|1[0-2])$/.test(text) && !text.startsWith('0000');
export function expiries(p) {
  const result = array(p?.batches).filter(b => b && typeof b === 'object').map((b, index) => ({
    id: b.id && b.id !== '*' ? b.id : `st-exp-${p.id}-${index}`,
    expiry: String(b.expiry || '').slice(0, 7), qtyBase: Math.max(0, round(b.qtyBase)),
  })).filter(b => monthValid(b.expiry));
  const legacy = String(p?.expiry || '').slice(0, 7);
  if (!result.length && monthValid(legacy)) result.push({ id: `st-exp-${p.id}-legacy`, expiry: legacy, qtyBase: Math.max(0, round(p.stockBase)) });
  return result.sort((a, b) => a.expiry.localeCompare(b.expiry));
}

const clone = value => value == null || typeof value !== 'object' ? value
  : Array.isArray(value) ? value.map(clone) : Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)]));
const mapOf = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const time = line => Math.max(Number(line.updatedAt) || 0, Number(line.countedAt) || 0, Number(line.appliedAt) || 0);
const cartOf = (doc, line) => String(line.cartId || doc.createdByDevice || 'legacy');
const keyOf = line => `${line.cartId}|${line.productId}`;
const claimed = line => !!line.counted && line.actualQty != null;
const validCount = line => claimed(line) && parseQuantity(line.actualQty) != null;
function newer(a, b) {
  return time(a) !== time(b) ? time(a) > time(b)
    : (Number(a.appliedAt) || 0) !== (Number(b.appliedAt) || 0) ? (Number(a.appliedAt) || 0) > (Number(b.appliedAt) || 0)
      : (Number(a.countedAt) || 0) !== (Number(b.countedAt) || 0) ? (Number(a.countedAt) || 0) > (Number(b.countedAt) || 0)
        : String(a.cartId).localeCompare(String(b.cartId)) > 0;
}
function combine(a, b) {
  const latest = newer(a, b) ? a : b, older = latest === a ? b : a;
  const merged = { ...older, ...latest };
  if (claimed(older) && !latest.counted && !Number(latest.countedAt)) {
    for (const key of ['actualQty', 'counted', 'countedAt', 'countedById', 'countedByName', 'countedByDevice', 'systemAtCount']) {
      if (key in older) merged[key] = older[key];
    }
  }
  if ((Number(older.appliedAt) || 0) > (Number(latest.appliedAt) || 0)) {
    for (const key of Object.keys(older).filter(key => key.startsWith('applied'))) merged[key] = clone(older[key]);
    if (!merged.appliedMovementBase && older.appliedActual != null) merged.appliedMovementBase = { actual: older.appliedActual, keys: clone(older.movementBase?.keys || array(older.saleEvents).filter(event => event.handled).map(event => event.key)) };
  }
  const events = new Map(), unkeyed = [];
  for (const event of [...array(older.saleEvents), ...array(latest.saleEvents)]) {
    if (!event || typeof event !== 'object') continue;
    if (!event.key) { unkeyed.push(event); continue; }
    const previous = events.get(event.key);
    if (!previous) events.set(event.key, event);
    else {
      const previousWins = previous.handled && !event.handled || previous.handled && event.handled && (Number(previous.handledAt) || 0) > (Number(event.handledAt) || 0);
      events.set(event.key, previousWins ? { ...event, ...previous } : { ...previous, ...event });
    }
  }
  merged.saleEvents = [...events.values(), ...unkeyed];
  return merged;
}

export function visibleLines(doc) {
  if (!doc) return [];
  const selected = new Map(), removed = mapOf(doc.removedLines);
  for (const source of array(doc.lines)) {
    if (!source || !source.productId) continue;
    const line = clone(source);
    line.cartId = cartOf(doc, line);
    if (mapOf(doc.carts)[line.cartId]?.deletedAt) continue;
    line.updatedAt = time(line);
    line.saleEvents = array(line.saleEvents);
    for (const key of ['expiryDates', 'pendingExpiries']) if (key in line) line[key] = array(line[key]);
    const key = keyOf(line);
    if ((Number(removed[key]) || 0) > time(line)) continue;
    selected.set(key, selected.has(key) ? combine(selected.get(key), line) : line);
  }
  const groups = new Map();
  for (const line of selected.values()) {
    const group = groups.get(String(line.productId)) || [];
    group.push(line);
    groups.set(String(line.productId), group);
  }
  for (const group of groups.values()) {
    const countTime = line => Number(line.countedAt) || Number(line.updatedAt) || Number.MAX_SAFE_INTEGER;
    const winner = group.filter(claimed).sort((a, b) => countTime(a) - countTime(b) || time(b) - time(a) || String(a.cartId).localeCompare(String(b.cartId)))[0];
    for (const line of group) {
      if (winner && line !== winner) {
        line.counted = false;
        line.lockedFrom = winner.cartId;
        line.lockedFromName = winner.countedByName || winner.cartName || '';
        line.lockedAt = winner.countedAt || winner.updatedAt;
      } else {
        delete line.lockedFrom;
        delete line.lockedFromName;
        delete line.lockedAt;
      }
    }
  }
  for (const line of selected.values()) {
    const base = line.movementBase;
    if (!base || !line.counted || line.actualQty == null) continue;
    const known = new Set(array(base.keys));
    const delta = line.saleEvents.reduce((sum, event) => sum + (event.action === 'auto' && !known.has(event.key) ? Number(event.deltaBase) || 0 : 0), 0);
    const before = line.actualQty;
    line.actualQty = round(Math.max(0, base.actual + delta));
    line.systemAtCount = round(Math.max(0, base.system + delta));
    const applied = line.appliedMovementBase || (base.applied == null ? null : { actual: base.applied, keys: [...known] });
    if (applied) {
      const appliedKeys = new Set(array(applied.keys));
      const appliedDelta = line.saleEvents.reduce((sum, event) => sum + (event.action === 'auto' && !appliedKeys.has(event.key) ? Number(event.deltaBase) || 0 : 0), 0);
      line.appliedActual = round(Math.max(0, applied.actual + appliedDelta));
    }
    if (Math.abs(before - line.actualQty) > 0.005) {
      line.pendingExpiries = [];
      line.pendingExpirySet = false;
      line.batchPromptKey = '';
    }
  }
  return [...selected.values()];
}

export function ownLines(doc, cartId) { return visibleLines(doc).filter(line => line.cartId === String(cartId)); }
export function ownerOf(doc, productId) { return visibleLines(doc).find(line => String(line.productId) === String(productId) && claimed(line)) || null; }
export function summary(doc, products, cartId) {
  const available = new Map(array(products).filter(p => p && !p.deleted).map(p => [String(p.id), p]));
  const selected = new Map();
  for (const line of visibleLines(doc)) {
    if (!available.has(String(line.productId))) continue;
    const previous = selected.get(String(line.productId));
    if (!previous || claimed(line) && !claimed(previous)) selected.set(String(line.productId), line);
  }
  let counted = 0, purchase = 0, shortage = 0, surplus = 0, mine = 0;
  for (const line of selected.values()) {
    if (!validCount(line)) continue;
    counted++;
    if (line.cartId === String(cartId)) mine++;
    const cost = costBase(available.get(String(line.productId))), actual = round(line.actualQty);
    const diff = round(actual - round(line.systemAtCount));
    purchase += actual * cost;
    shortage += Math.max(0, -diff) * cost;
    surplus += Math.max(0, diff) * cost;
  }
  return { total: selected.size, counted, purchase: round(purchase), shortage: round(shortage), surplus: round(surplus),
    ...(cartId == null ? {} : { mine }) };
}

function fail(code, message) { throw Object.assign(new Error(message), { code }); }
function draft(doc) {
  if (!doc || typeof doc !== 'object') fail('missing', 'Open an annual draft in the main application first.');
  if (doc.deleted || doc.type !== 'annual' || doc.status !== 'draft') fail('closed', 'This annual stocktake is not an open draft.');
  const next = clone(doc);
  next.lines = visibleLines(doc);
  next.carts = clone(mapOf(doc.carts));
  next.removedLines = clone(mapOf(doc.removedLines));
  return next;
}
function identityOf(identity) {
  if (!identity || !String(identity.id || '').trim() || !String(identity.cartId || '').trim()
    || /[.#$\[\]/|\u0000-\u001f\u007f]/.test(String(identity.cartId))) fail('invalid', 'An account and an isolated device cart are required.');
  return { id: String(identity.id), name: String(identity.name || ''), cartId: String(identity.cartId),
    ...(identity.pharmacistKey ? { pharmacistKey: pharmacistName(identity.name).key, deviceId: String(identity.deviceId || identity.cartId) } : {}) };
}
function timestamp(doc, line, key, now) {
  const number = Number(now);
  if (!Number.isFinite(number) || number <= 0) fail('invalid', 'A valid save timestamp is required.');
  const next = Math.max(number, (Number(doc.updatedAt) || 0) + 1, (line ? time(line) : 0) + 1, (Number(doc.removedLines[key]) || 0) + 1);
  if (!Number.isSafeInteger(Math.ceil(next))) fail('invalid', 'Save timestamp is out of range.');
  return Math.ceil(next);
}
function touch(doc, identity, at) {
  const old = Object.hasOwn(doc.carts, identity.cartId) ? doc.carts[identity.cartId] : {};
  if (old?.deletedAt) fail('removed', 'The manager removed this cart from the annual draft.');
  doc.carts = { ...doc.carts, [identity.cartId]: { ...old, id: identity.cartId, deviceId: identity.deviceId || identity.cartId,
    userId: identity.id, name: old.pharmacistKey ? old.name : identity.name,
    ...(identity.pharmacistKey ? { pharmacistKey: identity.pharmacistKey, source: 'phone' } : {}),
    updatedAt: Math.max(at, (Number(old?.updatedAt) || 0) + 1) } };
  doc.updatedAt = Math.max(at, doc.carts[identity.cartId].updatedAt);
}
function assertOwner(doc, productId, identity) {
  const owner = doc.lines.find(line => String(line.productId) === String(productId) && claimed(line));
  if (owner && owner.cartId !== identity.cartId) fail('locked', `This product was counted by ${owner.countedByName || owner.cartName || owner.cartId}.`);
}
function allocation(entries, quantity) {
  if (!Array.isArray(entries)) fail('expiries', 'Expiry allocation must be an array.');
  const clean = entries.map(entry => {
    const qty = parseQuantity(entry?.qtyBase);
    if (!entry || !monthValid(String(entry.expiry || '')) || qty == null || !Number.isFinite(qty * 100)) fail('expiries', 'Use valid YYYY-MM expiry months and nonnegative batch quantities.');
    return { ...clone(entry), id: entry.id && entry.id !== '*' ? entry.id : '*', expiry: String(entry.expiry), qtyBase: round(qty) };
  });
  const sum = clean.reduce((total, entry) => total + entry.qtyBase, 0), total = round(sum);
  if (!Number.isFinite(sum * 100) || Math.abs(total - quantity) > .05 + 1e-9 || !clean.length && quantity !== 0) {
    fail('expiries', 'Allocated batch quantities must equal the counted quantity (within 0.05).');
  }
  return clean.sort((a, b) => a.expiry.localeCompare(b.expiry));
}

export function registerMutation(doc, identity, previousCartId = '', now = Date.now()) {
  const next = draft(doc), person = identityOf(identity), named = pharmacistName(person.name);
  if (!person.pharmacistKey || named.key !== person.pharmacistKey) fail('name', 'A named pharmacist cart is required.');
  const existing = next.carts[person.cartId];
  if (existing && (existing.userId !== person.id || existing.pharmacistKey !== person.pharmacistKey)) fail('account', 'This cart belongs to another pharmacist.');
  if (existing) person.name = existing.name;
  let at = timestamp(next, null, person.cartId, now);
  const previous = previousCartId && previousCartId !== person.cartId ? next.carts[previousCartId] : null;
  if (previous && previous.userId === person.id && !previous.migratedTo && pharmacistName(previous.name).key === person.pharmacistKey) {
    const oldLines = next.lines.filter(line => line.cartId === previousCartId);
    at = Math.max(at, ...oldLines.map(line => time(line) + 1));
    next.lines = next.lines.filter(line => line.cartId !== previousCartId);
    for (const line of oldLines) {
      next.removedLines[keyOf(line)] = at;
      const moved = { ...line, cartId: person.cartId, cartName: person.name, updatedAt: at };
      const index = next.lines.findIndex(item => keyOf(item) === keyOf(moved));
      if (index < 0) next.lines.push(moved); else next.lines[index] = combine(next.lines[index], moved);
    }
    next.carts[previousCartId] = { ...previous, migratedTo: person.cartId, updatedAt: at };
    next.lines = visibleLines(next);
  }
  touch(next, person, at);
  return next;
}

export function countMutation(doc, product, identity, quantity, entries = null, now = Date.now()) {
  const next = draft(doc), person = identityOf(identity), parsed = parseQuantity(quantity);
  if (next.carts[person.cartId]?.pharmacistKey) person.name = next.carts[person.cartId].name;
  if (!product || !product.id || product.deleted) fail('removed', 'This product is no longer available.');
  if (/[.#$\[\]/|\u0000-\u001f\u007f]/.test(String(product.id)) || parsed == null || !Number.isFinite(parsed * 100)) fail('invalid', 'Enter a nonnegative, finite quantity.');
  assertOwner(next, product.id, person);
  let line = next.lines.find(item => String(item.productId) === String(product.id) && item.cartId === person.cartId);
  const key = `${person.cartId}|${product.id}`;
  // A save begun before deletion must not resurrect the removed row on retry.
  if (!line && (Number(next.removedLines[key]) || 0) >= Number(now)) fail('removed', 'This cart row was removed after the save began.');
  const at = timestamp(next, line, key, now), actual = round(parsed), wasCounted = line && claimed(line);
  const baseline = line?.appliedActual != null ? round(line.appliedActual) : wasCounted ? round(line.systemAtCount) : round(product.stockBase);
  const changed = !wasCounted || round(line.actualQty) !== actual;
  const pending = entries !== null ? allocation(entries, actual)
    : !changed && line.pendingExpirySet ? allocation(array(line.pendingExpiries), actual) : null;
  if (expiries(product).length > 1 && Math.abs(actual - baseline) > .005 && pending === null) {
    fail('expiries', 'Explicitly allocate the count across expiry batches before saving.');
  }
  if (!line) {
    line = { productId: product.id, cartId: person.cartId, saleEvents: [], expiryDates: [], pendingExpiries: [], pendingExpirySet: false };
    next.lines.push(line);
  }
  if (!wasCounted) { line.systemAtCount = round(product.stockBase); line.countedAt = at; }
  Object.assign(line, { cartName: person.name, counted: true, actualQty: actual, countedById: person.id,
    countedByName: person.name, countedByDevice: person.cartId, updatedAt: at });
  if (pending !== null) { line.pendingExpiries = pending; line.pendingExpirySet = true; }
  else if (changed) { line.pendingExpiries = []; line.pendingExpirySet = false; }
  delete line.lockedFrom;
  delete line.lockedFromName;
  delete line.lockedAt;
  if (changed) line.countRevision = `${person.cartId}:${at}:${actual}`;
  if (changed) line.movementBase = { actual, system: round(line.systemAtCount), applied: line.appliedActual == null ? null : round(line.appliedActual), keys: line.saleEvents.filter(event => event.handled).map(event => event.key) };
  touch(next, person, at);
  return next;
}

export function removeMutation(doc, productId, identity, now = Date.now()) {
  const next = draft(doc), person = identityOf(identity);
  const line = next.lines.find(item => String(item.productId) === String(productId) && item.cartId === person.cartId);
  if (!line) fail('removed', 'There is no live row in this device cart to remove.');
  if (Number(line.appliedAt) > 0 || line.appliedActual != null || line.appliedStock != null) fail('locked', 'A row already applied by the desktop cannot be removed on the phone.');
  const key = keyOf(line), at = timestamp(next, line, key, now);
  next.lines = next.lines.filter(item => keyOf(item) !== key);
  next.removedLines[key] = at;
  touch(next, person, at);
  return next;
}

function eventDelta(event) {
  let value = 0;
  if (event.deltaBase != null) value = Number(event.deltaBase);
  else if (event.afterBase != null && event.beforeBase != null) value = Number(event.afterBase) - Number(event.beforeBase);
  else if (event.saleId && event.qtyBase != null) value = -Number(event.qtyBase);
  if (!Number.isFinite(value)) fail('invalid', 'An inventory-change event has an invalid delta.');
  return value;
}
export function resolveEventsMutation(doc, productId, identity, expectedKeys, apply, now = Date.now()) {
  const next = draft(doc), person = identityOf(identity);
  assertOwner(next, productId, person);
  const line = next.lines.find(item => String(item.productId) === String(productId) && item.cartId === person.cartId);
  if (!line || !validCount(line)) fail('removed', 'A live counted row owned by this cart is required.');
  if (!Array.isArray(expectedKeys) || typeof apply !== 'boolean') fail('invalid', 'Explicitly review event keys and choose apply or ignore.');
  const events = array(line.saleEvents), pending = events.filter(event => event && !event.handled);
  const expected = new Set(expectedKeys.map(String)), current = new Set(pending.map(event => String(event.key || '')));
  if (!pending.length || current.has('') || current.size !== pending.length || expected.size !== expectedKeys.length || expected.size !== current.size || [...current].some(key => !expected.has(key))) {
    fail('events-changed', 'Pending inventory changes changed; review the current events again.');
  }
  const at = timestamp(next, line, keyOf(line), now), before = round(line.actualQty);
  if (apply) {
    const sum = pending.reduce((total, event) => total + eventDelta(event), 0);
    if (!Number.isFinite(sum * 100)) fail('invalid', 'Inventory-change delta is out of range.');
    const delta = round(sum), actual = Math.max(0, before + delta), system = Math.max(0, round(line.systemAtCount) + delta);
    if (!Number.isFinite(actual * 100) || !Number.isFinite(system * 100)) fail('invalid', 'Adjusted quantities are out of range.');
    line.actualQty = round(actual);
    line.systemAtCount = round(system);
    if (line.actualQty !== before) { line.pendingExpiries = []; line.pendingExpirySet = false; }
  }
  for (const event of pending) Object.assign(event, { handled: true, handledAt: at, action: apply ? 'applied' : 'ignored' });
  line.saleEvents = events;
  line.updatedAt = at;
  line.movementBase = { actual: round(line.actualQty), system: round(line.systemAtCount), applied: line.appliedActual == null ? null : round(line.appliedActual), keys: events.filter(event => event.handled).map(event => event.key) };
  touch(next, person, at);
  return next;
}
