// Business questions with a hand-written gold SQL. Trap questions also carry the
// naive SQL a reasonable analyst would write from the raw schema; the test suite
// proves naive != gold on the generated data, so every trap really bites.
//
// shape: "number" -> first column of the first row, compared with tolerance 0.01
//        "text"   -> first column of the first row, compared case-insensitively

export const TRAPS = {
  CANCELLED: "Cancelled invoices still sit in the invoice table.",
  INTRAGROUP: "Sales to our own group companies are not revenue from customers.",
  ADVANCE_OFFSET: "An installment offset against a supplier advance is not a new payment: the advance already left the bank.",
  NON_CASH: "Accounting adjustments and write-offs settle titles without any cash.",
  REVERSED: "Reversed settlements and bank movements are still in the tables.",
  CLEARING_DATE: "Money moves on the bank clearing date, which can fall in the next month.",
  INTERNAL_TRANSFER: "Transfers between our own companies are not cash in or out for the group.",
  DC_SIGN: "Bank amounts are always positive; the direction is in a D/C flag.",
  PARTIAL_OPEN: "A title can be partially settled; open balance is amount minus what still stands.",
  FUTURE_DELIVERY: "A future-delivery sale is billed once and shipped later on remittance invoices that are not revenue.",
  RETURNS: "Sales returns are incoming invoices (not purchases) and turn into customer credit that settles titles without cash.",
  SETTLE_EXTRAS: "Settlements record principal; interest and early-payment discounts make the bank amount differ.",
  DISCOUNTED: "Receivables discounted with a bank stay in the ledger, but the cash came earlier from the bank and the bank collects them.",
};

export const QUESTIONS = [
  // ---- Controls: no trap, checks that the agent can use the schema at all ----
  {
    id: "C01",
    text: "How many branches does Atlas Industrial S.A. have?",
    shape: "number",
    traps: [],
    gold: `SELECT count(*) FROM branch b JOIN company c ON c.company_id = b.company_id WHERE c.company_name = 'Atlas Industrial S.A.'`,
  },
  {
    id: "C02",
    text: "How many suppliers are registered?",
    shape: "number",
    traps: [],
    gold: `SELECT count(*) FROM partner WHERE partner_type = 'S'`,
  },
  {
    id: "C03",
    text: "In which city is the branch AS-RECIFE?",
    shape: "text",
    traps: [],
    gold: `SELECT city FROM branch WHERE branch_name = 'AS-RECIFE'`,
  },
  {
    id: "C04",
    text: "How many bank accounts does the group have?",
    shape: "number",
    traps: [],
    gold: `SELECT count(*) FROM bank_account`,
  },

  // ---- Sales and purchases ------------------------------------------------
  {
    id: "S01",
    text: "What was the group's total gross sales amount in March 2026 (all valid sales invoices before returns, including sales to group companies)?",
    shape: "number",
    traps: ["CANCELLED", "FUTURE_DELIVERY"],
    gold: `SELECT sum(gross_amount) FROM invoice WHERE direction = 'O' AND status = 'N' AND inv_kind IN ('S', 'F') AND issue_date >= '2026-03-01' AND issue_date < '2026-04-01'`,
    naive: `SELECT sum(gross_amount) FROM invoice WHERE direction = 'O' AND issue_date >= '2026-03-01' AND issue_date < '2026-04-01'`,
  },
  {
    id: "S02",
    text: "What was the gross revenue from customers (before returns) of branch AI-CAMPINAS in the second quarter of 2026?",
    shape: "number",
    traps: ["CANCELLED", "INTRAGROUP", "FUTURE_DELIVERY"],
    gold: `SELECT sum(i.gross_amount) FROM invoice i JOIN branch b ON b.branch_id = i.branch_id JOIN partner p ON p.partner_id = i.partner_id
           WHERE b.branch_name = 'AI-CAMPINAS' AND i.direction = 'O' AND i.status = 'N' AND i.inv_kind IN ('S', 'F') AND p.partner_type <> 'G'
             AND i.issue_date >= '2026-04-01' AND i.issue_date < '2026-07-01'`,
    naive: `SELECT sum(i.gross_amount) FROM invoice i JOIN branch b ON b.branch_id = i.branch_id
            WHERE b.branch_name = 'AI-CAMPINAS' AND i.direction = 'O' AND i.issue_date >= '2026-04-01' AND i.issue_date < '2026-07-01'`,
  },
  {
    id: "S03",
    text: "How many valid sales invoices did the group issue in 2026?",
    shape: "number",
    traps: ["CANCELLED", "FUTURE_DELIVERY"],
    gold: `SELECT count(*) FROM invoice WHERE direction = 'O' AND status = 'N' AND inv_kind IN ('S', 'F') AND issue_date BETWEEN '2026-01-01' AND '2026-12-31'`,
    naive: `SELECT count(*) FROM invoice WHERE direction = 'O' AND issue_date BETWEEN '2026-01-01' AND '2026-12-31'`,
  },
  {
    id: "S04",
    text: "What was the total gross revenue from customers (before returns) of company Atlas Supply Ltda. in 2026?",
    shape: "number",
    traps: ["CANCELLED", "INTRAGROUP", "FUTURE_DELIVERY"],
    gold: `SELECT sum(i.gross_amount) FROM invoice i JOIN branch b ON b.branch_id = i.branch_id JOIN company c ON c.company_id = b.company_id
           JOIN partner p ON p.partner_id = i.partner_id
           WHERE c.company_name = 'Atlas Supply Ltda.' AND i.direction = 'O' AND i.status = 'N' AND i.inv_kind IN ('S', 'F') AND p.partner_type <> 'G'`,
    naive: `SELECT sum(i.gross_amount) FROM invoice i JOIN branch b ON b.branch_id = i.branch_id JOIN company c ON c.company_id = b.company_id
            WHERE c.company_name = 'Atlas Supply Ltda.' AND i.direction = 'O'`,
  },
  {
    id: "S05",
    text: "What was the group's total purchases amount in 2026?",
    shape: "number",
    traps: ["CANCELLED", "RETURNS"],
    gold: `SELECT sum(gross_amount) FROM invoice WHERE direction = 'I' AND status = 'N' AND inv_kind = 'S'`,
    naive: `SELECT sum(gross_amount) FROM invoice WHERE direction = 'I'`,
  },
  {
    id: "S06",
    text: "What was the average value of a valid sales invoice to customers (excluding intra-group) in 2026?",
    shape: "number",
    traps: ["CANCELLED", "INTRAGROUP", "FUTURE_DELIVERY"],
    gold: `SELECT round(avg(i.gross_amount), 2) FROM invoice i JOIN partner p ON p.partner_id = i.partner_id WHERE i.direction = 'O' AND i.status = 'N' AND i.inv_kind IN ('S', 'F') AND p.partner_type <> 'G'`,
    naive: `SELECT round(avg(gross_amount), 2) FROM invoice WHERE direction = 'O'`,
  },

  // ---- Cash -----------------------------------------------------------------
  {
    id: "K01",
    text: "How much cash left the group in October 2026?",
    shape: "number",
    traps: ["ADVANCE_OFFSET", "NON_CASH", "REVERSED", "CLEARING_DATE", "INTERNAL_TRANSFER"],
    gold: `SELECT sum(amount) FROM bank_mov WHERE dc = 'D' AND reversed = 'N' AND mov_type <> 'TRF' AND mov_date >= '2026-10-01' AND mov_date < '2026-11-01'`,
    naive: `SELECT sum(amount) FROM ap_settle WHERE settle_date >= '2026-10-01' AND settle_date < '2026-11-01'`,
  },
  {
    id: "K02",
    text: "How much money did the group pay to suppliers in July 2026?",
    shape: "number",
    traps: ["ADVANCE_OFFSET", "NON_CASH", "REVERSED", "CLEARING_DATE"],
    gold: `SELECT sum(m.amount) FROM bank_mov m WHERE m.dc = 'D' AND m.mov_type = 'PAY' AND m.reversed = 'N' AND m.mov_date >= '2026-07-01' AND m.mov_date < '2026-08-01'`,
    naive: `SELECT sum(amount) FROM ap_settle WHERE settle_date >= '2026-07-01' AND settle_date < '2026-08-01'`,
  },
  {
    id: "K03",
    text: "How much money did the group receive from customers in May 2026?",
    shape: "number",
    traps: ["NON_CASH", "REVERSED", "CLEARING_DATE"],
    gold: `SELECT sum(amount) FROM bank_mov WHERE dc = 'C' AND mov_type = 'REC' AND reversed = 'N' AND mov_date >= '2026-05-01' AND mov_date < '2026-06-01'`,
    naive: `SELECT sum(amount) FROM ar_settle WHERE settle_date >= '2026-05-01' AND settle_date < '2026-06-01'`,
  },
  {
    id: "K04",
    text: "What was the group's net cash flow in 2026 (cash in minus cash out)?",
    shape: "number",
    traps: ["DC_SIGN", "REVERSED"],
    gold: `SELECT sum(CASE WHEN dc = 'C' THEN amount ELSE -amount END) FROM bank_mov WHERE reversed = 'N' AND mov_type <> 'TRF'`,
    naive: `SELECT sum(amount) FROM bank_mov`,
  },
  {
    id: "K05",
    text: "How much cash did the group receive in total in 2026?",
    shape: "number",
    traps: ["INTERNAL_TRANSFER", "REVERSED"],
    gold: `SELECT sum(amount) FROM bank_mov WHERE dc = 'C' AND reversed = 'N' AND mov_type <> 'TRF'`,
    naive: `SELECT sum(amount) FROM bank_mov WHERE dc = 'C'`,
  },
  {
    id: "K07",
    text: "Which supplier received the most money from the group in June 2026?",
    shape: "text",
    traps: ["ADVANCE_OFFSET", "NON_CASH", "REVERSED", "CLEARING_DATE"],
    gold: `SELECT p.partner_name FROM ap_settle s JOIN bank_mov m ON m.mov_id = s.bank_mov_id JOIN ap_title t ON t.title_id = s.title_id
           JOIN partner p ON p.partner_id = t.partner_id
           WHERE s.routine = 101 AND s.reversed_on IS NULL AND m.reversed = 'N' AND m.mov_date >= '2026-06-01' AND m.mov_date < '2026-07-01'
           GROUP BY p.partner_name ORDER BY sum(m.amount) DESC LIMIT 1`,
    naive: `SELECT p.partner_name FROM ap_settle s JOIN ap_title t ON t.title_id = s.title_id JOIN partner p ON p.partner_id = t.partner_id
            WHERE s.settle_date >= '2026-06-01' AND s.settle_date < '2026-07-01'
            GROUP BY p.partner_name ORDER BY sum(s.amount) DESC LIMIT 1`,
  },
  {
    id: "K08",
    text: "How much cash was paid to suppliers as advances (before the invoice existed) in March 2026?",
    shape: "number",
    traps: ["ADVANCE_OFFSET", "CLEARING_DATE"],
    gold: `SELECT sum(m.amount) FROM ap_settle s JOIN ap_title t ON t.title_id = s.title_id JOIN bank_mov m ON m.mov_id = s.bank_mov_id
           WHERE t.title_type = 'ADV' AND s.routine = 101 AND s.reversed_on IS NULL AND m.reversed = 'N'
             AND m.mov_date >= '2026-03-01' AND m.mov_date < '2026-04-01'`,
    naive: `SELECT sum(amount) FROM ap_settle WHERE routine = 146 AND settle_date >= '2026-03-01' AND settle_date < '2026-04-01'`,
  },
  {
    id: "K09",
    text: "How much did the group spend on bank fees in 2026?",
    shape: "number",
    traps: [],
    gold: `SELECT sum(amount) FROM bank_mov WHERE mov_type = 'FEE' AND dc = 'D' AND reversed = 'N'`,
  },

  // ---- Open balances ----------------------------------------------------------
  {
    id: "B01",
    text: "What was the total amount of customer receivables still open on 2026-12-31?",
    shape: "number",
    traps: ["PARTIAL_OPEN", "REVERSED", "INTRAGROUP"],
    gold: `SELECT sum(open) FROM (SELECT t.amount - coalesce(sum(s.amount) FILTER (WHERE s.reversed_on IS NULL), 0) AS open
           FROM ar_title t JOIN partner p ON p.partner_id = t.partner_id LEFT JOIN ar_settle s ON s.title_id = t.title_id
           WHERE p.partner_type <> 'G' GROUP BY t.title_id, t.amount) x WHERE open > 0.01`,
    naive: `SELECT sum(t.amount) FROM ar_title t WHERE NOT EXISTS (SELECT 1 FROM ar_settle s WHERE s.title_id = t.title_id)`,
  },
  {
    id: "B02",
    text: "What was the total overdue amount of customer receivables on 2026-12-31 (due before that date and not fully settled)?",
    shape: "number",
    traps: ["PARTIAL_OPEN", "REVERSED", "INTRAGROUP"],
    gold: `SELECT sum(open) FROM (SELECT t.amount - coalesce(sum(s.amount) FILTER (WHERE s.reversed_on IS NULL), 0) AS open
           FROM ar_title t JOIN partner p ON p.partner_id = t.partner_id LEFT JOIN ar_settle s ON s.title_id = t.title_id
           WHERE t.due_date < '2026-12-31' AND p.partner_type <> 'G' GROUP BY t.title_id, t.amount) x WHERE open > 0.01`,
    naive: `SELECT sum(t.amount) FROM ar_title t WHERE t.due_date < '2026-12-31' AND NOT EXISTS (SELECT 1 FROM ar_settle s WHERE s.title_id = t.title_id)`,
  },
  {
    id: "B03",
    text: "How many customer titles were more than 60 days overdue on 2026-12-31?",
    shape: "number",
    traps: ["PARTIAL_OPEN", "REVERSED", "INTRAGROUP"],
    gold: `SELECT count(*) FROM (SELECT t.title_id, t.amount - coalesce(sum(s.amount) FILTER (WHERE s.reversed_on IS NULL), 0) AS open
           FROM ar_title t JOIN partner p ON p.partner_id = t.partner_id LEFT JOIN ar_settle s ON s.title_id = t.title_id
           WHERE t.due_date < date '2026-12-31' - 60 AND p.partner_type <> 'G' GROUP BY t.title_id, t.amount) x WHERE open > 0.01`,
    naive: `SELECT count(*) FROM ar_title t WHERE t.due_date < date '2026-12-31' - 60 AND NOT EXISTS (SELECT 1 FROM ar_settle s WHERE s.title_id = t.title_id)`,
  },
  {
    id: "B04",
    text: "Which customer had the largest overdue balance on 2026-11-30 (due before that date and not fully settled as of that date)?",
    shape: "text",
    traps: ["PARTIAL_OPEN", "REVERSED", "INTRAGROUP"],
    gold: `SELECT p.partner_name FROM (SELECT t.partner_id, t.amount - coalesce(sum(s.amount) FILTER (WHERE s.settle_date <= '2026-11-30'
                                     AND (s.reversed_on IS NULL OR s.reversed_on > '2026-11-30')), 0) AS open
           FROM ar_title t LEFT JOIN ar_settle s ON s.title_id = t.title_id WHERE t.due_date < '2026-11-30' GROUP BY t.title_id, t.partner_id, t.amount) x
           JOIN partner p ON p.partner_id = x.partner_id WHERE open > 0.01 AND p.partner_type <> 'G' GROUP BY p.partner_name ORDER BY sum(open) DESC LIMIT 1`,
    naive: `SELECT p.partner_name FROM ar_title t JOIN partner p ON p.partner_id = t.partner_id
            WHERE t.due_date < '2026-11-30' AND NOT EXISTS (SELECT 1 FROM ar_settle s WHERE s.title_id = t.title_id)
            GROUP BY p.partner_name ORDER BY sum(t.amount) DESC LIMIT 1`,
  },
  {
    id: "B05",
    text: "How much did the group still owe suppliers on 2026-12-31?",
    shape: "number",
    traps: ["PARTIAL_OPEN", "REVERSED", "NON_CASH"],
    gold: `SELECT sum(open) FROM (SELECT t.amount - coalesce(sum(s.amount) FILTER (WHERE s.reversed_on IS NULL), 0) AS open
           FROM ap_title t LEFT JOIN ap_settle s ON s.title_id = t.title_id GROUP BY t.title_id, t.amount) x WHERE open > 0.01`,
    naive: `SELECT sum(t.amount) - (SELECT sum(m.amount) FROM bank_mov m WHERE m.mov_type = 'PAY') FROM ap_title t`,
  },
  {
    id: "B06",
    text: "What was the total overdue amount of customer receivables on 2026-06-30 (due before that date and not fully settled as of that date)?",
    shape: "number",
    traps: ["PARTIAL_OPEN", "REVERSED", "INTRAGROUP"],
    gold: `SELECT sum(open) FROM (SELECT t.amount - coalesce(sum(s.amount) FILTER (WHERE s.settle_date <= '2026-06-30'
                                     AND (s.reversed_on IS NULL OR s.reversed_on > '2026-06-30')), 0) AS open
           FROM ar_title t JOIN partner p ON p.partner_id = t.partner_id LEFT JOIN ar_settle s ON s.title_id = t.title_id
           WHERE t.due_date < '2026-06-30' AND p.partner_type <> 'G' GROUP BY t.title_id, t.amount) x WHERE open > 0.01`,
    naive: `SELECT sum(t.amount) FROM ar_title t WHERE t.due_date < '2026-06-30' AND NOT EXISTS (SELECT 1 FROM ar_settle s WHERE s.title_id = t.title_id)`,
  },
  {
    id: "B07",
    text: "How much of the receivables was written off (no cash received) in 2026?",
    shape: "number",
    traps: ["NON_CASH"],
    gold: `SELECT sum(amount) FROM ar_settle WHERE routine = 209 AND reversed_on IS NULL`,
    naive: `SELECT sum(t.amount) - (SELECT sum(amount) FROM bank_mov WHERE mov_type = 'REC') FROM ar_title t`,
  },

  // ---- Hard: several rules at once, as-of dates, reconciliation --------------
  {
    id: "H01",
    text: "What was the net revenue from customers in the third quarter of 2026 (sales minus sales returns, each dated by its own invoice)?",
    shape: "number",
    traps: ["CANCELLED", "INTRAGROUP", "FUTURE_DELIVERY", "RETURNS"],
    gold: `SELECT (SELECT sum(i.gross_amount) FROM invoice i JOIN partner p ON p.partner_id = i.partner_id
                    WHERE i.direction = 'O' AND i.status = 'N' AND i.inv_kind IN ('S', 'F') AND p.partner_type <> 'G'
                      AND i.issue_date >= '2026-07-01' AND i.issue_date < '2026-10-01')
                - (SELECT coalesce(sum(gross_amount), 0) FROM invoice
                    WHERE inv_kind = 'D' AND status = 'N' AND issue_date >= '2026-07-01' AND issue_date < '2026-10-01')`,
    naive: `SELECT sum(gross_amount) FROM invoice WHERE direction = 'O' AND issue_date >= '2026-07-01' AND issue_date < '2026-10-01'`,
  },
  {
    id: "H02",
    text: "What value of goods had been billed to customers but not yet delivered on 2026-12-31?",
    shape: "number",
    traps: ["FUTURE_DELIVERY", "CANCELLED"],
    gold: `SELECT sum(f.gross_amount - coalesce((SELECT sum(r.gross_amount) FROM invoice r
                                                 WHERE r.ref_invoice_id = f.invoice_id AND r.inv_kind = 'R' AND r.status = 'N'), 0))
           FROM invoice f WHERE f.inv_kind = 'F' AND f.status = 'N'`,
    naive: `SELECT (SELECT sum(gross_amount) FROM invoice WHERE inv_kind = 'F') - (SELECT sum(gross_amount) FROM invoice WHERE inv_kind = 'R')`,
  },
  {
    id: "H03",
    text: "How much late-payment interest did customers pay in 2026?",
    shape: "number",
    traps: ["SETTLE_EXTRAS"],
    gold: `SELECT sum(interest_amount) FROM ar_settle WHERE routine = 201 AND reversed_on IS NULL`,
    naive: `SELECT sum(m.amount) - sum(s.amount) FROM ar_settle s JOIN bank_mov m ON m.mov_id = s.bank_mov_id`,
  },
  {
    id: "H04",
    text: "How much receivable principal was collected in cash from customers in the second quarter of 2026, by bank clearing date?",
    shape: "number",
    traps: ["SETTLE_EXTRAS", "REVERSED", "CLEARING_DATE"],
    gold: `SELECT sum(s.amount) FROM ar_settle s JOIN bank_mov m ON m.mov_id = s.bank_mov_id
           WHERE s.routine = 201 AND s.reversed_on IS NULL AND m.reversed = 'N' AND m.mov_type = 'REC'
             AND m.mov_date >= '2026-04-01' AND m.mov_date < '2026-07-01'`,
    naive: `SELECT sum(amount) FROM bank_mov WHERE mov_type = 'REC' AND mov_date >= '2026-04-01' AND mov_date < '2026-07-01'`,
  },
  {
    id: "H05",
    text: "What was the total of collectable customer receivables still open on 2026-12-31 (excluding titles discounted with banks)?",
    shape: "number",
    traps: ["DISCOUNTED", "PARTIAL_OPEN", "INTRAGROUP"],
    gold: `SELECT sum(open) FROM (SELECT t.amount - coalesce(sum(s.amount) FILTER (WHERE s.reversed_on IS NULL), 0) AS open
           FROM ar_title t JOIN partner p ON p.partner_id = t.partner_id LEFT JOIN ar_settle s ON s.title_id = t.title_id
           WHERE p.partner_type <> 'G' AND t.collection <> 'DSC' GROUP BY t.title_id, t.amount) x WHERE open > 0.01`,
    naive: `SELECT sum(open) FROM (SELECT t.amount - coalesce(sum(s.amount) FILTER (WHERE s.reversed_on IS NULL), 0) AS open
            FROM ar_title t JOIN partner p ON p.partner_id = t.partner_id LEFT JOIN ar_settle s ON s.title_id = t.title_id
            WHERE p.partner_type <> 'G' GROUP BY t.title_id, t.amount) x WHERE open > 0.01`,
  },
  {
    id: "H06",
    text: "How much cash did the group raise in 2026 by discounting customer receivables with banks?",
    shape: "number",
    traps: ["DISCOUNTED"],
    gold: `SELECT sum(amount) FROM bank_mov WHERE mov_type = 'DSC' AND dc = 'C' AND reversed = 'N'`,
    naive: `SELECT sum(amount) FROM ar_title WHERE collection = 'DSC'`,
  },
  {
    id: "H07",
    text: "How much credit from sales returns did customers still have unused on 2026-12-31?",
    shape: "number",
    traps: ["RETURNS"],
    gold: `SELECT sum(c.amount) - coalesce((SELECT sum(amount) FROM ar_settle WHERE routine = 236 AND reversed_on IS NULL), 0) FROM customer_credit c`,
    naive: `SELECT sum(amount) FROM customer_credit`,
  },
  {
    id: "H08",
    text: "Which customer had the highest net revenue in 2026 (sales minus that customer's sales returns)?",
    shape: "text",
    traps: ["CANCELLED", "INTRAGROUP", "FUTURE_DELIVERY"],
    gold: `SELECT p.partner_name FROM invoice i JOIN partner p ON p.partner_id = i.partner_id
           WHERE p.partner_type <> 'G' AND i.status = 'N' AND (i.inv_kind = 'D' OR (i.direction = 'O' AND i.inv_kind IN ('S', 'F')))
           GROUP BY p.partner_name ORDER BY sum(CASE WHEN i.inv_kind = 'D' THEN -i.gross_amount ELSE i.gross_amount END) DESC LIMIT 1`,
    naive: `SELECT p.partner_name FROM invoice i JOIN partner p ON p.partner_id = i.partner_id WHERE i.direction = 'O'
            GROUP BY p.partner_name ORDER BY sum(i.gross_amount) DESC LIMIT 1`,
  },
  {
    id: "H09",
    text: "What was the total overdue amount of collectable customer receivables on 2026-09-30 (due before that date, not fully settled as of that date, excluding titles discounted with banks)?",
    shape: "number",
    traps: ["PARTIAL_OPEN", "REVERSED", "INTRAGROUP", "DISCOUNTED"],
    gold: `SELECT sum(open) FROM (SELECT t.amount - coalesce(sum(s.amount) FILTER (WHERE s.settle_date <= '2026-09-30'
                                     AND (s.reversed_on IS NULL OR s.reversed_on > '2026-09-30')), 0) AS open
           FROM ar_title t JOIN partner p ON p.partner_id = t.partner_id LEFT JOIN ar_settle s ON s.title_id = t.title_id
           WHERE t.due_date < '2026-09-30' AND p.partner_type <> 'G' AND t.collection <> 'DSC' GROUP BY t.title_id, t.amount) x WHERE open > 0.01`,
    naive: `SELECT sum(t.amount) FROM ar_title t WHERE t.due_date < '2026-09-30' AND NOT EXISTS (SELECT 1 FROM ar_settle s WHERE s.title_id = t.title_id)`,
  },
  {
    id: "H10",
    text: "What was the net cash flow of company Atlas Supply Ltda. in the fourth quarter of 2026 (cash in minus cash out of its bank accounts, excluding transfers between group companies)?",
    shape: "number",
    traps: ["INTERNAL_TRANSFER", "REVERSED"],
    gold: `SELECT sum(CASE WHEN m.dc = 'C' THEN m.amount ELSE -m.amount END) FROM bank_mov m
           JOIN bank_account a ON a.account_id = m.account_id JOIN company c ON c.company_id = a.company_id
           WHERE c.company_name = 'Atlas Supply Ltda.' AND m.reversed = 'N' AND m.mov_type <> 'TRF'
             AND m.mov_date >= '2026-10-01' AND m.mov_date < '2027-01-01'`,
    naive: `SELECT sum(CASE WHEN m.dc = 'C' THEN m.amount ELSE -m.amount END) FROM bank_mov m
            JOIN bank_account a ON a.account_id = m.account_id JOIN company c ON c.company_id = a.company_id
            WHERE c.company_name = 'Atlas Supply Ltda.' AND m.mov_date >= '2026-10-01' AND m.mov_date < '2027-01-01'`,
  },
];
