// Every number that is somebody's to decide does something when it is changed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHOICES, chosen, listed, start } from "../src/choices.mjs";
import { SETTINGS, STATE } from "../src/defaults.mjs";
import { Backup } from "../src/backup.mjs";
import { news } from "../src/alerts.mjs";
import { mayWork } from "../src/power.mjs";
import { Network, times } from "../src/network.mjs";
import { Spread } from "../src/spread.mjs";
import { Ledger, parseEntry } from "../src/ledger.mjs";
import { collect } from "../src/till.mjs";

const DAY = 86400e3, HOUR = 3600e3, held = (value) => ({ value, change(f) { return f(this.value); } });

test("each choice is in the settings a box starts with, is used, and refuses what makes no sense", () => {
  const code = readdirSync(new URL("../src", import.meta.url)).filter((f) => f.endsWith(".mjs") && f !== "choices.mjs").map((f) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8")).join("\n");
  const names = Object.values(CHOICES).flatMap(Object.keys); assert.equal(new Set(names).size, names.length, "no two alike");
  for (const [group, all] of Object.entries(CHOICES)) for (const [k, [value, , least, most]] of Object.entries(all)) {
    assert.equal((group === "keeper" ? SETTINGS.offer : SETTINGS)[k], value, k); assert.match(code, new RegExp(`\\b${k}\\b`), `${k} is used`);
    assert.deepEqual(chosen(group, { [k]: least }), { [k]: least }); for (const bad of [least - 1, most * 2 + 1, NaN, null, "5"]) assert.throws(() => chosen(group, { [k]: bad }), /at least/, `${k} ${bad}`);
  }
  assert.deepEqual(chosen("alerts", { tellAgain: 3, recoveryKey: "x" }), { tellAgain: 3 }, "and nothing else gets in"); assert.throws(() => chosen("constructor", {})); assert.throws(() => chosen("alerts", { tellAgain: 1.5 })); assert.deepEqual(chosen("power", { switchHours: 1.5 }), { switchHours: 1.5 });
  const page = listed({ ...SETTINGS, ahead: 40, offer: { on: true } }); assert.equal(page.network[0].value, 40); assert.equal(page.keeper.find((c) => c.name === "collect").value, 10, "one from before has what it did");
});
test("an owner decides over how many boxes a file goes and how many may be lost", async () => {
  assert.equal(times(25), 2.5); assert.equal(times(25, 25, 5), 5); assert.equal(times(25, 6, 2), 2);
  const keepers = Array.from({ length: 12 }, (_, i) => ({ id: `k${i}`, url: `http://k${i}/` })), s = new Spread({ seal: "s", keepers: () => keepers }); const net = new Network({ ledger: {}, recoveryKey: "K", state: held({ members: {}, disputes: {}, dropped: {} }), bytes: 1e6, wanted: 6, stretch: 3 });
  assert.equal(net.times(12), 3); assert.deepEqual([net.spread.wanted, net.spread.stretch], [6, 3]); net.stretch = 2; assert.equal(net.times(12), 2, "from then on");
  const { default: http } = await import("node:http"), kept = new Map(), server = http.createServer(async (req, res) => { const all = []; for await (const b of req) all.push(b); if (req.method === "POST") { kept.set(req.url, Buffer.concat(all)); return res.end(); } if (!kept.has(req.url)) return res.writeHead(404).end(); res.end(kept.get(req.url)); }).listen(0, "127.0.0.1"); await new Promise((r) => server.once("listening", r));
  for (const k of keepers) k.url = `http://127.0.0.1:${server.address().port}/${k.id}/`; Object.assign(s, { wanted: 6, stretch: 3 });
  const body = randomBytes(5000), name = createHash("sha256").update(body).digest("hex"); assert.equal(await s.put("data", name, body), 6); const b = [...kept.values()][0]; assert.deepEqual([b[33], b[34]], [2, 6], "2 of 6 bring it back");
  // One stored so comes back whatever is chosen later.
  Object.assign(s, { wanted: 25, stretch: 2.5 }); for (const path of [...kept.keys()].slice(0, 4)) kept.delete(path); assert.deepEqual(await s.get("data", name), body); server.close(); server.closeAllConnections();
});
test("a keeper names its price for a proof, an owner the most it takes, and both sign it", async () => {
  const entry = (o) => parseEntry("k", JSON.stringify({ at: "http://x", rate: 1, free: 1, ...o })); assert.equal(entry({}).proof, 10); assert.equal(entry({ proof: 50 }).proof, 50); assert.equal(entry({ proof: 0 }), null);
  const net = (o) => new Network({ ledger: { day: 1440 }, recoveryKey: "K", state: held({ members: {}, disputes: {}, dropped: {} }), bytes: 1e6, ...o }), e = { id: "k", burned: 1, late: 0, broken: 0, answer: 60, hold: 20160 };
  assert.ok(net().suits({ ...e, proof: 20 })); assert.ok(!net().suits({ ...e, proof: 21 })); assert.ok(net({ proofMost: 50 }).suits({ ...e, proof: 50 }));
  const bodies = [], l = Object.assign(new Ledger(), { market: "m", address: "HOST", fee: 1n, day: 1440, height: async () => 100, tx: { recordsBody: (x) => x }, sdk: { signTransactionBody: (b) => { bodies.push(b); return { publicKey: "", signature: "" }; }, addressFromMultikey: () => "HOST", verifyPreimage: () => true, transactionSigningPreimage: () => "", encodeTransactionBody: () => ({}) } });
  const t = { owner: "A", nonce: 0, old: null, height: 100, fee: 30 }, w = { root: "r", files: 1, hold: 20160, answer: 60 }, s = await l.signRoot({ ...t, ...w, pay: 50 });
  assert.equal(s.value.split(" ")[4], "50"); assert.equal(bodies[0].fee, 30n, "the owner pays the fee, and says how much"); assert.ok(l.accepts("HOST", t, s, { ...w, pay: 50 })); assert.ok(!l.accepts("HOST", t, s, { ...w, pay: 20 }));
});
test("a keeper decides when to fetch what it earned", async () => {
  const run = async (offer) => { let n = 0; const a = { store: 100 / 1440, serve: 0, billed: 0, at: 0, since: 0, received: 1e6 }, accounts = { a }, k = { height: 0, offer, accounts, state: { value: { accounts }, change(f) { f(this.value); } }, log: () => {}, money: { sent: async () => n, collect: async () => { n++; } } }; for (let d = 0; d < 30; d++) { k.height += 1440; await collect(k, "me"); } return n; };
  assert.equal(await run(start("keeper")), 4); assert.equal(await run({ collect: 500, every: 1440 }), 6); assert.equal(await run({ collect: 10, every: 15 * 1440 }), 2);
});
test("an owner decides how often to back up, check and practise, and when to be told", () => {
  const root = mkdtempSync(join(tmpdir(), "c-")), dirs = Object.fromEntries(["apps", "staging", "cache", "restore", "drill"].map((d) => [d, join(root, d)]));
  const now = new Date(2026, 5, 10, 12).getTime(), box = (o, p = {}, st = {}) => new Backup({ dirs, settings: held({ ...SETTINGS, started: true, keyConfirmed: true, places: [{ id: "n", kind: "network", name: "The network" }], ...o }), state: held({ ...structuredClone(STATE), ...st, places: { n: p } }) });
  const did = (days, o) => { const at = now - days * DAY; return box(o, { saved: at, checked: now, practised: now }, { tried: at }).due(now)?.what; };
  assert.equal(did(1.5), "backup"); assert.equal(did(1.5, { backupEvery: 3 }), undefined); assert.equal(did(3.5, { backupEvery: 3 }), "backup"); assert.equal(did(0.2), undefined);
  const looks = (o, ago) => box(o, { saved: now, checked: now - ago * DAY, practised: now - ago * DAY }, { tried: now }).due(now)?.what;
  assert.equal(looks({}, 5), undefined); assert.equal(looks({ checkDays: 4 }, 5), "check"); assert.equal(looks({ practiseDays: 4 }, 5), "practise"); assert.equal(looks({ checkDays: 90, practiseDays: 90 }, 60), undefined);
  const late = (o, days) => box(o, { saved: now - days * DAY }).issues(now).length; assert.equal(late({}, 3), 1); assert.equal(late({ staleDays: 4 }, 3), 0); assert.equal(late({ backupEvery: 7 }, 7), 0, "one a week is not late after a week"); assert.equal(late({ backupEvery: 7 }, 9), 1);
  const failed = (o) => box(o, { saved: now - 2 * DAY, checked: now }, { tried: now - 3 * HOUR }).due(now)?.what; assert.equal(failed({}), "backup"); assert.notEqual(failed({ retryHours: 5 }), "backup");
  // What was found damaged is looked at again as soon as there is a new backup, and not before.
  const mended = (saved, hurt) => box({}, { saved, checked: now, checkTried: hurt, practised: now, damage: { at: hurt } }, { tried: now }).due(now)?.what; assert.equal(mended(now, now - HOUR / 2), "check"); assert.equal(mended(now - HOUR, now - HOUR / 2), undefined);
  assert.equal(box({}, { saved: now - HOUR, checked: now - HOUR, checkTried: now - HOUR / 2, practised: now, damage: { at: now - 2 * HOUR } }, { tried: now }).due(now), null, "one that could not be looked at waits");
  // That not all are found hides no other trouble.
  const told2 = box({}, { saved: now - 19 * DAY, damage: { at: now, found: 1, of: 5 }, error: { kind: "full", message: "no room", at: now } }).issues(now).map((x) => x.key); assert.deepEqual(told2, ["n unfound", "n full", "n old"]);
  // The clocks go forward: on the next day it is its hour again.
  const before = new Date(2026, 2, 7, 3).getTime(), first = box({}, { saved: before }, { tried: before }).next(), second = box({}, { saved: first + HOUR }, { tried: first + HOUR }).next(); assert.deepEqual([new Date(second).getDate(), new Date(second).getHours()], [9, 2]);
  // What the page says of the next one is when it is due: not before, and just after.
  for (const [saved, tried, o] of [[now - 2 * DAY, now - HOUR / 2, {}], [now - 2 * DAY, now - 3 * HOUR, { retryHours: 5 }], [now - HOUR, now - HOUR, {}], [now - HOUR, now - HOUR, { backupEvery: 3 }], [now - HOUR, now - HOUR / 2, {}], [now - 2 * DAY, now - HOUR, { backupEvery: 3 }], [now - 2 * DAY, now - HOUR, { retryHours: 90 }]]) {
    const b = box(o, { saved, checked: now, practised: now }, { tried }), next = b.next(); assert.ok(next > now, `${next - now}`); assert.notEqual(b.due(next - 1000)?.what, "backup"); assert.equal(b.due(next + 1000)?.what, "backup");
  }
  const issue = [{ key: "a", text: "away", patient: true }], told = (o, h) => news({ a: { since: now - h * HOUR, told: 0 } }, issue, now, { ...start("alerts"), ...o }).tell.length; assert.deepEqual([told({}, 12), told({}, 24), told({ tellAfter: 0 }, 0), told({ tellAfter: 3 }, 48)], [0, 1, 1, 0]);
  const again = (o, days) => news({ a: { since: 0, told: now - days * DAY } }, issue, now, { ...start("alerts"), ...o }).tell.length; assert.deepEqual([again({}, 3), again({ tellAgain: 2 }, 3)], [0, 1]);
  const flip = { windows: [], flip: { on: true, at: now - 3 * HOUR } }; assert.equal(mayWork(flip, new Date(now)).allowed, false); assert.equal(mayWork(flip, new Date(now), { switchHours: 4 }).allowed, true);
});
