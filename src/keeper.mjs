// Keeps other people's encrypted pieces for coin (NETWORK.md). An account is a key: it signs each request, and it has an append-only
// rest-server of its own here and an address that only it is told, so a payment needs no message. Its bill is for what this
// keeper signed that it holds, block by block, and goes on when its credit is used up: who comes back pays what is owed. Nothing at all is
// done or remembered for one before its first coin: anyone can ask. Without credit nothing more is taken, but what is there can be read until
// the last promise ends: an owner whose box died must get it back.
import { createHash, randomBytes } from "node:crypto";
import { chownSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";
import { start } from "./choices.mjs";
import { Count } from "./count.mjs";
import { asker, bill, dealText, mark, near, per, settle } from "./deal.mjs";
import { writeFile } from "./files.mjs";
import { ANSWERS } from "./ledger.mjs";
import { Kept, freePort, listening } from "./process.mjs";
import { proxy } from "./proxy.mjs";
import { Shelf, answers, bytesOf, readRoot, rootOf } from "./shelf.mjs";
import { collect, income } from "./till.mjs";

const ID = /^[a-z0-9]{1,200}$/;
const refuse = (status, text) => { throw Object.assign(new Error(text), { status }); };
const folderBytes = (dir) => { let n = 0; if (existsSync(dir)) for (const e of readdirSync(dir, { withFileTypes: true, recursive: true })) if (e.isFile() && e.name !== ".htpasswd") try { n += statSync(join(e.parentPath, e.name)).size; } catch {} return n; };

export class Keeper {
  /** money: the Ledger, or as much of it as is used. settings.offer: { on, bytes, rate, limits } and what is in choices.mjs; rate is coin for a TB for a block, limits what single others may owe, by name. */
  constructor({ dir, settings, state, money, count, program = "rest-server", as = {}, log = () => {} }) { Object.assign(this, { dir, settings, state, money, count: count ?? new Count(money, (id) => this.limit(id)), program, as, log, servers: new Map(), coming: new Map(), proving: new Set() }); this.count.holders.push(this); }
  get offer() { return { ...start("keeper"), ...this.settings.value.offer }; }
  get accounts() { return this.state.value.accounts; }
  /** Coin another may owe. */
  limit(id) { return this.offer.limits?.[id] ?? this.offer.owed; }
  #folder(id) { return join(this.dir, id); }
  edit(id, f) { this.state.change((s) => { f(s.accounts[id]); }); }
  get height() { return this.count.height; }
  async #now() { this.count.height = await this.money.recent(); return this.height; }
  /** Space not yet anyone's. */
  free() { return Math.max(0, this.offer.bytes - Object.entries(this.accounts).reduce((n, [id, a]) => n + Math.max(a.used, a.room) + (this.coming.get(id) ?? 0), 0)); }
  #left(id) { const a = this.accounts[id]; return a.received - bill(a, this.height); }
  /** For how many blocks there has been something here that its owner made no contract for: it costs nothing, so no more is taken then, and it is let go after `hold`. */
  #loose(id) { const { loose } = this.accounts[id]; return loose === undefined ? 0 : this.height - loose; }
  /** What another keeper has here, and what it is billed a block: its part of the count. */
  credit(peer) { return Object.entries(this.accounts).reduce((n, [id, a]) => n + (a.peer === peer ? this.#left(id) : 0), 0); }
  rate(peer) { return Object.values(this.accounts).reduce((n, a) => n + (a.peer === peer ? per(a) : 0), 0); }
  #good(id) { const { peer } = this.accounts[id]; return peer ? this.count.good(peer) : this.#left(id) > -this.limit(id); }
  async start() { mkdirSync(this.dir, { recursive: true }); if (this.as.uid) chownSync(this.dir, this.as.uid, this.as.gid); await this.#all(); }
  /** Opens what is not open: at the start, and later what could not be. */
  async #all() { for (const id of Object.keys(this.accounts)) if (!this.over && !this.servers.has(id) && this.accounts[id]) await this.#serve(id).catch((e) => this.log(`${id}: ${e.message}`)); }
  async #serve(id) {
    const folder = this.#folder(id), word = randomBytes(24).toString("base64url"); mkdirSync(folder, { recursive: true }); if (this.as.uid) chownSync(folder, this.as.uid, this.as.gid);
    // Only this program may ask it: whoever else is on this machine has no word for it.
    writeFile(join(folder, ".htpasswd"), `keeper:{SHA}${createHash("sha1").update(word).digest("base64")}\n`, 0o644);
    // A part is not what its name is the hash of. Its owner has a seal on it, which is better.
    const it = { port: 0, word: `Basic ${Buffer.from(`keeper:${word}`).toString("base64")}`, shelf: new Shelf(folder, join(this.dir, `${id}.shelf`)) };
    it.kept = new Kept(`keeper ${id.slice(-7)}`, { log: this.log, grace: 10_000, command: () => ({ program: this.program, ...this.as,
      args: ["--listen", `127.0.0.1:${it.port}`, "--path", folder, "--htpasswd-file", join(folder, ".htpasswd"), "--append-only", "--no-verify-upload"] }) });
    // Known at once: whoever is told that the deal stands may ask for a file before there is a port, and then waits for it.
    it.placed = freePort().then((port) => { it.port = port; if (!this.over) it.kept.start(); }); it.up = it.placed.then(() => listening(it.port)); it.up.catch(() => {});
    this.servers.set(id, it); try { await it.placed; } catch (e) { if (this.servers.get(id) === it) this.servers.delete(id); throw e; }
  }
  async #end(it) { await it?.placed.catch(() => {}); await it?.kept.stop(); }
  /** Signs a deal: from `at` on it is this one. */
  #deal(d) { return { ...d, sig: this.money.vouch(dealText(this.money.address, d)) }; }
  /**
   * For a key with nothing here, a signed offer, of which nothing is remembered; shown again as `deal` once it is paid, it is remembered. No room is kept free for it, and nothing
   * is billed before `sign`. word: the request as it was signed, kept so that a new box of its owner's can see what it agreed to. as: { id, ...signature } when it is another keeper's own.
   */
  async open(id, { deal, as }, word) {
    if (!ID.test(id)) refuse(400, "Bad request."); const peer = this.count.whose(as, id), height = await this.#now(), there = this.accounts[id];
    if (there) {
      if (peer !== there.peer) this.edit(id, (a) => { a.peer = peer; });
      return this.view(id);
    }
    const address = await this.money.addressFor(id);
    if (deal) {
      const { hold } = deal; if (deal.address !== address || deal.id !== id || !(height - deal.at <= hold) || !this.money.vouched(this.money.address, dealText(this.money.address, deal), deal.sig ?? {})) refuse(400, "No such offer.");
      const received = await this.money.received(address);
      if (received > 0 || (peer ? this.count.good(peer) : this.limit(id) > 0)) {
        if (this.accounts[id]) return this.view(id); if (!this.offer.on || deal.room !== 0) refuse(507, "No room for that here.");
        const { rate, answer, proof } = deal, now = this.#deal({ id, room: 0, rate, answer, hold, proof, address, at: height });
        this.state.change((s) => { s.accounts[id] = { ...now, peer, word, billed: 0, received, used: 0, files: 0, since: height, dry: null }; }); await this.#serve(id); return this.view(id);
      }
      return { deal, held: false, allows: this.#allows(id, peer) };
    }
    if (!this.offer.on || !(this.free() > 0)) refuse(507, "No room for that here.");
    return { deal: this.#deal({ id, room: 0, rate: this.offer.rate, ...this.promises(), address, at: height }), held: false };
  }
  /** What it promises whoever comes now, and keeps to for them whatever it promises later. */
  promises() { const { answer, hold, proof } = this.offer; return { answer, hold, proof }; }
  #allows(id, peer) { return peer ? this.count.allows(peer) : this.limit(id); }
  view(id) {
    const { room, rate, answer, hold, proof, address, at, sig, used, peer, word } = this.accounts[id], credit = this.#left(id);
    return { deal: { id, room, rate, answer, hold, proof, address, at, sig }, held: true, used, credit, bill: bill(this.accounts[id], this.height), height: this.height, stands: peer ? this.count.stands(peer) : credit, good: this.#good(id), allows: this.#allows(id, peer), word };
  }
  /** Reads what came in. One whose credit ended `hold` blocks ago, or that made no contract in all that time, and that no promise is still good for, is closed. */
  async tick() {
    await this.#all();
    const height = await this.#now();
    for (const [id, a] of Object.entries(this.accounts)) {
      let received; try { received = await income(this, id); } catch (e) { this.log(`payments: ${e.message}`); continue; }
      const used = folderBytes(this.#folder(id)); this.edit(id, (x) => { x.received = received; x.used = used; }); this.coming.delete(id);
      const good = this.#good(id); if (good ? a.dry !== null : a.dry === null) this.edit(id, (x) => { x.dry = good ? null : height; });
      const { dry, hold, room, since, until = 0 } = this.accounts[id], from = dry ?? (room ? null : since ?? null); if (from !== null && height - from > hold && until < await this.money.height().catch(() => 0)) await this.close(id); // a slow chain must not make it break its word
      else if (this.#loose(id) > hold && this.servers.has(id)) await this.#trim(id);
    }
  }
  /** Lets go of what no contract covers. Not while one is being signed. An account from before 2027-01-02 has roots and no note of how many files they cover: there nothing goes. */
  #trim(id) {
    const r = this.#signing.then(async () => {
      const a = this.accounts[id]; if (!a || !(this.#loose(id) > a.hold) || (a.files === undefined && a.until)) return; const { shelf } = this.servers.get(id);
      await shelf.list(); await shelf.trim(a.files ?? 0); this.edit(id, (x) => { delete x.loose; });
    }); this.#signing = r.catch(() => {}); return r;
  }
  async close(id) { await this.#end(this.servers.get(id)); this.servers.delete(id); this.state.change((s) => { delete s.accounts[id]; }); rmSync(this.#folder(id), { recursive: true, force: true }); rmSync(join(this.dir, `${id}.shelf`), { force: true }); }
  /**
   * The contract: this keeper signs the root of all it holds for an owner that has credit, and from this block on is paid for just that many bytes, as the owner's own
   * signed request says. Until the root ends the keeper can be asked for any block under it; it keeps them until then, paid or not.
   */
  sign(id, terms, word) { const r = this.#signing.then(() => this.#sign(id, terms, word)); this.#signing = r.catch(() => {}); return r; }
  #signing = Promise.resolve(); // one at a time: each counts those before it
  async #sign(id, { files, room, deal, ...terms }, word) {
    const a = this.accounts[id]; if (!this.#good(id)) refuse(402, "Out of credit."); const { shelf } = this.servers.get(id), list = await shelf.list();
    if (!(files > 0 && files <= list.length)) throw new Error("Not so many files."); if (room !== bytesOf(list, files)) throw new Error("Not so many bytes.");
    if (terms.owner !== id) throw new Error("Bad request."); // the key that has the deal is the one that can ask
    const height = await this.money.height(), good = (a.roots ?? []).filter((u) => u >= height); if (good.length >= this.offer.roots * (1 + (a.hold + a.answer) / this.money.day)) refuse(403, "Too many roots.");
    const signed = await this.money.signRoot({ ...terms, files, root: rootOf(list, files), hold: a.hold, answer: a.answer, pay: a.proof }), { until } = readRoot(signed.value);
    this.edit(id, (x) => {
      x.until = Math.max(x.until ?? 0, until); x.roots = [...good, until]; x.files = Math.max(x.files ?? 0, files); if (files === shelf.files.length && !this.servers.get(id).fresh) delete x.loose; else x.loose = this.height; // what came meanwhile has its own day
      if (room > x.room) { settle(x, this.height); x.room = room; x.sig = this.#deal({ ...x, id }).sig; if (word) x.word = word; }
    });
    return { ...signed, deal: this.view(id).deal };
  }
  /** Answers what was asked of it on the chain. One it cannot answer stays there for all to see. */
  async watch() {
    const ready = [];
    for (const q of await this.money.asked()) {
      if (ready.length === ANSWERS) break; // the soonest due first, and no more than go at once
      try { if (!this.accounts[q.owner]) throw new Error("no such owner"); const { shelf } = this.servers.get(q.owner); await shelf.list().catch((e) => this.log(`shelf: ${e.message}`)); const proof = await shelf.prove(q.files, q.file, q.block);
        // One the chain would refuse must not take the others down with it.
        if (!answers(q.root, q.files, q.file, q.block, proof)) throw new Error("not what was signed for"); ready.push({ ...q, proof }); } catch (e) { this.log(`cannot answer ${q.owner}: ${e.message}`); }
    }
    if (ready.length) await this.money.answer(ready, this.offer.hurry); return ready.length;
  }
  collect(to) { return collect(this, to); }
  earned() { return Object.values(this.accounts).reduce((n, a) => n + Math.min(bill(a, this.height), a.received), 0); }
  /** One lot of proofs an account at a time, and few in all: small questions about large files must not fill the memory. */
  async #prove(id, { files, asked }) {
    if (this.proving.has(id) || this.proving.size >= this.offer.proving) refuse(429, "Busy."); this.proving.add(id);
    try { const out = [], { shelf } = this.servers.get(id); for (const [f, b] of asked.slice(0, 200)) out.push(await shelf.prove(files, f, b).catch(() => null)); return out; } finally { this.proving.delete(id); }
  }
  /** What the network reaches: POST /open; and for an account's owner its account, its shelf, proofs, a signature, and its files. Each is signed. */
  listener() {
    const server = http.createServer(async (req, res) => {
      const say = (status, o = {}) => { res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(o)); }, no = (status) => { if (req.complete) return say(status); req.resume().on("end", () => say(status)); }; // heard out first: a line closed on who still sends looks like a keeper that is gone
      try {
        const height = await this.#now(), { method, url: path } = req, is = (mark) => asker(this.money, req.headers.authorization, { method, path, mark, height });
        const text = async () => { let t = ""; for await (const c of req) if ((t += c).length > 20_000) return null; return t; };
        if (method === "POST" && path === "/open") { const t = await text(); if (t === null) return say(413); const id = is(mark(t)); return id ? say(200, await this.open(id, JSON.parse(t), { header: req.headers.authorization, body: t })) : say(401); }
        const [, id, rest] = /^\/([a-z0-9]{1,200})\/(.*)$/.exec(path) ?? [], server = this.servers.get(id), a = this.accounts[id];
        if (["account", "shelf", "prove", "sign"].includes(rest)) {
          const t = method === "POST" ? await text() : undefined; if (t === null) return say(413); if (is(mark(t)) !== id) return say(401);
          if (!a) return say(404); if (rest === "account") return say(200, this.view(id)); if (!server) return say(503); if (rest === "shelf") { server.fresh = false; return say(200, await server.shelf.list()); }
          return say(200, rest === "sign" ? await this.sign(id, JSON.parse(t), { header: req.headers.authorization, body: t, path }) : await this.#prove(id, JSON.parse(t)));
        }
        const length = Number(req.headers["content-length"] ?? NaN); if (!id || is(method === "POST" ? String(length) : "-") !== id) return no(401);
        // Before the first coin there is nothing here; the folders are made with the first file.
        if (!a || !server) return no(!a && rest === "?create=true" ? 200 : a ? 503 : 402);
        // A file must be read whole to answer for it.
        const file = method === "POST" && rest !== "?create=true"; if (file && !(length <= this.offer.largest * 1e6)) return no(413);
        // 402: out of credit, or nothing was signed for what came a day ago. Its folders may be made, and all of it read.
        if (file && (!this.#good(id) || this.#loose(id) > this.money.day)) return no(402);
        if (file) {
          if (length > this.free()) return no(507); this.coming.set(id, (this.coming.get(id) ?? 0) + length); server.fresh = true; if (a.loose === undefined) this.edit(id, (x) => { x.loose = height; });
          // What is still being written is not signed for: `config` is written in place. Cut off, its last bytes may yet land.
          const { coming } = server.shelf; coming.add(rest); res.on("close", () => { if (res.writableFinished) coming.delete(rest); else setTimeout(() => coming.delete(rest), 5000).unref(); });
        }
        await server.up; proxy(req, res, server.port, path.slice(id.length + 1), { ...req.headers, authorization: server.word });
      } catch (e) { if (res.headersSent) res.destroy(); else say(e.status ?? 400, { error: e.message }); }
    });
    // A large file on a slow line may take as long as it needs, while it moves.
    server.requestTimeout = 0; server.setTimeout(5 * 60_000); return server;
  }
  async stop() { this.over = true; await Promise.all([...this.servers.values()].map((s) => this.#end(s))); }
}
