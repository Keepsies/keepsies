// Getting one back when things are not as they should be, with real restic.
import { before, test } from "node:test";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Back } from "../src/back.mjs";
import { ann, desk, disk, docs, past, root, says } from "./back-box.mjs";

before(past);
test("a name is found however its accents are written, and a link that leads nowhere is not replaced", async () => {
  writeFileSync(join(docs, "Résumé.txt".normalize("NFD")), "cv"); const long = `${"n".repeat(240)}.txt`; writeFileSync(join(docs, long), "long"); await ann.call("backUp"); await ann.idle();
  const [x] = (await ann.call("seek", { name: "RÉSUMÉ".normalize("NFC") })).found; assert.ok(x, "typed composed, stored apart"); const at = join(root, "links"); mkdirSync(at); symlinkSync("/nowhere/at/all", join(at, x.path)); writeFileSync(join(at, long), "mine"); says(`echo "${at}"`);
  const b = await ann.got({ app: x.app, path: x.path, id: x.versions[0].id, ask: true }); assert.equal(b.state, "done", b.error); assert.notEqual(b.name, x.path); assert.equal(readlinkSync(join(at, x.path)), "/nowhere/at/all"); assert.equal(readFileSync(join(at, b.name), "utf8"), "cv");
  const l = await ann.got({ app: x.app, path: long, id: x.versions[0].id, ask: true }); assert.equal(l.state, "done", l.error); assert.match(l.name, /^n+ \(.*\)\.txt$/); assert.equal(readFileSync(join(at, long), "utf8"), "mine");
});
test("every place is looked in, and one that cannot be is said", async () => {
  const other = join(root, "other"); mkdirSync(other); writeFileSync(join(docs, "only-there.txt"), "x"); const first = structuredClone(ann.box.settings.value.places);
  ann.box.settings.change((s) => { s.places = [{ id: "second", kind: "disk", name: "Second disk", path: join(other, "keepsies") }]; }); await ann.call("backUp"); await ann.idle(); rmSync(join(docs, "only-there.txt"));
  ann.box.settings.change((s) => { s.places = [...first, ...s.places]; }); await ann.call("backUp"); await ann.idle();
  const { found: [x], missed } = await ann.call("seek", { name: "only-there" }); assert.ok(x); assert.equal(x.gone, true); assert.deepEqual([missed, x.versions.length, x.versions[0].place], [[], 1, "Second disk"]); says(`echo "${desk}"`);
  assert.equal((await ann.got({ app: x.app, path: x.path, id: x.versions[0].id, ask: true })).state, "done");
  renameSync(other, `${other}-away`); const r = await ann.call("seek", { name: "only-there" }); assert.deepEqual([r.found.length, r.missed], [0, ["Second disk is not connected."]]);
  assert.match((await ann.got({ app: x.app, path: x.path, id: x.versions[0].id, ask: true })).error, /Second disk is not connected/); ann.box.settings.change((s) => { s.places = first; });
});
test("getting one back can be cancelled, and what a stopped machine left half got is cleared", async () => {
  const [x] = (await ann.call("seek", { name: "letter" })).found, args = { app: x.app, path: x.path, id: x.versions[0].id, ask: true }; says("exec sleep 15"); await ann.call("getBack", args); assert.match((await ann.call("getBack", args)).error, /still getting/); await ann.call("stopBack"); assert.equal((await ann.call("status")).back, null);
  says(`echo "${desk}"`); assert.equal((await ann.got(args)).state, "done", "the dialog can be opened again");
  const half = join(desk, ".keepsies-half"); mkdirSync(half); mkdirSync(join(half, "shut")); writeFileSync(join(half, "shut/big"), "x"); chmodSync(join(half, "shut"), 0o500); mkdirSync(join(root, "back-at")); writeFileSync(join(root, "back-at/back.part"), half); new Back({ dir: join(root, "back-at/back") }); assert.ok(!existsSync(half));
  const keep = join(root, "precious"); mkdirSync(keep); writeFileSync(join(root, "back-at/back.part"), keep); new Back({ dir: join(root, "back-at/back") }); assert.ok(existsSync(keep), "nothing but what it made itself");
  const away = join(root, "away/.keepsies-later"), note = join(root, "back-at/back.part"); writeFileSync(note, `${away}\0`); new Back({ dir: join(root, "back-at/back") }); mkdirSync(away, { recursive: true }); new Back({ dir: join(root, "back-at/back") }); assert.ok(!existsSync(away), "cleared once its disk is there again"); assert.ok(!existsSync(note));
});
test("a fresh lock is left alone, for it may be another machine's; one left long ago stops no backup", async () => {
  const p = ann.box.settings.value.places[0], left = () => readdirSync(join(p.path, "locks")).filter((x) => /^[0-9a-f]{64}$/.test(x)).length, env = { ...process.env, RESTIC_REPOSITORY: p.path, RESTIC_PASSWORD: ann.box.settings.value.recoveryKey };
  for (let n = 0; n < 20 && !left(); n++) { const c = spawn(ann.box.backup.program, ["check", "--read-data", "--no-cache"], { env, stdio: "ignore" }), end = new Promise((r) => c.on("close", r)); for (let i = 0; i < 500 && c.exitCode === null && !left(); i++) await new Promise((r) => setTimeout(r, 2)); c.kill("SIGKILL"); await end; }
  assert.ok(left(), "a lock is left"); const before = (await ann.call("status")).places[0].saved;
  assert.ok((await ann.call("seek", { name: "letter" })).found.length, "reading needs no lock"); const run = async () => { await ann.call("backUp"); await ann.idle(); return (await ann.call("status")).places[0]; };
  const fresh = await run(); assert.match(fresh.error?.message ?? "", /in use.*half an hour/); assert.equal(fresh.saved, before); assert.equal(left(), 1, "not taken away");
  // One that cannot be read stops the old one from being taken away as little.
  const locks = join(p.path, "locks"), [dead] = readdirSync(locks), junk = join(locks, "0".repeat(64)); writeFileSync(junk, "");
  chmodSync(locks, 0o555); const was = Date.now; let held; Date.now = () => was() + 31 * 60_000; try { held = await run(); } finally { Date.now = was; chmodSync(locks, 0o755); }
  assert.equal(held.error?.kind, "locked"); assert.match(held.error.message, /could not unlock it/, "one that cannot be taken away is said, and not that it goes by itself");
  const now = Date.now; Date.now = () => now() + 31 * 60_000; let old; try { old = await run(); } finally { Date.now = now; }
  assert.ok(!old.error, JSON.stringify(old.error));  assert.ok(old.saved > before, "a new backup is there"); assert.ok(!existsSync(join(locks, dead)));
});
test("a backup that is gone is begun anew only when its owner says so, and gone on with when it is there after all", async () => {
  const { id, path } = ann.box.settings.value.places[0], now = async () => (await ann.call("status")).places.find((p) => p.id === id), again = async () => { await ann.call("backUp"); for (let i = 0; i < 600 && (await ann.call("status")).busy; i++) await new Promise((r) => setTimeout(r, 50)); };
  assert.match((await ann.call("beginAnew", { id })).error, /is not gone/); const old = (await ann.call("seek", { name: "letter" })).found[0].versions.length; assert.ok(old > 0);
  ann.box.state.change((s) => { s.places[id].saved = Date.now(); }); // another test moved the clock
  renameSync(path, `${path}-old`); await again(); assert.equal((await now()).error.kind, "gone"); await again(); assert.equal(existsSync(path), false, "never by itself"); assert.match((await ann.call("status")).safety.reasons.join(), /begin a new backup/);
  renameSync(`${path}-old`, path); assert.equal((await ann.call("beginAnew", { id })).error, undefined); await ann.idle(); assert.equal((await now()).error, undefined); assert.ok((await ann.call("seek", { name: "letter" })).found[0].versions.length >= old, "the old one was there after all");
  renameSync(path, `${path}-old`); await again(); await ann.call("beginAnew", { id }); await ann.idle(); const p = await now(); assert.ok(p.saved); assert.equal(p.error, undefined); assert.equal((await ann.call("seek", { name: "letter" })).found[0].versions.length, 1); rmSync(path, { recursive: true }); renameSync(`${path}-old`, path);
});
test("a disk that is not connected is not called gone, and what is left of an old backup is set aside, not written into", async () => {
  const { id, path } = ann.box.settings.value.places[0], p = async () => (await ann.call("status")).places.find((x) => x.id === id), again = async () => { await ann.call("backUp"); await ann.idle(); }; await again(); assert.equal((await p()).error, undefined);
  // As when only the folder it is connected at is left: that one is on this machine's own disk.
  renameSync(path, `${path}-away`); ann.box.state.change((s) => { s.places[id].mount = join(path, ".."); }); await again(); assert.equal((await p()).error.kind, "unreachable"); assert.match((await p()).error.message, /not connected/); assert.match((await ann.call("beginAnew", { id })).error, /is not gone/); assert.equal(existsSync(path), false);
  ann.box.state.change((s) => { delete s.places[id].mount; }); renameSync(`${path}-away`, path); rmSync(join(path, "config")); await again(); assert.equal((await p()).error.kind, "gone"); const kept = readdirSync(join(path, "snapshots")).length;
  assert.equal((await ann.call("beginAnew", { id })).error, undefined); await ann.idle(); const now = await p(); assert.equal(now.error, undefined); assert.equal(now.anew, "new"); assert.equal(readdirSync(join(path, "..", now.aside, "snapshots")).length, kept, "nothing of it is deleted");
  await again(); assert.equal((await p()).anew, undefined, "said until the next backup");
  // No room to begin: what was set aside first stays the one that is named, and nothing else is left lying there.
  rmSync(join(path, "config")); await again(); const { begin } = ann.box.backup, old = () => readdirSync(join(path, "..")).filter((n) => n.includes("-old-")).length, was = old(); ann.box.backup.begin = async () => { mkdirSync(join(path, "keys"), { recursive: true }); writeFileSync(join(path, "keys", "a".repeat(64)), ""); throw new Error("no room"); };
  await ann.call("beginAnew", { id }); await ann.idle(); const { aside } = await p(); assert.ok(aside); await again(); await again(); assert.equal(old(), was + 1); assert.equal(existsSync(path), false); ann.box.backup.begin = begin; await again(); assert.equal((await p()).aside, aside); assert.equal((await p()).anew, "new"); assert.equal((await p()).error, undefined);
});
