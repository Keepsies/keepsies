// A person's machines are those that hold the same key. Nothing else joins them: each works out, from the key and a
// machine's number, the door that machine answers at, and shows the token only a holder of the key can make.
import { homeKey, setToken } from "./identity.mjs";

const SLOTS = 8, WAIT = 8000;

export class Machines {
  /** `reach(n, key)` gives the address machine n of that key answers at, from here. */
  constructor({ settings, reach, log = () => {} }) { Object.assign(this, { settings, reach, log }); }
  get key() { const s = this.settings.value; return s.keyConfirmed ? s.recoveryKey : null; }
  get n() { return this.settings.value.machine ?? 0; }
  get token() { return this.key && setToken(this.key); }
  /** Those known, this one among them, by number. */
  list() { const s = this.settings.value; return this.key ? { ...(s.machines ?? {}), [this.n]: { name: s.boxName } } : {}; }
  /** Asks machine n of a key, which answers only a holder of it. Null when it does not answer. */
  async ask(n, call, args = {}, key = this.key) {
    try {
      const r = await fetch(`${await this.reach(n, key)}/api/${call}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${setToken(key)}` }, body: JSON.stringify(args), signal: AbortSignal.timeout(WAIT) });
      return r.ok ? await r.json() : null;
    } catch { return null; }
  }
  /** The machines of a key that answer now, and all they know of. */
  async lookFor(key) {
    const found = {};
    await Promise.all(Array.from({ length: SLOTS }, async (_, n) => { const a = await this.ask(n, "machines", {}, key); if (a) Object.assign(found, a.machines); }));
    return found;
  }
  /** Tells each what this one knows and learns what it knows: a machine that was off hears of a new one from any other. */
  async sync() {
    if (!this.key) return;
    const mine = this.list();
    await Promise.all(Object.keys(mine).filter((n) => Number(n) !== this.n).map(async (n) => { const a = await this.ask(Number(n), "machines", { machines: mine }); if (a) this.learn(a.machines); }));
  }
  learn(machines) {
    const known = this.list(), news = Object.entries(machines ?? {}).filter(([n, m]) => /^\d{1,3}$/.test(n) && Number(n) !== this.n && typeof m?.name === "string" && known[n]?.name !== m.name);
    if (news.length) this.settings.change((s) => { s.machines ??= {}; for (const [n, m] of news) s.machines[n] = { name: m.name.slice(0, 60) }; });
  }
}
export { homeKey };
