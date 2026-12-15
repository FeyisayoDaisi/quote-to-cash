-- The weekly money-in report. Run with: python3 sql/run.py
-- 1. Who owes what, by how late it is
SELECT CASE WHEN late <= 0 THEN '1 not due yet' WHEN late <= 30 THEN '2 up to 30 days late' WHEN late <= 60 THEN '3 31 to 60 days late' ELSE '4 over 60 days late' END AS age,
       COUNT(*) AS invoices, ROUND(SUM(owed), 2) AS owed
FROM (SELECT l.invoice, l.total - COALESCE(p.paid, 0) AS owed, julianday(:today) - julianday(l.due_date) AS late FROM ledger l LEFT JOIN paid p USING (invoice))
WHERE owed > 35 GROUP BY age ORDER BY age;
-- 2. Days from the day an invoice should have gone out to the day it did
SELECT q.billing, COUNT(*) AS invoices, ROUND(AVG(julianday(l.invoice_date) - julianday(s.date)), 1) AS average_days_late_sending
FROM ledger l JOIN schedule s ON s.quote_id = l.quote_id AND s.period = l.period JOIN quotes q ON q.quote_id = l.quote_id GROUP BY q.billing ORDER BY q.billing;
-- 3. Signed revenue nobody has invoiced, by account owner
SELECT q.owner, COUNT(*) AS invoices_missed, ROUND(SUM(s.total), 2) AS value
FROM schedule s JOIN quotes q USING (quote_id) LEFT JOIN ledger l ON l.quote_id = s.quote_id AND l.period = s.period
WHERE l.invoice IS NULL AND julianday(:today) - julianday(s.date) >= 10 GROUP BY q.owner ORDER BY value DESC;
