// Run with: node --test
const test = require("node:test");
const assert = require("node:assert/strict");
const E = require("../js/engine.js");

const base = { currentAge: 30, endAge: 40, inflation: 0, annualSpend: 12000, swr: 4 };
const close = (a, b, tol = 0.01) =>
  assert.ok(Math.abs(a - b) <= tol, `expected ${a} ≈ ${b} (±${tol})`);

test("lump sum compounds at the annual rate", () => {
  const { rows } = E.simulate([{ balance: 1000, growth: 10 }], base, null);
  close(rows[1].total, 1100);
  close(rows[10].total, 1000 * Math.pow(1.1, 10));
});

test("fees reduce the growth rate", () => {
  const { rows } = E.simulate([{ balance: 1000, growth: 7, fee: 1 }], base, null);
  close(rows[1].total, 1060);
});

test("monthly contributions with zero growth just add up", () => {
  const { rows, totals } = E.simulate([{ monthly: 100, growth: 0 }], base, null);
  close(rows[1].total, 1200);
  close(totals.contributions, 12000);
});

test("contributions rise each year by contribGrowth", () => {
  const { rows } = E.simulate([{ monthly: 100, growth: 0, contribGrowth: 10 }], base, null);
  close(rows[2].total - rows[1].total, 1320);
});

test("LISA-style bonus is capped per year", () => {
  // £500/month = £6,000/yr, but bonus only on the first £4,000 → £1,000 bonus
  const { rows } = E.simulate(
    [{ monthly: 500, growth: 0, bonus: 25, bonusCap: 4000 }], base, null);
  close(rows[1].total, 7000);
  close(rows[1].bonuses, 1000);
});

test("contributions stop at stopAge", () => {
  const { rows } = E.simulate([{ monthly: 100, growth: 0, stopAge: 32 }], base, null);
  close(rows[5].total, 2400);
});

test("drawdown skips locked accounts and reports a shortfall", () => {
  const accounts = [
    { name: "ISA", balance: 12000, growth: 0 },
    { name: "Pension", balance: 1e6, growth: 0, accessAge: 35 },
  ];
  const r = E.simulate(accounts, base, 30);
  // ISA covers age 30-31, nothing accessible 31-35, pension from 35
  close(r.ranOutAge, 31, 0.1);
  close(r.rows[10].balances[1], 1e6 - 12000 * 5);
});

test("other income reduces what's withdrawn", () => {
  const r = E.simulate([{ balance: 100000, growth: 0 }],
    { ...base, otherIncome: 6000, otherIncomeAge: 30 }, 30);
  close(r.rows[1].total, 94000);
  assert.equal(r.ranOutAge, null);
});

test("spending is inflated in nominal terms", () => {
  const r = E.simulate([{ balance: 100000, growth: 0 }], { ...base, inflation: 10 }, 30);
  assert.ok(r.rows[2].withdrawals > r.rows[1].withdrawals);
});

test("FIRE number and the age it is reached", () => {
  assert.equal(E.fireNumber(base), 300000);
  const age = E.fireNumberAge([{ balance: 300000, growth: 0 }], base);
  assert.equal(age, 30);
  assert.equal(E.fireNumberAge([{ balance: 1000, growth: 0 }], base), null);
});

test("earliest sustainable age accounts for locked money", () => {
  const s = { ...base, endAge: 60 };
  // £60k accessible + big pension at 50: need to bridge 30k? 12k/yr × (50 - R)
  const accounts = [
    { balance: 60000, growth: 0 },
    { balance: 1e6, growth: 0, accessAge: 50 },
  ];
  // retire at R: ISA lasts 5 years → R ≥ 45
  assert.equal(E.earliestSustainableAge(accounts, s), 45);
});
