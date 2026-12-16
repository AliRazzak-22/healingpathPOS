import test from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import { array, round, parseQuantity, normalize, createSearch, costBase, smallUnit, packing, expiries,
  visibleLines, ownLines, ownerOf, summary, countMutation, removeMutation, resolveEventsMutation,
  pharmacistName, pharmacistIdentity, registerMutation } from './core.mjs';
import { StocktakeStore, verifyPassword } from './data.mjs';

const copy = value => value === undefined ? undefined : structuredClone(value);
const person = { id: 'u1', name: 'Pharmacist', cartId: 'phone-a' };
const other = { id: 'u2', name: 'Other', cartId: 'phone-b' };
const product = { id: 'p1', brandName: 'Panadol', scientificName: 'Paracetamol', dose: '500 mg',
  company: 'GSK', form: 'Tablet', stockBase: 20, purchasePriceTop: 240,
  units: [{ name: 'علبة', perNext: 2 }, { name: 'شريط', perNext: 10 }, { name: 'حبة', perNext: 1 }], barcodes: ['123456'] };
const draft = overrides => ({ id: 'annual1', type: 'annual', year: 2026, status: 'draft', lines: [], carts: {}, removedLines: {}, updatedAt: 1, ...overrides });
const row = overrides => ({ productId: 'p1', cartId: person.cartId, counted: true, actualQty: 15,
  systemAtCount: 20, countedAt: 100, updatedAt: 100, countedById: person.id, countedByName: person.name, saleEvents: [], ...overrides });
const code = expected => failure => failure?.code === expected;

test('quantity parsing accepts English, Arabic and Persian zero/decimals and valid grouping', () => {
  for (const [input, expected] of [['0', 0], [0, 0], ['٠', 0], ['۰', 0], [' ۱۲٫۵۰ ', 12.5], ['١٬٢٣٤٫٥', 1234.5], ['1,234.50', 1234.5], ['.25', .25], ['٠.١٢٥', .125]]) {
    assert.equal(parseQuantity(input), expected, String(input));
  }
  for (const input of ['', ' ', '-1', '−١', '+2', NaN, Infinity, null, undefined, true, {}, [], '2abc', '12,34', '1,2,3', '1 000', '1e2', '2.', '1..2', '٫', '0x10']) {
    assert.equal(parseQuantity(input), null, String(input));
  }
  assert.equal(round(1.236), 1.24);
  assert.equal(round('١'), 0);
  assert.deepEqual(array({ 0: 'a', 2: 'b', 3: null }), ['a', 'b']);
  assert.deepEqual(array(null), []);
});

test('Arabic normalization removes diacritics and unifies letters and digits', () => {
  assert.equal(normalize('  أَسْــبِرِين ۱۲۳ — شركة  '), 'اسبرين 123 شركه');
  assert.equal(normalize('کریم ؤ ى ئ ة'), 'كريم و ي ي ه');
});

test('cached local search returns products, requires two characters, ranks fields and exact barcodes', () => {
  const scientific = { id: 's', brandName: 'Something', scientificName: 'Panadol' };
  const deleted = { ...product, id: 'gone', deleted: true };
  const search = createSearch([scientific, product, deleted, { id: 'b', brandName: '123456 brand', barcodes: ['9999'] }]);
  assert.deepEqual(search('p'), []);
  assert.equal(search('pa')[0], product);
  assert.equal(search('panadol')[0], product);
  assert.equal(search('123456')[0], product);
  assert.equal(search('500 gsk')[0], product);
  assert.equal(search('table')[0], product);
  assert.equal(search('paracet')[0], product);
  assert.equal(search('pa', 1).length, 1);
  assert.equal(search('pa', 0).length, 0);
  assert.equal(search('panadol').some(p => p.deleted), false);
  assert.equal('score' in product, false);
});

test('search supports typos, transpositions and Arabic101 keyboard reversal', () => {
  const arabic = { id: 'ar', brandName: 'باراسيتامول', barcodes: { 0: '٩٨٧٦' } };
  const search = createSearch([product, arabic]);
  assert.equal(search('panadlo')[0], product);
  assert.equal(search('panadoll')[0], product);
  assert.equal(search('pna')[0], product);
  assert.equal(search('fhvh')[0], arabic);
  assert.equal(search('حش')[0], product);
  assert.equal(search('9876')[0], arabic);
});

test('cost and packing use the desktop smallest-unit multiplicative chain', () => {
  assert.equal(costBase(product), 12);
  assert.equal(smallUnit(product), 'حبة');
  assert.equal(packing(product), 'علبة = 2 شريط (20 حبة) • شريط = 10 حبة');
  assert.equal(costBase({ purchasePriceTop: 9, units: {} }), 9);
  assert.equal(packing({ units: [{ name: 'زجاجة', perNext: 1 }] }), '');
  assert.equal(smallUnit({}), 'وحدة');
  assert.equal(costBase({ ...product, units: { 0: product.units[0], 1: product.units[1], 2: product.units[2] } }), 12);
});

test('expiries hydrate object batches, validate months, sort and support legacy expiry', () => {
  assert.deepEqual(expiries({ ...product, batches: { a: { id: 'a', expiry: '2027-03-31', qtyBase: 3 }, b: { expiry: '2026-12', qtyBase: 4 }, c: { expiry: '2026-13', qtyBase: 99 } } }),
    [{ id: 'st-exp-p1-1', expiry: '2026-12', qtyBase: 4 }, { id: 'a', expiry: '2027-03', qtyBase: 3 }]);
  assert.deepEqual(expiries({ ...product, expiry: '2027-05-30' }), [{ id: 'st-exp-p1-legacy', expiry: '2027-05', qtyBase: 20 }]);
});

test('selection does not claim a product; first count snapshots fresh stock and preserves input', () => {
  const selected = draft({ lines: [row({ cartId: other.cartId, counted: false, countedAt: 0, actualQty: null })], extra: { untouched: true } });
  const before = copy(selected), fresh = { ...product, stockBase: 22 };
  assert.equal(ownerOf(selected, product.id), null);
  const next = countMutation(selected, fresh, person, '٠', null, 200);
  const mine = ownLines(next, person.cartId)[0];
  assert.equal(mine.actualQty, 0);
  assert.equal(mine.systemAtCount, 22);
  assert.equal(mine.countedAt, 200);
  assert.equal(mine.countedByDevice, person.cartId);
  assert.equal(next.lines.length, 2);
  assert.equal(ownerOf(next, product.id).cartId, person.cartId);
  assert.deepEqual(selected, before);
  assert.deepEqual(next.extra, selected.extra);
  assert.equal('savedAt' in next, false);
  assert.equal('appliedAt' in mine, false);
});

test('a counted product locks another cart, while different products remain independent', () => {
  const first = countMutation(draft(), product, person, 15, null, 100);
  assert.throws(() => countMutation(first, product, other, 18, null, 110), code('locked'));
  const next = countMutation(first, { ...product, id: 'p2' }, other, 18, null, 110);
  assert.equal(next.lines.length, 2);
  assert.equal(ownLines(next, person.cartId).length, 1);
  assert.equal(ownLines(next, other.cartId).length, 1);
});

test('desktop earliest countedAt winner and tie breakers are deterministic', () => {
  const doc = draft({ lines: { a: row({ cartId: 'z', countedAt: 10, updatedAt: 50 }), b: row({ cartId: 'a', countedAt: 20, updatedAt: 100 }) } });
  assert.equal(ownerOf(doc, 'p1').cartId, 'z');
  assert.equal(visibleLines(doc).find(l => l.cartId === 'a').lockedFrom, 'z');
  assert.equal(ownerOf(draft({ lines: [row({ cartId: 'z' }), row({ cartId: 'a' })] }), 'p1').cartId, 'a');
  assert.equal(ownerOf(draft({ lines: [row({ cartId: 'z', updatedAt: 101 }), row({ cartId: 'a' })] }), 'p1').cartId, 'z');
});

test('same-cart duplicates merge once, retaining unknown fields, events and newer applied metadata', () => {
  const doc = draft({ lines: [row({ updatedAt: 150, appliedAt: 150, appliedActual: 12, appliedStock: 12, appliedCustom: { audit: 1 }, oldUnknown: 'kept',
    saleEvents: [{ key: 'done', handled: true, handledAt: 140, oldMetadata: true }] }),
  row({ updatedAt: 200, appliedAt: 100, appliedActual: 8, appliedStock: 8, freshUnknown: 'kept', saleEvents: { a: { key: 'done', handled: false, extra: 2 }, b: { key: 'new', handled: false, deltaBase: -1 } } })],
  removedLines: { 'x|p9': 99 }, savedAt: 90, savedBy: 'desktop', audit: { revision: 7 }, carts: { [person.cartId]: { custom: true } } });
  const before = copy(doc), next = countMutation(doc, { ...product, stockBase: 999 }, person, 14, null, 100);
  assert.equal(next.lines.length, 1);
  const line = next.lines[0];
  assert.equal(line.systemAtCount, 20);
  assert.equal(line.countedAt, 100);
  assert.equal(line.appliedAt, 150);
  assert.equal(line.appliedActual, 12);
  assert.deepEqual(line.appliedCustom, { audit: 1 });
  assert.equal(line.saleEvents.length, 2);
  assert.equal(line.saleEvents[0].handled, true);
  assert.equal(line.saleEvents[0].extra, 2);
  assert.equal(line.oldUnknown, 'kept');
  assert.equal(line.freshUnknown, 'kept');
  assert.equal(line.updatedAt, 201);
  assert.deepEqual(next.removedLines, doc.removedLines);
  assert.equal(next.savedAt, 90);
  assert.equal(next.savedBy, 'desktop');
  assert.equal(next.carts[person.cartId].custom, true);
  assert.deepEqual(doc, before);
});

test('tombstones remove stale rows and stale saves cannot resurrect a deleted row', () => {
  const doc = draft({ lines: [row({ updatedAt: 100 })], removedLines: { 'phone-a|p1': 200, 'other|p2': 50 } });
  assert.deepEqual(visibleLines(doc), []);
  assert.throws(() => countMutation(doc, product, person, 4, null, 150), code('removed'));
  const next = countMutation(doc, product, person, 4, null, 201);
  assert.equal(next.lines.length, 1);
  assert.ok(next.lines[0].updatedAt > 200);
  assert.deepEqual(next.removedLines, doc.removedLines);
});

test('closed, missing, deleted and invalid mutations reject without creating docs', () => {
  assert.throws(() => countMutation(null, product, person, 0), code('missing'));
  assert.throws(() => countMutation(draft({ status: 'closed' }), product, person, 0), code('closed'));
  assert.throws(() => countMutation(draft({ deleted: true }), product, person, 0), code('closed'));
  assert.throws(() => countMutation(draft(), { ...product, deleted: true }, person, 0), code('removed'));
  for (const quantity of [-1, NaN, Infinity, '3abc']) assert.throws(() => countMutation(draft(), product, person, quantity), code('invalid'));
  assert.throws(() => countMutation(draft(), product, { ...person, cartId: 'bad/cart' }, 0), code('invalid'));
});

test('multi-expiry differing counts require valid explicit sums and zero permits an empty allocation', () => {
  const multi = { ...product, batches: [{ expiry: '2027-01', qtyBase: 10 }, { expiry: '2027-02', qtyBase: 10 }] };
  assert.throws(() => countMutation(draft(), multi, person, 15, null, 100), code('expiries'));
  const entries = [{ id: 'a', expiry: '2027-01', qtyBase: '١٠' }, { expiry: '2027-02', qtyBase: 5 }];
  const next = countMutation(draft(), multi, person, 15, entries, 100);
  assert.equal(next.lines[0].pendingExpirySet, true);
  assert.equal(next.lines[0].pendingExpiries[0].qtyBase, 10);
  assert.equal(countMutation(next, multi, person, 15, null, 110).lines[0].pendingExpirySet, true);
  assert.equal(countMutation(draft(), multi, person, 20, null, 100).lines[0].actualQty, 20);
  assert.equal(countMutation(draft(), multi, person, 0, [], 100).lines[0].pendingExpirySet, true);
  for (const invalid of [[{ expiry: '2027-13', qtyBase: 15 }], [{ expiry: '2027-01', qtyBase: -1 }], [], [{ expiry: '2027-01', qtyBase: 14.9 }], [{ expiry: '2027-01', qtyBase: '15abc' }], {}]) {
    assert.throws(() => countMutation(draft(), multi, person, 15, invalid, 100), code('expiries'));
  }
  assert.equal(countMutation(draft(), multi, person, 15, [{ expiry: '2027-01', qtyBase: 15.05 }], 100).lines[0].actualQty, 15);
  assert.equal(countMutation(draft({ lines: [row({ actualQty: 15, appliedActual: 15, appliedAt: 90 })] }), multi, person, 15, null, 110).lines[0].appliedAt, 90);
});

test('changing a count clears stale allocations without altering applied fields', () => {
  const doc = draft({ lines: [row({ pendingExpirySet: true, pendingExpiries: [{ expiry: '2027-01', qtyBase: 15 }], appliedAt: 90, appliedActual: 12 })] });
  const next = countMutation(doc, product, person, 17, null, 110);
  assert.equal(next.lines[0].pendingExpirySet, false);
  assert.deepEqual(next.lines[0].pendingExpiries, []);
  assert.equal(next.lines[0].appliedActual, 12);
  assert.equal(next.lines[0].appliedAt, 90);
});

test('summary counts selected unique live products and valid winners, with purchase variances', () => {
  const doc = draft({ lines: [row(), row({ cartId: other.cartId, countedAt: 110 }), row({ productId: 'p2', actualQty: 25 }),
    row({ productId: 'p3', actualQty: null, counted: false }), row({ productId: 'p4', actualQty: 'bad' }), row({ productId: 'p5' })], removedLines: { 'phone-a|p5': 101 } });
  const products = [product, ...['p2', 'p3', 'p4', 'p5'].map(id => ({ ...product, id }))];
  assert.deepEqual(summary(doc, products, person.cartId), { total: 4, counted: 2, purchase: 480, shortage: 60, surplus: 60, mine: 2 });
  assert.equal(summary(doc, [{ ...product, deleted: true }]).total, 0);
});

test('removal touches only own unapplied row and preserves other carts and tombstones', () => {
  const doc = draft({ lines: [row({ counted: false, actualQty: null }), row({ cartId: other.cartId })], removedLines: { 'x|p9': 3 }, carts: { [other.cartId]: { name: 'Other', untouched: 1 } } });
  const next = removeMutation(doc, 'p1', person, 100);
  assert.equal(next.lines.length, 1);
  assert.equal(next.lines[0].cartId, other.cartId);
  assert.equal(next.removedLines['phone-a|p1'], 101);
  assert.equal(next.removedLines['x|p9'], 3);
  assert.deepEqual(next.carts[other.cartId], doc.carts[other.cartId]);
  assert.throws(() => removeMutation(next, 'p1', person), code('removed'));
  for (const applied of [{ appliedAt: 1 }, { appliedActual: 0 }, { appliedStock: 0 }]) {
    assert.throws(() => removeMutation(draft({ lines: [row(applied)] }), 'p1', person), code('locked'));
  }
  assert.throws(() => removeMutation(draft({ status: 'closed' }), 'p1', person), code('closed'));
});

test('event resolution handles exactly reviewed owner events, applies deltas to both baselines, never applied metadata', () => {
  const doc = draft({ savedAt: 50, savedBy: 'desktop', custom: 7, lines: [row({ appliedAt: 80, appliedActual: 12, appliedStock: 12, appliedCustom: 'retain',
    pendingExpirySet: true, pendingExpiries: [{ expiry: '2027-01', qtyBase: 15 }], saleEvents: {
      a: { key: 'sale-1', deltaBase: -3, handled: false, unknown: 'retain' },
      b: { key: 'purchase-2', deltaBase: 1, handled: false },
      c: { key: 'old', deltaBase: 99, handled: true, handledAt: 20 },
    } })] });
  const before = copy(doc), next = resolveEventsMutation(doc, 'p1', person, ['sale-1', 'purchase-2'], true, 200), line = next.lines[0];
  assert.equal(line.actualQty, 13);
  assert.equal(line.systemAtCount, 18);
  assert.equal(line.appliedAt, 80);
  assert.equal(line.appliedActual, 12);
  assert.equal(line.appliedStock, 12);
  assert.equal(line.appliedCustom, 'retain');
  assert.equal(line.pendingExpirySet, false);
  assert.deepEqual(line.pendingExpiries, []);
  assert.equal(line.saleEvents[0].unknown, 'retain');
  assert.equal(line.saleEvents[0].action, 'applied');
  assert.equal(line.saleEvents[0].handledAt, 200);
  assert.equal(line.saleEvents[2].handledAt, 20);
  assert.equal(next.savedAt, 50);
  assert.equal(next.savedBy, 'desktop');
  assert.deepEqual(doc, before);
  const ignored = resolveEventsMutation(doc, 'p1', person, ['sale-1', 'purchase-2'], false, 200);
  assert.equal(ignored.lines[0].actualQty, 15);
  assert.equal(ignored.lines[0].pendingExpirySet, true);
  assert.equal(ignored.lines[0].saleEvents[0].action, 'ignored');
});

test('event resolution rejects new or missing pending events, wrong cart and closed docs', () => {
  const doc = draft({ lines: [row({ saleEvents: [{ key: 'a', deltaBase: -1 }, { key: 'b', deltaBase: 1 }] })] });
  for (const keys of [['a'], ['a', 'b', 'c'], ['a', 'a'], []]) assert.throws(() => resolveEventsMutation(doc, 'p1', person, keys, true), code('events-changed'));
  assert.throws(() => resolveEventsMutation(doc, 'p1', other, ['a', 'b'], true), code('locked'));
  assert.throws(() => resolveEventsMutation({ ...doc, status: 'closed' }, 'p1', person, ['a', 'b'], true), code('closed'));
  const zero = resolveEventsMutation(draft({ lines: [row({ saleEvents: [{ key: 'a', deltaBase: -99 }] })] }), 'p1', person, ['a'], true, 200);
  assert.equal(zero.lines[0].actualQty, 0);
  assert.equal(zero.lines[0].systemAtCount, 0);
});

class Snapshot {
  constructor(key, value) { this.key = key; this.value = copy(value); }
  val() { return copy(this.value); }
}
class FakeDatabase {
  constructor() {
    this.tree = { '.info': { connected: true }, pos: { products: { p1: copy(product), p2: { ...copy(product), id: 'p2' } },
      stocktakes: { annual1: draft(), notAnnual: { id: 'x', type: 'daily' }, deleted: draft({ deleted: true }) },
      accounts: { u1: { id: 'u1', name: person.name, password: 'secret', role: 'staff' }, u2: { id: 'u2', name: other.name, password: 'other' } } } };
    this.listeners = [];
    this.reads = [];
    this.references = [];
    this.writes = [];
    this.transactions = [];
    this.plans = [];
    this.serial = Promise.resolve();
  }
  get(path) { return path.split('/').reduce((value, key) => value?.[key], this.tree) ?? null; }
  put(path, value) {
    const keys = path.split('/'), key = keys.pop();
    let parent = this.tree;
    for (const part of keys) parent = parent[part] ??= {};
    const existed = parent[key] != null;
    if (value == null) delete parent[key]; else parent[key] = copy(value);
    const parentPath = keys.join('/'), event = value == null ? 'child_removed' : existed ? 'child_changed' : 'child_added';
    for (const listener of [...this.listeners]) {
      if (listener.path === path && listener.event === 'value') listener.callback(new Snapshot(key, value));
      if (listener.path === parentPath && listener.event === event) listener.callback(new Snapshot(key, value));
    }
  }
  ref(path) {
    this.references.push(path);
    const db = this;
    return {
      once(event) {
        assert.equal(event, 'value');
        db.reads.push(path);
        return Promise.resolve(new Snapshot(path.split('/').at(-1), db.get(path)));
      },
      on(event, callback, cancel) {
        const listener = { path, event, callback, cancel };
        db.listeners.push(listener);
        queueMicrotask(() => {
          if (!db.listeners.includes(listener)) return;
          if (event === 'value') callback(new Snapshot(path.split('/').at(-1), db.get(path)));
          if (event === 'child_added') for (const [key, value] of Object.entries(db.get(path) || {})) callback(new Snapshot(key, value));
        });
      },
      off(event, callback) { db.listeners = db.listeners.filter(l => !(l.path === path && l.event === event && l.callback === callback)); },
      set() { throw new Error('Unexpected nontransactional write'); },
      update() { throw new Error('Unexpected nontransactional write'); },
      transaction(update, completion, applyLocally) {
        assert.match(path, /^pos\/stocktakes\/[^/]+$/);
        assert.equal(completion, undefined);
        assert.equal(applyLocally, false);
        const plan = db.plans.shift() || {}, record = { path, applyLocally, attempts: [] };
        db.transactions.push(record);
        const run = async () => {
          if (plan.fail) throw plan.fail;
          if (plan.wait) await plan.wait;
          if (plan.before) plan.before(db);
          for (const attempt of plan.retry || []) {
            const current = typeof attempt === 'function' ? attempt(db) : attempt;
            record.attempts.push(copy(current));
            update(copy(current));
          }
          const current = db.get(path);
          record.attempts.push(copy(current));
          const next = update(copy(current));
          if (next === undefined || plan.uncommitted) return { committed: false, snapshot: new Snapshot(path.split('/').at(-1), current) };
          db.writes.push({ path, value: copy(next) });
          db.put(path, next);
          return { committed: true, snapshot: new Snapshot(path.split('/').at(-1), plan.nullSnapshot ? null : next) };
        };
        const task = db.serial.then(run);
        db.serial = task.catch(() => {});
        return task;
      },
    };
  }
}
async function setup(t, callbacks = {}) {
  const previous = globalThis.window, db = new FakeDatabase(), apps = [], authCalls = [], databaseCalls = [];
  const auth = { currentUser: null, signInAnonymously: async () => { authCalls.push('anonymous'); auth.currentUser = { uid: 'anon' }; },
    signOut: () => { throw new Error('Unexpected broad sign-out'); } };
  const firebase = { apps, initializeApp(config, name) { const app = { name }; apps.push(app); return app; },
    auth(app) { assert.equal(app.name, 'stocktake-phone'); return auth; },
    database(app) { databaseCalls.push(app.name); return db; } };
  globalThis.window = { firebase, FIREBASE_CONFIG: { apiKey: 'test', databaseURL: 'https://test.invalid' } };
  const store = new StocktakeStore(callbacks);
  t.after(() => { store.stop(); globalThis.window = previous; });
  await store.start();
  return { db, store, apps, authCalls, databaseCalls };
}
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const login = async store => assert.equal(await store.verify({ id: 'u1' }, 'secret'), true);

test('PBKDF2 matches existing desktop SHA-256 hashes, default iterations, and legacy verification is read-only', async () => {
  const salt = Buffer.from('0123456789abcdef').toString('base64'), password = 'عربي password';
  for (const iterations of [1000, 150000]) {
    const hash = pbkdf2Sync(password, Buffer.from(salt, 'base64'), iterations, 32, 'sha256').toString('base64');
    const account = { passSalt: salt, passHash: hash, ...(iterations === 1000 ? { passIter: iterations } : {}) };
    assert.equal(await verifyPassword(account, password), true);
    assert.equal(await verifyPassword(account, 'wrong'), false);
  }
  const account = Object.freeze({ password: 'legacy' });
  assert.equal(await verifyPassword(account, 'legacy'), true);
  assert.equal('passHash' in account, false);
  assert.equal(await verifyPassword({ ...account, disabled: true }, 'legacy'), false);
  assert.equal(await verifyPassword({ ...account, deleted: true }, 'legacy'), false);
  assert.equal(await verifyPassword({ passHash: 'bad', passSalt: '???' }, 'bad'), false);
});

test('store uses named anonymous app, exact read-only collections, hydrated values and batched initial callbacks', async t => {
  const products = [], docs = [], accounts = [], connected = [];
  const { db, store, apps, authCalls } = await setup(t, {
    onProducts: value => products.push(value), onDocs: value => docs.push(value), onAccounts: value => accounts.push(value), onConnection: value => connected.push(value),
  });
  assert.equal(apps[0].name, 'stocktake-phone');
  assert.deepEqual(authCalls, ['anonymous']);
  assert.deepEqual(connected, [false, true]);
  assert.equal(products.length, 1);
  assert.equal(docs.length, 1);
  assert.equal(accounts.length, 1);
  assert.equal(docs[0].length, 1);
  assert.equal(accounts[0].length, 2);
  assert.equal('password' in accounts[0][0], false);
  assert.equal(store.connected, true);
  assert.deepEqual(new Set(db.references), new Set(['.info/connected', 'pos/products', 'pos/stocktakes', 'pos/accounts']));
  db.put('pos/products/p1', { ...product, units: { 0: product.units[0] }, batches: { 0: { expiry: '2027-01', qtyBase: 20 } }, barcodes: { 0: 123, 1: null } });
  db.put('pos/products/p2', { ...product, id: 'p2', deleted: true });
  await flush();
  assert.equal(products.length, 2);
  assert.equal(products.at(-1).length, 1);
  assert.ok(Array.isArray(products.at(-1)[0].units));
  assert.ok(Array.isArray(products.at(-1)[0].batches));
  assert.deepEqual(products.at(-1)[0].barcodes, ['123']);
  db.put('pos/products/p1', null);
  await flush();
  assert.deepEqual(products.at(-1), []);
  assert.deepEqual(db.writes, []);
});

test('store count uses fresh account and product, ignores spoofed name and returns cloud committed draft only', async t => {
  const { db, store } = await setup(t);
  await login(store);
  db.put('pos/products/p1', { ...product, stockBase: 31 });
  db.put('pos/accounts/u1', { ...db.get('pos/accounts/u1'), name: 'Fresh account name' });
  const saved = await store.saveCount('annual1', 'p1', { ...person, name: 'Spoofed' }, '٠');
  assert.equal(saved.lines[0].systemAtCount, 31);
  assert.equal(saved.lines[0].actualQty, 0);
  assert.equal(saved.lines[0].countedByName, 'Fresh account name');
  assert.equal(saved.lines[0].cartId, person.cartId);
  assert.deepEqual(saved, db.get('pos/stocktakes/annual1'));
  assert.equal(db.transactions.length, 1);
  assert.equal(db.transactions[0].applyLocally, false);
  assert.ok(db.reads.includes('pos/products/p1'));
  assert.ok(db.reads.includes('pos/accounts/u1'));
  assert.ok(db.writes.every(write => write.path.startsWith('pos/stocktakes/')));
  assert.equal(db.get('pos/products/p1').stockBase, 31);
  assert.equal('savedAt' in saved, false);
  assert.equal('appliedAt' in saved.lines[0], false);
});

test('transaction retries discard stale errors and preserve current unknowns, tombstones and events', async t => {
  const { db, store } = await setup(t);
  await login(store);
  const latest = draft({ serverUnknown: { keep: 1 }, savedAt: 7, removedLines: { 'old|p9': 42 }, lines: [row({
    appliedAt: 80, appliedActual: 15, appliedStock: 15, saleEvents: [{ key: 'sale', handled: false, deltaBase: -1 }], custom: 'retain',
  }), row({ cartId: other.cartId, productId: 'p2' })] });
  db.put('pos/stocktakes/annual1', latest);
  db.plans.push({ retry: [null, draft({ status: 'closed' })] });
  const saved = await store.saveCount('annual1', 'p1', person, 16);
  assert.deepEqual(saved.serverUnknown, { keep: 1 });
  assert.deepEqual(saved.removedLines, { 'old|p9': 42 });
  assert.equal(saved.lines[0].custom, 'retain');
  assert.equal(saved.lines[0].saleEvents[0].handled, false);
  assert.equal(saved.lines[0].appliedAt, 80);
  assert.equal(saved.lines[0].systemAtCount, 20);
  assert.equal(saved.lines.length, 2);
  assert.equal(saved.savedAt, 7);
  assert.equal(db.transactions[0].attempts.length, 3);
});

test('cloud retry sees concurrent owner and rejects instead of returning a phantom success', async t => {
  const { db, store } = await setup(t);
  await login(store);
  db.plans.push({ retry: [draft()], before: database => database.put('pos/stocktakes/annual1', draft({ lines: [row({ cartId: other.cartId })] })) });
  await assert.rejects(store.saveCount('annual1', 'p1', person, 15), code('locked'));
  assert.deepEqual(db.writes, []);
});

test('concurrent transactions allow separate rows but only one cart can count the same product', async t => {
  const { db, store } = await setup(t);
  await login(store);
  const second = { ...person, cartId: 'second-device' };
  const outcomes = await Promise.allSettled([store.saveCount('annual1', 'p1', person, 10), store.saveCount('annual1', 'p1', second, 11)]);
  assert.equal(outcomes.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(outcomes.find(result => result.status === 'rejected').reason.code, 'locked');
  const independent = await store.saveCount('annual1', 'p2', second, 11);
  assert.equal(independent.lines.length, 2);
  assert.equal(ownerOf(independent, 'p2').cartId, second.cartId);
  assert.ok(db.writes.every(write => write.path === 'pos/stocktakes/annual1'));
});

test('offline and revoked or unverified accounts cannot enqueue count saves', async t => {
  const revoked = [], { db, store } = await setup(t, { onAccountRevoked: failure => revoked.push(failure) });
  await assert.rejects(store.saveCount('annual1', 'p1', person, 0), code('account'));
  await login(store);
  await assert.rejects(store.saveCount('annual1', 'p1', { ...person, id: 'u2' }, 0), code('account'));
  db.put('.info/connected', false);
  await assert.rejects(store.saveCount('annual1', 'p1', person, 0), code('offline'));
  assert.deepEqual(db.transactions, []);
  db.put('.info/connected', true);
  db.put('pos/accounts/u1', { ...db.get('pos/accounts/u1'), disabled: true });
  assert.equal(store.account, null);
  assert.equal(revoked[0].code, 'account-revoked');
  await assert.rejects(store.saveCount('annual1', 'p1', person, 0), code('account'));
  assert.deepEqual(db.writes, []);
});

test('save boundary rereads account even if listener has not delivered revocation', async t => {
  const { db, store } = await setup(t);
  await login(store);
  db.tree.pos.accounts.u1.disabled = true;
  await assert.rejects(store.saveCount('annual1', 'p1', person, 0), code('account-revoked'));
  assert.deepEqual(db.transactions, []);
});

test('password changes and account removal revoke the current client account', async t => {
  const revoked = [], { db, store } = await setup(t, { onAccountRevoked: failure => revoked.push(failure) });
  await login(store);
  db.put('pos/accounts/u1', { ...db.get('pos/accounts/u1'), password: 'changed' });
  assert.equal(store.account, null);
  assert.equal(revoked.length, 1);
  assert.equal(await store.verify('u1', 'changed'), true);
  db.put('pos/accounts/u1', null);
  assert.equal(revoked.length, 2);
  assert.equal(store.account, null);
});

test('missing or closed cloud docs and deleted products are never created or written', async t => {
  const { db, store } = await setup(t);
  await login(store);
  await assert.rejects(store.saveCount('missing', 'p1', person, 0), code('missing'));
  db.put('pos/stocktakes/annual1', draft({ status: 'closed' }));
  await assert.rejects(store.saveCount('annual1', 'p1', person, 0), code('closed'));
  db.put('pos/products/p1', { ...product, deleted: true });
  await assert.rejects(store.saveCount('annual1', 'p1', person, 0), code('removed'));
  assert.deepEqual(db.writes, []);
});

test('uncommitted and permission-denied transactions reject, never report phantom success', async t => {
  const { db, store } = await setup(t);
  await login(store);
  db.plans.push({ uncommitted: true });
  await assert.rejects(store.saveCount('annual1', 'p1', person, 0), code('not-committed'));
  db.plans.push({ fail: Object.assign(new Error('Denied'), { code: 'permission-denied' }) });
  await assert.rejects(store.saveCount('annual1', 'p1', person, 0), code('permission-denied'));
  assert.deepEqual(db.writes, []);
  db.plans.push({ nullSnapshot: true });
  await assert.rejects(store.saveCount('annual1', 'p1', person, 0), code('confirmation'));
});

test('disconnect after reads aborts a transaction; a pending SDK transaction is not falsely cancelled', async t => {
  const { db, store } = await setup(t);
  await login(store);
  db.plans.push({ before: database => database.put('.info/connected', false) });
  await assert.rejects(store.saveCount('annual1', 'p1', person, 0), code('offline'));
  assert.deepEqual(db.writes, []);
  db.put('.info/connected', true);
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  db.plans.push({ wait });
  let settled = false;
  const pending = store.saveCount('annual1', 'p1', person, 2).finally(() => { settled = true; });
  await flush();
  db.put('.info/connected', false);
  await flush();
  assert.equal(settled, false);
  assert.equal(store.connected, false);
  db.put('.info/connected', true);
  release();
  assert.equal((await pending).lines[0].actualQty, 2);
});

test('transport event resolution and own-line removal only transact on draft docs', async t => {
  const { db, store } = await setup(t);
  await login(store);
  db.put('pos/stocktakes/annual1', draft({ lines: [row({ saleEvents: [{ key: 'a', deltaBase: -2 }] }), row({ cartId: other.cartId, productId: 'p2' })] }));
  const saved = await store.resolveEvents('annual1', 'p1', person, ['a'], true);
  assert.equal(saved.lines[0].actualQty, 13);
  assert.equal(saved.lines[0].systemAtCount, 18);
  assert.equal('appliedAt' in saved.lines[0], false);
  const removed = await store.removeLine('annual1', 'p1', person);
  assert.equal(removed.lines.length, 1);
  assert.equal(removed.lines[0].cartId, other.cartId);
  assert.ok(removed.removedLines['phone-a|p1'] > saved.lines[0].updatedAt);
  assert.ok(db.writes.every(write => write.path === 'pos/stocktakes/annual1'));
  assert.equal(db.get('pos/products/p1').stockBase, 20);
});

test('new pending events arriving during a transport retry require review again', async t => {
  const { db, store } = await setup(t);
  await login(store);
  db.put('pos/stocktakes/annual1', draft({ lines: [row({ saleEvents: [{ key: 'a', deltaBase: -2 }] })] }));
  db.plans.push({ retry: [db.get('pos/stocktakes/annual1')], before: database => database.put('pos/stocktakes/annual1', draft({
    lines: [row({ saleEvents: [{ key: 'a', deltaBase: -2 }, { key: 'b', deltaBase: 1 }] })],
  })) });
  await assert.rejects(store.resolveEvents('annual1', 'p1', person, ['a'], true), code('events-changed'));
  assert.deepEqual(db.writes, []);
});

test('stop detaches all listeners, cancels batched callbacks and does not sign out Firebase', async t => {
  const updates = [], { db, store } = await setup(t, { onProducts: value => updates.push(value) });
  assert.equal(db.listeners.length, 10);
  db.put('pos/products/p1', { ...product, brandName: 'Changed' });
  assert.equal(store._timers.size, 1);
  store.stop();
  await flush();
  assert.equal(db.listeners.length, 0);
  assert.equal(store._timers.size, 0);
  assert.equal(updates.length, 1);
  assert.equal(store.connected, false);
  assert.equal(store.accounts.size, 0);
  await assert.rejects(store.saveCount('annual1', 'p1', person, 0), code('stopped'));
});

test('batch and event arithmetic rejects overflowing numbers and duplicate pending keys', () => {
  assert.throws(() => countMutation(draft(), product, person, 0, [{ expiry: '2027-01', qtyBase: 1e308 }], 100), code('expiries'));
  const events = [{ key: 'a', deltaBase: 1e308 }, { key: 'b', deltaBase: 1e308 }];
  assert.throws(() => resolveEventsMutation(draft({ lines: [row({ saleEvents: events })] }), 'p1', person, ['a', 'b'], true), code('invalid'));
  assert.throws(() => resolveEventsMutation(draft({ lines: [row({ saleEvents: [{ key: 'a', deltaBase: -1 }, { key: 'a', deltaBase: -1 }] })] }), 'p1', person, ['a'], true), code('events-changed'));
  const special = { ...person, cartId: '__proto__' }, next = countMutation(draft(), product, special, 10, null, 100);
  assert.equal(Object.hasOwn(next.carts, '__proto__'), true);
  assert.equal(next.carts.__proto__.userId, person.id);
});

test('a null transaction value after a successful pre-read aborts without recreating a draft', async t => {
  const { db, store } = await setup(t);
  await login(store);
  db.plans.push({ before: database => database.put('pos/stocktakes/annual1', null) });
  await assert.rejects(store.saveCount('annual1', 'p1', person, 0), code('missing'));
  assert.equal(db.get('pos/stocktakes/annual1'), null);
  assert.deepEqual(db.writes, []);
});

test('reviewed count allocation and device identity are snapshots, not mutable caller references', async t => {
  const { db, store } = await setup(t);
  await login(store);
  db.put('pos/products/p1', { ...product, batches: [{ expiry: '2027-01', qtyBase: 10 }, { expiry: '2027-02', qtyBase: 10 }] });
  let release;
  db.plans.push({ wait: new Promise(resolve => { release = resolve; }) });
  const entries = [{ expiry: '2027-01', qtyBase: 10 }, { expiry: '2027-02', qtyBase: 5 }], identity = { ...person };
  const saving = store.saveCount('annual1', 'p1', identity, 15, entries);
  identity.cartId = other.cartId;
  entries[0].qtyBase = 100;
  await flush();
  release();
  const saved = await saving;
  assert.equal(saved.lines[0].cartId, person.cartId);
  assert.equal(saved.lines[0].pendingExpiries[0].qtyBase, 10);
});

test('caller changes to reviewed event keys cannot approve an event arriving during a save', async t => {
  const { db, store } = await setup(t);
  await login(store);
  db.put('pos/stocktakes/annual1', draft({ lines: [row({ saleEvents: [{ key: 'a', deltaBase: -1 }] })] }));
  let release;
  db.plans.push({ wait: new Promise(resolve => { release = resolve; }) });
  const keys = ['a'], resolving = store.resolveEvents('annual1', 'p1', person, keys, true);
  keys.push('b');
  await flush();
  db.put('pos/stocktakes/annual1', draft({ lines: [row({ saleEvents: [{ key: 'a', deltaBase: -1 }, { key: 'b', deltaBase: -1 }] })] }));
  release();
  await assert.rejects(resolving, code('events-changed'));
  assert.deepEqual(db.writes, []);
});

test('a concurrent removal after a count save began is not resurrected on retry', async t => {
  const { db, store } = await setup(t);
  await login(store);
  db.plans.push({ before: database => database.put('pos/stocktakes/annual1', draft({ removedLines: { 'phone-a|p1': Date.now() + 10 } })) });
  await assert.rejects(store.saveCount('annual1', 'p1', person, 5), code('removed'));
  assert.deepEqual(db.writes, []);
  assert.deepEqual(db.get('pos/stocktakes/annual1').lines, []);
});

test('pharmacistName normalizes Arabic variants and rejects invalid names', () => {
  assert.equal(pharmacistName('  أحمد   علي ').name, 'أحمد علي');
  assert.equal(pharmacistName('أحمد علي').key, pharmacistName('احمد  علي').key);
  assert.equal(pharmacistName('أَحْمَد').key, pharmacistName('احمد').key);
  for (const bad of ['', ' ', 'ا', '12', '!!', 'a'.repeat(61), null, 5, 'علي\u202e']) {
    if (bad === 'علي\u202e') continue;
    assert.throws(() => pharmacistName(bad), code('name'), String(bad));
  }
  assert.equal(pharmacistName('علي\u202e').name, 'علي');
});

test('pharmacistIdentity is stable per account and name across devices, distinct otherwise', async () => {
  const a = await pharmacistIdentity('u1', 'أحمد علي', 'phone-a');
  const b = await pharmacistIdentity('u1', 'احمد  علي', 'phone-b');
  const c = await pharmacistIdentity('u1', 'سارة', 'phone-a');
  const d = await pharmacistIdentity('u2', 'أحمد علي', 'phone-a');
  assert.equal(a.cartId, b.cartId);
  assert.notEqual(a.cartId, c.cartId);
  assert.notEqual(a.cartId, d.cartId);
  assert.equal(a.deviceId, 'phone-a');
  assert.equal(a.pharmacistKey, pharmacistName('أحمد علي').key);
});

test('registerMutation creates a named phone cart idempotently and keeps canonical name', async () => {
  const person = await pharmacistIdentity('u1', 'أحمد علي', 'phone-a');
  const first = registerMutation(draft(), person, '', 100);
  assert.equal(first.carts[person.cartId].name, 'أحمد علي');
  assert.equal(first.carts[person.cartId].source, 'phone');
  assert.equal(first.carts[person.cartId].pharmacistKey, person.pharmacistKey);
  const second = registerMutation(first, { ...person, name: 'احمد علي' }, '', 200);
  assert.equal(second.carts[person.cartId].name, 'أحمد علي');
  assert.equal(second.lines.length, 0);
  const counted = countMutation(second, product, { ...person, name: 'احمد علي' }, 12, null, 300);
  assert.equal(counted.lines[0].cartName, 'أحمد علي');
  assert.equal(counted.carts[person.cartId].name, 'أحمد علي');
});

test('registerMutation migrates a matching legacy device cart preserving counts and ownership', async () => {
  const person = await pharmacistIdentity('u1', 'أحمد علي', 'phone-new');
  const legacy = draft({
    carts: { 'phone-old': { id: 'phone-old', deviceId: 'phone-old', userId: 'u1', name: 'أحمد علي', updatedAt: 5 } },
    lines: [row({ cartId: 'phone-old', cartName: 'أحمد علي', countedByName: 'أحمد علي' })],
  });
  const next = registerMutation(legacy, person, 'phone-old', 100);
  assert.equal(next.carts['phone-old'].migratedTo, person.cartId);
  assert.equal(next.lines.length, 1);
  assert.equal(next.lines[0].cartId, person.cartId);
  assert.equal(next.lines[0].actualQty, 15);
  assert.equal(ownerOf(next, 'p1').cartId, person.cartId);
  assert.ok(next.removedLines[`phone-old|p1`] > 0);
});

test('registerMutation leaves a different-user legacy cart untouched and rejects foreign named cart', async () => {
  const person = await pharmacistIdentity('u1', 'أحمد علي', 'phone-new');
  const legacy = draft({
    carts: { 'phone-old': { id: 'phone-old', deviceId: 'phone-old', userId: 'u2', name: 'أحمد علي', updatedAt: 5 } },
    lines: [row({ cartId: 'phone-old' })],
  });
  const next = registerMutation(legacy, person, 'phone-old', 100);
  assert.equal(next.carts['phone-old'].migratedTo, undefined);
  assert.equal(next.lines[0].cartId, 'phone-old');
  const foreign = draft({ carts: { [person.cartId]: { id: person.cartId, userId: 'u2', name: 'أحمد علي', pharmacistKey: person.pharmacistKey } } });
  assert.throws(() => registerMutation(foreign, person, '', 100), code('account'));
  assert.throws(() => registerMutation(draft({ status: 'closed' }), person, '', 100), code('closed'));
});

test('store.register verifies account and rejects a cart that does not match the entered name', async t => {
  const { db, store } = await setup(t);
  await login(store);
  const person = await pharmacistIdentity('u1', 'أحمد علي', 'phone-a');
  const saved = await store.register('annual1', person, '');
  assert.equal(saved.carts[person.cartId].name, 'أحمد علي');
  assert.equal(saved.carts[person.cartId].userId, 'u1');
  await assert.rejects(store.register('annual1', { ...person, cartId: 'ph-spoofed' }, ''), code('name'));
  assert.ok(db.writes.every(write => write.path.startsWith('pos/stocktakes/')));
});
