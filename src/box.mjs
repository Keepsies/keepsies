// The box: its settings, its parts, and what each does by itself every minute.
import { chosen, listed, start } from "./choices.mjs";
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { statfs } from "node:fs/promises";
import { cpus } from "node:os";
import { join } from "node:path";
import { Store } from "./files.mjs";
import { SETTINGS, STATE } from "./defaults.mjs";
import { Door } from "./door.mjs";
import { Machines, homeKey } from "./machines.mjs";
import { serve } from "./server.mjs";
import { Backup, OWN, cleanKey, newKey } from "./backup.mjs";
import { Node, NODE_PORT, PUBLIC_READ } from "./node.mjs";
import { Pinned } from "./pinned.mjs";
import { filesIn } from "./publisher.mjs";
import { mayCost } from "./shelf.mjs";
import { KINDLING, MARKET, Storage } from "./storage.mjs";
import { news, send } from "./alerts.mjs";
import { Back } from "./back.mjs";
import { checkWindows, mayWork } from "./power.mjs";
import { Kept, run, runAs } from "./process.mjs";

const sha = (x) => createHash("sha256").update(String(x)).digest("hex");
const text = (v, what, max = 200) => { const t = String(v ?? "").trim(); if (!t || t.length > max) throw new Error(`Give ${what}.`); return t; };
const zone = (tz) => { try { return typeof tz === "string" && !!new Intl.DateTimeFormat("en", { timeZone: tz }); } catch { return false; } };
export const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };

export class Box {
  constructor({ data, apps, volumes, disk, folders = [], browse, chooser, screen = null, local = false, keepPort, webPort, log = console.log, programs = {}, withNode = true, ledger, reach }) {
    mkdirSync(data, { recursive: true });
    writeFileSync(join(data, OWN), "");
    Object.assign(this, { data, disk, local, screen, heard: {}, keepPort, webPort, log, withNode, busy: null, });
    this.settings = new Store(join(data, "box/settings.json"), SETTINGS);
    this.state = new Store(join(data, "state.json"), STATE);
    const as = runAs(), root = join(data, "node");
    this.useZone();
    this.door = new Door({ settings: this.settings, as, log, program: programs.dumbpipe });
    // The person's other machines: a door of its own to this one's page, which only a holder of the key is let through.
    this.homeDoor = new Door({ settings: this.settings, as, log, program: programs.dumbpipe });
    this.machines = new Machines({ settings: this.settings, log, reach: reach ?? (async (n, key) => this.homeDoor.way(await this.homeDoor.ticketOf(homeKey(key, n).toString("hex")))) });
    this.outside = !reach;
    this.backup = new Backup({ url: (place) => place.url ?? this.storage.url, spread: (place) => place.kind === "network" ? this.storage.network?.spread : null, unfound: async (place, since) => { const spread = place.kind === "network" && this.storage.network?.spread, some = spread && spread.missed >= since && spread.unfound; if (some) await this.storage.find().catch((e) => this.log(`the other keepers: ${e.message}`)); return some; }, seek: async (place) => { if (place.kind === "network") await this.storage.find(); }, ready: async (place, bytes, step, again) => { if (place.kind === "network") await this.storage.ready(bytes, step, { again }); }, begin: (place) => place.kind === "network" ? this.storage.begin() : this.backup.restic(place, ["init"]), settings: this.settings, state: this.state, log, restic: programs.restic, dirs: {
      // Its settings and its keys, not the chains: the network has those.
      apps, volumes, folders, start: browse, chooser, data, own: [join(data, "box"), join(root, "wallet.json"), join(root, "identity"), join(root, "hearth")],
      staging: join(data, "staging"), cache: join(data, "cache"), restore: join(data, "restore"), drill: join(data, "drill") } });
    this.back = new Back({ backup: this.backup, dir: join(data, "back"), log, also: () => this.storage.before && this.state.value.old?.apart ? [this.storage.before.place] : [] });
    // Friends' boxes were places once. There is one network now.
    if (this.settings.value.places.some((p) => p.kind === "friend")) this.settings.change((s) => { s.places = s.places.filter((p) => p.kind !== "friend"); });
    this.storage = new Storage({ data, settings: this.settings, state: this.state, door: this.door, node: `http://127.0.0.1:${PUBLIC_READ}`, read: PUBLIC_READ, as, log,
      files: withNode ? (sdk) => new Pinned({ url: `http://127.0.0.1:${NODE_PORT}`, authorization: () => `Bearer ${this.settings.value.nodeToken}`, sdk }) : null, program: programs.restServer, ...ledger });
    this.storage.mines = withNode;
    this.storage.miner = () => this.node.miner.running;
    this.storage.why = () => !withNode ? "" : ["Nexus", MARKET, KINDLING].some((path) => !this.chains?.find((c) => c.path === path)?.synced) ? "It is not connected to the network, or still catching up with it." : this.node.miner.lastExit !== null && !(this.node.miner.running && Date.now() - this.node.miner.began > 60_000) ? "The program that earns it stops with an error." : "It is still trying.";
    this.node = new Node({ root, home: join(data, "home"), settings: this.settings, as, log, programs });
    this.chains = [];
    // A box with no address of its own gets one for its public files from a tunnel. It has a new one at each start, which the node then announces.
    this.tunnel = new Kept("tunnel", { grace: 10_000, command: () => ({ program: programs.cloudflared ?? "cloudflared", args: ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${webPort}`], ...as }), log: (line) => {
      const at = /https:\/\/[\w-]+\.trycloudflare\.com/.exec(line)?.[0]; if (!at || at === this.settings.value.offer.web?.at || !this.settings.value.offer.web?.tunnel) return;
      this.settings.change((s) => { s.offer.web.at = at; }); log(`public files are reached at ${at}`); if (this.withNode && this.node.node.running) this.node.restart().catch((e) => log(`node: ${e.message}`)); this.#soon();
    } });
  }
  #tunnel() { const { on, tunnel } = this.settings.value.offer.web ?? {}; if (on && tunnel && this.webPort) this.tunnel.start(); else if (this.tunnel.wanted) return this.tunnel.stop(); }
  async start() {
    if (!this.settings.value.power.switchToken) this.settings.change((s) => { s.power.switchToken = randomBytes(24).toString("base64url"); });
    if (this.keepPort) this.door.open(this.keepPort);
    await this.storage.open();
    if (this.withNode && !this.over) await this.node.prepare();
    if (this.over) return;
    if (this.withNode) {
      this.node.node.start();
      if (this.settings.value.hosting.state !== "off") this.node.seller.start();
    }
    this.#tunnel();
    this.#code();
    await this.home(); if (this.over) return;
    this.timer = setInterval(() => this.tick().catch((e) => this.log(`tick: ${e.message}`)), 60_000);
    this.soon = setTimeout(() => this.tick().catch((e) => this.log(`tick: ${e.message}`)), 5_000);
  }
  /** Keeps ways open to the machines known, and to no number that was only tried. */
  async #tidy() { if (!this.outside) return; const key = this.machines.key; this.homeDoor.only(key ? await Promise.all(Object.keys(this.machines.list()).map((n) => this.homeDoor.ticketOf(homeKey(key, Number(n)).toString("hex")))) : []); }
  /** Opens this machine to the person's others, once it has the key. */
  async home() {
    if (!this.machines.key || this.homeServer) return;
    const server = this.homeServer = serve(this, { home: true }); await new Promise((r) => server.listen(0, "127.0.0.1", r)); if (this.over) return; this.homeURL = `http://127.0.0.1:${server.address().port}`;
    if (this.outside) this.homeDoor.open(server.address().port, homeKey(this.machines.key, this.machines.n).toString("hex"));
  }
  /** The owner's time zone, for the backup hour and the cheap hours: TZ, or the browser's at setup. */
  useZone() { if (this.settings.value.tz) process.env.TZ = this.settings.value.tz; }
  async tick() {
    const { allowed, why } = mayWork(this.settings.value.power, new Date(), this.settings.value), free = allowed || why === "timetable" && !this.settings.value.power.windows.length; // no hours set are no hours to keep to
    this.machines.sync().catch((e) => this.log(`machines: ${e.message}`));
    // What the page proposes to share: half of what is free. Its owner says how much.
    try { const d = await statfs(this.data); this.spare = Math.floor(d.bavail * d.bsize / 2); } catch {}
    if (this.withNode) { this.chains = await this.node.chains(); if (this.over) return; await this.node.join(this.chains, [MARKET, KINDLING]); 
      const { mining } = this.settings.value, job = this.storage.work(free, [MARKET, KINDLING].every((path) => this.chains.find((c) => c.path === path)?.synced), allowed && mining.on && !!mining.address); if (this.over) return;
      await this.node.mine(allowed, this.chains, { [MARKET]: this.storage.purse?.address, [KINDLING]: this.storage.finds }, job);
    }
    if (!this.withNode || [MARKET, KINDLING].every((path) => this.chains.find((c) => c.path === path)?.synced)) await this.storage.tick();
    if (this.over) return;
    const told = this.alert().catch((e) => this.log(`alert: ${e.message}`)); if (!this.showing) await told; if (this.over) return; // a window waits for its owner, and nothing waits for it
    const due = !this.busy && (this.#earned() ?? this.backup.due(Date.now(), allowed));
    // A backup that is due does it at its end. A check looks at what there is after it.
    if (!this.busy && due?.what !== "backup" && this.storage.mend) this.job("mend", null, () => this.storage.repair());
    else if (due) this.job(due.what, due.place, (o) => due.what === "backup" ? this.#backUp(o) : this.backup[due.what](due.place));
    else if (!this.busy && this.#seeks()) this.job("find", null, () => this.#find());
    if (!this.looking && this.#seeksApart()) this.looking = this.#findApart().catch((e) => this.log(`an earlier backup: ${e.message}`)).finally(() => { this.looking = null; });
  }
  /** This machine began anew without the backup of the one before it: that one is looked for every hour still, and opened again after a restart. Beside everything else: it holds nothing up. */
  #seeksApart(now = Date.now()) { return this.storage.anew && this.storage.begun && !this.storage.before && this.storage.on && !!this.storage.counted && now - (this.lookedApart ?? 0) >= 3600_000; }
  async #findApart() {
    this.lookedApart = Date.now(); const b = await this.storage.apart(); let all = []; // what was known of it stays so when too few are there to read it
    try { if (b) all = await this.backup.snapshots(b.place, AbortSignal.timeout(120_000)); } finally { if (!all.length) this.storage.closeApart(); } // restic alone would go on trying for a quarter of an hour
    this.state.change((s) => { s.old = { at: Date.now(), found: 0, backups: all.length, ...(all.length && { apart: true, newest: all[0].time }), apps: [...new Set(all.map((x) => x.app))].filter((a) => a !== "_box").sort() }; });
  }
  /** Whether to look for the backup of a machine this one takes the place of: until it is found, and every hour. */
  #seeks(now = Date.now()) { const { old } = this.state.value; return !!old && !old.backups && this.storage.on && !!this.storage.counted && now - (old.at ?? 0) >= 3600_000 && !this.storage.begun; }
  /** Looks for it, and at what is in it: { found: machines that know the key, backups, newest, apps, at }. */
  async #find() {
    let found = 0, all = [], error;
    try { found = await this.storage.find(); if (found) all = await this.backup.snapshots(this.settings.value.places.find((p) => p.kind === "network")); }
    catch (e) { if (e.kind !== "gone") error = e; } // none there: one that was never finished
    if (error && !this.storage.counted) throw error; // not connected yet: looked for as soon as it is
    this.state.change((s) => { s.old = { joined: s.old?.joined, at: Date.now(), found, error: error?.message, backups: all.length, newest: all[0]?.time, apps: [...new Set(all.map((x) => x.app))].filter((a) => a !== "_box").sort() }; });
    if (error) throw error; return found;
  }
  /** A backup waited for coin, and what it takes is there, or its owner changed whether this machine earns it. */
  #earned() {
    const { counted, need, earns } = this.storage, ready = { earning: !earns || counted?.coin >= need, coin: earns };
    const waits = this.settings.value.places.map((p) => p.id).filter((id) => ready[this.state.value.places[id]?.error?.kind]); if (!waits.length) return null;
    this.state.change((s) => { for (const id of waits) delete s.places[id].error; }); return { what: "backup" }; // once: one that fails waits its time, as any other
  }
  /** Tells the owner what is new and wrong, or fixed: at the address they gave, else in a window on this machine where it can open one. Kept as told only once it was sent; else tried again next minute. */
  async alert(now = Date.now()) {
    const { alerts, boxName } = this.settings.value, st = this.state.value, screen = alerts.url || alerts.kind === "off" ? null : this.screen; if (!alerts.url && !screen) return;
    const { known, tell, fixed } = news(st.alerts, [...this.backup.issues(now), ...this.storage.issues()], now, this.settings.value);
    if (screen) return this.#window(screen, known, now);
    if (this.alerting) return;
    this.alerting = true;
    try {
      if (tell.length) await send(alerts, `${boxName}: needs your attention`, tell.join("\n"));
      if (fixed.length) await send(alerts, `${boxName}: solved`, fixed.map((x) => `No longer: ${x}`).join("\n"), true);
      if (JSON.stringify(known) !== JSON.stringify(st.alerts) || st.alertError) this.state.change((s) => { s.alerts = known; s.alertError = null; });
    } catch (e) { this.#untold(e.cause?.code ?? e.message); }
    finally { this.alerting = false; }
  }
  #untold(why) { if (this.state.value.alertError !== why) { this.log(`alert: ${why}`); this.state.change((s) => { s.alertError = why; }); } }
  /**
   * The same in a window, which may stay open for days: what it says is told once it was answered, and since when each thing is so is kept meanwhile.
   * It is opened anew when there is something it does not say, and closed when nothing it says is so any more. A number in it may grow old.
   */
  async #window(screen, known, now) {
    const { alerts } = this.state.value, due = Object.keys(known).filter((k) => known[k].told === now && alerts[k]?.told !== now && !(now - this.heard[k] < this.settings.value.tellAgain * 86400e3)), told = Object.fromEntries(Object.entries(known).map(([k, v]) => [k, { ...v, told: alerts[k]?.told ?? 0 }]));
    if (JSON.stringify(told) !== JSON.stringify(alerts)) try { this.state.change((s) => { s.alerts = told; }); } catch {} // a full disk is no reason to keep silent
    if (this.showing) { const { says } = this.showing; if (due.some((k) => !says.includes(k)) || !says.some((k) => due.includes(k))) this.showing.abort(); return; }
    if (this.alerting) return; if (!due.length) { if (this.state.value.alertError) this.state.change((s) => { s.alertError = null; }); return; }
    const stop = new AbortController(), { boxName, tellAgain } = this.settings.value, text = [...due.map((k) => known[k].text), "Nothing was changed in your own files."].join("\n\n");
    this.alerting = true; this.showing = { says: due, abort: () => stop.abort() }; let closed = false;
    try {
      const [program, ...args] = screen(`Acorndrop on ${boxName}`, text, tellAgain), r = await run(program, args, { signal: stop.signal }); if (this.over) return;
      if (r.code !== 0) throw new Error(`the window did not open (${r.err.trim().slice(-200) || r.code})`);
      for (const k of due) this.heard[k] = Date.now(); // should it not be possible to write it down
      this.state.change((s) => { for (const [k, at] of Object.entries(this.heard)) if (s.alerts[k] ?? known[k]) s.alerts[k] = { ...(s.alerts[k] ?? known[k]), told: at }; s.alertError = null; }); this.heard = {};
    } catch (e) { closed = stop.signal.aborted; if (!closed) this.#untold(e.message); }
    finally { this.alerting = false; this.showing = null; }
    if (closed && !this.over) await this.alert();
  }
  /** A backup, which its keepers sign for at once: this machine may be gone tomorrow. And a count of how well it is kept when that is due. */
  async #backUp(o) { try { return await this.backup.backUp(o); } finally { await this.storage.agree(); if (this.storage.mend) try { await this.storage.repair(); } catch (e) { this.log(`count: ${e.message}`); } } }
  /** Runs one long job at a time, behind the answer to the request that asked for it. */
  job(what, place, work) {
    if (this.busy) throw new Error("It is busy with something else. Try again when that is done.");
    this.busy = { what, place: place?.name, since: Date.now() };
    const busy = this.busy, stopper = this.stopper = new AbortController();
    work({ signal: stopper.signal, step: (text) => { busy.step = text; }, sent: ({ done, total }) => { busy.sent = { done, total, since: busy.sent?.since ?? Date.now() }; } }).then((r) => { this.last = { what, ok: true, result: r, at: Date.now() }; }, (e) => { this.last = { what, ok: false, error: e.name === "AbortError" ? "it was stopped" : e.message, at: Date.now() }; this.log(`${what}: ${e.message}`); }).finally(() => { this.busy = null; });
  }
  /** Ends what runs. What is still starting, or in the middle of its minute, begins nothing more. */
  async stop() { this.over = true; this.showing?.abort(); clearInterval(this.timer); clearTimeout(this.soon); if (this.busy?.what === "drill") this.stopper.abort(); this.homeServer?.closeAllConnections(); this.homeServer?.close(); await Promise.all([this.back.stop(), this.storage.stop(), this.door.stop(), this.homeDoor.stop(), this.node.stop(), this.tunnel.stop()]); }

  /**
   * A device is paired once, with the code this box shows, and is then known by a secret only it holds. Nobody chooses or types a password.
   * The page of a box only its own machine can reach is open to that machine: whoever is signed in to it is its owner.
   */
  #code() { this.code = String(randomInt(1e8)).padStart(8, "0"); if (!this.local) this.log(`\n  Pairing code: ${this.code}\n  Open this machine's port 8088 in a browser and enter it.\n`); }
  #device(token) { const t = String(token ?? ""), d = (this.settings.value.devices ?? []).find((x) => x.id === t.slice(0, 16)); return d && same(sha(t.slice(16)), d.hash) ? d : null; }
  signedIn(token) { return this.local || !!this.#device(token); }
  /** One try at a time, and a wrong one costs a second. */
  async #guarded(ok) { const mine = (this.trying ?? Promise.resolve()).then(async () => { const good = await ok(); if (!good) await new Promise((r) => setTimeout(r, 1000)); return good; }); this.trying = mine.catch(() => {}); return mine; }

  /** What needs no sign-in. */
  open = {
    hello: () => ({ name: this.settings.value.boxName, setUp: !!this.settings.value.login, local: this.local }),
    /** The page of a box only its own machine can reach: nothing to enter, it only brings the time zone the first time. */
    enter: ({ tz } = {}) => {
      if (!this.local) throw Object.assign(new Error("Pair this device."), { status: 401 });
      if (!this.settings.value.login) { this.settings.change((s) => { s.login ??= { local: true }; if (!process.env.TZ && zone(tz)) s.tz = tz; }); this.useZone(); }
    },
    /** One device, once: the code is used up by it, and the next device needs the next code. */
    pair: async ({ code, device, name, tz }) => {
      if (!(await this.#guarded(() => same(String(code ?? ""), this.code)))) throw Object.assign(new Error("That is not the code this machine shows now. It is in its log, and on the page of a device already paired."), { status: 401 });
      const id = randomBytes(8).toString("hex"), secret = randomBytes(32).toString("base64url"), first = !this.settings.value.login;
      this.settings.change((s) => { (s.devices ??= []).push({ id, name: text(device || "A device", "a name", 60), at: Date.now(), hash: sha(secret) }); s.login ??= { paired: true }; if (first && name) s.boxName = text(name, "a name", 60); if (first && !process.env.TZ && zone(tz)) s.tz = tz; });
      this.useZone(); this.#code();
      return { session: id + secret };
    },
  };
  /** What the page asks for once signed in. */
  api = {
    status: () => {
      const s = this.settings.value, st = this.state.value, power = mayWork(s.power, new Date(), s);
      return {
        name: s.boxName, address: s.address, machine: this.machines.n, machines: Object.entries(this.machines.list()).map(([n, m]) => ({ n: Number(n), name: m.name })), devices: (s.devices ?? []).map(({ id, name, at }) => ({ id, name, at })), keyMade: !!s.recoveryKey, keyConfirmed: s.keyConfirmed, busy: this.busy, last: this.last,
        back: this.back.view(), local: this.local, safety: this.#safety(), choices: listed(s), backupHour: s.backupHour, backupEvery: s.backupEvery, started: s.started, zone: Intl.DateTimeFormat().resolvedOptions().timeZone, tried: st.tried, next: s.started && s.places.length ? this.backup.next() : null, old: st.old, disk: !!this.disk && existsSync(this.disk),
        apps: ((named) => this.backup.apps().map((name) => ({ name, ...named.get(name), on: !s.skipApps.includes(name), problems: st.problems[name] ?? [], skipped: s.skipFolders[name] ?? [] })))(this.backup.named()), home: this.backup.dirs.start ?? null, dialog: !!this.backup.dirs.chooser,
        alerts: { ...s.alerts, error: st.alertError, screen: !!this.screen },
        places: s.places.map((p) => ({ id: p.id, name: p.name, kind: p.kind, ...st.places[p.id] })),
        storage: { ...this.storage.view(), spare: this.spare },
        power: { ...power, windows: s.power.windows, always: s.power.always, switchToken: s.power.switchToken, flip: s.power.flip },
        mining: { ...s.mining, running: this.node.miner.running, cores: cpus().length, gpuImage: this.node.programs.miner !== "lattice", lines: this.node.miner.lines.slice(-8) },
        hosting: { ...s.hosting, running: this.node.seller.running, canSell: process.arch === "x64" || process.platform === "darwin", lines: this.node.seller.lines.slice(-12) },
        node: { running: this.node.node.running, lastExit: this.node.node.lastExit, chains: this.chains, token: s.nodeToken, lines: this.node.node.lines.slice(-20) },
      };
    },
    name: ({ name }) => this.settings.change((s) => { s.boxName = text(name, "a name", 60); }),
    /** Where strangers' machines reach this one when it shares space; it goes on the public list. Empty: the way it finds itself. */
    reach: ({ address }) => {
      const url = String(address ?? "").trim();
      if (url && !/^https?:$/.test(URL.parse(url)?.protocol ?? "")) throw new Error("Give an address that starts with http:// or https://");
      this.settings.change((s) => { s.address = url; });
    },
    makeKey: () => { if (this.settings.value.keyConfirmed) throw new Error("This machine has a key."); if (!this.settings.value.recoveryKey) this.settings.change((s) => { s.recoveryKey = newKey(); }); return { key: this.settings.value.recoveryKey }; },
    /** The last two words, typed back from paper. */
    confirmKey: ({ end }) => {
      const key = this.settings.value.recoveryKey;
      if (!key || String(end ?? "").toLowerCase().split(/[^a-z]+/).filter(Boolean).join(" ") !== key.split(" ").slice(-2).join(" ")) throw new Error("Those are not its last two words.");
      this.settings.change((s) => { s.keyConfirmed = true; });
      return this.home();
    },
    /** The machines that hold a key and answer now, before this one takes it. */
    lookFor: async ({ key }) => { const found = await this.machines.lookFor(cleanKey(key)); await this.#tidy(); return { machines: Object.entries(found).map(([n, m]) => ({ n: Number(n), name: m.name })) }; },
    /**
     * Takes the key a person's other machines hold, and with it a number: the next one, or that of a machine it takes the place of.
     * With no other machine answering it is the first.
     */
    join: async ({ key, replace }) => {
      if (this.settings.value.keyConfirmed) throw new Error("This machine has a key.");
      const clean = cleanKey(key), found = await this.machines.lookFor(clean), numbers = Object.keys(found).map(Number);
      if (replace !== undefined && !numbers.includes(replace)) throw new Error("No machine of yours has that number.");
      const machine = replace ?? (numbers.length ? Math.max(...numbers) + 1 : 0);
      // The first to answer, or in the place of a lost one: there may be a backup, and it is looked for without being asked.
      const heir = !numbers.length || replace !== undefined; if (heir) this.state.change((s) => { s.old = {}; });
      this.settings.change((s) => { s.recoveryKey = clean; s.keyConfirmed = true; s.machine = machine; s.machines = Object.fromEntries(Object.entries(found).filter(([n]) => Number(n) !== machine)); });
      await this.home(); await this.machines.sync(); await this.#tidy();
      if (heir) await this.api.useNetwork({});
      return { machine, first: !numbers.length };
    },
    /** One machine tells another which it knows, and hears which that one knows. */
    machines: ({ machines } = {}) => { this.machines.learn(machines); return { machines: this.machines.list() }; },
    useKey: ({ key }) => { if (this.settings.value.keyConfirmed) throw new Error("This machine has a key."); const clean = cleanKey(key); this.settings.change((s) => { s.recoveryKey = clean; s.keyConfirmed = true; }); return this.home(); },
    showKey: () => ({ key: this.settings.value.recoveryKey }),
    /** The code the next device is paired with, for a device already paired to read out. */
    pairCode: () => ({ code: this.code }),
    unpair: ({ id }) => { this.settings.change((s) => { s.devices = (s.devices ?? []).filter((d) => d.id !== id); }); },
    /** Uses the network. On a new box with an old key, it looks for what is there. */
    useNetwork: async ({ maxRate, ...wants }) => {
      if (!this.settings.value.keyConfirmed) throw new Error("Write down your key first.");
      if (maxRate && !(maxRate > 0)) throw new Error("Give the most to pay, or leave it empty.");
      const now = chosen("network", wants);
      this.settings.change((s) => { Object.assign(s, now, { maxRate: maxRate || null }); if (!s.places.some((p) => p.kind === "network")) s.places.push({ id: randomBytes(6).toString("hex"), kind: "network", name: "The network" }); }); this.storage.wants();
      await this.storage.open(); this.#soon();
    },
    /** Looks for the backup of a lost machine now, and from then on until it is found. */
    find: async () => { if (!this.storage.on) await this.api.useNetwork({}); this.state.change((s) => { s.old ??= {}; }); this.job("find", null, () => this.#find()); },
    useDisk: () => {
      if (!(this.disk && existsSync(this.disk))) throw new Error("No disk is connected. Add a line for /disk in the Compose file.");
      this.settings.change((s) => { if (!s.places.some((p) => p.kind === "disk")) s.places.push({ id: randomBytes(6).toString("hex"), kind: "disk", name: "Your own disk", path: join(this.disk, "backup") }); });
    },
    /** Room for others' backups, in GB, and its rate: coin for a TB for a block. */
    offer: async ({ on, gigabytes, rate, ...given }) => {
      const now = on && chosen("keeper", given);
      if (!this.settings.value.keyConfirmed) throw new Error("Write down your key first: what you earn is behind it.");
      if (on) {
        if (!(gigabytes >= 1) || !(mayCost(rate) && rate > 0)) throw new Error("Give at least 1 GB, and a price above nothing.");
        const disk = await statfs(this.data), free = disk.bavail * disk.bsize + this.storage.view().keep.used; if (gigabytes * 1e9 > free) throw new Error(`This disk has ${Math.floor(free / 1e9)} GB to give at most.`);
      }
      this.settings.change((s) => { s.offer = on ? { ...s.offer, ...now, on: true, bytes: Math.round(gigabytes * 1e9), rate } : { ...s.offer, on: false }; }); await this.storage.open(); this.#soon();
    },
    /**
     * Public files for apps: room for them, in GB, and the address the network reaches this box's web port at. The price of the room is that of backups; what is
     * given for serving is each app's to name. The node announces the address, so it starts again when that changes.
     */
    deliver: async ({ on, gigabytes, address }) => {
      const s = this.settings.value, was = s.offer.web ?? {}, at = String(address ?? "").trim();
      if (on) {
        if (!s.offer.on) throw new Error("Offer room first: public files are kept at the same price.");
        if (!this.storage.host) throw new Error("This machine has no node to hold public files with.");
        if (at && !/^https?:$/.test(URL.parse(at)?.protocol ?? "")) throw new Error("Give the address this machine's web port is reached at, starting with https://, or leave it empty for one from a tunnel.");
        const disk = await statfs(this.data), free = disk.bavail * disk.bsize + this.storage.view().keep.web.used; if (!(gigabytes >= 1) || gigabytes * 1e9 > free) throw new Error(`Give at least 1 GB. This disk has ${Math.floor(free / 1e9)} GB to give at most.`);
      }
      // With no address given a tunnel gives one, which is known only once it runs.
      this.settings.change((x) => { x.offer.web = on ? { ...was, on: true, bytes: Math.round(gigabytes * 1e9), tunnel: !at, at: at || (was.tunnel ? was.at : "") } : { ...was, on: false }; });
      await this.#tunnel(); const now = this.settings.value.offer.web;
      if (this.withNode && this.node.node.running && (now.on ? now.at : "") !== (was.on ? was.at : "")) await this.node.restart();
      this.#soon();
    },
    /** Makes a release of an app's folder, or of one inside it, and hires keepers to serve it. budget: coin a block for all of them together. */
    publish: ({ app, path, budget, ...given }) => {
      if (!this.storage.publisher) throw new Error(this.settings.value.keyConfirmed ? "This machine has no node to publish from." : "Write down your key first: what you pay with is behind it.");
      if (!(typeof budget === "number" && budget > 0 && budget < 1e12)) throw new Error("Give what all its keepers get for a block, above nothing.");
      const dir = this.backup.folder(app, path), name = [app, path].filter(Boolean).join("/"), now = chosen("publish", given); this.settings.change((s) => { Object.assign(s, now); });
      this.job("publish", null, async (o) => { o.step("reading the files"); const root = await this.storage.publisher.publish(name, filesIn(dir), budget); this.storage.at.look = 0; this.#soon(); return { root }; });
    },
    withdraw: async ({ root }) => { if (!this.storage.publisher) throw new Error("No such release."); await this.storage.publisher.withdraw(String(root)); },
    /**
     * One switch for both: room for others' backups and for apps' public files, at the usual price unless one was set, reached through a tunnel unless an address was given.
     * Off, nobody new is taken: what is kept stays until it is no longer paid for.
     */
    share: async ({ on, gigabytes }) => {
      if (!on) { await this.api.deliver({ on: false }); return this.api.offer({ on: false }); }
      if (!(gigabytes >= 1)) throw new Error("Give at least 1 GB."); const s = this.settings.value, part = s.offer.servePart ?? start("keeper").servePart, serve = this.storage.host ? Math.floor(gigabytes * part / 100) : 0, was = s.offer.web ?? {};
      await this.api.offer({ on: true, gigabytes: gigabytes - serve, rate: s.offer.on ? s.offer.rate : this.storage.cost().usual || s.offer.rate });
      this.settings.change((x) => { x.offer.forName ??= true; }); // said beside the button; one that was told to stop stays so
      if (serve >= 1) await this.api.deliver({ on: true, gigabytes: serve, address: was.tunnel === false ? was.at : "" }); else if (was.on) await this.api.deliver({ on: false });
    },
    /** Whether this machine works for its name while it shares. */
    nameWork: ({ on }) => { this.settings.change((s) => { s.offer.forName = !!on; if (on && !s.offer.nameThreads) s.offer.nameThreads = start("keeper").nameThreads; }); this.#soon(); },
    /** What one other server may owe, by its name on the list; null for what anyone may. */
    trust: ({ id, coin }) => { if (!/^[a-z0-9]{1,200}$/.test(id)) throw new Error("Give its name on the list."); if (coin !== null && !(Number.isSafeInteger(coin) && coin >= 0)) throw new Error("Give a whole number of coin."); this.settings.change((s) => { const l = (s.offer.limits ??= {}); if (coin === null) delete l[id]; else l[id] = coin; }); },
    burn: async ({ amount }) => { if (!Number.isSafeInteger(amount) || amount < 1) throw new Error("Give a whole number of kindling."); if (!this.storage.earner) throw new Error("Offer room first."); await this.storage.burn(amount); },
    /** A new backup where one is gone. Only its owner says so. */
    beginAnew: async ({ id }) => { const place = this.#place(id); if (this.busy) throw new Error("It is busy with something else. Try again when that is done."); await this.backup.giveUp(place); this.job("backup", null, (o) => this.#backUp(o)); },
    removePlace: async ({ id }) => { this.#place(id); this.settings.change((s) => { s.places = s.places.filter((p) => p.id !== id); }); this.state.change((s) => { delete s.places[id]; }); },
    chooseApp: ({ name, on }) => { if (!this.backup.apps().includes(name)) throw new Error("No such app."); this.settings.change((s) => { s.skipApps = s.skipApps.filter((a) => a !== name); if (!on) s.skipApps.push(name); }); },
    /** Choosing a folder to add: the folders in one, then the one that is added. Where the box sees its owner's own folders, not in a container. */
    browse: ({ path } = {}) => this.backup.browse(path),
    pickFolder: async () => ({ name: await this.backup.pickFolder() }),
    addFolder: ({ path }) => ({ name: this.backup.addFolder(path) }),
    removeFolder: ({ name }) => this.backup.removeFolder(name),
    folders: async ({ app, path }) => ({ folders: await this.backup.folders(app, path) }),
    chooseFolder: ({ app, path, on }) => this.backup.chooseFolder(app, path, !!on),
    /** Tries the address first, so one that does not work is never saved. */
    alerts: async ({ kind, url }) => {
      const to = { kind: ["ntfy", "webhook", "off"].includes(kind) ? kind : "screen", url: ["ntfy", "webhook"].includes(kind) ? String(url ?? "").trim() : "" };
      if (to.kind === "screen" && !this.screen) throw new Error("This machine cannot open a window.");
      if (["ntfy", "webhook"].includes(to.kind)) {
        if (!to.url) throw new Error("Give the address to send to.");
        if (!/^https?:$/.test(URL.parse(to.url)?.protocol ?? "")) throw new Error("Give an address that starts with http:// or https://");
        try { await send(to, `${this.settings.value.boxName}: alerts work`, "You will hear from this machine when a backup needs you.", true); } catch (e) { throw new Error(`The test message was not taken: ${e.cause?.code ?? e.message}.`); }
      }
      this.showing?.abort(); this.heard = {}; this.settings.change((s) => { s.alerts = to; }); this.state.change((s) => { s.alerts = {}; s.alertError = null; });
    },
    /** Any of a group of settings in choices.mjs. A keeper's and the network's have calls of their own. */
    choose: ({ group, ...given }) => { if (["keeper", "network"].includes(group)) throw new Error("No such settings."); const now = chosen(group, given); this.settings.change((s) => { Object.assign(s, now); }); this.#soon(); },
    weigh: () => this.backup.weigh(),
    /** The first one is the owner's to start, once they have seen what it will send. From then on it is daily. */
    backUp: () => { if (!this.settings.value.keyConfirmed) throw new Error("Write down your key first."); this.settings.change((s) => { s.started = true; }); this.job("backup", null, (o) => this.#backUp(o)); },
    check: ({ id }) => { const p = this.#place(id); this.job("check", p, () => this.backup.check(p)); },
    practise: ({ id }) => { const p = this.#place(id); this.job("practise", p, () => this.backup.practise(p)); },
    /** The key is typed from paper: a drill that used the one kept here would not show that the paper is right. */
    drill: ({ id, key }) => {
      const p = this.#place(id);
      if (cleanKey(key) !== this.settings.value.recoveryKey) throw new Error("That is not this machine's key. Compare your paper with the key shown in Settings.");
      this.job("drill", p, async (o) => {
        if (p.kind !== "network") return this.backup.drill(p, o);
        o.step("finding the machines that keep it, with the key alone"); const { url, close } = await this.storage.fresh(cleanKey(key)); try { return await this.backup.drill({ ...p, url }, o); } finally { close(); }
      });
    },
    stopDrill: () => { if (this.busy?.what === "drill") this.stopper.abort(); },
    tidy: ({ id }) => { const p = this.#place(id); this.job("tidy", p, () => this.backup.tidy(p)); },
    /** Getting one thing back: finding it by name, looking through a backup, the dates there are of it, and getting it. None of these waits for a backup that runs. */
    seek: ({ name, patient }) => this.back.seek(name, patient === true),
    look: (what) => this.back.look(what),
    versions: (what) => this.back.versions(what),
    getBack: ({ ask, ...what }) => {
      if (ask && !this.backup.dirs.chooser) throw new Error("This machine has no folder dialog to open.");
      this.back.get(what, ask ? (name, signal) => this.backup.ask(`Choose where to put ${name}`, signal) : null);
    },
    stopBack: () => this.back.cancel(),
    dropBack: ({ id }) => this.back.drop(id),
    snapshots: async ({ id }) => ({ snapshots: await this.backup.snapshots(this.#place(id)) }),
    restore: ({ id, snapshot }) => { const p = this.#place(id); if (!/^[0-9a-f]{64}$/.test(snapshot)) throw new Error("No such backup."); this.job("restore", p, () => this.backup.restore(p, snapshot)); },
    timetable: async ({ windows, always }) => { const clean = checkWindows(windows); this.settings.change((s) => { s.power.windows = clean; s.power.always = !!always; }); this.#soon(); },
    mining: async ({ on, address, threads, gpu }) => {
      const to = String(address ?? "").trim() || (on ? await this.node.newAddress() : "");
      if (!Number.isInteger(threads) || threads < 1 || threads > cpus().length) throw new Error(`Give 1 to ${cpus().length} threads.`);
      this.settings.change((s) => { s.mining = { on: !!on, address: to, threads, gpu: !!gpu && this.node.programs.miner !== "lattice" }; }); this.#soon();
    },
    hosting: ({ on, price }) => { if (on && (!Number.isSafeInteger(price) || price < 1)) throw new Error("Give a price, a whole number."); return this.node.host(!!on, price); },
    node: async ({ what }) => { if (what === "stop") { await this.node.miner.stop(); await this.node.node.stop(); } else if (what === "start") this.node.node.start(); else if (what === "restart") await this.node.restart(); else throw new Error("start, stop or restart"); },
  };
  /** For Home Assistant and the like: { on }, with the switch's token. Not set again in time, the timetable rules. */
  flip(on) { if (typeof on !== "boolean") throw new Error('send {"on": true} or {"on": false}'); this.settings.change((s) => { s.power.flip = { on, at: Date.now() }; }); this.#soon(); return mayWork(this.settings.value.power, new Date(), this.settings.value); }
  /** How safe the owner's own files are. What is wrong with sharing takes nothing from that: it shows where space is shared. */
  #safety() { const safety = this.backup.safety(), more = this.storage.issues().filter((x) => !x.sharing).map((x) => x.text); return more.length && (safety.level !== "none" || this.storage.late()) ? { level: "trouble", reasons: [...safety.reasons, ...more] } : safety; }
  #soon() { this.tick().catch((e) => this.log(`tick: ${e.message}`)); }
  #place(id) { const p = this.settings.value.places.find((x) => x.id === id); if (!p) throw new Error("No such place."); return p; }
}
