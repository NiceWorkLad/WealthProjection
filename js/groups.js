/*
 * Ordering, grouping and colour helpers — pure functions, no DOM.
 *
 * The visible order IS the drawdown order: groups top to bottom, accounts
 * within each group top to bottom, then any accounts not in a group.
 * Every mutation returns the accounts array re-sorted into that order, so the
 * engine always sees exactly what the Overview shows.
 *
 * Works as a classic <script> (window.WealthGroups) and in Node.
 */
(function (root) {
  "use strict";

  const SLOTS = 8;

  /** Accounts sorted into display order (stable within each group). */
  function ordered(accounts, groups) {
    const ids = new Set(groups.map((g) => g.id));
    const out = [];
    for (const g of groups) for (const a of accounts) if (a.groupId === g.id) out.push(a);
    for (const a of accounts) if (a.groupId == null || !ids.has(a.groupId)) out.push(a);
    return out;
  }

  /** Display sections: [{ group|null, accounts }] — the ungrouped section last. */
  function sections(accounts, groups) {
    const ids = new Set(groups.map((g) => g.id));
    const list = groups.map((g) => ({ group: g, accounts: accounts.filter((a) => a.groupId === g.id) }));
    const loose = accounts.filter((a) => a.groupId == null || !ids.has(a.groupId));
    list.push({ group: null, accounts: loose });
    return list;
  }

  /**
   * Move an account into a group (null = no group), placed before `beforeId`
   * (or at the end of that group when beforeId is null).
   */
  function moveAccount(accounts, groups, id, groupId, beforeId) {
    const acc = accounts.find((a) => a.id === id);
    if (!acc || id === beforeId) return ordered(accounts, groups);
    const rest = accounts.filter((a) => a.id !== id);
    acc.groupId = groupId == null ? null : groupId;
    let at = beforeId == null ? -1 : rest.findIndex((a) => a.id === beforeId);
    if (at === -1) {
      // end of the target group: after its last member, or at the very end
      const sorted = ordered(rest, groups);
      const members = sorted.filter((a) => (a.groupId ?? null) === acc.groupId);
      at = members.length ? rest.indexOf(members[members.length - 1]) + 1 : rest.length;
    }
    rest.splice(at, 0, acc);
    return ordered(rest, groups);
  }

  /** Move an account one step up or down within the flattened order, crossing into neighbouring groups. */
  function nudgeAccount(accounts, groups, id, dir) {
    const list = ordered(accounts, groups);
    const i = list.findIndex((a) => a.id === id);
    const j = i + dir;
    if (i < 0) return list;
    const acc = list[i];
    if (j < 0 || j >= list.length) return list; // already at the top / bottom
    const other = list[j];
    if ((other.groupId ?? null) !== (acc.groupId ?? null)) {
      // crossing a group boundary: join the neighbour's group at that edge
      acc.groupId = other.groupId ?? null;
      return ordered(list, groups);
    }
    [list[i], list[j]] = [list[j], list[i]];
    return ordered(list, groups);
  }

  function moveGroup(groups, id, dir) {
    const i = groups.findIndex((g) => g.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= groups.length) return groups.slice();
    const out = groups.slice();
    [out[i], out[j]] = [out[j], out[i]];
    return out;
  }

  /** Delete a group; its accounts stay, ungrouped, in place at the end. */
  function removeGroup(accounts, groups, id) {
    for (const a of accounts) if (a.groupId === id) a.groupId = null;
    const g = groups.filter((x) => x.id !== id);
    return { accounts: ordered(accounts, g), groups: g };
  }

  /**
   * Give `item` colour slot `slot`. If another item already has it, they swap,
   * so colours stay unique and nobody else changes.
   */
  function setSlot(items, item, slot) {
    const holder = items.find((x) => x !== item && x.slot === slot);
    if (holder) holder.slot = item.slot;
    item.slot = slot;
  }

  /** Fill in missing / duplicate slots with the first free ones. */
  function assignSlots(items) {
    const seen = new Set();
    for (const x of items) {
      if (!Number.isInteger(x.slot) || x.slot < 1 || x.slot > SLOTS || seen.has(x.slot)) x.slot = null;
      else seen.add(x.slot);
    }
    for (const x of items) {
      if (x.slot) continue;
      for (let k = 1; k <= SLOTS; k++) if (!seen.has(k)) { x.slot = k; seen.add(k); break; }
    }
  }

  // ---------------------------------------------------------------------------
  // "Mix colours": a new arrangement of the fixed palette, chosen with some colour theory.
  //  1. Neighbours contrast: bands stacked next to each other get colours far apart.
  //  2. A well-spread set: with fewer items than colours, pick ones spaced around the wheel.
  //  3. Colour-blind safe: distance is measured in OKLab (where distance matches how different
  //     colours look), for normal vision and simulated protanopia, deuteranopia and tritanopia;
  //     each pair counts by its worst case.
  //  4. Some chance: any arrangement close to the best can come up, never the current one.
  // ---------------------------------------------------------------------------
  // Light-theme series colours: keep in step with --series-1…8 in css/styles.css (scoring only).
  const PALETTE = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
  // Machado, Oliveira & Fernandes (2009), full severity, on linear RGB
  const CVD = [
    [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]], // protanopia
    [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]], // deuteranopia
    [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.303900]], // tritanopia
  ];
  const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const hexToLinear = (h) => [1, 3, 5].map((i) => toLinear(parseInt(h.slice(i, i + 2), 16) / 255));
  const mul = (m, v) => m.map((r) => Math.min(1, Math.max(0, r[0] * v[0] + r[1] * v[1] + r[2] * v[2])));
  function oklab([r, g, b]) {
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  }
  let DIST = null; // DIST[a][b]: worst-case perceptual distance between slots a and b (1-based)
  function distances() {
    if (DIST) return DIST;
    const views = PALETTE.map((h) => { const lin = hexToLinear(h); return [oklab(lin), ...CVD.map((m) => oklab(mul(m, lin)))]; });
    DIST = [[]];
    for (let a = 0; a < SLOTS; a++) {
      DIST[a + 1] = [0];
      for (let b = 0; b < SLOTS; b++) {
        let worst = Infinity;
        for (let v = 0; v < views[a].length; v++) {
          const [p, q] = [views[a][v], views[b][v]];
          worst = Math.min(worst, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
        }
        DIST[a + 1][b + 1] = a === b ? 0 : worst;
      }
    }
    return DIST;
  }
  /** How good an arrangement is: mostly the closest pair of neighbours, partly the closest pair overall. */
  function mixScore(slots) {
    const D = distances();
    if (slots.length < 2) return 1;
    let adj = Infinity, all = Infinity;
    for (let i = 0; i < slots.length; i++) {
      for (let j = i + 1; j < slots.length; j++) {
        const d = D[slots[i]][slots[j]];
        all = Math.min(all, d);
        if (j === i + 1) adj = Math.min(adj, d);
      }
    }
    return 0.65 * adj + 0.35 * all;
  }
  /**
   * New colour slots for `items` (in the order they're stacked), as an array of slot numbers.
   * Tries every arrangement (at most 8!/(8-n)! = 40,320), keeps those within 8% of the best and
   * picks one at random that isn't the current one. `rand` is for tests.
   */
  function mixSlots(items, rand = Math.random) {
    const n = Math.min(items.length, SLOTS);
    const current = items.slice(0, n).map((x) => x.slot).join(",");
    if (n === 0) return [];
    const scored = [];
    const pick = [];
    const used = new Array(SLOTS + 1).fill(false);
    (function walk() {
      if (pick.length === n) { scored.push([mixScore(pick), pick.slice()]); return; }
      for (let k = 1; k <= SLOTS; k++) {
        if (used[k]) continue;
        used[k] = true; pick.push(k);
        walk();
        pick.pop(); used[k] = false;
      }
    })();
    const best = Math.max(...scored.map((x) => x[0]));
    let pool = scored.filter(([sc, sl]) => sc >= best * 0.92 - 1e-9 && sl.join(",") !== current);
    if (!pool.length) pool = scored.filter(([, sl]) => sl.join(",") !== current);
    if (!pool.length) return items.slice(0, n).map((x) => x.slot);
    return pool[Math.floor(rand() * pool.length) % pool.length][1];
  }
  /** Apply mixSlots to the items in place. */
  function mixColours(items, rand) {
    mixSlots(items, rand).forEach((slot, i) => { items[i].slot = slot; });
  }

  const api = { SLOTS, ordered, sections, moveAccount, nudgeAccount, moveGroup, removeGroup, setSlot, assignSlots, mixSlots, mixColours, mixScore, PALETTE };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.WealthGroups = api;
})(typeof window !== "undefined" ? window : globalThis);
