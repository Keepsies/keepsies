// What is on the storage chain: the list of keepers, one entry each, that only its
// keeper can write; coin, paid by plain transfers; and, in a dispute, a root and a
// demand. Its policy (rules/) has the rules. A keeper's name is the coin burned for
// it on another chain, Kindling, whatever becomes of this one. Uses the client that
// ships with Hearth, to read and write chains. Short of a dispute, nothing here says who stores what.
import { hkdfSync } from "node:crypto";
import { join } from "node:path";
import { start } from "./choices.mjs";
import { ANSWER, HOLD, mayCost, mayTake, readRoot, rootValue, PROOF } from "./shelf.mjs";

const PREFIX = "storage/", SLACK = 10; // blocks for a demand to get onto the chain
const { remember: REMEMBER, given: GIVEN, askFee: FIRM, askMost: MOST } = start("network"), { hurry: HURRY } = start("keeper"); // for who sets nothing else
export const TOGETHER = 63; // accounts one transaction can fetch from: a node takes 64 signatures, and one is the till's
export const ANSWERS = 40; // in one transaction: what they add for good stays under a block's 250 KB
/** A keeper's entry, or null for one that is not in order. */
export function parseEntry(id, text) {
  try {
    if (text.length > 2048) return null; // each box reads the whole list
    const { at, rate, free, answer = ANSWER, hold = HOLD, proof = PROOF, web = null, work = null } = JSON.parse(text);
    if (!(/^[a-z0-9]{40,2000}$/.test(at) || /^https?:$/.test(URL.parse(at)?.protocol ?? "")) || !mayCost(rate) || !Number.isSafeInteger(free) || free < 0 || !mayTake(answer) || !mayTake(hold) || !mayTake(proof)) return null;
    // web: where it serves public files. One not in order takes nothing from the rest.
    const serves = web && /^https?:$/.test(URL.parse(web.at)?.protocol ?? ""), sponsors = work && /^https?:$/.test(URL.parse(work.at)?.protocol ?? ""); // work: where its sponsor pays coin for work
    return { id, at, rate, free, answer, hold, proof, ...(serves && { web: { at: web.at } }), ...(sponsors && { work: { at: work.at } }) };
  } catch { return null; }
}
export class Ledger {
  /** hearth: the folder of @hearthnet/hearth; node: a node's public read address; market: its chain; kindling: the chain coin is burned on; day: blocks of it in a day; blockMs: what each should take. */
  static async open({ hearth, node, market, kindling, key, fee = 1n, day = 1440, blockMs = 60_000 }) {
    const [sdk, { reader }, tx, state, { burnAddress }] = await Promise.all(["vendor/lattice-sdk.js", "client/market.mjs", "client/tx.mjs", "client/state.mjs", "client/records.mjs"].map((f) => import(join(hearth, f))));
    return Object.assign(new Ledger(), { sdk, tx, records: state, burnAddress, node, market, kindling, key: new Uint8Array(key), fee, day, blockMs, reader: reader(sdk, node), address: sdk.accountFromPrivateKey(new Uint8Array(key)).address });
  }
  async height() { const n = Number((await this.reader.tip(this.market)).height); this.#tip = { n, at: Date.now() }; return n; }
  #tip = null;
  /** The height of some blocks ago at most: for what is asked many times a minute. While its node is down it goes by the clock, or a backup could not be fetched without one. */
  async recent() {
    if (this.#tip && Date.now() - this.#tip.at < 5 * this.blockMs) return this.#tip.n;
    try { return await this.height(); } catch (e) { if (!this.#tip) throw e; return this.#tip.n + Math.floor((Date.now() - this.#tip.at) / this.blockMs); }
  }
  async #entries() { const { state, height } = await this.reader.tip(this.market); return { height: Number(height), ...this.records.view(this.records.volumeLoader(this.reader.volumes, this.sdk.decodeDagCbor), state.generalStateCID) }; }
  get #hour() { return Math.max(1, Math.round(this.day / 24)); }
  #times = new Map(); #burns = new Map();
  /** When a block was made, or null when this node no longer has it. */
  async #time(height) {
    if (!this.#times.has(height)) try { this.#times.set(height, Number((await this.reader.api(`/api/block/${height}`, this.market)).timestamp)); } catch (e) { if (e.status === 404) return null; throw e; }
    return this.#times.get(height);
  }
  /**
   * Whether the blocks from one height to another gave a keeper its time by the
   * clock too: `given` percent of what `long` blocks should take, `long` being how many it was promised. Blocks do not come evenly. After a time with no miner a day's blocks can go by in a minute.
   * Each part, a 24th, counts for no more than it should take, so the silence before
   * does not count as time to answer in. Parts begin at the same heights for every demand: each is read once.
   */
  async #gave(from, to, given, long = this.day) {
    const part = Math.max(1, Math.round(long / 24)), ms = part * this.blockMs; let left = (given / 100) * long * this.blockMs, at = Math.ceil(Math.max(1, from) / part) * part, was = left > 0 && at <= to ? await this.#time(at) : null;
    while (left > 0 && (at += part) <= to) { const now = await this.#time(at); left -= was === null || now === null ? ms : Math.max(0, Math.min(ms, now - was)); was = now; }
    return left <= 0;
  }
  /** What was burned in each name: the balance of an address nobody can spend from. A name with nothing burned is looked up once an hour, or when it is in `anew`. */
  async #burned(ids, anew) {
    const now = Date.now(), old = ids.filter((id) => { const b = this.#burns.get(id); return !b || b.n > 0 || anew.includes(id) || now - b.at >= 60 * this.blockMs; });
    for (let i = 0; i < old.length; i += 20) await Promise.all(old.slice(i, i + 20).map(async (id) => this.#burns.set(id, { at: now, n: await this.balance(this.burnAddress(this.sdk, id), this.kindling) })));
    return (id) => this.#burns.get(id).n;
  }
  /** The list, with what the chains say of each. Anyone can write entries and demands, so those of a name with nothing burned are not read. The chain keeps a late answer for good: `remember` is how many blocks back this owner counts it, and `given` what it takes for having had its time. */
  async keepers(anew = [], { remember = REMEMBER, given = GIVEN } = {}) {
    const found = [], entries = await this.#entries(), { height } = entries, { day } = this;
    for await (const [key, value] of entries.list(PREFIX)) { const e = parseEntry(key.slice(PREFIX.length), value); if (e) found.push({ ...e, broken: 0, late: 0 }); }
    const burned = await this.#burned(found.map((e) => e.id), anew);
    for (const e of found) if ((e.burned = burned(e.id)) > 0) {
      // Demands past their time with no answer, and the days it was late.
      const late = new Set();
      for await (const [key, value] of entries.list(`ask/${e.id}/`)) {
        const [, , owner, root, last] = key.split("/"), by = Number(last), [state, at] = value.split(" "), due = Math.floor(by / day);
        // Its time is what both signed: what it lists now is its own word, and it could list a thousand years after it failed.
        const had = async (to) => { const r = readRoot(await entries.get(`root/${e.id}/${owner}`) ?? ""), long = r.root === root ? r.time : ANSWER; return this.#gave(by - long, to, given, long); };
        if (state === "asked" && by < height && (e.broken || await had(height))) e.broken++;
        // Many demands in one bad day are one day, by when they were due: the keeper has no say in that.
        if (state === "late" && at > height - remember && !late.has(due) && await had(Math.min(at, height))) late.add(due);
      }
      e.late = late.size;
    }
    return found;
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
  async pay(payments, chain = this.market) {
    const need = payments.reduce((n, p) => n + p.amount, Number(this.fee)), has = await this.balance(this.address, chain);
    if (has < need) throw Object.assign(new Error(`It takes ${need} coin and there is ${has}.`), { kind: "coin" });
    await this.#send({ actions: [], payments: payments.map(({ to, amount }) => ({ to, amount: BigInt(amount) })) }, chain);
  }
  /**
   * Sends with a fee, and with twice that while a node says it is too low: it still holds one sent before at
   * the same nonce, maybe one that no block takes any more. Only for what may take that one's place.
   */
  async #insist(fee, most, send) { for (;;) try { return await send(fee); } catch (e) { if (!/feeTooLow/.test(e.message) || fee >= most) throw e; fee = fee * 2n > most ? most : fee * 2n; } }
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
  /** This owner's key for one other: its account there, and who asks it on the chain. */
  as(other) { const { key, address } = this.#side(other), { publicKey } = this.sdk.accountFromPrivateKey(key); return { id: address, sign: (text) => ({ publicKey, signature: this.sdk.signPreimage(text, key) }) }; }
  #rootBody({ keeper, owner, nonce, old, value, fee = FIRM }) { return { ...this.tx.recordsBody({ signer: owner, nonce: BigInt(nonce), chainPath: this.market.split("/"), fee: this.fee * BigInt(fee), actions: [{ key: `root/${keeper}/${owner}`, ...(old === null ? {} : { oldValue: old }), newValue: value }] }), signers: [owner, keeper] }; }
  /** Owner: what a keeper needs to know to sign. */
  async terms(keeper) { const entries = await this.#entries(); const { address: owner } = this.#side(keeper); return { owner, nonce: Number(await this.#nonce(owner)), old: await entries.get(`root/${keeper}/${owner}`) ?? null, height: entries.height }; }
  /** Keeper: signs `files` files under `root`, good to ask by for `hold` blocks from now, with `answer` blocks to show one, for `pay` coin. `fee`, times the usual, is the owner's to say: it pays it. */
  async signRoot({ owner, nonce, old, fee, files, root, hold, answer, pay = PROOF }) {
    const value = rootValue(root, files, await this.height() + hold + answer, answer, pay), body = this.#rootBody({ keeper: this.address, owner, nonce, old, value, fee });
    if (owner === this.address) throw new Error("Bad request.");
    return { value, ...this.sdk.signTransactionBody(body, this.key) };
  }
  /** Owner: whether what came back is what was meant, and good on the chain. */
  accepts(keeper, terms, { value, publicKey, signature }, { root, files, hold, answer, pay = PROOF }) {
    const r = readRoot(value), body = this.#rootBody({ keeper, ...terms, value });
    return value === rootValue(root, files, r.until, r.time, r.pay) && Number.isSafeInteger(r.until) && r.time === answer && r.pay === pay && r.until >= terms.height + answer + hold - this.day && r.until <= terms.height + answer + hold + this.day && this.sdk.addressFromMultikey(publicKey) === keeper
      && this.sdk.verifyPreimage(this.sdk.transactionSigningPreimage(this.sdk.encodeTransactionBody(body).cid, body.chainPath, body.nonce), signature, Buffer.from(publicKey, "hex").subarray(2));
  }
  /**
   * Owner: takes a dispute a step on: the root onto the chain, then the demand
   * for the block. "wait": blocks run too fast to be fair; "coin", "root", "ask", or
   * "done": it was asked, or it is too late. The address signs for nothing but these two, so its next nonce says how
   * far it got, whatever a keeper has since removed: nothing is paid for twice.
   */
  async press(keeper, { terms, signed, file, block }, { most = MOST, given = GIVEN } = {}) {
    const side = this.#side(keeper), entries = await this.#entries(), key = `root/${keeper}/${side.address}`, there = await entries.get(key), r = readRoot(signed.value), nonce = Number(await this.#nonce(side.address)), by = this.#on(entries.height + r.time + SLACK, Math.min(this.#hour, Math.ceil(r.time / 6)));
    const post = (body, more = {}) => this.#post(body, side.key, more);
    if (nonce > terms.nonce + (terms.old === signed.value ? 0 : 1) || by > r.until) return "done";
    if (!await this.#gave(entries.height - this.day, entries.height, given)) return "wait";
    const fund = async (amount) => { await this.#send({ actions: [], payments: [{ to: side.address, amount }] }); return "coin"; }, first = this.fee * BigInt(terms.fee ?? FIRM), pay = BigInt(r.pay), need = pay + first * (there === signed.value ? 1n : 2n), has = BigInt(await this.balance(side.address)); if (has < need) return fund(need);
    if (there !== signed.value) {
      if (nonce !== terms.nonce) return "done";
      await post(this.#rootBody({ keeper, ...terms, value: signed.value }), { [signed.publicKey]: signed.signature }); return "root";
    }
    const body = (fee) => this.tx.recordsBody({ signer: side.address, nonce: BigInt(nonce), chainPath: this.market.split("/"), fee, payments: [{ to: keeper, amount: pay }],
      actions: [{ key, oldValue: there, newValue: there }, { key: `ask/${keeper}/${side.address}/${r.root}/${by}`, newValue: `asked ${r.files} ${file} ${block}` }] });
    // Refused for all it has: it gets as much again, up to a limit.
    try { await this.#insist(first, has - pay, (fee) => post(body(fee))); } catch (e) { if (/feeTooLow/.test(e.message) && has < this.fee * BigInt(most)) return fund(has); throw e; }
    return "ask";
  }
  /** Keeper: what is asked of it: first what can still be in time, the soonest due first. */
  async asked() {
    const out = [], entries = await this.#entries(), over = (q) => q.by <= entries.height;
    for await (const [key, value] of entries.list(`ask/${this.address}/`)) { const [state, files, file, block] = value.split(" "), [, , owner, root, by] = key.split("/"); if (state === "asked") out.push({ key, value, owner, root, files: Number(files), file: Number(file), block: Number(block), by: Number(by) }); }
    return out.sort((a, b) => over(a) - over(b) || a.by - b.by);
  }
  /** In one transaction, or, when that is refused, the first that is taken alone: one bad demand must not stand in the way of others. */
  async answer(ready, hurry = HURRY) {
    const some = ready.slice(0, ANSWERS); let last;
    for (const x of [some, ...(some.length > 1 ? some.map((q) => [q]) : [])]) try { return await this.#answer(x, hurry); } catch (e) { last = e; }
    throw last;
  }
  // The later in the day, the more it offers to be taken, for each answer: others may be filling the blocks, and
  // its name is worth more. Never more than its owner says, or than it has; and once late there is no hurry.
  async #answer(ready, hurry) {
    const next = await this.height() + 1, left = ready[0].by - next, each = BigInt(left < 0 ? 1 : Math.max(1, Math.floor(hurry / (left < this.day / 24 ? 1 : left < this.day / 8 ? 8 : left < this.day / 2 ? 64 : 512))));
    const more = this.fee * each * BigInt(ready.length), has = BigInt(await this.balance()), most = has > this.fee ? has : this.fee;
    const actions = ready.map(({ key, value, by, proof }) => ({ key, oldValue: value, newValue: next <= by ? `kept ${proof}` : `late ${this.#on(next + SLACK)} ${proof}` }));
    await this.#insist(more < most ? more : most, most, (fee) => this.#send({ fee, actions }));
  }
  // The end of the hour a height is in: what is sent again within the hour is the same, not one more. For one that
  // promised less than some hours it is a shorter part, or its promise would be stretched.
  #on(height, part = this.#hour) { return Math.ceil(height / part) * part; }
  /** What the chain says became of an owner's demand of a keeper, the worst if it made several: null, asked, kept or late. */
  async outcome(keeper) { const all = []; for await (const [, v] of (await this.#entries()).list(`ask/${keeper}/${this.#side(keeper).address}/`)) all.push(v.split(" ")[0]); return ["asked", "late", "kept"].find((x) => all.includes(x)) ?? null; }
  /** This key's word for a text, for another box to check: `vouched` there. No transaction begins as such a text does. */
  vouch(text) { return { id: this.address, publicKey: this.sdk.accountFromPrivateKey(this.key).publicKey, signature: this.sdk.signPreimage(text, this.key) }; }
  vouched(id, text, { publicKey, signature }) { try { return this.sdk.addressFromMultikey(publicKey) === id && this.sdk.verifyPreimage(text, signature, Buffer.from(publicKey, "hex").subarray(2)); } catch { return false; } }
  async balance(address = this.address, chain = this.market) {
    // An address that never had coin is not there.
    try { return Number((await this.reader.account(chain, address)).balance); } catch (e) { if (e.status === 404) return 0; throw e; }
  }
  // A keeper's money: an address for each account, so what it holds is what was paid.
  #account(id) { const key = new Uint8Array(hkdfSync("sha256", this.key, "keepsies/v1", `account ${id}`, 32)); return { key, address: this.sdk.accountFromPrivateKey(key).address }; }
  async addressFor(id) { return this.#account(id).address; }
  /** How many transactions an account's address has sent. */
  async sent(id) { return Number(await this.#nonce(this.#account(id).address)); }
  /** Moves coin from many accounts' addresses, `each` of them so much, less one fee. `till`, an account's name too, signs first: good once, at its nonce. */
  async collect(till, { each, nonce, to }) {
    const from = Object.entries(each).map(([id, n]) => ({ ...this.#account(id), n: BigInt(n) })), first = this.#account(till), sum = from.reduce((n, x) => n + x.n, -this.fee);
    const body = { ...this.tx.recordsBody({ signer: first.address, nonce: BigInt(nonce), chainPath: this.market.split("/"), actions: [], fee: 0n }), signers: [first, ...from].map((x) => x.address), accountActions: [...from.map((x) => ({ owner: x.address, delta: -x.n })), { owner: to, delta: sum }] };
    await this.#post(body, first.key, Object.fromEntries(from.map((x) => { const s = this.sdk.signTransactionBody(body, x.key); return [s.publicKey, s.signature]; })));
  }
  /** Sends what several sign: `more` has the others' signatures, by their public keys. */
  #post(body, key, more) { return this.tx.submit(this.sdk, this.node, body, key, (url, o) => { const s = this.sdk.signTransactionBody(body, key); return fetch(url, { ...o, body: JSON.stringify(this.sdk.transactionPayload({ [s.publicKey]: s.signature, ...more }, body)) }); }); }
  received(address) { return this.balance(address); }
}
