/*
 * Walkthrough: builds a plan one question at a time, like a short quiz.
 * Answers go into a draft; nothing changes in the app until "See my plan".
 * The draft survives closing the walkthrough, so it picks up where you left off.
 *
 * Needs window.WealthEngine, window.WealthIcons and window.WealthApp (set up by app.js).
 */
(function () {
  "use strict";
  const E = window.WealthEngine;
  const ico = window.WealthIcons.ico;

  const TYPES = ["isa", "lisa", "pension", "sipp", "gia", "cash", "crypto", "property", "custom"];
  const TYPE_ICON = {
    isa: "piggy-bank", lisa: "key-round", pension: "briefcase", sipp: "landmark", gia: "trending-up",
    cash: "banknote", crypto: "bitcoin", property: "building-2", custom: "shapes",
  };
  const TYPE_BLURB = {
    isa: "Tax-free investing. Take money out any time.",
    lisa: "25% bonus on top. For a first home, or after 60.",
    pension: "Through your job. Locked until 57.",
    sipp: "A pension you run yourself. Locked until 57.",
    gia: "Investments outside an ISA or pension.",
    cash: "Savings accounts and your emergency fund.",
    crypto: "Bitcoin and other coins.",
    property: "A buy-to-let or a share of a property.",
    custom: "Anything else with its own growth rate.",
  };
  const TYPE_HINT = {
    lisa: "Up to £4,000 a year gets the 25% bonus, and you can pay in until you're 50. If it's for a house, you'll pick that later.",
    pension: "Count everything going in each month: your payments, your employer's, and tax relief.",
    sipp: "Enter what you pay in yourself. Basic-rate tax relief (25% on top) is added for you.",
    crypto: "The growth rate is a guess: prices swing a lot, so try a cautious one.",
    property: "Counts towards your net worth but isn't sold to pay for retirement.",
    cash: "Savings rates change. 3.5% is a fair middle guess.",
    isa: "7% a year is a common long-run guess for a global index fund. Leave it blank to use that.",
    gia: "Growth is a long-run guess before tax. 7% is common for a global index fund.",
  };

  let draft = null;
  let at = 0; // index into the current step list
  let dlg = null;
  let errorMsg = "";
  const api = () => window.WealthApp;
  const fmt = (v) => api().fmt(v);
  const cur = () => api().currency();
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (v) => (v === "" || v === null || v === undefined || !Number.isFinite(+v) ? null : +v);

  function freshDraft() {
    const s = api().state().settings;
    const age = num(s.currentAge) ?? 30;
    return {
      currentAge: age, endAge: num(s.endAge) ?? 95, annualSpend: num(s.annualSpend) ?? 25000,
      income: null, otherIncome: 12000, otherIncomeAge: 67,
      types: [], acc: {},
      home: null, buyAge: age + 3, price: 250000, houseGrowth: 3, depositFrom: [], extraDeposit: 0,
      rate: 4.5, termYears: 25, payMode: "term", payment: 0, value: 250000, loan: 0,
      retire: null, retireAge: Math.max(age + 1, 55),
    };
  }

  // ---------- turning the draft into a plan ----------
  function rawAccounts(d) {
    return d.types.map((t) => {
      const P = E.PRESETS[t];
      const a = d.acc[t] || {};
      const forHome = d.home === "buy" && d.depositFrom.includes(t);
      return {
        type: t, name: P.label,
        balance: num(a.balance) ?? 0, monthly: num(a.monthly) ?? 0,
        growth: num(a.growth) ?? P.growth, fee: P.fee, contribGrowth: 0,
        bonus: P.bonus, bonusCap: P.bonusCap ?? "", stopAge: P.stopAge ?? "", accessAge: P.accessAge ?? "",
        earlyPenalty: P.earlyPenalty, includeInDrawdown: P.includeInDrawdown,
        cashOutAge: forHome ? d.buyAge : "", cashOutAmount: "", cashOutToHome: forHome || P.cashOutToHome,
      };
    });
  }
  function settingsFrom(d) {
    const home = d.home === "buy"
      ? { enabled: true, buyAge: d.buyAge, price: num(d.price) ?? 0, growth: num(d.houseGrowth) ?? 3, extraDeposit: num(d.extraDeposit) ?? 0,
          loan: 0, rate: num(d.rate) ?? 4.5, termYears: num(d.termYears) ?? 25, payMode: "term", payment: 0, overpay: 0, lastBuyAge: d.buyAge }
      : d.home === "own"
        ? { enabled: true, buyAge: "", price: num(d.value) ?? 0, growth: num(d.houseGrowth) ?? 3, extraDeposit: 0,
            loan: num(d.loan) ?? 0, rate: num(d.rate) ?? 4.5, termYears: num(d.termYears) ?? 25,
            payMode: d.payMode, payment: num(d.payment) ?? 0, overpay: 0, lastBuyAge: "" }
        : { enabled: false };
    return {
      currentAge: d.currentAge, endAge: d.endAge, annualSpend: num(d.annualSpend) ?? 0, swr: 4, inflation: 2.5,
      otherIncome: d.income === "none" ? 0 : num(d.otherIncome) ?? 0,
      otherIncomeAge: d.income === "none" ? "" : d.otherIncomeAge,
      retireMode: d.retire || "auto", retireAge: d.retireAge,
      home,
    };
  }
  function preview(retireOverride) {
    const accounts = rawAccounts(draft);
    const settings = settingsFrom(draft);
    let retireAge = null;
    if (retireOverride !== undefined) retireAge = retireOverride;
    else if (settings.retireMode === "auto") retireAge = E.earliestSustainableAge(accounts, settings);
    else if (settings.retireMode === "fixed") retireAge = num(settings.retireAge);
    return { sim: E.simulate(accounts, settings, retireAge), retireAge, accounts, settings };
  }

  // ---------- building blocks ----------
  function numberInput(key, label, opts = {}) {
    const v = draft[key] ?? "";
    return `<label class="wiz-field${opts.big ? " big" : ""}">
      <span class="wiz-label">${esc(label)}${opts.note ? ` <small>${esc(opts.note)}</small>` : ""}</span>
      <span class="wiz-input${opts.money ? " money" : ""}">${opts.money ? `<span class="cur">${esc(cur())}</span>` : ""}
        <input type="number" inputmode="decimal" data-k="${key}" value="${esc(v)}" ${opts.min !== undefined ? `min="${opts.min}"` : ""} ${opts.max !== undefined ? `max="${opts.max}"` : ""} step="${opts.step || 1}" ${opts.placeholder ? `placeholder="${esc(opts.placeholder)}"` : ""}>
        ${opts.suffix ? `<span class="suf">${esc(opts.suffix)}</span>` : ""}</span>
    </label>`;
  }
  function accInput(t, field, label, opts = {}) {
    const a = draft.acc[t] || {};
    const v = a[field] ?? "";
    return `<label class="wiz-field">
      <span class="wiz-label">${esc(label)}${opts.note ? ` <small>${esc(opts.note)}</small>` : ""}</span>
      <span class="wiz-input${opts.money ? " money" : ""}">${opts.money ? `<span class="cur">${esc(cur())}</span>` : ""}
        <input type="number" inputmode="decimal" data-acc="${t}" data-f="${field}" value="${esc(v)}" min="0" step="${opts.step || 1}" ${opts.placeholder !== undefined ? `placeholder="${esc(opts.placeholder)}"` : ""}>
        ${opts.suffix ? `<span class="suf">${esc(opts.suffix)}</span>` : ""}</span>
    </label>`;
  }
  function chips(key, values, label = (v) => v) {
    return `<div class="wiz-chips">${values.map((v) => `<button type="button" class="wiz-chip" data-chip="${key}" data-v="${v}" aria-pressed="${String(+draft[key] === +v)}">${esc(label(v))}</button>`).join("")}</div>`;
  }
  const LETTERS = "ABCDEFGHI";
  function choices(key, list, multi) {
    const sel = multi ? draft[key] : [draft[key]];
    return `<div class="wiz-choices${list.length > 4 ? " many" : ""}" role="${multi ? "group" : "radiogroup"}">${list.map((c, i) => `
      <button type="button" class="wiz-choice" data-choice="${key}" data-v="${c.v}" data-multi="${multi ? 1 : 0}" ${multi ? `aria-pressed="${sel.includes(c.v)}"` : `role="radio" aria-checked="${sel.includes(c.v)}"`}>
        <span class="key" aria-hidden="true">${LETTERS[i]}</span>
        ${c.icon ? ico(c.icon, "ci") : ""}
        <span class="ct"><b>${esc(c.title)}</b>${c.desc ? `<span>${esc(c.desc)}</span>` : ""}</span>
        <span class="tick" aria-hidden="true">${ico("check")}</span>
      </button>`).join("")}</div>`;
  }
  const live = (html) => `<div class="wiz-live" aria-live="polite">${html}</div>`;

  // ---------- the questions ----------
  function steps() {
    const d = draft;
    const list = [];
    list.push({
      key: "welcome", kicker: "Walkthrough", title: "Let's build your plan",
      sub: "A few quick questions, one at a time. Rough numbers are fine: you can fine-tune everything afterwards.",
      body: () => {
        const own = api().hasOwnPlan();
        return `<ul class="wiz-list">
            <li>${ico("user")}<span><b>You</b> and what you'll spend</span></li>
            <li>${ico("wallet")}<span><b>Your accounts</b>: ISAs, pensions, savings</span></li>
            <li>${ico("house")}<span><b>Your home</b>, if you have or want one</span></li>
            <li>${ico("hourglass")}<span><b>When to stop working</b>, then your result</span></li>
          </ul>
          ${own ? `<div class="wiz-note">${ico("info")}<span>This builds a <b>new plan</b> and replaces the one you have when you finish. <button type="button" class="linkish" data-export>Export your current plan</button> first if you want a copy.</span></div>` : ""}`;
      },
      next: "Start",
    });
    list.push({
      key: "age", kicker: "You", title: "How old are you?",
      body: () => numberInput("currentAge", "Age", { min: 16, max: 90, big: true, suffix: "years old" }),
      valid: () => (d.currentAge >= 16 && d.currentAge <= 90 ? "" : "Enter an age between 16 and 90."),
    });
    list.push({
      key: "horizon", kicker: "You", title: "How long should your money last?",
      sub: "The plan checks your money lasts to this age. Plan long: it's safer to have money left over.",
      body: () => chips("endAge", [85, 90, 95, 100], (v) => `To ${v}`) + numberInput("endAge", "Or type an age", { min: 40, max: 110, suffix: "years old" }),
      valid: () => (d.endAge > d.currentAge + 1 && d.endAge <= 110 ? "" : `Pick an age between ${d.currentAge + 2} and 110.`),
    });
    list.push({
      key: "spend", kicker: "Spending", title: "Once you stop working, what will you spend a year?",
      sub: "In today's money, not counting a mortgage. What you spend now is a good start.",
      body: () => chips("annualSpend", [15000, 20000, 25000, 30000, 40000], (v) => `${cur()}${v / 1000}k`) +
        numberInput("annualSpend", "Per year", { money: true, min: 0, step: 500, big: true }) +
        live(d.annualSpend > 0 ? `That's about <b>${esc(fmt(d.annualSpend / 12))}</b> a month. The classic FIRE number for it is <b>${esc(fmt(d.annualSpend / 0.04))}</b>.` : ""),
      live: () => (d.annualSpend > 0 ? `That's about <b>${esc(fmt(d.annualSpend / 12))}</b> a month. The classic FIRE number for it is <b>${esc(fmt(d.annualSpend / 0.04))}</b>.` : ""),
      valid: () => (num(d.annualSpend) !== null && d.annualSpend >= 0 ? "" : "Enter a yearly amount."),
    });
    list.push({
      key: "income", kicker: "Income", title: "Will you get any income later on?",
      sub: "Money that arrives without touching your savings, like the State Pension.",
      body: () => choices("income", [
        { v: "state", icon: "landmark", title: "The State Pension", desc: `About ${cur()}12,000 a year from 67` },
        { v: "other", icon: "coins", title: "Something else", desc: "A final-salary pension, rent, part-time work…" },
        { v: "none", icon: "ban", title: "None, leave it out", desc: "The cautious option" },
      ]) + (d.income === "other" || d.income === "state"
        ? `<div class="wiz-row">${numberInput("otherIncome", "How much a year", { money: true, min: 0, step: 100, note: "today's money" })}${numberInput("otherIncomeAge", "From age", { min: 18, max: 110 })}</div>` : ""),
      autoAdvance: (v) => v === "none",
      valid: () => (!d.income ? "Pick one." : d.income !== "none" && !(d.otherIncome > 0) ? "Enter how much a year." : ""),
    });
    list.push({
      key: "accounts", kicker: "Accounts", title: "Which of these do you have, or plan to open?",
      sub: "Pick all that apply. You'll fill each one in next.",
      body: () => choices("types", TYPES.map((t) => ({ v: t, icon: TYPE_ICON[t], title: E.PRESETS[t].label, desc: TYPE_BLURB[t] })), true),
      valid: () => (d.types.length ? "" : "Pick at least one, even if it's just cash savings."),
    });
    d.types.forEach((t, i) => {
      const P = E.PRESETS[t];
      list.push({
        key: "acc-" + t, kicker: `Account ${i + 1} of ${d.types.length}`, title: `Your ${P.label}`, icon: TYPE_ICON[t],
        sub: TYPE_HINT[t] || "",
        body: () => `<div class="wiz-row">${accInput(t, "balance", "In it now", { money: true, step: 100, placeholder: "0" })}${accInput(t, "monthly", "Paid in each month", { money: true, step: 10, placeholder: "0" })}</div>
          <div class="wiz-row narrow">${accInput(t, "growth", "Growth a year", { suffix: "%", step: 0.1, placeholder: String(P.growth), note: "optional" })}</div>`,
      });
    });
    list.push({
      key: "home", kicker: "Home", title: "Do you own a home, or plan to buy one?",
      body: () => choices("home", [
        { v: "buy", icon: "key-round", title: "I'm planning to buy", desc: "We'll work out the deposit and mortgage" },
        { v: "own", icon: "house", title: "I own one", desc: "With or without a mortgage" },
        { v: "none", icon: "ban", title: "Neither, for now", desc: "Renting or living with family" },
      ]),
      autoAdvance: () => true,
      valid: () => (d.home ? "" : "Pick one."),
    });
    if (d.home === "buy") {
      list.push({
        key: "buy-when", kicker: "Home", title: "When, and roughly how much?",
        body: () => `<div class="wiz-row">${numberInput("buyAge", "Buy at age", { min: d.currentAge + 1, max: d.endAge - 1 })}${numberInput("price", "House price", { money: true, min: 0, step: 5000, note: "today's money" })}</div>
          ${chips("price", [150000, 200000, 250000, 300000, 400000], (v) => `${cur()}${v / 1000}k`)}`,
        valid: () => (d.buyAge > d.currentAge && d.buyAge < d.endAge ? (d.price > 0 ? "" : "Enter a house price.") : `Pick an age between ${d.currentAge + 1} and ${d.endAge - 1}.`),
      });
      const usable = d.types.filter((t) => {
        const P = E.PRESETS[t];
        return P.includeInDrawdown !== false && !(P.accessAge && P.accessAge > d.buyAge && !(P.earlyPenalty > 0));
      });
      list.push({
        key: "buy-deposit", kicker: "Home", title: "What will pay the deposit?",
        sub: "Tick the accounts you'll empty when you buy. A Lifetime ISA is made for this.",
        body: () => (usable.length
          ? choices("depositFrom", usable.map((t) => ({ v: t, icon: TYPE_ICON[t], title: E.PRESETS[t].label })), true)
          : `<p class="wiz-sub">None of your accounts can be used by then, so the deposit comes from cash.</p>`) +
          numberInput("extraDeposit", "Plus cash from elsewhere", { money: true, min: 0, step: 500, note: "today's money" }) + live(depositLive()),
        live: depositLive,
        valid: () => "",
      });
      list.push({
        key: "buy-mortgage", kicker: "Home", title: "And the mortgage?",
        sub: "Today's typical rates are around 4 to 5%. 25 years is the usual term.",
        body: () => `<div class="wiz-row">${numberInput("rate", "Interest rate", { min: 0, max: 15, step: 0.05, suffix: "%" })}${numberInput("termYears", "Term", { min: 1, max: 40, suffix: "years" })}</div>` + live(mortgageLive()),
        live: mortgageLive,
        valid: () => (d.termYears >= 1 ? "" : "Enter a term in years."),
      });
    } else if (d.home === "own") {
      list.push({
        key: "own-house", kicker: "Home", title: "Tell us about your home",
        body: () => `<div class="wiz-row">${numberInput("value", "Worth about", { money: true, min: 0, step: 5000 })}${numberInput("loan", "Mortgage left", { money: true, min: 0, step: 1000, note: "0 if none" })}</div>`,
        valid: () => (d.value > 0 ? "" : "Roughly what is it worth?"),
      });
      if (num(d.loan) > 0) {
        list.push({
          key: "own-mortgage", kicker: "Home", title: "Your mortgage payments",
          sub: "It's on your statement or banking app.",
          body: () => `<div class="wiz-row">${numberInput("payment", "Monthly payment", { money: true, min: 0, step: 10 })}${numberInput("rate", "Interest rate", { min: 0, max: 15, step: 0.05, suffix: "%" })}</div>` + live(ownLive()),
          live: ownLive,
          onEnter: () => { d.payMode = "payment"; },
          valid: () => (d.payment > 0 ? "" : "Enter your monthly payment."),
        });
      }
    }
    list.push({
      key: "retire", kicker: "Stopping work", title: "When would you like to stop working?",
      body: () => choices("retire", [
        { v: "auto", icon: "rocket", title: "As early as my money allows", desc: "We'll find the earliest age that works" },
        { v: "fixed", icon: "calendar", title: "At a set age", desc: "Check whether it works" },
        { v: "never", icon: "trending-up", title: "Not sure yet", desc: "Just show how it grows" },
      ]) + (d.retire === "fixed" ? `<div class="wiz-row narrow">${numberInput("retireAge", "Stop at age", { min: d.currentAge + 1, max: d.endAge - 1 })}</div>` : ""),
      autoAdvance: (v) => v !== "fixed",
      valid: () => (!d.retire ? "Pick one." : d.retire === "fixed" && !(d.retireAge > d.currentAge && d.retireAge < d.endAge) ? `Pick an age between ${d.currentAge + 1} and ${d.endAge - 1}.` : ""),
      next: "Show my result",
    });
    list.push({ key: "result", kicker: "Your result", title: "", body: resultBody, next: "See my plan", final: true });
    return list;
  }

  function depositLive() {
    const { sim } = preview(null);
    const h = sim.home;
    if (!h || h.boughtAge === null) return "";
    const r = sim.rows.find((x) => x.age >= h.boughtAge - 1e-6) || sim.rows[sim.rows.length - 1];
    const k = 1 / r.inflationIndex;
    const pct = h.price > 0 ? Math.round((h.deposit / h.price) * 100) : 0;
    return `Deposit at ${Math.floor(h.boughtAge)}: <b>${esc(fmt(h.deposit * k))}</b>, ${pct}% of the price (today's money).` +
      (pct < 5 ? ` <span class="bad">Under 5%: most lenders want at least that.</span>` : pct >= 10 ? " That's a solid deposit." : "");
  }
  function mortgageLive() {
    const { sim } = preview(null);
    const h = sim.home;
    if (!h || h.boughtAge === null) return "";
    return `Borrowing about <b>${esc(fmt(h.startLoan / (sim.rows.find((x) => x.age >= h.boughtAge - 1e-6) || sim.rows[0]).inflationIndex))}</b> (today's money). ` +
      `Monthly payment: <b>${esc(fmt(h.payment))}</b>${h.paidOffAge !== null ? `, mortgage-free at <b>${Math.floor(h.paidOffAge)}</b>` : ""}.`;
  }
  function ownLive() {
    if (!(draft.payment > 0)) return "";
    const { sim } = preview(null);
    const h = sim.home;
    if (!h) return "";
    if (h.paymentTooLow) return `<span class="bad">That doesn't cover the interest, so the mortgage would never shrink.</span>`;
    return h.paidOffAge !== null ? `At that rate you'll be mortgage-free at <b>${Math.floor(h.paidOffAge)}</b>.` : "";
  }

  function resultBody() {
    const { sim, retireAge, settings } = preview();
    const rows = sim.rows;
    const at = (age) => rows.find((r) => r.age >= age - 1e-6) || rows[rows.length - 1];
    const fire = E.fireNumber(settings);
    const fireAge = E.fireNumberAge(rawAccounts(draft), settings);
    let hero, heroSub;
    if (draft.retire === "never") {
      const last = rows[rows.length - 1];
      hero = fmt(last.netWorth / last.inflationIndex);
      heroSub = `your net worth at ${settings.endAge}, in today's money`;
    } else if (retireAge === null) {
      hero = "Not yet";
      heroSub = `at these numbers the money doesn't last to ${settings.endAge}, even working until then. Try spending less or paying in more.`;
    } else {
      hero = `Age ${retireAge}`;
      heroSub = draft.retire === "auto"
        ? `the earliest you could stop working, with money lasting to ${settings.endAge}`
        : sim.ranOutAge === null ? `works: your money lasts to ${settings.endAge}` : `runs short from age ${Math.floor(sim.ranOutAge)}`;
    }
    const facts = [];
    facts.push([`FIRE number`, fmt(fire), fireAge !== null ? `reached at ${Math.floor(fireAge)}` : `not reached by ${settings.endAge}`]);
    if (retireAge !== null && draft.retire !== "never") {
      const r = at(retireAge);
      facts.push([`Invested at ${retireAge}`, fmt(r.total / r.inflationIndex), "today's money"]);
    } else {
      const r = at(Math.min(60, settings.endAge));
      facts.push([`Invested at ${Math.floor(r.age)}`, fmt(r.total / r.inflationIndex), "today's money"]);
    }
    if (sim.home && sim.home.startLoan > 0) facts.push(["Mortgage-free", sim.home.paidOffAge !== null ? `at ${Math.floor(sim.home.paidOffAge)}` : "not in time", `${fmt(sim.home.payment)} a month`]);
    else facts.push(["Accounts", String(draft.types.length), draft.types.map((t) => E.PRESETS[t].label).slice(0, 3).join(", ") + (draft.types.length > 3 ? "…" : "")]);
    const good = draft.retire === "never" || (retireAge !== null && sim.ranOutAge === null);
    return `<div class="wiz-result${good ? "" : " warn"}">
        <span class="wiz-res-ico">${ico(good ? "party-popper" : "info")}</span>
        <div class="wiz-res-v">${esc(hero)}</div>
        <p>${esc(heroSub)}</p>
      </div>
      <div class="wiz-facts">${facts.map(([k, v, s]) => `<div><span class="k">${esc(k)}</span><b>${esc(v)}</b><span class="s">${esc(s)}</span></div>`).join("")}</div>
      <p class="wiz-sub">Everything you entered becomes a normal plan you can tweak: growth rates, fees, groups, colours and more.</p>`;
  }

  // ---------- dialog ----------
  function ensureDialog() {
    if (dlg) return dlg;
    dlg = document.createElement("dialog");
    dlg.className = "wiz";
    dlg.setAttribute("aria-labelledby", "wizTitle");
    dlg.innerHTML = `
      <div class="wiz-top">
        <div class="wiz-prog" aria-hidden="true"></div>
        <div class="wiz-meta"><span class="wiz-count"></span>
          <button type="button" class="linkish" data-restart>Start again</button>
          <button type="button" class="icon" data-close aria-label="Close the walkthrough">${ico("x")}</button>
        </div>
      </div>
      <div class="wiz-stage"><form class="wiz-card" novalidate></form></div>
      <div class="wiz-foot">
        <button type="button" class="btn" data-back>${ico("arrow-left")}Back</button>
        <span class="wiz-keys" aria-hidden="true">Press Enter to continue · A, B, C to pick</span>
        <button type="button" class="btn primary" data-next><span>Next</span>${ico("arrow-right")}</button>
      </div>`;
    document.body.appendChild(dlg);

    const card = dlg.querySelector(".wiz-card");
    card.addEventListener("submit", (ev) => { ev.preventDefault(); go(+1); });
    card.addEventListener("input", onInput);
    card.addEventListener("click", onClick);
    dlg.querySelector("[data-next]").addEventListener("click", () => go(+1));
    dlg.querySelector("[data-back]").addEventListener("click", () => go(-1));
    dlg.querySelector("[data-close]").addEventListener("click", close);
    dlg.querySelector("[data-restart]").addEventListener("click", () => { draft = freshDraft(); at = 0; render(); });
    dlg.addEventListener("cancel", (ev) => { ev.preventDefault(); close(); });
    dlg.addEventListener("keydown", onKey);
    return dlg;
  }

  function current() {
    const list = steps();
    if (at >= list.length) at = list.length - 1;
    return { list, step: list[at] };
  }

  function render(dir) {
    const { list, step } = current();
    if (step.onEnter) step.onEnter();
    const card = dlg.querySelector(".wiz-card");
    const counted = list.length - 1; // welcome isn't a question
    dlg.querySelector(".wiz-prog").innerHTML = list.slice(1).map((s, i) => `<i class="${i + 1 < at ? "done" : i + 1 === at ? "on" : ""}"></i>`).join("");
    dlg.querySelector(".wiz-count").textContent = at === 0 ? "" : step.final ? "Done" : `Question ${at} of ${counted - 1}`;
    dlg.querySelector("[data-restart]").hidden = at === 0;
    dlg.querySelector("[data-back]").style.visibility = at === 0 ? "hidden" : "";
    dlg.querySelector("[data-next] span").textContent = step.next || "Next";
    card.innerHTML = `
      ${step.kicker ? `<div class="wiz-kicker">${step.icon ? ico(step.icon) : ""}${esc(step.kicker)}</div>` : ""}
      ${step.title ? `<h2 id="wizTitle">${esc(step.title)}</h2>` : `<h2 id="wizTitle" class="sr">Your result</h2>`}
      ${step.sub ? `<p class="wiz-sub">${esc(step.sub)}</p>` : ""}
      <div class="wiz-body">${step.body()}</div>
      <p class="wiz-err" role="alert">${esc(errorMsg)}</p>
      <button type="submit" hidden></button>`;
    card.classList.remove("in-l", "in-r");
    if (dir && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      void card.offsetWidth;
      card.classList.add(dir > 0 ? "in-r" : "in-l");
    }
    // focus: first empty-ish input, else first choice, else Next
    const target = card.querySelector("input[type=number]") || card.querySelector('.wiz-choice[aria-checked="true"], .wiz-choice[aria-pressed="true"]') || card.querySelector(".wiz-choice") || dlg.querySelector("[data-next]");
    if (target) target.focus({ preventScroll: true });
    if (target && target.select) target.select();
  }

  function refreshLive() {
    const { step } = current();
    const box = dlg.querySelector(".wiz-live");
    if (box && step.live) box.innerHTML = step.live();
    dlg.querySelectorAll("[data-chip]").forEach((c) => c.setAttribute("aria-pressed", String(+draft[c.dataset.chip] === +c.dataset.v)));
  }

  function onInput(ev) {
    const el = ev.target;
    if (el.dataset.k) draft[el.dataset.k] = el.value === "" ? "" : +el.value;
    if (el.dataset.acc) {
      const a = (draft.acc[el.dataset.acc] = draft.acc[el.dataset.acc] || {});
      a[el.dataset.f] = el.value === "" ? "" : +el.value;
    }
    if (errorMsg) { errorMsg = ""; dlg.querySelector(".wiz-err").textContent = ""; }
    refreshLive();
  }

  function pick(btn) {
    const key = btn.dataset.choice, v = btn.dataset.v;
    if (btn.dataset.multi === "1") {
      const arr = draft[key];
      const i = arr.indexOf(v);
      if (i >= 0) arr.splice(i, 1); else arr.push(v);
      // keep accounts in the standard order
      if (key === "types") arr.sort((a, b) => TYPES.indexOf(a) - TYPES.indexOf(b));
      btn.setAttribute("aria-pressed", String(i < 0));
      errorMsg = "";
      dlg.querySelector(".wiz-err").textContent = "";
      refreshLive();
      return;
    }
    draft[key] = v;
    if (key === "income" && v === "state") { draft.otherIncome = 12000; draft.otherIncomeAge = 67; }
    if (key === "income" && v === "other" && draft.otherIncome === 12000) { draft.otherIncome = ""; }
    errorMsg = "";
    const { step } = current();
    if (step.autoAdvance && step.autoAdvance(v)) {
      btn.closest(".wiz-choices").querySelectorAll(".wiz-choice").forEach((b) => b.setAttribute("aria-checked", String(b === btn)));
      setTimeout(() => go(+1), 220);
    } else {
      render(); // reveals follow-up fields (amount, age…)
      const follow = dlg.querySelector(".wiz-row input");
      if (follow) { follow.focus(); follow.select(); }
    }
  }

  function onClick(ev) {
    const choice = ev.target.closest("[data-choice]");
    if (choice) return pick(choice);
    const chip = ev.target.closest("[data-chip]");
    if (chip) {
      draft[chip.dataset.chip] = +chip.dataset.v;
      const inp = dlg.querySelector(`input[data-k="${chip.dataset.chip}"]`);
      if (inp) { inp.value = chip.dataset.v; inp.focus(); } // so Enter moves on
      errorMsg = "";
      refreshLive();
      return;
    }
    if (ev.target.closest("[data-export]")) api().exportPlan();
  }

  function onKey(ev) {
    // Enter continues; on pick-several tiles Space toggles and Enter still moves on
    const onMulti = ev.target.closest('.wiz-choice[data-multi="1"]');
    if (ev.key === "Enter" && !ev.shiftKey && (onMulti || !ev.target.closest("button"))) {
      ev.preventDefault();
      go(+1);
      return;
    }
    // A, B, C… pick answers, quiz-style (not while typing in a box)
    if (ev.target.tagName === "INPUT" || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    const i = LETTERS.indexOf(ev.key.toUpperCase());
    if (ev.key.length === 1 && i >= 0) {
      const btn = dlg.querySelectorAll(".wiz-choice")[i];
      if (btn) { ev.preventDefault(); btn.focus(); pick(btn); }
    }
  }

  function go(dir) {
    const { list, step } = current();
    if (dir > 0) {
      const problem = step.valid ? step.valid() : "";
      if (problem) {
        errorMsg = problem;
        dlg.querySelector(".wiz-err").textContent = problem;
        const card = dlg.querySelector(".wiz-card");
        card.classList.remove("shake"); void card.offsetWidth; card.classList.add("shake");
        return;
      }
      if (step.final) return finish();
      at = Math.min(at + 1, list.length - 1);
    } else {
      at = Math.max(0, at - 1);
    }
    errorMsg = "";
    render(dir);
  }

  function finish() {
    const accounts = rawAccounts(draft);
    const settings = settingsFrom(draft);
    api().commitPlan(accounts, settings);
    draft = null;
    at = 0;
    close();
  }

  function open() {
    ensureDialog();
    if (!draft) { draft = freshDraft(); at = 0; }
    errorMsg = "";
    if (!dlg.open) dlg.showModal();
    document.body.classList.add("wiz-open");
    render();
  }
  function close() {
    if (dlg && dlg.open) dlg.close();
    document.body.classList.remove("wiz-open");
    const back = document.getElementById("wizardBtn");
    if (back) back.focus();
  }

  window.WealthWizard = { open, close };
})();
