// Accounts that are each paid at an address of their own: what came in, and fetching what was
// earned, from many in one transaction. `k` has offer (its owner's choices: `collect`, coin worth a transaction to fetch, and `every`, blocks
// between two), accounts, state, money, height and log. Such a round is written down first, as state.taking, and counted once it was
// sent: a payment is never lost count of. An address used for nothing else signs it first, so how many that has sent says whether it was.
import { TOGETHER } from "./ledger.mjs";
import { bill } from "./deal.mjs";

export const TILL = "the till"; // no account is named so: theirs have no spaces
/** Counts the round on its way, once it was sent. */
async function settle(k) {
  const { taking } = k.state.value; if (!taking || await k.money.sent(TILL) <= taking.nonce) return;
  k.state.change((s) => { for (const [id, n] of Object.entries(s.taking.each)) if (s.accounts[id]) s.accounts[id].taken = (s.accounts[id].taken ?? 0) + n; delete s.taking; });
}
/** All an account was ever paid. */
export async function income(k, id) {
  if (k.state.value.taking?.each[id]) await settle(k);
  const { address } = k.accounts[id], has = await k.money.received(address), { received, taken = 0 } = k.accounts[id]; return Math.max(received, has + taken);
}
/**
 * Moves what was earned out of the accounts' addresses; credit not used up stays, where a new box of its owner's can see it.
 * Once one has waited `every` blocks all go along, the longest waiting first: from then on they are due together.
 */
export async function collect(k, to) {
  await settle(k); const { collect: worth, every } = k.offer, since = (a) => a.took ?? a.since ?? 0;
  if (!k.state.value.taking) {
    const due = Object.entries(k.accounts).map(([id, a]) => [id, Math.floor(Math.min(bill(a, k.height), a.received)) - (a.taken ?? 0), since(a)]).filter(([, n]) => n > 0).sort((a, b) => a[2] - b[2]).slice(0, TOGETHER);
    if (!due.length || k.height - due[0][2] < every || due.reduce((n, x) => n + x[1], 0) < worth) return;
    const nonce = await k.money.sent(TILL); k.state.change((s) => { s.taking = { nonce, to, each: Object.fromEntries(due) }; for (const [id] of due) s.accounts[id].took = k.height; });
  }
  const { taking } = k.state.value;
  try { await k.money.collect(TILL, taking); } catch (e) { k.log(`collecting: ${e.message}`); if (/invalidState/.test(e.message)) await without(k, taking); }
}
/**
 * One whose coin is not there, as when the chain took a payment back, must not hold up the others: the round goes on without it, at the same nonce, so only
 * one of the two can ever count. Whether it was sent is asked after the balances are read: they are low once it was.
 */
async function without(k, { nonce, each }) {
  const short = []; for (const [id, n] of Object.entries(each)) if (!k.accounts[id] || await k.money.received(k.accounts[id].address) < n) short.push(id);
  if (!short.length || await k.money.sent(TILL) > nonce) return;
  k.state.change((s) => { for (const id of short) delete s.taking.each[id]; if (!Object.keys(s.taking.each).length) delete s.taking; });
}
