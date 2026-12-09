-- Synthetic ERP schema (finance slice). Invented for this benchmark.
-- It deliberately looks like a legacy ERP: short codes, flags and routine numbers
-- whose meaning is not obvious from the column names.

CREATE TABLE company (
  company_id   integer PRIMARY KEY,
  company_name text    NOT NULL
);

CREATE TABLE branch (
  branch_id   integer PRIMARY KEY,
  company_id  integer NOT NULL REFERENCES company,
  branch_name text    NOT NULL,
  city        text    NOT NULL
);

CREATE TABLE partner (
  partner_id   integer PRIMARY KEY,
  partner_name text    NOT NULL,
  partner_type char(1) NOT NULL, -- C, S, G
  city         text
);

CREATE TABLE invoice (
  invoice_id   integer PRIMARY KEY,
  branch_id    integer NOT NULL REFERENCES branch,
  partner_id   integer NOT NULL REFERENCES partner,
  direction    char(1) NOT NULL, -- O, I
  issue_date   date    NOT NULL,
  gross_amount numeric(14,2) NOT NULL,
  status       char(1) NOT NULL, -- N, C
  inv_kind     char(1) NOT NULL DEFAULT 'S', -- S, F, R, D
  ref_invoice_id integer REFERENCES invoice
);

CREATE TABLE customer_credit (
  credit_id   integer PRIMARY KEY,
  partner_id  integer NOT NULL REFERENCES partner,
  invoice_id  integer REFERENCES invoice,
  credit_date date    NOT NULL,
  amount      numeric(14,2) NOT NULL
);

CREATE TABLE bank_account (
  account_id   integer PRIMARY KEY,
  company_id   integer NOT NULL REFERENCES company,
  account_name text    NOT NULL
);

CREATE TABLE bank_mov (
  mov_id     integer PRIMARY KEY,
  account_id integer NOT NULL REFERENCES bank_account,
  mov_date   date    NOT NULL,
  amount     numeric(14,2) NOT NULL,
  dc         char(1) NOT NULL, -- D, C
  mov_type   char(3) NOT NULL, -- PAY, REC, FEE, TRF, DSC
  history    text,
  reversed   char(1) NOT NULL DEFAULT 'N'
);

CREATE TABLE ap_title (
  title_id   integer PRIMARY KEY,
  branch_id  integer NOT NULL REFERENCES branch,
  partner_id integer NOT NULL REFERENCES partner,
  invoice_id integer REFERENCES invoice,
  title_type char(3) NOT NULL, -- DUP, ADV
  due_date   date    NOT NULL,
  amount     numeric(14,2) NOT NULL
);

CREATE TABLE ap_settle (
  settle_id    integer PRIMARY KEY,
  title_id     integer NOT NULL REFERENCES ap_title,
  settle_date  date    NOT NULL,
  amount       numeric(14,2) NOT NULL,
  routine      integer NOT NULL, -- 101, 146, 109
  bank_mov_id  integer REFERENCES bank_mov,
  adv_title_id integer REFERENCES ap_title,
  reversed_on  date
);

CREATE TABLE ar_title (
  title_id   integer PRIMARY KEY,
  branch_id  integer NOT NULL REFERENCES branch,
  partner_id integer NOT NULL REFERENCES partner,
  invoice_id integer REFERENCES invoice,
  due_date   date    NOT NULL,
  amount     numeric(14,2) NOT NULL,
  collection char(3) NOT NULL DEFAULT 'BOL' -- BOL, DSC
);

CREATE TABLE ar_settle (
  settle_id   integer PRIMARY KEY,
  title_id    integer NOT NULL REFERENCES ar_title,
  settle_date date    NOT NULL,
  amount      numeric(14,2) NOT NULL,
  interest_amount numeric(14,2) NOT NULL DEFAULT 0,
  discount_amount numeric(14,2) NOT NULL DEFAULT 0,
  routine     integer NOT NULL, -- 201, 209, 210, 236
  bank_mov_id integer REFERENCES bank_mov,
  credit_id   integer REFERENCES customer_credit,
  reversed_on date
);

CREATE INDEX ix_invoice_issue   ON invoice (issue_date);
CREATE INDEX ix_invoice_ref     ON invoice (ref_invoice_id);
CREATE INDEX ix_ap_title_part   ON ap_title (partner_id);
CREATE INDEX ix_ap_settle_title ON ap_settle (title_id);
CREATE INDEX ix_ar_title_part   ON ar_title (partner_id);
CREATE INDEX ix_ar_settle_title ON ar_settle (title_id);
CREATE INDEX ix_bank_mov_date   ON bank_mov (mov_date);
