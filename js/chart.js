/*
 * Stacked area chart (SVG, no dependencies).
 * WealthChart.render(svg, tooltip, opts) — redraws everything each call.
 */
(function (root) {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";
  const M = { top: 14, right: 16, bottom: 28, left: 58 };

  function el(name, attrs, parent) {
    const n = document.createElementNS(NS, name);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }

  function niceMax(v) {
    if (v <= 0) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
    return 10 * p;
  }

  function render(svg, tooltip, o) {
    // series: [{ name, color, values: nominal value per row }], drawn bottom → top
    // debt: optional { name, values } drawn as a hatched band below zero (e.g. mortgage owed)
    const { rows, series, debt, basis, target, markers = [], ranOutAge, fmt, fmtShort, tooltipExtra, totalLabel = "Total" } = o;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    tooltip.hidden = true;
    const W = svg.clientWidth, H = svg.clientHeight;
    if (!W || !H || rows.length < 2) return;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    const pw = W - M.left - M.right, ph = H - M.top - M.bottom;

    const scale = (r) => (basis === "real" ? 1 / r.inflationIndex : 1);
    const vals = rows.map((r, i) => series.map((sr) => sr.values[i] * scale(r)));
    const targets = rows.map((r) => (target ? (basis === "real" ? target : target * r.inflationIndex) : null));
    // cumulative stacks: cum[row][k] = sum of accounts < k
    const cum = vals.map((v) => {
      const c = [0];
      for (let i = 0; i < v.length; i++) c.push(c[i] + v[i]);
      return c;
    });
    const maxTotal = Math.max(0, ...cum.map((c) => c[c.length - 1]));
    const maxTarget = Math.max(0, ...targets.filter((t) => t !== null));
    // In today's money the target is flat, so always show it. In future money it
    // inflates away; don't let it squash the bands — it's clipped instead.
    const targetForScale = basis === "real" ? maxTarget : Math.min(maxTarget, Math.max(maxTotal * 1.5, targets[0] || 0));
    const debts = debt ? rows.map((r, i) => Math.max(0, debt.values[i]) * scale(r)) : null;
    const maxDebt = debts ? Math.max(0, ...debts) : 0;

    // one tick step shared above and below zero, so 0 always sits on a gridline
    const top = Math.max(maxTotal, targetForScale) * 1.04;
    const range = top + maxDebt * 1.04;
    const yStep = niceMax(range / 5);
    const yMax = Math.max(yStep, Math.ceil(top / yStep) * yStep);
    const yMin = maxDebt > 0 ? -Math.ceil((maxDebt * 1.04) / yStep) * yStep : 0;

    const a0 = rows[0].age, a1 = rows[rows.length - 1].age;
    const x = (age) => M.left + ((age - a0) / (a1 - a0)) * pw;
    const y = (v) => M.top + ph - ((v - yMin) / (yMax - yMin)) * ph;
    const clipId = "plotclip";
    const defs = el("defs", {}, svg);
    const cp = el("clipPath", { id: clipId }, defs);
    el("rect", { x: M.left, y: M.top - 1, width: pw, height: ph + 2 }, cp);
    // hatched texture for debt, so it reads as "owed" without relying on colour
    const pat = el("pattern", { id: "debtHatch", patternUnits: "userSpaceOnUse", width: 7, height: 7, patternTransform: "rotate(45)" }, defs);
    el("rect", { width: 7, height: 7, style: "fill:var(--debt-bg)" }, pat);
    el("line", { x1: 0, y1: 0, x2: 0, y2: 7, style: "stroke:var(--debt);stroke-width:2.5" }, pat);

    // grid + y axis
    const g = el("g", {}, svg);
    for (let v = yMin; v <= yMax + yStep / 2; v += yStep) {
      const vv = Math.abs(v) < yStep / 1e6 ? 0 : v, yy = y(vv);
      if (vv !== 0) el("line", { x1: M.left, x2: W - M.right, y1: yy, y2: yy, class: "gridline" }, g);
      const t = el("text", { x: M.left - 8, y: yy + 4, "text-anchor": "end" }, g);
      t.textContent = vv < 0 ? "−" + fmtShort(-vv) : fmtShort(vv);
    }
    // x axis (ages)
    const span = a1 - a0;
    const perTick = pw / 8; // aim for ≤ ~8 labels
    const step = [1, 2, 5, 10, 20].find((s) => (s / span) * pw >= Math.min(perTick, 44)) || 20;
    let lastX = -Infinity;
    for (let age = Math.ceil(a0 / step) * step; age <= a1; age += step) {
      lastX = x(age);
      const t = el("text", { x: lastX, y: H - 8, "text-anchor": "middle" }, g);
      t.textContent = age;
    }
    if (W - M.right - lastX > 40) {
      const xl = el("text", { x: W - M.right, y: H - 8, "text-anchor": "end" }, g);
      xl.textContent = "age";
    }

    // shortfall region
    if (ranOutAge !== null) {
      el("rect", { x: x(ranOutAge), y: M.top, width: Math.max(0, x(a1) - x(ranOutAge)), height: ph, class: "runout" }, svg);
    }

    // bands
    const bands = el("g", {}, svg);
    series.forEach((acc, k) => {
      const top = rows.map((r, i) => [x(r.age), y(cum[i][k + 1])]);
      const bot = rows.map((r, i) => [x(r.age), y(cum[i][k])]).reverse();
      const d = "M" + top.concat(bot).map((p) => p[0].toFixed(1) + "," + p[1].toFixed(1)).join("L") + "Z";
      el("path", { d, fill: acc.color }, bands);
      // 2px surface gap along the top edge
      const edge = "M" + top.map((p) => p[0].toFixed(1) + "," + p[1].toFixed(1)).join("L");
      el("path", { d: edge, class: "band", fill: "none" }, bands);
    });

    // debt below zero
    if (debts && maxDebt > 0) {
      const topEdge = rows.map((r) => [x(r.age), y(0)]);
      const botEdge = rows.map((r, i) => [x(r.age), y(-debts[i])]);
      const d = "M" + topEdge.concat(botEdge.slice().reverse()).map((p) => p[0].toFixed(1) + "," + p[1].toFixed(1)).join("L") + "Z";
      el("path", { d, style: "fill:url(#debtHatch)" }, bands);
      el("path", { d: "M" + botEdge.map((p) => p[0].toFixed(1) + "," + p[1].toFixed(1)).join("L"), class: "debt-edge", fill: "none" }, bands);
      // label at the deepest point
      let bi = 0;
      debts.forEach((v, i) => { if (v > debts[bi]) bi = i; });
      if (y(-debts[bi]) - y(0) > 18) {
        const xx = Math.min(Math.max(x(rows[bi].age) + 40, M.left + 60), W - M.right - 60);
        const yy = (y(0) + y(-debts[Math.min(rows.length - 1, bi + 2)])) / 2 + 4;
        const pill = el("rect", { class: "label-pill", rx: 5, ry: 5 }, svg);
        const t = el("text", { x: xx, y: yy, "text-anchor": "middle", class: "direct-label" }, svg);
        t.textContent = debt.name;
        const bb = t.getBBox();
        pill.setAttribute("x", bb.x - 6); pill.setAttribute("y", bb.y - 2);
        pill.setAttribute("width", bb.width + 12); pill.setAttribute("height", bb.height + 4);
      }
    }
    // zero line on top of the bands
    el("line", { x1: M.left, x2: W - M.right, y1: y(0), y2: y(0), class: "zero-line" }, svg);

    // direct labels (≤ 4 accounts), placed where each band is thickest
    if (series.length <= 4) {
      series.forEach((acc, k) => {
        let best = -1, bi = 0;
        const from = Math.floor(rows.length * 0.35);
        for (let i = from; i < rows.length; i++) {
          const th = y(cum[i][k]) - y(cum[i][k + 1]);
          if (th > best) { best = th; bi = i; }
        }
        if (best < 18) return;
        const xx = Math.min(Math.max(x(rows[bi].age), M.left + 50), W - M.right - 50);
        const yy = (y(cum[bi][k]) + y(cum[bi][k + 1])) / 2 + 4;
        const pill = el("rect", { class: "label-pill", rx: 5, ry: 5 }, svg);
        const t = el("text", { x: xx, y: yy, "text-anchor": "middle", class: "direct-label" }, svg);
        t.textContent = acc.name;
        const bb = t.getBBox();
        pill.setAttribute("x", bb.x - 6); pill.setAttribute("y", bb.y - 2);
        pill.setAttribute("width", bb.width + 12); pill.setAttribute("height", bb.height + 4);
      });
    }

    // FIRE target line
    if (target) {
      const d = "M" + rows.map((r, i) => x(r.age).toFixed(1) + "," + y(targets[i]).toFixed(1)).join("L");
      el("path", { d, class: "target", "clip-path": `url(#${clipId})` }, svg);
    }

    // markers: retirement (solid) and events like buying a home (dotted)
    const placed = [];
    markers.forEach((mk) => {
      if (mk.age < a0 || mk.age > a1) return;
      const xx = x(mk.age);
      const strong = mk.kind === "retire";
      el("line", { x1: xx, x2: xx, y1: M.top, y2: M.top + ph, class: strong ? "retire-line" : "event-line" }, svg);
      // stack labels that would collide
      let row = 0;
      while (placed.some((p) => p.row === row && Math.abs(p.x - xx) < 120)) row++;
      placed.push({ x: xx, row });
      const t = el("text", { x: xx + 6, y: M.top + 12 + row * 15, class: strong ? "retire-label" : "event-label" }, svg);
      t.textContent = mk.label;
      if (xx > W - 120) { t.setAttribute("x", xx - 6); t.setAttribute("text-anchor", "end"); }
    });

    // hover layer
    const cross = el("line", { y1: M.top, y2: M.top + ph, class: "crosshair", visibility: "hidden" }, svg);
    const hit = el("rect", { x: M.left, y: 0, width: pw, height: H, fill: "transparent" }, svg);
    const move = (ev) => {
      const rect = svg.getBoundingClientRect();
      const px = ev.clientX - rect.left;
      const age = a0 + ((px - M.left) / pw) * (a1 - a0);
      const i = Math.max(0, Math.min(rows.length - 1, Math.round(age - a0)));
      const r = rows[i];
      const xx = x(r.age);
      cross.setAttribute("x1", xx); cross.setAttribute("x2", xx);
      cross.setAttribute("visibility", "visible");

      const parts = [`<div class="t-head">Age ${Math.round(r.age)}${r.retired ? " · retired" : ""}</div>`];
      for (let k = series.length - 1; k >= 0; k--) {
        parts.push(`<div class="t-row"><span class="key" style="background:${series[k].color}"></span>` +
          `<span>${esc(series[k].name)}</span><span class="n">${fmt(vals[i][k])}</span></div>`);
      }
      if (debts && debts[i] > 0) {
        parts.push(`<div class="t-row"><span class="key hatch"></span><span>${esc(debt.name)}</span><span class="n">−${fmt(debts[i])}</span></div>`);
      }
      parts.push(`<div class="t-row t-total"><span>${esc(totalLabel)}</span><span class="n">${fmt(cum[i][series.length])}</span></div>`);
      if (tooltipExtra) parts.push(tooltipExtra(i, scale(r)));
      if (target) parts.push(`<div class="t-row"><span>FIRE number</span><span class="n">${fmt(targets[i])}</span></div>`);
      if (r.withdrawals > 0) parts.push(`<div class="t-note">Withdrew ${fmt(r.withdrawals * scale(r))} that year</div>`);
      if (r.shortfall > 0) parts.push(`<div class="t-note" style="color:var(--danger)">Short ${fmt(r.shortfall * scale(r))} that year</div>`);
      tooltip.innerHTML = parts.join("");
      tooltip.hidden = false;
      const tw = tooltip.offsetWidth;
      tooltip.style.left = (xx + 14 + tw > W ? xx - 14 - tw : xx + 14) + "px";
      tooltip.style.top = M.top + 4 + "px";
    };
    hit.addEventListener("pointermove", move);
    hit.addEventListener("pointerdown", move);
    hit.addEventListener("pointerleave", () => { tooltip.hidden = true; cross.setAttribute("visibility", "hidden"); });
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  root.WealthChart = { render, esc };
})(window);
