import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createHash, randomBytes } from "node:crypto";
import { newKey } from "../src/backup.mjs";
import { SETTINGS, STATE } from "../src/defaults.mjs";
import { Store } from "../src/files.mjs";
import { coinKey } from "../src/identity.mjs";
import { Network, draw, usualPrice } from "../src/network.mjs";
import { Storage } from "../src/storage.mjs";
import { town } from "./town.mjs";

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
test("a backup waits until so many keepers have seen its payment that it can go on, though some look only now and then", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "slow-")), net = town(root), key = newKey();
  for (const name of ["a", "b", "c", "d"]) await net.keeper(name);
  const slow = net.keepers.slice(2).map(({ k }) => { const tick = k.tick; k.tick = async () => {}; return () => { k.tick = tick; }; });
  net.give((await net.open({ key: coinKey(key) })).address, 1000);
  const storage = new Storage({ data: join(root, "box"), settings: new Store(join(root, "settings.json"), { ...SETTINGS, recoveryKey: key, keyConfirmed: true }), state: new Store(join(root, "state.json"), STATE), door: { way: async (at) => at, only() {} }, open: net.open });
  t.after(async () => { await storage.stop(); await net.stop(); rmSync(root, { recursive: true, force: true }); });
  setTimeout(() => slow.forEach((wake) => wake()), 2000);
  await storage.ready(1e6, () => {}, { wait: 20_000, every: 50 });
  assert.equal((await fetch(`${storage.url}config`, { method: "HEAD" })).status, 404); // nothing there yet, and it can tell
});
test("two owners who keep backups for each other pay coin only for the difference; when one lets go, the other pays in full", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "swap-")), town_ = town(root), DAY = 24 * 3600_000, clock = { now: Date.now() }, now = () => clock.now; t.after(async () => { await town_.stop(); rmSync(root, { recursive: true, force: true }); });
  const box = async (name) => { const { k, id } = await town_.keeper(name, 1e9, 1000), purse = await town_.open({ key: `${name} purse` }); k.now = now; town_.give(purse.address, 1000); return { k, id, purse, net: new Network({ ledger: purse, recoveryKey: newKey(), state: { value: { members: {}, disputes: {}, dropped: {} }, change(f) { f(this.value); } }, bytes: 4e6, wanted: 1, not: [id], swap: k.swap, now }) }; };
  const a = await box("a"), b = await box("b"), all = [a, b], look = async () => { for (const x of all) await x.k.tick(); for (const x of all) await x.net.round(); for (const x of all) await x.k.tick(); }, week = async () => { await look(); await look(); const was = all.map((x) => Object.values(x.net.members)[0]?.cost); for (let i = 0; i < 7; i++) { clock.now += DAY; await look(); } return all.map((x, i) => Object.values(x.net.members)[0]?.cost - was[i]); };
  const keep = async (x, n) => { const body = randomBytes(n); for (let i = 0; ; i++) try { await x.net.spread.create(); await x.net.spread.put("data", createHash("sha256").update(body).digest("hex"), body); return; } catch (e) { if (i > 60) throw e; await new Promise((r) => setTimeout(r, 50)); } };
  await look(); for (const x of all) assert.equal(Object.values(x.k.accounts)[0].keeper, all.find((y) => y !== x).id); for (const x of all) await x.net.pay(4e6); for (const x of all) await x.k.tick(); await keep(a, 1e6); await keep(b, 1e6);
  let [ca, cb] = await week(); assert.ok(Math.abs(ca) < 0.01 && Math.abs(cb) < 0.01, `${ca} ${cb}`); await keep(a, 2e6); [ca, cb] = await week(); assert.ok(Math.abs(ca - 2) < 0.02 && Math.abs(cb) < 0.01, `${ca} ${cb}`);
  assert.ok(Math.abs(Object.values(b.k.accounts)[0].spent - a.net.members[b.id].cost) < 0.05, "both count the same");
  b.net.drop(a.id, "a test"); b.net.wanted = 0; [ca] = await week(); assert.ok(Math.abs(ca - 3) < 0.02, `${ca}`);
});
