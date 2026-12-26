// Keeps other people's backups. Each person has a rest-server of their own:
// its size limit is per process, so this is what makes the limit theirs.
// Append-only: a stolen login can add, never delete.
import { createHash, randomBytes } from "node:crypto";
import { chownSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";
import { Kept, freePort } from "./process.mjs";
import { writeFile } from "./files.mjs";

const DAY = 24 * 3600_000;
export const encodeInvitation = (o) => `keepsies1.${Buffer.from(JSON.stringify(o)).toString("base64url")}`;
export function decodeInvitation(text) {
  const bad = new Error("That is not an invitation. Copy all of it, from keepsies1. on.");
  const m = /^keepsies1\.([\w-]+)$/.exec(String(text).replace(/\s/g, "")); if (!m) throw bad;
  let o; try { o = JSON.parse(Buffer.from(m[1], "base64url")); } catch { throw bad; }
  if (!["name", "user", "password"].every((k) => typeof o[k] === "string" && o[k]) || !/^p[0-9a-f]{12}$/.test(o.user)) throw bad;
  // A door, or an address of its owner's own. Never something the tools would read as an option.
  if (o.door ? !/^[a-z0-9]{40,2000}$/.test(o.door) : !/^https?:$/.test(URL.parse(o.url)?.protocol ?? "")) throw bad;
  return { name: o.name.slice(0, 60), ...(o.door ? { door: o.door } : { url: o.url }), user: o.user, password: o.password, bytes: Number(o.bytes) || 0 };
}
function folderBytes(dir) {
  let n = 0; if (!existsSync(dir)) return 0;
  for (const e of readdirSync(dir, { withFileTypes: true, recursive: true })) if (e.isFile()) try { n += statSync(join(e.parentPath, e.name)).size; } catch {}
  return n;
}

export class Keep {
  constructor({ dir, settings, door, program = "rest-server", as = {}, log = () => {} }) { Object.assign(this, { dir, settings, door, program, as, log, servers: new Map(), used: new Map() }); }
  #folder(id) { return join(this.dir, id); }
  async start() {
    mkdirSync(this.dir, { recursive: true }); if (this.as.uid) chownSync(this.dir, this.as.uid, this.as.gid);
    for (const person of this.settings.value.people) await this.#serve(person);
  }
  async #serve(person) {
    await this.servers.get(person.id)?.kept.stop();
    const folder = this.#folder(person.id); mkdirSync(folder, { recursive: true });
    if (this.as.uid) chownSync(folder, this.as.uid, this.as.gid);
    // rest-server takes {SHA}; the password is 256 random bits, so a fast hash gives nothing away.
    writeFile(join(folder, ".htpasswd"), `${person.id}:{SHA}${createHash("sha1").update(person.password).digest("base64")}\n`, 0o644);
    const port = await freePort(), tidying = person.tidyUntil > Date.now();
    const kept = new Kept(`keep ${person.name}`, { log: this.log, grace: 10_000, command: () => ({
      program: this.program, ...this.as,
      args: ["--listen", `127.0.0.1:${port}`, "--path", folder, "--htpasswd-file", join(folder, ".htpasswd"), "--max-size", String(person.bytes), ...(tidying ? [] : ["--append-only"])],
    }) });
    this.servers.set(person.id, { port, kept, tidying }); kept.start();
  }
  /** Ends a tidying day that has run out. */
  async tick() {
    for (const person of this.settings.value.people) if (this.servers.get(person.id)?.tidying && person.tidyUntil <= Date.now()) await this.#serve(person);
  }
  async invite({ name, bytes }) {
    if (!String(name ?? "").trim()) throw new Error("Whose backup is it? Give a name.");
    if (!(bytes >= 1e9)) throw new Error("Give at least 1 GB.");
    const person = { id: `p${randomBytes(6).toString("hex")}`, name: String(name).trim().slice(0, 60), password: randomBytes(32).toString("base64url"), bytes: Math.round(bytes), tidyUntil: 0 };
    this.settings.change((s) => { s.people.push(person); });
    await this.#serve(person);
    return this.invitation(person.id);
  }
  person(id) { const p = this.settings.value.people.find((x) => x.id === id); if (!p) throw new Error("No such person."); return p; }
  invitation(id) {
    const { address, boxName } = this.settings.value, p = this.person(id);
    if (!address && !this.door?.ticket) throw new Error("This box is still connecting to the internet. Try again in a minute.");
    return encodeInvitation({ name: boxName, ...(address ? { url: `${address.replace(/\/*$/, "")}/${id}/` } : { door: this.door.ticket }), user: id, password: p.password, bytes: p.bytes });
  }
  /** A new password: the old invitation stops working. For someone who lost their box, or their invitation. */
  async renew(id) { this.settings.change((s) => { s.people.find((p) => p.id === id).password = randomBytes(32).toString("base64url"); }); await this.#serve(this.person(id)); return this.invitation(id); }
  async allowTidy(id) { this.person(id); this.settings.change((s) => { s.people.find((p) => p.id === id).tidyUntil = Date.now() + DAY; }); await this.#serve(this.person(id)); }
  async remove(id) {
    this.person(id); await this.servers.get(id)?.kept.stop(); this.servers.delete(id);
    this.settings.change((s) => { s.people = s.people.filter((p) => p.id !== id); });
    rmSync(this.#folder(id), { recursive: true, force: true });
  }
  /** When someone's last backup came, or null before the first: each one adds a file here. */
  #last(id) { try { return statSync(join(this.#folder(id), id, "snapshots")).mtimeMs; } catch { return null; } }
  /** People whose box has gone quiet. A dead box cannot say so itself. */
  issues(now = Date.now()) {
    return this.settings.value.people.map(({ id, name }) => ({ id, name, days: Math.floor((now - (this.#last(id) ?? now)) / DAY) })).filter((p) => p.days >= 3)
      .map(({ id, name, days }) => ({ key: `quiet ${id}`, text: `${name}'s box has sent no backup for ${days} days. Ask if it is all right.` }));
  }
  list() {
    return this.settings.value.people.map(({ id, name, bytes, tidyUntil }) => {
      const cached = this.used.get(id);
      if (!cached || Date.now() - cached.at > 60_000) this.used.set(id, { at: Date.now(), bytes: folderBytes(this.#folder(id)) });
      return { id, name, bytes, last: this.#last(id), used: this.used.get(id).bytes, tidyUntil };
    });
  }
  /** The listener others reach: /<id>/... goes to that person's server, all else is 404. */
  listener() {
    return http.createServer((req, res) => {
      const server = this.servers.get(/^\/(p[0-9a-f]{12})\//.exec(req.url)?.[1]);
      if (!server) { res.writeHead(404).end(); return; }
      proxy(req, res, server.port, req.url);
    });
  }
  async stop() { await Promise.all([...this.servers.values()].map((s) => s.kept.stop())); }
}
/** Passes a request on to a loopback port. */
export function proxy(req, res, port, path, headers = req.headers) {
  const out = http.request({ host: "127.0.0.1", port, path, method: req.method, headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  out.on("error", () => { if (res.headersSent) res.destroy(); else res.writeHead(502).end(); });
  res.on("close", () => out.destroy());
  req.pipe(out);
}
