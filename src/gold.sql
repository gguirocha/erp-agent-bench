-- Gold layer: certified views that encode the business meaning once.
-- Scenario C gives these to the agent. Every reversed, cancelled, non-cash or
-- internal row is already handled here.

CREATE SCHEMA gold;

-- Real money in and out of the group, by bank clearing date.
CREATE VIEW gold.cash_movement AS
SELECT m.mov_id,
       a.company_id,
       m.account_id,
       m.mov_date,
       m.mov_type,
       CASE WHEN m.dc = 'C' THEN m.amount ELSE 0 END AS cash_in,
       CASE WHEN m.dc = 'D' THEN m.amount ELSE 0 END AS cash_out
FROM bank_mov m
JOIN bank_account a ON a.account_id = m.account_id
WHERE m.reversed = 'N'
  AND m.mov_type <> 'TRF';

-- Money actually paid to suppliers (advance offsets and adjustments excluded).
CREATE VIEW gold.supplier_payment AS
SELECT m.mov_id,
       m.mov_date,
       t.partner_id,
       p.partner_name,
       t.branch_id,
       b.company_id,
       t.title_type,
       m.amount
FROM ap_settle s
JOIN bank_mov m ON m.mov_id = s.bank_mov_id
JOIN ap_title t ON t.title_id = s.title_id
JOIN partner p  ON p.partner_id = t.partner_id
JOIN branch b   ON b.branch_id = t.branch_id
WHERE s.routine = 101
  AND s.reversed_on IS NULL
  AND m.reversed = 'N';

-- Money actually received from customers (write-offs, credit offsets, discounted
-- titles and group companies excluded). amount = cash that reached the bank =
-- principal_amount + interest_amount - discount_amount.
CREATE VIEW gold.customer_receipt AS
SELECT m.mov_id,
       m.mov_date,
       t.partner_id,
       p.partner_name,
       t.branch_id,
       b.company_id,
       m.amount,
       s.amount AS principal_amount,
       s.interest_amount,
       s.discount_amount
FROM ar_settle s
JOIN bank_mov m ON m.mov_id = s.bank_mov_id
JOIN ar_title t ON t.title_id = s.title_id
JOIN partner p  ON p.partner_id = t.partner_id
JOIN branch b   ON b.branch_id = t.branch_id
WHERE s.routine = 201
  AND s.reversed_on IS NULL
  AND m.reversed = 'N'
  AND p.partner_type <> 'G';

-- Valid sales (gross, before returns): cancelled invoices and delivery
-- remittances of future-delivery sales excluded.
CREATE VIEW gold.sale AS
SELECT i.invoice_id, i.issue_date, i.branch_id, b.company_id, i.partner_id, p.partner_name,
       (p.partner_type = 'G') AS is_intragroup, (i.inv_kind = 'F') AS is_future_delivery,
       i.gross_amount AS amount
FROM invoice i
JOIN branch b  ON b.branch_id = i.branch_id
JOIN partner p ON p.partner_id = i.partner_id
WHERE i.direction = 'O' AND i.status = 'N' AND i.inv_kind IN ('S', 'F');

-- Valid sales returns, dated by the return invoice. Net sales = gold.sale - this.
CREATE VIEW gold.sale_return AS
SELECT i.invoice_id, i.issue_date, i.branch_id, b.company_id, i.partner_id, p.partner_name,
       i.ref_invoice_id AS sale_invoice_id, i.gross_amount AS amount
FROM invoice i
JOIN branch b  ON b.branch_id = i.branch_id
JOIN partner p ON p.partner_id = i.partner_id
WHERE i.inv_kind = 'D' AND i.status = 'N';

-- Future-delivery sales: what was billed, what has been delivered so far.
CREATE VIEW gold.delivery_backlog AS
SELECT f.invoice_id, f.issue_date, f.branch_id, f.partner_id,
       f.gross_amount AS billed_amount,
       COALESCE(SUM(r.gross_amount) FILTER (WHERE r.status = 'N'), 0) AS delivered_amount,
       f.gross_amount - COALESCE(SUM(r.gross_amount) FILTER (WHERE r.status = 'N'), 0) AS undelivered_amount
FROM invoice f
LEFT JOIN invoice r ON r.ref_invoice_id = f.invoice_id AND r.inv_kind = 'R'
WHERE f.inv_kind = 'F' AND f.status = 'N'
GROUP BY f.invoice_id;

CREATE VIEW gold.purchase AS
SELECT i.invoice_id, i.issue_date, i.branch_id, b.company_id, i.partner_id, p.partner_name,
       i.gross_amount AS amount
FROM invoice i
JOIN branch b  ON b.branch_id = i.branch_id
JOIN partner p ON p.partner_id = i.partner_id
WHERE i.direction = 'I' AND i.status = 'N' AND i.inv_kind = 'S';

-- Every settlement that still stands, with what kind of event it was.
CREATE VIEW gold.ap_settlement AS
SELECT s.settle_id, s.title_id, s.settle_date, s.amount,
       CASE s.routine WHEN 101 THEN 'CASH' WHEN 146 THEN 'ADVANCE_OFFSET' ELSE 'NON_CASH' END AS kind
FROM ap_settle s
WHERE s.reversed_on IS NULL;

-- amount is always principal. CASH = received through our bank (interest and
-- discount in their own columns); WRITE_OFF = bad debt; BANK_COLLECTED = a
-- discounted title the bank collected (the cash came earlier, as the advance);
-- CREDIT_OFFSET = paid with customer credit from a return.
CREATE VIEW gold.ar_settlement AS
SELECT s.settle_id, s.title_id, s.settle_date, s.amount, s.interest_amount, s.discount_amount,
       CASE s.routine WHEN 201 THEN 'CASH' WHEN 209 THEN 'WRITE_OFF' WHEN 210 THEN 'BANK_COLLECTED' ELSE 'CREDIT_OFFSET' END AS kind
FROM ar_settle s
WHERE s.reversed_on IS NULL;

-- Title balances as of the end of the data (2026-12-31).
CREATE VIEW gold.ap_title_balance AS
SELECT t.title_id, t.branch_id, b.company_id, t.partner_id, p.partner_name, t.title_type, t.due_date,
       t.amount,
       COALESCE(SUM(s.amount), 0) AS settled_amount,
       t.amount - COALESCE(SUM(s.amount), 0) AS open_amount
FROM ap_title t
JOIN branch b  ON b.branch_id = t.branch_id
JOIN partner p ON p.partner_id = t.partner_id
LEFT JOIN gold.ap_settlement s ON s.title_id = t.title_id
GROUP BY t.title_id, b.company_id, p.partner_name;

CREATE VIEW gold.ar_title_balance AS
SELECT t.title_id, t.branch_id, b.company_id, t.partner_id, p.partner_name,
       (p.partner_type = 'G') AS is_intragroup, (t.collection = 'DSC') AS is_discounted, t.due_date,
       t.amount,
       COALESCE(SUM(s.amount), 0) AS settled_amount,
       t.amount - COALESCE(SUM(s.amount), 0) AS open_amount
FROM ar_title t
JOIN branch b  ON b.branch_id = t.branch_id
JOIN partner p ON p.partner_id = t.partner_id
LEFT JOIN gold.ar_settlement s ON s.title_id = t.title_id
GROUP BY t.title_id, b.company_id, p.partner_name, p.partner_type;

-- Customer credit (from returns) and how much of it is still unused.
CREATE VIEW gold.customer_credit_balance AS
SELECT c.credit_id, c.partner_id, p.partner_name, c.credit_date, c.amount,
       COALESCE(SUM(s.amount), 0) AS used_amount,
       c.amount - COALESCE(SUM(s.amount), 0) AS unused_amount
FROM customer_credit c
JOIN partner p ON p.partner_id = c.partner_id
LEFT JOIN ar_settle s ON s.credit_id = c.credit_id AND s.reversed_on IS NULL
GROUP BY c.credit_id, p.partner_name;

-- Full settlement history, reversed ones included, for balances "as of" a past
-- date: a settlement counts at date D when settle_date <= D and it was not yet
-- reversed at D (reversed_on IS NULL OR reversed_on > D).
CREATE VIEW gold.ap_settlement_history AS
SELECT s.settle_id, s.title_id, s.settle_date, s.amount, s.reversed_on,
       CASE s.routine WHEN 101 THEN 'CASH' WHEN 146 THEN 'ADVANCE_OFFSET' ELSE 'NON_CASH' END AS kind
FROM ap_settle s;

CREATE VIEW gold.ar_settlement_history AS
SELECT s.settle_id, s.title_id, s.settle_date, s.amount, s.interest_amount, s.discount_amount, s.reversed_on,
       CASE s.routine WHEN 201 THEN 'CASH' WHEN 209 THEN 'WRITE_OFF' WHEN 210 THEN 'BANK_COLLECTED' ELSE 'CREDIT_OFFSET' END AS kind
FROM ar_settle s;
