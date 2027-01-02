// Runs programs: once, or kept running.
import { constants } from "node:buffer";
import { spawn } from "node:child_process";
import { connect, createServer } from "node:net";
import { createInterface } from "node:readline";

export const freePort = () => new Promise((resolve, reject) => { const s = createServer().once("error", reject).listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
/** Waits until something listens on a loopback port, for some seconds at most. */
export async function listening(port) { for (let i = 0; i < 100; i++) { if (await new Promise((r) => { const s = connect(port, "127.0.0.1", () => { s.destroy(); r(true); }).on("error", () => r(false)); })) return; await new Promise((r) => setTimeout(r, 50)); } }

/** RUN_AS=uid:gid: whom the programs run as when this one is root. */
export function runAs(env = process.env) {
  const [uid, gid] = (env.RUN_AS ?? "").split(":").map(Number);
  return uid > 0 && process.getuid?.() === 0 ? { uid, gid: gid || uid } : {};
}

/**
 * Runs a program to its end: { code, out, err }. Never throws for its exit code. Throws when it was stopped by `signal`, once it has
 * really ended, or when it says more than `most`: as much as one string holds, unless told.
 */
export function run(program, args, { env = {}, cwd, input, as = {}, onLine, signal, most = constants.MAX_STRING_LENGTH } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { cwd, env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "pipe"], signal, ...as });
    let out = "", err = "", rest = "", wrong = null;
    child.stdout.setEncoding("utf8").on("data", (d) => {
      if (wrong) return; if (out.length + rest.length + d.length > most) { wrong = Object.assign(new Error("It is too much to read at once."), { kind: "much" }); child.kill(); return; }
      if (!onLine) { out += d; return; } if (!d.includes("\n")) { rest += d; return; }
      const lines = (rest + d).split("\n"); rest = lines.pop(); lines.forEach(onLine);
    });
    child.stderr.setEncoding("utf8").on("data", (d) => { err = (err + d).slice(-20000); });
    child.on("error", (e) => { if (e.name === "AbortError") wrong = e; else reject(e); });
    child.on("close", (code, sig) => { if (wrong) { reject(wrong); return; } if (rest && onLine) onLine(rest); resolve({ code: code ?? 128, signal: sig, out, err }); });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

// However this program ends, by a fault too, what it kept running ends with it.
const running = new Set();
process.on("exit", () => { for (const child of running) try { process.kill(-child.pid, "SIGKILL"); } catch {} });

/**
 * A program kept running while wanted. `after(code)` says what an exit means:
 * "again" (at once), "retry" (after a wait that grows) or "stay" (leave it).
 * It leads a process group, ended with it, so what it started does not outlive it.
 */
export class Kept {
  constructor(name, { command, after = () => "retry", log = () => {}, grace = 60_000 }) {
    Object.assign(this, { name, command, after, log, grace, wanted: false, child: null, wait: 1000, lines: [], lastExit: null });
  }
  get running() { return !!this.child; }
  start() { this.wanted = true; this.lastExit = null; if (!this.child && !this.timer) this.#spawn(); }
  #note(text) { for (const line of String(text).split("\n")) if (line) { this.lines.push(line); this.log(`${this.name}: ${line}`); } this.lines.splice(0, this.lines.length - 500); }
  #spawn() {
    this.timer = null;
    const { program, args = [], ...options } = this.command();
    const began = this.began = Date.now();
    const child = this.child = spawn(program, args, { stdio: ["ignore", "pipe", "pipe"], detached: true, ...options, env: { ...process.env, ...options.env } }); if (child.pid) running.add(child);
    // Whole lines only: output arrives in pieces of any size.
    for (const stream of [child.stdout, child.stderr]) createInterface({ input: stream }).on("line", (line) => this.#note(line));
    let ended = false, left; this.gone = new Promise((r) => { left = r; });
    const end = (code) => {
      if (ended) return; ended = true;
      this.#signal(child, "SIGKILL", true); running.delete(child);
      this.child = null; this.lastExit = code; left();
      if (!this.wanted) return;
      const next = this.after(code);
      if (next === "stay") { this.wanted = false; return; }
      if (Date.now() - began > 60_000) this.wait = 1000;
      this.timer = setTimeout(() => this.wanted ? this.#spawn() : (this.timer = null), next === "again" ? 0 : this.wait);
      if (next !== "again") this.wait = Math.min(this.wait * 2, 60_000);
    };
    child.on("error", (e) => { this.#note(e.message); end(127); });
    child.on("exit", (code) => end(code ?? 128));
  }
  #signal(child, signal, all) { if (child.pid) try { process.kill(all ? -child.pid : child.pid, signal); } catch {} }
  async stop() {
    this.wanted = false; clearTimeout(this.timer); this.timer = null;
    const child = this.child;
    if (!child) return;
    const { gone } = this;
    this.#signal(child, "SIGTERM", false);
    const kill = setTimeout(() => this.#signal(child, "SIGKILL", true), this.grace);
    await gone; clearTimeout(kill);
  }
}
