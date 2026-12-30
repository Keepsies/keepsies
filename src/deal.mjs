// What two boxes sign to deal with each other (NETWORK.md). Blocks are the only clock here, and a key is the only name.
import { createHash } from "node:crypto";

const TB = 1e12;
export const FRESH = 60; // blocks a signed request is good for, either way: two nodes are seldom at the same one
const sha256 = (x) => createHash("sha256").update(x).digest("hex");
/** Coin for a block: `rate` is for a TB. */
export const cost = (bytes, rate) => (bytes / TB) * rate;
/** What a deal costs for each block. For public files the buyer says it: so much for the room, so much for the line. */
export const per = (d) => (d.room === undefined ? d.store + d.serve : cost(d.room, d.rate));
/** Its whole bill at a height: `billed` up to `at`, and what went by since, unless it is not `on`. Both sides get the same number. */
export const bill = (d, height) => d.billed + (d.on === false ? 0 : per(d) * Math.max(0, height - d.at));
/** Writes the bill down before the deal changes at a height. */
export const settle = (d, height) => { d.billed = bill(d, height); d.at = Math.max(d.at, height); };

/** A deal as its keeper signs it. No transaction begins as this does. */
export const dealText = (keeper, { id, room, rate, answer, hold, proof, address, at }) => `keepsies deal ${keeper} ${id} ${room} ${rate} ${answer} ${hold} ${proof} ${address} ${at}`;
/** The deal itself, without what one side notes beside it. */
export const plain = ({ id, room, rate, answer, hold, proof, address, at, sig }) => ({ id, room, rate, answer, hold, proof, address, at, sig });
export const near = (at, height) => Number.isSafeInteger(at) && Math.abs(at - height) <= FRESH;

const asking = (keeper, method, path, height, mark) => `keepsies request ${keeper} ${method} ${path} ${height} ${mark}`;
/** What is signed of a body: all of a question; of a file its length, as its owner's seal is inside it. */
export const mark = (body, file) => (file ? String(Buffer.byteLength(body ?? "")) : body === undefined ? "-" : sha256(body));
/** The header that says who asks. who: { id, sign }. */
export function signed(who, keeper, { method, path, body, file = false, height }) { const { publicKey, signature } = who.sign(asking(keeper, method, path, height, mark(body, file))); return `Keepsies ${who.id} ${publicKey || "-"} ${height} ${signature}`; }
/** The key that asked, or null when it is not its word, not for this keeper, or not of now. */
export function asker(money, header, { method, path, mark, height }) {
  const [, id, publicKey, at, signature] = /^Keepsies ([a-z0-9]{1,200}) (\S+) (\d{1,15}) (\S+)$/.exec(header ?? "") ?? [];
  return id && near(Number(at), height) && money.vouched(id, asking(money.address, method, path, at, mark), { publicKey, signature }) ? id : null;
}
