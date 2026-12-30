import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { newKey } from "../src/backup.mjs";
import { coinKey, loginAt, passwordHash } from "../src/identity.mjs";
import { Keeper } from "../src/keeper.mjs";
import { Spread } from "../src/spread.mjs";

const root = mkdtempSync(join(tmpdir(), "keeper-")), DAY = 24 * 3600_000, ends = []; after(async () => { for (const f of ends) await f(); rmSync(root, { recursive: true, force: true }); });
const held = (value) => ({ value, change(f) { f(this.value); } });
async function keeper(price = 7) {
  const paid = new Map(), clock = { now: Date.now() }, dir = mkdtempSync(join(root, "k-"));
  const k = new Keeper({ dir, now: () => clock.now, settings: held({ offer: { on: true, bytes: 5e9, price } }), state: held({ accounts: {} }), money: { addressFor: async (id) => `coin-${id}`, received: async (a) => paid.get(a) ?? 0 } });
  await k.start(); const server = k.listener().listen(0, "127.0.0.1"); await once(server, "listening"); ends.push(async () => { server.closeAllConnections(); server.close(); await k.stop(); });
  const url = `http://127.0.0.1:${server.address().port}`;
  const open = async (login, bytes = 2e9) => { const r = await fetch(`${url}/open`, { method: "POST", body: JSON.stringify({ user: login.user, hash: passwordHash(login.password), bytes }) }); return { status: r.status, ...(await r.json()) }; };
  return { k, paid, clock, url, open, client: (login) => new Spread({ seal: Buffer.alloc(32, 7), keepers: () => [{ id: "k", url: `${url}/${login.user}/`, ...login }] }) };
}
const piece = (n = 1e6) => { const b = randomBytes(n); return [createHash("sha256").update(b).digest("hex"), b]; };
/** The rest-server of a new account takes a moment. */
const ready = async (c) => { for (let i = 0; ; i++) try { await c.create(); return; } catch (e) { if (i > 100) throw e; await new Promise((r) => setTimeout(r, 50)); } };

test("the recovery key alone gives the coin and every login, and keepers cannot link them", () => {
  const key = newKey(); assert.deepEqual(loginAt(key, "a"), loginAt(key.replaceAll("-", ""), "a")); assert.equal(coinKey(key).length, 32);
  assert.notEqual(loginAt(key, "a").user, loginAt(key, "b").user); assert.notDeepEqual(coinKey(key), coinKey(newKey()));
});
test("nothing is stored before it is paid for; storing uses the credit up; what is there can be read for the grace, then goes", async () => {
  const { k, paid, clock, open, client } = await keeper(), login = loginAt(newKey(), "k"), c = client(login), account = await open(login), [name, body] = piece();
  await ready(c); await assert.rejects(c.put("data", name, body));
  paid.set(account.address, 10); await k.tick(); await c.put("data", name, body); await k.tick();
  clock.now += 7 * DAY; await k.tick(); // 1 MB for a week at 7 coin a GB
  assert.ok(Math.abs(k.view(login.user).credit - (10 - 0.007)) < 0.001); assert.ok(k.earned() > 0.006);
  clock.now += 10000 * DAY; await k.tick(); const { credit } = k.view(login.user); assert.ok(credit < 0 && credit > -0.1, "what is owed is not forgiven"); assert.equal(k.earned(), 10);
  const [n2, b2] = piece(); await assert.rejects(c.put("data", n2, b2)); clock.now += 29 * DAY; await k.tick();
  assert.deepEqual(await client(login).get("data", name), body);
  paid.set(account.address, 20); await k.tick(); await c.put("data", n2, b2); // paying again carries on
  clock.now += 20000 * DAY; await k.tick(); clock.now += 31 * DAY; await k.tick(); assert.equal(k.accounts[login.user], undefined);
});
test("an account is its owner's alone, and no more is promised than there is", async () => {
  const { k, open, url, clock, paid } = await keeper(), login = loginAt(newKey(), "k");
  const { address } = await open(login, 4e9); assert.equal(k.free(), 5e9, "nothing is held for one that paid nothing"); assert.equal(k.servers.size, 0); paid.set(address, 28); await k.tick(); assert.equal(k.free(), 1e9); assert.equal((await open(login)).bytes, 4e9);
  assert.equal((await open({ ...login, password: "x" })).status, 403); assert.equal((await fetch(`${url}/${login.user}/account`)).status, 401);
  assert.equal((await open(loginAt(newKey(), "k"), 2e9)).status, 507);
  clock.now += 8 * DAY; await k.tick(); assert.equal(k.free(), 5e9); // it stored nothing for a week: its place is free again
});
