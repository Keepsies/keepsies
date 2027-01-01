// Pays with work what there is no coin for yet. A sponsor (lattice-sponsor, run beside a node by whoever wants the blocks) hands out a part of its
// node's next block to try. Each near miss is a share, worth its chance of being the block times the block's reward, and the sponsor pays
// what an address has earned in coin, on the chain. Nobody gives anything away: the sponsor gets the blocks on every chain its node mines, and the box gets
// what its own work was worth on this one. No key and no account: work only ever pays the address it names.
import { Worker } from "node:worker_threads";

const PART = 200_000; // nonces a thread tries before it looks whether to go on
const ask = async (url, body) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(20_000), ...(body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) }), a = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(a.error?.message ?? `answered ${r.status}`), { refusal: a.error?.message, wait: Number(r.headers.get("retry-after")) || 0 }); return a;
};

export class Work {
  /** at: the sponsor's address. chain: where the coin is wanted. address: whom it pays. threads: how many of this machine's to use. */
  constructor({ at, chain, address, threads = 1, log = () => {} }) { Object.assign(this, { at: at.replace(/\/+$/, ""), chain, address, threads, log, tried: 0, handed: 0 }); }
  /** Whether this sponsor pays work out in coin, and from how much. */
  async terms() { const t = await ask(`${this.at}/terms`); return { pays: t.payoutAt !== undefined, payoutAt: Number(t.payoutAt ?? 0) }; }
  /** Coin earned here and not paid out yet. */
  async earned() { const e = await ask(`${this.at}/earnings?chain=${encodeURIComponent(this.chain)}&address=${this.address}`); return { earned: Number(e.earned), payoutAt: Number(e.payoutAt), paying: !!e.paying }; }
  /** One range of the sponsor's, tried to its end or until told to stop: the shares it took. */
  async #range(enough) {
    const w = await ask(`${this.at}/work`, { chain: this.chain, payTo: this.address, ...(this.client && { client: this.client }) }); this.client = w.client;
    const first = BigInt(w.startNonce), count = Number(w.count), workers = Array.from({ length: this.threads }, () => new Worker(new URL("./grind.mjs", import.meta.url), { workerData: { prefixHex: w.prefixHex, shareTarget: w.shareTarget } }));
    let next = 0, taken = 0, stale = false;
    try {
      await Promise.all(workers.map((t) => new Promise((done, fail) => {
        const more = () => { if (stale || enough() || next >= count) return done(); const n = Math.min(PART, count - next); t.postMessage({ start: String(first + BigInt(next)), count: n }); next += n; };
        t.on("error", fail); t.on("message", async ({ found, done: tried }) => {
          this.tried += tried;
          for (const nonce of found) try { await ask(`${this.at}/shares`, { assignment: w.assignment, nonce }); taken++; this.handed++; }
            // The chain moved on: what is left of this range is worth nothing.
            catch (e) { if (["unknownAssignment", "expired", "soldOut"].includes(e.refusal)) stale = true; else if (e.refusal !== "duplicateShare") this.log(`a share was not taken: ${e.message}`); }
          more();
        }); more();
      })));
    } finally { await Promise.all(workers.map((t) => t.terminate())); }
    return taken;
  }
  /** Works until `enough()` says so. A sponsor that has nothing to hand out just now is asked again after the time it names. */
  async earn(enough, { pause = (s) => new Promise((r) => setTimeout(r, s * 1000)) } = {}) {
    while (!enough()) try { await this.#range(enough); } catch (e) {
      if (e.refusal === 'draft("unknown client token")') { this.client = undefined; continue; } // the sponsor started again
      if (!["busy", "soldOut"].includes(e.refusal)) throw e; await pause(e.wait || 5);
    }
  }
}
