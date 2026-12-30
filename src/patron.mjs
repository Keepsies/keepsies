// The app's side: has a release served by a few keepers, for so much coin a week in all. It fetches a block
// from each now and then, just as a reader does, and the faster one is, the more of the coin it gets: while a
// keeper's line is busy, coin is what a part of it costs. Nobody's word is taken for anything. A keeper that is
// slow gets less, whatever the reason; one that sends anything but the file is let go.
import { randomInt } from "node:crypto";
import { least } from "./host.mjs";
import { loginAt, passwordHash } from "./identity.mjs";
import { draw, usualPrice } from "./network.mjs";
import { base, readBlock } from "./web/loader.mjs";

const DAY = 24 * 3600_000, WEEK = 7 * DAY, LONGEST = 30_000, ADDRESS = /^[a-z0-9]{1,200}$/;
const SLOW = 1 / 4; // of the fastest one's speed: a reader never waits for one slower
/**
 * What an app wants, each its own to change: how many keepers; the coin for all of them in a week; the days each is paid ahead,
 * which is all that a bad one can take; and the days one may be away or slow before another is hired in its place.
 */
export const WANTS = { wanted: 3, weekly: 30, ahead: 3, away: 1 };
/** How fast a keeper gives one of a release's blocks, in bytes a second. Throws when it does not, with kind "bad" when it gives something else. */
export const timing = (sdk, root, cids) => async (at) => { const t = performance.now(), { length } = await readBlock(sdk, at, root, cids[randomInt(cids.length)], AbortSignal.timeout(LONGEST)); return length / Math.max(1e-3, (performance.now() - t) / 1000); };

export class Patron {
  /** state: { members: { id: { at, price, address, rate, paid, spent, since, speed, good } }, dropped: { id: { why, until } } }. root and bytes: the release and the room for it. measure(at): as `timing`. */
  constructor({ ledger, recoveryKey, state, root, bytes, measure, not = [], log = () => {}, now = Date.now, ...wants }) { Object.assign(this, WANTS, wants, { ledger, recoveryKey, state, root, bytes, measure, not, log, now }); }
  get members() { return this.state.value.members; }
  #edit(id, f) { this.state.change((s) => { f(s.members[id]); }); }
  #ask(id, at, path, o) { const { user, password } = loginAt(this.recoveryKey, `web ${id}`); return fetch(`${at}${path(user)}`, { ...o(user, password), signal: AbortSignal.timeout(20_000) }).then(async (r) => { if (!r.ok) throw new Error(`answered ${r.status}`); return r.json(); }); }
  /** Tells a keeper what it is paid a week. */
  #open(id, at, rate) { return this.#ask(id, at, () => "/open", (user, password) => ({ method: "POST", body: JSON.stringify({ user, hash: passwordHash(password), bytes: this.bytes, rate }) })); }
  /** Those that could be hired, in the order of the same draw as for backups. */
  async #others() {
    const all = await this.ledger.keepers(), most = 2 * usualPrice(all), out = this.state.value.dropped, now = this.now();
    return draw(all.filter((e) => e.web && !this.not.includes(e.id) && !this.members[e.id] && !(out[e.id] && (out[e.id].until ?? Infinity) > now) && !e.broken && e.price <= most));
  }
  #floors() { return Object.values(this.members).reduce((n, m) => n + least(this.bytes, m.price), 0); }
  async #hire(others) {
    for (const e of others) {
      const taken = Object.values(this.members); if (taken.length >= this.wanted) break; if (this.#floors() + least(this.bytes, e.price) > this.weekly) { this.log(`keeper ${e.id}: the room alone costs more than is left of the week's coin`); continue; }
      try {
        const at = base(e.web.at); if (taken.some((m) => m.at === at)) throw new Error("is at another's address"); const rate = Math.max(this.weekly / this.wanted, least(this.bytes, e.price)), a = await this.#open(e.id, at, rate);
        if (!ADDRESS.test(a.address) || a.address === this.ledger.address || taken.some((m) => m.address === a.address)) throw new Error("gave no address of its own"); if (!(a.price <= e.price)) throw new Error("asks more than it lists");
        const now = this.now(); this.state.change((s) => { delete s.dropped[e.id]; s.members[e.id] = { at, price: e.price, address: a.address, rate, paid: 0, spent: 0, since: now, speed: null, good: now }; });
      } catch (x) { this.log(`keeper ${e.id}: ${x.message}`); }
    }
  }
  /** What is left with a keeper, by the app's own count. */
  credit(id) { const m = this.members[id]; return m.paid - m.spent - (m.paid ? m.rate * (this.now() - m.since) / WEEK : 0); }
  #charge(id) { const now = this.now(); this.#edit(id, (m) => { if (m.paid) m.spent += m.rate * (now - m.since) / WEEK; m.since = now; }); }
  drop(id, why, days) { this.log(`keeper ${id} dropped: ${why}`); this.state.change((s) => { delete s.members[id]; s.dropped[id] = { why, until: days ? this.now() + days * DAY : null }; }); }
  /** The week's coin: the room first, and the rest by speed. One not measured yet counts as the average. */
  split() {
    const all = Object.entries(this.members), known = all.filter(([, m]) => m.speed !== null).map(([, m]) => m.speed), usual = known.reduce((a, b) => a + b, 0) / known.length || 1, of = ([, m]) => m.speed ?? usual, sum = all.reduce((n, x) => n + of(x), 0), rest = Math.max(0, this.weekly - this.#floors());
    return Object.fromEntries(all.map((x) => [x[0], least(this.bytes, x[1].price) + rest * (sum ? of(x) / sum : 1 / all.length)]));
  }
  /** Measures each keeper, replaces those that are no use, shares the coin out again, and pays. To be called every few minutes, at no fixed times. */
  async round() {
    const now = this.now();
    // One at a time: together they would share the app's own line, and seem slower than they are.
    for (const [id, m] of Object.entries(this.members)) try {
      if (!(this.credit(id) > 0) && m.speed !== 0) { this.#edit(id, (x) => { x.good = now; }); continue; } // it is this app that is behind
      const { releases } = await this.#ask(id, m.at, (user) => `/${user}/account`, (user, password) => ({ headers: { authorization: `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}` } }));
      if (!releases?.includes(this.root)) continue; // it still waits for the coin or the files
      const speed = await this.measure(m.at); this.#edit(id, (x) => { x.speed = x.speed ? (x.speed + speed) / 2 : speed; });
    } catch (e) { this.log(`keeper ${id}: ${e.message}`); if (e.kind === "bad") this.drop(id, "sent something else than the file"); else this.#edit(id, (x) => { x.speed = 0; }); }
    const fastest = Math.max(0, ...Object.values(this.members).map((m) => m.speed ?? 0)), others = await this.#others();
    for (const [id, m] of Object.entries(this.members)) if (m.speed && m.speed >= fastest * SLOW) this.#edit(id, (x) => { x.good = now; });
      else if (now - m.good > this.away * DAY && (!m.speed || others.length)) this.drop(id, m.speed ? "slow for too long" : "away too long", 7); // a slow one is better than none
    await this.#hire(others);
    for (const [id, rate] of Object.entries(this.split())) if (rate !== this.members[id].rate) try { await this.#open(id, this.members[id].at, rate); this.#charge(id); this.#edit(id, (m) => { m.rate = rate; }); } catch (e) { this.log(`keeper ${id}: ${e.message}`); }
    return this.#pay();
  }
  async #pay() {
    const there = await Promise.all(Object.entries(this.members).map(async ([id, m]) => [id, await this.ledger.received(m.address)])); this.state.change((s) => { for (const [id, n] of there) s.members[id].paid = Math.max(s.members[id].paid, n); });
    for (const id of Object.keys(this.members)) this.#charge(id);
    // One that serves nothing is owed nothing more until it does.
    const due = Object.entries(this.members).filter(([, m]) => m.speed !== 0).map(([id, m]) => ({ id, to: m.address, want: m.rate * this.ahead / 7, has: this.credit(id) })).filter((x) => x.has < x.want / 2).map(({ id, to, want, has }) => ({ id, to, amount: Math.max(1, Math.floor(want - has)) }));
    if (due.length) { await this.ledger.pay(due); this.state.change((s) => { for (const x of due) s.members[x.id].paid += x.amount; }); }
    return due;
  }
}
