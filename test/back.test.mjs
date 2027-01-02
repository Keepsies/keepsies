// One file or folder back, as a person asks for it, with real restic.
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ann, desk, disk, key, make, odd, past, root, says } from "./back-box.mjs";

before(past);
const until = async (is) => { while (!is()) await new Promise((r) => setTimeout(r, 5)); };
const left = (dir) => readdirSync(dir).filter((x) => x.startsWith(".keepsies-"));

test("a deleted file is found by a part of its name and put where its owner says", async () => {
  const { found } = await ann.call("seek", { name: "tAx.P" }); assert.equal(found.length, 1); const [x] = found;
  assert.deepEqual([x.app, x.path, x.folder, x.gone, x.versions.length], ["Documents", "Taxes/2026/Tax.pdf", false, true, 1]); says(`echo "${desk}/"`);
  const b = await ann.got({ app: x.app, path: x.path, id: x.versions[0].id, ask: true }); assert.deepEqual([b.state, b.name, b.where], ["done", "Tax.pdf", desk], JSON.stringify(b)); assert.equal(readFileSync(join(desk, "Tax.pdf"), "utf8"), "the tax"); assert.deepEqual(left(desk), []);
});
test("what was lost is listed first", async () => { assert.deepEqual((await ann.call("seek", { name: "t" })).found.slice(0, 2).map((x) => x.path), ["Taxes/2026/Tax.pdf", "letter.txt"]); });
test("each way a file was is offered once, and the older one comes back as it was, beside what is there", async () => {
  const [x] = (await ann.call("seek", { name: "letter" })).found; assert.equal(x.gone, false); assert.deepEqual(x.versions.map((v) => v.bytes), [20, 11], "three backups, two versions, the newest first");
  writeFileSync(join(desk, "letter.txt"), "mine"); says(`echo "${desk}"`); const names = [];
  for (let i = 0; i < 2; i++) names.push((await ann.got({ app: x.app, path: x.path, id: x.versions[1].id, ask: true })).name);
  assert.equal(readFileSync(join(desk, "letter.txt"), "utf8"), "mine", "what was there is not touched"); assert.match(names[0], /^letter \(\w+ \d+, \d+\)\.txt$/); assert.equal(new Set(names).size, 2); for (const n of names) assert.equal(readFileSync(join(desk, n), "utf8"), "first words");
});
test("backups are looked through by folder and date, and hold databases whole and in their place", async () => {
  assert.deepEqual((await ann.call("look")).things.map((x) => x.app), ["Documents"]); const now = await ann.call("look", { app: "Documents" }); assert.deepEqual(now.things.map((x) => x.path), ["Taxes", ".hidden", odd, "letter.txt", "notes.db"].sort((a, b) => (b === "Taxes") - (a === "Taxes") || a.localeCompare(b))); assert.equal(now.backups.length, 3);
  assert.deepEqual((await ann.call("look", { app: "Documents", path: "Taxes/2026" })).things, []); assert.deepEqual((await ann.call("look", { app: "Documents", path: "Taxes/2026", id: now.backups[2].id })).things.map((x) => x.path), ["Taxes/2026/Tax.pdf"]);
  says(`echo "${desk}"`); for (const path of ["notes.db", odd]) { const v = await ann.call("versions", { app: "Documents", path }); assert.equal((await ann.got({ app: "Documents", path, id: v.versions[0].id, ask: true })).state, "done"); } assert.equal(readFileSync(join(desk, odd), "utf8"), "odd");
  const d = new DatabaseSync(join(desk, "notes.db")); assert.equal(d.prepare("SELECT x FROM t").get().x, "in the log only"); d.close();
  const all = await ann.got({ app: "Documents", path: "", id: now.backups[2].id, ask: true }); assert.equal(all.state, "done", all.error); assert.equal(readFileSync(join(desk, "Documents/Taxes/2026/Tax.pdf"), "utf8"), "the tax"); assert.ok(existsSync(join(desk, "Documents/notes.db")));
  assert.match((await ann.call("look", { app: "Documents", path: "nowhere" })).error, /not in this backup/);
});
test("without a dialog a file is downloaded, once, and nothing of it stays; a folder goes into the box's own, and is downloaded as one zip", async () => {
  const [x] = (await ann.call("seek", { name: odd })).found, b = await ann.got({ app: x.app, path: x.path, id: x.versions[0].id }); assert.ok(b.id, JSON.stringify(b)); assert.ok(!JSON.stringify(b).includes(ann.box.data));
  const r = await fetch(`${ann.url}/back/${b.id}`); assert.equal(r.status, 200); assert.equal(decodeURIComponent(r.headers.get("content-disposition").split("''")[1]), odd); assert.equal(await r.text(), "odd");
  await new Promise((r) => setTimeout(r, 50)); assert.equal((await fetch(`${ann.url}/back/${b.id}`)).status, 404); assert.ok(!existsSync(join(ann.box.data, "back")));
  const f = await ann.got({ app: "Documents", path: "Taxes", id: x.versions[0].id }); assert.equal(f.state, "done", f.error); assert.ok(existsSync(join(f.where, f.name, "2026")));
  for (let i = 0; i < 2; i++) { const z = await fetch(`${ann.url}/back/${f.id}`), to = join(root, `zip${i}`), all = Buffer.from(await z.arrayBuffer()); assert.equal(all.length, Number(z.headers.get("content-length"))); assert.match(z.headers.get("content-disposition"), /Taxes\.zip$/); mkdirSync(to); writeFileSync(join(to, "a.zip"), all); execFileSync("python3", ["-I", "-m", "zipfile", "-e", join(to, "a.zip"), to]); execFileSync("diff", ["-r", join(f.where, f.name), join(to, f.name)]); }
  // Not while it is being sent, and what is cut off holds nothing up.
  writeFileSync(join(f.where, f.name, "large"), Buffer.alloc(64 * 2 ** 20)); const stop = new AbortController(), r2 = await fetch(`${ann.url}/back/${f.id}`, { signal: stop.signal }); assert.match((await ann.call("dropBack", { id: f.id })).error, /being saved/); assert.ok(existsSync(join(f.where, f.name, "large"))); stop.abort(); await r2.text().catch(() => {}); await new Promise((r) => setTimeout(r, 300));
  assert.ok((await ann.call("dropBack", { id: "x" })).error); assert.ok(existsSync(join(f.where, f.name))); await ann.call("dropBack", { id: f.id }); assert.ok(!existsSync(join(f.where, f.name))); assert.equal((await fetch(`${ann.url}/back/${f.id}`)).status, 404);
  const shut = await make("shut", [], { local: false, chooser: undefined }); assert.equal((await fetch(`${shut.url}/back/${b.id}`)).status, 401); assert.equal((await shut.call("seek", { name: "x" })).status, 401);
});
test("clearing one away takes nothing from the next", async () => {
  const id = (await ann.call("seek", { name: odd })).found[0].versions[0].id, what = { app: "Documents", path: "", id }, a = await ann.got(what); assert.equal(a.state, "done", a.error); const whole = readdirSync(join(a.where, a.name)).length;
  // The worst order: the first is still being deleted until the next has come, and is done with before that one gets its name.
  const { rm } = fs, { backup } = ann.box.back, { restic } = backup; let go, cleared; const come = new Promise((r) => { go = r; });
  fs.rm = async (...args) => { await come; return rm(...args); }; syncBuiltinESMExports(); backup.restic = async (...args) => { const r = await restic.apply(backup, args); if (args[1][0] === "restore") { go(); await cleared; } return r; };
  try { cleared = ann.call("dropBack", { id: a.id }); await until(() => !ann.box.back.now); const b = await ann.got(what); assert.equal(b.state, "done", b.error); assert.equal(readdirSync(join(b.where, b.name)).length, whole); assert.ok(whole > 3); assert.deepEqual(left(b.where), []); } finally { go(); fs.rm = rm; syncBuiltinESMExports(); delete backup.restic; }
});
test("the box's own settings, which hold the key, are neither found nor looked at nor got", async () => {
  assert.deepEqual((await ann.call("seek", { name: "settings" })).found, []); const box = (await ann.call("snapshots", { id: (await ann.call("status")).places[0].id })).snapshots.find((x) => x.app === "_box"), mine = (await ann.call("look", { app: "Documents" })).backup.id;
  for (const [what, args] of [["look", { app: "_box" }], ["look", { app: "Documents", id: box.id }], ["versions", { app: "_box", path: "box/settings.json" }], ["look", { app: "Documents", path: "../ann/box" }], ["look", { app: "Documents", path: "/etc" }]]) assert.ok((await ann.call(what, args)).error, what);
  for (const args of [{ app: "_box", path: "", id: box.id }, { app: "Documents", path: "box/settings.json", id: box.id }, { app: "Documents", path: "../ann/box/settings.json", id: mine }, { app: "Documents", path: "Taxes/../../ann", id: mine }]) { const r = await ann.got(args); assert.ok(r.error, JSON.stringify([args, r])); }
});
test("a dialog that is closed gets nothing, and what cannot be written is said with no half of it left", async () => {
  const [x] = (await ann.call("seek", { name: "letter" })).found, args = { app: x.app, path: x.path, id: x.versions[0].id, ask: true }; says("exit 1"); assert.equal(await ann.got(args), null);
  const shut = join(root, "shut-dir"); mkdirSync(shut, { mode: 0o500 }); says(`echo "${shut}"`); const b = await ann.got(args); if (process.getuid()) { assert.equal(b.state, "failed"); assert.match(b.error, /Choose another folder/); assert.deepEqual(readdirSync(shut), []); } chmodSync(shut, 0o700);
});
test("a file comes back while a backup runs, and on a new machine with the key alone", async () => {
  let free; const wait = new Promise((r) => { free = r; }); while (ann.box.busy) await new Promise((r) => setTimeout(r, 20)); /* what it began by itself */ ann.box.job("backup", null, () => wait); says(`echo "${join(root, "new")}"`); mkdirSync(join(root, "new"));
  const [x] = (await ann.call("seek", { name: "Tax.pdf" })).found; assert.equal((await ann.got({ app: x.app, path: x.path, id: x.versions[0].id, ask: true })).state, "done"); free();
  const eve = await make("eve", []); await eve.call("enter"); await eve.call("useKey", { key }); await eve.call("useDisk"); const [y] = (await eve.call("seek", { name: "Tax.pdf" })).found; assert.equal((await eve.got({ app: y.app, path: y.path, id: y.versions[0].id, ask: true })).state, "done"); assert.equal(readdirSync(join(root, "new")).length, 2);
  rmSync(disk, { recursive: true }); assert.match((await ann.call("seek", { name: "Tax" })).error, /not connected/);
});
