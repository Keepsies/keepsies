// What is on Hearth's market: the list of keepers, one entry each, that only its
// keeper can write; coin, paid by plain transfers; and, in a dispute, a root and a
// demand. The market's policy has the rules. Names are on a chain of their own: a
// keeper's is the coin burned for it there, whatever becomes of a market. Uses the
// client that ships with Hearth. Short of a dispute, nothing here says who stores what.
import { hkdfSync } from "node:crypto";
import { join } from "node:path";
import { ANSWER, readRoot, rootValue } from "./shelf.mjs";

const PREFIX = "storage/", ASK = 10n, SLACK = 10; // what an answer is paid; blocks for a demand to get onto the chain
/** A keeper's entry, or null for one that is not in order. */
export function parseEntry(id, text) {
  try {
    const { at, price, free } = JSON.parse(text);
    if (!(/^[a-z0-9]{40,2000}$/.test(at) || /^https?:$/.test(URL.parse(at)?.protocol ?? "")) || !Number.isSafeInteger(price) || price < 0 || !Number.isSafeInteger(free) || free < 0) return null;
    return { id, at, price, free };
  } catch { return null; }
}
export class Ledger {
  /** hearth: the folder of @hearthnet/hearth; node: a node's public read address; market: its chain; names: the chain coin is burned on; day: blocks of it in a day. */
  static async open({ hearth, node, market, names, key, fee = 1n, day = 1440 }) {
    const [sdk, { reader }, tx, state, { burnAddress }] = await Promise.all(["vendor/lattice-sdk.js", "client/market.mjs", "client/tx.mjs", "client/state.mjs", "client/records.mjs"].map((f) => import(join(hearth, f))));
    return Object.assign(new Ledger(), { sdk, tx, records: state, burnAddress, node, market, names, key: new Uint8Array(key), fee, day, reader: reader(sdk, node), address: sdk.accountFromPrivateKey(new Uint8Array(key)).address });
  }
  async height() { return Number((await this.reader.tip(this.market)).height); }
  async #entries() { const { state, height } = await this.reader.tip(this.market); return { height: Number(height), ...this.records.view(this.records.volumeLoader(this.reader.volumes, this.sdk.decodeDagCbor), state.generalStateCID) }; }
  async keepers() {
    const found = [], said = new Map(), entries = await this.#entries(), { height } = entries;
    // What the chain says of each: demands past their time with no answer, and the days it was late.
    for await (const [key, value] of entries.list("ask/")) {
      const id = key.split("/")[1], w = value.split(" "), by = Number(w[0] === "asked" ? w[5] : w[1]), n = said.get(id) ?? said.set(id, { broken: 0, late: new Set() }).get(id);
      if (w[0] === "asked" && by < height) n.broken++; if (w[0] === "late" && by > height - 90 * this.day) n.late.add(Math.floor(by / this.day));
    }
    for await (const [key, value] of entries.list(PREFIX)) { const e = parseEntry(key.slice(PREFIX.length), value); if (e) found.push(e); }
    // What was burned in a keeper's name: the balance of an address nobody can spend from.
    return Promise.all(found.map(async (e) => ({ ...e, broken: said.get(e.id)?.broken ?? 0, late: said.get(e.id)?.late.size ?? 0, burned: await this.balance(this.burnAddress(this.sdk, e.id), this.names) })));
  }
  /** Writes this keeper's entry, or takes it off the list with null. */
  async publish(entry) {
    const key = PREFIX + this.address, old = await (await this.#entries()).get(key) ?? null, now = entry && JSON.stringify(entry);
    if (old === now) return;
    await this.#send({ actions: [{ key, ...(old === null ? {} : { oldValue: old }), ...(now === null ? {} : { newValue: now }) }] });
  }
  /** Burns coin in this keeper's own name, for good. Hearth's hosts do the same, at an address made the same way. */
  burn(amount) { return this.pay([{ to: this.burnAddress(this.sdk, this.address), amount }], this.names); }
  /** Pays several at once: [{ to, amount }], in whole coin. */
  async pay(payments, chain = this.market) { await this.#send({ actions: [], payments: payments.map(({ to, amount }) => ({ to, amount: BigInt(amount) })) }, chain); }
  async #send(what, chain = this.market) {
    const nonce = await this.#nonce(this.address, chain);
    return this.tx.submit(this.sdk, this.node, this.tx.recordsBody({ signer: this.address, nonce, chainPath: chain.split("/"), fee: this.fee, ...what }), this.key);
  }
  async #nonce(address, chain = this.market) { try { return (await this.reader.account(chain, address)).nonce; } catch (e) { if (e.status === 404) return 0n; throw e; } }

  // A root is signed by two and kept back, to be used only in a dispute. A
  // transaction is good only at its first signer's next nonce, so an owner has an
  // address for each keeper: using one root leaves the others good, and keepers
  // cannot tell that they serve the same one. It gets coin only when it needs it.
  // After a demand was answered late its address can ask no more: the next is used.
  #side(keeper, turn = 0) { const key = new Uint8Array(hkdfSync("sha256", this.key, "keepsies/v1", `side ${keeper} ${turn}`, 32)); return { key, address: this.sdk.accountFromPrivateKey(key).address }; }
  #rootBody({ keeper, owner, nonce, old, value }) { return { ...this.tx.recordsBody({ signer: owner, nonce: BigInt(nonce), chainPath: this.market.split("/"), fee: this.fee, actions: [{ key: `root/${keeper}/${owner}`, ...(old === null ? {} : { oldValue: old }), newValue: value }] }), signers: [owner, keeper] }; }
  /** Owner: what a keeper needs to know to sign. */
  async terms(keeper) { const entries = await this.#entries(); let turn = 0; while (/^(asked|late) /.test(await entries.get(`ask/${keeper}/${this.#side(keeper, turn).address}`) ?? "")) turn++;
    const { address: owner } = this.#side(keeper, turn); return { turn, owner, nonce: Number(await this.#nonce(owner)), old: await entries.get(`root/${keeper}/${owner}`) ?? null, height: entries.height }; }
  /** Keeper: signs `files` files under `root`, for `hold` days from now. */
  async signRoot({ owner, nonce, old, files, root, hold }) {
    const value = rootValue(root, files, await this.height() + hold * this.day, ANSWER * this.day, ASK), body = this.#rootBody({ keeper: this.address, owner, nonce, old, value });
    if (owner === this.address) throw new Error("Bad request.");
    return { value, ...this.sdk.signTransactionBody(body, this.key) };
  }
  /** Owner: whether what came back is what was meant, and good on the chain. */
  accepts(keeper, terms, { value, publicKey, signature }, { root, files, hold }) {
    const r = readRoot(value), body = this.#rootBody({ keeper, ...terms, value });
    return r.root === root && r.files === files && r.time === ANSWER * this.day && r.pay === Number(ASK) && r.until >= terms.height + (hold - 1) * this.day && this.sdk.addressFromMultikey(publicKey) === keeper
      && this.sdk.verifyPreimage(this.sdk.transactionSigningPreimage(this.sdk.encodeTransactionBody(body).cid, body.chainPath, body.nonce), signature, Buffer.from(publicKey, "hex").subarray(2));
  }
  /**
   * Owner: takes a dispute a step on: the root onto the chain, then the demand
   * for the block. "coin", "root", "ask", or "done": both are there, or it is too late.
   */
  async press(keeper, { terms, signed, file, block }) {
    const side = this.#side(keeper, terms.turn), entries = await this.#entries(), key = `root/${keeper}/${side.address}`, ask = `ask/${keeper}/${side.address}`, there = await entries.get(key), r = readRoot(signed.value), { height } = entries;
    const post = (body, more = {}) => this.tx.submit(this.sdk, this.node, body, side.key, (url, o) => { const s = this.sdk.signTransactionBody(body, side.key); return fetch(url, { ...o, body: JSON.stringify(this.sdk.transactionPayload({ [s.publicKey]: s.signature, ...more }, body)) }); });
    const old = await entries.get(ask) ?? null, by = height + r.time + SLACK; if (old?.includes(r.root) || /^(asked|late) /.test(old ?? "") || by > r.until) return "done";
    const need = ASK + this.fee * (there === signed.value ? 1n : 2n); if (await this.balance(side.address) < Number(need)) { await this.#send({ actions: [], payments: [{ to: side.address, amount: need }] }); return "coin"; }
    if (there !== signed.value) {
      if (await this.#nonce(side.address) !== BigInt(terms.nonce)) return "done";
      await post(this.#rootBody({ keeper, ...terms, value: signed.value }), { [signed.publicKey]: signed.signature }); return "root";
    }
    const body = this.tx.recordsBody({ signer: side.address, nonce: await this.#nonce(side.address), chainPath: this.market.split("/"), fee: this.fee, payments: [{ to: keeper, amount: BigInt(r.pay) }],
      actions: [{ key, oldValue: there, newValue: there }, { key: ask, ...(old === null ? {} : { oldValue: old }), newValue: `asked ${r.root} ${r.files} ${file} ${block} ${by}` }] });
    await post(body); return "ask";
  }
  /** Keeper: what is asked of it. */
  async asked() {
    const out = [];
    for await (const [key, value] of (await this.#entries()).list(`ask/${this.address}/`)) { const [state, root, files, file, block, by] = value.split(" "); if (state === "asked") out.push({ key, value, owner: key.split("/")[2], root, files: Number(files), file: Number(file), block: Number(block), by: Number(by) }); }
    return out;
  }
  /** In one transaction, or, when that is refused, the first that is taken alone: one bad demand must not stand in the way of others. */
  async answer(ready) {
    const some = ready.sort((a, b) => a.by - b.by).slice(0, 20); let last;
    for (const x of [some, ...(some.length > 1 ? some.map((q) => [q]) : [])]) try { return await this.#answer(x); } catch (e) { last = e; }
    throw last;
  }
  // Late in the day it offers more to be taken: others may be filling the blocks.
  async #answer(ready) { const next = await this.height() + 1, fee = ready[0].by - next < this.day / 2 ? this.fee * 8n : this.fee; await this.#send({ fee, actions: ready.map(({ key, value, by, proof }) => ({ key, oldValue: value, newValue: `${next < by ? "kept" : "late"} ${by} ${proof}` })) }); }
  /** What the chain says became of an owner's demand of a keeper: null, asked, kept or late. */
  async outcome(keeper, turn = 0) { return (await (await this.#entries()).get(`ask/${keeper}/${this.#side(keeper, turn).address}`))?.split(" ")[0] ?? null; }
  async balance(address = this.address, chain = this.market) {
    // An address that never had coin is not there.
    try { return Number((await this.reader.account(chain, address)).balance); } catch (e) { if (e.status === 404) return 0; throw e; }
  }
  // A keeper's money: an address for each account, so what it holds is what was paid.
  async addressFor(id) { return this.sdk.accountFromPrivateKey(new Uint8Array(hkdfSync("sha256", this.key, "keepsies/v1", `account ${id}`, 32))).address; }
  received(address) { return this.balance(address); }
}
