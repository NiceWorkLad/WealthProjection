/* WealthProjection UI — state, inputs, results. */
(function () {
  "use strict";
  const E = window.WealthEngine;
  const C = window.WealthChart;
  const STORE_KEY = "wealthprojection:v1";
  const MAX_ACCOUNTS = 8; // one fixed colour slot each
  const OPTIONAL = new Set(["bonusCap", "stopAge", "accessAge", "otherIncomeAge", "cashOutAge", "cashOutAmount", "buyAge"]);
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
      cashOutToHome: p.cashOutToHome,
      ...overrides,
    };
  }

  const HOME_DEFAULTS = {
    enabled: false, buyAge: "", price: 250000, growth: 3, extraDeposit: 0,
    loan: 0, rate: 4.5, termYears: 25, overpay: 0,
  };

  function defaultState() {
    nextId = 1;
    const s = {
      settings: {
        currentAge: 30, endAge: 95, annualSpend: 25000, swr: 4, inflation: 2.5,
        currency: "£", otherIncome: 12000, otherIncomeAge: 67,
        retireMode: "auto", retireAge: 55,
        home: { ...HOME_DEFAULTS, enabled: true, buyAge: 33, price: 250000, extraDeposit: 5000 },
      },
      accounts: [
        makeAccount("isa", { balance: 5000, monthly: 300 }),
        makeAccount("lisa", { balance: 3000, monthly: 333, cashOutAge: 33 }),
        makeAccount("pension", { balance: 8000, monthly: 250, contribGrowth: 2 }),
        makeAccount("cash", { name: "Emergency fund", balance: 3000, monthly: 0 }),
      ],
      ui: { basis: "real", view: "chart", showHome: true },
    };
    assignSlots(s.accounts);
    return s;
  }

  function assignSlots(accounts) {
    const used = new Set(accounts.map((a) => a.slot).filter(Boolean));
    for (const a of accounts) {
      if (a.slot && a.slot >= 1 && a.slot <= 8) continue;
      for (let k = 1; k <= 8; k++) if (!used.has(k)) { a.slot = k; used.add(k); break; }
    }
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) return sanitise(JSON.parse(raw));
    } catch (_) { /* storage unavailable or corrupt — fall back */ }
    return defaultState();
  }

  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (_) { /* ignore */ }
  }

  function sanitise(obj) {
    const d = defaultState();
    if (!obj || typeof obj !== "object" || !Array.isArray(obj.accounts)) throw new Error("Not a WealthProjection file");
    const settings = { ...d.settings };
    for (const k in d.settings) if (obj.settings && obj.settings[k] !== undefined) settings[k] = obj.settings[k];
    if (!["auto", "fixed", "never"].includes(settings.retireMode)) settings.retireMode = "auto";
    if (!["£", "$", "€"].includes(settings.currency)) settings.currency = "£";
    // files saved before the home feature existed have no home: keep it off for them
    const savedHome = obj.settings && obj.settings.home;
    settings.home = { ...HOME_DEFAULTS, ...(savedHome && typeof savedHome === "object" ? savedHome : {}) };
    settings.home.enabled = !!(savedHome && savedHome.enabled);
    nextId = 1;
    const accounts = obj.accounts.slice(0, MAX_ACCOUNTS).map((a) => {
      const type = E.PRESETS[a.type] ? a.type : "custom";
      const acc = makeAccount(type);
      for (const k of Object.keys(acc)) if (k !== "id" && a[k] !== undefined) acc[k] = a[k];
      acc.name = String(acc.name).slice(0, 60);
      acc.slot = Number.isInteger(acc.slot) ? acc.slot : null;
      return acc;
    });
    const seen = new Set();
    for (const a of accounts) { if (seen.has(a.slot)) a.slot = null; else seen.add(a.slot); }
    assignSlots(accounts);
    const ui = { ...d.ui, ...(obj.ui || {}) };
    return { settings, accounts, ui };
  }

  let state = load();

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

  // ---------- settings inputs ----------
  function bindSettings() {
    document.querySelectorAll("[data-setting]").forEach((inp) => {
      const k = inp.dataset.setting;
      inp.addEventListener("input", () => {
        state.settings[k] = inp.tagName === "SELECT" || OPTIONAL.has(k) ? inp.value : inp.value === "" ? "" : parseFloat(inp.value);
        if (k === "currency") { paintCurrency(); renderAccounts(); }
        if (k === "retireAge") { state.settings.retireMode = "fixed"; syncRetireRadios(); }
        if (k === "currentAge") paintHomeMode();
        update();
      });
    });
    document.querySelectorAll('input[name="retireMode"]').forEach((r) => {
      r.addEventListener("change", () => { state.settings.retireMode = r.value; update(); });
    });
    document.querySelectorAll("[data-home]").forEach((inp) => {
      const k = inp.dataset.home;
      inp.addEventListener("input", () => {
        const h = state.settings.home;
        if (inp.type === "checkbox") h[k] = inp.checked;
        else if (OPTIONAL.has(k)) h[k] = inp.value;
        else h[k] = inp.value === "" ? 0 : parseFloat(inp.value);
        paintHomeMode();
        update();
      });
    });
    $("#showHome").addEventListener("change", (ev) => { state.ui.showHome = ev.target.checked; update(); });
  }
  function syncRetireRadios() {
    document.querySelectorAll('input[name="retireMode"]').forEach((r) => { r.checked = r.value === state.settings.retireMode; });
  }
  function paintCurrency() {
    document.querySelectorAll(".cur").forEach((c) => { c.textContent = cur(); });
  }
  function paintHomeMode() {
    const h = state.settings.home;
    const ownsNow = blank(h.buyAge) || +h.buyAge <= +state.settings.currentAge;
    $("#homePanel").classList.toggle("on", !!h.enabled);
    document.querySelectorAll('[data-when="buying"]').forEach((el) => { el.hidden = ownsNow; });
    document.querySelectorAll('[data-when="owned"]').forEach((el) => { el.hidden = !ownsNow; });
    const lbl = $("[data-own-label]");
    lbl.firstChild.textContent = ownsNow ? "Value now " : "Price ";
  }

  // ---------- accounts ----------
  const list = $("#accounts");
  const tpl = $("#accountTpl");

  function typeOptions(select, selected) {
    select.innerHTML = "";
    for (const [k, p] of Object.entries(E.PRESETS)) {
      const o = document.createElement("option");
      o.value = k; o.textContent = p.label; o.selected = k === selected;
      select.appendChild(o);
    }
  }

  function renderAccounts() {
    list.innerHTML = "";
    state.accounts.forEach((a, i) => {
      const li = tpl.content.firstElementChild.cloneNode(true);
      li.dataset.id = a.id;
      li.style.setProperty("--swatch", `var(--series-${a.slot})`);
      typeOptions($('[data-field="type"]', li), a.type);
      li.querySelectorAll("[data-field]").forEach((inp) => {
        const f = inp.dataset.field;
        if (f === "type") return;
        if (inp.type === "checkbox") inp.checked = !!a[f];
        else inp.value = a[f] ?? "";
      });
      $('[data-act="up"]', li).disabled = i === 0;
      $('[data-act="down"]', li).disabled = i === state.accounts.length - 1;
      list.appendChild(li);
    });
    paintCurrency();
    $("#addBtn").disabled = state.accounts.length >= MAX_ACCOUNTS;
    $("#addBtn").title = state.accounts.length >= MAX_ACCOUNTS ? `Up to ${MAX_ACCOUNTS} accounts` : "";
  }

  const findAcc = (el) => {
    const li = el.closest(".account");
    return li ? [li, state.accounts.find((a) => a.id === +li.dataset.id)] : [null, null];
  };

  list.addEventListener("input", (ev) => {
    const inp = ev.target; const f = inp.dataset.field;
    if (!f || f === "type") return;
    const [, a] = findAcc(inp);
    if (!a) return;
    if (inp.type === "checkbox") a[f] = inp.checked;
    else if (f === "name") a[f] = inp.value;
    else if (OPTIONAL.has(f)) a[f] = inp.value;
    else a[f] = inp.value === "" ? 0 : parseFloat(inp.value);
    update();
  });

  list.addEventListener("change", (ev) => {
    if (ev.target.dataset.field !== "type") return;
    const [, a] = findAcc(ev.target);
    const oldLabel = (E.PRESETS[a.type] || E.PRESETS.custom).label;
    const fresh = makeAccount(ev.target.value);
    nextId--; // makeAccount consumed an id we don't need
    for (const k of PRESET_FIELDS) a[k] = fresh[k];
    if (a.name === oldLabel) a.name = fresh.name;
    a.type = ev.target.value;
    renderAccounts();
    update();
  });

  list.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-act]");
    if (!btn) return;
    const [, a] = findAcc(btn);
    const i = state.accounts.indexOf(a);
    const act = btn.dataset.act;
    if (act === "remove") state.accounts.splice(i, 1);
    if (act === "up" && i > 0) [state.accounts[i - 1], state.accounts[i]] = [state.accounts[i], state.accounts[i - 1]];
    if (act === "down" && i < state.accounts.length - 1) [state.accounts[i + 1], state.accounts[i]] = [state.accounts[i], state.accounts[i + 1]];
    renderAccounts();
    update();
  });

  typeOptions($("#addType"), "isa");
  $("#addBtn").addEventListener("click", () => {
    if (state.accounts.length >= MAX_ACCOUNTS) return;
    const a = makeAccount($("#addType").value);
    state.accounts.push(a);
    assignSlots(state.accounts);
    renderAccounts();
    update();
    const name = list.querySelector(`[data-id="${a.id}"] .acc-name`);
    if (name) { name.focus(); name.select(); }
  });

  // ---------- toolbar ----------
  $("#exportBtn").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify({ app: "WealthProjection", version: 2, ...state }, null, 2)], { type: "application/json" });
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
    } catch (err) {
      showBanner("Couldn't import that file: " + err.message);
    }
  });
  // Two-click reset (no confirm() — it's blocked in sandboxed frames)
  let resetTimer = null;
  $("#resetBtn").addEventListener("click", (ev) => {
    const btn = ev.currentTarget;
    if (!resetTimer) {
      btn.textContent = "Click again to reset";
      resetTimer = setTimeout(() => { btn.textContent = "Reset"; resetTimer = null; }, 3000);
      return;
    }
    clearTimeout(resetTimer); resetTimer = null;
    btn.textContent = "Reset";
    state = defaultState();
    boot();
  });

  document.querySelectorAll("[data-basis]").forEach((b) => b.addEventListener("click", () => { state.ui.basis = b.dataset.basis; update(); }));
  document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => { state.ui.view = b.dataset.view; update(); }));

  // ---------- results ----------
  let lastResult = null;
  let pendingBanner = null;
  function showBanner(msg) { pendingBanner = msg; update(); }

  function compute() {
    const s = state.settings;
    const accounts = state.accounts;
    let retireAge = null;
    let autoFailed = false;
    if (s.retireMode === "auto") {
      retireAge = E.earliestSustainableAge(accounts, s);
      if (retireAge === null) autoFailed = true;
    } else if (s.retireMode === "fixed") {
      const n = parseFloat(s.retireAge);
      retireAge = Number.isFinite(n) ? n : null;
    }
    const sim = E.simulate(accounts, s, retireAge);
    return { sim, retireAge, autoFailed, fireNum: E.fireNumber(s), fireAge: E.fireNumberAge(accounts, s) };
  }

  // Values at an age, in the currently chosen basis
  const rowAt = (rows, age) => rows.find((r) => r.age >= age - 1e-6) || rows[rows.length - 1];

  function update() {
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
    document.querySelectorAll("[data-view]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === state.ui.view)));
    $("#chartWrap").hidden = state.ui.view !== "chart";
    $("#tableWrap").hidden = state.ui.view !== "table";
    $("#chartTitle").textContent = real ? "Projected wealth · today's money" : "Projected wealth · future money";
    $("#showHomeWrap").hidden = !homeOn;
    $("#showHome").checked = !!state.ui.showHome;

    // ----- tiles
    const now = rows[0];
    const tiles = [];
    tiles.push(tile("Net worth today", fmt(now.netWorth),
      homeOn ? `${fmt(now.total)} invested · ${fmt(now.equity)} home equity` : `${state.accounts.length} account${state.accounts.length === 1 ? "" : "s"}`));
    tiles.push(tile("FIRE number", fmt(fireNum),
      fireAge !== null ? `${fmt(s.annualSpend)}/yr at ${s.swr}% · reached at ${ageStr(fireAge)}` : `${fmt(s.annualSpend)}/yr at ${s.swr}% · not reached by ${s.endAge}`));

    if (state.settings.retireMode === "never") {
      const last = rows[rows.length - 1];
      tiles.push(tile(`Net worth at ${s.endAge}`, fmt(last.netWorth * sc(last)), "never stopping work", true));
    } else if (autoFailed) {
      tiles.push(tile("Earliest you can stop", "—", `money doesn't last to ${s.endAge} at these numbers`, true));
    } else {
      const ok = sim.ranOutAge === null;
      tiles.push(tile(state.settings.retireMode === "auto" ? "Earliest you can stop" : "Stopping work at",
        `Age ${retireAge}`, ok ? `money lasts to ${s.endAge}` : `runs short from age ${ageStr(sim.ranOutAge)}`, true));
    }
    const refAge = retireAge !== null && state.settings.retireMode !== "never" ? retireAge : Math.min(60, s.endAge);
    const at = rowAt(rows, refAge);
    tiles.push(tile(`Invested at ${ageStr(at.age)}`, fmt(at.total * sc(at)), `${fmt(at.accessible * sc(at))} accessible then`));

    const banners = [];
    if (pendingBanner) { banners.push(pendingBanner); pendingBanner = null; }
    const shortRows = rows.filter((r) => r.shortfall > 0);
    if (shortRows.length && state.settings.retireMode !== "never") {
      const from = Math.floor(sim.ranOutAge), to = Math.floor(shortRows[shortRows.length - 1].age);
      banners.push(to < s.endAge
        ? `Money runs short between ages ${from} and ${to}: the accounts you can reach run dry before locked ones open. Move contributions into accounts you can reach sooner, or stop later.`
        : `Money runs out around age ${from}. Spend less, pay in more, or stop work later.`);
    }
    if (homeOn && sim.home.boughtAge === null && !sim.home.owned) banners.push("The home is never bought: its buying age is past your plan-until age.");
    $("#tiles").innerHTML = tiles.join("") + banners.map((b) => `<div class="banner">${esc(b)}</div>`).join("");

    // ----- per-account results
    paintAccountResults(sim, refAge, sc);

    // ----- home summary
    paintHome(sim, sc);

    // ----- legend
    const legend = [];
    if (homeOn && state.ui.showHome) legend.push(`<span class="item"><span class="key" style="background:var(--home)"></span>Home equity</span>`);
    state.accounts.forEach((a) => legend.push(`<span class="item"><span class="key" style="background:var(--series-${a.slot})"></span>${esc(a.name)}</span>`));
    legend.push(`<span class="item"><span class="line-key"></span>FIRE number</span>`);
    if (retireAge !== null && state.settings.retireMode !== "never") legend.push(`<span class="item"><span class="vline-key"></span>Stop work</span>`);
    $("#legend").innerHTML = legend.join("");

    if (state.ui.view === "chart") drawChart();
    else renderTable(rows, sc, homeOn);
  }

  function paintAccountResults(sim, refAge, sc) {
    const rows = sim.rows;
    const at = rowAt(rows, refAge);
    const end = rows[rows.length - 1];
    state.accounts.forEach((a, i) => {
      const li = list.querySelector(`[data-id="${a.id}"]`);
      if (!li) return;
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
        const amt = fmt(ev.amount * sc(r));
        bits.push(`Cashed out <b>${amt}</b> at ${ageStr(ev.age)}${ev.toHome ? " → home" : ""}${ev.closed ? " (closed)" : ""}`);
        if (t.penalty > 0) bits.push(`<span class="warn">Penalty ${fmt(t.penalty * sc(r))}</span>`);
      } else if (!blank(a.cashOutAge) && +a.cashOutAge > sim.settings.endAge) {
        bits.push(`<span class="warn">Cash-out age is after ${sim.settings.endAge}</span>`);
      }
      if (a.cashOutToHome && !blank(a.cashOutAge) && !state.settings.home.enabled) {
        bits.push(`<span class="warn">No home set up, so this money is just spent</span>`);
      }
      bits.push(`At ${end.age}: <b>${fmt(end.balances[i] * sc(end))}</b>`);
      $(".acc-result", li).innerHTML = bits.map((b) => `<span>${b}</span>`).join("");
    });
  }

  function paintHome(sim, sc) {
    const box = $("#homeSummary");
    if (!sim.home) { box.innerHTML = ""; return; }
    const h = sim.home;
    const rows = sim.rows;
    const cells = [];
    const cell = (k, v, sub) => `<div class="cell"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div>${sub ? `<div class="s">${esc(sub)}</div>` : ""}</div>`;
    if (!h.owned) {
      box.innerHTML = `<div class="warn">Buying age is after your plan-until age, so the home is never bought.</div>`;
      return;
    }
    if (h.boughtAge !== null) {
      const r = rowAt(rows, h.boughtAge);
      const k = sc(r);
      const fromAccounts = sim.events.filter((e) => e.type === "cashout" && e.toHome && e.age <= h.boughtAge + 1e-6)
        .reduce((sum, e) => sum + e.net, 0);
      const pct = h.price > 0 ? Math.round((h.deposit / h.price) * 100) : 0;
      cells.push(cell(`Price at ${ageStr(h.boughtAge)}`, fmt(h.price * k)));
      cells.push(cell("Deposit", fmt(h.deposit * k), `${pct}% · ${fmt(fromAccounts * k)} from accounts`));
      cells.push(cell("Mortgage", fmt(h.startLoan * k)));
    } else {
      cells.push(cell("Home equity now", fmt(rows[0].equity)));
      cells.push(cell("Mortgage left", fmt(h.startLoan)));
    }
    cells.push(cell("Monthly payment", fmt(h.payment + (+state.settings.home.overpay || 0)),
      +state.settings.home.overpay > 0 ? `${fmt(h.payment)} + ${fmt(+state.settings.home.overpay)} overpaid` : "fixed, not inflation-adjusted"));
    cells.push(cell("Mortgage-free at", h.paidOffAge !== null ? `Age ${ageStr(h.paidOffAge)}` : "—", h.paidOffAge === null ? `not by ${sim.settings.endAge}` : ""));
    cells.push(cell("Interest paid", fmt(h.interestPaid), "in future money"));
    let warn = "";
    if (h.boughtAge !== null && h.price > 0 && h.deposit / h.price < 0.05) {
      warn = `<div class="warn">Deposit is under 5% of the price, so most lenders won't offer a mortgage. Put more towards the home or buy later.</div>`;
    }
    box.innerHTML = cells.join("") + warn;
  }

  function drawChart() {
    if (!lastResult) return;
    const { sim, retireAge, fireNum } = lastResult;
    const rows = sim.rows;
    const series = [];
    const showHome = !!sim.home && state.ui.showHome;
    if (showHome) series.push({ name: "Home equity", color: "var(--home)", values: rows.map((r) => Math.max(0, r.equity)) });
    state.accounts.forEach((a, k) => series.push({ name: a.name, color: `var(--series-${a.slot})`, values: rows.map((r) => r.balances[k]) }));

    const markers = [];
    const never = state.settings.retireMode === "never";
    if (retireAge !== null && !never) markers.push({ age: retireAge, label: `Stop work · ${retireAge}`, kind: "retire" });
    if (sim.home && sim.home.boughtAge !== null) markers.push({ age: sim.home.boughtAge, label: `Buy home · ${ageStr(sim.home.boughtAge)}`, kind: "event" });
    if (sim.home && sim.home.paidOffAge !== null && sim.home.startLoan > 0) markers.push({ age: sim.home.paidOffAge, label: `Mortgage-free · ${ageStr(sim.home.paidOffAge)}`, kind: "event" });

    C.render($("#chart"), $("#tooltip"), {
      rows, series, basis: state.ui.basis, target: fireNum, markers,
      ranOutAge: never ? null : sim.ranOutAge,
      fmt, fmtShort,
      tooltipExtra: sim.home ? (i, k) => {
        const r = rows[i];
        const out = [];
        if (r.mortgage > 0) out.push(`<div class="t-row"><span>Mortgage owed</span><span class="n">${fmt(r.mortgage * k)}</span></div>`);
        if (r.mortgagePaid > 0) out.push(`<div class="t-note">Mortgage payments ${fmt(r.mortgagePaid * k)} in the year before</div>`);
        return out.join("");
      } : null,
    });
  }

  function renderTable(rows, sc, homeOn) {
    const head = ["Age", ...state.accounts.map((a) => esc(a.name)), "Invested"];
    if (homeOn) head.push("Home value", "Mortgage", "Net worth");
    head.push("Paid in", "Bonus", "Cashed out", "Withdrawn");
    if (homeOn) head.push("Mortgage paid");
    head.push("Short");
    const body = rows.map((r, i) => {
      const k = sc(r);
      const cls = [r.retired ? "retired" : "", r.shortfall > 0 ? "short" : ""].join(" ").trim();
      const m = (v) => (i && v ? fmt(v * k) : "");
      const cells = [i === 0 ? `${Math.round(r.age)} (now)` : Math.round(r.age),
        ...r.balances.map((b) => fmt(b * k)), `<strong>${fmt(r.total * k)}</strong>`];
      if (homeOn) cells.push(r.homeValue ? fmt(r.homeValue * k) : "", r.mortgage ? fmt(r.mortgage * k) : "", `<strong>${fmt(r.netWorth * k)}</strong>`);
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
    renderAccounts();
    update();
  }
  function bindValues() {
    document.querySelectorAll("[data-setting]").forEach((inp) => { inp.value = state.settings[inp.dataset.setting] ?? ""; });
    document.querySelectorAll("[data-home]").forEach((inp) => {
      const v = state.settings.home[inp.dataset.home];
      if (inp.type === "checkbox") inp.checked = !!v; else inp.value = v ?? "";
    });
    syncRetireRadios();
    paintCurrency();
    paintHomeMode();
  }

  bindSettings();
  boot();
  if ("ResizeObserver" in window) new ResizeObserver(() => { if (state.ui.view === "chart") drawChart(); }).observe($("#chartWrap"));
  else window.addEventListener("resize", drawChart);
})();
