const test = require("node:test");
const assert = require("node:assert/strict");
const G = require("../js/groups.js");

const setup = () => {
  const groups = [{ id: "g1", name: "Investing" }, { id: "g2", name: "House" }];
  const accounts = [
    { id: 1, name: "ISA", groupId: "g1" },
    { id: 2, name: "LISA", groupId: "g2" },
    { id: 3, name: "Pension", groupId: "g1" },
    { id: 4, name: "Cash", groupId: null },
  ];
  return { groups, accounts };
};
const names = (list) => list.map((a) => a.name);

test("order is groups top to bottom, then ungrouped", () => {
  const { groups, accounts } = setup();
  assert.deepEqual(names(G.ordered(accounts, groups)), ["ISA", "Pension", "LISA", "Cash"]);
  const secs = G.sections(accounts, groups);
  assert.deepEqual(secs.map((s) => s.group && s.group.name), ["Investing", "House", null]);
});

test("accounts pointing at a missing group count as ungrouped", () => {
  const { groups, accounts } = setup();
  accounts[1].groupId = "gone";
  assert.deepEqual(names(G.ordered(accounts, groups)), ["ISA", "Pension", "LISA", "Cash"]);
  assert.equal(G.sections(accounts, groups)[2].accounts.length, 2);
});

test("moving a group moves its accounts in the drawdown order", () => {
  const { groups, accounts } = setup();
  const g = G.moveGroup(groups, "g2", -1);
  assert.deepEqual(names(G.ordered(accounts, g)), ["LISA", "ISA", "Pension", "Cash"]);
});

test("drag an account into another group, before a given account", () => {
  const { groups, accounts } = setup();
  const out = G.moveAccount(accounts, groups, 4, "g1", 3);
  assert.deepEqual(names(out), ["ISA", "Cash", "Pension", "LISA"]);
  assert.equal(out[1].groupId, "g1");
});

test("drop at the end of a group, or out of all groups", () => {
  const { groups, accounts } = setup();
  let out = G.moveAccount(accounts, groups, 1, "g2", null);
  assert.deepEqual(names(out), ["Pension", "LISA", "ISA", "Cash"]);
  out = G.moveAccount(out, groups, 2, null, null);
  assert.deepEqual(names(out), ["Pension", "ISA", "Cash", "LISA"]);
});

test("drop into an empty group", () => {
  const { groups, accounts } = setup();
  groups.push({ id: "g3", name: "Empty" });
  const out = G.moveAccount(accounts, groups, 1, "g3", null);
  assert.deepEqual(names(out), ["Pension", "LISA", "ISA", "Cash"]);
  assert.equal(out[2].groupId, "g3");
});

test("nudging within a group swaps; across a boundary changes group", () => {
  const { groups, accounts } = setup();
  let out = G.nudgeAccount(accounts, groups, 3, -1);
  assert.deepEqual(names(out), ["Pension", "ISA", "LISA", "Cash"]);
  out = G.nudgeAccount(out, groups, 1, +1); // last of Investing → first of House
  assert.deepEqual(names(out), ["Pension", "ISA", "LISA", "Cash"]);
  assert.equal(out.find((a) => a.id === 1).groupId, "g2");
  out = G.nudgeAccount(out, groups, 4, +1); // already last
  assert.deepEqual(names(out), ["Pension", "ISA", "LISA", "Cash"]);
});

test("removing a group keeps its accounts, ungrouped", () => {
  const { groups, accounts } = setup();
  const r = G.removeGroup(accounts, groups, "g1");
  assert.equal(r.groups.length, 1);
  assert.deepEqual(names(r.accounts), ["LISA", "ISA", "Pension", "Cash"]);
});

test("picking a taken colour swaps it", () => {
  const items = [{ slot: 1 }, { slot: 2 }, { slot: 3 }];
  G.setSlot(items, items[0], 3);
  assert.deepEqual(items.map((x) => x.slot), [3, 2, 1]);
  G.setSlot(items, items[1], 7);
  assert.deepEqual(items.map((x) => x.slot), [3, 7, 1]);
});

test("missing and duplicate slots are filled with free ones", () => {
  const items = [{ slot: 2 }, { slot: 2 }, {}, { slot: 99 }];
  G.assignSlots(items);
  assert.deepEqual(items.map((x) => x.slot), [2, 1, 3, 4]);
});

// ---------- Mix colours ----------
const seeded = (seed) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

test("mixSlots gives unique palette slots, never the current arrangement", () => {
  for (const n of [1, 2, 3, 5, 8]) {
    const items = Array.from({ length: n }, (_, i) => ({ slot: i + 1 }));
    for (let k = 1; k < 20; k++) {
      const s = G.mixSlots(items, seeded(k));
      assert.equal(s.length, n);
      assert.equal(new Set(s).size, n);
      assert.ok(s.every((x) => x >= 1 && x <= G.SLOTS));
      assert.notEqual(s.join(","), items.map((x) => x.slot).join(","));
    }
  }
});

test("mixSlots keeps neighbours further apart than the default order", () => {
  for (const n of [3, 4, 6, 8]) {
    const items = Array.from({ length: n }, (_, i) => ({ slot: i + 1 }));
    const s = G.mixSlots(items, seeded(n));
    assert.ok(G.mixScore(s) > G.mixScore(items.map((x) => x.slot)), `n=${n}`);
  }
});

test("mixSlots varies between presses", () => {
  const items = [{ slot: 1 }, { slot: 2 }, { slot: 3 }];
  const seen = new Set();
  for (let k = 1; k < 40; k++) seen.add(G.mixSlots(items, seeded(k * 7919)).join(","));
  assert.ok(seen.size > 3, `only ${seen.size} different mixes`);
});

test("mixColours writes the slots in place, and copes with no items", () => {
  const items = [{ slot: 1 }, { slot: 2 }];
  G.mixColours(items, seeded(3));
  assert.notEqual(items.map((x) => x.slot).join(","), "1,2");
  assert.deepEqual(G.mixSlots([]), []);
});
