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

// ---- cash-outs, home and mortgage ----

test("mortgage payment matches the standard formula", () => {
  // £200k over 25 years at 5% ≈ £1,169.18/month
  close(E.mortgagePayment(200000, 5, 25), 1169.18, 0.01);
  close(E.mortgagePayment(12000, 0, 1), 1000);
});

test("cashing out everything closes the account", () => {
  const r = E.simulate([{ balance: 1000, monthly: 100, growth: 0, cashOutAge: 32 }], base, null);
  close(r.rows[2].total, 3400); // row for age 32 is the moment you turn 32, before cashing out
  assert.equal(r.rows[3].total, 0); // all gone…
  assert.equal(r.rows[5].total, 0); // …and no more contributions
  close(r.accountTotals[0].cashOut, 3400);
});

test("cashing out a set amount leaves the rest and keeps contributions going", () => {
  const r = E.simulate([{ balance: 5000, monthly: 100, growth: 0, cashOutAge: 31, cashOutAmount: 2000 }], base, null);
  close(r.rows[2].total, 5000 + 2400 - 2000);
});

test("LISA early penalty applies unless it's for a home", () => {
  const lisa = { balance: 10000, growth: 0, accessAge: 60, earlyPenalty: 25, cashOutAge: 31 };
  const spent = E.simulate([lisa], base, null);
  close(spent.accountTotals[0].penalty, 2500);
  const home = { enabled: true, buyAge: 31, price: 100000, growth: 0, rate: 0, termYears: 10 };
  const forHome = E.simulate([{ ...lisa, cashOutToHome: true }], { ...base, home }, null);
  close(forHome.accountTotals[0].penalty, 0);
  close(forHome.home.deposit, 10000);
  close(forHome.home.startLoan, 90000);
});

test("buying a home: deposit from accounts + extra cash, mortgage paid off on schedule", () => {
  const home = { enabled: true, buyAge: 31, price: 200000, growth: 0, extraDeposit: 10000, rate: 0, termYears: 5 };
  const r = E.simulate([{ balance: 30000, growth: 0, cashOutAge: 31, cashOutToHome: true }], { ...base, home }, null);
  close(r.home.deposit, 40000);
  close(r.home.payment, 160000 / 60);
  assert.equal(r.rows[1].mortgage, 0); // row 1 = turning 31, just before buying
  close(r.rows[2].mortgage, 160000 - 12 * (160000 / 60));
  close(r.rows[3].mortgage, 160000 - 24 * (160000 / 60));
  close(r.home.paidOffAge, 36, 0.01);
  assert.equal(r.rows[10].mortgage, 0);
  close(r.rows[10].equity, 200000);
  close(r.rows[10].netWorth, 200000);
});

test("overpayments shorten the mortgage", () => {
  const home = { enabled: true, price: 300000, loan: 100000, growth: 0, rate: 4, termYears: 25 };
  const plain = E.simulate([], { ...base, endAge: 60, home }, null);
  const over = E.simulate([], { ...base, endAge: 60, home: { ...home, overpay: 500 } }, null);
  assert.ok(over.home.paidOffAge < plain.home.paidOffAge - 5);
  assert.ok(over.home.interestPaid < plain.home.interestPaid);
});

test("mortgage payments come out of savings once retired", () => {
  const home = { enabled: true, price: 100000, loan: 12000, growth: 0, rate: 0, termYears: 1 };
  const r = E.simulate([{ balance: 100000, growth: 0 }], { ...base, annualSpend: 0, home }, 30);
  close(r.rows[1].total, 88000);
  close(r.rows[2].total, 88000);
});

test("home price grows until purchase", () => {
  const home = { enabled: true, buyAge: 32, price: 100000, growth: 10, rate: 0, termYears: 10 };
  const r = E.simulate([], { ...base, home }, null);
  close(r.home.price, 121000, 1);
});

test("mortgage by monthly payment: fixed payment, term follows", () => {
  // £60,000 at 0% paid at £1,000/month → 5 years
  const home = { enabled: true, price: 200000, loan: 60000, growth: 0, rate: 0, payMode: "payment", payment: 1000 };
  const r = E.simulate([], { ...base, home }, null);
  close(r.home.payment, 1000);
  close(r.home.paidOffAge, 35, 0.01);
  assert.equal(r.home.paymentTooLow, false);
});

test("a payment below the interest is flagged and never clears", () => {
  const home = { enabled: true, price: 200000, loan: 100000, growth: 0, rate: 6, payMode: "payment", payment: 400 };
  const r = E.simulate([], { ...base, home }, null);
  assert.equal(r.home.paymentTooLow, true);
  assert.equal(r.home.paidOffAge, null);
  assert.ok(r.rows[10].mortgage > 100000);
});

test("term mode is unchanged by a stray payment value", () => {
  const home = { enabled: true, price: 200000, loan: 200000, growth: 0, rate: 5, termYears: 25, payment: 50 };
  const r = E.simulate([], { ...base, home }, null);
  close(r.home.payment, 1169.18, 0.01);
});

// ---- FIRE types ----
const ft = (accounts, settings) => Object.fromEntries(E.fireTypes(accounts, settings).map((t) => [t.key, t]));

test("extra income streams only count within their ages", () => {
  const set = { ...base, annualSpend: 12000, extraIncome: [{ amount: 6000, from: 30, to: 32 }] };
  const r = E.simulate([{ balance: 100000, growth: 0 }], set, 30);
  close(r.rows[1].withdrawals, 6000);
  close(r.rows[3].withdrawals, 12000);
});

test("stopping contributions without retiring (Coast)", () => {
  const r = E.simulate([{ monthly: 100, growth: 0 }], base, null, { stopContribAge: 31 });
  close(r.rows[1].total, 1200);
  close(r.rows[5].total, 1200);
  assert.equal(r.rows[5].withdrawals, 0);
});

test("Lean/FIRE/Chubby/Fat: bigger budgets need more and take longer", () => {
  const accounts = [{ balance: 50000, monthly: 1000, growth: 6 }];
  const s = { currentAge: 30, endAge: 90, inflation: 2, annualSpend: 20000, swr: 4 };
  const t = ft(accounts, s);
  close(t.lean.number, 14000 / 0.04);
  close(t.fire.number, 500000);
  close(t.chubby.number, 750000);
  close(t.fat.number, 1000000);
  assert.ok(t.lean.stopAge < t.fire.stopAge && t.fire.stopAge < t.chubby.stopAge && t.chubby.stopAge < t.fat.stopAge);
  assert.ok(t.lean.reachedAge < t.fat.reachedAge);
  close(t.fire.progress, 50000 / 500000);
});

test("custom spending for a FIRE type overrides the multiplier", () => {
  const t = ft([{ balance: 1 }], { ...base, annualSpend: 20000, fire: { fatSpend: 100000 } });
  close(t.fat.number, 2500000);
});

test("Barista: part-time income lowers the number and lets you stop earlier", () => {
  const accounts = [{ balance: 50000, monthly: 1000, growth: 6 }];
  const s = { currentAge: 30, endAge: 90, inflation: 2, annualSpend: 20000, swr: 4, fire: { baristaIncome: 10000, baristaUntil: 60 } };
  const t = ft(accounts, s);
  close(t.barista.number, 250000);
  assert.ok(t.barista.stopAge < t.fire.stopAge);
});

test("Coast: matches the compound-growth formula for a single account", () => {
  // 5% real growth, no inflation, FIRE number 500k, coast to 60 from 30
  const s = { currentAge: 30, endAge: 90, inflation: 0, annualSpend: 20000, swr: 4, fire: { coastAge: 60 } };
  const t = ft([{ balance: 100000, monthly: 500, growth: 5 }], s);
  close(t.coast.number, 500000 / Math.pow(1.05, 30), 1);
  // with 100k today at 5%: 100k*1.05^30 = 432k < 500k, so not coasting yet; a few years of saving gets there
  assert.ok(t.coast.reachedAge > 30 && t.coast.reachedAge < 40);
  const sim = E.simulate([{ balance: 100000, monthly: 500, growth: 5 }], s, null, { stopContribAge: t.coast.reachedAge });
  assert.ok(sim.rows[30].total >= 500000);
  assert.equal(t.coast.curve.length, 61);
  close(t.coast.curve[30], 500000);
});

// ---- income & pay growth ----
test("pay scales: two-phase growth", () => {
  const inc = E.normaliseIncome({ scale: "tech", pay: 30000 }, 2.5);
  close(E.payFactor(inc, 8), Math.pow(1.07, 8));
  close(E.payFactor(inc, 10), Math.pow(1.07, 8) * Math.pow(1.03, 2));
  const flat = E.normaliseIncome({ scale: "flat" }, 2);
  close(E.payFactor(flat, 3), Math.pow(1.02, 3));
  const custom = E.normaliseIncome({ scale: "custom", customGrowth: 4 }, 2);
  close(E.payFactor(custom, 2), 1.0816);
});

test("contributions can follow pay instead of their own rate", () => {
  const acc = [{ monthly: 100, growth: 0, contribGrowth: 50 }];
  const own = E.simulate(acc, base, null);
  close(own.rows[2].total - own.rows[1].total, 1800);
  const follow = E.simulate(acc, { ...base, income: { pay: 20000, scale: "custom", customGrowth: 10, followPay: true } }, null);
  close(follow.rows[2].total - follow.rows[1].total, 1320);
});

test("pay is recorded each working year and stops at retirement", () => {
  const r = E.simulate([{ balance: 1e6 }], { ...base, income: { pay: 24000, scale: "custom", customGrowth: 0 } }, 32);
  close(r.rows[1].pay, 24000);
  close(r.rows[2].pay, 24000);
  assert.equal(r.rows[3].pay, 0);
});

// ---- couples ----
const couple = (extra = {}) => ({ ...base, endAge: 70, couple: { enabled: true, age2: 27, ...extra } }); // partner 3 years younger

test("a partner's locked account opens at the partner's age", () => {
  const accounts = [{ balance: 100000, growth: 0, accessAge: 57, owner: "p2" }];
  const r = E.simulate(accounts, couple(), null);
  assert.equal(r.rows[27].accessible, 0);       // you 57, partner 54
  close(r.rows[30].accessible, 100000);         // you 60, partner 57
  const mine = E.simulate([{ ...accounts[0], owner: "p1" }], couple(), null);
  close(mine.rows[27].accessible, 100000);
});

test("joint accounts use your age; ages are ignored when not a couple", () => {
  const acc = [{ balance: 1000, growth: 0, accessAge: 57, owner: "joint" }];
  close(E.simulate(acc, couple(), null).rows[27].accessible, 1000);
  close(E.simulate([{ ...acc[0], owner: "p2" }], { ...base, endAge: 70 }, null).rows[27].accessible, 1000);
});

test("a partner's contributions stop at the partner's stop age", () => {
  const r = E.simulate([{ monthly: 100, growth: 0, stopAge: 29, owner: "p2" }], couple(), null);
  close(r.rows[2].total, 2400);  // partner turns 29 when you turn 32
  close(r.rows[5].total, 2400);
});

test("partner's State Pension starts at the partner's age", () => {
  const set = couple({ otherIncome2: 6000, otherIncomeAge2: 30 }); // partner 30 = you 33
  const r = E.simulate([{ balance: 100000, growth: 0 }], { ...set, annualSpend: 12000 }, 30);
  close(r.rows[3].withdrawals, 12000);
  close(r.rows[4].withdrawals, 6000);
});

test("partner's pay and pay growth drive their own contributions", () => {
  const set = { ...couple({ income2: { pay: 20000, scale: "custom", customGrowth: 10 } }), income: { pay: 30000, scale: "custom", customGrowth: 0, followPay: true } };
  const r = E.simulate([{ monthly: 100, growth: 0, owner: "p2" }, { monthly: 100, growth: 0, owner: "p1" }], set, 32);
  close(r.rows[2].balances[0] - r.rows[1].balances[0], 1320);
  close(r.rows[2].balances[1] - r.rows[1].balances[1], 1200);
  close(r.rows[1].pay, 50000);
  close(r.rows[2].pay2, 22000);
  assert.equal(r.rows[3].pay, 0);
  assert.equal(r.rows[1].partnerAge, 28);
});

test("a partner's LISA cashes out for a house at the partner's age", () => {
  const home = { enabled: true, buyAge: 32, price: 100000, growth: 0, rate: 0, termYears: 10 };
  const r = E.simulate([{ balance: 10000, growth: 0, owner: "p2", cashOutAge: 29, cashOutToHome: true, accessAge: 60, earlyPenalty: 25 }],
    { ...couple(), home }, null);
  close(r.home.deposit, 10000);
  close(r.home.boughtAge, 32, 0.01);
});

// ---- overpay for a while; No FIRE ----
test("overpaying only for the first N years", () => {
  const home = { enabled: true, price: 300000, loan: 120000, growth: 0, rate: 0, termYears: 10, overpay: 500, overpayYears: 2 };
  const r = E.simulate([], { ...base, home }, null);
  // normal payment 1,000/month; +500 for two years only
  close(r.rows[1].mortgagePaid, 18000);
  close(r.rows[2].mortgagePaid, 18000);
  close(r.rows[3].mortgagePaid, 12000);
  const always = E.simulate([], { ...base, home: { ...home, overpayYears: "" } }, null);
  close(always.rows[3].mortgagePaid, 18000);
});

test("overpay years count from the purchase when buying later", () => {
  const home = { enabled: true, buyAge: 32, price: 120000, growth: 0, rate: 0, termYears: 10, overpay: 500, overpayYears: 1 };
  const r = E.simulate([], { ...base, home }, null);
  close(r.rows[3].mortgagePaid, 18000); // first year after buying at 32
  close(r.rows[4].mortgagePaid, 12000);
});

test("No FIRE: pot at State Pension age and the income it gives", () => {
  const s = { currentAge: 30, endAge: 95, inflation: 0, annualSpend: 20000, swr: 4, otherIncome: 10000, otherIncomeAge: 67 };
  const t = E.fireTypes([{ balance: 100000, growth: 0 }], s).find((x) => x.key === "none");
  assert.equal(t.retireAge, 67);
  close(t.pot, 100000);
  close(t.safeIncome, 4000 + 10000);
  close(t.progress, 14000 / 20000);
  assert.ok(t.lastsTo > 67 && t.lastsTo < 95); // 100k + 10k/yr pension against 20k/yr spending
  assert.equal(E.spaAge(s), 67);
  assert.equal(E.spaAge({ ...s, otherIncome: 0 }), 67);
  assert.equal(E.spaAge({ ...s, otherIncomeAge: 68 }), 68);
});

test("net contributions: start balance plus payments and bonus, withdrawals taken pro rata", () => {
  const grow = E.simulate([{ balance: 1000, monthly: 100, growth: 10, bonus: 25 }], base, null);
  close(grow.rows[0].paid[0], 1000);
  close(grow.rows[1].paid[0], 1000 + 1200 * 1.25);
  assert.ok(grow.rows[1].balances[0] > grow.rows[1].paid[0]); // the rest is growth

  // half of a £20k pot (£10k paid in, £10k growth) withdrawn → £5k of it was paid in
  const r = E.simulate([{ balance: 10000, growth: 0 }], { ...base, annualSpend: 0 }, null);
  close(r.rows[5].paid[0], 10000);
  const d = E.simulate([{ balance: 10000, growth: 0 }], { ...base, annualSpend: 5000 }, 30);
  close(d.rows[1].paid[0], 5000);
  close(d.rows[1].balances[0], 5000);
});

test("deposit: cash out a share (%) of an account, the rest stays invested", () => {
  const settings = { currentAge: 30, endAge: 40, inflation: 0, home: { enabled: true, buyAge: 33, price: 200000, growth: 0 } };
  const acc = (extra) => ({ type: "lisa", balance: 20000, monthly: 0, growth: 0, fee: 0, cashOutAge: 33, cashOutToHome: true, ...extra });
  const half = E.simulate([acc({ cashOutPct: 50 }), { type: "isa", balance: 10000, growth: 0, fee: 0, cashOutAge: 33, cashOutToHome: true, cashOutAmount: 2500 }], settings, null);
  close(half.home.deposit, 12500, 1);
  const ev = half.events.find((e) => e.type === "cashout" && e.account === 0);
  assert.equal(ev.closed, false);
  close(ev.left, 10000);
  close(half.rows[half.rows.length - 1].balances[0], 10000);
  // 100% (or blank) takes all of it and closes the account
  const all = E.simulate([acc({ cashOutPct: 100 })], settings, null);
  close(all.home.deposit, 20000);
  assert.equal(all.events.find((e) => e.type === "cashout").closed, true);
});

test("buying costs (Stamp Duty + fees) come out of the deposit money", () => {
  const settings = { currentAge: 30, endAge: 40, inflation: 0, home: { enabled: true, buyAge: 31, price: 300000, growth: 0, extraDeposit: 40000, costs: true, firstTime: false, otherCosts: 3000 } };
  const sim = E.simulate([], settings, null);
  close(sim.home.stampDuty, 5000);
  close(sim.home.fees, 3000);
  close(sim.home.deposit, 32000);
  close(sim.home.startLoan, 268000);
  const short = E.simulate([], { ...settings, home: { ...settings.home, extraDeposit: 5000 } }, null);
  close(short.home.deposit, 0);
  close(short.home.costsUnpaid, 3000);
  const off = E.simulate([], { ...settings, home: { ...settings.home, costs: false } }, null);
  close(off.home.deposit, 40000);
});

test("affordableAge: earliest age the deposit target and lending limit are both met; deposit accounts move with it", () => {
  const settings = {
    currentAge: 30, endAge: 60, inflation: 0, income: { gross: 40000, pay: 30000, scale: "flat" },
    home: { enabled: true, buyAge: 31, buyWhen: "afford", price: 200000, growth: 0, depositTarget: 10, lendMultiple: 4.5 },
  };
  // £1,000 a month into a 0% account: £12k a year. Loan must be ≤ £180k, so the deposit needs £20k.
  const accounts = [{ type: "cash", balance: 0, monthly: 1000, growth: 0, fee: 0, cashOutAge: 31, cashOutToHome: true }];
  const r = E.affordableAge(accounts, settings);
  assert.equal(r.age, 32); // £24k by 32 (£12k at 31 isn't enough for the lender)
  close(r.loan, 176000, 1);
  const moved = E.withBuyAge(accounts, settings, r.age);
  assert.equal(moved.accounts[0].cashOutAge, 32);
  assert.equal(moved.settings.home.buyAge, 32);
  // never affordable: says why
  const never = E.affordableAge([], { ...settings, home: { ...settings.home, price: 2000000 } });
  assert.equal(never.age, null);
  assert.equal(never.short, "both");
});

// ---------------------------------------------------------------------------
// Contribution stages, ISA caps, growth-first withdrawals, short spells
// ---------------------------------------------------------------------------

test("stages change the monthly amount at each age, and 0 stops payments", () => {
  const acc = { monthly: 280, growth: 0, stages: [{ age: 35, monthly: 600 }, { age: 38, monthly: 0 }] };
  const { rows } = E.simulate([acc], base, null);
  close(rows[1].contributions, 280 * 12); // age 30
  close(rows[5].contributions, 280 * 12); // 34
  close(rows[6].contributions, 600 * 12); // 35
  close(rows[8].contributions, 600 * 12); // 37
  close(rows[9].contributions, 0); // 38: stopped
});

test("a stage's yearly rise starts from that stage", () => {
  const acc = { monthly: 100, growth: 0, contribGrowth: 10, stages: [{ age: 33, monthly: 500 }] };
  const { rows } = E.simulate([acc], base, null);
  close(rows[3].contributions, 100 * 12 * 1.1 * 1.1); // age 32, two rises
  close(rows[4].contributions, 500 * 12); // 33: the new amount as entered
  close(rows[5].contributions, 500 * 12 * 1.1); // 34: rising from there
});

test("stages are cleaned up: sorted, one per age, bad entries dropped", () => {
  const st = E.normaliseStages([{ age: 50, monthly: 1 }, { age: "40", monthly: "200" }, { age: "", monthly: 5 }, { age: 45, monthly: "" }, null, { age: 40, monthly: 300 }]);
  assert.deepEqual(st, [{ age: 40, monthly: 300 }, { age: 50, monthly: 1 }]);
});

test("capping holds ISAs to £20,000 a year per person, filling accounts in list order", () => {
  const set = { ...base, allowanceMode: "cap", startDate: Date.UTC(2026, 11, 1) };
  const accs = [
    { type: "lisa", monthly: 500, growth: 0 }, // £6,000 a year → £4,000 cap
    { type: "isa", monthly: 2000, growth: 0 }, // £24,000 → gets the £16,000 left
  ];
  const sim = E.simulate(accs, set, null);
  close(sim.rows[1].contribs[0], 4000);
  close(sim.rows[1].contribs[1], 16000);
  close(sim.rows[1].capped, 2000 + 8000);
  assert.ok(sim.accountTotals[1].capped > 0);
  // without capping, everything goes in
  const free = E.simulate(accs, { ...set, allowanceMode: "warn" }, null);
  close(free.rows[1].contributions, 30000);
});

test("capping is per person for a couple", () => {
  const set = { ...base, allowanceMode: "cap", couple: { enabled: true, age2: 30 } };
  const accs = [{ type: "isa", monthly: 2000, growth: 0 }, { type: "isa", owner: "p2", monthly: 2000, growth: 0 }];
  const sim = E.simulate(accs, set, null);
  close(sim.rows[1].contributions, 40000);
});

test("cash ISAs are capped at £12,000 from April 2027 for under-65s", () => {
  const set = { ...base, allowanceMode: "cap", startDate: Date.UTC(2027, 5, 1) };
  const sim = E.simulate([{ type: "cashisa", monthly: 1500, growth: 0 }], set, null);
  close(sim.rows[1].contributions, 12000);
  const before = E.simulate([{ type: "cashisa", monthly: 1500, growth: 0 }], { ...set, startDate: Date.UTC(2025, 0, 1) }, null);
  close(before.rows[1].contributions, 18000);
});

test("withdrawals come out of growth first, then what was paid in", () => {
  // £1,000 paid in, doubles to £2,000; drawing £1,200 a year leaves the deposits showing until growth is spent
  const set = { currentAge: 60, endAge: 63, inflation: 0, annualSpend: 1200, swr: 4 };
  const g = E.simulate([{ balance: 1000, growth: 100 }], { ...set, annualSpend: 600 }, 60);
  const r = g.rows[1];
  assert.ok(r.paid[0] >= 999, `paid in should be untouched while growth covers it, got ${r.paid[0]}`);
});

test("a gap before a pension opens is a short spell, not running out", () => {
  const set = { currentAge: 50, endAge: 70, inflation: 0, annualSpend: 12000, swr: 4 };
  const accs = [{ balance: 12000, growth: 0 }, { balance: 500000, growth: 0, accessAge: 57 }];
  const sim = E.simulate(accs, set, 50);
  assert.equal(sim.runsOut, false);
  assert.equal(sim.shortSpans.length, 1);
  close(sim.shortSpans[0].from, 51);
  close(sim.shortSpans[0].to, 57);
  close(sim.ranOutAge, 51);
  const broke = E.simulate([{ balance: 24000, growth: 0 }], set, 50);
  assert.equal(broke.runsOut, true);
  assert.equal(broke.shortSpans[0].to, null);
});

// ---------------------------------------------------------------------------
// Income by year, and "Forever"
// ---------------------------------------------------------------------------

test("retired years record spending (with mortgage) and later income in full", () => {
  const set = { currentAge: 60, endAge: 70, inflation: 0, annualSpend: 10000, swr: 4, otherIncome: 15000, otherIncomeAge: 65 };
  const { rows } = E.simulate([{ balance: 200000, growth: 0 }], set, 60);
  close(rows[1].spending, 10000);
  close(rows[1].otherFull, 0);
  close(rows[6].otherFull, 15000); // 65 on: the whole State Pension, though only £10,000 is needed
  close(rows[6].otherIncome, 10000);
  close(rows[6].withdrawals, 0);
});

test("Forever runs the plan to 110 and keeps the age that was set", () => {
  const s = E.normaliseSettings({ currentAge: 30, endAge: 90, endMode: "forever" });
  assert.equal(s.endAge, E.FOREVER_AGE);
  assert.equal(s.endMode, "forever");
  assert.equal(E.normaliseSettings({ currentAge: 30, endAge: 90 }).endAge, 90);
});

test("Forever: a pot that shrinks in real terms doesn't count as lasting", () => {
  const base2 = { currentAge: 60, inflation: 0, annualSpend: 20000, swr: 4 };
  // 4% growth on £1m = £40k a year: spending £20k lasts for good
  const ok = E.simulate([{ balance: 1000000, growth: 4 }], { ...base2, endMode: "forever" }, 60);
  assert.equal(ok.depleting, false);
  assert.equal(ok.lastsForever, true);
  // £2m at 0%: £20k a year lasts past 110 but is shrinking all the way
  const shrink = E.simulate([{ balance: 2000000, growth: 0 }], { ...base2, endMode: "forever" }, 60);
  assert.equal(shrink.ranOutAge, null);
  assert.equal(shrink.depleting, true);
  assert.equal(shrink.lastsForever, false);
});

test("Forever needs you to work longer than a set end age", () => {
  const set = { currentAge: 40, inflation: 2, annualSpend: 20000, swr: 4 };
  const accs = [{ balance: 100000, monthly: 1500, growth: 6 }];
  const to90 = E.earliestSustainableAge(accs, { ...set, endAge: 90 });
  const forever = E.earliestSustainableAge(accs, { ...set, endMode: "forever" });
  assert.ok(to90 !== null && forever !== null);
  assert.ok(forever > to90, `forever ${forever} should be later than ${to90}`);
  const sim = E.simulate(accs, { ...set, endMode: "forever" }, forever);
  assert.equal(sim.lastsForever, true);
});
