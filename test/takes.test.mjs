// A keeper that is paid takes what fits in the room it sold, or it is let go. Real keepers over http, each behind a front that can behave badly.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import http from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { newKey } from "../src/backup.mjs";
import { Network } from "../src/network.mjs";
import { proxy } from "../src/proxy.mjs";
import { town } from "./town.mjs";

const DAY = 1440, FILE = /\/(data|index|snapshots|keys|locks|config)(\/[0-9a-f]+)?$/;
/** An owner that sends files each night to keepers that behave as `fronts` says: (hour, length) => a status to answer a file with, "gone", or nothing when it is honest. */
async function scene(t, fronts, { bytes = 2e7, days = 9, coin = 1e7, size = 2e5, off = () => false, ends: brief = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "takes-")), net_ = town(root), ends = []; t.after(async () => { for (const f of ends) f(); await net_.stop(); rmSync(root, { recursive: true, force: true }); });
  const ids = {}, paid = {}; let hour = 0;
  for (const [name, act] of Object.entries(fronts)) {
    const { k, id } = await net_.keeper(name, 5e8, 1000), e = net_.books.list.get(id), port = new URL(e.at).port; ids[id] = name; paid[name] = [];
    const front = http.createServer((q, r) => { const file = q.method === "POST" && FILE.test(q.url), how = act(hour, file ? Number(q.headers["content-length"]) : null, q.url); if (how === "gone") return r.destroy(); if (how && (file || q.url.endsWith("/sign"))) { q.resume(); return q.on("end", () => r.writeHead(how).end()); } proxy(q, r, port, q.url); }).listen(0, "127.0.0.1");
    await once(front, "listening"); ends.push(() => { front.closeAllConnections(); front.close(); }); e.at = `http://127.0.0.1:${front.address().port}`; e.k = undefined; fronts[name].k = k;
  }
  const ledger = await net_.open({ key: "owner" }); net_.give(ledger.address, coin); const { pay } = ledger;
  const state = { value: { members: {}, disputes: {}, dropped: {} }, change(f) { f(this.value); } }, recoveryKey = newKey(), make = () => new Network({ ledger, recoveryKey, state, bytes, wanted: Object.keys(fronts).length, away: 3 * DAY }); let net = make();
  const of = {}; ledger.pay = async (list, ...x) => { await pay(list, ...x); for (const p of list) { for (const [id, m] of Object.entries(net.members)) of[m.deal.address] = id; paid[ids[of[p.to]]]?.push(hour); } };
  const put = async (n) => { const body = randomBytes(n); await net.spread.put("data", createHash("sha256").update(body).digest("hex"), body).catch(() => {}); };
  for (; hour < days * 24; hour++) { net_.books.height += 60; for (const f of Object.values(fronts)) await f.k.tick(); if (off(hour)) continue; await net.round().catch((e) => { if (e.kind !== "coin") throw e; }); await net.show(); if (hour % 24 === 1) for (let i = 0; i < 4; i++) { await put(size); await put(2000); } if (brief && hour % 24 === 1) { net = make(); await net.connect(); } }
  return { paid, why: Object.fromEntries(Object.entries(net.state.value.dropped).map(([id, w]) => [ids[id], w])), owes: Object.fromEntries(Object.entries(net.members).map(([id, m]) => [ids[id], !!m.owes])) };
}
const honest = () => undefined;
test("one that is paid and refuses what fits is paid once and let go, in whatever way it refuses", async (t) => {
  const fronts = { a: honest, b: honest, c: honest, d: honest, full: (h, n) => n && 507, broken: (h, n) => n && 500, poor: (h, n) => n && 402, hides: (h, n) => n && 200, picky: (h, n) => n > 5000 && 507 }, cheats = ["full", "broken", "poor", "hides", "picky"];
  const { paid, why, owes } = await scene(t, Object.fromEntries(Object.entries(fronts).map(([k, f]) => [k, (...x) => f(...x)])));
  for (const c of cheats) { assert.equal(why[c], "does not do what it is paid for", `${c}: ${why[c]}`); assert.ok(paid[c].length <= 2, `${c} was paid ${paid[c]}`); }
  assert.deepEqual(Object.keys(owes).sort(), ["a", "b", "c", "d"]); assert.ok(Object.values(owes).every((x) => !x)); for (const c of "abcd") assert.ok(paid[c].length >= 2, `${c} was paid ${paid[c]}`);
});
test("an honest one that is full, was away, or saw a payment late stays", async (t) => {
  const late = (h, n) => n && h < 10 && 402, away = (h) => h >= 24 && h < 24 * 3 && "gone", flaky = (h) => h % 24 === 1 && "gone";
  const { why, owes } = await scene(t, { a: (...x) => honest(...x), b: (...x) => honest(...x), c: (...x) => honest(...x), late, away, flaky }); assert.deepEqual(why, {}); assert.ok(Object.values(owes).every((x) => !x), JSON.stringify(owes));
  const over = await scene(t, { a: (...x) => honest(...x), b: (...x) => honest(...x), c: (...x) => honest(...x), d: (...x) => honest(...x) }, { bytes: 1e6, size: 8e5 }); assert.deepEqual(over.why, {}, "more was sent than all had room for");
});
test("one that lists all it is given and will not sign for it is paid once and let go", async (t) => {
  const { paid, why } = await scene(t, { a: (...x) => honest(...x), b: (...x) => honest(...x), c: (...x) => honest(...x), liar: (h, n, url) => url.endsWith("/sign") && 402 }); assert.deepEqual(why, { liar: "does not do what it is paid for" }); assert.equal(paid.liar.length, 1);
});
test("an owner's machine that was off, or whose program ends after each backup, neither costs an honest one its place nor saves a cheat", async (t) => {
  const two = (h, n) => n && h >= 25 && h < 27 && 402, people = () => ({ a: (...x) => honest(...x), b: (...x) => honest(...x), c: (...x) => honest(...x) });
  const away = await scene(t, { ...people(), two }, { off: (h) => h >= 27 && h < 107 }); assert.deepEqual(away.why, {}); assert.ok(Object.values(away.owes).every((x) => !x));
  const brief = await scene(t, { ...people(), full: (h, n) => n && 507 }, { ends: true }); assert.deepEqual(brief.why, { full: "does not do what it is paid for" }); assert.equal(brief.paid.full.length, 1);
});
