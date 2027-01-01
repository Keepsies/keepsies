// One file or folder back, as a person asks for it, with real restic.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Box } from "../src/box.mjs";
import { serve } from "../src/server.mjs";

const root = realpathSync(mkdtempSync(join(tmpdir(), "back-"))), docs = join(root, "Documents"), desk = join(root, "Desk"), dialog = join(root, "dialog"), disk = join(root, "disk"), boxes = [];
const odd = "7 [a]*$HOME é.jpg", says = (text) => { writeFileSync(dialog, `#!/bin/sh\n${text}\n`); chmodSync(dialog, 0o755); };
async function make(name, folders, more = {}) {
  const box = new Box({ data: join(root, name), apps: join(root, "none"), disk, folders, browse: root, chooser: () => [dialog], local: true, withNode: false, webPort: 9, log: () => {}, reach: async () => "http://127.0.0.1:9", ...more }); await box.start(); clearTimeout(box.soon);
  const page = serve(box); await new Promise((r) => page.listen(0, "127.0.0.1", r)); boxes.push({ box, page }); const url = `http://127.0.0.1:${page.address().port}`;
  const call = async (what, args = {}) => { const r = await fetch(`${url}/api/${what}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(args) }); return { status: r.status, ...(await r.json()) }; };
  const idle = async () => { for (let i = 0; i < 600 && (await call("status")).busy; i++) await new Promise((r) => setTimeout(r, 50)); const { last } = await call("status"); assert.equal(last.ok, true, last.error); };
  const got = async (args) => { const r = await call("getBack", args); if (r.error) return r; for (let i = 0; i < 400; i++) { const { back } = await call("status"); if (!back || !["asking", "getting"].includes(back.state)) return back; await new Promise((r) => setTimeout(r, 25)); } };
  return { box, url, call, idle, got };
}
let ann, db, key;
before(async () => {
  for (const d of [join(docs, "Taxes/2026"), desk, disk]) mkdirSync(d, { recursive: true });
  writeFileSync(join(docs, "Taxes/2026/Tax.pdf"), "the tax"); writeFileSync(join(docs, "letter.txt"), "first words"); writeFileSync(join(docs, odd), "odd"); writeFileSync(join(docs, ".hidden"), "h");
  db = new DatabaseSync(join(docs, "notes.db")); db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE t(x); INSERT INTO t VALUES('in the log only')");
  ann = await make("ann", [docs]); await ann.call("enter"); key = (await ann.call("makeKey")).key; await ann.call("confirmKey", { end: key.split(" ").slice(-2).join(" ") }); await ann.call("useDisk");
  await ann.call("backUp"); await ann.idle(); rmSync(join(docs, "Taxes/2026/Tax.pdf")); writeFileSync(join(docs, "letter.txt"), "second words, longer"); await ann.call("backUp"); await ann.idle(); await ann.call("backUp"); await ann.idle();
});
after(async () => { db.close(); for (const { box, page } of boxes) { await box.stop(); page.closeAllConnections(); page.close(); } rmSync(root, { recursive: true, force: true }); });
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
test("without a dialog a file is downloaded, once, and nothing of it stays; a folder goes into the box's own", async () => {
  const [x] = (await ann.call("seek", { name: odd })).found, b = await ann.got({ app: x.app, path: x.path, id: x.versions[0].id }); assert.ok(b.id, JSON.stringify(b)); assert.ok(!JSON.stringify(b).includes(ann.box.data));
  const r = await fetch(`${ann.url}/back/${b.id}`); assert.equal(r.status, 200); assert.equal(decodeURIComponent(r.headers.get("content-disposition").split("''")[1]), odd); assert.equal(await r.text(), "odd");
  await new Promise((r) => setTimeout(r, 50)); assert.equal((await fetch(`${ann.url}/back/${b.id}`)).status, 404); assert.ok(!existsSync(join(ann.box.data, "back")));
  const f = await ann.got({ app: "Documents", path: "Taxes", id: x.versions[0].id }); assert.equal(f.state, "done", f.error); assert.ok(existsSync(join(f.where, f.name, "2026")));
  const shut = await make("shut", [], { local: false, chooser: undefined }); assert.equal((await fetch(`${shut.url}/back/${b.id}`)).status, 401); assert.equal((await shut.call("seek", { name: "x" })).status, 401);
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
  let free; const wait = new Promise((r) => { free = r; }); ann.box.job("backup", null, () => wait); says(`echo "${join(root, "new")}"`); mkdirSync(join(root, "new"));
  const [x] = (await ann.call("seek", { name: "Tax.pdf" })).found; assert.equal((await ann.got({ app: x.app, path: x.path, id: x.versions[0].id, ask: true })).state, "done"); free();
  const eve = await make("eve", []); await eve.call("enter"); await eve.call("useKey", { key }); await eve.call("useDisk"); const [y] = (await eve.call("seek", { name: "Tax.pdf" })).found; assert.equal((await eve.got({ app: y.app, path: y.path, id: y.versions[0].id, ask: true })).state, "done"); assert.equal(readdirSync(join(root, "new")).length, 2);
  rmSync(disk, { recursive: true }); assert.match((await ann.call("seek", { name: "Tax" })).error, /not connected/);
});
