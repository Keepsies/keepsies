import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { newKey } from "../src/words.mjs";
import { Kept } from "../src/process.mjs";
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (f) => { for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 50)); return f(); };
const shell = (script, options) => new Kept("t", { command: () => ({ program: "sh", args: ["-c", script] }), ...options });
test("nothing a stopped program started goes on working", async () => {
  const k = shell("sleep 300 & echo $!; wait"); k.start(); await until(() => k.lines.length);
  const pid = Number(k.lines[0]); assert.ok(alive(pid)); await k.stop(); assert.ok(await until(() => !alive(pid)));
});
test("a program that ignores the request is ended after its grace", async () => {
  const k = shell("trap '' TERM; echo up; while :; do sleep 1; done", { grace: 300 }); k.start(); await until(() => k.lines.length); await k.stop(); assert.equal(k.running, false);
});
test("whoever asks for the end hears of it, also two at once", async () => {
  const k = shell("echo up; sleep 300"); k.start(); await until(() => k.lines.length); const over = await Promise.race([Promise.all([k.stop(), k.stop()]).then(() => true), new Promise((r) => setTimeout(r, 5000, false))]); assert.ok(over); assert.equal(k.running, false);
});
test("an exit means what it says: again, or stay", async () => {
  let n = 0; const k = new Kept("t", { command: () => ({ program: "sh", args: ["-c", `exit ${n++ ? 0 : 75}`] }), after: (c) => c === 75 ? "again" : "stay" });
  k.start(); assert.ok(await until(() => n === 2 && !k.wanted)); assert.equal(k.lastExit, 0);
});
const SDK = join(process.env.HEARTH ?? "/usr/local/lib/node_modules/@hearthnet/hearth", "vendor/lattice-sdk.js"), skip = existsSync(SDK) ? false : "no Lattice SDK here";
const at = (file) => fileURLToPath(new URL(`../src/${file}`, import.meta.url)), among = (dir) => spawnSync("pgrep", ["-f", dir], { encoding: "utf8" }).stdout;
test("what was kept running ends with this program, also when that ends by a fault", async () => {
  const told = spawnSync(process.execPath, ["--input-type=module", "-e", `import { Kept } from ${JSON.stringify(at("process.mjs"))}; const k = new Kept("t", { command: () => ({ program: "sleep", args: ["300"] }) }); k.start(); console.log(k.child.pid); setTimeout(() => { throw new Error("a fault"); }, 100);`], { encoding: "utf8" });
  assert.match(told.stderr, /a fault/); const pid = Number(told.stdout); assert.ok(pid > 0); assert.ok(await until(() => !alive(pid)));
});
test("a machine told to stop while it starts leaves nothing running", { skip }, async () => {
  const data = mkdtempSync(join(tmpdir(), "stop-")), ids = Array.from({ length: 40 }, (_, i) => String(i).padStart(64, "a")); mkdirSync(join(data, "box"));
  writeFileSync(join(data, "box/settings.json"), JSON.stringify({ recoveryKey: newKey(), keyConfirmed: true }));
  writeFileSync(join(data, "keeper.json"), JSON.stringify({ accounts: Object.fromEntries(ids.map((id) => [id, { room: 1e9, rate: 1, answer: 1, hold: 1, proof: 1, address: "x", at: 1, billed: 0, received: 0, used: 0, since: 1, dry: null }])) }));
  const box = spawn(process.execPath, [at("main.mjs")], { env: { ...process.env, DATA: data, APPS: join(data, "none"), VOLUMES: join(data, "none"), DISK: join(data, "none"), NODE: "off", KEEP_PORT: "0", WEB_PORT: "0", PORT: "0", PAGE_HOST: "127.0.0.1" }, stdio: "ignore" }), ended = once(box, "exit");
  try { while (box.exitCode === null && !existsSync(join(data, "keep", ids[3]))) await new Promise((r) => setTimeout(r, 1)); assert.equal(box.exitCode, null, "it does start"); assert.ok(!existsSync(join(data, "keep", ids[39])), "it is still starting"); box.kill("SIGTERM"); assert.deepEqual(await ended, [0, null]); await new Promise((r) => setTimeout(r, 200)); assert.equal(among(data), ""); }
  finally { spawnSync("pkill", ["-f", data]); rmSync(data, { recursive: true, force: true }); }
});
