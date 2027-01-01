// Paying for delivery, with no chain, no browser and no real node: keepers that tell their node what to hold and what part of the line each app pays for, apps that
// hire them, and readers that are the real loader. HEARTH is the folder of @hearthnet/hearth, for the Lattice SDK.
import { TILL } from "../src/till.mjs";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Host } from "../src/host.mjs";
import { Keeper } from "../src/keeper.mjs";
import { parseEntry } from "../src/ledger.mjs";
import { Patron, timing } from "../src/patron.mjs";
import { release } from "../src/release.mjs";
import { Release } from "../src/web/loader.mjs";
import { Count, oath } from "../src/count.mjs";
import { bill, signed } from "../src/deal.mjs";
import { Pinned } from "../src/pinned.mjs";
import { standIn, town, who } from "./town.mjs";

const SDK = join(process.env.HEARTH ?? "/usr/local/lib/node_modules/@hearthnet/hearth", "vendor/lattice-sdk.js"), skip = existsSync(SDK) ? false : "no Lattice SDK here";
const sdk = skip ? null : await import(SDK), held = (value) => ({ value, change(f) { const next = structuredClone(this.value), r = f(next); this.value = next; return r; } }), MIB = 1 << 20, DAY = 1440, WEEK = 7 * DAY; // blocks. Coin is told by the week here, for numbers that can be read
const pay = (m) => (m.store + m.serve) * WEEK; // coin a week
const near = (a, b, by) => assert.ok(Math.abs(a - b) <= by, `${a} is not near ${b}`);

/** Keepers, each with a node; apps of about 3 MB; and a height that only a test moves. price: coin for a GB a week. */
async function scene(t, { names = ["a", "b", "c"], price = 1 } = {}) {
  const root = mkdtempSync(join(tmpdir(), "traffic-")), net = town(root), clock = { get now() { return net.books.height; }, set now(h) { net.books.height = h; } }, ends = [], hosts = {}, world = new Map();
  t.after(async () => { for (const f of ends) f(); await net.stop(); rmSync(root, { recursive: true, force: true }); });
  const serve = async (f) => { const s = http.createServer(f).listen(0, "127.0.0.1"); await once(s, "listening"); ends.push(() => { s.closeAllConnections(); s.close(); }); return `http://127.0.0.1:${s.address().port}`; };
  const add = async (name, asks = price, old = false) => {
    const money = await net.open({ key: name }), count = new Count(money, () => it.owed ?? 0), vault = new Keeper({ dir: join(root, `${name}-vault`), settings: held({ offer: {} }), state: held({ accounts: {} }), money, count }), node = await standIn(sdk, world, ends, old), said = [], host = new Host({ money, count, node: new Pinned({ url: node.url, authorization: "Bearer it", sdk }), read: node.read, log: (l) => said.push(l), settings: held({ offer: { rate: asks * 1000 / WEEK, web: { on: true, bytes: 1e9 } } }), state: held({ accounts: {} }) });
    await host.start(); const l = host.listener(), it = hosts[name] = { node, said, look: async () => { await host.tick(); await host.busy; }, host, vault, count, money, id: money.address, name, way: (q, r) => l.emit("request", q, r) }; it.serve = it.way; it.at = await serve((q, r) => it.way(q, r));
    net.books.list.set(it.id, { at: "http://127.0.0.1:9", rate: asks * 1000 / WEEK, free: 1e9, answer: 1440, hold: 20160, proof: 10, web: { at: it.at } }); net.give(`burned ${it.id}`, 100, net.KINDLING); return it;
  };
  for (const n of names) await add(n);
  const node = (root) => serve((q, r) => r.end(JSON.stringify({ webAddresses: Object.values(hosts).filter((h) => h.node.pins.has(root)).map((h) => h.at) })));
  /** An app with a release of its own, or, with `of`, a sponsor of another's. keeper: whose box it runs on. speeds: what it measures of each keeper by name; without it, it really measures. */
  const app = async (name, { speeds, coin = 10_000, keeper, of, room = 0, weekly, ahead, away, ...wants } = {}) => {
    const made = of?.made ?? release(sdk, [{ path: "film", type: "video/mp4", bytes: new Uint8Array(randomBytes(3 * MIB)) }]), size = [...made.volumes.values()].reduce((n, b) => n + b.length, 0), purse = await net.open({ key: name }), big = [...made.volumes].filter(([, b]) => b.length > MIB).map(([c]) => c), real = timing(sdk, big); net.give(purse.address, coin); for (const [c, b] of made.volumes) world.set(c, b);
    const patron = new Patron({ ledger: purse, root: made.root, bytes: of ? room : Math.ceil(size * 1.1), sponsor: !!of, count: hosts[keeper]?.count, state: held({ members: {}, dropped: {} }), measure: async (at) => { const n = Object.values(hosts).find((h) => h.at === at).name; return speeds && n in speeds ? speeds[n] : real(at); }, ...wants, ...(weekly !== undefined && { budget: weekly / WEEK }), ...(ahead && { ahead: ahead * DAY }), ...(away && { away: away * DAY }) }), lookup = await node(made.root);
    /** A round of the app; then keepers see their coin, and take the release in. */
    const round = async () => { const paid = await patron.round(); for (const { look } of Object.values(hosts)) await look(); return paid; };
    const read = async () => { const r = await new Release({ sdk, root: made.root, nodes: [lookup] }).open(); assert.equal((await r.get("film")).bytes.length, 3 * MIB); return r; }, member = (n) => patron.members[hosts[n].id], account = (n) => Object.entries(hosts[n].host.accounts).find(([, a]) => a.address === member(n)?.address);
    const block = (n) => `${hosts[n].at}/volumes/${big[0]}`;
    return { made, patron, purse, round, read, member, account, block, big, rates: () => Object.fromEntries(Object.values(hosts).filter((h) => patron.members[h.id]).map((h) => [h.name, pay(patron.members[h.id])])) };
  };
  return { net, hosts, add, app, clock, world };
}
/** What a keeper's node was told each release weighs on a full line: { root: … }. */
const parts = ({ node }) => Object.fromEntries(Object.entries(node.shares).map(([n, x]) => [n.slice(9), x.weight]));

test("a list entry says where public files are served, and a wrong one spoils nothing else", () => {
  const e = { at: "https://k.example", rate: 5, free: 1e9 }, read = (web) => parseEntry("k", JSON.stringify({ ...e, web })); assert.deepEqual(read({ at: "https://w.example" }).web, { at: "https://w.example" });
  for (const web of [undefined, null, {}, 7, { at: "javascript:1" }, { at: 3 }]) { const x = read(web); assert.equal(x.rate, 5); assert.equal(x.web, undefined, JSON.stringify(web)); }
});
test("a node is told each app's weight, which is what it pays for serving a block, and nothing it is told changes a bill", { skip }, async (t) => {
  const s = await scene(t, { names: ["a"] }), a = s.hosts.a, good = await s.app("good", { weekly: 30, wanted: 1, speeds: { a: 1 } }), hit = await s.app("hit", { weekly: 10, wanted: 1, speeds: { a: 1 } }); for (const x of [good, hit, good, hit]) await x.round(); let p = parts(a);
  near(p[good.made.root], a.host.serving(good.made.root), 1e-12); assert.ok(p[good.made.root] > 0); near(p[good.made.root] / p[hit.made.root], 3, 0.01); assert.deepEqual(new Set(a.node.shares[`keepsies-${good.made.root}`].volumes), new Set(good.made.volumes.keys()), "every block of it");
  hit.patron.budget *= 3; await hit.round(); await a.look(); p = parts(a); near(p[good.made.root], p[hit.made.root], 0.01);
  for (const k in a.node.shares) delete a.node.shares[k]; await a.look(); assert.equal(Object.keys(a.node.shares).length, 2, "a node that started again is told again"); a.node.shares.other = { weight: 5, volumes: [] }; s.clock.now += 40 * DAY; await a.look(); assert.deepEqual(Object.keys(a.node.shares), ["other"], "and it lets go of its own alone");
});
test("a keeper whose address changed, as behind a tunnel, is followed to where its list entry says it is now", { skip }, async (t) => {
  const s = await scene(t, { names: ["a"] }), a = s.hosts.a, app = await s.app("app", { wanted: 1 }); await app.round(); await app.round(); assert.ok(app.member("a").speed > 0);
  const was = a.at, l = http.createServer((q, r) => a.way(q, r)).listen(0, "127.0.0.1"); await once(l, "listening"); t.after(() => { l.closeAllConnections(); l.close(); }); a.at = `http://127.0.0.1:${l.address().port}`;
  a.way = ((way) => (q, r) => (q.socket.localPort === l.address().port ? way(q, r) : r.destroy()))(a.way); // the old address answers no more
  s.net.books.list.set(a.id, { ...s.net.books.list.get(a.id), web: { at: a.at } }); await app.round(); assert.equal(app.member("a").url, a.at); assert.notEqual(a.at, was); assert.ok(app.member("a").speed > 0, "and is paid on, not let go");
});
test("with an older node, that knows no shares, files are held and served all the same", { skip }, async (t) => {
  const s = await scene(t, { names: [] }); await s.add("a", 1, true); const app = await s.app("app", { wanted: 1 }); await app.round(); await app.round(); await app.read(); assert.ok(app.member("a").speed > 0); s.clock.now += 40 * DAY; await s.hosts.a.look(); assert.equal(s.hosts.a.node.pins.size, 0);
});
test("a node that was wiped is given it all again, and one that is away is left as it is", { skip }, async (t) => {
  const s = await scene(t, { names: ["a"] }), app = await s.app("app", { wanted: 1, speeds: { a: 1 } }), a = s.hosts.a; await app.round(); const all = a.node.pins.size; assert.equal(all, app.made.volumes.size); a.node.pins.delete(app.big[1]); await a.look(); assert.equal(a.node.pins.size, all); a.node.pins.clear(); await a.look(); assert.equal(a.node.pins.size, all); await app.read();
  const { url } = a.host.node; a.host.node.url = "http://127.0.0.1:9"; await a.look(); assert.ok(a.host.releases[app.made.root]); assert.match(a.said.at(-1), /the node/); a.host.node.url = url; await a.look(); await app.read();
});
test("while a release is slow to come, one that is no longer paid for goes all the same", { skip }, async (t) => {
  const s = await scene(t, { names: ["a"] }), a = s.hosts.a, one = { wanted: 1, speeds: { a: 1 } }, x = await s.app("x", one); await x.round(); assert.ok(a.host.releases[x.made.root]);
  let come; const slow = new Promise((r) => { come = r; }), take = a.host.node.take.bind(a.host.node); a.host.node.take = async (...q) => { await slow; return take(...q); };
  const y = await s.app("y", { ...one, ahead: 60 }); await y.patron.round(); await a.host.tick(); assert.ok(a.host.busy); s.clock.now += 5 * DAY; await a.host.tick();
  assert.equal(a.host.releases[x.made.root], undefined); assert.equal(a.node.pins.size, 0); come(); await a.host.busy; assert.ok(a.host.releases[y.made.root]);
});
test("what two releases share stays while one of them does, and so does what the node's owner pinned", { skip }, async (t) => {
  const s = await scene(t, { names: ["a"] }), a = s.hosts.a, same = { path: "same", type: "video/mp4", bytes: new Uint8Array(randomBytes(2 * MIB)) }, make = (n) => ({ made: release(sdk, [same, { path: "own", type: "text/plain", bytes: new Uint8Array([n]) }]) }), one = { wanted: 1, speeds: { a: 1 } };
  const x = make(1), y = make(2), mine = [...x.made.volumes.keys()].find((c) => !y.made.volumes.has(c) && c !== x.made.root); for (const m of [x, y]) for (const [c, b] of m.made.volumes) s.world.set(c, b); a.node.pins.set(mine, x.made.volumes.get(mine));
  const first = await s.app("x", { ...one, of: x, room: 3e6 }), second = await s.app("y", { ...one, of: y, room: 3e6, ahead: 60 }); first.patron.sponsor = second.patron.sponsor = false; await first.round(); await second.round(); s.clock.now += 5 * DAY; await a.look();
  assert.deepEqual(new Set(a.node.pins.keys()), new Set([mine, ...y.made.volumes.keys()]));
});
test("credit runs down by the block, whatever is served; at nothing it stops and is no longer announced, and the time without costs nothing", { skip }, async (t) => {
  const s = await scene(t, { names: ["a"] }), app = await s.app("app", { wanted: 1, weekly: 70, ahead: 3, speeds: { a: 1 } }), { host } = s.hosts.a, at = async () => (await fetch(app.block("a"))).status; await app.round(); assert.equal(app.account("a")[1].received, 30); const { pins } = s.hosts.a.node; assert.equal(pins.size, app.made.volumes.size);
  for (let i = 0; i < 20; i++) await app.read(); await host.tick(); assert.equal(host.view(app.account("a")[0]).bill, 0, "twenty readers cost nothing"); s.clock.now += 2 * DAY; await host.tick(); near(host.view(app.account("a")[0]).credit, 10, 1e-6); app.patron.count.height = s.clock.now; near(app.patron.credit(s.hosts.a.id), 10, 1e-6); assert.equal(await at(), 200);
  s.clock.now += DAY + 1; await host.tick(); assert.equal(await at(), 404); assert.equal(pins.size, 0); const [id, { address }] = app.account("a");
  const { look } = s.hosts.a; s.net.give(address, 10); await look(); assert.equal(await at(), 200, "fetched again"); s.clock.now += 2 * DAY; await look(); s.clock.now += 40 * DAY; await look(); assert.equal(await at(), 404); s.net.give(address, 10); await look(); assert.equal(await at(), 200); near(host.view(id).credit, 10, 1e-6);
});
test("coin goes where the speed is, never more than the week's in all, and each keeper's room is paid first", { skip }, async (t) => {
  const s = await scene(t, { price: 1000 }), speeds = { a: 8e6, b: 1e6, c: 1e6 }, app = await s.app("app", { weekly: 100, away: 1000, speeds }), room = app.patron.bytes / 1e6; await app.round(); assert.ok(Object.values(app.rates()).every((x) => Math.abs(x - 100 / 3) < 1e-6), "even, before anything is known");
  await app.round(); let r = app.rates(); near(r.a, room + (100 - 3 * room) * 0.8, 1e-6); near(r.b, r.c, 1e-9); assert.ok(r.b >= room); speeds.a = 1e6; speeds.c = 8e6; for (let i = 0; i < 12; i++) { await app.round(); near(Object.values(app.rates()).reduce((a, b) => a + b), 100, 1e-6); } r = app.rates(); near(r.c, room + (100 - 3 * room) * 0.8, 0.1);
  for (let d = 0; d < 28; d++) { s.clock.now += DAY / 2; await app.round(); } const paid = Object.values(app.patron.members).reduce((n, m) => n + m.paid, 0); assert.ok(paid >= 200 && paid <= 200 + 100 * 3 / 7 + 3, `${paid} in two weeks`); // two weeks, and what is ahead
  for (const n of ["a", "b", "c"]) near(app.patron.credit(s.hosts[n].id), s.hosts[n].host.view(app.account(n)[0]).credit, 0.2);
});
test("a keeper cannot raise its pay: not by readers of its own, nor by any word of its", { skip }, async (t) => {
  const s = await scene(t), app = await s.app("app", { speeds: { a: 5, b: 5, c: 5 } }); await app.round(); await app.round(); const was = app.rates(), view = s.hosts.a.host.view; s.hosts.a.host.view = function (id) { return { ...view.call(this, id), credit: -1e9, stands: -1e9, bill: 1e9, allows: -1e9, served: 1e15, rate: 1e9 }; };
  for (let i = 0; i < 20; i++) await app.read(); assert.deepEqual(await app.round(), []); assert.deepEqual(app.rates(), was);
});
test("one that serves slowly loses its coin to the others, and its place when another is to be had", { skip }, async (t) => {
  const s = await scene(t); s.hosts.a.way = (q, r) => { setTimeout(() => s.hosts.a.serve(q, r), q.method === "GET" ? 300 : 0); }; const app = await s.app("app", { weekly: 60 }); await app.round(); for (let i = 0; i < 4; i++) await app.round(); // measured in earnest
  const r = app.rates(); assert.ok(r.a < 6 && r.b > 15 && r.c > 15, JSON.stringify(r)); s.clock.now += 1.5 * DAY; await app.round(); assert.ok(app.member("a"), "slow is better than none"); await s.add("d"); await app.round(); await app.round(); assert.equal(app.member("a"), undefined); assert.ok(app.member("d").speed > 0);
  s.clock.now += 8 * DAY; assert.match(app.patron.state.value.dropped[s.hosts.a.id].why, /slow/);
});
test("one that sends anything but the file is let go at once and for good, with no more than it was paid ahead", { skip }, async (t) => {
  const s = await scene(t, { names: ["a", "b", "c", "d"] }), app = await s.app("app", { weekly: 70, ahead: 3 }); await app.round(); const liar = Object.values(s.hosts).find((h) => app.patron.members[h.id]), { address } = app.patron.members[liar.id];
  liar.way = (q, r) => { if (!q.url.startsWith("/volumes/")) return liar.serve(q, r); const write = r.write.bind(r); r.write = (b, ...x) => { b = Buffer.from(b); b[b.length - 1] ^= 1; return write(b, ...x); }; liar.serve(q, r); };
  for (let i = 0; i < 6; i++) await app.read(); await app.round(); assert.match(app.patron.state.value.dropped[liar.id].why, /something else/); await app.round(); assert.equal(Object.keys(app.patron.members).length, 3); for (let d = 0; d < 40; d++) { s.clock.now += DAY; await app.round(); } assert.equal(app.patron.members[liar.id], undefined); assert.ok(s.net.has("m", address) <= 10, "three days of a third of 70");
});
test("one that is away is paid nothing meanwhile, and is replaced after a day; after a week it may come back", { skip }, async (t) => {
  const s = await scene(t), app = await s.app("app", { weekly: 70, ahead: 1 }), a = s.hosts.a; await app.round(); await app.round(); const { address } = app.member("a"), had = s.net.has("m", address); a.way = (q, r) => r.destroy(); const pass = async (days) => { for (let i = 0; i < days * 10; i++) { s.clock.now += DAY / 10; await app.round(); } }; await pass(0.9); assert.ok(app.member("a")); assert.equal(s.net.has("m", address), had); await app.read();
  await pass(0.2); assert.equal(app.member("a"), undefined); assert.equal(s.net.has("m", address), had); a.way = a.serve; await app.round(); assert.equal(app.member("a"), undefined); s.clock.now += 8 * DAY; await app.round(); assert.ok(app.member("a"));
});
test("a payment for public files is not one for backups, and what was earned is fetched once", { skip }, async (t) => {
  const s = await scene(t, { names: ["a"] }), app = await s.app("app", { wanted: 1, weekly: 70, ahead: 14, speeds: { a: 1 } }), { host } = s.hosts.a; await app.round(); const [id] = app.account("a"), keeper = await s.net.open({ key: "a" }); assert.notEqual(await keeper.addressFor(id), app.account("a")[1].address);
  s.clock.now += 8 * DAY; await host.tick(); const { received } = app.account("a")[1]; near(bill(app.account("a")[1], s.clock.now), 80, 1e-6);
  await keeper.collect(TILL, { each: {}, nonce: 0, to: "other" }); // its backups' round has a nonce of its own
  await host.collect("bank"); await host.collect("bank"); await host.tick(); await host.collect("bank"); assert.equal(s.net.has("m", "bank"), 79); assert.equal(app.account("a")[1].received, received, "what was fetched still counts as paid");
});
test("an account is its owner's alone, holds no more than its room, and a full keeper takes nobody", { skip }, async (t) => {
  const s = await scene(t), app = await s.app("app"); await app.round(); const { host, at } = s.hosts.a, [id] = app.account("a"), { made } = app, root = release(sdk, [{ path: "x", type: "text/plain", bytes: new Uint8Array(9) }]).root, me = who("stranger"), user = me.id, open = (o, by = me) => { const body = JSON.stringify({ store: 1 / WEEK, serve: 1 / WEEK, root, ...o }); return fetch(`${at}/open`, { method: "POST", headers: { authorization: signed(by, s.hosts.a.id, { method: "POST", path: "/open", body, height: s.clock.now }) }, body }).then((r) => r.status); };
  assert.equal(await open({ bytes: 5 }, { ...who("thief"), id }), 401); assert.equal(await open({ bytes: 1e9 }), 507); for (const o of [{ bytes: -1 }, { bytes: 1e6, store: -1 }, { bytes: 1e6, serve: "9" }, { bytes: 1e6, serve: null }, { bytes: 1e6, root: "../x" }]) assert.equal(await open({ ...o }), 400, JSON.stringify(o)); assert.equal(await open({ bytes: 0 }), 404, "a sponsor of what is not here"); assert.equal(await open({ bytes: 1e6 }), 200);
  const { node, look } = s.hosts.a, before = node.asked; await look(); assert.equal(node.asked, before, "nothing is fetched before it is paid for"); await assert.rejects(host.hold(user), /Not paid/); const other = release(sdk, [{ path: "y", type: "video/mp4", bytes: new Uint8Array(randomBytes(2 * MIB)) }]); assert.equal(await open({ bytes: 1e6, root: other.root }), 200); for (const [c, b] of other.volumes) s.world.set(c, b); s.net.give(host.accounts[user].address, 5); const had = node.pins.size; await look(); assert.match(s.hosts.a.said.at(-1), /larger/); assert.equal(host.accounts[user].held, null); assert.equal(node.pins.size, had, "nothing of it stays"); const { asked } = node; await look(); assert.equal(node.asked, asked, "and it is not asked for again"); assert.ok(host.releases[made.root]);
});
test("a new release takes the place of the one before, which is served until then", { skip }, async (t) => {
  const s = await scene(t, { names: ["a"] }), app = await s.app("app", { wanted: 1, speeds: { a: 1 } }), { host } = s.hosts.a; await app.round(); const next = release(sdk, [{ path: "film", type: "video/mp4", bytes: new Uint8Array(randomBytes(3 * MIB)) }]), old = app.block("a"), status = async (u) => (await fetch(u)).status; app.patron.root = next.root; await app.patron.round(); await s.hosts.a.look(); assert.equal(await status(old), 200, "nobody has the new one yet"); for (const [c, b] of next.volumes) s.world.set(c, b);
  await s.hosts.a.look(); assert.equal(await status(old), 404); assert.equal(await status(`${s.hosts.a.at}/volumes/${next.root}`), 200); assert.deepEqual(Object.keys(host.releases), [next.root]);
});
test("an app that paid too late pays, and does not blame its keepers", { skip }, async (t) => {
  const s = await scene(t), app = await s.app("app"); await app.round(); await app.round(); s.clock.now += 10 * DAY; for (const { host } of Object.values(s.hosts)) await host.tick(); await app.round(); await app.round(); assert.deepEqual(app.patron.state.value.dropped, {}); assert.ok(Object.values(app.patron.members).every((m) => m.speed > 0)); await app.read();
});
test("rooms that cost more than the week's coin are not hired", { skip }, async (t) => { const s = await scene(t, { price: 1000 }), app = await s.app("app", { weekly: 8 }); await app.round(); assert.equal(Object.keys(app.patron.members).length, 2); });
/** Two people who each keep for others and have an app: Ana with keeper a, Ben with keeper b. */
async function pair(t, ana = {}, ben = {}, names = ["a", "b"], price = 1, bens = price) {
  const s = await scene(t, { names: names.filter((n) => n !== "b"), price }); await s.add("b", bens); const A = await s.app("ana", { keeper: "a", wanted: 1, weekly: 10, speeds: { b: 1 }, ...ana }), B = await s.app("ben", { keeper: "b", wanted: 1, weekly: 10, speeds: { a: 1 }, ...ben }); return { s, A, B, rounds: async (n = 3) => { for (let i = 0; i < n; i++) { await A.round(); await B.round(); } } };
}
test("two who serve and keep as much for each other: one pays ahead once, and then neither pays anything", { skip }, async (t) => {
  const { s, A, B, rounds } = await pair(t); await rounds(); for (const [x, n] of [[A, "b"], [B, "a"]]) { assert.ok(x.member(n).speed > 0); near(pay(x.member(n)), 10, 1e-9); await x.read(); } const left = async () => [await A.purse.balance(), await B.purse.balance()], was = await left(); assert.ok(was[0] >= 10_000 - 7 && was[1] >= 10_000 - 3, `${was}`);
  for (let d = 0; d < 20; d++) { s.clock.now += DAY; await rounds(1); } await A.read(); await B.read(); assert.deepEqual(await left(), was);
});
test("two that trust each other for a little need no coin at all", { skip }, async (t) => {
  const { s, A, B, rounds } = await pair(t, { coin: 0 }, { coin: 0 }); s.hosts.a.owed = s.hosts.b.owed = 5; await rounds(); for (let d = 0; d < 20; d++) { s.clock.now += DAY; await rounds(1); } await A.read(); await B.read(); for (const x of [A, B]) assert.equal(await x.purse.balance(), 0);
});
test("the difference is paid in coin, by the one that gets more", { skip }, async (t) => {
  const { s, A, B, rounds } = await pair(t, { weekly: 100 }, { weekly: 60 }); await rounds(); const had = [await A.purse.balance(), await B.purse.balance()]; for (let d = 0; d < 28; d++) { s.clock.now += DAY / 2; await rounds(1); } near(had[0] - await A.purse.balance(), 80, 48); assert.equal(await B.purse.balance(), had[1]); near(s.hosts.a.count.stands(s.hosts.b.id), -s.hosts.b.count.stands(s.hosts.a.id), 0.2);
});
test("one that stops serving is no longer worth anything: it is let go, and pays coin for its own", { skip }, async (t) => {
  const { s, A, B, rounds } = await pair(t, { speeds: {} }); await rounds(); const { a, b } = s.hosts, had = await B.purse.balance(); b.way = (q, r) => (q.url.startsWith("/volumes/") ? r.destroy() : b.serve(q, r)); await A.patron.round(); assert.ok(A.member("b")); s.clock.now += 1.5 * DAY; await A.patron.round(); assert.equal(A.member("b"), undefined);
  for (let d = 0; d < 14; d++) { s.clock.now += DAY / 2; await B.round(); } assert.ok(had - await B.purse.balance() >= 7, "a week of ten, and it had some"); assert.ok(a.host.view(B.account("a")[0]).good); await B.read();
});
test("nobody can put its bill on another keeper's count", { skip }, async (t) => {
  const { s, B, rounds } = await pair(t); await rounds(); const { a, b } = s.hosts, thief = await s.net.open({ key: "thief" }), ben = b.money, me = who("stranger"), user = me.id, open = (as) => { const body = JSON.stringify({ root: B.made.root, bytes: 1e6, store: 0, serve: 0, as }); return fetch(`${a.at}/open`, { method: "POST", headers: { authorization: signed(me, a.id, { method: "POST", path: "/open", body, height: s.clock.now }) }, body }).then((r) => r.status); };
  assert.equal(await open({ ...thief.vouch(oath(a.id, user)), id: b.id }), 403, "signed by another"); assert.equal(await open(ben.vouch(oath(a.id, B.account("a")[0]))), 403, "Ben's word for another account"); assert.equal(await open(ben.vouch(oath("other", user))), 403, "Ben's word at another keeper"); assert.equal(await open({ id: b.id }), 403); assert.equal(await open(a.money.vouch(oath(a.id, user))), 403, "itself"); assert.equal(await open(thief.vouch(oath(a.id, user))), 200); assert.equal(a.host.view(user).good, false, "its own word, and it gave nothing");
});
test("those something is kept for already are hired first", { skip }, async (t) => { for (let i = 0; i < 4; i++) { const { A, B } = await pair(t, { wanted: 3, speeds: { b: 1, a: 1 } }, {}, ["a", "b", "c", "d", "e", "f"]); B.patron.wanted = 5; await B.round(); A.patron.wanted = 1; await A.round(); assert.ok(A.member("b")); } });
test("a sponsor can pay for all of somebody else's release; when it stops the release goes, and who comes back has it again", { skip }, async (t) => {
  const s = await scene(t, { names: ["a"] }), { host } = s.hosts.a, app = await s.app("app", { coin: 0, weekly: 0, wanted: 1, speeds: { a: 1 } }), fan = await s.app("fan", { of: app, room: app.patron.bytes, weekly: 7, wanted: 1, speeds: { a: 1 } }), both = async () => { await app.round(); await fan.round(); await app.round(); }; await fan.round(); assert.equal(fan.member("a"), undefined, "nothing to sponsor before there is an app");
  await both(); await both(); assert.ok(app.member("a").speed > 0); assert.equal(await app.purse.balance(), 0); near((host.storage(app.made.root) + host.serving(app.made.root)) * WEEK, 7, 1e-9); await app.read(); for (let d = 0; d < 20; d++) { s.clock.now += DAY; await both(); } await app.read(); assert.ok(await fan.purse.balance() < 10_000 - 18);
  s.clock.now += 40 * DAY; await host.tick(); assert.equal((await fetch(app.block("a"))).status, 404); assert.equal(s.hosts.a.node.pins.size, 0); await both(); await both(); assert.equal((await fetch(app.block("a"))).status, 200);
});
test("no more is taken in than there is room for, though two were told yes before either paid", { skip }, async (t) => {
  const s = await scene(t, { names: ["a"] }), { host } = s.hosts.a, [x, y] = [await s.app("x", { wanted: 1, speeds: { a: 1 } }), await s.app("y", { wanted: 1, speeds: { a: 1 } })]; host.settings.change((o) => { o.offer.web.bytes = 1.5 * x.patron.bytes; }); await x.patron.round(); await y.patron.round(); await s.hosts.a.look();
  assert.match(s.hosts.a.said.at(-1), /No room/); assert.equal((await fetch(x.block("a"))).status, 200); assert.equal((await fetch(y.block("a"))).status, 404);
});
test("an app, a sponsor and what is kept in return add up, and the line goes by the sum", { skip }, async (t) => {
  const { s, A, B, rounds } = await pair(t, { weekly: 15 }, { weekly: 5 }), fan = await s.app("fan", { of: A, weekly: 10, wanted: 1, speeds: { b: 1 } }), other = await s.app("other", { weekly: 25 / 3, wanted: 1, speeds: { b: 1 } }); fan.patron.not = other.patron.not = [s.hosts.a.id]; await rounds(); await fan.round(); await other.round(); await other.round(); await rounds(1); const { host } = s.hosts.b;
  near(host.serving(A.made.root) * WEEK, 25, 0.02); const p = parts(s.hosts.b); near(p[A.made.root] / (p[A.made.root] + p[other.made.root]), 0.75, 0.01);
});
test("coin for serving does not pay for the room, nor coin for the room for serving", { skip }, async (t) => {
  const s = await scene(t, { names: ["a"], price: 1000 }), one = { wanted: 1, speeds: { a: 1 } }, app = await s.app("app", { ...one, weekly: 10 }), { host } = s.hosts.a, room = app.patron.bytes / 1e6, fan = await s.app("fan", { ...one, of: app, weekly: 50, ahead: 70 }); await app.round(); await fan.round(); near(host.storage(app.made.root) * WEEK, room, 1e-9); near(host.serving(app.made.root) * WEEK, 10 - room + 50, 1e-9);
  s.clock.now += 5 * DAY; await host.tick(); assert.equal(host.storage(app.made.root), 0); near(host.serving(app.made.root) * WEEK, 50, 1e-9); // the sponsor still pays
  assert.equal((await fetch(app.block("a"))).status, 404);
  const big = await s.app("big", { ...one, weekly: 1 }), small = await s.app("small", { ...one, weekly: 10 }); big.patron.budget = big.patron.bytes / 1e6 / WEEK; for (const x of [big, small, big, small]) await x.round(); near(host.serving(big.made.root), 0, 1e-9); assert.ok(host.serving(small.made.root) * WEEK > 5); assert.equal((await fetch(big.block("a"))).status, 200, "it is served all the same"); assert.equal(parts(s.hosts.a)[big.made.root], undefined, "with everything else");
});
test("coming as ten gets no more than coming as one, and one that is new no less than one that came long ago", { skip }, async (t) => {
  const s = await scene(t, { names: ["a"] }), one = { wanted: 1, speeds: { a: 1 } }, { host } = s.hosts.a, gives = (x) => host.serving(x.made.root) + host.storage(x.made.root), old = await s.app("old", { ...one, weekly: 10 }); await old.round(); for (let i = 0; i < 40; i++) { s.clock.now += DAY; await old.round(); }
  const ten = await Promise.all(Array.from({ length: 10 }, (_, i) => s.app(`ten${i}`, { ...one, weekly: 1 }))); for (const x of [...ten, ...ten, old]) await x.round(); near(ten.reduce((n, x) => n + gives(x), 0), gives(old), 1e-9);
});
test("backups are on the same count, and what they are owed for takes the line too", { skip }, async (t) => {
  const { s, B, rounds } = await pair(t); await rounds(); const { a, b } = s.hosts, now = s.clock.now, vault = (x) => a.vault.state.change((v) => { v.accounts.ben = { peer: b.id, room: 2e9, rate: 1, billed: 0, at: now, ...x }; }); assert.ok(a.host.serving(B.made.root) > 0); vault({ billed: 90, received: 0 }); assert.equal(a.host.serving(B.made.root), 0, "Ben owes for his backups"); vault({ billed: 90, received: 91 }); near(a.host.serving(B.made.root) * WEEK, 10, 0.02);
});
