// An app's public files, end to end on this machine: three keepers with a Lattice node each, a fourth
// node that holds nothing, and a real browser. The page knows only the release and the fourth node.
// The first keeper dies in the middle of a file and the second sends wrong bytes; the page loads all the same.
// The app pays them, in coin with no chain under it, and the page tells it what came from whom.
//
//   LATTICE=<dir>/lattice HEARTH=<dir of @hearthnet/hearth> CHROME=<Chrome> node test/web.mjs
// Its node needs GET /api/providers/<cid>, which no released one has yet.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newKey } from "../src/backup.mjs";
import { Host } from "../src/host.mjs";
import { Patron } from "../src/patron.mjs";
import { release } from "../src/release.mjs";
import { town } from "./town.mjs";

const { LATTICE, HEARTH, CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" } = process.env, BASE = 27310, MIB = 1 << 20;
const sdk = await import(join(HEARTH, "vendor/lattice-sdk.js")), here = (f) => new URL(`../${f}`, import.meta.url).pathname, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = mkdtempSync(join(tmpdir(), "keepsies-web-")), ends = [], t0 = Date.now(), say = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
async function until(what, f, seconds = 40) { let last; for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(200)) try { const v = await f(); if (v) return v; } catch (e) { last = e; } throw new Error(`timed out: ${what} ${last?.message ?? ""}`); }
async function serve(f, port = 0) { const s = http.createServer((q, r) => f(q, r).catch((e) => { say("server", e.message); r.destroy(); })); s.listen(port, "127.0.0.1"); await once(s, "listening"); const stop = () => { s.closeAllConnections(); s.close(); }; ends.push(stop); return { url: `http://127.0.0.1:${s.address().port}`, port: s.address().port, stop }; }

/** A Lattice node of its own; `at` is the web address it declares. */
async function node(i, peers, at) {
  const root = join(dir, `node${i}`), port = BASE + i * 10; mkdirSync(root); const lattice = (...a) => execFileSync(LATTICE, [...a, "--root", root], { encoding: "utf8" }); lattice("init");
  const conf = join(root, "lattice.json"); writeFileSync(conf, JSON.stringify({ ...JSON.parse(readFileSync(conf)), listen: port, rpc: port + 1, publicRead: port + 2, webSocket: at ? port + 3 : 0, ...(at ? { webSocketURL: at } : {}), externalAddress: "127.0.0.1", peers: peers.length ? { Nexus: peers } : [] }));
  const log = openSync(join(root, "log"), "a"), c = spawn(LATTICE, ["up", "--root", root], { stdio: ["ignore", log, log] }), end = once(c, "exit"); ends.push(async () => { c.kill(); await end; });
  const read = `http://127.0.0.1:${port + 2}`; await until(`node ${i}`, async () => (await fetch(`${read}/health`)).ok);
  const cookie = () => readFileSync(join(root, "chains/Nexus/.cookie"), "utf8").trim();
  const pins = async (method, path, body) => { const r = await fetch(`http://127.0.0.1:${port + 1}${path}`, { method, headers: { authorization: `Basic ${Buffer.from(cookie()).toString("base64")}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) }); if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`); };
  return { root, read, peer: `${lattice("identity").match(/[0-9a-f]{64,}/)[0]}@127.0.0.1:${port}`, pin: (cid, bytes) => pins("POST", "/pins", { cid, entries: { [cid]: Buffer.from(bytes).toString("base64") } }), unpin: (cid) => pins("DELETE", `/pins/${cid}`) };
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
  let sent = 0, dying = true; const ways = [
    async (d, q, r) => { if (dying && (sent += 1) > 7) { r.writeHead(200, { "access-control-allow-origin": "*", "content-type": "application/vnd.lattice.volume", "content-length": MIB }); r.write(Buffer.alloc(1000)); await sleep(20); return keepers[0].stop(); } d.answer(q, r); },
    async (d, q, r) => { if (!q.url.startsWith("/releases/")) return d.answer(q, r); await sleep(60); const bytes = Buffer.from(readFileSync(join(d.dir, q.url.split("/").pop()))); bytes[bytes.length - 1] ^= 1; r.writeHead(200, { "access-control-allow-origin": "*", "content-type": "application/vnd.lattice.volume" }).end(bytes); },
    async (d, q, r) => { await sleep(120); d.answer(q, r); }];
  const seed = await node(0, []), keepers = [], net = town(dir), held = (value) => ({ value, change(f) { const next = structuredClone(this.value), x = f(next); this.value = next; return x; } });
  await Promise.all(ways.map(async (way, i) => {
    let d; const web = await serve((q, r) => way(d, q, r)), n = await node(i + 1, [seed.peer], `ws://127.0.0.1:${web.port}/ivy`);
    const money = await net.open({ key: `keeper ${i}` }), host = new Host({ dir: join(dir, `keeper${i}`), sdk, money, pin: n.pin, unpin: n.unpin, log: (l) => say(`keeper ${i + 1}:`, l), settings: held({ offer: { price: 1, web: { on: true, bytes: 1e9, price: 1000 } } }), state: held({ accounts: {} }) });
    await host.start(); const l = host.listener(); d = host.delivery; d.answer = (q, r) => l.emit("request", q, r); keepers[i] = { d, n, host, id: money.address, ...web };
    net.books.list.set(money.address, { at: web.url, price: 1, free: 1e9, answer: 1440, hold: 20160, grace: 30, web: { at: web.url, price: 1000 } }); net.give(`burned ${money.address}`, 100, net.KINDLING);
  })); say("four nodes and three keepers run");

  const last = [...volumes.keys()].at(-1), d = keepers[2].d;
  await assert.rejects(d.hold(root, async (c) => (c === last ? volumes.get(c).slice(1) : volumes.get(c)), Infinity)); assert.deepEqual(readdirSync(d.dir), [], "one wrong block, and nothing is held");
  await assert.rejects(d.hold(root, async (c) => volumes.get(c), size - 1), /larger/); assert.deepEqual(readdirSync(d.dir), [], "larger than agreed, and nothing is held");
  const purse = await net.open({ key: "app" }), patron = new Patron({ ledger: purse, recoveryKey: newKey(), state: held({ members: {}, dropped: {} }), bytes: size, ahead: 60, week: 1000 }); net.give(purse.address, 1000);
  assert.equal((await patron.round()).length, 3); await Promise.all(keepers.map(async ({ host }) => { await host.tick(); await host.hold(Object.keys(host.accounts)[0], root, async (c) => volumes.get(c)); })); say("the app paid three keepers 60 coin each, at 1,000 a GB"); say("each keeper took the release in, and its node announces it");
  const found = await until("all three in Kademlia", async () => { const { webAddresses } = await (await fetch(`${seed.read}/api/providers/${root}`)).json(); return webAddresses.length === 3 && webAddresses; }); say("the fourth node finds", found.join(" "));

  const page = readFileSync(here("test/web.html")), app = await serve(async (q, r) => {
    if (q.method === "POST") { let t = ""; for await (const c of q) t += c; r.end(); if (q.url === "/used") { const { got } = JSON.parse(t); app.used.push(got); return patron.report(got); } return app.report(JSON.parse(t)); }
    const path = q.url.split("?")[0], js = path === "/sdk.js" ? join(HEARTH, "vendor/lattice-sdk.js") : /^\/src\/[\w/]+\.mjs$/.test(path) ? here(path.slice(1)) : null;
    if (path === "/") r.writeHead(200, { "content-type": "text/html" }).end(page); else if (js) r.writeHead(200, { "content-type": "text/javascript" }).end(readFileSync(js)); else r.writeHead(404).end();
  });
  app.used = []; const right = (seen) => { assert.equal(seen.error, undefined, JSON.stringify(seen)); for (const f of files) assert.deepEqual(seen.files[f.path], { type: f.type, size: f.bytes.length, hash: createHash("sha256").update(f.bytes).digest("hex") }, f.path); assert.equal(seen.title, "Kept by many, served by any"); assert.ok(seen.image > 0, "the picture is drawn"); };
  const one = await visit(app, root, ["http://127.0.0.1:9", seed.read]); right(one); const [a, b, c] = keepers.map((k) => k.url);
  assert.ok(one.from[a] > 0, "began with the first keeper"); assert.ok(one.from[c] > 0, "ended with the third"); assert.equal(one.from[b], undefined, "nothing was taken from the liar");
  assert.ok(one.failed.some((f) => f.keeper === a), "the first failed on the way"); say(`the page has every file right in ${Math.round(one.all)} ms, opened in ${Math.round(one.opened)}; from`, one.from); say("what went wrong on the way:", [...new Set(one.failed.map((f) => `${f.keeper} ${f.why}`))]);
  const two = await visit(app, root, [seed.read]); right(two); assert.deepEqual(Object.keys(two.from), [c]); assert.ok(two.failed.some((f) => f.keeper === b && !/status|fetch/i.test(f.why)), "the liar answered first, and was found out"); say("the liar was refused:", two.failed.find((f) => f.keeper === b).why); say(`a new visitor, with the first keeper gone and the second still lying: right, in ${Math.round(two.all)} ms`);

  // The page's reports and the keepers' counts. The page tells nothing of the liar: what it sent was no use.
  assert.ok(app.used.length >= 2, "the browser told the app"); const told = (u) => app.used.reduce((n, x) => n + (x[u] ?? 0), 0), honest = keepers[2], view = honest.host.view(Object.keys(honest.host.accounts)[0]);
  assert.ok(Math.abs(view.served - told(c)) < 70_000, `${view.served} served, ${told(c)} told`); assert.ok(!(told(b) > 0), "nothing told of the liar"); say(`the honest keeper counts ${view.served} bytes and the browser told the app of ${told(c)}; ${(60 - view.credit).toFixed(1)} of its 60 coin are used`);
  await patron.round(); assert.ok(patron.members[honest.id], "the honest one stays"); await honest.host.stop();
  await d.hold(other.root, async (x) => other.volumes.get(x), Infinity); await honest.host.drop(Object.keys(honest.host.accounts)[0], root); const status = async (cid, of = other.root) => (await fetch(`${c}/releases/${of}/${cid}`)).status, shared = [...volumes.keys()].find((x) => other.volumes.has(x));
  assert.equal(await status(root, root), 404); assert.equal(await status(shared), 402, "a block another release needs stays, for who pays for it"); assert.equal(readdirSync(d.dir).length, other.volumes.size + 1);
  assert.equal((await fetch(`${c}/releases/${other.root}/..%2f..%2fnode3%2flattice.json`)).status, 404); say("dropped: gone at once, and what another release shares is still there");
  const three = await visit(app, root, [seed.read]); assert.match(three.error, /No keeper gave/); say("with nobody honest left the page says so:", three.error);
  const again = new d.constructor({ dir: d.dir, sdk, pin: keepers[2].n.pin, unpin: keepers[2].n.unpin }); await again.start(); assert.deepEqual([...again.held.keys()], [other.root]); say("a keeper that starts again holds what it held"); console.log("PASSED");
} catch (e) { console.log("FAILED", e.stack); for (let i = 0; i < 4; i++) try { console.log(i, readFileSync(join(dir, `node${i}`, "log"), "utf8").slice(-700)); } catch {} process.exitCode = 1; } finally { for (const f of ends.reverse()) await f(); await sleep(300); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
process.exit();
