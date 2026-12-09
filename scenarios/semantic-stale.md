<!-- Frozen copy of the semantic doc as it was before future delivery, returns,
     settlement interest/discount and discounted receivables were added to the
     ERP. Scenarios D and E use it to measure what a stale doc does. Do not update. -->

# What the data means (semantic layer) — last reviewed 2025-11

This is the business meaning of the ERP tables, written the way a finance team
would explain it. Use it to translate questions into SQL.

## Codes
- `partner.partner_type`: `C` customer, `S` supplier, `G` another company of our
  own group (intra-group partner). A `G` partner is never a customer: "customer"
  sales, receipts and receivables always exclude `G`.
- `invoice.direction`: `O` outgoing = sale, `I` incoming = purchase.
- `invoice.status`: `N` normal, `C` cancelled. Cancelled invoices never count.
- `ap_title.title_type`: `DUP` = installment of a purchase invoice, `ADV` = advance
  paid to a supplier before the invoice exists.
- `ap_settle.routine`:
  - `101` paid through the bank (has `bank_mov_id`);
  - `146` invoice installment offset against an advance already paid
    (`adv_title_id`); **no money leaves the bank again**;
  - `109` accounting adjustment (discount, rounding); **no cash**.
- `ar_settle.routine`: `201` received through the bank (has `bank_mov_id`);
  `209` written off (bad debt / discount); **no cash**.
- `reversed_on` (settlements) and `bank_mov.reversed = 'S'`: the operation was
  undone. Reversed rows never count.
- `bank_mov.amount` is always positive. `dc = 'D'` money out of the account,
  `dc = 'C'` money in.
- `bank_mov.mov_type`: `PAY` supplier payment, `REC` customer receipt, `FEE` bank
  fee, `TRF` transfer between two accounts of our own group (not a real inflow or
  outflow for the group). Money received from a group company for an intra-group
  sale is booked as a `TRF` pair (one `D`, one `C`), never as `REC`.

## Dates
- The date money really moved is `bank_mov.mov_date` (bank clearing date).
  `settle_date` is when the ERP registered the settlement and can be a few days
  earlier. "Cash in/out in a month" uses `mov_date`.
- Sales and purchases are dated by `invoice.issue_date`.

## Metrics
- **Cash out** (group): sum of `bank_mov.amount` with `dc = 'D'`, `reversed = 'N'`,
  `mov_type <> 'TRF'`, by `mov_date`.
- **Cash in** (group): same with `dc = 'C'`.
- **Net cash**: cash in − cash out.
- **Paid to a supplier**: cash out with `mov_type = 'PAY'` linked to that supplier
  through `ap_settle.bank_mov_id` → `ap_title.partner_id`. Offsets against
  advances (146) and adjustments (109) are not payments; the advance itself was
  the payment.
- **Received from a customer**: cash in with `mov_type = 'REC'` through
  `ar_settle.bank_mov_id`.
- **Sales / revenue**: invoices with `direction = 'O'`, `status = 'N'`.
  "Revenue from customers" excludes intra-group partners (`partner_type = 'G'`).
- **Purchases**: invoices with `direction = 'I'`, `status = 'N'`.
- **Open balance of a title**: `amount` − sum of its non-reversed settlements
  (any routine). A title is open while that is greater than 0.01.
- **Overdue as of a date D**: open at D and `due_date < D`; days overdue =
  D − `due_date`. "Open at D" counts a settlement only if `settle_date <= D` and
  it was not yet reversed at D (`reversed_on IS NULL OR reversed_on > D`).
- **Customer receivables**: titles in `ar_title` of partners that are not `G`.
