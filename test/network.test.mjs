import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { newKey } from "../src/backup.mjs";
import { Count } from "../src/count.mjs";
import { SETTINGS, STATE } from "../src/defaults.mjs";
import { Store } from "../src/files.mjs";
import { coinKey } from "../src/identity.mjs";
import { Network, draw, fixed, usualRate } from "../src/network.mjs";
import { bytesOf, rootOf } from "../src/shelf.mjs";
import { Storage } from "../src/storage.mjs";
import { town } from "./town.mjs";

test("coin burned is the chance to be hired: a name split in ten gains nothing, and one that burned nothing is never drawn", () => {
  const honest = Array.from({ length: 80 }, (_, i) => ({ id: `h${i}`, burned: 10 })), count = (list) => { let n = 0; for (let t = 0; t < 10000; t++) n += draw(list)[0].id[0] === "x"; return n / 10000; };
  const one = count([...honest, { id: "x", burned: 200 }]), ten = count([...honest, ...Array.from({ length: 10 }, (_, i) => ({ id: `x${i}`, burned: 20 }))]);
  assert.ok(Math.abs(one - 0.2) < 0.03 && Math.abs(ten - 0.2) < 0.03, `${one} ${ten}`);
  assert.deepEqual(draw([{ id: "a", burned: 0 }]), []);
});
test("names that never leave do not fill an owner's places as others come and go", () => {
  const N = 25, held = (chance, owner) => {
    let honest = Array.from({ length: 80 }, (_, i) => ({ id: `h${owner} ${i}`, burned: 10 })); const stay = Array.from({ length: 80 }, (_, i) => ({ id: `x${owner} ${i}`, burned: 2.5 })), mine = new Map(draw([...honest, ...stay], chance).slice(0, N).map((e) => [e.id, e]));
    for (let gone = 0; gone < 400; gone++) { const i = gone % 80; mine.delete(honest[i].id); honest = honest.with(i, { id: `h${owner} ${80 + gone}`, burned: 10 }); for (const e of draw([...honest, ...stay].filter((x) => !mine.has(x.id)), chance).slice(0, N - mine.size)) mine.set(e.id, e); }
    return [...mine.keys()].filter((id) => id[0] === "x").length / N;
  }, mean = (f) => Array.from({ length: 40 }, (_, i) => f(i)).reduce((a, b) => a + b) / 40;
  const own = mean((i) => held(fixed(`owner ${i}`), i)), anew = mean((i) => held(undefined, i)); assert.ok(own < 0.36, `${own} of the places with 20% of the coin`); assert.ok(anew > 0.5, `${anew} when drawn anew each time`);
});
test("the same words put keepers in the same order on a new machine, and others in another", () => {
  const list = Array.from({ length: 30 }, (_, i) => ({ id: `k${i}`, burned: 1 + i % 3 })), net = (recoveryKey, machine = 0) => draw(list, new Network({ ledger: {}, recoveryKey, machine, state: { value: { members: {} } }, bytes: 1 }).chance).map((e) => e.id);
  const [a, b] = [newKey(), newKey()]; assert.deepEqual(net(a), net(a)); assert.notDeepEqual(net(a), net(b)); assert.notDeepEqual(net(a), net(a, 1));
});
test("the usual rate is not moved by names without coin behind them", () => {
  const list = [{ rate: 5, burned: 10 }, { rate: 6, burned: 10 }, { rate: 7, burned: 10 }];
  assert.equal(usualRate(list), 6); assert.equal(usualRate([...list, ...Array(50).fill({ rate: 900, burned: 0 })]), 6); assert.equal(usualRate([]), 0);
});
test("a backup waits until so many keepers have seen its payment that it can go on, though some look only now and then", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "slow-")), net = town(root), key = newKey();
  for (const name of ["a", "b", "c", "d"]) await net.keeper(name);
  const slow = net.keepers.slice(2).map(({ k }) => { const tick = k.tick; k.tick = async () => {}; return () => { k.tick = tick; }; });
  net.give((await net.open({ key: coinKey(key) })).address, 1000);
  const storage = new Storage({ data: join(root, "box"), settings: new Store(join(root, "settings.json"), { ...SETTINGS, recoveryKey: key, keyConfirmed: true }), state: new Store(join(root, "state.json"), STATE), door: { way: async (at) => at, only() {} }, open: net.open });
  t.after(async () => { await storage.stop(); await net.stop(); rmSync(root, { recursive: true, force: true }); });
  setTimeout(() => slow.forEach((wake) => wake()), 2000);
  await storage.ready(1e6, () => {}, { wait: 20_000, every: 50 });
  assert.equal((await fetch(`${storage.url}config`, { method: "HEAD" })).status, 404); // nothing there yet, and it can tell
});
/** Gives each keeper of a box files of `bytes` in all, with nothing in them: a list to sign for, as long as the count is what is looked at. */
function fill(x, t_) {
  const { net } = x, ids = Object.keys(net.members), all = net.bytes * net.times(ids.length) / Math.max(1, Math.min(net.wanted, ids.length)), lists = (x.lists ??= new Map());
  const list = (id) => { if (!lists.has(id)) lists.set(id, []); return lists.get(id); }; net.spread.check = async () => null; net.spread.shelf = async ({ id }) => { const files = [...list(id)]; return { files, root: files.length ? rootOf(files) : null, bytes: bytesOf(files) }; };
  for (const id of ids) { const files = list(id), more = Math.round((all - bytesOf(files) - 32) / 1024), { k } = t_.keepers.find((o) => o.id === id), it = k.servers.get(net.members[id].deal.id); if (it) { if (more > 100) files.push([`data/${files.length}`, "0".repeat(64), more]); it.shelf.files = files; it.shelf.list = async () => files; } }
}
/** Boxes that each keep for others and have backups of their own, on one count with those they know. */
async function boxes(t, asks, wants = {}) {
  const root = mkdtempSync(join(tmpdir(), "count-")), t_ = town(root); t.after(async () => { await t_.stop(); rmSync(root, { recursive: true, force: true }); }); const all = [];
  for (const [name, { rate = 1000, bytes = 1e9, coin = 1e5, known = true, ...more }] of Object.entries(asks)) {
    const { k, id } = await t_.keeper(name, 5e9, rate), purse = await t_.open({ key: `${name} purse` }); t_.give(purse.address, coin);
    all.push({ k, id, purse, spent: () => coin - t_.has("m", purse.address), net: new Network({ ledger: purse, recoveryKey: newKey(), state: { value: { members: {}, disputes: {}, dropped: {} }, change(f) { f(this.value); } }, bytes, wanted: 1, ahead: 100, payEvery: 70, away: 1e4, not: [id], ...(known && { count: k.count }), ...wants, ...more }) });
  }
  return { t_, all, pass: async (blocks = 0, by = 50) => { for (let n = 0; n <= blocks; n += by) { if (blocks && n) t_.books.height += by; for (const x of all) { await x.k.tick(); if (x.net.wanted) fill(x, t_); await x.net.round(); await x.net.show(); } } } };
}
const only = (x) => Object.values(x.net.members)[0], near = (a, b, by = 0.01) => assert.ok(Math.abs(a - b) <= by, `${a} is not near ${b}`);
test("a buyer and its keeper have the same bill for what is there, and coin is sent about when it was chosen", async (t) => {
  const { t_, all: [a, b], pass } = await boxes(t, { a: { known: false }, b: { bytes: 1, known: false } }); b.net.wanted = 0; await pass(); const id = only(a).deal.id; assert.equal(a.spent(), 101, "100 blocks of a GB at a coin a block, and the fee"); await pass(1000); near(a.net.credit(b.id), b.k.view(id).credit);
  const got = t_.has("m", only(a).deal.address); assert.ok(got >= 1000 && got <= 1100, `${got}`); a.net.bytes *= 2; await pass(450); near(a.net.credit(b.id), b.k.view(id).credit); near(only(a).deal.room, 2e9, 2000);
});
test("two who keep as much for each other: each pays the other ahead once at most, and then neither pays anything", async (t) => {
  const { all: [a, b], pass } = await boxes(t, { a: {}, b: {} }); await pass(); await pass(); const was = [a.spent(), b.spent()]; assert.ok(was[0] <= 101 && was[1] <= 101, `${was}`); await pass(3000); assert.deepEqual([a.spent(), b.spent()], was); for (const [x, y] of [[a, b], [b, a]]) { assert.ok(x.k.view(only(y).deal.id).good); near(x.k.count.stands(y.id), -y.k.count.stands(x.id)); }
});
test("three that keep for each other, one of them ten times as much, all stay", async (t) => {
  const { all, pass } = await boxes(t, { a: { bytes: 3e9 }, b: { bytes: 3e8 }, c: { bytes: 3e8 } }, { wanted: 2, away: 1440 }); for (let n = 0; n < 12; n++) await pass(360, 60);
  for (const x of all) { assert.deepEqual(x.net.state.value.dropped, {}); assert.equal(Object.keys(x.net.members).length, 2); for (const m of Object.values(x.net.members)) assert.ok(m.held && m.deal.room > 0); }
});
test("what is not even is paid by one side: by how much is kept, and at each keeper's own rate", async (t) => {
  const { all: [a, b], pass } = await boxes(t, { a: { bytes: 3e9 }, b: {} }); await pass(); await pass(); const was = [a.spent(), b.spent()]; await pass(1000); near(a.spent() - was[0], 2000, 215); assert.equal(b.spent(), was[1]); near(a.k.count.stands(b.id), -b.k.count.stands(a.id));
  const two = await boxes(t, { a: { rate: 1500 }, b: { rate: 1000 } }, { over: 5 }), [c, d] = two.all; await two.pass(); await two.pass(); const had = [c.spent(), d.spent()]; await two.pass(1000); near(d.spent() - had[1], 500, 160); assert.equal(c.spent(), had[0]);
}); // and at most what is ahead, and a fee for each
test("one that denies what is kept for it is paid in coin, and then owes as much: its own room is no longer paid for", async (t) => {
  const { all: [a, b], pass } = await boxes(t, { a: {}, b: {} }); await pass(); await pass(); await pass(100); const was = a.spent(), rate = b.k.count.buyers[0].credit; b.k.count.buyers[0].credit = () => 0; b.k.count.buyers[0].rate = () => 0; b.k.count.buyers[0].advance = () => 0; b.k.count.holders[0].credit = ((f) => (id) => f.call(b.k, id) - 200)(b.k.credit);
  await pass(1600); assert.ok(a.spent() > was, "it wants coin"); assert.ok(a.spent() - was <= 1920, `no more than for its own room: ${a.spent() - was}`); assert.ok(!a.k.view(only(b).deal.id).good, "and so it is owed as much here"); assert.ok(rate);
});
test("no count is shared unless a box says who it is, and it can stop saying so", async (t) => {
  const { all: [a, b], pass } = await boxes(t, { a: { known: false }, b: { known: false } }); await pass(); await pass(500); assert.equal(Object.values(b.k.accounts)[0].peer, null); assert.ok(a.spent() > 500 && b.spent() > 500); a.net.count = a.k.count; await pass(1440, 720); assert.equal(Object.values(b.k.accounts)[0].peer, a.id); a.net.count = new Count(); await pass(1440, 720); assert.equal(Object.values(b.k.accounts)[0].peer, null); assert.equal(a.k.count.buyers.length, 0);
});
test("a new box learns what it asked for from its own signature, whatever the keeper says; and what it owes, up to what can be owed", async (t) => {
  const { all: [a, b], pass } = await boxes(t, { a: { known: false }, b: { known: false } }); b.net.wanted = 0; await pass(); await pass(50); a.net.bytes *= 2; await pass(450); const m = only(a), id = m.deal.id, state = () => ({ value: { members: {}, disputes: {}, dropped: {} }, change(f) { f(this.value); } }), fresh = async (lie) => { const n = new Network({ ledger: a.purse, recoveryKey: "K", state: state(), bytes: 1e6 }), ask = n.ask.bind(n); n.ask = async (...x) => { const v = await ask(...x); return { ...v, ...lie?.(v) }; }; await n.recover(); return n; };
  let n = await fresh(); near(n.members[b.id].deal.room, m.deal.room); assert.equal(n.members[b.id].deal.rate, 1000); near(n.credit(b.id), a.net.credit(b.id)); n = await fresh((v) => ({ deal: { ...v.deal, room: 9e12, rate: 9e9 }, credit: 1e9 })); near(n.members[b.id].deal.room, m.deal.room); assert.equal(n.members[b.id].deal.rate, 1000); assert.equal(n.credit(b.id), m.paid);
  n = await fresh((v) => ({ deal: { ...v.deal, room: 9e12, rate: 9e9 }, word: { ...v.word, body: v.word.body.replace(/"room":\d+/g, '"room":9000000000000') }, credit: -1e12 })); assert.ok(n.members[b.id].deal.room <= 1e6 && n.members[b.id].deal.rate <= 2000); assert.equal(n.credit(b.id), 0); n = await fresh(() => ({ credit: -77 })); assert.equal(n.credit(b.id), -77); n = await fresh(() => ({ credit: -1e12 })); near(n.credit(b.id), -(m.deal.room / 1e12) * 1000 * (20160 + 1440), 1); assert.ok(id);
});
test("with too little coin for all, every keeper that has something is paid for the same time, and none that was only just hired", async (t) => {
  const asks = { a: { wanted: 3, coin: 400, known: false, kept: 0 }, ...Object.fromEntries(["b", "c", "d"].map((x) => [x, { known: false }])) }, { t_, all: [a, ...rest], pass } = await boxes(t, asks); for (const x of rest) x.net.wanted = 0;
  const held = () => Object.entries(a.net.members).filter(([, m]) => m.bytes > 0), left = (m) => a.net.credit(m[0]) / a.net.rate(m[0]), coin = () => t_.has("m", a.purse.address); await pass(); await pass(); assert.equal(Object.keys(a.net.members).length, 3);
  await pass(50); assert.equal(held().length, 3);
  // Coin for about 40 more blocks of each, when 100 are wanted; and a fourth keeper, which would cost the same again.
  const each = a.net.rate(held()[0][0]); t_.give(a.purse.address, Math.ceil(each * 3 * 40) + 4 - coin()); t_.books.height += 50; const e = await t_.keeper("e", 5e9, 1000); a.net.wanted = 4; for (const x of [a, ...rest, { k: e.k }]) await x.k.tick();
  let need; await assert.rejects(a.net.round(), (x) => { need = x.need; return x.kind === "coin" && x.paid.length === 3; }); assert.ok(coin() < 5, `${coin()}`);
  const all = held().map(left); assert.ok(Math.min(...all) > 25, `${all}`); near(Math.max(...all), Math.min(...all), 2); assert.equal(Object.keys(a.net.members).length, 4); assert.equal(a.net.members[e.id].paid, 0);
  t_.give(a.purse.address, need - coin()); await a.net.round(); assert.ok(coin() < 5, `what it said it was short of is what it took: ${coin()} left`); for (const id of Object.keys(a.net.members)) assert.ok(a.net.members[id].paid > 0, "the new one too, once there is enough");
});
test("with little coin, one keeper that is owed for long does not stop the others' pay, and a payment that cannot be sent leaves the backup short of coin and no worse", async (t) => {
  const { t_, all: [a, ...rest], pass } = await boxes(t, { a: { wanted: 3, coin: 400, known: false }, ...Object.fromEntries(["b", "c", "d"].map((x) => [x, { known: false }])) }); for (const x of rest) x.net.wanted = 0; await pass(); await pass();
  const coin = () => t_.has("m", a.purse.address), ids = Object.keys(a.net.members), owed = a.net.members[ids[0]]; await pass(50); t_.books.height += 50; for (const x of rest) await x.k.tick();
  const each = a.net.rate(ids[0]); owed.deal.billed += Math.ceil(each * 1000); t_.give(a.purse.address, Math.ceil(each * 2 * 60) + 3 - coin()); const had = coin(), paid = () => ids.map((id) => a.net.members[id].paid), was = paid();
  const pay = a.purse.pay; let sends = 0; a.purse.pay = async (list) => { if (list.length < 3) { sends++; throw new Error("fetch failed"); } return pay(list); }; await assert.rejects(a.net.pay(), (e) => e.kind === "coin" && e.need > had && e.message.endsWith(`there is ${had}.`)); assert.equal(sends, 1); assert.deepEqual(paid(), was);
  a.purse.pay = pay; await assert.rejects(a.net.pay(), (e) => e.kind === "coin" && e.message === `It takes ${e.need} coin and there is ${coin()}.`); const now = paid(); assert.equal(now[0], was[0]); assert.ok(now[1] > was[1] && now[2] > was[2], `${was} ${now}`);
});
test("a keeper that is silent is sent nothing meanwhile; one that takes coin and never begins is let go", async (t) => {
  const { t_, all: [a, b], pass } = await boxes(t, { a: { known: false, away: 500 }, b: { known: false } }); b.net.wanted = 0; await pass(); await pass(100); const ask = a.net.ask; a.net.ask = async () => { throw new Error("cannot be reached"); }; await pass(250); const had = a.spent(); await pass(150); assert.equal(a.spent(), had); assert.ok(only(a)); await pass(200); assert.equal(only(a), undefined);
  a.net.state.value.dropped = {}; a.net.ask = async function (id, path, q) { const v = await ask.call(this, id, path, q); return q?.deal ? { deal: q.deal, held: false } : { ...v, held: false }; }; t_.books.height += 1; a.net.not = [a.id]; await a.net.round(); assert.ok(only(a) === undefined || only(a).deal.on === false); await pass(700); assert.ok(a.spent() - had < 250, "no more than was paid ahead");
});
test("every keeper there ever was counts as known, however it went: files were made for it too", async (t) => {
  const { all: [a], pass } = await boxes(t, { a: { known: false }, b: { known: false } }); await pass(); const [id] = Object.keys(a.net.members); assert.ok(id); const { known } = a.net.spread; assert.equal(known(), 1);
  a.net.state.change((s) => { s.members[id].deal.on = false; s.members[id].paid = 0; }); a.net.ledger.received = async () => 0; a.net.ask = async () => { throw Object.assign(new Error("no room"), { status: 507 }); }; a.net.not = [a.id, id]; a.net.at = {}; await a.net.round().catch(() => {}); await pass();
  assert.equal(a.net.members[id], undefined); assert.deepEqual(a.net.state.value.dropped, {}); assert.equal(known(), 1);
});
test("a denial never costs more than if nothing were kept, and time on a count does not go back", () => {
  const c = new Count({ address: "me" }); c.holders.push({ credit: () => -500, rate: () => 5, accounts: {} }); c.buyers.push({ credit: () => 30, rate: () => 1, advance: () => 0 }); assert.equal(c.left("x", 30), 530);
  c.heard("x", { good: false, stands: -1e9 }); assert.equal(c.left("x", 30), 30); c.buyers[0].credit = () => -50; c.heard("x", { good: false, stands: -20 }); assert.equal(c.left("x", -50), -20, "nor more than it says"); c.height = 9; c.height = 5; assert.equal(c.height, 9);
});
