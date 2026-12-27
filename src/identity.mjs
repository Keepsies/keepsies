// Who a box is on the network, all of it from the recovery key: its coin
// address and its login at each keeper. A lost box needs the paper, no more.
import { createHash, hkdfSync } from "node:crypto";

const from = (key, use) => Buffer.from(hkdfSync("sha256", String(key).replace(/[^A-Z0-9]/g, ""), "keepsies/v1", use, 32));
/** The private key of its coin. */
export const coinKey = (recoveryKey) => from(recoveryKey, "coin");
/** The private key it keeps for others with: its name on the list, and what it earns. */
export const keeperKey = (recoveryKey) => from(recoveryKey, "keeper");
/** Its login at one keeper. Two keepers cannot tell that they serve the same box. */
export const loginAt = (recoveryKey, keeper) => ({ user: `p${from(recoveryKey, `user ${keeper}`).toString("hex").slice(0, 32)}`, password: from(recoveryKey, `password ${keeper}`).toString("base64url") });
/** What a keeper is told of the password: the form rest-server reads. The password is 256 random bits. */
export const passwordHash = (password) => createHash("sha1").update(password).digest("base64");
/** What seals each part it gives out, so that it knows its own. */
export const sealKey = (recoveryKey) => from(recoveryKey, "seal");
