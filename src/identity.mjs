// Who a machine is on the network, all of it from the key: twelve words on paper. A lost machine needs the paper, no more.
// A person's machines hold the same key. Each is known by a number and is that account of the key, as a wallet counts
// them: its coin is the account itself, and what else it needs is made from the account's key. Two machines never sign
// as one, any can work out any other's, and the person's wallet shows what each earned.
import { hkdfSync } from "node:crypto";
import { account, seedOf } from "./words.mjs";

const from = (secret, use) => Buffer.from(hkdfSync("sha256", secret, "keepsies/v2", use, 32));
/** The private key of its coin: account n. */
export const coinKey = (key, n = 0) => account(key, n);
/** The private key it keeps for others with: its name on the list, and what it earns. */
export const keeperKey = (key, n = 0) => from(account(key, n), "keeper");
/** The private key of the wallet that what it earns for its name goes to, and is burned from. */
export const nameKey = (key, n = 0) => from(account(key, n), "name");
/** What seals each part it gives out, so that it knows its own. */
export const sealKey = (key, n = 0) => from(account(key, n), "seal");
/** What puts keepers in this machine's own order (network.mjs). Whoever knows it could find names that come first. */
export const orderKey = (key, n = 0) => from(account(key, n), "order");
/** The key of the door machine n opens to the person's other machines. */
export const homeKey = (key, n) => from(account(key, n), "home");
/** What one machine shows another to be let in: only a holder of the key can make it. */
export const setToken = (key) => from(seedOf(key), "set").toString("hex");
