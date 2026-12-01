/* WealthProjection UI — state, inputs, results. */
(function () {
  "use strict";
  const E = window.WealthEngine;
  const C = window.WealthChart;
  const STORE_KEY = "wealthprojection:v1";
  const MAX_ACCOUNTS = 8; // one fixed colour slot each
  const OPTIONAL = new Set(["bonusCap", "stopAge", "accessAge", "otherIncomeAge"]);
  const $ = (s, r = document) => r.querySelector(s);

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
      includeInDrawdown: p.includeInDrawdown !== false,
      ...overrides,
    };
  }

  function defaultState() {
    nextId = 1;
    const s = {
      settings: {
        currentAge: 30, endAge: 95, annualSpend: 25000, swr: 4, inflation: 2.5,
        currency: "£", otherIncome: 12000, otherIncomeAge: 67,
        retireMode: "auto", retireAge: 55,
      },
      accounts: [
        makeAccount("isa", { balance: 5000, monthly: 300 }),
        makeAccount("lisa", { balance: 3000, monthly: 333 }),
        makeAccount("pension", { balance: 8000, monthly: 250, contribGrowth: 2 }),
        makeAccount("cash", { name: "Emergency fund", balance: 3000, monthly: 0 }),
      ],
      ui: { basis: "real", view: "chart" },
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
    nextId = 1;
    const accounts = obj.accounts.slice(0, MAX_ACCOUNTS).map((a) => {
      const type = E.PRESETS[a.type] ? a.type : "custom";
      const acc = makeAccount(type);
      for (const k of Object.keys(acc)) if (k !== "id" && a[k] !== undefined) acc[k] = a[k];
      acc.name = String(acc.name).slice(0, 60);
      acc.slot = Number.isInteger(acc.slot) ? acc.slot : null;
      return acc;
    });
    // duplicate slots → reassign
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

  // ---------- settings inputs ----------
  function bindSettings() {
    document.querySelectorAll("[data-setting]").forEach((inp) => {
      const k = inp.dataset.setting;
      inp.value = state.settings[k] ?? "";
      inp.addEventListener("input", () => {
        state.settings[k] = inp.tagName === "SELECT" || OPTIONAL.has(k) ? inp.value : inp.value === "" ? "" : parseFloat(inp.value);
        if (k === "currency") paintCurrency();
        if (k === "retireAge") { state.settings.retireMode = "fixed"; syncRetireRadios(); }
        update();
      });
    });
    document.querySelectorAll('input[name="retireMode"]').forEach((r) => {
      r.addEventListener("change", () => { state.settings.retireMode = r.value; update(); });
    });
    syncRetireRadios();
  }
  function syncRetireRadios() {
    document.querySelectorAll('input[name="retireMode"]').forEach((r) => { r.checked = r.value === state.settings.retireMode; });
  }
  function paintCurrency() {
    document.querySelectorAll(".cur").forEach((c) => { c.textContent = cur(); });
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
        if (inp.type === "checkbox") inp.checked = !!a[f];
        else inp.value = a[f] ?? "";
      });
      $('[data-act="up"]', li).disabled = i === 0;
      $('[data-act="down"]', li).disabled = i === state.accounts.length - 1;
      paintSummary(li, a);
      list.appendChild(li);
    });
    paintCurrency();
    $("#addBtn").disabled = state.accounts.length >= MAX_ACCOUNTS;
    $("#addBtn").title = state.accounts.length >= MAX_ACCOUNTS ? `Up to ${MAX_ACCOUNTS} accounts` : "";
  }

  function paintSummary(li, a) {
    $(".acc-type", li).textContent = (E.PRESETS[a.type] || E.PRESETS.custom).label;
    const bits = [];
    if (+a.bonus > 0) bits.push(`+${a.bonus}% bonus` + (a.bonusCap !== "" && a.bonusCap !== null ? ` on up to ${fmt(+a.bonusCap)}/yr` : ""));
    if (+a.fee > 0) bits.push(`${a.fee}% fees`);
    if (+a.contribGrowth) bits.push(`contributions +${a.contribGrowth}%/yr`);
    if (a.accessAge !== "" && a.accessAge !== null) bits.push(`locked until ${a.accessAge}`);
    if (a.stopAge !== "" && a.stopAge !== null) bits.push(`pay in until ${a.stopAge}`);
    if (!a.includeInDrawdown) bits.push("not spent");
    $(".acc-summary", li).textContent = bits.length ? bits.join(" · ") : "more options";
  }

  const findAcc = (el) => {
    const li = el.closest(".account");
    return li ? [li, state.accounts.find((a) => a.id === +li.dataset.id)] : [null, null];
  };

  list.addEventListener("input", (ev) => {
    const inp = ev.target; const f = inp.dataset.field;
    if (!f || f === "type") return;
    const [li, a] = findAcc(inp);
    if (!a) return;
    if (inp.type === "checkbox") a[f] = inp.checked;
    else if (f === "name") a[f] = inp.value;
    else if (OPTIONAL.has(f)) a[f] = inp.value;
    else a[f] = inp.value === "" ? 0 : parseFloat(inp.value);
    paintSummary(li, a);
    update();
  });

  list.addEventListener("change", (ev) => {
    if (ev.target.dataset.field !== "type") return;
    const [, a] = findAcc(ev.target);
    const oldLabel = (E.PRESETS[a.type] || E.PRESETS.custom).label;
    const fresh = makeAccount(ev.target.value);
    nextId--; // makeAccount consumed an id we don't need
    for (const k of ["growth", "fee", "bonus", "bonusCap", "stopAge", "accessAge", "includeInDrawdown"]) a[k] = fresh[k];
    if (a.name === oldLabel) a.name = fresh.name;
    a.type = ev.target.value;
    renderAccounts();
    const li = list.querySelector(`[data-id="${a.id}"] details`);
    if (li) li.open = true;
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
    const blob = new Blob([JSON.stringify({ app: "WealthProjection", version: 1, ...state }, null, 2)], { type: "application/json" });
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
    return {
      sim, retireAge, autoFailed,
      fireNum: E.fireNumber(s),
      fireAge: E.fireNumberAge(accounts, s),
    };
  }

  function update() {
    save();
    const res = (lastResult = compute());
    const { sim, retireAge, autoFailed, fireNum, fireAge } = res;
    const s = sim.settings;
    const rows = sim.rows;
    const real = state.ui.basis === "real";
    const sc = (r) => (real ? 1 / r.inflationIndex : 1);

    // toggles
    document.querySelectorAll("[data-basis]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.basis === state.ui.basis)));
    document.querySelectorAll("[data-view]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === state.ui.view)));
    $("#chartWrap").hidden = state.ui.view !== "chart";
    $("#tableWrap").hidden = state.ui.view !== "table";
    $("#chartTitle").textContent = real ? "Projected wealth · today's money" : "Projected wealth · future money";

    // tiles
    const today = rows[0].total;
    const atRetire = retireAge !== null ? rows.find((r) => r.age >= retireAge) : null;
    const tiles = [];
    tiles.push(tile("Net worth today", fmt(today), `${state.accounts.length} account${state.accounts.length === 1 ? "" : "s"}`));
    tiles.push(tile("FIRE number", fmt(fireNum),
      fireAge !== null ? `${fmt(s.annualSpend)}/yr at ${s.swr}% · reached at ${fireAge}` : `${fmt(s.annualSpend)}/yr at ${s.swr}% · not reached by ${s.endAge}`));

    const shortRows = rows.filter((r) => r.shortfall > 0);
    if (state.settings.retireMode === "never") {
      const last = rows[rows.length - 1];
      tiles.push(tile(`Wealth at ${s.endAge}`, fmt(last.total * sc(last)), "never stopping work", true));
    } else if (autoFailed) {
      tiles.push(tile("Earliest you can stop", "—", `money doesn't last to ${s.endAge} at these numbers`, true));
    } else {
      const ok = sim.ranOutAge === null;
      tiles.push(tile(state.settings.retireMode === "auto" ? "Earliest you can stop" : "Stopping work at",
        `Age ${retireAge}`,
        ok ? `money lasts to ${s.endAge}` : `runs short from age ${Math.floor(sim.ranOutAge)}`, true));
    }
    if (atRetire) {
      tiles.push(tile(`Wealth at ${retireAge}`, fmt(atRetire.total * sc(atRetire)),
        `${fmt(atRetire.accessible * sc(atRetire))} accessible then`));
    } else {
      const at60 = rows.find((r) => r.age >= Math.min(60, s.endAge)) || rows[rows.length - 1];
      tiles.push(tile(`Wealth at ${Math.round(at60.age)}`, fmt(at60.total * sc(at60)), `${fmt(at60.accessible * sc(at60))} accessible then`));
    }

    const banners = [];
    if (pendingBanner) { banners.push(pendingBanner); pendingBanner = null; }
    if (shortRows.length && state.settings.retireMode !== "never") {
      const from = Math.floor(sim.ranOutAge), to = Math.floor(shortRows[shortRows.length - 1].age);
      const recovers = to < s.endAge;
      banners.push(recovers
        ? `Money runs short between ages ${from} and ${to} — accessible accounts run dry before locked ones open. Shift contributions into accounts you can reach sooner, or stop later.`
        : `Money runs out around age ${from}. Spend less, pay in more, or stop work later.`);
    }
    $("#tiles").innerHTML = tiles.join("") + banners.map((b) => `<div class="banner">${C.esc(b)}</div>`).join("");

    // legend
    const legend = state.accounts.map((a) =>
      `<span class="item"><span class="key" style="background:var(--series-${a.slot})"></span>${C.esc(a.name)}</span>`);
    legend.push(`<span class="item"><span class="line-key"></span>FIRE number</span>`);
    if (retireAge !== null) legend.push(`<span class="item"><span class="vline-key"></span>Stop work</span>`);
    $("#legend").innerHTML = legend.join("");

    if (state.ui.view === "chart") drawChart();
    else renderTable(rows, sc);
  }

  function drawChart() {
    if (!lastResult) return;
    const { sim, retireAge, fireNum } = lastResult;
    C.render($("#chart"), $("#tooltip"), {
      rows: sim.rows,
      accounts: state.accounts.map((a) => ({ name: a.name, slot: a.slot })),
      basis: state.ui.basis,
      target: fireNum,
      retireAge: state.settings.retireMode === "never" ? null : retireAge,
      ranOutAge: state.settings.retireMode === "never" ? null : sim.ranOutAge,
      fmt, fmtShort,
    });
  }

  function renderTable(rows, sc) {
    const head = ["Age", ...state.accounts.map((a) => C.esc(a.name)), "Total", "Paid in", "Bonus", "Withdrawn", "Short"];
    const body = rows.map((r, i) => {
      const k = sc(r);
      const cls = [r.retired ? "retired" : "", r.shortfall > 0 ? "short" : ""].join(" ").trim();
      const cells = [i === 0 ? `${Math.round(r.age)} (now)` : Math.round(r.age),
        ...r.balances.map((b) => fmt(b * k)), `<strong>${fmt(r.total * k)}</strong>`,
        i ? fmt(r.contributions * k) : "", i ? fmt(r.bonuses * k) : "",
        i ? fmt(r.withdrawals * k) : "", r.shortfall > 0 ? fmt(r.shortfall * k) : ""];
      return `<tr class="${cls}">${cells.map((c) => `<td>${c}</td>`).join("")}</tr>`;
    });
    $("#tableWrap").innerHTML = `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${body.join("")}</tbody></table>`;
  }

  function tile(k, v, sub, hero) {
    return `<div class="tile${hero ? " hero" : ""}"><div class="k">${C.esc(k)}</div><div class="v">${C.esc(v)}</div><div class="s">${C.esc(sub)}</div></div>`;
  }

  // ---------- boot ----------
  function boot() {
    bindValues();
    renderAccounts();
    update();
  }
  function bindValues() {
    document.querySelectorAll("[data-setting]").forEach((inp) => { inp.value = state.settings[inp.dataset.setting] ?? ""; });
    syncRetireRadios();
    paintCurrency();
  }

  bindSettings();
  boot();
  if ("ResizeObserver" in window) new ResizeObserver(() => { if (state.ui.view === "chart") drawChart(); }).observe($("#chartWrap"));
  else window.addEventListener("resize", drawChart);
})();
