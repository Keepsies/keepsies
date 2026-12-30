// The app's side: hires keepers to serve a release, and pays each a little ahead. A keeper says how much
// it served and the app's own pages say how much they got from it. Neither can be proven: a keeper can pose as
// readers, and readers can lie. So a claim that stands out ends the hiring, and
// all anyone can take is what was paid ahead, with a limit to each week.
import { loginAt, passwordHash } from "./identity.mjs";
import { draw, usualPrice } from "./network.mjs";
import { base } from "./web/loader.mjs";

const DAY = 24 * 3600_000, WEEK = 7 * DAY, ADDRESS = /^[a-z0-9]{1,200}$/;
/**
 * What an app wants, each its own to change: how many keepers; the coin each is paid ahead, which is what one that lies can take;
 * the most coin for one in a week; how many times what the pages got a keeper may say it sent; days one may be away; and the most
 * to pay for a GB served, null for twice the usual.
 */
export const WANTS = { wanted: 3, ahead: 10, week: 100, slack: 1.25, away: 1, maxPrice: null };
const middle = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];

export class Patron {
  /** state: { members: { id: { at, keep, price, address, since, paid, claimed, reported, seen, pays } }, dropped: { id: why } }. look(url): throws unless a keeper gives a block of the release as it is. */
  constructor({ ledger, recoveryKey, state, bytes, look = async () => {}, not = [], log = () => {}, now = Date.now, ...wants }) { Object.assign(this, WANTS, wants, { ledger, recoveryKey, state, bytes, look, not, log, now }); }
  get members() { return this.state.value.members; }
  #login(id) { return loginAt(this.recoveryKey, `web ${id}`); }
  #edit(id, f) { this.state.change((s) => { f(s.members[id]); }); }
  /** Hires by the same draw as for backups, until there are enough. How many there are. */
  async hire() {
    const all = (await this.ledger.keepers()).filter((e) => e.web), most = this.maxPrice ?? 2 * usualPrice(all.map((e) => ({ price: e.web.price, burned: e.burned }))), mostKept = 2 * usualPrice(all);
    for (const e of draw(all.filter((e) => !this.not.includes(e.id) && !this.members[e.id] && !this.state.value.dropped[e.id] && !e.broken && e.web.price <= most && e.price <= mostKept))) {
      if (Object.keys(this.members).length >= this.wanted) break;
      try {
        // Two names at one address would be paid twice for the same bytes.
        const at = base(e.web.at), taken = Object.values(this.members); if (taken.some((m) => m.at === at)) throw new Error("is at another's address");
        const { user, password } = this.#login(e.id), r = await fetch(`${at}/open`, { method: "POST", body: JSON.stringify({ user, hash: passwordHash(password), bytes: this.bytes }), signal: AbortSignal.timeout(20_000) }); if (!r.ok) throw new Error(`answered ${r.status}`);
        const a = await r.json(); if (!ADDRESS.test(a.address) || a.address === this.ledger.address || taken.some((m) => m.address === a.address)) throw new Error("gave no address of its own"); if (!(a.price <= e.web.price && a.keep <= e.price)) throw new Error("asks more than it lists");
        this.state.change((s) => { s.members[e.id] = { at, keep: e.price, price: e.web.price, address: a.address, since: this.now(), paid: 0, claimed: 0, reported: 0, seen: this.now(), pays: [] }; });
      } catch (x) { this.log(`keeper ${e.id}: ${x.message}`); }
    }
    return Object.keys(this.members).length;
  }
  /** What a page got, by keeper: { address: bytes }. From anyone at all, so it is only ever compared. */
  report(got) {
    const seen = Object.entries(got ?? {}).filter(([, n]) => Number.isSafeInteger(n) && n > 0).flatMap(([at, n]) => Object.keys(this.members).filter((id) => this.members[id].at === at).map((id) => [id, n]));
    if (seen.length) this.state.change((s) => { for (const [id, n] of seen) s.members[id].reported += n; });
  }
  /** What is left with a keeper, by the app's own count of the room and the keeper's claim of what it sent. */
  credit(id) { const m = this.members[id]; return m.paid - (this.bytes / 1e9) * m.keep * (this.now() - m.since) / WEEK - (m.claimed / 1e9) * m.price; }
  /**
   * Those who claim too much. Some of what is sent is never reported: bots, closed pages. That falls on all keepers alike, so with three
   * or more to compare, the middle one says how much is usual. Half of what is paid ahead is let pass, for good: a few readers say little.
   */
  liars() {
    const all = Object.entries(this.members), known = all.filter(([, m]) => m.reported > 0).map(([, m]) => m.claimed / m.reported), usual = known.length >= 3 ? Math.max(1, middle(known)) : 1;
    return all.filter(([, m]) => ((m.claimed - this.slack * usual * m.reported) / 1e9) * m.price > this.ahead / 2).map(([id]) => id);
  }
  drop(id, why) { this.log(`keeper ${id} dropped: ${why}`); this.state.change((s) => { delete s.members[id]; s.dropped[id] = why; }); }
  /** Asks each keeper what it served, lets go those that lie or are gone, hires others, and pays. To be called every few minutes. */
  async round() {
    await Promise.all(Object.entries(this.members).map(async ([id, m]) => {
      try {
        const { user, password } = this.#login(id), r = await fetch(`${m.at}/${user}/account`, { headers: { authorization: `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}` }, signal: AbortSignal.timeout(20_000) }); if (!r.ok) throw new Error(`answered ${r.status}`);
        const { served, releases } = await r.json(); if (!Number.isSafeInteger(served) || served < 0) throw new Error("does not say what it served"); this.#edit(id, (x) => { x.claimed = Math.max(x.claimed, served); });
        if (releases?.length && this.credit(id) > 0) await this.look(m.at); this.#edit(id, (x) => { x.seen = this.now(); });
      } catch (e) { this.log(`keeper ${id}: ${e.message}`); if (this.now() - m.seen > this.away * DAY) this.drop(id, "away too long"); }
    }));
    // With no reports at all nothing can be told: nobody is let go, and nobody is paid for traffic nobody saw.
    const silent = Object.keys(this.members).length > 0 && Object.values(this.members).every((m) => !m.reported), liars = this.liars(); if (silent && liars.length) this.log("no page reports what it got, so keepers cannot be checked"); else for (const id of liars) this.drop(id, "claims more than it can have served");
    await this.hire(); return this.#pay(silent ? liars : []);
  }
  async #pay(except) {
    const there = await Promise.all(Object.entries(this.members).map(async ([id, m]) => [id, await this.ledger.received(m.address)])), now = this.now();
    this.state.change((s) => { for (const [id, n] of there) { const m = s.members[id]; m.paid = Math.max(m.paid, n); m.pays = m.pays.filter(([t]) => now - t < WEEK); } });
    const due = Object.entries(this.members).filter(([id]) => !except.includes(id) && this.credit(id) < this.ahead / 2).map(([id, m]) => ({ id, to: m.address, amount: Math.floor(Math.min(this.ahead - this.credit(id), this.week - m.pays.reduce((n, [, x]) => n + x, 0))) })).filter((x) => x.amount > 0);
    // Written down before it is sent: a payment whose answer was lost must still count against the week.
    if (due.length) { this.state.change((s) => { for (const x of due) s.members[x.id].pays.push([now, x.amount]); }); await this.ledger.pay(due); this.state.change((s) => { for (const x of due) s.members[x.id].paid += x.amount; }); }
    return due;
  }
}
