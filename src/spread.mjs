// Spreads one restic repository over several keepers, and reads it back from
// whichever still have it. restic speaks to it as to any REST server. Every
// file but `config` is named by its SHA-256, which does two jobs: it says which
// keepers hold the file, so no list of places is kept anywhere, and it shows
// whether what a keeper gives back is what it was given.
import { createHash, randomInt } from "node:crypto";
import http from "node:http";

const V2 = "application/vnd.x.restic.rest.v2", TYPES = ["data", "index", "keys", "snapshots"], RECENT = 8;
const sha256 = (x) => createHash("sha256").update(x).digest("hex");
export class KeeperError extends Error { constructor(kind, message) { super(message); this.kind = kind; } }

export class Spread {
  /** keepers: () => [{ id, url, user, password }]; copies: how many hold each piece of data. The small rest is with all. */
  constructor({ keepers, copies = 3, timeout = 60_000, log = () => {} }) { Object.assign(this, { keepers, copies, timeout, log, busy: new Map(), recent: new Map(), locks: new Map() }); }
  async #ask(k, path, { method = "GET", body, timeout = this.timeout, headers = {} } = {}) {
    this.busy.set(k.id, (this.busy.get(k.id) ?? 0) + 1);
    try {
      const auth = k.user ? { authorization: `Basic ${Buffer.from(`${k.user}:${k.password}`).toString("base64")}` } : {};
      const r = await fetch(`${k.url.replace(/\/*$/, "")}/${path}`, { method, body, headers: { ...auth, ...headers }, signal: AbortSignal.timeout(timeout) }), bytes = Buffer.from(await r.arrayBuffer());
      if (r.ok) return bytes;
      throw new KeeperError({ 402: "unpaid", 404: "missing", 403: "refused", 401: "refused", 507: "full" }[r.status] ?? "unreachable", `answered ${r.status}`);
    } catch (e) { throw e instanceof KeeperError ? e : new KeeperError("unreachable", "cannot be reached"); } finally { this.busy.set(k.id, this.busy.get(k.id) - 1); }
  }
  /** Every keeper, those that should hold this file first. The same on any box, whatever order they are listed in. */
  order(name) { return this.keepers().map((k) => [sha256(`${k.id} ${name}`), k]).sort(([a], [b]) => (a < b ? -1 : 1)).map(([, k]) => k); }
  async #put(k, type, name, body) {
    const path = type === "config" ? "config" : `${type}/${name}`;
    try { await this.#ask(k, path, { method: "POST", body }); } catch (e) {
      // An append-only server refuses a file it has. It must be this one, whole.
      if (e.kind !== "refused" || !(await this.#ask(k, path).catch(() => null))?.equals(body)) throw e;
    }
  }
  /** Stores a file with enough keepers, going on to the next when one fails. Fewer than two is not stored. */
  async put(type, name, body) {
    if (type !== "config" && sha256(body) !== name) throw new KeeperError("bad", "The file does not match its name.");
    const order = this.order(name), want = type === "data" ? Math.min(this.copies, order.length) : order.length, errors = []; let done = 0;
    while (done < want && order.length) {
      const now = order.splice(0, want - done);
      for (const [i, r] of (await Promise.allSettled(now.map((k) => this.#put(k, type, name, body)))).entries()) if (r.status === "fulfilled") done++; else { errors.push(r.reason); this.log(`keeper ${now[i].id}: ${r.reason.message}`); }
    }
    if (done < Math.min(2, this.keepers().length) || !done) throw new KeeperError(errors.length && errors.every((e) => e.kind === "full") ? "full" : "unreachable", "Too few keepers took it.");
    return done;
  }
  /** One keeper's copy, if it is true to its name. */
  async #copy(k, type, name) {
    const body = await this.#ask(k, `${type}/${name}`);
    if (sha256(body) !== name) throw new KeeperError("bad", "gave back something else");
    return body;
  }
  /** A file, from the least busy keeper that has it whole. */
  async get(type, name) {
    if (type === "config") {
      const seen = new Map();
      for (const r of await Promise.allSettled(this.keepers().map((k) => this.#ask(k, "config", { timeout: 15_000 })))) if (r.status === "fulfilled") { const key = r.value.toString("hex"); seen.set(key, (seen.get(key) ?? 0) + 1); } else if (r.reason.kind !== "missing") seen.away = (seen.away ?? 0) + 1;
      if (seen.size) return Buffer.from([...seen].sort((a, b) => b[1] - a[1])[0][0], "hex");
      throw new KeeperError(seen.away || !this.keepers().length ? "unreachable" : "missing", "No keeper has it.");
    }
    const key = `${type}/${name}`; if (this.recent.has(key)) return this.recent.get(key);
    const found = (async () => {
      const order = this.order(name), first = order.splice(0, type === "data" ? this.copies : order.length); let away = false;
      for (const group of [first, order]) while (group.length) {
        const load = (k) => this.busy.get(k.id) ?? 0, k = group.reduce((a, b) => (load(b) < load(a) ? b : a)); group.splice(group.indexOf(k), 1);
        try { return await this.#copy(k, type, name); } catch (e) { if (e.kind !== "missing") { away = true; this.log(`keeper ${k.id}: ${key.slice(0, 13)} ${e.message}`); } }
      }
      throw new KeeperError(away ? "unreachable" : "missing", "No keeper has it whole.");
    })();
    // restic reads a piece in parts: the last few are kept whole.
    this.recent.set(key, found); found.catch(() => this.recent.delete(key)); if (this.recent.size > RECENT) this.recent.delete(this.recent.keys().next().value);
    return found;
  }
  /** What each keeper says it has: { has: Map(name => { size, at: [keeper] }), away: [keeper] }. */
  async holdings(type) {
    const keepers = this.keepers(), has = new Map(), away = [];
    for (const [i, r] of (await Promise.allSettled(keepers.map((k) => this.#ask(k, `${type}/`, { headers: { accept: V2 } })))).entries()) {
      if (r.status === "rejected") { if (r.reason.kind !== "missing") away.push(keepers[i]); continue; }
      let list; try { list = JSON.parse(r.value) ?? []; } catch { away.push(keepers[i]); continue; }
      for (const { name, size } of list) { if (!/^[0-9a-f]{64}$/.test(name)) continue; if (!has.has(name)) has.set(name, { size: Number(size) || 0, at: [] }); has.get(name).at.push(keepers[i]); }
    }
    return { has, away };
  }
  async list(type) {
    const { has, away } = await this.holdings(type), all = this.keepers().length;
    // With as many away as there are copies, a file could be missing from the list unseen.
    if (!all || away.length >= Math.min(this.copies, all)) throw new KeeperError("unreachable", "Too many keepers are away to know what is there.");
    return [...has].map(([name, { size }]) => ({ name, size }));
  }
  /**
   * Whether a keeper still has what it had: counts it, and reads back pieces it
   * cannot foresee. { ok, pieces, bytes, read, lost, bad }. Throws when it is away.
   */
  async audit(k, { had = 0, sample = 5 } = {}) {
    const list = JSON.parse(await this.#ask(k, "data/", { headers: { accept: V2 } })) ?? [], r = { pieces: list.length, bytes: list.reduce((n, x) => n + x.size, 0), read: 0, lost: Math.max(0, had - list.length), bad: 0 };
    for (let left = [...list]; r.read + r.bad < sample && left.length;) { const [{ name }] = left.splice(randomInt(left.length), 1); try { await this.#copy(k, "data", name); r.read++; } catch (e) { if (e.kind === "unreachable") throw e; r.bad++; } }
    return { ok: !r.lost && !r.bad, ...r };
  }
  /** Brings every file back to its number of copies. A keeper in `without` counts for nothing. { copied, short }. */
  async repair({ without = [] } = {}) {
    let copied = 0, short = 0; const out = new Set(without);
    for (const type of TYPES) {
      const { has } = await this.holdings(type);
      for (const [name, { at }] of has) {
        const good = new Set(at.map((k) => k.id).filter((id) => !out.has(id))), order = this.order(name).filter((k) => !out.has(k.id)), want = type === "data" ? Math.min(this.copies, order.length) : order.length;
        for (const k of order) { if (good.size >= want) break; if (good.has(k.id)) continue; try { await this.#put(k, type, name, await this.get(type, name)); good.add(k.id); copied++; } catch (e) { this.log(`repair at ${k.id}: ${e.message}`); } }
        if (good.size < want) short++;
      }
    }
    const config = await this.get("config").catch(() => null);
    if (config) for (const k of this.keepers()) if (!out.has(k.id)) await this.#put(k, "config", "config", config).catch(() => {});
    return { copied, short };
  }
  /** Makes room for the repository at every keeper. One that has it says so, which is well. */
  async create() { const r = await Promise.allSettled(this.keepers().map((k) => this.#ask(k, "?create=true", { method: "POST" }))); if (!r.some((x) => x.status === "fulfilled")) throw new KeeperError("unreachable", "No keeper can be reached."); }

  /** What restic speaks to. On loopback only: it holds every keeper's login. */
  listener() {
    const STATUS = { missing: 404, full: 507, refused: 403, bad: 400 };
    return http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url, "http://x"), [, type, name] = /^\/(\w*)\/?([0-9a-f]{64})?$/.exec(url.pathname) ?? [], chunks = [];
        for await (const c of req) chunks.push(c);
        const body = Buffer.concat(chunks), send = (x, status = 200, headers = {}) => { res.writeHead(status, { "content-length": x.length, ...headers }); res.end(req.method === "HEAD" ? undefined : x); };
        if (type === "" && req.method === "POST") { await this.create(); return send(Buffer.alloc(0)); }
        if (type === "locks") {
          // One box, one restic at a time: its locks stay here, not with keepers that delete nothing.
          if (!name) return send(Buffer.from(JSON.stringify([...this.locks].map(([n, b]) => ({ name: n, size: b.length })))), 200, { "content-type": V2 });
          if (req.method === "POST") this.locks.set(name, body); else if (req.method === "DELETE") this.locks.delete(name); else if (!this.locks.has(name)) return send(Buffer.alloc(0), 404); else return send(this.locks.get(name));
          return send(Buffer.alloc(0));
        }
        if (type !== "config" && !TYPES.includes(type)) return send(Buffer.alloc(0), 404);
        if (type !== "config" && !name) return send(Buffer.from(JSON.stringify(await this.list(type))), 200, { "content-type": V2 });
        if (req.method === "POST") { await this.put(type, name ?? "config", body); return send(Buffer.alloc(0)); }
        if (req.method === "DELETE") return send(Buffer.alloc(0), 403);
        const file = await this.get(type, name), range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
        if (!range) return send(file);
        const from = Number(range[1]), to = Math.min(range[2] ? Number(range[2]) : Infinity, file.length - 1);
        if (from > to) return send(Buffer.alloc(0), 416);
        send(file.subarray(from, to + 1), 206, { "content-range": `bytes ${from}-${to}/${file.length}` });
      } catch (e) { if (!res.headersSent) res.writeHead(STATUS[e.kind] ?? 503); res.end(); }
    });
  }
}
