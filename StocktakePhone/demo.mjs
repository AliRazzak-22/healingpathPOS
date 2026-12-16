import { registerMutation, countMutation, removeMutation, resolveEventsMutation } from './core.mjs';

const products = [
  { id: 'p-panadol', brandName: 'Panadol Advance 500 mg', scientificName: 'Paracetamol', form: 'أقراص', dose: '500 mg', company: 'Haleon', stockBase: 120, purchasePriceTop: 6000, units: [{ name: 'علبة', perNext: 10 }, { name: 'شريط', perNext: 10 }, { name: 'حبة', perNext: 1 }], expiry: '2028-04', barcodes: ['123456789'], batches: [] },
  { id: 'p-augmentin', brandName: 'Augmentin 1 g — أقراص مضاد حيوي للاستخدام الفموي', scientificName: 'Amoxicillin / Clavulanic acid', form: 'أقراص', dose: '1 g', company: 'GSK', stockBase: 28, purchasePriceTop: 14000, units: [{ name: 'علبة', perNext: 14 }, { name: 'حبة', perNext: 1 }], expiry: '2027-03', barcodes: ['222222222'], batches: [{ id: 'b1', expiry: '2027-03', qtyBase: 14 }, { id: 'b2', expiry: '2028-06', qtyBase: 14 }] },
  { id: 'p-brufen', brandName: 'Brufen 400 mg', scientificName: 'Ibuprofen', form: 'أقراص', dose: '400 mg', company: 'Abbott', stockBase: 60, purchasePriceTop: 4500, units: [{ name: 'علبة', perNext: 30 }, { name: 'حبة', perNext: 1 }], expiry: '2028-09', barcodes: ['333333333'], batches: [] },
  { id: 'p-arabic', brandName: 'أسبرين بروتكت 100 ملغ', scientificName: 'Acetylsalicylic acid', form: 'أقراص', dose: '100 mg', company: 'Bayer', stockBase: 90, purchasePriceTop: 6000, units: [{ name: 'علبة', perNext: 30 }, { name: 'حبة', perNext: 1 }], expiry: '2028-11', barcodes: [], batches: [] },
  { id: 'p-zero', brandName: 'Panadol Extra', scientificName: 'Paracetamol / Caffeine', form: 'أقراص', stockBase: 0, purchasePriceTop: 3000, units: [{ name: 'علبة', perNext: 24 }, { name: 'حبة', perNext: 1 }], expiry: '', barcodes: [], batches: [] },
];
const clone = value => structuredClone(value);
export class DemoStore {
  constructor(callbacks) { this.callbacks = callbacks; this.connected = true; this.products = clone(products); this.docs = [{ id: 'demo-annual', type: 'annual', year: 2026, status: 'draft', lines: [], carts: {}, removedLines: {}, selectionMode: 'selected', version: 2, createdAt: Date.now(), updatedAt: Date.now() }]; }
  async start() {
    this.callbacks.onProducts(clone(this.products)); this.callbacks.onDocs(clone(this.docs)); this.callbacks.onAccounts([{ id: 'demo-staff', name: 'الكادر التجريبي', role: 'staff' }]); this.callbacks.onConnection(true);
    globalThis.StocktakePreview = {
      setConnected: value => { this.connected = value; this.callbacks.onConnection(value); },
      closeSession: () => { this.docs[0].status = 'closed'; this.emit(); },
      revokeAccount: () => this.callbacks.onAccountRevoked?.(),
      externalCount: (productId, quantity = 12) => { this.docs[0] = countMutation(this.docs[0], this.products.find(p => p.id === productId), { id: 'other-staff', name: 'هاتف أحمد', cartId: 'other-phone' }, quantity, null); this.emit(); },
      addEvents: productId => { const line = this.docs[0].lines.find(l => l.productId === productId); if (line) { line.saleEvents = [{ key: 'sales:demo-sale:create:v1', deltaBase: -2, kind: 'بيع', ts: Date.now(), handled: false }]; line.updatedAt = Math.max(Date.now(), +line.updatedAt || 0) + 1; this.docs[0].updatedAt = line.updatedAt; this.emit(); } },
      state: () => clone({ products: this.products, docs: this.docs }),
    };
  }
  async verify(account, password) { return account.id === 'demo-staff' && password === 'جرد'; }
  emit() { this.callbacks.onDocs(clone(this.docs)); }
  check() { if (!this.connected) throw Object.assign(new Error('offline'), { code: 'offline' }); }
  async register(docId, identity, previousCartId) { this.check(); this.docs[0] = registerMutation(this.docs[0], identity, previousCartId); this.emit(); return clone(this.docs[0]); }
  async saveCount(docId, productId, identity, quantity, entries) { this.check(); this.docs[0] = countMutation(this.docs[0], this.products.find(p => p.id === productId), identity, quantity, entries); this.emit(); return clone(this.docs[0]); }
  async removeLine(docId, productId, identity) { this.check(); this.docs[0] = removeMutation(this.docs[0], productId, identity); this.emit(); return clone(this.docs[0]); }
  async resolveEvents(docId, productId, identity, keys, apply) { this.check(); this.docs[0] = resolveEventsMutation(this.docs[0], productId, identity, keys, apply); this.emit(); return clone(this.docs[0]); }
  stop() { delete globalThis.StocktakePreview; }
}
