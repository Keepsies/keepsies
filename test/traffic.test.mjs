// Paying for traffic, with no chain and no browser: keepers that serve for coin, an app that hires them, and
// readers that are the real loader. HEARTH is the folder of @hearthnet/hearth, for the Lattice SDK.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { newKey } from "../src/backup.mjs";
import { Host } from "../src/host.mjs";
import { parseEntry } from "../src/ledger.mjs";
import { Patron } from "../src/patron.mjs";
import { release } from "../src/release.mjs";
import { Release } from "../src/web/loader.mjs";
import { town } from "./town.mjs";

const SDK = join(process.env.HEARTH ?? "/usr/local/lib/node_modules/@hearthnet/hearth", "vendor/lattice-sdk.js"), skip = existsSync(SDK) ? false : "no Lattice SDK here";
const sdk = skip ? null : await import(SDK), held = (value) => ({ value, change(f) { const next = structuredClone(this.value), r = f(next); this.value = next; return r; } }), MIB = 1 << 20, DAY = 24 * 3600_000;
const near = (a, b, by) => assert.ok(Math.abs(a - b) <= by, `${a} is not near ${b}`);

/** An app of about 3 MB, its keepers at `price` a GB served, and time that only a test moves. */
async function scene(t, { names = ["a", "b", "c"], price = 1000, keep = 1, ...wants } = {}) {
  const root = mkdtempSync(join(tmpdir(), "traffic-")), clock = { now: Date.now() }, now = () => clock.now, net = town(root), ends = [], hosts = {}, pins = new Set();
  t.after(async () => { for (const f of ends) f(); await net.stop(); rmSync(root, { recursive: true, force: true }); });
  const serve = async (f) => { const s = http.createServer(f).listen(0, "127.0.0.1"); await once(s, "listening"); ends.push(() => { s.closeAllConnections(); s.close(); }); return `http://127.0.0.1:${s.address().port}`; };
  const made = release(sdk, [{ path: "film", type: "video/mp4", bytes: new Uint8Array(randomBytes(3 * MIB)) }]), size = [...made.volumes.values()].reduce((n, b) => n + b.length, 0);
  const add = async (name) => {
    const money = await net.open({ key: name }), host = new Host({ dir: join(root, name), sdk, now, money, settings: held({ offer: { price: keep, web: { on: true, bytes: 1e9, price } } }), state: held({ accounts: {} }), pin: async (c) => pins.add(`${name} ${c}`), unpin: async (c) => pins.delete(`${name} ${c}`) });
    await host.start(); const l = host.listener(), it = hosts[name] = { host, id: money.address, name, way: (q, r) => l.emit("request", q, r) }; it.at = await serve((q, r) => it.way(q, r));
    net.books.list.set(it.id, { at: "http://127.0.0.1:9", price: keep, free: 1e9, answer: 1440, hold: 20160, grace: 30, web: { at: it.at, price } }); net.give(`burned ${it.id}`, 100, net.KINDLING); return it;
  };
  for (const n of names) await add(n);
  const key = newKey(), purse = await net.open({ key: "app" }); net.give(purse.address, 10_000);
  const patron = new Patron({ ledger: purse, recoveryKey: key, now, bytes: Math.ceil(size * 1.1), state: held({ members: {}, dropped: {} }), ...wants });
  /** What a day's rounds do: the app pays, keepers see it, and take the release in. */
  const quiet = async (host) => { for (const end = Date.now() + 5000; [...host.out.values()].some((n) => n) && Date.now() < end;) await new Promise((f) => setTimeout(f, 5)); }; // a reader has all of an answer a moment before the keeper knows
  const settle = async () => { for (const { host } of Object.values(hosts)) await quiet(host); const paid = await patron.round(); for (const { host, id } of Object.values(hosts)) { await host.tick(); for (const [a, x] of Object.entries(host.accounts)) if (!x.dry && patron.members[id]?.address === x.address) await host.hold(a, made.root, async (c) => made.volumes.get(c)); } return paid; };
  const node = await serve((q, r) => r.end(JSON.stringify({ webAddresses: [...pins].filter((p) => p.endsWith(made.root)).map((p) => hosts[p.split(" ")[0]].at) })));
  /** One reader: takes the film, and says what it got unless it is a bot. */
  const read = async ({ says = true, only } = {}) => { const r = new Release({ sdk, root: made.root, nodes: [node] }); if (only) r.find = async () => [hosts[only].at]; await r.open(); const { bytes } = await r.get("film"); assert.equal(bytes.length, 3 * MIB); if (says) patron.report(JSON.parse(JSON.stringify(Object.fromEntries(r.got)))); return r; };
  const tick = async (name) => { await quiet(hosts[name].host); await hosts[name].host.tick(); }, account = (name) => Object.values(hosts[name].host.accounts)[0], view = (name) => hosts[name].host.view(Object.keys(hosts[name].host.accounts)[0]);
  return { net, hosts, tick, add, patron, purse, settle, read, made, size, clock, pins, account, view, all: () => Object.values(hosts) };
}

test("a list entry says where public files are served and for how much, and a wrong one spoils nothing else", () => {
  const e = { at: "https://k.example", price: 5, free: 1e9 }, read = (web) => parseEntry("k", JSON.stringify({ ...e, web }));
  assert.deepEqual(read({ at: "https://w.example", price: 9 }).web, { at: "https://w.example", price: 9 });
  for (const web of [undefined, null, {}, 7, { at: "javascript:1", price: 1 }, { at: "https://w.example", price: -1 }, { at: "https://w.example", price: 0.5 }, { at: 3, price: 1 }]) { const x = read(web); assert.equal(x.price, 5); assert.equal(x.web, undefined, JSON.stringify(web)); }
});
test("an app pays, readers read, and the keeper's count and the pages' agree", { skip }, async (t) => {
  const s = await scene(t); await s.patron.hire(); s.clock.now += 60_000; const first = await s.settle(); assert.deepEqual(first.map((x) => x.amount), [10, 10, 10], "never more than is to be paid ahead"); assert.equal(s.pins.size, 3);
  for (let i = 0; i < 6; i++) await s.read(); await s.settle();
  for (const { name, id } of s.all()) { const m = s.patron.members[id]; near(m.claimed, m.reported, 3 * 70_000); near(s.view(name).credit, s.patron.credit(id), 0.01); }
  const sent = s.all().reduce((n, { name }) => n + s.view(name).served, 0); assert.ok(sent >= 18 * MIB && sent < 19 * MIB, `${sent} sent`); assert.deepEqual(s.patron.state.value.dropped, {});
});
test("nothing goes out without credit for all of it, however many ask at once; then it is no longer announced, and after some days gone", { skip }, async (t) => {
  const s = await scene(t, { ahead: 10 }); await s.settle(); const { host, at } = s.hosts.a, root = s.made.root, cids = [...s.made.volumes.keys()], pay = s.account("a").received; assert.equal(pay, 10); // 10 MB at 1,000 coin a GB
  const all = await Promise.all(Array.from({ length: 40 }, async (_, i) => { const r = await fetch(`${at}/releases/${root}/${cids[i % cids.length]}`); return [r.status, (await r.arrayBuffer()).byteLength]; }));
  const sent = all.filter(([x]) => x === 200).reduce((n, [, b]) => n + b, 0); assert.ok(all.some(([x]) => x === 402), "some were refused"); assert.ok(sent <= 10e6 && sent > 8e6, `${sent}`);
  await s.tick("a"); assert.ok(s.view("a").credit >= 0 && s.view("a").credit < 1.1); assert.equal(s.view("a").served, sent, "the count is what was sent"); assert.ok(!s.pins.has(`a ${root}`), "not announced");
  await s.read({ only: "b" }); await assert.rejects(s.read({ only: "a" }), /No keeper gave/);
  // Coin again, and it is back.
  s.net.give(s.account("a").address, 10); await host.tick(); assert.ok(s.pins.has(`a ${root}`)); await s.read({ only: "a" });
  s.clock.now += 200_000 * DAY; await host.tick(); s.clock.now += 4 * DAY; await host.tick(); assert.equal(s.account("a"), undefined); assert.equal(host.delivery.held.size, 0);
});
test("a reader that leaves in the middle is counted for what was sent to it", { skip }, async (t) => {
  const s = await scene(t); await s.settle(); const { host, at } = s.hosts.a, big = [...s.made.volumes].find(([, b]) => b.length > MIB)[0], url = new URL(`${at}/releases/${s.made.root}/${big}`);
  const q = http.get(url); const [r] = await once(q, "response"); await once(r, "readable"); q.destroy(); await s.tick("a");
  assert.ok(s.view("a").served <= MIB + 300 && s.view("a").served > 0); near(s.view("a").credit, 10 - s.view("a").served / 1e6, 0.001);
  const before = s.view("a").served; assert.equal((await fetch(url, { method: "HEAD" })).status, 200); await host.tick(); assert.equal(s.view("a").served, before, "a HEAD is free");
});
test("a keeper that claims more than it served is let go, another is hired, and it takes no more than it was paid ahead", { skip }, async (t) => {
  for (const lie of [(n) => n * 5 + 20 * MIB, () => 1e15]) {
    const s = await scene(t, { names: ["a", "b", "c", "d"], ahead: 20 }); await s.settle(); const liar = s.all().find(({ id }) => s.patron.members[id]), { host } = liar, view = host.view; host.view = function (id) { const v = view.call(this, id); return { ...v, served: lie(v.served) }; };
    for (let i = 0; i < 9; i++) await s.read(); await s.settle();
    assert.match(s.patron.state.value.dropped[liar.id], /claims more/); assert.equal(Object.keys(s.patron.members).length, 3); assert.equal(Object.keys(s.patron.state.value.dropped).length, 1, "the honest stay");
    for (let i = 0; i < 5; i++) { for (let j = 0; j < 3; j++) await s.read(); await s.settle(); } assert.equal(s.account(liar.name).received, 20, "paid once"); assert.ok(!s.patron.members[liar.id], "and never hired again");
  }
});
test("a keeper that adds a little each day gets half of what is paid ahead and a quarter of what it truly served, and no more", { skip }, async (t) => {
  const s = await scene(t, { ahead: 20, week: 1000 }); await s.settle(); const { host, id } = s.hosts.a, view = host.view; let extra = 0; host.view = function (x) { const v = view.call(this, x); return { ...v, served: v.served + extra }; };
  let days = 0, got = 0; for (; days < 30 && s.patron.members[id]; days++) { extra += 2e6; s.clock.now += DAY; await s.read(); got = s.patron.members[id].reported; await s.settle(); } // 2 coin a day
  assert.ok(days >= 5 && days < 30, `${days} days`); near(extra, 10e6 + 0.25 * got, 2.3e6);
});
test("bots that say nothing make no keeper a liar, for they come to all of them", { skip }, async (t) => {
  const s = await scene(t, { ahead: 50, week: 1000 }); await s.settle(); for (let i = 0; i < 4; i++) for (const { name } of s.all()) { await s.read({ only: name }); for (let j = 0; j < 4; j++) await s.read({ only: name, says: false }); if (name === "c") await s.settle(); }
  await s.settle(); assert.ok(s.patron.members[s.hosts.a.id].claimed > 4 * s.patron.members[s.hosts.a.id].reported); assert.deepEqual(s.patron.state.value.dropped, {});
});
test("with no page reporting, nobody is let go and nobody is paid for traffic nobody saw", { skip }, async (t) => {
  const s = await scene(t); await s.settle(); for (const { name } of s.all()) for (let j = 0; j < 2; j++) await s.read({ only: name, says: false }); assert.deepEqual(await s.settle(), []); assert.equal(Object.keys(s.patron.members).length, 3);
});
test("a keeper that reads its own files and reports it, as many readers, gets the week's limit and no more", { skip }, async (t) => {
  const s = await scene(t, { ahead: 10, week: 25 }); await s.settle(); const { host, id, at } = s.hosts.a, view = host.view; let made = 0; host.view = function (x) { const v = view.call(this, x); return { ...v, served: v.served + made }; };
  for (let i = 0; i < 20; i++) { made += 9e6; s.patron.report({ [at]: 9e6 }); await s.settle(); } assert.ok(s.patron.members[id], "it cannot be told from a busy one"); assert.equal(s.account("a").received, 25);
  s.clock.now += 8 * DAY; await s.settle(); assert.ok(s.account("a").received > 25 && s.account("a").received <= 50, "a new week");
});
test("reports from anyone are only numbers", { skip }, async (t) => {
  const s = await scene(t); await s.settle(); const { at, id } = s.hosts.a; for (const bad of [null, 7, "x", [], { [at]: -5 }, { [at]: 1.5 }, { [at]: "9" }, { [at]: Infinity }, { "http://other": 9 }, { __proto__: 5 }]) s.patron.report(bad); assert.equal(s.patron.members[id].reported, 0);
});
test("a keeper that is away for long is replaced; one that takes coin and gives no file is too", { skip }, async (t) => {
  const s = await scene(t, { names: ["a", "b", "c"], look: async (at) => { if (at === s.hosts.b.at) throw new Error("gave nothing"); } }); await s.settle(); await s.settle(); await s.add("d"); await s.add("e"); const away = s.hosts.a; away.way = (q, r) => r.destroy();
  s.clock.now += DAY / 2; await s.settle(); assert.ok(s.patron.members[away.id], "half a day is not long"); s.clock.now += DAY; await s.settle(); assert.deepEqual(Object.keys(s.patron.members).sort(), [s.hosts.c.id, s.hosts.d.id, s.hosts.e.id].sort());
});
test("a payment for public files is not one for backups, and what was earned is fetched once", { skip }, async (t) => {
  const s = await scene(t, { ahead: 60, week: 1000 }); await s.settle(); const { host } = s.hosts.a, [id] = Object.keys(host.accounts), keeper = await s.net.open({ key: "a" }); assert.notEqual(await keeper.addressFor(id), s.account("a").address);
  for (let i = 0; i < 10; i++) await s.read({ only: "a" }); s.clock.now += 8 * DAY; await s.tick("a"); const { received, spent } = s.account("a"), whole = Math.floor(spent); assert.ok(whole >= 30); await host.collect("bank"); assert.equal(s.net.has("m", "bank"), whole - 1); await host.collect("bank"); await host.tick(); await host.collect("bank");
  assert.equal(s.net.has("m", "bank"), whole - 1); assert.equal(s.account("a").received, received, "what was fetched still counts as paid"); near(s.view("a").credit, received - spent, 0.001);
});
test("an account is its owner's alone, holds no more than its room, and a full keeper takes nobody", { skip }, async (t) => {
  const s = await scene(t); await s.settle(); const { host, at } = s.hosts.a, [id] = Object.keys(host.accounts), open = (o) => fetch(`${at}/open`, { method: "POST", body: JSON.stringify(o) }).then((r) => r.status), hash = `${"A".repeat(27)}=`, user = `p${"0".repeat(32)}`;
  assert.equal((await fetch(`${at}/${id}/account`)).status, 401); assert.equal(await open({ user: id, hash, bytes: 5 }), 403); assert.equal(await open({ user, hash, bytes: 1e9 }), 507); assert.equal(await open({ user, hash, bytes: -1 }), 400); assert.equal(await open({ user, hash, bytes: 1e6 }), 200);
  await assert.rejects(host.hold(user, s.made.root, async () => assert.fail("nothing is fetched before a coin")), /credit/); s.net.give(host.accounts[user].address, 5); await host.tick();
  await assert.rejects(host.hold(user, s.made.root, async (c) => s.made.volumes.get(c)), /larger/); assert.deepEqual(host.accounts[user].releases, []); assert.equal((await fetch(`${at}/releases/${s.made.root}/..%2f..%2fetc`)).status, 404);
});
