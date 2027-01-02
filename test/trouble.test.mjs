// Backups in trouble: keepers gone, a damaged disk, old backups to drop.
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
  const key = newKey(); far = await away(key, "b"); ann.settings.change((s) => { s.recoveryKey = key; s.started = s.keyConfirmed = true; s.places = [far, near]; });
  await ann.backup.backUp();
});
after(async () => { live.close(); await Promise.all(open.map((f) => f())); await net.stop(); rmSync(root, { recursive: true, force: true }); });

test("old backups are dropped from a disk, and never from the network", async () => {
  for (let i = 0; i < 2; i++) await ann.backup.backUp();
  const n = (await ann.backup.snapshots(near)).length, m = (await ann.backup.snapshots(far)).length; await assert.rejects(ann.backup.tidy(far)); await ann.backup.tidy(near);
  assert.equal((await ann.backup.snapshots(far)).length, m); assert.equal((await ann.backup.snapshots(near)).length < n, true);
});
test("two of five keepers gone lose nothing; one place failing does not stop the other", async () => {
  await Promise.all(net.keepers.slice(0, 2).map((k) => k.stop())); const again = await away(ann.settings.value.recoveryKey, "b"); assert.ok((await ann.backup.snapshots(again)).length);
  const r = await ann.backup.drill(again); assert.deepEqual([r.failed, r.gaps], [[], []]);
  const before = ann.state.value.places.c.saved; await Promise.all(net.keepers.slice(2).map((k) => k.stop())); await ann.backup.backUp();
  assert.equal(ann.state.value.places.b.error.kind, "unreachable"); assert.equal(ann.state.value.places.b.damage, undefined); assert.ok(ann.state.value.places.c.saved > before);
  await ann.backup.check(far); assert.equal(ann.state.value.places.b.damage, undefined, "out of reach is not called damaged");
});
test("a damaged or deleted copy is found, and never made anew quietly", async () => {
  ann.settings.change((s) => { s.places = [near]; });
  const data = readdirSync(near.path, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.parentPath.includes("/data/"));
  for (const f of data) { const p = join(f.parentPath, f.name); chmodSync(p, 0o600); const b = readFileSync(p); b[b.length >> 1] ^= 1; writeFileSync(p, b); }
  for (let i = 0; i < 8 && !ann.state.value.places.c.damage; i++) await ann.backup.check(near);
  assert.match(ann.backup.safety().reasons.join(), /disk can no longer be read/);
  const r = await ann.backup.drill(near).catch((e) => e); assert.ok(r instanceof Error || r.failed.length, JSON.stringify(r)); if (r.failed) assert.match(ann.backup.safety().reasons.join(), /test to get everything back .* failed/);
  rmSync(near.path, { recursive: true, force: true }); await ann.backup.backUp(); assert.equal(ann.state.value.places.c.error.kind, "gone");
});
test("a server database without a fresh dump is said, and with one is not", async () => {
  const other = join(root, "pg-apps"); mkdirSync(join(other, "files/db"), { recursive: true }); writeFileSync(join(other, "files/db/PG_VERSION"), "16");
  const box = owner("Pg", other); const other_ = disk("k", "pg-disk"); mkdirSync(join(root, "pg-disk"));
  box.settings.change((s) => { s.recoveryKey = newKey(); s.keyConfirmed = true; s.places = [other_]; });
  await box.backup.backUp(); assert.match(box.backup.safety().reasons.join(), /an export of it saved/);
  writeFileSync(join(other, "files/files.dump"), "x"); await box.backup.backUp();
  assert.deepEqual(box.backup.safety(), { level: "started", reasons: [] });
});
