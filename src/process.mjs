// Runs programs: once, or kept running.
import { spawn } from "node:child_process";

/** RUN_AS=uid:gid: whom the programs run as when this one is root. */
export function runAs(env = process.env) {
  const [uid, gid] = (env.RUN_AS ?? "").split(":").map(Number);
  return uid > 0 && process.getuid?.() === 0 ? { uid, gid: gid || uid } : {};
}

/** Runs a program to its end: { code, out, err }. Never throws for its exit code. */
export function run(program, args, { env = {}, cwd, input, as = {}, onLine, signal } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { cwd, env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "pipe"], signal, ...as });
    let out = "", err = "", rest = "";
    child.stdout.setEncoding("utf8").on("data", (d) => {
      if (!onLine) { out += d; return; }
      const lines = (rest + d).split("\n"); rest = lines.pop(); lines.forEach(onLine);
    });
    child.stderr.setEncoding("utf8").on("data", (d) => { err = (err + d).slice(-20000); });
    child.on("error", reject);
    child.on("close", (code, sig) => { if (rest && onLine) onLine(rest); resolve({ code: code ?? 128, signal: sig, out, err }); });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

/**
 * A program kept running while wanted. `after(code)` says what an exit means:
 * "again" (at once), "retry" (after a wait that grows) or "stay" (leave it).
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
    const began = Date.now();
    const child = this.child = spawn(program, args, { stdio: ["ignore", "pipe", "pipe"], ...options, env: { ...process.env, ...options.env } });
    child.stdout.setEncoding("utf8").on("data", (d) => this.#note(d));
    child.stderr.setEncoding("utf8").on("data", (d) => this.#note(d));
    let ended = false;
    const end = (code) => {
      if (ended) return; ended = true;
      this.child = null; this.lastExit = code; this.ended?.();
      if (!this.wanted) return;
      const next = this.after(code);
      if (next === "stay") { this.wanted = false; return; }
      if (Date.now() - began > 60_000) this.wait = 1000;
      this.timer = setTimeout(() => this.wanted ? this.#spawn() : (this.timer = null), next === "again" ? 0 : this.wait);
      if (next !== "again") this.wait = Math.min(this.wait * 2, 60_000);
    };
    child.on("error", (e) => { this.#note(e.message); end(127); });
    child.on("close", (code) => end(code ?? 128));
  }
  async stop() {
    this.wanted = false; clearTimeout(this.timer); this.timer = null;
    const child = this.child;
    if (!child) return;
    const gone = new Promise((r) => { this.ended = r; });
    child.kill("SIGTERM");
    const kill = setTimeout(() => child.kill("SIGKILL"), this.grace);
    await gone; clearTimeout(kill);
  }
}
