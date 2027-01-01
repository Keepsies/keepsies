// Who a box is on the network, all of it from the recovery key: its coin
// address, and from that its key for each keeper (Ledger.as). A lost box needs the paper, no more.
// A person's machines hold the same key. Each is known by a number, and all but the first have keys of their
// own made from the key and that number: two machines never sign as one, and any can work out any other's.
import { hkdfSync } from "node:crypto";

const of = (use, n) => (n ? `${use}/${n}` : use);
const from = (key, use) => Buffer.from(hkdfSync("sha256", String(key).replace(/[^A-Z0-9]/g, ""), "keepsies/v1", use, 32));
/** The private key of its coin. */
export const coinKey = (recoveryKey, n = 0) => from(recoveryKey, of("coin", n));
/** The private key it keeps for others with: its name on the list, and what it earns. */
export const keeperKey = (recoveryKey, n = 0) => from(recoveryKey, of("keeper", n));
/** What seals each part it gives out, so that it knows its own. */
export const sealKey = (recoveryKey, n = 0) => from(recoveryKey, of("seal", n));
/** The key of the door machine n opens to the person's other machines. */
export const homeKey = (recoveryKey, n) => from(recoveryKey, `home/${n}`);
/** What one machine shows another to be let in: only a holder of the key can make it. */
export const setToken = (recoveryKey) => from(recoveryKey, "set").toString("hex");
