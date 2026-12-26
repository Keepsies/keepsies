// The box: its settings, its parts, and what each does by itself every minute.
import { randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Store } from "./files.mjs";
import { SETTINGS, STATE } from "./defaults.mjs";
import { Backup, cleanKey, newKey } from "./backup.mjs";
import { Keep, decodeInvitation } from "./keep.mjs";
import { Node } from "./node.mjs";
import { news, send } from "./alerts.mjs";
import { checkWindows, mayWork } from "./power.mjs";
import { runAs } from "./process.mjs";

const hash = promisify(scrypt);
const text = (v, what, max = 200) => { const t = String(v ?? "").trim(); if (!t || t.length > max) throw new Error(`Give ${what}.`); return t; };
export const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };

export class Box {
  constructor({ data, apps, disk, log = console.log, programs = {}, withNode = true }) {
    mkdirSync(data, { recursive: true });
    Object.assign(this, { data, disk, log, withNode, busy: null, sessions: new Map(), code: String(randomInt(1e8)).padStart(8, "0") });
    this.settings = new Store(join(data, "box/settings.json"), SETTINGS);
    this.state = new Store(join(data, "state.json"), STATE);
    const as = runAs(), root = join(data, "node");
    this.backup = new Backup({ settings: this.settings, state: this.state, log, restic: programs.restic, dirs: {
      // Its settings and its keys, not the chains: the network has those.
      apps, own: [join(data, "box"), join(root, "wallet.json"), join(root, "identity"), join(root, "hearth")],
      staging: join(data, "staging"), cache: join(data, "cache"), restore: join(data, "restore") } });
    this.keep = new Keep({ dir: join(data, "keep"), settings: this.settings, as, log, program: programs.restServer });
    this.node = new Node({ root, home: join(data, "home"), settings: this.settings, as, log, programs });
    this.chains = [];
  }
  async start() {
    if (!this.settings.value.power.switchToken) this.settings.change((s) => { s.power.switchToken = randomBytes(24).toString("base64url"); });
    await this.keep.start();
    if (this.withNode) {
      await this.node.prepare(); this.node.node.start();
      if (this.settings.value.hosting.state !== "off") this.node.seller.start();
    }
    if (!this.settings.value.login) this.log(`\n  Setup code: ${this.code}\n  Open this machine's port 8088 in a browser and enter it.\n`);
    this.timer = setInterval(() => this.tick().catch((e) => this.log(`tick: ${e.message}`)), 60_000);
    this.soon = setTimeout(() => this.tick().catch((e) => this.log(`tick: ${e.message}`)), 5_000);
  }
  async tick() {
    await this.keep.tick();
    const { allowed } = mayWork(this.settings.value.power);
    if (this.withNode) { this.chains = await this.node.chains(); await this.node.mine(allowed, this.chains); }
    await this.alert();
    const due = !this.busy && this.backup.due(Date.now(), allowed);
    if (due) this.job(due.what, due.place, () => due.what === "backup" ? this.backup.backUp() : this.backup[due.what](due.place));
  }
  /** Tells the owner what is new and wrong, or fixed. Kept as told only once it was sent; else tried again next minute. */
  async alert(now = Date.now()) {
    const { alerts, boxName } = this.settings.value, st = this.state.value; if (!alerts.url || this.alerting) return;
    const { known, tell, fixed } = news(st.alerts, [...this.backup.issues(now), ...this.keep.issues(now)], now);
    this.alerting = true;
    try {
      if (tell.length) await send(alerts, `${boxName}: needs your attention`, tell.join("\n"));
      if (fixed.length) await send(alerts, `${boxName}: solved`, fixed.map((x) => `No longer: ${x}`).join("\n"), true);
      if (JSON.stringify(known) !== JSON.stringify(st.alerts) || st.alertError) this.state.change((s) => { s.alerts = known; s.alertError = null; });
    } catch (e) { const why = e.cause?.code ?? e.message; if (st.alertError !== why) { this.log(`alert: ${why}`); this.state.change((s) => { s.alertError = why; }); } }
    finally { this.alerting = false; }
  }
  /** Runs one long job at a time, behind the answer to the request that asked for it. */
  job(what, place, work) {
    if (this.busy) throw new Error("It is busy with something else. Try again when that is done.");
    this.busy = { what, place: place?.name, since: Date.now() };
    work().then((r) => { this.last = { what, ok: true, result: r, at: Date.now() }; }, (e) => { this.last = { what, ok: false, error: e.message, at: Date.now() }; this.log(`${what}: ${e.message}`); }).finally(() => { this.busy = null; });
  }
  async stop() { clearInterval(this.timer); clearTimeout(this.soon); await Promise.all([this.keep.stop(), this.node.stop()]); }

  async #password(password) { const salt = randomBytes(16); return { salt: salt.toString("hex"), hash: (await hash(password, salt, 32)).toString("hex") }; }
  #session() { const id = randomBytes(32).toString("base64url"); this.sessions.set(id, Date.now() + 30 * 24 * 3600_000); return { session: id }; }
  signedIn(id) { return id && this.sessions.get(id) > Date.now(); }
  /** One try at a time, and a wrong one costs a second. */
  async #guarded(ok) { const mine = (this.trying ?? Promise.resolve()).then(async () => { const good = await ok(); if (!good) await new Promise((r) => setTimeout(r, 1000)); return good; }); this.trying = mine.catch(() => {}); return mine; }

  /** What needs no sign-in. */
  open = {
    hello: () => ({ name: this.settings.value.boxName, setUp: !!this.settings.value.login }),
    setup: async ({ code, password, name }) => {
      if (this.settings.value.login) throw new Error("This box is already set up.");
      if (!(await this.#guarded(() => same(code, this.code)))) throw new Error("That is not the setup code. It is in the container's log.");
      if (String(password ?? "").length < 10) throw new Error("Choose a password of at least 10 characters.");
      const login = await this.#password(password);
      this.settings.change((s) => { if (s.login) throw new Error("This box is already set up."); s.login = login; if (name) s.boxName = text(name, "a name", 60); });
      return this.#session();
    },
    login: async ({ password }) => {
      const { login } = this.settings.value;
      const good = await this.#guarded(async () => login && same((await hash(String(password ?? ""), Buffer.from(login.salt, "hex"), 32)).toString("hex"), login.hash));
      if (!good) throw Object.assign(new Error("That is not the password."), { status: 401 });
      return this.#session();
    },
  };
  /** What the page asks for once signed in. */
  api = {
    status: () => {
      const s = this.settings.value, st = this.state.value, power = mayWork(s.power);
      return {
        name: s.boxName, address: s.address, keyMade: !!s.recoveryKey, keyConfirmed: s.keyConfirmed, busy: this.busy, last: this.last,
        safety: this.backup.safety(), backupHour: s.backupHour, tried: st.tried, disk: !!this.disk && existsSync(this.disk),
        apps: this.backup.apps().map((name) => ({ name, on: !s.skipApps.includes(name), problems: st.problems[name] ?? [], skipped: s.skipFolders[name] ?? [] })),
        alerts: { ...s.alerts, error: st.alertError },
        places: s.places.map((p) => ({ id: p.id, name: p.name, kind: p.kind, bytes: p.bytes, ...st.places[p.id] })),
        people: this.keep.list(),
        power: { ...power, windows: s.power.windows, always: s.power.always, switchToken: s.power.switchToken, flip: s.power.flip },
        mining: { ...s.mining, running: this.node.miner.running, cores: cpus().length, gpuImage: this.node.programs.miner !== "lattice", lines: this.node.miner.lines.slice(-8) },
        hosting: { ...s.hosting, running: this.node.seller.running, canSell: process.arch === "x64" || process.platform === "darwin", lines: this.node.seller.lines.slice(-12) },
        node: { running: this.node.node.running, lastExit: this.node.node.lastExit, chains: this.chains, token: s.nodeToken, lines: this.node.node.lines.slice(-20) },
      };
    },
    name: ({ name, address }) => {
      const url = String(address ?? "").trim();
      if (url && !/^https?:$/.test(URL.parse(url)?.protocol ?? "")) throw new Error("Give an address that starts with http:// or https://");
      this.settings.change((s) => { s.boxName = text(name, "a name", 60); s.address = url; });
    },
    makeKey: () => { if (this.settings.value.keyConfirmed) throw new Error("This box has a recovery key."); if (!this.settings.value.recoveryKey) this.settings.change((s) => { s.recoveryKey = newKey(); }); return { key: this.settings.value.recoveryKey }; },
    /** The last two groups, typed back from paper. */
    confirmKey: ({ end }) => {
      const key = this.settings.value.recoveryKey;
      if (!key || String(end ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "") !== key.replaceAll("-", "").slice(-8)) throw new Error("Those are not its last two groups.");
      this.settings.change((s) => { s.keyConfirmed = true; });
    },
    useKey: ({ key }) => { if (this.settings.value.keyConfirmed) throw new Error("This box has a recovery key."); const clean = cleanKey(key); this.settings.change((s) => { s.recoveryKey = clean; s.keyConfirmed = true; }); },
    showKey: async ({ password }) => { await this.open.login({ password }); return { key: this.settings.value.recoveryKey }; },
    addPlace: ({ invitation, disk }) => {
      const place = disk ? { kind: "disk", name: "Your own disk", path: join(this.disk, "backup") } : { kind: "friend", ...decodeInvitation(invitation) };
      if (disk && !(this.disk && existsSync(this.disk))) throw new Error("No disk is connected. Set BACKUP_DISK in .env.");
      this.settings.change((s) => {
        // A new invitation from the same person takes the old one's place, and keeps its history.
        const old = s.places.find((p) => disk ? p.kind === "disk" : p.user === place.user);
        if (old) Object.assign(old, place); else s.places.push({ id: randomBytes(6).toString("hex"), ...place });
      });
      if (this.settings.value.keyConfirmed && this.backup.chosen().length && !this.busy) this.job("backup", null, () => this.backup.backUp());
    },
    removePlace: ({ id }) => { this.#place(id); this.settings.change((s) => { s.places = s.places.filter((p) => p.id !== id); }); this.state.change((s) => { delete s.places[id]; }); },
    chooseApp: ({ name, on }) => { if (!this.backup.apps().includes(name)) throw new Error("No such app."); this.settings.change((s) => { s.skipApps = s.skipApps.filter((a) => a !== name); if (!on) s.skipApps.push(name); }); },
    folders: async ({ app, path }) => ({ folders: await this.backup.folders(app, path) }),
    chooseFolder: ({ app, path, on }) => this.backup.chooseFolder(app, path, !!on),
    /** Tries the address first, so one that does not work is never saved. */
    alerts: async ({ kind, url }) => {
      const to = { kind: kind === "ntfy" ? "ntfy" : "webhook", url: String(url ?? "").trim() };
      if (to.url) {
        if (!/^https?:$/.test(URL.parse(to.url)?.protocol ?? "")) throw new Error("Give an address that starts with http:// or https://");
        try { await send(to, `${this.settings.value.boxName}: alerts work`, "You will hear from this box when a backup needs you.", true); } catch (e) { throw new Error(`The test message was not taken: ${e.cause?.code ?? e.message}.`); }
      }
      this.settings.change((s) => { s.alerts = to; }); this.state.change((s) => { s.alerts = {}; s.alertError = null; });
    },
    backupHour: ({ hour }) => { if (!Number.isInteger(hour) || hour < 0 || hour > 23) throw new Error("Give an hour from 0 to 23."); this.settings.change((s) => { s.backupHour = hour; }); },
    backUp: () => this.job("backup", null, () => this.backup.backUp()),
    check: ({ id }) => { const p = this.#place(id); this.job("check", p, () => this.backup.check(p)); },
    practise: ({ id }) => { const p = this.#place(id); this.job("practise", p, () => this.backup.practise(p)); },
    tidy: ({ id }) => { const p = this.#place(id); this.job("tidy", p, () => this.backup.tidy(p)); },
    snapshots: async ({ id }) => ({ snapshots: await this.backup.snapshots(this.#place(id)) }),
    restore: ({ id, snapshot }) => { const p = this.#place(id); if (!/^[0-9a-f]{64}$/.test(snapshot)) throw new Error("No such backup."); this.job("restore", p, () => this.backup.restore(p, snapshot)); },
    invite: async ({ name, gigabytes }) => { if (!this.settings.value.address) throw new Error("Set this box's address first, so others can reach it."); return { invitation: await this.keep.invite({ name, bytes: gigabytes * 1e9 }) }; },
    invitation: ({ id }) => ({ invitation: this.keep.invitation(id) }),
    renew: async ({ id }) => ({ invitation: await this.keep.renew(id) }),
    allowTidy: ({ id }) => this.keep.allowTidy(id),
    /** Deletes someone's backup: their name is typed to do it. */
    removePerson: ({ id, name }) => { if (this.keep.person(id).name !== name) throw new Error("Type their name exactly to delete their backup."); return this.keep.remove(id); },
    timetable: async ({ windows, always }) => { const clean = checkWindows(windows); this.settings.change((s) => { s.power.windows = clean; s.power.always = !!always; }); this.#soon(); },
    mining: async ({ on, address, threads, gpu }) => {
      const to = String(address ?? "").trim() || (on ? await this.node.newAddress() : "");
      if (!Number.isInteger(threads) || threads < 1 || threads > cpus().length) throw new Error(`Give 1 to ${cpus().length} threads.`);
      this.settings.change((s) => { s.mining = { on: !!on, address: to, threads, gpu: !!gpu && this.node.programs.miner !== "lattice" }; }); this.#soon();
    },
    hosting: ({ on, price }) => { if (on && (!Number.isSafeInteger(price) || price < 1)) throw new Error("Give a price, a whole number."); return this.node.host(!!on, price); },
    node: async ({ what }) => { if (what === "stop") { await this.node.miner.stop(); await this.node.node.stop(); } else if (what === "start") this.node.node.start(); else if (what === "restart") await this.node.restart(); else throw new Error("start, stop or restart"); },
  };
  /** For Home Assistant and the like: { on }, with the switch's token. Set again within the hour or the timetable rules. */
  flip(on) { if (typeof on !== "boolean") throw new Error('send {"on": true} or {"on": false}'); this.settings.change((s) => { s.power.flip = { on, at: Date.now() }; }); this.#soon(); return mayWork(this.settings.value.power); }
  #soon() { this.tick().catch((e) => this.log(`tick: ${e.message}`)); }
  #place(id) { const p = this.settings.value.places.find((x) => x.id === id); if (!p) throw new Error("No such place."); return p; }
}
