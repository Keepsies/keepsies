// A keeper's public side, for coin. An app opens an account and is told an address: what that address has
// received is its credit. It says how much it pays a week, at least what its room costs, and its credit runs down
// at that pace. In return it has that much of the line while the line is busy (line.mjs). What is sent is not
// counted, so there is nothing to lie about. With no credit left the release is no longer
// served or announced, and after a few days it is gone.
import { createHash } from "node:crypto";
import http from "node:http";
import { Delivery } from "./delivery.mjs";
import { Line } from "./line.mjs";
import { collect, income } from "./till.mjs";

const DAY = 24 * 3600_000, WEEK = 7 * DAY, WAITING = 1000; // accounts with no coin yet, the oldest going first
const UNPAID = 1, KEPT = 3; // days an account may wait for its first coin, and days a release stays once the credit is gone: the app has its own copy
const ID = /^p[0-9a-f]{32}$/;
/** What a week of so much room costs: the least an app may pay. */
export const least = (bytes, price) => (bytes / 1e9) * price;

export class Host {
  /** As a Keeper: settings.offer.web is { on, bytes, line }, line the bytes a second it may send: a little less than the real line, or the shares are not kept. offer.price is that of a GB kept a week. pin and unpin: on its own node. */
  constructor({ dir, sdk, settings, state, money, pin, unpin, log = () => {}, now = Date.now }) {
    // Its addresses are not those of backups, or one payment could count for both.
    const own = (id) => `web ${id}`; Object.assign(this, { settings, state, log, now, told: new Map(), money: { addressFor: (id) => money.addressFor(own(id)), sent: (id) => money.sent(own(id)), collect: (id, o) => money.collect(own(id), o), received: (a) => money.received(a) } });
    this.line = new Line({ rate: () => this.offer.line, weight: (id) => this.accounts[id]?.rate || Number.MIN_VALUE });
    this.delivery = new Delivery({ dir, sdk, pin, unpin, log, pays: (root) => !!this.#payer(root), turn: async (root, bytes, gone) => { const id = this.#payer(root); return !!id && this.line.turn(id, bytes, gone); } });
  }
  get offer() { const { price, web } = this.settings.value.offer; return { on: false, bytes: 0, line: 1e6, ...web, price }; }
  get accounts() { return this.state.value.accounts; }
  edit(id, f) { this.state.change((s) => { f(s.accounts[id]); }); }
  #credit(id) { const a = this.accounts[id]; return a.received ? a.received - a.spent - a.rate * Math.max(0, this.now() - a.at) / WEEK : 0; }
  #payer(root) { for (const id in this.accounts) if (this.accounts[id].releases.includes(root) && this.#credit(id) > 0) return id; }
  free() { return Math.max(0, this.offer.bytes - Object.values(this.accounts).reduce((n, a) => n + (a.received ? a.bytes : 0), 0)); }
  async start() { await this.delivery.start(); }
  /** Opens an account with room for `bytes` that pays `rate` coin a week, or changes either; it says how the account stands. */
  async open({ user, hash, bytes, rate }) {
    const no = (status, text) => { throw Object.assign(new Error(text), { status }); }; if (!ID.test(user) || !/^[A-Za-z0-9+/]{27}=$/.test(hash) || !Number.isSafeInteger(bytes) || bytes < 1 || !(rate > 0 && rate < 1e15)) no(400, "Bad request.");
    const there = this.accounts[user]; if (there && there.hash !== hash) no(403, "No."); const price = there?.price ?? this.offer.price;
    if (rate < least(bytes, price)) no(402, "That is less than the room costs.");
    if (bytes !== there?.bytes && (!this.offer.on || bytes - (there?.received ? there.bytes : 0) > this.free() || bytes < this.#used(user))) no(507, "No room for that here.");
    if (there) { this.#charge(user); this.edit(user, (a) => { a.bytes = bytes; a.rate = rate; }); return this.view(user); }
    const address = await this.money.addressFor(user), waiting = Object.entries(this.accounts).filter(([, a]) => !a.received).sort(([, a], [, b]) => a.opened - b.opened), at = this.now();
    this.state.change((s) => { if (waiting.length >= WAITING) delete s.accounts[waiting[0][0]]; s.accounts[user] = { hash, bytes, rate, price, address, received: 0, spent: 0, releases: [], at, opened: at, dry: at }; });
    return this.view(user);
  }
  #used(id) { return (this.accounts[id]?.releases ?? []).reduce((n, root) => n + (this.delivery.held.get(root)?.bytes ?? 0), 0); }
  view(id) { const { address, price, bytes, rate, releases } = this.accounts[id]; return { address, price, bytes, rate, used: this.#used(id), credit: this.#credit(id), releases }; }
  /** Takes in a release for an account with credit, `get(cid)` giving each block. */
  async hold(id, root, get) {
    if (!(this.#credit(id) > 0)) throw Object.assign(new Error("Out of credit."), { status: 402 }); if (this.accounts[id].releases.includes(root)) return;
    const most = this.accounts[id].bytes - this.#used(id); await this.delivery.hold(root, get, most);
    if (this.delivery.held.get(root).bytes > most) throw new RangeError("This release is larger than was agreed.");
    this.edit(id, (a) => { a.releases.push(root); }); await this.#tell();
  }
  async drop(id, root) { this.edit(id, (a) => { a.releases = a.releases.filter((r) => r !== root); }); if (!Object.values(this.accounts).some((a) => a.releases.includes(root))) { this.told.delete(root); await this.delivery.drop(root); } }
  /** Announces what is paid for, and takes back what no longer is. */
  async #tell() { for (const root of this.delivery.held.keys()) { const on = !!this.#payer(root); if (this.told.get(root) !== on) { this.told.set(root, on); await this.delivery.tell(root); } } }
  /** Writes down what the last while cost. */
  #charge(id) { const now = this.now(); this.edit(id, (a) => { if (a.received) a.spent += a.rate * Math.max(0, now - a.at) / WEEK; a.at = now; }); }
  async tick() {
    for (const id of Object.keys(this.accounts)) {
      this.#charge(id); let received; try { received = await income(this, id); } catch (e) { this.log(`payments: ${e.message}`); continue; }
      const now = this.now(); this.edit(id, (a) => { a.received = received; if (a.received - a.spent > 0) a.dry = null; else a.dry ??= now; });
      const a = this.accounts[id]; if (a.dry && now - a.dry > (a.received ? KEPT : UNPAID) * DAY) await this.close(id);
    }
    await this.#tell();
  }
  async close(id) { for (const root of this.accounts[id].releases) await this.drop(id, root); this.state.change((s) => { delete s.accounts[id]; }); }
  collect(to) { return collect(this, to); }
  /** What the network reaches: a release's blocks, for anyone; POST /open; and an account, for its owner. */
  listener() {
    return http.createServer(async (req, res) => {
      const say = (status, o = {}) => { res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(o)); };
      try {
        if (await this.delivery.serve(req, res)) return;
        if (req.method === "POST" && req.url === "/open") { let text = ""; for await (const c of req) if ((text += c).length > 1000) return say(413); return say(200, await this.open(JSON.parse(text))); }
        const [, id] = /^\/(p[0-9a-f]{32})\/account$/.exec(req.url) ?? [], a = this.accounts[id]; if (!a) return say(404);
        const [user, ...rest] = Buffer.from(/^Basic (.+)$/.exec(req.headers.authorization ?? "")?.[1] ?? "", "base64").toString().split(":");
        if (user !== id || createHash("sha1").update(rest.join(":")).digest("base64") !== a.hash) return say(401); return say(200, this.view(id));
      } catch (e) { if (res.headersSent) res.destroy(); else say(e.status ?? 400, { error: e.message }); }
    });
  }
}
