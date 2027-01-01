// Whole boxes on real chains: five offer room and burn kindling for their names, a sixth
// pays them and backs up, all from their pages' calls, and a seventh gets it back with the key.
//   Run as test/chain.mjs is.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { join } from "node:path";
import { kindling, market, onChains, sleep } from "./private.mjs";
Object.assign(process.env, { MARKET: market, KINDLING: kindling }); const { Box } = await import("../src/box.mjs");

await onChains(26640, async ({ root, node, HEARTH, send, until, say, ends }) => {
  async function box(name, key) {
    const dir = join(root, name), apps = join(dir, "apps"); mkdirSync(join(apps, "notes"), { recursive: true }); if (name === "ann") for (let i = 0; i < 4; i++) writeFileSync(join(apps, "notes", `${i}`), randomBytes(2e6));
    const b = new Box({ data: join(dir, "data"), apps, withNode: false, log: process.env.LOUD ? (l) => say(name, l) : () => {}, ledger: { hearth: HEARTH, node, day: 40, blockMs: 40, every: 1000 } }); await b.start(); clearInterval(b.timer); clearTimeout(b.soon);
    const server = b.storage.keeper.listener().listen(0, "127.0.0.1"); await once(server, "listening"); const timer = setInterval(() => b.tick().catch((e) => say(name, e.message)), 1500);
    ends.unshift(async () => { clearInterval(timer); server.closeAllConnections(); server.close(); await b.stop(); });
    if (key) b.api.useKey({ key }); else { const made = b.api.makeKey().key; b.api.confirmKey({ end: made.split(" ").slice(-2).join(" ") }); } b.api.name({ name, address: `http://127.0.0.1:${server.address().port}` }); await b.storage.open(); return b;
  }
  const done = async (b) => { await until("the job", () => !b.busy, 80); assert.ok(b.last.ok, b.last.error); return b.api.status(); };
  const [ann, ...keepers] = await Promise.all(["ann", "k1", "k2", "k3", "k4", "k5"].map((n) => box(n))); say("six boxes run");
  await send(market, [ann, ...keepers].map((b) => ({ to: b.storage.purse.address, amount: 500n }))); await send(kindling, keepers.map((b) => ({ to: b.storage.earner.address, amount: 100n })));
  for (const b of keepers) await b.api.offer({ on: true, gigabytes: 1, rate: 100 });
  await until("the list", async () => (await ann.storage.purse.keepers()).length === 5); say("five offer room, each lent the fee by its own purse");
  await Promise.all(keepers.map((b) => b.api.burn({ amount: 50 }))); await until("the burns", async () => (await ann.storage.purse.keepers()).every((e) => e.burned === 50)); say("each burned kindling for its name");
  ann.storage.at.list = 0; await ann.api.useNetwork({}); ann.api.backUp(); let s = await done(ann); assert.ok(s.places[0].saved, JSON.stringify(s.places)); assert.equal(s.storage.keepers.length, 5); say("a sixth hired them, paid, waited for its payment to arrive, and backed up");
  ann.api.check({ id: s.places[0].id }); s = await done(ann); assert.equal(s.safety.level, "safe", JSON.stringify(s.safety)); const key = ann.settings.value.recoveryKey;
  ann.api.drill({ id: s.places[0].id, key }); s = await done(ann); assert.deepEqual([s.places[0].drill.failed, s.places[0].drill.gaps], [[], []]); say("the fire drill passed, with nothing but the key");
  const k = keepers[0], [id, a] = Object.entries(k.storage.keeper.accounts)[0]; k.storage.keeper.state.change((x) => { x.accounts[id].billed += 40; x.accounts[id].since -= 8 * 1440; }); // as if a long time went by
  await ann.storage.purse.pay([{ to: a.address, amount: 50 }]);
  await until("earnings to be fetched", () => k.storage.keeper.accounts[id].taken >= 10, 40); assert.ok(await ann.storage.purse.balance(a.address) < 50); say("a keeper fetched what it earned, and counted it once");
  const again = await box("again", key); await again.api.useNetwork({}); again.api.find(); s = await done(again); assert.equal(s.last.result, 5); const place = s.places[0].id, { snapshots } = await again.api.snapshots({ id: place });
  again.api.restore({ id: place, snapshot: snapshots.find((x) => x.app === "notes").id }); s = await done(again); for (let i = 0; i < 4; i++) assert.deepEqual(readFileSync(join(s.last.result.path, `${i}`)), readFileSync(join(root, "ann/apps/notes", `${i}`))); say("a new box with only the key got everything back");
});
