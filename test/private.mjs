// A private Nexus with the storage chain and a chain to burn coin on, for the tests that need real ones.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Ledger } from "../src/ledger.mjs";

export const market = "Nexus/storage", kindling = "Nexus/kindling", sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Runs `test` on chains of its own, from port `base` on, and ends them. */
export async function onChains(base, test) {
  const { LATTICE, HEARTH } = process.env, file = (name) => new URL(`../chain/${name}`, import.meta.url).pathname, node = `http://127.0.0.1:${base + 2}`, sdk = await import(join(HEARTH, "vendor/lattice-sdk.js")), { moduleCID } = await import(join(HEARTH, "client/records.mjs"));
  const root = mkdtempSync(join(tmpdir(), "keepsies-chain-")), chain = join(root, "chain"), ends = [], t0 = Date.now(), say = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
  let dead;
  async function until(what, f, seconds = 60) { let last; for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(300)) if (dead) throw new Error(`lattice ${dead} ended`); else try { const v = await f(); if (v) return v; } catch (e) { last = e; } throw new Error(`timed out: ${what} ${last?.message ?? ""}`); }
  const started = (args) => { const log = openSync(join(root, "node.log"), "a"), c = spawn(LATTICE, [...args, "--root", chain], { stdio: ["ignore", log, log] }), end = once(c, "exit").then(() => { if (!it.ended) dead = args.join(" "); }), it = { stop: async () => { it.ended = true; c.kill(); await end; } }; ends.unshift(it.stop); return it; };
  try {
    mkdirSync(chain); const lattice = (...a) => execFileSync(LATTICE, [...a, "--root", chain], { encoding: "utf8" }); lattice("init");
    const conf = join(chain, "lattice.json"); writeFileSync(conf, JSON.stringify({ ...JSON.parse(readFileSync(conf)), listen: base, rpc: base + 1, publicRead: base + 2, webSocket: 0, publicSubmit: true, publicSubmitRate: 1000, publicReadMaxRate: 100000, minRelayFee: 1, peers: [] }));
    const spec = JSON.parse(readFileSync(file("storage.json"))), bank = randomBytes(32), as = (key) => Ledger.open({ hearth: HEARTH, node, market, kindling, key, day: 40, blockMs: 40 }), bankAddress = sdk.accountFromPrivateKey(new Uint8Array(bank)).address;
    for (const [path, module] of [[market, file("storage.wasm")], [kindling]]) {
      const own = join(root, "spec.json"); if (module) assert.equal(spec.wasmPolicies[0].moduleCID, moduleCID(sdk, readFileSync(module).toString("base64")), "chain/storage.json names chain/storage.wasm");
      writeFileSync(own, JSON.stringify({ ...spec, premine: 21000, targetBlockTime: 2000, wasmPolicies: module ? spec.wasmPolicies : [] })); // the premine is the test's only
      lattice("child", "create", path, "--spec", own, ...(module ? ["--policy-module", module] : []), "--premine-to", bankAddress);
    }
    started(["up"]); await until("the node", async () => (await fetch(`${node}/health`)).ok);
    writeFileSync(join(chain, "miner.json"), JSON.stringify({ worker: "cpu", workers: 1, batchSize: 100000, recipients: { Nexus: bankAddress, [market]: bankAddress, [kindling]: bankAddress } })); const mining = started(["mine", "run"]);
    const purse = await as(bank); await until("both chains", async () => (await purse.balance()) > 0 && (await purse.balance(bankAddress, kindling)) > 0, 30); say("the chains run");
    const send = async (chainPath, payments) => { const { nonce } = await purse.reader.account(chainPath, bankAddress); await purse.tx.submit(sdk, node, purse.tx.recordsBody({ signer: bankAddress, nonce, chainPath: chainPath.split("/"), actions: [], payments, fee: 1n }), new Uint8Array(bank)); };
    await test({ root, node, sdk, as, send, until, say, ends, HEARTH, mining }); console.log("PASSED");
  } catch (e) { console.log("FAILED", e.stack); try { console.log(readFileSync(join(root, "node.log"), "utf8").slice(-1500)); } catch {} process.exitCode = 1; } finally { for (const f of ends) await f(); rmSync(root, { recursive: true, force: true }); }
  process.exit();
}
