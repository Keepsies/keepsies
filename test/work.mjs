// Paying with work on real chains, all on this machine: a private Nexus with the storage chain under it, a real lattice-sponsor beside the node, and an
// address with no coin that earns some with nothing but work.
//
//   LATTICE=<dir>/lattice HEARTH=<dir of @hearthnet/hearth> SPONSOR=<dir>/lattice-sponsor node test/work.mjs
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { chmodSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Work } from "../src/work.mjs";
import { market, onChains } from "./private.mjs";

const BASE = Number(process.env.BASE ?? 26640);
await onChains(BASE, async ({ root, sdk, as, send, until, say, ends }) => {
  const chain = join(root, "chain"), key = join(root, "sponsor.key"), at = `http://127.0.0.1:${BASE + 9}`; execFileSync(process.env.LATTICE, ["key", "generate", "--out", key]); chmodSync(key, 0o600);
  // It keeps what it owes and what it has sent in the folder it runs in. In one that is used again it waits for a payment of a chain that is gone, and pays nobody.
  const log = openSync(join(root, "sponsor.log"), "a"), c = spawn(process.env.SPONSOR, ["--node", `http://127.0.0.1:${BASE + 1}`, "--cookie-file", join(chain, "chains/Nexus/.cookie"), "--key", key, "--port", String(BASE + 9), "--share-work", "2^12", "--payout-at", "1", "--coin-depth", "1"], { cwd: root, stdio: ["ignore", log, log] }), gone = once(c, "exit"); ends.unshift(async () => { c.kill(); await gone; });
  const terms = await until("the sponsor", async () => (await fetch(`${at}/terms`)).json()); assert.equal(terms.payoutAt, "1");
  // What it pays out comes from its own account, which its blocks fill: until one does, it is lent some.
  await send(market, [{ to: terms.address, amount: 500n }]);
  // The test's own miner makes some 25 blocks a second, and work for a block that is past is worth nothing. Without it the chain moves only by the work done here, as a share that is a block is handed in as one.
  await new Promise((r) => setTimeout(r, 3000)); await ends.splice(1, 1)[0]();
  const box = await as(randomBytes(32)); assert.equal(await box.balance(), 0); const w = new Work({ at, chain: market, address: box.address, threads: 2, log: say });
  assert.deepEqual(await w.terms(), { pays: true, payoutAt: 1 });
  let has = 0; const look = setInterval(async () => { try { has = await box.balance(); } catch {} }, 500); ends.unshift(() => clearInterval(look));
  await Promise.race([w.earn(() => has >= 3), new Promise((_, no) => setTimeout(async () => no(new Error(`no coin after a minute: ${w.handed} shares of ${w.tried} tries, ${JSON.stringify(await w.earned().catch((e) => e.message))}\n${readFileSync(join(root, "sponsor.log"), "utf8").slice(-1500)}`)), 60_000))]);
  say(`an address with no coin has ${has} after ${w.handed} shares, ${w.tried} hashes`); assert.ok(has >= 3); assert.ok(w.handed > 0);
  const other = await as(randomBytes(32)); assert.equal(await other.balance(), 0, "and work pays nobody it did not name");
});
