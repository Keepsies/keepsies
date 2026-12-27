import assert from "node:assert/strict";
import { test } from "node:test";
import { draw, usualPrice } from "../src/network.mjs";

test("coin burned is the chance to be hired: a name split in ten gains nothing, and one that burned nothing is never drawn", () => {
  const honest = Array.from({ length: 80 }, (_, i) => ({ id: `h${i}`, burned: 10 })), count = (list) => { let n = 0; for (let t = 0; t < 10000; t++) n += draw(list)[0].id[0] === "x"; return n / 10000; };
  const one = count([...honest, { id: "x", burned: 200 }]), ten = count([...honest, ...Array.from({ length: 10 }, (_, i) => ({ id: `x${i}`, burned: 20 }))]);
  assert.ok(Math.abs(one - 0.2) < 0.03 && Math.abs(ten - 0.2) < 0.03, `${one} ${ten}`);
  assert.deepEqual(draw([{ id: "a", burned: 0 }]), []);
});
test("the usual price is not moved by names without coin behind them", () => {
  const list = [{ price: 5, burned: 10 }, { price: 6, burned: 10 }, { price: 7, burned: 10 }];
  assert.equal(usualPrice(list), 6); assert.equal(usualPrice([...list, ...Array(50).fill({ price: 900, burned: 0 })]), 6); assert.equal(usualPrice([]), 0);
});
