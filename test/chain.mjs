// The storage network on real chains, all on this machine: a private Nexus, a
// market with Hearth's rules, and the list of keepers. Fourteen keepers offer room,
// an owner pays them and backs up, two fail and are asked for their proof on the
// chain, and a new box gets everything back with only the recovery key.
//
//   LATTICE=<dir>/lattice HEARTH=<dir of @hearthnet/hearth> RULES=<keepers.wasm> MARKET=<dir with spec-v4.json, policy-v4.wasm> node test/chain.mjs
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
  const conf = join(chain, "lattice.json"); writeFileSync(conf, JSON.stringify({ ...JSON.parse(readFileSync(conf)), listen: BASE, rpc: BASE + 1, publicRead: BASE + 2, webSocket: 0, publicSubmit: true, publicSubmitRate: 1000, publicReadMaxRate: 100000, minRelayFee: 1, peers: [] }));
  const spec = JSON.parse(readFileSync(join(MARKET, "spec-v4.json"))), bank = randomBytes(32), as = (key) => Ledger.open({ hearth: HEARTH, node, list, market, key, day: 40 }), bankAddress = sdk.accountFromPrivateKey(new Uint8Array(bank)).address;
  for (const [path, module] of [[market, join(MARKET, "policy-v4.wasm")], [list, RULES]]) {
    const file = join(root, "spec.json"); writeFileSync(file, JSON.stringify({ ...spec, targetBlockTime: 2000, wasmPolicies: [{ ...spec.wasmPolicies[0], moduleCID: moduleCID(sdk, readFileSync(module).toString("base64")) }] }));
    lattice("child", "create", path, "--spec", file, "--policy-module", module, "--premine-to", bankAddress);
  }
  started(["up"]); await until("the node", async () => (await fetch(`${node}/health`)).ok);
  writeFileSync(join(chain, "miner.json"), JSON.stringify({ worker: "cpu", workers: 1, batchSize: 100000, recipients: { Nexus: bankAddress, [market]: bankAddress, [list]: bankAddress } })); started(["mine", "run"]);
  const purse = await as(bank); await until("both chains", async () => (await purse.balance()) > 0 && (await purse.reader.account(list, bankAddress)).balance > 0n, 30); say("the chains run");

  const keepers = []; for (let i = 0; i < 14; i++) {
    const ledger = await as(randomBytes(32)), k = new Keeper({ dir: join(root, `keeper${i}`), money: ledger, settings: held({ offer: { on: true, bytes: 25e6, price: 100 + i } }), state: held({ accounts: {} }) });
    await k.start(); const server = k.listener().listen(0, "127.0.0.1"); await once(server, "listening"); const timer = setInterval(() => { k.tick().catch(() => {}); if (!keepers[i]?.deaf) k.watch().catch((e) => { if (process.env.LOUD) say("watch", i, e.message); }); }, 2500); let off = false;
    const stop = async () => { if (off) return; off = true; clearInterval(timer); server.closeAllConnections(); server.close(); await k.stop(); }; ends.unshift(stop); keepers.push({ k, ledger, stop, at: `http://127.0.0.1:${server.address().port}`, dir: join(root, `keeper${i}`) });
  }
  const owner = newKey(), mine = await as(coinKey(owner)), send = async (chainPath, payments) => { const { nonce } = await purse.reader.account(chainPath, bankAddress); await purse.tx.submit(sdk, node, purse.tx.recordsBody({ signer: bankAddress, nonce, chainPath: chainPath.split("/"), actions: [], payments, fee: 1n }), new Uint8Array(bank)); };
  await send(list, [...keepers.map((x) => ({ to: x.ledger.address, amount: 50n })), { to: mine.address, amount: 200n }]); await send(market, [{ to: mine.address, amount: 5000n }, ...keepers.map((x) => ({ to: x.ledger.address, amount: 300n }))]);
  await until("their coin", async () => (await mine.balance()) === 5000 && (await purse.reader.account(list, keepers[13].ledger.address)).balance > 0n);
  await Promise.all(keepers.map((x) => x.ledger.publish({ at: x.at, price: x.k.offer.price, free: x.k.free() }))); await until("the list", async () => (await mine.keepers()).length === 14); say("fourteen keepers offer 25 MB each on the public list");
  await Promise.all(keepers.slice(0, 13).map((x, i) => x.ledger.burn(i ? 100 : 200)));
  await until("the burns", async () => { const l = await mine.keepers(), of = (i) => l.find((e) => e.id === keepers[i].ledger.address).burned; return of(0) === 200 && of(12) === 100 && of(13) === 0; }); say("thirteen burned coin for their name, one did not");
  // Only a keeper writes its own entry.
  await assert.rejects(async () => { const { nonce } = await mine.reader.account(list, keepers[0].ledger.address); const l = keepers[0].ledger; await l.tx.submit(sdk, node, l.tx.recordsBody({ signer: l.address, nonce, chainPath: list.split("/"), actions: [{ key: `keeper/${mine.address}`, newValue: "{}" }], fee: 1n }), l.key); }, /invalidState/);

  const network = (ledger) => new Network({ ledger, recoveryKey: owner, state: held({ members: {}, dropped: {} }), bytes: 65e6, wanted: 10, log: (l) => say("  ", l.replace(/bafy\w+/g, (x) => `${x.slice(-5)}`)) });
  const photos = join(root, "photos"); mkdirSync(photos); for (let i = 0; i < 12; i++) writeFileSync(join(photos, `${i}.jpg`), randomBytes(5e6));
  const restic = async (net, ...args) => { const s = net.spread.listener().listen(0, "127.0.0.1"); await once(s, "listening"); try { const r = await run("restic", args, { env: { RESTIC_REPOSITORY: `rest:http://127.0.0.1:${s.address().port}/`, RESTIC_PASSWORD: owner, RESTIC_CACHE_DIR: mkdtempSync(join(root, "cache-")) } }); assert.equal(r.code, 0, r.err); } finally { s.closeAllConnections(); s.close(); } };
  const same = async (net) => { const to = mkdtempSync(join(root, "back-")); await restic(net, "restore", "latest", "--target", to); execFileSync("diff", ["-r", photos, join(to, photos)]); };
  const paidUp = (net) => until("the keepers to see the coin", () => Object.keys(net.members).every((id) => { const x = keepers.find((y) => y.ledger.address === id); return Object.values(x.k.accounts).some((a) => a.address === net.members[id].address && !a.dry); }));

  const net = network(mine); assert.equal(await net.fill(), 0); assert.equal(Object.keys(net.members).length, 10); assert.ok(!net.members[keepers[13].ledger.address], "one that burned nothing is not hired");
  const paid = await net.pay(0.016e9); await paidUp(net); say(`the owner paid ${paid.length} keepers ${paid.reduce((n, x) => n + x.amount, 0)} coin`);
  await restic(net, "init"); await restic(net, "backup", "--quiet", photos); await net.round(); say("60 MB backed up, each piece in ten parts, any four of which make it whole");

  const hired = keepers.filter((x) => net.members[x.ledger.address]), id = (x) => x.ledger.address, on = async (x) => (await mine.keepers()).find((e) => e.id === id(x)), pressed = () => until("the disputes to reach the chain", async () => !await net.press(), 40);
  const quiet = Object.keys(net.members); await net.round(); assert.deepEqual(Object.keys(net.members), quiet);
  for (const x of quiet) assert.equal(await mine.outcome(x), null); say("every keeper signed a root and showed 100 blocks under it; the chain heard nothing of it");
  // One goes away for four days and comes back; one loses a file in ten; one is asked with no cause.
  const [away, bad, good] = hired; away.deaf = true; net.state.change((s) => { s.members[id(away)].seen -= 4 * 24 * 3600_000; }); const url = net.urls.get(id(away)); net.urls.delete(id(away));
  const files = readdirSync(bad.dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && /data\/\w\w$/.test(e.parentPath)).map((e) => join(e.parentPath, e.name)), gone = files.slice(0, Math.ceil(files.length / 10)); for (const p of gone) rmSync(p, { force: true });
  const r = await net.round(); assert.deepEqual(Object.keys(r.dropped).sort(), [id(away), id(bad)].sort()); assert.equal(Object.keys(net.members).length, 10); assert.ok(!net.members[id(keepers[13])]); await paidUp(net);
  say(`one lost ${gone.length} of ${files.length} files, one was away: both dropped, two hired`); net.drop(id(good), "asked with no cause"); await pressed(); say("all three are asked on the chain");
  await until("the honest one's answer", async () => await mine.outcome(id(good)) === "kept"); assert.equal((await on(good)).broken, 0); say("the honest one showed its block in time: nothing against its name");
  await until("the time to pass", async () => (await on(bad)).broken === 1 && (await on(away)).broken === 1, 90); say("the other two did not: it stands on the chain for every owner to see");
  // Forged, refused; the very same but true, taken.
  await assert.rejects(away.ledger.answer((await away.ledger.asked()).map((q) => ({ ...q, proof: `1 ${"0".repeat(64)} - 00 -` }))), /invalidState/); say("a made-up answer is refused by the chain");
  away.deaf = false; await until("the late answer", async () => await mine.outcome(id(away)) === "late"); { const e = await on(away); assert.equal(e.broken, 0); assert.equal(e.late, 1); } assert.equal((await on(bad)).broken, 1); say("the one that was away came back and answered late; the one that lost data still cannot");
  // It cannot be cleaned away, and an owner who never met it does not hire it.
  await assert.rejects(bad.ledger.answer((await bad.ledger.asked()).map((q) => ({ ...q, by: q.by, proof: `1 ${"0".repeat(64)} - 00 -` }))), /invalidState/); const other = new Network({ ledger: await as(coinKey(newKey())), recoveryKey: newKey(), state: held({ members: {}, dropped: {} }), bytes: 1e6, wanted: 13 }); await other.fill(); assert.ok(!other.members[id(bad)]); assert.ok(other.members[id(away)]); say("a second owner, who never met it, hired the late one and not the one that lost data");
  await net.fill(); await net.pay(0.016e9); await paidUp(net); const mended = await net.spread.repair(); assert.equal(mended.short, 0); say(`${mended.made} parts made again`);

  const again = network(await as(coinKey(owner))); assert.ok(await again.recover() >= 10); await same(again); say("a new box, with only the recovery key, got every photo back");
  const income = await Promise.all(keepers.map(async ({ k }) => { let n = 0; for (const a of Object.values(k.accounts)) n += await mine.balance(a.address); return n; })); say("coin each keeper holds:", income.join(", "), "; the owner has", await again.ledger.balance()); console.log("PASSED");
} catch (e) { console.log("FAILED", e.stack); try { console.log(readFileSync(join(root, "node.log"), "utf8").slice(-1500)); } catch {} process.exitCode = 1; } finally { for (const f of ends) await f(); rmSync(root, { recursive: true, force: true }); }
process.exit();
