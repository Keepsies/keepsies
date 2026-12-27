// What is on Hearth's market: the list of keepers, one entry each, that only its
// keeper can write; coin, paid by plain transfers; and, in a dispute, a root and a
// demand. The market's policy has the rules. A keeper's
// name is the coin burned for it on a chain of its own, Kindling, whatever becomes
// of a market. Uses the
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
  /** hearth: the folder of @hearthnet/hearth; node: a node's public read address; market: its chain; kindling: the chain coin is burned on; day: blocks of it in a day. */
  static async open({ hearth, node, market, kindling, key, fee = 1n, day = 1440 }) {
    const [sdk, { reader }, tx, state, { burnAddress }] = await Promise.all(["vendor/lattice-sdk.js", "client/market.mjs", "client/tx.mjs", "client/state.mjs", "client/records.mjs"].map((f) => import(join(hearth, f))));
    return Object.assign(new Ledger(), { sdk, tx, records: state, burnAddress, node, market, kindling, key: new Uint8Array(key), fee, day, reader: reader(sdk, node), address: sdk.accountFromPrivateKey(new Uint8Array(key)).address });
  }
  async height() { return Number((await this.reader.tip(this.market)).height); }
  async #entries() { const { state, height } = await this.reader.tip(this.market); return { height: Number(height), ...this.records.view(this.records.volumeLoader(this.reader.volumes, this.sdk.decodeDagCbor), state.generalStateCID) }; }
  async keepers() {
    const found = [], said = new Map(), entries = await this.#entries(), { height } = entries;
    // What the chain says of each: demands past their time with no answer, and the days it was late.
    for await (const [key, value] of entries.list("ask/")) {
      const id = key.split("/")[1], w = value.split(" "), by = Number(w[w[0] === "asked" ? 4 : 1]), lates = Number(w[{ asked: 5, kept: 2, late: 3 }[w[0]]]), last = w[0] === "late" ? Number(w[2]) : by, n = said.get(id) ?? said.set(id, { broken: 0, late: 0, days: new Set() }).get(id);
      if (w[0] === "asked" && by < height) n.broken++; if (!lates || last <= height - 90 * this.day) continue;
      // Many owners in one bad day are one day, by when they were due: the keeper has no say in that. One owner again and again is not.
      const day = Math.floor(by / this.day); if (!n.days.has(day)) n.late++; n.days.add(day); n.late += lates - 1;
    }
    for await (const [key, value] of entries.list(PREFIX)) { const e = parseEntry(key.slice(PREFIX.length), value); if (e) found.push(e); }
    // What was burned in a keeper's name: the balance of an address nobody can spend from.
    return Promise.all(found.map(async (e) => ({ ...e, broken: said.get(e.id)?.broken ?? 0, late: said.get(e.id)?.late ?? 0, burned: await this.balance(this.burnAddress(this.sdk, e.id), this.kindling) })));
  }
  /** Writes this keeper's entry, or takes it off the list with null. */
  async publish(entry) {
    const key = PREFIX + this.address, old = await (await this.#entries()).get(key) ?? null, now = entry && JSON.stringify(entry);
    if (old === now) return;
    await this.#send({ actions: [{ key, ...(old === null ? {} : { oldValue: old }), ...(now === null ? {} : { newValue: now }) }] });
  }
  /** Burns coin in this keeper's own name, for good. Hearth's hosts do the same, at an address made the same way. */
  burn(amount) { return this.pay([{ to: this.burnAddress(this.sdk, this.address), amount }], this.kindling); }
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
  #side(keeper) { const key = new Uint8Array(hkdfSync("sha256", this.key, "keepsies/v1", `side ${keeper}`, 32)); return { key, address: this.sdk.accountFromPrivateKey(key).address }; }
  #rootBody({ keeper, owner, nonce, old, value }) { return { ...this.tx.recordsBody({ signer: owner, nonce: BigInt(nonce), chainPath: this.market.split("/"), fee: this.fee, actions: [{ key: `root/${keeper}/${owner}`, ...(old === null ? {} : { oldValue: old }), newValue: value }] }), signers: [owner, keeper] }; }
  /** Owner: what a keeper needs to know to sign. */
  async terms(keeper) { const entries = await this.#entries(); const { address: owner } = this.#side(keeper); return { owner, nonce: Number(await this.#nonce(owner)), old: await entries.get(`root/${keeper}/${owner}`) ?? null, height: entries.height }; }
  /** Keeper: signs `files` files under `root`, for `hold` days from now. */
  async signRoot({ owner, nonce, old, files, root, hold }) {
    const value = rootValue(root, files, await this.height() + hold * this.day, ANSWER * this.day, ASK), body = this.#rootBody({ keeper: this.address, owner, nonce, old, value });
    if (owner === this.address) throw new Error("Bad request.");
    return { value, ...this.sdk.signTransactionBody(body, this.key) };
  }
  /** Owner: whether what came back is what was meant, and good on the chain. */
  accepts(keeper, terms, { value, publicKey, signature }, { root, files, hold }) {
    const r = readRoot(value), body = this.#rootBody({ keeper, ...terms, value });
    return value === rootValue(root, files, r.until, r.time, r.pay) && Number.isSafeInteger(r.until) && r.time === ANSWER * this.day && r.pay === Number(ASK) && r.until >= terms.height + (hold - 1) * this.day && this.sdk.addressFromMultikey(publicKey) === keeper
      && this.sdk.verifyPreimage(this.sdk.transactionSigningPreimage(this.sdk.encodeTransactionBody(body).cid, body.chainPath, body.nonce), signature, Buffer.from(publicKey, "hex").subarray(2));
  }
  /**
   * Owner: takes a dispute a step on: the root onto the chain, then the demand
   * for the block. "coin", "root", "ask", or "done": the demand is there, or it is
   * too late. `was`: what stood in the demand's place before, from `demand`.
   */
  async press(keeper, { terms, signed, file, block, was }) {
    const side = this.#side(keeper), entries = await this.#entries(), key = `root/${keeper}/${side.address}`, there = await entries.get(key), r = readRoot(signed.value), ask = this.#ask(keeper, r), { height } = entries;
    const post = (body, more = {}) => this.tx.submit(this.sdk, this.node, body, side.key, (url, o) => { const s = this.sdk.signTransactionBody(body, side.key); return fetch(url, { ...o, body: JSON.stringify(this.sdk.transactionPayload({ [s.publicKey]: s.signature, ...more }, body)) }); });
    const by = height + r.time + SLACK; if ((await entries.get(ask) ?? null) !== was || was?.startsWith("asked ") || by > r.until) return "done";
    const need = ASK + this.fee * (there === signed.value ? 1n : 2n); if (await this.balance(side.address) < Number(need)) { await this.#send({ actions: [], payments: [{ to: side.address, amount: need }] }); return "coin"; }
    if (there !== signed.value) {
      if (await this.#nonce(side.address) !== BigInt(terms.nonce)) return "done";
      await post(this.#rootBody({ keeper, ...terms, value: signed.value }), { [signed.publicKey]: signed.signature }); return "root";
    }
    const body = this.tx.recordsBody({ signer: side.address, nonce: await this.#nonce(side.address), chainPath: this.market.split("/"), fee: this.fee, payments: [{ to: keeper, amount: BigInt(r.pay) }],
      actions: [{ key, oldValue: there, newValue: there }, { key: ask, ...(was === null ? {} : { oldValue: was }), newValue: `asked ${r.files} ${file} ${block} ${by} ${was?.split(" ")[was.startsWith("late ") ? 3 : 2] ?? 0}` }] });
    await post(body); return "ask";
  }
  #ask(keeper, r) { return `ask/${keeper}/${this.#side(keeper).address}/${r.root}/${r.until}`; }
  /** What stands of a demand under a signed root, or null. */
  async demand(keeper, signed) { return await (await this.#entries()).get(this.#ask(keeper, readRoot(signed.value))) ?? null; }
  /** Keeper: what is asked of it: first what can still be in time, the soonest due first. */
  async asked() {
    const out = [], entries = await this.#entries(), over = (q) => q.by <= entries.height;
    for await (const [key, value] of entries.list(`ask/${this.address}/`)) { const [state, files, file, block, by, lates] = value.split(" "), [, , owner, root] = key.split("/"); if (state === "asked") out.push({ key, value, owner, root, files: Number(files), file: Number(file), block: Number(block), by: Number(by), lates: Number(lates) }); }
    return out.sort((a, b) => over(a) - over(b) || a.by - b.by);
  }
  /** In one transaction, or, when that is refused, the first that is taken alone: one bad demand must not stand in the way of others. */
  async answer(ready) {
    const some = ready.slice(0, 20); let last;
    for (const x of [some, ...(some.length > 1 ? some.map((q) => [q]) : [])]) try { return await this.#answer(x); } catch (e) { last = e; }
    throw last;
  }
  // Late in the day it offers more to be taken: others may be filling the blocks.
  async #answer(ready) { const next = await this.height() + 1, fee = ready[0].by - next < this.day / 2 ? this.fee * 8n : this.fee; await this.#send({ fee, actions: ready.map(({ key, value, by, lates, proof }) => ({ key, oldValue: value, newValue: next <= by ? `kept ${by} ${lates} ${proof}` : `late ${by} ${next + SLACK} ${lates + 1} ${proof}` })) }); }
  /** What the chain says became of an owner's demand of a keeper, the worst if it made several: null, asked, kept or late. */
  async outcome(keeper) { const all = []; for await (const [, v] of (await this.#entries()).list(`ask/${keeper}/${this.#side(keeper).address}/`)) all.push(v.split(" ")[0]); return ["asked", "late", "kept"].find((x) => all.includes(x)) ?? null; }
  async balance(address = this.address, chain = this.market) {
    // An address that never had coin is not there.
    try { return Number((await this.reader.account(chain, address)).balance); } catch (e) { if (e.status === 404) return 0; throw e; }
  }
  // A keeper's money: an address for each account, so what it holds is what was paid.
  async addressFor(id) { return this.sdk.accountFromPrivateKey(new Uint8Array(hkdfSync("sha256", this.key, "keepsies/v1", `account ${id}`, 32))).address; }
  received(address) { return this.balance(address); }
}
