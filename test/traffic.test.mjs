// Paying for delivery, with no chain and no browser: keepers whose line is shared by what each app pays, apps that
// hire them, and readers that are the real loader. HEARTH is the folder of @hearthnet/hearth, for the Lattice SDK.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { newKey } from "../src/backup.mjs";
import { Host, oath } from "../src/host.mjs";
import { loginAt, passwordHash } from "../src/identity.mjs";
import { Keeper } from "../src/keeper.mjs";
import { parseEntry } from "../src/ledger.mjs";
import { Line } from "../src/line.mjs";
import { Patron, timing } from "../src/patron.mjs";
import { release } from "../src/release.mjs";
import { Release } from "../src/web/loader.mjs";
import { town } from "./town.mjs";

const SDK = join(process.env.HEARTH ?? "/usr/local/lib/node_modules/@hearthnet/hearth", "vendor/lattice-sdk.js"), skip = existsSync(SDK) ? false : "no Lattice SDK here";
const sdk = skip ? null : await import(SDK), held = (value) => ({ value, change(f) { const next = structuredClone(this.value), r = f(next); this.value = next; return r; } }), MIB = 1 << 20, DAY = 24 * 3600_000;
const near = (a, b, by) => assert.ok(Math.abs(a - b) <= by, `${a} is not near ${b}`);

/** Keepers on lines of `line` bytes a second, apps of about 3 MB, and time that only a test moves. */
async function scene(t, { names = ["a", "b", "c"], price = 1, line = 1e9 } = {}) {
  const root = mkdtempSync(join(tmpdir(), "traffic-")), clock = { now: Date.now() }, now = () => clock.now, net = town(root), ends = [], hosts = {}, pins = new Set();
  t.after(async () => { for (const f of ends) f(); await net.stop(); rmSync(root, { recursive: true, force: true }); });
  const serve = async (f) => { const s = http.createServer(f).listen(0, "127.0.0.1"); await once(s, "listening"); ends.push(() => { s.closeAllConnections(); s.close(); }); return `http://127.0.0.1:${s.address().port}`; };
  const add = async (name, speed = line) => {
    const money = await net.open({ key: name }), vault = new Keeper({ dir: join(root, `${name}-vault`), settings: held({ offer: {} }), state: held({ accounts: {} }), money }), host = new Host({ dir: join(root, name), sdk, now, money, vault, settings: held({ offer: { price, web: { on: true, bytes: 1e9, line: speed } } }), state: held({ accounts: {} }), pin: async (c) => pins.add(`${name} ${c}`), unpin: async (c) => pins.delete(`${name} ${c}`) });
    await host.start(); const l = host.listener(), it = hosts[name] = { host, vault, id: money.address, name, way: (q, r) => l.emit("request", q, r) }; it.serve = it.way; it.at = await serve((q, r) => it.way(q, r));
    net.books.list.set(it.id, { at: "http://127.0.0.1:9", price, free: 1e9, answer: 1440, hold: 20160, grace: 30, web: { at: it.at } }); net.give(`burned ${it.id}`, 100, net.KINDLING); return it;
  };
  for (const n of names) await add(n);
  const node = (root) => serve((q, r) => r.end(JSON.stringify({ webAddresses: [...pins].filter((p) => p.endsWith(root)).map((p) => hosts[p.split(" ")[0]].at) })));
  /** An app with a release of its own, or, with `of`, a sponsor of another's. keeper: whose box it runs on. speeds: what it measures of each keeper by name; without it, it really measures. */
  const app = async (name, { speeds, coin = 10_000, keeper, of, ...wants } = {}) => {
    const made = of?.made ?? release(sdk, [{ path: "film", type: "video/mp4", bytes: new Uint8Array(randomBytes(3 * MIB)) }]), size = [...made.volumes.values()].reduce((n, b) => n + b.length, 0), purse = await net.open({ key: name }), big = [...made.volumes].filter(([, b]) => b.length > MIB).map(([c]) => c), real = timing(sdk, made.root, big); net.give(purse.address, coin);
    const patron = new Patron({ ledger: purse, recoveryKey: newKey(), now, root: made.root, bytes: of ? 0 : Math.ceil(size * 1.1), host: hosts[keeper]?.host, state: held({ members: {}, dropped: {} }), measure: async (at) => { const n = Object.values(hosts).find((h) => h.at === at).name; return speeds && n in speeds ? speeds[n] : real(at); }, ...wants }), lookup = await node(made.root);
    /** A round of the app; then keepers see their coin, and take the release in. */
    const round = async () => { const paid = await patron.round(); for (const { host, id } of Object.values(hosts)) { await host.tick(); for (const [a, x] of Object.entries(host.accounts)) if (x.bytes && !x.held && patron.members[id]?.address === x.address) await host.hold(a, async (c) => made.volumes.get(c)).catch((e) => { if (!/Not paid/.test(e.message)) throw e; }); } return paid; };
    const read = async () => { const r = await new Release({ sdk, root: made.root, nodes: [lookup] }).open(); assert.equal((await r.get("film")).bytes.length, 3 * MIB); return r; }, member = (n) => patron.members[hosts[n].id], account = (n) => Object.entries(hosts[n].host.accounts).find(([, a]) => a.address === member(n)?.address);
    const block = (n) => `${hosts[n].at}/releases/${made.root}/${big[0]}`;
    return { made, patron, purse, round, read, member, account, block, big, rates: () => Object.fromEntries(Object.values(hosts).filter((h) => patron.members[h.id]).map((h) => [h.name, patron.members[h.id].rate])) };
  };
  return { net, hosts, add, app, clock, pins };
}
/** Readers that ask for one block over and over until `ms` have gone by: the bytes that came. */
async function hammer(url, readers, ms) {
  let bytes = 0, refused = 0; const stop = AbortSignal.timeout(ms), agent = new http.Agent({ keepAlive: true, maxSockets: Infinity });
  await Promise.all(Array.from({ length: readers }, async () => { while (!stop.aborted) await new Promise((done) => { const q = http.get(url, { agent, signal: stop }, (r) => { if (r.statusCode !== 200) { refused++; r.resume(); setTimeout(done, 20); } else r.on("data", (d) => { bytes += d.length; }); r.on("close", done).on("error", done); }).on("error", done); }); }));
  agent.destroy(); return { bytes, refused };
}

test("a list entry says where public files are served, and a wrong one spoils nothing else", () => {
  const e = { at: "https://k.example", price: 5, free: 1e9 }, read = (web) => parseEntry("k", JSON.stringify({ ...e, web })); assert.deepEqual(read({ at: "https://w.example" }).web, { at: "https://w.example" });
  for (const web of [undefined, null, {}, 7, { at: "javascript:1" }, { at: 3 }]) { const x = read(web); assert.equal(x.price, 5); assert.equal(x.web, undefined, JSON.stringify(web)); }
});
test("a busy line is shared by what is paid, however many ask; a quiet one is all for whoever does", async () => {
  const pays = { a: 3, b: 1, c: 4 }, sent = { a: 0, b: 0, c: 0 }, line = new Line({ rate: () => 40e6, weight: (id) => pays[id] }); let on = true;
  const ask = async (id) => { while (on && await line.turn(id, 65536)) { sent[id] += 65536; await new Promise((f) => setTimeout(f)); } }, all = [...Array(4).fill("a"), ...Array(200).fill("b")].map(ask), t0 = performance.now(); await new Promise((f) => setTimeout(f, 800));
  const secs = (performance.now() - t0) / 1000, { a, b } = sent; near(a / b, 3, 0.4); near((a + b) / secs, 40e6, 4e6); pays.a = 1; sent.a = sent.b = 0; await new Promise((f) => setTimeout(f, 500)); near(sent.a / sent.b, 1, 0.2); on = false; await Promise.all(all);
  on = true; sent.c = 0; const one = ask("c"), t1 = performance.now(); await new Promise((f) => setTimeout(f, 300)); near(sent.c / ((performance.now() - t1) / 1000), 40e6, 8e6); on = false; await one;
});
test("a flooded app keeps to its own part: the other's readers get theirs, and its bill does not change", { skip }, async (t) => {
  const s = await scene(t, { names: ["a"], line: 20e6 }), good = await s.app("good", { weekly: 30, wanted: 1, speeds: { a: 1 } }), hit = await s.app("hit", { weekly: 10, wanted: 1, speeds: { a: 1 } }); for (const x of [good, hit]) { await x.round(); await x.round(); }
  const alone = await hammer(good.block("a"), 4, 700);  const before = hit.account("a")[1].spent;
  const [flood, fair] = await Promise.all([hammer(hit.block("a"), 400, 1500), hammer(good.block("a"), 16, 1500)]); assert.ok(flood.refused > 0, "more than may wait are refused"); near(fair.bytes / (fair.bytes + flood.bytes), 0.75, 0.1); assert.ok(alone.bytes / 0.7 > 1.1 * (fair.bytes / 1.5), "alone it had more than its part");
  await s.hosts.a.host.tick(); assert.equal(hit.account("a")[1].spent, before, "no time went by, so nothing was charged"); assert.equal(hit.rates().a, 10);
});
test("a reader that takes its time holds up nobody", { skip }, async (t) => {
  const s = await scene(t, { names: ["a"], line: 60e6 }), app = await s.app("app", { wanted: 1, speeds: { a: 1 } }); await app.round(); await app.round();
  const held = [], { serve } = s.hosts.a; s.hosts.a.way = (q, r) => { held.push(r); serve(q, r); }; const slow = await Promise.all(Array.from({ length: 30 }, () => new Promise((f) => { const q = http.get(app.block("a"), (r) => { r.pause(); f(q); }); }))); await new Promise((f) => setTimeout(f, 1000)); /* what the system holds for them is sent first */ assert.ok(held.every((r) => r.writableLength <= 70_000), "no more than a part of it is in memory for each"); assert.ok((await hammer(app.block("a"), 4, 700)).bytes / 0.7 > 25e6, "the line is free for others"); for (const q of slow) q.destroy();
});
test("credit runs down by the week, whatever is served; at nothing it stops, is no longer announced, and is gone after some days", { skip }, async (t) => {
  const s = await scene(t, { names: ["a"] }), app = await s.app("app", { wanted: 1, weekly: 70, ahead: 3, speeds: { a: 1 } }), { host } = s.hosts.a, at = async () => (await fetch(app.block("a"))).status; await app.round(); assert.equal(app.account("a")[1].received, 30); assert.ok(s.pins.size === 1);
  for (let i = 0; i < 20; i++) await app.read(); await host.tick(); assert.equal(app.account("a")[1].spent, 0, "twenty readers cost nothing"); s.clock.now += 2 * DAY; await host.tick(); near(host.view(app.account("a")[0]).credit, 10, 1e-6); near(app.patron.credit(s.hosts.a.id), 10, 1e-6); assert.equal(await at(), 200);
  s.clock.now += DAY + 1000; assert.equal(await at(), 402, "at once, not at the next look"); await host.tick(); assert.equal(s.pins.size, 0); const [id, { address }] = app.account("a");
  s.net.give(address, 10); await host.tick(); assert.equal(s.pins.size, 1); assert.equal(await at(), 200); s.clock.now += 2 * DAY; await host.tick(); s.clock.now += 4 * DAY; await host.tick(); assert.equal(host.accounts[id], undefined); assert.equal(host.delivery.held.size, 0);
});
test("coin goes where the speed is, never more than the week's in all, and each keeper's room is paid first", { skip }, async (t) => {
  const s = await scene(t, { price: 1000 }), speeds = { a: 8e6, b: 1e6, c: 1e6 }, app = await s.app("app", { weekly: 100, away: 1000, speeds }), room = app.patron.bytes / 1e6; await app.round(); assert.ok(Object.values(app.rates()).every((x) => Math.abs(x - 100 / 3) < 1e-6), "even, before anything is known");
  await app.round(); let r = app.rates(); near(r.a, room + (100 - 3 * room) * 0.8, 1e-6); near(r.b, r.c, 1e-9); assert.ok(r.b >= room); speeds.a = 1e6; speeds.c = 8e6; for (let i = 0; i < 12; i++) { await app.round(); near(Object.values(app.rates()).reduce((a, b) => a + b), 100, 1e-6); } r = app.rates(); near(r.c, room + (100 - 3 * room) * 0.8, 0.1);
  for (let d = 0; d < 28; d++) { s.clock.now += DAY / 2; await app.round(); } const paid = Object.values(app.patron.members).reduce((n, m) => n + m.paid, 0); assert.ok(paid >= 200 && paid <= 200 + 100 * 3 / 7 + 3, `${paid} in two weeks`); // two weeks, and what is ahead
  for (const n of ["a", "b", "c"]) near(app.patron.credit(s.hosts[n].id), s.hosts[n].host.view(app.account(n)[0]).credit, 0.2);
});
test("a keeper cannot raise its pay: not by readers of its own, nor by any word of its", { skip }, async (t) => {
  const s = await scene(t), app = await s.app("app", { speeds: { a: 5, b: 5, c: 5 } }); await app.round(); await app.round(); const was = app.rates(), view = s.hosts.a.host.view; s.hosts.a.host.view = function (id) { return { ...view.call(this, id), credit: -1e9, served: 1e15, rate: 1e9, used: 1e12 }; };
  await hammer(app.block("a"), 20, 300); assert.deepEqual(await app.round(), []); assert.deepEqual(app.rates(), was);
});
test("one that serves slowly loses its coin to the others, and its place when another is to be had", { skip }, async (t) => {
  const s = await scene(t, { line: 60e6 }); s.hosts.a.host.settings.value.offer.web.line = 3e6; const app = await s.app("app", { weekly: 60 }); await app.round(); for (let i = 0; i < 4; i++) await app.round(); // measured in earnest
  const r = app.rates(); assert.ok(r.a < 6 && r.b > 15 && r.c > 15, JSON.stringify(r)); s.clock.now += 1.5 * DAY; await app.round(); assert.ok(app.member("a"), "slow is better than none"); await s.add("d", 60e6); await app.round(); await app.round(); assert.equal(app.member("a"), undefined); assert.ok(app.member("d").speed > 0);
  s.clock.now += 8 * DAY; assert.match(app.patron.state.value.dropped[s.hosts.a.id].why, /slow/);
});
test("one that sends anything but the file is let go at once and for good, with no more than it was paid ahead", { skip }, async (t) => {
  const s = await scene(t, { names: ["a", "b", "c", "d"] }), app = await s.app("app", { weekly: 70, ahead: 3 }); await app.round(); const liar = Object.values(s.hosts).find((h) => app.patron.members[h.id]), { address } = app.patron.members[liar.id];
  liar.way = (q, r) => { if (!q.url.startsWith("/releases/")) return liar.serve(q, r); const end = r.end.bind(r); r.end = (b, ...x) => { if (b?.length) { b = Buffer.from(b); b[b.length - 1] ^= 1; } return end(b, ...x); }; liar.serve(q, r); };
  for (let i = 0; i < 6; i++) await app.read(); await app.round(); assert.match(app.patron.state.value.dropped[liar.id].why, /something else/); await app.round(); assert.equal(Object.keys(app.patron.members).length, 3); for (let d = 0; d < 40; d++) { s.clock.now += DAY; await app.round(); } assert.equal(app.patron.members[liar.id], undefined); assert.ok(s.net.has("m", address) <= 10, "three days of a third of 70");
});
test("one that is away is paid nothing meanwhile, and is replaced after a day; after a week it may come back", { skip }, async (t) => {
  const s = await scene(t), app = await s.app("app", { weekly: 70, ahead: 1 }), a = s.hosts.a; await app.round(); await app.round(); const { address } = app.member("a"), had = s.net.has("m", address); a.way = (q, r) => r.destroy(); const pass = async (days) => { for (let i = 0; i < days * 10; i++) { s.clock.now += DAY / 10; await app.round(); } }; await pass(0.9); assert.ok(app.member("a")); assert.equal(s.net.has("m", address), had); await app.read();
  await pass(0.2); assert.equal(app.member("a"), undefined); assert.equal(s.net.has("m", address), had); a.way = a.serve; await app.round(); assert.equal(app.member("a"), undefined); s.clock.now += 8 * DAY; await app.round(); assert.ok(app.member("a"));
});
test("a payment for public files is not one for backups, and what was earned is fetched once", { skip }, async (t) => {
  const s = await scene(t, { names: ["a"] }), app = await s.app("app", { wanted: 1, weekly: 70, ahead: 14, speeds: { a: 1 } }), { host } = s.hosts.a; await app.round(); const [id] = app.account("a"), keeper = await s.net.open({ key: "a" }); assert.notEqual(await keeper.addressFor(id), app.account("a")[1].address);
  s.clock.now += 8 * DAY; await host.tick(); const { received, spent } = app.account("a")[1]; assert.equal(Math.floor(spent), 80); await host.collect("bank"); await host.collect("bank"); await host.tick(); await host.collect("bank"); assert.equal(s.net.has("m", "bank"), 79); assert.equal(app.account("a")[1].received, received, "what was fetched still counts as paid");
});
test("an account is its owner's alone, holds no more than its room, and a full keeper takes nobody", { skip }, async (t) => {
  const s = await scene(t), app = await s.app("app"); await app.round(); const { host, at } = s.hosts.a, [id] = app.account("a"), { made } = app, root = release(sdk, [{ path: "x", type: "text/plain", bytes: new Uint8Array(9) }]).root, open = (o) => fetch(`${at}/open`, { method: "POST", body: JSON.stringify({ rate: 1, root, ...o }) }).then((r) => r.status), hash = `${"A".repeat(27)}=`, user = `p${"0".repeat(32)}`;
  assert.equal(await open({ user: id, hash, bytes: 5 }), 403); assert.equal(await open({ user, hash, bytes: 1e9 }), 507); for (const o of [{ bytes: -1 }, { bytes: 1e6, rate: -1 }, { bytes: 1e6, rate: "x" }, { bytes: 1e6, root: "../x" }]) assert.equal(await open({ user, hash, ...o }), 400, JSON.stringify(o)); assert.equal(await open({ user, hash, bytes: 0 }), 404, "a sponsor of what is not here"); assert.equal(await open({ user, hash, bytes: 1e6 }), 200);
  await assert.rejects(host.hold(user, async () => assert.fail("nothing is fetched before it is paid for")), /Not paid/); const other = release(sdk, [{ path: "y", type: "video/mp4", bytes: new Uint8Array(randomBytes(2 * MIB)) }]); assert.equal(await open({ user, hash, bytes: 1e6, root: other.root }), 200); s.net.give(host.accounts[user].address, 5); await host.tick(); await assert.rejects(host.hold(user, async (c) => other.volumes.get(c)), /larger/); assert.equal(host.accounts[user].held, null); assert.equal((await fetch(`${at}/releases/${made.root}/..%2f..%2fetc`)).status, 404);
});
test("a new release takes the place of the one before, which is served until then", { skip }, async (t) => {
  const s = await scene(t, { names: ["a"] }), app = await s.app("app", { wanted: 1, speeds: { a: 1 } }), { host } = s.hosts.a; await app.round(); const next = release(sdk, [{ path: "film", type: "video/mp4", bytes: new Uint8Array(randomBytes(3 * MIB)) }]), old = app.block("a"), status = async (u) => (await fetch(u)).status; app.patron.root = next.root; await app.patron.round(); assert.equal(await status(old), 200);
  await host.hold(app.account("a")[0], async (c) => next.volumes.get(c)); assert.equal(await status(old), 404); assert.equal(await status(`${s.hosts.a.at}/releases/${next.root}/${next.root}`), 200); assert.deepEqual([...host.delivery.held.keys()], [next.root]);
});
test("an app that paid too late pays, and does not blame its keepers", { skip }, async (t) => {
  const s = await scene(t), app = await s.app("app"); await app.round(); await app.round(); s.clock.now += 10 * DAY; for (const { host } of Object.values(s.hosts)) await host.tick(); await app.round(); await app.round(); assert.deepEqual(app.patron.state.value.dropped, {}); assert.ok(Object.values(app.patron.members).every((m) => m.speed > 0)); await app.read();
});
test("rooms that cost more than the week's coin are not hired", { skip }, async (t) => { const s = await scene(t, { price: 1000 }), app = await s.app("app", { weekly: 8 }); await app.round(); assert.equal(Object.keys(app.patron.members).length, 2); });
/** Two people who each keep for others and have an app: Ana with keeper a, Ben with keeper b. */
async function pair(t, ana = {}, ben = {}, names = ["a", "b"]) {
  const s = await scene(t, { names, line: 20e6 }), A = await s.app("ana", { keeper: "a", wanted: 1, weekly: 10, speeds: { b: 1 }, ...ana }), B = await s.app("ben", { keeper: "b", wanted: 1, weekly: 10, speeds: { a: 1 }, ...ben }); return { s, A, B, rounds: async (n = 3) => { for (let i = 0; i < n; i++) { await A.round(); await B.round(); } } };
}
test("bytes for bytes: two who serve each other need no coin at all", { skip }, async (t) => {
  const { s, A, B, rounds } = await pair(t, { coin: 0 }, { coin: 0 }); await rounds(); for (const [x, n] of [[A, "b"], [B, "a"]]) { assert.ok(x.member(n).speed > 0); assert.equal(x.member(n).rate, 0); assert.equal(x.member(n).service, 10); await x.read(); assert.equal(await x.purse.balance(), 0); }
  for (let d = 0; d < 20; d++) { s.clock.now += DAY; await rounds(1); } await A.read(); await B.read();
});
test("where one is worth more to the other, only the difference is paid in coin", { skip }, async (t) => {
  const { s, A, B, rounds } = await pair(t, { weekly: 10 }, { weekly: 6 }); await rounds(); assert.equal(A.member("b").rate, 4); assert.equal(B.member("a").rate, 0); assert.equal(s.hosts.b.host.given(A.made.root), 10); assert.equal(s.hosts.a.host.given(B.made.root), 10);
  const had = await Promise.all([A, B].map((x) => x.purse.balance())); for (let d = 0; d < 28; d++) { s.clock.now += DAY / 2; await rounds(1); } const now = await Promise.all([A, B].map((x) => x.purse.balance())); assert.equal(now[1], had[1]); near(had[0] - now[0], 8 + 10, 10); // two weeks of 4, and a fee for each payment
});
test("one that stops serving loses what it was given for it at the next look, and must pay coin", { skip }, async (t) => {
  const { s, A, B, rounds } = await pair(t, { speeds: {} }, {}); await rounds(); assert.equal(B.member("a").rate, 0); const { b } = s.hosts, had = await B.purse.balance(); b.way = (q, r) => (q.url.startsWith("/releases/") ? r.destroy() : b.serve(q, r));
  await A.patron.round(); assert.equal(s.hosts.a.host.given(B.made.root), 0); assert.equal((await fetch(B.block("a"))).status, 402, "nothing for nothing"); await B.round(); assert.equal(B.member("a").rate, 10); assert.ok(await B.purse.balance() < had, "Ben pays coin now"); await B.read();
  b.way = b.serve; await rounds(2); assert.equal(B.member("a").rate, 0, "it serves again, and is served again"); assert.ok(A.member("b").speed > 0);
});
test("nobody can claim another keeper's service, and a keeper that lies of what it gives only loses by it", { skip }, async (t) => {
  const { s, A, B, rounds } = await pair(t); await rounds(); const { a, b } = s.hosts, thief = await s.net.open({ key: "thief" }), ben = b.host.wallet, hash = `${"A".repeat(27)}=`, user = `p${"0".repeat(32)}`, open = (keeper) => fetch(`${a.at}/open`, { method: "POST", body: JSON.stringify({ user, hash, root: B.made.root, bytes: 1e6, rate: 0, keeper }) }).then((r) => r.status);
  assert.equal(await open({ ...thief.vouch(oath(a.id, user)), id: b.id }), 403, "signed by another"); assert.equal(await open(ben.vouch(oath(a.id, B.account("a")[0]))), 403, "Ben's word for another account"); assert.equal(await open(ben.vouch(oath("other", user))), 403, "Ben's word at another keeper"); assert.equal(await open({ id: b.id }), 403); assert.equal(await open(a.host.wallet.vouch(oath(a.id, user))), 403, "itself"); assert.equal(await open(thief.vouch(oath(a.id, user))), 200); assert.equal(a.host.view(user).service, 0, "its own word, and it serves nobody");
  const was = a.host.given(B.made.root), view = b.host.view; b.host.view = function (id) { return { ...view.call(this, id), service: 1e9 }; }; await rounds(1); assert.equal(A.member("b").rate, 0, "it is paid no coin"); assert.equal(a.host.given(B.made.root), was, "and is given no more");
});
test("those already served are hired first", { skip }, async (t) => { for (let i = 0; i < 4; i++) { const { A, B } = await pair(t, { wanted: 3, speeds: { b: 1, a: 1 } }, {}, ["a", "b", "c", "d", "e", "f"]); B.patron.wanted = 5; await B.round(); A.patron.wanted = 1; await A.round(); assert.ok(A.member("b")); } });
test("a sponsor can pay for all of somebody else's release; when it stops, and nobody else pays, the release goes", { skip }, async (t) => {
  const s = await scene(t, { names: ["a"] }), app = await s.app("app", { coin: 0, weekly: 0, wanted: 1, speeds: { a: 1 } }), fan = await s.app("fan", { of: app, weekly: 7, wanted: 1, speeds: { a: 1 } }), both = async () => { await app.round(); await fan.round(); await app.round(); }; await fan.round(); assert.equal(fan.member("a"), undefined, "nothing to sponsor before there is an app");
  await both(); await both(); assert.ok(app.member("a").speed > 0); assert.equal(await app.purse.balance(), 0); assert.equal(s.hosts.a.host.given(app.made.root), 7); await app.read(); for (let d = 0; d < 20; d++) { s.clock.now += DAY; await both(); } await app.read(); assert.ok(await fan.purse.balance() < 10_000 - 18);
  s.clock.now += 4 * DAY; await s.hosts.a.host.tick(); assert.equal((await fetch(app.block("a"))).status, 402); assert.equal(s.pins.size, 0); s.clock.now += 4 * DAY; await s.hosts.a.host.tick(); assert.equal(s.hosts.a.host.delivery.held.size, 0);
});
test("coin, a sponsor and service add up, and the line goes by the sum", { skip }, async (t) => {
  const { s, A, B, rounds } = await pair(t, { weekly: 15 }, { weekly: 5 }), fan = await s.app("fan", { of: A, weekly: 10, wanted: 1, speeds: { b: 1 } }), other = await s.app("other", { weekly: 25 / 3, wanted: 1, speeds: { b: 1 } }); fan.patron.not = other.patron.not = [s.hosts.a.id]; await rounds(); await fan.round(); await other.round(); await other.round(); await rounds(1); const { host } = s.hosts.b;
  assert.equal(A.member("b").service, 5); assert.equal(A.member("b").rate, 10); near(host.given(A.made.root), 25, 1e-9); const [x, y] = await Promise.all([hammer(A.block("b"), 16, 1500), hammer(other.block("b"), 16, 1500)]); near(x.bytes / (x.bytes + y.bytes), 0.75, 0.1);
});
test("a sponsor that gives less than the room costs does not keep a release there", { skip }, async (t) => {
  const s = await scene(t, { names: ["a"], price: 1000 }), app = await s.app("app", { weekly: 10, wanted: 1, speeds: { a: 1 } }), fan = await s.app("fan", { of: app, weekly: 1, ahead: 70, wanted: 1, speeds: { a: 1 } }), { host } = s.hosts.a; await app.round(); await fan.round(); await app.round(); assert.equal(host.given(app.made.root), 11);
  s.clock.now += 5 * DAY; await host.tick(); assert.equal(host.given(app.made.root), 1); assert.equal((await fetch(app.block("a"))).status, 402); s.clock.now += 4 * DAY; await host.tick(); assert.ok(host.given(app.made.root) === 1, "the sponsor still pays"); assert.equal(host.delivery.held.size, 0);
});
test("coming as ten gets no more than coming as one, and one that is new no less than one that came long ago", { skip }, async (t) => {
  const s = await scene(t, { names: ["a"] }), one = { wanted: 1, speeds: { a: 1 } }, { host } = s.hosts.a, weight = (x) => host.weight(x.made.root), old = await s.app("old", { ...one, weekly: 10 }); await old.round(); for (let i = 0; i < 40; i++) { s.clock.now += DAY; await old.round(); }
  const ten = await Promise.all(Array.from({ length: 10 }, (_, i) => s.app(`ten${i}`, { ...one, weekly: 1 }))); for (const x of [...ten, ...ten, old]) await x.round(); near(ten.reduce((n, x) => n + weight(x), 0), weight(old), 1e-9);
});
test("who pays a keeper for backups is served better by it, but backups do not pay for the app's room, and only their owner can name them", { skip }, async (t) => {
  const s = await scene(t, { names: ["a"] }), { vault, host, id, at } = s.hosts.a, one = { wanted: 1, speeds: { a: 1 } }, app = await s.app("app", { ...one, weekly: 10, backups: () => [id] }), plain = await s.app("plain", { ...one, weekly: 10 }), login = loginAt(app.patron.recoveryKey, id);
  vault.state.change((v) => { v.accounts[login.user] = { hash: passwordHash(login.password), used: 2e9, price: 10, received: 100, spent: 0, dry: null }; }); for (const x of [app, plain, app, plain]) await x.round(); assert.equal(host.weight(app.made.root), 30); assert.equal(host.weight(plain.made.root), 10); assert.equal(host.given(app.made.root), 10);
  vault.state.change((v) => { v.accounts[login.user].dry = 1; }); assert.equal(host.weight(app.made.root), 10, "backups no longer paid for");
  const open = (client) => fetch(`${at}/open`, { method: "POST", body: JSON.stringify({ user: `p${"0".repeat(32)}`, hash: `${"A".repeat(27)}=`, root: app.made.root, bytes: 1e6, rate: 1, client }) }).then((r) => r.status); assert.equal(await open({ user: login.user, hash: "guess" }), 403); assert.equal(await open({ user: "constructor" }), 403); assert.equal(await open({}), 403);
  const none = await s.app("none", { ...one, weekly: 0, coin: 0, backups: () => [id] }); none.patron.recoveryKey = app.patron.recoveryKey; vault.state.change((v) => { v.accounts[login.user].dry = null; }); await none.round(); await none.round(); assert.ok(!host.delivery.held.has(none.made.root));
});
