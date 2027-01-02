// Keepers as they are far away: one gone silent behind its door, and a line that is slow but moves.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import http from "node:http";
import { createServer } from "node:net";
import { test } from "node:test";
import { Spread } from "../src/spread.mjs";

const seal = randomBytes(32), sha256 = (b) => createHash("sha256").update(b).digest("hex");
/** A keeper that remembers what it is given, and takes it in no faster than `rate` bytes a second. */
async function keeper(t, id, rate = Infinity) {
  const files = new Map(), server = http.createServer(async (req, res) => {
    if (req.method !== "POST") { const b = files.get(req.url); res.writeHead(b ? 200 : 404); return res.end(b); }
    const all = []; for await (const b of req) { all.push(b); if (rate < Infinity) await new Promise((r) => setTimeout(r, (b.length / rate) * 1000)); }
    files.set(req.url, Buffer.concat(all)); res.end();
  }).listen(0, "127.0.0.1"); await once(server, "listening"); t.after(() => { server.closeAllConnections(); server.close(); });
  return { id, url: `http://127.0.0.1:${server.address().port}/` };
}
/** What is left of a box that lost its power, seen from here: the way to it opens, and nothing comes back. It may close after `ms`. */
async function gone(t, id, ms) {
  const held = new Set(), server = createServer((s) => { held.add(s); s.on("error", () => {}); if (ms) setTimeout(() => s.destroy(), ms); }).listen(0, "127.0.0.1"); await once(server, "listening"); t.after(() => { for (const s of held) s.destroy(); server.close(); });
  return { id, url: `http://127.0.0.1:${server.address().port}/` };
}

for (const ms of [0, 500]) test(`a keeper that went silent is waited for once, not at every file${ms ? ", though the way to it closes" : ""}`, async (t) => {
  const four = await Promise.all(["a", "b", "c", "d"].map((id) => keeper(t, id))), files = Array.from({ length: 40 }, () => randomBytes(1000));
  const before = new Spread({ keepers: () => four, seal }); for (const f of files) await before.put("data", sha256(f), f);
  const silent = await gone(t, "a", ms), spread = new Spread({ keepers: () => [silent, ...four.slice(1)], seal, timeout: 1000 }), began = Date.now();
  for (const f of files) assert.deepEqual(await spread.get("data", sha256(f)), f);
  assert.ok(Date.now() - began < 2500, `took ${Date.now() - began} ms`);
});
test("a slow line is no reason to give up, as long as it moves", async (t) => {
  const slow = await Promise.all(["a", "b", "c"].map((id) => keeper(t, id, 4e6))), f = randomBytes(14e6), spread = new Spread({ keepers: () => slow, seal, timeout: 2500 }); // the last few MB wait in the computer's own buffers, where the sender sees nothing move: about 1 s
  assert.equal(await spread.put("data", sha256(f), f), 3);
});
