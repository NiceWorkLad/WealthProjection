/*
 * Walkthrough: builds (or edits) a plan one question at a time, like a short quiz.
 * Answers go into a draft; nothing changes in the app until the last question.
 * Finishing opens the full-screen chart. The draft survives closing, so it resumes.
 *
 * Keyboard: Enter continues · A, B, C… pick · arrow keys move between answers
 * (and through the questions when nothing is selected) · the dot timeline at the
 * top can be clicked, dragged, or moved with ← → when focused.
 *
 * Needs window.WealthEngine, window.WealthIcons and window.WealthApp (from app.js).
 */
(function () {
  "use strict";
  const E = window.WealthEngine;
  const ico = window.WealthIcons.ico;

  const TYPES = ["isa", "cashisa", "lisa", "pension", "sipp", "gia", "cash", "crypto", "property", "custom"];
  const TYPE_ICON = {
    isa: "piggy-bank", cashisa: "coins", lisa: "key-round", pension: "briefcase", sipp: "landmark", gia: "trending-up",
    cash: "banknote", crypto: "bitcoin", property: "building-2", custom: "shapes",
  };
  const TYPE_BLURB = {
    isa: "Tax-free investing. Take money out any time.",
    cashisa: "Tax-free interest on your savings.",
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
    lisa: "You can pay in up to £4,000 a year (part of your £20,000 ISA allowance) and get a 25% bonus, until you're 50. You must open it before 40. If it's for a house, you'll pick that later.",
    pension: "Count everything going in each month: your payments, your employer's, and tax relief. Afterwards, in Your plan, you can set it as a % of your salary instead, and the tax relief is worked out for you.",
    sipp: "Enter what you pay in yourself. Basic-rate tax relief (25% on top) is added for you.",
    crypto: "The growth rate is a guess: prices swing a lot, so try a cautious one.",
    property: "Counts towards your net worth but isn't sold to pay for retirement.",
    cash: "Savings rates change. 3.5% is a fair middle guess.",
    isa: "7% a year is a common long-run guess for a global index fund. All your ISAs share one £20,000 a year allowance.",
    cashisa: "All your ISAs share one £20,000 a year allowance. From April 2027, under-65s can put up to £12,000 of it in cash.",
    gia: "Growth is a long-run guess before tax. 7% is common for a global index fund.",
  };
  // the same hints for the partner's own accounts ({N} is their name, or "Your partner")
  const TYPE_HINT_P2 = {
    lisa: "{N} can pay in up to £4,000 a year (part of their own £20,000 ISA allowance) and get a 25% bonus, until they're 50. It must be opened before 40. If it's for a house, you'll pick that later.",
    pension: "Count everything going in each month: their payments, their employer's, and tax relief. Afterwards, in Your plan, you can set it as a % of their salary instead, and the tax relief is worked out for you.",
    sipp: "Enter what they pay in themselves. Basic-rate tax relief (25% on top) is added for them.",
    isa: "7% a year is a common long-run guess for a global index fund. {N}'s ISAs share their own £20,000 a year allowance.",
    cashisa: "{N}'s ISAs share their own £20,000 a year allowance. From April 2027, under-65s can put up to £12,000 of it in cash.",
  };
  const JOINTABLE = new Set(["gia", "cash", "crypto", "property", "custom"]);
  const SCALE_ICON = { average: "trending-up", steady: "landmark", hospitality: "coins", trades: "briefcase", tech: "rocket", professional: "building-2", flat: "ban", custom: "sliders-horizontal" };
  const GOAL_ICON = { lean: "piggy-bank", fire: "flame", chubby: "coins", fat: "sparkles", barista: "briefcase", coast: "sun", none: "calendar" };

  let draft = null;
  let at = 0;          // index into the current step list
  let maxReached = 0;  // furthest step visited: the timeline lets you jump up to here
  let dlg = null;
  let errorMsg = "";
  let keyN = 1;
  const api = () => window.WealthApp;
  const fmt = (v) => api().fmt(v);
  const cur = () => api().currency();
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (v) => (v === "" || v === null || v === undefined || !Number.isFinite(+v) ? null : +v);
  const blank = (v) => v === "" || v === null || v === undefined;

  // ---------- drafts ----------
  function freshDraft() {
    const s = api().state().settings;
    const age = num(s.currentAge) ?? 30;
    return {
      edit: false,
      couple: null, name1: "", name2: "", age2: age, pay2: "", scale2: null, customGrowth2: 3, otherIncome2: 12000, otherIncomeAge2: 67,
      currentAge: age, endAge: num(s.endAge) ?? 95, endMode: s.endMode === "forever" ? "forever" : "age",
      pay: "", scale: null, customGrowth: 3, followPay: null,
      annualSpend: num(s.annualSpend) ?? 25000,
      income: null, otherIncome: 12000, otherIncomeAge: 67,
      accounts: [],
      home: null, buyAge: age + 3, price: 250000, houseGrowth: 3, depositFrom: [], extraDeposit: 0,
      rate: 4.5, termYears: 25, payMode: "term", payment: "", value: 250000, loan: 0, overpay: "", overpayYears: "",
      goal: null, leanSpend: "", chubbySpend: "", fatSpend: "", baristaIncome: 12000, baristaUntil: 67, coastAge: 60,
      retire: null, retireAge: Math.max(age + 1, 55),
    };
  }

  /** The current plan, as walkthrough answers (for "go through my plan"). */
  function draftFromState() {
    const st = api().state();
    const s = st.settings;
    const h = s.home || {};
    const inc = s.income || {};
    const f = s.fire || {};
    const age = num(s.currentAge) ?? 30;
    const accounts = st.accounts.map((a) => ({
      k: "a" + a.id, id: a.id, type: a.type, name: a.name, owner: a.owner || "p1",
      balance: a.balance, monthly: a.monthly, growth: a.growth, orig: JSON.parse(JSON.stringify(a)),
    }));
    let home = "none";
    if (h.enabled) home = blank(h.buyAge) || +h.buyAge <= age ? "own" : "buy";
    const other = +s.otherIncome || 0;
    const c = s.couple || {};
    const c2 = c.income2 || {};
    return {
      edit: true,
      couple: !!c.enabled, name1: c.name1 || "", name2: c.name2 || "", age2: num(c.age2) ?? age,
      pay2: c2.pay ?? "", scale2: c2.scale || "average", customGrowth2: c2.customGrowth ?? 3,
      otherIncome2: num(c.otherIncome2) ?? 12000, otherIncomeAge2: num(c.otherIncomeAge2) ?? 67,
      currentAge: age, endAge: num(s.endAge) ?? 95, endMode: s.endMode === "forever" ? "forever" : "age",
      pay: inc.pay ?? "", scale: inc.scale || "average", customGrowth: inc.customGrowth ?? 3, followPay: !!inc.followPay,
      annualSpend: num(s.annualSpend) ?? 25000,
      income: other > 0 ? (other === 12000 && +s.otherIncomeAge === 67 ? "state" : "other") : "none",
      otherIncome: other || 12000, otherIncomeAge: num(s.otherIncomeAge) ?? 67,
      accounts,
      home,
      buyAge: home === "buy" ? +h.buyAge : age + 3, price: num(h.price) ?? 250000, houseGrowth: num(h.growth) ?? 3,
      depositFrom: home === "buy" ? accounts.filter((e) => api().paysDeposit(e.orig)).map((e) => e.k) : [],
      extraDeposit: num(h.extraDeposit) ?? 0,
      rate: num(h.rate) ?? 4.5, termYears: num(h.termYears) ?? 25,
      payMode: home === "own" ? "payment" : h.payMode || "term",
      payment: home === "own" ? (h.payMode === "payment" && +h.payment > 0 ? +h.payment : Math.round(api().homePayment()) || "") : h.payment || "",
      value: num(h.price) ?? 250000, loan: num(h.loan) ?? 0,
      overpay: +h.overpay > 0 ? +h.overpay : "", overpayYears: h.overpayYears ?? "",
      goal: st.ui.fireGoal || "fire",
      leanSpend: f.leanSpend ?? "", chubbySpend: f.chubbySpend ?? "", fatSpend: f.fatSpend ?? "",
      baristaIncome: f.baristaIncome ?? 12000, baristaUntil: f.baristaUntil ?? 67, coastAge: f.coastAge ?? 60,
      retire: s.retireMode === "spa" && st.ui.fireGoal === "none" ? null : s.retireMode || "auto", retireAge: num(s.retireAge) ?? Math.max(age + 1, 55),
    };
  }

  // ---------- turning the draft into a plan ----------
  function rawAccounts(d) {
    return d.accounts.map((e) => {
      const P = E.PRESETS[e.type] || E.PRESETS.custom;
      const base = e.orig ? { ...e.orig } : {
        type: e.type, name: e.name || P.label, fee: P.fee, contribGrowth: 0,
        bonus: P.bonus, bonusCap: P.bonusCap ?? "", stopAge: P.stopAge ?? "", accessAge: P.accessAge ?? "",
        earlyPenalty: P.earlyPenalty, includeInDrawdown: P.includeInDrawdown,
        cashOutAge: "", cashOutAmount: "", cashOutPct: "", cashOutToHome: P.cashOutToHome,
      };
      const a = { ...base, balance: num(e.balance) ?? 0, monthly: num(e.monthly) ?? 0, growth: num(e.growth) ?? (e.orig ? e.orig.growth : P.growth) };
      a.owner = d.couple ? e.owner || "p1" : "p1";
      if (!e.orig) a.name = accName(e);
      const off = d.couple && a.owner === "p2" ? (num(d.age2) ?? d.currentAge) - d.currentAge : 0;
      const forHome = d.home === "buy" && d.depositFrom.includes(e.k);
      if (forHome) {
        a.cashOutToHome = true; a.cashOutAge = d.buyAge + off;
        // keep a share or amount already chosen in Your plan
        if (!(e.orig && api().paysDeposit(e.orig))) { a.cashOutAmount = ""; a.cashOutPct = ""; }
      }
      else if (e.orig && api().paysDeposit(e.orig)) { a.cashOutToHome = P.cashOutToHome; a.cashOutAge = ""; a.cashOutAmount = ""; a.cashOutPct = ""; }
      return a;
    });
  }
  function settingsFrom(d) {
    const st = api().state().settings;
    const home = d.home === "buy"
      ? { enabled: true, buyAge: d.buyAge, price: num(d.price) ?? 0, growth: num(d.houseGrowth) ?? 3, extraDeposit: num(d.extraDeposit) ?? 0,
          loan: 0, rate: num(d.rate) ?? 4.5, termYears: num(d.termYears) ?? 25, payMode: "term", lastBuyAge: d.buyAge,
          overpay: num(d.overpay) ?? 0, overpayYears: d.overpayYears ?? "" }
      : d.home === "own"
        ? { enabled: true, buyAge: "", price: num(d.value) ?? 0, growth: num(d.houseGrowth) ?? 3,
            loan: num(d.loan) ?? 0, rate: num(d.rate) ?? 4.5, termYears: num(d.termYears) ?? 25,
            payMode: num(d.loan) > 0 ? "payment" : "term", payment: num(d.payment) ?? 0,
            overpay: num(d.overpay) ?? 0, overpayYears: d.overpayYears ?? "" }
        : { enabled: false };
    return {
      swr: d.edit ? st.swr : 4, inflation: d.edit ? st.inflation : 2.5,
      currentAge: d.currentAge, endAge: d.endAge, endMode: d.endMode === "forever" ? "forever" : "age", annualSpend: num(d.annualSpend) ?? 0,
      otherIncome: d.income === "none" ? 0 : num(d.otherIncome) ?? 0,
      otherIncomeAge: d.income === "none" ? "" : d.otherIncomeAge,
      retireMode: d.goal === "none" ? "spa" : d.retire || "auto", retireAge: d.retireAge,
      home,
      income: { pay: d.pay, scale: d.scale || "average", customGrowth: d.customGrowth, followPay: d.followPay !== false },
      couple: {
        enabled: !!d.couple, name1: d.name1 || "", name2: d.name2 || "", age2: d.couple ? d.age2 : "",
        otherIncome2: d.couple && d.income !== "none" ? num(d.otherIncome2) ?? 0 : 0, otherIncomeAge2: d.otherIncomeAge2,
        income2: { pay: d.pay2, scale: d.scale2 || "average", customGrowth: d.customGrowth2 },
      },
      fire: {
        leanSpend: d.leanSpend, chubbySpend: d.chubbySpend, fatSpend: d.fatSpend,
        baristaIncome: d.baristaIncome, baristaUntil: d.baristaUntil, coastAge: d.coastAge,
      },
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
  function input(attrs, label, value, opts = {}) {
    return `<label class="wiz-field${opts.big ? " big" : ""}">
      <span class="wiz-label">${esc(label)}${opts.note ? ` <small>${esc(opts.note)}</small>` : ""}</span>
      <span class="wiz-input${opts.money ? " money" : ""}">${opts.money ? `<span class="cur">${esc(cur())}</span>` : ""}
        <input type="number" inputmode="decimal" ${attrs} value="${esc(value ?? "")}" ${opts.min !== undefined ? `min="${opts.min}"` : ""} ${opts.max !== undefined ? `max="${opts.max}"` : ""} step="${opts.step || 1}" ${opts.placeholder !== undefined ? `placeholder="${esc(opts.placeholder)}"` : ""}>
        ${opts.suffix ? `<span class="suf">${esc(opts.suffix)}</span>` : ""}</span>
    </label>`;
  }
  const numberInput = (key, label, opts = {}) => input(`data-k="${key}"`, label, draft[key], opts);
  const accInput = (e, field, label, opts = {}) => input(`data-acc="${e.k}" data-f="${field}"`, label, e[field], opts);
  function chips(key, values, label = (v) => v) {
    return `<div class="wiz-chips" role="radiogroup">${values.map((v) => `<button type="button" class="wiz-chip" data-chip="${key}" data-v="${v}" role="radio" aria-checked="${String(+draft[key] === +v)}">${esc(label(v))}</button>`).join("")}</div>`;
  }
  const LETTERS = "ABCDEFGHI";
  function choices(key, list, multi) {
    const sel = multi ? (Array.isArray(draft[key]) ? draft[key] : []) : [draft[key]];
    return `<div class="wiz-choices${list.length > 4 ? " many" : ""}" role="${multi ? "group" : "radiogroup"}">${list.map((c, i) => {
      const on = c.on !== undefined ? c.on : sel.includes(c.v);
      return `<button type="button" class="wiz-choice" data-choice="${key}" data-v="${c.v}" data-multi="${multi ? 1 : 0}" ${multi ? `aria-pressed="${on}"` : `role="radio" aria-checked="${on}"`}>
        <span class="key" aria-hidden="true">${LETTERS[i] || ""}</span>
        ${c.icon ? ico(c.icon, "ci") : ""}
        <span class="ct"><b>${esc(c.title)}${c.badge ? ` <span class="wiz-badge">${esc(c.badge)}</span>` : ""}</b>${c.desc ? `<span>${esc(c.desc)}</span>` : ""}</span>
        <span class="tick" aria-hidden="true">${ico("check")}</span>
      </button>`;
    }).join("")}</div>`;
  }
  const live = (html) => `<div class="wiz-live" aria-live="polite">${html}</div>`;
  const n1 = () => (draft.name1 || "").trim() || "You";
  const n2 = () => (draft.name2 || "").trim() || "your partner";
  const N2 = () => (draft.name2 || "").trim() || "Your partner";
  const possOf = (n) => (n === "You" ? "Your" : /^your partner$/i.test(n) ? "Your partner's" : n.endsWith("s") ? `${n}'` : `${n}'s`);
  const ownerPoss = (o) => (o === "p2" ? possOf(N2()) : o === "joint" ? "Joint" : "Your");
  /** The hint under an account's question, in the owner's words for a couple. */
  function accHint(e) {
    if (!draft.couple) return TYPE_HINT[e.type] || "";
    if (e.owner === "p2" && TYPE_HINT_P2[e.type]) return TYPE_HINT_P2[e.type].replace(/\{N\}/g, N2());
    const h = TYPE_HINT[e.type] || "";
    return ISA_TYPES.has(e.type) && e.owner !== "joint" ? `${h} ${N2()} has a separate allowance.` : h;
  }
  function accName(e) {
    const label = (E.PRESETS[e.type] || E.PRESETS.custom).label;
    if (!draft.couple || !e.owner || e.owner === "p1") return label;
    return e.owner === "joint" ? `Joint ${label.charAt(0).toLowerCase()}${label.slice(1)}` : `${possOf(N2())} ${label}`;
  }
  function textInput(key, label, opts = {}) {
    return `<label class="wiz-field"><span class="wiz-label">${esc(label)}${opts.note ? ` <small>${esc(opts.note)}</small>` : ""}</span>
      <span class="wiz-input"><input type="text" data-k="${key}" data-text="1" value="${esc(draft[key] || "")}" maxlength="20" placeholder="${esc(opts.placeholder || "")}" autocomplete="off"></span></label>`;
  }
  const countType = (t) => draft.accounts.filter((e) => e.type === t).length;

  // ---------- the questions ----------
  function steps() {
    const d = draft;
    const list = [];
    const own = api().hasOwnPlan();
    list.push({
      key: "welcome", sec: "", kicker: d.edit ? "Walkthrough · your plan" : "Walkthrough",
      title: d.edit ? "Let's go through your plan" : "Let's build your plan",
      sub: d.edit ? "Your answers are filled in. Change anything as you go: the bits the walkthrough doesn't ask about (fees, groups, colours) are kept."
        : "A few quick questions, one at a time. Rough numbers are fine: you can fine-tune everything afterwards.",
      body: () => `<ul class="wiz-list">
            <li>${ico(d.couple ? "users" : "user")}<span>${d.couple ? "<b>You both</b>: your ages and pay" : "<b>You</b>: your age and your pay"}</span></li>
            <li>${ico("wallet")}<span><b>Your money</b>: spending, income later on, and your accounts</span></li>
            <li>${ico("house")}<span><b>Your home</b>, if you have or want one</span></li>
            <li>${ico("flame")}<span><b>Your FIRE goal</b> and when to stop working</span></li>
          </ul>
          ${own && !d.edit ? `<div class="wiz-note">${ico("info")}<span>You already have a plan. <button type="button" class="linkish" data-load-plan>Go through your plan instead</button>, or carry on to start a new one (it replaces yours when you finish).</span></div>` : ""}
          ${d.edit ? `<div class="wiz-note">${ico("info")}<span>Or <button type="button" class="linkish" data-new-plan>start a new plan from scratch</button>.</span></div>` : ""}`,
      next: "Start",
    });

    // You (and your partner)
    list.push({
      key: "who", sec: "You", title: "Who's this plan for?",
      sub: "As a couple, each of you has your own age, pay and pension, and accounts can be yours, theirs or joint.",
      body: () => choices("couple", [
        { v: "solo", icon: "user", title: "Just me", on: d.couple === false },
        { v: "couple", icon: "users", title: "Me and my partner", desc: "One household, two people", on: d.couple === true },
      ]),
      autoAdvance: () => true,
      valid: () => (d.couple === null ? "Pick one." : ""),
    });
    if (d.couple) {
      list.push({
        key: "names", sec: "You", title: "What are your names?",
        sub: "Optional: they're just used for labels like \"Sam's pension\".",
        body: () => `<div class="wiz-row">${textInput("name1", "Your name", { placeholder: "You" })}${textInput("name2", "Your partner's name", { placeholder: "Partner" })}</div>`,
      });
    }
    list.push({
      key: "age", sec: "You", title: d.couple ? "How old are you both?" : "How old are you?",
      body: () => d.couple
        ? `<div class="wiz-row">${numberInput("currentAge", n1() === "You" ? "You" : n1(), { min: 16, max: 90, suffix: "years old" })}${numberInput("age2", N2(), { min: 16, max: 100, suffix: "years old" })}</div>`
        : numberInput("currentAge", "Age", { min: 16, max: 90, big: true, suffix: "years old" }),
      valid: () => (!(d.currentAge >= 16 && d.currentAge <= 90) ? "Enter an age between 16 and 90."
        : d.couple && !(d.age2 >= 16 && d.age2 <= 100) ? `Enter ${possOf(N2()).toLowerCase() === "your partner's" ? "your partner's" : possOf(N2())} age.` : ""),
    });
    list.push({
      key: "horizon", sec: "You", title: "How long should your money last?",
      sub: d.couple ? `Until you reach this age (your age, not ${possOf(n2()) === "Your partner's" ? "your partner's" : possOf(n2())}). Plan long: it's safer to have money left over.`
        : "The plan checks your money lasts to this age. Plan long: it's safer to have money left over.",
      body: () => choices("endMode", [
        { v: "age", icon: "calendar", title: "To an age", desc: "Pick how long it needs to last", on: d.endMode !== "forever" },
        { v: "forever", icon: "infinity", title: "Forever", desc: "Never runs out: it mustn't still be shrinking by 110", on: d.endMode === "forever" },
      ]) + (d.endMode === "forever" ? ""
        : chips("endAge", [85, 90, 95, 100], (v) => `To ${v}`) + numberInput("endAge", "Or type an age", { min: 40, max: 110, suffix: "years old" })),
      autoAdvance: (v) => v === "forever",
      valid: () => (d.endMode === "forever" || (d.endAge > d.currentAge + 1 && d.endAge <= 110) ? "" : `Pick an age between ${d.currentAge + 2} and 110.`),
    });

    // Income
    list.push({
      key: "pay", sec: "Income", title: d.couple ? "What do you each take home?" : "What's your take-home pay?",
      sub: d.couple ? "After tax, per year, for each of you. It's used for your savings rate, and each of you can have your savings rise with your own pay. Leave a box blank if you'd rather not say."
        : "After tax, per year. It's used for your savings rate and to grow your savings as your pay rises. Leave it blank if you'd rather not say.",
      body: () => (d.couple
        ? `<div class="wiz-row">${numberInput("pay", n1() === "You" ? "You, per year" : `${n1()}, per year`, { money: true, min: 0, step: 500, placeholder: "0" })}${numberInput("pay2", `${N2()}, per year`, { money: true, min: 0, step: 500, placeholder: "0" })}</div>`
        : numberInput("pay", "Per year", { money: true, min: 0, step: 500, big: true, placeholder: "0" })) + live(payLive()),
      live: payLive,
      valid: () => (blank(d.pay) || +d.pay >= 0 ? "" : "Enter a yearly amount, or leave it blank."),
    });
    list.push({
      key: "scale", sec: "Income", title: d.couple ? "How do you expect your own pay to grow?" : "How do you expect your pay to grow?",
      sub: "Pick the closest. These are rough guides, not forecasts.",
      body: () => choices("scale", Object.entries(E.PAY_SCALES).map(([k, p]) => ({ v: k, icon: SCALE_ICON[k], title: p.label, desc: p.note }))) +
        (d.scale === "custom" ? `<div class="wiz-row narrow">${numberInput("customGrowth", "Rise each year", { step: 0.1, suffix: "%" })}</div>` : ""),
      autoAdvance: (v) => v !== "custom",
      valid: () => (d.scale ? "" : "Pick one."),
    });
    if (d.couple) {
      list.push({
        key: "scale2", sec: "Income", title: `And ${possOf(n2()) === "Your partner's" ? "your partner's" : possOf(n2())} pay?`,
        sub: "Pick the closest for them.",
        body: () => choices("scale2", Object.entries(E.PAY_SCALES).map(([k, p]) => ({ v: k, icon: SCALE_ICON[k], title: p.label, desc: p.note }))) +
          (d.scale2 === "custom" ? `<div class="wiz-row narrow">${numberInput("customGrowth2", "Rise each year", { step: 0.1, suffix: "%" })}</div>` : ""),
        autoAdvance: (v) => v !== "custom",
        valid: () => (d.scale2 ? "" : "Pick one."),
      });
    }
    list.push({
      key: "follow", sec: "Income", title: "Should your savings rise with your pay?",
      sub: d.couple ? "If one of you gets a 5% pay rise, what goes into that person's accounts each month goes up 5% too (joint accounts follow yours). It's the easiest way to save more without noticing."
        : "If your pay goes up 5%, what you put in each month goes up 5% too. It's the easiest way to save more without noticing.",
      body: () => choices("followPay", [
        { v: "yes", icon: "trending-up", title: d.couple ? "Yes, save more as we earn more" : "Yes, save more as I earn more", desc: "Recommended", on: d.followPay === true },
        { v: "no", icon: "ban", title: d.couple ? "No, keep our savings the same" : "No, keep my savings the same", desc: "Each account keeps its own setting", on: d.followPay === false },
      ]),
      autoAdvance: () => true,
      valid: () => (d.followPay === null ? "Pick one." : ""),
    });

    // Spending & later income
    list.push({
      key: "spend", sec: "Spending", title: d.couple ? "Once you both stop working, what will you spend a year?" : "Once you stop working, what will you spend a year?",
      sub: d.couple ? "For the whole household, in today's money, not counting a mortgage. What you spend together now is a good start."
        : "In today's money, not counting a mortgage. What you spend now is a good start.",
      body: () => chips("annualSpend", [15000, 20000, 25000, 30000, 40000], (v) => `${cur()}${v / 1000}k`) +
        numberInput("annualSpend", "Per year", { money: true, min: 0, step: 500, big: true }) + live(spendLive()),
      live: spendLive,
      valid: () => (num(d.annualSpend) !== null && d.annualSpend >= 0 ? "" : "Enter a yearly amount."),
    });
    list.push({
      key: "income", sec: "Spending", title: d.couple ? "Will either of you get any income later on?" : "Will you get any income later on?",
      sub: "Money that arrives without touching your savings, like the State Pension.",
      body: () => choices("income", [
        { v: "state", icon: "landmark", title: d.couple ? "The State Pension, for both of us" : "The State Pension", desc: `About ${cur()}12,000 a year ${d.couple ? "each, from 67" : "from 67"}` },
        { v: "other", icon: "coins", title: "Something else", desc: "A final-salary pension, rent…" },
        { v: "none", icon: "ban", title: "None, leave it out", desc: "The cautious option" },
      ]) + (d.income === "other" || d.income === "state"
        ? `<div class="wiz-row">${numberInput("otherIncome", d.couple ? `${n1() === "You" ? "Yours" : n1()}: a year` : "How much a year", { money: true, min: 0, step: 100, note: "today's money" })}${numberInput("otherIncomeAge", d.couple ? "From your age" : "From age", { min: 18, max: 110 })}</div>` +
          (d.couple ? `<div class="wiz-row">${numberInput("otherIncome2", `${N2()}: a year`, { money: true, min: 0, step: 100, note: "today's money" })}${numberInput("otherIncomeAge2", `From ${possOf(n2()) === "Your partner's" ? "their" : possOf(n2())} age`, { min: 18, max: 110 })}</div>` : "")
        : ""),
      autoAdvance: (v) => v === "none",
      valid: () => (!d.income ? "Pick one." : d.income !== "none" && !(d.otherIncome > 0) ? "Enter how much a year." : ""),
    });

    // Accounts
    list.push({
      key: "accounts", sec: "Accounts", title: d.couple ? "Which of these do either of you have, or plan to open?" : "Which of these do you have, or plan to open?",
      sub: d.edit ? "Your accounts are ticked. Untick one to remove it, tick a new one to add it."
        : d.couple ? "Pick all that apply between you. Next you'll say whose they are, then fill each one in." : "Pick all that apply. You'll fill each one in next.",
      body: () => choices("types", TYPES.map((t) => {
        const n = countType(t);
        return { v: t, icon: TYPE_ICON[t], title: E.PRESETS[t].label, desc: n > 1 ? `You have ${n} of these${d.couple ? " between you" : ""}` : TYPE_BLURB[t], on: n > 0 };
      }), true),
      valid: () => (d.accounts.length ? "" : "Pick at least one, even if it's just cash savings."),
    });
    if (d.couple && d.accounts.length) {
      list.push({
        key: "whose", sec: "Accounts", title: "Whose are they?",
        sub: "Tick everyone who has one. ISAs and pensions always belong to one person; savings and investments can be joint.",
        body: () => whoseBody(),
        valid: () => (d.accounts.length ? "" : "Every account needs an owner."),
      });
    }
    d.accounts.forEach((e, i) => {
      const P = E.PRESETS[e.type] || E.PRESETS.custom;
      const title = e.orig ? e.name : d.couple ? `${ownerPoss(e.owner || "p1")} ${e.owner === "joint" ? P.label.charAt(0).toLowerCase() + P.label.slice(1) : P.label}` : `Your ${P.label}`;
      list.push({
        key: "acc-" + e.k, sec: "Accounts", kicker: `Account ${i + 1} of ${d.accounts.length}`, title: e.orig ? `Your ${e.name}`.replace(/^Your (.+'s )/, "$1") : title, icon: TYPE_ICON[e.type],
        sub: accHint(e),
        body: () => `<div class="wiz-row">${accInput(e, "balance", "In it now", { money: true, step: 100, placeholder: "0" })}${accInput(e, "monthly", "Paid in each month", { money: true, step: 10, placeholder: "0" })}</div>
          <div class="wiz-row narrow">${accInput(e, "growth", "Growth a year", { suffix: "%", step: 0.1, placeholder: String(P.growth), note: "optional" })}</div>` + (ISA_TYPES.has(e.type) ? live(isaLive(e)) : ""),
        live: ISA_TYPES.has(e.type) ? () => isaLive(e) : undefined,
      });
    });

    // Home
    list.push({
      key: "home", sec: "Home", title: "Do you own a home, or plan to buy one?",
      body: () => choices("home", [
        { v: "buy", icon: "key-round", title: d.couple ? "We're planning to buy" : "I'm planning to buy", desc: d.couple ? "The deposit and mortgage are worked out on both your incomes" : "We'll work out the deposit and mortgage" },
        { v: "own", icon: "house", title: d.couple ? "We own one" : "I own one", desc: "With or without a mortgage" },
        { v: "none", icon: "ban", title: "Neither, for now", desc: "Renting or living with family" },
      ]),
      autoAdvance: () => true,
      valid: () => (d.home ? "" : "Pick one."),
    });
    if (d.home === "buy") {
      list.push({
        key: "buy-when", sec: "Home", title: "When, and roughly how much?",
        body: () => `<div class="wiz-row">${numberInput("buyAge", d.couple ? "Buy at your age" : "Buy at age", { min: d.currentAge + 1, max: d.endAge - 1 })}${numberInput("price", "House price", { money: true, min: 0, step: 5000, note: "today's money" })}</div>
          ${chips("price", [150000, 200000, 250000, 300000, 400000], (v) => `${cur()}${v / 1000}k`)}`,
        valid: () => (d.buyAge > d.currentAge && d.buyAge < d.endAge ? (d.price > 0 ? "" : "Enter a house price.") : `Pick an age between ${d.currentAge + 1} and ${d.endAge - 1}.`),
      });
      const usable = d.accounts.filter((e) => {
        const P = E.PRESETS[e.type] || E.PRESETS.custom;
        const off = d.couple && e.owner === "p2" ? (num(d.age2) ?? d.currentAge) - d.currentAge : 0;
        const access0 = e.orig ? num(e.orig.accessAge) : P.accessAge;
        const access = access0 === null || access0 === undefined ? access0 : access0 - off;
        const penalty = e.orig ? +e.orig.earlyPenalty : P.earlyPenalty;
        const spendable = e.orig ? e.orig.includeInDrawdown !== false : P.includeInDrawdown !== false;
        return spendable && !(access && access > d.buyAge && !(penalty > 0));
      });
      list.push({
        key: "buy-deposit", sec: "Home", title: "What will pay the deposit?",
        sub: d.couple ? "Tick the accounts you'll empty when you buy, from either of you. A Lifetime ISA is made for this, and you can each use one."
          : "Tick the accounts you'll empty when you buy. A Lifetime ISA is made for this.",
        body: () => (usable.length
          ? choices("depositFrom", usable.map((e) => ({ v: e.k, icon: TYPE_ICON[e.type], title: e.orig ? e.name : accName(e) })), true)
          : `<p class="wiz-sub">None of your accounts can be used by then, so the deposit comes from cash.</p>`) +
          numberInput("extraDeposit", "Plus cash from elsewhere", { money: true, min: 0, step: 500, note: "today's money" }) + live(depositLive()),
        live: depositLive,
      });
      list.push({
        key: "buy-mortgage", sec: "Home", title: "And the mortgage?",
        sub: "Typical rates are around 4 to 5%. 25 years is the usual term.",
        body: () => `<div class="wiz-row">${numberInput("rate", "Interest rate", { min: 0, max: 15, step: 0.05, suffix: "%" })}${numberInput("termYears", "Term", { min: 1, max: 40, suffix: "years" })}</div>` + overpayRow() + live(mortgageLive()),
        live: mortgageLive,
        valid: () => (d.termYears >= 1 ? "" : "Enter a term in years."),
      });
    } else if (d.home === "own") {
      list.push({
        key: "own-house", sec: "Home", title: "Tell us about your home",
        body: () => `<div class="wiz-row">${numberInput("value", "Worth about", { money: true, min: 0, step: 5000 })}${numberInput("loan", "Mortgage left", { money: true, min: 0, step: 1000, note: "0 if none" })}</div>`,
        valid: () => (d.value > 0 ? "" : "Roughly what is it worth?"),
      });
      if (num(d.loan) > 0) {
        list.push({
          key: "own-mortgage", sec: "Home", title: "Your mortgage payments",
          sub: "It's on your statement or banking app.",
          body: () => `<div class="wiz-row">${numberInput("payment", "Monthly payment", { money: true, min: 0, step: 10 })}${numberInput("rate", "Interest rate", { min: 0, max: 15, step: 0.05, suffix: "%" })}</div>` + overpayRow() + live(ownLive()),
          live: ownLive,
          valid: () => (d.payment > 0 ? "" : "Enter your monthly payment."),
        });
      }
    }

    // FIRE goal
    list.push({
      key: "goal", sec: "Goal", title: "What kind of FIRE are you aiming for?",
      sub: "It sets the target on your chart. You can compare all of them afterwards.",
      body: () => {
        const ft = goalTypes();
        const need = (k) => {
          const t = ft.find((x) => x.key === k);
          if (!t) return "";
          return k === "none" ? `About ${fmt(t.pot)} by ${t.retireAge}, giving ${fmt(t.safeIncome)} a year` : `Need ${fmt(t.number)}`;
        };
        const coast = ft.find((x) => x.key === "coast");
        const fit = coast && coast.fit;
        let types = E.FIRE_TYPES.slice();
        // a good fit for Coast FIRE: move it up, just after No FIRE, and say why
        if (fit === "now") types = [types[0], types.find((t) => t.key === "coast"), ...types.slice(1).filter((t) => t.key !== "coast")];
        return choices("goal", types.map((t) => ({
          v: t.key, icon: GOAL_ICON[t.key], title: t.name,
          badge: t.key === "coast" && fit === "now" ? "Good fit" : "",
          desc: t.key === "coast" && fit === "now" ? `You already have ${fmt(coast.number)} or more invested, enough to stop saving and let it grow to ${fmt(coast.fullNumber)} by ${coast.coastAge}.`
            : t.key === "coast" && fit === "close" ? `${t.blurb} You're ${Math.round(coast.progress * 100)}% of the way there. ${need(t.key)}`
            : `${t.blurb} ${need(t.key)}`,
        }))) + goalFollowUp() + live(goalLive());
      },
      live: goalLive,
      autoAdvance: (v) => v === "fire" || v === "none",
      valid: () => (d.goal ? "" : "Pick one."),
      next: d.goal === "none" ? (d.edit ? "Update my plan" : "Show my plan") : undefined,
      final: d.goal === "none",
    });

    // Stop working (No FIRE already means State Pension age)
    if (d.goal !== "none") list.push({
      key: "retire", sec: "Stop", title: d.couple ? "When would you both like to stop working?" : "When would you like to stop working?",
      sub: d.couple ? "The plan has you both stop at the same time. Ages here are yours." : undefined,
      body: () => choices("retire", [
        { v: "auto", icon: "rocket", title: d.couple ? "As early as our money allows" : "As early as my money allows", desc: "We'll find the earliest age that works" },
        { v: "fixed", icon: "calendar", title: "At a set age", desc: "Check whether it works" },
        { v: "spa", icon: "landmark", title: "At State Pension age", desc: "Normal retirement, no FIRE" },
        { v: "never", icon: "trending-up", title: "Not sure yet", desc: "Just show how it grows" },
      ]) + (d.retire === "fixed" ? `<div class="wiz-row narrow">${numberInput("retireAge", d.couple ? "Stop at your age" : "Stop at age", { min: d.currentAge + 1, max: d.endAge - 1 })}</div>` : ""),
      valid: () => (!d.retire ? "Pick one." : d.retire === "fixed" && !(d.retireAge > d.currentAge && d.retireAge < d.endAge) ? `Pick an age between ${d.currentAge + 1} and ${d.endAge - 1}.` : ""),
      next: d.edit ? "Update my plan" : "Show my plan",
      final: true,
    });
    return list;
  }

  // "Whose are they?": a row per account type with a toggle per person (and Joint where allowed)
  function whoseBody() {
    const d = draft;
    const types = TYPES.filter((t) => countType(t) > 0);
    const owners = (t) => [["p1", n1() === "You" ? "You" : n1()], ["p2", N2() === "Your partner" ? "Partner" : N2()]].concat(JOINTABLE.has(t) ? [["joint", "Joint"]] : []);
    return `<div class="wiz-whose" role="grid">${types.map((t) => `
      <div class="ww-row" role="row"><span class="ww-type">${ico(TYPE_ICON[t])}<b>${esc(E.PRESETS[t].label)}</b></span>
        <span class="ww-btns">${owners(t).map(([o, label]) => {
          const on = d.accounts.some((e) => e.type === t && (e.owner || "p1") === o);
          return `<button type="button" class="ww-btn" data-own-type="${t}" data-own="${o}" aria-pressed="${on}">${esc(label)}</button>`;
        }).join("")}</span></div>`).join("")}</div>`;
  }
  function toggleOwner(btn) {
    const t = btn.dataset.ownType, o = btn.dataset.own;
    const have = draft.accounts.filter((e) => e.type === t && (e.owner || "p1") === o);
    if (have.length) {
      // keep at least one owner per type: removing the last one is done on the previous page
      if (draft.accounts.filter((e) => e.type === t).length === have.length) {
        fail("Every account needs an owner. Untick the type on the previous page to remove it.");
        return;
      }
      const gone = new Set(have.map((e) => e.k));
      draft.accounts = draft.accounts.filter((e) => !gone.has(e.k));
      draft.depositFrom = draft.depositFrom.filter((k) => !gone.has(k));
    } else {
      draft.accounts.push({ k: "n" + keyN++, type: t, owner: o, name: "", balance: "", monthly: "", growth: "" });
      draft.accounts.sort((a, b) => (a.orig && b.orig ? 0 : a.orig ? -1 : b.orig ? 1 : TYPES.indexOf(a.type) - TYPES.indexOf(b.type) || ["p1", "p2", "joint"].indexOf(a.owner) - ["p1", "p2", "joint"].indexOf(b.owner)));
    }
    btn.setAttribute("aria-pressed", String(!have.length));
    errorMsg = "";
    dlg.querySelector(".wiz-err").textContent = "";
    paintTimeline(steps());
  }

  // ---------- live hints ----------
  function payLive() {
    const p = (num(draft.pay) || 0) + (draft.couple ? num(draft.pay2) || 0 : 0);
    return p > 0 ? `That's about <b>${esc(fmt(p / 12))}</b> a month${draft.couple ? " together" : ""}.` : "";
  }
  function spendLive() {
    const d = draft;
    if (!(d.annualSpend > 0)) return "";
    let s = `That's about <b>${esc(fmt(d.annualSpend / 12))}</b> a month. The classic FIRE number for it is <b>${esc(fmt(d.annualSpend / 0.04))}</b>.`;
    const pay = (num(d.pay) || 0) + (d.couple ? num(d.pay2) || 0 : 0);
    if (pay > 0) s += ` You take home <b>${esc(fmt(pay / 12))}</b> a month${d.couple ? " together" : ""} now.`;
    return s;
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
    const r = sim.rows.find((x) => x.age >= h.boughtAge - 1e-6) || sim.rows[0];
    let s = `Borrowing about <b>${esc(fmt(h.startLoan / r.inflationIndex))}</b> (today's money). Monthly payment: <b>${esc(fmt(h.payment))}</b>${h.paidOffAge !== null ? `, mortgage-free at <b>${Math.floor(h.paidOffAge)}</b>` : ""}.`;
    // compare with take-home in the first year after buying (both of you, for a couple), so both are in the same money
    const after = sim.rows.find((x) => x.age >= h.boughtAge + 1 - 1e-6);
    const payToday = (num(draft.pay) || 0) + (draft.couple ? num(draft.pay2) || 0 : 0);
    const together = draft.couple ? " together" : "";
    if (after && after.pay > 0) s += ` That's about ${Math.round(((h.payment * 12) / after.pay) * 100)}% of your take-home pay${together} then.`;
    else if (payToday > 0) s += ` That's about ${Math.round(((h.payment * 12) / payToday) * 100)}% of today's take-home pay${together}.`;
    return s;
  }
  function ownLive() {
    if (!(draft.payment > 0)) return "";
    const { sim } = preview(null);
    const h = sim.home;
    if (!h) return "";
    if (h.paymentTooLow) return `<span class="bad">That doesn't cover the interest, so the mortgage would never shrink.</span>`;
    return h.paidOffAge !== null ? `At that rate you'll be mortgage-free at <b>${Math.floor(h.paidOffAge)}</b>.` : "";
  }
  const overpayRow = () => `<div class="wiz-row">${numberInput("overpay", "Overpay a month", { money: true, min: 0, step: 25, placeholder: "0", note: "optional" })}${numberInput("overpayYears", "For the first", { min: 1, max: 40, suffix: "years", placeholder: "all", note: "blank = until paid off" })}</div>`;

  // ISA allowances while filling in accounts: per person, £20,000 across all ISAs, £4,000 into a LISA
  const ISA_TYPES = new Set(["isa", "cashisa", "lisa"]);
  function isaLive(e) {
    const d = draft;
    const owner = d.couple ? e.owner || "p1" : "p1";
    const mine = d.accounts.filter((x) => ISA_TYPES.has(x.type) && (d.couple ? x.owner || "p1" : "p1") === owner);
    const yearly = (x) => (+x.monthly || 0) * 12;
    const total = mine.reduce((t, x) => t + yearly(x), 0);
    const who = owner === "p2" ? possOf(N2()) : "Your";
    const out = [];
    if (e.type === "lisa" && yearly(e) > 4000 + 1) out.push(`That's ${esc(fmt(yearly(e)))} a year: the most you can pay into a Lifetime ISA is <b>£4,000</b> a year.`);
    if (e.type === "cashisa" && yearly(e) > 12000 + 1) out.push(`That's ${esc(fmt(yearly(e)))} a year: from April 2027, under-65s can put at most <b>£12,000</b> a year into cash ISAs.`);
    if (total > 20000 + 1) out.push(`${esc(who)} ISAs add up to ${esc(fmt(total))} a year, more than the <b>£20,000</b> allowance${d.couple ? " (each of you has your own)" : ""}.`);
    return out.length ? `<span class="bad">${out.join(" ")}</span> You can carry on; it's flagged on your plan, where you can ignore it.` : mine.length > 1 || e.type !== "isa" ? `${esc(who)} ISAs so far: ${esc(fmt(total))} of £20,000 a year.` : "";
  }

  function goalTypes() {
    try { return api().fireTypesFor(rawAccounts(draft), settingsFrom(draft)); } catch (_) { return []; }
  }
  function goalFollowUp() {
    const d = draft;
    const spend = +d.annualSpend || 0;
    if (d.goal === "lean") return `<div class="wiz-row narrow">${numberInput("leanSpend", "Lean budget a year", { money: true, step: 500, placeholder: Math.round(spend * 0.7), note: "blank = 70% of your spending" })}</div>`;
    if (d.goal === "chubby") return `<div class="wiz-row narrow">${numberInput("chubbySpend", "Chubby budget a year", { money: true, step: 500, placeholder: Math.round(spend * 1.5), note: "blank = 150%" })}</div>`;
    if (d.goal === "fat") return `<div class="wiz-row narrow">${numberInput("fatSpend", "Fat budget a year", { money: true, step: 1000, placeholder: Math.round(spend * 2), note: "blank = 200%" })}</div>`;
    if (d.goal === "barista") return `<div class="wiz-row">${numberInput("baristaIncome", "Part-time income a year", { money: true, step: 500, note: "today's money" })}${numberInput("baristaUntil", "Until age", { min: d.currentAge + 1, max: d.endAge })}</div>`;
    if (d.goal === "coast") return `<div class="wiz-row narrow">${numberInput("coastAge", "Coast until age", { min: d.currentAge + 1, max: d.endAge, note: "when you'd fully retire" })}</div>`;
    return "";
  }
  function goalLive() {
    if (!draft.goal) return "";
    const t = goalTypes().find((x) => x.key === draft.goal);
    if (!t) return "";
    if (t.key === "coast") return `You'd need <b>${esc(fmt(t.number))}</b> invested today to coast to <b>${esc(fmt(t.fullNumber))}</b> by ${t.coastAge}.`;
    if (t.key === "none") return `Working until <b>${t.retireAge}</b>, you'd have about <b>${esc(fmt(t.pot))}</b>, giving <b>${esc(fmt(t.safeIncome))}</b> a year with the State Pension: ${Math.round(t.progress * 100)}% of the ${esc(fmt(t.spend))} you plan to spend.`;
    return `You'd need <b>${esc(fmt(t.number))}</b> invested${t.reachedAge !== null && t.reachedAge !== undefined ? `, reached at about <b>${Math.floor(t.reachedAge)}</b> if you keep saving` : ""}.`;
  }

  // ---------- dialog ----------
  function ensureDialog() {
    if (dlg) return dlg;
    dlg = document.createElement("dialog");
    dlg.className = "wiz";
    dlg.setAttribute("aria-labelledby", "wizTitle");
    dlg.innerHTML = `
      <div class="wiz-top">
        <div class="wiz-line" role="slider" tabindex="0" aria-label="Questions: drag, click a dot, or use the arrow keys">
          <div class="wl-track"><div class="wl-fill"></div></div>
          <div class="wl-dots"></div>
          <div class="wl-secs" aria-hidden="true"></div>
        </div>
        <div class="wiz-meta"><span class="wiz-count"></span>
          <button type="button" class="linkish" data-restart>Start again</button>
          <button type="button" class="icon" data-close aria-label="Close the walkthrough">${ico("x")}</button>
        </div>
      </div>
      <div class="wiz-stage"><form class="wiz-card" novalidate></form></div>
      <div class="wiz-foot">
        <button type="button" class="btn" data-back>${ico("arrow-left")}Back</button>
        <span class="wiz-keys" aria-hidden="true">Enter to continue · A, B, C or arrow keys to pick</span>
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
    dlg.querySelector("[data-restart]").addEventListener("click", () => { draft = draft && draft.edit ? draftFromState() : freshDraft(); at = 0; maxReached = draft.edit ? 999 : 0; render(); });
    dlg.addEventListener("cancel", (ev) => { ev.preventDefault(); close(); });
    dlg.addEventListener("keydown", onKey);
    bindTimeline(dlg.querySelector(".wiz-line"));
    return dlg;
  }

  function current() {
    const list = steps();
    if (at >= list.length) at = list.length - 1;
    maxReached = Math.min(Math.max(maxReached, at), list.length - 1);
    return { list, step: list[at] };
  }

  // ---------- the dot timeline ----------
  function paintTimeline(list) {
    const line = dlg.querySelector(".wiz-line");
    const n = list.length - 1; // dots for the questions (not the welcome page)
    const pos = (i) => (n <= 1 ? 0 : ((i - 1) / (n - 1)) * 100);
    line.querySelector(".wl-fill").style.width = (at <= 1 ? 0 : pos(at)) + "%";
    line.querySelector(".wl-dots").innerHTML = list.slice(1).map((s, j) => {
      const i = j + 1;
      const cls = i === at ? "on" : i <= maxReached ? "done" : "";
      return `<span class="wl-dot ${cls}" style="left:${pos(i)}%" data-i="${i}" title="${esc(s.title || s.kicker || "")}"></span>`;
    }).join("");
    // section names under the line, at each section's first question
    const seen = new Set();
    line.querySelector(".wl-secs").innerHTML = list.map((s, i) => {
      if (!s.sec || seen.has(s.sec)) return "";
      seen.add(s.sec);
      return `<span class="${list[at] && list[at].sec === s.sec ? "on" : ""}" style="left:${pos(i)}%">${esc(s.sec)}</span>`;
    }).join("");
    line.setAttribute("aria-valuemin", "1");
    line.setAttribute("aria-valuemax", String(n));
    line.setAttribute("aria-valuenow", String(Math.max(1, at)));
    line.setAttribute("aria-valuetext", at === 0 ? "Start" : `Question ${at} of ${n}: ${list[at].title}`);
  }
  function jump(i, animate) {
    const { list } = current();
    const target = Math.max(0, Math.min(i, maxReached, list.length - 1));
    if (target === at) return;
    const dir = target > at ? 1 : -1;
    at = target;
    errorMsg = "";
    render(animate ? dir : 0, true);
  }
  function bindTimeline(line) {
    let dragging = false;
    const indexAt = (ev) => {
      const r = line.querySelector(".wl-track").getBoundingClientRect();
      const n = steps().length - 1;
      const f = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
      return 1 + Math.round(f * (n - 1));
    };
    line.addEventListener("pointerdown", (ev) => {
      dragging = true;
      line.setPointerCapture(ev.pointerId);
      line.classList.add("dragging");
      jump(indexAt(ev), false);
    });
    line.addEventListener("pointermove", (ev) => { if (dragging) jump(indexAt(ev), false); });
    const end = () => { dragging = false; line.classList.remove("dragging"); };
    line.addEventListener("pointerup", end);
    line.addEventListener("pointercancel", end);
    line.addEventListener("keydown", (ev) => {
      const n = steps().length - 1;
      let i = Math.max(1, at);
      if (ev.key === "ArrowRight" || ev.key === "ArrowUp") i++;
      else if (ev.key === "ArrowLeft" || ev.key === "ArrowDown") i--;
      else if (ev.key === "Home") i = 1;
      else if (ev.key === "End") i = n;
      else return;
      ev.preventDefault();
      ev.stopPropagation();
      jump(i, true);
    });
  }

  function render(dir, keepFocus) {
    const { list, step } = current();
    const card = dlg.querySelector(".wiz-card");
    const counted = list.length - 1;
    paintTimeline(list);
    dlg.querySelector(".wiz-count").textContent = at === 0 ? "" : `${step.sec ? step.sec + " · " : ""}Question ${at} of ${counted}`;
    dlg.querySelector("[data-restart]").hidden = at === 0;
    dlg.querySelector("[data-back]").style.visibility = at === 0 ? "hidden" : "";
    dlg.querySelector("[data-next] span").textContent = step.next || "Next";
    card.innerHTML = `
      ${step.kicker || step.sec ? `<div class="wiz-kicker">${step.icon ? ico(step.icon) : ""}${esc(step.kicker || step.sec)}</div>` : ""}
      <h2 id="wizTitle">${esc(step.title)}</h2>
      ${step.sub ? `<p class="wiz-sub">${esc(step.sub)}</p>` : ""}
      <div class="wiz-body">${step.body()}</div>
      <p class="wiz-err" role="alert">${esc(errorMsg)}</p>
      <button type="submit" hidden></button>`;
    card.classList.remove("in-l", "in-r");
    if (dir && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      void card.offsetWidth;
      card.classList.add(dir > 0 ? "in-r" : "in-l");
    }
    if (keepFocus && dlg.contains(document.activeElement) && document.activeElement.closest(".wiz-line")) return;
    const target = card.querySelector("input[type=number]") ||
      card.querySelector('.wiz-choice[aria-checked="true"], .wiz-choice[aria-pressed="true"]') || card.querySelector(".wiz-choice") || dlg.querySelector("[data-next]");
    if (target) target.focus({ preventScroll: true });
    if (target && target.select) target.select();
  }

  function refreshLive() {
    const { step } = current();
    const box = dlg.querySelector(".wiz-live");
    if (box && step.live) box.innerHTML = step.live();
    dlg.querySelectorAll("[data-chip]").forEach((c) => c.setAttribute("aria-checked", String(+draft[c.dataset.chip] === +c.dataset.v)));
  }

  function onInput(ev) {
    const el = ev.target;
    if (el.dataset.k) draft[el.dataset.k] = el.dataset.text ? el.value : el.value === "" ? "" : +el.value;
    if (el.dataset.acc) {
      const e = draft.accounts.find((x) => x.k === el.dataset.acc);
      if (e) e[el.dataset.f] = el.value === "" ? "" : +el.value;
    }
    if (errorMsg) { errorMsg = ""; dlg.querySelector(".wiz-err").textContent = ""; }
    refreshLive();
  }

  /** Choose an answer. advance=false keeps you on the page (arrow keys). */
  function pick(btn, advance = true) {
    const key = btn.dataset.choice, v = btn.dataset.v;
    errorMsg = "";
    if (btn.dataset.multi === "1") {
      if (key === "types") {
        const n = countType(v);
        if (n > 0) {
          const gone = new Set(draft.accounts.filter((e) => e.type === v).map((e) => e.k));
          draft.accounts = draft.accounts.filter((e) => e.type !== v);
          draft.depositFrom = draft.depositFrom.filter((k) => !gone.has(k));
        } else {
          draft.accounts.push({ k: "n" + keyN++, type: v, owner: draft.couple && JOINTABLE.has(v) ? "joint" : "p1", name: "", balance: "", monthly: "", growth: "" });
          draft.accounts.sort((a, b) => (a.orig && b.orig ? 0 : a.orig ? -1 : b.orig ? 1 : TYPES.indexOf(a.type) - TYPES.indexOf(b.type)));
        }
        btn.setAttribute("aria-pressed", String(n === 0));
        const desc = btn.querySelector(".ct span");
        if (desc) desc.textContent = TYPE_BLURB[v];
      } else {
        const arr = draft[key];
        const i = arr.indexOf(v);
        if (i >= 0) arr.splice(i, 1); else arr.push(v);
        btn.setAttribute("aria-pressed", String(i < 0));
      }
      dlg.querySelector(".wiz-err").textContent = "";
      refreshLive();
      return;
    }
    if (key === "followPay") draft.followPay = v === "yes";
    else if (key !== "couple") draft[key] = v;
    if (key === "income" && v === "state") { draft.otherIncome = 12000; draft.otherIncomeAge = 67; draft.otherIncome2 = 12000; draft.otherIncomeAge2 = 67; }
    if (key === "couple") draft.couple = v === "couple";
    if (key === "income" && v === "other" && draft.otherIncome === 12000) draft.otherIncome = "";
    const { step } = current();
    if (advance && step.autoAdvance && step.autoAdvance(v)) {
      btn.closest(".wiz-choices").querySelectorAll(".wiz-choice").forEach((b) => b.setAttribute("aria-checked", String(b === btn)));
      setTimeout(() => go(+1), 220);
      return;
    }
    // re-render: shows follow-up boxes (amount, age…) and refreshes hints
    const idx = [...dlg.querySelectorAll(".wiz-choice")].indexOf(btn);
    render(0, false);
    const again = dlg.querySelectorAll(".wiz-choice")[idx];
    const follow = dlg.querySelector(".wiz-row input");
    if (!advance && again) again.focus();
    else if (follow) { follow.focus(); follow.select(); }
    else if (again) again.focus();
  }

  function chooseChip(chip, keepFocus) {
    draft[chip.dataset.chip] = +chip.dataset.v;
    const inp = dlg.querySelector(`input[data-k="${chip.dataset.chip}"]`);
    if (inp) inp.value = chip.dataset.v;
    errorMsg = "";
    refreshLive();
    if (keepFocus) chip.focus(); else if (inp) inp.focus(); // so Enter moves on
  }

  function onClick(ev) {
    const choice = ev.target.closest("[data-choice]");
    if (choice) return pick(choice);
    const chip = ev.target.closest("[data-chip]");
    if (chip) return chooseChip(chip, false);
    const own = ev.target.closest("[data-own]");
    if (own) return toggleOwner(own);
    if (ev.target.closest("[data-load-plan]")) { draft = draftFromState(); at = 1; maxReached = 999; render(1); return; }
    if (ev.target.closest("[data-new-plan]")) { draft = freshDraft(); at = 1; maxReached = 1; render(1); return; }
  }

  /** Move focus between answer cards with the arrow keys (grid-aware). */
  function arrowChoices(ev, btn) {
    const all = [...btn.closest(".wiz-choices").querySelectorAll(".wiz-choice")];
    const i = all.indexOf(btn);
    const top0 = all[0].offsetTop;
    const cols = Math.max(1, all.filter((b) => b.offsetTop === top0).length);
    const d = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[ev.key];
    const j = i + d;
    if (j < 0 || j >= all.length) return;
    ev.preventDefault();
    const next = all[j];
    next.focus();
    if (next.dataset.multi !== "1") pick(next, false); // radio-style: arrows select
  }

  function onKey(ev) {
    const t = ev.target;
    if (t.closest(".wiz-line")) return; // the timeline handles its own keys
    // Enter moves on: from a box, a chip, a tick-several card, or an answer that's already picked
    const onMulti = t.closest('.wiz-choice[data-multi="1"]');
    const onPicked = t.closest('.wiz-choice[aria-checked="true"]');
    if (ev.key === "Enter" && !ev.shiftKey && (onMulti || onPicked || t.closest(".wiz-chip") || t.closest(".ww-btn") || !t.closest("button"))) {
      ev.preventDefault();
      go(+1);
      return;
    }
    const arrow = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(ev.key);
    if (arrow) {
      const choice = t.closest(".wiz-choice");
      if (choice) return arrowChoices(ev, choice);
      const ownBtn = t.closest(".ww-btn");
      if (ownBtn) {
        ev.preventDefault();
        const rows = [...dlg.querySelectorAll(".ww-row")];
        const row = ownBtn.closest(".ww-row");
        const btns = [...row.querySelectorAll(".ww-btn")];
        const col = btns.indexOf(ownBtn);
        let next = null;
        if (ev.key === "ArrowRight") next = btns[col + 1];
        else if (ev.key === "ArrowLeft") next = btns[col - 1];
        else {
          const r2 = rows[rows.indexOf(row) + (ev.key === "ArrowDown" ? 1 : -1)];
          if (r2) { const b2 = [...r2.querySelectorAll(".ww-btn")]; next = b2[Math.min(col, b2.length - 1)]; }
        }
        if (next) next.focus();
        return;
      }
      const chip = t.closest(".wiz-chip");
      if (chip && (ev.key === "ArrowLeft" || ev.key === "ArrowRight")) {
        const all = [...chip.parentElement.children];
        const next = all[all.indexOf(chip) + (ev.key === "ArrowRight" ? 1 : -1)];
        if (next) { ev.preventDefault(); chooseChip(next, true); }
        return;
      }
      if (t.tagName === "INPUT") return; // number boxes keep their own arrows
      // nothing selected: arrows flick through the questions, like slides
      if (ev.key === "ArrowRight") { ev.preventDefault(); go(+1); }
      else if (ev.key === "ArrowLeft") { ev.preventDefault(); go(-1); }
      return;
    }
    if (ev.key === "PageDown") { ev.preventDefault(); go(+1); return; }
    if (ev.key === "PageUp") { ev.preventDefault(); go(-1); return; }
    // A, B, C… pick answers, quiz-style (not while typing)
    if (t.tagName === "INPUT" || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    const i = LETTERS.indexOf(ev.key.toUpperCase());
    if (ev.key.length === 1 && i >= 0) {
      const btn = dlg.querySelectorAll(".wiz-choice")[i];
      if (btn) { ev.preventDefault(); btn.focus(); pick(btn); }
    }
  }

  function fail(problem) {
    errorMsg = problem;
    dlg.querySelector(".wiz-err").textContent = problem;
    const card = dlg.querySelector(".wiz-card");
    card.classList.remove("shake"); void card.offsetWidth; card.classList.add("shake");
  }

  function go(dir) {
    const { list, step } = current();
    if (dir > 0) {
      const problem = step.valid ? step.valid() : "";
      if (problem) return fail(problem);
      if (step.final) {
        // earlier answers may have changed since: check every question before finishing
        for (let i = 1; i < list.length; i++) {
          const p = list[i].valid ? list[i].valid() : "";
          if (p) { at = i; errorMsg = p; render(-1); return; }
        }
        return finish();
      }
      at = Math.min(at + 1, list.length - 1);
    } else {
      if (at === 0) return;
      at = Math.max(0, at - 1);
    }
    errorMsg = "";
    render(dir);
  }

  function finish() {
    const accounts = rawAccounts(draft);
    const settings = settingsFrom(draft);
    const ui = { fireGoal: draft.goal || "fire", fireShow: [draft.goal || "fire"] };
    if (draft.couple) ui.chartBy = "people"; // a couple's plan reads best split by person
    api().commitPlan(accounts, settings, ui, draft.edit);
    draft = null;
    at = 0;
    maxReached = 0;
    close(true);
    api().showFull(); // end on the full-screen chart
  }

  /** open() resumes; open({ edit: true }) loads the current plan; open({ fresh: true }) starts over. */
  function open(opts = {}) {
    ensureDialog();
    if (opts.edit) { draft = draftFromState(); at = 1; maxReached = 999; }
    else if (opts.fresh || !draft) { draft = freshDraft(); at = 0; maxReached = 0; }
    errorMsg = "";
    if (!dlg.open) dlg.showModal();
    document.body.classList.add("wiz-open");
    render();
  }
  function close(silent) {
    if (dlg && dlg.open) dlg.close();
    document.body.classList.remove("wiz-open");
    if (silent !== true) { const back = document.getElementById("wizardBtn"); if (back) back.focus(); }
  }

  window.WealthWizard = { open, close };
})();
