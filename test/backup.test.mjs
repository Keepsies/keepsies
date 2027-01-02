// Real restic and rest-server: a box backs up to a disk and to the network.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Store } from "../src/files.mjs";
import { Backup, newKey, cleanKey } from "../src/backup.mjs";
import { Network } from "../src/network.mjs";
import { coinKey } from "../src/identity.mjs";
import { town } from "./town.mjs";
import { SETTINGS, STATE } from "../src/defaults.mjs";

const root = realpathSync(mkdtempSync(join(tmpdir(), "box-")));
const net = town(root), open = [];
function owner(name, apps) {
  const dir = join(root, name), dirs = { apps, own: [], staging: join(dir, "staging"), cache: join(dir, "cache"), restore: join(dir, "restore"), drill: join(dir, "drill") };
  const settings = new Store(join(dir, "settings.json"), SETTINGS), state = new Store(join(dir, "state.json"), STATE);
  return { settings, state, dirs, backup: new Backup({ dirs, settings, state }) };
}
const disk = (id, name) => ({ id, kind: "disk", name, path: join(root, name, "backup") });
/** The network as this key's owner sees it, hired and paid. */
async function away(key, id) {
  const network = new Network({ ledger: await net.open({ key: coinKey(key) }), recoveryKey: key, state: { value: { members: {}, disputes: {}, dropped: {} }, change(f) { f(this.value); } }, bytes: 50e6 }); net.give(network.ledger.address, 1000);
  if (!await network.recover()) { await network.fill(); await network.pay(1e8); } for (let i = 0; i < 100 && await network.credited() < 5; i++) await new Promise((r) => setTimeout(r, 100));
  const server = network.spread.listener(); await new Promise((r) => server.listen(0, "127.0.0.1", r)); open.push(async () => { server.closeAllConnections(); server.close(); });
  return { id, kind: "network", name: "The network", url: `http://127.0.0.1:${server.address().port}/` };
}

let ann, far, near, live;
const apps = join(root, "ann-apps");
before(async () => {
  mkdirSync(join(apps, "photos/2026"), { recursive: true }); mkdirSync(join(apps, "passwords"), { recursive: true });
  for (let i = 0; i < 20; i++) writeFileSync(join(apps, `photos/2026/${i} [a]$HOME.jpg`), Buffer.alloc(200_000, `${i}-photo`));
  live = new DatabaseSync(join(apps, "passwords/db.sqlite3"));
  live.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE t(x); INSERT INTO t VALUES('in the log only')");
  await Promise.all(["1", "2", "3", "4", "5"].map((n) => net.keeper(n))); ann = owner("Ann", apps); mkdirSync(join(root, "disk")); near = disk("c", "disk");
  const key = newKey(); far = await away(key, "b"); ann.settings.change((s) => { s.recoveryKey = key; s.started = true; s.places = [far, near]; });
});
after(async () => { live.close(); await Promise.all(open.map((f) => f())); await net.stop(); rmSync(root, { recursive: true, force: true }); });

test("nothing is backed up before the key is written down", async () => {
  await assert.rejects(ann.backup.backUp(), /your key first/);
  ann.settings.change((s) => { s.keyConfirmed = true; });
  assert.equal(ann.backup.due().what, "backup");
});
test("a backup is safe once the network has it and it was checked; one on a disk at home does not count", async () => {
  assert.equal(ann.backup.safety().level, "none", "a place to keep it is not yet a backup"); const seen = [];
  await ann.backup.backUp({ sent: (x) => seen.push(x) });
  assert.ok(seen.length, "it says how far it is"); for (const [i, { done, total }] of seen.entries()) assert.ok(done <= total && done >= (seen[i - 1]?.done ?? 0) && total === seen[0].total, JSON.stringify(seen)); assert.ok(seen.at(-1).done > seen[0].total / 2, "and its second place counts on from the first");
  assert.equal(existsSync(join(ann.dirs.staging, "passwords")), false);
  assert.deepEqual(ann.backup.safety(), { level: "started", reasons: [] });
  await ann.backup.check(near); assert.equal(ann.backup.safety().level, "started"); await ann.backup.check(far);
  assert.equal(ann.backup.safety().level, "safe");
  assert.equal(await ann.backup.practise(far) > 0, true);
});
test("a lost box comes back from the network with the key alone", async () => {
  const key = ann.settings.value.recoveryKey;
  const fresh = owner("Ann2", join(root, "none"));
  fresh.settings.change((s) => { s.recoveryKey = cleanKey(key.toUpperCase().replaceAll(" ", ",  ")); s.keyConfirmed = true; });
  const again = await away(fresh.settings.value.recoveryKey, "b");
  const list = await fresh.backup.snapshots(again);
  assert.deepEqual(new Set(list.map((x) => x.app)), new Set(["photos", "passwords"]));
  const photos = await fresh.backup.restore(again, list.find((x) => x.app === "photos").id);
  assert.deepEqual(readdirSync(join(photos.path, "2026")).sort(), readdirSync(join(apps, "photos/2026")).sort());
  assert.deepEqual(readFileSync(join(photos.path, "2026/7 [a]$HOME.jpg")), readFileSync(join(apps, "photos/2026/7 [a]$HOME.jpg")));
  const passwords = await fresh.backup.restore(again, list.find((x) => x.app === "passwords").id);
  const db = new DatabaseSync(join(passwords.path, "db.sqlite3")); assert.equal(db.prepare("SELECT x FROM t").get().x, "in the log only"); db.close();
});
test("a fire drill gets everything back, opens the databases, and leaves nothing behind", async () => {
  const steps = [], r = await ann.backup.drill(far, { step: (x) => steps.push(x) });
  assert.deepEqual([r.apps.sort(), r.failed, r.gaps, r.databases], [["passwords", "photos"], [], [], 1]); assert.ok(r.bytes >= 4e6 && r.ms > 0); assert.equal(steps.length, 2);
  assert.equal(existsSync(ann.dirs.drill), false); assert.equal(ann.state.value.places.b.drill.at, r.at);
  mkdirSync(join(apps, "new")); writeFileSync(join(apps, "new/x"), "x");
  try { assert.deepEqual((await ann.backup.drill(far)).gaps, ["new is not in this backup."]); } finally { rmSync(join(apps, "new"), { recursive: true }); }
  const stop = new AbortController(); await assert.rejects(ann.backup.drill(far, { signal: stop.signal, step: () => stop.abort() }), { name: "AbortError" }); assert.equal(existsSync(ann.dirs.drill), false);
});
test("the keepers cannot read it, and another key cannot open it", async () => {
  for (const { dir } of net.keepers) for (const f of readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())) assert.equal(readFileSync(join(f.parentPath, f.name)).includes("-photo"), false);
  const other = owner("Eve", apps); other.settings.change((s) => { s.recoveryKey = newKey(); }); await assert.rejects(other.backup.snapshots(near), { kind: "wrongKey" });
  await assert.rejects(other.backup.snapshots(await away(other.settings.value.recoveryKey, "e")), { kind: "gone" }, "to another key there is nothing there");
});
