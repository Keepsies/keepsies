// The storage network on real chains, all on this machine: a private
// Nexus, the storage chain, and a chain to burn coin on. Fourteen keepers offer room,
// an owner pays them and backs up, two fail and are asked for their proof on the
// chain, and a new box gets everything back with only the recovery key.
//
//   LATTICE=<dir>/lattice HEARTH=<dir of @hearthnet/hearth> node test/chain.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { newKey } from "../src/backup.mjs";
import { coinKey } from "../src/identity.mjs";
import { Host } from "../src/host.mjs";
import { oath } from "../src/count.mjs";
import { Keeper } from "../src/keeper.mjs";
import { Network } from "../src/network.mjs";
import { Patron } from "../src/patron.mjs";
import { run } from "../src/process.mjs";
import { release } from "../src/release.mjs";
import { TILL, collect } from "../src/till.mjs";
import { Pinned } from "../src/pinned.mjs";
import { standIn } from "./town.mjs";
import { kindling, market, onChains } from "./private.mjs";

/** A day is 40 blocks here. */
const WANTS = { ahead: 400, leastAhead: 400, payEvery: 280, away: 120, remember: 3600, slowest: 120, quick: 2, kept: 1 };
const held = (value) => ({ value, change(f) { f(this.value); } });
await onChains(26540, async ({ root, node, sdk, as, send, until, say, ends }) => {
  const keepers = []; for (let i = 0; i < 14; i++) {
    const ledger = await as(randomBytes(32)), k = new Keeper({ dir: join(root, `keeper${i}`), money: ledger, settings: held({ offer: { on: true, bytes: 25e6, rate: 500 + i, answer: 40 * (1 + i % 2), hold: 40 * (6 + i % 3) } }), state: held({ accounts: {} }) });
    await k.start(); const server = k.listener().listen(0, "127.0.0.1"); await once(server, "listening"); const timer = setInterval(() => { k.tick().catch(() => {}); if (!keepers[i]?.deaf) k.watch().catch((e) => { if (process.env.LOUD) say("watch", i, e.message); }); }, 2500); let off = false;
    const stop = async () => { if (off) return; off = true; clearInterval(timer); server.closeAllConnections(); server.close(); await k.stop(); }; ends.unshift(stop); keepers.push({ k, ledger, stop, at: `http://127.0.0.1:${server.address().port}`, dir: join(root, `keeper${i}`) });
  }
  const owner = newKey(), mine = await as(coinKey(owner));
  await send(market, [{ to: mine.address, amount: 5000n }, ...keepers.map((x) => ({ to: x.ledger.address, amount: 50n }))]); await send(kindling, keepers.map((x) => ({ to: x.ledger.address, amount: 300n })));
  await until("their coin", async () => (await mine.balance()) === 5000 && (await mine.balance(keepers[13].ledger.address, kindling)) === 300);
  await Promise.all(keepers.map((x) => x.ledger.publish({ at: x.at, rate: x.k.offer.rate, free: x.k.free(), ...x.k.promises() }))); await until("the list", async () => (await mine.keepers()).length === 14); say("fourteen keepers offer 25 MB each on the public list");
  await Promise.all(keepers.slice(0, 13).map((x, i) => x.ledger.burn(i ? 100 : 200)));
  await until("the burns", async () => { const l = await mine.keepers(), of = (i) => l.find((e) => e.id === keepers[i].ledger.address).burned; return of(0) === 200 && of(12) === 100 && of(13) === 0; }); say("thirteen burned coin for their name, one did not");
  // One serves public files too: an app finds it on the list and pays, and the keeper serves for as long as the coin lasts.
  { const { ledger, at } = keepers[12], shut = [], world = new Map(), stand = await standIn(sdk, world, shut), host = new Host({ money: ledger, node: new Pinned({ url: stand.url, authorization: "Bearer it", sdk }), read: stand.read, settings: held({ offer: { rate: 100, web: { on: true, bytes: 1e9 } } }), state: held({ accounts: {} }) }); ends.unshift(() => { for (const f of shut) f(); }); await host.start(); const s = host.listener().listen(0, "127.0.0.1"); await once(s, "listening"); ends.unshift(() => { s.closeAllConnections(); s.close(); });
    const web = `http://127.0.0.1:${s.address().port}`, app = await as(randomBytes(32)), files = release(sdk, [{ path: "a", type: "text/plain", bytes: new Uint8Array(randomBytes(9e5)) }]), patron = new Patron({ ledger: app, state: held({ members: {}, dropped: {} }), root: files.root, bytes: 1e6, wanted: 1, budget: 0.25, ahead: 40, measure: async () => 1 });
    await ledger.publish({ at, rate: 512, free: 25e6, ...keepers[12].k.promises(), web: { at: web } }); await send(market, [{ to: app.address, amount: 100n }]); await until("its entry and the app's coin", async () => await app.balance() === 100 && (await app.keepers()).some((e) => e.web?.at === web));
    assert.equal((await patron.round()).length, 1); const [id] = Object.keys(host.accounts), word = ledger.vouch(oath("x", id)); assert.ok(app.vouched(ledger.address, oath("x", id), word)); assert.ok(!app.vouched(app.address, oath("x", id), word) && !app.vouched(ledger.address, oath("y", id), word) && !app.vouched(ledger.address, oath("x", id), app.vouch(oath("x", id)))); await until("the payment", async () => { await host.tick(); return host.accounts[id].received > 0; }); for (const [c, b] of files.volumes) world.set(c, b); await host.tick(); await host.busy; const get = async () => (await fetch(`${web}/volumes/${files.volumes.keys().next().value}`)).status;
    for (let i = 0; i < 20; i++) assert.equal(await get(), 200); assert.equal(await app.balance(), 89); const from = host.accounts[id].at, left = host.view(id).credit; assert.ok(left > 5, `${left}`); await until("some blocks", async () => await app.height() > from + 4); await host.tick(); { const v = host.view(id); assert.ok(Math.abs(10 - v.credit - (v.height - host.accounts[id].since) * 0.25) <= 1.5, JSON.stringify(v)); } assert.equal(await get(), 200); await until("the coin to be used up", async () => { await host.tick(); return host.view(id).credit <= 0; }, 100); assert.equal(await get(), 404); const { height } = host.view(id); assert.ok(height - from >= 38 && height - from <= 60, `${height - from} blocks`); say("an app paid one of them 10 coin on the chain, for 40 blocks: it served twenty readers for no more, and stopped when those were over"); }
  // Only a keeper writes its own entry.
  await assert.rejects(async () => { const { nonce } = await mine.reader.account(market, keepers[0].ledger.address); const l = keepers[0].ledger; await l.tx.submit(sdk, node, l.tx.recordsBody({ signer: l.address, nonce, chainPath: market.split("/"), actions: [{ key: `storage/${mine.address}`, newValue: "{}" }], fee: 1n }), l.key); }, /invalidState/);

  const network = (ledger) => new Network({ ledger, recoveryKey: owner, state: held({ members: {}, dropped: {} }), bytes: 65e6, wanted: 10, ...WANTS, log: (l) => say("  ", l.replace(/bafy\w+/g, (x) => `${x.slice(-5)}`)) });
  const photos = join(root, "photos"); mkdirSync(photos); for (let i = 0; i < 12; i++) writeFileSync(join(photos, `${i}.jpg`), randomBytes(5e6));
  const restic = async (net, ...args) => { const s = net.spread.listener().listen(0, "127.0.0.1"); await once(s, "listening"); try { const r = await run("restic", args, { env: { RESTIC_REPOSITORY: `rest:http://127.0.0.1:${s.address().port}/`, RESTIC_PASSWORD: owner, RESTIC_CACHE_DIR: mkdtempSync(join(root, "cache-")) } }); assert.equal(r.code, 0, r.err); } finally { s.closeAllConnections(); s.close(); } };
  const same = async (net) => { const to = mkdtempSync(join(root, "back-")); await restic(net, "restore", "latest", "--target", to); execFileSync("diff", ["-r", photos, join(to, photos)]); };
  const paidUp = (net) => until("the keepers to see the coin", () => Object.keys(net.members).every((id) => { const x = keepers.find((y) => y.ledger.address === id); return Object.values(x.k.accounts).some((a) => a.address === net.members[id].deal.address && a.dry === null); }).valueOf() || net.show().then(() => false));

  const net = network(mine); assert.equal(await net.fill(), 0); assert.equal(Object.keys(net.members).length, 10); assert.ok(!net.members[keepers[13].ledger.address], "one that burned nothing is not hired");
  const paid = await net.pay(); await paidUp(net); say(`the owner paid ${paid.length} keepers ${paid.reduce((n, x) => n + x.amount, 0)} coin`);
  await restic(net, "init"); await restic(net, "backup", "--quiet", photos); await net.round(); say("60 MB backed up, each piece in ten parts, any four of which make it whole");

  const hired = keepers.filter((x) => net.members[x.ledger.address]), id = (x) => x.ledger.address, on = async (x) => (await mine.keepers()).find((e) => e.id === id(x)), pressed = () => until("the disputes to reach the chain", async () => !await net.press(), 40);
  const quiet = Object.keys(net.members); await net.round(); assert.deepEqual(Object.keys(net.members), quiet);
  for (const x of quiet) assert.equal(await mine.outcome(x), null); say("every keeper signed a root and showed 100 blocks under it; the chain heard nothing of it");
  // One is silent for longer than it promised: it is asked on the chain while it still has its place, and signs anew when it is back.
  { const mute = hired[3], url = net.urls.get(id(mute)), per = 1; mute.deaf = true; net.urls.delete(id(mute)); net.state.change((s) => { const x = s.members[id(mute)]; x.seen -= per * x.deal.answer; }); await net.round(); assert.ok(net.members[id(mute)].silent); assert.ok(!net.state.value.disputes?.[id(mute)], "not before its time is up");
    net.state.change((s) => { const x = s.members[id(mute)]; x.silent -= per * x.deal.answer; }); const height = await mine.height(); await net.round(); assert.ok(net.members[id(mute)], "it keeps its place"); await pressed(); const [q] = await mute.ledger.asked(), { answer } = net.members[id(mute)].deal; assert.ok(q.by - height <= answer * 1.5 + 25, `its promise is ${answer} blocks, and it has ${q.by - height}`);
    mute.deaf = false; await until("its answer", async () => await mine.outcome(id(mute)) === "kept"); net.urls.set(id(mute), url); await net.round(); const m = net.members[id(mute)]; assert.equal(m.silent, undefined); assert.ok(m.held.terms.nonce > 0, "signed anew: what was used is good for nothing"); say("one was silent for longer than it promised: asked on the chain at once, it answered, and kept its place"); }
  // One goes away for four days and comes back; one loses a file in ten; one is asked with no cause.
  const [away, bad, good] = hired; away.deaf = true; net.state.change((s) => { s.members[id(away)].seen -= 4 * 40; for (const x of [bad, good]) s.members[id(x)].seen -= s.members[id(x)].deal.answer; }); const url = net.urls.get(id(away)); net.urls.delete(id(away));
  const files = readdirSync(bad.dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && /data\/\w\w$/.test(e.parentPath)).map((e) => join(e.parentPath, e.name)), gone = files.slice(0, Math.ceil(files.length / 10)); for (const p of gone) rmSync(p, { force: true });
  const r = await net.round(); assert.deepEqual(Object.keys(r.dropped).sort(), [id(away), id(bad)].sort()); assert.equal(Object.keys(net.members).length, 10); assert.ok(!net.members[id(keepers[13])]); await paidUp(net);
  say(`one lost ${gone.length} of ${files.length} files, one was away: both dropped, two hired`); net.drop(id(good), "asked with no cause"); await pressed(); say("all three are asked on the chain");
  await until("the honest one's answer", async () => await mine.outcome(id(good)) === "kept"); assert.equal((await on(good)).broken, 0); say("the honest one showed its block in time: nothing against its name");
  await until("the time to pass", async () => (await on(bad)).broken === 1 && (await on(away)).broken === 1, 90); say("the other two did not: it stands on the chain for every owner to see");
  // Forged, refused; the very same but true, taken.
  await assert.rejects(away.ledger.answer((await away.ledger.asked()).map((q) => ({ ...q, proof: `1 ${"0".repeat(64)} - 00 -` }))), /invalidState/); say("a made-up answer is refused by the chain");
  away.deaf = false; await until("the late answer", async () => await mine.outcome(id(away)) === "late"); { const e = await on(away); assert.equal(e.broken, 0); assert.equal(e.late, 1); } assert.equal((await on(bad)).broken, 1); say("the one that was away came back and answered late; the one that lost data still cannot");
  // It cannot be cleaned away, and an owner who never met it does not hire it.
  await assert.rejects(bad.ledger.answer((await bad.ledger.asked()).map((q) => ({ ...q, by: q.by, proof: `1 ${"0".repeat(64)} - 00 -` }))), /invalidState/); const other = new Network({ ledger: await as(coinKey(newKey())), recoveryKey: newKey(), state: held({ members: {}, dropped: {} }), bytes: 1e6, ...WANTS, wanted: 13 }); await other.fill(); assert.ok(!other.members[id(bad)]); assert.ok(other.members[id(away)]); say("a second owner, who never met it, hired the late one and not the one that lost data");
  await net.fill(); await net.pay(); await paidUp(net); const mended = await net.spread.repair(); assert.equal(mended.short, 0); say(`${mended.made} parts made again`);

  const again = network(await as(coinKey(owner))); assert.ok(await again.recover() >= 10); await same(again); say("a new box, with only the recovery key, got every photo back");
  // What a node says of a second transaction at a nonce, at the same fee: the client goes by these words.
  await until("a refusal of a second one", async () => { const { nonce } = await mine.reader.account(market, mine.address), pay = (n) => mine.tx.submit(sdk, node, mine.tx.recordsBody({ signer: mine.address, nonce, chainPath: market.split("/"), actions: [], payments: [{ to: keepers[0].ledger.address, amount: n }], fee: 1n }), mine.key); await pay(1n); try { await pay(2n); } catch (e) { return /feeTooLow/.test(e.message); } }); say("a node names a fee too low to take another's place");
  // The rules set no size: the chain's limit on what a block may add for good does. No box reads such an entry.
  { const key = `storage/${mine.address}`, put = async (oldValue, newValue) => { const { nonce } = await mine.reader.account(market, mine.address); return mine.tx.submit(sdk, node, mine.tx.recordsBody({ signer: mine.address, nonce, chainPath: market.split("/"), actions: [{ key, ...(oldValue && { oldValue }), ...(newValue && { newValue }) }], fee: 1n }), mine.key); }, big = JSON.stringify({ at: `http://${"x".repeat(200_000)}`, rate: 1, free: 1 });
    await assert.rejects(put(null, "x".repeat(260_000)), /tooLarge/); await until("room for it", async () => { await put(null, big); return true; }); const there = async () => (await mine.reader.account(market, mine.address)).nonce, was = await there(); await until("a large entry", async () => await there() > was || await put(null, big).then(() => false, (e) => /invalidState/.test(e.message))); assert.equal((await mine.keepers()).length, 14); await until("it to go", async () => { await put(big, null); return true; }); say("260 KB in one entry is refused by the chain's own limit; 200 KB is taken, and passed by"); }
  // One transaction fetches what many owners paid: as many as a node takes, then the rest.
  { const ledger = await as(randomBytes(32)), bank = (await as(randomBytes(32))).address, ids = Array.from({ length: 70 }, (_, i) => `owner${i}`), accounts = {}; for (const id of ids) accounts[id] = { address: await ledger.addressFor(id), store: 1, serve: 0, billed: 0, at: 0, since: 0, received: 10 };
    const k = { height: 8, offer: { collect: 10, every: 0 }, accounts, state: held({ accounts }), money: ledger, log: () => {} }, taken = () => Object.values(accounts).filter((a) => a.taken === 8).length; await send(market, ids.map((id) => ({ to: accounts[id].address, amount: 10n }))); await until("70 payments", async () => await ledger.balance(accounts.owner69.address) === 10);
    await until("all to be fetched", async () => { await collect(k, bank); return taken() === 70; }); assert.equal(await ledger.sent(TILL), 2); assert.equal(await ledger.balance(bank), 70 * 8 - 2); assert.equal(await ledger.balance(accounts.owner0.address), 2); say("what 70 owners paid was fetched in two transactions"); }
  const income = await Promise.all(keepers.map(async ({ k }) => { let n = 0; for (const a of Object.values(k.accounts)) n += await mine.balance(a.address); return n; })); say("coin each keeper holds:", income.join(", "), "; the owner has", await again.ledger.balance());
});
