import { test } from "node:test";
import assert from "node:assert/strict";
import { news } from "../src/alerts.mjs";
const H = 3600_000, bad = { key: "b damage", text: "damaged" }, off = { key: "b unreachable", text: "off", patient: true };
/** Runs through [hour, issues] and lists what is said at each. */
const story = (steps) => { let known = {}; return steps.map(([h, issues]) => { const n = news(known, issues, 1e12 + h * H); known = n.known; return [...n.tell, ...n.fixed.map((x) => `fixed ${x}`)].join(); }); };
test("damage is told at once, once, then weekly, then solved", () => {
  assert.deepEqual(story([[0, [bad]], [1, [bad]], [167, [bad]], [168, [bad]], [169, []], [170, []]]), ["damaged", "", "", "damaged", "fixed damaged", ""]);
});
test("a keeper that is off for a night is not worth a message", () => {
  assert.deepEqual(story([[0, [off]], [10, [off]], [11, []], [20, [off]], [43, [off]], [44, [off]]]), ["", "", "", "", "", "off"]);
});
test("trouble that turns into worse is not told as solved", () => {
  const { known } = news({}, [{ key: "a", text: "not known yet" }], 1e12); assert.deepEqual(news(known, [{ key: "b", instead: "a", text: "lost" }], 1e12 + 1), { known: { b: { since: 1e12 + 1, told: 1e12 + 1, text: "lost" } }, tell: ["lost"], fixed: [] });
  assert.deepEqual(news(known, [], 1e12 + 1).fixed, ["not known yet"]);
});
