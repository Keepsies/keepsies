// Real restic and rest-server, three boxes: one backs up to two others.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Store } from "../src/files.mjs";
import { Backup, newKey, cleanKey } from "../src/backup.mjs";
import { Keep, decodeInvitation } from "../src/keep.mjs";
import { SETTINGS, STATE } from "../src/defaults.mjs";

const root = realpathSync(mkdtempSync(join(tmpdir(), "box-")));
const open = [];
async function keeper(name) {
  const settings = new Store(join(root, name, "settings.json"), { ...SETTINGS, boxName: name });
  const keep = new Keep({ dir: join(root, name, "keep"), settings }); const server = keep.listener();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  settings.change((s) => { s.address = `http://127.0.0.1:${server.address().port}`; });
  open.push(async () => { await keep.stop(); server.closeAllConnections(); server.close(); });
  return { settings, keep };
}
function owner(name, apps) {
  const dir = join(root, name), dirs = { apps, own: [], staging: join(dir, "staging"), cache: join(dir, "cache"), restore: join(dir, "restore"), drill: join(dir, "drill") };
  const settings = new Store(join(dir, "settings.json"), SETTINGS), state = new Store(join(dir, "state.json"), STATE);
  return { settings, state, dirs, backup: new Backup({ dirs, settings, state }) };
}
const place = (invitation, id) => ({ id, kind: "friend", ...decodeInvitation(invitation) });
const reachable = async (p) => { for (let i = 0; i < 100; i++) { try { if ((await fetch(p.url)).status !== 502) return; } catch {} await new Promise((r) => setTimeout(r, 50)); } throw new Error("keeper never answered"); };

let ann, bob, cat, atBob, atCat, live;
const apps = join(root, "ann-apps");
before(async () => {
  mkdirSync(join(apps, "photos/2026"), { recursive: true }); mkdirSync(join(apps, "passwords"), { recursive: true });
  for (let i = 0; i < 20; i++) writeFileSync(join(apps, `photos/2026/${i} [a]$HOME.jpg`), Buffer.alloc(200_000, `${i}-photo`));
  live = new DatabaseSync(join(apps, "passwords/db.sqlite3"));
  live.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE t(x); INSERT INTO t VALUES('in the log only')");
  bob = await keeper("Bob"); cat = await keeper("Cat"); ann = owner("Ann", apps);
  atBob = place(await bob.keep.invite({ name: "Ann", bytes: 5e9 }), "b"); atCat = place(await cat.keep.invite({ name: "Ann", bytes: 5e9 }), "c");
  await Promise.all([reachable(atBob), reachable(atCat)]);
  ann.settings.change((s) => { s.recoveryKey = newKey(); s.started = true; s.places = [atBob, atCat]; });
});
after(async () => { live.close(); await Promise.all(open.map((f) => f())); rmSync(root, { recursive: true, force: true }); });

test("nothing is backed up before the key is written down", async () => {
  await assert.rejects(ann.backup.backUp(), /recovery key/);
  ann.settings.change((s) => { s.keyConfirmed = true; });
  assert.equal(ann.backup.due().what, "backup");
});

test("a backup to two homes is safe once both copies were read back", async () => {
  await ann.backup.backUp();
  assert.equal(existsSync(join(ann.dirs.staging, "passwords")), false);
  assert.deepEqual(ann.backup.safety(), { level: "started", good: 0, reasons: [] });
  await Promise.all([ann.backup.check(atBob), ann.backup.check(atCat)]);
  assert.equal(ann.backup.safety().level, "safe");
  assert.equal(await ann.backup.practise(atBob) > 0, true);
});

test("a lost box comes back from a friend with the key and a new invitation", async () => {
  const key = ann.settings.value.recoveryKey;
  const fresh = owner("Ann2", join(root, "none"));
  fresh.settings.change((s) => { s.recoveryKey = cleanKey(key.toLowerCase().replaceAll("-", " ")); s.keyConfirmed = true; });
  const again = place(await bob.keep.renew(atBob.user), "b"); await reachable(again);
  const list = await fresh.backup.snapshots(again);
  assert.deepEqual(new Set(list.map((x) => x.app)), new Set(["photos", "passwords"]));
  const photos = await fresh.backup.restore(again, list.find((x) => x.app === "photos").id);
  assert.deepEqual(readdirSync(join(photos.path, "2026")).sort(), readdirSync(join(apps, "photos/2026")).sort());
  assert.deepEqual(readFileSync(join(photos.path, "2026/7 [a]$HOME.jpg")), readFileSync(join(apps, "photos/2026/7 [a]$HOME.jpg")));
  const passwords = await fresh.backup.restore(again, list.find((x) => x.app === "passwords").id);
  const db = new DatabaseSync(join(passwords.path, "db.sqlite3")); assert.equal(db.prepare("SELECT x FROM t").get().x, "in the log only"); db.close();
  await assert.rejects(ann.backup.snapshots(atBob), { kind: "refused" });
  ann.settings.change((s) => { s.places = [again, atCat]; }); atBob = again;
});

test("a fire drill gets everything back, opens the databases, and leaves nothing behind", async () => {
  const steps = [], r = await ann.backup.drill(atBob, { step: (x) => steps.push(x) });
  assert.deepEqual([r.apps.sort(), r.failed, r.gaps, r.databases], [["passwords", "photos"], [], [], 1]); assert.ok(r.bytes >= 4e6 && r.ms > 0); assert.equal(steps.length, 2);
  assert.equal(existsSync(ann.dirs.drill), false); assert.equal(ann.state.value.places.b.drill.at, r.at);
  mkdirSync(join(apps, "new")); writeFileSync(join(apps, "new/x"), "x");
  try { assert.deepEqual((await ann.backup.drill(atBob)).gaps, ["new is not in this backup."]); } finally { rmSync(join(apps, "new"), { recursive: true }); }
  const stop = new AbortController(); await assert.rejects(ann.backup.drill(atBob, { signal: stop.signal, step: () => stop.abort() }), { name: "AbortError" }); assert.equal(existsSync(ann.dirs.drill), false);
});
test("the keeper cannot read it, and another key cannot open it", async () => {
  const files = readdirSync(join(root, "Bob/keep"), { recursive: true, withFileTypes: true }).filter((e) => e.isFile());
  for (const f of files) assert.equal(readFileSync(join(f.parentPath, f.name)).includes("-photo"), false);
  const other = owner("Eve", apps); other.settings.change((s) => { s.recoveryKey = newKey(); });
  await assert.rejects(other.backup.snapshots(atBob), { kind: "wrongKey" });
});

test("a login cannot delete old backups until the keeper allows a tidying day", async () => {
  for (let i = 0; i < 2; i++) await ann.backup.backUp();
  const n = (await ann.backup.snapshots(atCat)).length;
  await assert.rejects(ann.backup.tidy(atCat));
  assert.equal((await ann.backup.snapshots(atCat)).length, n);
  await cat.keep.allowTidy(atCat.user); await reachable(atCat);
  await ann.backup.tidy(atCat);
  assert.equal((await ann.backup.snapshots(atCat)).length < n, true);
});

test("one person's login does not open another's space", async () => {
  const dan = place(await bob.keep.invite({ name: "Dan", bytes: 1e9 }), "d"); await reachable(dan);
  await assert.rejects(ann.backup.snapshots({ ...atBob, url: dan.url }));
});

test("a full space is said, and the other home still gets its copy", async () => {
  bob.settings.change((s) => { s.people.find((p) => p.id === atBob.user).bytes = 1000; }); await bob.keep.renew(atBob.user);
  const small = place(bob.keep.invitation(atBob.user), "b"); await reachable(small);
  ann.settings.change((s) => { s.places = [small, atCat]; });
  writeFileSync(join(apps, "photos/new.jpg"), Buffer.from(Array.from({ length: 300_000 }, (_, i) => (i * i * 7) % 251)));
  const before = ann.state.value.places.c.saved;
  await ann.backup.backUp();
  assert.equal(ann.state.value.places.b.error.kind, "full");
  assert.equal(ann.state.value.places.c.saved > before, true);
  assert.equal(ann.backup.safety().level, "trouble");
});

test("a damaged or deleted copy is found, and never made anew quietly", async () => {
  const data = readdirSync(join(root, "Cat/keep"), { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.parentPath.includes("/data/"));
  for (const f of data) { const p = join(f.parentPath, f.name); chmodSync(p, 0o600); const b = readFileSync(p); b[b.length >> 1] ^= 1; writeFileSync(p, b); }
  for (let i = 0; i < 8 && !ann.state.value.places.c.damage; i++) await ann.backup.check(atCat);
  assert.match(ann.backup.safety().reasons.join(), /Cat is damaged/);
  const r = await ann.backup.drill(atCat).catch((e) => e); assert.ok(r instanceof Error || r.failed.length, JSON.stringify(r)); if (r.failed) assert.match(ann.backup.safety().reasons.join(), /fire drill at Cat failed/);
  rmSync(join(root, "Cat/keep", atCat.user), { recursive: true, force: true }); mkdirSync(join(root, "Cat/keep", atCat.user)); await cat.keep.renew(atCat.user);
  const now = place(cat.keep.invitation(atCat.user), "c"); await reachable(now); ann.settings.change((s) => { s.places = [now]; });
  await ann.backup.backUp();
  assert.equal(ann.state.value.places.c.error.kind, "gone");
});

test("a keeper out of reach is not called damaged", async () => {
  const away = { ...atCat, id: "z", url: "http://127.0.0.1:9/x/" };
  ann.settings.change((s) => { s.places = [away]; });
  await ann.backup.check(away);
  assert.equal(ann.state.value.places.z.damage, undefined); assert.equal(ann.state.value.places.z.error.kind, "unreachable");
});

test("a server database without a fresh dump is said, and with one is not", async () => {
  const other = join(root, "pg-apps"); mkdirSync(join(other, "files/db"), { recursive: true }); writeFileSync(join(other, "files/db/PG_VERSION"), "16");
  const box = owner("Pg", other); const disk = { id: "k", kind: "disk", name: "Disk", path: join(root, "disk") };
  box.settings.change((s) => { s.recoveryKey = newKey(); s.keyConfirmed = true; s.places = [disk]; });
  await box.backup.backUp(); assert.match(box.backup.safety().reasons.join(), /needs a daily dump/);
  writeFileSync(join(other, "files/files.dump"), "x"); await box.backup.backUp();
  assert.deepEqual(box.backup.safety(), { level: "started", good: 0, reasons: [] });
});
