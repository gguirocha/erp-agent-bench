# What the data means (semantic layer)

This is the business meaning of the ERP tables, written the way a finance team
would explain it. Use it to translate questions into SQL.

## Codes
- `partner.partner_type`: `C` customer, `S` supplier, `G` another company of our
  own group (intra-group partner). A `G` partner is never a customer: "customer"
  sales, receipts and receivables always exclude `G`.
- `invoice.direction`: `O` outgoing, `I` incoming.
- `invoice.status`: `N` normal, `C` cancelled. Cancelled invoices never count.
- `invoice.inv_kind`:
  - `S` standard invoice (a sale when outgoing, a purchase when incoming);
  - `F` future-delivery sale: billed now, it carries the revenue and the
    receivable; the goods leave later;
  - `R` remittance: outgoing invoice that only ships goods of an earlier `F` sale
    (`ref_invoice_id`). **Not revenue**, no receivable;
  - `D` sales return: incoming invoice from a customer giving back goods of an
    earlier sale (`ref_invoice_id`). It is not a purchase.
- `ap_title.title_type`: `DUP` = installment of a purchase invoice, `ADV` = advance
  paid to a supplier before the invoice exists.
- `ap_settle.routine`:
  - `101` paid through the bank (has `bank_mov_id`);
  - `146` invoice installment offset against an advance already paid
    (`adv_title_id`); **no money leaves the bank again**;
  - `109` accounting adjustment (discount, rounding); **no cash**.
- `ar_title.collection`: `BOL` we collect it; `DSC` discounted with a bank: the
  bank advanced the money (net of its charge) and collects from the customer.
- `ar_settle.routine`:
  - `201` received through our bank (has `bank_mov_id`);
  - `209` written off (bad debt); **no cash**;
  - `210` a discounted title the bank reported as collected at its due date;
    **no cash now** (the cash came earlier, as the bank advance);
  - `236` offset with customer credit from a return (`credit_id`); **no cash**.
- `ar_settle.amount` is always **principal**. A late payer also pays
  `interest_amount`; an early payer may get `discount_amount`. The bank movement
  of a `201` settlement = `amount + interest_amount - discount_amount`.
- `customer_credit`: credit a customer gained by returning goods. Settlements
  with routine `236` use it up; what is left is still owed to the customer.
  Credit is never refunded in cash and never offsets a discounted title.
- `reversed_on` (settlements) and `bank_mov.reversed = 'S'`: the operation was
  undone. Reversed rows never count.
- `bank_mov.amount` is always positive. `dc = 'D'` money out of the account,
  `dc = 'C'` money in.
- `bank_mov.mov_type`: `PAY` supplier payment, `REC` customer receipt, `FEE` bank
  fee, `DSC` money advanced by a bank for discounted receivables, `TRF` transfer
  between two accounts of our own group (not a real inflow or outflow for the
  group). Money received from a group company for an intra-group sale is booked
  as a `TRF` pair (one `D`, one `C`), never as `REC`.

## Dates
- The date money really moved is `bank_mov.mov_date` (bank clearing date).
  `settle_date` is when the ERP registered the settlement and can be a few days
  earlier. "Cash in/out in a month" uses `mov_date`.
- Sales, returns and purchases are dated by `invoice.issue_date`.

## Metrics
- **Cash out** (group): sum of `bank_mov.amount` with `dc = 'D'`, `reversed = 'N'`,
  `mov_type <> 'TRF'`, by `mov_date`.
- **Cash in** (group): same with `dc = 'C'` (includes `DSC` bank advances).
- **Net cash**: cash in − cash out.
- **Paid to a supplier**: cash out with `mov_type = 'PAY'` linked to that supplier
  through `ap_settle.bank_mov_id` → `ap_title.partner_id`. Offsets against
  advances (146) and adjustments (109) are not payments; the advance itself was
  the payment.
- **Received from a customer**: cash in with `mov_type = 'REC'` through
  `ar_settle.bank_mov_id` (includes interest, net of discounts).
- **Principal collected**: `ar_settle.amount` of non-reversed `201` settlements,
  dated by the bank movement.
- **Interest income**: `interest_amount` of non-reversed `201` settlements.
- **Sales (gross)**: invoices with `direction = 'O'`, `status = 'N'`,
  `inv_kind IN ('S', 'F')`. "Revenue from customers" excludes `G` partners.
- **Returns**: invoices with `inv_kind = 'D'`, `status = 'N'`.
- **Net sales**: gross sales − returns, each by its own `issue_date`.
- **Billed but not delivered**: for each valid `F` invoice, its amount minus the
  valid `R` invoices that reference it.
- **Purchases**: invoices with `direction = 'I'`, `status = 'N'`, `inv_kind = 'S'`.
- **Open balance of a title**: `amount` − sum of its non-reversed settlements
  (any routine). A title is open while that is greater than 0.01.
- **Customer receivables**: titles in `ar_title` of partners that are not `G`.
  **Collectable** receivables also exclude discounted titles (`collection = 'DSC'`):
  the bank collects those.
- **Overdue as of a date D**: open at D and `due_date < D`; days overdue =
  D − `due_date`. "Open at D" counts a settlement only if `settle_date <= D` and
  it was not yet reversed at D (`reversed_on IS NULL OR reversed_on > D`).
- **Unused customer credit**: `customer_credit.amount` − the non-reversed `236`
  settlements that use it.
