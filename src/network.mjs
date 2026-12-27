// The owner's side: finds keepers on the list, pays them week by week after
// looking at what they hold, and replaces one that fails. It pays by its own
// count, never by a keeper's word.
import { loginAt, passwordHash, sealKey } from "./identity.mjs";
import { MOST, Spread } from "./spread.mjs";

const DAY = 24 * 3600_000, WEEK = 7 * DAY;
export const AWAY = 3, ROOM = 2.75; // days a keeper may be away before it is replaced; room to hire for each byte, a little over the 2.5 it takes

export class Network {
  /** state: { members: { id: { at, price, address, since, paid, had, bytes, seen } }, dropped: { id: why } }. reach: entry's `at` to a URL. */
  constructor({ ledger, recoveryKey, state, maxPrice = Infinity, bytes, wanted = MOST, reach = async (at) => at, log = () => {}, now = Date.now }) {
    Object.assign(this, { ledger, recoveryKey, state, maxPrice, bytes, wanted, reach, log, now, urls: new Map() });
    this.spread = new Spread({ keepers: () => this.keepers(), seal: sealKey(recoveryKey), log });
  }
  get members() { return this.state.value.members; }
  keepers() { return Object.keys(this.members).filter((id) => this.urls.has(id)).map((id) => { const l = loginAt(this.recoveryKey, id); return { id, url: `${this.urls.get(id)}/${l.user}/`, ...l }; }); }
  async #connect(id, at) { this.urls.set(id, (await this.reach(at)).replace(/\/*$/, "")); }
  async #add(e, room) {
    await this.#connect(e.id, e.at); const { user, password } = loginAt(this.recoveryKey, e.id);
    try {
      const r = await fetch(`${this.urls.get(e.id)}/open`, { method: "POST", body: JSON.stringify({ user, hash: passwordHash(password), bytes: room }), signal: AbortSignal.timeout(20_000) });
      if (!r.ok) throw new Error(`answered ${r.status}`);
      const a = await r.json(); if (typeof a.address !== "string" || !(a.price <= e.price)) throw new Error("asks more than it lists");
      this.state.change((s) => { s.members[e.id] = { at: e.at, price: e.price, address: a.address, room: a.bytes, since: this.now(), paid: 0, had: 0, bytes: 0, seen: this.now(), cost: 0 }; });
    } catch (x) { this.urls.delete(e.id); throw x; }
  }
  room() { return Object.values(this.members).reduce((n, m) => n + m.room, 0); }
  /**
   * Hires the cheapest until there are as many keepers as parts and room for
   * `bytes`, however much that is. More data later is more keepers; nothing moves.
   * Returns the bytes there is no room for.
   */
  async fill() {
    const need = this.bytes * ROOM, list = (await this.ledger.keepers()).filter((e) => !this.members[e.id] && !this.state.value.dropped[e.id] && e.price <= this.maxPrice && e.free >= 1e6).sort((a, b) => a.price - b.price || (a.id < b.id ? -1 : 1));
    for (const e of list) {
      const count = Object.keys(this.members).length; if (count >= this.wanted && this.room() >= need) break;
      // An even share, or all it has when it has less.
      const share = Math.max(1e6, Math.ceil(need / this.wanted), count >= this.wanted ? need - this.room() : 0);
      try { await this.#add(e, Math.floor(Math.min(e.free, share))); } catch (x) { this.log(`keeper ${e.id}: ${x.message}`); }
    }
    return Math.max(0, Math.round((need - this.room()) / ROOM));
  }
  /** What a week costs at one keeper: for what it holds, or for its share of `expect` before it holds anything. */
  #week(m, expect) { return (Math.max(m.bytes, expect) / 1e9) * m.price; }
  /** Pays each keeper so that it is a week ahead. `expect`: bytes about to go to each. */
  async pay(expect = 0) {
    const due = Object.entries(this.members).map(([id, m]) => ({ id, to: m.address, amount: Math.ceil(m.cost + this.#week(m, expect) - m.paid) })).filter((x) => x.amount > 0);
    if (due.length) { await this.ledger.pay(due); this.state.change((s) => { for (const x of due) s.members[x.id].paid += x.amount; }); }
    return due;
  }
  drop(id, why) { this.log(`keeper ${id} dropped: ${why}`); this.urls.delete(id); this.state.change((s) => { delete s.members[id]; s.dropped[id] = why; }); }
  /** Looks at every keeper, replaces those that failed, pays the rest, makes missing copies again. */
  async round({ sample = 5 } = {}) {
    for (const [id, m] of Object.entries(this.members)) {
      const k = this.keepers().find((x) => x.id === id), now = this.now(); let r = null;
      try { r = k && await this.spread.audit(k, { had: m.had, sample }); } catch (e) { if (e.kind !== "unreachable") r = { ok: false, lost: "all", bad: 0 }; }
      if (r && !r.ok) { this.drop(id, r.bad ? "gave back something else" : "lost what it held"); continue; }
      if (!r) { if (now - m.seen > AWAY * DAY) this.drop(id, "away too long"); continue; }
      this.state.change((s) => { const x = s.members[id]; x.cost += (Math.max(x.bytes, r.bytes) / 1e9) * x.price * (now - x.seen) / WEEK; Object.assign(x, { had: r.pieces, bytes: r.bytes, seen: now }); });
    }
    const before = Object.keys(this.members), largest = Math.max(0, ...Object.values(this.members).map((m) => m.bytes)); await this.fill();
    const paid = await this.pay(Object.keys(this.members).some((id) => !before.includes(id)) ? largest : 0);
    return { paid, dropped: { ...this.state.value.dropped } };
  }
  /** A new box with only the paper: asks every keeper on the list whether it holds this owner's pieces. */
  async recover() {
    await Promise.all((await this.ledger.keepers()).map(async (e) => {
      try {
        await this.#connect(e.id, e.at); const { user, password } = loginAt(this.recoveryKey, e.id);
        const r = await fetch(`${this.urls.get(e.id)}/${user}/account`, { headers: { authorization: `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}` }, signal: AbortSignal.timeout(20_000) });
        if (!r.ok) throw new Error("not here"); const a = await r.json();
        this.state.change((s) => { s.members[e.id] = { at: e.at, price: a.price, address: a.address, room: a.bytes, since: this.now(), paid: 0, had: 0, bytes: 0, seen: this.now(), cost: 0 }; });
      } catch { this.urls.delete(e.id); }
    }));
    return Object.keys(this.members).length;
  }
}
