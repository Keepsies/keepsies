// What becomes of a backup when those that keep it lose it, or go away.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ends, make, root, settled } from "./pages.mjs";
import { town } from "./town.mjs";
for (const all of [false, true]) test(`what the network lost and this machine still has is sent again by itself; what only an older backup had is said to be lost: ${all ? "four of five keepers are gone" : "some files are"}`, async () => {
  const own = join(root, `again${all}`); mkdirSync(own); const books = town(own); ends.push(() => books.stop()); const five = await Promise.all(["g1", "g2", "g3", "g4", "g5"].map((n) => books.keeper(n))), ivy = await make(`ivy${all}`, { local: true, net: books }), st = ivy.box.storage, app = ivy.box.backup.sources().get("notes");
  const { key } = await ivy.call("makeKey"); await ivy.call("confirmKey", { end: key.split(" ").slice(-2).join(" ") }); await ivy.call("useNetwork"); await st.tick(); books.give(st.purse.address, 1e6);
  const kept = randomBytes(9e6), held = () => st.network.spread.list("data").then((l) => new Set(l.map((x) => x.name))), backUp = async () => { const was = await held().catch(() => new Set()); await ivy.call("backUp"); const s = await settled(ivy); assert.equal(s.last.ok, true, s.last.error); return [...await held()].filter((n) => !was.has(n)); };
  writeFileSync(join(app, "kept.bin"), kept); writeFileSync(join(app, "old.bin"), randomBytes(9e6)); const first = await backUp(); writeFileSync(join(app, "old.bin"), "new"); await backUp();
  if (all) { for (const k of five.slice(0, 4)) { await k.stop(); books.books.list.delete(k.id); } st.members.change((m) => { for (const k of five.slice(0, 4)) { delete m.members[k.id]; m.dropped[k.id] = "gone"; } }); await Promise.all(["h1", "h2", "h3", "h4"].map((n) => books.keeper(n))); }
  else { st.network.round = async () => ({ paid: [], dropped: {} }); st.network.show = async () => {}; } // or each that lost it would be let go, and nobody be left
  if (!all) for (const k of five) for (const e of readdirSync(k.dir, { recursive: true, withFileTypes: true })) if (first.includes(e.name)) rmSync(join(e.parentPath, e.name));
  const place = ivy.box.settings.value.places[0], now = () => ivy.box.state.value.places[place.id], round = async () => { const what = ivy.box.backup.due()?.what; await ivy.box.tick(); await settled(ivy); return what; };
  // To look at the backups, the newest of them gone, is no reason to take the next check for a good one.
  if (all) { rmSync(join(ivy.box.data, "cache"), { recursive: true }); await assert.rejects(ivy.box.backup.snapshots(place)); assert.ok(now().damage); assert.equal(now().hidden, undefined); assert.equal(ivy.box.backup.safety().level, "trouble"); }
  await ivy.box.backup.check(place); assert.ok(now().damage && !now().damage.of, JSON.stringify(now())); assert.match(ivy.box.backup.issues().map((x) => x.text).join(), /is sent again by itself/);
  assert.equal(await round(), "backup"); assert.ok(!now().error, JSON.stringify(now().error)); assert.equal(await round(), "check"); assert.equal(now().damage, undefined, JSON.stringify(now())); assert.ok(now().lost); assert.deepEqual(ivy.box.state.value.problems, {}); assert.equal(ivy.box.backup.safety().level, "safe", JSON.stringify(ivy.box.backup.safety()));
  // A machine with the key alone, to which nobody tells what was put right, gets all of it back.
  const heir = await make(`heir${all}`, { local: true, net: books }); await heir.call("join", { key }); await heir.box.storage.tick(); await heir.box.storage.find(); const there = heir.box.settings.value.places.find((p) => p.kind === "network"), newest = (await heir.box.backup.snapshots(there)).find((x) => x.app === "notes"), to = await heir.box.backup.restore(there, newest.id);
  const back = readdirSync(typeof to === "string" ? to : join(heir.box.data, "restore"), { recursive: true, withFileTypes: true }).filter((e) => e.name === "kept.bin"); assert.equal(back.length, 1); assert.ok(readFileSync(join(back[0].parentPath, "kept.bin")).equals(kept));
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
