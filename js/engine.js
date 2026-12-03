/*
 * WealthProjection engine — pure functions, no DOM.
 *
 * Each account compounds on its own: growth rate, fees, monthly contributions
 * (optionally in stages, e.g. £280 a month now, £600 from 35, nothing from 55),
 * yearly contribution increases, a bonus/match on contributions (optionally
 * capped per year), an age when contributions stop and an age when the money
 * becomes accessible. An account can be cashed out at an age — all of it
 * (which closes the account), a set amount or a share (%) — either spent or put towards a
 * home. After retirement, spending is withdrawn from accessible accounts in
 * list order.
 *
 * An optional home carries a repayment mortgage (debt). It can be owned already
 * or bought at an age, with the deposit coming from cashed-out accounts plus
 * any extra cash, less any buying costs (Stamp Duty and fees). Mortgage payments come from salary while working and are
 * added to spending once retired.
 *
 * Works as a classic <script> (attaches window.WealthEngine) and in Node
 * (module.exports) so it can be tested without a browser.
 */
(function (root) {
  "use strict";
  const Tax = typeof module !== "undefined" && module.exports ? require("./tax.js") : root.WealthTax;

  // Starting values per account type. Rates are nominal annual %.
  // These are sensible defaults, not advice — every field is editable.
  const PRESETS = {
    isa: { label: "Stocks & Shares ISA", growth: 7, fee: 0.15 },
    cashisa: { label: "Cash ISA", growth: 3.5, fee: 0 },
    lisa: {
      label: "Lifetime ISA", growth: 7, fee: 0.15, bonus: 25, bonusCap: 4000,
      stopAge: 50, accessAge: 60, earlyPenalty: 25, cashOutToHome: true,
    },
    pension: { label: "Workplace pension", growth: 6, fee: 0.5, accessAge: 57 },
    sipp: { label: "SIPP", growth: 7, fee: 0.25, bonus: 25, stopAge: 75, accessAge: 57 },
    gia: { label: "General investment account", growth: 7, fee: 0.15 },
    cash: { label: "Cash savings", growth: 3.5, fee: 0 },
    crypto: { label: "Crypto", growth: 8, fee: 0 },
    property: { label: "Other property equity", growth: 3, fee: 0, includeInDrawdown: false },
    custom: { label: "Custom", growth: 5, fee: 0 },
  };
  const PRESET_DEFAULTS = {
    growth: 5, fee: 0, bonus: 0, bonusCap: null, stopAge: null, accessAge: null,
    earlyPenalty: 0, cashOutToHome: false, includeInDrawdown: true,
  };
  for (const k in PRESETS) PRESETS[k] = { ...PRESET_DEFAULTS, ...PRESETS[k] };

  // How take-home pay grows, as rough guides (nominal % a year). Two phases: a faster
  // climb for the first years (promotions, qualifying), then ordinary rises.
  const PAY_SCALES = {
    average: { label: "Average pay rises", note: "About 3% a year, roughly the UK average", fast: 3, fastYears: 0, later: 3 },
    steady: { label: "Steady / public sector", note: "Pay bands and annual rises: about 2.5% a year", fast: 2.5, fastYears: 0, later: 2.5 },
    hospitality: { label: "Hospitality & retail", note: "Often tied to minimum-wage rises: about 3% a year", fast: 3, fastYears: 0, later: 3 },
    trades: { label: "Skilled trades", note: "4% while you qualify (5 years), then 3%", fast: 4, fastYears: 5, later: 3 },
    tech: { label: "Tech & software", note: "Big jumps junior to senior: 7% for 8 years, then 3%", fast: 7, fastYears: 8, later: 3 },
    professional: { label: "Professional (law, finance, medicine)", note: "6% for 12 years as you progress, then 3%", fast: 6, fastYears: 12, later: 3 },
    flat: { label: "No real rises", note: "Pay just keeps up with inflation", fast: null, fastYears: 0, later: null },
    custom: { label: "My own rate", note: "Pick a yearly rise yourself", fast: null, fastYears: 0, later: null },
  };

  const num = (v, fallback = 0) => {
    const n = typeof v === "number" ? v : parseFloat(v);
    return Number.isFinite(n) ? n : fallback;
  };
  const optNum = (v) => {
    if (v === null || v === undefined || v === "") return null;
    const n = typeof v === "number" ? v : parseFloat(v);
    return Number.isFinite(n) ? n : null;
  };

  const clampNum = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  /** Normalise a raw account (from the UI or an imported file). */
  function normaliseAccount(a) {
    return {
      type: String(a.type || "custom"),
      name: String(a.name || "Account"),
      balance: Math.max(0, num(a.balance)),
      monthly: Math.max(0, num(a.monthly)),
      growth: num(a.growth),
      fee: Math.max(0, num(a.fee)),
      contribGrowth: num(a.contribGrowth),
      bonus: Math.max(0, num(a.bonus)),
      bonusCap: optNum(a.bonusCap),
      stopAge: optNum(a.stopAge),
      accessAge: optNum(a.accessAge),
      includeInDrawdown: a.includeInDrawdown !== false,
      cashOutAge: optNum(a.cashOutAge),
      // whose account: "p1" (you), "p2" (partner) or "joint". Its ages (stop paying in,
      // accessible from, cash out) are the owner's ages; joint accounts use yours.
      owner: a.owner === "p2" || a.owner === "joint" ? a.owner : "p1",
      cashOutAmount: optNum(a.cashOutAmount), // today's money; null = everything (or cashOutPct)
      // share of the balance to take, 1–100%. Used when no amount is set; null or 100 = everything.
      cashOutPct: (() => { const p = optNum(a.cashOutPct); return p === null || p >= 100 ? null : Math.max(0, p); })(),
      cashOutToHome: a.cashOutToHome === true,
      earlyPenalty: Math.max(0, num(a.earlyPenalty)), // % lost cashing out before accessAge (not for a home)
      // workplace pension set as a % of salary: payments, employer and tax relief worked out from pay
      contribMode: a.contribMode === "salary" && (a.type === "pension" || a.type === undefined) ? "salary" : "amount",
      penYou: Math.max(0, num(a.penYou, 5)),
      penEmployer: Math.max(0, num(a.penEmployer, 3)),
      penMethod: ["ras", "net", "sacrifice"].includes(a.penMethod) ? a.penMethod : "ras",
      penBasis: a.penBasis === "full" ? "full" : "qualifying",
      stages: normaliseStages(a.stages),
    };
  }

  /**
   * Later contribution stages: from `age` (the owner's age) pay `monthly` a month instead, rising
   * from then on like the first amount. 0 pauses payments. Sorted by age; one stage per age.
   */
  const MAX_STAGES = 6;
  function normaliseStages(list) {
    if (!Array.isArray(list)) return [];
    const byAge = new Map();
    for (const st of list) {
      if (!st || typeof st !== "object") continue;
      const age = optNum(st.age);
      const monthly = optNum(st.monthly); // blank = not filled in yet, so ignored; 0 = stop paying in
      if (age === null || age < 0 || age > 130 || monthly === null) continue;
      byAge.set(Math.round(age), Math.max(0, monthly));
    }
    return [...byAge].sort((x, y) => x[0] - y[0]).slice(0, MAX_STAGES).map(([age, monthly]) => ({ age, monthly }));
  }

  function normaliseHome(h) {
    if (!h || !h.enabled) return null;
    return {
      buyAge: optNum(h.buyAge), // null = already own it
      price: Math.max(0, num(h.price)), // today's money (or current value if owned)
      growth: num(h.growth, 3),
      extraDeposit: Math.max(0, num(h.extraDeposit)), // today's money, cash from outside the accounts
      // buying costs, paid from the deposit money: Stamp Duty (worked out) plus fees (today's money)
      costs: h.costs === true,
      firstTime: h.firstTime !== false,
      otherCosts: Math.max(0, num(h.otherCosts, 3000)),
      // "age": buy at buyAge. "afford": the app finds the earliest age with affordableAge() and sets buyAge.
      buyWhen: h.buyWhen === "afford" ? "afford" : "age",
      depositTarget: clampNum(num(h.depositTarget, 10), 0, 100), // deposit wanted, % of the price
      lendMultiple: Math.max(0, num(h.lendMultiple, 4.5)), // lenders lend up to this × yearly salary before tax
      loan: Math.max(0, num(h.loan)), // outstanding mortgage, when already owned
      rate: Math.max(0, num(h.rate, 4.5)),
      termYears: Math.max(1, num(h.termYears, 25)),
      // "term": payment worked out from the term. "payment": you give the monthly payment
      // (fixed, as on your statement) and the term is however long it takes.
      payMode: h.payMode === "payment" ? "payment" : "term",
      payment: Math.max(0, num(h.payment)),
      overpay: Math.max(0, num(h.overpay)),
      overpayYears: optNum(h.overpayYears), // overpay only for the first N years of the mortgage; null = until paid off
    };
  }

  // "Forever": the plan runs to this age, and the money must also not be shrinking at the end
  const FOREVER_AGE = 110;
  const FOREVER_CHECK_YEARS = 10;

  function normaliseSettings(s) {
    const currentAge = Math.round(num(s.currentAge, 30));
    const endMode = s.endMode === "forever" ? "forever" : "age";
    return {
      currentAge,
      endMode,
      endAge: Math.max(currentAge + 1, endMode === "forever" ? FOREVER_AGE : Math.round(num(s.endAge, 95))),
      inflation: num(s.inflation, 2.5),
      annualSpend: Math.max(0, num(s.annualSpend, 25000)),
      swr: Math.max(0.1, num(s.swr, 4)),
      otherIncome: Math.max(0, num(s.otherIncome, 0)),
      otherIncomeAge: optNum(s.otherIncomeAge),
      // more income streams (today's money): e.g. part-time work for Barista FIRE
      extraIncome: (Array.isArray(s.extraIncome) ? s.extraIncome : [])
        .map((x) => ({ amount: Math.max(0, num(x.amount)), from: optNum(x.from), to: optNum(x.to) }))
        .filter((x) => x.amount > 0),
      home: normaliseHome(s.home),
      income: normaliseIncome(s.income, num(s.inflation, 2.5)),
      couple: normaliseCouple(s, currentAge),
      // "cap": ISA payments stop at the yearly allowances; "warn" and "off" leave them as entered
      capAllowances: s.allowanceMode === "cap",
      startDate: optNum(s.startDate) === null ? Date.now() : optNum(s.startDate), // today, for dated rules (cash ISA limit)
    };
  }

  /** A partner: their age gap to you, their pay and their own later income (e.g. State Pension). */
  function normaliseCouple(s, currentAge) {
    const c = s.couple || {};
    if (!c.enabled) return { enabled: false, ageGap: 0, income: null, otherIncome: 0, otherIncomeAge: null };
    const age2 = optNum(c.age2);
    const inc = normaliseIncome({ ...(c.income2 || {}), followPay: (s.income || {}).followPay === true }, num(s.inflation, 2.5));
    return {
      enabled: true,
      ageGap: age2 === null ? 0 : Math.round(age2) - currentAge, // partner's age = yours + ageGap
      income: inc,
      otherIncome: Math.max(0, num(c.otherIncome2)),
      otherIncomeAge: optNum(c.otherIncomeAge2), // in the partner's age
    };
  }

  function normaliseIncome(inc, inflation) {
    const i = inc || {};
    const scale = PAY_SCALES[i.scale] ? i.scale : "average";
    const P = PAY_SCALES[scale];
    const custom = num(i.customGrowth, 3);
    const fast = scale === "custom" ? custom : scale === "flat" ? inflation : P.fast;
    const later = scale === "custom" ? custom : scale === "flat" ? inflation : P.later;
    return {
      pay: Math.max(0, num(i.pay)), // take-home pay per year, today
      gross: optNum(i.gross) === null ? null : Math.max(0, optNum(i.gross)), // salary before tax, if given
      scale, fast, later, fastYears: scale === "custom" || scale === "flat" ? 0 : P.fastYears,
      followPay: i.followPay === true, // contributions rise with pay instead of each account's own rate
    };
  }

  /**
   * Salary before tax for you and your partner (today's money): what was entered, or an estimate
   * from take-home pay (which is after any % of salary pension, as on a payslip).
   */
  function salaries(accounts, s) {
    const plansOf = (o) => accounts.filter((a) => a.contribMode === "salary" && (o === "p2" ? a.owner === "p2" : a.owner !== "p2"))
      .map((a) => ({ youPct: a.penYou, employerPct: a.penEmployer, method: a.penMethod, basis: a.penBasis }));
    const one = (inc, o) => {
      if (!inc) return { gross: 0, estimated: false };
      if (inc.gross !== null && inc.gross > 0) return { gross: inc.gross, estimated: false };
      return { gross: Tax.grossFromTakeHome(inc.pay, plansOf(o)), estimated: inc.pay > 0 };
    };
    return { p1: one(s.income, "p1"), p2: s.couple.enabled ? one(s.couple.income, "p2") : null };
  }

  /** Accounts with % of salary pensions turned into a monthly amount (bonus 0: relief and employer are in it). */
  function resolveAccounts(accounts, s) {
    if (!accounts.some((a) => a.contribMode === "salary")) return accounts;
    const sal = salaries(accounts, s);
    return accounts.map((a) => {
      if (a.contribMode !== "salary") return a;
      const who = a.owner === "p2" && sal.p2 ? sal.p2 : sal.p1;
      const plan = Tax.pensionPlan(who.gross, { youPct: a.penYou, employerPct: a.penEmployer, method: a.penMethod, basis: a.penBasis });
      return { ...a, monthly: plan.intoPot / 12, bonus: 0, bonusCap: null, plan, gross: who.gross };
    });
  }

  /** Pay multiplier after n whole years (1 now). */
  function payFactor(income, years) {
    let f = 1;
    for (let y = 0; y < years; y++) f *= 1 + (y < income.fastYears ? income.fast : income.later) / 100;
    return f;
  }

  /** Monthly payment for a home: the one you gave, or the standard one for the term. */
  function homePayment(H, loan) {
    if (loan <= 0) return 0;
    return H.payMode === "payment" ? H.payment : mortgagePayment(loan, H.rate, H.termYears);
  }

  /** Standard repayment-mortgage monthly payment. */
  function mortgagePayment(loan, annualRatePct, years) {
    const n = Math.round(years * 12);
    if (loan <= 0 || n <= 0) return 0;
    const r = annualRatePct / 100 / 12;
    if (r === 0) return loan / n;
    return (loan * r) / (1 - Math.pow(1 + r, -n));
  }

  /**
   * Run one projection.
   * @param {object[]} rawAccounts
   * @param {object} rawSettings  (may include .home)
   * @param {number|null} retireAge  age contributions stop and drawdown starts; null = never
   * @returns {{rows, ranOutAge, totals, accountTotals, home, events, settings, accounts}}
   *   rows: one per year boundary, from today (index 0) to endAge. Money is nominal;
   *   divide by row.inflationIndex for today's money.
   */
  function simulate(rawAccounts, rawSettings, retireAge, opts = {}) {
    // opts.stopContribAge: stop paying in from this age without starting drawdown (Coast FIRE)
    const stopContribAge = opts.stopContribAge === undefined ? null : opts.stopContribAge;
    const s = normaliseSettings(rawSettings);
    const accounts = resolveAccounts(rawAccounts.map(normaliseAccount), s);
    // opts.untilAge: stop early, just after this age (quick look at one moment, e.g. the day you buy)
    const months = opts.untilAge === undefined ? (s.endAge - s.currentAge) * 12
      : Math.min((s.endAge - s.currentAge) * 12, Math.max(1, Math.ceil((opts.untilAge - s.currentAge) * 12) + 1));

    const monthlyRate = accounts.map((a) => Math.pow(1 + (a.growth - a.fee) / 100, 1 / 12) - 1);
    const monthlyInflation = Math.pow(1 + s.inflation / 100, 1 / 12);

    const bal = accounts.map((a) => a.balance);
    // net contributions per account: the starting balance plus everything paid in (bonus and
    // match included), less withdrawals. Money taken out comes from growth first, then from what
    // was paid in, so the chart keeps showing your deposits for as long as they're really there.
    const paid = accounts.map((a) => a.balance);
    const takeOut = (i, amount) => {
      const growth = Math.max(0, bal[i] - paid[i]);
      if (amount > growth) paid[i] = Math.max(0, paid[i] - (amount - growth));
      bal[i] = Math.max(0, bal[i] - amount);
      if (paid[i] > bal[i]) paid[i] = bal[i];
    };
    // partner's accounts run on the partner's age
    const off = accounts.map((a) => (s.couple.enabled && a.owner === "p2" ? s.couple.ageGap : 0));
    const incomeOf = (i) => (s.couple.enabled && accounts[i].owner === "p2" ? s.couple.income : s.income);
    const closed = accounts.map(() => false);
    const cashedOut = accounts.map(() => false);
    const accountTotals = accounts.map(() => ({ contributions: 0, bonuses: 0, cashOut: 0, penalty: 0, withdrawals: 0, capped: 0 }));
    // when each account's current stage started (years from today, in your age), for its rises
    const stageStart = (i, st) => Math.max(0, Math.ceil(st.age - off[i] - s.currentAge - 1e-9));
    // the ISA allowances used so far this year, per person (ISAs are always one person's)
    const R = Tax.RULES;
    const cashIsaFrom = new Date(R.cashIsaFrom).getTime();
    const YEAR_MS = 365.25 * 24 * 3600 * 1000;
    const ownerKey = (i) => (s.couple.enabled && accounts[i].owner === "p2" ? "p2" : "p1");
    let used = null;
    const freshUsed = () => ({ p1: { isa: 0, lisa: 0, cash: 0 }, p2: { isa: 0, lisa: 0, cash: 0 } });
    // short spells: [{from, to}] in your age; `to` null when it never recovers
    const shortSpans = [];
    let inflationIndex = 1;
    let ranOutAge = null;
    const events = [];

    // ---- home state
    const H = s.home;
    const home = {
      owned: false, value: 0, loan: 0, payment: 0, depositPool: 0,
      boughtAge: null, price: 0, deposit: 0, startLoan: 0, paidOffAge: null,
      stampDuty: 0, fees: 0, costsUnpaid: 0,
      interestPaid: 0, monthlyHomeGrowth: H ? Math.pow(1 + H.growth / 100, 1 / 12) : 1,
      priceTrack: H ? H.price : 0,
    };
    if (H && (H.buyAge === null || H.buyAge <= s.currentAge)) {
      home.owned = true;
      home.value = H.price;
      home.loan = H.loan;
      home.startLoan = H.loan;
      home.payment = homePayment(H, H.loan);
      home.boughtAge = null; // already owned
      if (H.loan <= 0) home.paidOffAge = s.currentAge;
    }

    const totals = { contributions: 0, bonuses: 0, growth: 0, withdrawals: 0, shortfall: 0, mortgagePaid: 0, cashOut: 0, capped: 0 };
    let yr = freshYear();
    used = freshUsed();
    const rows = [snapshot(0)];

    function freshYear() {
      return {
        contributions: 0, bonuses: 0, withdrawals: 0, shortfall: 0, otherIncome: 0, otherFull: 0, spending: 0,
        mortgagePaid: 0, cashOut: 0, pay: 0, pay1: 0, pay2: 0, capped: 0, bonusUsed: accounts.map(() => 0),
        contribByAcc: accounts.map(() => 0), bonusByAcc: accounts.map(() => 0),
      };
    }

    function snapshot(m) {
      const age = s.currentAge + m / 12;
      const balances = bal.slice();
      const total = balances.reduce((x, y) => x + y, 0);
      const accessible = balances.reduce((sum, b, i) => sum + (isAccessible(accounts[i], age + off[i]) ? b : 0), 0);
      const homeValue = home.owned ? home.value : 0;
      const mortgage = home.owned ? home.loan : 0;
      const equity = homeValue - mortgage;
      return {
        age, balances, paid: paid.slice(), total, accessible, inflationIndex,
        homeValue, mortgage, equity, netWorth: total + equity,
        retired: retireAge !== null && age >= retireAge,
        contributions: yr.contributions, bonuses: yr.bonuses, withdrawals: yr.withdrawals,
        otherIncome: yr.otherIncome, shortfall: yr.shortfall, mortgagePaid: yr.mortgagePaid,
        // retired years: all later income (State Pension…) in full, and what was needed (spending + mortgage)
        otherFull: yr.otherFull, spending: yr.spending,
        cashOut: yr.cashOut, pay: yr.pay, pay1: yr.pay1, pay2: yr.pay2, capped: yr.capped,
        contribs: yr.contribByAcc.slice(), bonusByAcc: yr.bonusByAcc.slice(),
        partnerAge: s.couple.enabled ? age + s.couple.ageGap : null,
      };
    }

    // Money put towards the home: deposit before purchase, lump-sum overpayment after.
    function toHome(amount, age) {
      if (!H) return amount; // no home configured — nowhere to put it
      if (!home.owned) { home.depositPool += amount; return 0; }
      const used = Math.min(amount, home.loan);
      home.loan -= used;
      if (home.loan <= 0.005 && home.paidOffAge === null) home.paidOffAge = age;
      return amount - used; // anything left over comes back
    }

    for (let m = 0; m < months; m++) {
      const age = s.currentAge + m / 12;
      const yearIdx = Math.floor(m / 12);
      const retired = retireAge !== null && age >= retireAge;

      // 1. growth
      for (let i = 0; i < accounts.length; i++) {
        const g = bal[i] * monthlyRate[i];
        bal[i] = Math.max(0, bal[i] + g);
        totals.growth += g;
      }
      if (home.owned) home.value *= home.monthlyHomeGrowth;

      // 2. cash-outs (once, at the chosen age)
      for (let i = 0; i < accounts.length; i++) {
        const a = accounts[i];
        if (cashedOut[i] || a.cashOutAge === null || age + off[i] < a.cashOutAge) continue;
        cashedOut[i] = true;
        const before = bal[i];
        const all = a.cashOutAmount === null && a.cashOutPct === null;
        const amount = a.cashOutAmount !== null ? Math.min(bal[i], a.cashOutAmount * inflationIndex)
          : a.cashOutPct !== null ? bal[i] * (a.cashOutPct / 100) : bal[i];
        takeOut(i, amount);
        if (all) { closed[i] = true; paid[i] = 0; }
        let net = amount;
        const forHome = a.cashOutToHome && H;
        if (!forHome && a.earlyPenalty > 0 && !isAccessible(a, age + off[i])) {
          const pen = amount * (a.earlyPenalty / 100);
          net -= pen;
          accountTotals[i].penalty += pen;
        }
        accountTotals[i].cashOut += amount;
        yr.cashOut += amount;
        totals.cashOut += amount;
        let leftover = 0;
        if (forHome) leftover = toHome(net, age);
        if (leftover > 0) bal[i] += leftover; // overpaid a mortgage that was nearly gone — keep it
        events.push({ age: Math.round(age * 12) / 12, type: "cashout", account: i, amount, net, before, left: bal[i], real: amount / inflationIndex, toHome: !!forHome, closed: all });
      }

      // 3. buy the home
      if (H && !home.owned && H.buyAge !== null && age >= H.buyAge) {
        const price = home.priceTrack;
        const funds = home.depositPool + H.extraDeposit * inflationIndex;
        if (H.costs) {
          home.stampDuty = Tax.stampDuty(price, H.firstTime);
          home.fees = H.otherCosts * inflationIndex;
        }
        const costs = home.stampDuty + home.fees;
        home.costsUnpaid = Math.max(0, costs - funds); // not enough saved to pay them
        const deposit = Math.max(0, funds - costs);
        home.owned = true;
        home.value = price;
        home.price = price;
        home.deposit = Math.min(deposit, price);
        home.loan = Math.max(0, price - deposit);
        home.startLoan = home.loan;
        home.payment = homePayment(H, home.loan);
        home.boughtAge = age;
        if (home.loan <= 0) home.paidOffAge = age;
        const spare = deposit - home.deposit;
        if (spare > 0 && accounts.length) bal[0] += spare; // more than the price: park the rest
        home.depositPool = 0;
        events.push({ age, type: "buy", price, deposit: home.deposit, loan: home.loan, payment: home.payment });
      }

      // pay while working (part-time / Barista income is handled with spending)
      if (!retired && s.income.pay > 0) {
        const p = (s.income.pay / 12) * payFactor(s.income, yearIdx);
        yr.pay += p; yr.pay1 += p;
      }
      if (!retired && s.couple.enabled && s.couple.income.pay > 0) {
        const p = (s.couple.income.pay / 12) * payFactor(s.couple.income, yearIdx);
        yr.pay += p; yr.pay2 += p;
      }

      // 4. contributions (+ bonus) while working
      if (!retired && !(stopContribAge !== null && age >= stopContribAge)) {
        for (let i = 0; i < accounts.length; i++) {
          const a = accounts[i];
          if (closed[i]) continue;
          if (a.stopAge !== null && age + off[i] >= a.stopAge) continue;
          // the stage in force: the first amount, or the latest stage that has started (by the owner's age)
          let base = a.monthly, from = 0;
          if (a.contribMode !== "salary") {
            for (const st of a.stages) if (age + off[i] >= st.age - 1e-9) { base = st.monthly; from = stageStart(i, st); }
          }
          if (base <= 0) continue;
          const followsPay = s.income.followPay || a.contribMode === "salary"; // % of salary grows with pay
          const since = Math.max(0, yearIdx - from);
          let c = base * (followsPay ? payFactor(incomeOf(i), yearIdx) / payFactor(incomeOf(i), Math.min(from, yearIdx))
            : Math.pow(1 + a.contribGrowth / 100, since));
          if (s.capAllowances && Tax.ISA_TYPES.has(a.type)) {
            const u = used[ownerKey(i)];
            let left = R.isaAllowance - u.isa;
            if (a.type === "lisa") left = Math.min(left, R.lisaAllowance - u.lisa);
            const cashRule = a.type === "cashisa" && s.startDate + yearIdx * YEAR_MS >= cashIsaFrom && age + off[i] < R.cashIsaOverAge;
            if (cashRule) left = Math.min(left, R.cashIsaAllowance - u.cash);
            const take = Math.max(0, Math.min(c, left));
            if (c - take > 0.005) { yr.capped += c - take; totals.capped += c - take; accountTotals[i].capped += c - take; }
            c = take;
            u.isa += c;
            if (a.type === "lisa") u.lisa += c;
            if (a.type === "cashisa") u.cash += c;
            if (c <= 0) continue;
          }
          let eligible = c;
          if (a.bonusCap !== null) {
            eligible = Math.max(0, Math.min(c, a.bonusCap - yr.bonusUsed[i]));
            yr.bonusUsed[i] += eligible;
          }
          const bonus = eligible * (a.bonus / 100);
          bal[i] += c + bonus;
          paid[i] += c + bonus;
          yr.contributions += c;
          yr.bonuses += bonus;
          yr.contribByAcc[i] += c;
          yr.bonusByAcc[i] += bonus;
          totals.contributions += c;
          totals.bonuses += bonus;
          accountTotals[i].contributions += c;
          accountTotals[i].bonuses += bonus;
        }
      }

      // 5. mortgage payment (from salary while working, from savings once retired)
      let mortgageDue = 0;
      if (home.owned && home.loan > 0) {
        const interest = home.loan * (H.rate / 100 / 12);
        const since = age - (home.boughtAge === null ? s.currentAge : home.boughtAge);
        const over = H.overpayYears === null || since < H.overpayYears - 1e-9 ? H.overpay : 0;
        const pay = Math.min(home.payment + over, home.loan + interest);
        home.loan = home.loan + interest - pay;
        home.interestPaid += interest;
        if (home.loan <= 0.005) { home.loan = 0; if (home.paidOffAge === null) home.paidOffAge = age + 1 / 12; }
        mortgageDue = pay;
        yr.mortgagePaid += pay;
        totals.mortgagePaid += pay;
      }

      // 6. drawdown in retirement (spending is in today's money, so inflate it)
      if (retired) {
        let need = (s.annualSpend / 12) * inflationIndex;
        yr.spending += need + mortgageDue;
        if (s.otherIncome > 0 && s.otherIncomeAge !== null && age >= s.otherIncomeAge) {
          const inc = (s.otherIncome / 12) * inflationIndex;
          yr.otherFull += inc;
          yr.otherIncome += Math.min(inc, need);
          need = Math.max(0, need - inc);
        }
        // the partner's own later income (State Pension etc.), from the partner's age
        if (s.couple.enabled && s.couple.otherIncome > 0 && s.couple.otherIncomeAge !== null && age + s.couple.ageGap >= s.couple.otherIncomeAge) {
          const inc = (s.couple.otherIncome / 12) * inflationIndex;
          yr.otherFull += inc;
          yr.otherIncome += Math.min(inc, need);
          need = Math.max(0, need - inc);
        }
        for (const x of s.extraIncome) {
          if ((x.from === null || age >= x.from) && (x.to === null || age < x.to)) {
            const inc = (x.amount / 12) * inflationIndex;
            yr.otherFull += inc;
            yr.otherIncome += Math.min(inc, need);
            need = Math.max(0, need - inc);
          }
        }
        need += mortgageDue;
        for (let i = 0; i < accounts.length && need > 0; i++) {
          const a = accounts[i];
          if (!a.includeInDrawdown || !isAccessible(a, age + off[i]) || bal[i] <= 0) continue;
          const take = Math.min(bal[i], need);
          takeOut(i, take);
          need -= take;
          yr.withdrawals += take;
          totals.withdrawals += take;
          accountTotals[i].withdrawals += take;
        }
        if (need > 0.005) {
          yr.shortfall += need;
          totals.shortfall += need;
          if (ranOutAge === null) ranOutAge = age;
          const last = shortSpans[shortSpans.length - 1];
          if (last && last.to === null) { /* still short */ } else shortSpans.push({ from: age, to: null });
        } else {
          const last = shortSpans[shortSpans.length - 1];
          if (last && last.to === null) last.to = age; // money covers spending again (e.g. a pension opened)
        }
      }

      if (H && !home.owned) home.priceTrack *= home.monthlyHomeGrowth;
      inflationIndex *= monthlyInflation;

      if ((m + 1) % 12 === 0) {
        rows.push(snapshot(m + 1));
        yr = freshYear();
        used = freshUsed();
      }
    }

    const homeSummary = H ? {
      owned: home.owned,
      alreadyOwned: home.boughtAge === null && home.owned,
      boughtAge: home.boughtAge,
      price: home.price,
      deposit: home.deposit,
      startLoan: home.startLoan,
      payment: home.payment,
      // a payment that doesn't cover the first month's interest never clears the loan
      paymentTooLow: home.startLoan > 0 && home.payment <= home.startLoan * (H.rate / 100 / 12) + 1e-9,
      paidOffAge: home.paidOffAge,
      interestPaid: home.interestPaid,
      pendingDeposit: home.owned ? 0 : home.depositPool,
      stampDuty: home.stampDuty, fees: home.fees, costsUnpaid: home.costsUnpaid,
    } : null;

    // runsOut: short at the end of the plan (it never recovers), as opposed to a gap before locked money opens
    const runsOut = shortSpans.length > 0 && shortSpans[shortSpans.length - 1].to === null;
    // "Forever": still shrinking (in today's money) over the last years means it would run out one day
    let depleting = false;
    if (s.endMode === "forever" && retireAge !== null && rows.length > FOREVER_CHECK_YEARS + 1 && opts.untilAge === undefined) {
      const end = rows[rows.length - 1], before = rows[rows.length - 1 - FOREVER_CHECK_YEARS];
      depleting = before.age >= retireAge && end.total / end.inflationIndex < (before.total / before.inflationIndex) * 0.99 - 1;
    }
    return { rows, ranOutAge, runsOut, shortSpans, depleting, lastsForever: s.endMode === "forever" && ranOutAge === null && !depleting, totals, accountTotals, home: homeSummary, events, settings: s, accounts };
  }

  function isAccessible(account, age) {
    return account.accessAge === null || age >= account.accessAge;
  }

  /** Classic FIRE number: annual spend ÷ safe withdrawal rate (today's money). */
  function fireNumber(rawSettings) {
    const s = normaliseSettings(rawSettings);
    return s.annualSpend / (s.swr / 100);
  }

  /** First age where investments (today's money, home excluded) ≥ FIRE number, never retiring. */
  function fireNumberAge(rawAccounts, rawSettings) {
    const target = fireNumber(rawSettings);
    const { rows } = simulate(rawAccounts, rawSettings, null);
    const hit = rows.find((r) => r.total / r.inflationIndex >= target);
    return hit ? hit.age : null;
  }

  /**
   * Earliest whole age you could stop working with the money never running
   * short before endAge — respecting locked accounts (pensions, LISA), cash-outs,
   * remaining mortgage payments and any other income such as a State Pension.
   */
  function earliestSustainableAge(rawAccounts, rawSettings, settingsForAge) {
    const s = normaliseSettings(rawSettings);
    for (let age = s.currentAge; age < s.endAge; age++) {
      const set = settingsForAge ? settingsForAge(age) : rawSettings;
      const sim = simulate(rawAccounts, set, age);
      if (sim.ranOutAge === null && !sim.depleting) return age;
    }
    return null;
  }

  /**
   * The plan with the home bought at `age` instead: accounts set to cash out for the deposit when
   * you buy (at the old buying age, in their owner's age) move with it.
   */
  function withBuyAge(rawAccounts, rawSettings, age) {
    const s = normaliseSettings(rawSettings);
    const old = optNum((rawSettings.home || {}).buyAge);
    const accounts = rawAccounts.map((a) => {
      const off = s.couple.enabled && a.owner === "p2" ? s.couple.ageGap : 0;
      return a.cashOutToHome === true && old !== null && optNum(a.cashOutAge) === old + off ? { ...a, cashOutAge: age + off } : a;
    });
    return { accounts, settings: { ...rawSettings, home: { ...rawSettings.home, buyAge: age } } };
  }

  /**
   * Earliest whole age you can afford the home: the deposit money (after buying costs) is at least
   * depositTarget % of the price then, and the mortgage is no more than lendMultiple × your yearly
   * salary before tax then (both salaries for a couple; skipped when no pay is entered).
   * Returns {age, deposit, price, loan, gross, multiple} or {age: null, short: "deposit" | "loan" | both}.
   */
  function affordableAge(rawAccounts, rawSettings, retireAge = null) {
    const s = normaliseSettings(rawSettings);
    const H = s.home;
    if (!H) return null;
    const sal = salaries(rawAccounts.map(normaliseAccount), s);
    const grossAt = (years) => sal.p1.gross * payFactor(s.income, years) + (sal.p2 ? sal.p2.gross * payFactor(s.couple.income, years) : 0);
    let last = null;
    for (let age = s.currentAge + 1; age < s.endAge; age++) {
      const t = withBuyAge(rawAccounts, rawSettings, age);
      const h = simulate(t.accounts, t.settings, retireAge, { untilAge: age }).home;
      if (!h || !h.owned) break;
      const gross = grossAt(age - s.currentAge);
      const depOk = h.costsUnpaid < 0.5 && h.deposit >= (H.depositTarget / 100) * h.price - 0.5;
      const loanOk = gross <= 0 || H.lendMultiple <= 0 || h.startLoan <= H.lendMultiple * gross + 0.5;
      last = { depOk, loanOk };
      if (depOk && loanOk) {
        return { age, deposit: h.deposit, price: h.price, loan: h.startLoan, gross, multiple: gross > 0 ? h.startLoan / gross : null };
      }
    }
    return { age: null, short: !last ? null : !last.depOk && !last.loanOk ? "both" : !last.depOk ? "deposit" : "loan" };
  }

  // ---------------------------------------------------------------------------
  // FIRE types. All amounts are today's money.
  // ---------------------------------------------------------------------------
  const FIRE_DEFAULTS = { leanSpend: "", chubbySpend: "", fatSpend: "", baristaIncome: 12000, baristaUntil: 67, coastAge: 60 };
  const FIRE_TYPES = [
    { key: "none", name: "No FIRE", blurb: "Normal retirement: work until State Pension age, then see what your savings give you." },
    { key: "lean", name: "Lean FIRE", blurb: "A bare-bones budget: essentials only." },
    { key: "fire", name: "FIRE", blurb: "Your normal spending, from savings alone." },
    { key: "chubby", name: "Chubby FIRE", blurb: "Comfortable: room for treats and travel." },
    { key: "fat", name: "Fat FIRE", blurb: "Lavish: spend freely without worrying." },
    { key: "barista", name: "Barista FIRE", blurb: "Part-time work covers some spending until a set age, so you need less saved." },
    { key: "coast", name: "Coast FIRE", blurb: "Stop saving: growth alone reaches your FIRE number by your coast age. Work just covers today's bills." },
  ];

  /** State Pension age: when your later income starts, or 67. In your age. */
  function spaAge(rawSettings, s) {
    const a = s.otherIncome > 0 && s.otherIncomeAge !== null ? s.otherIncomeAge : 67;
    return Math.min(Math.max(a, s.currentAge + 1), s.endAge);
  }

  function fireConfig(rawSettings) {
    const f = { ...FIRE_DEFAULTS, ...(rawSettings.fire || {}) };
    const spend = Math.max(0, num(rawSettings.annualSpend, 25000));
    const pick = (v, mult) => (optNum(v) !== null ? Math.max(0, optNum(v)) : Math.round(spend * mult));
    return {
      lean: pick(f.leanSpend, 0.7), fire: spend, chubby: pick(f.chubbySpend, 1.5), fat: pick(f.fatSpend, 2),
      baristaIncome: Math.max(0, num(f.baristaIncome, 12000)),
      baristaUntil: optNum(f.baristaUntil),
      coastAge: optNum(f.coastAge),
    };
  }

  /** Blended real growth of what you hold today (falls back to what you pay into). */
  function blendedRealGrowth(rawAccounts, rawSettings) {
    const s = normaliseSettings(rawSettings);
    const accs = resolveAccounts(rawAccounts.map(normaliseAccount), s).filter((a) => a.includeInDrawdown);
    let w = accs.reduce((t, a) => t + a.balance, 0);
    let g = w > 0 ? accs.reduce((t, a) => t + a.balance * (a.growth - a.fee), 0) / w : null;
    if (g === null) {
      w = accs.reduce((t, a) => t + a.monthly, 0);
      g = w > 0 ? accs.reduce((t, a) => t + a.monthly * (a.growth - a.fee), 0) / w : 5;
    }
    return (1 + g / 100) / (1 + s.inflation / 100) - 1;
  }

  /**
   * Every FIRE type for a plan.
   * number: what you need (today's money). progress: invested today ÷ number (Coast: ÷ today's coast number).
   * reachedAge: when you'd hit it if you keep working and saving.
   * stopAge: earliest you could stop work (Barista: go part-time; Coast: stop saving).
   */
  function fireTypes(rawAccounts, rawSettings, opts = {}) {
    // opts.stopAges === false skips the slow part (trying every stop age); handy while typing
    const withStops = opts.stopAges !== false;
    const s = normaliseSettings(rawSettings);
    const cfg = fireConfig(rawSettings);
    const base = simulate(rawAccounts, rawSettings, null);
    const rows = base.rows;
    const investedNow = rows[0].total;
    const swr = s.swr / 100;
    const hitAge = (target) => {
      const r = rows.find((x) => x.total / x.inflationIndex >= target - 1e-6);
      return r ? r.age : null;
    };
    const out = [];
    for (const t of FIRE_TYPES) {
      const o = { ...t, number: 0, progress: 0, reachedAge: null, stopAge: null, spend: null };
      if (t.key === "lean" || t.key === "fire" || t.key === "chubby" || t.key === "fat") {
        o.spend = cfg[t.key];
        const set = { ...rawSettings, annualSpend: o.spend };
        o.number = o.spend / swr;
        o.reachedAge = hitAge(o.number);
        o.stopAge = withStops ? earliestSustainableAge(rawAccounts, set) : undefined;
      } else if (t.key === "barista") {
        o.spend = s.annualSpend;
        o.income = cfg.baristaIncome;
        o.until = cfg.baristaUntil;
        o.number = Math.max(0, s.annualSpend - cfg.baristaIncome) / swr;
        o.reachedAge = hitAge(o.number);
        const extra = Array.isArray(rawSettings.extraIncome) ? rawSettings.extraIncome : [];
        o.stopAge = withStops ? earliestSustainableAge(rawAccounts, rawSettings, (age) => ({
          ...rawSettings, extraIncome: [...extra, { amount: cfg.baristaIncome, from: age, to: cfg.baristaUntil }],
        })) : undefined;
      } else if (t.key === "none") {
        // work until State Pension age, then: what's the pot, and what income does it give?
        const R = spaAge(rawSettings, s);
        o.retireAge = R;
        const r = rows.find((x) => x.age >= R - 1e-6) || rows[rows.length - 1];
        o.pot = r.total / r.inflationIndex;
        o.potAccessible = r.accessible / r.inflationIndex;
        o.stateIncome = s.otherIncome + (s.couple.enabled ? s.couple.otherIncome : 0);
        o.safeIncome = o.pot * swr + o.stateIncome;
        o.spend = s.annualSpend;
        o.number = o.pot;
        o.reachedAge = R;
        o.stopAge = R;
        o.lastsTo = withStops ? simulate(rawAccounts, rawSettings, R).ranOutAge : undefined;
        o.progress = s.annualSpend > 0 ? o.safeIncome / s.annualSpend : 1;
        out.push(o);
        continue;
      } else if (t.key === "coast") {
        const full = s.annualSpend / swr;
        const C = cfg.coastAge !== null ? Math.min(Math.max(cfg.coastAge, s.currentAge + 1), s.endAge) : Math.min(60, s.endAge);
        const real = blendedRealGrowth(rawAccounts, rawSettings);
        o.coastAge = C;
        o.fullNumber = full;
        o.realGrowth = real;
        o.number = full / Math.pow(1 + real, C - s.currentAge);
        // needed at each age (today's money) for the chart: discounted until the coast age
        o.curve = rows.map((r) => (r.age >= C ? full : full / Math.pow(1 + real, C - r.age)));
        for (let a = s.currentAge; withStops && a < C; a++) {
          const sim = simulate(rawAccounts, rawSettings, null, { stopContribAge: a });
          const r = sim.rows.find((x) => x.age >= C - 1e-6) || sim.rows[sim.rows.length - 1];
          if (r.total / r.inflationIndex >= full - 1e-6) { o.reachedAge = a; break; }
        }
        if (!withStops) o.reachedAge = undefined;
        o.stopAge = o.reachedAge;
      }
      o.progress = o.number > 0 ? investedNow / o.number : 1;
      // Coast FIRE is worth pointing out when the nest egg is already there (or nearly)
      if (t.key === "coast") o.fit = o.progress >= 1 ? "now" : o.progress >= 0.8 ? "close" : null;
      out.push(o);
    }
    return out;
  }

  const api = {
    PRESETS, simulate, normaliseStages, MAX_STAGES, FOREVER_AGE, fireNumber, fireNumberAge, earliestSustainableAge, mortgagePayment, affordableAge, withBuyAge,
    fireTypes, FIRE_TYPES, FIRE_DEFAULTS, blendedRealGrowth, PAY_SCALES, payFactor, normaliseIncome,
    spaAge: (raw) => spaAge(raw, normaliseSettings(raw)),
    normaliseAccount, normaliseSettings, Tax,
    salaries: (rawAccounts, rawSettings) => salaries(rawAccounts.map(normaliseAccount), normaliseSettings(rawSettings)),
    resolveAccounts: (rawAccounts, rawSettings) => resolveAccounts(rawAccounts.map(normaliseAccount), normaliseSettings(rawSettings)),
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.WealthEngine = api;
})(typeof window !== "undefined" ? window : globalThis);
