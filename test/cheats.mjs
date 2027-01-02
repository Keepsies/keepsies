// The contract on real chains, all on this machine: who is paid, and for what, when keepers and a buyer cheat.
//
//   LATTICE=<dir>/lattice HEARTH=<dir of @hearthnet/hearth> node test/cheats.mjs
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import http from "node:http";
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { newKey } from "../src/backup.mjs";
import { bill } from "../src/deal.mjs";
import { coinKey } from "../src/identity.mjs";
import { Keeper } from "../src/keeper.mjs";
import { Network } from "../src/network.mjs";
import { proxy } from "../src/proxy.mjs";
import { kindling, market, onChains, sleep } from "./private.mjs";

const held = (value) => ({ value, change(f) { f(this.value); } });
/** A day is 40 blocks here. Paid for two days, again after one. */
const WANTS = { ahead: 80, leastAhead: 80, payEvery: 40, away: 120, slowest: 120, quick: 2, kept: 1, remember: 3600 }, RATE = 2e5, MB = 1e6;
/** What each answers: to a file, and to a request to sign. Nothing when it is honest. */
const ACTS = { ann: {}, ben: {}, cal: {}, dot: {}, full: { file: 507 }, hides: { file: 200 }, mute: { sign: 403 }, hollow: {}, free: {} };
await onChains(26640, async ({ root, as, send, until, say, ends }) => {
  const all = {}; for (const [name, act] of Object.entries(ACTS)) {
    const ledger = await as(randomBytes(32)), k = new Keeper({ dir: join(root, name), money: ledger, settings: held({ offer: { on: true, bytes: 200 * MB, rate: RATE, answer: 20, hold: 280 } }), state: held({ accounts: {} }) }); await k.start();
    const inner = k.listener().listen(0, "127.0.0.1"); await once(inner, "listening"); const { port } = inner.address();
    const front = http.createServer((q, r) => { const how = q.method !== "POST" ? null : /\/(data|index|snapshots|keys|locks|config)(\/[0-9a-f]+)?$/.test(q.url) ? act.file : q.url.endsWith("/sign") ? act.sign : null; if (how) { q.resume(); return q.on("end", () => r.writeHead(how).end()); } proxy(q, r, port, q.url); }).listen(0, "127.0.0.1"); await once(front, "listening");
    const timer = setInterval(() => { k.tick().catch(() => {}); k.watch().catch(() => {}); }, 1500); ends.unshift(async () => { clearInterval(timer); for (const s of [front, inner]) { s.closeAllConnections(); s.close(); } await k.stop(); });
    all[name] = { name, k, ledger, id: ledger.address, at: `http://127.0.0.1:${front.address().port}` };
  }
  const list = Object.values(all), of = (id) => list.find((x) => x.id === id)?.name, words = newKey(), owner = await as(coinKey(words)), lurker = await as(coinKey(newKey()));
  await send(market, [{ to: owner.address, amount: 9000n }, { to: lurker.address, amount: 1000n }, ...list.map((x) => ({ to: x.id, amount: 50n }))]); await send(kindling, list.map((x) => ({ to: x.id, amount: 300n })));
  await until("their coin", async () => (await owner.balance()) === 9000 && (await owner.balance(list.at(-1).id, kindling)) === 300);
  await Promise.all(list.map((x) => x.ledger.publish({ at: x.at, rate: RATE, free: x.k.free(), ...x.k.promises() }))); await Promise.all(list.filter((x) => x.name !== "free").map((x) => x.ledger.burn(100)));
  await until("the list", async () => { const l = await owner.keepers(); return l.length === list.length && l.filter((e) => e.burned === 100).length === list.length - 1; }); say("nine keepers on the public list; eight burned kindling, one did not");

  const net = new Network({ ledger: owner, recoveryKey: words, state: held({ members: {}, dropped: {} }), bytes: 8 * MB, wanted: 8, ...WANTS, log: process.env.LOUD ? (l) => say("  ", l.replace(/bafy\w+/g, (x) => of(x) ?? x.slice(-5))) : () => {} });
  /** What the chain itself says each was sent. */
  const sent = {}, seen = new Map(), count = async () => { for (const [id, m] of Object.entries(net.members)) seen.set(m.deal.address, of(id)); for (const [a, n] of seen) sent[n] = await owner.received(a); return { ...sent }; };
  const files = [], put = async (n) => { const b = randomBytes(n), name = createHash("sha256").update(b).digest("hex"); await net.spread.put("data", name, b); files.push([name, b]); };
  assert.equal(await net.fill(), 0); const hired = Object.keys(net.members).map(of).sort(); assert.deepEqual(hired, Object.keys(ACTS).filter((n) => n !== "free").sort()); say("the owner took all eight, and not the one that burned nothing");
  await net.pay(); await until("the keepers to see the coin", async () => { await net.show(); return Object.values(net.members).every((m) => m.deal.on); }); const first = await count(), began = await owner.height();
  // Paid ahead, and a while goes by before anything is sent: nothing is used up.
  await until("a few blocks", async () => await owner.height() > began + 10); for (const [n, x] of Object.entries(all)) for (const id of Object.keys(x.k.accounts)) assert.equal(x.k.view(id).credit, first[n]); say(`paid ahead on the chain: ${JSON.stringify(first)}; ten blocks later none of it is used up, as nothing is signed for`);
  for (let i = 0; i < 8; i++) await put(MB); await net.round(); const honest = ["ann", "ben", "cal", "dot"], m = (n) => net.members[all[n].id];
  for (const n of [...honest, "hollow"]) assert.ok(m(n).held && m(n).deal.room === m(n).bytes, n); for (const n of ["full", "hides", "mute"]) assert.ok(!m(n).held && m(n).deal.room === 0, n); say("8 MB sent; the honest ones and one that will cheat later signed for just what they hold, and the other three signed for nothing");

  // One signs and then throws everything away.
  const gone = readdirSync(join(root, "hollow"), { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && /^[0-9a-f]{64}$/.test(e.name)); for (const e of gone) rmSync(join(e.parentPath, e.name)); assert.ok(gone.length > 0);
  // A buyer pays a little, sends files, and never asks for a contract.
  const sly = new Network({ ledger: lurker, recoveryKey: newKey(), state: held({ members: {}, dropped: {} }), bytes: 4 * MB, wanted: 1, ...WANTS, not: list.filter((x) => x.name !== "ann").map((x) => x.id) }); await sly.fill(); await sly.pay(); await until("ann to see its coin", async () => { await sly.show(); return Object.values(sly.members)[0].deal.on; });
  const slyId = Object.values(sly.members)[0].deal.id, slyPut = async () => { const b = randomBytes(MB); await sly.spread.put("data", createHash("sha256").update(b).digest("hex"), b); }; await slyPut(); await slyPut(); const slyFrom = await owner.height(); say("a second buyer paid, sent 2 MB, and asks for no contract");

  let refused, foundAt, nights = 0, last = await owner.height(); const start = last; let apart = 0, looked = 0;
  while (last < start + 340) {
    await sleep(700); last = await owner.height(); await net.round().catch((e) => { if (e.kind !== "coin") throw e; }); await net.show(); await net.press(); await count();
    if (!m("hollow")) foundAt ??= last - start; if (last > start + 60 * (nights + 1) && nights < 4) { nights++; await put(MB); await net.round(); }
    if (!refused && last > slyFrom + 45) await slyPut().then(() => assert.fail("taken without a contract"), () => { refused = last - slyFrom; });
    // What each side says was used up, at one block: a payment on its way is seen by one before the other, and is no part of the bill.
    for (const n of honest) { const x = m(n); if (!x || !all[n].k.accounts[x.deal.id]) continue; looked++; apart = Math.max(apart, Math.abs(bill(x.deal, last + 5) - bill(all[n].k.accounts[x.deal.id], last + 5))); }
  }
  const end = await count(); say(`${last - start} blocks on, the chain says each was sent: ${JSON.stringify(end)}`);
  for (const n of ["full", "hides", "mute", "hollow"]) assert.equal(end[n], first[n], `${n} got more than its first payment`); for (const n of honest) { assert.ok(end[n] > 1.5 * first[n], `${n} ${end[n]} of ${first[n]}`); assert.ok(m(n), `${n} stays`); } say("those that cheat got their first payment and no more; the honest ones were paid again and again, and all stay");
  assert.ok(looked > 20, `looked ${looked} times`); assert.ok(apart < 1.01, `${apart} coin apart`); say(`in ${looked} looks the bills of the two sides of an honest contract were never more than ${apart.toFixed(3)} coin apart`);
  assert.ok(foundAt !== undefined); say(`the one that signed and kept nothing was found and let go within ${foundAt} blocks`);
  await until("its failure on the chain", async () => { await net.press(); return (await owner.keepers()).find((e) => e.id === all.hollow.id).broken === 1; }, 90); const other = new Network({ ledger: await as(coinKey(newKey())), recoveryKey: newKey(), state: held({ members: {}, dropped: {} }), bytes: MB, wanted: 9, ...WANTS }); await other.fill(); assert.ok(!other.members[all.hollow.id] && other.members[all.ann.id]); say("that stands on the chain, and a buyer that never met it does not take it");
  assert.ok(refused); await until("ann to let go of what no contract covers", async () => { const s = all.ann.k.servers.get(slyId); return !s || (await s.shelf.list()).length === 0; }, 90); say(`the buyer with no contract was taken nothing more from after ${refused} blocks, and what it left there is gone`);
  for (const [name, b] of files) assert.ok((await net.spread.get("data", name)).equals(b)); say(`all ${files.length} files come back whole`);
});
