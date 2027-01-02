// A box whose backups remember a file that was deleted and one that was changed, for the tests of getting one back.
import { after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Box } from "../src/box.mjs";
import { serve } from "../src/server.mjs";

export const root = realpathSync(mkdtempSync(join(tmpdir(), "back-"))), docs = join(root, "Documents"), desk = join(root, "Desk"), dialog = join(root, "dialog"), disk = join(root, "disk"), boxes = [];
export const odd = "7 [a]*$HOME é.jpg", says = (text) => { writeFileSync(dialog, `#!/bin/sh\n${text}\n`); chmodSync(dialog, 0o755); };
export async function make(name, folders, more = {}) {
  const box = new Box({ data: join(root, name), apps: join(root, "none"), disk, folders, browse: root, chooser: () => [dialog], local: true, withNode: false, webPort: 9, log: () => {}, reach: async () => "http://127.0.0.1:9", ...more }); await box.start(); clearInterval(box.timer); clearTimeout(box.soon);
  const page = serve(box); await new Promise((r) => page.listen(0, "127.0.0.1", r)); boxes.push({ box, page }); const url = `http://127.0.0.1:${page.address().port}`;
  const call = async (what, args = {}) => { const r = await fetch(`${url}/api/${what}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(args) }); return { status: r.status, ...(await r.json()) }; };
  const idle = async () => { for (let i = 0; i < 600 && (await call("status")).busy; i++) await new Promise((r) => setTimeout(r, 50)); const { last } = await call("status"); assert.equal(last.ok, true, last.error); };
  const got = async (args) => { const r = await call("getBack", args); if (r.error) return r; for (let i = 0; i < 400; i++) { const { back } = await call("status"); if (!back || !["asking", "getting"].includes(back.state)) return back; await new Promise((r) => setTimeout(r, 25)); } };
  return { box, url, call, idle, got };
}
export let ann, db, key;
/** Three backups: the tax is only in the first, the letter was changed after it. */
export async function past() {
  for (const d of [join(docs, "Taxes/2026"), desk, disk]) mkdirSync(d, { recursive: true });
  writeFileSync(join(docs, "Taxes/2026/Tax.pdf"), "the tax"); writeFileSync(join(docs, "letter.txt"), "first words"); writeFileSync(join(docs, odd), "odd"); writeFileSync(join(docs, ".hidden"), "h");
  db = new DatabaseSync(join(docs, "notes.db")); db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE t(x); INSERT INTO t VALUES('in the log only')");
  ann = await make("ann", [docs]); await ann.call("enter"); key = (await ann.call("makeKey")).key; await ann.call("confirmKey", { end: key.split(" ").slice(-2).join(" ") }); await ann.call("useDisk");
  await ann.call("backUp"); await ann.idle(); rmSync(join(docs, "Taxes/2026/Tax.pdf")); writeFileSync(join(docs, "letter.txt"), "second words, longer"); await ann.call("backUp"); await ann.idle(); await ann.call("backUp"); await ann.idle();
}
after(async () => { db.close(); for (const { box, page } of boxes) { await box.stop(); page.closeAllConnections(); page.close(); } rmSync(root, { recursive: true, force: true }); });
