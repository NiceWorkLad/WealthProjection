/*
 * WealthProjection engine — pure functions, no DOM.
 *
 * Each account compounds on its own: growth rate, fees, monthly contributions,
 * yearly contribution increases, a bonus/match on contributions (optionally
 * capped per year), an age when contributions stop and an age when the money
 * becomes accessible. After retirement, spending is withdrawn from accessible
 * accounts in list order.
 *
 * Works as a classic <script> (attaches window.WealthEngine) and in Node
 * (module.exports) so it can be tested without a browser.
 */
(function (root) {
  "use strict";

  // Starting values per account type. Rates are nominal annual %.
  // These are sensible defaults, not advice — every field is editable.
  const PRESETS = {
    isa: {
      label: "Stocks & Shares ISA",
      growth: 7, fee: 0.15, bonus: 0, bonusCap: null, stopAge: null, accessAge: null,
    },
    lisa: {
      label: "Lifetime ISA",
      growth: 7, fee: 0.15, bonus: 25, bonusCap: 4000, stopAge: 50, accessAge: 60,
    },
    pension: {
      label: "Workplace pension",
      growth: 6, fee: 0.5, bonus: 0, bonusCap: null, stopAge: null, accessAge: 57,
    },
    sipp: {
      label: "SIPP",
      growth: 7, fee: 0.25, bonus: 25, bonusCap: null, stopAge: 75, accessAge: 57,
    },
    gia: {
      label: "General investment account",
      growth: 7, fee: 0.15, bonus: 0, bonusCap: null, stopAge: null, accessAge: null,
    },
    cash: {
      label: "Cash savings",
      growth: 3.5, fee: 0, bonus: 0, bonusCap: null, stopAge: null, accessAge: null,
    },
    crypto: {
      label: "Crypto",
      growth: 8, fee: 0, bonus: 0, bonusCap: null, stopAge: null, accessAge: null,
    },
    property: {
      label: "Property equity",
      growth: 3, fee: 0, bonus: 0, bonusCap: null, stopAge: null, accessAge: null,
      includeInDrawdown: false, // you live in it — counts toward net worth, not spending
    },
    custom: {
      label: "Custom",
      growth: 5, fee: 0, bonus: 0, bonusCap: null, stopAge: null, accessAge: null,
    },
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

  /** Normalise a raw account (from the UI or an imported file). */
  function normaliseAccount(a) {
    return {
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
    };
  }

  function normaliseSettings(s) {
    const currentAge = Math.round(num(s.currentAge, 30));
    return {
      currentAge,
      endAge: Math.max(currentAge + 1, Math.round(num(s.endAge, 95))),
      inflation: num(s.inflation, 2.5),
      annualSpend: Math.max(0, num(s.annualSpend, 25000)),
      swr: Math.max(0.1, num(s.swr, 4)),
      otherIncome: Math.max(0, num(s.otherIncome, 0)),
      otherIncomeAge: optNum(s.otherIncomeAge),
    };
  }

  /**
   * Run one projection.
   * @param {object[]} rawAccounts
   * @param {object} rawSettings
   * @param {number|null} retireAge  age contributions stop and drawdown starts; null = never
   * @returns {{rows: object[], ranOutAge: number|null, totals: object}}
   *   rows: one per year boundary, from today (index 0) to endAge. Money is nominal;
   *   divide by row.inflationIndex for today's money.
   */
  function simulate(rawAccounts, rawSettings, retireAge) {
    const accounts = rawAccounts.map(normaliseAccount);
    const s = normaliseSettings(rawSettings);
    const months = (s.endAge - s.currentAge) * 12;

    const monthlyRate = accounts.map((a) => {
      const net = (a.growth - a.fee) / 100;
      return Math.pow(1 + net, 1 / 12) - 1; // can be negative; floor at -100%
    });
    const monthlyInflation = Math.pow(1 + s.inflation / 100, 1 / 12);

    const bal = accounts.map((a) => a.balance);
    let inflationIndex = 1;
    let ranOutAge = null;

    const totals = { contributions: 0, bonuses: 0, growth: 0, withdrawals: 0, shortfall: 0 };
    let yr = freshYear();
    const rows = [snapshot(0)];

    function freshYear() {
      return {
        contributions: 0, bonuses: 0, withdrawals: 0, shortfall: 0, otherIncome: 0,
        bonusUsed: accounts.map(() => 0),
      };
    }

    function snapshot(m) {
      const age = s.currentAge + m / 12;
      const balances = bal.slice();
      const total = balances.reduce((x, y) => x + y, 0);
      const accessible = balances.reduce(
        (sum, b, i) => sum + (isAccessible(accounts[i], age) ? b : 0), 0);
      return {
        age,
        balances,
        total,
        accessible,
        inflationIndex,
        retired: retireAge !== null && age >= retireAge,
        contributions: yr.contributions,
        bonuses: yr.bonuses,
        withdrawals: yr.withdrawals,
        otherIncome: yr.otherIncome,
        shortfall: yr.shortfall,
      };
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

      // 2. contributions (+ bonus) while working
      if (!retired) {
        for (let i = 0; i < accounts.length; i++) {
          const a = accounts[i];
          if (a.monthly <= 0) continue;
          if (a.stopAge !== null && age >= a.stopAge) continue;
          const c = a.monthly * Math.pow(1 + a.contribGrowth / 100, yearIdx);
          let eligible = c;
          if (a.bonusCap !== null) {
            eligible = Math.max(0, Math.min(c, a.bonusCap - yr.bonusUsed[i]));
            yr.bonusUsed[i] += eligible;
          }
          const bonus = eligible * (a.bonus / 100);
          bal[i] += c + bonus;
          yr.contributions += c;
          yr.bonuses += bonus;
          totals.contributions += c;
          totals.bonuses += bonus;
        }
      }

      // 3. drawdown in retirement (spending is in today's money, so inflate it)
      if (retired) {
        let need = (s.annualSpend / 12) * inflationIndex;
        if (s.otherIncome > 0 && s.otherIncomeAge !== null && age >= s.otherIncomeAge) {
          const inc = (s.otherIncome / 12) * inflationIndex;
          yr.otherIncome += Math.min(inc, need);
          need = Math.max(0, need - inc);
        }
        for (let i = 0; i < accounts.length && need > 0; i++) {
          const a = accounts[i];
          if (!a.includeInDrawdown || !isAccessible(a, age) || bal[i] <= 0) continue;
          const take = Math.min(bal[i], need);
          bal[i] -= take;
          need -= take;
          yr.withdrawals += take;
          totals.withdrawals += take;
        }
        if (need > 0.005) {
          yr.shortfall += need;
          totals.shortfall += need;
          if (ranOutAge === null) ranOutAge = age;
        }
      }

      inflationIndex *= monthlyInflation;

      if ((m + 1) % 12 === 0) {
        rows.push(snapshot(m + 1));
        yr = freshYear();
      }
    }

    return { rows, ranOutAge, totals, settings: s, accounts };
  }

  function isAccessible(account, age) {
    return account.accessAge === null || age >= account.accessAge;
  }

  /** Classic FIRE number: annual spend ÷ safe withdrawal rate (today's money). */
  function fireNumber(rawSettings) {
    const s = normaliseSettings(rawSettings);
    return s.annualSpend / (s.swr / 100);
  }

  /** First age where total wealth (today's money) ≥ FIRE number, never retiring. */
  function fireNumberAge(rawAccounts, rawSettings) {
    const target = fireNumber(rawSettings);
    const { rows } = simulate(rawAccounts, rawSettings, null);
    const hit = rows.find((r) => r.total / r.inflationIndex >= target);
    return hit ? hit.age : null;
  }

  /**
   * Earliest whole age you could stop working with the money never running
   * short before endAge — respecting locked accounts (pensions, LISA) and
   * any other income such as a State Pension.
   */
  function earliestSustainableAge(rawAccounts, rawSettings) {
    const s = normaliseSettings(rawSettings);
    for (let age = s.currentAge; age < s.endAge; age++) {
      if (simulate(rawAccounts, rawSettings, age).ranOutAge === null) return age;
    }
    return null;
  }

  const api = {
    PRESETS, simulate, fireNumber, fireNumberAge, earliestSustainableAge,
    normaliseAccount, normaliseSettings,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.WealthEngine = api;
})(typeof window !== "undefined" ? window : globalThis);
