// Connects friends' boxes straight to each other from behind their routers,
// encrypted, with iroh's dumbpipe: no VPN, no forwarded port. A box is known by
// its key, so its ticket goes on working when its address changes.
import { randomBytes } from "node:crypto";
import { Kept, freePort } from "./process.mjs";

export class Door {
  constructor({ settings, program = "dumbpipe", as = {}, log = () => {} }) { Object.assign(this, { settings, program, as, log, ticket: null, out: new Map() }); }
  #kept(name, args, secret, log) { return new Kept(name, { grace: 3000, log, command: () => ({ program: this.program, args, env: { IROH_SECRET: secret }, ...this.as }) }); }
  /** Lets friends in to this box's own port for them, and nothing else. */
  open(port) {
    if (!this.settings.value.doorSecret) this.settings.change((s) => { s.doorSecret = randomBytes(32).toString("hex"); });
    // Its ticket holds a key, and lets nobody read anything without a password; still not for the log.
    this.listener = this.#kept("door", ["listen-tcp", "-v", "--host", `127.0.0.1:${port}`], this.settings.value.doorSecret, (line) => {
      const ticket = /dumbpipe connect-tcp (\w{40,})/.exec(line)?.[1];
      if (ticket) this.ticket = ticket; else this.log(line);
    });
    this.listener.start();
  }
  /** Keeps a way out to each place that has a door. */
  async sync(places) {
    const wanted = new Map(places.filter((p) => p.door).map((p) => [p.id, p.door]));
    for (const [id, o] of this.out) if (wanted.get(id) !== o.door) { this.out.delete(id); await o.kept.stop(); }
    for (const [id, door] of wanted) if (!this.out.has(id)) {
      const port = await freePort(), kept = this.#kept("way out", ["connect-tcp", "--addr", `127.0.0.1:${port}`, door], randomBytes(32).toString("hex"), this.log);
      this.out.set(id, { door, port, kept }); kept.start();
    }
  }
  /** Where a place answers, from here. */
  url(place) { return place.door ? `http://127.0.0.1:${this.out.get(place.id)?.port ?? 9}/${place.user}/` : place.url; }
  async stop() { await Promise.all([this.listener, ...[...this.out.values()].map((o) => o.kept)].map((k) => k?.stop())); }
}
