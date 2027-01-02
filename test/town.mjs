// A town for the tests: a ledger with no chain under it, and keepers with room.
import { createHash } from "node:crypto";
import { once } from "node:events";
import http from "node:http";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { Keeper } from "../src/keeper.mjs";
import { rootValue } from "../src/shelf.mjs";

const hash = (x) => createHash("sha256").update(x).digest("hex"), sign = (id, text) => hash(`${id} ${text}`);
/** Keys with no mathematics in them: one that signs, a name that vouches, and the check of either. */
export const who = (id) => ({ id, sign: (text) => ({ signature: sign(id, text) }) }), vouched = (id, text, { signature }) => signature === sign(id, text), word = (address) => ({ address, vouch: (text) => ({ id: address, signature: sign(address, text) }), vouched });
/** One set of books: coin by chain and address, and the list. `open` makes a Ledger on them. */
export function town(root) {
  const books = { coin: new Map(), sent: new Map(), list: new Map(), height: 100 }, MARKET = "m", KINDLING = "k", at = (chain, a) => `${chain} ${a}`, ends = [], keepers = [];
  const has = (chain, a) => books.coin.get(at(chain, a)) ?? 0, give = (a, n, chain = MARKET) => books.coin.set(at(chain, a), has(chain, a) + n);
  const open = async ({ key }) => {
    const address = `a${hash(key)}`, account = (id) => `b${hash(`${address} ${id}`)}`;
    const pay = async (list, chain = MARKET) => { const n = list.reduce((x, p) => x + p.amount, 1); if (has(chain, address) < n) throw Object.assign(new Error(`It takes ${n} coin and there is ${has(chain, address)}.`), { kind: "coin", need: n, has: has(chain, address) }); give(address, -n, chain); for (const p of list) give(p.to, p.amount, chain); };
    return { ...word(address), as: (k) => who(`c${hash(`${address} ${k}`)}`), recent: async () => books.height, blockMs: 60_000, day: 1440, kindling: KINDLING, pay, height: async () => books.height, balance: async (a = address, chain = MARKET) => has(chain, a), received: async (a) => has(MARKET, a), addressFor: async (id) => account(id),
      sent: async (id) => books.sent.get(account(id)) ?? 0, collect: async (till, { each, nonce, to }) => { const t = account(till), all = Object.entries(each).map(([id, n]) => [account(id), n]); if ((books.sent.get(t) ?? 0) !== nonce || all.some(([a, n]) => has(MARKET, a) < n)) throw new Error("400: invalidState"); books.sent.set(t, nonce + 1); let sum = -1; for (const [a, n] of all) { give(a, -n); sum += n; } give(to, sum); },
      keepers: async () => [...books.list].map(([id, e]) => ({ id, ...e, broken: 0, late: 0, burned: has(KINDLING, `burned ${id}`) })), burn: (amount, name = address) => pay([{ to: `burned ${name}`, amount }], KINDLING), publish: async (e) => { if (e) books.list.set(address, e); else books.list.delete(address); },
      terms: async (k) => ({ owner: `c${hash(`${address} ${k}`)}`, nonce: 0, old: null, height: books.height }), accepts: () => true, signRoot: async ({ root: r, files }) => ({ value: rootValue(r, files, books.height + 14 * 1440, 1440, 10n) }), asked: async () => [], answer: async () => {}, press: async () => "done" };
  };
  /** Opens a keeper with `bytes` of room that has burned coin and is on the list. */
  async function keeper(name, bytes = 1e9, rate = 1) {
    const held = (value) => ({ value, change(f) { f(this.value); } }), dir = mkdtempSync(join(root, "keeper-")), money = await open({ key: name }), k = new Keeper({ dir, settings: held({ offer: { on: true, bytes, rate } }), state: held({ accounts: {} }), money });
    await k.start(); const server = k.listener().listen(0, "127.0.0.1"); await once(server, "listening"); const timer = setInterval(() => k.tick().catch(() => {}), 200);
    let off; const stop = () => (off ??= (async () => { clearInterval(timer); server.closeAllConnections(); server.close(); await k.stop(); })()); ends.push(stop);
    books.list.set(money.address, { at: `http://127.0.0.1:${server.address().port}`, rate, free: bytes, answer: 1440, hold: 20160, proof: 10 }); give(`burned ${money.address}`, 100, KINDLING);
    const it = { k, dir, id: money.address, stop }; keepers.push(it); return it;
  }
  return { books, open, keeper, keepers, give, has, KINDLING, stop: () => Promise.all(ends.map((f) => f())) };
}
/** As much of a Lattice node as a keeper of public files uses, over http: pins, blocks from other nodes (`world`), shares, and its public read port. `old`: one with no shares. */
export async function standIn(sdk, world, ends, old = false) {
  const pins = new Map(), shares = {}, it = { pins, shares, world, asked: 0 }, json = (r, o, status = 200) => r.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(o));
  const listen = async (f) => { const s = http.createServer((q, r) => f(q, r).catch((e) => json(r, { error: e.message }, 500))).listen(0, "127.0.0.1"); await once(s, "listening"); ends.push(() => { s.closeAllConnections(); s.close(); }); return s.address().port; };
  it.url = `http://127.0.0.1:${await listen(async (q, r) => {
    if (q.headers.authorization !== "Bearer it") return json(r, {}, 401); let t = ""; for await (const c of q) t += c; const [, kind, name] = q.url.split("/"), body = t && JSON.parse(t);
    if (kind === "pins") { if (q.method === "POST") { const b = body.entries?.[body.cid] ? new Uint8Array(Buffer.from(body.entries[body.cid], "base64")) : pins.get(body.cid); if (!b) return json(r, {}, 404); sdk.assertCID(body.cid, b); pins.set(body.cid, b); } else if (q.method === "DELETE") pins.delete(name); return json(r, { pins: [...pins.keys()] }); }
    if (kind === "fetch") { it.asked++; const b = world.get(name); return b ? json(r, { cid: name, entries: { [name]: Buffer.from(b).toString("base64") } }) : json(r, {}, 404); }
    if (kind === "serving-shares" && !old) { if (q.method === "PUT") shares[name] = body; else if (q.method === "DELETE") delete shares[name]; return json(r, { shares: Object.entries(shares).map(([name, x]) => ({ name, weight: x.weight, volumes: x.volumes.length })) }); }
    json(r, {}, 404);
  })}`;
  it.read = await listen(async (q, r) => { const cid = /^\/volumes\/(\w+)$/.exec(q.url)?.[1], bytes = pins.get(cid); if (!bytes) return r.writeHead(404, { "access-control-allow-origin": "*" }).end(); r.writeHead(200, { "access-control-allow-origin": "*", "content-type": "application/vnd.lattice.volume" }).end(sdk.encodeVolumeArchive({ rootCID: cid, entries: [{ cid, bytes }] })); });
  return it;
}
