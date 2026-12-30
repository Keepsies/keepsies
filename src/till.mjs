// Accounts that are each paid at an address of their own: what came in, and fetching what was
// earned. `k` has offer (its owner's choices: `collect`, coin worth a transaction to fetch, and `every`, days between two), accounts, edit(id, f), money, now and log. What is taken is written down first and counted once
// the address has sent it: a payment is never lost count of.
const DAY = 24 * 3600_000;

/** All an account was ever paid. */
export async function income(k, id) {
  const { taking, address } = k.accounts[id];
  if (taking && await k.money.sent(id) > taking.nonce) k.edit(id, (x) => { x.taken = (x.taken ?? 0) + x.taking.amount; delete x.taking; });
  return Math.max(k.accounts[id].received, await k.money.received(address) + (k.accounts[id].taken ?? 0));
}
/** Moves what was earned out of the accounts' addresses; credit not used up stays, where a new box of its owner's can see it. */
export async function collect(k, to) {
  const { collect: worth, every } = k.offer;
  for (const [id, a] of Object.entries(k.accounts)) {
    const amount = a.taking?.amount ?? Math.floor(Math.min(a.spent, a.received)) - (a.taken ?? 0); if (!a.taking && (amount < worth || k.now() - (a.took ?? a.opened ?? 0) < every * DAY)) continue;
    const taking = a.taking ?? { amount, nonce: await k.money.sent(id) }; if (!a.taking) k.edit(id, (x) => { x.taking = taking; x.took = k.now(); });
    try { await k.money.collect(id, { ...taking, to }); } catch (e) { k.log(`collecting: ${e.message}`); }
  }
}
