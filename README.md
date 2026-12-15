# Quote to Cash

**Turns a signed quote into the right invoices, matches payments to them, and drafts reminders for the late ones.** Built in n8n with plain code for every sum. Xero or QuickBooks gets the invoices.

Built by [Feyisayo Daisi](https://github.com/FeyisayoDaisi).

> All data here is synthetic. Companies, people and amounts are invented. The results show the rules work on sample data. They are not client results.

## The problem

The client said yes. The invoice went out late, or for the wrong amount, or not at all. Payments land with no reference, and nobody chases because nobody is sure who still owes.

## How it works

```mermaid
flowchart LR
    A["Quote signed"] --> B["Code checks it and<br/>plans every invoice"]
    B --> C{"A person approves"}
    C --> D["Invoices created on their dates<br/>Xero or QuickBooks"]
    E["Bank file"] --> F["Payments matched"]
    D --> F
    F -- "sure" --> G[("Invoice list")]
    F -- "not sure" --> H{"A person decides"}
    G --> I["Reminder drafted"]
    I --> J{"A person sends it"}
```

| Step | What the rules do |
|---|---|
| Check the quote | Hold it when the billing email or purchase order is missing, the CRM amount differs, or the discount was never approved |
| Plan the invoices | Upfront, quarterly or monthly, with setup fees, free months, tax and rounding |
| Find leaks | Signed work never invoiced, wrong amounts, double billing and billing in a free month |
| Match payments | Invoice number typed any way, quote number, client name, bank fees, part payments and one payment for several invoices |
| Draft reminders | One message per client, at most one a week. Leaves out disputes, agreed dates and clients with a payment waiting to be checked |

## Who stays in control

- A person approves the billing plan before any invoice exists, and sends every reminder.
- **When the rules are not sure whose money it is, they ask.** They never guess.
- There is no AI in this one. Every step is exact arithmetic or a clear rule, so a model would add risk and no benefit.

## Results

Two sample sets of 120 quotes and 205 payments. The rules were built on the first. The scores below are from the **second set, which was not used to write or adjust them**.

| Test | These rules | Matching on amount alone |
|---|---|---|
| Payments matched correctly without a person | 85.4% | 48.8% |
| Payments put on the wrong invoice | **0** | 68 |
| Invoices chased by mistake | 1 of 43 | 42 of 71 |

| Test | Result |
|---|---|
| Invoices planned with the right amount and date | 1,068 of 1,068 |
| Quotes with a planted problem held | 16 of 16, none held by mistake |
| Ledger mistakes found | 23 of 23, no false alarms |
| Signed work never invoiced | 9 invoices worth $9,999 |

**What the first run got wrong.** It put 5 payments on the wrong invoice, all where one client owed several identical monthly amounts. The rule picked the oldest. Now it asks a person. That sends about 3% more payments to someone, and stops the wrong invoice being chased.

## Limits

- The planted mistakes are the kinds the checks look for. 23 of 23 shows the rules work as designed, not that they catch everything.
- The rules held back 11 late invoices that should have been chased, because a payment was waiting to be checked. That is the safe side to be wrong on, but someone has to clear the list.
- Clearing it is done by hand: update the invoice and mark the payment in the tables. There is no screen for it yet.
- Xero, QuickBooks, Slack and Gmail were tested against local stand-ins, not real accounts.
- Xero gets drafts, which still need approving and sending there. The list calls them "sent" once the draft exists.
- No credit notes, refunds, mid-term changes, usage billing or foreign exchange.
- Approval links work for anyone who holds one. Keep the Slack channel private.

## Set it up

1. Import the five files in `workflow/` into n8n and run **0** once.
2. In **1** to **4**, fill in **Settings** the same way and add your logins.
3. Set a header password on **Quote signed** and a login on **Upload the bank file**.
4. Point your CRM or signing tool at the **Quote signed** address. The fields it needs are the columns in `samples/quotes.csv`.
5. Publish the workflows. Record disputes and agreed dates in the `note` and `note_until` columns of the invoice table.

Tested on n8n 2.35.7.

## Run the tests

```
node eval/test.js                                # single rules
node eval/run.js                                 # the set the rules were built on
python3 samples/make_samples.py 2027 fresh && node eval/run.js fresh   # the second set
python3 sql/run.py                               # money-in report in SQL
node workflow/build.js                           # rebuild the n8n files after changing a rule
```
