// node test/container.mjs <image>: a real container backs up to a disk, joins the
// network's chains, and opens a door for the pieces it keeps for others.
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
const image = process.argv[2], docker = (...a) => execFileSync("docker", a, { encoding: "utf8" }).trim(), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, f, s = 90) => { for (const end = Date.now() + s * 1000; Date.now() < end; await wait(1000)) { try { const v = await f(); if (v) return v; } catch {} } throw new Error(`timed out: ${what}`); };
let ann;
try {
  { const name = "ann", port = 18088;
    const dir = mkdtempSync(join(tmpdir(), "boxtest-"));
    // An app's file only its own user may read.
    docker("run", "--rm", "-v", `${dir}:/w`, "--entrypoint", "sh", image, "-c", "mkdir -p /w/apps/notes /w/data /w/disk && echo remember > /w/apps/notes/a.txt && chown 33:33 /w/apps/notes/a.txt && chmod 600 /w/apps/notes/a.txt");
    docker("run", "-d", "--name", `boxtest-${name}`, "-p", `127.0.0.1:${port}:8088`, "-v", `${dir}/data:/data`, "-v", `${dir}/apps:/apps:ro`, "-v", `${dir}/disk:/disk`, image);
    let cookie = ""; const call = async (path, args = {}) => { const r = await fetch(`http://127.0.0.1:${port}/api/${path}`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(args) }); cookie = r.headers.get("set-cookie")?.split(";")[0] ?? cookie; const v = await r.json(); if (!r.ok) throw new Error(`${path}: ${v.error}`); return v; };
    const code = await until("setup code", () => /Setup code: (\d+)/.exec(docker("logs", `boxtest-${name}`))?.[1]);
    await until("the page", () => call("hello")); await call("setup", { code, password: "container test", name, tz: "America/Chicago" }); ann = call;
  }
  const settled = () => until("the job", async () => { const s = await ann("status"); return !s.busy && s; }, 180);
  await until("the node's chains", async () => (await ann("status")).node.chains.length);
  const users = docker("exec", "boxtest-ann", "ps", "-eo", "user:20,args").split("\n");
  for (const l of users.filter((l) => /lattice-node|rest-server|lattice up/.test(l))) assert.match(l, /^lattice/, l);
  assert.equal((await ann("status")).zone, "America/Chicago");
  const { key } = await ann("makeKey"); await ann("confirmKey", { end: key.slice(-9) }); await ann("useDisk");
  await until("the network's chains", async () => { const { chains } = (await ann("status")).node; return ["Nexus/keepsies", "Nexus/kindling"].every((p) => chains.some((c) => c.path === p)); }, 240); console.log("hosts the network's chains");
  await until("a door", () => docker("exec", "boxtest-ann", "sh", "-c", "ps -eo args | grep 'dumbpipe listen-tcp' | grep -v grep"));
  await ann("backUp"); let s = await settled(); assert.ok(s.places[0].saved, JSON.stringify(s.places)); assert.deepEqual(s.safety.reasons, []);
  await ann("check", { id: s.places[0].id }); s = await settled(); assert.equal(s.safety.level, "started");
  const snap = (await ann("snapshots", { id: s.places[0].id })).snapshots.find((x) => x.app === "notes");
  await ann("restore", { id: s.places[0].id, snapshot: snap.id }); s = await settled(); assert.equal(s.last.ok, true, s.last.error);
  assert.equal(docker("exec", "boxtest-ann", "cat", `${s.last.result.path}/a.txt`), "remember");
  await ann("drill", { id: s.places[0].id, key }); s = await settled(); const d = s.places[0].drill; assert.ok(d, s.last.error); assert.deepEqual([d.failed, d.gaps], [[], []]); assert.equal(d.apps.length, 2); console.log(`drill passed in ${d.ms} ms`);
  await ann("mining", { on: true, threads: 1 }); await ann("timetable", { windows: [], always: false }); assert.equal((await ann("status")).mining.running, false);
  const t = Date.now(); docker("stop", "-t", "100", "boxtest-ann"); assert.ok(Date.now() - t < 60_000); assert.equal(docker("inspect", "-f", "{{.State.ExitCode}}", "boxtest-ann"), "0");
  docker("start", "boxtest-ann"); await until("the page again", () => ann("hello")); console.log("ok");
} catch (e) { try { console.error(docker("logs", "--tail", "60", "boxtest-ann")); } catch {} throw e; }
finally { try { docker("rm", "-f", "boxtest-ann"); } catch {} }
