// A Merkle tree (RFC 6962): one hash stands for much data, and a block with the
// hashes beside its way up shows that it is part of it. A keeper's tree has two
// floors: each file's blocks under the file's root, and the files' roots, in the
// order of their paths, under one root for all it keeps for someone.
import { createHash } from "node:crypto";

export const BLOCK = 1024;
const sha256 = (...x) => { const h = createHash("sha256"); for (const b of x) h.update(b); return h.digest(); }, LEAF = Buffer.from([0]), NODE = Buffer.from([1]);
const floors = (leaves) => { const all = [leaves.map((x) => sha256(LEAF, x))]; for (let a; (a = all.at(-1)).length > 1;) all.push(Array.from({ length: Math.ceil(a.length / 2) }, (_, i) => (2 * i + 1 < a.length ? sha256(NODE, a[2 * i], a[2 * i + 1]) : a[2 * i]))); return all; };
export class Tree {
  constructor(leaves) { if (!leaves.length) throw new Error("A tree of nothing."); this.floors = floors(leaves); this.size = leaves.length; }
  get root() { return this.floors.at(-1)[0]; }
  /** The hashes beside leaf i's way up. */
  path(i) { const out = []; for (const f of this.floors.slice(0, -1)) { if ((i ^ 1) < f.length) out.push(f[i ^ 1]); i >>= 1; } return out; }
}
/** Whether `leaf` is number i of the `size` under `root`. */
export function under(root, leaf, i, size, path) {
  if (!(i < size)) return false;
  let h = sha256(LEAF, leaf), last = size - 1;
  for (const p of path) {
    if (!last) return false;
    if (i & 1 || i === last) { h = sha256(NODE, p, h); while (!(i & 1) && i) { i >>>= 1; last >>>= 1; } } else h = sha256(NODE, h, p);
    i >>>= 1; last >>>= 1;
  }
  return !last && h.equals(root);
}
export const blocksOf = (body) => Array.from({ length: Math.max(1, Math.ceil(body.length / BLOCK)) }, (_, i) => body.subarray(i * BLOCK, (i + 1) * BLOCK));
export const fileTree = (body) => new Tree(blocksOf(body));
/** What stands for a file in the tree of files: its root and how many blocks it has. */
export const fileLeaf = (root, blocks) => { const b = Buffer.alloc(36); root.copy(b); b.writeUInt32BE(blocks, 32); return b; };
const hex = (path) => (path.length ? Buffer.concat(path).toString("hex") : "-");
/** An answer as the chain's rule reads it. */
export const proofText = ({ blocks, root, filePath, block, blockPath }) => `${blocks} ${root.toString("hex")} ${hex(filePath)} ${block.toString("hex") || "-"} ${hex(blockPath)}`;
/** The same reading in here, for the checks between an owner and its keeper. */
export function readProof(text, root, files, f, b) {
  const [blocks, file, filePath, block, blockPath, more] = text.split(" "), un = (x) => (x === "-" ? [] : x.match(/.{64}/gs).map((h) => Buffer.from(h, "hex"))), n = Number(blocks), r = Buffer.from(file, "hex");
  return more === undefined && Number.isSafeInteger(n) && n > 0 && r.length === 32 && under(root, fileLeaf(r, n), f, files, un(filePath)) && under(r, block === "-" ? Buffer.alloc(0) : Buffer.from(block, "hex"), b % n, n, un(blockPath));
}
