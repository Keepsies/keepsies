// The storage chain's policy (chain/storage.wasm, built from rules/), run as a node runs it, on trees and answers made here.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Tree, blocksOf, fileLeaf, fileTree, proofText, under } from "../src/merkle.mjs";

const module = new WebAssembly.Module(readFileSync(new URL("../chain/storage.wasm", import.meta.url)));
const cbor = (x) => { const head = (t, n) => { const b = Buffer.alloc(5); b[0] = (t << 5) | 26; b.writeUInt32BE(n, 1); return n < 24 ? Buffer.from([(t << 5) | n]) : b; }; return typeof x === "number" ? (x < 0 ? head(1, -1 - x) : head(0, x)) : typeof x === "string" ? Buffer.concat([head(3, Buffer.byteLength(x)), Buffer.from(x)]) : Array.isArray(x) ? Buffer.concat([head(4, x.length), ...x.map(cbor)]) : Buffer.concat([head(5, Object.keys(x).length), ...Object.entries(x).flatMap(([k, v]) => [cbor(k), cbor(v)])]); };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
function allows(height, signers, actions, pays = []) {
  const body = cbor({ signers, actions: actions.map(([key, oldValue, newValue]) => ({ key, ...(oldValue === null ? {} : { oldValue }), ...(newValue === null ? {} : { newValue }) })), accountActions: pays.map(([owner, delta]) => ({ owner, delta })) }), h = Buffer.alloc(16); h.writeBigUInt64BE(BigInt(height));
  const context = Buffer.concat([Buffer.from("LWPCTX"), Buffer.from([0, 2, 0, 1, 0]), h, u32(0), u32(1), u32(5), Buffer.from("Nexus"), Buffer.from([1]), u32(body.length), body]), { exports: x } = new WebAssembly.Instance(module), p = x.lattice_alloc(context.length);
  new Uint8Array(x.memory.buffer).set(context, p); return x.lattice_validate_transaction(p, context.length) === 1;
}
const who = (c) => `bafyreia${c.repeat(50)}a`, K = who("k"), O = who("o"), X = who("x"), at = (root, by, who = O) => `ask/${K}/${who}/${root}/${by}`, ROOT = `root/${K}/${O}`;
function shelf(sizes) {
  const bodies = sizes.map((n) => randomBytes(n)), trees = bodies.map(fileTree), top = new Tree(trees.map((t) => fileLeaf(t.root, t.size)));
  return { bodies, trees, top, root: top.root.toString("hex"), proof: (f, b) => { const t = trees[f], i = b % t.size; return proofText({ blocks: t.size, root: t.root, filePath: top.path(f), block: blocksOf(bodies[f])[i], blockPath: t.path(i) }); } };
}

test("a tree of any size shows each of its leaves, and nothing else", () => {
  for (let n = 1; n < 40; n++) { const leaves = Array.from({ length: n }, () => randomBytes(9)), t = new Tree(leaves); for (let i = 0; i < n; i++) { assert.ok(under(t.root, leaves[i], i, n, t.path(i))); assert.ok(!under(t.root, leaves[i], (i + 1) % n, n, t.path(i)) || n === 1); assert.ok(!under(t.root, randomBytes(9), i, n, t.path(i))); } }
});
test("the chain takes the right answer for every file and block, and no other", () => {
  const s = shelf([0, 1, 1024, 1025, 5000, 70_001, 1024 * 8]), n = s.bodies.length;
  for (let f = 0; f < n; f++) for (let b = 0; b < Math.min(s.trees[f].size, 9) + 2; b++) {
    const KEY = at(s.root, 100), old = `asked ${n} ${f} ${b}`, good = s.proof(f, b), kept = (x, h = 100, by = [K]) => allows(h, by, [[KEY, old, x]]);
    assert.ok(kept(`kept ${good}`), `${f} ${b}`); assert.ok(kept(`late 500 ${good}`, 500));
    assert.ok(!kept(`kept ${good}`, 101)); assert.ok(!kept(`late 499 ${good}`, 500)); assert.ok(!kept(`late 500 ${good}`)); assert.ok(!kept(`kept ${good}`, 100, [O]));
    for (const wrong of [s.proof((f + 1) % n, b), ...(s.trees[f].size > 1 ? [s.proof(f, b + 1)] : []), good.replace(/^\d+/, (x) => x * 2 + 1), good.toUpperCase(), good + " ", good + " -", good.slice(0, -64) + "0".repeat(64)]) if (wrong !== good) assert.ok(!kept(`kept ${wrong}`), `${f} ${b} ${wrong.slice(0, 90)}`);
  }
});
test("how large a block is, is up to the two who sign, and the chain's own limits", () => {
  for (const size of [1025, 4096, 100_000]) {
    const blocks = [0, 1, 2].map(() => randomBytes(size)), file = new Tree(blocks), top = new Tree([fileLeaf(file.root, 3)]), KEY = at(top.root.toString("hex"), 100), says = (block) => allows(50, [K], [[KEY, "asked 1 0 1", `kept ${proofText({ blocks: 3, root: file.root, filePath: [], block, blockPath: file.path(1) })}`]]);
    assert.ok(says(blocks[1])); assert.ok(!says(blocks[2])); assert.ok(!says(blocks[1].subarray(1))); assert.ok(!says(Buffer.concat([blocks[1], Buffer.alloc(1)])));
  }
});
test("who may write what", () => {
  const s = shelf([3000, 9000]), value = `${s.root} 2 1000 50 10`, held = [ROOT, value, value], KEY = at(s.root, 150), ask = (o = {}) => `asked ${o.files ?? 2} ${o.file ?? 1} 77`, pay = [[O, -11], [K, 10]];
  assert.ok(allows(1, [K], [[`storage/${K}`, null, "{}"]])); assert.ok(!allows(1, [O], [[`storage/${K}`, null, "{}"]])); assert.ok(allows(1, [K], [[`storage/${K}`, "{}", null]])); assert.ok(!allows(1, [K], [["other", null, "x"]]));
  // A root: both or nobody.
  assert.ok(allows(1, [O, K], [[ROOT, null, value]])); for (const one of [[O], [K], [O, X]]) assert.ok(!allows(1, one, [[ROOT, null, value]])); assert.ok(!allows(1, [O, K], [[ROOT, value, null]])); assert.ok(!allows(1, [O, K], [[ROOT, null, "nonsense"]]));
  // A demand: the owner's, about the root as it stands, paid for, with time to answer.
  assert.ok(allows(100, [O], [held, [KEY, null, ask()]], pay)); assert.ok(!allows(100, [X], [held, [KEY, null, ask()]], pay)); assert.ok(!allows(100, [O], [[KEY, null, ask()]], pay)); assert.ok(!allows(100, [O], [held, [KEY, null, ask()]], [[K, 9]])); assert.ok(!allows(100, [O], [held, [KEY, null, ask()]]));
  for (const o of [{ by: 149 }, { by: 1001 }, { file: 2 }, { files: 3 }  ]) assert.ok(!allows(100, [O], [held, [at(s.root, o.by ?? 150), null, ask(o)]], pay), JSON.stringify(o));
  const other = `root/${K}/${X}`; assert.ok(!allows(100, [O], [[other, value, value], [KEY, null, ask()]], pay)); assert.ok(!allows(100, [O, X], [held, [other, value, value], [KEY, null, ask()], [at(s.root, 150, X), null, ask()]], pay));
  // One not answered can be taken away by nobody, together or alone.
  for (const by of [[O], [K], [O, K]]) for (const now of [null, ask({ file: 0 }), `kept ${s.proof(1, 77)}`, "late 400 x"]) assert.ok(!allows(400, by, [held, [KEY, ask(), now]], pay));
  // Nor is anything written over, not even a kept one: it goes, and another is asked.
  const was = `kept ${s.proof(1, 77)}`; assert.ok(!allows(90, [O], [held, [KEY, was, ask()]], pay)); assert.ok(allows(90, [O], [[KEY, was, null]])); assert.ok(!allows(400, [O], [[KEY, `late 400 ${s.proof(1, 77)}`, null]])); assert.ok(allows(400, [O], [held, [at(s.root, 460), null, ask()]], pay));
});
