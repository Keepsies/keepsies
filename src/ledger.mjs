// What is on the chains: the list of keepers, one entry each, that only its
// keeper can write; and Hearth coin, paid by plain transfers. Uses the client
// that ships with Hearth. Nothing here says who stores what.
import { hkdfSync } from "node:crypto";
import { join } from "node:path";

const PREFIX = "keeper/";
/** A keeper's entry, or null for one that is not in order. */
export function parseEntry(id, text) {
  try {
    const { at, price, free } = JSON.parse(text);
    if (!(/^[a-z0-9]{40,2000}$/.test(at) || /^https?:$/.test(URL.parse(at)?.protocol ?? "")) || !Number.isSafeInteger(price) || price < 0 || !Number.isSafeInteger(free) || free < 0) return null;
    return { id, at, price, free };
  } catch { return null; }
}
export class Ledger {
  /** hearth: the folder of @hearthnet/hearth; node: a node's public read address; list, market: the two chains. */
  static async open({ hearth, node, list, market, key, fee = 1n }) {
    const [sdk, { reader }, tx, state, { burnAddress }] = await Promise.all(["vendor/lattice-sdk.js", "client/market.mjs", "client/tx.mjs", "client/state.mjs", "client/records.mjs"].map((f) => import(join(hearth, f))));
    return Object.assign(new Ledger(), { sdk, tx, records: state, burnAddress, node, list, market, key: new Uint8Array(key), fee, reader: reader(sdk, node), address: sdk.accountFromPrivateKey(new Uint8Array(key)).address });
  }
  async #entries() { const { state } = await this.reader.tip(this.list); return this.records.view(this.records.volumeLoader(this.reader.volumes, this.sdk.decodeDagCbor), state.generalStateCID); }
  async keepers() {
    const found = [];
    for await (const [key, value] of (await this.#entries()).list(PREFIX)) { const e = parseEntry(key.slice(PREFIX.length), value); if (e) found.push(e); }
    // What was burned in a keeper's name: the balance of an address nobody can spend from.
    return Promise.all(found.map(async (e) => ({ ...e, burned: await this.balance(this.burnAddress(this.sdk, e.id)) })));
  }
  /** Writes this keeper's entry, or takes it off the list with null. */
  async publish(entry) {
    const key = PREFIX + this.address, old = await (await this.#entries()).get(key) ?? null, now = entry && JSON.stringify(entry);
    if (old === now) return;
    await this.#send(this.list, { actions: [{ key, ...(old === null ? {} : { oldValue: old }), ...(now === null ? {} : { newValue: now }) }] });
  }
  /** Burns coin in this keeper's own name, for good. Hearth's hosts do the same, at the same address. */
  burn(amount) { return this.pay([{ to: this.burnAddress(this.sdk, this.address), amount }]); }
  /** Pays several at once: [{ to, amount }], in whole coin. */
  async pay(payments) { await this.#send(this.market, { actions: [], payments: payments.map(({ to, amount }) => ({ to, amount: BigInt(amount) })) }); }
  async #send(chain, what) {
    const { nonce } = await this.reader.account(chain, this.address);
    return this.tx.submit(this.sdk, this.node, this.tx.recordsBody({ signer: this.address, nonce, chainPath: chain.split("/"), fee: this.fee, ...what }), this.key);
  }
  async balance(address = this.address) {
    // An address that never had coin is not there.
    try { return Number((await this.reader.account(this.market, address)).balance); } catch (e) { if (e.status === 404) return 0; throw e; }
  }
  // A keeper's money: an address for each account, so what it holds is what was paid.
  async addressFor(id) { return this.sdk.accountFromPrivateKey(new Uint8Array(hkdfSync("sha256", this.key, "keepsies/v1", `account ${id}`, 32))).address; }
  received(address) { return this.balance(address); }
}
