// The box as a browser sees it, without a node.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Box } from "../src/box.mjs";
import { serve } from "../src/server.mjs";
import { existsSync } from "node:fs";
import { Pinned } from "../src/pinned.mjs";
import { Release } from "../src/web/loader.mjs";
import { standIn, town } from "./town.mjs";
const HEARTH = process.env.HEARTH ?? "/usr/local/lib/node_modules/@hearthnet/hearth", SDK = join(HEARTH, "vendor/lattice-sdk.js"), sdk = existsSync(SDK) ? await import(SDK) : null, world = new Map(), ends = [];
const root = mkdtempSync(join(tmpdir(), "box-")), boxes = [], net = town(root);
// In place of the tunnel: it says where it is reached, as cloudflared does, and stays.
const tunnel = join(root, "tunnel"); writeFileSync(tunnel, "#!/bin/sh\necho \"INF |  https://quiet-river-7.trycloudflare.com  |\"\nexec sleep 600\n"); chmodSync(tunnel, 0o755);
// In place of the doors between a person's machines: where machine n of a key answers.
const homes = new Map(), atHome = async (b) => { await b.box.home(); homes.set(`${b.box.settings.value.recoveryKey}/${b.box.machines.n}`, b.box.homeURL); };
async function make(name, more = {}) {
  const apps = join(root, name, "apps"), disk = join(root, name, "disk"); mkdirSync(join(apps, "notes"), { recursive: true }); mkdirSync(disk, { recursive: true }); writeFileSync(join(apps, "notes/a.txt"), "remember");
  // In place of its node: one that holds and serves what it is told, as a node's operator API does.
  const node = sdk && await standIn(sdk, world, ends), said = [];
  const box = new Box({ data: join(root, name, "data"), apps, disk, webPort: 9, reach: async (n, key) => homes.get(`${key}/${n}`) ?? "http://127.0.0.1:9", ...more, programs: { cloudflared: tunnel }, withNode: false, log: (l) => said.push(l), ledger: { open: (more.net ?? net).open, every: 200, ...(node && { hearth: HEARTH, read: node.read, files: (sdk) => new Pinned({ url: node.url, authorization: "Bearer it", sdk }) }) } }); await box.start(); clearTimeout(box.soon);
  const page = serve(box), keep = box.storage.keeper.listener(), web = box.storage.web(); ends.push(() => { web.closeAllConnections(); web.close(); }); await Promise.all([page, keep, web].map((x) => new Promise((r) => x.listen(0, "127.0.0.1", r))));
  const url = `http://127.0.0.1:${page.address().port}`; let cookie = "";
  const call = async (path, args = {}, headers = {}) => { const r = await fetch(`${url}/api/${path}`, { method: "POST", headers: { "content-type": "application/json", cookie, ...headers }, body: JSON.stringify(args) }); if (r.headers.get("set-cookie")) cookie = r.headers.get("set-cookie").split(";")[0]; return { status: r.status, ...(await r.json()) }; };
  clearInterval(box.timer); clearTimeout(box.soon); // a test says when a box looks for work: one that did so by the clock while all is being stopped would wait a quarter of an hour for keepers that are gone
  boxes.push({ box, page, keep }); return { box, call, url, node, said, webURL: `http://127.0.0.1:${web.address().port}`, keepURL: `http://127.0.0.1:${keep.address().port}` };
}
const settled = async (b) => { for (let i = 0; i < 400 && (await b.call("status")).busy; i++) await new Promise((r) => setTimeout(r, 50)); return b.call("status"); };
let ann, bob;
before(async () => { [ann, bob] = await Promise.all([make("ann"), make("bob"), ...["x", "y", "z"].map((n) => net.keeper(n))]); });
after(async () => { for (const f of ends) f(); await net.stop(); for (const b of boxes) { await b.box.stop(); for (const s of [b.page, b.keep]) { s.closeAllConnections(); s.close(); } } rmSync(root, { recursive: true, force: true }); });

test("nothing but pairing answers a stranger, and it needs the code the box shows", async () => {
  assert.equal((await ann.call("status")).status, 401);
  assert.equal((await fetch(`${ann.url}/node/status`)).status, 401);
  assert.equal((await ann.call("pair", { code: "0" })).status, 401); assert.equal((await ann.call("pair", {})).status, 401);
  assert.match(ann.said.join("\n"), new RegExp(`Pairing code: ${ann.box.code}`), "the code is in the box's log");
  for (const b of [ann, bob]) assert.equal((await b.call("pair", { code: b.box.code, device: "a laptop", name: b === ann ? "Ann" : "Bob" })).status, 200);
  assert.equal((await ann.call("status")).name, "Ann");
});
test("each device is paired once with a code that works once, is remembered across a restart of the page, and can be removed", async () => {
  const phone = async (name, args = {}, cookie = "") => { const r = await fetch(`${ann.url}/api/${name}`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(args) }); return { status: r.status, cookie: r.headers.get("set-cookie")?.split(";")[0] ?? cookie, ...(await r.json()) }; };
  const { code } = await ann.call("pairCode"); assert.equal(code, ann.box.code, "a paired device reads out the code for the next");
  const p = await phone("pair", { code, device: "a phone", name: "Mallory's" }); assert.equal(p.status, 200); assert.equal((await phone("status", {}, p.cookie)).name, "Ann", "only the first device names the box");
  assert.equal((await phone("pair", { code, device: "another" })).status, 401, "the code was used up"); assert.notEqual(ann.box.code, code);
  assert.deepEqual((await ann.call("status")).devices.map((d) => d.name), ["a laptop", "a phone"]); assert.ok(!JSON.stringify(await ann.call("status")).includes(p.cookie.slice(-20)), "and no secret is shown");
  assert.ok(ann.box.signedIn(p.cookie.slice(4)) && !ann.box.signedIn(p.cookie.slice(4, -1) + "x") && !ann.box.signedIn(""));
  await ann.call("unpair", { id: (await ann.call("status")).devices[1].id }); assert.equal((await phone("status", {}, p.cookie)).status, 401); assert.equal((await ann.call("status")).status, 200);
});
test("a page only its own machine can reach is open to that machine with no code, and still answers to no other name or site", async () => {
  const dee = await make("dee", { local: true }), ask = (name, headers = {}) => fetch(`${dee.url}/api/${name}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: "{}" });
  assert.deepEqual(await (await ask("hello")).json(), { name: "My machine", setUp: false, local: true });
  const named = await new Promise((done) => http.request(`${dee.url}/api/status`, { method: "POST", headers: { host: "evil.example", "content-type": "application/json" } }, (r) => { r.resume(); done(r.statusCode); }).end("{}"));
  assert.equal(named, 403, "another name pointed at this machine"); assert.equal((await ask("status", { origin: "https://evil.example" })).status, 403); assert.equal((await ask("status")).status, 200);
  assert.equal((await dee.call("enter")).status, 200); assert.equal((await dee.call("status")).status, 200); assert.equal((await dee.call("hello")).setUp, true);
  await dee.call("makeKey"); assert.ok(dee.box.settings.value.recoveryKey); assert.equal((await dee.call("showKey", {})).key, dee.box.settings.value.recoveryKey);
  assert.equal((await ann.call("enter", {}, { cookie: "" })).status, 401, "a box the network can reach asks each device to pair");
});
test("another site's page cannot act, and no file outside the page is served", async () => {
  assert.equal((await ann.call("backUp", {}, { origin: "http://evil.example" })).status, 403);
  assert.equal((await fetch(`${ann.url}/..%2fbox.mjs`)).status, 404);
  assert.equal((await ann.call("constructor")).status, 404);
});
test("a backup to the network, a restore and a fire drill, all from the page", async () => {
  assert.match((await ann.call("useNetwork")).error, /your key first/);
  const { key } = await ann.call("makeKey"); assert.match((await ann.call("confirmKey", { end: "zoo zoo" })).error, /last two/);
  assert.equal((await ann.call("confirmKey", { end: key.split(" ").slice(-2).join(" ") })).status, 200); assert.equal((await ann.call("useNetwork")).status, 200); assert.match((await ann.call("useNetwork", { ahead: 0 })).error, /at least 1/); assert.match((await ann.call("useNetwork", { kept: null })).error, /whole number/); assert.equal((await ann.call("useNetwork", { ahead: 90000 })).status, 200); await ann.call("useNetwork"); assert.equal((await ann.call("status")).storage.ahead, 90000, "kept unless changed"); assert.equal((await ann.call("useNetwork", { away: 5000, lateDays: 0, kept: 30 })).status, 200); assert.equal(ann.box.storage.network.away, 5000); assert.equal(ann.box.storage.network.lateDays, 0); await ann.box.tick();
  let s = await ann.call("status"); assert.equal(s.places[0].saved, undefined, "nothing is sent before it is started"); assert.equal(ann.box.backup.due(), null); assert.equal(s.storage.hireable, 3);
  await ann.call("backUp"); s = await settled(ann); assert.equal(s.places[0].error.kind, "coin"); assert.equal(s.safety.level, "trouble"); assert.match(s.safety.reasons.join(), /Not enough coin/);
  net.give(s.storage.address, 1000); await ann.call("backUp"); s = await settled(ann); assert.ok(s.places[0].saved, JSON.stringify(s.places)); assert.equal(s.safety.level, "started"); assert.equal(s.storage.keepers.length, 3);
  await ann.call("check", { id: s.places[0].id }); s = await settled(ann); assert.equal(s.safety.level, "safe", JSON.stringify(s.safety));
  const { snapshots } = await ann.call("snapshots", { id: s.places[0].id });
  assert.deepEqual(snapshots.map((x) => x.app).sort(), ["_box", "notes"]);
  for (const x of snapshots) { await ann.call("restore", { id: s.places[0].id, snapshot: x.id }); s = await settled(ann); assert.equal(s.last.ok, true, s.last.error);
    const files = readdirSync(s.last.result.path, { recursive: true }); assert.ok(files.some((f) => f.endsWith(x.app === "notes" ? "a.txt" : "settings.json")), files.join()); }
  assert.equal(readFileSync(join(root, "ann/apps/notes/a.txt"), "utf8"), "remember");
  assert.match((await ann.call("drill", { id: s.places[0].id, key: "legal winner thank year wave sausage worth useful legal winner thank yellow" })).error, /not this machine's key/);
  assert.match((await ann.call("drill", { id: s.places[0].id, key: key.replace(/^\w+/, "keepsies") })).error, /"keepsies" is not a word/, "a misspelt word is said to be one");
  await ann.call("drill", { id: s.places[0].id, key: key.toUpperCase() }); s = await settled(ann); assert.equal(s.last.ok, true, s.last.error);
  assert.deepEqual([s.places[0].drill.apps.sort(), s.places[0].drill.failed, s.places[0].drill.gaps], [["This machine's settings", "notes"], [], []]);
});
test("a lost box comes back from the network with only the key on paper", async () => {
  const key = ann.box.settings.value.recoveryKey, fresh = await make("ann2"); await fresh.call("pair", { code: fresh.box.code });
  await fresh.call("useKey", { key: key.toLowerCase().replaceAll("-", " ") }); await fresh.call("useNetwork"); await fresh.call("find"); let s = await settled(fresh); assert.equal(s.last.result, 3, s.last.error);
  const id = s.places[0].id, { snapshots } = await fresh.call("snapshots", { id }); await fresh.call("restore", { id, snapshot: snapshots.find((x) => x.app === "notes").id }); s = await settled(fresh); assert.equal(readFileSync(join(s.last.result.path, "a.txt"), "utf8"), "remember");
});
test("a machine given the key of a lost one finds its backup by itself, says how recent it is, and gives a file back before it has one of its own", async () => {
  const key = ann.box.settings.value.recoveryKey, heir = await make("heir", { local: true, reach: async () => "http://127.0.0.1:9" }); assert.equal((await heir.call("join", { key })).first, true);
  { const { old } = await heir.call("status"); assert.ok(old && !("at" in old), "it says it is looking"); } await heir.box.tick(); let s = await settled(heir);
  assert.equal(s.last.what, "find"); assert.equal(s.old.found, 3, s.last.error); assert.ok(s.old.backups > 0 && s.old.apps.includes("notes"), JSON.stringify(s.old)); assert.equal(s.started, false); assert.equal(s.safety.level, "none", "found is not backed up");
  const id = s.places[0].id, { snapshots } = await heir.call("snapshots", { id }); assert.equal(s.old.newest, snapshots[0].time);
  await heir.call("restore", { id, snapshot: snapshots.find((x) => x.app === "notes").id }); s = await settled(heir); assert.equal(readFileSync(join(s.last.result.path, "a.txt"), "utf8"), "remember");
});
test("a search for an old backup that fails waits an hour, and never holds up the first backup", async (t) => {
  const key = ann.box.settings.value.recoveryKey, heir = await make("heir2", { local: true, reach: async () => "http://127.0.0.1:9" }); await heir.call("join", { key });
  let reads = 0; const { backup } = heir.box; t.mock.method(backup, "snapshots", async () => { reads++; throw new Error("Too many keepers are away."); });
  for (let i = 0; i < 3; i++) { await heir.box.tick(); await settled(heir); } assert.equal(reads, 1); let s = await heir.call("status"); assert.match(s.old.error, /are away/);
  heir.box.state.change((st) => { st.old.at -= 3600_000; }); await heir.box.tick(); await settled(heir); assert.equal(reads, 2, "an hour later it looks again");
  heir.box.state.change((st) => { st.old.at = 0; }); heir.box.settings.change((st) => { st.started = true; }); await heir.box.tick(); s = await settled(heir); assert.equal(s.last.what, "backup");
});
test("a backup begun anew while those that keep the old one are away: the old one can be read beside it when they are back, and the next machine finds one backup", async () => {
  const old = town(root), far = { local: true, net: old, reach: async () => "http://127.0.0.1:9" }, app = (b, text) => writeFileSync(join(b.box.backup.sources().get("notes"), "a.txt"), text); ends.push(() => old.stop());
  const first = await Promise.all(["o1", "o2", "o3", "o4", "o5"].map((n) => old.keeper(n))), lost = await make("lost", far), { key } = await lost.call("makeKey"), backUp = async (b) => { old.give((await b.call("status")).storage.address, 1000); await b.call("backUp"); const s = await settled(b); assert.ok(s.places[0].saved && !s.places[0].error, JSON.stringify(s.places)); return s; };
  await lost.call("confirmKey", { end: key.split(" ").slice(-2).join(" ") }); await lost.call("useNetwork"); await lost.box.storage.tick(); app(lost, "before"); let s = await backUp(lost);
  const at = first.map((k) => [k.id, old.books.list.get(k.id)]); for (const [id] of at) old.books.list.delete(id); await Promise.all(["n1", "n2", "n3"].map((n) => old.keeper(n)));
  const heir = await make("after", far); await heir.call("join", { key }); await heir.box.tick(); s = await settled(heir); assert.equal(s.old.found, 0); app(heir, "after");
  s = await backUp(heir); assert.equal(s.storage.keepers.length, 3);
  // One of them alone is not enough to read it, and harms nothing; with all of them it is there beside this machine's own, which still has only its own keepers.
  const look = async () => { heir.box.lookedApart = 0; await heir.box.tick(); await heir.box.looking; await settled(heir); return heir.call("status"); }, coin = (b) => b.box.storage.members.value.members;
  old.books.list.set(...at[0]); await look(); let timer; s = await Promise.race([backUp(heir), new Promise((_, no) => { timer = setTimeout(() => no(new Error("one old keeper that is back holds the backup up")), 20_000); })]); clearTimeout(timer); assert.equal(s.storage.keepers.length, 3); assert.equal(s.old.backups, 0);
  for (const [id, e] of at) old.books.list.set(id, e); s = await look(); assert.ok(s.old.apart && s.old.backups > 0, JSON.stringify(s.old)); s = await backUp(heir); assert.deepEqual(Object.keys(coin(heir)).filter((id) => at.some(([x]) => x === id)), []);
  const { found } = await heir.call("seek", { name: "a.txt" }), got = new Set(); for (const v of found[0].versions) { await heir.call("getBack", { app: "notes", path: "a.txt", id: v.id }); await heir.box.back.job; const r = await fetch(`${heir.url}/back/${heir.box.back.view().id}`); got.add(await r.text()); } assert.deepEqual(got, new Set(["before", "after"]));
  await heir.call("check", { id: s.places[0].id }); s = await settled(heir); assert.equal(s.last.ok, true, s.last.error); assert.ok(s.old.apart, "found once, it stays");
  // More to keep takes more room, of its own keepers alone: nothing is asked of the old ones, whose accounts would grow and be used up. So too when its own were all given up after a long time away.
  const rooms = () => first.map(({ k }) => Object.values(k.accounts).map((a) => a.room)), was = rooms(), mine = Object.keys(coin(heir)).sort(); writeFileSync(join(heir.box.backup.sources().get("notes"), "big"), randomBytes(8e6)); await backUp(heir); s = await backUp(heir); assert.deepEqual(rooms(), was); assert.ok(s.storage.before.blocks > 0);
  for (const id of mine) heir.box.storage.network.drop(id, "away too long"); await backUp(heir); assert.deepEqual(Object.keys(coin(heir)).sort(), mine); assert.deepEqual(rooms(), was);
  // Opened again after a restart. With too few there, what was known of it stays.
  heir.box.storage.closeApart(); for (const [id] of at.slice(1)) old.books.list.delete(id); s = await look(); assert.equal(s.storage.before, null); assert.ok(s.old.apart && s.old.backups > 0); for (const [id, e] of at) old.books.list.set(id, e); assert.ok((await look()).storage.before);
  // To the next machine with the key both are one.
  const next = await make("next", far); await next.call("join", { key }); await next.box.tick(); await settled(next);
  { const b = next, id = (await b.call("status")).places[0].id, seen = new Set(); for (const x of (await b.call("snapshots", { id })).snapshots.filter((x) => x.app === "notes")) { await b.call("restore", { id, snapshot: x.id }); s = await settled(b); assert.equal(s.last.ok, true, s.last.error); seen.add(readFileSync(join(s.last.result.path, "a.txt"), "utf8")); } assert.deepEqual(seen, new Set(["before", "after"])); }
});
test("a machine that can go on from the old backup after all does, and takes the rest of those that keep it when they are back", async () => {
  const old = town(root), far = { local: true, net: old, reach: async () => "http://127.0.0.1:9" }, pay = async (b) => old.give((await b.call("status")).storage.address, 1000); ends.push(() => old.stop());
  const all = await Promise.all(["p1", "p2", "p3", "p4", "p5"].map((n) => old.keeper(n))), lost = await make("lost2", far), { key } = await lost.call("makeKey"); await lost.call("confirmKey", { end: key.split(" ").slice(-2).join(" ") }); await lost.call("useNetwork"); await lost.box.storage.tick(); await pay(lost); await lost.call("backUp"); let s = await settled(lost); assert.equal(s.last.ok, true, s.last.error);
  const at = all.map((k) => [k.id, old.books.list.get(k.id)]), back = (n) => { for (const [id, e] of at.slice(0, n)) old.books.list.set(id, e); }; for (const [id] of at) old.books.list.delete(id);
  const heir = await make("after2", far); await heir.call("join", { key }); await heir.call("useDisk"); await heir.box.tick(); await settled(heir); await pay(heir); await heir.call("backUp"); s = await settled(heir); assert.ok(s.places.find((p) => p.kind === "disk").saved, JSON.stringify(s.places));
  // One of the five is not enough to read it. That is no loss while the others are not found.
  const part = await make("after3", { ...far, net: old }); back(1); await part.call("join", { key }); await part.box.storage.tick(); await part.box.storage.find(); const net = () => part.box.settings.value.places.find((p) => p.kind === "network");
  part.box.state.change((x) => { (x.places[net().id] ??= {}).saved = Date.now() - 1000; }); await part.box.backup.check(net()); let p = part.box.state.value.places[net().id]; assert.equal(p.damage?.of, 5, JSON.stringify(p)); assert.match(part.box.backup.issues().map((x) => x.text).join(), /^Only 1 of at least 5 machines/);
  await assert.rejects(part.box.backup.restic(net(), ["no-such-command"]), { kind: "failed" }); // another fault is no matter of who is found
  // It stays until a check is good, whatever is saved meanwhile; and a proven loss from before is not made less by it.
  part.box.state.change((x) => { x.places[net().id].saved = Date.now(); delete x.places[net().id].error; }); assert.equal(part.box.backup.safety().level, "trouble"); part.box.state.change((x) => { x.places[net().id].damage = { message: "x", at: 1 }; });
  old.books.list.delete(at[0][0]); for (const k of Object.keys(part.box.storage.network.members)) if (k !== at[0][0]) part.box.storage.members.change((m) => { delete m.members[k]; }); await part.box.backup.check(net()); assert.match(part.box.backup.issues().map((x) => x.text).join(), /^Part of your backup on the network can no longer be read/);
  back(5); await part.box.backup.check(net()); await part.box.backup.check(net()); p = part.box.state.value.places[net().id]; assert.ok(p.checked && !p.damage, JSON.stringify(p));
  for (const [id] of at) old.books.list.delete(id);
  back(3); heir.box.lookedApart = 0; await heir.box.tick(); await heir.box.looking; await settled(heir); await heir.call("backUp"); s = await settled(heir); assert.equal(s.storage.keepers.length, 3); assert.ok(s.old.joined && !s.old.apart); assert.equal(s.storage.before, null);
  back(5); await heir.call("backUp"); s = await settled(heir); assert.equal(s.storage.keepers.length, 5); assert.ok(s.places.find((p) => p.kind === "network").saved);
});
test("a machine that finds no backup with its key says so", async () => {
  const none = await make("none", { local: true, reach: async () => "http://127.0.0.1:9" }); await none.call("join", { key: "letter advice cage absurd amount doctor acoustic avoid letter advice cage above" }); await none.box.tick();
  const s = await settled(none); assert.equal(s.last.ok, true, s.last.error); assert.equal(s.old.found, 0); assert.ok(s.old.at > 0);
});
test("a box offers room, burns kindling for its name, is hired, and what it earns reaches its owner", async () => {
  const { key } = await bob.call("makeKey"); await bob.call("confirmKey", { end: key.split(" ").slice(-2).join(" ") }); await bob.call("name", { name: "Bob" }); assert.equal((await bob.call("reach", { address: bob.keepURL })).status, 200);
  assert.match((await bob.call("offer", { on: true, gigabytes: 1e9, rate: 1 })).error, /at most/); assert.equal((await bob.call("offer", { on: true, gigabytes: 1, rate: 1 })).status, 200); assert.match((await bob.call("offer", { on: true, gigabytes: 1, rate: 1, answer: 1.5 })).error, /Blocks this machine.*whole number/); assert.match((await bob.call("offer", { on: true, gigabytes: 1, rate: 1, owed: -1 })).error, /at least 0/); assert.equal((await bob.call("offer", { on: true, gigabytes: 1, rate: 1, collect: 25 })).status, 200); assert.equal((await bob.call("offer", { on: true, gigabytes: 1, rate: 1 })).status, 200); assert.equal((await bob.call("status")).choices.keeper.find((c) => c.name === "collect").value, 25, "kept unless changed");
  const st = bob.box.storage, tick = async () => { while (st.ticking) await new Promise((r) => setTimeout(r, 10)); st.at = {}; await st.tick(); }; await tick(); net.give(st.purse.address, 100); await tick(); await tick();
  assert.equal(net.has("m", st.earner.address), 20, "it is lent coin for its fees"); assert.ok(net.books.list.has(st.earner.address));
  net.give(st.earner.address, 60, net.KINDLING); assert.equal((await bob.call("burn", { amount: 50 })).status, 200); await tick(); let s = await bob.call("status"); assert.equal(s.storage.keep.burned, 50); assert.ok(s.storage.keep.listed);
  // One of Ann's keepers is gone: Bob is the only other there is.
  const [gone] = net.keepers; await gone.stop(); net.books.list.delete(gone.id); ann.box.storage.members.change((m) => { m.members[gone.id].seen -= 4 * 1440; }); ann.box.storage.at = {}; await ann.box.tick(); s = await settled(ann);
  assert.ok(s.storage.keepers.some((k) => k.id === st.earner.address), JSON.stringify(s.storage)); assert.ok(s.last.result.short > 0, "one only just hired takes nothing yet"); assert.equal(s.storage.bears, null); await tick();
  ann.box.storage.at = {}; await ann.box.tick(); s = await settled(ann); assert.equal(s.last.what, "mend", "tried again by itself, an hour on"); assert.ok(s.last.result.made > 0); assert.equal(s.last.result.short, 0); assert.equal(s.storage.bears, 1, "any one of three"); { const m = ann.box.storage.members.value.members, one = Object.keys(m)[0]; ann.box.storage.members.change((x) => { delete x.members[one]; }); assert.equal((await ann.call("status")).storage.bears, null, "counted for others than keep it now"); assert.equal(ann.box.storage.mend, true); ann.box.storage.members.change((x) => { x.members[one] = m[one]; }); assert.equal((await ann.call("status")).storage.bears, 1); }
  const [id] = Object.keys(st.keeper.accounts), was = net.has("m", st.purse.address); st.keeper.state.change((x) => { x.accounts[id].billed = 40; x.accounts[id].since -= 8 * 1440; }); net.give(st.keeper.accounts[id].address, 50); net.give(st.earner.address, 200);
  await tick(); await st.tick(); await tick(); assert.equal(net.has("m", st.purse.address), was + 39); await tick(); assert.equal(st.keeper.accounts[id].taken, 40); assert.ok(st.keeper.view(id).credit >= 10, "what was not used up is still the owner's"); assert.equal(net.has("m", st.purse.address), was + 39, "nothing is fetched twice");
});
test("a box publishes a folder, another box's node holds and serves it for coin, and a withdrawn one goes when its coin runs out", { skip: !sdk && "no Lattice SDK here" }, async () => {
  const st = bob.box.storage, pub = ann.box.storage, look = async (b) => { const x = b.box.storage; while (x.ticking) await new Promise((r) => setTimeout(r, 10)); x.at = {}; await x.tick(); await x.host.busy; };
  assert.match((await ann.call("deliver", { on: true, gigabytes: 1, address: "https://a.example" })).error, /Offer room first/); assert.match((await bob.call("deliver", { on: true, gigabytes: 1, address: "files.example" })).error, /https/); assert.match((await bob.call("deliver", { on: true, gigabytes: 1e9, address: bob.webURL })).error, /at most/);
  assert.equal((await fetch(`${bob.webURL}/volumes/x`)).status, 503, "nothing of the node is reached before its owner says so");
  assert.equal((await bob.call("deliver", { on: true, gigabytes: 1, address: bob.webURL })).status, 200); await look(bob); assert.deepEqual(net.books.list.get(st.earner.address).web, { at: bob.webURL }, "its list entry says where");
  mkdirSync(join(root, "ann/apps/notes/site")); writeFileSync(join(root, "ann/apps/notes/site/index.html"), "<p>hello</p>"); writeFileSync(join(root, "ann/apps/notes/site/big.bin"), Buffer.alloc(1_500_000, 7));
  assert.match((await ann.call("publish", { app: "notes", path: "../notes", budget: 1 })).error, /No such folder/); assert.match((await ann.call("publish", { app: "notes", path: "site", budget: 0 })).error, /above nothing/); assert.match((await ann.call("publish", { app: "notes", path: "site", budget: 1, mirrors: 0 })).error, /at least 1/);
  assert.equal((await ann.call("publish", { app: "notes", path: "site", budget: 0.01, mirrors: 1 })).status, 200); let s = await settled(ann); assert.equal(s.last.ok, true, s.last.error); const rel = s.last.result.root;
  assert.ok(ann.node.pins.has(rel), "it is on the publisher's own node"); for (const [c, b] of ann.node.pins) world.set(c, b); // what the network would find there
  net.give(pub.purse.address, 1000); await look(ann); await look(bob); await look(bob); await look(ann); s = await ann.call("status");
  assert.equal(s.storage.published[0].name, "notes/site"); assert.equal(s.storage.published[0].keepers[0].at, bob.webURL); assert.ok(s.storage.published[0].keepers[0].speed > 0, JSON.stringify([s.storage.published, ann.said.slice(-3), bob.said.slice(-3)]));
  assert.ok(bob.node.pins.has(rel)); assert.ok(bob.node.shares[`keepsies-${rel}`].weight > 0, "and has a part of the line for what is given for serving");
  const r = await new Release({ sdk, root: rel, nodes: [`http://127.0.0.1:${(await new Promise((done) => { const x = http.createServer((q, a) => a.end(JSON.stringify({ webAddresses: [bob.webURL] }))).listen(0, "127.0.0.1", () => done(x)); ends.push(() => x.close()); })).address().port}`] }).open();
  assert.equal(new TextDecoder().decode((await r.get("index.html")).bytes), "<p>hello</p>"); assert.equal((await r.get("big.bin")).bytes.length, 1_500_000); assert.equal((await bob.call("status")).storage.keep.web.releases, 1);
  assert.equal((await ann.call("withdraw", { root: rel })).status, 200); assert.ok(!ann.node.pins.has(rel)); assert.deepEqual((await ann.call("status")).storage.published, []);
  net.books.height += 30 * 1440; await look(bob); assert.ok(!bob.node.pins.has(rel), "what is no longer paid for is let go"); assert.equal(Object.keys(bob.node.shares).length, 0);
  assert.equal((await bob.call("deliver", { on: false })).status, 200); await look(bob); assert.equal(net.books.list.get(st.earner.address).web, undefined);
});
test("a machine with no coin mines what its first backup costs, and the backup then starts by itself", async () => {
  const gil = await make("gil", { local: true }), st = gil.box.storage, tick = async () => { st.at = {}; while (st.ticking) await new Promise((r) => setTimeout(r, 10)); await st.tick(); };
  st.mines = true; await Promise.all(["p", "q", "r"].map((n) => net.keeper(n))); await gil.call("enter"); const { key } = await gil.call("makeKey"); await gil.call("confirmKey", { end: key.split(" ").slice(-2).join(" ") }); await gil.call("useNetwork");
  await tick(); assert.equal(st.short(), 0, "nothing is mined before its owner started a backup"); await gil.call("backUp"); let v = await settled(gil);
  assert.equal(v.places[0].error.kind, "earning"); assert.match(v.places[0].error.message, /nothing is needed from you/);
  await tick(); st.at = {}; await tick(); v = await gil.call("status"); assert.deepEqual([v.safety.level, v.safety.reasons, v.storage.late], ["none", [], false], "its owner sees no alarm while that is new"); const need = st.short(); assert.ok(need > 0); await gil.box.tick(); assert.equal(gil.box.busy, null, "it is not tried again while the coin is missing");
  // Sharing meanwhile waits for that coin, which is no trouble; anything else that stops it is.
  const sharing = async (address) => { await gil.call("reach", { address }); await tick(); const { waits, trouble } = (await gil.call("status")).storage.keep; return { waits, trouble }; };
  await gil.call("offer", { on: true, gigabytes: 1, rate: 1 }); const publish = st.earner.publish; st.earner.publish = async () => { throw Object.assign(new Error("It takes 5 coin and there is 0."), { kind: "coin" }); }; assert.deepEqual(await sharing(gil.keepURL), { waits: true, trouble: false }, st.seen.keeping); st.list.push({ id: st.earner.address, burned: 0 }); assert.equal(st.waits, false, "one that is on the list and cannot pay to stay there is in trouble"); st.list.pop(); assert.equal(st.waits, true); gil.box.settings.change((x) => { x.offer.on = false; }); assert.equal(st.waits, false, "nor does one that shares no more"); await gil.call("offer", { on: false }); assert.deepEqual(await sharing(gil.keepURL), { waits: false, trouble: false }, "nothing waits once it is off"); assert.equal(st.seen.keeping, undefined); await gil.call("offer", { on: true, gigabytes: 1, rate: 1 }); st.earner.publish = publish; assert.deepEqual(await sharing(""), { waits: false, trouble: true }, st.seen.keeping); await gil.call("offer", { on: false }); await tick();
  // Earning that does not help: told once, with the reason, whatever is tried in between, and solved only when it is.
  const told = [], hook = http.createServer(async (q, r) => { let x = ""; for await (const c of q) x += c; told.push(`${q.headers.title ?? ""} ${x}`); r.end("{}"); }); await new Promise((r) => hook.listen(0, "127.0.0.1", r)); ends.push(() => hook.close());
  gil.box.settings.change((x) => { x.alerts = { kind: "ntfy", url: `http://127.0.0.1:${hook.address().port}/x` }; }); st.why = () => "Its miner stops: no such file."; const now = Date.now();
  await gil.box.alert(now); assert.deepEqual(told, []); await gil.call("backUp"); await settled(gil); await tick(); gil.box.state.change((x) => { x.shortSince -= 25 * 3600_000; }); await tick(); await gil.box.alert(now); await gil.call("backUp"); await settled(gil); await gil.box.alert(now + 3600_000);
  assert.equal(told.length, 1, told.join("\n")); assert.match(told[0], /has not earned enough.*needs \d+ more.*no such file/); v = await gil.call("status"); assert.equal(v.safety.level, "trouble"); assert.ok(!/nothing is needed/.test(v.safety.reasons.join()));
  net.give(st.purse.address, need); st.at = {}; await gil.box.tick(); await gil.box.tick(); assert.equal(gil.box.busy?.what, "backup", "it starts with no click once the coin is there"); v = await settled(gil); assert.ok(v.places[0].saved, JSON.stringify(v.places)); await tick(); await gil.box.alert(); assert.equal(told.length, 2); assert.match(told[1], /solved|No longer/);
  // Trouble with the space it shares is told, but says nothing against its owner's own files.
  const level = (await gil.call("status")).safety.level; assert.notEqual(level, "trouble"); assert.equal((await gil.call("offer", { on: true, gigabytes: 1, rate: 1 })).status, 200); await tick(); v = await gil.call("status"); assert.deepEqual([v.safety.level, v.safety.reasons], [level, []]); assert.match(v.storage.errors.keeping, /still connecting/);
  await gil.box.alert(now); await gil.box.alert(now + 50 * 3600_000); assert.match(told.slice(2).join(), /Sharing space: .*still connecting/); await gil.call("offer", { on: false });
  gil.box.settings.change((x) => { x.low *= 1e9; }); await tick(); assert.ok(st.short() > 0, "it mines again when the coin would not last as long as its owner wants"); gil.box.settings.change((x) => { x.workThreads = 0; }); assert.equal(st.short(), 0, "and never when its owner said so");
});
test("a machine that shares works for its name by itself, and nothing of its owner's is ever burned", async () => {
  const own = join(root, "named"); mkdirSync(own); const books = town(own); ends.push(() => books.stop()); await books.keeper("x"); let ida = await make("ida", { local: true, net: books }), st = ida.box.storage; st.mines = true;
  const { key } = await ida.call("makeKey"); await ida.call("confirmKey", { end: key.split(" ").slice(-2).join(" ") }); await ida.call("reach", { address: ida.keepURL });
  const have = () => books.has(books.KINDLING, st.earner.address), burned = () => books.has(books.KINDLING, `burned ${st.earner.address}`), sent = (n) => books.give(st.earner.address, n, books.KINDLING), found = (n) => books.give(st.finds, n, books.KINDLING), tick = async () => { while (st.ticking) await new Promise((r) => setTimeout(r, 10)); st.at = {}; await st.tick(); };
  // One that shared before this was said beside the button goes on as it was, also when what its owner asks for is refused.
  await ida.call("offer", { on: true, gigabytes: 2, rate: 1 }); await tick(); books.give(st.purse.address, 1000); sent(60); await tick(); assert.equal(st.work(true), null); found(100); await tick(); assert.deepEqual([have(), burned()], [160, 0]);
  assert.match((await ida.call("share", { on: true, gigabytes: 1e9 })).error, /at most/); assert.equal(st.work(true), null);
  assert.equal((await ida.call("share", { on: true, gigabytes: 2 })).status, 200); assert.equal(st.work(false), null, "not outside the hours its owner set"); assert.equal(st.work(true, false), null, "nor before it has the chains"); const w = st.work(true); assert.deepEqual([w.chain, w.threads], ["Nexus/kindling", 1]);
  found(1000); await tick(); assert.deepEqual([have(), burned()], [160, 999]); await tick(); assert.equal((await ida.call("status")).storage.keep.burned, 999);
  // Its owner's own, sent while it works, while it is off, or mined by its owner; and a moment in which the chain says there is none.
  sent(5000); await tick(); const all = books.has(books.KINDLING, st.earner.address); sent(-all); await tick(); sent(all); await tick(); assert.equal(st.work(true, true, true), null); found(3000); await tick(); assert.deepEqual([have(), burned()], [8160, 999]);
  st.work(true); found(1000); await ida.box.stop(); sent(700); ida = await make("ida", { local: true, net: books }); st = ida.box.storage; st.mines = true; await tick(); assert.deepEqual([have(), burned()], [8860, 1998], "what it earned just before a restart still counts");
  const { free } = st.keeper; assert.ok(st.work(true)); st.keeper.free = () => 0; assert.equal(st.work(true), null, "a full one needs no better name"); st.keeper.free = free; await ida.call("offer", { on: true, gigabytes: 2, rate: 1, nameThreads: 0 }); assert.equal(st.work(true), null, "nor one whose owner says never"); await ida.call("offer", { on: true, gigabytes: 2, rate: 1, nameThreads: 2 }); assert.equal(st.work(true).threads, 2);
  await ida.call("nameWork", { on: false }); assert.equal(st.work(true), null, "its owner stopped that work"); assert.equal((await ida.call("status")).storage.keep.on, true); await ida.call("share", { on: true, gigabytes: 2 }); assert.equal(st.work(true), null, "and it stays so when the room is changed"); await ida.call("nameWork", { on: true }); assert.equal(st.work(true).chain, "Nexus/kindling");
  st.host = null; await ida.call("share", { on: true, gigabytes: 8 }); assert.equal((await ida.call("status")).storage.keep.bytes, 8e9, "all of it is shared when no apps' files can be served");
  await ida.call("share", { on: false }); assert.equal(st.work(true), null);
});
test("how long coin has been short outlives a restart, and a machine whose chains never come is not silent about it", async () => {
  const own = join(root, "far"); mkdirSync(own); const far = await town(own); ends.push(() => far.stop()); await Promise.all(["p", "q", "r"].map((n) => far.keeper(n, 1e9, 1e6))); // blocks of its own, for days of them go by here, and keepers dear enough for a day to cost something
  const more = { local: true, net: far }; let hal = await make("hal", more), st = hal.box.storage; const tick = async () => { st.at = {}; while (st.ticking) await new Promise((r) => setTimeout(r, 10)); await st.tick(); }, since = () => hal.box.state.value.shortSince, error = async () => (await settled(hal)).places[0].error?.kind;
  st.mines = true; await hal.call("enter"); const { key } = await hal.call("makeKey"); await hal.call("confirmKey", { end: key.split(" ").slice(-2).join(" ") }); await hal.call("useNetwork"); await tick();
  await hal.call("backUp"); assert.equal(await error(), "earning"); assert.ok(since(), "a backup that waits starts the clock with no tick of its chains");
  hal.box.settings.change((x) => { x.workThreads = 0; }); await hal.box.tick(); assert.equal(await error(), "coin", "one that may not earn says so at once"); hal.box.settings.change((x) => { x.workThreads = 1; }); await hal.box.tick(); assert.equal(await error(), "earning", "and the other way");
  hal.box.settings.change((x) => { x.low = 1; }); await tick(); const just = st.short(); far.give(st.purse.address, just); await tick(); await tick(); assert.equal(since(), null); assert.ok(st.counted.coin < just, "the keepers are paid"); assert.equal(st.short(), 0, "and it asks for no more than that took"); await hal.box.tick(); assert.equal(await error(), undefined);
  far.give(st.purse.address, -far.has("m", st.purse.address)); far.books.height += 5 * 1440; await tick(); assert.ok(st.short() > 0); assert.ok(since()); hal.box.state.change((x) => { x.shortSince -= 25 * 3600_000; }); const was = since();
  await hal.box.stop(); hal = await make("hal", more); st = hal.box.storage; st.mines = true; await tick(); assert.equal(since(), was, "a restart does not begin it again"); assert.equal(st.late(), true);
  // A payment on its way is at the keepers and in the purse at once, and is no reason to say that all is well.
  const coin = () => far.has("m", st.purse.address), have = (n) => far.give(st.purse.address, n - coin()), began = (n) => hal.box.state.change((x) => { x.shortSince = was; x.shortLeast = n; });
  far.books.height += 3 * 1440; await tick(); const bill = st.need; assert.ok(bill > 0, "the keepers are to be paid again"); hal.box.settings.change((x) => { x.low = x.ahead * 1.2; });
  have(bill); st.at = { round: Date.now() }; await st.tick(); const due = st.short(); assert.ok(due > 0); began(due); st.at = {}; await st.tick(); assert.ok(coin() < bill / 2, "its keepers are paid"); assert.equal(st.short(), 0, "for now it looks as if there were enough"); assert.equal(since(), was, "the clock goes on");
  await tick(); const left = st.short(); assert.ok(left > 0); began(left); far.books.height += 1440; have(coin() + 1000); await tick(); assert.ok(st.short() > left); assert.equal(since(), was, "coin that comes in slower than it goes does not help");
  have(coin() - 500); await tick(); const worse = st.short(); have(coin() + 250); await tick(); assert.ok(st.short() < worse && st.short() > left, `${left} ${st.short()} ${worse}`); assert.equal(since(), was, "nor does a little less than at its worst");
  began(st.short()); have(coin() + 1); await tick(); assert.ok(st.short() > 0); assert.ok(since() > was, "being short by less than ever does");
});
test("machines that hold the same key are one person's: each has its own number and keys, and any shows and manages any other", { skip: !sdk && "no Lattice SDK here" }, async () => {
  const key = ann.box.settings.value.recoveryKey; assert.ok(key && ann.box.settings.value.keyConfirmed); await atHome(ann);
  const eve = await make("eve", { local: true }); await eve.call("name", { name: "Eve's Mac" });
  assert.deepEqual((await eve.call("lookFor", { key: "legal winner thank year wave sausage worth useful legal winner thank yellow" })).machines, [], "another key finds nobody");
  assert.deepEqual((await eve.call("lookFor", { key })).machines, [{ n: 0, name: "Ann" }]);
  assert.deepEqual(await eve.call("join", { key }).then(({ machine, first }) => [machine, first]), [1, false]); await atHome(eve); await eve.box.machines.sync();
  const both = [{ n: 0, name: "Ann" }, { n: 1, name: "Eve's Mac" }]; assert.deepEqual((await eve.call("status")).machines, both); assert.deepEqual((await ann.call("status")).machines, both, "the first heard of the second from it");
  await eve.call("useNetwork"); assert.notEqual(eve.box.storage.purse.address, ann.box.storage.purse.address); assert.notEqual(eve.box.storage.earner.address, ann.box.storage.earner.address, "two machines never sign as one");
  const through = async (b, path, args = {}) => { const r = await b.call(`../m/${path}`, args); return r; };
  assert.equal((await through(ann, "1/api/status")).name, "Eve's Mac"); assert.equal((await through(eve, "0/api/status")).name, "Ann");
  await through(ann, "1/api/name", { name: "The Mac", address: "" }); assert.equal((await eve.call("status")).name, "The Mac", "and changes it");
  assert.equal((await through(ann, "7/api/status")).status, 404);
  const knock = (headers) => fetch(`${eve.box.homeURL}/api/status`, { method: "POST", headers: { "content-type": "application/json", host: "127.0.0.1", ...headers }, body: "{}" }).then((r) => r.status);
  assert.equal(await knock({}), 401, "the door between machines opens to the key alone"); assert.equal(await knock({ authorization: "Bearer " + "0".repeat(64) }), 401); assert.equal(await knock({ authorization: `Bearer ${ann.box.machines.token}` }), 200);
  const stranger = await fetch(`${ann.url}/m/1/api/status`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); assert.equal(stranger.status, 401, "and nobody unpaired goes through one machine to another");
  const annHome = homes.get(`${key}/0`); homes.delete(`${key}/0`); const zed = await make("zed", { local: true }); await zed.call("name", { name: "Zed" });
  assert.equal((await zed.call("join", { key })).machine, 2, "a third joins while the first is off"); await atHome(zed); homes.set(`${key}/0`, annHome);
  assert.equal((await ann.call("status")).machines.length, 2); await ann.box.machines.sync(); assert.deepEqual((await ann.call("status")).machines.map((m) => m.name), ["Ann", "The Mac", "Zed"], "and the first hears of it from the second");
  const lost = await make("eve2", { local: true }); assert.match((await lost.call("join", { key, replace: 5 })).error, /that number/);
  assert.equal((await lost.call("join", { key, replace: 1 })).machine, 1, "a machine takes the place of a lost one, with its keys"); await lost.call("useNetwork"); assert.equal(lost.box.storage.purse.address, eve.box.storage.purse.address);
  const alone = await make("sol", { local: true }); assert.deepEqual(await alone.call("join", { key: "letter advice cage absurd amount doctor acoustic avoid letter advice cage above" }).then(({ machine, first }) => [machine, first]), [0, true]);
});
test("folders named one by one are backed up as apps are, and one that is not there is passed by", async () => {
  mkdirSync(join(root, "Papers")); writeFileSync(join(root, "Papers/will.txt"), "mine"); const cal = await make("cal", { folders: [join(root, "Papers"), join(root, "nowhere")] });
  await cal.call("pair", { code: cal.box.code }); assert.deepEqual((await cal.call("status")).apps.map((a) => a.name).sort(), ["Papers", "notes"]);
});
test("what is found is on from the start and weighed, a folder is added by choosing it, and only what is on is backed up", async () => {
  const home = join(root, "home"); for (const [d, text] of [["Papers/old", "mine"], ["Films", "x".repeat(300000)], ["Work/Photos", "one"], ["Other/Photos", "two"], [".hidden", ""]]) { mkdirSync(join(home, d), { recursive: true }); writeFileSync(join(home, d, "file"), text); }
  const fay = await make("fay", { local: true, browse: home, folders: [join(home, "Papers"), join(home, "Films")] }), real = realpathSync(home); await fay.call("enter");
  let s = await fay.call("status"); assert.deepEqual(s.apps.map((a) => [a.name, a.on]).sort(), [["Films", true], ["Papers", true], ["notes", true]]); assert.equal(s.home, home); assert.equal(s.apps.find((a) => a.name === "Papers").path, join(home, "Papers"));
  let w = await fay.call("weigh"); assert.ok(w.apps.Films >= 300000 && w.apps.Papers > 0 && w.apps.Papers < w.apps.Films, JSON.stringify(w)); assert.equal(w.bytes, w.apps.Films + w.apps.Papers + w.apps.notes); assert.deepEqual(w.closed, []);
  await fay.call("chooseApp", { name: "Films", on: false }); const less = await fay.call("weigh"); assert.equal(less.apps.Films, w.apps.Films, "what is off still shows what it would come to"); assert.equal(less.bytes, w.bytes - w.apps.Films);
  await fay.call("chooseFolder", { app: "Papers", path: "old", on: false }); assert.ok((await fay.call("weigh")).apps.Papers < w.apps.Papers, "less a folder left out of it"); await fay.call("chooseFolder", { app: "Papers", path: "old", on: true });
  const top = await fay.call("browse"); assert.deepEqual([top.path, top.parent, top.folders], [home, root, ["Films", "Other", "Papers", "Work"]], "it begins where the owner's folders are, and shows no hidden ones");
  assert.deepEqual((await fay.call("browse", { path: join(home, "Work") })).folders, ["Photos"]); assert.match((await fay.call("browse", { path: join(home, "nowhere") })).error, /No such folder/);
  assert.equal((await fay.call("addFolder", { path: join(home, "Work/Photos") })).name, "Photos"); assert.equal((await fay.call("addFolder", { path: join(home, "Other/Photos") })).name, "Photos 2", "two of one name are told apart");
  assert.match((await fay.call("addFolder", { path: join(home, "Work/Photos") })).error, /on the list already/); assert.match((await fay.call("addFolder", { path: join(home, "Papers/old") })).error, /in Papers/);
  for (const path of [fay.box.data, join(fay.box.data, "cache"), root]) assert.match((await fay.call("addFolder", { path })).error, /its own files/, path);
  for (const path of ["Work", join(home, "nowhere"), join(home, "Films/file"), ""]) assert.match((await fay.call("addFolder", { path })).error, /No such folder/);
  s = await fay.call("status"); assert.deepEqual(s.apps.find((a) => a.name === "Photos 2"), { name: "Photos 2", path: join(real, "Other/Photos"), added: true, on: true, problems: [], skipped: [] });
  assert.match((await ann.call("browse")).error, /Compose file/, "a box in a container sees only what it was given"); assert.match((await ann.call("addFolder", { path: home })).error, /Compose file/); assert.equal((await ann.call("status")).home, null);
  const { key } = await fay.call("makeKey"); await fay.call("confirmKey", { end: key.split(" ").slice(-2).join(" ") }); await fay.call("useDisk"); await fay.call("backUp"); s = await settled(fay); assert.equal(s.last.ok, true, s.last.error);
  assert.deepEqual([...new Set((await fay.call("snapshots", { id: s.places[0].id })).snapshots.map((x) => x.app))].sort(), ["Papers", "Photos", "Photos 2", "_box", "notes"], "what was added is backed up, and what was switched off is not");
  // In place of the machine's folder dialog: it says the folder chosen, or nothing when it was closed.
  const dialog = join(root, "dialog"), says = (text) => { writeFileSync(dialog, `#!/bin/sh\n${text}\n`); chmodSync(dialog, 0o755); }; fay.box.backup.dirs.chooser = () => [dialog];
  says(`echo "${join(home, "Other")}/"`); assert.equal((await fay.call("pickFolder")).name, "Other", "the folder chosen in the machine's own dialog is added"); assert.equal((await fay.call("status")).apps.find((a) => a.name === "Other").added, true);
  says("exit 1"); assert.deepEqual(await fay.call("pickFolder"), { status: 200, name: null }, "a dialog that was closed adds nothing"); says(`echo "${fay.box.data}"`); assert.match((await fay.call("pickFolder")).error, /its own files/);
  assert.match((await ann.call("pickFolder")).error, /no folder dialog/); assert.equal((await ann.call("status")).dialog, false);
  assert.match((await fay.call("removeFolder", { name: "Papers" })).error, /No such folder/, "only what its owner added is taken off"); assert.equal((await fay.call("removeFolder", { name: "Photos 2" })).status, 200); assert.ok(!(await fay.call("status")).apps.some((a) => a.name === "Photos 2"));
});
test("a box with no address of its own gets one for its public files from a tunnel, and gives it up with them", { skip: !sdk && "no Lattice SDK here" }, async () => {
  const st = bob.box.storage, look = async () => { while (st.ticking) await new Promise((r) => setTimeout(r, 10)); st.at = {}; await st.tick(); };
  assert.equal((await bob.call("deliver", { on: true, gigabytes: 1, address: "" })).status, 200); let w;
  for (let i = 0; i < 100 && !(w = (await bob.call("status")).storage.keep.web).at; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(w.at, "https://quiet-river-7.trycloudflare.com"); assert.equal(w.tunnel, true); assert.ok(bob.box.tunnel.running); await look(); assert.deepEqual(net.books.list.get(st.earner.address).web, { at: w.at });
  assert.equal((await bob.call("deliver", { on: true, gigabytes: 1, address: bob.webURL })).status, 200); assert.ok(!bob.box.tunnel.running, "an address of its own needs no tunnel"); assert.equal((await bob.call("status")).storage.keep.web.at, bob.webURL);
  await bob.call("deliver", { on: true, gigabytes: 1, address: "" }); assert.ok(bob.box.tunnel.wanted); await bob.call("deliver", { on: false }); assert.ok(!bob.box.tunnel.running);
});
test("one switch shares a machine's spare space for backups and public files alike, and one switch ends it", { skip: !sdk && "no Lattice SDK here" }, async () => {
  const st = bob.box.storage; await bob.call("offer", { on: false }); assert.match((await bob.call("share", { on: true, gigabytes: 0 })).error, /at least 1 GB/);
  assert.equal((await bob.call("share", { on: true, gigabytes: 8 })).status, 200); let k = (await bob.call("status")).storage.keep;
  assert.deepEqual([k.on, k.bytes, k.web.on, k.web.bytes, k.web.tunnel], [true, 6e9, true, 2e9, true], "a quarter is for public files unless its owner says otherwise"); assert.ok(k.rate > 0);
  for (let i = 0; i < 100 && !(k = (await bob.call("status")).storage.keep).web.at; i++) await new Promise((r) => setTimeout(r, 50)); assert.match(k.web.at, /trycloudflare/, "and it needs no address from its owner");
  bob.box.settings.change((x) => { x.offer.servePart = 0; }); await bob.call("share", { on: true, gigabytes: 8 }); k = (await bob.call("status")).storage.keep; assert.deepEqual([k.bytes, k.web.on], [8e9, false]);
  assert.equal((await bob.call("share", { on: false })).status, 200); k = (await bob.call("status")).storage.keep; assert.deepEqual([k.on, k.web.on, bob.box.tunnel.running], [false, false, false]); assert.ok(st);
});
test("Docker volumes are apps too, and a box never backs itself up", async () => {
  const volumes = join(root, "volumes"), own = join(root, "ann/apps/keepsies/data");
  for (const v of ["immich_db", "notes", "a".repeat(64), "empty"]) mkdirSync(join(volumes, v, "_data"), { recursive: true });
  for (const v of ["immich_db", "notes", "a".repeat(64)]) writeFileSync(join(volumes, v, "_data/x"), "x");
  mkdirSync(own, { recursive: true }); writeFileSync(join(own, ".keepsies-data"), "");
  ann.box.backup.dirs.volumes = volumes;
  try { assert.deepEqual(ann.box.backup.apps(), ["notes", "immich_db", "notes (volume)"]); } finally { ann.box.backup.dirs.volumes = undefined; rmSync(join(root, "ann/apps/keepsies"), { recursive: true }); }
});
test("the switch needs its token, and only its token", async () => {
  const { power } = await ann.call("status");
  assert.equal((await ann.call("power/switch", { on: true })).status, 401);
  assert.deepEqual(await ann.call("power/switch", { on: true }, { authorization: `Bearer ${power.switchToken}`, cookie: "" }), { status: 200, allowed: true, why: "switch" });
});
test("how many may fail is told once counted; what is really lost is found by itself, and told in its place", async () => {
  const own = join(root, "losing"); mkdirSync(own); const books = town(own); ends.push(() => books.stop()); const five = await Promise.all(["l1", "l2", "l3", "l4", "l5"].map((n) => books.keeper(n))), mia = await make("mia", { local: true, net: books }), st = mia.box.storage;
  const { key } = await mia.call("makeKey"); await mia.call("confirmKey", { end: key.split(" ").slice(-2).join(" ") }); await mia.call("useNetwork"); await st.tick(); books.give(st.purse.address, 1e6); writeFileSync(join(mia.box.backup.sources().get("notes"), "big.bin"), randomBytes(3e6));
  const round = async () => { st.at = {}; await mia.box.tick(); return settled(mia); }; await mia.call("backUp"); let s = await settled(mia); assert.equal(s.last.ok, true, s.last.error); for (let i = 0; i < 6 && s.safety.level !== "safe"; i++) s = await round(); assert.equal(s.safety.level, "safe", JSON.stringify(s.safety)); assert.equal(s.storage.bears, 1);
  // An index that reached one keeper before the line broke: the next backup goes through at once.
  const { spread } = st.network, { name } = (await spread.list("index"))[0], body = Buffer.from(await spread.get("index", name)), { keepers } = spread, all = spread.keepers();
  for (const k of five) for (const e of readdirSync(k.dir, { recursive: true, withFileTypes: true })) if (e.name === name) rmSync(join(e.parentPath, name));
  spread.keepers = () => all.map((k, i) => (i ? { ...k, url: "http://127.0.0.1:9" } : k)); await assert.rejects(spread.put("index", name, body)); spread.keepers = keepers; spread.silent.clear();
  await mia.call("backUp"); s = await settled(mia); assert.ok(!s.busy, "it still waits"); assert.equal(s.last.ok, true, s.last.error); assert.ok(!s.places[0].error, JSON.stringify(s.places[0].error));
  // A practice restore that fails again and again holds no repair up.
  const { backup } = mia.box; backup.due = () => ({ what: "practise", place: mia.box.settings.value.places[0] }); backup.practise = async () => { throw new Error("no"); };
  const four = five.slice(0, 4); for (const k of four) { await k.stop(); books.books.list.delete(k.id); } st.members.change((m) => { for (const k of four) { delete m.members[k.id]; m.dropped[k.id] = "gone"; } });
  s = await round(); assert.equal(s.last.what, "mend"); assert.equal(s.storage.bears, null); delete backup.practise; delete backup.due; for (let i = 0; i < 4 && s.safety.level !== "trouble"; i++) s = await round();
  assert.equal(s.safety.level, "trouble", JSON.stringify(s.safety)); assert.match(s.safety.reasons.join(), /^Part of your backup on the network can no longer be read\./); assert.equal(s.storage.bears, null);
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
    up = true; await ann.box.alert(); await ann.box.alert(); assert.equal(got.length, 2); assert.match(got[1].message, /The network has had no new backup for 3 days/);
    ann.box.state.change((s) => { s.places[id].saved = saved; }); await ann.box.alert(); assert.equal(got.length, 3); assert.equal(got[2].ok, true);
  } finally { hook.close(); hook.closeAllConnections(); }
});
