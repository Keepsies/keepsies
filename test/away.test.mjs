// A backup on the network while keepers that have it are away, unknown, or have lost it, with real restic.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ends, make, root, settled } from "./pages.mjs";
import { town } from "./town.mjs";
// One with a backup on five keepers, twice, the second time without old.bin: { box, five, books, key, place, first: the packs of the first backup, now, backUp, away(keepers), back() }.
async function twice(name, t) {
  const own = join(root, name); mkdirSync(own); const books = town(own); ends.push(() => books.stop()); const five = await Promise.all([1, 2, 3, 4, 5].map((n) => books.keeper(`${name}${n}`))), b = await make(`${name}-box`, { local: true, net: books }), st = b.box.storage, app = b.box.backup.sources().get("notes");
  const { key } = await b.call("makeKey"); await b.call("confirmKey", { end: key.split(" ").slice(-2).join(" ") }); await b.call("useNetwork"); await st.tick(); books.give(st.purse.address, 1e6); const backUp = async (x = b) => { await x.call("backUp"); return settled(x); };
  writeFileSync(join(app, "old.bin"), randomBytes(6e6)); let s = await backUp(); assert.equal(s.last.ok, true, s.last.error); const { spread } = st.network, packs = (await spread.list("data")).map((x) => x.name); writeFileSync(join(app, "old.bin"), "new"); s = await backUp(); assert.equal(s.last.ok, true, s.last.error);
  const place = b.box.settings.value.places[0]; return { ...b, five, books, key, place, packs, st, spread, app, backUp, now: () => b.box.state.value.places[place.id] };
}
const files = (k, names) => readdirSync(k.dir, { recursive: true, withFileTypes: true }).filter((e) => names.includes(e.name)).map((e) => join(e.parentPath, e.name));
test("a new machine that found too few of those that keep the backup, and hired others, sees all of it again once they are found", async () => {
  const { five, books, key } = await twice("few"), gone = five.slice(0, 4), list = gone.map((k) => [k.id, books.books.list.get(k.id)]); for (const [id] of list) books.books.list.delete(id);
  await Promise.all(["n1", "n2", "n3", "n4"].map((n) => books.keeper(n))); const heir = await make("few-heir", { local: true, net: books }); await heir.call("join", { key }); await heir.box.storage.tick(); await heir.box.storage.find(); books.give(heir.box.storage.purse.address, 1e6);
  const place = heir.box.settings.value.places.find((p) => p.kind === "network"), seen = () => heir.box.backup.snapshots(place).then((x) => x.length, () => 0); await settled(heir); await heir.box.backup.backUp(); assert.equal(Object.keys(heir.box.storage.network.members).length, 5); assert.equal(await seen(), 0);
  for (const [id, e] of list) books.books.list.set(id, e); heir.box.storage.at = {}; await heir.box.storage.tick(); await heir.box.storage.find(); assert.ok(await seen() >= 4); assert.equal(heir.box.state.value.places[place.id]?.old, undefined);
});
test("files that are with keepers that are away are not called lost; a newest backup that is gone is never called safe", async () => {
  const { box, five, packs, place, spread, now, st } = await twice("away"); st.network.round = async () => ({ paid: [], dropped: {} }); st.network.show = async () => {}; // those that lost some stay
  for (const k of five.slice(0, 2)) for (const f of files(k, packs)) rmSync(f);
  const { keepers } = spread, all = spread.keepers(), out = new Set(five.slice(2, 4).map((k) => k.id)); assert.equal(all.filter((k) => out.has(k.id)).length, 2); spread.keepers = () => all.map((k) => (out.has(k.id) ? { ...k, url: "http://127.0.0.1:9" } : k));
  // restic asks again for a quarter of an hour for what is out of reach; here it is told at once.
  spread.get = async (...a) => { try { return await Object.getPrototypeOf(spread).get.apply(spread, a); } catch (e) { throw Object.assign(e, { kind: "missing" }); } }; spread.recent.clear();
  await box.backup.check(place); delete spread.get; assert.equal(now().lost, undefined, JSON.stringify(now())); assert.ok(now().damage && !now().damage.proven, JSON.stringify(now()));
  // It is trouble all the same, which a new backup does not end, and is looked into again by checks, not by backup after backup.
  const { backup } = box, later = (h) => Date.now() + h * 3.6e6, unsure = () => backup.issues().find((x) => /not known yet/.test(x.text)); assert.equal(unsure()?.patient, true); await backup.backUp(); assert.ok(unsure()); assert.equal(backup.safety().level, "trouble");
  box.state.change((x) => { x.places[place.id].damage.proven = true; }); await backup.backUp(); assert.equal(now().damage.done, undefined); assert.notEqual(backup.due(later(box.settings.value.retryHours))?.what, "backup");
  spread.keepers = keepers; spread.silent.clear(); await box.backup.check(place); assert.equal(now().damage, undefined, JSON.stringify(now())); assert.equal(now().lost, undefined);
  const newest = Object.values(now().latest); for (const k of five) for (const f of files(k, newest)) rmSync(f); rmSync(join(box.data, "cache"), { recursive: true }); spread.recent.clear();
  // A practice that reads an older backup is no good one: a check is due, and tells.
  await assert.rejects(backup.practise(place), /newest backup cannot be read/); await assert.rejects(backup.drill(place), /newest backup cannot be read/); assert.equal(backup.due()?.what, "check");
  await box.backup.check(place); assert.ok(now().damage?.proven, JSON.stringify(now())); assert.notEqual(box.backup.safety().level, "safe");
});
test("a check that is good only if a keeper that is away has the rest ends no warning; damage noted before this was told apart stays told", async () => {
  const { box, five, packs, place, spread, st, now } = await twice("short"), { backup } = box; st.network.round = async () => ({ paid: [], dropped: {} }); st.network.show = async () => {};
  for (const k of five.slice(0, 4)) for (const f of files(k, packs)) rmSync(f); rmSync(join(box.data, "cache"), { recursive: true }); spread.recent.clear();
  await backup.check(place); assert.ok(now().damage?.proven, JSON.stringify(now()));
  const { keepers } = spread, away = five[0].id; spread.keepers = () => keepers().map((k) => (k.id === away ? { ...k, url: "http://127.0.0.1:9" } : k));
  const get = Object.getPrototypeOf(spread).get; spread.get = async (...a) => get.apply(spread, a).catch((e) => { throw Object.assign(e, { kind: "missing" }); });
  await backup.check(place); assert.ok(now().damage?.proven, JSON.stringify(now())); assert.equal(backup.safety().level, "trouble");
  // restic reads only what lists the files: of those, all are whole, and of the rest one part is left.
  const restic = backup.restic; backup.restic = async (at, args, ...more) => { if (args[0] !== "check") return restic.call(backup, at, args, ...more); await spread.list("data"); return { code: 0, out: "" }; };
  await backup.check(place); assert.ok(now().damage?.proven); assert.ok(now().look); spread.keepers = keepers; spread.silent.clear(); delete spread.get; delete backup.restic;
  box.state.change((x) => { const p = x.places[place.id]; p.damage = { message: "x", at: 1 }; delete p.look; }); assert.match(backup.issues().map((x) => x.text).join(), /^Part of your backup on the network can no longer be read/); assert.equal(backup.due(Date.now() + 7 * 3.6e6)?.what, "check");
});
test("what broke off while it was sent, and no backup needs, makes no check doubtful while a keeper is away", async () => {
  const { box, place, spread, st, now } = await twice("half"), { keepers } = spread, body = randomBytes(1e5), name = createHash("sha256").update(body).digest("hex"); st.network.round = async () => ({ paid: [], dropped: {} }); st.network.show = async () => {};
  const but = (n) => () => keepers().map((k, i) => (n(i) ? { ...k, url: "http://127.0.0.1:9" } : k)); spread.keepers = but((i) => i > 0); await assert.rejects(spread.put("data", name, body)); rmSync(join(box.data, "unsent"), { recursive: true, force: true }); spread.silent.clear();
  spread.keepers = but((i) => i === 1); const began = Date.now(); await box.backup.check(place); assert.ok(spread.assumed.has(name), "the half file is there"); assert.ok(now().checked >= began, JSON.stringify(now())); assert.equal(now().look, undefined); spread.keepers = keepers;
});
test("a backup that every keeper has lost whole is begun anew on the same network, and comes back from it", async () => {
  const { box, five, place, spread, st, now } = await twice("anew"); st.network.round = async () => ({ paid: [], dropped: {} }); st.network.show = async () => {};
  for (const k of five) for (const e of readdirSync(k.dir, { recursive: true, withFileTypes: true })) if (e.isFile()) rmSync(join(e.parentPath, e.name));
  spread.recent.clear(); rmSync(join(box.data, "cache"), { recursive: true, force: true });
  await box.backup.backUp().catch(() => {}); assert.equal(now().error?.kind, "gone", JSON.stringify(now()));
  await box.backup.giveUp(place); await box.backup.backUp(); assert.ok(now().saved, JSON.stringify(now())); assert.equal(now().error, undefined); await box.backup.check(place); assert.ok(now().checked, JSON.stringify(now())); assert.equal((await box.backup.snapshots(place)).length > 0, true);
});
test("a backup that only other keepers than those known now still hold is looked for before it is called gone", async () => {
  const { box, five, place, books, st, now } = await twice("others"), list = five.map((k) => [k.id, books.books.list.get(k.id)]); st.network.round = async () => ({ paid: [], dropped: {} }); st.network.show = async () => {};
  for (const [id] of list) books.books.list.delete(id); st.members.change((m) => { for (const [id] of list) { delete m.members[id]; m.dropped[id] = "gone"; } }); await Promise.all(["o1", "o2", "o3", "o4", "o5"].map((n) => books.keeper(n)));
  await st.network.fill(); await st.network.pay(1e8); for (const [id, x] of list) books.books.list.set(id, x); st.network.spread.recent.clear();
  await box.backup.backUp(); assert.equal(now().error, undefined, JSON.stringify(now())); assert.ok(now().saved); assert.ok((await box.backup.snapshots(place)).length >= 3, "the old versions are there");
});
