// In an app's page: finds who holds a release, through any node's Kademlia, and reads its
// files from them. Whoever answers, every block is checked against its hash: a keeper can
// be slow, gone or lying, and all that costs is a turn.
import { CHUNK, LIMITS, readFile, readList } from "../release.mjs";

const PATIENCE = 4000, LONGEST = 30_000, FIRST = 4; // ms a keeper has for a block before another is asked too, and at most; keepers asked for the first one
/** Where a keeper serves its files: on the host of the web address its node declares. */
export function base(address) { const u = new URL(address); u.protocol = { "wss:": "https:", "ws:": "http:" }[u.protocol] ?? u.protocol; return u.origin; }

export class Release {
  /** nodes: public read addresses of Lattice nodes, any of which can look a keeper up. */
  constructor({ sdk, root, nodes, patience = PATIENCE, most = 64 * CHUNK, log = () => {} }) { Object.assign(this, { sdk, root, nodes, patience, most, log, keepers: [], from: new Map(), got: new Map(), failed: [] }); }
  /** Asks each node in turn until one knows somebody. */
  async find() {
    for (const node of this.nodes) try {
      const r = await fetch(`${node}/api/providers/${this.root}`, { signal: AbortSignal.timeout(10_000) }); if (!r.ok) throw new Error(`status ${r.status}`);
      const found = [...new Set((await r.json()).webAddresses.map(base))]; if (found.length) return found; this.log(`${node} knows no keeper`);
    } catch (e) { this.log(`${node}: ${e.message}`); }
    throw new Error("No keeper of this release was found.");
  }
  async #ask(keeper, cid, signal) {
    const r = await fetch(`${keeper}/releases/${this.root}/${cid}`, { signal }); if (!r.ok) throw new Error(`status ${r.status}`);
    const parts = []; let size = 0; const got = () => this.got.set(keeper, (this.got.get(keeper) ?? 0) + size);
    // What came before another was quicker was sent, and counts.
    try { for (const from = r.body.getReader(); ;) { const { done, value } = await from.read(); if (done) break; parts.push(value); size += value.length; } } catch (e) { if (signal.reason?.name === "AbortError") got(); throw e; }
    const body = new Uint8Array(await new Blob(parts).arrayBuffer()), entries = this.sdk.decodeVolumeArchive(cid, body, LIMITS).entries;
    const bytes = this.sdk.verifyVolume({ rootCID: cid, entries }, cid, LIMITS).rootBytes(); got(); return bytes;
  }
  /**
   * Tells the app at `url` how much came from whom, now and then and when the page is left: it is how the app
   * knows that a keeper does not claim more. Returns what sends the rest at once.
   */
  report(url, every = 60_000) {
    const send = () => { if (!this.got.size) return; const body = JSON.stringify({ root: this.root, got: Object.fromEntries(this.got) }); if (globalThis.navigator?.sendBeacon?.(url, body)) this.got.clear(); else { const was = this.got; this.got = new Map(); return fetch(url, { method: "POST", body, keepalive: true }).catch(() => { for (const [k, n] of was) this.got.set(k, (this.got.get(k) ?? 0) + n); }); } };
    const timer = setInterval(send, every); timer.unref?.(); globalThis.document?.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") send(); }); return send;
  }
  /**
   * A block, from the first keeper that gives the right one. `wide` are asked at once;
   * another each time one fails, or is slower than it may be. One that failed goes to the back.
   */
  #block(cid, wide = 1) {
    const line = [...this.keepers], stop = new AbortController(); let out = 0;
    return new Promise((done, fail) => {
      let timer; const more = () => {
        clearTimeout(timer); const keeper = line.shift(); if (!keeper) { if (!out) fail(new Error(`No keeper gave ${cid}.`)); return; }
        out++; timer = setTimeout(more, this.patience);
        this.#ask(keeper, cid, AbortSignal.any([stop.signal, AbortSignal.timeout(LONGEST)])).then((bytes) => {
          if (stop.signal.aborted) return; stop.abort(); clearTimeout(timer); this.from.set(keeper, (this.from.get(keeper) ?? 0) + bytes.length);
          // The one that was quickest leads from now on.
          if (this.keepers[0] !== keeper) this.keepers = [keeper, ...this.keepers.filter((k) => k !== keeper)]; done(bytes);
        }, (e) => {
          out--; if (stop.signal.aborted) return; this.failed.push({ keeper, cid, why: e.message }); this.log(`${keeper}: ${e.message}`);
          this.keepers = [...this.keepers.filter((k) => k !== keeper), keeper]; more();
        });
      };
      for (let i = 0; i < wide; i++) more();
    });
  }
  async open() {
    this.keepers = await this.find(); let first = true;
    this.files = readList(this.sdk, await readFile(this.sdk, (cid) => { const wide = first ? FIRST : 1; first = false; return this.#block(cid, wide); }, this.root, this.most)); return this;
  }
  /** A file of the release: { type, bytes }. */
  async get(path) { const root = this.files.get(path); if (!root) throw new Error(`No ${path} in this release.`); return readFile(this.sdk, (cid) => this.#block(cid), root, this.most); }
  async blob(path) { const { type, bytes } = await this.get(path); return new Blob([bytes], { type }); }
}
