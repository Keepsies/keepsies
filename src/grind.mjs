// One thread's part of the work: tries the nonces it is given, and tells of each whose hash is at or under the target.
// hash = SHA-256(prefix ‖ nonce), the nonce 8 bytes big-endian, both read as 256-bit big-endian numbers: lattice-sponsor's share.
import { createHash } from "node:crypto";
import { parentPort, workerData } from "node:worker_threads";

/** The nonces in [start, start + count) that are shares. start: a BigInt. */
export function shares(prefix, target, start, count) {
  const found = [], input = Buffer.concat([prefix, Buffer.alloc(8)]), at = prefix.length;
  for (let n = start, end = start + BigInt(count); n < end; n++) { input.writeBigUInt64BE(n, at); if (createHash("sha256").update(input).digest().compare(target) <= 0) found.push(n); }
  return found;
}
if (parentPort) {
  const { prefixHex, shareTarget } = workerData, prefix = Buffer.from(prefixHex, "hex"), target = Buffer.from(shareTarget.padStart(64, "0"), "hex");
  // A part at a time, so that it stops soon after it is told to.
  parentPort.on("message", ({ start, count }) => { parentPort.postMessage({ found: shares(prefix, target, BigInt(start), count).map(String), done: count }); });
}
