// Public files on a keeper's own Lattice node, through its operator API. The node gets them from other nodes, keeps, announces and
// serves them, to nodes and to pages, and shares a full line by weight. Nothing of a file is kept or sent here.
import { LIMITS, readFile, readList, readRoot } from "./release.mjs";

const TOGETHER = 4; // blocks asked for at a time
export const NAME = /^[a-z2-7]{20,100}$/;
export class Pinned {
  /** url: the node's operator API; authorization: the header it takes. sdk: the Lattice SDK. */
  constructor({ url, authorization, sdk, longest = 60_000 }) { Object.assign(this, { url, authorization, sdk, longest }); }
  async #ask(method, path, body) {
    const r = await fetch(this.url + path, { method, signal: AbortSignal.timeout(this.longest), headers: { authorization: typeof this.authorization === "function" ? this.authorization() : this.authorization, ...(body && { "content-type": "application/json" }) }, ...(body && { body: JSON.stringify(body) }) });
    if (!r.ok) throw Object.assign(new Error(`the node answered ${r.status}`), { status: r.status }); return r.json();
  }
  async pins() { return (await this.#ask("GET", "/pins")).pins; }
  /** Holds a block; without `bytes` it is one the node has. */
  pin(cid, bytes) { return this.#ask("POST", "/pins", { cid, ...(bytes && { entries: { [cid]: Buffer.from(bytes).toString("base64") } }) }); }
  unpin(cid) { return this.#ask("DELETE", `/pins/${cid}`); }
  /** A block from whichever nodes have it, checked. */
  async block(cid) {
    const bytes = new Uint8Array(Buffer.from((await this.#ask("GET", `/fetch/${cid}`)).entries?.[cid] ?? "", "base64")); this.sdk.assertCID(cid, bytes);
    if (bytes.length > LIMITS.maximumBytes) throw Object.assign(new RangeError("A block is too large."), { kind: "bad" }); return bytes;
  }
  /**
   * Takes in a whole release of `most` bytes at most: { cids, bytes, had }, had being those of its blocks the node held already. Its root comes last, so it is announced once all of it is here.
   * What is no release, or a larger one, throws with kind "bad", and leaves nothing.
   */
  async take(root, most, get = (cid) => this.block(cid)) {
    const there = new Set(await this.pins()), seen = new Set(), fresh = []; let size = 0;
    const take = async (cid) => {
      const b = await get(cid); if (seen.has(cid)) return b; seen.add(cid); if ((size += b.length) > most) throw new RangeError("This release is larger than was agreed.");
      if (cid !== root && !there.has(cid)) { fresh.push(cid); await this.pin(cid, b); } return b;
    };
    const whole = async (f) => { try { return await f(); } catch (e) { throw e.status || e.name === "TimeoutError" || e instanceof TypeError ? e : Object.assign(e, { kind: "bad" }); } };
    try {
      await whole(async () => {
        const files = readList(this.sdk, await readFile(this.sdk, take, root, most, 1));
        for (const file of new Set(files.values())) { const chunks = readRoot(this.sdk, await take(file)).chunks ?? []; for (let i = 0; i < chunks.length; i += TOGETHER) await Promise.all([...new Set(chunks.slice(i, i + TOGETHER))].filter((c) => !seen.has(c)).map(take)); }
      });
      if (!there.has(root)) { fresh.push(root); await this.pin(root, await get(root)); }
    } catch (e) { for (const c of fresh) await this.unpin(c).catch(() => {}); throw e; }
    return { cids: [...seen], bytes: size, had: [...seen].filter((c) => there.has(c)) };
  }
  /** The shares of the line that are set: { name: { weight, volumes } }, volumes being how many. */
  async shares() { return Object.fromEntries((await this.#ask("GET", "/serving-shares")).shares.map(({ name, ...x }) => [name, x])); }
  share(name, weight, volumes) { return this.#ask("PUT", `/serving-shares/${name}`, { weight, volumes }); }
  unshare(name) { return this.#ask("DELETE", `/serving-shares/${name}`); }
}
