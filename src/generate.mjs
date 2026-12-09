// Deterministic synthetic ERP data for 2026. Same seed -> same rows, always.
// Money is handled in integer cents and only formatted at the end.

export const DATA_START = "2026-01-01";
export const DATA_END = "2026-12-31";

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DAY = 864e5;
const START = Date.parse(`${DATA_START}T00:00:00Z`);
const END_DAY = Math.round((Date.parse(`${DATA_END}T00:00:00Z`) - START) / DAY);
const iso = (d) => new Date(START + d * DAY).toISOString().slice(0, 10);
const isWeekday = (d) => {
  const w = new Date(START + d * DAY).getUTCDay();
  return w !== 0 && w !== 6;
};
const money = (cents) => (cents / 100).toFixed(2);

const CUSTOMER_KINDS = ["Construtora", "Comercial", "Metalúrgica", "Serralheria", "Distribuidora", "Engenharia", "Indústria", "Agropecuária"];
const SUPPLIER_KINDS = ["Siderúrgica", "Transportes", "Embalagens", "Tintas", "Parafusos", "Energia", "Logística", "Laminados"];
const NAMES = ["Alves", "Barros", "Cardoso", "Duarte", "Esteves", "Fonseca", "Gomes", "Holanda", "Isidoro", "Jardim", "Kuster", "Lacerda", "Moraes", "Nogueira", "Otero", "Prado", "Queiroz", "Rezende", "Sampaio", "Teixeira", "Uchoa", "Vieira", "Werneck", "Xavier", "Yamada", "Zanetti"];
const CITIES = ["São Paulo", "Campinas", "Curitiba", "Recife", "Salvador", "Goiânia", "Belém", "Natal", "Londrina", "Uberlândia"];

export function generate(seed = 42) {
  const rnd = mulberry32(seed);
  const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const chance = (p) => rnd() < p;
  // Skewed amounts: many small, few large.
  const amount = (lo, hi) => Math.round(lo + (hi - lo) * rnd() ** 2.2) * 100 + int(0, 99);
  // A second, independent stream for the v2 traps (future delivery, returns,
  // interest/discount at settlement, discounted receivables), so adding them
  // changes the original data as little as possible.
  const rnd2 = mulberry32((seed ^ 0x5bd1e995) >>> 0);
  const int2 = (lo, hi) => lo + Math.floor(rnd2() * (hi - lo + 1));

  const t = { company: [], branch: [], partner: [], invoice: [], customer_credit: [], bank_account: [], bank_mov: [], ap_title: [], ap_settle: [], ar_title: [], ar_settle: [] };

  t.company.push({ company_id: 1, company_name: "Atlas Industrial S.A." }, { company_id: 2, company_name: "Atlas Supply Ltda." });
  t.branch.push(
    { branch_id: 1, company_id: 1, branch_name: "AI-MATRIZ", city: "São Paulo" },
    { branch_id: 2, company_id: 1, branch_name: "AI-CAMPINAS", city: "Campinas" },
    { branch_id: 3, company_id: 1, branch_name: "AI-CURITIBA", city: "Curitiba" },
    { branch_id: 4, company_id: 2, branch_name: "AS-RECIFE", city: "Recife" },
    { branch_id: 5, company_id: 2, branch_name: "AS-SALVADOR", city: "Salvador" },
  );
  const companyOf = (branchId) => t.branch.find((b) => b.branch_id === branchId).company_id;

  // Partners: customers, suppliers and one intra-group partner per company.
  let pid = 0;
  const usedNames = new Set();
  const uniqueName = (kinds) => {
    for (;;) {
      const n = `${pick(kinds)} ${pick(NAMES)}${chance(0.3) ? ` & ${pick(NAMES)}` : ""} Ltda.`;
      if (!usedNames.has(n)) {
        usedNames.add(n);
        return n;
      }
    }
  };
  const customers = [];
  const suppliers = [];
  for (let i = 0; i < 70; i++) {
    const p = { partner_id: ++pid, partner_name: uniqueName(CUSTOMER_KINDS), partner_type: "C", city: pick(CITIES) };
    t.partner.push(p);
    customers.push(p);
  }
  for (let i = 0; i < 40; i++) {
    const p = { partner_id: ++pid, partner_name: uniqueName(SUPPLIER_KINDS), partner_type: "S", city: pick(CITIES) };
    t.partner.push(p);
    suppliers.push(p);
  }
  const groupPartner = {
    1: { partner_id: ++pid, partner_name: "Atlas Supply Ltda. (intercompany)", partner_type: "G", city: "Recife" },
    2: { partner_id: ++pid, partner_name: "Atlas Industrial S.A. (intercompany)", partner_type: "G", city: "São Paulo" },
  };
  t.partner.push(groupPartner[1], groupPartner[2]);

  // Bank accounts.
  t.bank_account.push(
    { account_id: 1, company_id: 1, account_name: "BANCO ALFA CC 1001-2" },
    { account_id: 2, company_id: 1, account_name: "BANCO BETA CC 2002-9" },
    { account_id: 3, company_id: 2, account_name: "BANCO ALFA CC 3003-5" },
  );
  const accountsOf = { 1: [1, 2], 2: [3] };

  let movId = 0;
  const mov = (accountId, day, cents, dc, type, history, reversed = "N") => {
    const m = { mov_id: ++movId, account_id: accountId, mov_date: iso(Math.min(day, END_DAY)), amount: money(cents), dc, mov_type: type, history, reversed };
    t.bank_mov.push(m);
    return m.mov_id;
  };
  const clearLag = () => (chance(0.55) ? 0 : int(1, 3)); // bank clears same day or a few days later

  // Split a total into n installments that add up exactly.
  const split = (cents, n) => {
    const base = Math.floor(cents / n);
    return Array.from({ length: n }, (_, i) => (i === n - 1 ? cents - base * (n - 1) : base));
  };

  let invId = 0;
  let arId = 0;
  let arsId = 0;
  let apId = 0;
  let apsId = 0;

  const arSettle = (titleId, day, cents, routine, bankMovId = null, reversedOn = null, { interest = 0, discount = 0, creditId = null } = {}) =>
    t.ar_settle.push({
      settle_id: ++arsId, title_id: titleId, settle_date: iso(day), amount: money(cents),
      interest_amount: money(interest), discount_amount: money(discount),
      routine, bank_mov_id: bankMovId, credit_id: creditId, reversed_on: reversedOn,
    });
  // Late payers pay interest and a fine; some early payers get a discount.
  // The settlement keeps the principal; the bank gets principal + interest - discount.
  const extras = (cents, payDay, due, intragroup) => {
    if (intragroup) return { interest: 0, discount: 0 }; // never charged inside the group
    const late = payDay - due;
    if (late > 0) return { interest: Math.round(cents * (0.02 + 0.00033 * late)), discount: 0 };
    if (late <= -3 && rnd2() < 0.4) return { interest: 0, discount: Math.round(cents * 0.01) };
    return { interest: 0, discount: 0 };
  };
  const validSales = []; // for the post-pass: remittances and returns
  const apSettle = (titleId, day, cents, routine, bankMovId = null, advTitleId = null, reversedOn = null) =>
    t.ap_settle.push({ settle_id: ++apsId, title_id: titleId, settle_date: iso(day), amount: money(cents), routine, bank_mov_id: bankMovId, adv_title_id: advTitleId, reversed_on: reversedOn });

  for (let d = 0; d <= END_DAY; d++) {
    if (!isWeekday(d)) continue;
    for (const br of t.branch) {
      const company = br.company_id;
      const acct = () => pick(accountsOf[company]);

      // ---- Sales ---------------------------------------------------------
      for (let k = int(0, 5); k > 0; k--) {
        const intragroup = chance(0.05);
        const partner = intragroup ? groupPartner[company] : pick(customers);
        const total = amount(300, 60000);
        const cancelled = chance(0.03);
        const inv = { invoice_id: ++invId, branch_id: br.branch_id, partner_id: partner.partner_id, direction: "O", issue_date: iso(d), gross_amount: money(total), status: cancelled ? "C" : "N", inv_kind: "S", ref_invoice_id: null };
        t.invoice.push(inv);
        if (cancelled) continue; // a cancelled invoice has its titles deleted in the ERP
        // Future delivery: billed now (revenue and receivable), goods leave later
        // on separate remittance invoices that carry no receivable.
        if (!intragroup && rnd2() < 0.06) inv.inv_kind = "F";
        const sale = { inv, day: d, total, titles: [], intragroup };
        validSales.push(sale);

        // A receipt from our own group company is a transfer between group accounts,
        // not money from a customer: both sides are booked as TRF.
        const receive = (day, cents, history, reversed = "N") => {
          if (!intragroup) return mov(acct(), day, cents, "C", "REC", history, reversed);
          mov(pick(accountsOf[3 - company]), day, cents, "D", "TRF", `TRANSF INTERCOMPANY ${history}`, reversed);
          return mov(acct(), day, cents, "C", "TRF", `TRANSF INTERCOMPANY ${history}`, reversed);
        };

        const n = pick([1, 1, 2, 3]);
        split(total, n).forEach((cents, i) => {
          const due = d + 30 * (i + 1);
          const titleId = ++arId;
          const title = { title_id: titleId, branch_id: br.branch_id, partner_id: partner.partner_id, invoice_id: inv.invoice_id, due_date: iso(due), amount: money(cents), collection: "BOL" };
          t.ar_title.push(title);
          sale.titles.push({ titleId, cents, settled: false });
          const payDay = due + int(-5, 12);
          if (!intragroup && due - d >= 25 && rnd2() < 0.05) {
            // Discounted with the bank: the bank advances the money now, net of
            // its charge, and collects from the customer at the due date. The
            // title stays in receivables until the bank reports the payment.
            title.collection = "DSC";
            const advDay = d + int2(1, 4);
            const charge = Math.round(cents * 0.015 * ((due - advDay) / 30));
            mov(acct(), advDay, cents - charge, "C", "DSC", `DESC DUPL TIT ${titleId}`);
            sale.titles[sale.titles.length - 1].settled = true;
            if (payDay <= END_DAY) arSettle(titleId, payDay, cents, 210);
            return;
          }
          if (payDay > END_DAY) return; // not paid yet at the end of the data
          const r = rnd();
          if (r < 0.86) sale.titles[sale.titles.length - 1].settled = true; // paid, partly paid or written off: no credit offset later
          if (r < 0.78) {
            const x = extras(cents, payDay, due, intragroup);
            const m = receive(payDay + clearLag(), cents + x.interest - x.discount, `REC TIT ${titleId}`);
            arSettle(titleId, payDay, cents, 201, m, null, x);
          } else if (r < 0.83) {
            // Partial receipt: the rest stays open.
            const part = Math.round(cents * (0.4 + rnd() * 0.3));
            const m = receive(payDay + clearLag(), part, `REC PARC TIT ${titleId}`);
            arSettle(titleId, payDay, part, 201, m);
          } else if (r < 0.86) {
            // Written off, no cash. A debt of our own group company is never
            // written off as a loss: it simply stays open.
            if (!intragroup) arSettle(titleId, payDay, cents, 209);
          } else if (r < 0.89) {
            sale.titles[sale.titles.length - 1].settled = true;
            // Receipt registered, bounced and reversed; paid again later (sometimes).
            const m = receive(payDay, cents, `REC TIT ${titleId}`, "S");
            arSettle(titleId, payDay, cents, 201, m, iso(Math.min(payDay + 2, END_DAY)));
            const again = payDay + int(10, 25);
            if (again <= END_DAY && chance(0.6)) {
              const x = extras(cents, again, due, intragroup);
              const m2 = receive(again + clearLag(), cents + x.interest - x.discount, `REC TIT ${titleId}`);
              arSettle(titleId, again, cents, 201, m2, null, x);
            }
          }
          // else: still open (overdue or simply not received)
        });
      }

      // ---- Purchases -----------------------------------------------------
      for (let k = int(0, 2); k > 0; k--) {
        const supplier = pick(suppliers);
        const total = amount(500, 90000);
        const cancelled = chance(0.02);
        const inv = { invoice_id: ++invId, branch_id: br.branch_id, partner_id: supplier.partner_id, direction: "I", issue_date: iso(d), gross_amount: money(total), status: cancelled ? "C" : "N", inv_kind: "S", ref_invoice_id: null };
        t.invoice.push(inv);
        if (cancelled) continue;

        if (chance(0.15)) {
          // Supplier demanded an advance: paid before the invoice, then the
          // installment is offset against it (routine 146) with no new cash.
          const advDay = Math.max(0, d - int(5, 25));
          const advId = ++apId;
          t.ap_title.push({ title_id: advId, branch_id: br.branch_id, partner_id: supplier.partner_id, invoice_id: null, title_type: "ADV", due_date: iso(advDay), amount: money(total) });
          const m = mov(acct(), advDay + clearLag(), total, "D", "PAY", `ADIANT FORN ${supplier.partner_id}`);
          apSettle(advId, advDay, total, 101, m);

          const dupId = ++apId;
          const due = d + 28;
          t.ap_title.push({ title_id: dupId, branch_id: br.branch_id, partner_id: supplier.partner_id, invoice_id: inv.invoice_id, title_type: "DUP", due_date: iso(due), amount: money(total) });
          const offsetDay = Math.min(d + int(1, 10), END_DAY);
          apSettle(dupId, offsetDay, total, 146, null, advId);
          continue;
        }

        const n = pick([1, 1, 2]);
        split(total, n).forEach((cents, i) => {
          const due = d + 28 * (i + 1);
          const titleId = ++apId;
          t.ap_title.push({ title_id: titleId, branch_id: br.branch_id, partner_id: supplier.partner_id, invoice_id: inv.invoice_id, title_type: "DUP", due_date: iso(due), amount: money(cents) });
          const payDay = due + int(-3, 4);
          if (payDay > END_DAY) return;
          const r = rnd();
          if (r < 0.86) {
            const m = mov(acct(), payDay + clearLag(), cents, "D", "PAY", `PGTO TIT ${titleId}`);
            apSettle(titleId, payDay, cents, 101, m);
          } else if (r < 0.92) {
            // Negotiated discount booked as adjustment (no cash), rest paid.
            const disc = Math.max(100, Math.round(cents * (0.01 + rnd() * 0.04)));
            apSettle(titleId, payDay, disc, 109);
            const m = mov(acct(), payDay + clearLag(), cents - disc, "D", "PAY", `PGTO TIT ${titleId}`);
            apSettle(titleId, payDay, cents - disc, 101, m);
          } else if (r < 0.95) {
            // Payment registered and reversed (wrong account); paid again.
            const m = mov(acct(), payDay, cents, "D", "PAY", `PGTO TIT ${titleId}`, "S");
            apSettle(titleId, payDay, cents, 101, m, null, iso(Math.min(payDay + 1, END_DAY)));
            const again = payDay + int(2, 8);
            if (again <= END_DAY) {
              const m2 = mov(acct(), again + clearLag(), cents, "D", "PAY", `PGTO TIT ${titleId}`);
              apSettle(titleId, again, cents, 101, m2);
            }
          }
          // else: still open
        });
      }
    }
  }

  // ---- Remittances of future-delivery sales -------------------------------
  // One or two loads after billing; some goods are still undelivered at year end.
  for (const sale of validSales) {
    if (sale.inv.inv_kind !== "F") continue;
    const loads = rnd2() < 0.6 ? [1] : [0.4 + rnd2() * 0.2, 1];
    let day = sale.day;
    let sent = 0;
    for (const upTo of loads) {
      day += int2(5, 45);
      const share = upTo === 1 ? (rnd2() < 0.85 ? sale.total - sent : Math.round((sale.total - sent) * 0.7)) : Math.round(sale.total * upTo);
      if (day > END_DAY || share <= 0) break;
      t.invoice.push({ invoice_id: ++invId, branch_id: sale.inv.branch_id, partner_id: sale.inv.partner_id, direction: "O", issue_date: iso(day), gross_amount: money(share), status: rnd2() < 0.03 ? "C" : "N", inv_kind: "R", ref_invoice_id: sale.inv.invoice_id });
      sent += share;
    }
  }

  // ---- Sales returns ------------------------------------------------------
  // A return is an incoming invoice from the customer. It creates a customer
  // credit; when the sale still has a title nobody paid, the credit offsets it
  // (routine 236, no cash). Otherwise the credit stays with the customer.
  let creditId = 0;
  for (const sale of validSales) {
    // Future-delivery sales are left out: goods cannot come back before they ship.
    if (sale.intragroup || sale.inv.inv_kind === "F" || rnd2() >= 0.04) continue;
    const day = sale.day + int2(5, 40);
    if (day > END_DAY) continue;
    const cents = rnd2() < 0.3 ? sale.total : Math.round(sale.total * (0.1 + rnd2() * 0.5));
    const ret = { invoice_id: ++invId, branch_id: sale.inv.branch_id, partner_id: sale.inv.partner_id, direction: "I", issue_date: iso(day), gross_amount: money(cents), status: "N", inv_kind: "D", ref_invoice_id: sale.inv.invoice_id };
    t.invoice.push(ret);
    const credit = { credit_id: ++creditId, partner_id: sale.inv.partner_id, invoice_id: ret.invoice_id, credit_date: iso(day), amount: money(cents) };
    t.customer_credit.push(credit);
    let left = cents;
    for (const tt of sale.titles) {
      if (tt.settled || left <= 0) continue;
      const use = Math.min(left, tt.cents);
      arSettle(tt.titleId, day, use, 236, null, null, { creditId: credit.credit_id });
      tt.settled = true;
      left -= use;
    }
  }

  // ---- Bank-only movements -------------------------------------------------
  for (let month = 0; month < 12; month++) {
    const first = Math.round((Date.UTC(2026, month, 1) - START) / DAY);
    for (const a of t.bank_account) mov(a.account_id, first + int(2, 6), amount(40, 600), "D", "FEE", "TARIFA BANCARIA");
    // Intra-group transfers: money moves between our own companies, twice a month.
    for (const day of [first + int(8, 12), first + int(20, 26)]) {
      const cents = amount(20000, 250000);
      const [from, to] = chance(0.5) ? [pick(accountsOf[1]), 3] : [3, pick(accountsOf[1])];
      mov(from, day, cents, "D", "TRF", "TRANSF ENTRE EMPRESAS DO GRUPO");
      mov(to, day, cents, "C", "TRF", "TRANSF ENTRE EMPRESAS DO GRUPO");
    }
  }

  return t;
}

const COLUMNS = {
  company: ["company_id", "company_name"],
  branch: ["branch_id", "company_id", "branch_name", "city"],
  partner: ["partner_id", "partner_name", "partner_type", "city"],
  invoice: ["invoice_id", "branch_id", "partner_id", "direction", "issue_date", "gross_amount", "status", "inv_kind", "ref_invoice_id"],
  customer_credit: ["credit_id", "partner_id", "invoice_id", "credit_date", "amount"],
  bank_account: ["account_id", "company_id", "account_name"],
  bank_mov: ["mov_id", "account_id", "mov_date", "amount", "dc", "mov_type", "history", "reversed"],
  ap_title: ["title_id", "branch_id", "partner_id", "invoice_id", "title_type", "due_date", "amount"],
  ap_settle: ["settle_id", "title_id", "settle_date", "amount", "routine", "bank_mov_id", "adv_title_id", "reversed_on"],
  ar_title: ["title_id", "branch_id", "partner_id", "invoice_id", "due_date", "amount", "collection"],
  ar_settle: ["settle_id", "title_id", "settle_date", "amount", "interest_amount", "discount_amount", "routine", "bank_mov_id", "credit_id", "reversed_on"],
};
// Insert order respects foreign keys (bank_mov before settlements).
export const TABLE_ORDER = ["company", "branch", "partner", "invoice", "customer_credit", "bank_account", "bank_mov", "ap_title", "ap_settle", "ar_title", "ar_settle"];

const lit = (v) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);

export function* insertStatements(tables, chunk = 500) {
  for (const name of TABLE_ORDER) {
    const cols = COLUMNS[name];
    const rows = tables[name];
    for (let i = 0; i < rows.length; i += chunk) {
      const values = rows.slice(i, i + chunk).map((r) => `(${cols.map((c) => lit(r[c])).join(",")})`);
      yield `INSERT INTO ${name} (${cols.join(",")}) VALUES ${values.join(",")};`;
    }
  }
}
