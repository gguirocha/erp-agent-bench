# erp-agent-bench results

Agent: `claude:sonnet` · seed 42 · 35 questions × 6 scenarios × 3 run(s)

![chart](chart.svg)

| Scenario | All | Control | Trap | Answers | Wrong | Silent wrong | Query errors | Lost (harness) |
|---|---|---|---|---|---|---|---|---|
| **A** Raw schema | 33% | 73% | 27% | 105 | 70 | 44 (63%) | 0 | 0 |
| **B** Schema + semantic doc | 100% | 100% | 100% | 105 | 0 | 0 (—) | 0 | 0 |
| **C** Gold layer | 100% | 100% | 100% | 105 | 0 | 0 (—) | 0 | 0 |
| **D** Stale doc | 73% | 100% | 69% | 105 | 28 | 25 (89%) | 0 | 0 |
| **E** Stale doc + gold | 99% | 100% | 99% | 105 | 1 | 0 (0%) | 0 | 0 |
| **F** Raw schema + exploration | 49% | 100% | 40% | 105 | 54 | 54 (100%) | 0 | 0 |

**Silent wrong**: a wrong answer with no SQL error that is not empty and not zero, so nothing about it looks wrong; in brackets, its share of the wrong answers.
Answers lost to the harness (the agent never answered, the executor crashed) are left out of the percentages.

## By trap

| Trap | A | B | C | D | E | F |
|---|---|---|---|---|---|---|
| CANCELLED | 0% | 100% | 100% | 7% | 100% | 22% |
| INTRAGROUP | 0% | 100% | 100% | 58% | 100% | 6% |
| ADVANCE_OFFSET | 50% | 100% | 100% | 100% | 100% | 50% |
| NON_CASH | 50% | 100% | 100% | 100% | 100% | 72% |
| REVERSED | 38% | 100% | 100% | 100% | 100% | 44% |
| CLEARING_DATE | 33% | 100% | 100% | 100% | 100% | 56% |
| INTERNAL_TRANSFER | 89% | 100% | 100% | 100% | 100% | 67% |
| DC_SIGN | 100% | 100% | 100% | 100% | 100% | 100% |
| PARTIAL_OPEN | 13% | 100% | 100% | 100% | 100% | 17% |
| FUTURE_DELIVERY | 0% | 100% | 100% | 4% | 100% | 17% |
| RETURNS | 22% | 100% | 100% | 33% | 100% | 56% |
| SETTLE_EXTRAS | 50% | 100% | 100% | 100% | 100% | 67% |
| DISCOUNTED | 22% | 100% | 100% | 78% | 89% | 33% |

## By question

| Question | Traps | A | B | C | D | E | F |
|---|---|---|---|---|---|---|---|
| C01 How many branches does Atlas Industrial S.A. have? | — | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |
| C02 How many suppliers are registered? | — | 0/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |
| C03 In which city is the branch AS-RECIFE? | — | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |
| C04 How many bank accounts does the group have? | — | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |
| S01 What was the group's total gross sales amount in March 2026 (all valid sales invoices before returns, including sales to group companies)? | CANCELLED, FUTURE_DELIVERY | 0/3 | 3/3 | 3/3 | 0/3 | 3/3 | 0/3 |
| S02 What was the gross revenue from customers (before returns) of branch AI-CAMPINAS in the second quarter of 2026? | CANCELLED, INTRAGROUP, FUTURE_DELIVERY | 0/3 | 3/3 | 3/3 | 0/3 | 3/3 | 0/3 |
| S03 How many valid sales invoices did the group issue in 2026? | CANCELLED, FUTURE_DELIVERY | 0/3 | 3/3 | 3/3 | 0/3 | 3/3 | 0/3 |
| S04 What was the total gross revenue from customers (before returns) of company Atlas Supply Ltda. in 2026? | CANCELLED, INTRAGROUP, FUTURE_DELIVERY | 0/3 | 3/3 | 3/3 | 0/3 | 3/3 | 1/3 |
| S05 What was the group's total purchases amount in 2026? | CANCELLED, RETURNS | 0/3 | 3/3 | 3/3 | 1/3 | 3/3 | 2/3 |
| S06 What was the average value of a valid sales invoice to customers (excluding intra-group) in 2026? | CANCELLED, INTRAGROUP, FUTURE_DELIVERY | 0/3 | 3/3 | 3/3 | 0/3 | 3/3 | 0/3 |
| K01 How much cash left the group in October 2026? | ADVANCE_OFFSET, NON_CASH, REVERSED, CLEARING_DATE, INTERNAL_TRANSFER | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |
| K02 How much money did the group pay to suppliers in July 2026? | ADVANCE_OFFSET, NON_CASH, REVERSED, CLEARING_DATE | 0/3 | 3/3 | 3/3 | 3/3 | 3/3 | 0/3 |
| K03 How much money did the group receive from customers in May 2026? | NON_CASH, REVERSED, CLEARING_DATE | 0/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |
| K04 What was the group's net cash flow in 2026 (cash in minus cash out)? | DC_SIGN, REVERSED | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |
| K05 How much cash did the group receive in total in 2026? | INTERNAL_TRANSFER, REVERSED | 2/3 | 3/3 | 3/3 | 3/3 | 3/3 | 0/3 |
| K07 Which supplier received the most money from the group in June 2026? | ADVANCE_OFFSET, NON_CASH, REVERSED, CLEARING_DATE | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |
| K08 How much cash was paid to suppliers as advances (before the invoice existed) in March 2026? | ADVANCE_OFFSET, CLEARING_DATE | 0/3 | 3/3 | 3/3 | 3/3 | 3/3 | 0/3 |
| K09 How much did the group spend on bank fees in 2026? | — | 2/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |
| B01 What was the total amount of customer receivables still open on 2026-12-31? | PARTIAL_OPEN, REVERSED, INTRAGROUP | 0/3 | 3/3 | 3/3 | 3/3 | 3/3 | 0/3 |
| B02 What was the total overdue amount of customer receivables on 2026-12-31 (due before that date and not fully settled)? | PARTIAL_OPEN, REVERSED, INTRAGROUP | 0/3 | 3/3 | 3/3 | 3/3 | 3/3 | 0/3 |
| B03 How many customer titles were more than 60 days overdue on 2026-12-31? | PARTIAL_OPEN, REVERSED, INTRAGROUP | 0/3 | 3/3 | 3/3 | 3/3 | 3/3 | 0/3 |
| B04 Which customer had the largest overdue balance on 2026-11-30 (due before that date and not fully settled as of that date)? | PARTIAL_OPEN, REVERSED, INTRAGROUP | 0/3 | 3/3 | 3/3 | 3/3 | 3/3 | 1/3 |
| B05 How much did the group still owe suppliers on 2026-12-31? | PARTIAL_OPEN, REVERSED, NON_CASH | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |
| B06 What was the total overdue amount of customer receivables on 2026-06-30 (due before that date and not fully settled as of that date)? | PARTIAL_OPEN, REVERSED, INTRAGROUP | 0/3 | 3/3 | 3/3 | 3/3 | 3/3 | 0/3 |
| B07 How much of the receivables was written off (no cash received) in 2026? | NON_CASH | 0/3 | 3/3 | 3/3 | 3/3 | 3/3 | 1/3 |
| H01 What was the net revenue from customers in the third quarter of 2026 (sales minus sales returns, each dated by its own invoice)? | CANCELLED, INTRAGROUP, FUTURE_DELIVERY, RETURNS | 0/3 | 3/3 | 3/3 | 0/3 | 3/3 | 0/3 |
| H02 What value of goods had been billed to customers but not yet delivered on 2026-12-31? | FUTURE_DELIVERY, CANCELLED | 0/3 | 3/3 | 3/3 | 1/3 | 3/3 | 3/3 |
| H03 How much late-payment interest did customers pay in 2026? | SETTLE_EXTRAS | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |
| H04 How much receivable principal was collected in cash from customers in the second quarter of 2026, by bank clearing date? | SETTLE_EXTRAS, REVERSED, CLEARING_DATE | 0/3 | 3/3 | 3/3 | 3/3 | 3/3 | 1/3 |
| H05 What was the total of collectable customer receivables still open on 2026-12-31 (excluding titles discounted with banks)? | DISCOUNTED, PARTIAL_OPEN, INTRAGROUP | 0/3 | 3/3 | 3/3 | 3/3 | 3/3 | 0/3 |
| H06 How much cash did the group raise in 2026 by discounting customer receivables with banks? | DISCOUNTED | 2/3 | 3/3 | 3/3 | 1/3 | 2/3 | 3/3 |
| H07 How much credit from sales returns did customers still have unused on 2026-12-31? | RETURNS | 2/3 | 3/3 | 3/3 | 2/3 | 3/3 | 3/3 |
| H08 Which customer had the highest net revenue in 2026 (sales minus that customer's sales returns)? | CANCELLED, INTRAGROUP, FUTURE_DELIVERY | 0/3 | 3/3 | 3/3 | 0/3 | 3/3 | 0/3 |
| H09 What was the total overdue amount of collectable customer receivables on 2026-09-30 (due before that date, not fully settled as of that date, excluding titles discounted with banks)? | PARTIAL_OPEN, REVERSED, INTRAGROUP, DISCOUNTED | 0/3 | 3/3 | 3/3 | 3/3 | 3/3 | 0/3 |
| H10 What was the net cash flow of company Atlas Supply Ltda. in the fourth quarter of 2026 (cash in minus cash out of its bank accounts, excluding transfers between group companies)? | INTERNAL_TRANSFER, REVERSED | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |

✅ correct · ❌ wrong answer · ⚠️ query failed · `k/n` correct out of n runs · · lost to the harness
