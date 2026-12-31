// An app's public files, end to end on this machine: three keepers with a Lattice node each, the app's own
// node, that they get the files from, and a real browser. The page knows only the release and the app's node.
// The first keeper dies in the middle of a file and the second sends wrong bytes; the page loads all the same.
// The app pays them, in coin with no chain under it, and then finds the same two out by itself.
//
//   LATTICE=<dir>/lattice HEARTH=<dir of @hearthnet/hearth> CHROME=<Chrome> node test/web.mjs
// Its node needs GET /api/providers/<cid> and /serving-shares, which no released one has yet.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newKey } from "../src/backup.mjs";
import { Host } from "../src/host.mjs";
import { Pinned } from "../src/pinned.mjs";
import { Patron, timing } from "../src/patron.mjs";
import { release } from "../src/release.mjs";
import { town } from "./town.mjs";

const { LATTICE, HEARTH, CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" } = process.env, BASE = 27310, MIB = 1 << 20, LINE = 20e6;
const sdk = await import(join(HEARTH, "vendor/lattice-sdk.js")), here = (f) => new URL(`../${f}`, import.meta.url).pathname, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = mkdtempSync(join(tmpdir(), "keepsies-web-")), ends = [], t0 = Date.now(), say = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
async function until(what, f, seconds = 40) { let last; for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(200)) try { const v = await f(); if (v) return v; } catch (e) { last = e; } throw new Error(`timed out: ${what} ${last?.message ?? ""}`); }
async function serve(f, port = 0) { const s = http.createServer((q, r) => f(q, r).catch((e) => { say("server", e.message); r.destroy(); })); s.listen(port, "127.0.0.1"); await once(s, "listening"); const stop = () => { s.closeAllConnections(); s.close(); }; ends.push(stop); return { url: `http://127.0.0.1:${s.address().port}`, port: s.address().port, stop }; }

/** A Lattice node of its own; `at` is the web address it declares. */
async function node(i, peers, at, more = {}) {
  const root = join(dir, `node${i}`), port = BASE + i * 10; mkdirSync(root); const lattice = (...a) => execFileSync(LATTICE, [...a, "--root", root], { encoding: "utf8" }); lattice("init");
  const conf = join(root, "lattice.json"); writeFileSync(conf, JSON.stringify({ ...JSON.parse(readFileSync(conf)), listen: port, rpc: port + 1, publicRead: port + 2, publicReadFetches: 0, publicReadMaxRate: 0, ...more, webSocket: at ? port + 3 : 0, ...(at ? { webSocketURL: at } : {}), externalAddress: "127.0.0.1", peers: peers.length ? { Nexus: peers } : [] }));
  const log = openSync(join(root, "log"), "a"), c = spawn(LATTICE, ["up", "--root", root], { stdio: ["ignore", log, log] }), end = once(c, "exit"); ends.push(async () => { c.kill(); await end; });
  const read = `http://127.0.0.1:${port + 2}`; await until(`node ${i}`, async () => (await fetch(`${read}/health`)).ok);
  const cookie = () => readFileSync(join(root, "chains/Nexus/.cookie"), "utf8").trim();
  return { root, read, port: port + 2, peer: `${lattice("identity").match(/[0-9a-f]{64,}/)[0]}@127.0.0.1:${port}`, files: new Pinned({ sdk, url: `http://127.0.0.1:${port + 1}`, authorization: () => `Basic ${Buffer.from(cookie()).toString("base64")}` }) };
}
/** Opens the page in a browser with nothing kept from before, and waits for what it says. */
async function visit(app, root, nodes) {
  const said = new Promise((r) => { app.report = r; }), c = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--disable-background-networking", "--disable-component-update", `--user-data-dir=${mkdtempSync(join(dir, "chrome-"))}`, `${app.url}/?root=${root}&nodes=${nodes.join(",")}`], { stdio: "ignore" }), end = once(c, "exit");
  try { return await Promise.race([said, sleep(40_000).then(() => { throw new Error("the page said nothing"); })]); } finally { c.kill(); await end; }
}

try {
  const files = [["hello.txt", "text/plain", Buffer.from("Kept by many, served by any")], ["img/logo.svg", "image/svg+xml", readFileSync(here("test/web.svg"))], ["empty.txt", "text/plain", Buffer.alloc(0)], ["film.bin", "video/mp4", randomBytes(12 * MIB + 7)]].map(([path, type, bytes]) => ({ path, type, bytes: new Uint8Array(bytes) }));
  const { root, volumes } = release(sdk, files), size = [...volumes.values()].reduce((n, b) => n + b.length, 0), other = release(sdk, [files[0], { path: "b", type: "text/plain", bytes: new Uint8Array([1]) }]);
  say(`a release of ${files.length} files in ${volumes.size} blocks: ${root}`);

  // What each keeper does to a reader. The first is the quickest, so the page leads with it, and it dies in the film.
  let sent = 0, dying = true; const asks = (q) => q.url.startsWith("/volumes/"), ways = [
    async (d, q, r) => { if (asks(q) && dying && (sent += 1) > 7) { r.writeHead(200, { "access-control-allow-origin": "*", "content-type": "application/vnd.lattice.volume", "content-length": MIB }); r.write(Buffer.alloc(1000)); await sleep(20); return keepers[0].stop(); } d.answer(q, r); },
    async (d, q, r) => { if (!asks(q)) return d.answer(q, r); await sleep(60); const x = await fetch(d.n.read + q.url), bytes = Buffer.from(await x.arrayBuffer()); bytes[bytes.length - 1] ^= 1; r.writeHead(200, { "access-control-allow-origin": "*", "content-type": "application/vnd.lattice.volume" }).end(bytes); },
    async (d, q, r) => { await sleep(120); d.answer(q, r); }];
  const seed = await node(0, []), keepers = [], net = town(dir), held = (value) => ({ value, change(f) { const next = structuredClone(this.value), x = f(next); this.value = next; return x; } });
  await Promise.all(ways.map(async (way, i) => {
    let d; const web = await serve((q, r) => way(d, q, r)), n = await node(i + 1, [seed.peer], `ws://127.0.0.1:${web.port}/ivy`, i === 2 ? { servingBandwidth: LINE, servingRestWeight: 0.001 } : {});
    const money = await net.open({ key: `keeper ${i}` }), host = new Host({ money, node: n.files, read: n.port, log: (l) => say(`keeper ${i + 1}:`, l), settings: held({ offer: { rate: 0.1, web: { on: true, bytes: 1e9 } } }), state: held({ accounts: {} }) });
    await host.start(); const l = host.listener(); d = { n, answer: (q, r) => l.emit("request", q, r) }; keepers[i] = { n, host, look: async () => { await host.tick(); await host.busy; }, id: money.address, ...web };
    net.books.list.set(money.address, { at: web.url, rate: 0.1, free: 1e9, answer: 1440, hold: 20160, proof: 10, web: { at: web.url } }); net.give(`burned ${money.address}`, 100, net.KINDLING);
  })); say("four nodes and three keepers run");

  const { files: theirs } = keepers[2].n, last = [...volumes.keys()].at(-1), get = async (c) => volumes.get(c);
  await assert.rejects(theirs.take(root, Infinity, async (c) => (c === last ? Promise.reject(new Error("gone")) : get(c)))); assert.deepEqual(await theirs.pins(), [], "one block missing, and nothing is held");
  await assert.rejects(theirs.take(root, size - 1, get), /larger/); assert.deepEqual(await theirs.pins(), [], "larger than agreed, and nothing is held");
  for (const x of [volumes, other.volumes]) for (const [c, b] of x) await seed.files.pin(c, b);
  const purse = await net.open({ key: "app" }), patron = new Patron({ ledger: purse, state: held({ members: {}, dropped: {} }), root, bytes: size, measure: timing(sdk, [...volumes.keys()]) }); net.give(purse.address, 1000);
  assert.equal((await patron.round()).length, 3); await Promise.all(keepers.map(async ({ look, n }) => { await until("its node to have the release", async () => { await look(); return (await n.files.pins()).length === volumes.size; }); })); say("the app paid three keepers a third each of 0.003 coin a block"); say("each keeper's node got the release from the app's node, and announces it");
  const found = await until("all three in Kademlia", async () => { const { webAddresses } = await (await fetch(`${seed.read}/api/providers/${root}`)).json(); return webAddresses.length === 3 && webAddresses; }); say("the app's node finds", found.join(" "));

  const page = readFileSync(here("test/web.html")), app = await serve(async (q, r) => {
    if (q.method === "POST") { let t = ""; for await (const c of q) t += c; r.end(); return app.report(JSON.parse(t)); }
    const path = q.url.split("?")[0], js = path === "/sdk.js" ? join(HEARTH, "vendor/lattice-sdk.js") : /^\/src\/[\w/]+\.mjs$/.test(path) ? here(path.slice(1)) : null;
    if (path === "/") r.writeHead(200, { "content-type": "text/html" }).end(page); else if (js) r.writeHead(200, { "content-type": "text/javascript" }).end(readFileSync(js)); else r.writeHead(404).end();
  });
  const right = (seen) => { assert.equal(seen.error, undefined, JSON.stringify(seen)); for (const f of files) assert.deepEqual(seen.files[f.path], { type: f.type, size: f.bytes.length, hash: createHash("sha256").update(f.bytes).digest("hex") }, f.path); assert.equal(seen.title, "Kept by many, served by any"); assert.ok(seen.image > 0, "the picture is drawn"); };
  const one = await visit(app, root, ["http://127.0.0.1:9", seed.read]); right(one); const [a, b, c] = keepers.map((k) => k.url);
  assert.ok(one.from[a] > 0, "began with the first keeper"); assert.ok(one.from[c] > 0, "ended with the third"); assert.equal(one.from[b], undefined, "nothing was taken from the liar");
  assert.ok(one.failed.some((f) => f.keeper === a), "the first failed on the way"); say(`the page has every file right in ${Math.round(one.all)} ms, opened in ${Math.round(one.opened)}; from`, one.from); say("what went wrong on the way:", [...new Set(one.failed.map((f) => `${f.keeper} ${f.why}`))]);
  const two = await visit(app, root, [seed.read]); right(two); assert.deepEqual(Object.keys(two.from), [c]); assert.ok(two.failed.some((f) => f.keeper === b && !/status|fetch/i.test(f.why)), "the liar answered first, and was found out"); say("the liar was refused:", two.failed.find((f) => f.keeper === b).why); say(`a new visitor, with the first keeper gone and the second still lying: right, in ${Math.round(two.all)} ms`);

  const honest = keepers[2], [mine] = Object.keys(honest.host.accounts); assert.ok(honest.host.view(mine).credit > 4 - 0.01 && honest.host.view(mine).credit <= 5, "what was read changed nothing"); await patron.round();
  assert.match(patron.state.value.dropped[keepers[1].id].why, /something else/); assert.equal(patron.members[keepers[0].id].speed, 0); assert.ok(patron.members[honest.id].serve > 0.0029); say(`the app looked for itself: the liar is let go, the dead one is paid nothing more, and the honest one gets ${patron.members[honest.id].serve.toFixed(4)} coin a block`);
  // Two apps ask one keeper's node for more than its line takes: each gets the part it pays for, however many ask.
  { const { host, look, n } = honest, big = [...volumes].filter(([, b]) => b.length > MIB).map(([c]) => c), rich = release(sdk, [{ path: "r", type: "video/mp4", bytes: new Uint8Array(randomBytes(4 * MIB)) }]); for (const [c, b] of rich.volumes) await seed.files.pin(c, b);
    host.state.change((s) => { const a = s.accounts[mine]; s.accounts.rich = { ...a, root: rich.root, held: null, address: "none", serve: a.serve * 3, received: 1000, billed: 0 }; }); await until("the second app's files", async () => { await look(); return (await n.files.pins()).includes(rich.root); }); const { [`keepsies-${root}`]: one, [`keepsies-${rich.root}`]: three } = await n.files.shares(); assert.ok(Math.abs(three.weight / one.weight - 3) < 0.01); assert.equal(one.volumes, volumes.size);
    const ends = performance.now() + 3000, read = async (cids, readers) => { let got = 0; await Promise.all(Array.from({ length: readers }, async (_, i) => { for (let k = i; performance.now() < ends; k++) { const r = await fetch(`${n.read}/volumes/${cids[k % cids.length]}`); if (!r.ok) { await r.arrayBuffer(); await sleep(20); continue; } for await (const x of r.body) if (performance.now() < ends) got += x.length; } })); return got; }, dear = [...rich.volumes].filter(([, b]) => b.length > MIB).map(([c]) => c);
    const [few, many] = await Promise.all([read(dear, 8), read(big, 60)]), part = few / (few + many); assert.ok(Math.abs(part - 0.75) < 0.07, `${part}`); assert.ok((few + many) / 3 < LINE * 1.25, "no faster than it was told"); say(`8 readers of the app that pays three times as much got ${Math.round(part * 100)}% of a full line, 60 of the other the rest; ${((few + many) / 3e6).toFixed(1)} MB/s of ${LINE / 1e6}`);
    host.state.change((s) => { delete s.accounts.rich; }); await look(); assert.ok(!(await n.files.pins()).includes(rich.root)); }
  honest.host.state.change((s) => { s.accounts.other = { ...s.accounts[mine], root: other.root, held: null, address: "none", received: 1000, billed: 0 }; }); await until("the other release", async () => { await honest.look(); return (await honest.n.files.pins()).includes(other.root); });
  honest.host.state.change((s) => { delete s.accounts[mine]; }); await honest.look(); const status = async (cid) => (await fetch(`${c}/volumes/${cid}`)).status, shared = [...volumes.keys()].find((x) => other.volumes.has(x));
  assert.equal(await status(root), 404); assert.equal(await status(shared), 200, "a block another release needs stays"); assert.deepEqual(new Set(await honest.n.files.pins()), new Set(other.volumes.keys())); say("dropped: gone at once, and what another release shares is still there");
  const three = await visit(app, root, [seed.read]); assert.match(three.error, /No keeper gave/); say("with nobody honest left the page says so:", three.error);
  console.log("PASSED");
} catch (e) { console.log("FAILED", e.stack); for (let i = 0; i < 4; i++) try { console.log(i, readFileSync(join(dir, `node${i}`, "log"), "utf8").slice(-700)); } catch {} process.exitCode = 1; } finally { for (const f of ends.reverse()) await f(); await sleep(300); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
process.exit();
