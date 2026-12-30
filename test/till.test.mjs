// Collecting from many accounts at once, on books with no chain under them.
import assert from "node:assert/strict";
import test from "node:test";
import { collect, income } from "../src/till.mjs";

const WEEK = 7 * 1440;
/** A keeper with `n` accounts at 1 coin a block, each paid `paid`; `chain` can hold a round back, refuse it, or lose coin. */
function shop(n, { paid = 1e6, worth = 10 } = {}) {
  const has = {}, accounts = {}, chain = { nonce: 0, bank: 0, sizes: [], held: null, slow: false }, state = { value: { accounts }, change(f) { f(this.value); } };
  const land = ({ each, nonce }) => { if (nonce !== chain.nonce || Object.entries(each).some(([id, c]) => (has[id] ?? 0) < c)) throw new Error("400: invalidState"); chain.nonce++; chain.sizes.push(Object.keys(each).length); let sum = -1; for (const [id, c] of Object.entries(each)) { has[id] -= c; sum += c; } chain.bank += sum; };
  const k = { height: 0, offer: { collect: worth, every: WEEK }, accounts, state, log() {}, money: { sent: async () => chain.nonce, received: async (a) => has[a] ?? 0, collect: async (_, round) => { if (chain.slow) chain.held = structuredClone(round); else land(round); } } };
  const join = (id, coin = paid, store = 1) => { has[id] = coin; accounts[id] = { address: id, store, serve: 0, billed: 0, at: k.height, since: k.height, received: coin }; };
  for (let i = 0; i < n; i++) join(`c${i}`); return { k, chain, has, accounts, join, land, tick: () => collect(k, "bank") };
}
const taken = (s) => Object.values(s.accounts).reduce((n, a) => n + (a.taken ?? 0), 0);

test("many customers are collected from in one transaction, 63 at most, and each is counted once", async () => {
  const s = shop(150); s.k.height = WEEK; for (let i = 0; i < 6; i++) await s.tick();
  assert.deepEqual(s.chain.sizes, [63, 63, 24]); assert.equal(taken(s), 150 * WEEK); assert.equal(s.chain.bank, 150 * WEEK - 3);
  for (const id in s.accounts) assert.equal(await income(s.k, id), 1e6);
});
test("customers who came on different days fall in step, so it is one transaction a week for all", async () => {
  const s = shop(0); for (let d = 0; d < 70; d++) { if (d < 7) for (let i = 0; i < 5; i++) s.join(`d${d}n${i}`); s.k.height += 1440; await s.tick(); }
  assert.ok(s.chain.sizes.length <= 10, `${s.chain.sizes}`); assert.equal(s.chain.sizes.at(-1), 35);
});
test("with more than one transaction takes, those that waited longest go first", async () => {
  const s = shop(70); for (let i = 0; i < 70; i++) s.accounts[`c${i}`].since = 70 - i; s.k.height = 2 * WEEK; await s.tick(); await s.tick(); assert.ok(s.accounts.c69.taken); assert.equal(s.accounts.c0.taken, undefined);
});
test("many small sums are worth a transaction together, and one is not alone", async () => {
  const few = shop(1, { paid: 3 }), many = shop(4, { paid: 3 }); for (const s of [few, many]) { s.k.height = WEEK; await s.tick(); await s.tick(); } assert.equal(few.chain.bank, 0); assert.equal(many.chain.bank, 11);
});
test("a round that is slow, or whose keeper stops in between, is neither sent as another nor counted twice", async () => {
  const s = shop(3); s.k.height = WEEK; s.chain.slow = true; await s.tick(); const first = s.chain.held; s.k.height += 500; await s.tick(); assert.deepEqual(s.chain.held, first, "the very same again");
  assert.equal(taken(s), 0); s.land(first); s.has.c0 += 77; assert.equal(await income(s.k, "c0"), 1e6 + 77); assert.equal(taken(s), 3 * WEEK); await s.tick(); assert.equal(taken(s), 3 * WEEK); assert.equal(s.chain.sizes.length, 1);
});
test("one whose payment the chain took back does not hold up the others", async () => {
  const s = shop(3); s.has.c1 = 0; s.k.height = WEEK; await s.tick(); await s.tick(); await s.tick(); assert.deepEqual(s.chain.sizes, [2]); assert.equal(s.chain.bank, 2 * WEEK - 1); assert.equal(s.accounts.c1.taken, undefined);
});
test("a round that is sent just as it is tried again is counted, not taken for one with no coin", async () => {
  const s = shop(2, { paid: WEEK }), { money } = s.k, sent = money.sent; let asks = 0; s.k.height = WEEK; s.chain.slow = true; await s.tick();
  // It lands after this keeper last looked.
  money.sent = async () => ++asks === 1 ? 0 : sent(); s.land(s.chain.held); s.chain.slow = false; await s.tick(); assert.ok(s.k.state.value.taking); await s.tick(); assert.equal(taken(s), 2 * WEEK);
});
