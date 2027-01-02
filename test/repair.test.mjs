// What was lost is sent again, and what is said of it meanwhile.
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
  if (all) { rmSync(join(ivy.box.data, "cache"), { recursive: true }); await assert.rejects(ivy.box.backup.snapshots(place)); }
  await ivy.box.backup.check(place); assert.ok(now().damage?.proven, JSON.stringify(now())); assert.match(ivy.box.backup.issues().map((x) => x.text).join(), /is sent again by itself/);
  // Cut off after the indexes were put right and before anything was sent: it is begun again some hours later, not a day.
  if (!all) {
    const { backup } = ivy.box, { restic } = backup; backup.restic = (at, args, ...more) => { if (args[0] === "backup") throw new Error("cut off"); return restic.call(backup, at, args, ...more); };
    assert.equal(await round(), "backup"); delete backup.restic; assert.ok(now().old.length && now().damage && !now().damage.done); assert.equal(backup.safety().level, "trouble");
    assert.equal(backup.due(Date.now() + ivy.box.settings.value.retryHours * 3.6e6)?.what, "backup"); ivy.box.state.change((x) => { x.places[place.id].damage.tried = 0; });
  }
  assert.equal(await round(), "backup"); assert.ok(!now().error, JSON.stringify(now().error)); assert.equal(await round(), "check"); assert.equal(now().damage, undefined, JSON.stringify(now())); assert.ok(now().lost); assert.deepEqual(ivy.box.state.value.problems, {}); assert.equal(ivy.box.backup.safety().level, "safe", JSON.stringify(ivy.box.backup.safety()));
  // A machine with the key alone, to which nobody tells what was put right, gets all of it back.
  const heir = await make(`heir${all}`, { local: true, net: books }); await heir.call("join", { key }); await heir.box.storage.tick(); await heir.box.storage.find(); const there = heir.box.settings.value.places.find((p) => p.kind === "network"), newest = (await heir.box.backup.snapshots(there)).find((x) => x.app === "notes"), to = await heir.box.backup.restore(there, newest.id);
  const back = readdirSync(typeof to === "string" ? to : join(heir.box.data, "restore"), { recursive: true, withFileTypes: true }).filter((e) => e.name === "kept.bin"); assert.equal(back.length, 1); assert.ok(readFileSync(join(back[0].parentPath, "kept.bin")).equals(kept)); assert.equal(heir.box.state.value.places[there.id]?.partly, all || undefined, "it says so when some cannot be read");
  if (!all) {
    // Older versions are lost for good, so a check of the whole always fails: that is no new trouble when a keeper that is well is away.
    const { spread } = st.network, { keepers } = spread; spread.keepers = () => keepers().map((k, i) => (i ? k : { ...k, url: "http://127.0.0.1:9" })); await ivy.box.backup.check(place); spread.keepers = keepers; spread.silent.clear();
    assert.equal(now().damage, undefined, JSON.stringify(now())); assert.ok(now().lost); assert.equal(ivy.box.backup.safety().level, "safe");
    // A second loss has its own date.
    ivy.box.state.change((x) => { Object.assign(x.places[place.id], { lost: { at: 1 }, damage: { message: "x", at: 5, proven: true, done: true } }); }); await ivy.box.backup.check(place); assert.deepEqual(now().lost, { at: 5 });
  }
  if (all) {
    // What is gone stays aside when a keeper that is well is away.
    const { spread } = st.network, { keepers } = spread, n = (await spread.list("snapshots")).length; spread.keepers = () => keepers().map((k, i) => (i ? k : { ...k, url: "http://127.0.0.1:9" })); assert.equal((await spread.list("snapshots")).length, n); spread.keepers = keepers; spread.silent.clear();
    // The new machine cannot back up beside what is broken: it looks into it by itself, and then can.
    const { backup } = heir.box, at = () => heir.box.state.value.places[there.id]; books.give(heir.box.storage.purse.address, 1e6); await backup.backUp(); assert.equal(at().error?.kind, "failed"); assert.ok(at().look);
    await backup.check(there); assert.ok(at().damage?.proven, JSON.stringify(at())); await backup.backUp(); assert.ok(!at().error, JSON.stringify(at().error)); await backup.check(there); assert.equal(at().damage, undefined, JSON.stringify(at())); assert.equal(at().partly, undefined);
  }
  // The practice with the key on paper reads what that machine would.
  ivy.box.api.drill({ id: place.id, key }); const s = await settled(ivy), d = s.places[0].drill; assert.deepEqual([d?.failed, d?.gaps], [[], []], JSON.stringify(s.last));
});
