// Machines as a browser sees them, without a node, on a network of stand-ins (town.mjs). For the tests that act through the page.
import { after } from "node:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Box } from "../src/box.mjs";
import { serve } from "../src/server.mjs";
import { Pinned } from "../src/pinned.mjs";
import { standIn, town } from "./town.mjs";
const HEARTH = process.env.HEARTH ?? "/usr/local/lib/node_modules/@hearthnet/hearth", SDK = join(HEARTH, "vendor/lattice-sdk.js"), sdk = existsSync(SDK) ? await import(SDK) : null, world = new Map(), ends = [];
export const root = mkdtempSync(join(tmpdir(), "box-")), boxes = [], net = town(root);
// In place of the tunnel: it says where it is reached, as cloudflared does, and stays.
export const tunnel = join(root, "tunnel"); writeFileSync(tunnel, "#!/bin/sh\necho \"INF |  https://quiet-river-7.trycloudflare.com  |\"\nexec sleep 600\n"); chmodSync(tunnel, 0o755);
// In place of the doors between a person's machines: where machine n of a key answers.
export const homes = new Map(), atHome = async (b) => { await b.box.home(); homes.set(`${b.box.settings.value.recoveryKey}/${b.box.machines.n}`, b.box.homeURL); };
export async function make(name, more = {}) {
  const apps = join(root, name, "apps"), disk = join(root, name, "disk"); mkdirSync(join(apps, "notes"), { recursive: true }); mkdirSync(disk, { recursive: true }); writeFileSync(join(apps, "notes/a.txt"), "remember");
  // In place of its node: one that holds and serves what it is told, as a node's operator API does.
  const node = sdk && await standIn(sdk, world, ends), said = [];
  const box = new Box({ data: join(root, name, "data"), apps, disk, webPort: 9, reach: async (n, key) => homes.get(`${key}/${n}`) ?? "http://127.0.0.1:9", ...more, programs: { cloudflared: tunnel }, withNode: false, log: (l) => said.push(l), ledger: { open: (more.net ?? net).open, every: 200, ...(node && { hearth: HEARTH, read: node.read, files: (sdk) => new Pinned({ url: node.url, authorization: "Bearer it", sdk }) }) } }); await box.start(); clearTimeout(box.soon);
  const page = serve(box), keep = box.storage.keeper.listener(), web = box.storage.web(); ends.push(() => { web.closeAllConnections(); web.close(); }); await Promise.all([page, keep, web].map((x) => new Promise((r) => x.listen(0, "127.0.0.1", r))));
  const url = `http://127.0.0.1:${page.address().port}`; let cookie = "";
  const call = async (path, args = {}, headers = {}) => { const r = await fetch(`${url}/api/${path}`, { method: "POST", headers: { "content-type": "application/json", cookie, ...headers }, body: JSON.stringify(args) }); if (r.headers.get("set-cookie")) cookie = r.headers.get("set-cookie").split(";")[0]; return { status: r.status, ...(await r.json()) }; };
  box.settings.change((s) => { s.backupHour = new Date().getHours(); }); // the nightly backup is a day away, whatever the time is now
  clearInterval(box.timer); clearTimeout(box.soon); // a test says when a box looks for work: one that did so by the clock while all is being stopped would wait a quarter of an hour for keepers that are gone
  boxes.push({ box, page, keep }); return { box, call, url, node, said, webURL: `http://127.0.0.1:${web.address().port}`, keepURL: `http://127.0.0.1:${keep.address().port}` };
}
export const settled = async (b) => { for (let i = 0; i < 400 && (await b.call("status")).busy; i++) await new Promise((r) => setTimeout(r, 50)); return b.call("status"); };
export { SDK, ends, sdk, world };
after(async () => { for (const f of ends) f(); await net.stop(); for (const b of boxes) { await b.box.stop(); for (const s of [b.page, b.keep]) { s.closeAllConnections(); s.close(); } } rmSync(root, { recursive: true, force: true }); });
