// Connects owners' and keepers' boxes straight to each other from behind their routers,
// encrypted, with iroh's dumbpipe: no VPN, no forwarded port. A box is known by
// its key, so its ticket goes on working when its address changes.
import { randomBytes } from "node:crypto";
import { Kept, freePort, listening, run } from "./process.mjs";

export class Door {
  constructor({ settings, program = "dumbpipe", as = {}, log = () => {} }) { Object.assign(this, { settings, program, as, log, ticket: null, out: new Map() }); }
  #kept(name, args, secret, log) { return new Kept(name, { grace: 3000, log, command: () => ({ program: this.program, args, env: { IROH_SECRET: secret }, ...this.as }) }); }
  /** Lets others in to the port this box keeps for them on, and nothing else. */
  open(port, secret) {
    if (!secret && !this.settings.value.doorSecret) this.settings.change((s) => { s.doorSecret = randomBytes(32).toString("hex"); });
    // Its ticket holds a key, and lets nobody read anything without a password; still not for the log.
    this.listener = this.#kept("door", ["listen-tcp", "-v", "--host", `127.0.0.1:${port}`], secret ?? this.settings.value.doorSecret, (line) => {
      const ticket = /dumbpipe connect-tcp (\w{40,})/.exec(line)?.[1];
      if (ticket) this.ticket = ticket; else this.log(line);
    });
    this.listener.start();
  }
  /** Where a keeper answers, from here: its own address, or a way out to its door, kept open. */
  async way(at) {
    if (/^https?:/.test(at)) return at;
    if (!this.out.has(at)) {
      const made = freePort().then(async (port) => { const kept = this.#kept("way out", ["connect-tcp", "--addr", `127.0.0.1:${port}`, at], randomBytes(32).toString("hex"), this.log); kept.start(); await listening(port); return { port, kept }; });
      this.out.set(at, made); made.catch(() => this.out.delete(at));
    }
    return `http://127.0.0.1:${(await this.out.get(at)).port}`;
  }
  /** The ticket of whoever listens with a key, worked out from the key alone. */
  async ticketOf(secret) { return (await run(this.program, ["generate-ticket"], { env: { IROH_SECRET: secret }, as: this.as })).out.trim(); }
  /** Closes every way out but these. */
  only(ats) { for (const [at, made] of this.out) if (!ats.includes(at)) { this.out.delete(at); made.then((o) => o.kept.stop()); } }
  async stop() { const out = await Promise.all(this.out.values()); await Promise.all([this.listener, ...out.map((o) => o.kept)].map((k) => k?.stop())); }
}
