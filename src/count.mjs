// One running count of who owes whom for each box this one deals with, in coin (NETWORK.md). All that one keeps or serves for the
// other is on it at the keeper's own price, block by block, with what was paid. Nothing is exchanged and nobody's word
// is needed: both work it out from the same signed deals, the height and the chain.

/** What a keeper signs for an account of its own at another keeper: good there and for that account alone. */
export const oath = (at, id) => `keepsies account ${at} ${id}`;

export class Count {
  /** wallet: this box's name as a keeper; none for one that keeps for nobody. limit(id): coin another may owe. Keeper and Host add themselves to holders, Network and Patron to buyers. */
  constructor(wallet, limit = () => 0) { Object.assign(this, { wallet, limit, holders: [], buyers: [], told: new Map() }); }
  #height = 0;
  /** The newest height any of them has seen. All of one count is of one moment, or a box would find itself short of what it is not. */
  get height() { return this.#height; }
  set height(h) { this.#height = Math.max(this.#height, h); }
  /** Shows another keeper that an account there is this one's: from then on there is one count. */
  vouch(at, id) { return this.wallet ? { as: this.wallet.vouch(oath(at, id)) } : {}; }
  /** The keeper whose account this is, by its signature; null when it names none. */
  whose(as, id) {
    if (!as) return null; if (!this.wallet || as.id === this.wallet.address || !this.wallet.vouched(as.id, oath(this.wallet.address, id), as)) throw Object.assign(new Error("Not that keeper's."), { status: 403 });
    return as.id;
  }
  #sum(list, what, id) { return list.reduce((n, x) => n + x[what](id), 0); }
  /** What another has with this one: its credit here, less this one's there. Below nothing, it owes. */
  stands(id) { return this.#sum(this.holders, "credit", id) - this.#sum(this.buyers, "credit", id); }
  /** How far below nothing it may go: what it may owe, and what this one pays it ahead of its own choice. */
  allows(id) { return this.limit(id) + this.#sum(this.buyers, "advance", id); }
  good(id) { return this.stands(id) > -this.allows(id); }
  /**
   * What a keeper says of this one: how far it may go there, and how it stands. One that says less than the count does, and
   * that this one went too far, denies some of what is kept for it: that much is paid in coin, and then it owes it here. `settled`: it has had time to see the last payment.
   */
  heard(id, { allows, stands, good }, settled = true) { this.told.set(id, good === false ? { allows: 0, denied: settled && this.wallet && Number.isFinite(stands) ? Math.max(0, -this.stands(id) - stands) : 0 } : { allows: Math.max(0, Number(allows) || 0), denied: 0 }); }
  /** What this one has left with a keeper. credit: that of the one deal, which is all there is to go by for a box that has no name. */
  left(id, credit) {
    const { allows = 0, denied = 0 } = this.told.get(id) ?? {}; if (!this.wallet) return credit + allows;
    // However much it denies, it is owed no more than if nothing were kept for it.
    const all = -this.stands(id); return allows + Math.max(Math.min(all, this.#sum(this.buyers, "credit", id)), all - denied);
  }
  /** Coin to send a keeper so that `ahead` blocks are paid, once fewer than `least` are; 0 for none yet. credit and rate: those of the one deal. */
  short(id, { credit, rate, ahead, least }) {
    if (!(rate > 0)) return 0; const left = this.left(id, credit);
    if (this.wallet) { rate = this.#sum(this.buyers, "rate", id); if (!this.told.get(id)?.denied) rate = Math.max(0, rate - this.#sum(this.holders, "rate", id)); }
    return left > rate * least ? 0 : Math.max(1, Math.ceil(rate * ahead - left - 1e-6));
  }
  /** The keepers something is kept for here. */
  partners() { return new Set(this.holders.flatMap((h) => Object.values(h.accounts).map((a) => a.peer).filter(Boolean))); }
}
