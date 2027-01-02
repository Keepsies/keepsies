// What a hostile reviewer found, and must not work again.
import http from "node:http";
import test from "node:test"; import assert from "node:assert/strict"; import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs"; import { join } from "node:path"; import { tmpdir } from "node:os"; import { randomBytes, createHash } from "node:crypto";
import { Keeper } from "../src/keeper.mjs"; import { Shelf, bytesOf, rootOf } from "../src/shelf.mjs"; import { Ledger } from "../src/ledger.mjs"; import { Network } from "../src/network.mjs"; import { Spread } from "../src/spread.mjs"; import { dealText, signed } from "../src/deal.mjs"; import { collect } from "../src/till.mjs"; import { who, vouched, word } from "./town.mjs"; import { appendFileSync, chmodSync, truncateSync } from "node:fs"; import { once } from "node:events"; import { newKey } from "../src/backup.mjs";
const held = (value) => ({ value, change(f) { f(this.value); } });
const ledger = (asks, height = 10) => { const l = Object.assign(new Ledger(), { market: "m", names: "n", address: "HOST", day: 1440, blockMs: 0, sdk: {}, burnAddress: () => "x", reader: { tip: async () => ({ state: {}, height }), account: async () => ({ balance: 5n, nonce: 0n }) }, records: { volumeLoader: () => 0, view: () => ({ get: async (k) => asks[k], async *list(p) { for (const e of Object.entries(asks)) if (e[0].startsWith(p)) yield e; } }) } }); l.sent = []; l.answer = async (r) => { l.sent.push(...r); }; l.signRoot = async (x) => ({ value: `${x.root} ${x.files} 5000 1440 10` }); return l; };
async function keeper(asks, ids) {
  const dir = mkdtempSync(join(tmpdir(), "k-")), money = ledger(asks), k = new Keeper({ dir, settings: held({ offer: { on: true, bytes: 5e9, rate: 1 } }), state: held({ accounts: {} }), money });
  for (const id of ids) { const f = join(dir, id); mkdirSync(join(f, "keys"), { recursive: true }); writeFileSync(join(f, "keys", "a".repeat(64)), randomBytes(32 + 2500)); k.accounts[id] = { room: 1e6, rate: 1, billed: 0, at: 0, peer: null, dry: null, received: 5, used: 0, answer: 1440, hold: 20160, proof: 10 }; k.servers.set(id, { shelf: new Shelf(f, join(dir, `${id}.shelf`)) }); }
  return { k, money, sign: async (id, q) => k.sign(id, { ...q, room: bytesOf(await k.servers.get(id).shelf.list(), q.files) }), root: async (id) => rootOf(await k.servers.get(id).shelf.list()) };
}
const P = "p" + "0".repeat(32), Q = "p" + "1".repeat(32);
test("the highest block number the chain takes is answered with the right block, and one bad demand does not stop the others", async () => {
  const asks = {}, { k, money, root, sign } = await keeper(asks, [P]), r = await root(P), B = 2n ** 32n - 1n; await sign(P, { files: 1, owner: P, nonce: 0, old: null });
  asks[`ask/HOST/${P}/${r}/5000`] = `asked 1 0 ${B}`; asks[`ask/HOST/Z/${"0".repeat(64)}/5000`] = `asked 1 0 0`; assert.equal(await k.watch(), 1); const body = (await import("node:fs")).readFileSync(join(k.dir, P, "keys", "a".repeat(64))).subarray(32), want = Number(B % 3n);
  assert.equal(money.sent[0].proof.split(" ")[3], body.subarray(want * 1024, (want + 1) * 1024).toString("hex"));
});
test("no other account can name an owner's address and take its demands", async () => {
  const asks = {}, { k, root, money, sign } = await keeper(asks, [P, Q]), r = await root(Q); await sign(Q, { files: 1, owner: Q, nonce: 0, old: null }); await assert.rejects(sign(P, { files: 1, owner: Q, nonce: 0, old: null }));
  asks[`ask/HOST/${Q}/${r}/5000`] = `asked 1 0 0`; await k.watch(); const { answers } = await import("../src/shelf.mjs"); assert.ok(money.sent[0] && answers(r, 1, 0, 0, money.sent[0].proof));
});
test("a demand left open is held against a keeper for as long as it is, and a late answer by when it came", async () => {
  const h = 200000, of = async (v, by) => { const { broken, late } = (await ledger({ "storage/HOST": JSON.stringify({ at: "http://x", rate: 1, free: 1 }), [`ask/HOST/A/r/${by}`]: v }, h).keepers())[0]; return [broken, late]; };
  assert.deepEqual(await of("asked 1 0 0", h - 500 * 1440), [1, 0]); assert.deepEqual(await of(`late ${h - 5 * 1440} x`, h - 6 * 1440), [0, 1]); assert.deepEqual(await of(`late ${h - 91 * 1440} x`, h - 92 * 1440), [0, 0]); assert.deepEqual(await of("asked 1 0 0", h + 5), [0, 0]);
});
test("a new box does not take any price a keeper names, nor its word for the room", async () => {
  const paid = [], net = buyer({ keepers: async () => [says({ id: "E", at: "http://e", rate: 1 })], pay: async (x) => paid.push(...x) }, { bytes: 1e12, maxRate: 100, ask: async () => ({ held: true, good: true, deal: { rate: 1e12, address: "thief", room: 1e18, answer: 1, hold: 9e11, proof: 1 }, credit: -1e15 }) });
  await net.recover(); const { deal } = net.members.E; assert.ok(deal.rate <= 1 && deal.room <= 1.11e11, JSON.stringify(deal)); await net.pay(); assert.ok(paid[0].amount <= 1 * 0.111 * 14400, `pays ${paid[0]?.amount}`);
});
test("a keeper that keeps 40 bytes of each part and leaves them off its shelf is found out", async () => {
  const stores = Object.fromEntries("abcde".split("").map((x) => [x, new Map()])), servers = {};
  for (const [id, s] of Object.entries(stores)) { const server = servers[id] = http.createServer(async (req, res) => { const p = req.url.slice(1); if (req.method === "POST") { const all = []; for await (const b of req) all.push(b); s.set(p, Buffer.concat(all)); return res.end(); }
    if (p === "shelf") return res.end("[]"); if (p.endsWith("/")) return res.end(JSON.stringify([...s.keys()].filter((x) => x.startsWith(p)).map((x) => ({ name: x.split("/")[1] })))); if (!s.has(p)) res.statusCode = 404; res.end(s.get(p)); }).listen(0, "127.0.0.1"); await once(server, "listening"); }
  try {
    const sp = new Spread({ seal: Buffer.alloc(32, 7), keepers: () => Object.keys(stores).map((id) => ({ id, url: `http://127.0.0.1:${servers[id].address().port}` })) }), body = randomBytes(50000), name = createHash("sha256").update(body).digest("hex"); await sp.put("data", name, body); await sp.put("config", null, body);
    for (const x of "abcd") for (const [p, b] of stores[x]) stores[x].set(p, b.subarray(0, 40));
    const shelves = await Promise.all(sp.keepers().map((k) => sp.shelf(k))), r = await sp.repair(); let ok = true; try { sp.recent.clear(); await sp.get("data", name); } catch { ok = false; }
    assert.ok(ok || r.made || r.short || r.broken || shelves.some((x) => x.failed), `lost, unseen: ${JSON.stringify(r)}`);
  } finally { for (const server of Object.values(servers)) server.close(); }
});
test("a file too large to read does not stop a keeper from answering for the rest", async () => {
  const asks = {}, { k, root, sign } = await keeper(asks, [P]), r = await root(P); await sign(P, { files: 1, owner: P, nonce: 0, old: null });
  const big = join(k.dir, P, "keys", "b".repeat(64)); writeFileSync(big, "x"); truncateSync(big, 3e9); asks[`ask/HOST/${P}/${r}/5000`] = "asked 1 0 0"; assert.equal(await k.watch(), 1);
});
test("a root signed in words the chain would not read is not taken", async () => {
  const l = ledger({}), t = { height: 0, owner: "A", nonce: 0, old: null }, w = { root: "r", files: 5, hold: 14 * 1440, answer: 1440 }; Object.assign(l, { fee: 1n, tx: { recordsBody: (x) => x }, sdk: { signTransactionBody: () => ({}), addressFromMultikey: () => "HOST", verifyPreimage: () => true, transactionSigningPreimage: () => "", encodeTransactionBody: () => ({}) } });
  const takes = (value) => l.accepts("HOST", t, { value, publicKey: "", signature: "" }, w), good = "r 5 21600 1440 10"; assert.ok(takes(good)); assert.ok(!takes("r 5 21600 2880 10"), "nor another time to answer than it promised"); for (const bad of [`r 5 ${2 ** 53 - 1} 1440 10`, `${good} `, `${good} 1`, "r 05 21600 1440 10", "r 5 0x5000 1440 10", "r 5 1e400 1440 10"]) assert.ok(!takes(bad), bad);
});
test("late days are counted by when each was due, whoever asked and whenever it was answered, and no demand since changes that", async () => {
  const h = 200000, late = async (asks) => (await ledger({ "storage/HOST": JSON.stringify({ at: "http://x", rate: 1, free: 1 }), ...asks }, h).keepers())[0].late, due = (d, who = "A") => `ask/HOST/${who}/r/${h - d * 1440}`, x = `late ${h + 5} x`;
  assert.equal(await late({ [due(9)]: x, [due(8, "B")]: x, [due(8, "C")]: x }), 2); assert.equal(await late({ [due(9)]: x, [due(8)]: x, [due(7)]: x }), 3);
  assert.equal(await late({ ...Object.fromEntries([..."ABCDE"].map((w) => [due(9, w), x])), ...Object.fromEntries([..."ABCDE"].map((w, i) => [due(i, w), "kept x"])) }), 1);
});
test("a dispute is paid for once, though the keeper removes its answer", async () => {
  const { rootValue } = await import("../src/shelf.mjs"), l = ledger({}), asks = {}, coin = { me: 1000, side: 0 }, nonces = { me: 0, side: 0 }; let height = 100, paid = 0; const value = rootValue("r", 5, 20260, 1440, 10n);
  Object.assign(l, { fee: 1n, key: randomBytes(32), node: "", sdk: { accountFromPrivateKey: () => ({ address: "side" }) }, address: "me", reader: { tip: async () => ({ state: {}, height }), account: async (_, a) => ({ balance: BigInt(coin[a] ?? 0), nonce: BigInt(nonces[a] ?? 0) }) },
    records: { volumeLoader: () => 0, view: () => ({ get: async (k) => asks[k], async *list() {} }) }, tx: { recordsBody: (x) => x, submit: async (a, b, x) => { nonces[x.signer]++; height++; coin[x.signer] -= Number(x.fee); for (const p of x.payments ?? []) { coin[x.signer] -= Number(p.amount); coin[p.to] = (coin[p.to] ?? 0) + Number(p.amount); if (p.to === "HOST") paid++; } for (const q of x.actions) if (q.newValue && !q.key.startsWith("ask/")) asks[q.key] = q.newValue; } } });
  const d = { terms: { owner: "side", nonce: 0, old: null, height: 90 }, signed: { value, publicKey: "p", signature: "s" }, file: 1, block: 1 }, steps = []; for (let i = 0; i < 8; i++) steps.push(await l.press("HOST", d));
  assert.deepEqual(steps, ["coin", "root", "ask", "done", "done", "done", "done", "done"]); assert.equal(paid, 1); assert.equal(coin.HOST, 10);
});
test("an answer in the last block it is due is sent as in time, what can be in time goes first, and roots have a limit", async () => {
  const asks = { "ask/HOST/A/r/990": "asked 1 0 0", "ask/HOST/B/r/1000": "asked 1 0 0" }, l = ledger(asks, 999), sent = []; Object.assign(l, { fee: 1n, node: "", tx: { recordsBody: (x) => x, submit: async (a, b, x) => { sent.push(...x.actions); } } }); delete l.answer;
  const q = await l.asked(); assert.deepEqual(q.map((x) => x.by), [1000, 990]); await l.answer(q.map((x) => ({ ...x, proof: "p" }))); assert.deepEqual(sent.map((x) => x.newValue), ["kept p", "late 1020 p"]);
  const { sign } = await keeper({}, [P]), all = await Promise.allSettled(Array.from({ length: 80 }, () => sign(P, { files: 1, owner: P, nonce: 0, old: null }))); assert.equal(all.filter((x) => x.status === "fulfilled").length, 64); assert.match(all[70].reason.message, /Too many roots/);
});
test("an owner that looks every hour asks for one signature a day while nothing is new, at once for what is, and lets no keeper go for it", async () => {
  let height = 1000, signed = 0; const { rootValue } = await import("../src/shelf.mjs"), files = [["keys/a", "0".repeat(64), 1]], net = new Network({ ledger: { day: 1440, recent: async () => height, as: who, vouched, terms: async () => ({ height, owner: "O", nonce: 0, old: null }), accepts: () => true, keepers: async () => [], pay: async () => {}, received: async () => 0 }, recoveryKey: newKey(), state: held({ members: { K: member({ answer: 60 }) }, dropped: {} }), bytes: 1 }); net.ask = async () => ({ held: true, good: true });
  net.urls.set("K", "http://k"); net.spread = { check: async () => null, shelf: async () => ({ files: [...files], root: rootOf(files), bytes: 1 }), sign: async () => { signed++; return { value: rootValue(rootOf(files), files.length, height + 14 * 1440, 1440, 10n) }; } };
  net.state.value.members.K.seen = height; for (let h = 0; h < 20 * 24; h++) { await net.round(); height += 60; } assert.ok(net.members.K); assert.ok(signed >= 18 && signed <= 22, `${signed}`);
  // The look just before a backup signs; what the backup brings an hour later must not wait for the next day, or its keeper may let it go.
  height += DAY; await net.round(); files.push(["data/b", "1".repeat(64), 9]); const was = signed; height += 60; net.spread.given = new Set(["K"]); await net.round(); assert.equal(signed, was + 1); assert.equal(net.members.K.held.files, 2);
});
const tmp = () => mkdtempSync(join(tmpdir(), "h-")), DAY = 1440, name = (x) => "p" + String(x).padStart(32, "0");
/** A keeper with no real rest-server, a height only the test moves, and coin the test puts at an account's address. buy: a deal paid with so much, and a contract for `room`. */
function seller(coin = {}, offer = {}) {
  const chain = { height: 1000 }, at = async () => chain.height, program = join(tmp(), "prog"); writeFileSync(program, "#!/bin/sh\nexec sleep 60\n"); chmodSync(program, 0o755);
  const k = new Keeper({ dir: tmp(), program, settings: held({ offer: { on: true, bytes: 5e9, rate: 1000, ...offer } }), state: held({ accounts: {} }), money: { ...word("HOST"), addressFor: async (id) => id, received: async (a) => coin[a] ?? 0, recent: at, height: at, sent: async () => 0 } });
  return { chain, coin, k, buy: async (id, room, n) => { const { deal } = await k.open(id, {}); coin[id] = n; const v = await k.open(id, { deal }); k.edit(id, (a) => { a.room = room; a.at = chain.height; }); return v; } };
}
const buyer = (ledger, { ask = async () => ({ held: true, good: true }), ...o } = {}) => Object.assign(new Network({ ledger: { day: 1440, address: "me", recent: async () => 0, as: (k) => who(`me${k}`), vouched, received: async () => 0, keepers: async () => [], pay: async () => {}, accepts: () => true, ...ledger }, recoveryKey: newKey(), state: held({ members: {}, dropped: {} }), bytes: 1, ...o }), { ask });
const member = ({ paid = 0, bytes = 1, seen = 0, held = null, ...deal } = {}) => ({ at: "x", paid, bytes, seen, held, deal: { id: "me", room: 1, rate: 1, answer: 1440, hold: 20160, proof: 10, address: "a", at: 0, billed: 0, on: true, ...deal } });
/** What the keepers of a list answer to one that is new there: a deal on the terms they list, but for what `but` says of each. */
const offers = (list, but = () => ({})) => async (id, path, q) => { const { rate, answer, hold, proof } = list.find((e) => e.id === id), d = { id: `me${id}`, room: 0, rate, answer, hold, proof, address: `a${id}`, at: 0, ...but(id) }; return { held: false, deal: { ...d, sig: word(id).vouch(dealText(id, d)) } }; };
test("one keeper's false address does not stop the others being paid: it is not hired", async () => {
  const list = ["g", "e", "f", "h"].map((id) => says({ id, at: `http://${id}` })), net = buyer({ keepers: async () => list }, { maxRate: 10, ask: offers(list, (id) => ({ address: { g: "good", e: "not an address", f: "me", h: "good" }[id] })) });
  await net.fill(); assert.equal(Object.keys(net.members).length, 1); assert.equal(Object.values(net.members)[0].deal.address, "good");
});
test("one that was only away can be hired again, as a newcomer and after as long as the owner says; one that lost something, or never began, cannot", async () => {
  const DAY = 1440, signed = { files: 1, root: "r", bytes: 1, terms: { height: 0 }, signed: "s" };
  for (const [why, held, down, again, hold = 14 * DAY, old = false] of [["away", signed, "silent", true], ["lost", signed, "lost", false], ["took the coin", null, "silent", false], ["promised one block", signed, "silent", true, 1], ["still has the old account", signed, "silent", false, 14 * DAY, true]]) {
    let height = 0; const list = [says({ id: "k", at: "http://k" })], net = buyer({ keepers: async () => list, recent: async () => height, press: async () => "waits" }, { ask: offers(list) }); await net.fill(); assert.ok(net.members.k, why);
    net.state.change((s) => { Object.assign(s.members.k, { held, paid: 1 }); Object.assign(s.members.k.deal, { on: true, hold }); }); const { ask } = net;
    net.ask = async () => { if (down === "silent") throw new Error("nobody there"); return { held: true, good: true, deal: net.members.k.deal }; }; net.spread.check = async () => [0, 0];
    for (let h = 0; h < 8 * 24 && net.members.k; h++) { height += 60; await net.round(); } assert.ok(!net.members.k && net.state.value.dropped.k, `${why}: it is let go`); const gone = height;
    net.ask = async (...x) => old && x[1] === "/open" ? { held: true, deal: { ...(await ask(...x)).deal }, credit: -1e9 } : ask(...x);
    while (height < gone + 14 * DAY - 60) { height += 60; await net.round(); assert.ok(!net.members.k, `${why}: back after ${height - gone} blocks`); }
    height += 60; await net.round(); assert.equal(!!net.members.k, again, why); assert.equal("k" in net.state.value.dropped, !again); if (again) assert.ok(net.credit("k") >= 0 && net.members.k.deal.hold >= 14 * DAY, `${why}: nothing is owed from before`);
  }
});
test("a keeper that is paid and then has no room is paid once; one that was not paid yet may be asked again", async () => {
  for (const [paid, most] of [[true, 1], [false, Infinity]]) for (const status of [507, 400]) {
    let height = 0, sent = 0, offered = 0; const list = [says({ id: "k", at: "http://k" })], good = offers(list, () => ({ address: `a${offered}` })), got = {};
    const net = buyer({ keepers: async () => list, recent: async () => height, received: async (a) => got[a] ?? 0, pay: async (all) => { if (!paid) throw Object.assign(new Error("no coin"), { kind: "coin", need: 1e9, has: 0 }); for (const { to, amount } of all) { got[to] = (got[to] ?? 0) + amount; sent++; } } }, { bytes: 1e9, ask: async (id, path, q) => { if (q?.deal) throw Object.assign(new Error("No room for that here."), { status }); offered++; return good(id, path, q); } });
    for (let h = 0; h < 48; h++) { height += 60; await net.round().catch((e) => { if (e.kind !== "coin") throw e; }); }
    assert.equal(sent, paid ? 1 : 0, `paid ${sent} times`); assert.ok(offered <= most, `asked ${offered} times`); assert.ok(paid || offered > 1); assert.equal("k" in net.state.value.dropped, paid);
  }
});
test("one that refuses two questions asked at once stops neither a backup nor the others being paid", async () => {
  for (const pair of [["show", "credited"], ["round", "credited"], ["round", "show"], ["credited", "show"]]) {
    const list = [says({ id: "k", at: "http://k" })], good = offers(list), net = buyer({ keepers: async () => list }, { ask: good }); await net.fill(); net.state.change((s) => { s.members.k.paid = 5; }); let asked = 0;
    net.ask = async () => { const n = ++asked; await new Promise((r) => setTimeout(r, 10 * n)); throw Object.assign(new Error("No room for that here."), { status: 507 }); };
    for (const r of await Promise.allSettled(pair.map((f) => net[f]()))) assert.ok(r.status === "fulfilled" || !(r.reason instanceof TypeError), `${pair}: ${r.reason?.stack}`);
    assert.ok(asked > 1, `${pair} asked ${asked}`); assert.ok(!net.members.k && net.state.value.dropped.k);
  }
});
test("a keeper that signs for something else than was asked, or not at all, is not hired", async () => {
  const list = [says({ id: "k", at: "http://k" })], hired = async (ask) => { const net = buyer({ keepers: async () => list }, { ask }); await net.fill(); return !!net.members.k; }, good = offers(list); assert.ok(await hired(good)); for (const wrong of [{ room: 1e15 }, { room: 1 }, { id: "other" }]) assert.ok(!await hired(offers(list, () => wrong)), JSON.stringify(wrong));
  assert.ok(!await hired(async (...x) => { const v = await good(...x); v.deal.sig = undefined; return v; })); assert.ok(!await hired(async (...x) => { const v = await good(...x); v.deal.sig.signature = "0"; return v; }));
  const net = buyer({ keepers: async () => list }, { ask: good }); await net.fill(); const { deal } = net.members.k; deal.on = true; net.ask = async () => ({ held: true, good: true, deal: { ...deal, room: 9e9 } }); net.bytes = 1e8; await net.fill(); assert.equal(net.members.k.deal.room, deal.room, "nor is more room billed without its name under it");
});
test("storing is not free by letting the credit end again and again", async () => {
  const { k, chain, coin, buy } = seller(), id = name(1); await buy(id, 2e9, 1); let gone; for (let h = 0; h < 40 * DAY; h += 240) { chain.height += 240; if (h % (9 * DAY) === 0) coin[id]++; await k.tick(); if (!k.accounts[id]) { gone = h; break; } } await k.stop(); assert.ok(gone <= 15 * DAY, `${gone}`);
});
test("strangers start no programs, hold no room and are not remembered, nor is one that pays a coin and then makes no contract", async () => {
  const { k, buy, chain } = seller(); for (let i = 0; i < 1100; i++) await k.open(name(i), {}); assert.equal(k.servers.size, 0); assert.equal(k.free(), 5e9); assert.deepEqual(k.accounts, {}); await buy(name(1099), 1e9, 1); assert.equal(k.servers.size, 1); assert.equal(k.free(), 4e9);
  await buy(name(1), 0, 1e6); await buy(name(2), 1e6, 1e6); assert.equal(k.servers.size, 3); chain.height += 14 * DAY; await k.tick(); assert.ok(k.accounts[name(1)]); chain.height += 1; await k.tick(); assert.ok(!k.accounts[name(1)] && k.accounts[name(2)]); await k.stop();
});
test("a list cut off by a power cut keeps the order that was signed for", async () => {
  for (const torn of ['["keys/bb', '["keys/bb"]']) { const f = tmp(), idx = join(tmp(), "i"), put = (c) => { mkdirSync(join(f, "keys"), { recursive: true }); writeFileSync(join(f, "keys", c.repeat(64)), randomBytes(3000)); };
    put("c"); await new Shelf(f, idx).list(); appendFileSync(idx, torn); put("b"); let s = new Shelf(f, idx); await s.list(); put("a"); const root = rootOf(await s.list()); s = new Shelf(f, idx); assert.equal(rootOf(await s.list()), root); assert.equal(s.files.length, 3); }
});
test("a keeper that is silent about what it lost is asked for the same again, and on the chain for one of those", async () => {
  let height = 1000, survived = 0, right = 0; const files = Array.from({ length: 1000 }, (_, i) => [`data/${i}`, "0".repeat(64), 1]), top = rootOf(files), LOST = 30;
  for (let run = 0; run < 40; run++) {
    const net = buyer({ recent: async () => height, terms: async () => ({ height }) }), asked = new Set(); net.members.K = member({ seen: height }); net.urls.set("K", "http://k");
    net.spread = { shelf: async () => ({ files, root: top, bytes: 1 }), sign: async () => ({}), check: async (k, h, look) => { asked.add(JSON.stringify(look)); if (look.some(([f]) => f < LOST)) throw new Error("answered 503"); return null; } };
    for (let r = 0; r < 14 * 24 && net.members.K; r++) { await net.round(); height += 60; } survived += !!net.members.K; const d = net.state.value.disputes?.K; if (d) right += [...asked].at(-1).includes(`[${d.file},${d.block}]`);
  }
  assert.equal(survived, 0); assert.equal(right, 40);
});
test("a file still being written is not signed for until it is all there", async () => {
  const f = tmp(), s = new Shelf(f, join(tmp(), "i")); s.coming.add("config"); writeFileSync(join(f, "config"), randomBytes(50)); assert.equal((await s.list()).length, 0); appendFileSync(join(f, "config"), randomBytes(50)); s.coming.delete("config"); await s.list(); const { answers } = await import("../src/shelf.mjs"); assert.ok(answers(rootOf(s.files), 1, 0, 0, await s.prove(1, 0, 0)));
});
test("a payment whose reply was lost is not made again, nor by a new box", async () => {
  let got = 0; const chain = { received: async () => got, pay: async (x) => { got += x[0].amount; throw new Error("fetch failed"); } }, net = buyer(chain); net.members.K = member({ rate: 10, room: 1e9 }); for (let i = 0; i < 5; i++) await net.pay().catch(() => {}); assert.equal(got, 144);
  const box = buyer({ ...chain, keepers: async () => [says({ id: "K", at: "http://k", rate: 10 })] }, { maxRate: 100, ask: async () => ({ held: true, good: true, deal: { address: "a", rate: 10, room: 1e15 }, credit: 100 }) }); await box.recover(); await box.pay().catch(() => {}); assert.equal(got, 144); assert.ok(box.room() < 1e6, "nor is its word taken for its room");
});
test("small questions about a large file do not take all the memory", async () => {
  const { k, buy } = seller(), me = who(name(7)); await buy(me.id, 5e9, 9); const d = join(k.dir, me.id, "data", "aa"); mkdirSync(d, { recursive: true }); writeFileSync(join(d, "a".repeat(64)), Buffer.alloc(50e6, 1)); await k.servers.get(me.id).shelf.list();
  const srv = k.listener().listen(0, "127.0.0.1"), path = `/${me.id}/prove`, body = JSON.stringify({ files: 1, asked: [[0, 1]] }); await once(srv, "listening"); const r = await Promise.all(Array.from({ length: 12 }, () => fetch(`http://127.0.0.1:${srv.address().port}${path}`, { method: "POST", headers: { authorization: signed(me, "HOST", { method: "POST", path, body, height: 1000 }) }, body }).then((x) => x.status)));
  srv.closeAllConnections(); srv.close(); await k.stop(); assert.equal(r.filter((x) => x === 200).length, 1); assert.equal(r.filter((x) => x === 429).length, 11);
});
test("the fee for an answer grows as its time runs out, to no more than the keeper has, and not once it is late", async () => {
  const fee = async (by, has) => { const l = ledger({}, 1000), sent = []; Object.assign(l, { fee: 1n, node: "", tx: { recordsBody: (x) => x, submit: async (a, b, x) => { sent.push(x.fee); } } }); l.reader.account = async () => ({ balance: BigInt(has), nonce: 0n }); delete l.answer; await l.answer([{ key: "k", value: "v", by, proof: "p" }]); return Number(sent[0]); };
  assert.deepEqual([await fee(2400, 500), await fee(1600, 500), await fee(1100, 500), await fee(1100, 40), await fee(1010, 900), await fee(900, 500)], [1, 8, 64, 40, 512, 1]);
});

/** A ledger whose blocks were made when `when(height)` says. */
const timed = (asks, height, when) => { const l = ledger(asks, height); l.blockMs = 60_000; l.asked = 0; l.reader.api = async (path) => { l.asked++; return { timestamp: String(when(Number(path.split("/")[3]))) }; }; return l; };
const ENTRY = { "storage/HOST": JSON.stringify({ at: "http://x", rate: 1, free: 1 }) }, MIN = 60_000;
test("a day of blocks that went by in a minute is held against no keeper, until it has had its day by the clock", async () => {
  // Two days with no miner after block 100000, then 2,880 blocks in a minute, then one a minute.
  const S = 100000, B = 2880, when = (h) => h <= S ? h * MIN : (S + B) * MIN + (h <= S + B ? (h - S) * 20 : MIN + (h - S - B) * MIN), says = async (asks, height) => { const e = (await timed({ ...ENTRY, ...asks }, height, when).keepers())[0]; return [e.broken, e.late]; };
  // Asked just before the silence, and in the first block after it.
  for (const from of [S - 1, S + 1]) { const by = from + 1450, k = `ask/HOST/A/r/${by}`;
    assert.deepEqual(await says({ [k]: "asked 1 0 0" }, S + B), [0, 0], "not yet"); assert.deepEqual(await says({ [k]: `late ${by + 30} x` }, S + B), [0, 0], "nor late, as it was answered at once");
    assert.deepEqual(await says({ [k]: "asked 1 0 0" }, S + B + 1440), [1, 0], "silent for a real day since"); assert.deepEqual(await says({ [k]: `late ${S + B + 1430} x` }, S + B + 1440), [0, 1]); }
  // When blocks come as they should, a day is a day.
  assert.deepEqual(await says({ "ask/HOST/A/r/50000": "asked 1 0 0" }, 50001), [1, 0]); assert.deepEqual(await says({ "ask/HOST/A/r/50000": "late 50012 x" }, 50100), [0, 1]);
});
test("a node that no longer has the old blocks does not make a keeper that never answered look good", async () => {
  const l = timed({ ...ENTRY, "ask/HOST/A/r/50000": "asked 1 0 0" }, 90000, () => 0); l.reader.api = async () => { throw Object.assign(new Error("HTTP 404"), { status: 404 }); }; assert.equal((await l.keepers())[0].broken, 1);
  l.reader.api = async () => { throw new Error("fetch failed"); }; await assert.rejects(l.keepers(), /fetch failed/);
});
test("nobody is asked while blocks run too fast", async () => {
  const { rootValue } = await import("../src/shelf.mjs"), sent = [], l = timed({}, 5000, (h) => h * 100), d = { terms: { owner: "side", nonce: 0, old: null }, signed: { value: rootValue("r", 5, 20000, 1440, 10n) }, file: 1, block: 1 };
  Object.assign(l, { fee: 1n, key: randomBytes(32), sdk: { accountFromPrivateKey: () => ({ address: "side" }) }, tx: { recordsBody: (x) => x, submit: async (a, b, x) => { sent.push(x); } } });
  assert.equal(await l.press("HOST", d), "wait"); assert.equal(sent.length, 0); const m = timed({}, 5000, (h) => h * MIN); Object.assign(m, { fee: 1n, key: l.key, sdk: l.sdk, tx: l.tx }); assert.equal(await m.press("HOST", d), "coin");
});
test("entries and demands of names with nothing burned cost next to nothing to pass by", async () => {
  const asks = { ...ENTRY }; for (let i = 0; i < 500; i++) { asks[`storage/fake${i}`] = asks["storage/HOST"]; asks[`ask/fake${i}/A/r/100`] = "asked 1 0 0"; }
  // Many demands of one that did burn are read by the same few blocks.
  for (let i = 0; i < 500; i++) asks[`ask/HOST/A${i}/r/${50000 + i}`] = `late ${51000 + i} x`;
  const l = timed(asks, 60000, (h) => h * MIN), listed = [], view = l.records.view; let looked = 0; l.burnAddress = (_, id) => id; l.reader.account = async (_, a) => { looked++; return { balance: a === "HOST" ? 5n : 0n, nonce: 0n }; }; l.records.view = (...x) => { const v = view(...x); return { ...v, list: (p) => { listed.push(p); return v.list(p); } }; };
  const all = await l.keepers(); assert.equal(all.length, 501); assert.deepEqual(listed, ["storage/", "ask/HOST/"]); assert.equal(looked, 501); assert.ok(l.asked < 60, `${l.asked}`); await l.keepers(); assert.equal(looked, 502); await l.keepers(["fake7"]); assert.equal(looked, 504);
});
test("what a node still holds from before does not stop an answer, and sent again it is the same one", async () => {
  let height = 1010, pool = { fee: 64n, text: "an old one" }; const l = ledger({}), tried = []; l.reader.tip = async () => ({ state: {}, height }); l.reader.account = async () => ({ balance: 500n, nonce: 0n }); delete l.answer;
  Object.assign(l, { fee: 1n, node: "", tx: { recordsBody: (x) => x, submit: async (a, b, x) => { const text = JSON.stringify(x.actions); tried.push(x.fee); if (text === pool.text && x.fee === pool.fee) return; if (x.fee <= pool.fee) throw new Error("400: feeTooLow"); pool = { fee: x.fee, text }; } } });
  const q = [{ key: "k", value: "v", by: 990, proof: "p" }]; await l.answer(q); assert.equal(pool.fee, 128n); for (let i = 0; i < 15; i++) { height++; await l.answer(q); } assert.equal(pool.fee, 128n, "no more is offered each minute");
  tried.length = 0; pool = { fee: 900n, text: "" }; await assert.rejects(l.answer(q), /feeTooLow/); assert.equal(tried.at(-1), 500n, "never more than it has");
  pool = { fee: 0n, text: "" }; await l.answer(Array.from({ length: 5 }, (_, i) => ({ key: `k${i}`, value: "v", by: 1600, proof: "p" }))); assert.equal(pool.fee, 40n, "five answers offer five times as much");
});
test("a keeper is paid and fetches its coin about once a week, and is never out of credit between", async () => {
  let height = 0, coin = 0, times = 0; const net = buyer({ received: async () => coin, pay: async (x) => { times++; coin += x[0].amount; }, recent: async () => height, terms: async () => ({ height }) }); net.members.K = member({ rate: 10, room: 5e9 }); net.urls.set("K", "http://k"); net.spread = { shelf: async () => ({ files: [], bytes: 5e9 }) };
  for (let h = 0; h < 10 * 7 * 24; h++) { await net.round(); assert.ok(net.credit("K") > 0); height += 60; } assert.ok(times >= 9 && times <= 11, `${times} payments in ten weeks`); assert.ok(Math.abs(coin - 5040) <= 800, `${coin}`);
  let n = 0; const a = { store: 1 / 3, serve: 0, billed: 0, at: 0, since: 0, received: 1e6 }, accounts = { a }, k = { height: 0, offer: { collect: 10, every: 7 * DAY }, accounts, state: { value: { accounts }, change(f) { f(this.value); } }, log() {}, money: { sent: async () => n, collect: async () => { n++; } } };
  for (let h = 0; h < 10 * 7 * 24; h++) { k.height += 60; await collect(k, "me"); } assert.ok(n >= 9 && n <= 10, `${n} fetched`);
});
test("an owner chooses how long ahead to pay, still once a week, and with too little coin nobody goes unpaid", async () => {
  let height = 0, coin = 0, purse = 1e6, times = 0; const chain = { received: async () => coin, pay: async (x) => { if (x[0].amount > purse) throw Object.assign(new Error("short"), { kind: "coin", need: x[0].amount, has: purse }); times++; coin += x[0].amount; purse -= x[0].amount; }, recent: async () => height, terms: async () => ({ height }) };
  const net = buyer(chain, { ahead: 365 * DAY }); net.members.K = member({ rate: 10, room: 1e9 }); net.urls.set("K", "http://k"); net.spread = { shelf: async () => ({ files: [], bytes: 1e9 }) }; const left = () => net.left().blocks / DAY;
  await net.round(); assert.ok(left() >= 365 && left() < 366); for (let h = 0; h < 70 * 24; h++) { height += 60; await net.round(); assert.ok(left() >= 357.9, `${left()}`); } assert.ok(times >= 10 && times <= 12, `${times}`);
  coin = 0; const { K } = net.members; K.paid = K.deal.billed = 0; K.deal.at = height; purse = 200; await net.pay(); assert.equal(coin, 144); assert.deepEqual(await net.pay(), []); purse = 10; K.deal.billed = 144; await assert.rejects(net.pay(), /It takes 134 coin and there is 0\./); assert.equal(purse, 0, "what there is goes to it");
});
test("a keeper chooses its days to answer, an owner how many it takes, and neither changes for those already there", async () => {
  const says = async (answer, blocks, took) => { const by = 50000, l = timed({ "storage/HOST": JSON.stringify({ at: "http://x", rate: 1, free: 1, answer }), "root/HOST/A": `r 1 300000 ${answer} 10`, [`ask/HOST/A/r/${by}`]: took ? `late ${by + took} x` : "asked 1 0 0" }, by + blocks, (h) => (h < by - 1440 ? h : h * 20) * MIN / 20); return (await l.keepers())[0]; };
  assert.equal((await says(4320, 5)).broken, 0, "two of three days went by too fast"); assert.equal((await says(1440, 5)).broken, 1); assert.equal((await says(4320, 1440 * 2)).broken, 1);
  for (const bad of [0, -1, 1.5, "3", 1e13]) assert.equal(await says(bad, 5), undefined);
  const list = [1, 4320, 1e6, 2000].map((answer, i) => listed(`k${i}`, answer, 5)), net = buyer({ keepers: async () => list }, { ask: offers(list, (id) => (id === "k3" ? { answer: 5000 } : {})) });
  await net.fill(); assert.deepEqual(Object.keys(net.members).sort(), ["k0", "k1"], "not one slower than three days, nor one that says one thing and asks another"); net.slowest = 1e6; await net.fill(); assert.equal(net.members.k2.deal.answer, 1e6);
  const { k, buy } = seller({}, { answer: 2 }), open = async (id) => (await k.accounts[id] ? k.open(id, {}) : buy(id, 1e6, 1)).then((v) => v.deal.answer); assert.equal(await open("a"), 2); k.settings.value.offer.answer = 7; assert.equal(await open("a"), 2); assert.equal(await open("b"), 7); await k.stop();
});
test("any number of blocks to answer in works: a root outlasts it, and both sides sign it", async () => {
  for (const answer of [1, 60, 1440, 50 * 1440]) {
    const l = ledger({}, 1000), t = { height: 1000, owner: "A", nonce: 0, old: null }, w = { root: "r", files: 5, hold: 14 * 1440, answer }; delete l.signRoot;
    Object.assign(l, { fee: 1n, tx: { recordsBody: (x) => x }, sdk: { signTransactionBody: () => ({ publicKey: "", signature: "" }), addressFromMultikey: () => "HOST", verifyPreimage: () => true, transactionSigningPreimage: () => "", encodeTransactionBody: () => ({}) } });
    const s = await l.signRoot({ ...t, ...w }), [, , until, time] = s.value.split(" ").map(Number); assert.equal(time, answer); assert.equal(until, 1000 + 14 * 1440 + answer); assert.ok(l.accepts("HOST", t, s, w)); assert.ok(!l.accepts("HOST", t, s, { ...w, answer: answer + 1 }));
    // Silent for all of it, at a block a minute: broken. A late answer: late.
    const by = 200000, says = async (v, h) => (await timed({ "storage/HOST": JSON.stringify({ at: "http://x", rate: 1, free: 1, answer: 1440 }), "root/HOST/A": `r 1 900000 ${answer} 10`, [`ask/HOST/A/r/${by}`]: v }, h, (x) => x * MIN).keepers())[0]; assert.equal((await says("asked 1 0 0", by + 5)).broken, 1, `${answer}`); assert.equal((await says(`late ${by + 12} x`, by + 20)).late, 1, `${answer}`);
  }
});
test("a keeper that failed cannot excuse itself by listing more time afterwards", async () => {
  const by = 50000, says = async (more) => (await timed({ "storage/HOST": JSON.stringify({ at: "http://x", rate: 1, free: 1, answer: 1e12 }), ...more }, by + 100, (h) => h * MIN).keepers())[0], root = { "root/HOST/A": "r 1 60000 1440 10" };
  assert.equal((await says({ ...root, [`ask/HOST/A/r/${by}`]: "asked 1 0 0" })).broken, 1); assert.equal((await says({ ...root, [`ask/HOST/A/r/${by}`]: `late ${by + 20} x` })).late, 1); assert.equal((await says({ [`ask/HOST/A/r/${by}`]: "asked 1 0 0" })).broken, 1, "nor when its owner took the root away");
});
const says = (e) => ({ rate: 5, answer: 1440, hold: 20160, proof: 10, free: 5e9, burned: 1, broken: 0, late: 0, ...e });
test("an owner's wants decide whom it hires, and nobody that promises less than it lists", async () => {
  const hires = async (e, wants = {}, said = {}) => { const list = [says({ id: "k", at: "http://k", ...e })], net = buyer({ keepers: async () => list }, { ...wants, ask: offers(list, () => said) }); await net.fill(); return !!net.members.k; };
  assert.ok(await hires({})); assert.ok(!await hires({ hold: 20159 })); assert.ok(!await hires({ late: 3 })); assert.ok(await hires({ late: 3 }, { lateDays: 3 })); assert.ok(!await hires({ late: 1 }, { lateDays: 0 }));
  assert.ok(await hires({ hold: 5760 }, { kept: 1 })); assert.ok(!await hires({ hold: 5759 }, { kept: 1 }), "it could be away for longer than it can be asked"); assert.ok(!await hires({}, { away: 14 * DAY })); assert.ok(await hires({}, { away: 13 * DAY }));
  for (const less of [{ hold: 6000 }, { answer: 1441 }, { proof: 11 }, { rate: 5.1 }]) assert.ok(!await hires({}, {}, less), JSON.stringify(less));
});
test("one that is away is let go after the blocks its owner chose, while it can still be asked", async () => {
  const gone = async (away, hold) => { let height = 0; const net = buyer({ recent: async () => height }, { away, ask: async () => { throw new Error("cannot be reached"); } }); net.members.K = member({ hold }); while (net.members.K && height < 99 * DAY) { height += 360; await net.round(); } return height / DAY; };
  assert.equal(await gone(3 * DAY, 20160), 3.25); assert.equal(await gone(10 * DAY, 20160), 10.25); assert.equal(await gone(10 * DAY, 5 * DAY), 4.25); assert.equal(await gone(DAY, 1), 0.25);
});
test("a keeper keeps what is there for as long as it promised each, whatever it promises later", async () => {
  const { k, chain, buy } = seller(), lasts = {}; for (const d of [1, 5, 60]) { k.settings.value.offer.hold = d * DAY; assert.equal((await buy(`u${d}`, 1e9, 1)).deal.hold, d * DAY); } k.settings.value.offer.hold = 1; chain.height += 1; await k.tick();
  for (let d = 0; d < 70; d++) { for (const x of [1, 5, 60]) if (k.accounts[`u${x}`]) lasts[x] = d; chain.height += DAY; await k.tick(); } await k.stop(); assert.deepEqual(lasts, { 1: 1, 5: 5, 60: 60 });
});
test("an owner may pay as little as a day ahead, and its keeper never runs dry", async () => {
  let height = 0, coin = 0; const net = buyer({ received: async () => coin, pay: async (x) => { coin += x[0].amount; }, recent: async () => height, terms: async () => ({ height }) }, { ahead: DAY }); net.members.K = member({ rate: 100, room: 1e9 }); net.urls.set("K", "http://k"); net.spread = { shelf: async () => ({ files: [], bytes: 1e9 }) };
  for (let h = 0; h < 500; h++) { await net.round(); assert.ok(net.credit("K") > 0 && net.credit("K") <= 145); height += 60; }
});
/** An owner with keepers that promised so many blocks each. `down`: those that do not answer. */
function watched(promises, wants = {}, chain = {}) {
  const files = [["keys/a", "0".repeat(64), 1]], top = rootOf(files), at = { height: 1e6 }, down = new Set(), looks = {}, list = chain.list ?? []; if (chain.list) chain = { keepers: async () => list };
  const net = buyer({ recent: async () => at.height, terms: async () => ({ height: at.height, owner: "O", nonce: 0, old: null }), press: async () => "ask", ...chain }, { away: 5 * DAY, ...wants, ask: async (id, path, q) => { if (down.has(id)) throw new Error("cannot be reached"); return list.length && path === "/open" && !q.deal ? offers(list)(id, path, q) : { held: true, good: true }; } });
  for (const [id, answer] of Object.entries(promises)) { net.members[id] = member({ seen: at.height, at: at.height, answer, hold: 40320, address: `a${id}` }); net.urls.set(id, `http://${id}`); looks[id] = 0; } const there = (k) => { looks[k.id]++; if (down.has(k.id)) throw new Error("cannot be reached"); };
  net.spread = { wanted: 25, stretch: 2.5, given: new Set(), check: async (k) => { there(k); return null; }, shelf: async (k) => { there(k); return { files, root: top, bytes: 1 }; }, sign: async () => ({ value: "" }) }; return { net, down, looks, hours: async (n) => { for (let i = 0; i < n; i++) { at.height += 60; await net.round(); } } };
}
test("one that is silent for longer than it promised is asked on the chain then, not when its owner has had enough of it", async () => {
  const { net, down, hours } = watched({ quick: 60, slow: 1440, there: 60 }), asked = () => Object.keys(net.state.value.disputes ?? {}); await hours(30); down.add("quick").add("slow"); let quick, slow; for (let h = 1; h < 72; h++) { await hours(1); if (asked().includes("quick")) quick ??= h; if (asked().includes("slow")) slow ??= h; }
  assert.ok(quick <= 3, `an hour's promise: asked after ${quick}`); assert.ok(slow >= 24 && slow <= 50, `a day's promise: asked after ${slow}`); assert.ok(net.members.quick && net.members.slow, "both have some days yet"); assert.equal(Object.keys(net.state.value.disputes).length, 2, "once each");
  down.clear(); net.state.change((s) => { s.disputes = {}; }); await hours(30); assert.equal(net.members.quick.silent, undefined); down.add("quick"); await hours(4); assert.deepEqual(asked(), ["quick"], "and again the next time");
});
test("when nobody can be reached the fault is at home, and nobody is asked on the chain for it", async () => {
  const { net, down, hours } = watched({ a: 60, b: 60, c: 60 }); await hours(3); for (const k of "abc") down.add(k); await hours(12); assert.deepEqual(net.state.value.disputes ?? {}, {}); down.delete("a"); await hours(2); assert.deepEqual(Object.keys(net.state.value.disputes).sort(), ["b", "c"]);
});
test("a keeper is looked at no more often than it promised to be there, or its disks could not sleep; but soon after it was given something", async () => {
  const { net, looks, hours } = watched({ quick: 60, slow: 1440 }); await hours(3); const was = { ...looks }; await hours(240); assert.ok((looks.slow - was.slow) / 2 <= 11 && (looks.slow - was.slow) / 2 >= 9, `${looks.slow}`); assert.ok(looks.quick - was.quick >= 400); const n = looks.slow; net.spread.given.add("slow"); await hours(1); assert.ok(looks.slow > n);
});
const listed = (id, answer, rate, o = {}) => says({ id, at: `http://${id}`, answer, rate, ...o }), hire = async (list, wants) => { const net = buyer({ keepers: async () => list }, { bytes: 1e8, ...wants, ask: offers(list) }); await net.fill(); return net; };
test("an owner has as many quick keepers as it wants, and the rest for less; a slow one is not paid as a quick one", async () => {
  const list = [...Array.from({ length: 30 }, (_, i) => listed(`q${i}`, 60, 10)), ...Array.from({ length: 30 }, (_, i) => listed(`s${i}`, 1440, 2)), listed("dear", 1440, 9, { burned: 1000 / 60 }), listed("late", 5000, 1)], of = (net, c) => Object.keys(net.members).filter((k) => k.startsWith(c)).length;
  const net = await hire(list, { wanted: 25, fast: 10 }); assert.equal(of(net, "q"), 10); assert.equal(of(net, "s"), 15); assert.ok(!net.members.dear && !net.members.late); const cost = Object.values(net.members).reduce((n, m) => n + m.deal.rate, 0); assert.equal(cost, 130, "for 250 if all were quick");
  assert.equal(of(await hire(list, { wanted: 25, fast: 25 }), "q"), 25); const few = await hire(list.filter((e) => !/^q[2-9]|^q\d\d/.test(e.id)), { wanted: 25, fast: 10 }); assert.equal(few.short(), 8); assert.equal(Object.keys(few.members).length, 25, "a backup does not wait for them");
  few.ledger.keepers = async () => list; few.ask = offers(list); await few.fill(); assert.equal(few.short(), 0, "they are hired when they come");
});
test("each file's first parts go to quick keepers, and a restore asks those", async () => {
  const net = buyer({}, { fast: 10 }), kept = new Map(), asked = []; for (let i = 0; i < 40; i++) { net.members[`k${i}`] = member({ answer: i < 12 ? 60 : 1440 }); net.urls.set(`k${i}`, `http://127.0.0.1:1/${i}`); } const { spread } = net, quick = (id) => Number(id.slice(1)) < 12;
  for (let f = 0; f < 50; f++) { const o = spread.order(`data/${f}`).map((k) => k.id); assert.equal(o.length, 40); assert.equal(new Set(o).size, 40); assert.ok(o.slice(0, 10).every(quick)); for (const id of o.slice(0, 25)) kept.set(id, (kept.get(id) ?? 0) + 1); } assert.equal(kept.size, 40, "all of them get some"); net.fast = 0; assert.ok(!spread.order("data/1").slice(0, 10).every((k) => quick(k.id)));
});
test("one that broke its word more often than its owner takes makes room for another, if there is one", async () => {
  const run = async (more) => { const { net, hours } = watched({ often: 60, good: 60 }, {}, { list: [listed("often", 60, 1, { late: 3 }), listed("good", 60, 1), ...more] }); await hours(1); return net; };
  let net = await run([listed("other", 60, 1)]); assert.equal(net.members.often, undefined); assert.ok(net.members.good && net.members.other); assert.deepEqual(net.state.value.disputes ?? {}, {}, "it did answer, late: there is nothing to ask"); net = await run([]); assert.ok(net.members.often, "a late one is better than none");
});
test("how far back a late answer counts, and what it takes to have had its time, is for each owner to say", async () => {
  const at = 500_000, late = { ...ENTRY, "root/HOST/A": "r 1 900000 1440 10", [`ask/HOST/A/r/${at}`]: `late ${at + 5} x` }, seen = async (days, o) => (await timed(late, at + days * 1440, (h) => h * MIN).keepers([], o))[0].late;
  assert.deepEqual([await seen(50), await seen(100), await seen(100, { remember: 365 * DAY }), await seen(50, { remember: 30 * DAY }), await seen(1, { remember: 0 })], [1, 0, 1, 0, 0]);
  // Blocks at half their pace: it had 100 percent of half its time.
  const half = async (given) => (await timed(late, at + 1440, (h) => h * MIN / 2).keepers([], { given }))[0].late; assert.deepEqual([await half(75), await half(40)], [0, 1]);
  let asked; await buyer({ keepers: async (anew, o) => { asked = o; return []; } }, { remember: 7, given: 50 }).fill(); assert.deepEqual([asked.remember, asked.given], [7, 50]);
});
test("what a keeper lists and takes is its own to set, and those that came before keep their terms", async () => {
  const { k, buy } = seller({}, { proof: 33, roots: 1 }); assert.equal((await buy("a", 1e9, 5)).deal.proof, 33); k.settings.value.offer.proof = 90; assert.equal(k.view("a").deal.proof, 33); assert.equal((await buy("b", 1e9, 5)).deal.proof, 90); await k.stop();
});
test("one that will not sign for more is paid for no more and what it lists is not counted on; it is let go while it can still be asked", async () => { for (const kind of ["refused", "unpaid"]) {
  const { net, hours } = watched({ k: 60, other: 60 }), DAYS = 24; await hours(24); const m = () => net.members.k, was = net.rate("k"), files = [["keys/a", "0".repeat(64), 1], ["data/b", "1".repeat(64), 5000]], { shelf, sign } = net.spread; assert.ok(m().held);
  net.spread.shelf = async (k) => (k.id === "k" ? { files, root: rootOf(files), bytes: bytesOf(files) } : shelf(k)); net.spread.sign = async (k, q) => { if (k.id === "k") throw Object.assign(new Error("no"), { kind }); return sign(k, q); }; net.members.k.paid = 1e6; // whatever it says, it was paid
  await hours(12); assert.deepEqual(net.unsigned(), [], "it has a day for it"); await hours(18); assert.deepEqual(net.unsigned(), ["k"]); await hours(18 * DAYS); assert.ok(m(), "the old contract still holds"); assert.equal(net.rate("k"), was);
  const signedAt = m().held.terms.height; let at; for (let h = 0; h < 15 * DAYS && m(); h++) { await hours(1); at = net.height; } assert.ok(!m()); assert.ok(at < signedAt + 40320, "what it signed is still good"); assert.ok(net.state.value.disputes.k); assert.ok(net.members.other);
} });
