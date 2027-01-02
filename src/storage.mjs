// This box on the storage network, both ways: it hires keepers for its own
// backups and pays them, and it keeps for others and is paid. All its coin and
// keys come from the recovery key; nothing here runs before there is one.
import { once } from "node:events";
import { existsSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";
import { Host } from "./host.mjs";
import { Publisher } from "./publisher.mjs";
import { Store } from "./files.mjs";
import { coinKey, keeperKey, nameKey } from "./identity.mjs";
import { Count } from "./count.mjs";
import { Keeper } from "./keeper.mjs";
import { Ledger } from "./ledger.mjs";
import { Network, WANTS, times, usualRate } from "./network.mjs";
import { cost as costOf } from "./deal.mjs";
import { BackupError } from "./backup.mjs";
import { beginning } from "./repository.mjs";
import { codeFor } from "./spread.mjs";

const MINUTE = 60_000, HOUR = 60 * MINUTE;
export const MARKET = process.env.MARKET ?? "Nexus/keepsies", KINDLING = process.env.KINDLING ?? "Nexus/kindling";

export class Storage {
  /** node: the public read address of this box's node, and read its port; files(sdk): a Pinned on that node, for public files, when there is one; open: makes a Ledger. */
  constructor({ data, settings, state, door, node, read, files = null, hearth = process.env.HEARTH ?? "/usr/local/lib/node_modules/@hearthnet/hearth", program, as, log = () => {}, open = Ledger.open, day, blockMs, every = 5000 }) {
    Object.assign(this, { data, settings, state, door, log, every, read, files, sdk: join(hearth, "vendor/lattice-sdk.js"), make: (key) => open({ hearth, node, market: MARKET, kindling: KINDLING, key, day, blockMs }), seen: {}, at: {}, need: 0, mines: false, why: () => "", alone: new Count() });
    this.members = new Store(join(data, "box/network.json"), { members: {}, disputes: {}, dropped: {} });
    this.keeper = new Keeper({ dir: join(data, "keep"), settings, state: new Store(join(data, "keeper.json"), { accounts: {} }), program, as, log });
  }
  get on() { return this.settings.value.places.some((p) => p.kind === "network"); }
  get offer() { return this.keeper.offer; }
  /** With its name told there is one count with each keeper; without, each deal stands alone. */
  get #one() { return this.settings.value.known ? this.keeper.count : this.alone; }
  #wants() { return Object.fromEntries(Object.keys(WANTS).map((k) => [k, this.settings.value[k]])); }
  /** The owner changed what it wants. */
  wants() { if (this.network) Object.assign(this.network, this.#wants(), { count: this.#one }); }
  #network(state, ledger, key, count, not = []) {
    return new Network({ ledger, recoveryKey: key, machine: this.settings.value.machine ?? 0, state, ...this.#wants(), bytes: 1e6, reach: (at) => this.door.way(at), not: [this.earner.address, ...not], count, log: this.log });
  }
  /** Every way out that is in use. */
  #doors() { this.door.only([...Object.values(this.network.members), ...Object.values(this.before?.network.members ?? {})].map((m) => m.at)); }
  /** This machine took the place of a lost one and began, or is to begin, without its backup. Not so once those that keep that one have joined. */
  get anew() { const { old } = this.state.value; return !!old && !old.joined && (!old.backups || !!old.apart); }
  /** It has a backup of its own on the network. */
  get begun() { const { places } = this.state.value; return this.settings.value.places.some((p) => p.kind === "network" && places[p.id]?.made); }
  /** Opens the wallets, once there is a key to open them with. */
  async open() {
    const { recoveryKey: key, keyConfirmed } = this.settings.value; if (this.network || !key || !keyConfirmed) return;
    // Two wallets: a keeper's address is public, and need not say whose backups are whose.
    const n = this.settings.value.machine ?? 0; this.purse = await this.make(coinKey(key, n)); this.earner = await this.make(keeperKey(key, n)); this.namer = await this.make(nameKey(key, n)); this.keeper.money = this.keeper.count.wallet = this.earner;
    if (!this.stopped) await this.keeper.start(); await this.#files(); const network = this.#network(this.members, this.purse, key, this.#one); await network.connect(null); network.spread.keepUnsent(join(this.data, "unsent")); network.spread.aside = () => { const of = (k) => this.#places(this.state.value).flatMap((p) => p[k] ?? []); return { old: of("old"), gone: of("gone") }; };
    this.server = network.spread.listener().listen(0, "127.0.0.1"); await once(this.server, "listening"); network.apart = () => this.anew; network.begun = () => this.begun; this.network = network;
  }
  /** Public files, both ways: what this box's node holds and serves for apps, and what this box has published. */
  async #files() {
    if (!this.files || !existsSync(this.sdk)) return; const sdk = await import(this.sdk), node = this.files(sdk), s = () => this.settings.value;
    this.host = new Host({ settings: this.settings, state: new Store(join(this.data, "web.json"), { accounts: {}, releases: {} }), money: this.earner, node, read: this.read, count: this.keeper.count, log: this.log }); this.asked = this.host.listener(); // nothing is asked of the node here: it starts after this
    this.publisher = new Publisher({ state: new Store(join(this.data, "box/releases.json"), { releases: {} }), node, sdk, ledger: this.purse, count: this.#one, not: [this.earner.address], log: this.log,
      wants: () => ({ wanted: s().mirrors, ahead: s().paidAhead, slow: s().slowPart / 100, away: s().awayFor, back: s().backAfter, over: s().over, maxRate: s().maxRate }) });
  }
  /** What the network reaches for public files: the keeper's side of them once there is one, and through it this box's node. */
  web() { return http.createServer((q, r) => { if (this.asked && this.host.offer.on) this.asked.emit("request", q, r); else r.writeHead(503).end(); }); }
  /** Where restic finds the network, from here. */
  get url() { return `http://127.0.0.1:${this.server?.address().port ?? 9}/`; }
  /** Every minute, once the node has caught up. Nothing here waits for a backup, or a long one would leave keepers unpaid. */
  async tick(now = Date.now()) {
    await this.open(); if (!this.network || this.ticking) return; this.ticking = true;
    const part = async (name, f) => { try { await f(); delete this.seen[name]; if (name === "keeping") this.poor = false; } catch (e) { if (name === "keeping") this.poor = e.kind === "coin"; if (this.seen[name] !== e.message) this.log(`${name}: ${e.message}`); this.seen[name] = e.message; if (name === "network") this.wrong = e.kind; } };
    try {
      await part("coin", () => this.#count(now));
      if (!this.seen.coin) await part("name", () => this.#name(now));
      if (this.offer.on || this.keeper.listed || Object.keys(this.keeper.accounts).length || Object.keys(this.host?.accounts ?? {}).length) await part("keeping", () => this.#keep(now)); else delete this.seen.keeping;
      // At no fixed times: a keeper that knew when it is looked at could be fast just then.
      if (Object.keys(this.publisher?.releases ?? {}).length && now >= (this.at.look ?? 0)) await part("publishing", async () => { this.at.look = now + this.settings.value.lookEvery * MINUTE * (0.5 + Math.random()); await this.publisher.round(); });
      if (this.on && !this.settings.value.started && Object.keys(this.network.members).length) await part("clock", () => this.network.clock());
      if (this.before) await part("clock", () => this.before.network.clock());
      if (this.on && this.settings.value.started) await part("network", async () => {
        await this.network.show();
        if (Object.keys(this.members.value.disputes).length) await this.network.press();
        if (now - (this.at.round ?? 0) >= HOUR && Object.keys(this.network.members).length) try { await this.#round(now); this.need = 0; this.unpaid = false; } catch (e) { if (e.kind === "coin") this.unpaid = true; if (e.kind !== "coin" || !this.earns) throw e; this.need = e.need ?? 0; } // it is being earned
      });
      if (!this.seen.coin && !this.seen.network) this.#clock(now);
    } finally { this.ticking = false; }
  }
  async #count(now) {
    const c = { coin: await this.purse.balance(), earned: await this.earner.balance(), kindling: await this.earner.balance(this.earner.address, this.earner.kindling) };
    const was = this.counted; this.counted = c; // whether or not the list can be read
    // Its own burn or a new entry shows at once.
    if (now - (this.at.list ?? 0) >= 10 * MINUTE || c.kindling !== was?.kindling) { this.list = await this.purse.keepers([this.earner.address], this.settings.value); this.at.list = now; }
  }
  async #keep(now) {
    const { keeper, earner } = this;
    await keeper.tick(); await keeper.watch(); const web = this.host?.offer; if (web?.on || Object.keys(this.host?.accounts ?? {}).length) await this.host.tick();
    if (this.offer.on && await earner.balance() < this.offer.lend / 4 && await this.purse.balance() > 2 * this.offer.lend && now - (this.at.lent ?? 0) >= HOUR) { this.at.lent = now; await this.purse.pay([{ to: earner.address, amount: this.offer.lend }]); return; }
    const at = this.settings.value.address || this.door.ticket; if (this.offer.on && !at) throw new Error("This machine is still connecting to the internet.");
    const entry = this.offer.on ? { at, rate: this.offer.rate, free: Math.floor(keeper.free() / 1e9) * 1e9, ...keeper.promises(), ...(web?.on && web.at && { web: { at: web.at } }) } : null, what = JSON.stringify(entry && { ...entry, free: 0 });
    if (this.at.what !== what || now - this.at.listed >= HOUR) { await earner.publish(entry); this.at.what = what; this.at.listed = now; this.at.list = 0; keeper.listed = !!entry; }
    else { const to = await earner.balance() < this.offer.fees ? earner.address : this.purse.address; await keeper.collect(to); await this.host?.collect(to); }
  }
  /** Bytes there are to keep: what the keepers hold of it, or what is about to be sent. */
  #size(bytes = this.state.value.weight ?? 0, again = 0) { const held = Object.values(this.network.members).reduce((n, m) => n + m.bytes, 0) / this.network.times(Object.keys(this.network.members).length); return Math.max(1e6, bytes, held + again); } // what is left of a file that is lost takes its room still
  /** One at a time: two would hire twice. */
  #round(now = Date.now(), bytes, again) {
    const r = (this.rounding ?? Promise.resolve()).catch(() => {}).then(async () => {
      const { network } = this; this.at.round = now; this.wants(); network.bytes = this.#size(bytes, again); await network.connect(this.list);
      let paid; try { ({ paid } = await network.round()); } catch (e) { ({ paid } = e); throw e; } finally { // short of coin, some were paid and some hired all the same
        if (paid?.length) this.at.paid = now; this.#doors();
      }
    });
    this.rounding = r; return r;
  }
  /** Makes contracts with the keepers for what they were just sent. Short of coin or not: what was paid before counts, and the next round says so. */
  async agree() { if (this.network) try { await this.#round(); } catch (e) { this.log(`contracts: ${e.message}`); } }
  /** Whether this machine mines the coin its own backup is short of: it has a node (`mines`, said by the box), and its owner lets it. */
  get earns() { return !!this.mines && this.on && this.settings.value.started && this.settings.value.workThreads > 0; }
  /**
   * Coin to mine for, 0 when there is enough: what the last payment that failed would have taken, and enough to last as long as its owner wants to be warned before.
   * A backup's cost is what its keepers take for a block, or will by what it weighs and what is usual.
   */
  short() {
    if (!this.earns || this.counted?.coin === undefined) return 0;
    const { cost = 0, credit = 0 } = this.network?.left() ?? {}, { usual, times } = this.cost(), { ahead, low } = this.settings.value, each = cost || costOf((this.state.value.weight ?? 0) * times, usual);
    return Math.max(0, this.need - this.counted.coin, Math.floor(each * Math.max(ahead, low) - credit - this.counted.coin));
  }
  /** Whether this machine works for its name: its owner pressed Share, which says so, and there is room that nobody took. */
  get names() { return !!this.mines && this.offer.on && !!this.offer.forName && this.offer.nameThreads > 0 && this.keeper.free() >= 1e9; } // the list says free room in GB
  /**
   * What the miner is to work for now, as Runner.mine takes it: first the coin a backup is short of, whatever the hours, then a name. allowed: it may, by the hours and the switch;
   * ready: its chains are up to date; own: its owner mines, and what that brings is the owner's.
   */
  work(allowed, ready = true, own = false) {
    const short = ready && this.short(), address = this.purse?.address; this.working = !short && ready && allowed && !own && this.names;
    return short ? { chain: MARKET, threads: this.settings.value.workThreads, address } : this.working ? { chain: KINDLING, threads: this.offer.nameThreads, address } : null;
  }
  /** Where the kindling it finds goes: to a wallet of the name's own while it works for that, so that nothing of its owner's is ever burned. */
  get finds() { return (this.working ? this.namer : this.earner)?.address; }
  /** Burns what the name's wallet holds, in the keeper's name, once an hour at most. */
  async #name(now) {
    if (!this.offer.on || now - (this.at.burned ?? -Infinity) < HOUR) return;
    const amount = await this.namer.balance(this.namer.address, this.namer.kindling) - Number(this.namer.fee ?? 1); if (amount < 1) return;
    await this.namer.burn(amount, this.earner.address); this.at.burned = now; this.at.list = 0;
  }
  /** Whether a backup waits for coin that is being earned. */
  get #waits() { return this.settings.value.places.some(({ id }) => this.state.value.places[id]?.error?.kind === "earning"); }
  /**
   * How long it has been short, and by how little at best, kept over restarts. Looked at last in a tick: before the height is known, what the keepers were paid
   * seems not used up yet. And not while a payment is on its way: it is with the keepers already and not yet gone from the purse.
   * With no backup waiting, being short by less than ever starts it again: a reserve may take its time to fill. Coin that comes in slower than it goes does not.
   */
  #clock(now) {
    if (now - (this.at.paid ?? -Infinity) < this.settings.value.payWait * MINUTE) return;
    const { shortSince = null, shortLeast = null } = this.state.value, n = this.short(), better = !this.#waits && shortLeast !== null && n < shortLeast;
    const since = n ? (better ? now : shortSince ?? now) : null, least = n ? Math.min(n, shortLeast ?? n) : null;
    if (since !== shortSince || least !== shortLeast) this.state.change((s) => { s.shortSince = since; s.shortLeast = least; });
  }
  /** It has been short for longer than its owner lets a trouble that may pass go untold. */
  late(now = Date.now()) { const { shortSince } = this.state.value; return this.earns && !!shortSince && now - shortSince >= this.settings.value.tellAfter * 24 * HOUR; }
  /** Before a backup: enough keepers, each paid, and each having seen it. */
  async ready(bytes, step = () => {}, { again = 0, wait = this.settings.value.payWait * MINUTE, every = this.every } = {}) {
    await this.open(); const { network } = this;
    if (!Object.keys(network.members).length) { step("looking for the machines that keep it"); await this.find(); }
    // Short of coin, what was paid before still counts: a backup goes on for as long as there is credit.
    this.need = 0; let short; const paying = async (f) => { try { await f(); this.unpaid = false; } catch (e) { if (e.kind !== "coin") throw e; this.need = e.need ?? 0; if (this.earns && !this.state.value.shortSince) this.state.change((s) => { s.shortSince = Date.now(); }); short = this.earns ? new BackupError("earning", "This machine is earning what this backup costs, with a little work of its own. You pay nothing. It often takes minutes, and can take hours when many earn at once. The backup then starts by itself; nothing is needed from you.") : new BackupError("coin", `Not enough coin for the network. ${e.message}`); } };
    step("choosing machines to keep it"); await paying(() => this.#round(Date.now(), bytes, again));
    const count = Object.keys(network.members).length, { begin } = network; if (count < begin) throw new BackupError("few", this.begun ? `Only ${count} ${count === 1 ? "machine" : "machines"} can keep your backup now and it takes ${begin}, so nothing new is sent.` : `Your backup on the network has not begun: it takes ${begin} machines, and ${count || "none"} ${count === 1 ? "is" : "are"} free yet.`);
    step("waiting for the payment to arrive");
    const enough = Math.max(codeFor(count, network.wanted, network.stretch).enough, (count >> 1) + 1); // with half of them silent, what is there cannot be told
    if (short && await network.credited() < enough) throw short;
    for (const end = Date.now() + wait; await network.credited() < enough;) { if (Date.now() >= end) throw new BackupError("unpaid", "What was paid for your backup has not arrived yet."); await new Promise((r) => setTimeout(r, every)); }
  }
  /** Begins this machine's backup on the network, the same each time, so that one begun twice is still one. */
  begin() { const { recoveryKey, machine } = this.settings.value; return this.network.spread.begin(beginning(recoveryKey, machine ?? 0)); }
  /** Asks every keeper whether it holds pieces of this owner's: how many do. */
  async find() { await this.open(); const was = new Set(Object.keys(this.network.members)), n = await this.network.recover();
    // More that keep it were found: what was set aside as lost may be with them.
    if (Object.keys(this.network.members).some((id) => !was.has(id)) && this.#places(this.state.value).some((p) => p.old)) this.state.change((s) => { for (const p of this.#places(s)) { if (p.old) { p.look = true; p.lost ??= { at: Date.now() }; } delete p.old; delete p.gone; } });
    if (n && this.anew && !this.begun) { this.closeApart(); this.state.change((s) => { delete s.old.apart; s.old.joined = true; }); } // it goes on from the old one
    this.#doors(); return n;
  }
  /**
   * The backup of a machine this one took the place of, when this one had to begin anew without it: to be read beside its own. Those that keep it are no keepers of this
   * machine, get no coin from it and are given nothing, so a few of them that are back cannot harm what is well. { place, close, network } or null, and then in `before`.
   */
  async apart() {
    await this.open(); this.closeApart(); const held = { value: { members: {}, disputes: {}, dropped: {} }, change(f) { f(this.value); } };
    const network = this.#network(held, this.purse, this.settings.value.recoveryKey, undefined, [...Object.keys(this.network.members), ...Object.keys(this.network.state.value.dropped)]); if (!await network.recover()) return null;
    // All of what it lists must be whole, or restic would ask for the rest for a quarter of an hour.
    const left = (await Promise.all(["snapshots", "index"].map(async (type) => (await network.spread.list(type)).map((x) => [type, x.name])))).flat();
    await Promise.all(Array.from({ length: 16 }, async () => { for (let x; (x = left.pop());) try { await network.spread.get(...x); } catch { left.length = 0; throw new Error("Too few of the machines that keep it are back."); } }));
    const server = network.spread.listener().listen(0, "127.0.0.1"); await once(server, "listening"); const close = () => { server.closeAllConnections(); server.close(); }; if (this.stopped) { close(); return null; }
    this.before = { network, close, place: { id: "before", kind: "before", name: "The machine before this one", url: `http://127.0.0.1:${server.address().port}/` } }; this.#doors(); return this.before;
  }
  closeApart() { this.before?.close(); this.before = null; }
  /** Who keeps the backup, and how files are cut for them: what a count is good for. */
  get #kept() { const { wanted, stretch } = this.settings.value; return JSON.stringify([Object.keys(this.network?.members ?? {}).sort(), wanted, stretch]); }
  /** Whether the parts are to be counted and made again: they never were for those that keep them now, or some found no place. Tried again after an hour, then two, and so on to a day; at once when others keep them. */
  get mend() {
    if (!this.network || !(this.begun || Object.values(this.network.members).some((m) => m.held)) || !Object.keys(this.network.members).length) return false;
    const { of, short } = this.state.value.parts ?? {}, now = this.#kept; return (of !== now || short > 0) && (this.at.mended !== now || Date.now() >= this.at.again);
  }
  /** Makes lost parts again. A long job, so the box runs it between others. */
  async repair() {
    const of = this.#kept; this.tries = this.at.mended === of ? this.tries + 1 : 0; Object.assign(this.at, { mended: of, again: Date.now() + Math.min(24, 2 ** this.tries) * HOUR });
    const { made, short, silent, without, whole, broken, bears } = await this.network.spread.repair(), was = this.state.value.parts ?? { whole: 0, broken: 0 };
    // Fewer whole files than there were, or more that are not: whether a backup needs those is for restic to say, in a check that is due at once.
    const doubt = !silent && (whole < was.whole || broken > was.broken), at = Date.now();
    // Machines at home sleep: what was counted with more of them awake still holds while the same ones keep it.
    const last = this.state.value.parts, keep = silent && last?.of === of && last.bears !== null && last.bears >= (bears ?? 0);
    this.state.change((s) => { s.parts = { of, short, bears: keep ? last.bears : bears, without: keep ? last.without : without, at, whole: silent ? was.whole : whole, broken: silent ? was.broken : broken, doubt: doubt ? at : was.doubt ?? 0 }; if (doubt) for (const p of this.#places(s)) { p.checked = 0; p.checkTried = 0; } });
    return { made, short };
  }
  /** What is noted of the backups on the network. */
  #places(state) { return this.settings.value.places.filter((p) => p.kind === "network" && state.places[p.id]).map((p) => state.places[p.id]); }
  /** How many more of its keepers may fail at once, whichever they are, with all of the backup still there: as last counted, no more than what was sent since bears, and less those that failed since. Null while that is not known. */
  get bears() { const { of, bears = null, doubt = 0 } = this.state.value.parts ?? {}; return bears === null || of !== this.#kept || this.#places(this.state.value).some((p) => p.damage || p.error?.kind === "gone" || (p.checked ?? 0) < doubt) ? null : Math.max(0, Math.min(bears, this.network.spread.bears()) - this.failed); }
  #silent(long) { const { members = {}, height } = this.network ?? {}; return Object.keys(members).filter((id) => { const m = members[id]; return m.silent && (!long || height - m.silent >= m.deal.answer); }); }
  /** How many have been silent for longer than they promised to take, beside the ones the count was made without, or list what they never signed for. One that sleeps at night has not failed. */
  get failed() { const { without = [] } = this.state.value.parts ?? {}; return new Set([...this.#silent(true), ...(this.network?.unsigned() ?? [])].filter((id) => !without.includes(id))).size; }
  /** Whether it is as safe as its owner wants: on so many that it bears what a file sent to all of `wanted` does, and at least one more can fail. */
  get full() { const { bears } = this; return bears > 0 && bears + this.failed >= this.network.spread.bears(this.settings.value.wanted); }
  /** Whether fewer answer now than it takes to get a file back. */
  get outOfReach() { const n = Object.keys(this.network?.members ?? {}).length; return n > 0 && n - this.#silent().length < codeFor(n, this.network.wanted, this.network.stretch).m; }
  /** The network as a new box would find it, with a key typed from paper and nothing kept here: { url, close }. */
  async fresh(key) {
    const held = { value: { members: {}, disputes: {}, dropped: {} }, change(f) { f(this.value); } }, network = this.#network(held, await this.make(coinKey(key, this.settings.value.machine ?? 0)), key);
    if (!await network.recover()) throw new BackupError("gone", "No machine on the network holds a backup made with your twelve words.");
    const server = network.spread.listener().listen(0, "127.0.0.1"); await once(server, "listening");
    return { url: `http://127.0.0.1:${server.address().port}/`, close: () => { server.closeAllConnections(); server.close(); } };
  }
  async burn(amount) { await this.earner.burn(amount); this.at.list = 0; }

  /** What the usual rate is, and how many times its size a backup takes. */
  cost() {
    const { wanted, stretch } = this.settings.value, usual = this.list ? usualRate(this.list) : 0;
    const count = Object.keys(this.members.value.members).length || Math.min(wanted, this.list?.length ?? 0);
    return { usual, times: times(count, wanted, stretch) };
  }
  view() {
    const h = this.host, web = { on: false, bytes: 0, at: "", tunnel: false, ...this.settings.value.offer.web, able: !!h, releases: Object.keys(h?.releases ?? {}).length, used: Object.values(h?.releases ?? {}).reduce((n, r) => n + r.bytes, 0), accounts: Object.keys(h?.accounts ?? {}).length };
    const me = this.earner?.address, mine = this.list?.find((e) => e.id === me), k = this.keeper, burned = this.list?.reduce((n, e) => n + e.burned, 0), held = this.network ? Object.entries(this.network.members) : [];
    return {
      on: this.on, open: !!this.counted, errors: { ...this.seen }, coin: this.counted?.coin, earns: this.mines && this.settings.value.workThreads > 0, bears: this.bears, full: this.full, failed: this.failed, silent: this.#silent().length, outOfReach: this.outOfReach, uneven: (this.state.value.parts?.short ?? 0) > 0, late: this.late(), short: this.short(), address: this.purse?.address, ...this.cost(), ...this.#wants(), ...this.network?.left(),
      listed: this.list?.length, hireable: this.network && this.list?.filter((e) => this.network.suits(e)).length,
      keepers: held.map(([id, m]) => ({ id, rate: m.deal.rate, room: m.deal.room, bytes: m.bytes, seen: m.seen })), disputes: Object.keys(this.members.value.disputes).length, dropped: Object.keys(this.members.value.dropped).length,
      keep: { ...this.offer, ...k.promises(), address: me, kindling: this.counted?.kindling, burned: mine?.burned ?? 0, share: burned ? (mine?.burned ?? 0) / burned : 0, broken: mine?.broken ?? 0, late: mine?.late ?? 0, listed: !!mine, waits: this.waits, names: this.names, canName: !!this.mines, working: !!this.working && !!this.miner?.(), trouble: this.offer.on && (!!(this.seen.keeping || this.seen.coin) && !this.waits || !!mine?.broken),
        accounts: Object.keys(k.accounts).length, limits: this.offer.limits ?? {}, room: Object.values(k.accounts).reduce((n, a) => n + a.room, 0), used: Object.values(k.accounts).reduce((n, a) => n + a.used, 0), earned: k.earned(), web },
      before: this.before ? this.before.network.left() : null, published: this.publisher?.view() ?? [], canPublish: !!this.publisher,
    };
  }
  /** Whether its place on the list waits only for the coin that this machine is earning now: no trouble, but a matter of time. */
  get waits() { return this.offer.on && !!this.seen.keeping && !!this.poor && !this.keeper.listed && !this.list?.some((e) => e.id === this.earner.address) && this.short() > 0 && !this.late(); }
  /** What is wrong, as Backup.issues says it. */
  issues() {
    const list = [], { credit = 0, cost = 0, blocks } = this.network?.left() ?? {}, { low } = this.settings.value, coin = this.counted?.coin, mine = this.list?.find((e) => e.id === this.earner?.address);
    if (this.on && this.settings.value.started) {
      if (this.seen.network && this.wrong !== "coin") list.push({ key: "network", text: "This machine cannot look after your backup on the network right now. It tries again by itself, and you need do nothing.", patient: true });
      // One that earns its own says so only when that does not help.
      if (this.late()) list.push({ key: "coin", text: `Since ${new Date(this.state.value.shortSince).toLocaleDateString("en", { day: "numeric", month: "long" })} this machine could not earn what your backup on the network costs, so new files may not be backed up there, and in time what is there may be deleted. ${this.why()} You pay nothing. Keep it on and awake; sharing spare space earns more.` });
      else if (!this.earns && this.begun && cost && (this.unpaid || coin !== undefined && coin + credit < low * cost)) {
        // Coin that is too little to pay all with is no help: then it lasts as long as what was paid before.
        const days = Math.floor((this.unpaid ? blocks ?? 0 : (coin + credit) / cost) / 1440);
        list.push({ key: "coin", text: `${days ? `In about ${days} ${days === 1 ? "day" : "days"}` : "Within a day"} your backup on the network is no longer paid for, and later the machines that keep it may delete it. It takes no card and no bank: open Acorndrop and ${this.mines ? "let this machine earn it, under My files, Where it is kept, Details and cost, More choices, or " : ""}add coin, under Settings, Earnings.` });
      }
    }
    if (this.offer.on && this.seen.keeping) list.push({ key: "keeping", text: "Sharing space does not work right now. It is tried again by itself. Share space, in Acorndrop, says why.", patient: true, sharing: true });
    if (mine?.broken) list.push({ key: "broken", text: "This machine keeps files for others, and did not show in time that it still has one of them. Until it does, nobody new comes. Keep it on and online.", sharing: true });
    return list;
  }
  async stop() { this.stopped = true; this.closeApart(); this.server?.closeAllConnections(); this.server?.close(); await this.keeper.stop(); }
}
