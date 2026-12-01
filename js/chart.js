/*
 * Stacked bar or area chart (SVG, no dependencies).
 * WealthChart.render(svg, tooltip, opts) redraws everything each call.
 * `tooltip` is a readout panel beside the chart: it shows the year under the
 * pointer, and a resting year (retirement, else the last) when nothing is hovered.
 *
 * opts:
 *   type        "bars" (default) or "area"
 *   rows        engine rows (one per year)
 *   series      [{ name, color, values: nominal per row }], stacked bottom → top
 *   debt        optional { name, values: nominal per row }: hatched band below zero
 *   targets     [{ key, label, real: today's-money value per row, main }]: dashed lines (FIRE types)
 *   basis       "real" (today's money) or "nominal"
 *   markers     [{ age, label, kind: "retire" | "event" }]
 *   ranOutAge   age money runs short, or null
 *   yearOf(age) calendar year for an age, for the tooltip
 *   fmt, fmtShort, tooltipExtra(i, scale), totalLabel
 */
(function (root) {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";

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
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  const pts = (arr) => "M" + arr.map((p) => p[0].toFixed(1) + "," + p[1].toFixed(1)).join("L");

  function pill(svg, x, y, text, cls, anchor = "middle") {
    const p = el("rect", { class: "label-pill", rx: 0, ry: 0 }, svg);
    const t = el("text", { x, y, "text-anchor": anchor, class: cls }, svg);
    t.textContent = text;
    const bb = t.getBBox();
    p.setAttribute("x", bb.x - 5); p.setAttribute("y", bb.y - 2);
    p.setAttribute("width", bb.width + 10); p.setAttribute("height", bb.height + 4);
    return bb;
  }

  function render(svg, tooltip, o) {
    const {
      rows, series, debt, basis, targets = [], markers = [], ranOutAge, fmt, fmtShort,
      tooltipExtra, totalLabel = "Total", yearOf, invested, partner,
    } = o;
    const bars = o.type !== "area";
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    tooltip.hidden = true;
    const W = svg.clientWidth, H = svg.clientHeight;
    if (!W || !H || rows.length < 2) return;
    const big = W > 900;
    const M = { top: 16, right: big ? 96 : 76, bottom: partner ? 44 : 30, left: big ? 70 : 58 };
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    const pw = W - M.left - M.right, ph = H - M.top - M.bottom;

    const scale = (r) => (basis === "real" ? 1 / r.inflationIndex : 1);
    const vals = rows.map((r, i) => series.map((sr) => sr.values[i] * scale(r)));
    const cum = vals.map((v) => { const c = [0]; for (let i = 0; i < v.length; i++) c.push(c[i] + v[i]); return c; });
    const tVals = targets.map((t) => rows.map((r, i) => (basis === "real" ? t.real[i] : t.real[i] * r.inflationIndex)));
    const maxTotal = Math.max(0, ...cum.map((c) => c[c.length - 1]));
    const maxTarget = Math.max(0, ...tVals.flat());
    // In today's money targets are flat, so show them in full. In future money they inflate
    // away: don't let them squash the bands; they're clipped instead.
    const targetForScale = basis === "real" ? maxTarget : Math.min(maxTarget, Math.max(maxTotal * 1.5, ...tVals.map((v) => v[0] || 0)));
    const debts = debt ? rows.map((r, i) => Math.max(0, debt.values[i]) * scale(r)) : null;
    const maxDebt = debts ? Math.max(0, ...debts) : 0;

    // one tick step shared above and below zero, so 0 always sits on a gridline
    const top = Math.max(maxTotal, targetForScale) * 1.04;
    const yStep = niceMax((top + maxDebt * 1.04) / (ph > 500 ? 8 : 5));
    const yMax = Math.max(yStep, Math.ceil(top / yStep) * yStep);
    const yMin = maxDebt > 0 ? -Math.ceil((maxDebt * 1.04) / yStep) * yStep : 0;

    const a0 = rows[0].age, a1 = rows[rows.length - 1].age;
    // bars: one slot per year with the bar centred in it; area: first and last age on the edges
    const slot = pw / rows.length;
    const x = bars ? (age) => M.left + (age - a0 + 0.5) * slot : (age) => M.left + ((age - a0) / (a1 - a0)) * pw;
    // where a year starts (markers, the run-out shading): the bar's left edge
    const xs = bars ? (age) => M.left + (age - a0) * slot : x;
    const y = (v) => M.top + ph - ((v - yMin) / (yMax - yMin)) * ph;

    const defs = el("defs", {}, svg);
    const cp = el("clipPath", { id: "plotclip" }, defs);
    el("rect", { x: M.left, y: M.top - 1, width: pw, height: ph + 2 }, cp);
    const pat = el("pattern", { id: "debtHatch", patternUnits: "userSpaceOnUse", width: 7, height: 7, patternTransform: "rotate(45)" }, defs);
    el("rect", { width: 7, height: 7, style: "fill:var(--debt-bg)" }, pat);
    el("line", { x1: 0, y1: 0, x2: 0, y2: 7, style: "stroke:var(--debt);stroke-width:2.5" }, pat);

    // grid + axes
    const g = el("g", {}, svg);
    for (let v = yMin; v <= yMax + yStep / 2; v += yStep) {
      const vv = Math.abs(v) < yStep / 1e6 ? 0 : v, yy = y(vv);
      if (vv !== 0) el("line", { x1: M.left, x2: W - M.right, y1: yy, y2: yy, class: "gridline" }, g);
      const t = el("text", { x: M.left - 8, y: yy + 4, "text-anchor": "end" }, g);
      t.textContent = vv < 0 ? "−" + fmtShort(-vv) : fmtShort(vv);
    }
    const span = a1 - a0;
    const step = [1, 2, 5, 10, 20].find((s) => (s / span) * pw >= Math.min(pw / (big ? 14 : 8), 44)) || 20;
    const axisY = partner ? H - 23 : H - 9;
    for (let age = Math.ceil(a0 / step) * step; age <= a1; age += step) {
      const t = el("text", { x: x(age), y: axisY, "text-anchor": "middle" }, g);
      t.textContent = age;
      if (partner) {
        const t2 = el("text", { x: x(age), y: H - 8, "text-anchor": "middle", class: "partner-age" }, g);
        t2.textContent = age + partner.gap;
      }
    }
    // whose ages these are, in the left margin under the money axis
    const xl = el("text", { x: M.left - 14, y: axisY, "text-anchor": "end" }, g);
    xl.textContent = partner ? partner.name1 : "age";
    if (partner) {
      const xl2 = el("text", { x: M.left - 14, y: H - 8, "text-anchor": "end", class: "partner-age" }, g);
      xl2.textContent = partner.name;
    }

    if (ranOutAge !== null && ranOutAge !== undefined) {
      el("rect", { x: xs(ranOutAge), y: M.top, width: Math.max(0, M.left + pw - xs(ranOutAge)), height: ph, class: "runout" }, svg);
    }

    // bands
    const bands = el("g", { class: "bands" }, svg);
    const bw = Math.max(1, slot * (slot > 6 ? 0.74 : 0.86));
    const barSeg = (grp, i, v0, v1, attrs) => {
      const y0 = y(v0), y1 = y(v1);
      if (Math.abs(y0 - y1) < 0.05) return;
      el("rect", { x: x(rows[i].age) - bw / 2, y: Math.min(y0, y1), width: bw, height: Math.abs(y0 - y1), ...attrs }, grp);
    };
    const bandEls = series.map((sr, k) => {
      if (bars) {
        const grp = el("g", { class: "band-g" + (slot > 5 ? " bar-g" : "") }, bands);
        rows.forEach((r, i) => barSeg(grp, i, cum[i][k], cum[i][k + 1], { fill: sr.color }));
        return grp;
      }
      const topE = rows.map((r, i) => [x(r.age), y(cum[i][k + 1])]);
      const botE = rows.map((r, i) => [x(r.age), y(cum[i][k])]).reverse();
      const grp = el("g", { class: "band-g" }, bands);
      el("path", { d: pts(topE.concat(botE)) + "Z", fill: sr.color }, grp);
      el("path", { d: pts(topE), class: "band", fill: "none" }, grp);
      return grp;
    });

    if (debts && maxDebt > 0) {
      const topE = rows.map((r) => [x(r.age), y(0)]);
      const botE = rows.map((r, i) => [x(r.age), y(-debts[i])]);
      const grp = el("g", { class: "band-g debt-g" }, bands);
      if (bars) {
        rows.forEach((r, i) => barSeg(grp, i, 0, -debts[i], { style: "fill:url(#debtHatch)", class: "debt-bar" }));
      } else {
        el("path", { d: pts(topE.concat(botE.slice().reverse())) + "Z", style: "fill:url(#debtHatch)" }, grp);
        el("path", { d: pts(botE), class: "debt-edge", fill: "none" }, grp);
      }
      let bi = 0;
      debts.forEach((v, i) => { if (v > debts[bi]) bi = i; });
      if (y(-debts[bi]) - y(0) > 18) {
        const xx = Math.min(Math.max(x(rows[bi].age) + 40, M.left + 60), W - M.right - 60);
        pill(svg, xx, (y(0) + y(-debts[Math.min(rows.length - 1, bi + 2)])) / 2 + 4, debt.name, "direct-label");
      }
    }
    el("line", { x1: M.left, x2: W - M.right, y1: y(0), y2: y(0), class: "zero-line" }, svg);

    // direct labels (≤ 4 series), where each band is thickest
    if (series.length <= 4) {
      series.forEach((sr, k) => {
        let best = -1, bi = 0;
        for (let i = Math.floor(rows.length * 0.35); i < rows.length; i++) {
          const th = y(cum[i][k]) - y(cum[i][k + 1]);
          if (th > best) { best = th; bi = i; }
        }
        if (best < 18) return;
        const xx = Math.min(Math.max(x(rows[bi].age), M.left + 50), W - M.right - 50);
        pill(svg, xx, (y(cum[bi][k]) + y(cum[bi][k + 1])) / 2 + 4, sr.name, "direct-label");
      });
    }

    // FIRE targets: dashed lines, labelled at the right edge (stacked so labels don't collide)
    const labelYs = [];
    targets.forEach((t, j) => {
      const line = rows.map((r, i) => [x(r.age), y(tVals[j][i])]);
      el("path", { d: pts(line), class: "target" + (t.main ? " main" : ""), "clip-path": "url(#plotclip)" }, svg);
      const endY = y(tVals[j][rows.length - 1]);
      if (endY < M.top || endY > M.top + ph) return;
      let ly = endY + 4;
      while (labelYs.some((v) => Math.abs(v - ly) < 15)) ly += 15;
      labelYs.push(ly);
      const t2 = el("text", { x: W - M.right + 6, y: ly, class: "target-label" + (t.main ? " main" : "") }, svg);
      t2.textContent = t.label;
    });

    // markers
    const placed = [];
    markers.forEach((mk) => {
      if (mk.age < a0 || mk.age > a1) return;
      const xx = xs(mk.age);
      const strong = mk.kind === "retire";
      el("line", { x1: xx, x2: xx, y1: M.top, y2: M.top + ph, class: strong ? "retire-line" : "event-line" }, svg);
      let row = 0;
      while (placed.some((p) => p.row === row && Math.abs(p.x - xx) < 120)) row++;
      placed.push({ x: xx, row });
      const t = el("text", { x: xx + 6, y: M.top + 12 + row * 15, class: strong ? "retire-label" : "event-label" }, svg);
      t.textContent = mk.label;
      if (xx > W - M.right - 110) { t.setAttribute("x", xx - 6); t.setAttribute("text-anchor", "end"); }
    });

    // ---------- hover ----------
    const hover = el("g", { class: "hover", display: "none" }, svg);
    const col = el("rect", { y: M.top, height: ph, width: slot, class: "hover-col", visibility: bars ? "visible" : "hidden" }, hover);
    const cross = el("line", { y1: M.top, y2: M.top + ph, class: "crosshair" }, hover);
    const dots = series.map((sr) => el("circle", { r: 4.5, class: "hover-dot", style: `fill:${sr.color}` }, hover));
    const tDots = targets.map((t) => el("circle", { r: 3.5, class: "hover-tdot" + (t.main ? " main" : "") }, hover));
    const hit = el("rect", { x: M.left, y: 0, width: pw, height: H, fill: "transparent", class: "hit" }, svg);
    let current = null;
    // resting year for the readout: retirement if it's on the chart, else the last year
    const retireMk = markers.find((mk) => mk.kind === "retire" && mk.age >= a0 && mk.age <= a1);
    const restI = retireMk ? Math.max(0, Math.min(rows.length - 1, Math.round(retireMk.age - a0))) : rows.length - 1;

    function bandAt(i, py) {
      // which band is under the pointer (by value), or -1 for none / -2 for debt
      const v = yMin + ((M.top + ph - py) / ph) * (yMax - yMin);
      if (v < 0) return debts && debts[i] > 0 && -v <= debts[i] ? -2 : -1;
      for (let k = 0; k < series.length; k++) if (v >= cum[i][k] && v <= cum[i][k + 1] && cum[i][k + 1] > cum[i][k]) return k;
      return -1;
    }

    function show(i, py, fromKey, idle) {
      current = idle ? null : i;
      const r = rows[i];
      const xx = x(r.age);
      const k = py === null ? -1 : bandAt(i, py);
      hover.setAttribute("display", idle ? "none" : "inline");
      col.setAttribute("x", xx - slot / 2);
      cross.setAttribute("x1", xx); cross.setAttribute("x2", xx);
      cross.setAttribute("visibility", bars ? "hidden" : "visible");
      dots.forEach((d, j) => {
        const vis = !bars && vals[i][j] > 0;
        d.setAttribute("visibility", vis ? "visible" : "hidden");
        d.setAttribute("cx", xx); d.setAttribute("cy", y(cum[i][j + 1]));
        d.setAttribute("r", j === k ? 6 : 4.5);
      });
      tDots.forEach((d, j) => { d.setAttribute("cx", xx); d.setAttribute("cy", y(tVals[j][i])); });
      bandEls.forEach((b, j) => b.classList.toggle("dim", k >= 0 && j !== k));
      svg.classList.toggle("hovering", k >= 0);

      const total = cum[i][series.length];
      const prev = i > 0 ? cum[i - 1][series.length] : null;
      const status = r.shortfall > 0 ? ["short", "Running short"] : r.retired ? ["ret", "Retired"] : ["work", "Working"];
      const parts = [];
      if (idle) parts.push(`<div class="t-hint">${retireMk ? "At retirement" : "At the end"} · point at the chart for any year</div>`);
      parts.push(`<div class="t-top"><div><div class="t-age">${partner && partner.name1 !== "You" ? esc(partner.name1) + " " : "Age "}${Math.round(r.age)}${partner ? ` <span class="t-age2">· ${esc(partner.name)} ${Math.round(r.age + partner.gap)}</span>` : ""}</div>` +
        `${yearOf ? `<div class="t-year">${yearOf(r.age)}${i === 0 ? " · now" : ""}</div>` : ""}</div>` +
        `<span class="t-chip ${status[0]}">${status[1]}</span></div>`);
      parts.push(`<div class="t-rows">`);
      for (let j = series.length - 1; j >= 0; j--) {
        const v = vals[i][j];
        if (v <= 0 && j !== k) continue;
        const share = total > 0 ? Math.round((v / total) * 100) : 0;
        parts.push(`<div class="t-row${j === k ? " on" : ""}"><span class="key" style="background:${series[j].color}"></span>` +
          `<span class="nm">${esc(series[j].name)}</span><span class="pc">${share}%</span><span class="n">${fmt(v)}</span></div>`);
      }
      if (debts && debts[i] > 0) {
        parts.push(`<div class="t-row${k === -2 ? " on" : ""}"><span class="key hatch"></span><span class="nm">${esc(debt.name)}</span><span class="pc"></span><span class="n">−${fmt(debts[i])}</span></div>`);
      }
      parts.push(`</div>`);
      const diff = prev === null ? null : total - prev;
      parts.push(`<div class="t-total"><span>${esc(totalLabel)}</span><span class="n">${fmt(total)}</span></div>`);
      if (diff !== null) parts.push(`<div class="t-delta ${diff >= 0 ? "up" : "down"}">${diff >= 0 ? "+" : "−"}${fmt(Math.abs(diff))} on the year before</div>`);

      // progress towards the main FIRE target, and which other targets are met.
      // FIRE counts investments only: a home you live in isn't spent.
      const inv = invested ? invested[i] * scale(r) : total;
      const mainJ = targets.findIndex((t) => t.main);
      if (mainJ >= 0) {
        const tv = tVals[mainJ][i];
        const pct = tv > 0 ? Math.min(999, Math.round((inv / tv) * 100)) : 100;
        parts.push(`<div class="t-goal"><div class="t-goal-h"><span>${esc(targets[mainJ].label)}</span><b>${pct >= 100 ? "Reached" : pct + "%"}</b></div>` +
          `<div class="t-bar"><i style="width:${Math.min(100, pct)}%"></i></div>` +
          `<div class="t-goal-s">${fmt(inv)} invested of ${fmt(tv)}${invested && Math.abs(inv - total) > 1 ? " · home not counted" : ""}</div></div>`);
      }
      const others = targets.map((t, j) => [t, j]).filter(([t]) => !t.main);
      if (others.length) {
        parts.push(`<div class="t-others">${others.map(([t, j]) => {
          const ok = inv >= tVals[j][i] - 1e-6;
          return `<span class="${ok ? "ok" : ""}">${ok && root.WealthIcons ? root.WealthIcons.ico("check") : ""}${esc(t.label)} ${fmtShort(tVals[j][i])}</span>`;
        }).join("")}</div>`);
      }
      if (tooltipExtra) parts.push(tooltipExtra(i, scale(r)));
      if (r.withdrawals > 0) parts.push(`<div class="t-note">Withdrew ${fmt(r.withdrawals * scale(r))} in the year before</div>`);
      if (r.shortfall > 0) parts.push(`<div class="t-note bad">Short by ${fmt(r.shortfall * scale(r))} in the year before</div>`);
      tooltip.innerHTML = parts.join("");
      tooltip.hidden = false;
      tooltip.classList.toggle("live", !idle);
      if (fromKey) svg.setAttribute("aria-label", `Age ${Math.round(r.age)}: ${totalLabel} ${fmt(total)}`);
    }
    const hide = () => show(restI, null, false, true);
    const indexAt = (ev) => {
      const rect = svg.getBoundingClientRect();
      const px = ev.clientX - rect.left - M.left;
      const i = bars ? Math.floor(px / slot) : Math.round((px / pw) * (a1 - a0));
      return [Math.max(0, Math.min(rows.length - 1, i)), ev.clientY - rect.top];
    };
    hit.addEventListener("pointermove", (ev) => { const [i, py] = indexAt(ev); show(i, py); });
    hit.addEventListener("pointerdown", (ev) => { const [i, py] = indexAt(ev); show(i, py); });
    hit.addEventListener("pointerleave", hide);

    // keyboard: focus the chart, then ← → (Shift for 5 years), Home / End, Esc
    svg.setAttribute("tabindex", "0");
    svg.onkeydown = (ev) => {
      const n = rows.length - 1;
      let i = current === null ? 0 : current;
      if (ev.key === "ArrowRight") i += ev.shiftKey ? 5 : 1;
      else if (ev.key === "ArrowLeft") i -= ev.shiftKey ? 5 : 1;
      else if (ev.key === "Home") i = 0;
      else if (ev.key === "End") i = n;
      else if (ev.key === "Escape") {
        if (current === null) return; // nothing to clear: let Esc through (e.g. to leave full screen)
        ev.stopPropagation();
        return hide();
      }
      else return;
      ev.preventDefault();
      show(Math.max(0, Math.min(n, i)), null, true);
    };
    svg.onblur = hide;
    hide();
  }

  root.WealthChart = { render, esc };
})(window);
