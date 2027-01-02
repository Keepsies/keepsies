// Trouble in a window of the machine's own, for an owner who gave no address and does not look at the page.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Box } from "../src/box.mjs";
import { serve } from "../src/server.mjs";

const root = mkdtempSync(join(tmpdir(), "screen-")), shown = join(root, "shown"), answer = join(root, "answer"), program = join(root, "window"), boxes = [], DAY = 86400e3;
writeFileSync(program, `#!/bin/sh\nprintf '%s|' "$@" >> "${shown}"\nwhile [ ! -e "${answer}" ]; do sleep 0.05; done\nread c < "${answer}"; rm "${answer}"; exit $c\n`); chmodSync(program, 0o755);
const windows = () => (existsSync(shown) ? readFileSync(shown, "utf8") : ""), until = async (is) => { for (let i = 0; i < 200 && !is(); i++) await new Promise((r) => setTimeout(r, 25)); assert.ok(is()); };
const opens = async (b) => { rmSync(shown, { force: true }); await b.tick(); await until(windows); return windows(); };
const quiet = async (b) => { rmSync(shown, { force: true }); await b.tick(); await new Promise((r) => setTimeout(r, 200)); assert.equal(windows(), ""); };
const answers = async (b, code = 0) => { writeFileSync(answer, `${code}\n`); await until(() => !b.alerting); };
async function make(trouble, more) {
  const box = new Box({ data: join(root, "box"), apps: join(root, "none"), local: true, withNode: false, webPort: 9, log: () => {}, reach: async () => "http://127.0.0.1:9", screen: (title, text) => [program, title, text], ...more }); await box.start(); clearInterval(box.timer); clearTimeout(box.soon);
  box.backup.issues = () => trouble; box.storage.issues = () => []; const page = serve(box); await new Promise((r) => page.listen(0, "127.0.0.1", r)); boxes.push({ box, page });
  return { box, call: async (what, args = {}) => (await fetch(`http://127.0.0.1:${page.address().port}/api/${what}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(args) })).json() };
}
after(async () => { for (const { box, page } of boxes) { await box.stop(); page.closeAllConnections(); page.close(); } rmSync(root, { recursive: true, force: true }); });

test("trouble opens a window; nothing waits for its answer, and it counts as told only once answered, also over a restart", async () => {
  const trouble = [{ key: "a", text: 'The disk "x" is $(full)' }], first = await make(trouble), { box } = first;
  assert.equal(await opens(box), 'Acorndrop on My machine|The disk "x" is $(full)\n\nNothing was changed in your own files.|'); await quiet(box); assert.equal((await first.call("status")).alerts.error, null);
  await box.stop(); const next = await make(trouble), b = next.box; await opens(b); await answers(b); await quiet(b);
  b.state.change((s) => { s.alerts.a.told -= 8 * DAY; }); await opens(b); // the same again after a while
  trouble[0].text = "It is 6 by now"; await quiet(b); assert.ok(b.showing, "a number that changes opens no other");
  trouble.push({ key: "b", text: "And worse" }); assert.match(await opens(b), /6 by now.*And worse/s);
  trouble.length = 0; await b.tick(); await until(() => !b.alerting); await quiet(b); // solved while it was open
  trouble.push({ key: "c", text: "Away", patient: true }); await quiet(b); b.state.change((s) => { s.alerts.c.since -= 2 * DAY; }); assert.match(await opens(b), /Away/);
  await answers(b, 1); assert.match((await next.call("status")).alerts.error, /did not open/); await opens(b);
  assert.ok((await next.call("alerts", { kind: "ntfy", url: "" })).error); assert.equal((await next.call("alerts", { kind: "off" })).error, undefined); await until(() => !b.alerting); await quiet(b);
  trouble.push({ key: "d", text: "New" }); await quiet(b); await next.call("alerts", { kind: "screen" }); assert.match(await opens(b), /New/); await b.stop(); await until(() => !b.alerting);
});
test("a machine that can open no window says so, and keeps trouble on its page", async () => {
  const { box, call } = await make([{ key: "a", text: "x" }], { screen: null, data: join(root, "other") }); await quiet(box); assert.equal((await call("status")).alerts.screen, false); assert.ok((await call("alerts", { kind: "screen" })).error);
});
test("an answer that cannot be written down ends nothing, and a stop leaves no window", async () => {
  const data = join(root, "full"), said = [], trouble = [{ key: "a", text: "x" }], { box } = await make(trouble, { data, log: (x) => said.push(x) }); await opens(box); await quiet(box);
  const { change } = box.state; box.state.change = () => { throw new Error("no space left"); }; await answers(box); await until(() => said.some((x) => /no space left/.test(x))); await quiet(box); trouble.push({ key: "b", text: "The disk is full" }); assert.match(await opens(box), /The disk is full/); box.state.change = change; await answers(box); await quiet(box);
  trouble.push({ key: "c", text: "y" }); await opens(box); const says = said.length; await answers(box, 1); for (let i = 0; i < 3; i++) { await opens(box); await answers(box, 1); } assert.equal(said.length, says + 1, "said once");
  await opens(box); await box.stop(); await until(() => !box.alerting); rmSync(shown, { force: true }); await box.tick(); await new Promise((r) => setTimeout(r, 200)); assert.equal(windows(), "");
});
test("what was answered a moment ago is not new", async () => {
  const { box } = await make([{ key: "a", text: "x" }], { data: join(root, "moment") }); await opens(box); await answers(box); rmSync(shown, { force: true });
  await box.alert(box.state.value.alerts.a.told); assert.equal(box.showing ?? null, null);
});
test("what a program said is kept for who looks for it; the owner reads what it means", async () => {
  const { box, call } = await make([], { data: join(root, "raw") }); delete box.backup.issues; box.settings.change((s) => { s.keyConfirmed = true; s.places = [{ id: "d", kind: "disk", name: "Blue disk", path: join(root, "d") }]; });
  box.state.change((s) => { s.places.d = { error: { kind: "failed", raw: true, message: "Fatal: exit status 1", at: 1 } }; }); const s = await call("status");
  assert.match(s.safety.reasons.join(), /^The last backup at Blue disk stopped with an error\. It is tried again by itself\.$/); assert.equal(s.places[0].error.message, "Fatal: exit status 1");
  box.state.change((s) => { s.places.d.error = { kind: "unreachable", message: "Blue disk is not connected.", at: 1 }; }); assert.match((await call("status")).safety.reasons.join(), /Connect it, and the rest goes by itself/);
  const says = async (error, places = {}) => { box.state.change((s) => { s.places = { d: { error: { at: 1, ...error } }, ...places }; }); return (await call("status")).safety.reasons.join(); };
  assert.match(await says({ kind: "failed", raw: true, message: "ENOSPC: no space left on device, open '/x'" }), /own disk is full/); assert.match(await says({ kind: "full", message: "Blue disk is full." }), /make room on it/);
  for (const e of [{ kind: "failed", message: "Fatal: EOF" }, { kind: "much", message: "odd" }]) assert.match(await says(e), /stopped with an error/); assert.match(await says({ kind: "failed", raw: false, message: "The newest backup cannot be read." }), /newest/);
  box.settings.change((s) => { s.places.push({ id: "e", kind: "disk", name: "Red disk", path: join(root, "e") }); }); const old = Date.now() - 10 * DAY;
  box.state.change((s) => { s.places = { d: { saved: old }, e: { saved: Date.now() } }; }); assert.match((await call("status")).safety.reasons.join(), /Your backup at Red disk is newer/);
  box.state.change((s) => { s.places.e.saved = old; }); assert.match((await call("status")).safety.reasons.join(), /on this machine only/);
});
test("a backup that is no longer paid for is told once, with the days that were really paid", async () => {
  const { box } = await make([], { data: join(root, "paid") }), { storage } = box; delete storage.issues; box.settings.change((s) => { s.started = true; s.places = [{ id: "n", kind: "network", name: "The network" }]; });
  Object.assign(storage, { network: { left: () => ({ credit: 5, cost: 0.00001, blocks: 2 * 1440 + 9 }), spread: { keepers: () => [] } }, counted: { coin: 10 }, seen: {} });
  const says = () => storage.issues().map((x) => x.text).join(); assert.equal(says(), ""); storage.unpaid = true; assert.equal(says(), "", "nothing is there yet");
  box.state.change((s) => { s.places.n = { made: true }; }); assert.match(says(), /^In about 2 days your backup/); storage.unpaid = false; assert.equal(says(), ""); storage.network = null;
});
