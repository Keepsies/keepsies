// Keeps other people's encrypted pieces for coin. Each account has an
// append-only rest-server of its own, and an address that only it is told, so
// a payment needs no message: what that address has received is its credit.
// Storing uses the credit up, and goes on to: who comes back pays what is owed.
// Room is held for a week by the coin that would pay for it, and nothing at all is
// done for an account before its first: anyone can open any number. With none left nothing more is taken, but what is
// there can be read for as many days as it promised: an owner whose box died must get it back.
import { createHash } from "node:crypto";
import { chownSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";
import { Kept, freePort, listening } from "./process.mjs";
import { writeFile } from "./files.mjs";
import { proxy } from "./proxy.mjs";
import { ANSWERS } from "./ledger.mjs";
import { ANSWER, GRACE, HOLD, LARGEST, Shelf, answers, readRoot, rootOf } from "./shelf.mjs";

const DAY = 24 * 3600_000, WEEK = 7 * DAY, OWNERS = 20, ROOTS = 4; // addresses an account may have roots under; roots a day, for as long as each is good: each can be asked for
const WAITING = 1000, PROOFS = 2; // accounts with no coin yet, the oldest going first; accounts shown proofs at a time: each file is read whole
const COLLECT = 10; // coin worth a transaction to fetch, once a week
const UNPAID = 1; // days an account may wait for its first coin
const ID = /^p[0-9a-f]{32}$/;
const folderBytes = (dir) => { let n = 0; if (existsSync(dir)) for (const e of readdirSync(dir, { withFileTypes: true, recursive: true })) if (e.isFile() && e.name !== ".htpasswd") try { n += statSync(join(e.parentPath, e.name)).size; } catch {} return n; };

export class Keeper {
  /** money: the Ledger, or as much of it as is used: addressFor and received, in whole coin; sent and collect; signRoot, asked and answer. settings.offer: { on, bytes, price, answer, hold, grace }, the price a GB a week. */
  constructor({ dir, settings, state, money, program = "rest-server", as = {}, log = () => {}, now = Date.now }) { Object.assign(this, { dir, settings, state, money, program, as, log, now, servers: new Map(), coming: new Map(), proving: new Set() }); }
  get offer() { return this.settings.value.offer; }
  get accounts() { return this.state.value.accounts; }
  #folder(id) { return join(this.dir, id); }
  #edit(id, f) { this.state.change((s) => { f(s.accounts[id]); }); }
  /** What an account has a right to: what is there, and for a week from each payment what its credit would pay a week of. */
  #room(id) { const a = this.accounts[id], used = a.used + (this.coming.get(id) ?? 0); return a.received && this.now() - a.paid < WEEK ? Math.max(used, Math.min(a.bytes, (Math.max(0, a.received - a.spent) / a.price) * 1e9)) : used; }
  /** Space not yet promised to anyone. */
  free() { return Math.max(0, this.offer.bytes - Object.keys(this.accounts).reduce((n, id) => n + this.#room(id), 0)); }
  async start() { mkdirSync(this.dir, { recursive: true }); if (this.as.uid) chownSync(this.dir, this.as.uid, this.as.gid); for (const [id, a] of Object.entries(this.accounts)) if (a.received) await this.#serve(id); }
  async #serve(id) {
    const a = this.accounts[id], folder = this.#folder(id); mkdirSync(folder, { recursive: true }); if (this.as.uid) chownSync(folder, this.as.uid, this.as.gid);
    writeFile(join(folder, ".htpasswd"), `${id}:{SHA}${a.hash}\n`, 0o644);
    // A part is not what its name is the hash of. Its owner has a seal on it, which is better.
    const port = await freePort(), kept = new Kept(`keeper ${id.slice(0, 7)}`, { log: this.log, grace: 10_000, command: () => ({ program: this.program, ...this.as,
      args: ["--listen", `127.0.0.1:${port}`, "--path", folder, "--htpasswd-file", join(folder, ".htpasswd"), "--append-only", "--no-verify-upload"] }) });
    kept.start();
    this.servers.set(id, { port, kept, up: listening(port), shelf: new Shelf(folder, join(this.dir, `${id}.shelf`)) });
  }
  /** Opens an account, or says how one stands to whoever holds its password. */
  async open({ user, hash, bytes }) {
    if (!ID.test(user) || !/^[A-Za-z0-9+/]{27}=$/.test(hash)) throw Object.assign(new Error("Bad request."), { status: 400 });
    const there = this.accounts[user];
    if (there) { if (there.hash !== hash) throw Object.assign(new Error("No."), { status: 403 });
      // More data later is more room, while there is some.
      if (Number.isSafeInteger(bytes) && bytes > there.bytes && this.offer.on && bytes - there.bytes <= this.free()) this.#edit(user, (a) => { a.bytes = bytes; });
      return this.view(user); }
    if (!this.offer.on || !Number.isSafeInteger(bytes) || bytes < 1e6 || bytes > this.free()) throw Object.assign(new Error("No room for that here."), { status: 507 });
    const address = await this.money.addressFor(user), waiting = Object.entries(this.accounts).filter(([, a]) => !a.received).sort(([, a], [, b]) => a.opened - b.opened);
    this.state.change((s) => { if (waiting.length >= WAITING) delete s.accounts[waiting[0][0]]; s.accounts[user] = { hash, bytes, price: this.offer.price, ...this.promises(), address, received: 0, spent: 0, used: 0, at: this.now(), opened: this.now(), dry: this.now() }; });
    return this.view(user);
  }
  /** What it promises whoever comes now, and keeps to for them whatever it promises later. */
  promises() { const { answer = ANSWER, hold = HOLD, grace = GRACE } = this.offer; return { answer, hold, grace }; }
  view(id) {
    const a = this.accounts[id], credit = a.received - a.spent, weekly = (a.used / 1e9) * a.price;
    return { address: a.address, price: a.price, answer: a.answer, hold: a.hold, grace: a.grace, bytes: a.bytes, used: a.used, credit, weekly, until: weekly ? Math.round(this.now() + (credit / weekly) * WEEK) : null };
  }
  /** Reads what came in and takes what the last while cost. One not paid is closed when its time is up. */
  async tick() {
    for (const [id, a] of Object.entries(this.accounts)) {
      let received = a.received; try { if (a.taking && await this.money.sent(id) > a.taking.nonce) { this.#edit(id, (x) => { x.taken = (x.taken ?? 0) + x.taking.amount; delete x.taking; }); }
        received = Math.max(received, await this.money.received(a.address) + (this.accounts[id].taken ?? 0)); } catch (e) { this.log(`payments: ${e.message}`); continue; }
      const used = folderBytes(join(this.#folder(id))), now = this.now();
      this.#edit(id, (x) => {
        // The larger of before and now: storing much between two looks is not free.
        x.spent = x.spent + (Math.max(used, x.used) / 1e9) * x.price * Math.max(0, now - x.at) / WEEK; if (received > x.received) x.paid = now;
        Object.assign(x, { received, used, at: now }); if (received - x.spent > 0) x.dry = null; else x.dry ??= now;
      });
      this.coming.delete(id); if (received && !this.servers.has(id)) await this.#serve(id);
      const b = this.accounts[id]; if (b.dry && now - b.dry > (b.received ? b.grace : UNPAID) * DAY && !(await this.#owes(b))) await this.close(id);
    }
  }
  /** Whether it can still be asked for what an account has: a slow chain must not make it break its word. */
  async #owes(a) { const last = Math.max(0, ...Object.values(a.owners ?? {})); return last > 0 && last >= await this.money.height().catch(() => 0); }
  async close(id) { await this.servers.get(id)?.kept.stop(); this.servers.delete(id); this.state.change((s) => { delete s.accounts[id]; }); rmSync(this.#folder(id), { recursive: true, force: true }); rmSync(join(this.dir, `${id}.shelf`), { force: true }); }
  /**
   * Signs a root with an owner that has credit. Until it ends the keeper can be
   * asked for any block under it; it keeps them until then, paid or not (#owes).
   */
  sign(id, terms) { const r = this.#signing.then(() => this.#sign(id, terms)); this.#signing = r.catch(() => {}); return r; }
  #signing = Promise.resolve(); // one at a time: each counts those before it
  async #sign(id, { files, ...terms }) {
    if (this.accounts[id].dry) throw Object.assign(new Error("Out of credit."), { status: 402 }); const { shelf } = this.servers.get(id), list = await shelf.list();
    if (!(files > 0 && files <= list.length)) throw new Error("Not so many files.");
    // Every address it signed for can ask it later, and is one account's alone.
    const { owner } = terms, mine = this.accounts[id].owners ?? {}; if (typeof owner !== "string" || Object.entries(this.accounts).some(([x, a]) => x !== id && a.owners?.[owner])) throw new Error("Bad request.");
    if (!mine[owner] && Object.keys(mine).length >= OWNERS) throw new Error("Too many addresses.");
    const height = await this.money.height(), good = (this.accounts[id].roots ?? []).filter((u) => u >= height); if (good.length >= ROOTS * (1 + (this.accounts[id].hold + this.accounts[id].answer) / this.money.day)) throw new Error("Too many roots.");
    const signed = await this.money.signRoot({ ...terms, files, root: rootOf(list, files), hold: this.accounts[id].hold, answer: this.accounts[id].answer }), { until } = readRoot(signed.value);
    this.#edit(id, (a) => { (a.owners ??= {})[owner] = Math.max(a.owners[owner] ?? 0, until); a.roots = [...good, until]; }); return signed;
  }
  /** Answers what was asked of it on the chain. One it cannot answer stays there for all to see. */
  async watch() {
    const ready = [];
    for (const q of await this.money.asked()) {
      if (ready.length === ANSWERS) break; // the soonest due first, and no more than go at once
      const id = Object.keys(this.accounts).find((x) => this.accounts[x].owners?.[q.owner]);
      try { if (!id) throw new Error("no such owner"); const { shelf } = this.servers.get(id); await shelf.list().catch((e) => this.log(`shelf: ${e.message}`)); const proof = await shelf.prove(q.files, q.file, q.block);
        // One the chain would refuse must not take the others down with it.
        if (!answers(q.root, q.files, q.file, q.block, proof)) throw new Error("not what was signed for"); ready.push({ ...q, proof }); } catch (e) { this.log(`cannot answer ${q.owner}: ${e.message}`); }
    }
    if (ready.length) await this.money.answer(ready); return ready.length;
  }
  /**
   * Moves what was earned out of the accounts' addresses; credit not used up stays,
   * where a new box of its owner's can see it. What is taken is written down first,
   * and counted once the address has sent it: a payment is never lost count of.
   */
  async collect(to) {
    for (const [id, a] of Object.entries(this.accounts)) {
      const amount = a.taking?.amount ?? Math.floor(Math.min(a.spent, a.received)) - (a.taken ?? 0); if (!a.taking && (amount < COLLECT || this.now() - (a.took ?? a.opened ?? 0) < WEEK)) continue;
      const taking = a.taking ?? { amount, nonce: await this.money.sent(id) }; if (!a.taking) this.#edit(id, (x) => { x.taking = taking; x.took = this.now(); });
      try { await this.money.collect(id, { ...taking, to }); } catch (e) { this.log(`collecting: ${e.message}`); }
    }
  }
  earned() { return Object.values(this.accounts).reduce((n, a) => n + Math.min(a.spent, a.received), 0); }
  #is(id, req) { const m = /^Basic (.+)$/.exec(req.headers.authorization ?? ""), [user, ...rest] = Buffer.from(m?.[1] ?? "", "base64").toString().split(":"); return user === id && createHash("sha1").update(rest.join(":")).digest("base64") === this.accounts[id].hash; }
  /** One lot of proofs an account at a time, and few in all: small questions about large files must not fill the memory. */
  async #prove(id, { files, asked }) {
    if (this.proving.has(id) || this.proving.size >= PROOFS) throw Object.assign(new Error("Busy."), { status: 429 }); this.proving.add(id);
    try { const out = [], { shelf } = this.servers.get(id); for (const [f, b] of asked.slice(0, 200)) out.push(await shelf.prove(files, f, b).catch(() => null)); return out; } finally { this.proving.delete(id); }
  }
  /** What the network reaches: POST /open; and for an account's owner its account, its shelf, proofs, a signature, and its files. */
  listener() {
    const server = http.createServer(async (req, res) => {
      const say = (status, o = {}) => { res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(o)); };
      try {
        if (req.method === "POST" && req.url === "/open") {
          let text = ""; for await (const c of req) if ((text += c).length > 1000) return say(413);
          return say(200, await this.open(JSON.parse(text)));
        }
        const [, id, rest] = /^\/(p[0-9a-f]{32})\/(.*)$/.exec(req.url) ?? [], server = this.servers.get(id), a = this.accounts[id];
        if (!a) return say(404);
        if (["account", "shelf", "prove", "sign"].includes(rest)) {
          if (!this.#is(id, req)) return say(401); if (rest === "account") return say(200, this.view(id)); if (!server) return say(402); if (rest === "shelf") return say(200, await server.shelf.list());
          let text = ""; for await (const c of req) if ((text += c).length > 20_000) return say(413); const q = JSON.parse(text);
          if (rest === "sign") return say(200, await this.sign(id, q));
          return say(200, await this.#prove(id, q));
        }
        if (!this.#is(id, req)) { req.resume(); return say(401); }
        // Before the first coin there is nothing here; the folders are made with the first file.
        if (!server) { req.resume(); return say(rest === "?create=true" ? 200 : 402); }
        // A file must be read whole to answer for it.
        const file = req.method === "POST" && rest !== "?create=true", length = Number(req.headers["content-length"] ?? NaN);
        if (file && !(length <= LARGEST)) { req.resume(); return say(413); }
        // 402: out of credit. Its folders may be made, and all of it read.
        if (file && a.dry) { req.resume(); return say(402); }
        if (file) {
          const came = this.coming.get(id) ?? 0; if (a.used + came + length > Math.min(a.bytes, this.#room(id) + this.free())) { req.resume(); return say(507); } this.coming.set(id, came + length);
          // What is still being written is not signed for: `config` is written in place. Cut off, its last bytes may yet land.
          const { coming } = server.shelf; coming.add(rest); res.on("close", () => { if (res.writableFinished) coming.delete(rest); else setTimeout(() => coming.delete(rest), 5000).unref(); });
        }
        await server.up; proxy(req, res, server.port, req.url.slice(id.length + 1));
      } catch (e) { say(e.status ?? 400, { error: e.message }); }
    });
    // A large file on a slow line may take as long as it needs, while it moves.
    server.requestTimeout = 0; server.setTimeout(5 * 60_000); return server;
  }
  async stop() { await Promise.all([...this.servers.values()].map((s) => s.kept.stop())); }
}
