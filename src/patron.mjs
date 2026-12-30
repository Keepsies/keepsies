// The app's side: has a release served by a few keepers, for so much a week in all. The room comes first, at each keeper's
// price. The rest is for serving: it fetches a block from each now and then, just as a reader does, and the faster
// one is, the more of that it gets. An app whose owner keeps for others too gives either in return where it can, and coin only
// for the difference (swap.mjs). A sponsor is the same for a release that is not its own: it brings no files. Nobody's word is taken
// for anything. A keeper that is slow gets less, whatever the reason; one that sends anything but the file is let go.
import { randomInt } from "node:crypto";
import { least } from "./host.mjs";
import { loginAt, passwordHash } from "./identity.mjs";
import { draw, usualPrice } from "./network.mjs";
import { Swap } from "./swap.mjs";
import { base, readBlock } from "./web/loader.mjs";

const DAY = 24 * 3600_000, WEEK = 7 * DAY, ADDRESS = /^[a-z0-9]{1,200}$/;
/**
 * What an app wants, each its own to change: how many keepers; what all of them get in a week, for room and serving, in coin or in return, 0 to leave it to sponsors; the days each is paid ahead,
 * which is all that a bad one can take; the part of the fastest one's speed below which one is slow; the days one may be away or slow before another
 * is hired in its place, and the days until it may come back; and the most to pay for a GB a week, null for `over` times the usual.
 */
export const WANTS = { over: 2, wanted: 3, weekly: 30, ahead: 3, slow: 1 / 4, away: 1, back: 7, maxPrice: null };
/** How fast a keeper gives one of a release's blocks, in bytes a second. Throws when it does not, with kind "bad" when it gives something else. */
export const timing = (sdk, root, cids, longest = 30_000) => async (at) => { const t = performance.now(), { length } = await readBlock(sdk, at, root, cids[randomInt(cids.length)], AbortSignal.timeout(longest)); return length / Math.max(1e-3, (performance.now() - t) / 1000); };

export class Patron {
  /** state: { members: { id: { at, price, address, worth, store, serve, service, paid, spent, since, speed, good } }, dropped: { id: { why, until } } }. root and bytes: the release and the room for it; for a sponsor, the room it pays for, or 0 for serving alone. measure(at): as `timing`. swap: this box's dealings with other keepers, when it keeps for others too. */
  constructor({ ledger, recoveryKey, state, root, bytes, measure, sponsor = false, swap = new Swap(), not = [], log = () => {}, now = Date.now, ...wants }) { Object.assign(this, WANTS, wants, { ledger, recoveryKey, state, root, bytes, measure, sponsor, swap, not, log, now }); swap.buyers.push(this); }
  get members() { return this.state.value.members; }
  #edit(id, f) { this.state.change((s) => { f(s.members[id]); }); }
  /** What a keeper's line is worth to this app, a week. One that serves nothing is worth nothing. */
  worth(id) { const m = this.members[id]; return m && m.speed !== 0 ? m.worth : 0; }
  /** This app's bill for its room with a keeper, a week. One that is away has its day, as storage goes: a short fault must not cost anyone's files. */
  bill(id) { const m = this.members[id]; return m && !this.sponsor ? least(this.bytes, m.price) : 0; }
  /** Tells a keeper what coin it gets a week, for its room and for serving, and hears how things stand. */
  async #open(id, at, { store, serve }) {
    const { user, password } = loginAt(this.recoveryKey, `web ${id}`), r = await fetch(`${at}/open`, { method: "POST", signal: AbortSignal.timeout(20_000), body: JSON.stringify({ user, hash: passwordHash(password), root: this.root, bytes: this.sponsor ? 0 : this.bytes, store, serve, ...this.swap.vouch(id, user) }) });
    if (!r.ok) throw new Error(`answered ${r.status}`); const a = await r.json(); return { ...a, service: Math.max(0, Number(a.service) || 0) };
  }
  /** The same for one that is hired. The room takes coin only for what is not kept for it in return. */
  async #tell(id, serve) {
    const m = this.members[id], store = this.weekly ? least(this.bytes, m.price) * (this.sponsor ? 1 : this.swap.owes(id)) : 0, a = await this.#open(id, m.at, { store, serve });
    this.swap.heard(id, a.nets); if (store !== m.store || serve !== m.serve) this.#charge(id); this.#edit(id, (x) => { Object.assign(x, { store, serve, service: a.service }); }); return a;
  }
  /** Those that could be hired, in the order of the same draw as for backups, those that something is kept for here first: there it costs less coin. */
  async #others() {
    const all = await this.ledger.keepers(), most = this.maxPrice ?? this.over * usualPrice(all), out = this.state.value.dropped, now = this.now(), partners = this.swap.partners();
    return draw(all.filter((e) => e.web && !this.not.includes(e.id) && e.id !== this.swap.wallet?.address && !this.members[e.id] && !(out[e.id] && (out[e.id].until ?? Infinity) > now) && !e.broken && e.price <= most)).sort((a, b) => partners.has(b.id) - partners.has(a.id));
  }
  #floors() { return Object.values(this.members).reduce((n, m) => n + least(this.bytes, m.price), 0); }
  async #hire(others) {
    for (const e of others) {
      const taken = Object.values(this.members); if (taken.length >= this.wanted) break; if (this.weekly && this.#floors() + least(this.bytes, e.price) > this.weekly) { this.log(`keeper ${e.id}: the room alone costs more than is left of the week's coin`); continue; }
      try {
        const at = base(e.web.at); if (taken.some((m) => m.at === at)) throw new Error("is at another's address"); const a = await this.#open(e.id, at, { store: 0, serve: 0 });
        if (!ADDRESS.test(a.address) || a.address === this.ledger.address || taken.some((m) => m.address === a.address)) throw new Error("gave no address of its own"); if (!(a.price >= 0 && a.price <= e.price)) throw new Error("asks more than it lists");
        const now = this.now(); this.state.change((s) => { delete s.dropped[e.id]; s.members[e.id] = { at, price: a.price, address: a.address, worth: 0, store: 0, serve: 0, service: a.service, paid: 0, spent: 0, since: now, speed: null, good: now }; });
      } catch (x) { this.log(`keeper ${e.id}: ${x.message}`); }
    }
  }
  /** What is left with a keeper, by the app's own count. */
  credit(id) { const m = this.members[id]; return Math.max(0, m.paid - m.spent - (m.store + m.serve) * (this.now() - m.since) / WEEK); }
  #charge(id) { const now = this.now(); this.#edit(id, (m) => { if (m.paid) m.spent = Math.min(m.paid, m.spent + (m.store + m.serve) * (now - m.since) / WEEK); m.since = now; }); }
  drop(id, why, days) { this.log(`keeper ${id} dropped: ${why}`); this.state.change((s) => { delete s.members[id]; s.dropped[id] = { why, until: days ? this.now() + days * DAY : null }; }); }
  /** What each keeper's line is worth: what the rooms leave of the week, by speed. One not measured yet counts as the average. */
  split() {
    const all = Object.entries(this.members), known = all.filter(([, m]) => m.speed !== null).map(([, m]) => m.speed), usual = known.reduce((a, b) => a + b, 0) / known.length || 1, of = ([, m]) => m.speed ?? usual, sum = all.reduce((n, x) => n + of(x), 0), rest = Math.max(0, this.weekly - this.#floors());
    return Object.fromEntries(all.map((x) => [x[0], rest * (sum ? of(x) / sum : 1 / all.length)]));
  }
  /** Measures each keeper, replaces those that are no use, shares the week's worth out again, and pays. To be called every few minutes, at no fixed times. */
  async round() {
    const now = this.now();
    // One at a time: together they would share the app's own line, and seem slower than they are.
    for (const [id, m] of Object.entries(this.members)) try {
      const { held, served } = await this.#tell(id, m.serve);
      if (!held) continue; // it still waits for what is to pay, or for the files
      if (!served && !(this.credit(id) > 0) && m.speed !== 0) { this.#edit(id, (x) => { x.good = now; }); continue; } // it is this app that is behind
      const speed = await this.measure(m.at); this.#edit(id, (x) => { x.speed = x.speed ? (x.speed + speed) / 2 : speed; });
    } catch (e) { this.log(`keeper ${id}: ${e.message}`); if (e.kind === "bad") this.drop(id, "sent something else than the file"); else this.#edit(id, (x) => { x.speed = 0; }); }
    const fastest = Math.max(0, ...Object.values(this.members).map((m) => m.speed ?? 0)), others = await this.#others();
    for (const [id, m] of Object.entries(this.members)) if (m.speed && m.speed >= fastest * this.slow) this.#edit(id, (x) => { x.good = now; });
      else if (now - m.good > this.away * DAY && (!m.speed || others.length)) this.drop(id, m.speed ? "slow for too long" : "away too long", this.back); // a slow one is better than none
    await this.#hire(others);
    for (const [id, worth] of Object.entries(this.split())) try {
      this.#edit(id, (m) => { m.worth = worth; }); await this.#tell(id, Math.max(0, worth - this.members[id].service));
    } catch (e) { this.log(`keeper ${id}: ${e.message}`); }
    return this.#pay();
  }
  async #pay() {
    const there = await Promise.all(Object.entries(this.members).map(async ([id, m]) => [id, await this.ledger.received(m.address)])); this.state.change((s) => { for (const [id, n] of there) s.members[id].paid = Math.max(s.members[id].paid, n); });
    for (const id of Object.keys(this.members)) this.#charge(id);
    // One that serves nothing is owed nothing more until it does.
    const due = Object.entries(this.members).filter(([, m]) => m.speed !== 0).map(([id, m]) => ({ id, to: m.address, want: (m.store + m.serve) * this.ahead / 7, has: this.credit(id) })).filter((x) => x.has < x.want / 2).map(({ id, to, want, has }) => ({ id, to, amount: Math.max(1, Math.floor(want - has)) }));
    // Out of coin, what was paid before still counts, and so does what is given in return.
    if (due.length) { try { await this.ledger.pay(due); } catch (e) { if (e.kind !== "coin") throw e; this.log(e.message); return []; } this.state.change((s) => { for (const x of due) s.members[x.id].paid += x.amount; }); }
    return due;
  }
}
