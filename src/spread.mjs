// Spreads one restic repository over many keepers, and reads it back from
// whichever still have it. restic speaks to it as to any REST server. Every
// file is cut into parts, one to a keeper, and any 2 in 5 of them make it whole.
// A file's name decides which keepers hold it, so no list of places is kept
// anywhere; each part is sealed with a key from the recovery key, so a part that
// was changed, swapped or made up is known for what it is.
import { createHash, createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { join } from "node:path";
import { start } from "./choices.mjs";
import { decode, encode } from "./code.mjs";
import { signed } from "./deal.mjs";
import { fileLeaf, fileTree } from "./merkle.mjs";
import { HEAD as PART, SEAL, answers, rootOf } from "./shelf.mjs";

const V2 = "application/vnd.x.restic.rest.v2", TYPES = ["data", "index", "keys", "snapshots"], RECENT = 8, HEAD = SEAL + PART;
const { wanted: WANTED, stretch: STRETCH } = start("network"); // parts of a file, when there are as many keepers; times its size they take
/** What each keeper has whole, for nothing opens without it: any one part is enough. */
const EACH = /^(config$|keys\/)/;
/** restic reads every one of these it is told of before it does anything: one that broke off while it was sent, and that no keeper deletes, would stop all that comes after. */
const READ_ALL = /^(index|snapshots)\//;
/** How a file is cut for so many keepers: any m of n parts make it whole. It takes `stretch` times its room. */
export const codeFor = (keepers, wanted = WANTED, stretch = STRETCH) => { const n = Math.min(wanted, keepers), m = Math.max(1, Math.floor(n / stretch)); return { m, n, enough: Math.min(n, m + Math.max(1, (n - m) >> 1)) }; };
/** A file from its one part, when one is enough. Parts of different numbers differ in their bytes, and say the same. */
const whole = ({ i, part, length }) => decode(new Map([[i, part]]), 1, length);
const sha256 = (x) => createHash("sha256").update(x).digest("hex");
/** Blocks to ask for that nobody can foresee: [file, block] each. */
export const pick = (files, n = 100) => Array.from({ length: n }, () => [randomInt(files), randomInt(2 ** 32)]);
export class KeeperError extends Error { constructor(kind, message) { super(message); this.kind = kind; } }

const AGAIN = 5 * 60_000; // ms before one that went silent is tried again
/** One request, given up when nothing has moved for `timeout` ms: a large file on a slow line may take as long as it needs. */
const send = (url, { method, body, headers, timeout }) => new Promise((resolve, reject) => {
  const req = (url.startsWith("https:") ? https : http).request(url, { method, headers: { ...headers, ...(method === "POST" && { "content-length": Buffer.byteLength(body ?? "") }) }, agent: false, timeout }, async (res) => {
    try { const all = []; for await (const b of res) all.push(b); resolve({ status: res.statusCode, bytes: Buffer.concat(all) }); } catch (e) { reject(e); }
  });
  req.on("timeout", () => req.destroy(new Error("silent"))).on("error", reject).end(body);
});

export class Spread {
  /** known: how many keepers were ever known, those let go too. keepers: () => [{ id, url, who, height }], who being this owner's key there and height() that of the chain; seal: a secret from the recovery key. */
  constructor({ keepers, seal, known = () => keepers().length, timeout = 60_000, log = () => {} }) { Object.assign(this, { keepers, seal, known, timeout, log, split: 0, missed: 0, assumed: new Map(), aside: () => ({ old: [], gone: [] }), busy: new Map(), recent: new Map(), locks: new Map(), sizes: new Map(), silent: new Map(), asked: new Map(), wanted: WANTED, stretch: STRETCH }); }
  /** Where files of READ_ALL stay until enough keepers have them: one folder for each key, for what one key locked is nothing to another. */
  keepUnsent(folder) { this.unsent = join(folder, sha256(Buffer.concat([Buffer.from("unsent "), this.seal])).slice(0, 16)); }
  #unsentAt(path) { return this.unsent && READ_ALL.test(path) ? join(this.unsent, path.replace("/", "-")) : null; }
  /** Kept in case the line breaks. With no room for it here the file is sent all the same. */
  #keep(path, body) { const at = this.#unsentAt(path); if (at) try { mkdirSync(this.unsent, { recursive: true }); writeFileSync(`${at}.new`, body); renameSync(`${at}.new`, at); } catch (e) { this.log(`${path.slice(0, 14)} is not kept here: ${e.message}`); } }
  #sent(path) { const at = this.#unsentAt(path); if (at) try { rmSync(at, { force: true }); } catch (e) { this.log(e.message); } }
  /** Sends what broke off. What still finds too few keepers stays, and is never read from here: a backup that only this machine can read is none. */
  async #sendUnsent(type) {
    let left = []; try { left = readdirSync(this.unsent); } catch {}
    for (const x of left) {
      const [, of, name] = /^([a-z]+)-([0-9a-f]{64})$/.exec(x) ?? []; if (of !== type) continue;
      let body; try { body = readFileSync(join(this.unsent, x)); } catch { continue; }
      if (sha256(body) !== name) this.#sent(`${of}/${name}`); else await this.put(type, name, body).catch((e) => this.log(`${x.slice(0, 14)} is still not sent: ${e.message}`));
    }
  }
  #code(keepers) { return codeFor(keepers, this.wanted, this.stretch); }
  async #ask(k, path, { method = "GET", body, timeout = this.timeout, headers = {} } = {}) {
    // A box that is gone does not say so: each request to it would wait in vain. One of them finds out if it is back.
    if (Date.now() < this.silent.get(k.id)) throw new KeeperError("unreachable", "is silent"); if (this.silent.has(k.id)) this.silent.set(k.id, Date.now() + AGAIN);
    this.busy.set(k.id, (this.busy.get(k.id) ?? 0) + 1); const began = Date.now();
    try {
      const auth = k.who ? { authorization: signed(k.who, k.id, { method, path: `/${k.who.id}/${path}`, body, file: method === "POST" && !["prove", "sign"].includes(path), height: await k.height() }) } : {};
      const r = await send(`${k.url.replace(/\/*$/, "")}/${path}`, { method, body, headers: { ...auth, ...headers }, timeout }); this.silent.delete(k.id);
      if (r.status >= 200 && r.status < 300) return r.bytes;
      throw new KeeperError({ 402: "unpaid", 404: "missing", 403: "refused", 401: "refused", 507: "full" }[r.status] ?? "unreachable", `answered ${r.status}`);
    } catch (e) {
      // The way to a box that is gone may close by itself, after half a minute. One that is only refused is known at once.
      if (!(e instanceof KeeperError) && Date.now() - began > timeout / 10) this.silent.set(k.id, Date.now() + AGAIN);
      throw e instanceof KeeperError ? e : new KeeperError("unreachable", "cannot be reached");
    } finally { this.busy.set(k.id, this.busy.get(k.id) - 1); }
  }
  /** Every keeper, those that should hold this file first. The same on any box, whatever order they are listed in. As many quick ones as the owner wants come before the rest, to be given a part and to be asked for it. */
  order(name) {
    const all = this.keepers().map((k) => [sha256(`${k.id} ${name}`), k]).sort(([a], [b]) => (a < b ? -1 : 1)).map(([, k]) => k), first = all.filter((k) => k.quick).slice(0, this.fast ?? 0);
    return [...first, ...all.filter((k) => !first.includes(k))];
  }

  // A part as a keeper holds it: seal (32), its number, m, n, 0, the file's length (4), then the part.
  // The seal is over its name, which part it is and the root of it all, so a keeper's list shows what each is.
  #sealed(path, head, leaf) { return createHmac("sha256", this.seal).update(path).update("\0").update(head).update(leaf).digest(); }
  #mac(path, rest) { const t = fileTree(rest); return this.#sealed(path, rest.subarray(0, PART), fileLeaf(t.root, t.size)); }
  #wrap(path, i, { m, n }, length, part) { const rest = Buffer.concat([Buffer.from([i, m, n, 0, 0, 0, 0, 0]), part]); rest.writeUInt32BE(length, 4); return Buffer.concat([this.#mac(path, rest), rest]); }
  #head(b, at = SEAL) { return { i: b[at], m: b[at + 1], n: b[at + 2], length: b.readUInt32BE(at + 4) }; }
  #open(path, b) {
    if (b.length < HEAD || !timingSafeEqual(b.subarray(0, 32), this.#mac(path, b.subarray(32)))) throw new KeeperError("bad", "gave back something else");
    const head = this.#head(b); this.split = Math.max(this.split, head.n); return { ...head, part: b.subarray(HEAD) };
  }
  /**
   * That not all who hold this are found: a part, under the seal, was made for more keepers than were ever known here. What those known do not have may
   * then be with the others, and is no proven loss. { found, of } or null.
   */
  get unfound() { const found = this.known(); return this.split > found ? { found, of: this.split } : null; }
  async #part(k, path) { return this.#open(path, await this.#ask(k, path)); }
  /** Gives a keeper a part. An append-only server refuses a file it has: then what it has must be in order. */
  async #give(k, path, wrapped) {
    try { await this.#ask(k, path, { method: "POST", body: wrapped }); } catch (e) { if (e.kind !== "refused") throw e; const there = await this.#part(k, path).catch(() => null); if (!there || there.m !== wrapped[33] || (there.m > 1 ? there.i !== wrapped[32] || there.n !== wrapped[34] : !whole(there).equals(whole({ ...this.#head(wrapped), part: wrapped.subarray(HEAD) })))) throw e; }
  }
  /** One part each keeper was asked to take since it was last looked at, taken or not. Any of them, by chance: one that refuses most cannot know by which it is judged. */
  #note(k, path, w) { const of = (this.asked.get(k.id)?.of ?? 0) + 1; this.asked.set(k.id, Math.random() * of < 1 ? { path, i: w[32], m: w[33], n: w[34], size: w.length, of } : { ...this.asked.get(k.id), of }); }
  /** Offers a keeper again what it should have. False when that cannot be made whole now, which is not its fault. */
  async offer(k, { path, i, m, n }) { let body; try { ({ body } = await this.#gather(path)); } catch { return false; } await this.#give(k, path, this.#wrap(path, i, { m, n }, body.length, encode(body, m, n)[i])); return true; }
  /** Gives these parts out, each to the next keeper in line when one fails. Returns those taken, and what the keepers that did not said. */
  async #deal(path, wrapped, line) {
    const errors = [], took = [];
    await Promise.all(wrapped.map(async (w) => { for (let k; (k = line.shift());) try { await this.#give(k, path, w); this.#note(k, path, w); took.push(w); return; } catch (e) { this.#note(k, path, w); e.keeper = k.id; errors.push(e); this.log(`keeper ${k.id}: ${e.message}`); } }));
    return { errors, took };
  }
  /** Stores a file with enough keepers to lose several of them, or throws. */
  async put(type, name, body) {
    const config = type === "config", path = config ? type : `${type}/${name}`, each = EACH.test(path);
    if (!config && sha256(body) !== name) throw new KeeperError("bad", "The file does not match its name.");
    const line = this.order(path), code = this.#code(line.length), { m, n, enough } = each ? { ...code, m: 1 } : code;
    if (!n) throw new KeeperError("unreachable", "There are no keepers.");
    this.#keep(path, body);
    const { took: { length: done }, errors } = await this.#deal(path, encode(body, m, n).map((p, i) => this.#wrap(path, i, { m, n }, body.length, p)), line);
    if (done < enough) throw new KeeperError(errors.every((e) => e.kind === "full") ? "full" : "unreachable", "Too few keepers took it.");
    this.#sent(path);
    this.sizes.set(path, { length: body.length, need: m }); return done;
  }
  /** A file made whole from the first good parts, asked of the least busy keepers. */
  async get(type, name) {
    const path = type === "config" ? type : `${type}/${name}`; if (this.recent.has(path)) return this.recent.get(path);
    const found = this.#gather(path).then((x) => x.body);
    // restic reads a file in stretches: the last few are kept whole.
    this.recent.set(path, found); found.catch(() => this.recent.delete(path)); if (this.recent.size > RECENT) this.recent.delete(this.recent.keys().next().value);
    return found;
  }
  /** A file made whole. It may be there cut in more than one way, for fewer keepers and for more: parts of one way go together when it takes as many of them (m). */
  async #gather(path) {
    const line = this.order(path), likely = line.splice(0, this.#code(line.length).n), ways = new Map(), first = EACH.test(path) ? 1 : this.#code(likely.length + line.length).m; let away = false, length;
    const next = () => { const from = likely.length ? likely : line, load = (k) => this.busy.get(k.id) ?? 0; if (!from.length) return null; const k = from.reduce((a, b) => (load(b) < load(a) ? b : a)); from.splice(from.indexOf(k), 1); return k; };
    const lacks = () => (ways.size ? Math.min(...[...ways].map(([m, parts]) => m - parts.size)) : first);
    while (lacks() > 0) {
      const asked = []; for (let k; asked.length < lacks() && (k = next());) asked.push(k); if (!asked.length) break;
      await Promise.all(asked.map(async (k) => {
        try { const p = await this.#part(k, path); length = p.length; if (!ways.has(p.m)) ways.set(p.m, new Map()); ways.get(p.m).set(p.i, p.part); }
        catch (e) { if (e.kind !== "missing") { away = true; this.log(`keeper ${k.id}: ${path.slice(0, 13)} ${e.message}`); } }
      }));
    }
    const [m, parts] = [...ways].find(([m, parts]) => parts.size >= m) ?? []; // When each of them has answered, asking again brings nothing: restic would do so for a quarter of an hour.
    if (!m && !away) this.missed = Date.now();
    if (!m) throw new KeeperError(away || !this.keepers().length ? "unreachable" : "missing", "Too few keepers have it.");
    const body = decode(parts, m, length); if (path !== "config" && sha256(body) !== path.split("/")[1]) throw new KeeperError("bad", "It does not match its name.");
    return { body };
  }
  /** What each keeper says it has: { has: Map(name => [keepers]), away: [keepers] }. */
  async holdings(type) {
    const keepers = this.keepers(), has = new Map(), away = [];
    for (const [i, r] of (await Promise.allSettled(keepers.map((k) => this.#ask(k, `${type}/`, { headers: { accept: V2 } })))).entries()) {
      if (r.status === "rejected") { if (r.reason.kind !== "missing") away.push(keepers[i]); continue; }
      let list; try { list = JSON.parse(r.value) ?? []; } catch { away.push(keepers[i]); continue; }
      for (const { name } of list) if (/^[0-9a-f]{64}$/.test(name)) { if (!has.has(name)) has.set(name, []); has.get(name).push(keepers[i]); }
    }
    return { has, away };
  }
  /** The start of a part: enough to know its number and its file's length. Not proof of the rest. */
  async #peek(k, path) { const b = await this.#ask(k, path, { headers: { range: `bytes=0-${HEAD - 1}` } }); if (b.length < HEAD) throw new KeeperError("bad", "gave back something else"); return this.#head(b); }
  /** As restic is told it. `left`: of indexes and snapshots only what can be read now. `all`: also what was set aside as gone. */
  async list(type, { left: readable = false, all: every = false } = {}) {
    await this.#sendUnsent(type);
    const { has, away } = await this.holdings(type), all = this.keepers().length;
    // With half of them away, a file could be missing from the list unseen.
    if (!all || away.length * 2 >= all) throw new KeeperError("unreachable", "Too many keepers are away to know what is there.");
    // Data that cannot be made whole is not there: what broke off while it was sent is in no backup and bothers nobody, and restic's check misses what a backup needs. Those away may have what lacks.
    // Of the rest restic reads every one it is told of, and must fail when it cannot: a machine that found too few of the keepers would else take the backup for empty.
    const names = [...has.keys()], left = [...names], there = new Map();
    await Promise.all(Array.from({ length: 16 }, async () => { for (let name; (name = left.pop());) {
      const path = `${type}/${name}`; for (const k of this.sizes.has(path) ? [] : has.get(name)) try { const { length, m } = await this.#peek(k, path); this.sizes.set(path, { length, need: m }); break; } catch {}
      const { length = 0, need = 0 } = this.sizes.get(path) ?? {};
      // Fewer than are always enough: which parts they have decides, for a file may be cut in two ways.
      const parts = new Map(), whole = async (more = away.length) => { for (const k of has.get(name)) try { const { i, m } = await this.#peek(k, path); if (!parts.has(m)) parts.set(m, new Set()); if (parts.get(m).add(i).size + more >= m) return true; } catch {} return false; };
      if (type !== "data" || has.get(name).length + away.length >= need || await whole()) there.set(name, length);
      if (type === "data" && away.length && there.has(name) && has.get(name).length < need && !await whole(0)) this.assumed.set(name, Date.now()); // there only if those away have it
    } }));
    if (there.size < names.length) this.missed = Date.now();
    // Set aside after a loss: what was written anew, and what is gone for as long as it is. One that can be made whole again is back.
    const { old, gone } = this.aside(), sure = new Set(gone), some = readable && type !== "data"; for (const n of old) there.delete(n); const asked = new Map(there);
    const doubt = [...there.keys()].filter((n) => some || (!every && sure.has(n)));
    await Promise.all(Array.from({ length: 16 }, async () => { for (let n; (n = doubt.pop());) await this.#gather(`${type}/${n}`).catch((e) => { if (e.kind !== "missing" && !sure.has(n)) return this.#gather(`${type}/${n}`); throw e; }).catch(() => there.delete(n)); }));
    const told = some && !there.size ? asked : there; // none that can be read is never told as none: that would be an empty backup
    return names.filter((n) => told.has(n)).map((name) => ({ name, size: told.get(name) }));
  }
  /**
   * What is lost: of indexes and snapshots the names nobody can make whole, how many are whole backups (snapshots), all indexes, and whether a data file is there. Throws while any keeper is away or not found: then nothing is
   * proven lost.
   */
  async lost() {
    const sure = async () => { const { away } = await this.holdings("data"); if (this.unfound || away.length || !this.keepers().length) throw new KeeperError("unreachable", "Not every keeper can be asked what it has."); };
    await sure(); const list = async (type) => (await this.list(type, { all: true })).map((x) => x.name), names = []; let backups = 0;
    const snapshots = await list("snapshots"), indexes = await list("index"), data = new Set(await list("data")); // in this order: another machine with the key may be sending, its data first
    for (const [type, all] of [["index", indexes], ["snapshots", snapshots]]) for (const name of all) try { await this.#gather(`${type}/${name}`); } catch (e) { if (e.kind !== "missing") throw e; names.push(name); if (type === "snapshots") backups++; }
    await sure(); return { names, backups, indexes, has: (name) => data.has(name) };
  }
  /** What a keeper lists as held, each file under this owner's seal: { files, root, bytes, parts: Map(path => { i, m, n, length }) }. Throws "bad" for one that is not. */
  async shelf(k) {
    const list = JSON.parse(await this.#ask(k, "shelf")), parts = new Map(); let bytes = 0;
    for (const [path, root, blocks, seal, head] of list) {
      const h = Buffer.from(head, "hex");
      if (parts.has(path) || h.length !== PART || !timingSafeEqual(Buffer.from(seal, "hex"), this.#sealed(path, h, fileLeaf(Buffer.from(root, "hex"), blocks)))) throw new KeeperError("bad", "lists what it was not given");
      parts.set(path, this.#head(h, 0)); bytes += SEAL + blocks * 1024;
    }
    return { files: list, root: list.length ? rootOf(list) : null, bytes, parts };
  }
  /**
   * Asks a keeper for blocks it cannot foresee, under a root it signed: the same
   * proof the chain would take. The first [file, block] it could not show, or null.
   */
  async check(k, { root, files }, asked = pick(files)) {
    let got; try { got = JSON.parse(await this.#ask(k, "prove", { method: "POST", body: JSON.stringify({ files, asked }) })); } catch (e) { if (e.kind === "unreachable") throw e; return asked[0]; }
    return asked.find(([f, b], i) => typeof got?.[i] !== "string" || !answers(root, files, f, b, got[i])) ?? null;
  }
  /** Asks a keeper to sign a root. */
  async sign(k, what) { return JSON.parse(await this.#ask(k, "sign", { method: "POST", body: JSON.stringify(what) })); }
  /** How many of so many keepers may fail at once, whichever they are, with a file just sent: for what every keeper can open (each) any one is enough. */
  bears(keepers = this.keepers().length, each = false) { const { m, enough } = this.#code(keepers); return enough - (each ? 1 : m); }
  /**
   * Makes missing parts again and gives them to keepers that have none of that file. A part counts as there when it is on its keeper's shelf, under the seal: what is on the shelf is what
   * a keeper can be held to. A file sent when there were fewer keepers was cut for those, and is lost with them. When it bears less than one sent now would, those that have none of it
   * are given parts of it cut anew, if that helps more than filling the gaps: keepers delete nothing, so what there was stays, and it is never less safe on the way.
   * { made, short: files that want parts no keeper took, and keepers that said nothing: worth another try, silent: how many those are, without: which, whole: files that are, broken: files that no longer are or never were,
   *   bears: how many keepers may fail at once with every whole file still so, beside those that said nothing; null when there is nothing to count }
   */
  async repair() {
    // out: keepers that can take nothing in this round. Each is passed over by itself, and a file is fetched only when someone is left to give a part to.
    let made = 0, short = 0, whole = 0, broken = 0, least = Infinity; const files = new Map(), out = new Set();
    await Promise.all(this.keepers().map(async (k) => { try { for (const [path, h] of (await this.shelf(k)).parts) { if (!files.has(path)) files.set(path, []); files.get(path).push([k, h]); } } catch (e) { out.add(k.id); this.log(`keeper ${k.id}: ${e.message}`); } }));
    const without = [...out], silent = without.length;
    // What a keeper names and has on no shelf may be a file about to be lost, or none that ever was.
    for (const type of TYPES) for (const name of (await this.holdings(type)).has.keys()) if (!files.has(`${type}/${name}`)) files.set(`${type}/${name}`, []);
    // The small ones first: a keeper with too little room for a large one may have it for those, and nothing opens without them.
    for (const [path, holders] of [...files].sort(([a], [b]) => a.startsWith("data/") - b.startsWith("data/"))) {
      const line = this.order(path), each = EACH.test(path), code = { ...this.#code(line.length), ...(each && { m: 1 }) }, ways = new Map(), holding = new Set(holders.map(([k]) => k.id)), none = line.filter((k) => !holding.has(k.id)), rest = none.filter((k) => !out.has(k.id));
      for (const [, h] of holders) { if (!ways.has(h.m)) ways.set(h.m, { m: h.m, n: 0, there: new Set() }); const w = ways.get(h.m); w.n = Math.max(w.n, h.n); w.there.add(h.i); }
      // To lose it, each way it is cut must be left with too few. No keeper has parts of two.
      const over = ({ m }, n) => Math.max(0, n - m + 1), bears = () => [...ways.values()].reduce((n, w) => n + over(w, w.there.size), -1);
      if (bears() < 0) {
        try { await this.#gather(path); } catch (e) { if (holders.length || e.kind !== "missing") { broken++; this.log(`${path.slice(0, 13)} cannot be made whole`); } continue; } // what nobody has at all was only named
        if (!ways.size) { const { m, n } = code; ways.set(m, { m, n, there: new Set() }); }
      }
      const wants = (w, those) => Math.max(0, Math.min(Math.min(w.n, line.length) - w.there.size, those.length)), gains = (w) => over(w, w.there.size + wants(w, rest)) - over(w, w.there.size);
      let way = [...ways.values()].sort((a, b) => b.n - a.n)[0];
      if (bears() < this.bears(line.length, each)) { const anew = { there: new Set(), ...ways.get(code.m), ...code }; if (gains(anew) > gains(way)) way = anew; }
      const lacks = wants(way, rest), all = wants(way, none); let done = 0;
      if (lacks > 0) try {
        const { body } = await this.#gather(path), missing = encode(body, way.m, way.n).map((p, i) => [i, p]).filter(([i]) => !way.there.has(i)).slice(0, lacks).map(([i, p]) => this.#wrap(path, i, way, body.length, p));
        const { errors, took } = await this.#deal(path, missing, rest); done = took.length; made += done; for (const w of took) way.there.add(w[SEAL]); ways.set(way.m, way);
        for (const e of errors) if (["full", "unpaid", "unreachable"].includes(e.kind)) out.add(e.keeper);
      } catch (e) { this.log(`repair of ${path.slice(0, 13)}: ${e.message}`); }
      if (done < all) short++; whole++; least = Math.min(least, bears()); if (bears() > 0) this.#sent(path);
      if (!holders.length && !this.sizes.has(path)) continue; // it came while this was counted
      this.sizes.set(path, { length: holders[0]?.[1].length ?? this.sizes.get(path)?.length ?? 0, need: [...ways.values()].reduce((n, w) => n + w.m - 1, 1) }); // so many holders have all of one way, whoever they are
    }
    return { made, short: short + silent, silent, without, whole, broken, bears: silent && (broken || least < 0) ? 0 : least < 0 || least === Infinity ? null : least };
  }
  /** Makes room for the repository at every keeper. One that has it says so, which is well. */
  async create() { const r = await Promise.allSettled(this.keepers().map((k) => this.#ask(k, "?create=true", { method: "POST" }))); if (!r.some((x) => x.status === "fulfilled")) throw new KeeperError("unreachable", "No keeper can be reached."); }

  /** Begins a backup with these, in place of what restic would make by chance. One that was begun so before is the same. */
  async begin({ config, keys }) { await this.create(); for (const [name, body] of Object.entries(keys)) await this.put("keys", name, body); await this.put("config", null, config); this.recent.delete("config"); }

  /** What restic speaks to. On loopback only: it speaks with this owner's keys. */
  listener() {
    const STATUS = { missing: 404, full: 507, refused: 403, bad: 400 };
    return http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url, "http://x"), [, type, name] = /^\/(\w*)\/?([0-9a-f]{64})?$/.exec(url.pathname.replace(/^\/left(?=\/)/, "")) ?? [], left = url.pathname.startsWith("/left/"), chunks = [];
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
        if (type !== "config" && !name) return send(Buffer.from(JSON.stringify(await this.list(type, { left }))), 200, { "content-type": V2 });
        if (req.method === "POST") { await this.put(type, name ?? "config", body); return send(Buffer.alloc(0)); }
        if (req.method === "DELETE") return send(Buffer.alloc(0), 403);
        // "Is it there?" is asked of the keepers anew: what is remembered here would hide that they are gone.
        if (req.method === "HEAD" && type === "config") { await this.list("keys"); this.recent.delete("config"); }
        const file = await this.get(type, name), range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
        if (!range) return send(file);
        const from = Number(range[1]), to = Math.min(range[2] ? Number(range[2]) : Infinity, file.length - 1);
        if (from > to) return send(Buffer.alloc(0), 416);
        send(file.subarray(from, to + 1), 206, { "content-range": `bytes ${from}-${to}/${file.length}` });
      } catch (e) { if (!res.headersSent) res.writeHead(STATUS[e.kind] ?? 503); res.end(); }
    });
  }
}
