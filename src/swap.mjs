// This box's dealings with other keepers. Two things pass between them, each counted by itself, and neither pays for the other:
//   storage  what each keeps for the other, at the price of the one that keeps it: one bill is set against the other, and coin pays the rest;
//   service  what this one's apps find another's line to be worth, given back as a part of its own.
// Both sides of the first know the same two bills: what each keeps it sees, and what the other keeps for it, it checks.
// The second cannot be counted in bytes, as a keeper can pose as visitors, so each goes by the speed it measures.

/** What a keeper signs for an account of its own at another keeper: good there and for that account alone. */
export const oath = (at, user) => `keepsies service ${at} ${user}`;

export class Swap {
  /** wallet: this box's name as a keeper; none for one that keeps for nobody. Keeper and Host add themselves to holders, Network and Patron to buyers. */
  constructor(wallet) { Object.assign(this, { wallet, holders: [], buyers: [], said: new Map() }); }
  vouch(at, user) { return this.wallet ? { keeper: this.wallet.vouch(oath(at, user)) } : {}; }
  /** The keeper whose account this is, by its signature; null when it names none. */
  whose(keeper, user) {
    if (!keeper) return null; if (!this.wallet || keeper.id === this.wallet.address || !this.wallet.vouched(keeper.id, oath(this.wallet.address, user), keeper)) throw Object.assign(new Error("Not that keeper's."), { status: 403 });
    return keeper.id;
  }
  #given(id) { return this.holders.reduce((n, h) => n + h.keeps(id), 0); }
  #got(id) { return this.buyers.reduce((n, b) => n + b.bill(id), 0); }
  /** What of the two bills this box would set against each other. */
  nets(id) { return id ? Math.min(this.#given(id), this.#got(id)) : 0; }
  /** What the other says of the same. No more is set off than both say, so one that denies it gets nothing for nothing, and neither do we. */
  heard(id, nets) { this.said.set(id, Math.max(0, Number(nets) || 0)); }
  #off(id) { return Math.min(this.nets(id), this.said.get(id) ?? Infinity); }
  /** The part of a keeper's bill here that it pays in coin. */
  due(id) { const n = id ? this.#given(id) : 0; return n ? 1 - this.#off(id) / n : 1; }
  /** The part of this box's bill with a keeper that takes coin. */
  owes(id) { const n = this.#got(id); return n ? 1 - this.#off(id) / n : 1; }
  /** What a keeper's line is worth to this box's apps, a week. */
  service(id) { return id ? this.buyers.reduce((n, b) => n + (b.worth?.(id) ?? 0), 0) : 0; }
  /** The keepers something is kept for here. */
  partners() { return new Set(this.holders.flatMap((h) => Object.values(h.accounts).map((a) => a.keeper).filter(Boolean))); }
}
