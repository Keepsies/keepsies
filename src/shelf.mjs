// What a keeper holds for one owner, as a tree: the root both sign, and the
// answer to "show me block b of file f". Files are numbered in the order they
// came and never change, so an older root is that of the first so many of them.
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, readdirSync, rmSync, statSync, truncateSync, writeSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { CHOICES, start } from "./choices.mjs";
import { Tree, blocksOf, fileLeaf, fileTree, proofText, readProof } from "./merkle.mjs";

/**
 * What a keeper promises, in numbers of its own choice; these are what it starts with, and what one that does not say is held to. Blocks in which it can be asked
 * under a root, blocks it then has to answer, and coin it is paid for an answer.
 */
export const { hold: HOLD, answer: ANSWER, proof: PROOF } = start("keeper");
/** A price: coin for a TB for a block, whole or not. */
export const mayCost = (rate) => typeof rate === "number" && rate >= 0 && rate <= 1e12;
/** Any number of blocks, short of what a computer cannot count. */
export const mayTake = (blocks) => Number.isSafeInteger(blocks) && blocks >= 1 && blocks <= 1e12;
export const SEAL = 32; // bytes before what a file's tree is of; HEAD more say which part of the file it is
export const HEAD = 8;
const LARGEST = CHOICES.keeper.largest[3] * 1e6; // bytes of a file: one bigger cannot be read at once, nor signed for
const FILE = /^(config|(data|index|keys|snapshots)\/[0-9a-f]{64})$/, name = (path) => path.replace(/^data\/(..)/, "data/$1/$1");
const leafOf = (f) => fileLeaf(Buffer.from(f[1], "hex"), f[2]);
/** The root of the first `n` files of a list. */
export const rootOf = (files, n = files.length) => new Tree(files.slice(0, n).map(leafOf)).root.toString("hex");
/** The bytes of the first `n` files, as both sides count them: what a contract over them is for. */
export const bytesOf = (files, n = files.length) => files.slice(0, n).reduce((sum, f) => sum + SEAL + f[2] * 1024, 0);
export const rootValue = (root, files, until, time, pay) => `${root} ${files} ${until} ${time} ${pay}`;
export const readRoot = (value) => { const [root, ...n] = value.split(" "), [files, until, time, pay] = n.map(Number); return { root, files, until, time, pay }; };
/** Whether `text` is block b (of as many as there are) of file f under a root. */
export const answers = (root, files, f, b, text) => { try { return readProof(text, Buffer.from(root, "hex"), files, f, b); } catch { return false; } };

export class Shelf {
  /** folder: where rest-server keeps the owner's files; index: a file to remember their trees in. */
  constructor(folder, index) {
    Object.assign(this, { folder, index, files: [], tops: new Map(), work: Promise.resolve(), coming: new Set(), length: 0 }); // coming: paths still being written
    // The order of this list is what was signed for. A line cut off as it was written goes, so that the next is not glued to it.
    if (existsSync(index)) { for (const line of readFileSync(index, "utf8").split("\n").slice(0, -1)) try { this.files.push(JSON.parse(line)); this.length += Buffer.byteLength(line) + 1; } catch { break; } truncateSync(index, this.length); }
    this.known = new Set(this.files.map((f) => f[0]));
  }
  /** On the disk before it is told to anyone, or not at all. */
  #write(files) {
    const text = Buffer.from(files.map((f) => `${JSON.stringify(f)}\n`).join("")), fd = openSync(this.index, "a");
    try { for (let n = 0; n < text.length;) n += writeSync(fd, text, n); fsyncSync(fd); this.length += text.length; } catch (e) { truncateSync(this.index, this.length); throw e; } finally { closeSync(fd); }
    for (const f of files) { this.files.push(f); this.known.add(f[0]); }
  }
  /** Takes in what came since: [path, root, blocks, seal, head] each. */
  list() {
    return (this.work = this.work.catch(() => {}).then(async () => {
      const there = existsSync(this.folder) ? readdirSync(this.folder, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(this.folder.length + 1).replace(/^data\/..\//, "data/")) : [];
      const found = []; try { for (const path of there.filter((p) => FILE.test(p) && !this.known.has(p) && !this.coming.has(p)).sort()) {
        if (statSync(join(this.folder, name(path))).size > LARGEST) continue;
        const b = await readFile(join(this.folder, name(path))); if (b.length < SEAL + HEAD) continue; const t = fileTree(b.subarray(SEAL)), f = [path, t.root.toString("hex"), t.size, b.toString("hex", 0, SEAL), b.toString("hex", SEAL, SEAL + HEAD)];
        if (!this.coming.has(path)) found.push(f);
      } } finally { if (found.length) this.#write(found); }
      return this.files;
    }));
  }
  /** Lets go of all but the first `n` files. */
  trim(n) {
    return (this.work = this.work.catch(() => {}).then(() => {
      if (n >= this.files.length) return; const gone = this.files.slice(n), text = this.files.slice(0, n).map((f) => `${JSON.stringify(f)}\n`).join(""); this.length = Buffer.byteLength(text); truncateSync(this.index, this.length);
      this.files = this.files.slice(0, n); this.tops.clear(); for (const [path] of gone) { this.known.delete(path); rmSync(join(this.folder, name(path)), { force: true }); }
    }));
  }
  /** The answer for block b of file f under the root of the first `n` files. Throws when it cannot be given. */
  async prove(n, f, b) {
    if (!(f < n && n <= this.files.length)) throw new Error("There is no such file.");
    if (!this.tops.has(n)) { this.tops.set(n, new Tree(this.files.slice(0, n).map(leafOf))); if (this.tops.size > 3) this.tops.delete(this.tops.keys().next().value); }
    const [path, root, blocks] = this.files[f], body = (await readFile(join(this.folder, name(path)))).subarray(SEAL), t = fileTree(body), i = b % blocks;
    if (t.root.toString("hex") !== root) throw new Error(`${path} is not what it was.`);
    return proofText({ blocks, root: t.root, filePath: this.tops.get(n).path(f), block: blocksOf(body)[i], blockPath: t.path(i) });
  }
}
