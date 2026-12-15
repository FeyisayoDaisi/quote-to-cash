// From a signed quote to money matched. Plain code: money is never worked out by a model.
// The n8n workflows run this exact file (see workflow/build.js). Amounts are held in cents.

const cents = v => Math.round(Number(v) * 100), money = c => c / 100;
const DAY = 864e5, at = s => Date.parse(s + 'T00:00:00Z'), iso = t => new Date(t).toISOString().slice(0, 10), days = (a, b) => Math.round((at(a) - at(b)) / DAY);
const addMonths = (s, n) => { const [y, m, d] = s.split('-').map(Number), x = y * 12 + m - 1 + n; return `${Math.floor(x / 12)}-${String(x % 12 + 1).padStart(2, '0')}-${String(Math.min(d, 28)).padStart(2, '0')}`; };
const addDays = (s, n) => iso(at(s) + n * DAY);
const yes = v => v === true || /^(true|yes|1)$/i.test(String(v));

const RULES = { discount_needs_approval_above: 20, bank_fee_up_to: 35, chase_after_days: 3, firm_after_days: 14, owner_after_days: 30, days_between_reminders: 7, tax_pct_up_to: 30, terms_days_up_to: 120, term_months_up_to: 120, discount_always_checked_above: 50 };

// ---------- 1. Can this quote be billed yet? ----------
function checkQuote(q, rules = RULES) {
  const f = [], flag = (code, message) => f.push({ code, message });
  if (!String(q.billing_email || '').includes('@')) flag('no_billing_email', 'No billing email, so the invoice has nowhere to go.');
  if (yes(q.po_required) && !q.po_number) flag('po_missing', 'The client needs a purchase order number on the invoice and there is none.');
  if (cents(q.crm_amount) !== cents(q.contract_value) + cents(q.setup_fee || 0)) flag('amount_differs_from_crm', `The signed quote comes to ${money(cents(q.contract_value) + cents(q.setup_fee || 0)).toFixed(2)} and the CRM says ${Number(q.crm_amount).toFixed(2)}.`);
  if (Number(q.discount_pct) > rules.discount_needs_approval_above && !yes(q.discount_approved)) flag('discount_not_approved', `The ${q.discount_pct}% discount was never approved.`);
  for (const k of ['quote_id', 'client', 'signed_date', 'start_date', 'term_months', 'billing']) if (!q[k]) flag('missing_detail', `Missing: ${k.replace(/_/g, ' ')}.`);
  // A value can be present and still make no sense. Each of these would otherwise reach the approver as "No problems found".
  const num = v => (v === '' || v === null || v === undefined) ? NaN : Number(v), odd = message => flag('value_out_of_range', message);
  if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(String(q.billing_email || '').trim()) && String(q.billing_email || '').includes('@')) flag('billing_email_unclear', 'The billing email is not one plain address.');
  if (!(num(q.contract_value) > 0)) odd(`The contract value is ${q.contract_value}. It must be a number above zero.`);
  if (num(q.setup_fee || 0) < 0 || Number.isNaN(num(q.setup_fee || 0))) odd(`The setup fee is ${q.setup_fee}.`);
  if (!Number.isInteger(num(q.free_months || 0)) || num(q.free_months || 0) < 0 || num(q.free_months || 0) >= num(q.term_months)) odd(`Free months is ${q.free_months}. It must be a whole number from 0 to less than the term.`);
  if (q.term_months && !(Number.isInteger(num(q.term_months)) && num(q.term_months) > 0 && num(q.term_months) <= rules.term_months_up_to)) odd(`The term is ${q.term_months} months. Expected a whole number up to ${rules.term_months_up_to}.`);
  if (!(num(q.tax_pct || 0) >= 0 && num(q.tax_pct || 0) <= rules.tax_pct_up_to)) odd(`Tax is ${q.tax_pct}%. Expected 0 to ${rules.tax_pct_up_to}.`);
  if (!(Number.isInteger(num(q.terms_days)) && num(q.terms_days) >= 0 && num(q.terms_days) <= rules.terms_days_up_to)) odd(`Payment terms are ${q.terms_days === '' || q.terms_days == null ? 'missing' : q.terms_days + ' days'}. Expected 0 to ${rules.terms_days_up_to} days.`);
  if (!(num(q.discount_pct || 0) >= 0 && num(q.discount_pct || 0) <= 100)) odd(`The discount is ${q.discount_pct}%.`);
  else if (num(q.discount_pct || 0) > rules.discount_always_checked_above && yes(q.discount_approved)) flag('discount_check_approval', `The ${q.discount_pct}% discount arrived marked as approved. Confirm who approved it.`);
  const realDate = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(at(v)) && iso(at(v)) === v;
  for (const k of ['signed_date', 'start_date']) if (q[k] && !realDate(q[k])) flag('date_unclear', `${k.replace(/_/g, ' ')} is ${q[k]}. Use YYYY-MM-DD.`);
  if (realDate(q.signed_date) && realDate(q.start_date) && (days(q.signed_date, q.start_date) > 366 || days(q.start_date, q.signed_date) > 731)) flag('date_unclear', `The start date ${q.start_date} is far from the signing date ${q.signed_date}.`);
  if (/^[=+\-@]/.test(String(q.client || '').trim()) || /[<>]/.test(String(q.client || ''))) flag('client_name_unclear', 'The client name starts like a spreadsheet formula or contains markup.');
  return f;
}

// ---------- 2. Every invoice this quote will ever need ----------
function planInvoices(q) {
  const free = Number(q.free_months) || 0, paid = Number(q.term_months) - free, step = { upfront: paid, quarterly: 3, monthly: 1 }[q.billing];
  if (!step || paid <= 0 || paid % step) throw new Error(`Cannot split ${paid} paid months into ${q.billing} invoices for ${q.quote_id}`);
  const withTax = net => net + Math.round(net * Number(q.tax_pct || 0) / 100), out = [];
  const add = (period, date, net) => out.push({ quote_id: q.quote_id, client: q.client, owner: q.owner, billing_email: q.billing_email, po_number: q.po_number || '', period, date, due_date: addDays(date, Number(q.terms_days)), net: money(net), tax: money(withTax(net) - net), total: money(withTax(net)) });
  if (Number(q.setup_fee)) add('setup', q.signed_date, cents(q.setup_fee));
  const n = paid / step, all = cents(q.contract_value), each = Math.floor(all / n);
  for (let k = 0; k < n; k++) { const d = addMonths(q.start_date, free + k * step); add(d.slice(0, 7), d, k === n - 1 ? all - each * (n - 1) : each); }   // the last one carries the rounding
  return out;
}

// ---------- 3. What the ledger got wrong ----------
function findLeaks(quotes, ledger, today, grace = 10) {
  const out = [], byKey = {};
  for (const r of ledger) (byKey[r.quote_id + '|' + r.period] ??= []).push(r);
  const planned = new Set();
  for (const q of quotes) for (const p of planInvoices(q)) {
    const key = p.quote_id + '|' + p.period, rows = byKey[key] || []; planned.add(key);
    const leak = (type, amount, extra = {}) => out.push({ quote_id: p.quote_id, client: p.client, period: p.period, type, amount: money(amount), ...extra });
    if (!rows.length) { if (days(today, p.date) >= grace) leak('never_invoiced', cents(p.total)); continue; }
    if (cents(rows[0].total) !== cents(p.total)) leak('wrong_amount', cents(p.total) - cents(rows[0].total), { invoice: rows[0].invoice });
    for (const r of rows.slice(1)) leak('billed_twice', -cents(r.total), { invoice: r.invoice });
  }
  for (const [k, rows] of Object.entries(byKey)) if (!planned.has(k)) for (const r of rows) out.push({ quote_id: r.quote_id, client: r.client, period: r.period, type: 'billed_in_free_month', amount: -Number(r.total), invoice: r.invoice });
  return out;
}

// ---------- 4. Whose money is this? ----------
const plain = s => String(s || '').toUpperCase().replace(/\b(LTD|LIMITED|INC|LLC|GROUP|PLC|CO)\b\.?/g, '').replace(/[^A-Z0-9]/g, '');
const sameClient = (a, b) => plain(a) !== '' && plain(a) === plain(b);
const full = s => String(s || '').toUpperCase().replace(/\bLIMITED\b/g, 'LTD').replace(/[^A-Z0-9]/g, '');   // the name as written, endings kept
// Two clients can share a name once "Ltd" and "Group" are dropped (Apex Group, Apex Ltd). Then only the name as written can tell them apart.
function ofThisPayer(list, payer) {
  const id = i => full(i.client) + '|' + String(i.billing_email || '').toLowerCase(), ids = l => new Set(l.map(id)).size;
  if (ids(list) < 2) return { list, clash: false };
  const exact = list.filter(i => full(i.client) === full(payer));
  return ids(exact) === 1 ? { list: exact, clash: false } : { list, clash: true };
}
// Returns { to: {invoice: amount}, sure, why }. When it is not sure, "to" is empty and a person decides.
function matchPayment(p, invoices, paid = {}, rules = RULES) {
  const amt = cents(p.amount), fee = rules.bank_fee_up_to * 100, open = i => cents(i.total) - (paid[i.invoice] || 0), short = i => open(i) > fee;
  const sure = (list, why) => ({ sure: true, why, to: Object.fromEntries(list.map(([i, c]) => [i.invoice, money(c)])) });
  const ask = (why, maybe = []) => ({ sure: false, why, to: {}, maybe: maybe.map(i => i.invoice).slice(0, 3) });
  const oldest = [...invoices].sort((a, b) => a.invoice_date < b.invoice_date ? -1 : a.invoice_date > b.invoice_date ? 1 : a.invoice < b.invoice ? -1 : 1);
  const digits = new Set(String(p.reference || '').replace(/(\d)[-/.](?=\d)/g, '$1').match(/\d{4,}/g) || [])   // INV-3001-01 and inv 300101 are the same number
    , isQuote = /Q-?\d{4}/i.test(p.reference || '');
  const named = isQuote ? [] : oldest.filter(i => digits.has(i.invoice.replace(/\D/g, '')));
  if (named.length) {
    const live = named.filter(short);
    if (!live.length) return ask('The invoice it names is already paid. This may be a second payment.', named);
    const sum = live.reduce((a, i) => a + open(i), 0);
    if (amt === sum) return sure(live.map(i => [i, open(i)]), 'invoice number and amount');
    if (live.length === 1 && amt < sum) {
      if (sum - amt <= fee) return sure([[live[0], amt]], 'invoice number, short by a bank fee');
      // A part payment has only the invoice number to go on. One wrong digit, or a number copied from someone else's invoice, would put the money on another client's account.
      if (!sameClient(live[0].client, p.payer)) return ask('The invoice number belongs to another client and the amount does not match it.', live);
      return sure([[live[0], amt]], 'invoice number, part payment');
    }
    return ask('The invoice number is there, but the amount does not fit.', live);
  }
  if (isQuote) {
    const q = 'Q-' + p.reference.match(/Q-?(\d{4})/i)[1], hit = oldest.filter(i => i.quote_id === q && short(i) && open(i) === amt);
    if (hit.length > 1) return ask('This quote has several open invoices for exactly this amount.', hit);
    return hit.length ? sure([[hit[0], amt]], 'quote number and amount') : ask('The quote number is there, but no open invoice has that amount.', oldest.filter(i => i.quote_id === q && short(i)));
  }
  const who = ofThisPayer(oldest.filter(i => sameClient(i.client, p.payer) && short(i) && i.invoice_date <= p.date), p.payer), theirs = who.list;
  if (who.clash) return ask('Two clients have names this payer could be. A person decides whose money it is.', theirs);
  const exact = theirs.filter(i => open(i) === amt);
  if (exact.length === 1) return sure([[exact[0], amt]], 'client name and amount');
  if (exact.length) return ask('This client has several open invoices for exactly this amount.', exact);   // same balance either way, but the wrong one would get chased
  const sets = [];
  for (let m = 3; m < 1 << Math.min(theirs.length, 10); m++) { const s = theirs.filter((_, k) => m >> k & 1); if (s.length > 1 && s.reduce((a, i) => a + open(i), 0) === amt) sets.push(s); }
  if (sets.length === 1) return sure(sets[0].map(i => [i, open(i)]), 'client name, one payment for several');
  if (theirs.length) return ask('The client is known, but the amount does not fit one invoice or one set of them.', theirs);
  return ask('No invoice number, and the payer is not a client we know.', oldest.filter(i => short(i) && open(i) === amt));
}
function matchAll(payments, invoices, rules = RULES, before = {}) {
  const paid = Object.fromEntries(Object.entries(before).map(([k, v]) => [k, cents(v)])), results = [];
  for (const p of [...payments].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.payment_id < b.payment_id ? -1 : 1)) {
    const r = matchPayment(p, invoices, paid, rules); for (const [i, v] of Object.entries(r.to)) paid[i] = (paid[i] || 0) + cents(v);
    results.push({ ...p, ...r });
  }
  return { results, paid: Object.fromEntries(Object.entries(paid).map(([k, v]) => [k, money(v)])) };
}

// ---------- 5. Who to chase today ----------
function planReminders(invoices, paid, unsure, notes, today, rules = RULES) {
  const quiet = {}, skipped = [], by = {};
  for (const n of notes) if (n.note === 'dispute') quiet[n.invoice] = 'in dispute'; else if (n.note === 'promised' && n.until >= today) quiet[n.invoice] = `agreed to pay by ${n.until}`;
  const waiting = unsure.filter(p => !p.sure).flatMap(p => p.maybe || []);
  for (const i of invoices) {
    const owed = cents(i.total) - cents(paid[i.invoice] || 0), late = days(today, i.due_date);
    if (owed <= rules.bank_fee_up_to * 100 || late < rules.chase_after_days) continue;
    const why = quiet[i.invoice] || (waiting.includes(i.invoice) ? 'a payment is waiting to be checked' : i.last_reminded && days(today, i.last_reminded) < rules.days_between_reminders ? 'reminded this week' : '');
    if (why) { skipped.push({ invoice: i.invoice, client: i.client, why }); continue; }
    (by[i.client] ??= { client: i.client, owner: i.owner, billing_email: i.billing_email, invoices: [], total: 0, days_late: 0 });
    by[i.client].invoices.push({ invoice: i.invoice, owed: money(owed), days_late: late }); by[i.client].total = money(cents(by[i.client].total) + owed); by[i.client].days_late = Math.max(by[i.client].days_late, late);
  }
  const reminders = Object.values(by).map(c => ({ ...c, step: c.days_late >= rules.owner_after_days ? 'account owner calls' : c.days_late >= rules.firm_after_days ? 'firm' : 'friendly' })).sort((a, b) => b.total - a.total);
  return { reminders, skipped };
}
function reminderText(r) {
  const list = r.invoices.map(i => `${i.invoice}: ${i.owed.toLocaleString('en-US', { minimumFractionDigits: 2 })}, ${i.days_late} days past due`).join('\n');
  const one = r.invoices.length === 1;
  return r.step === 'friendly'
    ? `Hello,\n\nOur records show ${one ? 'this invoice is' : 'these invoices are'} now past due:\n\n${list}\n\nIf payment is already on its way, please ignore this. Otherwise, could you tell us the date to expect it?\n\nThank you,\n${r.owner}`
    : `Hello,\n\n${one ? 'This invoice is' : 'These invoices are'} still unpaid:\n\n${list}\n\nPlease confirm a payment date by reply this week. If something is holding it up, such as a missing purchase order or a question about the amount, tell us and we will sort it out.\n\nThank you,\n${r.owner}`;
}

if (typeof module !== 'undefined') module.exports = { RULES, checkQuote, planInvoices, findLeaks, matchPayment, matchAll, planReminders, reminderText, cents, sameClient };
