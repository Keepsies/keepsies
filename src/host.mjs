// A keeper's public side. It serves best those that are worth most to it. A release can be given, by anyone,
// any of these, and all of them add up:
//   coin     an account has an address of its own; what that received runs down by the week at the pace the account names;
//   sponsor  an account with no room of its own that names somebody else's release, and pays the same way;
//   service  the account belongs to another keeper that serves this one's own releases: worth what this one finds it to be.
// Together they must cover what the room costs. Its part of a busy line (line.mjs) goes by more: by all that those behind it give
// this keeper now, backups they pay for too. What they gave before is not counted: the keeper has it already, and to favour
// old friends for it would turn away new ones that give as much. What is sent is not counted, so there is nothing
// to lie about. A release that is not covered is no longer served or announced, and after a few days it is gone.
import http from "node:http";
import { Delivery, NAME } from "./delivery.mjs";
import { Line } from "./line.mjs";
import { collect, income } from "./till.mjs";

const DAY = 24 * 3600_000, WEEK = 7 * DAY, WAITING = 1000; // accounts with no coin yet, the oldest going first
const UNPAID = 1, KEPT = 3; // days an account may wait for its first coin, and days a release stays once the credit is gone: the app has its own copy
const ID = /^p[0-9a-f]{32}$/;
/** What a week of so much room costs: the least an app may pay. */
export const least = (bytes, price) => (bytes / 1e9) * price;

/** What a keeper signs for its own app's account at another keeper: good there and for that account alone. */
export const oath = (host, user) => `keepsies service ${host} ${user}`;

export class Host {
  /**
   * As a Keeper: settings.offer.web is { on, bytes, line }, line the bytes a second it may send: a little less than the real line, or the shares are not kept. offer.price is that of a GB kept a week. pin and unpin: on its own node.
   * vault: this box's Keeper, for the backups its accounts pay for.
   * patrons: this keeper's own apps, each a Patron; what they find another keeper to be worth, its apps are given here.
   */
  constructor({ dir, sdk, settings, state, money, pin, unpin, vault, patrons = [], log = () => {}, now = Date.now }) {
    // Its addresses are not those of backups, or one payment could count for both.
    const own = (id) => `web ${id}`; Object.assign(this, { settings, state, vault, patrons, log, now, told: new Map(), wallet: money, money: { addressFor: (id) => money.addressFor(own(id)), sent: (id) => money.sent(own(id)), collect: (id, o) => money.collect(own(id), o), received: (a) => money.received(a) } });
    this.line = new Line({ rate: () => this.offer.line, weight: (root) => this.weight(root) || Number.MIN_VALUE });
    this.delivery = new Delivery({ dir, sdk, pin, unpin, log, pays: (root) => this.#covered(root), turn: async (root, bytes, gone) => this.#covered(root) && this.line.turn(root, bytes, gone) });
  }
  get offer() { const { price, web } = this.settings.value.offer; return { on: false, bytes: 0, line: 1e6, ...web, price }; }
  get accounts() { return this.state.value.accounts; }
  edit(id, f) { this.state.change((s) => { f(s.accounts[id]); }); }
  #credit(id) { const a = this.accounts[id]; return a.received ? a.received - a.spent - a.rate * Math.max(0, this.now() - a.at) / WEEK : 0; }
  /** What an account's keeper gives in service. With several apps, each has an even part. */
  #service({ keeper }) { return keeper ? this.patrons.reduce((n, p) => n + p.worth(keeper), 0) / Object.values(this.accounts).filter((a) => a.keeper === keeper).length : 0; }
  #gives(id) { const a = this.accounts[id]; return (this.#credit(id) > 0 ? a.rate : 0) + this.#service(a); }
  /** All an account's owner gives this keeper, a week. Backups pay for a room of their own, so they do not cover this one. */
  #worth(id) { const { client } = this.accounts[id]; return this.#gives(id) + (client ? (this.vault?.pays(client.user, client.hash) ?? 0) / Object.values(this.accounts).filter((a) => a.client?.user === client.user).length : 0); }
  /** A release's part of the line: all that those behind it give. A sum, so one that comes as ten gains nothing. */
  weight(root) { return this.#backers(root).reduce((n, id) => n + this.#worth(id), 0); }
  #backers(root) { return Object.keys(this.accounts).filter((id) => this.accounts[id].root === root || this.accounts[id].held === root); }
  /** All that is given for a release, a week. */
  given(root) { return this.#backers(root).reduce((n, id) => n + this.#gives(id), 0); }
  #covered(root, bytes = this.delivery.held.get(root)?.bytes) { const n = this.given(root); return n > 0 && bytes !== undefined && n >= least(bytes, Math.min(...this.#backers(root).map((id) => this.accounts[id].price))); }
  /** The keepers whose apps are served here. */
  partners() { return [...new Set(Object.values(this.accounts).map((a) => a.keeper).filter(Boolean))]; }
  /** Room that is neither used nor kept for a release that is covered and on its way. */
  free() { let n = this.offer.bytes; for (const { bytes } of this.delivery.held.values()) n -= bytes; for (const [id, a] of Object.entries(this.accounts)) if (!this.delivery.held.has(a.root) && this.#gives(id) > 0) n -= a.bytes; return Math.max(0, n); }
  async start() { await this.delivery.start(); }
  /**
   * Opens an account for a release, or changes one; it says how the account stands. bytes: the room it asks for, 0 for a sponsor.
   * client: { user, hash }, the login of its owner's backups here, if it wants them to count.
   * rate: coin a week, 0 when others or its keeper's service pay. keeper: { id, ...signature } when it is another keeper's own app.
   */
  async open({ user, hash, root, bytes, rate, keeper, client }) {
    const no = (status, text) => { throw Object.assign(new Error(text), { status }); }; if (!ID.test(user) || !/^[A-Za-z0-9+/]{27}=$/.test(hash) || !NAME.test(root) || !Number.isSafeInteger(bytes) || bytes < 0 || !(rate >= 0 && rate < 1e15)) no(400, "Bad request.");
    const there = this.accounts[user], held = this.delivery.held.has(root); if (there && there.hash !== hash) no(403, "No.");
    if (keeper && (keeper.id === this.wallet.address || !this.wallet.vouched(keeper.id, oath(this.wallet.address, user), keeper))) no(403, "Not that keeper's.");
    if (client && (this.vault?.pays(client.user, client.hash) ?? null) === null) no(403, "No such backups.");
    if (!bytes && !held && !Object.values(this.accounts).some((a) => a.bytes && a.root === root)) no(404, "Not here.");
    if (bytes && !held && (there?.root !== root || bytes > there.bytes) && (!this.offer.on || bytes > this.free() + (there?.root === root ? there.bytes : 0))) no(507, "No room for that here.");
    const now = { root, bytes, rate, keeper: keeper?.id ?? null, client: client ? { user: client.user, hash: client.hash } : null, ...(held && { held: root }) };
    if (there) { this.#charge(user); this.edit(user, (a) => { Object.assign(a, now); }); await this.#clear(); return this.view(user); }
    const address = await this.money.addressFor(user), waiting = Object.entries(this.accounts).filter(([, a]) => !a.received && !a.keeper).sort(([, a], [, b]) => a.opened - b.opened), at = this.now();
    this.state.change((s) => { if (waiting.length >= WAITING) delete s.accounts[waiting[0][0]]; s.accounts[user] = { hash, held: null, ...now, price: this.offer.price, address, received: 0, spent: 0, at, opened: at, dry: at }; });
    return this.view(user);
  }
  view(id) { const { address, price, bytes, rate, root } = this.accounts[id]; return { address, price, bytes, rate, credit: this.#credit(id), service: this.#service(this.accounts[id]), given: this.given(root), held: this.delivery.held.has(root), served: this.#covered(root) }; }
  /** Takes in the release an account names, `get(cid)` giving each block. The one it had before is served until then. */
  async hold(id, get) {
    const { root, bytes } = this.accounts[id]; if (!bytes || !this.#covered(root, bytes)) throw Object.assign(new Error("Not paid for."), { status: 402 });
    await this.delivery.hold(root, get, bytes); this.state.change((s) => { for (const a of Object.values(s.accounts)) if (a.root === root) a.held = root; }); await this.#clear(); await this.#tell();
  }
  /** Lets go what no account names. */
  async #clear() { for (const root of [...this.delivery.held.keys()]) if (!Object.values(this.accounts).some((a) => a.held === root)) await this.#drop(root); }
  async #drop(root) { this.told.delete(root); this.state.change((s) => { delete s.short?.[root]; for (const a of Object.values(s.accounts)) if (a.held === root) a.held = null; }); await this.delivery.drop(root); }
  /** Announces what is covered, and takes back what no longer is. */
  async #tell() { for (const root of this.delivery.held.keys()) { const on = this.#covered(root); if (this.told.get(root) !== on) { this.told.set(root, on); await this.delivery.tell(root); } } }
  /** Writes down what the last while cost. */
  #charge(id) { const now = this.now(); this.edit(id, (a) => { if (a.received) a.spent += a.rate * Math.max(0, now - a.at) / WEEK; a.at = now; }); }
  async tick() {
    for (const id of Object.keys(this.accounts)) {
      this.#charge(id); let received; try { received = await income(this, id); } catch (e) { this.log(`payments: ${e.message}`); continue; }
      const now = this.now(); this.edit(id, (a) => { a.received = received; }); const gives = this.#credit(id) > 0 || this.#service(this.accounts[id]) > 0; this.edit(id, (a) => { if (gives) a.dry = null; else a.dry ??= now; });
      const a = this.accounts[id]; if (a.dry && now - a.dry > (a.received ? KEPT : UNPAID) * DAY) this.state.change((s) => { delete s.accounts[id]; });
    }
    for (const root of [...this.delivery.held.keys()]) { const now = this.now(), on = this.#covered(root); this.state.change((s) => { s.short ??= {}; if (on) delete s.short[root]; else s.short[root] ??= now; }); if (!on && now - this.state.value.short[root] > KEPT * DAY) await this.#drop(root); }
    await this.#clear(); await this.#tell();
  }
  collect(to) { return collect(this, to); }
  /** What the network reaches: a release's blocks, for anyone; and POST /open. */
  listener() {
    return http.createServer(async (req, res) => {
      const say = (status, o = {}) => { res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(o)); };
      try {
        if (await this.delivery.serve(req, res)) return;
        if (req.method === "POST" && req.url === "/open") { let text = ""; for await (const c of req) if ((text += c).length > 2000) return say(413); return say(200, await this.open(JSON.parse(text))); }
        say(404);
      } catch (e) { if (res.headersSent) res.destroy(); else say(e.status ?? 400, { error: e.message }); }
    });
  }
}
