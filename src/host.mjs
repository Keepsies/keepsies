// A keeper's public side. Two things are given for a release, by anyone, and neither counts for the other:
//   storage  must cover what its room costs at this keeper's price, or it is no longer served or announced. It goes when somebody
//            who pays wants the room: until then to delete it gains nothing, and its owner may come back;
//   serving  is its part of a busy line (line.mjs). With none it is served when nobody else wants the line.
// Either can be coin, from the app or from a sponsor: an account with no room of its own that names somebody else's release. An
// account has an address of its own, and what that received runs down by the week at the pace it names for the two. Or it is
// another keeper's own app, and that keeper gives the same in return (swap.mjs).
// What is sent is not counted, so there is nothing to lie about.
import http from "node:http";
import { Delivery, NAME } from "./delivery.mjs";
import { start } from "./choices.mjs";
import { Line } from "./line.mjs";
import { Swap } from "./swap.mjs";
import { collect, income } from "./till.mjs";

const WEEK = 7 * 24 * 3600_000;
const ID = /^p[0-9a-f]{32}$/;
/** What a week of so much room costs: the least an app may pay. */
export const least = (bytes, price) => (bytes / 1e9) * price;

export class Host {
  /**
   * As a Keeper: settings.offer.web is { on, bytes, line, waiting }, waiting the accounts it remembers that never gave anything, queue the turns an app may wait for, line the bytes a second it may send: a little less than the real line, or the shares are not kept. offer.price is that of a GB kept a week. pin and unpin: on its own node.
   * swap: this box's dealings with other keepers.
   */
  constructor({ dir, sdk, settings, state, money, pin, unpin, swap = new Swap(money), log = () => {}, now = Date.now }) {
    // Its addresses are not those of backups, or one payment could count for both.
    const own = (id) => `web ${id}`; Object.assign(this, { settings, state, swap, log, now, told: new Map(), money: { addressFor: (id) => money.addressFor(own(id)), sent: (id) => money.sent(own(id)), collect: (id, o) => money.collect(own(id), o), received: (a) => money.received(a) } });
    swap.holders.push(this);
    this.line = new Line({ queue: () => this.offer.queue, rate: () => this.offer.line, weight: (root) => this.serving(root) || Number.MIN_VALUE });
    this.delivery = new Delivery({ dir, sdk, pin, unpin, log, pays: (root) => this.#covered(root), turn: async (root, bytes, gone) => this.#covered(root) && this.line.turn(root, bytes, gone) });
  }
  get offer() { const { price, web } = this.settings.value.offer; return { ...start("keeper"), queue: 256, ...this.settings.value.offer, on: false, bytes: 0, line: 1e6, ...web, price }; }
  get accounts() { return this.state.value.accounts; }
  edit(id, f) { this.state.change((s) => { f(s.accounts[id]); }); }
  #credit(id) { const a = this.accounts[id]; return a.received ? a.received - a.spent - (a.store + a.serve) * Math.max(0, this.now() - a.at) / WEEK : 0; }
  #paid(id) { return this.#credit(id) > 0; }
  /** What an account's keeper gives in service. With several accounts, each has an even part. */
  #service({ keeper }) { return keeper ? this.swap.service(keeper) / Object.values(this.accounts).filter((a) => a.keeper === keeper).length : 0; }
  #backers(root) { return Object.keys(this.accounts).filter((id) => this.accounts[id].root === root || this.accounts[id].held === root); }
  /** All that is given for a release's room, a week. */
  storage(root) { return this.#backers(root).reduce((n, id) => { const a = this.accounts[id]; return n + (this.#paid(id) ? a.store : 0) + least(a.bytes, a.price) * (1 - this.swap.due(a.keeper)); }, 0); }
  /** All that is given for serving it, which is its part of the line. A sum, so one that comes as ten gains nothing. */
  serving(root) { return this.#backers(root).reduce((n, id) => n + (this.#paid(id) ? this.accounts[id].serve : 0) + this.#service(this.accounts[id]), 0); }
  #covered(root, bytes = this.delivery.held.get(root)?.bytes) { return bytes !== undefined && this.storage(root) >= least(bytes, Math.min(...this.#backers(root).map((id) => this.accounts[id].price))); }
  /** Another keeper's bill, a week. */
  keeps(keeper) { return Object.values(this.accounts).reduce((n, a) => n + (a.keeper === keeper ? least(a.bytes, a.price) : 0), 0); }
  #gives(id) { const a = this.accounts[id]; return this.#paid(id) || (a.bytes > 0 && this.swap.due(a.keeper) < 1) || this.#service(a) > 0; }
  /** Room that nobody pays for. */
  free() { let n = this.offer.bytes; for (const [root, { bytes }] of this.delivery.held) if (this.#covered(root)) n -= bytes; for (const [id, a] of Object.entries(this.accounts)) if (!this.delivery.held.has(a.root) && this.#gives(id)) n -= a.bytes; return Math.max(0, n); }
  async start() { await this.delivery.start(); }
  /**
   * Opens an account for a release, or changes one; it says how the account stands. bytes: the room it asks for, 0 for a sponsor.
   * store, serve: coin a week for each, 0 when others give it, or its keeper in return. keeper: { id, ...signature } when it is another keeper's own app.
   */
  async open({ user, hash, root, bytes, store, serve, keeper }) {
    const no = (status, text) => { throw Object.assign(new Error(text), { status }); }; if (!ID.test(user) || !/^[A-Za-z0-9+/]{27}=$/.test(hash) || !NAME.test(root) || !Number.isSafeInteger(bytes) || bytes < 0 || ![store, serve].every((n) => n >= 0 && n < 1e15 && typeof n === "number")) no(400, "Bad request.");
    const there = this.accounts[user], held = this.delivery.held.has(root); if (there && there.hash !== hash) no(403, "No.");
    const whose = this.swap.whose(keeper, user);
    if (!bytes && !held && !Object.values(this.accounts).some((a) => a.bytes && a.root === root)) no(404, "Not here.");
    if (bytes && !held && (there?.root !== root || bytes > there.bytes) && (!this.offer.on || bytes > this.free() + (there?.root === root ? there.bytes : 0))) no(507, "No room for that here.");
    const now = { root, bytes, store, serve, keeper: whose, ...(held && { held: root }) };
    if (there) { this.#charge(user); this.edit(user, (a) => { Object.assign(a, now); }); await this.#clear(); return this.view(user); }
    const address = await this.money.addressFor(user), waiting = Object.entries(this.accounts).filter(([id, a]) => !a.received && !this.#gives(id)).sort(([, a], [, b]) => a.opened - b.opened), at = this.now();
    this.state.change((s) => { if (waiting.length >= this.offer.waiting) delete s.accounts[waiting[0][0]]; s.accounts[user] = { hash, held: null, ...now, price: this.offer.price, address, received: 0, spent: 0, at, opened: at }; });
    return this.view(user);
  }
  view(id) { const { address, price, bytes, store, serve, root } = this.accounts[id]; return { address, price, bytes, store, serve, credit: this.#credit(id), service: this.#service(this.accounts[id]), nets: this.swap.nets(this.accounts[id].keeper), storage: this.storage(root), serving: this.serving(root), held: this.delivery.held.has(root), served: this.#covered(root) }; }
  /** Takes in the release an account names, `get(cid)` giving each block. The one it had before is served until then. */
  async hold(id, get) {
    const { root, bytes } = this.accounts[id]; if (!bytes || !this.#covered(root, bytes)) throw Object.assign(new Error("Not paid for."), { status: 402 });
    const over = () => bytes - this.offer.bytes + [...this.delivery.held].reduce((n, [r, h]) => n + (r === root ? 0 : h.bytes), 0);
    for (const r of [...this.delivery.held.keys()]) if (over() > 0 && r !== root && !this.#covered(r)) await this.#drop(r);
    if (over() > 0) throw Object.assign(new Error("No room for that here."), { status: 507 });
    await this.delivery.hold(root, get, bytes); this.state.change((s) => { for (const a of Object.values(s.accounts)) if (a.root === root) a.held = root; }); await this.#clear(); await this.#tell();
  }
  /** Lets go what no account names. */
  async #clear() { for (const root of [...this.delivery.held.keys()]) if (!Object.values(this.accounts).some((a) => a.held === root)) await this.#drop(root); }
  async #drop(root) { this.told.delete(root); this.state.change((s) => { for (const a of Object.values(s.accounts)) if (a.held === root) a.held = null; }); await this.delivery.drop(root); }
  /** Announces what is covered, and takes back what no longer is. */
  async #tell() { for (const root of this.delivery.held.keys()) { const on = this.#covered(root); if (this.told.get(root) !== on) { this.told.set(root, on); await this.delivery.tell(root); } } }
  /** Writes down what the last while cost. Without credit nothing was served, and nothing is owed. */
  #charge(id) { const now = this.now(); this.edit(id, (a) => { if (a.received) a.spent = Math.min(a.received, a.spent + (a.store + a.serve) * Math.max(0, now - a.at) / WEEK); a.at = now; }); }
  async tick() {
    for (const id of Object.keys(this.accounts)) {
      this.#charge(id); let received; try { received = await income(this, id); } catch (e) { this.log(`payments: ${e.message}`); continue; }
      this.edit(id, (a) => { a.received = received; });
    }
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
