// Backs up the apps' folders to other places with restic, checks the copies,
// and restores them. restic encrypts everything before it leaves.
import { randomBytes } from "node:crypto";
import { readdir, rm, statfs } from "node:fs/promises";
import { existsSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { indexOf } from "./repository.mjs";
import { run } from "./process.mjs";
import { findDatabases } from "./databases.mjs";

const HOUR = 3600_000, DAY = 24 * HOUR;
const SNAPSHOT = join(dirname(fileURLToPath(import.meta.url)), "snapshot-sqlite.mjs");
const CHECK = join(dirname(fileURLToPath(import.meta.url)), "check-sqlite.mjs");
export { newKey, cleanKey } from "./words.mjs";
/** Marks a folder as a box's own data, which no box backs up as an app. */
export const OWN = ".keepsies-data";
const filesIn = (dir) => { try { return readdirSync(dir).length; } catch { return 0; } };
/** One folder is another, or in it. */
const within = (a, b) => a === b || a.startsWith(b.replace(/\/*$/, "/"));
/** When restic too takes a lock for left behind. */
const DEAD = 30 * 60_000;
const at = (place) => (place.kind === "disk" ? `at ${place.name}` : "on the network");
/**
 * What an error means to who backs up. The error itself says only what happened, for it is shown while something is got back, too.
 * That the files here are as they were is said once, by whoever shows these: nobody knows more than that they were not changed.
 */
function means(place, { kind, message, raw = kind === "failed" }) { // those of earlier versions did not say
  const disk = place.kind === "disk", again = "It is tried again by itself.";
  const more = {
    unreachable: disk ? "Nothing new is backed up there. Connect it, and the rest goes by itself." : null,
    gone: disk ? "If another disk than usual is connected, connect the right one. If the folder was moved, put it back. If neither, begin a new backup in Acorndrop." : "None of the machines that can be found has it. You can begin a new backup in Acorndrop.",
    wrongKey: "This machine cannot use it. If you have another paper with twelve words, those open it.",
    full: disk ? "Nothing new is backed up there, until you make room on it or use a bigger one." : "Others are looked for by itself.",
    locked: `Nothing new is saved there.${disk ? " Check that you can still save a file on that disk." : ""}`,
    busy: again,
    few: "More are looked for by itself.", unpaid: `${again} You need do nothing.`,
  };
  if (kind === "unreachable" && !disk) return `Too few of the machines that keep your backup can be reached, so nothing new is backed up there. If this machine is online, you need do nothing. ${again}`;
  if (kind === "coin") return "Your backup on the network is not paid for, so nothing new is backed up there. It takes no card and no bank: open Acorndrop, Settings, Earnings.";
  if (raw && /no space left|ENOSPC/i.test(message)) return "This machine's own disk is full, so nothing can be backed up. Make room on it.";
  if (raw) return `The last backup ${at(place)} stopped with an error. ${again}`;
  return more[kind] ? `${message} ${more[kind]}` : kind === "failed" || kind === "unfound" ? message : `The last backup ${at(place)} stopped with an error. ${again}`;
}
const EXIT = { 10: "gone", 11: "busy", 12: "wrongKey" };
export class BackupError extends Error { constructor(kind, message) { super(message); this.kind = kind; } }

/** What only reads backups. Not check, which must find what is gone. */
const READING = new Set(["snapshots", "restore", "ls", "find", "dump", "stats"]);
/** A loss that is proven. */
const lossOf = (p) => !!p?.damage?.proven;
const ofAll = ({ found, of }) => `Some machines that keep your backup do not answer: ${found} of at least ${of} are found. Part of it cannot be read right now.`;

export class Backup {
  /** url: where restic finds a place that is no disk; ready(place, bytes, step, again): called before anything is sent there, again being what it lost of that; unfound(place, since): asked when it could not be read since then, whether not all who hold it are known: { found, of }, and looks for them; spread(place): where it is in parts with keepers (spread.mjs), or null; begin(place): makes an empty backup there, restic's own way unless said. dirs: { apps, own, staging, cache, restore, drill }; own: this box's files, backed up as the app `_box`. */
  constructor({ dirs, restic = "restic", url = (place) => place.url, ready = async () => {}, unfound = async () => null, seek = async () => {}, spread = () => null, begin, settings, state, log = () => {} }) {
    Object.assign(this, { dirs, program: restic, url, ready, unfound, seek, spread, begin: begin ?? ((place) => this.restic(place, ["init"])), settings, state, log });
    rmSync(dirs.drill, { recursive: true, force: true }); // from a drill that was cut short
    for (const d of ["staging", "cache", "restore"]) mkdirSync(dirs[d], { recursive: true });
  }
  /** Where each app's data is, by name: a folder in the apps' folder, or a Docker volume. Never this box's own data. */
  sources() {
    const found = new Map(), list = (dir) => { try { return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name).sort(); } catch { return []; } };
    const add = (name, path) => { if (![path, ...list(path).map((x) => join(path, x))].some((d) => existsSync(join(d, OWN)))) found.set(found.has(name) ? `${name} (volume)` : name, path); };
    for (const name of list(this.dirs.apps)) add(name, join(this.dirs.apps, name));
    // Folders named one by one, where there is no folder of apps: a person's Documents, say. Not looked into here: a Mac asks its owner before
    // a program first reads one, and holds the program still until they answer. That question belongs to the first backup, not to every page.
    for (const [name, { path }] of this.named()) if (existsSync(path)) found.set(name, path);
    // A volume nobody named is a leftover.
    if (this.dirs.volumes) for (const name of list(this.dirs.volumes)) if (!/^[0-9a-f]{64}$/.test(name) && list(join(this.dirs.volumes, name, "_data")).length + filesIn(join(this.dirs.volumes, name, "_data"))) add(name, join(this.dirs.volumes, name, "_data"));
    return found;
  }
  /** The folders named one by one, by name: { path, added }. Those the box was started with, and those its owner added on the page. */
  named() {
    const found = new Map(); for (const path of this.dirs.folders ?? []) found.set(basename(path), { path });
    for (const f of this.settings.value.folders ?? []) found.set(f.name, { path: f.path, added: true });
    return found;
  }
  /** The folders in one, for choosing one to add: { path, parent, folders: [names] }. With no path, where its owner's folders begin. */
  async browse(path) {
    if (!this.dirs.start) throw new Error("This machine sees only the folders it was given. Add one in its Compose file.");
    const dir = normalize(String(path || this.dirs.start)); if (!isAbsolute(dir)) throw new Error("No such folder.");
    let list; try { list = await readdir(dir, { withFileTypes: true }); } catch (e) { throw new Error(["EPERM", "EACCES"].includes(e.code) ? "This machine does not let Acorndrop look into that folder." : "No such folder."); }
    return { path: dir, parent: dirname(dir) === dir ? null : dirname(dir), folders: list.filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name).sort((a, b) => a.localeCompare(b)) };
  }
  /** Adds a folder to what is backed up, under its own name, and says that name. */
  addFolder(path) {
    if (!this.dirs.start) throw new Error("This machine sees only the folders it was given. Add one in its Compose file.");
    const dir = normalize(String(path ?? "")); if (!isAbsolute(dir) || !existsSync(dir) || !statSync(dir).isDirectory()) throw new Error("No such folder.");
    const real = realpathSync(dir), own = realpathSync(this.dirs.data), sources = this.sources();
    if (within(own, real) || within(real, own)) throw new Error("That is where Acorndrop keeps its own files. Choose another folder, or the folders beside them that you want.");
    for (const [name, at] of sources) { const there = realpathSync(at); if (within(real, there)) throw new Error(real === there ? `${name} is on the list already.` : `That folder is in ${name}, which is on the list already.`); }
    let name = basename(real) || "Disk"; for (let n = 2; sources.has(name) || this.named().has(name) || name === "_box"; n++) name = `${basename(real) || "Disk"} ${n}`;
    this.settings.change((s) => { (s.folders ??= []).push({ name, path: real }); s.skipApps = s.skipApps.filter((a) => a !== name); delete s.skipFolders[name]; });
    return name;
  }
  /**
   * Has the machine's own folder dialog ask which folder, and adds it: its name, or null when the dialog was closed.
   * The dialog opens on this machine's screen, so it is for whoever sits at it.
   */
  async pickFolder() { const path = await this.ask("Choose a folder for Acorndrop to protect"); return path ? this.addFolder(path) : null; }
  /** What the machine's own folder dialog says, or null when it was closed. */
  async ask(prompt, signal) {
    const [program, ...args] = this.dirs.chooser?.(prompt) ?? []; if (!program) throw new Error("This machine has no folder dialog to open.");
    if (this.picking) throw new Error("The folder dialog is open already. Look for it behind this window.");
    this.picking = true; let r; try { r = await run(program, args, { signal }); } finally { this.picking = false; }
    const path = r.out.trim(); return r.code === 0 && path ? path : null;
  }
  /** Takes one its owner added off the list. What was backed up of it stays where it is. */
  removeFolder(name) {
    if (!(this.settings.value.folders ?? []).some((f) => f.name === name)) throw new Error("No such folder.");
    this.settings.change((s) => { s.folders = s.folders.filter((f) => f.name !== name); s.skipApps = s.skipApps.filter((a) => a !== name); delete s.skipFolders[name]; });
  }
  apps() { return [...this.sources().keys()]; }
  #source(app) { const path = this.sources().get(app); if (!path) throw new Error("No such app."); return realpathSync(path); }
  /** What there is, before restic makes it smaller: { bytes, apps: { name: bytes }, closed: [names] }. bytes: of what is chosen. closed: what this machine did not let it read. */
  async weigh() {
    const du = async (path) => { const r = await run("du", ["-sk", path]); return { bytes: Number(/^\d+/.exec(r.out)?.[0] ?? 0) * 1024, closed: r.code !== 0 && r.err.includes(`du: ${path}: `) }; };
    const names = this.apps(), on = this.chosen(), closed = [];
    const sizes = await Promise.all(names.map(async (app) => {
      const root = this.#source(app), all = await du(root); if (all.closed) closed.push(app);
      const left = await Promise.all((this.settings.value.skipFolders[app] ?? []).filter((x) => existsSync(join(root, x))).map((x) => du(join(root, x))));
      return Math.max(0, all.bytes - left.reduce((n, x) => n + x.bytes, 0));
    }));
    const apps = Object.fromEntries(names.map((name, i) => [name, sizes[i]]));
    return { bytes: on.reduce((n, a) => n + apps[a], 0), apps, closed };
  }
  chosen() { return this.apps().filter((a) => !this.settings.value.skipApps.includes(a)); }
  /** An app's folder, or one inside it, never outside. */
  #inside(app, path) {
    this.#source(app);
    const clean = normalize(String(path || ".")).replace(/\/+$/, "");
    if (isAbsolute(clean) || clean.split("/")[0] === "..") throw new Error("No such folder.");
    return clean === "." ? "" : clean;
  }
  /** Where an app's folder is, or one inside it. */
  folder(app, path) { const dir = join(this.#source(app), this.#inside(app, path)); if (!existsSync(dir)) throw new Error("No such folder."); if (realpathSync(dir) !== dir) throw new Error("That folder is a link."); return dir; }
  /** The folders in one: [{ path, bytes, on, partly }], the largest first. */
  async folders(app, path) {
    const inside = this.#inside(app, path), root = this.#source(app), dir = join(root, inside);
    if (!existsSync(dir)) throw new Error("No such folder.");
    if (realpathSync(dir) !== dir) throw new Error("That folder is a link.");
    const skip = this.settings.value.skipFolders[app] ?? [], sizes = new Map();
    // du says what it could read even when it could not read all.
    for (const line of (await run("du", ["-k", "-d", "1", dir])).out.split("\n")) { const m = /^(\d+)\s+(.*)$/.exec(line); if (m) sizes.set(m[2], m[1] * 1024); }
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => {
      const at = join(inside, e.name);
      return { path: at, bytes: sizes.get(join(dir, e.name)) ?? 0, on: !skip.includes(at), partly: skip.some((x) => x.startsWith(`${at}/`)) };
    }).sort((a, b) => b.bytes - a.bytes);
  }
  chooseFolder(app, path, on) {
    const at = this.#inside(app, path); if (!at) throw new Error("Choose a folder in the app.");
    this.settings.change((s) => {
      const rest = (s.skipFolders[app] ?? []).filter((x) => x !== at && (on || !x.startsWith(`${at}/`)));
      if (!on) rest.push(at);
      if (rest.length) s.skipFolders[app] = rest.sort(); else delete s.skipFolders[app];
    });
  }
  #env(place, left) {
    return {
      RESTIC_REPOSITORY: place.kind === "disk" ? place.path : `rest:${this.url(place).replace(/\/*$/, "/")}${left ? "left/" : ""}`,
      RESTIC_PASSWORD: this.settings.value.recoveryKey, RESTIC_CACHE_DIR: place.kind === "before" ? `${this.dirs.cache}-before` : this.dirs.cache, RESTIC_PROGRESS_FPS: "1",
    };
  }
  async restic(place, args, options = {}) {
    // On a slow line a file takes a while to reach every keeper; restic would begin it again after five minutes.
    const began = Date.now(), r = await run(this.program, place.kind === "disk" ? args : [...args, "--stuck-request-timeout", "1h"], { env: this.#env(place, options.left), ...options });
    if (args[0] === "snapshots" && r.code === 0 && this.settings.value.places.some((p) => p.id === place.id) && !!this.state.value.places[place.id]?.partly !== !!options.left) this.#note(place, (p) => { if (options.left) { p.partly = true; if (p.saved) p.look = true; } else delete p.partly; });
    if (r.code === 0 || options.accept?.includes(r.code)) return r;
    const said = r.err.trim().split("\n").filter(Boolean).slice(-3).join(" ").slice(0, 400);
    if (/HTTP response \(507\)/.test(r.err)) throw new BackupError("full", "The machines that keep your backup have no room left for more.");
    if (place.kind === "disk" && r.err.split("\n").some((x) => /no space left/i.test(x) && x.includes(place.path))) throw new BackupError("full", `${place.name} is full.`);
    if (EXIT[r.code] === "gone") throw new BackupError("gone", `There is no backup ${at(place)}.`);
    if (EXIT[r.code] === "wrongKey") throw new BackupError("wrongKey", `The backup ${at(place)} was made with other twelve words than the ones on this machine.`);
    if (EXIT[r.code] === "busy" && !options.again && await this.#unlocked(place, options.signal)) return this.restic(place, args, { ...options, again: true });
    if (EXIT[r.code] === "busy") throw new BackupError("busy", `The backup ${at(place)} is in use. If this machine was just switched off, it is free again in half an hour.`);
    const some = !/no space left/i.test(r.err) && await this.unfound(place, began);
    if (some) { this.log(`${place.name}: ${said}`); throw Object.assign(new BackupError("unfound", ofAll(some)), some); }
    // One backup that cannot be read stops restic from reading any: then only those that can. What is gone for good is not told from this.
    if (READING.has(args[0]) && place.kind !== "disk" && !options.left && !options.signal?.aborted) try { return await this.restic(place, args, { ...options, left: true }); } catch { options.signal?.throwIfAborted(); }
    throw Object.assign(new BackupError("failed", said || `restic ended with ${r.code}`), { raw: true });
  }
  /**
   * A machine that was switched off while it cleared old backups leaves its lock, and no backup would ever work again. Takes away the
   * locks that are surely dead, each by its name: a restic that runs renews its own every five minutes. Not with restic's own `unlock`:
   * it takes a lock of this machine's name for dead when it sees no such process, and with another machine of that name on the same
   * disk, or in another container, that is a live one, whose backup would be lost. It also sends a signal to the process, by then
   * perhaps another program. Says whether it took one.
   */
  async #unlocked(place, signal) {
    const ask = async (...args) => { const r = await run(this.program, [...args, "--no-lock"], { env: this.#env(place), signal }); return r.code ? "" : r.out; }; let took = false;
    for (const id of (await ask("list", "locks")).split("\n").filter((x) => /^[0-9a-f]{64}$/.test(x))) {
      let time; try { time = Date.parse(JSON.parse(await ask("cat", "lock", id)).time); } catch (e) { if (signal?.aborted) throw e; continue; }
      if (!(Date.now() - time > DEAD)) continue;
      const gone = place.kind === "disk" ? (() => { try { rmSync(join(place.path, "locks", id), { force: true }); return true; } catch { return false; } })()
        : await fetch(`${this.url(place).replace(/\/*$/, "")}/locks/${id}`, { method: "DELETE", signal: AbortSignal.any([AbortSignal.timeout(90_000), ...(signal ? [signal] : [])]) }).then((x) => x.ok || x.status === 404, () => { signal?.throwIfAborted(); return false; });
      if (!gone) throw new BackupError("locked", `A backup that was cut off left the one ${at(place)} locked, and this machine could not unlock it.`);
      took = true;
    }
    return took;
  }
  /** Asks whether a place answers, before restic does: restic keeps trying a silent one for a quarter of an hour. */
  async reach(place, signal) {
    if (place.kind === "disk") { if (!existsSync(dirname(place.path)) || this.#parted(place)) throw new BackupError("unreachable", `${place.name} is not connected.`); return; }
    let status;
    try {
      status = (await fetch(`${this.url(place).replace(/\/*$/, "")}/config`, { method: "HEAD", signal: AbortSignal.any([AbortSignal.timeout(90_000), ...(signal ? [signal] : [])]) })).status;
    } catch { throw new BackupError("unreachable", `${place.name} cannot be reached.`); }
    if (status >= 500) throw new BackupError("unreachable", `${place.name} cannot be reached.`);
  }
  #note(place, edit) { this.state.change((s) => { edit(s.places[place.id] ??= {}); }); }

  /** The folder a disk is connected at: the nearest above the copy that is on another disk than the one above it. */
  #mount(place) { for (let d = realpathSync(dirname(place.path)); dirname(d) !== d; d = dirname(d)) if (statSync(d).dev !== statSync(dirname(d)).dev) return d; return null; }
  /** Whether only that folder is left, without the disk: what is written there would be on this machine's own. */
  #parted(place) { const at = this.state.value.places[place.id]?.mount; try { return !!at && !existsSync(join(place.path, "config")) && statSync(at).dev === statSync(dirname(at)).dev; } catch { return true; } }
  /** What its owner asks for when a backup is gone: what was known of it is given up, so that the next one begins anew. One that is there after all is gone on with. */
  async giveUp(place) {
    const is = () => { if (this.state.value.places[place.id]?.error?.kind !== "gone") throw new Error("That backup is not gone."); };
    is(); await this.reach(place); is(); this.state.change((s) => { s.places[place.id] = { made: true, anew: "asked", mount: s.places[place.id].mount }; });
  }
  /** Throws "gone" only when it is: on the network, those that keep it may be others than the ones known now. */
  async #there(place) {
    try { await this.restic(place, ["cat", "config"]); } catch (e) {
      if (e.kind !== "gone" || !this.state.value.places[place.id]?.made) throw e;
      try { await this.seek(place); } catch (x) { this.log(`${place.name}: ${x.message}`); throw new BackupError("unreachable", `${place.name} cannot be reached.`); }
      try { await this.restic(place, ["cat", "config"]); } catch (x) { throw x.kind === "gone" ? new BackupError("gone", `Your backup is no longer ${at(place)}.`) : x; }
    }
  }
  /** What is left of an old backup on a disk: restic begins none beside it. It is kept, under another name. */
  #aside(place) {
    if (place.kind !== "disk" || !["keys", "snapshots"].some((x) => { try { return readdirSync(join(place.path, x)).some((n) => /^[0-9a-f]{64}$/.test(n)); } catch { return false; } })) return;
    const to = `${place.path}-old-${new Date().toISOString().replace(/[^0-9]/g, "")}`;
    try { renameSync(place.path, to); } catch (e) { throw e.code === "ENOSPC" ? new BackupError("full", `${place.name} is full.`) : e; }
    this.#note(place, (p) => { p.aside ??= basename(to); });
  }
  /** Makes the copy's repository, once. One that was there and is gone is an error, never made anew quietly. */
  async #open(place) {
    await this.reach(place);
    const { made, anew, saved } = this.state.value.places[place.id] ?? {}; let is = anew === "asked" ? "kept" : saved ? undefined : anew;
    try { await this.#there(place); } catch (e) {
      if (e.kind !== "gone" || made && anew !== "asked") throw e;
      if (made) this.#aside(place); const bare = place.kind === "disk" && !existsSync(place.path);
      try { await this.begin(place); } catch (x) { if (bare) rmSync(place.path, { recursive: true, force: true }); throw x; } // half a beginning would be in the way of the next
      if (made) this.#note(place, (p) => { p.anew = is = "new"; });
      await this.restic(place, ["cat", "config"]); // nothing is sent before restic can read what it begins with
    }
    this.#note(place, (p) => { p.made = true; p.anew = is; if (!is) delete p.aside; if (place.kind === "disk") p.mount = this.#mount(place); });
  }

  /** Copies the app's SQLite databases whole, and says what cannot be backed up as it is. */
  async #prepare(app) {
    const source = this.#source(app), staged = join(realpathSync(this.dirs.staging), app);
    rmSync(staged, { recursive: true, force: true });
    const skip = this.settings.value.skipFolders[app] ?? [];
    const found = findDatabases(source, skip), exclude = skip.map((x) => join(source, x)), problems = [];
    for (const path of found.sqlite) {
      const to = join(staged, path); mkdirSync(dirname(to), { recursive: true });
      const r = await run(process.execPath, ["--no-warnings", SNAPSHOT, join(source, path), to]);
      if (r.code !== 0) { problems.push(`The database ${path} could not be copied safely.`); rmSync(to, { force: true }); continue; }
      for (const end of ["", "-wal", "-shm", "-journal"]) exclude.push(join(source, path) + end);
    }
    for (const { path, kind } of found.servers) {
      exclude.push(join(source, path));
      if (Date.now() - found.newestDump > this.#stale()) problems.push(`The ${kind} database in ${path || app} is not in the backup, because a copy taken while it runs may be broken. Have an export of it saved regularly in ${path ? `another folder of ${app}, not inside ${path}` : `another folder that is backed up, and leave ${app} out under My files`}.`);
    }
    if (found.unreadable.length) problems.push(`${found.unreadable.length} folders could not be read, such as ${found.unreadable[0]}.`);
    return { source, staged: existsSync(staged) ? staged : null, exclude, problems };
  }
  /** What a place lost of what its indexes name: { old: indexes that name it, indexes: what is left of each, gone: indexes and backups that are lost themselves, backups: how many of those are backups, bytes: how much is gone, at most `whole` }. Null while that is not proven. */
  async #lost(place, whole) {
    const spread = this.spread(place); if (!spread || !lossOf(this.state.value.places[place.id])) return null;
    this.#note(place, (p) => { p.damage.tried = Date.now(); });
    try {
      const { names, backups, indexes: all, has } = await spread.lost(), old = [], indexes = []; let bytes = 0;
      for (const name of all) {
        if (names.includes(name)) { bytes = whole; continue; } // what it named nobody knows
        const { packs } = JSON.parse((await this.restic(place, ["cat", "index", name])).out), left = packs.filter((p) => has(p.id)); if (left.length === packs.length) continue;
        old.push(name); if (left.length) indexes.push(left); for (const p of packs) if (!has(p.id)) for (const b of p.blobs) bytes += b.length;
      }
      return { old, gone: names, indexes, backups, bytes: Math.min(bytes, whole) };
    } catch (e) { this.log(`what ${place.name} lost is not known: ${e.message}`); this.#note(place, (p) => { p.look = true; }); return null; } // the backup goes on as it would, and a check says when it can be known
  }
  /**
   * After a loss restic believes that what is gone is still there, and sends none of it again. So each index that names some of it is put right, without it, and the old one
   * is no longer shown to restic here. Nothing is deleted: a new machine sees both, and a restore takes what is there.
   */
  async #correct(place, { old, gone, indexes, backups }) {
    const key = JSON.parse((await this.restic(place, ["cat", "masterkey"])).out);
    for (const packs of indexes) { const { name, body } = indexOf(key, packs); await this.spread(place).put("index", name, body); }
    this.log(`${place.name}: ${old.length} indexes that name what is lost are put right, ${gone.length} files are lost themselves`); this.#note(place, (p) => { p.old = [...new Set([...(p.old ?? []), ...old])]; p.gone = gone; if (backups) p.lost = { at: p.damage.at }; });
  }
  /** Backs every chosen app up to every place. One place failing does not stop another. */
  async backUp({ step = () => {}, sent = () => {} } = {}) {
    const s = this.settings.value;
    if (!s.keyConfirmed) throw new Error("Write down your key first.");
    this.state.change((st) => { st.tried = Date.now(); }); // whatever comes of it: one that fails at once must not be due again at once
    const jobs = [];
    for (const app of this.chosen()) jobs.push({ app, ...(await this.#prepare(app)) });
    if (this.dirs.own.some(existsSync)) jobs.push({ app: "_box", sources: this.dirs.own.filter(existsSync).map((d) => realpathSync(d)), exclude: [], problems: [] });
    this.state.change((st) => { st.problems = Object.fromEntries(jobs.filter((j) => j.problems.length).map((j) => [j.app, j.problems])); st.tried = Date.now(); });
    const { bytes, apps: weights } = await this.weigh(); this.state.change((st) => { st.weight = bytes; });
    for (const [i, place] of s.places.entries()) {
      let before = i * bytes; // what is through already, of everything to every place: a place that failed is passed by
      try {
        const lost = await this.#lost(place, bytes), latest = {};
        await this.ready(place, bytes, step, lost?.bytes); await this.#open(place); if (lost) await this.#correct(place, lost);
        for (const job of jobs) {
          step(`${job.app === "_box" ? "this machine's settings" : job.app}, to ${place.name}`);
          const from = job.sources ?? [job.source, ...(job.staged ? [job.staged] : [])];
          const exclude = job.exclude.map((x) => x.replace(/[\\*?[\]]/g, "\\$&").replace(/\$/g, "$$$$")).join("\n");
          // 3: some files could not be read; the rest is saved.
          const list = join(this.dirs.cache, "exclude"); writeFileSync(list, exclude);
          const r = await this.restic(place, ["backup", "--json", ...(lost ? ["--force"] : []), "--host", "box", "--tag", `app=${job.app}`, "--exclude-if-present", OWN, "--exclude-file", list, ...from], { accept: [3], onLine: (line) => {
            let m; try { m = JSON.parse(line); } catch { return; } // what it says to a person, not to a program
            if (m.message_type === "summary") latest[job.app] = m.snapshot_id; if (m.message_type === "status" && weights[job.app]) sent({ done: before + Math.min(m.bytes_done ?? 0, weights[job.app]), total: bytes * s.places.length });
          } });
          before += weights[job.app] ?? 0; sent({ done: before, total: bytes * s.places.length });
          if (r.code === 3) this.state.change((st) => { const list = (st.problems[job.app] ??= []); const text = "Some files could not be read and are not in the backup."; if (!list.includes(text)) list.push(text); });
        }
        this.#note(place, (p) => { p.saved = Date.now(); p.latest = latest; if (lost) p.damage.done = true; delete p.error; });
      } catch (e) {
        this.log(`backup to ${place.name}: ${e.message}`);
        this.#note(place, (p) => { p.error = { kind: e.kind ?? "failed", message: e.message, raw: !!e.raw || !e.kind, at: Date.now() }; if (e.kind === "failed" && this.spread(place)) p.look = true; }); // a backup that cannot be read stops those after it
      }
    }
    rmSync(this.dirs.staging, { recursive: true, force: true }); mkdirSync(this.dirs.staging, { recursive: true });
  }
  /**
   * Verifies a copy, and of one on a disk reads the next part back. On the network the
   * keepers are asked for blocks at random every hour, so here the index is enough.
   */
  async check(place, again = false) {
    const { checkParts } = this.settings.value, began = Date.now(), part = (this.state.value.places[place.id]?.part ?? 0) % checkParts + 1, spread = this.spread(place), newest = Object.values(this.state.value.places[place.id]?.latest ?? {}).filter(Boolean);
    try {
      await this.reach(place);
      await this.restic(place, ["check", "--no-cache", ...(place.kind === "disk" ? [`--read-data-subset=${part}/${checkParts}`] : [])]);
      if (spread && newest.length) { const there = new Set((await spread.list("snapshots")).map((x) => x.name)); if (newest.some((n) => !there.has(n))) throw new BackupError("failed", "The newest backup is not there any more."); }
      // Good only if those that are away have what the others lack: that ends no warning, and is asked again.
      if (await this.#assumed(place, began)) { this.log(`check of ${place.name}: good if those that are away have their part`); this.#note(place, (p) => { p.checkTried = Date.now(); p.look = true; }); return; }
      this.#good(place, (p) => { p.part = part; });
      // A backup that is gone as a whole is not missed by restic.
      const { gone = [], lost } = this.state.value.places[place.id]; if (lost && spread) { const { names } = gone.length ? await spread.lost().catch(() => ({ names: gone })) : { names: [] }; this.#note(place, (p) => { if (!gone.some((n) => names.includes(n))) delete p.lost; }); }
    } catch (e) {
      // Out of reach is not damage: a place that went away during the check is asked again later.
      if (e.kind === "failed") await this.reach(place).catch((x) => { e = x; });
      if (e.kind === "gone") { let there = false; try { await this.#there(place); there = true; } catch (x) { e = x; } if (there && !again) return this.check(place, true); }
      // A loss only when every keeper answered. Until then the check has failed and nobody can say why: that stands until a check is good or a loss is proven.
      // Once what was lost has been sent again, it may be older versions alone.
      const failed = e.kind === "failed", { damage, lost } = this.state.value.places[place.id] ?? {}; let proven = !spread;
      if (failed && spread && newest.length && (damage?.done || lost)) try {
        const from = Date.now(); await this.restic(place, ["check", "--no-cache", ...newest]); if (!await this.#assumed(place, from)) { this.#good(place, (p) => { p.lost = { at: damage?.proven ? damage.at : lost?.at ?? damage.at }; }); return; }
      } catch {} // then it is no matter of older versions alone
      if (failed && spread) try {
        await spread.lost(); proven = true;
      } catch (x) { e = x; }
      const { kind, found, of } = e, damaged = failed || kind === "unfound";
      this.log(`check of ${place.name}: ${e.message}`);
      this.#note(place, (p) => {
        p.checkTried = Date.now(); if (!damaged) { p.error = { kind: kind ?? "failed", message: e.message, raw: !!e.raw || !kind, at: Date.now(), check: true }; return; }
        const was = p.damage ?? {}, sure = was.proven || proven; if (failed && !proven) p.look = true; else delete p.look;
        p.damage = { message: e.message, at: Date.now(), tried: was.tried, done: was.done, ...(kind === "unfound" && !was.proven ? { found, of } : sure && { proven: true }) };
      });
    }
  }
  /** Whether, since then, something an index names counted as there only because a keeper that is away may have it. What broke off while it was sent is named by none, and no matter. */
  async #assumed(place, since) {
    const spread = this.spread(place), names = new Set([...spread?.assumed ?? []].filter(([, at]) => at >= since).map(([n]) => n)); if (!names.size) return false;
    for (const { name } of await spread.list("index")) if (JSON.parse((await this.restic(place, ["cat", "index", name])).out).packs.some((p) => names.has(p.id))) return true;
    return false;
  }
  /** A check that was good, and what else is noted with it. */
  #good(place, edit) { this.#note(place, (p) => { p.checked = Date.now(); p.checkTried = p.checked; for (const k of ["damage", "look", "partly"]) delete p[k]; if (p.error?.check) delete p.error; edit(p); }); }
  async snapshots(place, signal) {
    await this.reach(place, signal);
    const list = JSON.parse((await this.restic(place, ["snapshots", "--no-lock", "--json"], { signal })).out) ?? [];
    return list.map((x) => ({ id: x.id, time: x.time, app: (x.tags ?? []).find((t) => t.startsWith("app="))?.slice(4), paths: x.paths })).filter((x) => x.app).sort((a, b) => b.time.localeCompare(a.time));
  }
  /** Restores one app into a new folder under `restore`, databases in their places. Never over a live app. */
  async restore(place, id) {
    const snapshot = (await this.snapshots(place)).find((x) => x.id === id);
    if (!snapshot) throw new Error("That backup is not there any more.");
    const name = `${snapshot.app}-${snapshot.time.slice(0, 19).replace(/[:T]/g, "-")}-${randomBytes(2).toString("hex")}`;
    const to = join(this.dirs.restore, name);
    await this.#fetch(place, snapshot, to);
    return { name, path: to };
  }
  async #fetch(place, { id, app, paths }, to, args = [], options = {}) {
    if (app === "_box") return this.restic(place, ["restore", id, "--target", to, ...args], options);
    // The app's folder first, then the copies of its databases, into their places.
    for (const path of paths.sort((a, b) => a.includes("/staging/") - b.includes("/staging/"))) await this.restic(place, ["restore", `${id}:${path}`, "--target", to, ...args], options);
  }
  async #latest(place) {
    const latest = new Map();
    const all = await this.snapshots(place), { latest: newest = {} } = this.state.value.places[place.id] ?? {};
    // Those that can be read are not enough: the newest is what is practised.
    if (place.kind !== "disk" && Object.values(newest).some((id) => id && !all.some((x) => x.id === id))) { this.#note(place, (p) => { p.look = true; p.checkTried = 0; }); throw new BackupError("failed", "The newest backup cannot be read. This machine is finding out why, by itself."); }
    for (const x of all) if (!latest.has(x.app)) latest.set(x.app, x);
    return latest;
  }
  /**
   * As if this box were gone: gets the newest backup of every app back from one
   * place, using nothing kept here, opens its databases, and deletes it again.
   * One app at a time, so it needs room for the largest only. Notes and returns
   * { at, ms, bytes, databases, asOf, apps: [names], failed, gaps: [texts] }.
   */
  async drill(place, { step = () => {}, signal } = {}) {
    const dir = this.dirs.drill, options = { signal }, fresh = ["--no-cache"], problems = this.state.value.problems ?? {};
    const latest = await this.#latest(place), r = { ms: 0, bytes: 0, databases: 0, apps: [], failed: [], gaps: [] };
    for (const app of this.chosen()) if (!latest.has(app)) r.gaps.push(`${app} is not in this backup.`);
    try {
      for (const [app, snapshot] of latest) {
        const name = app === "_box" ? "This machine's settings" : app; step(`${name}, ${r.apps.length + r.failed.length + 1} of ${latest.size}`);
        await rm(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
        try {
          const bytes = JSON.parse((await this.restic(place, ["stats", ...fresh, "--mode", "restore-size", "--json", snapshot.id], options)).out).total_size, disk = await statfs(dir);
          if (disk.bavail * disk.bsize < bytes + this.settings.value.leaveFree * 1e9) { r.gaps.push(`${name} was not tried: this machine has no room for its ${Math.ceil(bytes / 1e9)} GB.`); continue; }
          const began = Date.now(); await this.#fetch(place, snapshot, dir, fresh, options); r.ms += Date.now() - began; r.bytes += bytes;
        } catch (e) {
          if (e.kind !== "failed" || /no space left/i.test(e.message)) throw e;
          await this.reach(place); // out of reach is not damage
          r.failed.push(`${name} did not come back: ${e.message}`); continue;
        }
        const broken = [];
        for (const path of findDatabases(dir).sqlite) { if ((await run(process.execPath, ["--no-warnings", CHECK, join(dir, path)], options)).code) broken.push(path); else r.databases++; }
        if (broken.length) { r.failed.push(`${name} came back, but its database ${broken[0]} is broken.`); continue; }
        r.apps.push(name); if (!r.asOf || snapshot.time < r.asOf) r.asOf = snapshot.time;
        for (const x of problems[app] ?? []) r.gaps.push(`${name}: ${x}`);
      }
    } finally { await rm(dir, { recursive: true, force: true }); }
    if (!latest.size) throw new Error(`There is no backup at ${place.name} yet.`);
    r.at = Date.now(); this.#note(place, (p) => { p.drill = r; });
    return r;
  }
  /** Restores a few files and reads them, as practice. restic verifies every byte as it does. */
  async practise(place) {
    this.#note(place, (p) => { p.checkTried = Date.now(); }); // one that fails is tried again when a check would be
    const latest = await this.#latest(place); let files = 0;
    for (const { id } of latest.values()) {
      const small = [];
      await this.restic(place, ["ls", "--json", id], { onLine: (l) => { try { const n = JSON.parse(l); if (n.type === "file" && n.size < 20e6) { small.push(n); if (small.length > 5000) small.splice(Math.floor(Math.random() * small.length), 1); } } catch {} } });
      for (const f of small.sort(() => Math.random() - 0.5).slice(0, this.settings.value.practiseFiles)) { let n = 0; await this.restic(place, ["dump", id, f.path], { onLine: () => { n++; } }); files++; }
    }
    this.#note(place, (p) => { p.practised = Date.now(); p.practisedFiles = files; });
    return files;
  }
  /** Drops old backups: keeps as many daily, weekly and monthly ones as its owner says. On a disk only: keepers delete nothing yet. */
  async tidy(place) {
    const { keepDaily, keepWeekly, keepMonthly } = this.settings.value; if (!(keepDaily + keepWeekly + keepMonthly)) throw new Error("Your settings keep no backup at all. Keep at least one.");
    if (place.kind !== "disk") throw new Error("The network keeps every backup for now.");
    await this.reach(place);
    await this.restic(place, ["forget", "--prune", "--group-by", "tags", "--keep-daily", String(keepDaily), "--keep-weekly", String(keepWeekly), "--keep-monthly", String(keepMonthly)]);
    this.#note(place, (p) => { p.tidied = Date.now(); });
  }
  /** How old the newest backup may be before it is trouble. */
  #stale() { const { backupEvery, staleDays } = this.settings.value; return (backupEvery - 1 + staleDays) * DAY; }
  /** When the next backup begins by itself: so many days on at its hour; after one that failed, some hours later, once the last good one is that old. */
  next() {
    const s = this.settings.value, st = this.state.value, tried = st.tried ?? 0, saved = Math.min(...s.places.map((p) => st.places[p.id]?.saved ?? 0));
    const day = (t, n) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, s.backupHour).getTime(); }, after = (t) => day(t, s.backupEvery - (day(t, 0) > t ? 1 : 0));
    return Math.min(after(tried), Math.max(after(saved), tried + s.retryHours * HOUR));
  }
  /** What is due now, most urgent first: { what, place? } or null. `heavy`: whether heavy work may run. */
  due(now = Date.now(), heavy = true) {
    const s = this.settings.value, st = this.state.value;
    if (!s.started || !s.keyConfirmed || !s.places.length) return null;
    if (now >= this.next()) return { what: "backup" };
    for (const place of s.places) {
      const p = st.places[place.id]; if (this.spread(place) && lossOf(p) && !p.look && !p.damage.done && now - (p.damage.tried ?? 0) >= s.retryHours * HOUR) return { what: "backup" }; // at once: what is lost and still here is sent again
      if (p?.damage && p.saved > p.damage.at && p.saved > (p.checkTried ?? 0)) return { what: "check", place }; // a new backup may have mended it
      if ((p?.look || (p?.damage && !p.damage.of && !p.damage.proven)) && now - (p.checkTried ?? 0) >= s.recheckHours * HOUR) return { what: "check", place }; // something is to be found out
      if (!p?.saved || now - (p.checkTried ?? 0) < s.recheckHours * HOUR) continue;
      const age = now - (p.checked ?? 0);
      // Its time, or twice that when heavy work is not allowed: a check is never put off for good.
      if (age > s.checkDays * DAY && (heavy || age > 2 * s.checkDays * DAY)) return { what: "check", place };
      if (heavy && now - (p.practised ?? 0) > s.practiseDays * DAY) return { what: "practise", place };
    }
    return null;
  }
  /** What is wrong: [{ key, text, patient }]. Patient: it may well pass by itself, as when keepers are away. */
  issues(now = Date.now()) {
    const s = this.settings.value, st = this.state.value, list = [];
    if (!s.keyConfirmed) return list;
    for (const { id, name, kind } of s.places) {
      const p = st.places[id] ?? {}, passing = p.error && !["gone", "full", "wrongKey", "coin", "few"].includes(p.error.kind);
      for (const x of p.drill?.failed ?? []) list.push({ key: `${id} drill ${x}`, text: `A test to get everything back from the backup ${at({ kind, name })} failed, so it may not work. Keep another copy of what matters. What failed: ${x}` });
      if (p.damage?.of) list.push({ key: `${id} unfound`, text: `${ofAll(p.damage)} They are looked for by itself, and you need do nothing.`, patient: true });
      if (p.error?.kind === "gone") { list.push({ key: `${id} gone`, text: means({ kind, name }, p.error) }); continue; }
      if (p.look && p.damage && !p.damage.of && !p.damage.proven) list.push({ key: `${id} unsure`, instead: `${id} damage`, text: "The last check of your backup on the network failed, and not every machine that keeps it answers. Whether some of it is lost is not known yet. You need do nothing: it is checked again by itself every few hours.", patient: true });
      else if (p.damage && !p.damage.of) list.push({ key: `${id} damage`, instead: `${id} unsure`, text: `${kind === "disk" ? `Part of the copy at ${name}` : "Part of your backup on the network"} can no longer be read. If you lost this machine now, some of your files might not come back${kind === "disk" ? ", and a new backup may not mend that" : ". What is still on this machine is sent again by itself, and this message goes once that is done and checked"}. Keep another copy of what matters, such as on a disk.` });
      // A copy that waits for coin this machine is earning is no trouble yet: Storage.issues says when it takes too long.
      else if (p.error && p.error.kind !== "earning" && p.error.at > (p.saved ?? 0)) list.push({ key: `${id} ${p.error.kind}`, text: means({ kind, name }, p.error), patient: passing });
      if (p.saved && (!p.damage || p.damage.of) && now - p.saved > this.#stale()) list.push({ key: `${id} old`, text: `Nothing new was backed up ${kind === "disk" ? `to ${name}` : "to the network"} for ${Math.floor((now - p.saved) / DAY)} days.${((good) => good ? ` Your backup ${at(good)} is newer.` : " What changed since then is on this machine only.")(s.places.find((o) => o.id !== id && (st.places[o.id]?.saved ?? 0) > p.saved && !st.places[o.id].damage))}` });
    }
    for (const [app, texts] of Object.entries(st.problems ?? {})) for (const x of texts) list.push({ key: `${app} ${x}`, text: `${app}: ${x}` });
    return list;
  }
  /** How safe the data is: { level: "none" | "started" | "safe" | "trouble", reasons }. */
  safety(now = Date.now()) {
    const s = this.settings.value, st = this.state.value, reasons = this.issues(now).map((x) => x.text);
    if (!s.keyConfirmed || !s.places.length) return { level: "none", reasons };
    // Asked for is not done: until one place has all of it there is no backup.
    if (!s.places.some(({ id }) => st.places[id]?.saved)) return { level: reasons.length ? "trouble" : "none", reasons };
    const good = s.places.some(({ id, kind }) => {
      const p = st.places[id] ?? {};
      return kind !== "disk" && p.saved && !p.damage && p.error?.kind !== "gone" && now - p.saved <= this.#stale() && p.checked && now - p.checked < 3 * s.checkDays * DAY;
    });
    return { level: reasons.length ? "trouble" : good ? "safe" : "started", reasons };
  }
}
