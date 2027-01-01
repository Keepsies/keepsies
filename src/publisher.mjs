// This box as an app: a folder becomes a release on its own node, keepers are hired to hold and serve it, and each is paid by how fast
// it gives it (patron.mjs). What is published stays on this box's node until it is withdrawn: keepers' nodes get it from there.
import { readFileSync, readdirSync } from "node:fs";
import { extname, join } from "node:path";
import { Patron, timing } from "./patron.mjs";
import { release } from "./release.mjs";

const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".txt": "text/plain; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".ico": "image/x-icon", ".woff2": "font/woff2", ".wasm": "application/wasm", ".mp4": "video/mp4", ".webm": "video/webm", ".mp3": "audio/mpeg", ".pdf": "application/pdf" };
/** A folder's files as a release takes them: [{ path, type, bytes }]. Links are left out. */
export const filesIn = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => { const full = join(e.parentPath, e.name); return { path: full.slice(dir.length + 1).replaceAll("\\", "/"), type: TYPES[extname(e.name).toLowerCase()] ?? "application/octet-stream", bytes: new Uint8Array(readFileSync(full)) }; });

export class Publisher {
  /** state: a Store of { releases: { root: { name, bytes, cids, budget, since, members, dropped } } }. node: a Pinned on this box's node. ledger: what pays. wants(): the owner's choices, as Patron names them. */
  constructor({ state, node, sdk, ledger, count, not = [], wants = () => ({}), log = () => {} }) { Object.assign(this, { state, node, sdk, ledger, count, not, wants, log, patrons: new Map() }); for (const root of Object.keys(this.releases)) this.#patron(root); }
  get releases() { return this.state.value.releases; }
  #patron(root) {
    const { bytes, cids, budget } = this.releases[root], state = { get value() { return store.value.releases[root]; }, change: (f) => store.change((s) => f(s.releases[root])) }, store = this.state;
    const p = new Patron({ ledger: this.ledger, state, root, bytes, measure: timing(this.sdk, cids), count: this.count, not: this.not, log: (l) => this.log(`release ${root.slice(0, 12)}: ${l}`), ...this.wants(), budget }); this.patrons.set(root, p); return p;
  }
  /** Makes a release of files and holds it on this box's node: its name. budget: coin a block for all its keepers together, room and serving. */
  async publish(name, files, budget) {
    if (!files.length) throw new Error("There is no file in that folder.");
    const { root, volumes } = release(this.sdk, files), bytes = [...volumes.values()].reduce((n, b) => n + b.length, 0);
    // Its root last, as that is what others look for.
    for (const [cid, b] of volumes) if (cid !== root) await this.node.pin(cid, b); await this.node.pin(root, volumes.get(root));
    if (this.releases[root]) this.state.change((s) => { Object.assign(s.releases[root], { name, budget }); }); else this.state.change((s) => { s.releases[root] = { name, bytes, cids: [...volumes.keys()], budget, since: Date.now(), members: {}, dropped: {} }; });
    this.patrons.get(root)?.leave(); this.#patron(root); return root;
  }
  /** Stops paying for a release and lets it go here. Its keepers let it go when what they were paid has run out. */
  async withdraw(root) {
    const r = this.releases[root]; if (!r) throw new Error("No such release.");
    this.patrons.get(root)?.leave(); this.patrons.delete(root); this.state.change((s) => { delete s.releases[root]; });
    const stay = new Set(Object.values(this.releases).flatMap((x) => x.cids)); for (const c of r.cids) if (!stay.has(c)) await this.node.unpin(c).catch((e) => this.log(`release ${root.slice(0, 12)}: ${e.message}`));
  }
  /** Looks at each release's keepers, and pays them. */
  async round() { for (const [root, p] of this.patrons) { Object.assign(p, this.wants()); try { await p.round(); } catch (e) { this.log(`release ${root.slice(0, 12)}: ${e.message}`); } } }
  view() { return Object.entries(this.releases).map(([root, r]) => ({ root, name: r.name, bytes: r.bytes, budget: r.budget, since: r.since, keepers: Object.entries(r.members).map(([id, m]) => ({ id, at: m.url, speed: m.speed, on: m.on, worth: m.store + m.serve })) })); }
}
