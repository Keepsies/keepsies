// A keeper is paid for what it signed for and can show, and for nothing else.
import assert from "node:assert/strict";
import { test } from "node:test";
import { good, scene } from "./scene.mjs";

test("who takes nothing, or will not sign, is never paid again after the first payment, and honest ones are", async (t) => {
  const { paid, why } = await scene(t, { ...good(4), full: (h, n) => n && 507, hides: (h, n) => n && 200, mute: (h, n, url) => url.endsWith("/sign") && 402 }, { days: 20 }), first = paid.full;
  for (const c of ["full", "hides", "mute"]) assert.equal(paid[c], first, `${c}: ${paid[c]}`); for (const g of "abcd") assert.ok(paid[g] > 1.5 * first, `${g} ${paid[g]}, first ${first}`); assert.ok(!Object.keys(why).some((k) => "abcd".includes(k)), JSON.stringify(why));
});
test("who takes a little is paid for a little", async (t) => {
  const { paid, used } = await scene(t, { ...good(4), picky: (h, n) => n > 5000 && 507 }, { days: 20 }); assert.ok(used.picky < 0.1 * used.a); assert.ok(paid.a > 1.5 * paid.picky, `${paid.picky} ${paid.a}`);
});
