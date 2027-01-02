import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { newKey, cleanKey } from "../src/backup.mjs";
import { createPrivateKey, createPublicKey } from "node:crypto";
import { asker, bill, dealText, mark, settle, signed } from "../src/deal.mjs";
import { coinKey, homeKey, keeperKey, nameKey, setToken } from "../src/identity.mjs";
import { Keeper } from "../src/keeper.mjs";
import { bytesOf, readRoot, rootValue } from "../src/shelf.mjs";
import { Spread } from "../src/spread.mjs";
import { who, word } from "./town.mjs";

const root = mkdtempSync(join(tmpdir(), "keeper-")), ends = []; after(async () => { for (const f of ends) await f(); rmSync(root, { recursive: true, force: true }); });
const held = (value) => ({ value, change(f) { f(this.value); } });
/** A keeper of 5 GB at 1,000 coin a TB a block, so a coin a block for a GB, with a height only the test moves. */
async function keeper(offer = {}) {
  const paid = new Map(), chain = { height: 1000 }, dir = mkdtempSync(join(root, "k-")), at = async () => chain.height;
  const k = new Keeper({ dir, settings: held({ offer: { on: true, bytes: 5e9, rate: 1000, ...offer } }), state: held({ accounts: {} }), money: { ...word("HOST"), day: 1440, recent: at, height: at, addressFor: async (id) => `coin${id}`, received: async (a) => paid.get(a) ?? 0, signRoot: async ({ files, root, hold, answer, pay }) => ({ value: rootValue(root, files, chain.height + hold + answer, answer, pay) }) } });
  await k.start(); const server = k.listener().listen(0, "127.0.0.1"); await once(server, "listening"); ends.push(async () => { server.closeAllConnections(); server.close(); await k.stop(); });
  const url = `http://127.0.0.1:${server.address().port}`, ask = async (w, path, q, how = {}) => { const method = q ? "POST" : "GET", body = q && JSON.stringify(q), r = await fetch(url + path, { method, body: how.body ?? body, headers: { authorization: signed(w, how.keeper ?? "HOST", { method, path: how.path ?? path, body, height: how.height ?? chain.height }) } }), t = await r.text(); return { status: r.status, ...(t && JSON.parse(t)) }; };
  const client = (w) => new Spread({ seal: Buffer.alloc(32, 7), keepers: () => [{ id: "HOST", url: `${url}/${w.id}/`, who: w, height: at }] });
  /** A deal, paid with so much coin. */
  const buy = async (w, coin) => { const { deal } = await ask(w, "/open", {}); paid.set(deal.address, coin); return ask(w, "/open", { deal }); };
  /** A contract for the first `n` files there, or as many as there are. */
  const agree = async (w, { n, ...wrong } = {}) => { const list = await client(w).shelf({ id: "HOST", url: `${url}/${w.id}/`, who: w, height: at }), files = n ?? list.files.length; return ask(w, `/${w.id}/sign`, { owner: w.id, nonce: 0, files, room: bytesOf(list.files, files), ...wrong }); };
  return { k, paid, chain, url, ask, buy, agree, client };
}
const piece = (n = 1e6) => { const b = randomBytes(n); return [createHash("sha256").update(b).digest("hex"), b]; };
/** The rest-server of a new account takes a moment. */
const ready = async (c) => { for (let i = 0; ; i++) try { await c.create(); return; } catch (e) { if (i > 100) throw e; await new Promise((r) => setTimeout(r, 50)); } };

test("the key alone gives the coin, and a keeper's name that does not show whose it is", () => {
  const key = newKey(); assert.equal(key.split(" ").length, 12); assert.deepEqual(coinKey(key), coinKey(cleanKey(key.toUpperCase()))); assert.equal(coinKey(key).length, 32); assert.notDeepEqual(coinKey(key), keeperKey(key)); assert.notDeepEqual(coinKey(key), coinKey(newKey()));
  assert.notDeepEqual(coinKey(key, 1), coinKey(key)); assert.notDeepEqual(keeperKey(key, 1), keeperKey(key)); assert.notDeepEqual(homeKey(key, 1), homeKey(key, 0)); assert.equal(setToken(key), setToken(key)); assert.notEqual(setToken(key), setToken(newKey()));
  assert.notDeepEqual(nameKey(key), keeperKey(key)); assert.notDeepEqual(nameKey(key), coinKey(key)); assert.notDeepEqual(nameKey(key, 1), nameKey(key));
  // A word left out, a word that is none of them, and right words whose check does not come out.
  for (const bad of [key.split(" ").slice(1).join(" "), key.replace(/\w+$/, "keepsies"), "abandon ".repeat(12).trim(), ""]) assert.throws(() => cleanKey(bad), /12 words|is not a word|do not belong together/);
});
// Frozen in the Lattice wallet (Selfhold, test/accounts.test.ts): the same words there and here are the same accounts.
// Changing any of these moves every person's coin: never update them to make a test pass.
test("a machine is the account of its number in the person's Lattice wallet, on m/44'/7878'/n'", () => {
  const words = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
  const publicKey = (k) => createPublicKey(createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), k]), format: "der", type: "pkcs8" })).export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
  assert.deepEqual([0, 1, 2].map((n) => publicKey(coinKey(words, n))), ["f3b9bbfa402794936f6fd24c4261a8a91b40e38401141a6b3bae73ab69131b00", "aabd075c75ea727335a9903e74123cff1b7514c9ff9cfe6316ea7bd523d5cc89", "233301b4896e29082ba004136a08d2eaf2d6a857a2f8cdbbc4bd6b178163a690"]);
});
test("an offer is signed and nothing is remembered of it; paid and shown again it is a deal, and nothing is billed while nothing is signed for", async () => {
  const { k, chain, ask, paid } = await keeper(), a = who("a"), { deal, held } = await ask(a, "/open", {}); assert.equal(held, false); assert.deepEqual([deal.room, deal.rate, deal.at], [0, 1000, 1000]); assert.ok(word().vouched("HOST", dealText("HOST", deal), deal.sig)); assert.deepEqual(k.accounts, {}); assert.equal(k.free(), 5e9);
  assert.equal((await ask(a, "/open", { deal })).held, false, "not before its coin"); assert.deepEqual(k.accounts, {}); chain.height += 500; paid.set(deal.address, 100);
  for (const wrong of [{ room: 5e9 }, { rate: 1 }, { hold: 1e9 }, { address: "coinb" }, { at: 1400 }]) assert.equal((await ask(a, "/open", { deal: { ...deal, ...wrong } })).status, 400, JSON.stringify(wrong)); assert.equal((await ask(who("b"), "/open", { deal })).status, 400, "another's");
  const v = await ask(a, "/open", { deal }); assert.ok(v.held && v.good); assert.equal(v.credit, 100); assert.equal(k.free(), 5e9, "no room is set aside"); chain.height += 1000; assert.equal((await ask(a, "/a/account")).credit, 100);
});
test("an offer is good for as long as a promise is, and room is for who comes first with a file", async () => {
  const { k, ask, buy, client } = await keeper({ bytes: 2.5e6 }), a = who("a"), b = who("b"); await buy(a, 9); await buy(b, 9); await ready(client(a)); await ready(client(b));
  await client(a).put("data", ...piece()); await client(b).put("data", ...piece()); await assert.rejects(client(a).put("data", ...piece()), (e) => e.kind === "full"); await k.tick(); assert.ok(k.free() < 1e6); await assert.rejects(client(b).put("data", ...piece()), (e) => e.kind === "full");
  const c = who("c"), late = await keeper(), { deal } = await late.ask(c, "/open", {}); late.paid.set(deal.address, 9); late.chain.height += deal.hold; assert.ok((await late.ask(c, "/open", { deal })).held); const d = who("d"), over = (await late.ask(d, "/open", {})).deal; late.paid.set(over.address, 9); late.chain.height += over.hold + 1; assert.equal((await late.ask(d, "/open", { deal: over })).status, 400);
});
test("a contract is for just the bytes under the root, from the block both signed; it grows with the next one and is not given back", async () => {
  const { k, chain, buy, client, agree } = await keeper({ rate: 1e6 }), a = who("a"), c = client(a); await buy(a, 1000); await ready(c); await c.put("data", ...piece()); chain.height += 100; const v = await agree(a), size = v.deal.room; assert.ok(size > 1e6 && size < 1.01e6); assert.equal(v.deal.at, 1100); assert.ok(word().vouched("HOST", dealText("HOST", v.deal), v.deal.sig)); assert.ok(readRoot(v.value).root);
  const left = () => k.view("a").credit, close = (x, y) => assert.ok(Math.abs(x - y) < 1e-6, `${x} ${y}`); close(left(), 1000); chain.height += 100; await k.tick(); close(left(), 1000 - size / 1e6 * 100); const was = left();
  await c.put("data", ...piece()); for (const wrong of [{ room: 1 }, { room: size }, { room: 9e12 }, { n: 1, room: 9e12 }, { owner: "b" }, { files: 99 }]) assert.equal((await agree(a, wrong)).status, 400, JSON.stringify(wrong)); assert.equal(k.accounts.a.room, size);
  await agree(a); assert.ok(k.accounts.a.room > 1.9 * size); close(left(), was); await agree(a, { n: 1 }); assert.ok(k.accounts.a.room > 1.9 * size, "fewer files later is no smaller bill: it still must keep them");
});
test("what nobody makes a contract for costs its owner nothing, and so it is not taken without end, nor kept for good; what was signed for is", async () => {
  const { k, chain, buy, client, agree } = await keeper({ hold: 3000, rate: 1 }), a = who("a"), c = client(a), one = piece(), two = piece(); await buy(a, 1000); await ready(c); await c.put("data", ...one); chain.height += 1440; await c.put("data", ...piece()); await agree(a); chain.height += 2000; await c.put("data", ...two);
  chain.height += 1441; await assert.rejects(c.put("data", ...piece()), /few/i); await k.tick(); assert.deepEqual(await client(a).get("data", two[0]), two[1], "it can be read all that time"); chain.height += 1600; await k.tick();
  await assert.rejects(client(a).get("data", two[0]), (e) => e.kind === "missing"); assert.deepEqual(await client(a).get("data", one[0]), one[1]); await c.put("data", ...two); await agree(a); assert.deepEqual(await client(a).get("data", two[0]), two[1]);
  // One from before it was noted how many files a root covers: with a root and no such note, nothing goes.
  k.edit("a", (x) => { delete x.files; }); await c.put("data", ...piece()); chain.height += 3100; await k.tick(); assert.deepEqual(await client(a).get("data", one[0]), one[1]);
});
test("both sides get the same bill, whenever each looks", () => {
  const d = () => ({ room: 5e8, rate: 0.7, at: 10, billed: 0 }), x = d(), y = d(); for (const h of [11, 12, 500, 501, 9000]) settle(x, h); assert.ok(Math.abs(bill(x, 10_000) - bill(y, 10_000)) < 1e-9); assert.ok(Math.abs(bill(y, 10_000) - 0.0005 * 0.7 * 9990) < 1e-9); assert.equal(bill(y, 3), 0, "nor does time go back");
});
test("nothing is stored before it is paid for; without credit no more is, and all can be read until the last promise is over, then it goes", async () => {
  const { k, paid, chain, buy, client, agree } = await keeper({ hold: 2000 }), a = who("a"), c = client(a), [name, body] = piece(); await ready(c); await assert.rejects(c.put("data", name, body)); await buy(a, 1000); await ready(c); await c.put("data", name, body); await k.tick(); await agree(a); k.edit("a", (x) => { x.room = 1e9; delete x.until; }); // as large as a coin a block
  chain.height += 999; await k.tick(); assert.equal(k.view("a").credit, 1); assert.equal(k.earned(), 999); chain.height += 101; await k.tick(); assert.equal(k.view("a").credit, -100, "what is owed is not forgiven"); assert.equal(k.earned(), 1000);
  const [n2, b2] = piece(); await assert.rejects(c.put("data", n2, b2), /few/i); assert.equal((await agree(a)).status, 402, "and no new promise"); chain.height += 1900; await k.tick(); assert.deepEqual(await client(a).get("data", name), body);
  paid.set("coina", 2000); await k.tick(); assert.equal(k.view("a").good, false, "a part of what is owed does not do"); paid.set("coina", 3010); await k.tick(); await c.put("data", n2, b2); k.edit("a", (x) => { delete x.loose; }); // who pays it all carries on
  chain.height += 2100; await k.tick(); k.edit("a", (x) => { x.until = chain.height + 3000; }); chain.height += 2500; await k.tick(); assert.ok(k.accounts.a, "a promise is still good"); chain.height += 501; await k.tick(); assert.equal(k.accounts.a, undefined); assert.equal(k.free(), 5e9);
});
test("who is told that the deal stands can ask for files at once, however many ask together", async () => {
  const { ask, paid, client } = await keeper(), a = who("a"), { deal } = await ask(a, "/open", {}); paid.set(deal.address, 100);
  // As on a busy machine: a free port takes its time to be found.
  const { close } = Server.prototype; Server.prototype.close = function (done) { setTimeout(() => close.call(this, done), 300); return this; };
  try {
    const said = await Promise.all(Array.from({ length: 12 }, async () => { const v = await ask(a, "/open", { deal }); assert.ok(v.held); return client(a).get("config").then(() => "there", (e) => e.kind); })); assert.deepEqual(new Set(said), new Set(["missing"]), said.join());
  } finally { Server.prototype.close = close; }
});
test("a keeper that is stopped while it starts leaves nothing running", async () => {
  const { k, buy } = await keeper(); for (const n of "abcdef") await buy(who(n), 100); await k.stop();
  const again = new Keeper({ dir: k.dir, settings: k.settings, state: k.state, money: k.money }), started = again.start(); await again.stop(); await started; // the first is being opened, the others are not yet
  await new Promise((r) => setTimeout(r, 200)); const { stdout } = spawnSync("pgrep", ["-f", k.dir], { encoding: "utf8" }); assert.equal(stdout, "");
});
test("an account whose files could not be opened is opened later, by itself", async () => {
  const { k, paid, ask, client } = await keeper(), a = who("a"), { deal } = await ask(a, "/open", {}); paid.set(deal.address, 100);
  const { listen } = Server.prototype; Server.prototype.listen = function () { process.nextTick(() => this.emit("error", new Error("no port"))); return this; };
  try { await ask(a, "/open", { deal }); } finally { Server.prototype.listen = listen; }
  await k.tick(); assert.ok((await ask(a, "/open", { deal })).held); assert.equal(await client(a).get("config").catch((e) => e.kind), "missing");
});
test("only the key that has the deal is heard, for what it signed, at this keeper, and now", async () => {
  const { chain, ask, buy, url } = await keeper(), a = who("a"), b = who("b"); await buy(a, 1000); await buy(b, 1000); assert.equal((await ask(a, "/a/account")).status, 200); assert.equal((await ask(b, "/a/account")).status, 401); assert.equal((await fetch(`${url}/a/account`)).status, 401);
  assert.equal((await ask(a, "/a/account", undefined, { path: "/a/shelf" })).status, 401, "for something else"); assert.equal((await ask(a, "/a/account", undefined, { keeper: "OTHER" })).status, 401, "for another keeper"); assert.equal((await ask(a, "/open", {}, { body: JSON.stringify({ deal: 1 }) })).status, 401, "with another body");
  for (const [by, status] of [[-60, 200], [60, 200], [-61, 401], [61, 401]]) assert.equal((await ask(a, "/a/account", undefined, { height: chain.height + by })).status, status, `${by}`);
  const body = Buffer.alloc(100), path = `/a/keys/${"0".repeat(64)}`, put = (n, w = a) => fetch(url + path, { method: "POST", body: Buffer.alloc(n), headers: { authorization: signed(w, "HOST", { method: "POST", path, body, file: true, height: chain.height }) } }).then((r) => r.status); assert.equal(await put(101), 401, "a file of another length"); assert.equal(await put(100, b), 401); assert.equal(await put(100), 200);
  for (const bad of ["", "Basic YTpi", "Keepsies a - 1000", `Keepsies a - x ${"0".repeat(64)}`]) assert.equal(asker(word("HOST"), bad, { method: "GET", path: "/", mark: mark(), height: 1000 }), null);
});
test("how much anyone may owe is the keeper's to say, for all or for one", async () => {
  const { k, chain, ask } = await keeper({ owed: 50, limits: { b: 500, c: 0 } }), left = {}; for (const id of ["a", "b", "c"]) { const w = who(id), { deal } = await ask(w, "/open", {}); left[id] = (await ask(w, "/open", { deal })).held; } assert.deepEqual(left, { a: true, b: true, c: false }); for (const x of "ab") k.edit(x, (y) => { y.room = 1e9; y.at = chain.height; }); chain.height += 49; await k.tick(); assert.ok(k.view("a").good); chain.height += 1; await k.tick(); assert.ok(!k.view("a").good && k.view("b").good); chain.height += 450; await k.tick(); assert.ok(!k.view("b").good);
});
