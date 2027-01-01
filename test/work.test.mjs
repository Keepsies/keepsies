// Paying with work, against a sponsor that checks each share as lattice-sponsor does.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { shares } from "../src/grind.mjs";
import { Work } from "../src/work.mjs";
import { sponsor } from "./town.mjs";

const ends = []; after(() => { for (const f of ends) f(); });
test("a share is a nonce whose hash is at or under the target, and no other", () => {
  const prefix = randomBytes(40), target = Buffer.from((2n ** 256n / 64n).toString(16).padStart(64, "0"), "hex"), found = shares(prefix, target, 5n, 2000); assert.ok(found.length > 5 && found.length < 100);
  for (let n = 5n; n < 2005n; n++) { const b = Buffer.alloc(8); b.writeBigUInt64BE(n); assert.equal(createHash("sha256").update(prefix).update(b).digest().compare(target) <= 0, found.includes(n)); }
});
test("a box with no coin works until it has earned what it needs, and is paid at the address it named", async () => {
  const s = await sponsor(ends), w = new Work({ at: `${s.at}/`, chain: "Nexus/keepsies", address: "mine", threads: 2 }); assert.deepEqual(await w.terms(), { pays: true, payoutAt: 5 });
  await w.earn(() => (s.paid.mine ?? 0) >= 20); assert.ok(s.paid.mine >= 20); assert.deepEqual(Object.keys(s.paid), ["mine"], "and nobody else"); assert.ok(w.handed >= 20); assert.ok([...s.work.values()].every((x) => x.chain === "Nexus/keepsies"));
  const e = await w.earned(); assert.equal(e.payoutAt, 5); assert.ok(e.earned < 5, "what is under a payout is still owed");
  const tried = w.tried; await w.earn(() => true); assert.equal(w.tried, tried, "with enough it does no work at all");
});
test("when the chain moves on it takes new work, and a sponsor with none to give is waited for as long as it says", async () => {
  const s = await sponsor(ends, { easy: 50_000, count: 2_000_000 }), w = new Work({ at: s.at, chain: "Nexus/keepsies", address: "mine" }), waited = [];
  let moved = false; const enough = () => { if (!moved && w.handed >= 2) { moved = true; for (const x of s.work.values()) x.stale = true; s.refuse.push("soldOut", "busy"); } return w.handed >= 12; };
  await w.earn(enough, { pause: async (n) => { waited.push(n); } }); assert.deepEqual(waited, [7, 7]); assert.ok(s.work.size >= 2); assert.ok(w.handed >= 12);
  s.tokens.clear(); s.tokens.add("c1"); w.client = "gone"; await assert.doesNotReject(w.earn(() => w.handed >= 14), "a sponsor that started again gives a new token");
});
test("a sponsor that pays nothing out says so, and any other refusal stops the work", async () => {
  const s = await sponsor(ends, { payoutAt: 0 }); assert.equal((await new Work({ at: s.at, chain: "c", address: "a" }).terms()).pays, false);
  s.refuse.push("unpriceable"); await assert.rejects(new Work({ at: s.at, chain: "c", address: "a" }).earn(() => false), /unpriceable/);
});
