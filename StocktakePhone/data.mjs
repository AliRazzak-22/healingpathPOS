import { array, visibleLines, pharmacistIdentity, registerMutation, countMutation, removeMutation, resolveEventsMutation } from './core.mjs';

const error = (code, message) => Object.assign(new Error(message), { code });
const active = account => !!account && !account.deleted && !account.disabled && account.active !== false && account.enabled !== false;
const pathKey = key => typeof key === 'string' && !!key.trim() && !/[.#$\[\]/\u0000-\u001f\u007f]/.test(key);
const publicAccount = account => {
  if (!account) return null;
  const { password, passHash, passSalt, passIter, ...safe } = account;
  return safe;
};
const credentials = account => JSON.stringify([account.passHash ?? null, account.passSalt ?? null, account.passIter ?? null, account.password ?? null]);
const equal = (a, b) => {
  const left = String(a), right = String(b);
  let difference = left.length ^ right.length;
  for (let i = 0; i < Math.max(left.length, right.length); i++) difference |= (left.charCodeAt(i) || 0) ^ (right.charCodeAt(i) || 0);
  return difference === 0;
};

export async function verifyPassword(account, password) {
  if (!active(account) || password == null) return false;
  if (account.passHash) {
    try {
      const iterations = Number(account.passIter || 150000);
      if (!Number.isSafeInteger(iterations) || iterations < 1 || typeof account.passSalt !== 'string') return false;
      const salt = Uint8Array.from(globalThis.atob(account.passSalt), c => c.charCodeAt(0));
      const key = await globalThis.crypto.subtle.importKey('raw', new TextEncoder().encode(String(password)), 'PBKDF2', false, ['deriveBits']);
      const bits = await globalThis.crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
      const hash = globalThis.btoa(String.fromCharCode(...new Uint8Array(bits)));
      return equal(hash, account.passHash);
    } catch { return false; }
  }
  return account.password != null && equal(String(password), String(account.password));
}

function productValue(value, id) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.deleted) return null;
  return { ...value, id,
    barcodes: array(value.barcodes).filter(b => typeof b === 'string' || typeof b === 'number').map(String).filter(b => b.trim()),
    units: array(value.units).filter(u => u && typeof u === 'object' && !Array.isArray(u)).map(u => ({ ...u })),
    batches: array(value.batches).filter(b => b && typeof b === 'object' && !Array.isArray(b)).map(b => ({ ...b })),
  };
}
function docValue(value, id) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.deleted || value.type !== 'annual') return null;
  return { ...value, id, lines: visibleLines(value) };
}
function accountValue(value, id) {
  return value && typeof value === 'object' && !Array.isArray(value) && !value.deleted ? { ...value, id } : null;
}

export class StocktakeStore {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.products = new Map();
    this.docs = new Map();
    this.accounts = new Map();
    this.connected = false;
    this.account = null;
    this.db = null;
    this.auth = null;
    this.app = null;
    this._verified = null;
    this._listeners = [];
    this._timers = new Map();
    this._generation = 0;
    this._running = false;
    this._starting = null;
  }

  _emit(name, value) { if (typeof this.callbacks[name] === 'function') this.callbacks[name](value); }
  _connection(value) {
    const connected = value === true;
    if (this.connected !== connected) { this.connected = connected; this._emit('onConnection', connected); }
  }
  _cloud() {
    if (!this._running || !this.db) throw error('stopped', 'The stocktake connection is not running.');
    if (!this.connected) throw error('offline', 'Cloud connection is required. No save has been confirmed.');
  }
  _revoke(message) {
    if (!this._verified) return;
    this._verified = null;
    this.account = null;
    this._emit('onAccountRevoked', error('account-revoked', message));
  }
  _checkAccountUpdate(id, account) {
    if (this._verified?.id !== id) return;
    if (!active(account) || credentials(account) !== this._verified.credentials) this._revoke('The account was removed, disabled, or its credentials changed. Sign in again.');
    else this.account = publicAccount(account);
  }
  _flush(name, map, generation) {
    if (!this._running || generation !== this._generation) return;
    this._emit(name, [...map.values()].map(value => name === 'onAccounts' ? publicAccount(value) : value));
  }
  _schedule(name, map, generation) {
    if (this._timers.has(name)) return;
    const timer = setTimeout(() => {
      this._timers.delete(name);
      this._flush(name, map, generation);
    }, 0);
    this._timers.set(name, timer);
  }
  _listen(ref, event, callback, generation) {
    const failed = failure => { if (generation === this._generation && this._running) this._emit('onError', failure); };
    ref.on(event, callback, failed);
    this._listeners.push({ ref, event, callback });
  }
  _collection(path, map, name, hydrate, generation) {
    const ref = this.db.ref(path);
    let initial = true;
    const update = removed => snapshot => {
      if (!this._running || generation !== this._generation) return;
      const id = String(snapshot.key), value = removed ? null : hydrate(snapshot.val(), id);
      if (value) map.set(id, value); else map.delete(id);
      if (name === 'onAccounts') this._checkAccountUpdate(id, value);
      if (!initial) this._schedule(name, map, generation);
    };
    this._listen(ref, 'child_added', update(false), generation);
    this._listen(ref, 'child_changed', update(false), generation);
    this._listen(ref, 'child_removed', update(true), generation);
    return ref.once('value').then(() => {
      if (!this._running || generation !== this._generation) return;
      initial = false;
      this._flush(name, map, generation);
    });
  }

  async start() {
    if (this._starting) return this._starting;
    if (this._running) return this;
    const generation = ++this._generation;
    this._running = true;
    this._emit('onConnection', false);
    this._starting = this._start(generation).then(() => this).catch(failure => {
      if (generation === this._generation) { this.stop(); this._emit('onError', failure); }
      throw failure;
    }).finally(() => { if (generation === this._generation) this._starting = null; });
    return this._starting;
  }
  async _start(generation) {
    const host = globalThis.window, firebase = host?.firebase, config = host?.FIREBASE_CONFIG;
    if (!firebase?.initializeApp || !firebase.auth || !firebase.database) throw error('sdk', 'Load the Firebase compat app, auth, and database SDKs first.');
    if (!config?.apiKey || !config.databaseURL) throw error('config', 'Firebase connection configuration is missing.');
    this.app = array(firebase.apps).find(app => app.name === 'stocktake-phone') || firebase.initializeApp(config, 'stocktake-phone');
    this.auth = firebase.auth(this.app);
    if (!this.auth.currentUser) await this.auth.signInAnonymously();
    if (!this._running || generation !== this._generation) return;
    this.db = firebase.database(this.app);
    const connection = this.db.ref('.info/connected');
    this._listen(connection, 'value', snapshot => {
      if (this._running && generation === this._generation) this._connection(snapshot.val());
    }, generation);
    await Promise.all([
      this._collection('pos/products', this.products, 'onProducts', productValue, generation),
      this._collection('pos/stocktakes', this.docs, 'onDocs', docValue, generation),
      this._collection('pos/accounts', this.accounts, 'onAccounts', accountValue, generation),
    ]);
  }

  async _readAccount(id) {
    this._cloud();
    if (!pathKey(id)) throw error('invalid', 'Choose a valid account.');
    const snapshot = await this.db.ref(`pos/accounts/${id}`).once('value');
    this._cloud();
    const account = accountValue(snapshot.val(), id);
    if (!active(account)) {
      this._checkAccountUpdate(id, account);
      throw error('account-revoked', 'The account is missing, deleted, or disabled.');
    }
    return account;
  }
  async verify(account, password) {
    const id = typeof account === 'string' ? account : account?.id;
    const fresh = await this._readAccount(id);
    const valid = await verifyPassword(fresh, password);
    this._cloud();
    if (!valid) return false;
    const current = this.accounts.get(id);
    if (!active(current) || credentials(current) !== credentials(fresh)) throw error('account-revoked', 'The account changed during sign-in. Try again.');
    this._verified = { id: fresh.id, credentials: credentials(fresh) };
    this.account = publicAccount(current);
    return true;
  }
  async _identity(identity) {
    this._cloud();
    if (!this._verified || identity?.id !== this._verified.id) throw error('account', 'Sign in to the account used for this save.');
    if (!pathKey(identity.cartId) || identity.cartId.includes('|')) throw error('invalid', 'A valid isolated device cart is required.');
    const verified = this._verified;
    const fresh = await this._readAccount(verified.id);
    if (this._verified !== verified || credentials(fresh) !== verified.credentials) {
      this._revoke('Account credentials changed. Sign in again before saving.');
      throw error('account-revoked', 'Account authorization changed before this save.');
    }
    this.account = publicAccount(fresh);
    if (identity.pharmacistKey) {
      if (!pathKey(identity.deviceId)) throw error('invalid', 'A valid phone identity is required.');
      const person = await pharmacistIdentity(fresh.id, identity.name, identity.deviceId);
      if (person.cartId !== identity.cartId || person.pharmacistKey !== identity.pharmacistKey) throw error('name', 'The pharmacist cart does not match the entered name.');
      return person;
    }
    return { id: fresh.id, name: String(fresh.name || ''), cartId: identity.cartId };
  }
  async _product(productId) {
    this._cloud();
    if (!pathKey(productId)) throw error('invalid', 'Choose a valid product.');
    const snapshot = await this.db.ref(`pos/products/${productId}`).once('value');
    this._cloud();
    const product = productValue(snapshot.val(), productId);
    if (!product) throw error('removed', 'The product is missing or deleted.');
    return product;
  }
  async _transaction(docId, person, mutate) {
    this._cloud();
    if (!pathKey(docId)) throw error('invalid', 'Choose an existing annual draft.');
    const generation = this._generation, verified = this._verified;
    const ref = this.db.ref(`pos/stocktakes/${docId}`);
    const fresh = (await ref.once('value')).val();
    this._cloud();
    if (!fresh) throw error('missing', 'Open an annual draft in the main application first.');
    let mutationError = null;
    // A cold local null is never used to manufacture a new annual document.
    const result = await ref.transaction(current => {
      mutationError = null;
      if (current == null) { mutationError = error('missing', 'The annual draft is missing.'); return undefined; }
      if (!this.connected) { mutationError = error('offline', 'Cloud connection was lost; no save is confirmed.'); return undefined; }
      if (!this._running || generation !== this._generation) { mutationError = error('stopped', 'The connection stopped before confirmation.'); return undefined; }
      if (!this._verified || this._verified !== verified || this._verified.id !== person.id) {
        mutationError = error('account-revoked', 'Account authorization was revoked before confirmation.');
        return undefined;
      }
      try { return mutate(current); }
      catch (failure) { mutationError = failure; return undefined; }
    }, undefined, false);
    if (!result?.committed) throw mutationError || error('not-committed', 'The cloud transaction did not commit. No count has been saved.');
    const value = result.snapshot?.val();
    if (!value || typeof value !== 'object') throw error('confirmation', 'The cloud reported a commit without a document snapshot. Refresh to verify the outcome.');
    return { ...value, id: docId, lines: visibleLines(value) };
  }

  async register(docId, identity, previousCartId = '') {
    const now = Date.now(), person = await this._identity({ ...identity });
    if (!person.pharmacistKey || previousCartId && !pathKey(previousCartId)) throw error('name', 'Enter a valid pharmacist name.');
    return this._transaction(docId, person, current => registerMutation(current, person, previousCartId, now));
  }

  async saveCount(docId, productId, identity, quantity, entries = null) {
    const now = Date.now(), requested = { ...identity };
    let reviewed;
    try { reviewed = entries === null ? null : structuredClone(entries); }
    catch { throw error('expiries', 'Expiry allocation must contain plain batch data.'); }
    const person = await this._identity(requested), product = await this._product(productId);
    return this._transaction(docId, person, current => countMutation(current, product, person, quantity, reviewed, now));
  }
  async removeLine(docId, productId, identity) {
    const now = Date.now(), person = await this._identity({ ...identity });
    if (!pathKey(productId)) throw error('invalid', 'Choose a valid product.');
    return this._transaction(docId, person, current => removeMutation(current, productId, person, now));
  }
  async resolveEvents(docId, productId, identity, expectedKeys, apply) {
    const now = Date.now(), reviewed = Array.isArray(expectedKeys) ? expectedKeys.map(String) : expectedKeys;
    const person = await this._identity({ ...identity });
    if (!pathKey(productId)) throw error('invalid', 'Choose a valid product.');
    return this._transaction(docId, person, current => resolveEventsMutation(current, productId, person, reviewed, apply, now));
  }

  stop() {
    this._running = false;
    this._generation++;
    this._starting = null;
    for (const { ref, event, callback } of this._listeners) ref.off(event, callback);
    this._listeners = [];
    for (const timer of this._timers.values()) clearTimeout(timer);
    this._timers.clear();
    this._verified = null;
    this.account = null;
    this.products.clear();
    this.docs.clear();
    this.accounts.clear();
    this._connection(false);
  }
}
