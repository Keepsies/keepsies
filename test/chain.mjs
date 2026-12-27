// The storage network on real chains, all on this machine: a private Nexus, a
// market with Hearth's rules, and the list of keepers. Fourteen keepers offer room,
// an owner pays them and backs up, two fail, and a new box gets everything back
// with only the recovery key.
//
//   LATTICE=<dir>/lattice HEARTH=<dir of @hearthnet/hearth> RULES=<own_keys.wasm> MARKET=<dir with spec-v4.json, policy-v4.wasm> node test/chain.mjs
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newKey } from "../src/backup.mjs";
import { coinKey } from "../src/identity.mjs";
import { Keeper } from "../src/keeper.mjs";
import { Ledger } from "../src/ledger.mjs";
import { Network } from "../src/network.mjs";
import { run } from "../src/process.mjs";

const { LATTICE, HEARTH, RULES, MARKET } = process.env, BASE = 26540, node = `http://127.0.0.1:${BASE + 2}`, market = "Nexus/market", list = "Nexus/keepers";
const sdk = await import(join(HEARTH, "vendor/lattice-sdk.js")), { moduleCID } = await import(join(HEARTH, "client/records.mjs"));
const root = mkdtempSync(join(tmpdir(), "keepsies-chain-")), chain = join(root, "chain"), ends = [], t0 = Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a), held = (value) => ({ value, change(f) { f(this.value); } });
let dead;
async function until(what, f, seconds = 60) { let last; for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(300)) if (dead) throw new Error(`lattice ${dead} ended`); else try { const v = await f(); if (v) return v; } catch (e) { last = e; } throw new Error(`timed out: ${what} ${last?.message ?? ""}`); }
const started = (args) => { const log = openSync(join(root, "node.log"), "a"), c = spawn(LATTICE, [...args, "--root", chain], { stdio: ["ignore", log, log] }), end = once(c, "exit").then(() => { dead = args.join(" "); }); ends.unshift(async () => { c.kill(); await end; }); };
try {
  mkdirSync(chain); const lattice = (...a) => execFileSync(LATTICE, [...a, "--root", chain], { encoding: "utf8" }); lattice("init");
  const conf = join(chain, "lattice.json"); writeFileSync(conf, JSON.stringify({ ...JSON.parse(readFileSync(conf)), listen: BASE, rpc: BASE + 1, publicRead: BASE + 2, webSocket: 0, publicSubmit: true, publicSubmitRate: 1000, publicReadExpensiveRate: 1000, minRelayFee: 1, peers: [] }));
  const spec = JSON.parse(readFileSync(join(MARKET, "spec-v4.json"))), bank = randomBytes(32), as = (key) => Ledger.open({ hearth: HEARTH, node, list, market, key }), bankAddress = sdk.accountFromPrivateKey(new Uint8Array(bank)).address;
  for (const [path, module] of [[market, join(MARKET, "policy-v4.wasm")], [list, RULES]]) {
    const file = join(root, "spec.json"); writeFileSync(file, JSON.stringify({ ...spec, targetBlockTime: 2000, wasmPolicies: [{ ...spec.wasmPolicies[0], moduleCID: moduleCID(sdk, readFileSync(module).toString("base64")) }] }));
    lattice("child", "create", path, "--spec", file, "--policy-module", module, "--premine-to", bankAddress);
  }
  started(["up"]); await until("the node", async () => (await fetch(`${node}/health`)).ok);
  writeFileSync(join(chain, "miner.json"), JSON.stringify({ worker: "cpu", workers: 1, batchSize: 100000, recipients: { Nexus: bankAddress, [market]: bankAddress, [list]: bankAddress } })); started(["mine", "run"]);
  const purse = await as(bank); await until("both chains", async () => (await purse.balance()) > 0 && (await purse.reader.account(list, bankAddress)).balance > 0n, 30); say("the chains run");

  const keepers = []; for (let i = 0; i < 14; i++) {
    const ledger = await as(randomBytes(32)), k = new Keeper({ dir: join(root, `keeper${i}`), money: ledger, settings: held({ offer: { on: true, bytes: 25e6, price: 100 + i } }), state: held({ accounts: {} }) });
    await k.start(); const server = k.listener().listen(0, "127.0.0.1"); await once(server, "listening"); const timer = setInterval(() => k.tick().catch(() => {}), 700); let off = false;
    const stop = async () => { if (off) return; off = true; clearInterval(timer); server.closeAllConnections(); server.close(); await k.stop(); }; ends.unshift(stop); keepers.push({ k, ledger, stop, at: `http://127.0.0.1:${server.address().port}`, dir: join(root, `keeper${i}`) });
  }
  const owner = newKey(), mine = await as(coinKey(owner)), send = async (chainPath, payments) => { const { nonce } = await purse.reader.account(chainPath, bankAddress); await purse.tx.submit(sdk, node, purse.tx.recordsBody({ signer: bankAddress, nonce, chainPath: chainPath.split("/"), actions: [], payments, fee: 1n }), new Uint8Array(bank)); };
  await send(list, keepers.map((x) => ({ to: x.ledger.address, amount: 50n }))); await send(market, [{ to: mine.address, amount: 5000n }, ...keepers.map((x) => ({ to: x.ledger.address, amount: 300n }))]);
  await until("their coin", async () => (await mine.balance()) === 5000 && (await purse.reader.account(list, keepers[13].ledger.address)).balance > 0n);
  await Promise.all(keepers.map((x) => x.ledger.publish({ at: x.at, price: x.k.offer.price, free: x.k.free() }))); await until("the list", async () => (await mine.keepers()).length === 14); say("fourteen keepers offer 25 MB each on the public list");
  await Promise.all(keepers.slice(0, 13).map((x, i) => x.ledger.burn(i ? 100 : 200)));
  await until("the burns", async () => { const l = await mine.keepers(), of = (i) => l.find((e) => e.id === keepers[i].ledger.address).burned; return of(0) === 200 && of(12) === 100 && of(13) === 0; }); say("thirteen burned coin for their name, one did not");
  // Only a keeper writes its own entry.
  await assert.rejects(async () => { const { nonce } = await mine.reader.account(list, keepers[0].ledger.address); const l = keepers[0].ledger; await l.tx.submit(sdk, node, l.tx.recordsBody({ signer: l.address, nonce, chainPath: list.split("/"), actions: [{ key: `keeper/${mine.address}`, newValue: "{}" }], fee: 1n }), l.key); });

  const network = (ledger) => new Network({ ledger, recoveryKey: owner, state: held({ members: {}, dropped: {} }), bytes: 65e6, wanted: 10, log: (l) => say("  ", l.replace(/bafy\w+/g, (x) => `${x.slice(-5)}`)) });
  const photos = join(root, "photos"); mkdirSync(photos); for (let i = 0; i < 12; i++) writeFileSync(join(photos, `${i}.jpg`), randomBytes(5e6));
  const restic = async (net, ...args) => { const s = net.spread.listener().listen(0, "127.0.0.1"); await once(s, "listening"); try { const r = await run("restic", args, { env: { RESTIC_REPOSITORY: `rest:http://127.0.0.1:${s.address().port}/`, RESTIC_PASSWORD: owner, RESTIC_CACHE_DIR: mkdtempSync(join(root, "cache-")) } }); assert.equal(r.code, 0, r.err); } finally { s.closeAllConnections(); s.close(); } };
  const same = async (net) => { const to = mkdtempSync(join(root, "back-")); await restic(net, "restore", "latest", "--target", to); execFileSync("diff", ["-r", photos, join(to, photos)]); };
  const paidUp = (net) => until("the keepers to see the coin", () => Object.keys(net.members).every((id) => { const x = keepers.find((y) => y.ledger.address === id); return Object.values(x.k.accounts).every((a) => !a.dry); }));

  const net = network(mine); assert.equal(await net.fill(), 0); assert.equal(Object.keys(net.members).length, 10); assert.ok(!net.members[keepers[13].ledger.address], "one that burned nothing is not hired");
  const paid = await net.pay(0.016e9); await paidUp(net); say(`the owner paid ${paid.length} keepers ${paid.reduce((n, x) => n + x.amount, 0)} coin`);
  await restic(net, "init"); await restic(net, "backup", "--quiet", photos); await net.round(); say("60 MB backed up, each piece in ten parts, any four of which make it whole");

  const hired = keepers.filter((x) => net.members[x.ledger.address]);
  await hired[0].stop(); rmSync(join(hired[0].dir), { recursive: true }); net.state.change((s) => { s.members[hired[0].ledger.address].seen -= 4 * 24 * 3600_000; }); // four days away
  const bad = hired[1]; for (const e of readdirSync(bad.dir, { recursive: true, withFileTypes: true })) if (e.isFile() && /data\/\w\w$/.test(e.parentPath)) { const p = join(e.parentPath, e.name); execFileSync("chmod", ["u+w", p]); const b = readFileSync(p); b[9] ^= 1; writeFileSync(p, b); }
  const r = await net.round(); assert.equal(Object.keys(r.dropped).length, 2); assert.equal(Object.keys(net.members).length, 10); assert.ok(!net.members[keepers[13].ledger.address]); await paidUp(net);
  const mended = await net.spread.repair(); assert.equal(mended.short, 0); say(`one vanished, one lied: both dropped, two hired, ${mended.made} parts made again`);

  const again = network(await as(coinKey(owner))); assert.ok(await again.recover() >= 10); await same(again); say("a new box, with only the recovery key, got every photo back");
  const income = await Promise.all(keepers.map(async ({ k }) => { let n = 0; for (const a of Object.values(k.accounts)) n += await mine.balance(a.address); return n; })); say("coin each keeper holds:", income.join(", "), "; the owner has", await again.ledger.balance()); console.log("PASSED");
} catch (e) { console.log("FAILED", e.stack); try { console.log(readFileSync(join(root, "node.log"), "utf8").slice(-1500)); } catch {} process.exitCode = 1; } finally { for (const f of ends) await f(); rmSync(root, { recursive: true, force: true }); }
process.exit();
