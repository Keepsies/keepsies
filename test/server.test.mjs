// The box as a browser sees it, without a node.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Box } from "../src/box.mjs";
import { serve } from "../src/server.mjs";
const root = mkdtempSync(join(tmpdir(), "box-")), boxes = [];
async function make(name) {
  const apps = join(root, name, "apps"), disk = join(root, name, "disk"); mkdirSync(join(apps, "notes"), { recursive: true }); mkdirSync(disk); writeFileSync(join(apps, "notes/a.txt"), "remember");
  const box = new Box({ data: join(root, name, "data"), apps, disk, withNode: false, log: () => {} }); await box.start(); clearTimeout(box.soon);
  const page = serve(box), keep = box.keep.listener(); await Promise.all([page, keep].map((x) => new Promise((r) => x.listen(0, "127.0.0.1", r))));
  const url = `http://127.0.0.1:${page.address().port}`; let cookie = "";
  const call = async (path, args = {}, headers = {}) => { const r = await fetch(`${url}/api/${path}`, { method: "POST", headers: { "content-type": "application/json", cookie, ...headers }, body: JSON.stringify(args) }); if (r.headers.get("set-cookie")) cookie = r.headers.get("set-cookie").split(";")[0]; return { status: r.status, ...(await r.json()) }; };
  boxes.push({ box, page, keep }); return { box, call, url, keepURL: `http://127.0.0.1:${keep.address().port}` };
}
const settled = async (b) => { for (let i = 0; i < 400 && (await b.call("status")).busy; i++) await new Promise((r) => setTimeout(r, 50)); return b.call("status"); };
let ann, bob;
before(async () => { [ann, bob] = await Promise.all([make("ann"), make("bob")]); });
after(async () => { for (const b of boxes) { await b.box.stop(); for (const s of [b.page, b.keep]) { s.closeAllConnections(); s.close(); } } rmSync(root, { recursive: true, force: true }); });

test("nothing but the setup answers a stranger, and it needs the code in the log", async () => {
  assert.equal((await ann.call("status")).status, 401);
  assert.equal((await fetch(`${ann.url}/node/status`)).status, 401);
  assert.match((await ann.call("setup", { code: "0", password: "a long password" })).error, /not the setup code/);
  for (const b of [ann, bob]) assert.equal((await b.call("setup", { code: b.box.code, password: "a long password", name: b === ann ? "Ann" : "Bob" })).status, 200);
  assert.match((await ann.call("setup", { code: ann.box.code, password: "another password" })).error, /already/);
});
test("another site's page cannot act, a wrong password is refused, and no file outside the page is served", async () => {
  assert.equal((await ann.call("backUp", {}, { origin: "http://evil.example" })).status, 403);
  assert.equal((await ann.call("login", { password: "wrong" })).status, 401);
  assert.equal((await fetch(`${ann.url}/..%2fbox.mjs`)).status, 404);
  assert.equal((await ann.call("constructor")).status, 404);
});
test("a friend's invitation, a backup, and a restore, all from the page", async () => {
  await bob.call("name", { name: "Bob", address: bob.keepURL });
  const { invitation } = await bob.call("invite", { name: "Ann", gigabytes: 1 });
  const { key } = await ann.call("makeKey"); assert.match((await ann.call("confirmKey", { end: "AAAA-AAAA" })).error, /last two/);
  assert.equal((await ann.call("confirmKey", { end: key.slice(-9) })).status, 200);
  await new Promise((r) => setTimeout(r, 500));
  assert.deepEqual(await ann.call("addPlace", { invitation }), { status: 200, name: "Bob", problem: "" });
  assert.equal((await ann.call("status")).places[0].saved, undefined, "nothing is sent before it is started"); assert.equal(ann.box.backup.due(), null);
  assert.ok((await ann.call("weigh")).bytes > 0); await ann.call("backUp");
  let s = await settled(ann); assert.ok(s.places[0].saved, JSON.stringify(s.places)); assert.equal(s.safety.level, "started");
  await ann.call("check", { id: s.places[0].id }); s = await settled(ann); assert.equal(s.safety.level, "one");
  const { snapshots } = await ann.call("snapshots", { id: s.places[0].id });
  assert.deepEqual(snapshots.map((x) => x.app).sort(), ["_box", "notes"]);
  for (const x of snapshots) { await ann.call("restore", { id: s.places[0].id, snapshot: x.id }); s = await settled(ann); assert.equal(s.last.ok, true, s.last.error);
    const files = readdirSync(s.last.result.path, { recursive: true }); assert.ok(files.some((f) => f.endsWith(x.app === "notes" ? "a.txt" : "settings.json")), files.join()); }
  assert.equal(readFileSync(join(root, "ann/apps/notes/a.txt"), "utf8"), "remember");
  assert.match((await ann.call("drill", { id: s.places[0].id, key: key.replace(/^./, (c) => c === "A" ? "B" : "A") })).error, /not this box's recovery key/);
  await ann.call("drill", { id: s.places[0].id, key: key.toLowerCase() }); s = await settled(ann); assert.equal(s.last.ok, true, s.last.error);
  assert.deepEqual([s.places[0].drill.apps.sort(), s.places[0].drill.failed, s.places[0].drill.gaps], [["This box's settings", "notes"], [], []]);
});
test("Docker volumes are apps too, and a box never backs itself up", async () => {
  const volumes = join(root, "volumes"), own = join(root, "ann/apps/keepsies/data");
  for (const v of ["immich_db", "notes", "a".repeat(64), "empty"]) mkdirSync(join(volumes, v, "_data"), { recursive: true });
  for (const v of ["immich_db", "notes", "a".repeat(64)]) writeFileSync(join(volumes, v, "_data/x"), "x");
  mkdirSync(own, { recursive: true }); writeFileSync(join(own, ".keepsies-data"), "");
  ann.box.backup.dirs.volumes = volumes;
  try { assert.deepEqual(ann.box.backup.apps(), ["notes", "immich_db", "notes (volume)"]); } finally { ann.box.backup.dirs.volumes = undefined; rmSync(join(root, "ann/apps/keepsies"), { recursive: true }); }
});
test("an invitation cannot smuggle anything in", async () => {
  const make = (o) => `keepsies1.${Buffer.from(JSON.stringify({ name: "x", user: "p0123456789ab", password: "x", ...o })).toString("base64url")}`;
  for (const o of [{ door: "--help" }, { url: "file:///etc" }, {}, { door: "a".repeat(50), user: "../x" }]) assert.match((await ann.call("addPlace", { invitation: make(o) })).error, /not an invitation/, JSON.stringify(o));
});
test("the switch needs its token, and only its token", async () => {
  const { power } = await ann.call("status");
  assert.equal((await ann.call("power/switch", { on: true })).status, 401);
  assert.deepEqual(await ann.call("power/switch", { on: true }, { authorization: `Bearer ${power.switchToken}`, cookie: "" }), { status: 200, allowed: true, why: "switch" });
});
test("a folder left out is not in the backup, and the rest is", async () => {
  const media = join(root, "ann/apps/media"); mkdirSync(join(media, "films/new"), { recursive: true }); mkdirSync(join(media, "config"));
  writeFileSync(join(media, "films/new/a.mkv"), Buffer.alloc(3e6, 1)); writeFileSync(join(media, "films/PG_VERSION"), "16"); writeFileSync(join(media, "config/settings.xml"), "mine");
  const { folders } = await ann.call("folders", { app: "media", path: "" });
  assert.deepEqual(folders.map((f) => [f.path, f.on]), [["films", true], ["config", true]]); assert.ok(folders[0].bytes >= 3e6);
  for (const path of ["../notes", "/etc", "films/../..", ""]) assert.equal((await ann.call("chooseFolder", { app: "media", path, on: false })).status, 400, path);
  await ann.call("chooseFolder", { app: "media", path: "films/new", on: false }); await ann.call("chooseFolder", { app: "media", path: "films", on: false });
  await ann.call("backUp"); let s = await settled(ann);
  assert.deepEqual(s.apps.find((a) => a.name === "media"), { name: "media", on: true, problems: [], skipped: ["films"] });
  const id = s.places[0].id, snapshot = (await ann.call("snapshots", { id })).snapshots.find((x) => x.app === "media").id;
  await ann.call("restore", { id, snapshot }); s = await settled(ann);
  assert.deepEqual(readdirSync(s.last.result.path, { recursive: true }).sort(), ["config", "config/settings.xml"]);
});
test("trouble and its end are sent, and one not delivered is sent again", async () => {
  const got = []; let up = true;
  const hook = http.createServer(async (req, res) => { let b = ""; for await (const d of req) b += d; if (up) got.push(JSON.parse(b)); res.writeHead(up ? 200 : 500).end(); });
  await new Promise((r) => hook.listen(0, "127.0.0.1", r)); const url = `http://127.0.0.1:${hook.address().port}/`;
  try {
    up = false; assert.match((await ann.call("alerts", { kind: "webhook", url })).error, /not taken/); up = true;
    assert.equal((await ann.call("alerts", { kind: "webhook", url })).status, 200); assert.equal(got.length, 1);
    const id = ann.box.settings.value.places[0].id, saved = ann.box.state.value.places[id].saved;
    ann.box.state.change((s) => { s.places[id].saved -= 3 * 86400e3; });
    up = false; await ann.box.alert(); assert.ok((await ann.call("status")).alerts.error);
    up = true; await ann.box.alert(); await ann.box.alert(); assert.equal(got.length, 2); assert.match(got[1].message, /Bob has had no new backup for 3 days/);
    ann.box.state.change((s) => { s.places[id].saved = saved; }); await ann.box.alert(); assert.equal(got.length, 3); assert.equal(got[2].ok, true);
  } finally { hook.close(); hook.closeAllConnections(); }
});
test("a friend's box that goes quiet is noticed by the one who keeps its backup", async () => {
  assert.deepEqual(bob.box.keep.issues(), []);
  assert.match(bob.box.keep.issues(Date.now() + 4 * 86400e3)[0].text, /Ann's box has sent no backup for [34] days/);
});
test("deleting a person's backup needs their name", async () => {
  const { people } = await bob.call("status");
  assert.match((await bob.call("removePerson", { id: people[0].id, name: "" })).error, /exactly/);
  assert.equal((await bob.call("removePerson", { id: people[0].id, name: "Ann" })).status, 200);
  assert.equal((await bob.call("status")).people.length, 0);
});
