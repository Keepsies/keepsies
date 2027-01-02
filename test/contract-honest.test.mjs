// Honest keepers and owners under a contract: the same bill on both sides, and nobody let go for bad luck.
import assert from "node:assert/strict";
import { test } from "node:test";
import { good, scene } from "./scene.mjs";

test("both sides have the same bill all the way, and it is for what is there", async (t) => {
  const { bills } = await scene(t, good(4), { days: 12 }); for (const [n, [mine, its, bytes, room]] of Object.entries(bills)) { assert.ok(Math.abs(mine - its) < 0.01, `${n}: ${mine} ${its}`); assert.equal(room, bytes); }
});
test("an honest one that is full, was away, or saw a payment late stays; so when its owner's machine was off", async (t) => {
  const two = (h, n) => n && h >= 25 && h < 27 && 402, late = (h, n) => n && h < 10 && 402, away = (h) => h >= 24 && h < 24 * 3 && "gone", flaky = (h) => h % 24 === 1 && "gone";
  const all = await Promise.all([scene(t, { ...good(3), late, away, flaky }), scene(t, { ...good(3), two }, { off: (h) => h >= 27 && h < 107 }), scene(t, { ...good(3), two }, { ends: true })]); for (const { why } of all) assert.deepEqual(why, {});
});
