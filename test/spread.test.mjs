import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import http from "node:http";
import { proxy } from "../src/proxy.mjs";
import { freePort, run } from "../src/process.mjs";
import { Shelf } from "../src/shelf.mjs";
import { Spread } from "../src/spread.mjs";

const seal = randomBytes(32), root = mkdtempSync(join(tmpdir(), "spread-")), ends = [];
after(async () => { await Promise.all(ends.map((f) => f())); rmSync(root, { recursive: true, force: true }); });

/** An append-only keeper, as a keeper's box runs it. */
async function keeper(at, id, room) {
  const path = join(at, id); let port, child, ended; mkdirSync(path, { recursive: true });
  const begin = async () => { port = await freePort(); child = spawn("rest-server", ["--listen", `127.0.0.1:${port}`, "--path", path, "--no-auth", "--append-only", "--no-verify-upload", ...(room ? ["--max-size", String(room)] : [])], { stdio: "ignore" }); ended = once(child, "exit"); }; await begin();
  const stop = async () => { child.kill(); await ended; }; ends.push(stop);
  for (;;) { try { await fetch(`http://127.0.0.1:${port}/config`); break; } catch { if (child.exitCode !== null) await begin(); else await new Promise((r) => setTimeout(r, 50)); } } // another program may take the port before this one does
  const shelf = new Shelf(path, `${path}.shelf`), front = http.createServer(async (req, res) => {
    if (req.url === "/shelf") return res.end(JSON.stringify(await shelf.list()));
    if (req.url !== "/prove") return proxy(req, res, port, req.url);
    let text = ""; for await (const c of req) text += c; const q = JSON.parse(text); res.end(JSON.stringify(await Promise.all(q.asked.map(([f, b]) => shelf.prove(q.files, f, b).catch(() => null)))));
  }).listen(0, "127.0.0.1"); await once(front, "listening"); ends.push(() => { front.closeAllConnections(); front.close(); });
  return { id, url: `http://127.0.0.1:${front.address().port}/`, path, stop, shelf };
}
const piecesOf = (k) => { const d = join(k.path, "data"); return existsSync(d) ? readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)) : []; };
/** Photos backed up over five keepers. */
async function backedUp(t, mb = 60, { count = 5, room } = {}) {
  const at = mkdtempSync(join(root, "t-")), keepers = await Promise.all(Array.from({ length: count }, (_, i) => keeper(at, `k${i}`, room))), photos = join(at, "photos"), said = [];
  mkdirSync(photos); for (let i = 0; i < mb / 5; i++) writeFileSync(join(photos, `${i}.jpg`), randomBytes(5e6));
  const now = [...keepers], open = async (list) => {
    const spread = new Spread({ keepers: () => list, seal, log: (l) => said.push(l) }), server = spread.listener().listen(0, "127.0.0.1"); await once(server, "listening"); ends.push(() => { server.closeAllConnections(); server.close(); });
    const restic = async (...args) => { const r = await run("restic", args, { env: { RESTIC_REPOSITORY: `rest:http://127.0.0.1:${server.address().port}/`, RESTIC_PASSWORD: "k", RESTIC_CACHE_DIR: join(at, `cache${Math.random()}`) } }); assert.equal(r.code, 0, r.err); return r.out; };
    return { spread, restic };
  };
  const first = await open(now); await first.restic("init"); await first.restic("backup", "--quiet", photos);
  const same = async (restic) => { const to = mkdtempSync(join(at, "back-")); await restic("restore", "latest", "--target", to); execFileSync("diff", ["-r", photos, join(to, photos)]); };
  return { keepers, now, open, same, said, ...first };
}

describe("spread", { concurrency: true }, () => {
test("each file is with every keeper of five, a part to each, and a new box needs only the list of keepers and the key", async (t) => {
  const { keepers, open, same } = await backedUp(t), count = new Map(); let bytes = 0;
  for (const k of keepers) for (const p of piecesOf(k)) { const n = p.split("/").at(-1); count.set(n, (count.get(n) ?? 0) + 1); bytes += statSync(p).size; }
  assert.deepEqual([...new Set(count.values())], [5]); assert.ok(bytes > 2.49 * 60e6 && bytes < 2.52 * 60e6);
  await same((await open([...keepers].reverse())).restic);
});
test("a beginning that was cut off is finished with another keeper there, and another backup's is not taken for it", async (t) => {
  const { beginning } = await import("../src/repository.mjs"), key = (n) => beginning("legal winner thank year wave sausage worth useful legal winner thank yellow", n);
  // Which part goes to whom depends on the keepers' names, so many are tried.
  for (let n = 0; n < 12; n++) {
    const shelf = new Map(), ask = http.createServer(async (q, r) => { const [, id, ...rest] = q.url.split("/"), path = `${id}/${rest.join("/")}`, b = []; for await (const c of q) b.push(c); if (rest[0].startsWith("?")) return r.end(); if (q.method === "POST") { if (shelf.has(path)) return r.writeHead(403).end(); shelf.set(path, Buffer.concat(b)); return r.end(); } const x = shelf.get(path); r.writeHead(x ? 200 : 404).end(x); }).listen(0, "127.0.0.1"); await once(ask, "listening");
    const names = Array.from({ length: 6 }, (_, i) => ({ id: `${n}-${i}`, url: `http://127.0.0.1:${ask.address().port}/${n}-${i}/` })), on = (list) => new Spread({ keepers: () => list, seal }), { keys, config } = key(n);
    try {
      const five = on(names.slice(0, 5)); for (const [name, b] of Object.entries(keys)) await five.put("keys", name, b);
      const six = on(names); await six.begin({ keys, config }); assert.deepEqual(await on(names).get("config"), config);
      await assert.rejects(on(names).begin(key(n + 100)), /Too few/); assert.deepEqual(await on(names).get("config"), config);
    } finally { ask.closeAllConnections(); ask.close(); }
  }
});
test("three keepers of five gone for good: everything still comes back", async (t) => {
  const { keepers, now, open, same } = await backedUp(t, 20);
  for (const k of keepers.slice(0, 3)) { await k.stop(); rmSync(k.path, { recursive: true }); }
  now.splice(0, 3); await same((await open(now)).restic);
});
test("more than any keeper has room for: spread over 30 small ones, 15 may go, and repair fills the gaps", async (t) => {
  const { keepers, now, open, same, spread } = await backedUp(t, 60, { count: 30, room: 8e6 });
  assert.ok(keepers.every((k) => piecesOf(k).reduce((n, p) => n + statSync(p).size, 0) <= 8e6));
  for (const k of keepers.slice(0, 5)) await k.stop(); now.splice(0, 5);
  const r = await spread.repair(); assert.ok(r.made > 0); assert.equal(r.short, 0); assert.equal((await spread.repair()).made, 0);
  for (const k of now.slice(0, 10)) await k.stop(); await same((await open(now.slice(10))).restic);
});
test("a keeper that alters or drops what it holds is found out, and what it gives back is never used", async (t) => {
  const { keepers, now, open, same, spread } = await backedUp(t);
  const bad = keepers.find((k) => piecesOf(k).length > 1), held = async () => { const { root, files } = await spread.shelf(bad); return { root, files: files.length }; }, was = await held();
  assert.equal(await spread.check(bad, was), null);
  for (const p of piecesOf(bad)) { execFileSync("chmod", ["u+w", p]); const b = readFileSync(p); b[b.length >> 1] ^= 1; writeFileSync(p, b); }
  assert.ok(await spread.check(bad, was)); assert.ok(await spread.check(bad, { ...was, root: "0".repeat(64) }));
  await same((await open(now)).restic);
  // A list made anew over what was altered is not under the owner's seal.
  bad.shelf.files = []; bad.shelf.known.clear(); await assert.rejects(spread.shelf(bad), /was not given/);
  now.splice(now.indexOf(bad), 1); assert.equal((await spread.repair()).short, 0); await same((await open(now)).restic);
});
test("a backup goes on while a keeper is away, and stops when too few are left", async (t) => {
  const { keepers, restic, same } = await backedUp(t, 10);
  await keepers[0].stop(); const more = join(root, "more"); mkdirSync(more, { recursive: true }); writeFileSync(join(more, "x"), randomBytes(1e6));
  await restic("backup", "--quiet", more);
  for (const k of keepers.slice(1, 4)) await k.stop();
  await assert.rejects(new Spread({ seal, keepers: () => keepers }).put("data", "x", Buffer.from("x")), /does not match/);
  await assert.rejects(new Spread({ seal, keepers: () => keepers }).list("data"), /Too many keepers are away/);
});
});
