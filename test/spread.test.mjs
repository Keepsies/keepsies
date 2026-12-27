import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { freePort, run } from "../src/process.mjs";
import { Spread } from "../src/spread.mjs";

const root = mkdtempSync(join(tmpdir(), "spread-")), ends = [];
after(async () => { await Promise.all(ends.map((f) => f())); rmSync(root, { recursive: true, force: true }); });

/** An append-only keeper, as a keeper's box runs it. */
async function keeper(at, id) {
  const path = join(at, id), port = await freePort(); mkdirSync(path, { recursive: true });
  const child = spawn("rest-server", ["--listen", `127.0.0.1:${port}`, "--path", path, "--no-auth", "--append-only"], { stdio: "ignore" }), ended = once(child, "exit");
  const stop = async () => { child.kill(); await ended; }; ends.push(stop);
  for (;;) { try { await fetch(`http://127.0.0.1:${port}/config`); break; } catch { await new Promise((r) => setTimeout(r, 50)); } }
  return { id, url: `http://127.0.0.1:${port}/`, path, stop };
}
const piecesOf = (k) => { const d = join(k.path, "data"); return existsSync(d) ? readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)) : []; };
/** Photos backed up over five keepers. */
async function backedUp(t, mb = 60) {
  const at = mkdtempSync(join(root, "t-")), keepers = await Promise.all(["a", "b", "c", "d", "e"].map((id) => keeper(at, id))), photos = join(at, "photos"), said = [];
  mkdirSync(photos); for (let i = 0; i < mb / 5; i++) writeFileSync(join(photos, `${i}.jpg`), randomBytes(5e6));
  const now = [...keepers], open = async (list) => {
    const spread = new Spread({ keepers: () => list, log: (l) => said.push(l) }), server = spread.listener().listen(0, "127.0.0.1"); await once(server, "listening"); ends.push(() => { server.closeAllConnections(); server.close(); });
    const restic = async (...args) => { const r = await run("restic", args, { env: { RESTIC_REPOSITORY: `rest:http://127.0.0.1:${server.address().port}/`, RESTIC_PASSWORD: "k", RESTIC_CACHE_DIR: join(at, `cache${Math.random()}`) } }); assert.equal(r.code, 0, r.err); return r.out; };
    return { spread, restic };
  };
  const first = await open(now); await first.restic("init"); await first.restic("backup", "--quiet", photos);
  const same = async (restic) => { const to = mkdtempSync(join(at, "back-")); await restic("restore", "latest", "--target", to); execFileSync("diff", ["-r", photos, join(to, photos)]); };
  return { keepers, now, open, same, said, ...first };
}

describe("spread", { concurrency: true }, () => {
test("each piece is with three keepers of five, and a new box finds them with only the list of keepers", async (t) => {
  const { keepers, open, same } = await backedUp(t), count = new Map();
  for (const k of keepers) for (const p of piecesOf(k)) { const n = p.split("/").at(-1); count.set(n, (count.get(n) ?? 0) + 1); }
  assert.ok(count.size >= 3); assert.deepEqual([...new Set(count.values())], [3]);
  await same((await open([...keepers].reverse())).restic);
});
test("two keepers gone for good: everything still comes back, and repair makes three copies again", async (t) => {
  const { keepers, now, open, same, spread } = await backedUp(t);
  for (const k of keepers.slice(0, 2)) { await k.stop(); rmSync(k.path, { recursive: true }); }
  await same((await open(now)).restic);
  now.splice(0, 2);
  assert.equal((await spread.repair()).short, 0); assert.equal((await spread.repair()).copied, 0);
  const all = keepers.slice(2).map((k) => piecesOf(k).length); assert.ok(all[0] > 0 && all.every((n) => n === all[0]));
  // The two that were left out of the first round can now go as well.
  await keepers[2].stop(); await keepers[3].stop(); await same((await open([keepers[4]])).restic);
});
test("a keeper that alters or drops what it holds is found out, and what it gives back is never used", async (t) => {
  const { keepers, now, open, same, spread } = await backedUp(t);
  const bad = keepers.find((k) => piecesOf(k).length > 1), had = piecesOf(bad).length;
  assert.equal((await spread.audit(bad, { had })).ok, true);
  for (const p of piecesOf(bad)) { execFileSync("chmod", ["u+w", p]); const b = readFileSync(p); b[b.length >> 1] ^= 1; writeFileSync(p, b); }
  assert.ok((await spread.audit(bad, { had })).bad > 0);
  await same((await open(now)).restic);
  rmSync(piecesOf(bad)[0], { force: true });
  assert.equal((await spread.audit(bad, { had, sample: 0 })).lost, 1);
  now.splice(now.indexOf(bad), 1); assert.equal((await spread.repair()).short, 0);
});
test("a backup goes on while a keeper is away, and stops when too few are left", async (t) => {
  const { keepers, restic, same } = await backedUp(t, 10);
  await keepers[0].stop(); const more = join(root, "more"); mkdirSync(more, { recursive: true }); writeFileSync(join(more, "x"), randomBytes(1e6));
  await restic("backup", "--quiet", more);
  for (const k of keepers.slice(1, 4)) await k.stop();
  await assert.rejects(new Spread({ keepers: () => keepers }).put("data", "x", Buffer.from("x")), /does not match/);
  await assert.rejects(new Spread({ keepers: () => keepers }).list("data"), /Too many keepers are away/);
});
});
