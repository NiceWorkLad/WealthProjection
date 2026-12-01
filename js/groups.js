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

  const api = { SLOTS, ordered, sections, moveAccount, nudgeAccount, moveGroup, removeGroup, setSlot, assignSlots };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.WealthGroups = api;
})(typeof window !== "undefined" ? window : globalThis);
