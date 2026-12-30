// The owner's side: finds keepers on the list, pays them week by week after
// looking at what they hold, and replaces one that fails, asking it on the chain,
// for all to see, for what it could not show. One that is silent for longer than it promised to take is asked there at once:
// a promise to be quick is worth no more than what happens when it is broken. It pays by its own
// count, never by a keeper's word.
import { randomInt } from "node:crypto";
import { loginAt, passwordHash, sealKey } from "./identity.mjs";
import { start } from "./choices.mjs";
import { ANSWER, GRACE, HOLD, PROOF, mayKeep, mayTake, rootOf } from "./shelf.mjs";
import { Swap } from "./swap.mjs";
import { Spread, codeFor, pick } from "./spread.mjs";

const ADDRESS = /^[a-z0-9]{1,200}$/;
const DAY = 24 * 3600_000, WEEK = 7 * DAY;
/** What an owner wants of its keepers (choices.mjs), and the most to pay for a GB a week: null for `over` times what is usual. The fewer blocks a keeper promises to answer in the more it may ask, so quick ones are counted apart. */
export const WANTS = { ...start("network"), maxPrice: null };
/** What a byte takes, spread over so many keepers. */
export const times = (keepers, wanted, stretch) => { const { m, n } = codeFor(Math.max(1, keepers), wanted, stretch); return n / m; };

/**
 * An order to hire in, drawn by chance: twice the coin burned is twice the
 * chance to come next. So many false names win nothing over one, and to hold most
 * of anyone's parts takes about half of all the coin ever burned. None burned, no chance.
 */
export function draw(list, random = Math.random) {
  // The smallest of -log(u)/weight comes first with chance weight / all weights.
  return list.filter((e) => e.burned > 0).map((e) => [-Math.log(1 - random()) / e.burned, e]).sort(([a], [b]) => a - b).map(([, e]) => e);
}
/** The price that half the burned coin stands at or below. Coin buys a chance to be hired, not any price. */
export function usualPrice(list) {
  const by = list.filter((e) => e.burned > 0).sort((a, b) => a.price - b.price), half = by.reduce((n, e) => n + e.burned, 0) / 2; let sum = 0;
  for (const e of by) if ((sum += e.burned) >= half) return e.price;
  return 0;
}

export class Network {
  /** state: { members: { id: { at, price, address, since, paid, bytes, seen, held } }, disputes: { id: { terms, signed, file, block } }, dropped: { id: why } }. reach: entry's `at` to a URL. not: names never to hire, such as this box's own. swap: this box's dealings with other keepers. With it, each keeper is told which one this owner is, and what is kept for it in return costs no coin. */
  constructor({ ledger, recoveryKey, state, bytes, reach = async (at) => at, not = [], swap = new Swap(), log = () => {}, now = Date.now, ...wants }) {
    this.spread = new Spread({ keepers: () => this.keepers(), seal: sealKey(recoveryKey), log });
    Object.assign(this, WANTS, wants, { ledger, recoveryKey, state, bytes, reach, not, swap, log, now, urls: new Map() }); swap.buyers.push(this);
  }
  get members() { return this.state.value.members; }
  /** Of each file, as many parts go to quick keepers first. */
  set fast(n) { this.spread.fast = n; }
  get fast() { return this.spread.fast; }
  /** How many keepers, and so into how many parts a file is cut, and how much room those take. */
  set wanted(n) { this.spread.wanted = n; }
  get wanted() { return this.spread.wanted; }
  set stretch(n) { this.spread.stretch = n; }
  get stretch() { return this.spread.stretch; }
  times(keepers) { return times(keepers, this.wanted, this.stretch); }
  get #spare() { return 1 + this.margin / 100; }
  #list() { return this.ledger.keepers([], this); }
  /** This owner's bill with a keeper, a week, for what it was last seen to keep. */
  bill(id) { const m = this.members[id]; return m ? (m.bytes / 1e9) * m.price : 0; }
  keepers() { return Object.keys(this.members).filter((id) => this.urls.has(id)).map((id) => { const l = loginAt(this.recoveryKey, id); return { id, url: `${this.urls.get(id)}/${l.user}/`, quick: this.#quick(this.members[id]), ...l }; }); }
  #quick(x) { return x.answer <= this.quick; }
  #time(blocks) { return (blocks / this.ledger.day) * DAY; }
  async #connect(id, at) { this.urls.set(id, (await this.reach(at)).replace(/\/*$/, "")); }
  /** Finds the way to each keeper again, where the list says it is now. */
  async connect(list) { for (const [id, m] of Object.entries(this.members)) { const at = list?.find((e) => e.id === id)?.at ?? m.at; if (at !== m.at) this.state.change((s) => { s.members[id].at = at; }); if (at !== m.at || !this.urls.has(id)) await this.#connect(id, at); } }
  /** How many keepers say there is credit with them. */
  async credited() {
    return (await Promise.all(this.keepers().map((k) => this.#stands(k)))).filter((a) => a?.credit > 0).length;
  }
  /** How this owner's account stands with a keeper; null when it does not say. */
  async #stands(k) { try { const r = await fetch(`${k.url}account`, { headers: { authorization: `Basic ${Buffer.from(`${k.user}:${k.password}`).toString("base64")}` }, signal: AbortSignal.timeout(20_000) }); return r.ok ? await r.json() : null; } catch { return null; } }
  /** Opens an account of so much room with a keeper, or makes the one there is larger. */
  async #account(id, room) {
    const { user, password } = loginAt(this.recoveryKey, id), r = await fetch(`${this.urls.get(id)}/open`, { method: "POST", body: JSON.stringify({ user, hash: passwordHash(password), bytes: room, ...this.swap.vouch(id, user) }), signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`answered ${r.status}`);
    // Of the room, no more than was asked for: its word for more would keep others from being hired.
    const a = await r.json(); return { ...a, room: Math.min(Number(a.bytes) || 0, room) };
  }
  async #add(e, room) {
    await this.#connect(e.id, e.at);
    try {
      const a = await this.#account(e.id, room); if (!this.#payable(a.address)) throw new Error("gave no address of its own"); if (!(a.price <= e.price)) throw new Error("asks more than it lists"); if (!mayTake(a.answer) || a.answer > e.answer || !mayTake(a.hold) || a.hold < e.hold || !mayKeep(a.grace) || a.grace < e.grace || (a.proof ?? PROOF) > (e.proof ?? PROOF)) throw new Error("promises less than it lists");
      this.state.change((s) => { s.members[e.id] = { at: e.at, price: e.price, answer: a.answer, hold: a.hold, grace: a.grace, proof: a.proof ?? PROOF, address: a.address, room: a.room, since: this.now(), paid: 0, bytes: 0, seen: this.now(), cost: 0 }; });
    } catch (x) { this.urls.delete(e.id); throw x; }
  }
  /** An address a transaction can pay beside the others: one bad one would stop them all. */
  #payable(address) { return ADDRESS.test(address) && address !== this.ledger.address && !Object.values(this.members).some((m) => m.address === address); }
  room() { return Object.values(this.members).reduce((n, m) => n + m.room, 0); }
  /** Whether one on the list is what this owner wants, its price aside. One that can be asked for less time than it may be away could go silent and never be asked. */
  suits(e) { return !this.not.includes(e.id) && e.burned > 0 && !e.broken && e.late <= this.lateDays && e.answer <= this.slowest && e.grace >= this.kept && (e.proof ?? PROOF) <= this.proofMost && e.hold >= (this.away + 1) * this.ledger.day; }
  /** The most to pay each: `over` times what is usual among those that promise the like. So a slow one is not paid as a quick one. */
  #most(all) {
    if (this.maxPrice !== null) return () => this.maxPrice; if (!this.fast) { const n = this.over * usualPrice(all); return () => n; }
    const slow = all.filter((e) => !this.#quick(e)), quick = this.over * usualPrice(all.filter((e) => this.#quick(e))), rest = slow.some((e) => e.burned > 0) ? this.over * usualPrice(slow) : quick; return (e, first = this.#quick(e)) => (first ? quick : rest);
  }
  /** How many quick ones are still wanted. */
  short() { return Math.max(0, this.fast - Object.values(this.members).filter((m) => this.#quick(m)).length); }
  #hireable(all) { const most = this.#most(all); return all.filter((e) => this.suits(e) && !this.members[e.id] && !this.state.value.dropped[e.id] && e.price <= most(e) && e.free >= 1e6); }
  /**
   * Hires, by a draw, until there are as many keepers as parts and room for
   * `bytes`, however much that is. More data later is more keepers, or more room with
   * those there are; nothing moves.
   * Returns the bytes there is no room for.
   */
  async fill(all) {
    all ??= await this.#list(); const most = this.#most(all), drawn = draw(this.#hireable(all)), first = this.fast ? drawn.filter((e) => this.#quick(e)).slice(0, this.short()) : [];
    // The quick ones first; past those, one is hired for what it costs beside the slow.
    const list = [...first, ...drawn.filter((e) => !first.includes(e) && e.price <= most(e, false))];
    const count = () => Object.keys(this.members).length, many = Math.min(this.wanted, count() + list.length), left = () => this.bytes * this.#spare * this.times(Math.max(many, count())) - this.room();
    for (const [i, e] of list.entries()) {
      if (count() >= this.wanted && left() <= 0 && !(this.short() && this.#quick(e))) break;
      // An even share of what is left among those still to come, or all it has when it has less.
      const share = Math.max(1e6, Math.ceil(left() / Math.max(1, Math.min(this.wanted - count(), list.length - i))));
      try { await this.#add(e, Math.floor(Math.min(e.free, share))); } catch (x) { this.log(`keeper ${e.id}: ${x.message}`); }
    }
    for (const [i, [id, m]] of Object.entries(this.members).entries()) if (left() > 0 && this.urls.has(id)) try { const { room } = await this.#account(id, Math.ceil(m.room + left() / (count() - i))); if (room > m.room) this.state.change((s) => { s.members[id].room = room; }); } catch (x) { this.log(`keeper ${id}: ${x.message}`); }
    return Math.max(0, Math.round(left() / this.times(count())));
  }
  /** What a week costs at one keeper: for what it holds, or for its share of `expect` before it holds anything. */
  #week(id, expect) { const m = this.members[id]; return (Math.max(m.bytes, expect) / 1e9) * m.price * this.swap.owes(id); }
  /** What the keepers have been paid and not yet used up, and when the first of them runs out. */
  credit() {
    const all = Object.entries(this.members).map(([id, m]) => [Math.max(0, m.paid - m.cost), this.#week(id, 0), m.seen]), ends = all.filter(([, w]) => w > 0).map(([n, w, seen]) => seen + (n / w) * WEEK);
    return { credit: all.reduce((n, [c]) => n + c, 0), until: ends.length ? Math.min(...ends) : null };
  }
  /**
   * Pays each keeper that has `payEvery` less than `ahead` days left up to those days again, so about that often: each
   * payment stays on the chain. Few days are paid for more often. With too little coin, it is `leastAhead`, so that none goes unpaid meanwhile. `expect`: bytes about to go to each. */
  async pay(expect = 0) {
    try { return await this.#pay(expect, this.ahead); } catch (e) { if (e.kind !== "coin" || this.ahead <= this.leastAhead) throw e; return this.#pay(expect, this.leastAhead); }
  }
  async #pay(expect, days) {
    // What an address holds was paid, though the word of it never came back.
    const there = await Promise.all(Object.entries(this.members).map(async ([id, m]) => [id, await this.ledger.received(m.address)]));
    this.state.change((s) => { for (const [id, n] of there) s.members[id].paid = Math.max(s.members[id].paid, n); });
    // What it cost since the last look, too, for as long as it is not looked at, but not for one that is silent.
    const spent = (id, m) => m.cost + (m.silent ? 0 : this.#week(id, 0) * Math.max(0, Math.min(this.now() - m.seen, this.#every(m))) / WEEK), due = Object.entries(this.members).map(([id, m]) => ({ id, to: m.address, short: spent(id, m) + this.#week(id, expect) * Math.max(days - this.payEvery, 0.3 * days) / 7 > m.paid, amount: Math.ceil(spent(id, m) + this.#week(id, expect) * days / 7 - m.paid) })).filter((x) => x.short && x.amount > 0);
    if (due.length) { await this.ledger.pay(due); this.state.change((s) => { for (const x of due) s.members[x.id].paid += x.amount; }); }
    return due;
  }
  /** Lets a keeper go. With a root it signed, it is asked for a block of it on the chain: the one it could not show, or any. */
  drop(id, why, [file, block] = []) {
    this.log(`keeper ${id} dropped: ${why}`); this.urls.delete(id); if (!this.members[id].asked) this.#demand(id, [file, block]);
    this.state.change((s) => { delete s.members[id]; s.dropped[id] = why; });
  }
  /** Has a keeper asked on the chain. One that would not answer is asked for what it was silent about. */
  #demand(id, [file, block] = []) {
    const { held, look } = this.members[id]; if (!held) return; if (file === undefined && look) [file, block] = look[randomInt(look.length)];
    this.state.change((s) => { s.members[id].asked = true; (s.disputes ??= {})[id] = { terms: held.terms, signed: held.signed, file: file ?? randomInt(held.files), block: block ?? randomInt(2 ** 32) }; });
  }
  /** Takes each dispute a step further. To be called now and then until there are none; how many are left. */
  async press() {
    for (const [id, d] of Object.entries(this.state.value.disputes ?? {})) try { const step = await this.ledger.press(id, d, { most: this.askMost, given: this.given }); this.log(`dispute with ${id}: ${step}`); if (step === "done") this.state.change((s) => { delete s.disputes[id]; if (s.members[id]?.held) s.members[id].held.terms.height = 0; }); /* what it signed was used: it signs anew */ } catch (e) { this.log(`dispute with ${id}: ${e.message}`); }
    return Object.keys(this.state.value.disputes ?? {}).length;
  }
  /** Checks what a keeper signed for, then has it sign for all it holds now. What it could not show, or null and what it holds. */
  async #look(k, held, sample) {
    if (held) {
      // The same blocks until it answers for them: silence must not buy it easier ones.
      if (!this.members[k.id].look) { const look = pick(held.files, sample); this.state.change((s) => { s.members[k.id].look = look; }); }
      const failed = await this.spread.check(k, held, this.members[k.id].look); if (failed) return { failed };
      this.state.change((s) => { delete s.members[k.id].look; });
    }
    const { files, root, bytes } = await this.spread.shelf(k); if (!files.length && !held) return { bytes, held: null };
    // All it signed for before is still in the list, or it could not have made that root.
    if (held && (files.length < held.files || rootOf(files, held.files) !== held.root)) return { failed: [randomInt(held.files), randomInt(2 ** 32)] };
    if (this.state.value.disputes?.[k.id]) return { bytes, held }; // what it signed is on its way to the chain
    const terms = { ...await this.ledger.terms(k.id), fee: this.askFee };
    // One signed in the last quarter of a day will do: a keeper has a limit to how many are good at a time.
    if (held && held.terms.height > terms.height - this.ledger.day / 4) return { bytes, held };
    const { owner, nonce, old, fee } = terms, signed = await this.spread.sign(k, { owner, nonce, old, fee, files: files.length });
    if (!this.ledger.accepts(k.id, terms, signed, { root, files: files.length, hold: this.members[k.id].hold, answer: this.members[k.id].answer, pay: this.members[k.id].proof ?? PROOF })) throw new Error("signed something else");
    return { bytes, held: { root, files: files.length, terms, signed } };
  }
  #edit(id, f) { this.state.change((s) => { f(s.members[id]); }); }
  /** How often to look at one: no more than it promised to be there for, so that slow disks can sleep; and soon enough to see it gone while it can still be asked. */
  #every(m) { return Math.min(this.#time(m.answer ?? ANSWER), this.#time((m.hold ?? HOLD) / 4), (this.away * DAY) / 2); }
  /** Looks at every keeper, replaces those that failed, pays the rest. */
  async round({ sample = this.sample } = {}) {
    let reached = 0; const late = [];
    for (const [id, m] of Object.entries(this.members)) {
      const k = this.keepers().find((x) => x.id === id), now = this.now(); let r = null;
      if (m.held && !m.silent && !this.spread.given?.has(id) && now - m.seen < 0.9 * this.#every(m)) continue; // it may sleep
      // One that is away, or will not sign, has the same few days.
      try { r = k && await this.#look(k, m.held, sample); } catch (e) { if (e.kind === "bad") { this.drop(id, e.message); continue; } this.log(`keeper ${id}: ${e.message}`); }
      if (r) { reached++; this.spread.given?.delete(id); } else if (!m.silent) this.#edit(id, (x) => { x.silent = now; });
      if (r?.failed) { this.drop(id, "could not show what it signed for", r.failed); continue; }
      if (!r) { if (now - m.seen > Math.max(1, Math.min(this.away, m.hold / this.ledger.day - 1)) * DAY) this.drop(id, "away too long"); else if (!m.asked && m.silent && now - m.silent >= this.#time(m.answer ?? ANSWER)) late.push(id); continue; }
      if (this.swap.wallet) try { this.swap.heard(id, (await this.#account(id, m.room)).nets); } catch (e) { this.log(`keeper ${id}: ${e.message}`); }
      const owes = this.swap.owes(id); this.state.change((s) => { const x = s.members[id]; x.cost += (Math.max(x.bytes, r.bytes) / 1e9) * x.price * owes * (now - x.seen) / WEEK; Object.assign(x, { bytes: r.bytes, seen: now, held: r.held }); delete x.silent; delete x.asked; });
    }
    // Silent for longer than it promised to take: now it must answer for all to see, or its name is worth nothing. When nobody at all can be reached the fault is here.
    // Those that were not due for a look are asked how things stand, which wakes no disk.
    if (late.length && (reached || Object.keys(this.members).length === 1 || (await Promise.all(this.keepers().filter((k) => !this.members[k.id].silent).map((k) => this.#stands(k)))).some(Boolean))) for (const id of late) { this.log(`keeper ${id}: silent for longer than it promised, asked on the chain`); this.#demand(id); }
    const all = await this.#list(), often = all.find((e) => this.members[e.id] && e.late > this.lateDays);
    // One that breaks its word more often than its owner takes makes room for another, if there is one.
    if (often && this.#hireable(all).length) { this.#edit(often.id, (x) => { x.held = null; }); this.drop(often.id, "late too often"); }
    const before = Object.keys(this.members), largest = Math.max(0, ...Object.values(this.members).map((m) => m.bytes)); await this.fill(all);
    const paid = await this.pay(Object.keys(this.members).some((id) => !before.includes(id)) ? largest : 0);
    return { paid, dropped: { ...this.state.value.dropped } };
  }
  /** A new box with only the paper: asks every keeper on the list whether it holds this owner's pieces. */
  async recover() {
    const all = await this.#list(), most = this.#most(all);
    await Promise.all(all.filter((e) => !this.not.includes(e.id)).map(async (e) => {
      try {
        await this.#connect(e.id, e.at); const { user, password } = loginAt(this.recoveryKey, e.id);
        const r = await fetch(`${this.urls.get(e.id)}/${user}/account`, { headers: { authorization: `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}` }, signal: AbortSignal.timeout(20_000) });
        if (!r.ok) throw new Error("not here"); const a = await r.json(); if (!this.#payable(a.address)) throw new Error("gave no address of its own");
        // What it was paid is on the chain; what of it is left, only it can say, and that decides at most a week's pay.
        const paid = await this.ledger.received(a.address), room = Math.ceil(this.bytes * this.stretch * this.#spare / this.wanted);
        this.state.change((s) => { s.members[e.id] = { at: e.at, price: Math.max(0, Math.min(Number(a.price) || 0, e.price, most(e))), answer: mayTake(a.answer) ? a.answer : ANSWER, hold: mayTake(a.hold) ? a.hold : HOLD, grace: mayKeep(a.grace) ? a.grace : GRACE, proof: mayTake(a.proof) ? a.proof : PROOF, address: a.address, room: Math.min(Number(a.bytes) || 0, room), since: this.now(), paid, bytes: 0, seen: this.now(), cost: paid - Math.min(paid, Math.max(0, Number(a.credit) || 0)) }; });
      } catch { this.urls.delete(e.id); }
    }));
    return Object.keys(this.members).length;
  }
}
