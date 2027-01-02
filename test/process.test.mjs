import { test } from "node:test";
import assert from "node:assert/strict";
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
