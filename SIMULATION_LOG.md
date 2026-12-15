# Simulation log

The engine was run against stand-in data to find where it fails before a client does. Each row is a scenario that failed, the fix, and the same scenario run again. 15 December 2026.

| Scenario | Before | After |
|---|---|---|
| A payment names another client's invoice and pays a small amount | Applied as a part payment in 4,000 of 4,000 runs. The payer was never checked. | 0 of 4,000. A part payment is automatic only when the payer is the invoice's client. Otherwise a person decides. |
| The payer mistypes one digit of the invoice number | 609 (full amount) and 857 (part payment) of 4,000 were applied automatically to an invoice the payer did not mean. | 1 and 0 of 4,000 reach another client. 257 and 215 go to the same client's other invoice. The rest go to a person. |
| Two clients with look-alike names (Apex Group, Apex Ltd) | Treated as one client in 7 of 8 pairs. The wrong company's invoice was cleared in 2,000 of 2,000 runs. | 0 of 2,000. The name as written decides, and when it cannot, a person does. |
| A signed quote with values that are present but make no sense (negative free months, tax of 750, negative value, missing payment terms, two billing emails) | 19 of 21 reached the approver as "No problems found". | 20 of 21 are flagged by the engine. The last one, a quote number reused by another client, is flagged in the workflow. |

What held up before any fix: billing plans added up in 3,000 of 3,000 runs, clean payments matched in 4,000 of 4,000, and a bank file loaded twice never paid an invoice twice.

Still open: reminders are grouped by client name, a note typed as "Dispute" with a capital D is not read as a dispute, and a contract starting on the 29th to 31st gets its first invoice dated the 28th.

The sample eval (`node eval/run.js`) gives the same results before and after. New cases are in `eval/test.js`.
