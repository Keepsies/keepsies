// The Lattice node, its miner and Hearth's seller, run beside each other on one root.
import { chownSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { join } from "node:path";
import { Kept, run } from "./process.mjs";
import { readJSON, writeFile, writeJSON } from "./files.mjs";

export const NODE_PORT = Number(process.env.NODE_PORT ?? 8090); // the operator listener, loopback only
export const PUBLIC_READ = Number(process.env.PUBLIC_READ ?? 8082); // what this box reads the chains and sends its transactions through

export class Node {
  constructor({ root, home, settings, as = {}, log = () => {}, programs = {} }) {
    Object.assign(this, { root, home, settings, as, log });
    this.programs = { lattice: "lattice", hearth: "hearth", miner: process.env.BOX_MINER ?? "lattice", gpuWorker: process.env.BOX_GPU_WORKER ?? "/usr/local/bin/lattice-miner-gpu", ...programs };
    const command = (program, args, env = {}) => ({ program, args, cwd: root, env: { HOME: home, ...env }, ...as });
    // 75: asked to restart. 0: stopped by its operator. 78: its settings are wrong, and stay so.
    this.node = new Kept("node", { log, grace: 90_000, after: (code) => ({ 75: "again", 0: "stay", 78: "stay" })[code] ?? "retry", command: () => { this.#configure(); return command(this.programs.lattice, ["up", "--root", root]); } });
    this.miner = new Kept("miner", { log, grace: 60_000, command: () => {
      const args = this.programs.miner === "lattice" ? ["mine", "run", "--root", root]
        : ["run", "--node", `http://127.0.0.1:${NODE_PORT}`, "--token-file", join(root, "box.token"), "--config", join(root, "miner.json")];
      return command("nice", ["-n", "19", this.programs.miner === "lattice" ? this.programs.lattice : this.programs.miner, ...args]);
    } });
    this.seller = new Kept("hearth", { log: (line) => { log(line); this.#announce(line); }, grace: 60_000,
      // It ends by itself once it has closed and served what was paid for.
      after: (code) => { if (code === 0 && settings.value.hosting.state === "closing") { settings.change((s) => { s.hosting.state = "off"; }); this.node.running && this.restart(); return "stay"; } return "retry"; },
      command: () => command(this.programs.hearth, ["sell", "--root", root, "--public", "--price", String(settings.value.hosting.price), "--resume"]) });
  }
  #own(path) { if (this.as.uid) chownSync(path, this.as.uid, this.as.gid); }
  #write(name, value) { const file = join(this.root, name); writeJSON(file, value, 0o600); this.#own(file); }
  /** Makes the root once, with a token for the node's own dashboard. */
  async prepare() {
    for (const d of [this.root, this.home]) { mkdirSync(d, { recursive: true }); this.#own(d); }
    if (!existsSync(join(this.root, "lattice.json"))) {
      const r = await run(this.programs.lattice, ["init", "--root", this.root], { cwd: this.root, env: { HOME: this.home }, as: this.as });
      if (r.code !== 0) throw new Error(`lattice init: ${r.err.trim() || r.out.trim()}`);
    }
    if (!this.settings.value.nodeToken) this.settings.change((s) => { s.nodeToken = randomBytes(32).toString("hex"); });
    // Nothing of an earlier container still runs, but its pid may be reused here.
    for (const f of ["run/mine.pid", "run/mine-coordinator.pid"]) rmSync(join(this.root, f), { force: true });
  }
  /** This box's own settings layer. The dashboard and `lattice config set` write a later one, which wins. */
  #configure() {
    const { hosting, nodeToken, offer: { web } } = this.settings.value, at = (web?.on && web.at) || (hosting.state !== "off" && hosting.url);
    const dir = join(this.root, "config.d"); mkdirSync(dir, { recursive: true }); this.#own(dir);
    this.#write("config.d/00-box.json", {
      // Ports of its own, where another node already has the usual ones.
      ...(process.env.NODE_LISTEN && { listen: Number(process.env.NODE_LISTEN) }), ...(process.env.NODE_RPC && { rpc: Number(process.env.NODE_RPC) }),
      operatorListen: `127.0.0.1:${NODE_PORT}`, operatorTokens: "operator-tokens.json", state: "recent",
      publicRead: PUBLIC_READ, publicSubmit: true, // Where its public files are found: Kademlia gives this address to those that look for one.
      ...(at ? { publicReadURL: at } : {}),
    });
    writeFile(join(this.root, "box.token"), nodeToken); this.#own(join(this.root, "box.token"));
    const tokens = readJSON(join(this.root, "operator-tokens.json"), []), sha256 = createHash("sha256").update(nodeToken).digest("hex");
    if (!tokens.some((t) => t.sha256 === sha256)) this.#write("operator-tokens.json", [...tokens.filter((t) => t.name !== "box"), { name: "box", sha256, role: "admin" }]);
  }
  /** Hearth's tunnel has a new address at each start, and asks for the node to announce it. */
  #announce(line) {
    const url = /config set publicReadURL=(https:\/\/[\w.-]+)/.exec(line)?.[1];
    if (url && url !== this.settings.value.hosting.url) { this.settings.change((s) => { s.hosting.url = url; }); this.restart(); }
  }
  async restart() { await this.node.stop(); if (!this.over) this.node.start(); }
  async #get(path) {
    const r = await fetch(`http://127.0.0.1:${NODE_PORT}${path}`, { headers: { authorization: `Bearer ${this.settings.value.nodeToken}` }, signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(`the node answered ${r.status}`);
    return r.json();
  }
  /** The chains the node hosts: [{ path, height, best, synced }]. Empty while it does not answer. */
  async chains() {
    try {
      const { chains } = await this.#get("/hosted-chains");
      const paths = ["Nexus", ...chains];
      return await Promise.all(paths.map(async (path) => {
        const s = await this.#get(`/status?chainPath=${encodeURIComponent(path)}`);
        return { path, height: Number(s.height ?? 0), best: Number(s.bestHeaderHeight ?? 0), synced: !!s.sync?.synced };
      }));
    } catch { return []; }
  }
  /** Hosts the chains this box needs, once it runs and does not. */
  async join(chains, paths) {
    if (chains.length) for (const path of paths.filter((p) => !chains.some((c) => c.path === p))) {
      const r = await run(this.programs.lattice, ["child", "host", path, "--root", this.root], { cwd: this.root, env: { HOME: this.home }, as: this.as });
      if (r.code !== 0) this.log(`hosting ${path}: ${(r.err || r.out).trim().slice(-300)}`);
    }
  }
  async newAddress() {
    const file = join(this.root, "wallet.json");
    if (!existsSync(file)) {
      const r = await run(this.programs.lattice, ["key", "generate", "--out", file], { cwd: this.root, env: { HOME: this.home }, as: this.as });
      if (r.code !== 0) throw new Error(`lattice key generate: ${r.err.trim()}`);
    }
    return JSON.parse(readFileSync(file, "utf8")).address;
  }
  /**
   * Mines while it may. Every chain the node hosts is paid to the address, or to its own in `to`; one left out would burn its reward.
   * earn: { chain, threads, address }, what this machine needs of a chain itself: coin its backup is short of, or a name. It then mines also with the switch off; whoever asks says when.
   */
  async mine(allowed, chains, to = {}, earn = null) {
    const { mining } = this.settings.value, own = mining.on && allowed && mining.address, { address, threads, gpu } = own ? mining : { address: (mining.on && mining.address) || earn?.address, threads: earn?.threads, gpu: false };
    if (!(own || earn && chains.find((c) => c.path === earn.chain)?.synced) || !this.node.running || !chains[0]?.synced) { if (this.miner.wanted) await this.miner.stop(); return; }
    // The miner stops at the end of a batch. This is some seconds, at about 10 MH/s a thread or 1 GH/s a card.
    const next = { worker: gpu ? this.programs.gpuWorker : "cpu", workers: gpu ? 1 : threads, batchSize: gpu ? 2_000_000_000 : 50_000_000, recipients: Object.fromEntries(chains.map((c) => [c.path, to[c.path] ?? address])) };
    const file = join(this.root, "miner.json"), old = readJSON(file, {});
    if (["worker", "workers", "batchSize", "recipients"].some((k) => JSON.stringify(old[k]) !== JSON.stringify(next[k]))) {
      const changed = ["worker", "workers", "recipients"].some((k) => JSON.stringify(old[k]) !== JSON.stringify(next[k])); // one miner reads whom it pays again only after the next block
      this.#write("miner.json", { ...old, ...next });
      if (changed && this.miner.wanted) await this.miner.stop();
    }
    if (!this.miner.wanted) this.miner.start();
  }
  async host(on, price) {
    const s = this.settings.value.hosting;
    if (on) {
      this.settings.change((x) => { x.hosting.state = "on"; x.hosting.price = price; });
      await this.seller.stop();
      if (s.state === "off") await this.restart();
      // Turning it on is the operator's word: a closed offer opens again.
      rmSync(join(this.root, "hearth/closing"), { force: true });
      this.seller.start();
    } else if (s.state === "on") {
      const r = await run(this.programs.hearth, ["stop", "--root", this.root], { cwd: this.root, env: { HOME: this.home }, as: this.as });
      if (r.code !== 0) throw new Error(`Hearth could not close your offer: ${(r.err || r.out).trim().slice(-300)}`);
      this.settings.change((x) => { x.hosting.state = "closing"; });
    }
  }
  async stop() { this.over = true; await Promise.all([this.miner.stop(), this.seller.stop()]); await this.node.stop(); }
}
