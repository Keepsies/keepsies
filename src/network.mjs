// The owner's side: finds keepers on the list, makes a deal for room with each (NETWORK.md), pays them some blocks ahead,
// looks at what they hold, and replaces one that fails, asking it on the chain,
// for all to see, for what it could not show. One that is silent for longer than it promised to take is asked there at once:
// a promise to be quick is worth no more than what happens when it is broken. It pays by its own
// count, never by a keeper's word.
import { createHmac, randomInt } from "node:crypto";
import { start } from "./choices.mjs";
import { Count } from "./count.mjs";
import { FRESH, asker, bill, cost, dealText, mark, near, per, plain, settle, signed } from "./deal.mjs";
import { orderKey, sealKey } from "./identity.mjs";
import { PROOF, mayTake, rootOf } from "./shelf.mjs";
import { Spread, codeFor, pick } from "./spread.mjs";

const ADDRESS = /^[a-z0-9]{1,200}$/, LEAST = 1e6; // bytes of the smallest room
/** What an owner wants of its keepers (choices.mjs), and the most to pay for a TB for a block: null for `over` times what is usual. The fewer blocks a keeper promises to answer in the more it may ask, so quick ones are counted apart. */
export const WANTS = { ...start("network"), maxRate: null };
/** What a byte takes, spread over so many keepers. */
export const times = (keepers, wanted, stretch) => { const { m, n } = codeFor(Math.max(1, keepers), wanted, stretch); return n / m; };

/**
 * An order to hire in, drawn by chance: twice the coin burned is twice the
 * chance to come next. So many false names win nothing over one, and to hold most
 * of anyone's parts takes about half of all the coin ever burned. None burned, no chance.
 * chance: a number from 0 to 1 for each.
 */
export function draw(list, chance = Math.random) {
  // The smallest of -log(u)/weight comes first with chance weight / all weights.
  return list.filter((e) => e.burned > 0).map((e) => [-Math.log(1 - chance(e.id)) / e.burned, e]).sort(([a], [b]) => a - b).map(([, e]) => e);
}
/**
 * One chance for each name, always the same for this key, that nobody else can know. Drawn anew for each place that falls free, names that never leave would
 * fill them all in time, as each place is another try. So a name has one try with an owner, and another costs coin burned again.
 */
export const fixed = (key) => (id) => createHmac("sha256", key).update(id).digest().readUIntBE(0, 6) / 2 ** 48;
/** The rate that half the burned coin stands at or below. Coin buys a chance to be hired, not any price. */
export function usualRate(list) {
  const by = list.filter((e) => e.burned > 0).sort((a, b) => a.rate - b.rate), half = by.reduce((n, e) => n + e.burned, 0) / 2; let sum = 0;
  for (const e of by) if ((sum += e.burned) >= half) return e.rate;
  return 0;
}

export class Network {
  /** state: { members: { id: { at, deal, since, paid, sent, bytes, seen, held } }, disputes: { id: { terms, signed, file, block } }, dropped: { id: why }, back: { id: height } }; back: from when one that was let go may be hired again; deal: as its keeper signed it, with what was billed. reach: entry's `at` to a URL. not: names never to hire, such as this box's own. count: this box's with the keepers it knows by name. With it each keeper is told which one this owner is, and what is kept for it in return costs no coin. */
  constructor({ ledger, recoveryKey, machine = 0, state, bytes, reach = async (at) => at, not = [], count = new Count(), log = () => {}, ...wants }) {
    this.spread = new Spread({ keepers: () => this.keepers(), known: () => new Set([this.members, this.state.value.dropped, this.state.value.left ?? {}].flatMap(Object.keys)).size, seal: sealKey(recoveryKey, machine), log });
    Object.assign(this, WANTS, wants, { chance: fixed(orderKey(recoveryKey, machine)), ledger, state, bytes, reach, not, log, urls: new Map() }); this.count = count;
    this.spread.noted = (id, part) => { if (this.members[id]) this.#edit(id, (m) => { m.part = part; }); };
  }
  #count; #keys = new Map();
  get count() { return this.#count; }
  /** What keepers said of it before is still so after a restart. */
  set count(c) { if (c === this.#count) return; if (this.#count) this.#count.buyers.splice(this.#count.buyers.indexOf(this), 1); this.#count = c; c.buyers.push(this); for (const [id, m] of Object.entries(this.state?.value.members ?? {})) if (m.allows) c.heard(id, m); }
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
  get height() { return this.count.height; }
  async #now() { this.count.height = await this.ledger.recent(); return this.height; }
  /** This owner's key for a keeper: its account there. */
  #who(id) { if (!this.#keys.has(id)) this.#keys.set(id, this.ledger.as(id)); return this.#keys.get(id); }
  /** What time it is, by blocks: what is left of the credit goes by it. */
  async clock() { await this.#now(); }
  /** What is left of what a keeper was paid, what it is owed a block, and how much of that is always paid ahead: this side of the count. */
  credit(id) { const m = this.members[id]; return m ? m.paid - bill(m.deal, this.height) : 0; }
  rate(id) { const m = this.members[id]; return m ? per(m.deal) : 0; }
  advance(id) { return this.members[id]?.paid > 0 ? this.rate(id) * this.ahead + 1 : 0; }
  keepers() { return Object.keys(this.members).filter((id) => this.urls.has(id)).map((id) => { const who = this.#who(id); return { id, url: `${this.urls.get(id)}/${who.id}/`, quick: this.#quick(this.members[id].deal), who, height: () => this.#now() }; }); }
  #quick(x) { return x.answer <= this.quick; }
  async #connect(id, at) { this.urls.set(id, (await this.reach(at)).replace(/\/*$/, "")); }
  /** Finds the way to each keeper again, where the list says it is now. */
  async connect(list) { for (const [id, m] of Object.entries(this.members)) { const at = list?.find((e) => e.id === id)?.at ?? m.at; if (at !== m.at) this.state.change((s) => { s.members[id].at = at; }); if (at !== m.at || !this.urls.has(id)) await this.#connect(id, at); } }
  /** How many keepers would take something now. */
  async credited() { return (await Promise.all(Object.keys(this.members).map((id) => this.#stands(id)))).filter((a) => a?.held && a.good).length; }
  /** Shows those that were paid their deal, so that they begin. */
  async show() { await Promise.all(Object.entries(this.members).filter(([, m]) => m.deal.on === false && m.paid).map(([id]) => this.#stands(id))); }
  /** Asks a keeper something, signed. */
  async ask(id, path, q) {
    if (!this.urls.has(id)) throw new Error("cannot be reached"); const method = q ? "POST" : "GET", body = q && JSON.stringify(q);
    const r = await fetch(this.urls.get(id) + path, { method, body, headers: { authorization: signed(this.#who(id), id, { method, path, body, height: await this.#now() }) }, signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw Object.assign(new Error(`answered ${r.status}`), { status: r.status }); return r.json();
  }
  /** Shows a keeper the deal, and asks for more room when `room` is said: how things stand there; null when it does not say. */
  async #stands(id, room) {
    const { deal } = this.members[id]; let a;
    try { a = await this.ask(id, "/open", { deal: plain(deal), ...(room && { room }), ...this.count.vouch(id, this.#who(id).id) }); } catch (e) {
      this.log(`keeper ${id}: ${e.message}`); if (!this.members[id]) return null; // let go while this was asked
      // An offer that is over, or whose room went to another: there is no deal, and nothing it could be asked for. One that was paid for it is not asked again, or it could take coin for an offer every hour.
      if (deal.on === false && [400, 507].includes(e.status)) { if (this.members[id].paid > 0) this.drop(id, "was paid and then had no room"); else { this.urls.delete(id); this.state.change((s) => { delete s.members[id]; (s.left ??= {})[id] = true; }); } } return null;
    }
    if (!this.members[id]) return null; const now = this.height, its = a.deal ?? {}, at = near(its.at, now) ? its.at : now;
    this.#edit(id, (m) => {
      const d = m.deal; if (a.held && d.on === false) { d.on = true; d.at = at; }
      if (room && its.room > d.room && its.room <= room && this.#signed(id, its)) { settle(d, at); d.room = its.room; }
      // That this owner owes less than it thought can be believed.
      if (d.on && near(a.height, now) && a.height >= d.at && a.bill >= 0 && a.bill < bill(d, a.height)) { d.billed = a.bill; d.at = a.height; }
      m.allows = Math.max(0, Number(a.allows) || 0);
    });
    this.count.heard(id, a, now - (this.members[id].sent ?? -Infinity) > FRESH); return a;
  }
  #signed(id, d) { return this.ledger.vouched(id, dealText(id, d), d.sig ?? {}); }
  /** Whether a keeper says it holds nothing of this owner's. Asked so that nothing changes there: to ask for room would make an old account's larger, and use up what was paid for it. */
  async #isNew(e) { try { await this.#connect(e.id, e.at); await this.ask(e.id, `/${this.#who(e.id).id}/account`); return false; } catch (x) { return x.status === 404; } finally { if (!this.members[e.id]) this.urls.delete(e.id); } }
  /** Makes a deal with one on the list. It begins once it is paid, or at once with one that owes this box as much. */
  async #add(e, room) {
    await this.#connect(e.id, e.at);
    try {
      const a = await this.ask(e.id, "/open", { room, ...this.count.vouch(e.id, this.#who(e.id).id) }), d = a.deal; if (a.held && this.state.value.dropped[e.id]) throw new Error("still has the account from before it was let go"); /* or the time it was away would be billed */ if (a.held) return await this.#take(e, a, Infinity);
      if (!this.#payable(d.address)) throw new Error("gave no address of its own"); if (!(d.rate >= 0 && d.rate <= e.rate)) throw new Error("asks more than it lists"); if (!mayTake(d.answer) || d.answer > e.answer || !mayTake(d.hold) || d.hold < e.hold || !mayTake(d.proof) || d.proof > e.proof) throw new Error("promises less than it lists");
      if (d.id !== this.#who(e.id).id || d.room !== room || !this.#signed(e.id, d)) throw new Error("signed something else");
      this.state.change((s) => { delete s.dropped[e.id]; delete s.back?.[e.id]; s.members[e.id] = { at: e.at, deal: { ...plain(d), billed: 0, on: false }, since: this.height, paid: 0, bytes: 0, seen: this.height }; });
    } catch (x) { this.urls.delete(e.id); throw x; }
    if (this.count.wallet) await this.#stands(e.id);
  }
  /** An address a transaction can pay beside the others: one bad one would stop them all. */
  #payable(address) { return ADDRESS.test(address) && address !== this.ledger.address && !Object.values(this.members).some((m) => m.deal.address === address); }
  room() { return Object.values(this.members).reduce((n, m) => n + m.deal.room, 0); }
  /** Whether one on the list is what this owner wants, its price aside. One that can be asked for less time than it may be away could go silent and never be asked. */
  suits(e) { return !this.not.includes(e.id) && e.burned > 0 && !e.broken && e.late <= this.lateDays && e.answer <= this.slowest && e.proof <= this.proofMost && e.hold >= Math.max(this.kept, this.away + this.ledger.day); }
  /** The most to pay each: `over` times what is usual among those that promise the like. So a slow one is not paid as a quick one. */
  #most(all) {
    if (this.maxRate !== null) return () => this.maxRate; if (!this.fast) { const n = this.over * usualRate(all); return () => n; }
    const slow = all.filter((e) => !this.#quick(e)), quick = this.over * usualRate(all.filter((e) => this.#quick(e))), rest = slow.some((e) => e.burned > 0) ? this.over * usualRate(slow) : quick; return (e, first = this.#quick(e)) => (first ? quick : rest);
  }
  /** How many quick ones are still wanted. */
  short() { return Math.max(0, this.fast - Object.values(this.members).filter((m) => this.#quick(m.deal)).length); }
  #hireable(all) { const most = this.#most(all); return all.filter((e) => this.suits(e) && !this.members[e.id] && (!this.state.value.dropped[e.id] || this.state.value.back?.[e.id] <= this.height) && e.rate <= most(e) && e.free >= LEAST); }
  /**
   * Hires, in its own order, until there are as many keepers as parts and room for
   * `bytes`, however much that is. More data later is more keepers, or more room with
   * those there are; nothing moves.
   * Returns the bytes there is no room for.
   */
  async fill(all) {
    all ??= await this.#list(); let free = this.#hireable(all); if (this.apart?.()) { const fresh = await Promise.all(free.map((e) => this.#isNew(e))); free = free.filter((_, i) => fresh[i]); }
    const most = this.#most(all), drawn = draw(free, this.chance), first = this.fast ? drawn.filter((e) => this.#quick(e)).slice(0, this.short()) : [];
    // The quick ones first; past those, one is hired for what it costs beside the slow.
    const list = [...first, ...drawn.filter((e) => !first.includes(e) && e.rate <= most(e, false))];
    const count = () => Object.keys(this.members).length, many = Math.min(this.wanted, count() + list.length), left = () => this.bytes * this.#spare * this.times(Math.max(many, count())) - this.room();
    for (const [i, e] of list.entries()) {
      if (count() >= this.wanted && left() <= 0 && !(this.short() && this.#quick(e))) break;
      // An even share of what is left among those still to come, or all it has when it has less.
      const share = Math.max(LEAST, Math.ceil(left() / Math.max(1, Math.min(this.wanted - count(), list.length - i))));
      try { await this.#add(e, Math.floor(Math.min(e.free, share))); } catch (x) { this.log(`keeper ${e.id}: ${x.message}`); }
    }
    for (const [i, [id, m]] of Object.entries(this.members).entries()) if (left() > 0 && m.deal.on && this.urls.has(id)) await this.#stands(id, Math.ceil(m.deal.room + left() / (count() - i)));
    return Math.max(0, Math.round(left() / this.times(count())));
  }
  /** What the keepers have been paid and not yet used up, what they cost a block, and the blocks until the first of them runs out. */
  left() {
    const all = Object.keys(this.members).map((id) => [Math.max(0, this.credit(id)), this.rate(id)]), ends = all.filter(([, r]) => r > 0).map(([n, r]) => n / r);
    return { credit: all.reduce((n, [c]) => n + c, 0), cost: all.reduce((n, [, r]) => n + r, 0), blocks: ends.length ? Math.min(...ends) : null };
  }
  /**
   * Pays each keeper that has `payEvery` less than `ahead` blocks left up to those again, so about that often: each
   * payment stays on the chain. Few blocks are paid for more often. One that is silent is sent nothing.
   * With too little coin for that it is `leastAhead`. With too little for that too, all that keep something already are paid for as many blocks as the coin
   * lasts for all of them, before any that was only just hired: a few paid in full would leave too few to go on. It then still says what it is short of.
   */
  async pay() {
    // What an address holds was paid, though the word of it never came back.
    await this.#now(); const there = await Promise.all(Object.entries(this.members).map(async ([id, m]) => [id, await this.ledger.received(m.deal.address)])), last = Math.min(this.ahead, this.leastAhead);
    this.state.change((s) => { for (const [id, n] of there) if (s.members[id]) s.members[id].paid = Math.max(s.members[id].paid, n); });
    let short; for (const ahead of new Set([this.ahead, last])) try { return await this.#send(this.#due(ahead)); } catch (e) { if (e.kind !== "coin") throw e; short = e; }
    const sum = (list) => list.reduce((n, x) => n + x.amount, 0), fee = short.need - sum(this.#due(last)), coin = short.has - fee;
    let who = Object.keys(this.members).filter((id) => this.members[id].bytes > 0), blocks = 0, paid = []; const fewest = (who.length >> 1) + 1, some = (ahead) => this.#due(ahead).filter((x) => who.includes(x.id));
    for (;;) {
      for (let most = last; blocks < most;) { const n = Math.ceil((blocks + most) / 2); if (sum(some(n)) <= coin) blocks = n; else most = n - 1; }
      // Not one block for all: the one that takes most, as it is owed for long, is left out, while there are enough without it to know what is there.
      const most = some(1).sort((a, b) => b.amount - a.amount)[0]; if (blocks || !most || who.length <= fewest) break; who = who.filter((id) => id !== most.id);
    }
    // What was paid before still counts when this fails: then it is only short of coin, as it was.
    if (blocks) try { paid = await this.#send(some(blocks)); } catch (e) { this.log(`paying for less time: ${e.message}`); }
    const rest = this.#due(last), need = sum(rest) + fee; if (!rest.length) return paid; // those paid for less time are not due again yet
    throw Object.assign(short, { paid, need, message: `It takes ${need} coin and there is ${short.has - (paid.length && sum(paid) + fee)}.` });
  }
  /** What each is to be sent so that `ahead` blocks are paid: [{ id, to, amount }]. */
  #due(ahead) {
    const least = Math.max(ahead - this.payEvery, 0.3 * ahead);
    return Object.entries(this.members).filter(([, m]) => !m.silent && !m.owes).map(([id, m]) => ({ id, to: m.deal.address, amount: this.count.short(id, { credit: this.credit(id), rate: this.rate(id), ahead, least }) })).filter((x) => x.amount > 0);
  }
  async #send(due) {
    if (due.length) { await this.ledger.pay(due); this.state.change((s) => { for (const x of due) if (s.members[x.id]) { s.members[x.id].paid += x.amount; s.members[x.id].sent = this.height; } }); }
    return due;
  }
  /**
   * Lets a keeper go. With a root it signed, it is asked for a block of it on the chain: the one it could not show, or any.
   * back: whether it may be hired again, after as long as this owner wants things kept, whatever the keeper promised. For one that was only away: were it out for good, in time only names that are never away would be left.
   */
  drop(id, why, [file, block] = [], back = false) {
    this.log(`keeper ${id} dropped: ${why}`); this.urls.delete(id); if (!this.members[id].asked) this.#demand(id, [file, block]);
    this.state.change((s) => { delete s.members[id]; s.dropped[id] = why; if (back) (s.back ??= {})[id] = this.height + this.kept; else delete s.back?.[id]; });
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
    const { files, root, bytes, parts: there } = await this.spread.shelf(k); if (!files.length && !held) return { bytes, there, held: null };
    // All it signed for before is still in the list, or it could not have made that root.
    if (held && (files.length < held.files || rootOf(files, held.files) !== held.root)) return { failed: [randomInt(held.files), randomInt(2 ** 32)] };
    if (this.state.value.disputes?.[k.id]) return { bytes, there, held }; // what it signed is on its way to the chain
    const terms = { ...await this.ledger.terms(k.id), fee: this.askFee };
    // One signed in the last quarter of a day will do: a keeper has a limit to how many are good at a time.
    if (held && held.terms.height > terms.height - this.ledger.day / 4) return { bytes, there, held };
    const { owner, nonce, old, fee } = terms, { hold, answer, proof } = this.members[k.id].deal; let word;
    // Behind with its pay, this owner gets no new promise. The old one is good for as long as it says.
    try { word = await this.spread.sign(k, { owner, nonce, old, fee, files: files.length }); } catch (e) { if (e.kind === "unpaid") return { bytes, there, held, unsigned: true }; throw e; }
    if (!this.ledger.accepts(k.id, terms, word, { root, files: files.length, hold, answer, pay: proof })) throw new Error("signed something else");
    return { bytes, there, held: { root, files: files.length, terms, signed: word } };
  }
  /**
   * Whether a keeper does what it is paid for: it signs for what it lists, and of what it was asked to take, one part is looked for in its list. One that will not sign, or lacks
   * the part though it has the room, is sent no coin until it does, and is offered the part again, each time after twice as long. It may have been away, or not have seen a
   * payment yet, and this owner's own machine may have been off: so it is let go when it still does not after `away` blocks, or when its pay runs out, and was asked `tries` times.
   */
  async #does(k, { bytes, there, unsigned }) {
    const { id } = k, { owes, part = owes?.part, deal } = this.members[id], now = this.height, paid = this.count.left(id, this.credit(id)) > 0, { since = now, last = since, tries = 0 } = owes ?? {};
    this.spread.asked.delete(id); if (this.members[id].part) this.#edit(id, (m) => { delete m.part; });
    const it = owes?.part ?? part, lacks = it && !there.has(it.path) && (bytes + it.size) * this.#spare <= deal.room;
    if (!(lacks || unsigned) || (!paid && tries < this.tries)) { if (owes) this.#edit(id, (m) => { delete m.owes; }); return true; }
    const over = !paid || now - since > this.away; if (over && tries >= this.tries && (!paid || last - since > this.away)) return false;
    const due = now - since >= 2 * (last - since) || (over && last - since <= this.away);
    this.#edit(id, (m) => { m.owes = { since, last: due ? now : last, tries: tries + (due ? 1 : 0), ...(lacks && { part: it }) }; });
    if (due && lacks) try { if (!await this.spread.offer(k, it) && this.members[id]?.owes) this.#edit(id, (m) => { delete m.owes.part; }); } catch (e) { this.log(`keeper ${id}: does not take a part that has room there: ${e.message}`); }
    return true;
  }
  #edit(id, f) { this.state.change((s) => { f(s.members[id]); }); }
  /** How often to look at one: no more than it promised to be there for, so that slow disks can sleep; and soon enough to see it gone while it can still be asked. */
  #every({ deal }) { return Math.min(deal.answer, deal.hold / 4, this.away / 2); }
  /** Looks at every keeper, replaces those that failed, pays the rest. */
  async round({ sample = this.sample } = {}) {
    let reached = 0; const late = [], now = await this.#now();
    for (const [id, m] of Object.entries(this.members)) {
      const k = this.keepers().find((x) => x.id === id); let r = null;
      if (m.held && !m.silent && !m.owes && !m.part && now - m.seen < 0.9 * this.#every(m)) continue; // it may sleep
      // One that is away, or will not sign, or was paid and does not begin, has the same few days.
      try {
        const a = k && await this.#stands(id); if (!this.members[id]) continue;
        if (a) r = this.members[id].deal.on ? await this.#look(k, m.held, sample) : m.paid && now - (m.sent ?? 0) > FRESH ? null : { bytes: 0, held: null };
      } catch (e) { if (e.kind === "bad") { this.drop(id, e.message); continue; } this.log(`keeper ${id}: ${e.message}`); }
      if (r) reached++; else if (!m.silent) this.#edit(id, (x) => { x.silent = now; });
      if (r?.failed) { this.drop(id, "could not show what it signed for", r.failed); continue; }
      if (!r) { if (now - m.seen > Math.max(1, Math.min(this.away, m.deal.hold - this.ledger.day))) this.drop(id, "away too long", [], !!m.held); /* one that never signed for anything answers to nobody for that */ else if (!m.asked && m.silent && now - m.silent >= m.deal.answer) late.push(id); continue; }
      if (r.there && !await this.#does(k, r)) { this.drop(id, "does not do what it is paid for"); continue; } if (!this.members[id]) continue;
      this.#edit(id, (x) => { Object.assign(x, { bytes: r.bytes, seen: now, held: r.held }); delete x.silent; delete x.asked; });
    }
    // Silent for longer than it promised to take: now it must answer for all to see, or its name is worth nothing. When nobody at all can be reached the fault is here.
    // Those that were not due for a look are asked how things stand, which wakes no disk.
    if (late.length && (reached || Object.keys(this.members).length === 1 || (await Promise.all(this.keepers().filter((k) => !this.members[k.id].silent).map((k) => this.#stands(k.id)))).some(Boolean))) for (const id of late) { this.log(`keeper ${id}: silent for longer than it promised, asked on the chain`); this.#demand(id); }
    const all = await this.#list(), often = all.find((e) => this.members[e.id] && e.late > this.lateDays);
    // One that breaks its word more often than its owner takes makes room for another, if there is one.
    if (often && this.#hireable(all).length) { this.#edit(often.id, (x) => { x.held = null; }); this.drop(often.id, "late too often", [], true); }
    await this.fill(all); const paid = await this.pay();
    return { paid, dropped: { ...this.state.value.dropped } };
  }
  /** What this owner once asked of a keeper, by its own signature under it, or null. */
  #said(id, { header, body } = {}) {
    try {
      const height = Number(header.split(" ")[3]), who = asker({ address: id, vouched: (...x) => this.ledger.vouched(...x) }, header, { method: "POST", path: "/open", mark: mark(body), height }), { room, deal } = JSON.parse(body);
      return who === this.#who(id).id ? { ...plain(deal), room: room ?? deal.room } : null;
    } catch { return null; }
  }
  /** Takes up a deal that is there already. What was paid is on the chain, and what was agreed is under this owner's own signature. What is left of it only the keeper can say, and that decides no more than it could have billed. */
  async #take(e, { deal, credit, word }, most) {
    if (!this.#payable(deal?.address)) throw new Error("gave no address of its own"); const now = await this.#now(), paid = await this.ledger.received(deal.address), said = this.#said(e.id, word), share = Math.ceil((this.bytes * this.stretch * this.#spare) / this.wanted);
    const d = said ?? { ...plain(deal), room: Math.min(Number(deal.room) || 0, share), rate: Math.max(0, Math.min(Number(deal.rate) || 0, e.rate, most)), answer: mayTake(deal.answer) ? deal.answer : e.answer, hold: mayTake(deal.hold) ? deal.hold : e.hold, proof: mayTake(deal.proof) ? deal.proof : PROOF };
    const left = Math.min(paid, Math.max(said ? -cost(d.room, d.rate) * (d.hold + d.answer) : 0, Number(credit) || 0));
    this.state.change((s) => { s.members[e.id] = { at: e.at, deal: { ...d, address: deal.address, at: now, billed: paid - left, on: true }, since: now, paid, bytes: 0, seen: now }; });
  }
  /** A new box with only the paper: asks every keeper on the list whether it holds this owner's pieces. */
  recover() { return this.seeking ??= this.#recover().finally(() => { this.seeking = null; }); } // one at a time: a second would forget the way to those the first just took
  async #recover() {
    const all = await this.#list(), most = this.#most(all), own = this.apart?.() && this.begun?.(); await this.#now(); // one that began anew takes back only those that were its own
    await Promise.all(all.filter((e) => !this.not.includes(e.id) && (!own || this.state.value.dropped[e.id]) && !this.members[e.id]).map(async (e) => {
      try { await this.#connect(e.id, e.at); await this.#take(e, await this.ask(e.id, `/${this.#who(e.id).id}/account`), most(e)); } catch { this.urls.delete(e.id); }
    }));
    return Object.keys(this.members).length;
  }
}
