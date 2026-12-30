// A keeper's public files: whole releases, held as they are and given to anyone who asks
// by hash. They are not encrypted. Its node pins each release's root, and so tells of
// it in Lattice's Kademlia; a node's pins go when it is wiped, so `announce` makes them again.
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdir, open as openFile, readFile as read, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { LIMITS, readFile, readList, readRoot } from "./release.mjs";

const PART = 1 << 16; // bytes sent in one turn
export const NAME = /^[a-z2-7]{20,100}$/;
const KIND = "application/vnd.lattice.volume";
export class Delivery {
  /** pin(cid, bytes) and unpin(cid): on this keeper's own node. pays(root): whether a release may be announced; turn(root, bytes, gone): waits until so many bytes of it may go out, or false. */
  constructor({ dir, sdk, pin, unpin, pays = () => true, turn = async () => true, log = () => {} }) { Object.assign(this, { dir, sdk, pin, unpin, pays, turn, log, held: new Map(), busy: new Set() }); }
  #path(cid) { if (!NAME.test(cid)) throw new Error("Bad request."); return join(this.dir, cid); }
  #archive(cid, bytes) { return this.sdk.encodeVolumeArchive({ rootCID: cid, entries: [{ cid, bytes }] }); }
  async #block(cid) { return this.sdk.verifyVolume(this.sdk.decodeVolumeArchive(cid, new Uint8Array(await read(this.#path(cid))), LIMITS), cid, LIMITS).rootBytes(); }
  /** What a release is made of, `get` giving each block: every one is asked for once. */
  async #walk(root, get, most) {
    const cids = new Set(); let bytes = 0;
    const take = async (cid) => { const b = await get(cid); if (!cids.has(cid)) { cids.add(cid); if ((bytes += b.length) > most) throw new RangeError("This release is larger than was agreed."); } return b; };
    const files = readList(this.sdk, await readFile(this.sdk, take, root, most, 1));
    for (const file of new Set(files.values())) for (const c of readRoot(this.sdk, await take(file)).chunks ?? []) await take(c);
    return { cids, bytes };
  }
  /** What is on disk and whole is held again. */
  async start() {
    await mkdir(this.dir, { recursive: true });
    for (const name of await readdir(this.dir)) if (name.endsWith(".release")) { const root = name.slice(0, -8); try { await this.#keep(root, await this.#walk(root, (c) => this.#block(c), Infinity)); } catch (e) { this.log(`${root}: ${e.message}`); } }
  }
  async #keep(root, made) { this.held.set(root, made); await this.tell(root); }
  async tell(root) { try { if (this.pays(root)) await this.pin(root, await this.#block(root)); else await this.unpin(root); } catch (e) { this.log(`announcing ${root}: ${e.message}`); } }
  /** To be called now and then: a node that was off or wiped is told again. */
  async announce() { for (const root of this.held.keys()) await this.tell(root); }
  /** Takes in a whole release, `get(cid)` giving each block from wherever it is: nothing is served or announced before all of it is here and right. */
  async hold(root, get, most) {
    if (this.held.has(root) || this.busy.has(root)) return; this.busy.add(root); const fresh = [];
    try {
      const made = await this.#walk(root, async (cid) => {
        try { return await this.#block(cid); } catch {}
        const bytes = await get(cid); this.sdk.assertCID(cid, bytes); if (bytes.length > LIMITS.maximumBytes) throw new RangeError("A block is too large.");
        const to = this.#path(cid), part = `${to}.${randomBytes(4).toString("hex")}.part`; await writeFile(part, this.#archive(cid, bytes)); await rename(part, to); fresh.push(cid); return bytes;
      }, most);
      await writeFile(join(this.dir, `${root}.release`), ""); await this.#keep(root, made);
    } catch (e) { if (!this.held.has(root)) { await rm(join(this.dir, `${root}.release`), { force: true }); await this.#clear(fresh); } throw e; } finally { this.busy.delete(root); }
  }
  /** Stops holding a release, at once; blocks that another one shares stay. */
  async drop(root) { const made = this.held.get(root); if (!made) return; this.held.delete(root); await rm(join(this.dir, `${root}.release`), { force: true }); await this.unpin(root); await this.#clear(made.cids); }
  async #clear(cids) { for (const c of cids) if (!this.#has(c)) await rm(this.#path(c), { force: true }); }
  #has(cid) { for (const { cids } of this.held.values()) if (cids.has(cid)) return true; return false; }
  /** GET /releases/<root>/<cid>, from any page: a block may be in several releases, and this one's app pays for it. True when the request was for here. */
  async serve(req, res) {
    const [, root, cid] = /^\/releases\/([^/?]+)\/([^/?]+)$/.exec(req.url) ?? []; if (!cid) return false;
    const open = { "access-control-allow-origin": "*" }, say = (status) => { res.writeHead(status, open).end(); };
    if (req.method !== "GET" && req.method !== "HEAD") say(405); else if (!this.held.get(root)?.cids.has(cid)) say(404);
    else if (!this.pays(root)) say(402);
    else {
      let file; try { file = await openFile(this.#path(cid)); const { size } = await file.stat(), gone = () => res.destroyed, next = (at) => this.turn(root, Math.min(PART, size - at), gone), head = req.method === "HEAD";
        if (!head && !(await next(0))) { if (!gone()) say(503); return true; }
        res.writeHead(200, { ...open, "content-type": KIND, "content-length": size, "cache-control": "public, max-age=31536000, immutable" }); if (head) { res.end(); return true; }
        // No more is read than the reader takes: a slow one holds neither the line nor the memory.
        const closed = once(res, "close").catch(() => {});
        for (let at = 0; ;) { const { bytesRead, buffer } = await file.read(Buffer.allocUnsafe(Math.min(PART, size - at)), 0); if (!bytesRead) throw new Error("cut short"); at += bytesRead; if (at >= size) { res.end(buffer.subarray(0, bytesRead)); break; } if (!res.write(buffer.subarray(0, bytesRead))) await Promise.race([new Promise((f) => res.once("drain", f)), closed]); if (gone() || !(await next(at))) { res.destroy(); break; } }
      } catch { if (res.headersSent) res.destroy(); else say(404); } finally { await file?.close(); }
    }
    return true;
  }
}
