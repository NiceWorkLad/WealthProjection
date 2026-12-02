"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const T = require("../js/tax.js");
const E = require("../js/engine.js");

const near = (a, b, tol = 1) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`);

test("income tax and NI at 2026/27 rates (rUK)", () => {
  near(T.incomeTax(12570), 0);
  near(T.incomeTax(30000), 3486);
  near(T.nationalInsurance(30000), 1394.4);
  near(T.incomeTax(60000), 11432);
  near(T.nationalInsurance(60000), 3210.6);
  near(T.incomeTax(110000), 33432); // personal allowance tapered to £7,570
  near(T.incomeTax(150000), 7540 + (125140 - 37700) * 0.4 + (150000 - 125140) * 0.45);
  assert.equal(T.band(30000), "basic");
  assert.equal(T.band(60000), "higher");
  assert.equal(T.band(110000), "allowance-taper");
});

test("pension relief: relief at source, net pay and salary sacrifice", () => {
  const gross = 40000;
  const plan = (method) => T.pensionPlan(gross, { youPct: 5, employerPct: 3, method, basis: "full" });
  const ras = plan("ras"), net = plan("net"), sac = plan("sacrifice");
  near(ras.employee, 2000); near(ras.employer, 1200); near(ras.intoPot, 3200);
  near(ras.cost, 1600); // basic-rate: pay 80%, 20% added
  near(net.cost, 1600); // same for a basic-rate taxpayer
  near(sac.cost, 1440); // also saves 8% NI
  near(ras.sacrificeSaving, 160);
  assert.equal(sac.sacrificeSaving, 0);
  // higher rate under relief at source: the extra 20% is claimable through Self Assessment
  const hi = T.pensionPlan(70000, { youPct: 5, employerPct: 3, method: "ras", basis: "full" });
  near(hi.claimable, 3500 * 0.2);
});

test("qualifying earnings basis uses pay between £6,240 and £50,270", () => {
  const p = T.pensionPlan(30000, { youPct: 5, employerPct: 3, method: "ras", basis: "qualifying" });
  near(p.base, 30000 - 6240);
  near(p.employee, (30000 - 6240) * 0.05);
});

test("gross salary estimated back from take-home", () => {
  near(T.grossFromTakeHome(T.takeHome(45000)), 45000, 2);
  const plans = [{ youPct: 5, employerPct: 3, method: "sacrifice", basis: "full" }];
  const th = T.pensionPlan(45000, plans[0]).takeHome;
  near(T.grossFromTakeHome(th, plans), 45000, 2);
});

test("engine: a % of salary pension pays employee + employer into the pot, rising with pay", () => {
  const settings = { currentAge: 30, endAge: 40, inflation: 2, income: { gross: 40000, scale: "custom", customGrowth: 3 } };
  const acc = { type: "pension", contribMode: "salary", penYou: 5, penEmployer: 3, penMethod: "ras", penBasis: "full", growth: 0, fee: 0 };
  const sim = E.simulate([acc], settings, null);
  near(sim.rows[1].contribs[0], 3200, 1);
  near(sim.rows[2].contribs[0], 3200 * 1.03, 1);
  near(sim.accounts[0].plan.cost, 1600);
});

test("allowances: ISA £20k and LISA £4k per person, doubled for a couple", () => {
  const settings = { currentAge: 30, endAge: 35, couple: { enabled: true, age2: 30 } };
  const accounts = [
    { type: "lisa", owner: "p1", monthly: 400, bonus: 25, bonusCap: 4000 },
    { type: "isa", owner: "p1", monthly: 1500 },
    { type: "lisa", owner: "p2", monthly: 333 },
    { type: "isa", owner: "p2", monthly: 1300 },
  ];
  const sim = E.simulate(accounts, settings, null);
  const issues = T.allowanceIssues(sim.accounts, sim.rows, { p1: { age: 30 }, p2: { age: 30 } }, new Date("2026-12-01"));
  const kinds = issues.map((i) => `${i.kind}:${i.owner}`).sort();
  // you: LISA £4,800 > £4k and ISAs £22,800 > £20k. Partner: £3,996 + £15,600 = fine.
  assert.deepEqual(kinds, ["isa:p1", "lisa:p1"]);
  near(issues.find((i) => i.kind === "isa").amount, 22800);
});

test("allowances: cash ISA £12k for under-65s from April 2027, and opening a LISA at 40+", () => {
  const settings = { currentAge: 45, endAge: 48 };
  const accounts = [{ type: "cashisa", monthly: 1100 }, { type: "lisa", monthly: 100 }];
  const sim = E.simulate(accounts, settings, null);
  const issues = T.allowanceIssues(sim.accounts, sim.rows, { p1: { age: 45 } }, new Date("2026-12-01"));
  const cash = issues.find((i) => i.kind === "cashisa");
  assert.ok(cash, "cash ISA over £12k flagged");
  assert.equal(cash.age, 46); // the first plan year that starts after 6 April 2027
  assert.ok(issues.some((i) => i.kind === "lisaOpen"));
});

test("Stamp Duty (England and NI, from April 2025), standard and first-time buyer", () => {
  near(T.stampDuty(125000), 0);
  near(T.stampDuty(250000), 2500);
  near(T.stampDuty(300000), 5000);
  near(T.stampDuty(1000000), 2500 + 33750 + 7500);
  near(T.stampDuty(300000, true), 0);
  near(T.stampDuty(400000, true), 5000);
  near(T.stampDuty(550000, true), T.stampDuty(550000)); // over £500k: no relief
});
