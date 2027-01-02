import { after, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Node } from "../src/node.mjs";

// In place of the node's program: a miner that stays until it is stopped.
const root = mkdtempSync(join(tmpdir(), "keepsies-node-")), lattice = join(root, "lattice"); writeFileSync(lattice, "#!/bin/sh\nexec sleep 600\n"); chmodSync(lattice, 0o755);
const settings = { value: { mining: { on: false, address: "", threads: 4, gpu: false } } }, node = new Node({ root, home: root, settings, programs: { lattice, miner: "lattice" } }), to = { "Nexus/keepsies": "purse", "Nexus/kindling": "earner" };
node.node = { running: true }; after(async () => { await node.miner.stop(); rmSync(root, { recursive: true, force: true }); });
const chains = (synced) => [{ path: "Nexus", synced: true }, { path: "Nexus/keepsies", synced }, { path: "Nexus/kindling", synced: true }], earn = { chain: "Nexus/keepsies", threads: 2, address: "purse" }, wrote = () => JSON.parse(readFileSync(join(root, "miner.json")));
test("a machine short of coin mines for itself outside the cheap hours and with mining off, and stops when it has enough", async () => {
  await node.mine(false, chains(true), to); assert.equal(node.miner.running, false);
  await node.mine(false, chains(false), to, earn); assert.equal(node.miner.running, false, "not before it has the chain");
  await node.mine(false, chains(true), to, earn); await new Promise((r) => setTimeout(r, 300)); assert.equal(node.miner.running, true, node.miner.lines.join()); const m = wrote();
  assert.deepEqual([m.worker, m.workers, m.recipients], ["cpu", 2, { Nexus: "purse", "Nexus/keepsies": "purse", "Nexus/kindling": "earner" }], "all it finds is its owner's");
  await node.mine(false, chains(true), to); assert.equal(node.miner.running, false);
});
test("when what it finds goes to another wallet, no miner is left that pays the one before", async () => {
  const name = { chain: "Nexus/kindling", threads: 1, address: "purse" }; await node.mine(false, chains(true), { ...to, "Nexus/kindling": "name" }, name); await new Promise((r) => setTimeout(r, 300)); const { pid } = node.miner.child;
  await node.mine(false, chains(true), { ...to, "Nexus/kindling": "name" }, name); assert.equal(node.miner.child.pid, pid, "nothing changed, so it goes on");
  await node.mine(false, chains(true), to, { ...earn, threads: 1 }); await new Promise((r) => setTimeout(r, 300)); assert.equal(node.miner.running, true); assert.notEqual(node.miner.child.pid, pid); assert.equal(wrote().recipients["Nexus/kindling"], "earner"); await node.mine(false, chains(true), to);
});
test("an owner who mines anyway keeps the threads and the address they chose, and gets the coin with it", async () => {
  settings.value.mining = { on: true, address: "mine", threads: 4, gpu: false }; await node.mine(true, chains(true), to, earn); let m = wrote();
  assert.deepEqual([m.workers, m.recipients.Nexus, m.recipients["Nexus/keepsies"]], [4, "mine", "purse"]);
  await node.mine(false, chains(true), to, earn); m = wrote(); assert.equal(node.miner.running, true); assert.deepEqual([m.workers, m.recipients.Nexus], [2, "mine"], "outside the hours only what the backup needs, and a Nexus block is paid where its owner said");
  await node.mine(false, chains(true), to); assert.equal(node.miner.running, false);
});
