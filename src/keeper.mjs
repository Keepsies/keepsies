// Keeps other people's encrypted pieces for coin. Each account has an
// append-only rest-server of its own, and an address that only it is told, so
// a payment needs no message: what that address has received is its credit.
// Storing uses the credit up. With none left nothing more is taken, but what is
// there can be read for GRACE days: an owner whose box died must get it back.
import { createHash } from "node:crypto";
import { chownSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";
import { Kept, freePort } from "./process.mjs";
import { writeFile } from "./files.mjs";
import { proxy } from "./keep.mjs";

const DAY = 24 * 3600_000, WEEK = 7 * DAY;
export const GRACE = 30, UNPAID = 1; // days to read after the credit ends; days an account may wait for its first coin
const ID = /^p[0-9a-f]{32}$/;
const folderBytes = (dir) => { let n = 0; if (existsSync(dir)) for (const e of readdirSync(dir, { withFileTypes: true, recursive: true })) if (e.isFile()) try { n += statSync(join(e.parentPath, e.name)).size; } catch {} return n; };

export class Keeper {
  /** money: { addressFor(id), received(address) }, in whole coin. settings.offer: { on, bytes, price }, the price a GB a week. */
  constructor({ dir, settings, state, money, program = "rest-server", as = {}, log = () => {}, now = Date.now }) { Object.assign(this, { dir, settings, state, money, program, as, log, now, servers: new Map() }); }
  get offer() { return this.settings.value.offer; }
  get accounts() { return this.state.value.accounts; }
  #folder(id) { return join(this.dir, id); }
  #edit(id, f) { this.state.change((s) => { f(s.accounts[id]); }); }
  /** Space not yet promised to anyone. */
  free() { return Math.max(0, this.offer.bytes - Object.values(this.accounts).reduce((n, a) => n + a.bytes, 0)); }
  async start() { mkdirSync(this.dir, { recursive: true }); if (this.as.uid) chownSync(this.dir, this.as.uid, this.as.gid); for (const id of Object.keys(this.accounts)) await this.#serve(id); }
  async #serve(id) {
    const a = this.accounts[id], folder = this.#folder(id); mkdirSync(folder, { recursive: true }); if (this.as.uid) chownSync(folder, this.as.uid, this.as.gid);
    writeFile(join(folder, ".htpasswd"), `${id}:{SHA}${a.hash}\n`, 0o644);
    // A part is not what its name is the hash of. Its owner has a seal on it, which is better.
    const port = await freePort(), kept = new Kept(`keeper ${id.slice(0, 7)}`, { log: this.log, grace: 10_000, command: () => ({ program: this.program, ...this.as,
      args: ["--listen", `127.0.0.1:${port}`, "--path", folder, "--htpasswd-file", join(folder, ".htpasswd"), "--max-size", String(a.bytes), "--append-only", "--no-verify-upload"] }) });
    this.servers.set(id, { port, kept }); kept.start();
  }
  /** Opens an account, or says how one stands to whoever holds its password. */
  async open({ user, hash, bytes }) {
    if (!ID.test(user) || !/^[A-Za-z0-9+/]{27}=$/.test(hash)) throw Object.assign(new Error("Bad request."), { status: 400 });
    const there = this.accounts[user];
    if (there) { if (there.hash !== hash) throw Object.assign(new Error("No."), { status: 403 }); return this.view(user); }
    if (!this.offer.on || !Number.isSafeInteger(bytes) || bytes < 1e6 || bytes > this.free()) throw Object.assign(new Error("No room for that here."), { status: 507 });
    const address = await this.money.addressFor(user);
    this.state.change((s) => { s.accounts[user] = { hash, bytes, price: this.offer.price, address, received: 0, spent: 0, used: 0, at: this.now(), opened: this.now(), dry: this.now() }; });
    await this.#serve(user); return this.view(user);
  }
  view(id) {
    const a = this.accounts[id], credit = a.received - a.spent, weekly = (a.used / 1e9) * a.price;
    return { address: a.address, price: a.price, bytes: a.bytes, used: a.used, credit, weekly, until: weekly ? Math.round(this.now() + (credit / weekly) * WEEK) : null };
  }
  /** Reads what came in and takes what the last while cost. One not paid is closed when its time is up. */
  async tick() {
    for (const [id, a] of Object.entries(this.accounts)) {
      let received = a.received; try { received = Math.max(received, await this.money.received(a.address)); } catch (e) { this.log(`payments: ${e.message}`); continue; }
      const used = folderBytes(join(this.#folder(id))), now = this.now();
      this.#edit(id, (x) => {
        // The larger of before and now: storing much between two looks is not free.
        x.spent = Math.min(received, x.spent + (Math.max(used, x.used) / 1e9) * x.price * Math.max(0, now - x.at) / WEEK);
        Object.assign(x, { received, used, at: now }); if (received - x.spent > 0) x.dry = null; else x.dry ??= now;
      });
      const b = this.accounts[id]; if (b.dry && now - b.dry > (b.received ? GRACE : UNPAID) * DAY) await this.close(id);
    }
  }
  async close(id) { await this.servers.get(id)?.kept.stop(); this.servers.delete(id); this.state.change((s) => { delete s.accounts[id]; }); rmSync(this.#folder(id), { recursive: true, force: true }); }
  earned() { return Object.values(this.accounts).reduce((n, a) => n + a.spent, 0); }
  #is(id, req) { const m = /^Basic (.+)$/.exec(req.headers.authorization ?? ""), [user, ...rest] = Buffer.from(m?.[1] ?? "", "base64").toString().split(":"); return user === id && createHash("sha1").update(rest.join(":")).digest("base64") === this.accounts[id].hash; }
  /** What the network reaches: POST /open, GET /<id>/account, and each account's own files. */
  listener() {
    return http.createServer(async (req, res) => {
      const say = (status, o = {}) => { res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(o)); };
      try {
        if (req.method === "POST" && req.url === "/open") {
          let text = ""; for await (const c of req) if ((text += c).length > 1000) return say(413);
          return say(200, await this.open(JSON.parse(text)));
        }
        const [, id, rest] = /^\/(p[0-9a-f]{32})\/(.*)$/.exec(req.url) ?? [], server = this.servers.get(id);
        if (!server) return say(404);
        if (rest === "account") return this.#is(id, req) ? say(200, this.view(id)) : say(401);
        // 402: out of credit. Its folders may be made, and all of it read.
        if (req.method === "POST" && rest !== "?create=true" && this.accounts[id].dry) { req.resume(); return say(402); }
        proxy(req, res, server.port, req.url.slice(id.length + 1));
      } catch (e) { say(e.status ?? 400, { error: e.message }); }
    });
  }
  async stop() { await Promise.all([...this.servers.values()].map((s) => s.kept.stop())); }
}
