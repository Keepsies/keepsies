// Gets one file or folder back: finds it in any backup, and puts it where its owner says. Nothing that is there is ever replaced.
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { rm, statfs } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, normalize } from "node:path";

const PART = ".keepsies-";
/** Read as it is, though restic knows patterns. */
const plain = (x) => x.replace(/[\\*?[\]]/g, "\\$&");
const day = (time) => new Date(time).toLocaleDateString("en", { day: "numeric", month: "long", year: "numeric" });
/** Reading needs no lock, so it waits for no backup, however long that one takes. */
const READ = ["--no-lock"];
/** What a page can still show. */
const MOST = 200;
/** What a small machine can read at once of what a search finds. */
const READS = 64 * 2 ** 20;
/** How long a person waits for more when there is something to see. */
const PATIENCE = 10_000;
/** Deletes a folder this made, also what came back in it write-protected. */
const clear = (path) => {
  const open = (dir) => { chmodSync(dir, 0o700); for (const x of readdirSync(dir, { withFileTypes: true })) if (x.isDirectory()) open(join(dir, x.name)); };
  if (there(path)) open(path); rmSync(path, { recursive: true, force: true });
};
/** As one means it: whatever its case, and however its accents are written down, which differs between machines. */
const same = (x) => x.normalize("NFC").toLowerCase();
/** Also a link that leads nowhere is something. */
const there = (path) => { try { lstatSync(path); return true; } catch (e) { if (e.code === "ENOENT") return false; throw e; } };

export class Back {
  /** also: places to look in that are not among this machine's own. */
  constructor({ backup, dir, also = () => [], log = () => {} }) { Object.assign(this, { backup, dir, also, log, now: null, mark: `${dir}.part` }); rmSync(dir, { recursive: true, force: true });
    this.#sweep();
  }
  /** Deletes this part, or at the start all that were left when this machine stopped: another may be in the making. What cannot be deleted yet, as on a disk that is away, stays noted. */
  #sweep(part) {
    let noted; try { noted = readFileSync(this.mark, "utf8").split("\0").filter((x) => basename(x).startsWith(PART)); } catch (e) { if (e.code !== "ENOENT") this.log(`half got: ${e.message}`); return; }
    const left = noted.filter((x) => { if (part && x !== part) return true; if (!existsSync(dirname(x))) return true; try { clear(x); return false; } catch (e) { this.log(`half got: ${e.message}`); return true; } });
    if (left.length) writeFileSync(this.mark, left.map((x) => `${x}\0`).join(""), { mode: 0o600 }); else rmSync(this.mark, { force: true });
  }
  get #places() { return [...this.backup.settings.value.places].sort((a, b) => (b.kind === "disk") - (a.kind === "disk")).concat(this.also()); }
  /** What a place holds of what its owner protects. This box's own files hold its key, so they are not among it. None yet is no fault. */
  async #in(place, signal) {
    try { return (await this.backup.snapshots(place, signal)).filter((x) => x.app !== "_box").map((x) => ({ ...x, place })); }
    catch (e) { if (e.kind === "gone" && !this.backup.state.value.places[place.id]?.made) return []; throw e; }
  }
  /** What all places say together. What is wrong with one goes to `missed`. Once one has said something, a silent one is not waited for much longer, unless its owner is patient. */
  async #each(places, missed, ask, patient) {
    const late = new AbortController(); let timer;
    try {
      return (await Promise.all(places.map(async (p) => {
        try { const said = await ask(p, late.signal); if (said.length && !patient) timer ??= setTimeout(() => late.abort(), PATIENCE); return said; }
        catch (e) { if (e.kind === "much") throw e; missed.push(late.signal.aborted ? `${p.name} is slow to answer.` : e.message); return []; }
      }))).flat();
    } finally { clearTimeout(timer); late.abort(); }
  }
  /** Every backup in every place that answers, newest first, for one place may have what another never had; and what is wrong with the others. */
  async #backups(patient) {
    const missed = [], all = (await this.#each(this.#places, missed, (p, signal) => this.#in(p, signal), patient)).sort((a, b) => b.time.localeCompare(a.time));
    if (!all.length) throw new Error(missed[0] ?? "Nothing is backed up yet."); return { all, missed };
  }
  /** One backup, from a disk if one has it: what is at hand waits for no network. */
  async #one(id, app, signal) {
    let wrong; for (const p of this.#places) try { const x = (await this.#in(p, signal)).find((y) => y.id === id && y.app === app); if (x) return x; } catch (e) { signal.throwIfAborted(); wrong ??= e; }
    throw wrong ?? new Error("That backup is not there any more.");
  }
  /** Where a thing may lie in a backup: in the app's folder, and, for its databases, in the copies made of them. */
  #roots(snapshot) { return [...snapshot.paths].sort((a, b) => a.includes("/staging/") - b.includes("/staging/")); }
  #inside(path) { const p = normalize(String(path || ".")).replace(/\/+$/, ""); if (isAbsolute(p) || p.split("/")[0] === ".." || p.includes("\0")) throw new Error("No such folder."); return p === "." ? "" : p; }
  async #read(place, args, signal) { const out = []; await this.backup.restic(place, [...args.slice(0, 1), ...READ, "--json", ...args.slice(1)], { signal, onLine: (l) => { out.push(l); } }); return out; }

  /**
   * Files and folders whose name holds these words, in every backup: [{ app, path, folder, gone, versions: [{ id, time, changed, bytes, place }] }].
   * A version is a file as it was until it changed; `gone`: the newest backup has it no more. `missed`: what kept a place from being looked in.
   */
  async seek(name, patient) {
    const words = String(name ?? "").trim(); if (!words || words.length > 200) throw new Error("Type a part of its name.");
    const { all, missed } = await this.#backups(patient), found = await this.#find(all, missed, ["NFC", "NFD"].map((form) => `*${plain(words.normalize(form))}*`), ["-i"], patient);
    return { ...this.#grouped(all, found, (p) => same(basename(p)).includes(same(words))), missed };
  }
  async #find(all, missed, patterns, how = [], patient) {
    try {
      return await this.#each([...new Set(all.map((x) => x.place))], missed, async (place, signal) =>
        JSON.parse((await this.backup.restic(place, ["find", ...READ, "--json", ...how, ...new Set(patterns)], { most: READS, signal })).out || "[]") ?? [], patient);
    } catch (e) { throw e.kind === "much" ? new Error("Too many things are called that. Type more of the name.") : e; }
  }
  /** Where a backup is, said only when there is more than one place. */
  #at(all) { const many = new Set(all.map((x) => x.place)).size > 1; return (x) => many ? x.place.name : undefined; }
  #grouped(all, found, wanted) {
    const at = this.#at(all), by = new Map(all.map((x) => [x.id, x])), newest = new Map(), things = new Map();
    for (const x of all) if (!newest.has(x.app)) newest.set(x.app, x.id);
    for (const { snapshot, matches } of found.filter((f) => by.has(f.snapshot)).sort((a, b) => by.get(b.snapshot).time.localeCompare(by.get(a.snapshot).time))) {
      const { id, app, time } = by.get(snapshot), roots = this.#roots(by.get(snapshot)), seen = new Set();
      for (const m of matches) {
        if (!["file", "dir"].includes(m.type)) continue;
        const root = roots.find((r) => m.path.startsWith(`${r}/`)); if (!root) continue;
        const path = m.path.slice(root.length + 1), key = `${app}\0${path}`; if (!wanted(path) || seen.has(key)) continue; seen.add(key);
        if (!things.has(key)) things.set(key, { app, path, folder: m.type === "dir", gone: id !== newest.get(app), versions: [] });
        const t = things.get(key), last = t.versions.at(-1), v = { id, time, changed: m.mtime, bytes: m.size ?? 0, place: at(by.get(snapshot)) };
        // The same file in an older backup is no other version of it. What a folder holds may differ with no sign of it on the folder.
        if (t.folder || !last || last.changed !== v.changed || last.bytes !== v.bytes) t.versions.push(v);
      }
    }
    // What was lost is what is looked for, and more often a file than a folder.
    const list = [...things.values()].sort((a, b) => b.gone - a.gone || a.folder - b.folder || b.versions[0].time.localeCompare(a.versions[0].time)); return { found: list.slice(0, MOST), more: Math.max(0, list.length - MOST) };
  }
  /** One thing in every backup it is in, as `seek` says it. */
  async versions({ app, path }) {
    const at = this.#inside(path), { all: every, missed } = await this.#backups(), all = every.filter((x) => x.app === app); if (!at || !all.length) throw new Error("That is in no backup.");
    const roots = new Set(all.flatMap((x) => x.paths)), { found } = this.#grouped(all, await this.#find(all, missed, [...roots].map((r) => plain(`${r}/${at}`))), (p) => p === at);
    if (!found.length) throw new Error(missed[0] ?? "That is in no backup."); return { ...found[0], missed };
  }
  /** What a backup holds, to look through: the protected folders with no app, else what is in one. { backup, backups: [{ id, time, place }], missed, things: [{ app, path, folder, bytes, changed }] }. */
  async look({ app, path, id } = {}) {
    const { all, missed } = await this.#backups(), where = this.#at(all);
    if (!app) return { missed, things: [...new Set(all.map((x) => x.app))].sort().map((x) => ({ app: x, path: "", folder: true })) };
    const mine = all.filter((x) => x.app === app), snapshot = id ? mine.find((x) => x.id === id) : mine[0], at = this.#inside(path); if (!snapshot) throw new Error(missed[0] ?? "That backup is not there any more.");
    const things = new Map(); let any = false;
    for (const root of this.#roots(snapshot)) {
      const dir = at ? `${root}/${at}` : root;
      for (const line of await this.#read(snapshot.place, ["ls", snapshot.id, dir])) {
        let n; try { n = JSON.parse(line); } catch { continue; } if (n.struct_type !== "node") continue; if (n.path === dir) { any = true; continue; }
        if (["file", "dir"].includes(n.type) && dirname(n.path) === dir) things.set(n.name, { app, path: n.path.slice(root.length + 1), folder: n.type === "dir", bytes: n.size ?? 0, changed: n.mtime });
      }
    }
    if (!any) throw new Error("It is not in this backup. Try another date.");
    return { backup: { id: snapshot.id, time: snapshot.time }, missed, backups: mine.map((x) => ({ id: x.id, time: x.time, place: where(x) })), things: [...things.values()].sort((a, b) => b.folder - a.folder || a.path.localeCompare(b.path)) };
  }

  /** What is being got, or was last: for the page. */
  view() { if (!this.now) return null; const { file, sending, ...now } = this.now; return now; }
  /**
   * Begins to get one back. `where`: asks its owner for a folder; without it, a file waits here to be downloaded, and a folder
   * goes into this box's own, from where it can be downloaded as one zip. What comes of it is in view(): { name, app, state: "asking" | "getting" | "done" | "failed", … }.
   */
  get({ app, path, id }, where) {
    if (this.now && ["asking", "getting"].includes(this.now.state)) throw new Error("It is still getting something back. Wait until that is done.");
    const at = this.#inside(path); if (!app || app === "_box") throw new Error("That is in no backup.");
    const now = this.now = { name: at ? basename(at) : String(app), app, state: where ? "asking" : "getting", since: Date.now() };
    rmSync(this.dir, { recursive: true, force: true }); const { signal } = this.stopper = new AbortController();
    this.job = (async () => {
      let to = null; if (where && !(to = await where(now.name, signal))) { this.now = null; return; }
      now.state = "getting"; await this.#get(now, { app, at, id }, to, signal); now.state = "done"; now.at = Date.now();
    })().catch((e) => {
      if (signal.aborted) { this.now = null; return; }
      const said = /no space left/i.test(e.message) ? "There is no room for it there." : ["EPERM", "EACCES", "EROFS"].includes(e.code) || /permission denied|operation not permitted/i.test(e.message) ? "This machine does not let Acorndrop write there. Choose another folder." : e.message;
      this.log(`getting one back: ${e.message}`); Object.assign(now, { state: "failed", error: said, at: Date.now() });
    });
  }
  async #get(now, { app, at, id }, to, signal) {
    const snapshot = await this.#one(id, app, signal), { place } = snapshot;
    const up = at ? dirname(at) === "." ? "" : dirname(at) : null, kinds = [];
    for (const root of this.#roots(snapshot)) {
      let thing; if (up === null) thing = { type: "dir" };
      else try { for (const line of await this.#read(place, ["ls", snapshot.id, `${root}/${at}`], signal)) { const n = JSON.parse(line); if (n.path === `${root}/${at}`) thing = n; } } catch (e) { if (e.kind !== "failed") throw e; }
      if (thing) kinds.push({ root, ...thing });
    }
    if (!kinds.length) throw new Error("It is not in this backup. Try another date."); if (!kinds.every((k) => ["file", "dir"].includes(k.type))) throw new Error("That is neither a file nor a folder.");
    const folder = kinds[0].type === "dir", waits = !to && !folder, dir = to ?? (folder ? this.backup.dirs.restore : this.dir); mkdirSync(dir, { recursive: true });
    const disk = await statfs(dir); if (!folder && kinds[0].size > disk.bavail * disk.bsize) throw new Error("There is no room for it there.");
    // Got whole beside where it goes, and only then given its name: a half of it never looks like the thing.
    const part = join(realpathSync(dir), `${PART}${randomBytes(6).toString("hex")}`), got = join(part, folder ? "all" : now.name);
    try {
      writeFileSync(this.mark, `${part}\0`, { mode: 0o600, flag: "a" }); mkdirSync(part, { mode: 0o700 });
      if (folder) for (const { root } of kinds) await this.backup.restic(place, ["restore", ...READ, `${snapshot.id}:${at ? `${root}/${at}` : root}`, "--target", got], { signal });
      else { const { root } = kinds.at(-1); await this.backup.restic(place, ["restore", ...READ, `${snapshot.id}:${up ? `${root}/${up}` : root}`, "--include", `/${plain(now.name)}`, "--target", part], { signal }); }
      if (!existsSync(got)) throw new Error("It did not come back from this backup. Try another date.");
      signal.throwIfAborted(); const end = folder ? "" : extname(now.name); let stem = end ? now.name.slice(0, -end.length) : now.name;
      let name = now.name; for (let n = 1; there(join(dir, name)); n++) {
        const more = ` (${day(snapshot.time)}${n > 1 ? `, ${n}` : ""})${end}`;
        // No disk takes a longer name.
        while (Buffer.byteLength(stem + more) > 255) stem = [...stem].slice(0, -1).join("");
        name = stem + more;
      }
      renameSync(got, join(dir, name)); Object.assign(now, { bytes: folder ? undefined : statSync(join(dir, name)).size, time: snapshot.time });
      if (!to) { now.id = randomBytes(16).toString("hex"); now.file = join(dir, name); now.folder = folder; } if (!waits) { now.name = name; now.where = dir.replace(/(.)\/+$/, "$1"); }
    } finally { this.#sweep(part); }
  }
  /**
   * Hands over what waits under this id: `send({ path, name, folder })`. False if nothing does. Of a file nothing stays here once it was
   * sent whole. A folder stays, for its owner may be using it where it is.
   */
  async give(id, send) {
    const now = this.now; if (!now?.id || now.id !== id || !existsSync(now.file)) return false;
    now.sending = (now.sending ?? 0) + 1; try { await send({ path: now.file, name: now.name, folder: now.folder }); } finally { now.sending--; }
    if (!now.folder && this.now === now) { rmSync(this.dir, { recursive: true, force: true }); this.now = null; } return true;
  }
  /** Deletes the folder that was got back into this box's own. It loses its name first, so that what is left of it never looks like the thing. */
  async drop(id) {
    const now = this.now; if (!now?.folder || now.id !== id) throw new Error("That is not here any more."); if (now.sending) throw new Error("It is being saved on a device. Wait until that is done.");
    const part = join(dirname(now.file), `${PART}${randomBytes(6).toString("hex")}`); writeFileSync(this.mark, `${part}\0`, { mode: 0o600, flag: "a" }); renameSync(now.file, part); this.now = null;
    await rm(part, { recursive: true, force: true }).catch(() => {}); this.#sweep(part);
  }
  /** Stops getting what is being got, or closes the dialog that asks for a folder. Nothing of it stays. */
  async cancel() { if (this.now && ["asking", "getting"].includes(this.now.state)) { this.stopper.abort(); await this.job; } }
  async stop() { await this.cancel(); rmSync(this.dir, { recursive: true, force: true }); }
}
