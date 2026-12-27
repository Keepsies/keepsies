// node test/container.mjs <image>: two real containers back up to each other.
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
const image = process.argv[2], docker = (...a) => execFileSync("docker", a, { encoding: "utf8" }).trim(), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, f, s = 90) => { for (const end = Date.now() + s * 1000; Date.now() < end; await wait(1000)) { try { const v = await f(); if (v) return v; } catch {} } throw new Error(`timed out: ${what}`); };
const boxes = {}; for (const n of ["ann", "bob"]) docker("network", "create", `boxtest-${n}`); // two homes: neither can reach the other directly
try {
  for (const [name, port] of [["ann", 18088], ["bob", 28088]]) {
    const dir = mkdtempSync(join(tmpdir(), "boxtest-"));
    // An app's file only its own user may read.
    docker("run", "--rm", "-v", `${dir}:/w`, "--entrypoint", "sh", image, "-c", "mkdir -p /w/apps/notes /w/data && echo remember > /w/apps/notes/a.txt && chown 33:33 /w/apps/notes/a.txt && chmod 600 /w/apps/notes/a.txt");
    docker("run", "-d", "--name", `boxtest-${name}`, "--network", `boxtest-${name}`, "-p", `127.0.0.1:${port}:8088`, "-v", `${dir}/data:/data`, "-v", `${dir}/apps:/apps:ro`, image);
    let cookie = ""; const call = async (path, args = {}) => { const r = await fetch(`http://127.0.0.1:${port}/api/${path}`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(args) }); cookie = r.headers.get("set-cookie")?.split(";")[0] ?? cookie; const v = await r.json(); if (!r.ok) throw new Error(`${path}: ${v.error}`); return v; };
    const code = await until("setup code", () => /Setup code: (\d+)/.exec(docker("logs", `boxtest-${name}`))?.[1]);
    await until("the page", () => call("hello")); await call("setup", { code, password: "container test", name, tz: "America/Chicago" }); boxes[name] = call;
  }
  const { ann, bob } = boxes, settled = () => until("the job", async () => { const s = await ann("status"); return !s.busy && s; }, 180);
  await until("the node's chains", async () => (await ann("status")).node.chains.length);
  const users = docker("exec", "boxtest-ann", "ps", "-eo", "user:20,args").split("\n");
  for (const l of users.filter((l) => /lattice-node|rest-server|lattice up/.test(l))) assert.match(l, /^lattice/, l);
  assert.equal((await ann("status")).zone, "America/Chicago");
  const { invitation } = await until("the door", () => bob("invite", { name: "Ann", gigabytes: 1 })), { key } = await ann("makeKey"); await ann("confirmKey", { end: key.slice(-9) }); await wait(1000);
  const t0 = Date.now(), joined = await ann("addPlace", { invitation }); assert.equal(joined.problem, ""); console.log(`connected in ${Date.now() - t0} ms, with no shared network`);
  await ann("backUp"); let s = await settled(); assert.ok(s.places[0].saved, JSON.stringify(s.places)); assert.deepEqual(s.safety.reasons, []);
  await ann("check", { id: s.places[0].id }); s = await settled(); assert.equal(s.safety.level, "one");
  const snap = (await ann("snapshots", { id: s.places[0].id })).snapshots.find((x) => x.app === "notes");
  await ann("restore", { id: s.places[0].id, snapshot: snap.id }); s = await settled(); assert.equal(s.last.ok, true, s.last.error);
  assert.equal(docker("exec", "boxtest-ann", "cat", `${s.last.result.path}/a.txt`), "remember");
  await ann("drill", { id: s.places[0].id, key }); s = await settled(); const d = s.places[0].drill; assert.ok(d, s.last.error); assert.deepEqual([d.failed, d.gaps], [[], []]); assert.equal(d.apps.length, 2); console.log(`drill passed in ${d.ms} ms`);
  await ann("mining", { on: true, threads: 1 }); await ann("timetable", { windows: [], always: false }); assert.equal((await ann("status")).mining.running, false);
  const t = Date.now(); docker("stop", "-t", "100", "boxtest-ann"); assert.ok(Date.now() - t < 60_000); assert.equal(docker("inspect", "-f", "{{.State.ExitCode}}", "boxtest-ann"), "0");
  docker("start", "boxtest-ann"); await until("the page again", () => ann("hello")); console.log("ok");
} catch (e) { for (const n of ["ann", "bob"]) try { console.error(docker("logs", "--tail", "60", `boxtest-${n}`)); } catch {} throw e; }
finally { for (const n of ["ann", "bob"]) try { docker("rm", "-f", `boxtest-${n}`); } catch {} for (const n of ["ann", "bob"]) try { docker("network", "rm", `boxtest-${n}`); } catch {} }
