/*
 * WealthProjection tax helpers: rough UK income tax, National Insurance, pension tax relief and the
 * ISA / pension allowances. Pure functions, no DOM, so they can be tested in Node.
 *
 * ROUGH ESTIMATES ONLY. 2026/27 rates for England, Wales and Northern Ireland (Scotland's income
 * tax bands differ). Ignores student loans, the High Income Child Benefit Charge, tax codes,
 * benefits in kind, and the tapered pension annual allowance for very high earners.
 */
(function (root) {
  "use strict";

  const RULES = {
    taxYear: "2026/27",
    personalAllowance: 12570,
    taperFrom: 100000, // allowance falls by £1 for every £2 of income above this
    basicBand: 37700, // taxable income taxed at 20% (so higher rate starts at £50,270)
    additionalFrom: 125140, // taxable income above this is taxed at 45%
    rates: { basic: 0.2, higher: 0.4, additional: 0.45 },
    niPrimary: 12570, niUpper: 50270, niMain: 0.08, niUpperRate: 0.02,
    qualifyingLower: 6240, qualifyingUpper: 50270, // auto-enrolment "qualifying earnings"
    isaAllowance: 20000,
    lisaAllowance: 4000,
    cashIsaAllowance: 12000, cashIsaFrom: "2027-04-06", cashIsaOverAge: 65, // under-65s from April 2027
    pensionAnnualAllowance: 60000,
    sacrificeNiCap: 2000, sacrificeNiCapFrom: "2029-04-06", // only the first £2,000 a year NI-free from April 2029
    // Stamp Duty Land Tax (England and Northern Ireland) on a main home, from 1 April 2025: [band top, rate]
    stampDuty: [[125000, 0], [250000, 0.02], [925000, 0.05], [1500000, 0.1], [Infinity, 0.12]],
    stampDutyFirstTime: [[300000, 0], [500000, 0.05]], // relief only when the price is £500,000 or less
  };
  const ISA_TYPES = new Set(["isa", "lisa", "cashisa"]);

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  /** Personal allowance after the taper. `ani` is adjusted net income. */
  function personalAllowance(ani) {
    return Math.max(0, RULES.personalAllowance - Math.max(0, ani - RULES.taperFrom) / 2);
  }

  /**
   * Income tax on a year's pay.
   * opts.bandExtension: grossed-up relief-at-source pension contributions (widen the basic band and lower ANI).
   */
  function incomeTax(gross, opts = {}) {
    const ext = Math.max(0, opts.bandExtension || 0);
    const pa = personalAllowance(gross - ext);
    const taxable = Math.max(0, gross - pa);
    const basicTop = RULES.basicBand + ext;
    const higherTop = RULES.additionalFrom + ext;
    const basic = clamp(taxable, 0, basicTop);
    const higher = clamp(taxable - basicTop, 0, higherTop - basicTop);
    const additional = Math.max(0, taxable - higherTop);
    return basic * RULES.rates.basic + higher * RULES.rates.higher + additional * RULES.rates.additional;
  }

  /** Employee Class 1 National Insurance on a year's pay (worked out yearly, not per pay period). */
  function nationalInsurance(gross) {
    const main = clamp(gross, RULES.niPrimary, RULES.niUpper) - RULES.niPrimary;
    const upper = Math.max(0, gross - RULES.niUpper);
    return main * RULES.niMain + upper * RULES.niUpperRate;
  }

  /** Marginal rates on the next pound of pay: {tax, ni}. */
  function marginalRates(gross) {
    const d = 100;
    return {
      tax: (incomeTax(gross + d) - incomeTax(gross)) / d,
      ni: (nationalInsurance(gross + d) - nationalInsurance(gross)) / d,
    };
  }

  /** Simple take-home with no pension: gross − tax − NI. */
  function takeHome(gross) {
    return gross - incomeTax(gross) - nationalInsurance(gross);
  }

  /**
   * A workplace pension set as a % of salary.
   * plan: {youPct, employerPct, method: "ras" | "net" | "sacrifice", basis: "qualifying" | "full"}
   * Returns yearly figures:
   *   employee      the employee contribution (gross, as the scheme counts it)
   *   employer      the employer's contribution
   *   intoPot       everything that lands in the pension
   *   cost          what it takes out of take-home pay
   *   relief        tax relief (and NI saved, for salary sacrifice): employee − cost
   *   claimable     extra relief a higher-rate taxpayer can claim via Self Assessment (relief at source)
   *   takeHome      take-home after tax, NI and the pension
   *   sacrificeSaving  extra a year you'd keep by paying the same through salary sacrifice (0 if already)
   */
  function pensionPlan(gross, plan) {
    const g = Math.max(0, +gross || 0);
    const you = Math.max(0, +plan.youPct || 0) / 100;
    const er = Math.max(0, +plan.employerPct || 0) / 100;
    const method = ["ras", "net", "sacrifice"].includes(plan.method) ? plan.method : "ras";
    const base = plan.basis === "full" ? g : clamp(g, RULES.qualifyingLower, RULES.qualifyingUpper) - RULES.qualifyingLower;
    const employee = base * you;
    const employer = base * er;
    const plain = takeHome(g);

    const withMethod = (m) => {
      if (m === "sacrifice") { const s = Math.max(0, g - employee); return s - incomeTax(s) - nationalInsurance(s); }
      if (m === "net") return g - employee - incomeTax(g - employee) - nationalInsurance(g);
      return g - incomeTax(g) - nationalInsurance(g) - employee * (1 - RULES.rates.basic); // relief at source
    };
    const th = withMethod(method);
    const cost = plain - th;
    // widening the basic band by the gross contribution gives back exactly the relief above basic rate
    const claimable = method === "ras" ? Math.max(0, incomeTax(g) - incomeTax(g, { bandExtension: employee })) : 0;
    const sacrificeSaving = method === "sacrifice" || employee <= 0 ? 0 : Math.max(0, withMethod("sacrifice") - th - claimable);
    // NI saved by sacrifice once the £2,000 cap applies (from April 2029)
    const niSaved = method === "sacrifice" ? 0 : nationalInsurance(g) - nationalInsurance(Math.max(0, g - employee));
    const niSavedCapped = method === "sacrifice" ? 0 : nationalInsurance(g) - nationalInsurance(Math.max(0, g - Math.min(employee, RULES.sacrificeNiCap)));
    return {
      method, base, employee, employer, intoPot: employee + employer, cost, relief: employee - cost,
      claimable, takeHome: th, sacrificeSaving, sacrificeSavingAfterCap: Math.max(0, sacrificeSaving - (niSaved - niSavedCapped)),
    };
  }

  /**
   * Estimate gross salary from take-home pay (as on a payslip, after any workplace pension set as
   * a % of salary). `plans` are that person's % pension plans. Bisection: take-home rises with gross.
   */
  function grossFromTakeHome(net, plans = []) {
    const target = Math.max(0, +net || 0);
    if (!target) return 0;
    const th = (g) => plans.reduce((t, p) => t - pensionPlan(g, p).cost, takeHome(g));
    let lo = target, hi = target * 3 + 20000;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (th(mid) < target) lo = mid; else hi = mid;
    }
    return Math.round((lo + hi) / 2);
  }

  /**
   * Stamp Duty on buying a main home (England and NI; Scotland and Wales have their own taxes).
   * Assumes no other property is owned, so no surcharge. Bands are fixed in pounds.
   */
  function stampDuty(price, firstTime = false) {
    const p = Math.max(0, +price || 0);
    const ftb = RULES.stampDutyFirstTime;
    const bands = firstTime && p <= ftb[ftb.length - 1][0] ? ftb : RULES.stampDuty;
    let tax = 0, from = 0;
    for (const [top, rate] of bands) {
      if (p > from) tax += (Math.min(p, top) - from) * rate;
      from = top;
    }
    return tax;
  }

  /** The tax band someone's in, for messages. */
  function band(gross) {
    const m = marginalRates(gross).tax;
    if (m >= 0.55) return "allowance-taper"; // 60% zone between £100k and £125,140
    if (m >= 0.45) return "additional";
    if (m >= 0.4) return "higher";
    if (m >= 0.2) return "basic";
    return "none";
  }

  /**
   * ISA and pension allowance problems in a projection.
   * accounts: normalised accounts (with type and owner); rows: simulate() rows (with contribs);
   * people: {p1: {age}, p2: {age} | null}; today: Date for the start of the plan.
   * Returns [{kind, owner, limit, amount, age, accounts: [index…]}], first year each problem appears.
   * kinds: "isa" (£20k total), "lisa" (£4k), "cashisa" (£12k cash, under 65 from April 2027), "pension" (£60k),
   *        "lisaOpen" (can't open a LISA at 40 or over).
   */
  function allowanceIssues(accounts, rows, people, today = new Date()) {
    const issues = [];
    const seen = new Set();
    const add = (kind, owner, limit, amount, age, idx) => {
      const k = kind + owner;
      if (seen.has(k)) return;
      seen.add(k);
      issues.push({ kind, owner, limit, amount, age, accounts: idx });
    };
    const ownerOf = (a) => (a.owner === "p2" && people.p2 ? "p2" : "p1");
    const owners = people.p2 ? ["p1", "p2"] : ["p1"];
    const cashIsaFrom = new Date(RULES.cashIsaFrom).getTime();
    const yearMs = 365.25 * 24 * 3600 * 1000;

    for (let r = 1; r < rows.length; r++) {
      const row = rows[r];
      const contribs = row.contribs || [];
      const yearStart = today.getTime() + (r - 1) * yearMs;
      for (const o of owners) {
        const ageOf = (people[o] ? people[o].age : 0) + (r - 1);
        const idxOf = (pred) => accounts.map((a, i) => (ownerOf(a) === o && pred(a) && (contribs[i] || 0) > 0.5 ? i : -1)).filter((i) => i >= 0);
        const sum = (idx) => idx.reduce((t, i) => t + (contribs[i] || 0), 0);
        const isa = idxOf((a) => ISA_TYPES.has(a.type));
        if (sum(isa) > RULES.isaAllowance + 1) add("isa", o, RULES.isaAllowance, sum(isa), ageOf, isa);
        const lisa = idxOf((a) => a.type === "lisa");
        if (sum(lisa) > RULES.lisaAllowance + 1) add("lisa", o, RULES.lisaAllowance, sum(lisa), ageOf, lisa);
        const cash = idxOf((a) => a.type === "cashisa");
        if (yearStart >= cashIsaFrom && ageOf < RULES.cashIsaOverAge && sum(cash) > RULES.cashIsaAllowance + 1) {
          add("cashisa", o, RULES.cashIsaAllowance, sum(cash), ageOf, cash);
        }
        const pen = idxOf((a) => a.type === "pension" || a.type === "sipp");
        const penIn = pen.reduce((t, i) => t + (contribs[i] || 0) + ((row.bonusByAcc || [])[i] || 0), 0);
        if (penIn > RULES.pensionAnnualAllowance + 1) add("pension", o, RULES.pensionAnnualAllowance, penIn, ageOf, pen);
      }
    }
    // A LISA can only be opened before 40: flag a new (empty) one for someone 40 or over.
    accounts.forEach((a, i) => {
      const o = ownerOf(a);
      if (a.type === "lisa" && a.balance <= 0 && a.monthly > 0 && people[o] && people[o].age >= 40) add("lisaOpen", o, 40, 0, people[o].age, [i]);
    });
    return issues;
  }

  const api = { RULES, ISA_TYPES, incomeTax, nationalInsurance, marginalRates, takeHome, pensionPlan, grossFromTakeHome, band, allowanceIssues, stampDuty };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.WealthTax = api;
})(typeof window !== "undefined" ? window : globalThis);
