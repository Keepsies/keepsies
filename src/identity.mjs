// Who a box is on the network, all of it from the recovery key: its coin
// address, and from that its key for each keeper (Ledger.as). A lost box needs the paper, no more.
import { hkdfSync } from "node:crypto";

const from = (key, use) => Buffer.from(hkdfSync("sha256", String(key).replace(/[^A-Z0-9]/g, ""), "keepsies/v1", use, 32));
/** The private key of its coin. */
export const coinKey = (recoveryKey) => from(recoveryKey, "coin");
/** The private key it keeps for others with: its name on the list, and what it earns. */
export const keeperKey = (recoveryKey) => from(recoveryKey, "keeper");
/** What seals each part it gives out, so that it knows its own. */
export const sealKey = (recoveryKey) => from(recoveryKey, "seal");
