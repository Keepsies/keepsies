// Getting one back when things are not as they should be, with real restic.
import { before, test } from "node:test";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
  const half = join(desk, ".keepsies-half"); mkdirSync(half); writeFileSync(join(half, "big"), "x"); mkdirSync(join(root, "back-at")); writeFileSync(join(root, "back-at/back.part"), half); new Back({ dir: join(root, "back-at/back") }); assert.ok(!existsSync(half));
  const keep = join(root, "precious"); mkdirSync(keep); writeFileSync(join(root, "back-at/back.part"), keep); new Back({ dir: join(root, "back-at/back") }); assert.ok(existsSync(keep), "nothing but what it made itself");
});
test("a lock left by a machine that was switched off stops neither a search nor the next backup", async () => {
  const p = ann.box.settings.value.places[0], left = () => readdirSync(join(p.path, "locks")).filter((x) => /^[0-9a-f]{64}$/.test(x)).length, env = { ...process.env, RESTIC_REPOSITORY: p.path, RESTIC_PASSWORD: ann.box.settings.value.recoveryKey };
  for (let n = 0; n < 20 && !left(); n++) { const c = spawn(ann.box.backup.program, ["check", "--read-data", "--no-cache"], { env, stdio: "ignore" }), end = new Promise((r) => c.on("close", r)); for (let i = 0; i < 500 && c.exitCode === null && !left(); i++) await new Promise((r) => setTimeout(r, 2)); c.kill("SIGKILL"); await end; }
  assert.ok(left(), "a lock is left"); const before = (await ann.call("status")).places[0].saved; assert.ok((await ann.call("seek", { name: "letter" })).found.length); await ann.call("backUp"); await ann.idle(); const [now] = (await ann.call("status")).places; assert.ok(!now.error, JSON.stringify(now.error)); assert.ok(now.saved > before, "a new backup is there"); assert.equal(left(), 0);
});
