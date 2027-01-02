import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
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
  return { keepers, now, open, same, said, photos, ...first };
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
test("what was sent when there were three keepers is as safe as the rest once there are more, and how many may fail is counted", async (t) => {
  const at = mkdtempSync(join(root, "few-")), all = await Promise.all(Array.from({ length: 12 }, (_, i) => keeper(at, `k${i}`))), now = all.slice(0, 3), spread = new Spread({ keepers: () => now, seal }), early = randomBytes(1e6), late = randomBytes(1e6), key = randomBytes(100), name = (b) => createHash("sha256").update(b).digest("hex");
  await spread.create(); await spread.begin({ config: randomBytes(100), keys: { [name(key)]: key } }); await spread.put("data", name(early), early);
  assert.deepEqual(await spread.repair(), { made: 0, short: 0, silent: 0, without: [], whole: 3, broken: 0, bears: 2 }); const few = now.slice();

  now.push(...all.slice(3)); await Promise.all(now.slice(3).map((k) => new Spread({ keepers: () => [k], seal }).create())); await spread.put("data", name(late), late);
  const r = await spread.repair(); assert.equal(r.short, 0); assert.ok(r.made > 0); assert.ok(r.bears >= spread.bears(12), `${r.bears} of 12`); assert.equal((await spread.repair()).made, 0, "once");
  // Those three gone, and as many more as it says in all.
  const left = now.filter((k) => !few.includes(k)).slice(r.bears - 3), then = new Spread({ keepers: () => left, seal }); for (const b of [early, late]) assert.deepEqual(await then.get("data", name(b)), b); await then.get("config");
  // One whole copy beside a few parts of the other way is enough, whichever answers first.
  for (const one of few) for (const k of left) assert.deepEqual(await new Spread({ keepers: () => [one, k], seal }).get("data", name(early)), early);
  { const one = new Spread({ keepers: () => now, seal }); await one.repair(); const kept = now.splice(0); now.push(few[0]); assert.ok((await one.list("data")).some((x) => x.name === name(early)), "one whole copy is left"); now.splice(0, 1, ...kept); }
  // Some are replaced: the gaps are filled, which bears as much here as a new cut for those that came, and takes less.
  const six = all.slice(0, 6), other = randomBytes(1e6); await new Spread({ keepers: () => six, seal }).put("data", name(other), other); const after = all.slice(4); await new Spread({ keepers: () => after, seal }).repair();
  const holds = (await Promise.all(after.map((k) => spread.shelf(k)))).map((x) => x.parts.get(`data/${name(other)}`)); assert.deepEqual(holds.filter(Boolean).map((h) => h.m), Array(6).fill(2));
  const quiet = new Spread({ keepers: () => [...now, { id: "gone", url: "http://127.0.0.1:9/" }], seal }); { const all = (await spread.repair()).bears, r = await quiet.repair(); assert.equal(r.silent, 1); assert.ok(r.bears > 0 && r.bears <= all, `${r.bears} of ${all}: one that says nothing does not stop the count`); }
  { const few = new Spread({ keepers: () => [now[3], ...[1, 2, 3].map((i) => ({ id: `gone${i}`, url: `http://127.0.0.1:${8 + i}/` }))], seal }); assert.equal((await few.repair()).bears, 0, "what those that answer cannot make whole is not left out"); }
});
/** In front of a keeper: what it says instead of taking a file, and how much was fetched there. */
async function turned(t, k, status) {
  const it = { ...k, status, fetched: 0 }, front = http.createServer((req, res) => { if (it.status && req.method === "POST") { req.resume(); res.writeHead(it.status); return res.end(); } if (req.method === "GET" && /^\/data\/[0-9a-f]{64}/.test(req.url)) it.fetched++; proxy(req, res, new URL(k.url).port, req.url); }).listen(0, "127.0.0.1");
  await once(front, "listening"); t.after(() => { front.closeAllConnections(); front.close(); }); it.url = `http://127.0.0.1:${front.address().port}/`; return it;
}
test("no backup passes while an index it needs is with too few keepers, though this machine still has it", async (t) => {
  const own = mkdtempSync(join(root, "only-")), { keepers, now, open, photos } = await backedUp(t, 10), one = await open(now); one.spread.keepUnsent(own);
  const { name } = (await one.spread.list("index"))[0], body = Buffer.from(await (await open(now)).spread.get("index", name)), put = one.spread.put.bind(one.spread);
  for (const k of keepers) for (const e of readdirSync(k.path, { recursive: true, withFileTypes: true })) if (e.name === name) rmSync(join(e.parentPath, name), { force: true });
  const all = one.spread.keepers; one.spread.keepers = () => [keepers[0], ...keepers.slice(1).map((k) => ({ ...k, url: "http://127.0.0.1:9" }))]; await assert.rejects(put("index", name, body)); one.spread.keepers = all; one.spread.silent.clear();
  // They have room for what is new and none for this one.
  one.spread.put = async (type, n, b) => { if (n === name) throw new Error("full"); return put(type, n, b); };
  await assert.rejects(one.restic("backup", "--quiet", "--force", photos)); await assert.rejects(one.restic("check")); assert.equal(readdirSync(one.spread.unsent).length, 1);
  one.spread.put = put; await one.restic("backup", "--quiet", "--force", photos); await one.restic("check"); await (await open(now)).restic("check");
});
test("one that broke off is done with when the keepers can lose one and still have it, however it was cut for fewer or more of them", async () => {
  const at = mkdtempSync(join(root, "cut-")), seven = await Promise.all(Array.from({ length: 7 }, (_, i) => keeper(at, `k${i}`))), body = randomBytes(5000), name = createHash("sha256").update(body).digest("hex"); let now = seven;
  const spread = new Spread({ keepers: () => now, seal }), three = spread.order(`index/${name}`).slice(0, 3).map((k) => k.id); spread.keepUnsent(join(at, "unsent")); await spread.create();
  now = seven.map((k) => (three.includes(k.id) ? k : { ...k, url: "http://127.0.0.1:9" })); await assert.rejects(spread.put("index", name, body)); spread.silent.clear();
  now = [...seven.filter((k) => three.includes(k.id)), seven.find((k) => !three.includes(k.id))]; await spread.list("index"); await spread.repair(); assert.deepEqual(readdirSync(spread.unsent), []); assert.deepEqual(await new Spread({ keepers: () => now.slice(1), seal }).get("index", name), body);
});
test("an index or a snapshot that broke off while it was sent holds up no later backup, also after a restart", async (t) => {
    const own = mkdtempSync(join(root, "unsent-")), { keepers, now, open, same, photos } = await backedUp(t, 10), one = await open(now); one.spread.keepUnsent(own);
    for (const [type, open2] of [["index", false], ["snapshots", true]]) {
      // What restic had made, as it would be sent, reaches one keeper of five.
      const { name } = (await one.spread.list(type))[0], was = await one.spread.get(type, name), body = Buffer.from(was), half = await open(now), gone = keepers.slice(1).map((k) => ({ ...k, url: "http://127.0.0.1:9" }));
      for (const k of keepers) for (const e of readdirSync(k.path, { recursive: true, withFileTypes: true })) if (e.name === name) rmSync(join(e.parentPath, name), { force: true });
      half.spread.keepers = () => [keepers[0], ...gone]; half.spread.keepUnsent(own); await assert.rejects(half.spread.put(type, name, body)); await assert.rejects(half.spread.get(type, name), "what only this machine has is not taken for kept");
      const later = open2 ? await open(now) : one; if (open2) later.spread.keepUnsent(own); assert.ok((await later.spread.list(type)).some((x) => x.name === name));
      const other = await open(now); assert.deepEqual(await other.spread.get(type, name), body, "enough keepers have it now, for any machine with the key"); await later.restic("backup", "--quiet", "--force", photos); await same(later.restic);
      assert.deepEqual(readdirSync(later.spread.unsent), [], "nothing is kept that is sent");
    }
    // With a file where the folder should be, as good as a full disk, all goes on as it did.
    const last = await open(now), file = join(own, "file"); writeFileSync(file, ""); last.spread.keepUnsent(file); await last.restic("backup", "--quiet", "--force", photos); await same(last.restic);
  });
test("one that takes nothing keeps no other from taking, nothing is fetched for it alone, and a file that is not whole is not listed", async (t) => {
  const at = mkdtempSync(join(root, "one-")), all = await Promise.all((await Promise.all(Array.from({ length: 7 }, (_, i) => keeper(at, `k${i}`)))).map((k) => turned(t, k))), now = all.slice(0, 5), spread = new Spread({ keepers: () => now, seal }), name = (b) => createHash("sha256").update(b).digest("hex");
  await Promise.all(all.map((k) => new Spread({ keepers: () => [k], seal }).create()));
  // One is full while some files are sent, then one goes and another comes: those files lack only the full one, the older ones the new one too.
  const old = Array.from({ length: 6 }, () => randomBytes(1e5)), since = Array.from({ length: 6 }, () => randomBytes(1e5)), full = now[4]; for (const b of old) await spread.put("data", name(b), b);
  now.splice(0, 1, all[5]); full.status = 507; for (const b of since) await spread.put("data", name(b), b); const r = await spread.repair(); assert.equal(r.made, 6, "each older file has its part with the new one"); assert.equal(r.short, 6); assert.equal(r.bears, 2);
  for (const status of [507, 402]) { full.status = status; for (const k of all) k.fetched = 0; await spread.repair(); assert.ok(all.reduce((n, k) => n + k.fetched, 0) <= 4, "one file, to find out"); }
  full.status = 0; assert.deepEqual(await spread.repair(), { made: 6, short: 0, silent: 0, without: [], whole: 12, broken: 0, bears: 3 });
  // The line goes after one part of a file: nobody can complete it, and it is in no backup.
  for (const k of now.slice(1)) k.status = 503; const broken = randomBytes(1e5); await assert.rejects(spread.put("data", name(broken), broken)); for (const k of now) k.status = 0;
  const again = new Spread({ keepers: () => now, seal }); assert.deepEqual(await again.repair(), { made: 0, short: 0, silent: 0, without: [], whole: 12, broken: 1, bears: 3 }); assert.equal((await again.list("data")).length, 12, "it is not listed, so nothing asks for it");
  // Four of five gone at once is more than it bears: none of it is listed any more, so a check misses it.
  now.splice(0, 4); const well = randomBytes(1e5); await again.put("data", name(well), well); const gone = await again.repair(); assert.deepEqual([gone.whole, gone.broken], [1, 12]); assert.deepEqual((await new Spread({ keepers: () => now, seal }).list("data")).map((x) => x.name), [name(well)]);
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
