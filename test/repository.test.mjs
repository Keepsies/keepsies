// What a backup on the network begins with: restic itself reads it, and the key alone decides it.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { run } from "../src/process.mjs";
import { beginning, poly1305 } from "../src/repository.mjs";

const KEY = "legal winner thank year wave sausage worth useful legal winner thank yellow", sum = (b) => createHash("sha256").update(b).digest("hex");
test("the check at the end of each file is Poly1305, by its standard's own example", () => {
  const hex = (x) => Buffer.from(x, "hex"); assert.equal(poly1305(hex("85d6be7857556d337f4452fe42d506a8"), hex("0103808afb0db2fd4abff6af4149f51b"), Buffer.from("Cryptographic Forum Research Group")).toString("hex"), "a8061dc1305136c6c22b8baf0c0127a9");
});
test("restic opens what a key begins with, keeps files in it and finds nothing wrong; another key does not open it", async () => {
  const at = mkdtempSync(join(tmpdir(), "begin-")), repo = join(at, "r"), { config, keys } = beginning(KEY);
  try {
    for (const d of ["data", "index", "keys", "snapshots", "locks"]) mkdirSync(join(repo, d), { recursive: true }); writeFileSync(join(repo, "config"), config); for (const [n, b] of Object.entries(keys)) writeFileSync(join(repo, "keys", n), b);
    const restic = (key, ...args) => run("restic", ["-r", repo, "--no-cache", ...args], { env: { RESTIC_PASSWORD: key } }); writeFileSync(join(at, "a.txt"), "remember");
    for (const args of [["backup", join(at, "a.txt")], ["check", "--read-data"]]) { const r = await restic(KEY, ...args); assert.equal(r.code, 0, r.err); }
    assert.equal((await restic(KEY, "dump", "latest", join(at, "a.txt"))).out, "remember"); assert.notEqual((await restic(`${KEY}x`, "snapshots")).code, 0);
  } finally { rmSync(at, { recursive: true, force: true }); }
});
test("it never changes for a key and a machine: a backup begun with an earlier release is the same one", () => {
  const what = (n) => { const b = beginning(KEY, n); return [sum(b.config), Object.keys(b.keys)[0]]; };
  assert.deepEqual(what(0), ["b14c6d203357dce896ec305a7d8e82730bbdd77d2e732be5c20f17041a37760a", "fec1ef22cad96941f9fb80864e1a38f77401ff6ffbfcb964cd1c60ca0c848efc"]); assert.deepEqual(what(1), ["e3d72805852a228ffe6398f78b5c749694d9cc4574b8fae42912dda040e6338d", "27f0a8dd4f2e4e25df33df02612b02a013fbdfbe1e1db774c0b4f08be1e161f7"]);
});
