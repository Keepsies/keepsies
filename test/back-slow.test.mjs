// Getting one back while a place is silent or slow, and a dead lock on a server, with real restic.
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import { join } from "node:path";
import { listening } from "../src/process.mjs";
import { ann, desk, past, root, says } from "./back-box.mjs";

before(past);
test("a silent place holds nothing up for long, and is named", async () => {
  const quiet = http.createServer(() => {}); await new Promise((r) => quiet.listen(0, "127.0.0.1", r)); const first = structuredClone(ann.box.settings.value.places);
  ann.box.settings.change((s) => { s.places.push({ id: "quiet", kind: "network", name: "Quiet place", url: `http://127.0.0.1:${quiet.address().port}` }); });
  try {
    const began = Date.now(), { found: [x], missed } = await ann.call("seek", { name: "letter" }); assert.ok(x); assert.deepEqual(missed, ["Quiet place is slow to answer."]); assert.ok(Date.now() - began < 20_000);
    const one = ann.call("versions", { app: x.app, path: x.path }); assert.deepEqual((await one).missed, ["Quiet place is slow to answer."]);
    says(`echo "${desk}"`); const got = Date.now(); assert.equal((await ann.got({ app: x.app, path: x.path, id: x.versions[0].id, ask: true })).state, "done"); assert.ok(Date.now() - got < 8_000, "what is on a disk waits for no network");
    await ann.call("getBack", { app: x.app, path: x.path, id: "0".repeat(64) }); await new Promise((r) => setTimeout(r, 2500)); assert.equal((await ann.call("status")).back.state, "getting"); const stop = Date.now(); await ann.call("stopBack"); assert.ok(Date.now() - stop < 3_000); assert.equal((await ann.call("status")).back, null);
  } finally { ann.box.settings.change((s) => { s.places = first; }); quiet.closeAllConnections(); quiet.close(); }
});
test("its owner can have a slow place waited for", async () => {
  const slow = http.createServer((q, r) => { setTimeout(() => r.writeHead(503).end(), 12_000); }); await new Promise((r) => slow.listen(0, "127.0.0.1", r)); const first = structuredClone(ann.box.settings.value.places);
  ann.box.settings.change((s) => { s.places.push({ id: "slow", kind: "network", name: "Slow place", url: `http://127.0.0.1:${slow.address().port}` }); });
  try { const r = await ann.call("seek", { name: "letter", patient: true }); assert.ok(r.found.length); assert.deepEqual(r.missed, ["Slow place cannot be reached."], "it was heard to the end"); }
  finally { ann.box.settings.change((s) => { s.places = first; }); slow.closeAllConnections(); slow.close(); }
});
test("a lock left long ago on a server stops no backup either", async () => {
  const port = await new Promise((r) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => r(port)); }); }), dir = join(root, "server"), url = `http://127.0.0.1:${port}/b`;
  const server = spawn("rest-server", ["--path", dir, "--listen", `127.0.0.1:${port}`, "--no-auth", "--append-only"], { stdio: "ignore" }); await listening(port); const first = structuredClone(ann.box.settings.value.places);
  try {
    ann.box.settings.change((s) => { s.places = [{ id: "server", kind: "server", name: "A server", url }]; }); await ann.call("backUp"); await ann.idle(); const locks = join(dir, "b/locks"), left = () => readdirSync(locks).filter((x) => /^[0-9a-f]{64}$/.test(x));
    const env = { ...process.env, RESTIC_REPOSITORY: `rest:${url}/`, RESTIC_PASSWORD: ann.box.settings.value.recoveryKey };
    for (let n = 0; n < 20 && !left().length; n++) { const c = spawn(ann.box.backup.program, ["check", "--read-data", "--no-cache"], { env, stdio: "ignore" }), end = new Promise((r) => c.on("close", r)); for (let i = 0; i < 500 && c.exitCode === null && !left().length; i++) await new Promise((r) => setTimeout(r, 2)); c.kill("SIGKILL"); await end; }
    const [dead] = left(); assert.ok(dead, "a lock is left"); const now = Date.now; Date.now = () => now() + 31 * 60_000; try { await ann.call("backUp"); await ann.idle(); } finally { Date.now = now; }
    const [place] = (await ann.call("status")).places; assert.ok(!place.error, JSON.stringify(place.error)); assert.ok(!existsSync(join(locks, dead)));
  } finally { ann.box.settings.change((s) => { s.places = first; }); server.kill(); }
});
