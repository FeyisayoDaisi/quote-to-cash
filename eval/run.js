// node eval/run.js [fresh] : runs every step on the samples and marks it against the answer key
const fs = require('fs'), path = require('path'), R = path.join(__dirname, '..'), B = require('../engine/billing'), c = B.cents, set = process.argv[2] || '', S = path.join(R, 'samples', set), O = path.join(R, 'results', set || 'first');
const csv = f => { const [h, ...r] = fs.readFileSync(path.join(S, f), 'utf8').trim().split('\n').map(l => l.split(',')); return r.map(v => Object.fromEntries(h.map((k, i) => [k, v[i]]))); };
const quotes = csv('quotes.csv'), ledger = csv('ledger.csv'), bank = csv('bank.csv'), notes = csv('notes.csv'), key = JSON.parse(fs.readFileSync(path.join(S, 'answers.json'))), today = key.today;
const emails = Object.fromEntries(quotes.map(q => [q.client, q.billing_email])); ledger.forEach(r => r.billing_email = emails[r.client]);
const out = {}, pct = (a, b) => +(100 * a / b).toFixed(1);

const held = Object.fromEntries(quotes.map(q => [q.quote_id, B.checkQuote(q).map(f => f.code)]).filter(x => x[1].length));
out.quotes = { total: quotes.length, problems_planted: Object.keys(key.holds).length, caught: Object.entries(key.holds).filter(([q, w]) => held[q]?.includes(w)).length, held_by_mistake: Object.keys(held).filter(q => !key.holds[q]).length };

const plan = quotes.flatMap(B.planInvoices), want = Object.fromEntries(key.schedule.map(s => [s.quote_id + s.period, s]));
out.schedule = { invoices: key.schedule.length, right_amount_and_date: plan.filter(p => { const w = want[p.quote_id + p.period]; return w && w.date === p.date && c(w.total) === c(p.total); }).length, planned: plan.length };

const leaks = B.findLeaks(quotes, ledger, today), id = l => [l.quote_id, l.period, l.type, c(l.amount)].join(), K = new Set(key.leaks.map(id)), sum = t => leaks.filter(l => l.type === t).reduce((a, l) => a + l.amount, 0);
out.leaks = { ledger_rows: ledger.length, planted: key.leaks.length, caught: leaks.filter(l => K.has(id(l))).length, false_alarms: leaks.filter(l => !K.has(id(l))).length, never_invoiced_value: +sum('never_invoiced').toFixed(2), under_billed_value: +leaks.filter(l => l.type === 'wrong_amount' && l.amount > 0).reduce((a, l) => a + l.amount, 0).toFixed(2) };

const same = (a, b) => { const x = Object.keys(a), y = Object.keys(b); return x.length === y.length && x.every(k => c(a[k]) === c(b[k] ?? -1)); };
const mark = res => { const r = { payments: res.length, matched_right: 0, matched_wrong: 0, sent_to_a_person: 0, of_those_a_person_was_needed: 0, wrong: [] };
  for (const p of res) { const t = key.payments[p.payment_id], needs = !Object.keys(t.to).length || t.why === 'parent' || /several open invoices/.test(p.why || ''); if (!p.sure) { r.sent_to_a_person++; needs && r.of_those_a_person_was_needed++; } else if (same(p.to, t.to)) r.matched_right++; else { r.matched_wrong++; r.wrong.push(p.payment_id + ' ' + t.why); } } r.matched_without_a_person_pct = pct(r.matched_right, res.length); return r; };
const M = B.matchAll(bank, ledger); out.payments = mark(M.results);
// the comparison: match on amount alone, oldest first, as a spreadsheet lookup does
const taken = new Set(), simple = bank.map(p => { const i = ledger.find(i => !taken.has(i.invoice) && c(i.total) === c(p.amount) && i.invoice_date <= p.date); if (i) taken.add(i.invoice); return { ...p, sure: !!i, to: i ? { [i.invoice]: +p.amount } : {} }; });
out.payments_amount_only = mark(simple);

const chase = new Set(key.chase), score = list => ({ invoices_chased: list.length, right: list.filter(i => chase.has(i)).length, wrongly_chased: list.filter(i => !chase.has(i)).length, missed: key.chase.filter(i => !list.includes(i)).length });
const P = B.planReminders(ledger, M.paid, M.results, notes, today); out.reminders = { ...score(P.reminders.flatMap(r => r.invoices.map(i => i.invoice))), messages: P.reminders.length, held_back: P.skipped.length };
out.reminders_amount_only = score(ledger.filter(i => !taken.has(i.invoice) && i.due_date < today && (Date.parse(today) - Date.parse(i.due_date)) / 864e5 >= 3).map(i => i.invoice));
fs.mkdirSync(O, { recursive: true }); fs.writeFileSync(path.join(O, 'summary.json'), JSON.stringify(out, null, 1));
fs.writeFileSync(path.join(O, 'leaks.json'), JSON.stringify(leaks, null, 1)); fs.writeFileSync(path.join(O, 'for_a_person.json'), JSON.stringify(M.results.filter(r => !r.sure).map(({ payment_id, payer, reference, amount, why, maybe }) => ({ payment_id, payer, reference, amount, why, maybe })), null, 1));
fs.writeFileSync(path.join(O, 'paid.csv'), 'invoice,paid\n' + Object.entries(M.paid).map(x => x.join()).join('\n') + '\n');
delete out.payments_amount_only.wrong; console.log(JSON.stringify(out, null, 1));
