// node eval/test.js
const B = require('../engine/billing'), assert = require('assert'), inv = (invoice, total, o = {}) => ({ invoice, total, client: 'Cedar Health Ltd', owner: 'Ana', quote_id: 'Q-3001', invoice_date: '2026-10-01', due_date: '2026-10-31', ...o });
const A = inv('INV-3001-01', 504), C = inv('INV-3001-02', 504), D = inv('INV-3002-01', 700, { quote_id: 'Q-3002' }), E = inv('INV-3009-01', 700, { client: 'Dune Foods Inc', quote_id: 'Q-3009' }), pay = (amount, reference = '', payer = 'CEDAR HEALTH', date = '2026-11-02') => B.matchPayment({ payment_id: 'x', amount, reference, payer, date }, [A, C, D, E]);
const t = { 'number typed any way': () => ['INV-3001-01', 'inv 300101', 'Invoice no.3001-01', 'INV300101'].forEach(r => assert.deepEqual(pay(504, r).to, { 'INV-3001-01': 504 }, r)),
 'two numbers, one payment': () => assert.deepEqual(pay(1204, 'INV-3001-02 INV-3002-01').to, { 'INV-3001-02': 504, 'INV-3002-01': 700 }),
 'bank fee and part payment': () => { assert.match(pay(484, 'INV-3001-01').why, /bank fee/); assert.match(pay(250, 'INV-3001-01').why, /part/); },
 'too much money asks': () => assert.equal(pay(900, 'INV-3001-01').sure, false),
 'same amount twice asks': () => assert.equal(pay(504).sure, false),
 'another client with the same amount is not used': () => assert.deepEqual(pay(700).to, { 'INV-3002-01': 700 }),
 'unknown payer asks, even when the amount fits': () => { const r = pay(700, '', 'RAVEN HOLDINGS'); assert.equal(r.sure, false); assert.equal(r.maybe.length, 2); },
 'already paid asks': () => assert.equal(B.matchPayment({ amount: 504, reference: 'INV-3001-01', payer: 'x', date: '2026-11-02' }, [A], { 'INV-3001-01': 50400 }).sure, false),
 'rounding lands on the last invoice': () => { const p = B.planInvoices({ quote_id: 'Q-1', term_months: 12, free_months: 0, billing: 'quarterly', contract_value: 1000.01, start_date: '2026-11-30', signed_date: '2026-11-01', terms_days: 30 }); assert.deepEqual(p.map(x => x.total), [250, 250, 250, 250.01]); assert.equal(p[1].date, '2027-02-28'); },
 'disputes, promises, recent reminders and waiting payments stay quiet': () => { const r = B.planReminders([A, C, D, { ...E, last_reminded: '2026-12-10' }], {}, [{ sure: false, maybe: ['INV-3002-01'] }], [{ invoice: A.invoice, note: 'dispute' }, { invoice: C.invoice, note: 'promised', until: '2026-12-20' }], '2026-12-14'); assert.equal(r.reminders.length, 0); assert.equal(r.skipped.length, 4); },
 'a broken promise is chased': () => assert.equal(B.planReminders([C], {}, [], [{ invoice: C.invoice, note: 'promised', until: '2026-12-01' }], '2026-12-14').reminders.length, 1) };
for (const [n, f] of Object.entries(t)) { f(); console.log('ok  ' + n); }
