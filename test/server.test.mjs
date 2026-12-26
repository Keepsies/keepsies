// The box as a browser sees it, without a node.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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
  assert.equal((await ann.call("addPlace", { invitation })).status, 200);
  let s = await settled(ann); assert.ok(s.places[0].saved, JSON.stringify(s.places)); assert.equal(s.safety.level, "started");
  await ann.call("check", { id: s.places[0].id }); s = await settled(ann); assert.equal(s.safety.level, "one");
  const { snapshots } = await ann.call("snapshots", { id: s.places[0].id });
  assert.deepEqual(snapshots.map((x) => x.app).sort(), ["_box", "notes"]);
  for (const x of snapshots) { await ann.call("restore", { id: s.places[0].id, snapshot: x.id }); s = await settled(ann); assert.equal(s.last.ok, true, s.last.error);
    const files = readdirSync(s.last.result.path, { recursive: true }); assert.ok(files.some((f) => f.endsWith(x.app === "notes" ? "a.txt" : "settings.json")), files.join()); }
  assert.equal(readFileSync(join(root, "ann/apps/notes/a.txt"), "utf8"), "remember");
});
test("the switch needs its token, and only its token", async () => {
  const { power } = await ann.call("status");
  assert.equal((await ann.call("power/switch", { on: true })).status, 401);
  assert.deepEqual(await ann.call("power/switch", { on: true }, { authorization: `Bearer ${power.switchToken}`, cookie: "" }), { status: 200, allowed: true, why: "switch" });
});
test("deleting a person's backup needs their name", async () => {
  const { people } = await bob.call("status");
  assert.match((await bob.call("removePerson", { id: people[0].id, name: "" })).error, /exactly/);
  assert.equal((await bob.call("removePerson", { id: people[0].id, name: "Ann" })).status, 200);
  assert.equal((await bob.call("status")).people.length, 0);
});
