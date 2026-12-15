// Builds the n8n workflows from engine/billing.js, so the rules under test are the rules that run.
// node workflow/build.js
const fs = require('fs'), path = require('path');
const engine = fs.readFileSync(path.join(__dirname, '../engine/billing.js'), 'utf8').replace(/\nif \(typeof module[\s\S]*$/, '\n');
let x = 0, nodes = [], links = {};
const node = (name, type, typeVersion, parameters, extra = {}) => { nodes.push({ id: name.toLowerCase().replace(/[^a-z]+/g, '-'), name, type: 'n8n-nodes-base.' + type, typeVersion, position: [x += 240, extra.y ?? 300], parameters, ...Object.fromEntries(Object.entries(extra).filter(([k]) => k !== 'y')) }); return name; };
const link = (a, b, out = 0) => { const m = (links[a] ??= { main: [] }).main; while (m.length <= out) m.push([]); m[out].push({ node: b, type: 'main', index: 0 }); };
const chain = (...n) => n.reduce((a, b) => (link(a, b), b));
const save = (file, id, name) => { fs.writeFileSync(path.join(__dirname, file), JSON.stringify({ id, name, nodes, connections: links, settings: { executionOrder: 'v1' }, active: false }, null, 2)); nodes = []; links = {}; x = 0; };
const table = value => ({ __rl: true, mode: 'name', value }), INV = 'qtc_invoices', PAY = 'qtc_payments', APP = 'qtc_approvals';
const code = (name, js, extra) => node(name, 'code', 2, { jsCode: js }, extra);
const getAll = (name, t) => node(name, 'dataTable', 1, { resource: 'row', operation: 'get', dataTableId: table(t), returnAll: true }, { alwaysOutputData: true, executeOnce: true });
const insert = (name, t) => node(name, 'dataTable', 1, { resource: 'row', operation: 'insert', dataTableId: table(t), columns: { mappingMode: 'autoMapInputData', value: null }, options: {} });
const update = (name, t, key, cols) => node(name, 'dataTable', 1, { resource: 'row', operation: 'update', dataTableId: table(t), matchType: 'allConditions', filters: { conditions: [{ keyName: key, condition: 'eq', keyValue: `={{ $json.${key} }}` }] }, columns: { mappingMode: 'defineBelow', value: Object.fromEntries(cols.map(c => [c, `={{ $json.${c} }}`])) }, options: {} });
const when = (name, leftValue) => node(name, 'if', 2.2, { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 }, combinator: 'and', conditions: [{ id: 'yes', leftValue, rightValue: '', operator: { type: 'boolean', operation: 'true', singleValue: true } }] }, options: {} });
// Outside calls keep going on failure. The result is always written down.
const call = (name, cred, p) => node(name, 'httpRequest', 4.2, { authentication: 'predefinedCredentialType', nodeCredentialType: cred, options: { timeout: 60000 }, ...p }, { retryOnFail: true, maxTries: 3, waitBetweenTries: 2000, onError: 'continueRegularOutput' });
const post = (url, jsonBody, headers = {}) => ({ method: 'POST', url, sendBody: true, specifyBody: 'json', jsonBody, sendHeaders: true, headerParameters: { parameters: Object.entries({ Accept: 'application/json', ...headers }).map(([name, value]) => ({ name, value })) } });
const SET = { accounting: 'none', slack_channel: '', reminders: 'off', home_currency: 'USD', quickbooks_url: 'https://sandbox-quickbooks.api.intuit.com', quickbooks_company_id: '', quickbooks_item_id: '', xero_tenant_id: '', xero_account_code: '' };
const settings = () => node('Settings', 'set', 3.4, { mode: 'manual', includeOtherFields: true, options: { stripBinary: false }, assignments: { assignments: Object.entries(SET).map(([name, value]) => ({ id: name, name, value, type: 'string' })) } }, { notes: 'accounting: none, quickbooks or xero. reminders: off or gmail. Leave slack_channel empty to switch Slack off. Use the same settings in each workflow.' });
const S = k => `$('Settings').first().json.${k}`;
const slack = (name, js) => call(name, 'slackApi', post('https://slack.com/api/chat.postMessage', `={{ JSON.stringify({ channel: ${S('slack_channel')}, text: ${js} }) }}`));
const rows = n => `$('${n}').all().map(i => i.json).filter(r => r.id)`;

// ---------- 0. setup ----------
node('Run once', 'manualTrigger', 1, {});
const make = (name, t, text, num) => node(name, 'dataTable', 1, { resource: 'table', operation: 'create', tableName: t, options: { createIfNotExists: true }, columns: { column: [...text.map(name => ({ name, type: 'string' })), ...num.map(name => ({ name, type: 'number' }))] } });
make('Make the invoice table', INV, ['invoice', 'quote_id', 'client', 'owner', 'billing_email', 'po_number', 'period', 'invoice_date', 'due_date', 'status', 'accounting', 'approved_by', 'last_reminded', 'note', 'note_until'], ['net', 'tax', 'total', 'paid']);
make('Make the payment table', PAY, ['payment_id', 'date', 'payer', 'reference', 'status', 'applied_to', 'why'], ['amount']);
make('Make the approval table', APP, ['quote_id', 'client', 'flags', 'status', 'approval_link', 'decided_by', 'decided_at', 'reason'], ['total']);
chain('Run once', 'Make the invoice table', 'Make the payment table', 'Make the approval table');
save('0-setup.json', 'QtcSetup', 'Quote to Cash 0: run once to set up');

// ---------- 1. a quote is signed ----------
node('Quote signed', 'webhook', 2, { httpMethod: 'POST', path: 'quote-signed', authentication: 'headerAuth', responseMode: 'onReceived', options: {} }, { webhookId: 'qtc-quote-signed', notes: 'Point your CRM or signing tool here when a quote is signed.' });
settings();
getAll('Get approvals', APP);
code('Check and plan', `${engine}
const q = $('Quote signed').first().json.body, seen = ${rows('Get approvals')}.find(r => r.quote_id === q.quote_id && r.status !== 'rejected');
if (seen && seen.client === q.client) return [];            // the same quote sent twice is billed once
const flags = checkQuote(q); let plan = [], broken = '';
if (seen) flags.push({ code: 'quote_id_in_use', message: 'This quote number is already in use for ' + seen.client + '.' });
try { plan = planInvoices(q); } catch (e) { broken = e.message; }
if (broken) flags.push({ code: 'cannot_plan', message: broken });
return [{ json: { quote_id: q.quote_id, client: q.client, total: plan.reduce((a, p) => a + cents(p.total), 0) / 100, flags: flags.map(f => f.message).join(' | '), status: 'waiting', approval_link: $execution.resumeFormUrl } }];`);
insert('Log it as waiting', APP);
code('Show the plan', `${engine}
const q = $('Quote signed').first().json.body; let plan = []; try { plan = planInvoices(q); } catch (e) {}
const cut = plan.length > 8 ? [...plan.slice(0, 7), null, plan[plan.length - 1]] : plan;
return [{ json: { ...$('Log it as waiting').first().json, rows: cut.map(p => p ? '<tr><td>' + p.period + '</td><td>' + p.date + '</td><td>' + p.total.toFixed(2) + '</td></tr>' : '<tr><td>and ' + (plan.length - 8) + ' more</td><td></td><td></td></tr>').join('') } }];`);
when('Slack on?', `={{ ${S('slack_channel')} !== '' }}`);
slack('Tell the approver in Slack', `'Billing plan to approve: ' + $('Show the plan').first().json.client + ', ' + $('Show the plan').first().json.total.toFixed(2) + '\\n' + ($('Show the plan').first().json.flags || 'No problems found.') + '\\n' + $('Show the plan').first().json.approval_link`);
const L = `$('Show the plan').first().json`;
node('A person approves', 'wait', 1.1, { resume: 'form', formTitle: `=Billing plan for {{ ${L}.client }}`, formDescription: `={{ $json.problem ? 'Not saved yet: ' + $json.problem : (${L}.flags ? 'Check this first: ' + ${L}.flags : 'No problems found.') }}`,
  formFields: { values: [
    { fieldLabel: 'Plan', fieldType: 'html', elementName: 'plan', html: `=<p>Quote {{ ${L}.quote_id }}, {{ ${L}.total.toFixed(2) }} in all</p><table><tbody><tr><td><b>Invoice</b></td><td><b>Date</b></td><td><b>Amount</b></td></tr>{{ ${L}.rows }}</tbody></table>` },
    { fieldLabel: 'Decision', fieldType: 'dropdown', fieldOptions: { values: [{ option: 'Approve' }, { option: 'Reject' }] }, requiredField: true },
    { fieldLabel: 'Your name', fieldType: 'text', requiredField: true },
    { fieldLabel: 'Billing email', fieldType: 'text', placeholder: 'Only if it is missing or wrong' },
    { fieldLabel: 'Purchase order number', fieldType: 'text', placeholder: 'Only if the client needs one' },
    { fieldLabel: 'Reason', fieldType: 'textarea', placeholder: 'Needed when you reject, or approve something still flagged' } ] },
  options: { appendAttribution: false, respondWithOptions: { values: { respondWith: 'text', formSubmittedText: 'Received. If something was left out, this page will ask again.' } } } }, { webhookId: 'qtc-approval' });
code('Apply the decision', `${engine}
const a = $input.first().json, t = v => String(v ?? '').trim(), q = { ...$('Quote signed').first().json.body };
if (t(a['Billing email'])) q.billing_email = t(a['Billing email']);
if (t(a['Purchase order number'])) q.po_number = t(a['Purchase order number']);
const reject = a['Decision'] === 'Reject', who = t(a['Your name']), reason = t(a['Reason']), left = checkQuote(q);
let plan = [], problem = '';
try { plan = planInvoices(q); } catch (e) { if (!reject) problem = e.message + '. Reject it and send a corrected quote.'; }
if (!who) problem = 'add your name.';
else if (reject && !reason) problem = 'say why you are rejecting it.';
else if (!reject && left.some(f => f.code === 'no_billing_email')) problem = 'add a billing email.';
else if (!reject && left.length && !reason && !problem) problem = 'say why this can be billed. Still flagged: ' + left.map(f => f.message).join(' | ');
return [{ json: { id: $('Log it as waiting').first().json.id, problem, reject, quote_id: q.quote_id, status: reject ? 'rejected' : 'approved', decided_by: who, decided_at: new Date().toISOString(), reason, plan: reject ? [] : plan } }];`);
when('Answer complete?', "={{ $json.problem === '' }}");
update('Record the decision', APP, 'id', ['status', 'decided_by', 'decided_at', 'reason']);
code('One row per invoice', `const d = $('Apply the decision').last().json;
return d.plan.map((p, k) => ({ json: { invoice: p.quote_id.replace(/^Q-?/, 'INV-') + '-' + String(k + 1).padStart(2, '0'), quote_id: p.quote_id, client: p.client, owner: p.owner, billing_email: p.billing_email, po_number: p.po_number, period: p.period, invoice_date: p.date, due_date: p.due_date, net: p.net, tax: p.tax, total: p.total, paid: 0, status: 'planned', accounting: '', approved_by: d.decided_by, last_reminded: '', note: '', note_until: '' } }));`);
insert('Save the plan', INV);
chain('Quote signed', 'Settings', 'Get approvals', 'Check and plan', 'Log it as waiting', 'Show the plan', 'Slack on?', 'Tell the approver in Slack', 'A person approves', 'Apply the decision', 'Answer complete?', 'Record the decision', 'One row per invoice', 'Save the plan');
link('Slack on?', 'A person approves', 1); link('Answer complete?', 'A person approves', 1);
save('1-quote-signed.json', 'QtcQuoteSigned', 'Quote to Cash 1: quote signed');

// ---------- 2. every morning ----------
node('Every weekday at 7', 'scheduleTrigger', 1.2, { rule: { interval: [{ field: 'cronExpression', expression: '0 7 * * 1-5' }] } });
settings();
getAll('Get invoices', INV);
code('Due today', `// An invoice created late is dated today, with the full payment time. It is never backdated.
const move = r => { const late = Math.round((Date.parse(today) - Date.parse(r.invoice_date)) / 864e5); return { ...r, invoice_date: today, due_date: new Date(Date.parse(r.due_date) + late * 864e5).toISOString().slice(0, 10) }; };
const s = ${S('accounting')}, today = new Date().toISOString().slice(0, 10), set = $('Settings').first().json;
return ${rows('Get invoices')}.filter(r => ['planned', 'failed'].includes(r.status) && r.invoice_date <= today).map(move).map(r => ({ json: { ...r, to: s,
  customer_query: "select Id from Customer where DisplayName = '" + String(r.client).replace(/\\\\/g, '\\\\\\\\').replace(/'/g, "\\\\'") + "'",
  xero: { Invoices: [{ Type: 'ACCREC', Status: 'DRAFT', Contact: { Name: r.client, EmailAddress: r.billing_email }, InvoiceNumber: r.invoice, Reference: r.po_number || r.quote_id, Date: r.invoice_date, DueDate: r.due_date, LineAmountTypes: 'Exclusive', LineItems: [{ Description: r.quote_id + ', ' + r.period, Quantity: 1, UnitAmount: r.net, TaxAmount: r.tax, AccountCode: set.xero_account_code }] }] } } }));`);
when('Xero?', "={{ $json.to === 'xero' }}");
call('Create the Xero draft', 'xeroOAuth2Api', post('https://api.xero.com/api.xro/2.0/Invoices', '={{ JSON.stringify($json.xero) }}', { 'xero-tenant-id': `={{ ${S('xero_tenant_id')} }}`, 'Idempotency-Key': '={{ $json.invoice }}' }));
when('QuickBooks?', "={{ $json.to === 'quickbooks' }}");
call('Find the client in QuickBooks', 'quickBooksOAuth2Api', { url: `={{ ${S('quickbooks_url')} }}/v3/company/{{ ${S('quickbooks_company_id')} }}/query`, sendQuery: true, queryParameters: { parameters: [{ name: 'query', value: '={{ $json.customer_query }}' }] }, sendHeaders: true, headerParameters: { parameters: [{ name: 'Accept', value: 'application/json' }] } });
code('Write the invoices', `const due = $('Due today').all().map(i => i.json), s = $('Settings').first().json;
return $input.all().map((i, k) => { const r = due[k], c = i.json.QueryResponse?.Customer?.[0], ok = !!c;
  const item = (Amount, Description) => ({ DetailType: 'SalesItemLineDetail', Amount, Description, SalesItemLineDetail: { ItemRef: { value: String(s.quickbooks_item_id) } } });
  return { json: { invoice: r.invoice, invoice_date: r.invoice_date, due_date: r.due_date, ok, problem: i.json.QueryResponse ? r.client + ' is not a client in QuickBooks' : 'QuickBooks could not be reached',
    body: ok ? { CustomerRef: { value: c.Id }, DocNumber: r.invoice, TxnDate: r.invoice_date, DueDate: r.due_date, BillEmail: { Address: r.billing_email }, Line: [item(r.net, r.quote_id + ', ' + r.period), ...(r.tax ? [item(r.tax, 'Tax')] : [])] } : null } }; });`);
when('Client found?', '={{ $json.ok }}');
call('Create the QuickBooks invoice', 'quickBooksOAuth2Api', post(`={{ ${S('quickbooks_url')} }}/v3/company/{{ ${S('quickbooks_company_id')} }}/invoice?requestid={{ $json.invoice }}`, '={{ JSON.stringify($json.body) }}'));
code('Note Xero', `const d = $('Due today').all().map(i => i.json);
return $input.all().map((i, k) => { const id = i.json.Invoices?.[0]?.InvoiceID; return { json: { invoice: d[k].invoice, invoice_date: d[k].invoice_date, due_date: d[k].due_date, status: id ? 'sent' : 'failed', accounting: id ? 'xero ' + id : 'failed: ' + String(i.json.error?.message || i.json.error || 'no invoice number came back').slice(0, 200) } }; });`);
code('Note QuickBooks', `const d = $('Client found?').all(0).map(i => i.json);
return $input.all().map((i, k) => { const id = i.json.Invoice?.Id; return { json: { invoice: d[k].invoice, invoice_date: d[k].invoice_date, due_date: d[k].due_date, status: id ? 'sent' : 'failed', accounting: id ? 'quickbooks ' + id : 'failed: ' + String(i.json.error?.message || i.json.error || 'no invoice number came back').slice(0, 200) } }; });`);
code('Note missing clients', `return $input.all().map(i => ({ json: { invoice: i.json.invoice, invoice_date: i.json.invoice_date, due_date: i.json.due_date, status: 'failed', accounting: 'failed: ' + i.json.problem } }));`);
code('Note no accounting app', `return $input.all().map(i => ({ json: { invoice: i.json.invoice, invoice_date: i.json.invoice_date, due_date: i.json.due_date, status: 'sent', accounting: 'send by hand' } }));`);
update('Save the result', INV, 'invoice', ['status', 'accounting', 'invoice_date', 'due_date']);
when('Any failed?', `={{ $json.status === 'failed' && ${S('slack_channel')} !== '' }}`);
slack('Say it failed in Slack', `'Invoice not created: ' + $json.invoice + '. ' + $json.accounting`);
chain('Every weekday at 7', 'Settings', 'Get invoices', 'Due today', 'Xero?', 'Create the Xero draft', 'Note Xero', 'Save the result', 'Any failed?', 'Say it failed in Slack');
link('Xero?', 'QuickBooks?', 1); chain('QuickBooks?', 'Find the client in QuickBooks', 'Write the invoices', 'Client found?', 'Create the QuickBooks invoice', 'Note QuickBooks', 'Save the result');
link('Client found?', 'Note missing clients', 1); link('Note missing clients', 'Save the result'); link('QuickBooks?', 'Note no accounting app', 1); link('Note no accounting app', 'Save the result');
save('2-every-morning.json', 'QtcMorning', 'Quote to Cash 2: create invoices that are due');

// ---------- 3. money in ----------
node('Upload the bank file', 'formTrigger', 2.5, { formTitle: 'Payments received', formDescription: 'A CSV with these columns: payment_id, date (YYYY-MM-DD), payer, reference, amount.', authentication: 'basicAuth',
  formFields: { values: [{ fieldLabel: 'Bank file', fieldName: 'bank', fieldType: 'file', multipleFiles: false, acceptFileTypes: '.csv', requiredField: true }] }, options: { path: 'payments-in', appendAttribution: false, respondWithOptions: { values: { respondWith: 'text', formSubmittedText: 'Thank you. Anything that needs a person will be listed in the payment table.' } } } }, { webhookId: 'qtc-payments-in' });
settings();
node('Read the file', 'extractFromFile', 1, { operation: 'csv', binaryPropertyName: "={{ Object.keys($binary)[0] }}", options: { headerRow: true, enableBOM: false } });
getAll('Get past payments', PAY); getAll('Get sent invoices', INV);
code('Match the payments', `${engine}
const seen = new Set(${rows('Get past payments')}.map(r => r.payment_id)), got = $('Read the file').all().map(i => i.json);
const bad = got.find(p => !p.payment_id || !/^\\d{4}-\\d\\d-\\d\\d$/.test(p.date) || !Number.isFinite(Number(p.amount)));
if (bad) throw new Error('This file has a row without a payment id, a YYYY-MM-DD date or an amount: ' + JSON.stringify(bad));
const inv = ${rows('Get sent invoices')}.filter(r => ['sent', 'part paid', 'paid'].includes(r.status)), before = Object.fromEntries(inv.filter(i => i.paid).map(i => [i.invoice, i.paid]));
const { results } = matchAll(got.filter(p => !seen.has(p.payment_id)), inv, RULES, before);
return results.map(r => ({ json: { payment_id: r.payment_id, date: r.date, payer: r.payer, reference: String(r.reference ?? ''), amount: Number(r.amount), status: r.sure ? 'matched' : 'needs a person', applied_to: r.sure ? JSON.stringify(r.to) : (r.maybe || []).join(', '), why: r.why } }));`);
insert('Save the payments', PAY);
code('Update the invoices', `${engine}
const inv = ${rows('Get sent invoices')}, add = {};
for (const p of $('Match the payments').all().map(i => i.json)) if (p.status === 'matched') for (const [k, v] of Object.entries(JSON.parse(p.applied_to))) add[k] = (add[k] || 0) + cents(v);
return Object.entries(add).map(([invoice, v]) => { const i = inv.find(r => r.invoice === invoice), paid = cents(i.paid || 0) + v; return { json: { invoice, paid: paid / 100, status: cents(i.total) - paid <= RULES.bank_fee_up_to * 100 ? 'paid' : 'part paid' } }; });`);
update('Save what was paid', INV, 'invoice', ['paid', 'status']);
code('What needs a person', `const w = $('Match the payments').all().map(i => i.json).filter(p => p.status !== 'matched');
return w.length && ${S('slack_channel')} ? [{ json: { text: w.length + ' payment' + (w.length > 1 ? 's need' : ' needs') + ' a person:\\n' + w.slice(0, 15).map(p => p.payment_id + ', ' + p.payer + ', ' + p.amount.toFixed(2) + ': ' + p.why).join('\\n') } }] : [];`);
slack('List them in Slack', '$json.text');
chain('Upload the bank file', 'Settings', 'Read the file', 'Get past payments', 'Get sent invoices', 'Match the payments', 'Save the payments', 'Update the invoices', 'Save what was paid'); link('Save the payments', 'What needs a person'); link('What needs a person', 'List them in Slack');
save('3-payments-in.json', 'QtcPayments', 'Quote to Cash 3: payments in');

// ---------- 4. reminders ----------
node('Every weekday at 8', 'scheduleTrigger', 1.2, { rule: { interval: [{ field: 'cronExpression', expression: '0 8 * * 1-5' }] } });
settings();
getAll('Get unpaid invoices', INV); getAll('Get payments to check', PAY);
code('Plan the reminders', `${engine}
if (${S('reminders')} !== 'gmail') return [];
const today = new Date().toISOString().slice(0, 10), inv = ${rows('Get unpaid invoices')}.filter(r => ['sent', 'part paid'].includes(r.status));
const unsure = ${rows('Get payments to check')}.filter(p => p.status === 'needs a person').map(p => ({ sure: false, maybe: String(p.applied_to || '').split(', ') }));
const notes = inv.filter(i => i.note).map(i => ({ invoice: i.invoice, note: i.note, until: i.note_until || '' }));
const b64 = t => Buffer.from(t, 'utf8').toString('base64');
return planReminders(inv, Object.fromEntries(inv.map(i => [i.invoice, i.paid || 0])), unsure, notes, today).reminders.filter(r => r.step !== 'account owner calls').map(r => ({ json: { ...r, raw: b64(['To: ' + r.billing_email, 'Subject: ' + (r.invoices.length > 1 ? 'Unpaid invoices' : 'Unpaid invoice ' + r.invoices[0].invoice), 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64(reminderText(r))].join('\\r\\n')).replace(/\\+/g, '-').replace(/\\//g, '_') } }));`);
call('Save a Gmail draft', 'gmailOAuth2', post('https://gmail.googleapis.com/gmail/v1/users/me/drafts', '={{ JSON.stringify({ message: { raw: $json.raw } }) }}'));
code('Mark the drafted ones', `const p = $('Plan the reminders').all().map(i => i.json), today = new Date().toISOString().slice(0, 10);
return $input.all().flatMap((i, k) => i.json.id ? p[k].invoices.map(v => ({ json: { invoice: v.invoice, last_reminded: today } })) : []);`);
update('Save the reminder date', INV, 'invoice', ['last_reminded']);
chain('Every weekday at 8', 'Settings', 'Get unpaid invoices', 'Get payments to check', 'Plan the reminders', 'Save a Gmail draft', 'Mark the drafted ones', 'Save the reminder date');
save('4-reminders.json', 'QtcReminders', 'Quote to Cash 4: draft reminders');
console.log('built');
