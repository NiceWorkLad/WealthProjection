/* WealthProjection UI — state, inputs, results. */
(function () {
  "use strict";
  const E = window.WealthEngine;
  const T = window.WealthTax;
  const C = window.WealthChart;
  const G = window.WealthGroups;
  const I = window.WealthIcons;
  const ico = I.ico;
  I.hydrate(document);
  I.hydrate(document.getElementById("accountTpl").content);
  const STORE_KEY = "wealthprojection:v1";
  const MAX_ACCOUNTS = 8; // one fixed colour slot each
  const MAX_GROUPS = 8;
  const OPTIONAL = new Set(["bonusCap", "stopAge", "accessAge", "otherIncomeAge", "cashOutAge", "cashOutAmount", "cashOutPct", "buyAge", "overpayYears"]);
  const ALLOWANCE_MODES = ["warn", "cap", "off"];
  const PRESET_FIELDS = ["growth", "fee", "bonus", "bonusCap", "stopAge", "accessAge", "earlyPenalty", "cashOutToHome", "includeInDrawdown"];
  const $ = (s, r = document) => r.querySelector(s);
  const blank = (v) => v === "" || v === null || v === undefined;

  // ---------- state ----------
  let nextId = 1;
  function makeAccount(type, overrides = {}) {
    const p = E.PRESETS[type] || E.PRESETS.custom;
    return {
      id: nextId++,
      slot: null,
      groupId: null,
      owner: "p1",
      open: false,
      type,
      name: p.label,
      balance: 0,
      monthly: 0,
      growth: p.growth,
      fee: p.fee,
      contribGrowth: 0,
      bonus: p.bonus,
      bonusCap: p.bonusCap ?? "",
      stopAge: p.stopAge ?? "",
      accessAge: p.accessAge ?? "",
      earlyPenalty: p.earlyPenalty,
      includeInDrawdown: p.includeInDrawdown,
      cashOutAge: "",
      cashOutAmount: "",
      cashOutPct: "", // share of the balance to cash out (1–100); blank = all, unless an amount is set
      cashOutToHome: p.cashOutToHome,
      // workplace pensions: "amount" (£ a month) or "salary" (% of salary, relief worked out)
      contribMode: "amount", penYou: 5, penEmployer: 3, penMethod: "ras", penBasis: "qualifying",
      stages: [], // later changes to the monthly amount: [{ age, monthly }] in the owner's age; 0 stops it
      ...overrides,
    };
  }

  const newGroupId = () => {
    const used = new Set(state.groups.map((g) => g.id));
    let n = 1;
    while (used.has("g" + n)) n++;
    return "g" + n;
  };

  const HOME_DEFAULTS = {
    enabled: false, buyAge: "", price: 250000, growth: 3, extraDeposit: 0,
    costs: false, firstTime: true, otherCosts: 3000, // buying costs: Stamp Duty + fees, paid from the deposit money
    // buy at a set age, or as soon as you can afford it (deposit % of the price, loan within a multiple of salary)
    buyWhen: "age", depositTarget: 10, lendMultiple: 4.5,
    loan: 0, rate: 4.5, termYears: 25, overpay: 0, overpayYears: "", payMode: "term", payment: 0, lastBuyAge: "",
  };

  /** The made-up plan shown on first open and by "Load demo". */
  function demoState() {
    nextId = 1;
    const groups = [
      { id: "g1", name: "Investing", slot: 1, collapsed: false },
      { id: "g2", name: "House", slot: 2, collapsed: false },
      { id: "g3", name: "Safety net", slot: 4, collapsed: false },
    ];
    const accounts = [
      makeAccount("isa", { balance: 5000, monthly: 300, groupId: "g1" }),
      makeAccount("lisa", { balance: 3000, monthly: 310, cashOutAge: 33, groupId: "g2" }), // stays under £4,000 a year as pay rises
      makeAccount("pension", { balance: 8000, monthly: 250, contribGrowth: 2, groupId: "g1", contribMode: "salary", penYou: 5, penEmployer: 3, penMethod: "ras", penBasis: "qualifying" }),
      makeAccount("cash", { name: "Emergency fund", balance: 3000, monthly: 0, groupId: "g3" }),
    ];
    G.assignSlots(accounts);
    return {
      settings: {
        currentAge: 30, endAge: 95, endMode: "age", annualSpend: 25000, swr: 4, inflation: 2.5,
        currency: "£", otherIncome: 12000, otherIncomeAge: 67, allowanceMode: "warn",
        retireMode: "auto", retireAge: 55,
        home: { ...HOME_DEFAULTS, enabled: true, buyAge: 33, price: 250000, extraDeposit: 5000, costs: true },
        fire: { ...E.FIRE_DEFAULTS },
        income: { pay: 30000, scale: "average", customGrowth: 3, followPay: true },
        couple: { enabled: false, name1: "", name2: "", age2: "", otherIncome2: 12000, otherIncomeAge2: 67, income2: { pay: "", scale: "average", customGrowth: 3 } },
      },
      accounts: G.ordered(accounts, groups),
      groups,
      ui: { basis: "real", view: "chart", chartType: "bars", showPaid: true, showEquity: true, showDebt: true, chartBy: "accounts", fireShow: ["fire", "coast"], fireGoal: "fire" },
      demo: true,
    };
  }

  /** A clean slate: sensible "You" defaults, no accounts, no groups, no home. */
  function emptyState() {
    nextId = 1;
    return {
      settings: {
        currentAge: 30, endAge: 95, endMode: "age", annualSpend: 25000, swr: 4, inflation: 2.5,
        currency: state ? state.settings.currency : "£", otherIncome: 0, otherIncomeAge: 67, allowanceMode: "warn",
        retireMode: "auto", retireAge: 55,
        home: { ...HOME_DEFAULTS },
        fire: { ...E.FIRE_DEFAULTS },
        income: { pay: "", scale: "average", customGrowth: 3, followPay: true },
        couple: { enabled: false, name1: "", name2: "", age2: "", otherIncome2: 12000, otherIncomeAge2: 67, income2: { pay: "", scale: "average", customGrowth: 3 } },
      },
      accounts: [],
      groups: [],
      ui: { basis: "real", view: "chart", chartType: "bars", showPaid: true, showEquity: true, showDebt: true, chartBy: "accounts", fireShow: ["fire"], fireGoal: "fire" },
      demo: false,
    };
  }
  const isEmpty = () => state.accounts.length === 0 && state.groups.length === 0 && !state.settings.home.enabled;

  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) return sanitise(JSON.parse(raw));
    } catch (_) { /* storage unavailable or corrupt — fall back */ }
    return demoState(); // first visit: show the demo
  }

  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (_) { /* ignore */ }
  }

  function sanitise(obj) {
    const d = demoState();
    if (!obj || typeof obj !== "object" || !Array.isArray(obj.accounts)) throw new Error("Not a WealthProjection file");
    const settings = { ...d.settings };
    for (const k in d.settings) if (obj.settings && obj.settings[k] !== undefined) settings[k] = obj.settings[k];
    if (!["auto", "fixed", "spa", "never"].includes(settings.retireMode)) settings.retireMode = "auto";
    if (!["£", "$", "€"].includes(settings.currency)) settings.currency = "£";
    if (settings.endMode !== "forever") settings.endMode = "age"; // "forever": the money should never run out
    // ISA allowances: "warn" (default), "cap" (payments stop at the limit) or "off". Older files had ignoreAllowances.
    const savedMode = obj.settings && obj.settings.allowanceMode;
    settings.allowanceMode = ALLOWANCE_MODES.includes(savedMode) ? savedMode : obj.settings && obj.settings.ignoreAllowances === true ? "off" : "warn";
    // files saved before the home feature existed have no home: keep it off for them
    const savedHome = obj.settings && obj.settings.home;
    settings.home = { ...HOME_DEFAULTS, ...(savedHome && typeof savedHome === "object" ? savedHome : {}) };
    settings.home.enabled = !!(savedHome && savedHome.enabled);
    const savedFire = obj.settings && obj.settings.fire;
    settings.fire = { ...E.FIRE_DEFAULTS, ...(savedFire && typeof savedFire === "object" ? savedFire : {}) };
    const savedInc = obj.settings && obj.settings.income;
    // plans saved before income existed keep each account's own payment rises
    settings.income = savedInc && typeof savedInc === "object"
      ? { pay: "", scale: "average", customGrowth: 3, followPay: false, ...savedInc }
      : { pay: "", scale: "average", customGrowth: 3, followPay: false };
    if (!E.PAY_SCALES[settings.income.scale]) settings.income.scale = "average";
    const savedCouple = obj.settings && obj.settings.couple;
    const dc = d.settings.couple;
    settings.couple = { ...dc, ...(savedCouple && typeof savedCouple === "object" ? savedCouple : {}) };
    settings.couple.income2 = { ...dc.income2, ...((savedCouple && savedCouple.income2) || {}) };
    settings.couple.enabled = !!settings.couple.enabled;
    settings.couple.name1 = String(settings.couple.name1 || "").slice(0, 20);
    settings.couple.name2 = String(settings.couple.name2 || "").slice(0, 20);

    // groups (files from before grouping have none)
    const seenIds = new Set();
    const groups = (Array.isArray(obj.groups) ? obj.groups : []).slice(0, MAX_GROUPS)
      .filter((g) => g && typeof g.id === "string" && !seenIds.has(g.id) && seenIds.add(g.id))
      .map((g) => ({ id: g.id.slice(0, 20), name: String(g.name || "Group").slice(0, 40), slot: g.slot, collapsed: !!g.collapsed }));
    G.assignSlots(groups);
    const groupIds = new Set(groups.map((g) => g.id));

    nextId = 1;
    const accounts = obj.accounts.slice(0, MAX_ACCOUNTS).map((a) => {
      const type = E.PRESETS[a.type] ? a.type : "custom";
      const acc = makeAccount(type);
      for (const k of Object.keys(acc)) if (k !== "id" && a[k] !== undefined) acc[k] = a[k];
      acc.name = String(acc.name).slice(0, 60);
      acc.groupId = groupIds.has(acc.groupId) ? acc.groupId : null;
      acc.open = !!acc.open;
      acc.stages = (Array.isArray(acc.stages) ? acc.stages : []).slice(0, E.MAX_STAGES)
        .filter((st) => st && typeof st === "object")
        .map((st) => {
          const n = (v) => { const x = parseFloat(v); return Number.isFinite(x) ? Math.max(0, x) : ""; };
          return { age: n(st.age), monthly: n(st.monthly) };
        });
      return acc;
    });
    G.assignSlots(accounts);
    const ui = { ...d.ui, ...(obj.ui || {}) };
    if (obj.ui && typeof obj.ui.showHome === "boolean") {
      if (obj.ui.showEquity === undefined) ui.showEquity = obj.ui.showHome;
      if (obj.ui.showDebt === undefined) ui.showDebt = obj.ui.showHome;
    }
    delete ui.showHome;
    if (typeof ui.showPaid !== "boolean") ui.showPaid = true;
    if (!["bars", "area"].includes(ui.chartType)) ui.chartType = "bars";
    const fireKeys = E.FIRE_TYPES.map((t) => t.key);
    ui.fireShow = Array.isArray(ui.fireShow) ? ui.fireShow.filter((k) => fireKeys.includes(k)) : ["fire"];
    if (!fireKeys.includes(ui.fireGoal)) ui.fireGoal = "fire";
    if (!ui.fireShow.includes(ui.fireGoal)) ui.fireShow.unshift(ui.fireGoal);
    return { settings, accounts: G.ordered(accounts, groups), groups, ui, demo: obj.demo === true };
  }

  let state = null;
  state = load();

  // The first real change turns the demo into the user's own plan.
  function edited() {
    if (!state.demo) return;
    state.demo = false;
    paintDemo();
    setStatus("This is your plan now. It's saved in this browser.");
  }

  // ---------- formatting ----------
  const cur = () => state.settings.currency;
  const fmt = (v) => (v < 0 ? "-" : "") + cur() + Math.round(Math.abs(v)).toLocaleString("en-GB");
  const fmtShort = (v) => {
    const a = Math.abs(v);
    if (a >= 1e6) return cur() + trim(v / 1e6) + "m";
    if (a >= 1e3) return cur() + trim(v / 1e3) + "k";
    return cur() + Math.round(v);
  };
  const trim = (n) => (Math.abs(n) >= 100 ? Math.round(n).toString() : n.toFixed(Math.abs(n) >= 10 ? 0 : 1).replace(/\.0$/, ""));
  const ageStr = (a) => String(Math.floor(a + 1e-6));
  const esc = C.esc;
  const typeLabel = (a) => (E.PRESETS[a.type] || E.PRESETS.custom).label;
  // couples: names, and the partner's age offset for their accounts
  const isCouple = () => !!(state.settings.couple && state.settings.couple.enabled);
  const name1 = () => (state.settings.couple && state.settings.couple.name1.trim()) || "You";
  const name2 = () => (state.settings.couple && state.settings.couple.name2.trim()) || "Partner";
  const poss = (n) => (n === "You" ? "Your" : n.endsWith("s") ? `${n}'` : `${n}'s`);
  const ageGap = () => {
    if (!isCouple()) return 0;
    const a2 = parseFloat(state.settings.couple.age2);
    return Number.isFinite(a2) ? Math.round(a2) - Math.round(+state.settings.currentAge || 0) : 0;
  };
  const offOf = (a) => (isCouple() && a.owner === "p2" ? ageGap() : 0);
  const ownerName = (a) => (a.owner === "p2" ? name2() : a.owner === "joint" ? "Joint" : name1());
  /** "52" or "52 / 50" (yours / partner's) */
  const bothAges = (age) => (isCouple() ? `${ageStr(age)} / ${ageStr(age + ageGap())}` : ageStr(age));
  const groupOf = (a) => state.groups.find((g) => g.id === a.groupId) || null;
  // what goes in each month today: a % of salary pension's amount comes from the projection
  const monthlyIn = (a) => {
    if (a.type === "pension" && a.contribMode === "salary" && lastResult) {
      const r = lastResult.sim.accounts[state.accounts.indexOf(a)];
      return r ? r.monthly : 0;
    }
    return +a.monthly || 0;
  };
  const salaryPension = (a) => a.type === "pension" && a.contribMode === "salary";

  // After anything that changes order, groups or colours
  function restructure(isEdit = true) {
    if (isEdit) edited();
    state.accounts = G.ordered(state.accounts, state.groups);
    renderOverview();
    renderAccounts();
    renderDepositList();
    update();
  }

  // ---------- settings inputs ----------
  // "Forever": the money should never run out, so no end age (the plan runs to 110 and checks it isn't shrinking)
  function paintEndMode() {
    const forever = state.settings.endMode === "forever";
    $("#foreverChk").checked = forever;
    const inp = $('[data-setting="endAge"]');
    inp.disabled = forever;
    inp.title = forever ? `Forever: checked to ${E.FOREVER_AGE}, and the money mustn't be shrinking by then` : "";
  }
  $("#foreverChk").addEventListener("change", (ev) => {
    edited();
    state.settings.endMode = ev.target.checked ? "forever" : "age";
    paintEndMode();
    update();
  });

  function bindSettings() {
    document.querySelectorAll("[data-setting]").forEach((inp) => {
      const k = inp.dataset.setting;
      inp.addEventListener("input", () => {
        edited();
        state.settings[k] = inp.tagName === "SELECT" || OPTIONAL.has(k) ? inp.value : inp.value === "" ? "" : parseFloat(inp.value);
        if (k === "currency") paintCurrency();
        if (k === "retireAge") { state.settings.retireMode = "fixed"; syncRetireRadios(); }
        if (k === "currentAge") paintHomeMode();
        update();
      });
    });
    document.querySelectorAll('input[name="retireMode"]').forEach((r) => {
      r.addEventListener("change", () => { edited(); state.settings.retireMode = r.value; update(); });
    });
    document.querySelectorAll("[data-home]").forEach((inp) => {
      const k = inp.dataset.home;
      inp.addEventListener("input", () => {
        edited();
        const h = state.settings.home;
        const before = h[k];
        if (inp.type === "checkbox") h[k] = inp.checked;
        else if (OPTIONAL.has(k)) h[k] = inp.value;
        else h[k] = inp.value === "" ? 0 : parseFloat(inp.value);
        if (k === "buyAge") {
          if (!blank(h.buyAge)) h.lastBuyAge = h.buyAge;
          // accounts paying the deposit cash out when you buy, so move them too
          let moved = false;
          for (const a of state.accounts) {
            if (a.cashOutToHome && !blank(a.cashOutAge) && !blank(before) && +a.cashOutAge === +before + offOf(a) && !blank(h.buyAge)) {
              a.cashOutAge = +h.buyAge + offOf(a); moved = true;
            }
          }
          if (moved) syncCardFields();
        }
        if (k === "enabled") renderDepositList();
        paintHomeMode();
        update();
      });
    });
    document.querySelectorAll("[data-couple]").forEach((inp) => inp.addEventListener("input", () => {
      edited();
      const c = state.settings.couple;
      const k = inp.dataset.couple;
      c[k] = inp.type === "text" ? inp.value : inp.value === "" ? "" : parseFloat(inp.value);
      paintCoupleMode();
      if (k === "name1" || k === "name2") { renderOverview(); renderAccounts(); renderDepositList(); }
      update();
    }));
    $("#scaleSelect2").innerHTML = Object.entries(E.PAY_SCALES).map(([k, p]) => `<option value="${k}">${esc(p.label)}</option>`).join("");
    document.querySelectorAll("[data-couple-inc]").forEach((inp) => inp.addEventListener(inp.tagName === "SELECT" ? "change" : "input", () => {
      edited();
      const i2 = state.settings.couple.income2;
      const k = inp.dataset.coupleInc;
      i2[k] = inp.tagName === "SELECT" ? inp.value : inp.value === "" ? "" : parseFloat(inp.value);
      paintCoupleMode();
      update();
    }));
    $("[data-couple-seg]").addEventListener("click", (ev) => {
      const b = ev.target.closest("button[data-v]");
      if (!b) return;
      edited();
      const c = state.settings.couple;
      c.enabled = b.dataset.v === "couple";
      if (c.enabled && (c.age2 === "" || c.age2 === null)) { c.age2 = +state.settings.currentAge || 30; $('[data-couple="age2"]').value = c.age2; }
      paintCoupleMode();
      renderOverview(); renderAccounts(); renderDepositList();
      update();
    });
    const scaleSel = $("#scaleSelect");
    scaleSel.innerHTML = Object.entries(E.PAY_SCALES).map(([k, p]) => `<option value="${k}">${esc(p.label)}</option>`).join("");
    document.querySelectorAll("[data-income]").forEach((inp) => {
      const k = inp.dataset.income;
      inp.addEventListener(inp.type === "checkbox" || inp.tagName === "SELECT" ? "change" : "input", () => {
        edited();
        const inc = state.settings.income;
        if (inp.type === "checkbox") inc[k] = inp.checked;
        else if (inp.tagName === "SELECT") inc[k] = inp.value;
        else inc[k] = inp.value === "" ? "" : parseFloat(inp.value);
        paintIncomeMode();
        update();
      });
    });
    $("#showEquity").addEventListener("change", (ev) => { state.ui.showEquity = ev.target.checked; update(); });
    $("#showDebt").addEventListener("change", (ev) => { state.ui.showDebt = ev.target.checked; update(); });
    $("#showPaid").addEventListener("change", (ev) => { state.ui.showPaid = ev.target.checked; update(); });
  }
  function paintSpaLabel() {
    const el = $("#spaLabel");
    if (el) el.textContent = `(${E.spaAge(state.settings)})`;
  }
  function syncRetireRadios() {
    paintSpaLabel();
    document.querySelectorAll('input[name="retireMode"]').forEach((r) => { r.checked = r.value === state.settings.retireMode; });
  }
  function paintCurrency() {
    document.querySelectorAll(".cur").forEach((c) => { c.textContent = cur(); });
  }
  function paintCoupleMode() {
    const lend = $("[data-lend-basis]");
    if (lend) lend.textContent = isCouple() ? "× both salaries before tax" : "× salary before tax";
    const whose = $("[data-pay-whose]");
    if (whose) whose.textContent = isCouple() ? "your salaries" : "your salary";
    const on = isCouple();
    const c = state.settings.couple;
    $("#coupleFields").hidden = !on;
    $("#partnerIncome").hidden = !on;
    $("[data-couple-seg]").querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === (on ? "couple" : "solo"))));
    $("#youTitle").textContent = on ? `${name1() === "You" ? "You" : name1()} & ${name2()}` : "You";
    document.querySelectorAll("[data-name2s]").forEach((el) => {
      const lower = el.textContent.trim().charAt(0) === el.textContent.trim().charAt(0).toLowerCase();
      const p = poss(name2());
      el.textContent = lower && name2() === "Partner" ? "partner's" : p;
    });
    document.querySelectorAll("[data-name1s]").forEach((el) => { el.textContent = name1() === "You" ? "your" : poss(name1()); });
    document.querySelectorAll("[data-mine]").forEach((el) => { el.textContent = on ? `${poss(name1())} other income` : "Other income"; });
    $("#customGrowthField2").hidden = (c.income2 || {}).scale !== "custom";
    const P2 = E.PAY_SCALES[(c.income2 || {}).scale] || E.PAY_SCALES.average;
    $("#scaleNote2").textContent = `${P2.note}.`;
    document.querySelectorAll('[data-by="people"]').forEach((b) => { b.hidden = !on; });
    const buyLbl = $('[data-home="buyAge"]');
    if (buyLbl) buyLbl.closest("label").firstChild.textContent = on ? `Buy at ${name1() === "You" ? "your" : poss(name1())} age ` : "Buy at age ";
  }

  function paintIncomeMode() {
    const inc = state.settings.income;
    $("#customGrowthField").hidden = inc.scale !== "custom";
    const P = E.PAY_SCALES[inc.scale] || E.PAY_SCALES.average;
    $("#scaleNote").textContent = inc.scale === "flat" ? `${P.note} (${state.settings.inflation}% a year). A rough guide, not a forecast.` : `${P.note}. A rough guide, not a forecast.`;
    // with savings following pay, each account's own "raise payments" box is ignored
    document.querySelectorAll('.account [data-field="contribGrowth"]').forEach((el) => {
      el.disabled = !!inc.followPay;
      el.title = inc.followPay ? "Following your pay (see Income)" : "";
    });
  }

  const ownsNow = () => {
    const h = state.settings.home;
    return blank(h.buyAge) || +h.buyAge <= +state.settings.currentAge;
  };
  function paintHomeMode() {
    const h = state.settings.home;
    const own = ownsNow();
    $("#homePanel").classList.toggle("on", !!h.enabled);
    document.querySelectorAll('#homePanel [data-when="buying"]').forEach((el) => { el.hidden = own; });
    document.querySelectorAll('#homePanel [data-when="owned"]').forEach((el) => { el.hidden = !own; });
    const afford = !own && h.buyWhen === "afford";
    document.querySelectorAll("#homePanel [data-when-afford]").forEach((el) => { el.hidden = !afford; });
    $('[data-home="buyAge"]').disabled = afford;
    $("[data-buyage-label]").firstChild.textContent = afford ? "Buys at age " : "Buy at age ";
    $('[data-home-seg="buyWhen"]').querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === (afford ? "afford" : "age"))));
    document.querySelectorAll("#homePanel [data-when-costs]").forEach((el) => { el.hidden = !h.costs; });
    document.querySelectorAll("#homePanel [data-when-pay]").forEach((el) => { el.hidden = el.dataset.whenPay !== (h.payMode || "term"); });
    $("[data-own-label]").firstChild.textContent = own ? "Value now " : "House price ";
    $('[data-home-seg="mode"]').querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === (own ? "own" : "buy"))));
    $('[data-home-seg="payMode"]').querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === (h.payMode || "term"))));
  }

  // Own now / buying, and term / payment switches
  document.querySelectorAll("[data-home-seg]").forEach((seg) => seg.addEventListener("click", (ev) => {
    const b = ev.target.closest("button[data-v]");
    if (!b) return;
    edited();
    const h = state.settings.home;
    if (seg.dataset.homeSeg === "mode") {
      if (b.dataset.v === "own") {
        if (!blank(h.buyAge)) h.lastBuyAge = h.buyAge;
        h.buyAge = "";
      } else if (ownsNow()) {
        h.buyAge = !blank(h.lastBuyAge) && +h.lastBuyAge > +state.settings.currentAge ? h.lastBuyAge : (+state.settings.currentAge || 30) + 3;
      }
      $('[data-home="buyAge"]').value = h.buyAge;
    } else if (seg.dataset.homeSeg === "buyWhen") {
      h.buyWhen = b.dataset.v;
    } else {
      h.payMode = b.dataset.v;
      // switching to "I know my payment" with nothing typed: start from the current payment
      if (h.payMode === "payment" && !(+h.payment > 0) && lastResult && lastResult.sim.home) {
        h.payment = Math.round(lastResult.sim.home.payment) || 0;
        $('[data-home="payment"]').value = h.payment || "";
      }
    }
    renderDepositList();
    paintHomeMode();
    update();
  }));

  // ----- deposit checklist: which accounts pay the deposit
  function renderDepositList() {
    const ul = $("#depList");
    if (!state.accounts.length) {
      ul.innerHTML = `<li class="empty-li">Add an account (a Lifetime ISA, savings…) to put it towards the deposit.</li>`;
      return;
    }
    ul.innerHTML = state.accounts.map((a) => `<li data-id="${a.id}">
      <label><input type="checkbox" data-dep="${a.id}"><span class="key" style="background:var(--series-${a.slot})"></span>
        <span class="txt" style="min-width:0;display:flex;flex-direction:column"><span class="nm"></span><span class="note"></span></span></label>
      <span class="dep-use" hidden>
        <input type="range" class="dep-range" min="5" max="100" step="5" aria-label="Share of ${esc(a.name)} to use">
        <output class="dep-pct"></output>
      </span>
      <span class="amt"></span></li>`).join("");
  }
  const paysDeposit = (a) => {
    const h = state.settings.home;
    return a.cashOutToHome && !blank(a.cashOutAge) && !blank(h.buyAge) && +a.cashOutAge <= +h.buyAge + offOf(a);
  };
  $("#depList").addEventListener("change", (ev) => {
    const id = ev.target.dataset.dep;
    if (!id) return;
    const a = state.accounts.find((x) => x.id === +id);
    const h = state.settings.home;
    edited();
    if (ev.target.checked) {
      a.cashOutToHome = true;
      a.cashOutAge = +h.buyAge + offOf(a); // the owner's age when you buy
      a.cashOutAmount = "";
      a.cashOutPct = "";
    } else {
      a.cashOutToHome = false;
      if (+a.cashOutAge === +h.buyAge + offOf(a)) { a.cashOutAge = ""; a.cashOutAmount = ""; a.cashOutPct = ""; }
    }
    syncCardFields();
    update();
  });
  // how much of each ticked account goes on the deposit: a slider from 5% to all of it
  const depAcc = (el) => { const li = el.closest("li[data-id]"); return li && state.accounts.find((x) => x.id === +li.dataset.id); };
  let depFrame = 0;
  $("#depList").addEventListener("input", (ev) => {
    if (!ev.target.classList.contains("dep-range")) return;
    const a = depAcc(ev.target);
    if (!a) return;
    edited();
    const v = Math.max(0, parseFloat(ev.target.value) || 0);
    a.cashOutPct = v >= 100 ? "" : v;
    a.cashOutAmount = "";
    $(".dep-pct", ev.target.closest("li")).textContent = `${v}%`;
    // dragging fires many events: redo the projection at most once a frame
    if (!depFrame) depFrame = requestAnimationFrame(() => { depFrame = 0; syncCardFields(); update(); });
  });

  /** Push cash-out values back into the open account cards without re-rendering them. */
  function syncCardFields() {
    for (const a of state.accounts) {
      const card = document.querySelector(`.account[data-id="${a.id}"]`);
      if (!card) continue;
      for (const f of ["cashOutAge", "cashOutAmount", "cashOutPct"]) { const el = $(`[data-field="${f}"]`, card); if (el) el.value = a[f] ?? ""; }
      const cb = $('[data-field="cashOutToHome"]', card); if (cb) cb.checked = !!a.cashOutToHome;
    }
  }

  // ======================================================================
  // Overview
  // ======================================================================
  const ov = $("#overview");

  function renderOverview() {
    const secs = G.sections(state.accounts, state.groups);
    const hasGroups = state.groups.length > 0;
    const html = [];
    secs.forEach(({ group, accounts }, si) => {
      if (!group && !hasGroups && !accounts.length) return;
      if (group) {
        const gi = state.groups.indexOf(group);
        html.push(`<section class="ov-group${group.collapsed ? " collapsed" : ""}" data-gid="${esc(group.id)}">
          <div class="ov-ghead">
            <button type="button" class="icon caret" data-gact="collapse" aria-label="${group.collapsed ? "Expand" : "Collapse"} group" aria-expanded="${!group.collapsed}">${ico("chevron-right").replace("<svg", `<svg style="transform:rotate(${group.collapsed ? 0 : 90}deg)"`)}</button>
            <button type="button" class="dot sq" style="--dot:var(--series-${group.slot})" data-colour="group" aria-label="Group colour"></button>
            <input class="ov-gname" value="${esc(group.name)}" aria-label="Group name" maxlength="40">
            <span class="ov-gsum"></span>
            <span class="ov-tools">
              <button type="button" class="icon" data-gact="up" aria-label="Move group up" ${gi === 0 ? "disabled" : ""}>${ico("arrow-up")}</button>
              <button type="button" class="icon" data-gact="down" aria-label="Move group down" ${gi === state.groups.length - 1 ? "disabled" : ""}>${ico("arrow-down")}</button>
              <button type="button" class="icon danger" data-gact="remove" aria-label="Delete group (keeps its accounts)" title="Delete group (keeps its accounts)">${ico("x")}</button>
            </span>
          </div>`);
      } else {
        html.push(`<section class="ov-group loose" data-gid="">` +
          (hasGroups ? `<div class="ov-loose-title">Not in a group</div>` : ""));
      }
      html.push(`<ul class="ov-list" data-gid="${group ? esc(group.id) : ""}">`);
      for (const a of accounts) {
        html.push(`<li class="ov-row" draggable="true" data-id="${a.id}">
          <span class="grip" aria-hidden="true" title="Drag to move">${ico("grip-vertical")}</span>
          <span class="ov-acc">
            <button type="button" class="dot" style="--dot:var(--series-${a.slot})" data-colour="account" aria-label="Colour for ${esc(a.name)}"></button>
            <span class="txt"><button type="button" class="ov-name" data-act="edit"></button><span class="ov-meta"></span></span>
          </span>
          <span class="num n-bal"></span><span class="num n-mon"></span><span class="num n-gro"></span><span class="num n-at"></span>
          <span class="ov-tools">
            <button type="button" class="icon" data-act="nudge-up" aria-label="Move up">${ico("arrow-up")}</button>
            <button type="button" class="icon" data-act="nudge-down" aria-label="Move down">${ico("arrow-down")}</button>
          </span>
        </li>`);
      }
      if (!accounts.length) {
        html.push(`<li class="ov-empty">${group ? "Drag accounts here" : "Drop here to take an account out of its group"}</li>`);
      }
      html.push(`</ul></section>`);
    });
    if (!state.accounts.length && !hasGroups) html.push(`<div class="ov-empty">No accounts yet. Pick a type above and press Add account.</div>`);
    ov.innerHTML = html.join("");

    // first/last nudge buttons
    const rows = ov.querySelectorAll(".ov-row");
    rows.forEach((r, i) => {
      $('[data-act="nudge-up"]', r).disabled = i === 0;
      $('[data-act="nudge-down"]', r).disabled = i === rows.length - 1;
    });
    $("#addBtn").disabled = state.accounts.length >= MAX_ACCOUNTS;
    $("#addBtn").title = state.accounts.length >= MAX_ACCOUNTS ? `Up to ${MAX_ACCOUNTS} accounts` : "";
    $("#addGroupBtn").disabled = state.groups.length >= MAX_GROUPS;
  }

  function accountMeta(a) {
    const bits = [];
    if (isCouple()) bits.push(ownerName(a));
    if (a.name.trim() !== typeLabel(a)) bits.push(typeLabel(a));
    if (!blank(a.accessAge)) bits.push(`locked until ${a.owner === "p2" && isCouple() ? poss(name2()) + " " : ""}${a.accessAge}`);
    if (+a.bonus > 0) bits.push(`+${a.bonus}% bonus`);
    if (!blank(a.cashOutAge)) bits.push(`cash out at ${a.cashOutAge}${a.cashOutToHome ? " → home" : ""}`);
    if (!a.includeInDrawdown) bits.push("not spent");
    return bits.join(" · ");
  }

  function paintOverview(sim, refAge, sc) {
    const at = rowAt(sim.rows, refAge);
    $("#ovAtLabel").textContent = `At ${ageStr(at.age)}`;
    const atVal = (i) => at.balances[i] * sc(at);
    const idx = new Map(state.accounts.map((a, i) => [a.id, i]));
    ov.querySelectorAll(".ov-row").forEach((row) => {
      const a = state.accounts.find((x) => x.id === +row.dataset.id);
      if (!a) return;
      $(".ov-name", row).textContent = a.name;
      $(".ov-meta", row).textContent = accountMeta(a);
      $(".n-bal", row).textContent = fmt(+a.balance || 0);
      $(".n-mon", row).textContent = monthlyIn(a) ? fmt(monthlyIn(a)) : "—";
      $(".n-gro", row).textContent = `${+a.growth || 0}%`;
      $(".n-at", row).textContent = fmt(atVal(idx.get(a.id)));
      $(".n-at", row).dataset.l = `At ${ageStr(at.age)}`;
    });
    ov.querySelectorAll(".ov-group[data-gid]").forEach((sec) => {
      const gid = sec.dataset.gid;
      const sum = $(".ov-gsum", sec);
      if (!gid || !sum) return;
      const members = state.accounts.filter((a) => a.groupId === gid);
      const bal = members.reduce((s, a) => s + (+a.balance || 0), 0);
      const mon = members.reduce((s, a) => s + monthlyIn(a), 0);
      const fut = members.reduce((s, a) => s + atVal(idx.get(a.id)), 0);
      sum.innerHTML = members.length
        ? `<span class="hide-sm">${members.length} · ${esc(fmt(bal))} · ${esc(fmt(mon))}/mo · </span>at ${ageStr(at.age)} <b>${esc(fmt(fut))}</b>`
        : "empty";
    });
    const tb = state.accounts.reduce((s, a) => s + (+a.balance || 0), 0);
    const tm = state.accounts.reduce((s, a) => s + monthlyIn(a), 0);
    $("#ovTotal").innerHTML = state.accounts.length
      ? `<span></span><span>Total</span><span class="num">${esc(fmt(tb))}</span><span class="num">${esc(fmt(tm))}</span><span></span><span class="num">${esc(fmt(at.total * sc(at)))}</span><span></span>`
      : "";
  }

  // --- overview: clicks
  ov.addEventListener("click", (ev) => {
    const colourBtn = ev.target.closest("[data-colour]");
    if (colourBtn) {
      const kind = colourBtn.dataset.colour;
      const id = kind === "group" ? colourBtn.closest(".ov-group").dataset.gid : +colourBtn.closest(".ov-row").dataset.id;
      openColour(kind, id, colourBtn);
      return;
    }
    const gbtn = ev.target.closest("[data-gact]");
    if (gbtn) {
      const gid = gbtn.closest(".ov-group").dataset.gid;
      const g = state.groups.find((x) => x.id === gid);
      const act = gbtn.dataset.gact;
      if (act === "collapse") { g.collapsed = !g.collapsed; restructure(false); return; }
      if (act === "up") state.groups = G.moveGroup(state.groups, gid, -1);
      if (act === "down") state.groups = G.moveGroup(state.groups, gid, +1);
      if (act === "remove") {
        const r = G.removeGroup(state.accounts, state.groups, gid);
        state.accounts = r.accounts; state.groups = r.groups;
      }
      restructure();
      return;
    }
    const btn = ev.target.closest("[data-act]");
    if (!btn) return;
    const id = +btn.closest(".ov-row").dataset.id;
    if (btn.dataset.act === "edit") return openCard(id);
    if (btn.dataset.act === "nudge-up" || btn.dataset.act === "nudge-down") {
      state.accounts = G.nudgeAccount(state.accounts, state.groups, id, btn.dataset.act === "nudge-up" ? -1 : 1);
      restructure();
      const again = ov.querySelector(`.ov-row[data-id="${id}"] [data-act="${btn.dataset.act}"]`);
      if (again && !again.disabled) again.focus();
    }
  });

  // --- overview: group renaming (no re-render while typing)
  ov.addEventListener("input", (ev) => {
    if (!ev.target.classList.contains("ov-gname")) return;
    edited();
    const g = state.groups.find((x) => x.id === ev.target.closest(".ov-group").dataset.gid);
    g.name = ev.target.value;
    document.querySelectorAll(`.acc-group option[value="${CSS.escape(g.id)}"]`).forEach((o) => { o.textContent = g.name || "Group"; });
    document.querySelectorAll(`.acc-section-title[data-gid="${CSS.escape(g.id)}"] .t`).forEach((t) => { t.textContent = g.name || "Group"; });
    update();
  });
  ov.addEventListener("keydown", (ev) => {
    if (ev.target.classList.contains("ov-gname") && ev.key === "Enter") ev.target.blur();
  });

  // --- overview: drag and drop
  let dragId = null;
  const clearDrop = () => ov.querySelectorAll(".drop-before,.drop-after,.drop-end").forEach((el) => el.classList.remove("drop-before", "drop-after", "drop-end"));

  ov.addEventListener("dragstart", (ev) => {
    const row = ev.target.closest(".ov-row");
    if (!row) return;
    dragId = +row.dataset.id;
    row.classList.add("dragging");
    ev.dataTransfer.effectAllowed = "move";
    try { ev.dataTransfer.setData("text/plain", String(dragId)); } catch (_) { /* old browsers */ }
  });

  function dropTarget(ev) {
    const row = ev.target.closest(".ov-row");
    if (row && +row.dataset.id !== dragId) {
      const r = row.getBoundingClientRect();
      const before = ev.clientY < r.top + r.height / 2;
      return { el: row, cls: before ? "drop-before" : "drop-after", list: row.closest(".ov-list"), row, before };
    }
    if (row) return null; // over itself
    const sec = ev.target.closest(".ov-group");
    if (!sec) return null;
    const list = $(".ov-list", sec);
    return { el: list, cls: "drop-end", list, row: null };
  }

  ov.addEventListener("dragover", (ev) => {
    if (dragId === null) return;
    const t = dropTarget(ev);
    if (!t) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = "move";
    clearDrop();
    t.el.classList.add(t.cls);
  });
  ov.addEventListener("dragleave", (ev) => { if (!ov.contains(ev.relatedTarget)) clearDrop(); });
  ov.addEventListener("drop", (ev) => {
    if (dragId === null) return;
    const t = dropTarget(ev);
    if (!t) return;
    ev.preventDefault();
    const gid = t.list.dataset.gid || null;
    let beforeId = null;
    if (t.row) {
      if (t.before) beforeId = +t.row.dataset.id;
      else {
        let next = t.row.nextElementSibling;
        while (next && (!next.classList.contains("ov-row") || +next.dataset.id === dragId)) next = next.nextElementSibling;
        beforeId = next ? +next.dataset.id : null;
      }
    }
    // dropping onto a collapsed group's header: open it so you can see where it went
    const g = state.groups.find((x) => x.id === gid);
    if (g && g.collapsed) g.collapsed = false;
    state.accounts = G.moveAccount(state.accounts, state.groups, dragId, gid, beforeId);
    dragId = null;
    restructure();
  });
  ov.addEventListener("dragend", () => {
    dragId = null;
    clearDrop();
    ov.querySelectorAll(".dragging").forEach((el) => el.classList.remove("dragging"));
  });

  // --- adding
  function typeOptions(select, selected) {
    select.innerHTML = "";
    for (const [k, p] of Object.entries(E.PRESETS)) {
      const o = document.createElement("option");
      o.value = k; o.textContent = p.label; o.selected = k === selected;
      select.appendChild(o);
    }
  }
  typeOptions($("#addType"), "isa");
  $("#addBtn").addEventListener("click", () => {
    if (state.accounts.length >= MAX_ACCOUNTS) return;
    const a = makeAccount($("#addType").value, { open: true });
    state.accounts.push(a);
    G.assignSlots(state.accounts);
    restructure();
    openCard(a.id, true);
  });
  $("#addGroupBtn").addEventListener("click", () => {
    if (state.groups.length >= MAX_GROUPS) return;
    const g = { id: newGroupId(), name: "New group", slot: null, collapsed: false };
    state.groups.push(g);
    G.assignSlots(state.groups);
    restructure();
    const inp = ov.querySelector(`.ov-group[data-gid="${CSS.escape(g.id)}"] .ov-gname`);
    if (inp) { inp.focus(); inp.select(); }
  });

  // ======================================================================
  // Colour picker, and "Mix colours"
  // ======================================================================
  document.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-mix-colours]");
    if (!b || !state.accounts.length) return;
    edited();
    G.mixColours(state.accounts); // in stacking order, so neighbouring bands contrast
    G.mixColours(state.groups);
    restructure();
    setStatus("Colours mixed. Neighbouring bands contrast, even for colour-blind eyes. Press again for another mix.");
  });
  const pop = $("#colourPop");
  let popFor = null;

  function openColour(kind, id, anchor) {
    const items = kind === "group" ? state.groups : state.accounts;
    const item = items.find((x) => x.id === id);
    if (!item) return;
    popFor = { kind, id, anchor };
    $(".cp-title", pop).textContent = kind === "group" ? `Colour for group “${item.name}”` : `Colour for ${item.name}`;
    const sw = [];
    for (let k = 1; k <= G.SLOTS; k++) {
      const holder = items.find((x) => x.slot === k);
      const label = holder && holder !== item ? holder.name : "";
      sw.push(`<button type="button" class="cp-swatch" style="--dot:var(--series-${k})" data-slot="${k}" aria-pressed="${item.slot === k}" aria-label="Colour ${k}${label ? `, used by ${esc(label)}` : ""}">${label ? `<span>${esc(label)}</span>` : ""}</button>`);
    }
    $(".cp-swatches", pop).innerHTML = sw.join("");
    pop.hidden = false;
    const r = anchor.getBoundingClientRect();
    const pw = pop.offsetWidth, ph = pop.offsetHeight;
    let left = Math.min(r.left, window.innerWidth - pw - 8);
    let top = r.bottom + 8;
    if (top + ph > window.innerHeight - 8) top = Math.max(8, r.top - ph - 8);
    pop.style.left = Math.max(8, left) + "px";
    pop.style.top = top + "px";
    const current = pop.querySelector('[aria-pressed="true"]') || pop.querySelector(".cp-swatch");
    current.focus();
  }
  function closeColour(refocus) {
    if (pop.hidden) return;
    pop.hidden = true;
    if (refocus && popFor && popFor.anchor.isConnected) popFor.anchor.focus();
    popFor = null;
  }
  pop.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-slot]");
    if (!b || !popFor) return;
    const { kind, id } = popFor;
    const items = kind === "group" ? state.groups : state.accounts;
    G.setSlot(items, items.find((x) => x.id === id), +b.dataset.slot);
    closeColour(false);
    restructure();
    const sel = kind === "group"
      ? `.ov-group[data-gid="${CSS.escape(id)}"] [data-colour]`
      : `.ov-row[data-id="${id}"] [data-colour]`;
    const again = ov.querySelector(sel);
    if (again) again.focus();
  });
  pop.addEventListener("keydown", (ev) => {
    const btns = [...pop.querySelectorAll(".cp-swatch")];
    const i = btns.indexOf(document.activeElement);
    const move = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 4, ArrowUp: -4 }[ev.key];
    if (move && i >= 0) { ev.preventDefault(); btns[(i + move + btns.length) % btns.length].focus(); }
  });
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") closeColour(true); });
  document.addEventListener("pointerdown", (ev) => {
    if (!pop.hidden && !pop.contains(ev.target) && !(popFor && popFor.anchor.contains(ev.target))) closeColour(false);
  });
  window.addEventListener("resize", () => closeColour(false));

  // ======================================================================
  // Account detail cards
  // ======================================================================
  const list = $("#accounts");
  const tpl = $("#accountTpl");

  function groupOptions(select, selected) {
    select.innerHTML = "";
    const none = document.createElement("option");
    none.value = ""; none.textContent = "No group"; none.selected = !selected;
    select.appendChild(none);
    for (const g of state.groups) {
      const o = document.createElement("option");
      o.value = g.id; o.textContent = g.name || "Group"; o.selected = g.id === selected;
      select.appendChild(o);
    }
  }

  function renderAccounts() {
    list.innerHTML = "";
    const hasGroups = state.groups.length > 0;
    for (const { group, accounts } of G.sections(state.accounts, state.groups)) {
      if (!accounts.length) continue;
      if (hasGroups) {
        const h = document.createElement("div");
        h.className = "acc-section-title";
        h.dataset.gid = group ? group.id : "";
        h.innerHTML = group
          ? `<span class="dot sq" style="--dot:var(--series-${group.slot});cursor:default;width:12px;height:12px" aria-hidden="true"></span><span class="t"></span>`
          : `<span class="t"></span>`;
        $(".t", h).textContent = group ? group.name || "Group" : "Not in a group";
        list.appendChild(h);
      }
      for (const a of accounts) {
        const card = tpl.content.firstElementChild.cloneNode(true);
        card.dataset.id = a.id;
        card.classList.toggle("open", !!a.open);
        $('[data-act="toggle"]', card).setAttribute("aria-expanded", String(!!a.open));
        card.style.setProperty("--swatch", `var(--series-${a.slot})`);
        typeOptions($('[data-field="type"]', card), a.type);
        groupOptions($('[data-field="groupId"]', card), a.groupId);
        $('[data-field="groupId"]', card).hidden = !hasGroups;
        card.querySelectorAll("[data-field]").forEach((inp) => {
          const f = inp.dataset.field;
          if (f === "type" || f === "groupId" || f === "owner") return;
          if (inp.type === "checkbox") inp.checked = !!a[f];
          else inp.value = a[f] ?? "";
        });
        renderStages(card, a);
        list.appendChild(card);
      }
    }
    // whose account (couples only)
    list.querySelectorAll(".account").forEach((card) => {
      const a = state.accounts.find((x) => x.id === +card.dataset.id);
      const sel = $('[data-field="owner"]', card);
      sel.hidden = !isCouple();
      sel.innerHTML = [["p1", name1()], ["p2", name2()], ["joint", "Joint"]].map(([v, l]) => `<option value="${v}"${(a.owner || "p1") === v ? " selected" : ""}>${esc(l)}</option>`).join("");
      const note = $(".owner-note", card);
      note.hidden = !(isCouple() && a.owner === "p2");
      note.textContent = `Ages on this account (stop paying in, accessible from, cash out) are ${poss(name2())} ages.`;
    });
    paintCurrency();
    paintExpandAll();
    if (state.settings.income) paintIncomeMode();
  }

  function paintExpandAll() {
    const anyClosed = state.accounts.some((a) => !a.open);
    $("#expandAllBtn span").textContent = anyClosed ? "Open all" : "Close all";
    $("#expandAllBtn").hidden = !state.accounts.length;
  }
  $("#expandAllBtn").addEventListener("click", () => {
    const open = state.accounts.some((a) => !a.open);
    state.accounts.forEach((a) => { a.open = open; });
    list.querySelectorAll(".account").forEach((c) => {
      c.classList.toggle("open", open);
      $('[data-act="toggle"]', c).setAttribute("aria-expanded", String(open));
    });
    paintExpandAll();
    save();
  });

  function openCard(id, focusName) {
    const a = state.accounts.find((x) => x.id === id);
    if (!a) return;
    goPage("plan");
    a.open = true;
    const card = list.querySelector(`.account[data-id="${id}"]`);
    if (!card) return;
    card.classList.add("open");
    $('[data-act="toggle"]', card).setAttribute("aria-expanded", "true");
    paintExpandAll();
    save();
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    card.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    card.classList.remove("flash"); void card.offsetWidth; card.classList.add("flash");
    const name = $(".acc-name", card);
    if (focusName) { name.focus({ preventScroll: true }); name.select(); }
  }

  const findAcc = (el) => {
    const card = el.closest(".account");
    return card ? [card, state.accounts.find((a) => a.id === +card.dataset.id)] : [null, null];
  };

  list.addEventListener("input", (ev) => {
    if (ev.target.dataset.stage) {
      const inp = ev.target;
      const [, acc] = findAcc(inp);
      const si = +inp.closest(".stage-row").dataset.si;
      if (!acc || !acc.stages[si]) return;
      edited();
      acc.stages[si][inp.dataset.stage] = inp.value === "" ? "" : Math.max(0, parseFloat(inp.value) || 0);
      update();
      return;
    }
    const inp = ev.target; const f = inp.dataset.field;
    if (!f || f === "type" || f === "groupId" || f === "owner") return;
    const [, a] = findAcc(inp);
    if (!a) return;
    edited();
    if (inp.type === "checkbox") a[f] = inp.checked;
    else if (f === "name" || inp.tagName === "SELECT") a[f] = inp.value;
    else if (OPTIONAL.has(f)) a[f] = inp.value;
    else a[f] = inp.value === "" ? 0 : parseFloat(inp.value);
    // a cash-out is a set amount or a share, not both
    const other = { cashOutAmount: "cashOutPct", cashOutPct: "cashOutAmount" }[f];
    if (other && inp.value !== "" && a[other] !== "") { a[other] = ""; syncCardFields(); }
    update();
  });

  list.addEventListener("change", (ev) => {
    const f = ev.target.dataset.field;
    const [, a] = findAcc(ev.target);
    if (!a) return;
    if (f === "owner") {
      edited();
      a.owner = ev.target.value;
      renderOverview(); renderAccounts(); renderDepositList(); update();
      return;
    }
    if (f === "groupId") {
      state.accounts = G.moveAccount(state.accounts, state.groups, a.id, ev.target.value || null, null);
      restructure();
      const card = list.querySelector(`.account[data-id="${a.id}"] .acc-group`);
      if (card) card.focus();
      return;
    }
    if (f !== "type") return;
    edited();
    const oldLabel = typeLabel(a);
    const fresh = makeAccount(ev.target.value);
    nextId--; // makeAccount consumed an id we don't need
    for (const k of PRESET_FIELDS) a[k] = fresh[k];
    if (a.name === oldLabel) a.name = fresh.name;
    a.type = ev.target.value;
    renderOverview();
    renderAccounts();
    update();
  });

  list.addEventListener("click", (ev) => {
    const modeBtn = ev.target.closest("[data-pen-mode]");
    if (modeBtn) {
      const [, acc] = findAcc(modeBtn);
      if (!acc || acc.contribMode === modeBtn.dataset.penMode) return;
      edited();
      acc.contribMode = modeBtn.dataset.penMode;
      update();
      return;
    }
    const btn = ev.target.closest("[data-act]");
    if (!btn) return;
    const [card, a] = findAcc(btn);
    if (!a) return;
    if (btn.dataset.act === "toggle") {
      a.open = !a.open;
      card.classList.toggle("open", a.open);
      btn.setAttribute("aria-expanded", String(a.open));
      paintExpandAll();
      save();
      return;
    }
    if (btn.dataset.act === "remove") {
      state.accounts = state.accounts.filter((x) => x !== a);
      restructure();
      return;
    }
    if (btn.dataset.act === "add-stage" || btn.dataset.act === "del-stage") {
      edited();
      a.stages = a.stages || [];
      if (btn.dataset.act === "add-stage") a.stages.push({ age: stageAgeDefault(a), monthly: "" });
      else a.stages.splice(+btn.closest(".stage-row").dataset.si, 1);
      renderStages(card, a);
      update();
      const rows = card.querySelectorAll(".stage-row");
      const focus = btn.dataset.act === "add-stage" ? rows[rows.length - 1] && $('[data-stage="monthly"]', rows[rows.length - 1]) : $('[data-act="add-stage"]', card);
      if (focus) focus.focus();
    }
  });

  // ---------- toolbar ----------
  $("#exportBtn").addEventListener("click", () => {
    const appVersion = (document.querySelector('meta[name="app-version"]') || {}).content || "";
    const blob = new Blob([JSON.stringify({ app: "WealthProjection", version: 3, appVersion, ...state }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url; link.download = `wealth-projection-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  $("#importFile").addEventListener("change", async (ev) => {
    const file = ev.target.files[0];
    ev.target.value = "";
    if (!file) return;
    try {
      state = sanitise(JSON.parse(await file.text()));
      boot();
      setStatus(`Imported ${file.name}.`);
    } catch (err) {
      setStatus("Couldn't import that file: " + err.message, true);
    }
  });
  // ---------- demo / clear ----------
  function setStatus(msg, err) {
    const el = $("#status");
    el.textContent = msg || "";
    el.classList.toggle("err", !!err);
  }

  // Two-click confirm (no confirm(): it's blocked in sandboxed frames, and this is quicker)
  const armed = new Map();
  function confirmTwice(btn, askLabel, action) {
    const label = btn.querySelector("span") || btn;
    if (armed.has(btn)) {
      clearTimeout(armed.get(btn).t);
      label.textContent = armed.get(btn).text;
      btn.classList.remove("confirm");
      armed.delete(btn);
      action();
      return;
    }
    const text = label.textContent;
    label.textContent = askLabel;
    btn.classList.add("confirm");
    armed.set(btn, { text, t: setTimeout(() => { label.textContent = text; btn.classList.remove("confirm"); armed.delete(btn); }, 3500) });
  }

  function loadDemo() {
    state = demoState();
    boot();
    setStatus("Demo loaded: a made-up plan. Change anything to make it yours.");
  }
  function clearAll() {
    state = emptyState();
    boot();
    setStatus("Cleared. Add your first account to start.");
    goPage("plan");
    $("#addType").focus();
  }

  $("#demoBtn").addEventListener("click", (ev) => {
    if (state.demo || isEmpty()) return loadDemo();
    confirmTwice(ev.currentTarget, "Replace my plan with the demo?", loadDemo);
  });
  $("#clearBtn").addEventListener("click", (ev) => {
    if (isEmpty()) return setStatus("Already clear.");
    if (state.demo) return clearAll(); // nothing of yours to lose
    confirmTwice(ev.currentTarget, "Click again to clear everything", clearAll);
  });
  document.addEventListener("click", (ev) => {
    if (ev.target.closest("[data-wizard-edit]")) { setFull(false); window.WealthWizard.open({ edit: true }); }
    else if (ev.target.closest("[data-wizard]")) window.WealthWizard.open();
    else if (ev.target.closest("[data-clear]")) clearAll();
    else if (ev.target.closest("[data-demo]")) loadDemo();
    else if (ev.target.closest("[data-add-first]")) {
      goPage("plan");
      $("#addType").focus();
      $("#addBtn").click();
    }
  });
  $("#importLabel").addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); $("#importFile").click(); }
  });

  function paintDemo() {
    $("#demoBand").hidden = !state.demo;
    $("#brandSub").textContent = state.demo
      ? "Showing the demo · clear it to start your own"
      : "Every account compounding on its own terms · saved in this browser only";
  }

  document.querySelectorAll("[data-basis]").forEach((b) => b.addEventListener("click", () => { state.ui.basis = b.dataset.basis; update(); }));
  document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => {
    state.ui.view = b.dataset.view;
    if (b.dataset.chart) state.ui.chartType = b.dataset.chart;
    update();
  }));
  document.querySelectorAll("[data-by]").forEach((b) => b.addEventListener("click", () => { state.ui.chartBy = b.dataset.by; update(); }));

  // ======================================================================
  // FIRE types panel
  // ======================================================================
  const fireList = $("#fireList");
  function renderFireList() {
    fireList.innerHTML = E.FIRE_TYPES.map((t) => `
      <div class="fire-row" data-key="${t.key}">
        <label class="fire-show"><input type="checkbox" data-fire-show="${t.key}" aria-label="Show ${esc(t.name)} on the chart"><span class="dash" aria-hidden="true"></span></label>
        <div class="fire-nm"><b>${esc(t.name)} <span class="goal-chip">Your goal</span><span class="fit-chip">Good fit</span></b><span>${esc(t.blurb)}</span><span class="fire-spend"></span>
          <label class="goal-pick"><input type="radio" name="fireGoal" value="${t.key}"> Make this my goal</label></div>
        <div class="fire-need"><span class="k">Need</span><b class="v-need"></b></div>
        <div class="fire-prog"><div class="bar"><i></i></div><span class="pc"></span></div>
        <div class="fire-when"><span class="k k1"></span><b class="v1"></b></div>
        <div class="fire-when"><span class="k k2"></span><b class="v2"></b></div>
      </div>`).join("");
  }
  fireList.addEventListener("change", (ev) => {
    if (ev.target.name === "fireGoal") {
      state.ui.fireGoal = ev.target.value;
      if (ev.target.value === "none" && state.settings.retireMode !== "spa") {
        state.settings.retireMode = "spa";
        syncRetireRadios();
        setStatus("No FIRE: the plan now stops work at State Pension age. Change it under Stop working.");
      }
      if (!state.ui.fireShow.includes(ev.target.value)) state.ui.fireShow = E.FIRE_TYPES.map((t) => t.key).filter((x) => x === ev.target.value || state.ui.fireShow.includes(x));
      update();
      return;
    }
    const k = ev.target.dataset.fireShow;
    if (!k) return;
    if (!ev.target.checked && k === state.ui.fireGoal) { ev.target.checked = true; setStatus("Your goal always shows on the chart. Pick another goal first."); return; }
    const set = new Set(state.ui.fireShow);
    if (ev.target.checked) set.add(k); else set.delete(k);
    state.ui.fireShow = E.FIRE_TYPES.map((t) => t.key).filter((x) => set.has(x));
    update();
  });
  $("#fireAdjustBtn").addEventListener("click", (ev) => {
    const box = $("#fireSettings");
    box.hidden = !box.hidden;
    ev.currentTarget.setAttribute("aria-expanded", String(!box.hidden));
  });
  document.querySelectorAll("[data-fire]").forEach((inp) => inp.addEventListener("input", () => {
    edited();
    state.settings.fire[inp.dataset.fire] = inp.value;
    update();
  }));

  let fireTimer = null;
  let lastFire = null;
  const fireOf = (key) => (lastFire || []).find((t) => t.key === key);
  function paintFire(list, withStops) {
    const s = state.settings;
    const age = (a) => (a === null ? "—" : a === undefined ? "…" : ageStr(a));
    for (const t of list) {
      const row = fireList.querySelector(`.fire-row[data-key="${t.key}"]`);
      if (!row) continue;
      $("input", row).checked = state.ui.fireShow.includes(t.key);
      row.classList.toggle("shown", state.ui.fireShow.includes(t.key));
      row.classList.toggle("main", t.key === mainFireKey());
      row.classList.toggle("goal", t.key === state.ui.fireGoal);
      $('input[name="fireGoal"]', row).checked = t.key === state.ui.fireGoal;
      let spend = "";
      if (t.spend !== null && t.key !== "barista") spend = `${fmt(t.spend)} a year`;
      if (t.key === "barista") spend = `${fmt(t.spend)} a year, ${fmt(t.income)} of it from part-time work${t.until ? ` until ${t.until}` : ""}`;
      if (t.key === "coast") {
        spend = `Grows to ${fmt(t.fullNumber)} by ${t.coastAge} at about ${(t.realGrowth * 100).toFixed(1)}% a year after inflation`;
        if (t.fit === "now") spend += `. You already have the nest egg: you could stop saving and let it grow.`;
        else if (t.fit === "close") spend += `. You're ${Math.round(t.progress * 100)}% of the way there.`;
      }
      row.classList.toggle("fit", t.key === "coast" && t.fit === "now" && state.ui.fireGoal !== "coast");
      $(".fire-spend", row).textContent = spend;
      $(".v-need", row).textContent = fmt(t.number);
      const pct = Math.round(t.progress * 100);
      $(".bar i", row).style.width = Math.min(100, pct) + "%";
      $(".pc", row).textContent = pct >= 100 ? "Done" : pct + "%";
      row.classList.toggle("done", pct >= 100);
      if (t.key === "none") {
        $("input[data-fire-show]", row).closest("label").style.visibility = "hidden";
        $(".fire-need .k", row).textContent = `Pot at ${t.retireAge}`;
        $(".fire-spend", row).textContent = `Safe income ${fmt(t.pot * (+s.swr || 4) / 100)} a year from savings + ${fmt(t.stateIncome)} State Pension`;
        $(".pc", row).textContent = pct >= 100 ? "Covered" : `${pct}% covered`;
        $(".k1", row).textContent = "Income a year";
        $(".v1", row).textContent = fmt(t.safeIncome);
        $(".k2", row).textContent = "Money lasts";
        $(".v2", row).textContent = !withStops ? "…" : t.lastsTo === null ? (s.endMode === "forever" ? "for good" : `to ${s.endAge}`) : `until ${ageStr(t.lastsTo)}`;
        continue;
      }
      if (t.key === "coast") {
        $(".v1", row).textContent = !withStops ? "…" : t.reachedAge === null ? `Not before ${t.coastAge}` : ageStr(t.reachedAge);
        $(".k2", row).textContent = "Retire at";
        $(".v2", row).textContent = ageStr(t.coastAge);
      } else {
        $(".k1", row).textContent = "Reached at";
        $(".v1", row).textContent = t.reachedAge === null ? `Not by ${s.endAge}` : age(t.reachedAge);
        $(".k2", row).textContent = t.key === "barista" ? "Part-time from" : "Could stop at";
        $(".v2", row).textContent = !withStops ? "…" : t.stopAge === null ? "Not in plan" : ageStr(t.stopAge);
      }
    }
    // placeholders show what an empty spending box means
    const spend = +s.annualSpend || 0;
    const ph = { leanSpend: 0.7, chubbySpend: 1.5, fatSpend: 2 };
    for (const k in ph) { const el = $(`[data-fire="${k}"]`); if (el) el.placeholder = `${Math.round(spend * ph[k]).toLocaleString("en-GB")} (auto)`; }
  }
  // the bold target: regular FIRE if shown, else the first one shown
  const lineKeys = () => state.ui.fireShow.filter((k) => k !== "none"); // No FIRE has no target line
  const mainFireKey = () => (lineKeys().includes(state.ui.fireGoal) ? state.ui.fireGoal : lineKeys().includes("fire") ? "fire" : lineKeys()[0] || null);
  function scheduleFireStops() {
    clearTimeout(fireTimer);
    fireTimer = setTimeout(() => {
      const p = planInputs();
      const full = E.fireTypes(p.accounts, p.settings);
      lastFire = full;
      paintFire(full, true);
      paintFullSum();
    }, 160);
  }

  // ======================================================================
  // Full-screen chart
  // ======================================================================

  // ---------- the investing dial: a what-if on how much of take-home goes into the accounts ----------
  // While it's moved, every £ a month payment (stages too) is scaled by the same factor, so the mix
  // between accounts stays the same; ISA payments stop at the allowances. % of salary pensions are left
  // alone (they follow your salary). Nothing changes in the plan until "Use these amounts".
  let dial = null; // { pct } or null for the plan as it is
  const takeHomeMonthly = () => ((+state.settings.income.pay || 0) + (isCouple() ? +state.settings.couple.income2.pay || 0 : 0)) / 12;
  const savingNow = () => state.accounts.reduce((t, a) => t + (salaryPension(a) ? 0 : +a.monthly || 0), 0);
  function dialBase() {
    const th = takeHomeMonthly(), s0 = savingNow();
    return { th, s0, byPay: th > 0, pct0: th > 0 ? (s0 / th) * 100 : 100 };
  }
  function dialFactor() {
    if (!dial) return 1;
    const b = dialBase();
    if (b.s0 <= 0) return 1;
    return b.byPay ? ((dial.pct / 100) * b.th) / b.s0 : dial.pct / 100;
  }
  /** What the projection runs on: the plan, or the plan with the dial's what-if applied. */
  function planInputs() {
    const k = dialFactor();
    if (!dial || Math.abs(k - 1) < 1e-9) return { accounts: state.accounts, settings: state.settings };
    const scale = (m) => (blank(m) ? m : (+m || 0) * k);
    return {
      accounts: state.accounts.map((a) => (salaryPension(a) ? a : { ...a, monthly: scale(a.monthly), stages: (a.stages || []).map((st) => ({ ...st, monthly: scale(st.monthly) })) })),
      settings: state.settings.allowanceMode === "off" ? state.settings : { ...state.settings, allowanceMode: "cap" },
    };
  }
  function paintDial(sim) {
    const box = $("#fsDial");
    const range = $("#rateDial");
    const b = dialBase();
    const off = b.s0 <= 0;
    range.disabled = off;
    range.max = b.byPay ? 100 : 300;
    const v = dial ? dial.pct : Math.round(b.pct0);
    if (document.activeElement !== range) range.value = String(Math.min(+range.max, v));
    box.classList.toggle("moved", !!dial);
    $("#rateApply").hidden = !dial;
    $("#rateReset").hidden = !dial;
    if (off) {
      $("#rateOut").textContent = "—";
      $("#rateSub").textContent = "Add monthly payments to your accounts to try this.";
      return;
    }
    const going = b.s0 * dialFactor();
    $("#rateOut").textContent = b.byPay ? `${v}% of take-home` : `${v}% of what you pay in`;
    const capRow = dial ? sim.rows.find((r) => r.capped > 0.5) : null;
    $("#rateSub").textContent = (dial ? `${fmt(going)}/mo instead of ${fmt(b.s0)}/mo` : `${fmt(b.s0)}/mo into your accounts`)
      + (capRow ? ` · ISA limits hold back ${fmt(capRow.capped / capRow.inflationIndex)}/yr from ${ageStr(capRow.age - 1)}` : "")
      + (b.byPay ? "" : " · add your take-home pay to see it as a share of income");
  }
  $("#rateDial").addEventListener("input", (ev) => {
    const b = dialBase();
    const pct = +ev.target.value;
    const asPlanned = b.byPay ? pct === Math.round(b.pct0) : pct === 100;
    dial = asPlanned ? null : { pct };
    // one recalculation per frame while dragging, so slower phones keep up
    if (!dialFrame) dialFrame = requestAnimationFrame(() => { dialFrame = 0; update(); });
  });
  let dialFrame = 0;
  $("#rateReset").addEventListener("click", () => { dial = null; update(); $("#rateDial").focus(); });
  $("#rateApply").addEventListener("click", () => {
    const k = dialFactor();
    if (!dial || k === 1) return;
    const capped = lastResult && lastResult.sim.totals.capped > 0.5;
    edited();
    const round = (m) => (blank(m) ? m : Math.round((+m || 0) * k));
    state.accounts.forEach((a) => {
      if (salaryPension(a)) return;
      a.monthly = round(a.monthly);
      a.stages = (a.stages || []).map((st) => ({ ...st, monthly: round(st.monthly) }));
    });
    // the preview capped the ISAs; keep that, so the plan matches what was shown
    if (capped && state.settings.allowanceMode === "warn") state.settings.allowanceMode = "cap";
    const pct = dial.pct;
    dial = null;
    renderOverview();
    renderAccounts();
    update();
    setStatus(dialBase().byPay ? `Your plan now puts ${Math.round(pct)}% of take-home into your accounts.` : "Your plan's monthly payments are updated.");
  });
  // page buttons inside full screen
  $("#fsBar").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-fs-page]");
    if (!b) return;
    if (b.dataset.fsPage === "plan") goPage("plan"); // leaves full screen
    else { setFull(false); goPage("projection"); }
  });
  function paintFullSum() {
    const box = $("#fullSum");
    if (!lastResult || !lastFire) { box.innerHTML = ""; return; }
    const g = fireOf(state.ui.fireGoal) || fireOf("fire");
    if (g && g.key === "none") {
      const pctN = Math.round(g.progress * 100);
      const cellN = (k, val, sub) => `<div class="fs-cell"><span class="k">${esc(k)}</span><b>${esc(val)}</b>${sub ? `<span class="s">${esc(sub)}</span>` : ""}</div>`;
      const lasts = g.lastsTo === undefined ? "…" : g.lastsTo === null ? lastsTo(lastResult.sim) : `until ${bothAges(g.lastsTo)}`;
      box.innerHTML = `<div class="fs-cells">
        <div class="fs-goal"><span class="k">Your plan</span><b>No FIRE</b><div class="bar"><i style="width:${Math.min(100, pctN)}%"></i></div><span class="s">Income covers ${pctN}% of your spending</span></div>
        ${cellN("Retire at", bothAges(g.retireAge), "State Pension age")}
        ${cellN(`Pot at ${g.retireAge}`, fmt(g.pot), `${fmt(g.potAccessible)} you can reach then`)}
        ${cellN("Income a year", fmt(g.safeIncome), `${fmt(g.safeIncome / 12)} a month, with State Pension`)}
        ${cellN("You plan to spend", fmt(g.spend), "a year")}
        ${cellN("Money lasts", lasts, "")}
        ${(() => { const dd = decumulation(lastResult.sim, lastResult.retireAge); return dd && !dd.runsOut ? cellN(`Left at ${ageStr(dd.endAge)}`, fmt(dd.endNet), `net worth · ${fmt(dd.endInvested)} invested`) : ""; })()}
      </div><div class="fs-btns"><button type="button" class="btn sm" data-wizard-edit>${ico("presentation")}Change my answers</button></div>`;
      return;
    }
    const { sim, retireAge } = lastResult;
    const never = state.settings.retireMode === "never";
    const pct = Math.round(g.progress * 100);
    const v = (a) => (a === undefined ? "…" : a === null ? "—" : bothAges(a));
    const stopLabel = g.key === "coast" ? "Coasting from" : g.key === "barista" ? "Part-time from" : "Could stop at";
    const stopVal = g.key === "coast" ? v(g.reachedAge) : v(g.stopAge);
    const cell = (k, val, sub) => `<div class="fs-cell"><span class="k">${esc(k)}</span><b>${esc(val)}</b>${sub ? `<span class="s">${esc(sub)}</span>` : ""}</div>`;
    const cells = [
      `<div class="fs-goal"><span class="k">Your goal</span><b>${esc(g.name)}</b><div class="bar"><i style="width:${Math.min(100, pct)}%"></i></div><span class="s">${pct >= 100 ? "Reached" : pct + "% there"} · need ${esc(fmt(g.number))}</span></div>`,
      cell(stopLabel, stopVal, g.key === "coast" ? `then retire at ${g.coastAge}` : g.key === "fire" ? "with money lasting " + lastsTo(sim) : ""),
      cell("Reached at", g.key === "coast" ? `${g.coastAge}` : v(g.reachedAge), "if you keep saving"),
      never ? cell("Plan", "Just growth", "no stop age set") : cell("Your plan stops work at", retireAge === null ? "—" : bothAges(retireAge), shortLine(sim, true)),
    ];
    if (sim.home && sim.home.startLoan > 0) cells.push(cell("Mortgage-free", v(sim.home.paidOffAge), `${fmt(sim.home.payment)} a month`));
    const dd = never ? null : decumulation(sim, retireAge);
    if (dd) cells.push(dd.runsOut ? cell("Runs out at", bothAges(dd.outAge), "in retirement")
      : cell(`Left at ${ageStr(dd.endAge)}`, fmt(dd.endNet), `net worth · ${fmt(dd.endInvested)} invested`));
    box.innerHTML = `<div class="fs-cells">${cells.join("")}</div>
      <div class="fs-btns"><button type="button" class="btn sm" data-wizard-edit>${ico("presentation")}Change my answers</button></div>`;
  }

  function setFull(on) {
    const panel = $("#chartPanel");
    // the dial is a what-if for full screen only: leaving drops it (unless it was used)
    if (!on && dial) { dial = null; update(); }
    panel.classList.toggle("full", on);
    document.body.classList.toggle("chart-full", on);
    const btn = $("#fullBtn");
    btn.setAttribute("aria-pressed", String(on));
    btn.querySelector("span").textContent = on ? "Exit full screen" : "Full screen";
    btn.querySelector("svg").outerHTML = ico(on ? "minimize-2" : "maximize-2");
    if (state.ui.view === "chart") requestAnimationFrame(drawChart);
    if (on) $("#chart").focus({ preventScroll: true });
    else btn.focus();
  }
  $("#fullBtn").addEventListener("click", () => setFull(!$("#chartPanel").classList.contains("full")));
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && $("#chartPanel").classList.contains("full") && !$("#colourPop").contains(document.activeElement)) {
      // first Esc clears the hovered year (the chart stops it there); a second one leaves full screen
      setFull(false);
    }
  });

  // ======================================================================
  // Results
  // ======================================================================
  let lastResult = null;

  function compute() {
    const { accounts, settings: s } = planInputs();
    let retireAge = null;
    let autoFailed = false;
    if (s.retireMode === "auto") {
      retireAge = E.earliestSustainableAge(accounts, s);
      if (retireAge === null) autoFailed = true;
    } else if (s.retireMode === "spa") {
      retireAge = E.spaAge(s); // normal retirement: when the State Pension starts
    } else if (s.retireMode === "fixed") {
      const n = parseFloat(s.retireAge);
      retireAge = Number.isFinite(n) ? n : null;
    }
    const sim = E.simulate(accounts, s, retireAge);
    return { sim, retireAge, autoFailed, fireNum: E.fireNumber(s), fireAge: E.fireNumberAge(accounts, s) };
  }

  const rowAt = (rows, age) => rows.find((r) => r.age >= age - 1e-6) || rows[rows.length - 1];
  const byGroups = () => state.ui.chartBy === "groups" && state.groups.length > 0;
  const byPeople = () => state.ui.chartBy === "people" && isCouple();
  const chartBy = () => (byPeople() ? "people" : byGroups() ? "groups" : "accounts");

  /** Series for chart & table: one per account, or one per group (+ "Not in a group"). */
  // per row, the sum over some accounts of their balance, or of what was paid in (never more than the balance)
  const sumOf = (rows, idx, what) => rows.map((r) => idx.reduce((t, i) => t + (what === "paid" ? Math.min(r.paid[i], r.balances[i]) : r.balances[i]), 0));
  function buildSeries(rows) {
    if (byPeople()) {
      // one band per person (+ joint). Fixed colours so each person keeps theirs.
      return [["p1", name1(), "var(--series-1)"], ["p2", name2(), "var(--series-2)"], ["joint", "Joint", "var(--series-3)"]]
        .map(([o, nm, color]) => {
          const idx = state.accounts.map((a, i) => ((a.owner || "p1") === o ? i : -1)).filter((i) => i >= 0);
          return idx.length ? { name: nm, color, values: sumOf(rows, idx, "balances"), paid: sumOf(rows, idx, "paid") } : null;
        }).filter(Boolean);
    }
    if (!byGroups()) {
      return state.accounts.map((a, k) => ({ name: a.name, color: `var(--series-${a.slot})`, values: sumOf(rows, [k], "balances"), paid: sumOf(rows, [k], "paid") }));
    }
    const out = [];
    for (const { group, accounts } of G.sections(state.accounts, state.groups)) {
      if (!accounts.length) continue;
      const idx = accounts.map((a) => state.accounts.indexOf(a));
      out.push({
        name: group ? group.name || "Group" : "Not in a group",
        color: group ? `var(--series-${group.slot})` : "var(--loose)",
        values: sumOf(rows, idx, "balances"),
        paid: sumOf(rows, idx, "paid"),
      });
    }
    return out;
  }

  // "When I can afford it": find the earliest age and move the buying age (and the deposit cash-outs) to it
  let lastAfford = null;
  function resolveAfford() {
    const h = state.settings.home;
    lastAfford = null;
    if (!h.enabled || h.buyWhen !== "afford" || ownsNow()) return;
    lastAfford = E.affordableAge(state.accounts, state.settings, null);
    if (!lastAfford || lastAfford.age === null || lastAfford.age === +h.buyAge) return;
    const moved = E.withBuyAge(state.accounts, state.settings, lastAfford.age);
    state.accounts.forEach((a, i) => { a.cashOutAge = moved.accounts[i].cashOutAge; });
    h.buyAge = lastAfford.age;
    h.lastBuyAge = h.buyAge;
    $('[data-home="buyAge"]').value = h.buyAge;
    syncCardFields();
  }

  function update() {
    resolveAfford();
    save();
    const res = (lastResult = compute());
    const { sim, retireAge, autoFailed, fireNum, fireAge } = res;
    const s = sim.settings;
    const rows = sim.rows;
    const real = state.ui.basis === "real";
    const sc = (r) => (real ? 1 / r.inflationIndex : 1);
    const homeOn = !!sim.home;

    // toggles
    document.querySelectorAll("[data-basis]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.basis === state.ui.basis)));
    document.querySelectorAll("[data-view]").forEach((b) => b.setAttribute("aria-pressed",
      String(b.dataset.view === state.ui.view && (!b.dataset.chart || b.dataset.chart === state.ui.chartType))));
    document.querySelectorAll("[data-by]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.by === chartBy())));
    $('[data-by="groups"]').hidden = state.groups.length === 0;
    $('[data-by="people"]').hidden = !isCouple();
    $("#byToggle").hidden = state.groups.length === 0 && !isCouple();
    // by people the colours are fixed (one per person), so there's nothing to mix
    document.querySelectorAll("[data-mix-colours]").forEach((b) => { b.hidden = state.accounts.length < 2 || (b.classList.contains("mix-btn") && byPeople()); });
    $("#chartWrap").hidden = state.ui.view !== "chart";
    $("#tableWrap").hidden = state.ui.view !== "table";
    $("#chartTitle").textContent = real ? "Projected wealth · today's money" : "Projected wealth · future money";
    $("#showHomeWrap").hidden = !homeOn;
    $("#showEquity").checked = !!state.ui.showEquity;
    $("#showDebt").checked = !!state.ui.showDebt;
    $("#showPaid").checked = !!state.ui.showPaid;
    // nothing to show for the mortgage if there never is one
    $("#showDebt").closest("label").hidden = !rows.some((r) => r.mortgage > 0);

    paintDemo();
    const empty = state.accounts.length === 0;
    $("#emptyState").hidden = !empty;
    $("#tiles").hidden = empty;
    if (empty) $("#retireStrip").hidden = true;
    $("#chartPanel").hidden = empty;

    // ----- tiles
    const now = rows[0];
    const tiles = [];
    tiles.push(tile("Net worth today", fmt(now.netWorth),
      homeOn ? `${fmt(now.total)} invested · ${fmt(now.equity)} home equity` + (now.mortgage > 0 ? ` · ${fmt(now.mortgage)} owed` : "") : `${state.accounts.length} account${state.accounts.length === 1 ? "" : "s"}`));
    tiles.push(tile("FIRE number", fmt(fireNum),
      fireAge !== null ? `${fmt(s.annualSpend)}/yr at ${s.swr}% · reached at ${ageStr(fireAge)}` : `${fmt(s.annualSpend)}/yr at ${s.swr}% · not reached by ${s.endAge}`));
    if (state.settings.retireMode === "never") {
      const last = rows[rows.length - 1];
      tiles.push(tile(`Net worth at ${s.endAge}`, fmt(last.netWorth * sc(last)), "never stopping work", true));
    } else if (autoFailed) {
      tiles.push(tile("Earliest you can stop", "—", s.endMode === "forever" ? "money can't last for good at these numbers" : `money doesn't last to ${s.endAge} at these numbers`, true));
    } else {
      tiles.push(tile(state.settings.retireMode === "auto" ? "Earliest you can stop" : state.settings.retireMode === "spa" ? "Normal retirement at" : "Stopping work at",
        `Age ${retireAge}`, (isCouple() ? `${name2()} ${retireAge + ageGap()} · ` : "") + shortLine(sim), true));
    }
    const refAge = retireAge !== null && state.settings.retireMode !== "never" ? retireAge : Math.min(60, s.endAge);
    const at = rowAt(rows, refAge);
    tiles.push(tile(`Invested at ${ageStr(at.age)}`, fmt(at.total * sc(at)), `${fmt(at.accessible * sc(at))} accessible then`));

    const banners = [];
    if (sim.ranOutAge !== null && state.settings.retireMode !== "never") {
      const sh = shortInfo(sim);
      for (const g of sh.gaps) {
        banners.push(`Money runs short from age ${ageStr(g.from)} to ${ageStr(g.to)}: the accounts you can reach run dry before locked ones (like a pension) open. Pay more into accounts you can reach sooner, or stop work later.`);
      }
      if (sh.runsOut) banners.push(`Money runs out at age ${ageStr(sh.outAge)}, and spending isn't covered from then to ${s.endAge}. Spend less, pay in more, or stop work later.`);
    }
    if (sim.depleting && sim.ranOutAge === null && state.settings.retireMode !== "never") {
      banners.push(`Your money lasts to ${s.endAge}, but it's still shrinking then, so it wouldn't last for good. Spend less, pay in more, or stop work later.`);
    }
    $("#tiles").innerHTML = tiles.join("") + banners.map((b) => `<div class="banner">${ico("info")}<span>${esc(b)}</span></div>`).join("");

    { const p = planInputs(); lastFire = E.fireTypes(p.accounts, p.settings, { stopAges: false }); }
    paintFire(lastFire, false);
    scheduleFireStops();

    paintIncome(sim);
    paintRetireStrip(sim, retireAge);
    paintOverview(sim, refAge, sc);
    const allowOff = state.settings.allowanceMode === "off";
    lastIssues = allowOff ? [] : T.allowanceIssues(sim.accounts, rows, people(), new Date());
    paintAllowances(allowOff ? null : lastIssues, sim);
    paintStageNotes(sim);
    paintDial(sim);
    paintAccountResults(sim, refAge, sc);
    paintPensions(sim);
    paintGross();
    paintHome(sim, sc);

    // ----- legend
    const legend = [];
    if (homeOn && state.ui.showEquity) legend.push(`<span class="item"><span class="key" style="background:var(--home)"></span>Home equity</span>`);
    if (homeOn && state.ui.showDebt && rows.some((r) => r.mortgage > 0)) legend.push(`<span class="item"><span class="key hatch"></span>Mortgage owed</span>`);
    buildSeries(rows).forEach((sr) => legend.push(`<span class="item"><span class="key" style="background:${sr.color}"></span>${esc(sr.name)}</span>`));
    if (state.ui.showPaid && state.accounts.length) legend.push(`<span class="item paid-legend"><span class="key"></span>Paid in</span><span class="item paid-legend"><span class="key growth"></span>Growth</span>`);
    for (const k of lineKeys()) {
      const t = fireOf(k);
      if (t) legend.push(`<span class="item"><span class="line-key${k === mainFireKey() ? " main" : ""}"></span>${esc(t.name)}</span>`);
    }
    if (retireAge !== null && state.settings.retireMode !== "never") legend.push(`<span class="item"><span class="vline-key"></span>Stop work</span>`);
    $("#legend").innerHTML = legend.join("");

    if (state.ui.view === "chart") drawChart();
    else { renderTable(rows, sc, homeOn); drawIncome(); }
    paintFullSum();
  }

  /**
   * The drawdown years, in today's money: what you start retirement with, what you draw,
   * the lowest point, and what's left at the end (investments and net worth incl. the home).
   */
  function decumulation(sim, retireAge) {
    if (retireAge === null || retireAge === undefined) return null;
    const rows = sim.rows;
    const real = (r, v) => v / r.inflationIndex;
    const start = rowAt(rows, retireAge);
    const end = rows[rows.length - 1];
    const after = rows.filter((r) => r.age > retireAge + 1e-6);
    if (!after.length) return null;
    const withdrawn = after.reduce((t, r) => t + real(r, r.withdrawals), 0);
    const other = after.reduce((t, r) => t + real(r, r.otherIncome), 0);
    const mortgage = after.reduce((t, r) => t + real(r, r.mortgagePaid), 0);
    let low = start;
    for (const r of rows) if (r.age >= retireAge - 1e-6 && real(r, r.total) < real(low, low.total)) low = r;
    return {
      startAge: start.age, startInvested: real(start, start.total), startNet: real(start, start.netWorth),
      years: after.length, avgDraw: withdrawn / after.length, avgOther: other / after.length, mortgage,
      lowAge: low.age, lowInvested: real(low, low.total),
      endAge: end.age, endInvested: real(end, end.total), endNet: real(end, end.netWorth), endHome: real(end, end.equity),
      ranOutAge: sim.ranOutAge,
      ...(() => { const sh = shortInfo(sim); return { runsOut: !!(sh && sh.runsOut), outAge: sh ? sh.outAge : null, gaps: sh ? sh.gaps : [] }; })(),
    };
  }

  /**
   * How the money holds up: null if it always covers spending. A gap is a short spell that ends
   * (usually before a pension or LISA opens); runsOut means it's short at the end of the plan.
   */
  function shortInfo(sim) {
    if (sim.ranOutAge === null) return null;
    const spans = sim.shortSpans || [];
    const gaps = spans.filter((x) => x.to !== null);
    return { runsOut: !!sim.runsOut, outAge: sim.runsOut && spans.length ? spans[spans.length - 1].from : null, gaps };
  }
  /** "to 95", or "for good" when the plan is set to last forever. */
  const lastsTo = (sim) => (sim.settings.endMode === "forever" ? "for good" : `to ${sim.settings.endAge}`);
  /** One line for a tile: "money lasts to 95", "short 51–57, then lasts to 95", "runs out at 82". */
  function shortLine(sim, brief) {
    const end = sim.settings.endMode === "forever" ? "for good" : `to ${sim.settings.endAge}`;
    const sh = shortInfo(sim);
    if (!sh && sim.depleting) return brief ? "lasts, but shrinking" : `lasts to ${sim.settings.endAge}, but shrinking`;
    if (!sh) return brief ? "money lasts" : `money lasts ${end}`;
    const g = sh.gaps[0];
    const gap = g ? `short ${ageStr(g.from)}–${ageStr(g.to)}` : "";
    if (sh.runsOut) return gap ? `${gap}, runs out at ${ageStr(sh.outAge)}` : `runs out at ${ageStr(sh.outAge)}`;
    return brief ? `${gap}, then lasts` : `${gap}, then lasts ${end}`;
  }

  function paintRetireStrip(sim, retireAge) {
    const box = $("#retireStrip");
    const d = state.settings.retireMode === "never" ? null : decumulation(sim, retireAge);
    box.hidden = !d || !state.accounts.length;
    if (!d) { box.innerHTML = ""; return; }
    const cell = (k, v, sub, cls = "") => `<div class="rs-cell ${cls}"><span class="k">${esc(k)}</span><b>${esc(v)}</b>${sub ? `<span class="s">${esc(sub)}</span>` : ""}</div>`;
    const short = d.runsOut;
    const gap = d.gaps[0];
    box.innerHTML = `<div class="rs-head"><span class="cap">Retirement · drawing down from ${esc(bothAges(d.startAge))} to ${esc(bothAges(d.endAge))}</span><span class="rs-note">today's money</span></div>
      <div class="rs-cells">
        ${cell(`Net worth at ${ageStr(d.startAge)}`, fmt(d.startNet), sim.home ? `${fmt(d.startInvested)} invested, the rest your home` : "all of it invested")}
        ${cell("You draw", `${fmt(d.avgDraw)}/yr`, d.avgOther > 0 ? `on average, plus ${fmt(d.avgOther)}/yr pensions & income` : "on average from savings")}
        ${cell("Lowest point", fmt(d.lowInvested), `at ${bothAges(d.lowAge)}`, d.lowInvested < 1 ? "bad" : "")}
        ${short ? cell("Runs out at", bothAges(d.outAge), "spending can't be fully covered after this", "bad")
          : gap ? cell(`Short ${ageStr(gap.from)}–${ageStr(gap.to)}`, `${fmt(d.endInvested)} left at ${ageStr(d.endAge)}`, "money you can reach runs dry until locked accounts open, then it lasts", "bad")
          : cell(`Left at ${ageStr(d.endAge)}`, fmt(d.endInvested), `invested · ${fmt(d.endNet)} net worth with ${fmt(d.endHome)} home`)}
      </div>`;
  }

  function paintIncome(sim) {
    const inc = state.settings.income;
    const box = $("#incomeSum");
    const pay = (+inc.pay || 0) + (isCouple() ? +state.settings.couple.income2.pay || 0 : 0);
    if (!pay) { box.innerHTML = `<span class="muted">Add ${isCouple() ? "your take-home pay (both of you)" : "your take-home pay"} to see your savings rate and what's left each month.</span>`; return; }
    const monthPay = pay / 12;
    // a % of salary pension comes off before take-home (as on a payslip), so it's shown separately
    const saving = state.accounts.reduce((t, a) => t + (salaryPension(a) ? 0 : +a.monthly || 0), 0);
    const fromSalary = sim.accounts.reduce((t, a, i) => t + (salaryPension(state.accounts[i] || {}) ? a.monthly : 0), 0);
    const h = sim.home;
    const mortgageNow = h && h.owned && h.boughtAge === null && h.startLoan > 0 ? h.payment + (+state.settings.home.overpay || 0) : 0;
    const left = monthPay - saving - mortgageNow;
    const rate = Math.round((saving / monthPay) * 100);
    const r10 = sim.rows[Math.min(10, sim.rows.length - 1)];
    const cell = (k, v, sub, cls = "") => `<div class="cell ${cls}"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div>${sub ? `<div class="s">${esc(sub)}</div>` : ""}</div>`;
    box.innerHTML =
      cell(isCouple() ? "Take-home together" : "Take-home", `${fmt(monthPay)}/mo`, `${fmt(r10.pay / r10.inflationIndex)} a year in 10 years (today's money)`) +
      cell("Saving", `${fmt(saving)}/mo`, `${rate}% of ${isCouple() ? "your combined" : "your"} take-home` + (fromSalary > 0 ? `, plus ${fmt(fromSalary)}/mo into pensions from your salary` : ""), rate >= 50 ? "good" : "") +
      cell("Left to live on", `${fmt(left)}/mo`, mortgageNow ? `after ${fmt(mortgageNow)} mortgage` : "after saving", left < 0 ? "bad" : "");
    if (left < 0) box.insertAdjacentHTML("beforeend", `<div class="warn">You're putting away more than you take home. Check the monthly amounts on your accounts.</div>`);
  }

  // ---------- ISA & pension allowances ----------
  let lastIssues = [];
  const ISSUE_SHORT = {
    isa: "Over the £20,000 ISA allowance", lisa: "Over the £4,000 Lifetime ISA limit", cashisa: "Over the £12,000 cash ISA limit",
    pension: "Over the £60,000 pension allowance", lisaOpen: "Lifetime ISAs can only be opened before 40",
  };
  const people = () => ({
    p1: { age: +state.settings.currentAge || 30 },
    p2: isCouple() ? { age: (+state.settings.currentAge || 30) + ageGap() } : null,
  });
  /** The three ways to treat the ISA limits, as a switch. */
  function allowanceSeg() {
    const m = state.settings.allowanceMode;
    const b = (v, label, title) => `<button type="button" data-allow-mode="${v}" aria-pressed="${m === v}" title="${esc(title)}">${label}</button>`;
    return `<div class="allow-mode"><span class="allow-mode-k">Over the ISA limits:</span><div class="seg" role="group" aria-label="When ISA payments go over the allowances">
      ${b("warn", "Warn me", "Pay in what I entered and point out the years it's over")}
      ${b("cap", "Cap at the limit", "Pay in up to the allowance each year and no more")}
      ${b("off", "Ignore", "No checks at all")}</div></div>`;
  }
  function paintAllowances(issues, sim) {
    const box = $("#allowanceBox");
    if (!state.accounts.length) { box.innerHTML = ""; return; }
    const foot = `<p class="allow-foot">Based on ${T.RULES.taxYear} rules, which can change. Amounts include yearly payment rises.</p>`;
    if (issues === null) {
      box.innerHTML = `<div class="allow-plain"><p class="allow-off">ISA and pension allowance checks are off.</p>${allowanceSeg()}</div>`;
      return;
    }
    // capped: say how much is held back, from when (today's money)
    const capRow = sim.rows.find((r) => r.capped > 0.5);
    const capNote = capRow
      ? `<p class="allow-cap">${ico("info")}<span>ISA payments are capped at the allowances. From age ${ageStr(capRow.age - 1)}, ${fmt(capRow.capped / capRow.inflationIndex)} a year (today's money) would go over, so it isn't paid in. If you want it invested anyway, add a general investment account for it.</span></p>`
      : "";
    const hasIsa = state.accounts.some((a) => T.ISA_TYPES.has(a.type));
    if (!issues.length) {
      // nothing over: keep the switch in reach once there's an ISA, or once someone has changed it
      box.innerHTML = hasIsa || state.settings.allowanceMode !== "warn" ? `<div class="allow-plain">${capNote}${allowanceSeg()}</div>` : "";
      return;
    }
    const whose = (o) => (isCouple() ? poss(o === "p2" ? name2() : name1()) : "Your");
    const nowAge = (o) => people()[o] ? people()[o].age : 0;
    const when = (is) => (is.age > nowAge(is.owner) ? ` from age ${is.age}` : "");
    const each = isCouple() ? " Each of you has your own." : "";
    const msg = (is) => {
      const w = whose(is.owner);
      if (is.kind === "isa") return `${w} ISAs get ${fmt(is.amount)} a year${when(is)}: more than the £20,000 a year you can pay into ISAs in total (cash, stocks & shares and Lifetime ISAs together).${each}`;
      if (is.kind === "lisa") return `${w} Lifetime ISA gets ${fmt(is.amount)} a year${when(is)}: the most you can pay in is £4,000 a year (it counts towards the £20,000).${each}`;
      if (is.kind === "cashisa") return `${w} Cash ISA gets ${fmt(is.amount)} a year${when(is)}: from 6 April 2027, under-65s can put at most £12,000 a year into cash ISAs. The rest of the £20,000 can go into stocks & shares.`;
      if (is.kind === "pension") return `${w} pensions get ${fmt(is.amount)} a year${when(is)}: above the £60,000 annual allowance, so a tax charge could apply (unless you carry forward unused allowance).`;
      return `${isCouple() ? (is.owner === "p2" ? name2() : name1()) + " is" : "You're"} ${nowAge(is.owner)}: a new Lifetime ISA can only be opened before you turn 40.`;
    };
    box.innerHTML = `${capNote}<div class="allow-warn">${ico("info")}<div><b>Allowances</b><ul>${issues.map((is) => `<li>${esc(msg(is))}</li>`).join("")}</ul>
      ${foot}${allowanceSeg()}</div></div>`;
  }
  $("#allowanceBox").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-allow-mode]");
    if (!b || b.dataset.allowMode === state.settings.allowanceMode) return;
    edited();
    state.settings.allowanceMode = b.dataset.allowMode;
    update();
    const again = $(`#allowanceBox [data-allow-mode="${b.dataset.allowMode}"]`);
    if (again) again.focus();
  });

  // ---------- contribution stages (on each account card) ----------
  const stageAgeDefault = (a) => {
    const last = (a.stages || []).filter((st) => !blank(st.age)).map((st) => +st.age);
    const own = (+state.settings.currentAge || 30) + offOf(a);
    return last.length ? Math.max(...last) + 5 : own + 5;
  };
  function renderStages(card, a) {
    const box = $(".stages", card);
    if (!box) return;
    const rows = (a.stages || []).map((st, i) => `<div class="stage-row" data-si="${i}">
        <label class="field">From age<input type="number" data-stage="age" min="0" max="110" step="1" value="${esc(st.age)}"></label>
        <label class="field">Pay a month<span class="money"><span class="cur">${esc(cur())}</span><input type="number" data-stage="monthly" min="0" step="10" placeholder="0 stops it" value="${esc(st.monthly)}"></span></label>
        <button type="button" class="icon danger" data-act="del-stage" aria-label="Remove this change">${ico("x")}</button>
      </div>`).join("");
    $(".stage-list", box).innerHTML = rows;
    $('[data-act="add-stage"]', box).hidden = (a.stages || []).length >= E.MAX_STAGES;
  }
  /** The summary under each card's stages ("£280 now → £600 from 35 → stops at 55"), and hiding them for % of salary pensions. */
  function paintStageNotes(sim) {
    list.querySelectorAll(".account").forEach((card) => {
      const i = state.accounts.findIndex((x) => x.id === +card.dataset.id);
      const a = state.accounts[i];
      const box = $(".stages", card);
      if (!a || !box) return;
      box.hidden = salaryPension(a);
      const note = $(".stage-sum", box);
      const st = E.normaliseStages(a.stages);
      if (!st.length) { note.textContent = ""; return; }
      const own = (+state.settings.currentAge || 30) + offOf(a);
      const amt = (m) => (m > 0 ? `${fmt(m)}/mo` : "stops");
      const parts = [`${fmt(+a.monthly || 0)}/mo now`].concat(st.map((x) => `${amt(x.monthly)} ${x.monthly > 0 ? "from" : "at"} ${x.age}`));
      const stop = blank(a.stopAge) ? null : +a.stopAge;
      const notes = [];
      if (st.some((x) => x.age <= own)) notes.push(`A change at ${own} or younger starts straight away.`);
      if (stop !== null && st.some((x) => x.age >= stop)) notes.push(`Payments stop at ${stop} (Stop paying in), so changes from then don't apply.`);
      const capped = sim.accountTotals[i] && sim.accountTotals[i].capped > 0.5;
      if (capped) notes.push("Some of it is held back by the ISA cap.");
      note.textContent = parts.join(" → ") + (notes.length ? ". " + notes.join(" ") : "");
    });
  }

  // ---------- pensions: % of salary, tax relief, salary sacrifice ----------
  const TAX_NOTE = `Tax figures are a rough guide using ${T.RULES.taxYear} rates for England, Wales and Northern Ireland (Scotland's income tax differs). Check your payslip or pension provider.`;
  const LINKS = {
    sacrifice: `<a href="https://www.gov.uk/workplace-pensions/what-you-your-employer-and-the-government-pay" target="_blank" rel="noopener">how salary sacrifice works (GOV.UK)</a>, or ask <a href="https://www.moneyhelper.org.uk" target="_blank" rel="noopener">MoneyHelper</a> for free guidance`,
    relief: `<a href="https://www.gov.uk/tax-on-your-private-pension/pension-tax-relief" target="_blank" rel="noopener">pension tax relief (GOV.UK)</a>`,
    claim: `<a href="https://www.gov.uk/tax-on-your-private-pension/pension-tax-relief" target="_blank" rel="noopener">how to claim it (GOV.UK)</a>`,
  };
  function paintPensions(sim) {
    const sal = E.salaries(state.accounts, state.settings);
    list.querySelectorAll(".account").forEach((card) => {
      const i = state.accounts.findIndex((x) => x.id === +card.dataset.id);
      const a = state.accounts[i];
      const r = sim.accounts[i];
      const box = $(".pen-box", card);
      if (!a || !r) return;
      const isPension = a.type === "pension";
      const who = a.owner === "p2" && sal.p2 ? sal.p2 : sal.p1;
      const band = who.gross > 0 ? T.band(who.gross) : "none";
      const sipHigh = a.type === "sipp" && (band === "higher" || band === "additional" || band === "allowance-taper");
      box.hidden = !isPension && !sipHigh;
      const salary = salaryPension(a);
      $(".pen-head", card).hidden = !isPension;
      $(".pen-fields", card).hidden = !salary;
      card.querySelectorAll("[data-pen-mode]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.penMode === (salary ? "salary" : "amount"))));
      // with % of salary, the monthly amount and bonus come from the plan
      for (const f of ["monthly", "bonus", "bonusCap", "contribGrowth"]) {
        const inp = $(`[data-field="${f}"]`, card);
        if (!inp) continue;
        inp.disabled = salary || (f === "contribGrowth" && !!state.settings.income.followPay);
        if (salary && f === "monthly") inp.value = Math.round(r.monthly);
        else if (salary && (f === "bonus" || f === "bonusCap")) inp.value = "";
        else if (document.activeElement !== inp) inp.value = a[f] ?? "";
        inp.title = salary ? "Worked out from your salary (see Payments above)" : f === "contribGrowth" && state.settings.income.followPay ? "Following your pay (see Income)" : "";
      }
      const sum = $(".pen-sum", card);
      if (sipHigh) {
        const rate = band === "higher" ? 20 : 25;
        sum.innerHTML = `<p class="tip">${ico("info")}<span>As a ${band === "higher" ? "higher" : "higher/additional"}-rate taxpayer you can claim up to ${rate}% more tax relief on what you pay into a SIPP through Self Assessment. It isn't added here: ${LINKS.claim}.</span></p><p class="tax-note">${esc(TAX_NOTE)}</p>`;
        return;
      }
      if (!isPension) return;
      if (!salary) {
        sum.innerHTML = `<p class="hint">Count everything going in each month. Or switch to <b>% of salary</b> to work out tax relief, your employer's share, and whether salary sacrifice would save you money.</p>`;
        return;
      }
      if (!(who.gross > 0)) {
        sum.innerHTML = `<p class="warn">Add ${a.owner === "p2" && isCouple() ? esc(poss(name2())) : "your"} pay under <b>Income</b> to work this out.</p>`;
        return;
      }
      const p = r.plan;
      const m = (v) => fmt(v / 12);
      const method = { ras: "relief at source", net: "net pay", sacrifice: "salary sacrifice" }[p.method];
      let html = `<p class="pen-line">On a salary of <b>${fmt(who.gross)}</b>${who.estimated ? " (estimated from take-home)" : ""}${a.penBasis === "qualifying" ? `, ${fmt(p.base)} of it qualifying` : ""}:</p>
        <div class="pen-cells">
          <div><span>You pay</span><b>${m(p.cost)}</b><small>from take-home</small></div>
          <div><span>Tax relief${p.method === "sacrifice" ? " + NI" : ""}</span><b>${m(p.relief)}</b><small>${method}</small></div>
          <div><span>Employer</span><b>${m(p.employer)}</b><small>${a.penEmployer}%</small></div>
          <div class="tot"><span>Into pension</span><b>${m(p.intoPot)}</b><small>a month</small></div>
        </div>`;
      if (p.claimable > 1) html += `<p class="tip">${ico("info")}<span>You're a higher-rate taxpayer, so you can claim about <b>${fmt(p.claimable)}</b> a year more back through Self Assessment. It isn't included above: ${LINKS.claim}.</span></p>`;
      if (p.sacrificeSaving > 1) {
        const capped = p.sacrificeSavingAfterCap < p.sacrificeSaving - 1
          ? ` From April 2029 only the first £2,000 a year you sacrifice is free of National Insurance, which brings it to about ${fmt(p.sacrificeSavingAfterCap)}.` : "";
        html += `<p class="tip good">${ico("piggy-bank")}<span><b>Salary sacrifice could save you about ${fmt(p.sacrificeSaving)} a year</b> (${m(p.sacrificeSaving)} a month) for the same amount into your pension, mostly National Insurance, if your employer offers it.${esc(capped)} It lowers your official salary, which can affect things like mortgage applications and some benefits: ${LINKS.sacrifice}.</span></p>`;
      }
      html += `<p class="tax-note">${esc(TAX_NOTE)} More on ${LINKS.relief}.</p>`;
      sum.innerHTML = html;
    });
  }
  function paintGross() {
    const sal = E.salaries(state.accounts, state.settings);
    const show = (el, inp, who) => {
      if (!el || !inp) return;
      inp.placeholder = who && who.estimated ? `about ${fmt(who.gross)}` : "worked out from take-home";
      el.textContent = who && who.estimated ? "optional: estimated from take-home" : "optional, for pension tax relief";
    };
    show($("#grossNote"), $('[data-income="gross"]'), sal.p1);
    show($("#grossNote2"), $('[data-couple-inc="gross"]'), sal.p2);
  }

  function paintAccountResults(sim, refAge, sc) {
    const rows = sim.rows;
    const at = rowAt(rows, refAge);
    const end = rows[rows.length - 1];
    state.accounts.forEach((a, i) => {
      const card = list.querySelector(`.account[data-id="${a.id}"]`);
      if (!card) return;
      const t = sim.accountTotals[i];
      const ev = sim.events.find((e) => e.type === "cashout" && e.account === i);
      const peak = rows.reduce((best, r) => (r.balances[i] * sc(r) > best.v ? { v: r.balances[i] * sc(r), age: r.age } : best), { v: 0, age: rows[0].age });
      const bits = [
        `At ${ageStr(at.age)}: <b>${fmt(at.balances[i] * sc(at))}</b>`,
        `Peak <b>${fmt(peak.v)}</b> at ${ageStr(peak.age)}`,
        `Paid in <b>${fmt(t.contributions)}</b> total`,
      ];
      if (t.bonuses > 0) bits.push(`Bonus <b>${fmt(t.bonuses)}</b>`);
      if (ev) {
        const r = rowAt(rows, ev.age);
        bits.push(`Cashed out <b>${fmt(ev.amount * sc(r))}</b> at ${ageStr(ev.age)}${ev.toHome ? " → home" : ""}${ev.closed ? " (closed)" : ""}`);
        if (t.penalty > 0) bits.push(`<span class="warn">Penalty ${fmt(t.penalty * sc(r))}</span>`);
      } else if (!blank(a.cashOutAge) && +a.cashOutAge > sim.settings.endAge) {
        bits.push(`<span class="warn">Cash-out age is after ${sim.settings.endAge}</span>`);
      }
      if (a.cashOutToHome && !blank(a.cashOutAge) && !state.settings.home.enabled) {
        bits.push(`<span class="warn">No home set up, so this money is just spent</span>`);
      }
      for (const is of lastIssues) if (is.accounts.includes(i)) bits.push(`<span class="warn">${esc(ISSUE_SHORT[is.kind])}</span>`);
      bits.push(`At ${end.age}: <b>${fmt(end.balances[i] * sc(end))}</b>`);
      $(".acc-result", card).innerHTML = bits.map((b) => `<span>${b}</span>`).join("");
    });
  }

  function paintHome(sim, sc) {
    const head = $("#homeSummary");
    const warn = $("#homeWarn");
    if (!sim.home) { head.innerHTML = ""; warn.textContent = ""; return; }
    $("#costNote").textContent = "";
    paintAfford(sim, sc);
    const h = sim.home;
    const hs = state.settings.home;
    const rows = sim.rows;
    const cell = (k, v, sub) => `<div class="cell"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div>${sub ? `<div class="s">${esc(sub)}</div>` : ""}</div>`;
    const warnings = [];

    // deposit checklist: tick state, names and what each brings
    const buyRow = h.boughtAge !== null ? rowAt(rows, h.boughtAge) : null;
    state.accounts.forEach((a, i) => {
      const li = document.querySelector(`#depList li[data-id="${a.id}"]`);
      if (!li) return;
      const on = paysDeposit(a);
      // locked accounts can't pay a deposit (a pension at 33). A LISA can: a first home is its exception.
      const buyAt = blank(hs.buyAge) ? null : +hs.buyAge;
      const locked = buyAt !== null && !blank(a.accessAge) && +a.accessAge > buyAt + offOf(a) && !(+a.earlyPenalty > 0);
      $("input", li).checked = on;
      $("input", li).disabled = locked && !on;
      li.style.opacity = locked && !on ? ".55" : "";
      $(".nm", li).textContent = a.name;
      const ev = sim.events.find((e) => e.type === "cashout" && e.account === i && e.toHome);
      let note = a.name.trim() === typeLabel(a) ? "" : typeLabel(a);
      if (locked) note = `locked until ${isCouple() && a.owner === "p2" ? poss(name2()) + " " : ""}${a.accessAge}`;
      let amt = "";
      const use = $(".dep-use", li);
      use.hidden = !on;
      if (on) {
        const range = $(".dep-range", use);
        // a set amount (from the account's card) shows as the share it works out to
        const pct = !blank(a.cashOutAmount) ? (ev && ev.before > 0 ? Math.round((ev.amount / ev.before) * 100) : 100)
          : blank(a.cashOutPct) ? 100 : +a.cashOutPct;
        if (document.activeElement !== range) range.value = pct;
        $(".dep-pct", use).textContent = !blank(a.cashOutAmount) ? `${fmt(+a.cashOutAmount)} set` : `${pct}%`;
      }
      if (on && ev) {
        const r = rowAt(rows, ev.age);
        const k = sc(r);
        amt = fmt(ev.net * k);
        if (+a.cashOutAge < +hs.buyAge + offOf(a)) note = `cashes out early, at ${a.cashOutAge}`;
        else if (!ev.closed) {
          const share = ev.before > 0 ? Math.round((ev.amount / ev.before) * 100) : 0;
          note = `${share}% of ${fmt(ev.before * k)} · ${fmt(ev.left * k)} stays invested`;
        } else note = `all of it, closes the account`;
      } else if (buyRow) {
        amt = `${fmt(buyRow.balances[i] * sc(buyRow))} by then`;
      }
      if (a.cashOutToHome && !on && !blank(a.cashOutAge)) note = `already set to cash out at ${a.cashOutAge}`;
      $(".note", li).textContent = note;
      li.querySelector(".amt").textContent = amt;
      li.querySelector(".amt").style.color = on ? "var(--fg)" : "var(--muted)";
    });

    if (!h.owned) {
      head.innerHTML = "";
      warn.textContent = "Buying age is after your plan-until age, so the home is never bought.";
      return;
    }

    const over = +hs.overpay || 0;
    const payTxt = fmt(h.payment + over);
    const oy = parseFloat(hs.overpayYears);
    const paySub = over > 0 ? `${fmt(h.payment)} + ${fmt(over)} overpaid${Number.isFinite(oy) ? ` for ${oy} year${oy === 1 ? "" : "s"}` : ""}` : hs.payMode === "payment" ? "as you entered it" : `over ${hs.termYears} years`;
    let more = [];
    if (h.boughtAge !== null) {
      const k = sc(buyRow);
      const fromAccounts = sim.events.filter((e) => e.type === "cashout" && e.toHome && e.age <= h.boughtAge + 1e-6).reduce((sum, e) => sum + e.net, 0);
      const pct = h.price > 0 ? Math.round((h.deposit / h.price) * 100) : 0;
      head.innerHTML =
        cell(`House price at ${ageStr(h.boughtAge)}`, fmt(h.price * k), `${fmt(+hs.price || 0)} today, +${hs.growth}%/yr`) +
        cell("Deposit", fmt(h.deposit * k), `${pct}% of the price`) +
        cell("Monthly payment", payTxt, paySub);
      more.push(`Mortgage <b>${esc(fmt(h.startLoan * k))}</b>`);
      const costs = h.stampDuty + h.fees;
      const cash = Math.max(0, h.deposit + costs - h.costsUnpaid - fromAccounts); // the extra cash, in pounds at the time
      $("#depTotal").innerHTML = `Deposit at ${esc(ageStr(h.boughtAge))}<b>${esc(fmt(h.deposit * k))}</b>${esc(fmt(fromAccounts * k))} from accounts + ${esc(fmt(cash * k))} cash` +
        (hs.costs ? `${esc(` − ${fmt(costs * k)} buying costs`)}` : "");
      if (hs.costs) {
        more.push(`Buying costs <b>${esc(fmt(costs * k))}</b> <span>(${esc(h.stampDuty > 0 ? `${fmt(h.stampDuty * k)} Stamp Duty` : "no Stamp Duty")} + ${esc(fmt(h.fees * k))} fees)</span>`);
        $("#costNote").textContent = `Stamp Duty on ${fmt(h.price * k)}: ${h.stampDuty > 0 ? fmt(h.stampDuty * k) : "none"}${hs.firstTime ? (h.price > 500000 ? " (over £500,000, so no first-time buyer relief)" : " with first-time buyer relief") : ""}. ` +
          "A rough guide using England and Northern Ireland rates from April 2025, assuming it's your only home. Scotland and Wales have their own taxes, and the bands may change by the time you buy. " +
          "Costs come out of the deposit money.";
        if (h.costsUnpaid > 0) warnings.push(`The deposit money doesn't cover the buying costs: ${fmt(h.costsUnpaid * k)} short. Tick more accounts, add cash, or buy later.`);
      }
      if (h.price > 0 && h.deposit / h.price < 0.05) warnings.push("The deposit is under 5% of the price, so most lenders won't offer a mortgage. Tick more accounts, add cash, or buy later.");
    } else {
      head.innerHTML =
        cell("Value now", fmt(rows[0].homeValue), `+${hs.growth}%/yr`) +
        cell("Equity now", fmt(rows[0].equity), `${fmt(h.startLoan)} still owed`) +
        cell("Monthly payment", payTxt, paySub);
    }
    if (h.startLoan > 0) {
      more.push(h.paidOffAge !== null ? `Mortgage-free at <b>${esc(ageStr(h.paidOffAge))}</b>` : `<b>Not paid off</b> by ${esc(sim.settings.endAge)}`);
      more.push(`Interest paid <b>${esc(fmt(h.interestPaid))}</b> <span>(future money)</span>`);
    } else {
      more.push("<b>No mortgage</b>");
    }
    if (h.paymentTooLow) warnings.push(`${fmt(h.payment)} a month doesn't cover the interest, so the mortgage would never shrink. Raise the payment or switch to setting the term.`);
    head.insertAdjacentHTML("beforeend", `<div class="more">${more.map((m) => `<span>${m}</span>`).join("")}</div>`);
    warn.textContent = warnings.join(" ");
  }

  function paintAfford(sim, sc) {
    const el = $("#affordNote");
    const hs = state.settings.home;
    el.classList.remove("warn");
    if (!lastAfford) { el.textContent = ""; return; }
    const r = lastAfford;
    if (r.age === null) {
      const sal = isCouple() ? "your salaries together" : "your salary";
      const what = { deposit: `a ${hs.depositTarget}% deposit`, loan: `a mortgage within ${hs.lendMultiple}× ${sal}`, both: `a ${hs.depositTarget}% deposit or a mortgage within ${hs.lendMultiple}× ${sal}` }[r.short] || "it";
      el.textContent = `You can't reach ${what} before ${sim.settings.endAge} with this plan. Tick more accounts, save more, or try a cheaper home. Showing age ${hs.buyAge} for now.`;
      el.classList.add("warn");
      return;
    }
    const k = sc(rowAt(sim.rows, r.age));
    const sal = E.salaries(state.accounts, state.settings);
    const est = sal.p1.estimated || (sal.p2 && sal.p2.estimated);
    el.textContent = `Earliest you can afford it: ${ageStr(r.age)}. ` +
      `Deposit ${fmt(r.deposit * k)} (${Math.round((r.deposit / r.price) * 100)}% of ${fmt(r.price * k)})` +
      (r.multiple !== null ? `, mortgage ${fmt(r.loan * k)}: ${r.multiple.toFixed(1)}× ${isCouple() ? "your salaries together" : "your salary"} then${est ? ` (${isCouple() ? "salaries" : "salary"} estimated from take-home)` : ""}.`
        : isCouple() ? ". Add your pay (both of you) to check the mortgage too." : ". Add your pay to check the mortgage too.");
  }

  // Years shown on the chart: null for all, or [fromAge, toAge]. For this visit only, not saved.
  let zoom = null;
  let drawQueued = false;
  const setZoom = (r) => {
    zoom = r;
    if (drawQueued) return; // dragging fires faster than frames: draw once per frame
    drawQueued = true;
    requestAnimationFrame(() => { drawQueued = false; drawChart(); });
  };
  const rangeBar = C.rangeBar($("#chartRange"), setZoom);

  function drawChart() {
    if (!lastResult) return;
    drawIncome();
    const { sim, retireAge, fireNum } = lastResult;
    const rows = sim.rows;
    const series = [];
    if (sim.home && state.ui.showEquity) series.push({ name: "Home equity", color: "var(--home)", values: rows.map((r) => Math.max(0, r.equity)) });
    series.push(...buildSeries(rows));

    const markers = [];
    const never = state.settings.retireMode === "never";
    if (retireAge !== null && !never) markers.push({ age: retireAge, label: `Stop work · ${bothAges(retireAge)}`, kind: "retire" });
    if (sim.home && sim.home.boughtAge !== null) markers.push({ age: sim.home.boughtAge, label: `Buy home · ${ageStr(sim.home.boughtAge)}`, kind: "event" });
    if (sim.home && sim.home.paidOffAge !== null && sim.home.startLoan > 0) markers.push({ age: sim.home.paidOffAge, label: `Mortgage-free · ${ageStr(sim.home.paidOffAge)}`, kind: "event" });

    const showEquity = !!sim.home && state.ui.showEquity;
    const showDebt = !!sim.home && state.ui.showDebt;
    const shownFire = lineKeys().map(fireOf).filter(Boolean);
    const targets = shownFire.map((t) => ({
      key: t.key, label: t.name, main: t.key === mainFireKey(),
      real: t.curve ? t.curve : rows.map(() => t.number),
    }));
    const year0 = new Date().getFullYear();
    const age0 = rows[0].age;
    C.render($("#chart"), $("#tooltip"), {
      rows, series, basis: state.ui.basis, targets, markers, type: state.ui.chartType,
      range: zoom, onRange: setZoom, rangeBar, showPaid: !!state.ui.showPaid,
      yearOf: (age) => year0 + Math.round(age - age0),
      partner: isCouple() ? { name: name2(), name1: name1(), gap: ageGap() } : null,
      invested: rows.map((r) => r.total),
      debt: showDebt && rows.some((r) => r.mortgage > 0) ? { name: "Mortgage owed", values: rows.map((r) => r.mortgage) } : null,
      // above zero is net worth only when equity is in the stack; otherwise it's just investments
      totalLabel: showEquity ? "Net worth" : sim.home ? "Invested" : "Total",
      ranOutAge: never ? null : sim.ranOutAge,
      shortSpans: never ? [] : sim.shortSpans,
      fmt, fmtShort,
      tooltipExtra: sim.home ? (i, k) => {
        const r = rows[i];
        const out = [];
        if (!showDebt && r.mortgage > 0) out.push(`<div class="t-row"><span>Mortgage owed</span><span class="n">${fmt(r.mortgage * k)}</span></div>`);
        if (r.mortgagePaid > 0) out.push(`<div class="t-note">Mortgage payments ${fmt(r.mortgagePaid * k)} in the year before</div>`);
        return out.join("");
      } : null,
    });
  }

  // ---------- income by year ----------
  // One bar per year of age (the year from that birthday): take-home pay while working, then
  // State Pension & other income and what's drawn from savings. A dashed line is spending once retired.
  function incomeData(sim) {
    const R = sim.rows;
    const salaryAcc = sim.accounts.map((a) => a.contribMode === "salary");
    const rows = [], flows = [];
    for (let k = 0; k + 1 < R.length; k++) {
      const base = R[k], f = R[k + 1];
      flows.push(f);
      rows.push({ age: base.age, inflationIndex: f.inflationIndex, retired: base.retired, shortfall: f.shortfall, withdrawals: 0 });
    }
    const series = [];
    const add = (name, color, values) => { if (values.some((v) => v > 0.5)) series.push({ name, color, values }); };
    if (isCouple()) {
      add(`${poss(name1())} pay`, "var(--series-1)", flows.map((f) => f.pay1));
      add(`${poss(name2())} pay`, "var(--series-7)", flows.map((f) => f.pay2));
    } else add("Take-home pay", "var(--series-1)", flows.map((f) => f.pay1));
    add("State Pension & other income", "var(--series-3)", flows.map((f) => f.otherFull));
    add("From savings", "var(--series-2)", flows.map((f) => f.withdrawals));
    const saved = flows.map((f) => (f.contribs || []).reduce((t, c, i) => t + (salaryAcc[i] ? 0 : c), 0));
    return { rows, flows, series, saved };
  }
  function drawIncome() {
    const panel = $("#incomeChartPanel");
    if (!lastResult || !state.accounts.length) { panel.hidden = true; return; }
    const { sim, retireAge } = lastResult;
    const d = incomeData(sim);
    panel.hidden = !d.series.length;
    if (!d.series.length) return;
    const never = state.settings.retireMode === "never";
    const s = sim.settings;
    const markers = [];
    if (retireAge !== null && !never) markers.push({ age: retireAge, label: `Stop work · ${bothAges(retireAge)}`, kind: "retire" });
    if (s.otherIncome > 0 && s.otherIncomeAge !== null && s.otherIncomeAge > s.currentAge && s.otherIncomeAge < s.endAge) {
      markers.push({ age: s.otherIncomeAge, label: `Pension income · ${ageStr(s.otherIncomeAge)}`, kind: "event" });
    }
    const spending = d.rows.map((r, i) => (r.retired ? d.flows[i].spending / d.flows[i].inflationIndex : null));
    const hasSpend = spending.some((v) => v !== null && v > 0);
    const legend = d.series.map((sr) => `<span class="item"><span class="key" style="background:${sr.color}"></span>${esc(sr.name)}</span>`);
    if (hasSpend) legend.push(`<span class="item"><span class="line-key main"></span>Spending in retirement</span>`);
    $("#incomeLegend").innerHTML = legend.join("");
    const real = state.ui.basis === "real";
    $("#incomeChartTitle").textContent = real ? "Income by year · today's money" : "Income by year · future money";
    const year0 = new Date().getFullYear();
    const age0 = d.rows[0].age;
    C.render($("#incomeChart"), $("#incomeTip"), {
      rows: d.rows, series: d.series, basis: state.ui.basis, markers, type: state.ui.chartType,
      targets: hasSpend ? [{ key: "spend", label: "Spending", real: spending, main: false }] : [],
      range: zoom, onRange: setZoom, notes: false,
      yearOf: (age) => year0 + Math.round(age - age0),
      partner: isCouple() ? { name: name2(), name1: name1(), gap: ageGap() } : null,
      totalLabel: "Income this year",
      ranOutAge: never ? null : sim.ranOutAge,
      shortSpans: never ? [] : sim.shortSpans,
      fmt, fmtShort,
      tooltipExtra: (i, k) => {
        const f = d.flows[i], r = d.rows[i];
        const out = [];
        if (!r.retired && f.pay > 0) {
          const sv = d.saved[i];
          const left = f.pay - sv - f.mortgagePaid;
          out.push(`<div class="t-note">Saving ${fmt(sv * k)} (${Math.round((sv / f.pay) * 100)}%)${f.mortgagePaid > 0 ? ` · mortgage ${fmt(f.mortgagePaid * k)}` : ""} · ${fmt(left * k)} left to live on</div>`);
        }
        if (r.retired) {
          if (f.spending > 0) out.push(`<div class="t-note">Spending ${fmt(f.spending * k)}${f.mortgagePaid > 0 ? `, ${fmt(f.mortgagePaid * k)} of it the mortgage` : ""}</div>`);
          const spare = f.otherFull - f.spending;
          if (spare > 0.5) out.push(`<div class="t-note">${fmt(spare * k)} more income than you spend (the plan doesn't save it)</div>`);
          if (f.shortfall > 0) out.push(`<div class="t-note bad">Short by ${fmt(f.shortfall * k)}</div>`);
        }
        return out.join("");
      },
    });
  }

  function renderTable(rows, sc, homeOn) {
    const series = buildSeries(rows);
    const head = [isCouple() ? `Age (${esc(name1())} / ${esc(name2())})` : "Age", ...series.map((sr) => esc(sr.name)), "Invested"];
    if (homeOn) head.push("Home value", "Mortgage", "Net worth");
    const hasPay = rows.some((r) => r.pay > 0);
    if (hasPay) head.push("Pay");
    head.push("Paid in", "Bonus", "Cashed out", "Withdrawn");
    if (homeOn) head.push("Mortgage paid");
    head.push("Short");
    const body = rows.map((r, i) => {
      const k = sc(r);
      const cls = [r.retired ? "retired" : "", r.shortfall > 0 ? "short" : ""].join(" ").trim();
      const m = (v) => (i && v ? fmt(v * k) : "");
      const cells = [i === 0 ? `${bothAges(r.age)} (now)` : bothAges(r.age),
        ...series.map((sr) => fmt(sr.values[i] * k)), `<strong>${fmt(r.total * k)}</strong>`];
      if (homeOn) cells.push(r.homeValue ? fmt(r.homeValue * k) : "", r.mortgage ? fmt(r.mortgage * k) : "", `<strong>${fmt(r.netWorth * k)}</strong>`);
      if (hasPay) cells.push(m(r.pay));
      cells.push(m(r.contributions), m(r.bonuses), m(r.cashOut), m(r.withdrawals));
      if (homeOn) cells.push(m(r.mortgagePaid));
      cells.push(r.shortfall > 0 ? fmt(r.shortfall * k) : "");
      return `<tr class="${cls}">${cells.map((c) => `<td>${c}</td>`).join("")}</tr>`;
    });
    $("#tableWrap").innerHTML = `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${body.join("")}</tbody></table>` +
      `<p class="hint" style="margin:8px 10px">Each row is the moment you turn that age. Flows (paid in, withdrawn…) are for the year before it.</p>`;
  }

  function tile(k, v, sub, hero) {
    return `<div class="tile${hero ? " hero" : ""}"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div><div class="s">${esc(sub)}</div></div>`;
  }

  // ---------- boot ----------
  function boot() {
    bindValues();
    document.querySelectorAll("[data-fire]").forEach((inp) => { inp.value = state.settings.fire[inp.dataset.fire] ?? ""; });
    restructure(false);
  }
  function bindValues() {
    document.querySelectorAll("[data-setting]").forEach((inp) => { inp.value = state.settings[inp.dataset.setting] ?? ""; });
    document.querySelectorAll("[data-home]").forEach((inp) => {
      const v = state.settings.home[inp.dataset.home];
      if (inp.type === "checkbox") inp.checked = !!v; else inp.value = v ?? "";
    });
    document.querySelectorAll("[data-income]").forEach((inp) => {
      const v = state.settings.income[inp.dataset.income];
      if (inp.type === "checkbox") inp.checked = !!v; else inp.value = v ?? "";
    });
    syncRetireRadios();
    paintEndMode();
    paintCurrency();
    document.querySelectorAll("[data-couple]").forEach((inp) => { inp.value = state.settings.couple[inp.dataset.couple] ?? ""; });
    document.querySelectorAll("[data-couple-inc]").forEach((inp) => { inp.value = state.settings.couple.income2[inp.dataset.coupleInc] ?? ""; });
    paintHomeMode();
    paintIncomeMode();
    paintCoupleMode();
  }

  // ---------- arrow keys, everywhere it makes sense ----------
  document.addEventListener("keydown", (ev) => {
    const t = ev.target;
    if (ev.defaultPrevented || !t.closest || t.closest(".wiz") || t.closest("#colourPop")) return;
    const k = ev.key;
    const horiz = k === "ArrowLeft" || k === "ArrowRight";
    const vert = k === "ArrowUp" || k === "ArrowDown";
    const step = k === "ArrowLeft" || k === "ArrowUp" ? -1 : 1;
    // switches (Today's money / Future money, Chart / Table, I'm buying / I own…): ← → change the choice
    const seg = t.closest(".seg");
    if (seg && t.tagName === "BUTTON" && horiz) {
      const btns = [...seg.querySelectorAll("button:not([disabled])")];
      const next = btns[(btns.indexOf(t) + step + btns.length) % btns.length];
      ev.preventDefault(); next.focus(); next.click();
      return;
    }
    // Overview: ↑ ↓ move between accounts, Alt + ↑ ↓ moves the account itself
    const row = t.closest(".ov-row");
    if (row && vert && t.tagName !== "INPUT") {
      ev.preventDefault();
      const id = +row.dataset.id;
      if (ev.altKey) {
        const btn = row.querySelector(`[data-act="nudge-${step < 0 ? "up" : "down"}"]`);
        if (btn && !btn.disabled) { btn.click(); const again = ov.querySelector(`.ov-row[data-id="${id}"] .ov-name`); if (again) again.focus(); }
        return;
      }
      const rows = [...ov.querySelectorAll(".ov-row")];
      const next = rows[rows.indexOf(row) + step];
      if (next) next.querySelector(".ov-name").focus();
      return;
    }
    // lists of tick boxes: ↑ ↓ move down the list
    const listItem = t.closest("#depList li, .fire-row");
    if (listItem && vert && t.tagName === "INPUT" && t.type === "checkbox") {
      const boxes = [...listItem.parentElement.querySelectorAll('input[type="checkbox"]:not(:disabled)')];
      const next = boxes[boxes.indexOf(t) + step];
      if (next) { ev.preventDefault(); next.focus(); }
    }
  });

  // ---------- bridge for the walkthrough (js/wizard.js) ----------
  // ======================================================================
  // Pages: Projection (#projection, the default) and Your plan (#plan).
  // The address bar follows, so Back and Forward move between them.
  const pageFromHash = () => (location.hash === "#plan" ? "plan" : "projection");
  function showPage(page) {
    const plan = page === "plan";
    if (plan && $("#chartPanel").classList.contains("full")) setFull(false);
    const was = $("#pagePlan").hidden ? "projection" : "plan";
    $("#pagePlan").hidden = !plan;
    $("#pageProj").hidden = plan;
    document.querySelectorAll(".tabs [data-page]").forEach((a) => {
      if (a.dataset.page === page) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    if (!plan && state.ui.view === "chart") requestAnimationFrame(drawChart);
    if (was !== page) window.scrollTo({ top: 0 });
  }
  function goPage(page) {
    if (pageFromHash() !== page) history.pushState(null, "", "#" + page);
    showPage(page);
  }
  window.addEventListener("popstate", () => showPage(pageFromHash()));
  window.addEventListener("hashchange", () => showPage(pageFromHash()));

  window.WealthApp = {
    state: () => state,
    fmt,
    currency: cur,
    hasOwnPlan: () => !state.demo && !isEmpty(),
    exportPlan: () => $("#exportBtn").click(),
    // accounts carrying an id are existing ones (edit mode): kept with their colour and group
    commitPlan(accounts, settings, ui, edit) {
      const base = edit ? JSON.parse(JSON.stringify(state)) : emptyState();
      const next = { ...base, demo: false };
      next.settings = {
        ...base.settings, ...settings,
        home: { ...HOME_DEFAULTS, ...(edit ? base.settings.home : {}), ...settings.home },
        fire: { ...E.FIRE_DEFAULTS, ...(edit ? base.settings.fire : {}), ...(settings.fire || {}) },
        income: { ...base.settings.income, ...(settings.income || {}) },
        couple: {
          ...base.settings.couple, ...(settings.couple || {}),
          income2: { ...base.settings.couple.income2, ...((settings.couple || {}).income2 || {}) },
        },
      };
      nextId = Math.max(0, ...accounts.map((a) => +a.id || 0)) + 1;
      next.accounts = accounts.map((a) => (a.id ? { ...a } : makeAccount(a.type, { ...a, id: undefined })));
      next.accounts.forEach((a) => { if (!a.id) a.id = nextId++; });
      G.assignSlots(next.accounts);
      next.ui = { ...base.ui, ...(ui || {}) };
      const shown = new Set([...(base.ui.fireShow || []), ...((ui && ui.fireShow) || [])]);
      next.ui.fireShow = E.FIRE_TYPES.map((t) => t.key).filter((k) => k === next.ui.fireGoal || shown.has(k));
      state = next;
      boot();
      setStatus(edit ? "Plan updated from the walkthrough." : "Plan built from the walkthrough. Fine-tune anything in Your plan.");
      goPage("projection");
    },
    showFull() { state.ui.view = "chart"; update(); setFull(true); },
    fireTypesFor: (accounts, settings) => E.fireTypes(accounts, settings, { stopAges: false }),
    homePayment: () => (lastResult && lastResult.sim.home ? lastResult.sim.home.payment : 0),
    paysDeposit: (a) => paysDeposit(a),
  };

  // ---------- version marker: "v1.1", with a dot when it changed since your last visit ----------
  (function version() {
    const meta = document.querySelector('meta[name="app-version"]');
    const link = $("#verLink");
    if (!meta || !link) return;
    const v = meta.content;
    const KEY = "wealthprojection:seen-version";
    let seen = null, returning = false;
    try { seen = localStorage.getItem(KEY); returning = !!localStorage.getItem(STORE_KEY); } catch (_) { /* no storage */ }
    link.textContent = "v" + v.replace(/\.0$/, "");
    const isNew = seen ? seen !== v : returning && !state.demo;
    link.classList.toggle("new", isNew);
    link.title = isNew ? `What's new in version ${v}` : `Version ${v}: see what's changed`;
    const mark = () => { try { localStorage.setItem(KEY, v); } catch (_) { /* ignore */ } };
    if (!isNew) mark();
    link.addEventListener("click", mark);
  })();

  bindSettings();
  renderFireList();
  boot();
  showPage(pageFromHash());
  if ("ResizeObserver" in window) {
    new ResizeObserver(() => { if (state.ui.view === "chart") drawChart(); }).observe($("#chartPlot"));
    new ResizeObserver(() => drawIncome()).observe($("#incomePlot"));
  }
  else window.addEventListener("resize", drawChart);
})();
