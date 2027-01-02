// A machine with no coin and the real miner, on a private chain: it mines its first coin itself, to its own address, and stops. LATTICE=… HEARTH=… node test/work.mjs
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Node } from "../src/node.mjs";
import { market, onChains, sleep } from "./private.mjs";

await onChains(Number(process.env.BASE ?? 26640), async ({ root, as, until, say, ends, mining }) => {
  await mining.stop(); const purse = await as(randomBytes(32)); assert.equal(await purse.balance(), 0);
  const settings = { value: { mining: { on: false, address: "", threads: 1, gpu: false } } }, node = new Node({ root: `${root}/chain`, home: root, settings, programs: { lattice: process.env.LATTICE, miner: "lattice" } });
  node.node = { running: true }; ends.unshift(() => node.miner.stop()); const chains = ["Nexus", market].map((path) => ({ path, synced: true })), earn = { chain: market, threads: 1, address: purse.address };
  await node.mine(false, chains, {}, earn); const t = Date.now(), got = await until("its first coin", async () => (await purse.balance()) || 0); say(`${got} coin after ${((Date.now() - t) / 1000).toFixed(1)}s of its own work`);
  await node.mine(false, chains, {}); assert.equal(node.miner.running, false); await sleep(1500); const had = await purse.balance(); await sleep(4000); assert.equal(await purse.balance(), had, "it stopped");
});
