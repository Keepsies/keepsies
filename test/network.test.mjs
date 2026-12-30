import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { newKey } from "../src/backup.mjs";
import { SETTINGS, STATE } from "../src/defaults.mjs";
import { Store } from "../src/files.mjs";
import { coinKey } from "../src/identity.mjs";
import { draw, usualPrice } from "../src/network.mjs";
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
