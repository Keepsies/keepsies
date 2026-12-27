// What a hostile reviewer found, and must not work again.
import test from "node:test"; import assert from "node:assert/strict"; import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs"; import { join } from "node:path"; import { tmpdir } from "node:os"; import { randomBytes, createHash } from "node:crypto";
import { Keeper } from "../src/keeper.mjs"; import { Shelf, rootOf } from "../src/shelf.mjs"; import { Ledger } from "../src/ledger.mjs"; import { Network } from "../src/network.mjs"; import { Spread } from "../src/spread.mjs"; import { newKey } from "../src/backup.mjs";
const held = (value) => ({ value, change(f) { f(this.value); } });
const ledger = (asks, height = 10) => { const l = Object.assign(new Ledger(), { market: "m", names: "n", address: "HOST", day: 1440, sdk: {}, burnAddress: () => "x", reader: { tip: async () => ({ state: {}, height }), account: async () => ({ balance: 5n, nonce: 0n }) }, records: { volumeLoader: () => 0, view: () => ({ get: async (k) => asks[k], async *list(p) { for (const e of Object.entries(asks)) if (e[0].startsWith(p)) yield e; } }) } }); l.sent = []; l.answer = async (r) => { l.sent.push(...r); }; l.signRoot = async (x) => ({ value: `${x.root} ${x.files} 5000 1440 10` }); return l; };
async function keeper(asks, ids) {
  const dir = mkdtempSync(join(tmpdir(), "k-")), money = ledger(asks), k = new Keeper({ dir, settings: held({ offer: { on: true, bytes: 5e9, price: 1 } }), state: held({ accounts: {} }), money });
  for (const id of ids) { const f = join(dir, id); mkdirSync(join(f, "keys"), { recursive: true }); writeFileSync(join(f, "keys", "a".repeat(64)), randomBytes(32 + 2500)); k.accounts[id] = { hash: "x", bytes: 1e6, dry: null, received: 5, spent: 0, used: 0 }; k.servers.set(id, { shelf: new Shelf(f, join(dir, `${id}.shelf`)) }); }
  return { k, money, root: async (id) => rootOf(await k.servers.get(id).shelf.list()) };
}
const P = "p" + "0".repeat(32), Q = "p" + "1".repeat(32);
test("the highest block number the chain takes is answered with the right block, and one bad demand does not stop the others", async () => {
  const asks = {}, { k, money, root } = await keeper(asks, [P]), r = await root(P), B = 2n ** 32n - 1n; await k.sign(P, { files: 1, owner: "A", nonce: 0, old: null });
  asks[`ask/HOST/A/${r}/5000`] = `asked 1 0 ${B}`; asks[`ask/HOST/Z/${"0".repeat(64)}/5000`] = `asked 1 0 0`; assert.equal(await k.watch(), 1); const body = (await import("node:fs")).readFileSync(join(k.dir, P, "keys", "a".repeat(64))).subarray(32), want = Number(B % 3n);
  assert.equal(money.sent[0].proof.split(" ")[3], body.subarray(want * 1024, (want + 1) * 1024).toString("hex"));
});
test("a keeper answers a demand by an owner address it signed for earlier", async () => {
  const asks = {}, { k, root } = await keeper(asks, [P]), r = await root(P); await k.sign(P, { files: 1, owner: "A", nonce: 0, old: null }); await k.sign(P, { files: 1, owner: "B", nonce: 0, old: null });
  asks[`ask/HOST/A/${r}/5000`] = `asked 1 0 0`; assert.equal(await k.watch(), 1);
});
test("no other account can name an owner's address and take its demands", async () => {
  const asks = {}, { k, root, money } = await keeper(asks, [P, Q]), r = await root(Q); await k.sign(Q, { files: 1, owner: "V", nonce: 0, old: null }); await assert.rejects(k.sign(P, { files: 1, owner: "V", nonce: 0, old: null }));
  asks[`ask/HOST/V/${r}/5000`] = `asked 1 0 0`; await k.watch(); const { answers } = await import("../src/shelf.mjs"); assert.ok(money.sent[0] && answers(r, 1, 0, 0, money.sent[0].proof));
});
test("a demand left open is held against a keeper for as long as it is, and a late answer by when it came", async () => {
  const h = 200000, of = async (v, by) => { const { broken, late } = (await ledger({ "storage/HOST": JSON.stringify({ at: "http://x", price: 1, free: 1 }), [`ask/HOST/A/r/${by}`]: v }, h).keepers())[0]; return [broken, late]; };
  assert.deepEqual(await of("asked 1 0 0", h - 500 * 1440), [1, 0]); assert.deepEqual(await of(`late ${h - 5 * 1440} x`, h - 6 * 1440), [0, 1]); assert.deepEqual(await of(`late ${h - 91 * 1440} x`, h - 92 * 1440), [0, 0]); assert.deepEqual(await of("asked 1 0 0", h + 5), [0, 0]);
});
test("a new box does not take any price a keeper names", async () => {
  const paid = [], net = new Network({ ledger: { keepers: async () => [{ id: "E", at: "http://e", price: 1, free: 1, burned: 1 }], pay: async (x) => paid.push(...x) }, recoveryKey: newKey(), state: held({ members: {}, dropped: {} }), bytes: 1e6, maxPrice: 100 });
  const old = fetch; globalThis.fetch = async () => new Response(JSON.stringify({ price: 1e12, address: "thief", bytes: 1e9 })); try { await net.recover(); await net.pay(1e6); } finally { globalThis.fetch = old; }
  assert.ok((paid[0]?.amount ?? 0) <= 100, `pays ${paid[0]?.amount}`);
});
test("a keeper that keeps 40 bytes of each part and leaves them off its shelf is found out", async () => {
  const stores = Object.fromEntries("abcde".split("").map((x) => [x, new Map()])), old = fetch;
  globalThis.fetch = async (url, o = {}) => { const u = new URL(url), s = stores[u.hostname], p = u.pathname.slice(1); if (o.method === "POST") { s.set(p, Buffer.from(o.body)); return new Response(""); }
    if (p === "shelf") return new Response("[]"); if (p.endsWith("/")) return new Response(JSON.stringify([...s.keys()].filter((x) => x.startsWith(p)).map((x) => ({ name: x.split("/")[1] })))); return s.has(p) ? new Response(s.get(p)) : new Response("", { status: 404 }); };
  try {
    const sp = new Spread({ seal: Buffer.alloc(32, 7), keepers: () => Object.keys(stores).map((id) => ({ id, url: `http://${id}` })) }), body = randomBytes(50000), name = createHash("sha256").update(body).digest("hex"); await sp.put("data", name, body); await sp.put("config", null, body);
    for (const x of "abcd") for (const [p, b] of stores[x]) stores[x].set(p, b.subarray(0, 40));
    const shelves = await Promise.all(sp.keepers().map((k) => sp.shelf(k))), r = await sp.repair(); let ok = true; try { sp.recent.clear(); await sp.get("data", name); } catch { ok = false; }
    assert.ok(ok || r.made || r.short || shelves.some((x) => x.failed), `lost, unseen: ${JSON.stringify(r)}`);
  } finally { globalThis.fetch = old; }
});
test("a file too large to read does not stop a keeper from answering for the rest", async () => {
  const { truncateSync } = await import("node:fs"), asks = {}, { k, root } = await keeper(asks, [P]), r = await root(P); await k.sign(P, { files: 1, owner: "A", nonce: 0, old: null });
  const big = join(k.dir, P, "keys", "b".repeat(64)); writeFileSync(big, "x"); truncateSync(big, 3e9); asks[`ask/HOST/A/${r}/5000`] = "asked 1 0 0"; assert.equal(await k.watch(), 1);
});
test("a root signed in words the chain would not read is not taken", async () => {
  const l = ledger({}), t = { height: 0, owner: "A", nonce: 0, old: null }, w = { root: "r", files: 5, hold: 14 }; Object.assign(l, { tx: { recordsBody: (x) => x }, sdk: { signTransactionBody: () => ({}), addressFromMultikey: () => "HOST", verifyPreimage: () => true, transactionSigningPreimage: () => "", encodeTransactionBody: () => ({}) } });
  const takes = (value) => l.accepts("HOST", t, { value, publicKey: "", signature: "" }, w), good = "r 5 20160 1440 10"; assert.ok(takes(good)); for (const bad of [`${good} `, `${good} 1`, "r 05 20160 1440 10", "r 5 0x5000 1440 10", "r 5 1e400 1440 10"]) assert.ok(!takes(bad), bad);
});
test("late days are counted by when each was due, whoever asked and whenever it was answered, and no demand since changes that", async () => {
  const h = 200000, late = async (asks) => (await ledger({ "storage/HOST": JSON.stringify({ at: "http://x", price: 1, free: 1 }), ...asks }, h).keepers())[0].late, due = (d, who = "A") => `ask/HOST/${who}/r/${h - d * 1440}`, x = `late ${h + 5} x`;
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
  const q = await l.asked(); assert.deepEqual(q.map((x) => x.by), [1000, 990]); await l.answer(q.map((x) => ({ ...x, proof: "p" }))); assert.deepEqual(sent.map((x) => x.newValue), ["kept p", "late 1010 p"]);
  const { k } = await keeper({}, [P]), all = await Promise.allSettled(Array.from({ length: 80 }, () => k.sign(P, { files: 1, owner: "A", nonce: 0, old: null }))); assert.equal(all.filter((x) => x.status === "fulfilled").length, 60); assert.match(all[70].reason.message, /Too many roots/);
});
test("an owner that looks every hour asks for four signatures a day, and lets no keeper go for it", async () => {
  let height = 1000, signed = 0; const { rootValue } = await import("../src/shelf.mjs"), files = [["keys/a", "0".repeat(64), 1]], top = rootOf(files), net = new Network({ ledger: { day: 1440, terms: async () => ({ height, owner: "O", nonce: 0, old: null }), accepts: () => true, keepers: async () => [], pay: async () => {} }, recoveryKey: newKey(), state: held({ members: { K: { price: 1, address: "a", room: 1, paid: 0, bytes: 1, seen: 0, cost: 0, held: null } }, dropped: {} }), bytes: 1, now: () => height * 60_000 });
  net.urls.set("K", "http://k"); net.spread = { check: async () => null, shelf: async () => ({ files, root: top, bytes: 1 }), sign: async () => { signed++; return { value: rootValue(top, 1, height + 14 * 1440, 1440, 10n) }; } };
  net.state.value.members.K.seen = net.now(); for (let h = 0; h < 20 * 24; h++) { await net.round(); height += 60; } assert.ok(net.members.K); assert.ok(signed >= 60 && signed <= 82, `${signed}`);
});
