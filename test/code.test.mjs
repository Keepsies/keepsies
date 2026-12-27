import assert from "node:assert/strict";
import { randomBytes, randomInt } from "node:crypto";
import { test } from "node:test";
import { decode, encode } from "../src/code.mjs";

const choose = (list, k) => (k === 0 ? [[]] : list.flatMap((x, i) => choose(list.slice(i + 1), k - 1).map((r) => [x, ...r])));
test("every choice of 4 parts of 8 makes the piece whole", () => {
  for (const length of [1, 3, 4, 1001]) { const body = randomBytes(length), parts = encode(body, 4, 8); for (const some of choose([0, 1, 2, 3, 4, 5, 6, 7], 4)) assert.deepEqual(decode(new Map(some.map((i) => [i, parts[i]])), 4, length), body); }
});
test("so does any choice of 10 of 20 and 10 of 30, tried at random; one part fewer does not", () => {
  const body = randomBytes(5003);
  for (const n of [20, 30]) { const parts = encode(body, 10, n); for (let t = 0; t < 300; t++) { const left = [...parts.keys()]; while (left.length > 10) left.splice(randomInt(left.length), 1); assert.deepEqual(decode(new Map(left.map((i) => [i, parts[i]])), 10, body.length), body); if (!t) assert.throws(() => decode(new Map(left.slice(1).map((i) => [i, parts[i]])), 10, body.length)); } }
});
