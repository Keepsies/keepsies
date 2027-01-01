// Boxes on two machines, each behind its own router, joined by nothing but the doors they open:
// two keepers and an owner here, two keepers and an owner in containers there, on a private chain.
// Each owner backs up to all four and gets it back with its key, and again once a keeper there is gone.
//   As test/chain.mjs is run, with DUMBPIPE, IMAGE (on the other machine) and OVER="ssh root@there".
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { kindling, market, onChains, sleep } from "./private.mjs";
Object.assign(process.env, { MARKET: market, KINDLING: kindling }); const { Box } = await import("../src/box.mjs");
const { DUMBPIPE, IMAGE, OVER } = process.env, [ssh, ...to] = OVER.split(" "), quoted = (a) => `'${String(a).replaceAll("'", "'\\''")}'`;
const there = async (...a) => (await promisify(execFile)(ssh, [...to, a.map(quoted).join(" ")], { maxBuffer: 1e8 })).stdout.trim();

await onChains(26740, async ({ root, node, HEARTH, send, until, say, ends }) => {
  // The other machine reads the chain through a pipe too.
  const pipe = spawn(DUMBPIPE, ["listen-tcp", "--host", new URL(node).host], { stdio: ["ignore", "pipe", "pipe"] }); ends.unshift(async () => { pipe.kill(); await once(pipe, "exit"); });
  const ticket = await new Promise((ok, no) => { let all = ""; for (const s of [pipe.stdout, pipe.stderr]) s.on("data", (d) => { all += d; const t = /connect-tcp (\w{40,})/.exec(all)?.[1]; if (t) ok(t); }); pipe.once("exit", () => no(new Error(all))); });
  const names = ["k3", "k4", "bob"], all = ["net", ...names].map((n) => `boxtest-${n}`), small = ["--memory", "700m", "--cpus", "0.7"];
  ends.unshift(() => there("docker", "rm", "-f", "-v", ...all).catch((e) => say(e.message)));
  await there("docker", "run", "-d", "--name", all[0], ...small, ...names.flatMap((_, i) => ["-p", `127.0.0.1:${18181 + i}:${18181 + i}`]), "--entrypoint", "dumbpipe", IMAGE, "connect-tcp", "--addr", "127.0.0.1:8082", ticket);
  const tunnel = spawn(ssh, ["-N", ...names.flatMap((_, i) => ["-L", `${18181 + i}:127.0.0.1:${18181 + i}`]), ...to], { stdio: "ignore" }); ends.unshift(async () => { tunnel.kill(); });
  /** A box there, by its page. */
  async function far(name, i) {
    const port = 18181 + i, c = `boxtest-${name}`; let cookie = "";
    await there("docker", "run", "-d", "--name", c, ...small, "--network", `container:${all[0]}`, "-e", `PORT=${port}`, "-e", `KEEP_PORT=${18191 + i}`, "-e", "NODE=off", "-e", `MARKET=${market}`, "-e", `KINDLING=${kindling}`, IMAGE);
    const call = async (path, args = {}) => { const r = await fetch(`http://127.0.0.1:${port}/api/${path}`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(args) }); cookie = r.headers.get("set-cookie")?.split(";")[0] ?? cookie; const v = await r.json(); if (!r.ok) throw new Error(`${path}: ${v.error}`); return v; };
    const code = await until("the pairing code", async () => /Pairing code: (\d+)/.exec(await there("docker", "logs", c))?.[1]); await until("its page", () => call("hello"));
    await call("pair", { code, name, tz: "America/Chicago" }); const { key } = await call("makeKey"); await call("confirmKey", { end: key.split(" ").slice(-2).join(" ") });
    return { name, c, key, call };
  }
  /** A box here, with a door of its own. */
  async function near(name) {
    const dir = join(root, name), apps = join(dir, "apps"); mkdirSync(join(apps, "notes"), { recursive: true }); if (name === "ann") writeFileSync(join(apps, "notes/a"), randomBytes(8e6));
    const b = new Box({ data: join(dir, "data"), apps, withNode: false, log: process.env.LOUD ? (l) => say(name, l) : () => {}, programs: { dumbpipe: DUMBPIPE }, ledger: { hearth: HEARTH, node } }); await b.start(); clearInterval(b.timer); clearTimeout(b.soon);
    const server = b.storage.keeper.listener().listen(0, "127.0.0.1"); await once(server, "listening"); b.door.open(server.address().port); const timer = setInterval(() => b.tick().catch((e) => say(name, e.message)), 3000);
    ends.unshift(async () => { clearInterval(timer); server.closeAllConnections(); server.close(); await b.stop(); });
    const { key } = await b.api.makeKey(); await b.api.confirmKey({ end: key.split(" ").slice(-2).join(" ") }); return { name, key, call: async (path, args = {}) => b.api[path](args) };
  }
  const [k1, k2, ann, k3, k4, bob] = await Promise.all([near("k1"), near("k2"), near("ann"), ...names.map(far)]), keepers = [k1, k2, k3, k4]; say("three boxes here, three there");
  await there("docker", "exec", bob.c, "sh", "-c", "mkdir -p /apps/notes && head -c 8000000 /dev/urandom > /apps/notes/a");
  const at = async (b) => (await b.call("status")).storage, addresses = await until("their addresses", async () => { const s = await Promise.all([...keepers, ann, bob].map(at)); return s.every((x) => x.address && x.keep.address) && s; }, 90);
  await send(market, addresses.map((s) => ({ to: s.address, amount: 500n }))); await send(kindling, addresses.slice(0, 4).map((s) => ({ to: s.keep.address, amount: 100n })));
  for (const k of keepers) await k.call("offer", { on: true, gigabytes: 1, rate: 100 });
  await until("the burns", async () => { for (const k of keepers) if (!k.burned && (await at(k)).keep.kindling > 50) { await k.call("burn", { amount: 50 }); k.burned = true; } return keepers.every((k) => k.burned); }, 200);
  await until("all on the list", async () => (await Promise.all(keepers.map(at))).every((s) => s.keep.listed), 300); await sleep(6000); say("four keepers on the list, known only by the tickets of their doors");
  const done = async (b, seconds = 400) => { let s; await until(`${b.name}'s job`, async () => !(s = await b.call("status")).busy, seconds); assert.ok(s.last.ok, `${b.name}: ${s.last.error}`); return s; };
  for (const b of [ann, bob]) await b.call("useNetwork");
  await Promise.all([ann, bob].map(async (b) => {
    const t = Date.now(); await b.call("backUp"); let s = await done(b); assert.ok(s.places[0].saved, JSON.stringify(s.places)); assert.equal(s.storage.keepers.length, 4); say(`${b.name} backed up to all four in ${((Date.now() - t) / 1000).toFixed(0)} s`);
    await b.call("check", { id: s.places[0].id }); s = await done(b); assert.equal(s.safety.level, "safe", JSON.stringify(s.safety)); b.place = s.places[0].id;
  })); say("both are told they are safe");
  const drill = async (b) => { await b.call("drill", { id: b.place, key: b.key }); const s = await done(b), d = s.places[0].drill; assert.deepEqual([d.failed, d.gaps], [[], []]); say(`${b.name}'s fire drill passed in ${(d.ms / 1000).toFixed(0)} s`); };
  await Promise.all([ann, bob].map(drill));
  await there("docker", "stop", "-t", "60", k3.c); say("a keeper there is gone"); await Promise.all([ann, bob].map(drill));
  const t = Date.now(), { snapshots } = await bob.call("snapshots", { id: bob.place }); await bob.call("restore", { id: bob.place, snapshot: snapshots.find((x) => x.app === "notes").id }); const s = await done(bob);
  const [was, is] = (await there("docker", "exec", bob.c, "sha256sum", "/apps/notes/a", `${s.last.result.path}/a`)).split("\n").map((l) => l.split(" ")[0]); assert.equal(is, was); const took = (Date.now() - t) / 1000; assert.ok(took < 120, `it took ${took} s`); say(`restored without that keeper, byte for byte, in ${took.toFixed(0)} s`);
});
