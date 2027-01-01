// The app's side: has a release served by a few keepers, for so much a block in all. The room comes first, at each keeper's
// rate. The rest is for serving: it fetches a block from each now and then, just as a reader does, and the faster
// one is, the more of that it gets. An app whose owner keeps for others too is on one count with each of them, and sends coin only
// for the difference (count.mjs). A sponsor is the same for a release that is not its own: it brings no files. Nobody's word is taken
// for anything. A keeper that is slow gets less, whatever the reason; one that sends anything but the file is let go.
import { randomInt } from "node:crypto";
import { Count } from "./count.mjs";
import { FRESH, bill, cost, near, per, settle, signed } from "./deal.mjs";
import { draw, usualRate } from "./network.mjs";
import { base, readBlock } from "./web/loader.mjs";

const ADDRESS = /^[a-z0-9]{1,200}$/;
/**
 * What an app wants, each its own to change: how many keepers; what all of them get for a block, for room and serving, in coin or in kind, 0 to leave it to sponsors; the blocks each is paid ahead,
 * which is all that a bad one can take; the part of the fastest one's speed below which one is slow; the blocks one may be away or slow before another
 * is hired in its place, and those until it may come back; and the most to pay for a TB for a block, null for `over` times the usual.
 */
export const WANTS = { over: 2, wanted: 3, budget: 0.003, ahead: 3 * 1440, slow: 1 / 4, away: 1440, back: 7 * 1440, maxRate: null };
/** How fast a keeper gives one of a release's blocks, in bytes a second. Throws when it does not, with kind "bad" when it gives something else. */
export const timing = (sdk, cids, longest = 30_000) => async (at) => { const t = performance.now(), { length } = await readBlock(sdk, at, cids[randomInt(cids.length)], AbortSignal.timeout(longest)); return length / Math.max(1e-3, (performance.now() - t) / 1000); };

export class Patron {
  /** state: { members: { id: { url, rate, address, worth, store, serve, on, billed, at, paid, sent, speed, good } }, dropped: { id: { why, until } } }. root and bytes: the release and the room for it; for a sponsor, the room it pays for, or 0 for serving alone. measure(url): as `timing`. count: this box's with other keepers, when it keeps for others too. */
  constructor({ ledger, state, root, bytes, measure, sponsor = false, count = new Count(), not = [], log = () => {}, ...wants }) { Object.assign(this, WANTS, wants, { ledger, state, root, bytes, measure, sponsor, count, not, log, keys: new Map() }); count.buyers.push(this); }
  get members() { return this.state.value.members; }
  /** Is no buyer any more: what it had with its keepers no longer counts. */
  leave() { const i = this.count.buyers.indexOf(this); if (i >= 0) this.count.buyers.splice(i, 1); }
  get height() { return this.count.height; }
  #edit(id, f) { this.state.change((s) => { f(s.members[id]); }); }
  /** What is left with a keeper by the app's own count, what it is billed a block, and how much of that is always paid ahead. */
  credit(id) { const m = this.members[id]; if (!m) return 0; const left = m.paid - bill(m, this.height); return this.count.wallet ? left : Math.max(0, left); }
  rate(id) { const m = this.members[id]; return m ? per(m) : 0; }
  advance(id) { return this.members[id]?.paid > 0 ? this.rate(id) * this.ahead + 1 : 0; }
  /** Tells a keeper what it gets a block, for its room and for serving, and hears how things stand. */
  async #open(id, url, { store, serve }) {
    if (!this.keys.has(id)) this.keys.set(id, this.ledger.as(`web ${id}`)); const who = this.keys.get(id), body = JSON.stringify({ root: this.root, bytes: this.sponsor ? 0 : this.bytes, store, serve, ...this.count.vouch(id, who.id) });
    const r = await fetch(`${url}/open`, { method: "POST", signal: AbortSignal.timeout(20_000), headers: { authorization: signed(who, id, { method: "POST", path: "/open", body, height: this.height }) }, body }); if (!r.ok) throw new Error(`answered ${r.status}`); return r.json();
  }
  /** The same for one that is hired. */
  async #tell(id, serve) {
    const m = this.members[id], store = this.budget ? cost(this.bytes, m.rate) : 0, a = await this.#open(id, m.url, { store, serve });
    this.#settle(id); this.#edit(id, (x) => {
      Object.assign(x, { store, serve, on: !!a.good });
      // That this app owes less than it thought can be believed.
      if (near(a.height, this.height) && a.bill >= 0 && a.bill < x.billed - per(x) * Math.max(0, this.height - a.height)) x.billed = a.bill + per(x) * Math.max(0, this.height - a.height);
    });
    this.count.heard(id, a, this.height - (this.members[id].sent ?? -Infinity) > FRESH); return a;
  }
  /** Those that could be hired, in the order of the same draw as for backups, those that something is kept for here first: there it costs less coin. */
  async #others() {
    const all = await this.ledger.keepers(), most = this.maxRate ?? this.over * usualRate(all), out = this.state.value.dropped, partners = this.count.partners();
    return draw(all.filter((e) => e.web && !this.not.includes(e.id) && e.id !== this.count.wallet?.address && !this.members[e.id] && !(out[e.id] && (out[e.id].until ?? Infinity) > this.height) && !e.broken && e.rate <= most)).sort((a, b) => partners.has(b.id) - partners.has(a.id));
  }
  #floors() { return Object.values(this.members).reduce((n, m) => n + cost(this.bytes, m.rate), 0); }
  async #hire(others) {
    for (const e of others) {
      const taken = Object.values(this.members); if (taken.length >= this.wanted) break; if (this.budget && this.#floors() + cost(this.bytes, e.rate) > this.budget) { this.log(`keeper ${e.id}: the room alone costs more than is left of what there is for a block`); continue; }
      try {
        const url = base(e.web.at); if (taken.some((m) => m.url === url)) throw new Error("is at another's address"); const a = await this.#open(e.id, url, { store: 0, serve: 0 });
        if (!ADDRESS.test(a.address) || a.address === this.ledger.address || taken.some((m) => m.address === a.address)) throw new Error("gave no address of its own"); if (!(a.rate >= 0 && a.rate <= e.rate)) throw new Error("asks more than it lists");
        this.state.change((s) => { delete s.dropped[e.id]; s.members[e.id] = { url, rate: a.rate, address: a.address, worth: 0, store: 0, serve: 0, on: false, billed: 0, at: this.height, paid: 0, speed: null, good: this.height }; });
      } catch (x) { this.log(`keeper ${e.id}: ${x.message}`); }
    }
  }
  /** Writes down what the last while cost. One that serves this app under no name was good for no more than it was paid. */
  #settle(id) { this.#edit(id, (m) => { settle(m, this.height); if (!this.count.wallet) m.billed = Math.min(m.billed, m.paid); }); }
  drop(id, why, blocks) { this.log(`keeper ${id} dropped: ${why}`); this.state.change((s) => { delete s.members[id]; s.dropped[id] = { why, until: blocks ? this.height + blocks : null }; }); }
  /** What each keeper's line is worth: what the rooms leave of a block's coin, by speed. One not measured yet counts as the average. */
  split() {
    const all = Object.entries(this.members), known = all.filter(([, m]) => m.speed !== null).map(([, m]) => m.speed), usual = known.reduce((a, b) => a + b, 0) / known.length || 1, of = ([, m]) => m.speed ?? usual, sum = all.reduce((n, x) => n + of(x), 0), rest = Math.max(0, this.budget - this.#floors());
    return Object.fromEntries(all.map((x) => [x[0], rest * (sum ? of(x) / sum : 1 / all.length)]));
  }
  /** Measures each keeper, replaces those that are no use, shares a block's coin out again, and pays. To be called every few minutes, at no fixed times. */
  async round() {
    const now = this.count.height = await this.ledger.recent();
    // A keeper behind a tunnel has a new address at each start: its list entry says where it is now.
    for (const e of await this.ledger.keepers()) { const m = this.members[e.id]; if (!m || !e.web) continue; const url = base(e.web.at); if (url !== m.url && !Object.values(this.members).some((x) => x.url === url)) this.#edit(e.id, (x) => { x.url = url; }); }
    // One at a time: together they would share the app's own line, and seem slower than they are.
    for (const [id, m] of Object.entries(this.members)) try {
      const { held, served } = await this.#tell(id, m.serve);
      if (!held) continue; // it still waits for what is to pay, or for the files
      if (!served && !(this.count.left(id, this.credit(id)) > 0) && m.speed !== 0) { this.#edit(id, (x) => { x.good = now; }); continue; } // it is this app that is behind
      const speed = await this.measure(m.url); this.#edit(id, (x) => { x.speed = x.speed ? (x.speed + speed) / 2 : speed; });
    } catch (e) { this.log(`keeper ${id}: ${e.message}`); if (e.kind === "bad") this.drop(id, "sent something else than the file"); else this.#edit(id, (x) => { x.speed = 0; }); }
    const fastest = Math.max(0, ...Object.values(this.members).map((m) => m.speed ?? 0)), others = await this.#others();
    for (const [id, m] of Object.entries(this.members)) if (m.speed && m.speed >= fastest * this.slow) this.#edit(id, (x) => { x.good = now; });
      else if (now - m.good > this.away && (!m.speed || others.length)) this.drop(id, m.speed ? "slow for too long" : "away too long", this.back); // a slow one is better than none
    await this.#hire(others);
    for (const [id, worth] of Object.entries(this.split())) try { this.#edit(id, (m) => { m.worth = worth; }); await this.#tell(id, worth); } catch (e) { this.log(`keeper ${id}: ${e.message}`); }
    return this.#pay();
  }
  async #pay() {
    const there = await Promise.all(Object.entries(this.members).map(async ([id, m]) => [id, await this.ledger.received(m.address)])); this.state.change((s) => { for (const [id, n] of there) s.members[id].paid = Math.max(s.members[id].paid, n); });
    for (const id of Object.keys(this.members)) this.#settle(id);
    // One that serves nothing is sent nothing more until it does.
    const due = Object.entries(this.members).filter(([, m]) => m.speed !== 0).map(([id, m]) => ({ id, to: m.address, amount: this.count.short(id, { credit: this.credit(id), rate: per(m), ahead: this.ahead, least: this.ahead / 2 }) })).filter((x) => x.amount > 0);
    // Out of coin, what was paid before still counts, and so does what is kept in return.
    if (due.length) { try { await this.ledger.pay(due); } catch (e) { if (e.kind !== "coin") throw e; this.log(e.message); return []; } this.state.change((s) => { for (const x of due) Object.assign(s.members[x.id], { paid: s.members[x.id].paid + x.amount, sent: this.height, on: true }); }); }
    return due;
  }
}
