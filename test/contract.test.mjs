// A keeper is paid for what it signed for and can show, and for nothing else. Real keepers over http, each behind a front that can behave badly.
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
  const ids = {}, paid = {}, kept = {}; let hour = 0;
  for (const [name, act] of Object.entries(fronts)) {
    const { k, id } = await net_.keeper(name, 5e8, 1000), e = net_.books.list.get(id), port = new URL(e.at).port; ids[id] = name; paid[name] = 0; kept[name] = k;
    const front = http.createServer((q, r) => { const file = q.method === "POST" && FILE.test(q.url), how = act(hour, file ? Number(q.headers["content-length"]) : null, q.url); if (how === "gone") return r.destroy(); if (how && (file || q.url.endsWith("/sign"))) { q.resume(); return q.on("end", () => r.writeHead(how).end()); } proxy(q, r, port, q.url); }).listen(0, "127.0.0.1");
    await once(front, "listening"); ends.push(() => { front.closeAllConnections(); front.close(); }); e.at = `http://127.0.0.1:${front.address().port}`; e.k = undefined; fronts[name].k = k;
  }
  const ledger = await net_.open({ key: "owner" }); net_.give(ledger.address, coin); const { pay } = ledger;
  const state = { value: { members: {}, disputes: {}, dropped: {} }, change(f) { f(this.value); } }, recoveryKey = newKey(), make = () => new Network({ ledger, recoveryKey, state, bytes, wanted: Object.keys(fronts).length, away: 3 * DAY }); let net = make();
  const of = {}; ledger.pay = async (list, ...x) => { await pay(list, ...x); for (const p of list) { for (const [id, m] of Object.entries(net.members)) of[m.deal.address] = id; if (ids[of[p.to]]) paid[ids[of[p.to]]] += p.amount; } };
  const put = async (n) => { const body = randomBytes(n); await net.spread.put("data", createHash("sha256").update(body).digest("hex"), body).catch(() => {}); };
  for (; hour < days * 24; hour++) { net_.books.height += 60; for (const f of Object.values(fronts)) await f.k.tick(); if (off(hour)) continue; await net.round().catch((e) => { if (e.kind !== "coin") throw e; }); await net.show(); if (hour % 24 === 1) for (let i = 0; i < 4; i++) { await put(size); await put(2000); } if (brief && hour % 24 === 1) { net = make(); await net.connect(); } }
  const used = Object.fromEntries(Object.entries(kept).map(([n, k]) => [n, Object.values(k.accounts)[0]?.used ?? 0])), bills = Object.fromEntries(Object.entries(net.members).map(([id, m]) => [ids[id], [net.credit(id), kept[ids[id]].view(m.deal.id).credit, m.bytes, m.deal.room]]));
  return { paid, used, bills, why: Object.fromEntries(Object.entries(state.value.dropped).map(([id, w]) => [ids[id], w])) };
}
const honest = () => undefined, good = (n) => Object.fromEntries("abcdefgh".slice(0, n).split("").map((k) => [k, (...x) => honest(...x)]));
test("who takes nothing, or will not sign, is never paid again after the first payment, and honest ones are", async (t) => {
  const { paid, why } = await scene(t, { ...good(4), full: (h, n) => n && 507, hides: (h, n) => n && 200, mute: (h, n, url) => url.endsWith("/sign") && 402 }, { days: 30 }), first = paid.full;
  for (const c of ["full", "hides", "mute"]) assert.equal(paid[c], first, `${c}: ${paid[c]}`); for (const g of "abcd") assert.ok(paid[g] > 1.5 * first, `${g} ${paid[g]}, first ${first}`); assert.ok(!Object.keys(why).some((k) => "abcd".includes(k)), JSON.stringify(why));
});
test("who takes a little is paid for a little", async (t) => {
  const { paid, used } = await scene(t, { ...good(4), picky: (h, n) => n > 5000 && 507 }, { days: 30 }); assert.ok(used.picky < 0.1 * used.a); assert.ok(paid.a > 1.5 * paid.picky, `${paid.picky} ${paid.a}`);
});
test("both sides have the same bill all the way, and it is for what is there", async (t) => {
  const { bills } = await scene(t, good(4), { days: 12 }); for (const [n, [mine, its, bytes, room]] of Object.entries(bills)) { assert.ok(Math.abs(mine - its) < 0.01, `${n}: ${mine} ${its}`); assert.equal(room, bytes); }
});
test("an honest one that is full, was away, or saw a payment late stays; so when its owner's machine was off", async (t) => {
  const two = (h, n) => n && h >= 25 && h < 27 && 402, late = (h, n) => n && h < 10 && 402, away = (h) => h >= 24 && h < 24 * 3 && "gone", flaky = (h) => h % 24 === 1 && "gone";
  const all = await Promise.all([scene(t, { ...good(3), late, away, flaky }), scene(t, { ...good(3), two }, { off: (h) => h >= 27 && h < 107 }), scene(t, { ...good(3), two }, { ends: true })]); for (const { why } of all) assert.deepEqual(why, {});
});
