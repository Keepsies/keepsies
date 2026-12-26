import { test } from "node:test";
import assert from "node:assert/strict";
import { checkWindows, inWindow, mayWork } from "../src/power.mjs";
const at = (d, h, m = 0) => new Date(2026, 5, 7 + d, h, m); // 7 June 2026 is a Sunday
test("a window past midnight belongs to the day it began", () => {
  const w = checkWindows([{ days: [5], from: "20:00", to: "06:00" }]);
  assert.deepEqual([at(5, 19, 59), at(5, 20), at(6, 5, 59), at(6, 6), at(5, 3)].map((t) => inWindow(w, t)), [false, true, true, false, false]);
});
test("the switch rules for an hour, then the timetable", () => {
  const w = [{ days: [0], from: "10:00", to: "12:00" }], now = at(0, 11);
  assert.equal(mayWork({ windows: w, flip: { on: false, at: now - 60_000 } }, now).allowed, false);
  assert.equal(mayWork({ windows: w, flip: { on: false, at: now - 3600_000 } }, now).allowed, true);
  assert.equal(mayWork({ windows: w, flip: { on: true, at: at(0, 15) - 1 } }, at(0, 15)).allowed, true);
});
test("a timetable that makes no sense is refused", () => {
  for (const w of [[{ days: [], from: "10:00", to: "11:00" }], [{ days: [7], from: "10:00", to: "11:00" }], [{ days: [1], from: "25:00", to: "11:00" }], [{ days: [1], from: "10:00", to: "10:00" }], "x"]) assert.throws(() => checkWindows(w));
});
