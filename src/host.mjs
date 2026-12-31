// A keeper's public side: whose files its node holds, and what part of a full line each gets. Two things are given for a release, by anyone, and
// neither counts for the other:
//   storage  must cover what its room costs at this keeper's rate, or the node lets it go. Who comes back is fetched for again;
//   serving  is its part of the line while that is full. With none it goes with everything else the node is asked for.
// Both are coin a block, named by the app or by a sponsor: an account with no room of its own that names somebody else's release. An
// account is a key with an address of its own, and what that received runs down at the pace it names for the two. One that is
// another keeper's own is on the count with it (count.mjs). Nothing here was promised for any time, so a bill stops with the service.
// What is sent is not counted, so there is nothing to lie about. The node does the rest (pinned.mjs): there is no file and no queue here.
import http from "node:http";
import { start } from "./choices.mjs";
import { Count } from "./count.mjs";
import { asker, bill, cost, mark, per, settle } from "./deal.mjs";
import { NAME } from "./pinned.mjs";
import { proxy } from "./proxy.mjs";
import { collect, income } from "./till.mjs";

export class Host {
  /**
   * As a Keeper: settings.offer.web is { on, bytes, waiting, rest }: the room, the accounts it remembers that give nothing yet, and the least part of a full line, in percent, that is left for what nobody
   * pays for, such as reads of the chains. How fast the line is, the node is told (publicReadBandwidth). offer.rate is that of its room.
   * node: a Pinned. read: the port of its public read listener. count: this box's with other keepers.
   */
  constructor({ settings, state, money, node, read, count, log = () => {} }) {
    // Its addresses are not those of backups, or one payment could count for both.
    const own = (id) => `web ${id}`; Object.assign(this, { settings, state, log, node, read, busy: null, count: count ?? new Count(money, (id) => this.limit(id)), keys: money, money: { addressFor: (id) => money.addressFor(own(id)), sent: (id) => money.sent(own(id)), collect: (till, o) => money.collect(own(till), { ...o, each: Object.fromEntries(Object.entries(o.each).map(([id, n]) => [own(id), n])) }), received: (a) => money.received(a) } });
    this.count.holders.push(this);
  }
  get offer() { const { rate, web } = this.settings.value.offer; return { ...start("keeper"), waiting: 1000, rest: 10, ...this.settings.value.offer, on: false, bytes: 0, ...web, rate }; }
  /** What the node holds for them: { root: { cids, bytes, had } }, had being blocks the node's owner pinned: they stay. */
  get releases() { return this.state.value.releases ?? {}; }
  get accounts() { return this.state.value.accounts; }
  limit(id) { return this.offer.limits?.[id] ?? this.offer.owed; }
  edit(id, f) { this.state.change((s) => { f(s.accounts[id]); }); }
  get height() { return this.count.height; }
  async #now() { this.count.height = await this.keys.recent(); return this.height; }
  /** What it is billed: for one with no name here no more than it paid and may owe, as it was served for no more. */
  #bill(id) { const a = this.accounts[id], n = bill(a, this.height); return a.peer ? n : Math.min(n, Math.max(a.billed, a.received + this.limit(id))); }
  #left(id) { return this.accounts[id].received - this.#bill(id); }
  /** Another keeper's part of the count. */
  credit(peer) { return Object.entries(this.accounts).reduce((n, [id, a]) => n + (a.peer === peer ? this.#left(id) : 0), 0); }
  rate(peer) { return Object.values(this.accounts).reduce((n, a) => n + (a.peer === peer ? per(a) : 0), 0); }
  #good(id) { const { peer } = this.accounts[id]; return peer ? this.count.good(peer) : this.#left(id) > -this.limit(id); }
  #backers(root) { return Object.keys(this.accounts).filter((id) => this.accounts[id].root === root || this.accounts[id].held === root); }
  #given(root, what) { return this.#backers(root).reduce((n, id) => n + (this.#good(id) ? this.accounts[id][what] : 0), 0); }
  /** All that is given for a release's room, a block. */
  storage(root) { return this.#given(root, "store"); }
  /** All that is given for serving it, which is its part of the line. A sum, so one that comes as ten gains nothing. */
  serving(root) { return this.#given(root, "serve"); }
  // A little less than the whole will do: a sum of parts is seldom exact.
  #covered(root, bytes = this.releases[root]?.bytes) { return bytes !== undefined && this.storage(root) >= cost(bytes, Math.min(...this.#backers(root).map((id) => this.accounts[id].rate))) * (1 - 1e-9); }
  #gives(id) { return per(this.accounts[id]) > 0 && this.#good(id); }
  /** Room that is nobody's. */
  free() { let n = this.offer.bytes; for (const { bytes } of Object.values(this.releases)) n -= bytes; for (const [id, a] of Object.entries(this.accounts)) if (!this.releases[a.root] && this.#gives(id)) n -= a.bytes; return Math.max(0, n); }
  async start() { await this.#now(); }
  /**
   * Opens a key's account for a release, or changes it; it says how the account stands. bytes: the room it asks for, 0 for a sponsor.
   * store, serve: coin a block for each, 0 when others give it. as: { id, ...signature } when it is another keeper's own app.
   */
  async open(id, { root, bytes, store, serve, as }) {
    const no = (status, text) => { throw Object.assign(new Error(text), { status }); }; if (!NAME.test(root) || !Number.isSafeInteger(bytes) || bytes < 0 || ![store, serve].every((n) => typeof n === "number" && n >= 0 && n < 1e12)) no(400, "Bad request.");
    const height = await this.#now(), there = this.accounts[id], held = !!this.releases[root], peer = this.count.whose(as, id);
    if (!bytes && !held && !Object.values(this.accounts).some((a) => a.bytes && a.root === root)) no(404, "Not here.");
    if (bytes && !held && (there?.root !== root || bytes > there.bytes) && (!this.offer.on || bytes > this.free() + (there?.root === root ? there.bytes : 0))) no(507, "No room for that here.");
    const now = { root, bytes, store, serve, peer, refused: null, ...(held && { held: root }) };
    if (there) { this.#settle(id); this.edit(id, (a) => { Object.assign(a, now); }); this.edit(id, (a) => { a.on = this.#good(id); }); return this.view(id); }
    const address = await this.money.addressFor(id), waiting = Object.keys(this.accounts).filter((x) => !this.accounts[x].received && !this.#gives(x)).sort((a, b) => this.accounts[a].since - this.accounts[b].since);
    this.state.change((s) => { if (waiting.length >= this.offer.waiting) delete s.accounts[waiting[0]]; s.accounts[id] = { held: null, ...now, rate: this.offer.rate, address, received: 0, billed: 0, at: height, since: height, on: false }; });
    this.edit(id, (a) => { a.on = this.#good(id); }); return this.view(id);
  }
  view(id) { const { address, rate, bytes, store, serve, root, peer } = this.accounts[id], credit = this.#left(id); return { address, rate, bytes, store, serve, credit, bill: this.#bill(id), height: this.height, good: this.#good(id), stands: peer ? this.count.stands(peer) : credit, allows: peer ? this.count.allows(peer) : this.limit(id), storage: this.storage(root), serving: this.serving(root), held: !!this.releases[root], served: !!this.releases[root] && this.#covered(root) }; }
  /** Has the node take in the release an account names. The one it had before is served until then. */
  async hold(id, get) {
    const { root, bytes } = this.accounts[id]; if (!bytes || !this.#covered(root, bytes)) throw Object.assign(new Error("Not paid for."), { status: 402 });
    if (bytes > this.offer.bytes - Object.entries(this.releases).reduce((n, [r, h]) => n + (r === root ? 0 : h.bytes), 0)) throw Object.assign(new Error("No room for that here."), { status: 507 });
    const ours = this.#ours(), made = await this.node.take(root, bytes, get).catch((e) => { if (e.kind === "bad" && this.accounts[id]) this.edit(id, (a) => { a.refused = root; }); throw e; });
    made.had = made.had.filter((c) => !ours.has(c)); this.state.change((s) => { (s.releases ??= {})[root] = made; for (const a of Object.values(s.accounts)) if (a.root === root) a.held = root; });
  }
  /** Takes in what is paid for and not here, one after the other. What was no release, or a larger one, is not asked for again. */
  async #fill() { for (const [id, a] of Object.entries(this.accounts)) if (this.offer.on && a.bytes && !this.releases[a.root] && a.refused !== a.root && this.#covered(a.root, a.bytes)) try { await this.hold(id); } catch (e) { this.log(`release ${a.root}: ${e.message}`); } }
  /** The blocks pinned for a release. */
  #ours() { return new Set(Object.values(this.releases).flatMap(({ cids, had }) => { const h = new Set(had); return cids.filter((c) => !h.has(c)); })); }
  async #drop(root, there) {
    if (!this.releases[root]) return;
    const { cids, had } = this.releases[root]; this.state.change((s) => { delete s.releases[root]; for (const a of Object.values(s.accounts)) if (a.held === root) a.held = null; });
    // Blocks that another one shares stay.
    const stay = new Set([...had, ...Object.values(this.releases).flatMap((r) => r.cids)]); for (const c of cids) if (there.has(c) && !stay.has(c)) await this.node.unpin(c);
  }
  /** Brings the node in line: lets go what no account names or pays for, and what a node that was wiped has only in part, and shares the line by what is given for serving. */
  async #tell() {
    const there = new Set(await this.node.pins());
    for (const [root, { cids }] of Object.entries(this.releases)) if (!this.#covered(root) || !Object.values(this.accounts).some((a) => a.held === root) || cids.some((c) => !there.has(c))) await this.#drop(root, there);
    const roots = Object.keys(this.releases), all = roots.reduce((n, r) => n + this.serving(r), 0), { rest } = this.offer, set = await this.node.shares().catch((e) => { if (e.status === 404) return null; throw e; });
    if (!set) return; // an older node, that serves all alike
    // What is in no share has a weight of 1: so all shares together have this much.
    const want = Object.fromEntries(roots.filter((r) => this.serving(r) > 0).map((r) => [`keepsies-${r}`, { weight: Number(((this.serving(r) / all) * (100 - rest) / rest).toPrecision(6)), cids: this.releases[r].cids }]));
    for (const name of Object.keys(set)) if (name.startsWith("keepsies-") && !want[name]) await this.node.unshare(name);
    for (const [name, { weight, cids }] of Object.entries(want)) if (set[name]?.weight !== weight || set[name].volumes !== cids.length) await this.node.share(name, weight, cids);
  }
  /** Writes down what the last while cost. */
  #settle(id) { const n = this.#bill(id); this.edit(id, (a) => { settle(a, this.height); a.billed = n; }); }
  async tick() {
    await this.#now();
    for (const id of Object.keys(this.accounts)) {
      this.#settle(id); let received; try { received = await income(this, id); } catch (e) { this.log(`payments: ${e.message}`); continue; }
      this.edit(id, (a) => { a.received = received; }); this.edit(id, (a) => { a.on = this.#good(id); });
    }
    try { await this.#tell(); } catch (e) { this.log(`the node: ${e.message}`); return; }
    // A release may take hours to come, and nothing waits for it. Should one that goes meanwhile share a block with it, it is seen missing, and fetched again.
    this.busy ??= this.#fill().then(() => this.#tell()).catch((e) => { this.log(`the node: ${e.message}`); }).finally(() => { this.busy = null; });
  }
  collect(to) { return collect(this, to); }
  /** What the network reaches: POST /open, signed; anything else is the node's to answer, at the same address. */
  listener() {
    return http.createServer(async (req, res) => {
      const say = (status, o = {}) => { res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(o)); };
      try {
        if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return proxy(req, res, this.read, req.url);
        await this.#now();
        if (req.method === "POST" && req.url === "/open") {
          let text = ""; for await (const c of req) if ((text += c).length > 4000) return say(413);
          const id = asker(this.keys, req.headers.authorization, { method: "POST", path: "/open", mark: mark(text), height: this.height }); return id ? say(200, await this.open(id, JSON.parse(text))) : say(401);
        }
        say(404);
      } catch (e) { if (res.headersSent) res.destroy(); else say(e.status ?? 400, { error: e.message }); }
    });
  }
}
