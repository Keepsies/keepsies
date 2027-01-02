// The key as every wallet writes it: twelve words (BIP-39), and from them a numbered key each (SLIP-0010 for
// ed25519), on the path the Lattice wallet uses. So a person's machines are accounts their wallet already shows.
import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

const WORDS = readFileSync(new URL("./words.txt", import.meta.url), "utf8").trim().split("\n");
/** The Lattice wallet's path, m/44'/7878'/account'. Never to change: it would move every key. */
export const PATH = [44, 7878];

const bits = (bytes) => [...bytes].map((b) => b.toString(2).padStart(8, "0")).join("");
const toWords = (entropy) => (bits(entropy) + bits(createHash("sha256").update(entropy).digest()).slice(0, entropy.length / 4)).match(/.{11}/g).map((b) => WORDS[parseInt(b, 2)]).join(" ");
/** Twelve new words. */
export const newKey = () => toWords(randomBytes(16));
/** The words as written, however they were typed; refuses what is not a key, which a wrong or misspelt word makes it. */
export function cleanKey(text) {
  const words = String(text).normalize("NFKD").toLowerCase().split(/[^a-z]+/).filter(Boolean), at = words.map((w) => WORDS.indexOf(w));
  const odd = words.filter((w, i) => at[i] < 0); if (odd.length) throw new Error(`Look at the paper again: ${odd.map((w) => `"${w}"`).join(" and ")} ${odd.length > 1 ? "are" : "is"} not a word a key can have.`);
  if (![12, 15, 18, 21, 24].includes(words.length)) throw new Error(`A key is 12 words, or 24. These are ${words.length}.`);
  const all = at.map((i) => i.toString(2).padStart(11, "0")).join(""), size = words.length * 11 * 32 / 33, entropy = Buffer.from(all.slice(0, size).match(/.{8}/g).map((b) => parseInt(b, 2)));
  if (toWords(entropy) !== words.join(" ")) throw new Error("These words do not belong together. One of them is another word than on the paper, or not in its place.");
  return words.join(" ");
}
const seeds = new Map();
/** The seed all keys come from. Slow by design, so kept once worked out. */
export function seedOf(words) {
  const key = String(words).normalize("NFKD");
  if (!seeds.has(key)) seeds.set(key, pbkdf2Sync(key, "mnemonic", 2048, 64, "sha512"));
  return seeds.get(key);
}
/** The private key at a path, every step hardened as ed25519 must be. */
export function derive(seed, path) {
  let I = createHmac("sha512", "ed25519 seed").update(seed).digest();
  for (const index of path) { const n = Buffer.alloc(4); n.writeUInt32BE((index | 0x80000000) >>> 0); I = createHmac("sha512", I.subarray(32)).update(Buffer.concat([Buffer.from([0]), I.subarray(0, 32), n])).digest(); }
  return Buffer.from(I.subarray(0, 32));
}
/** Account n of a key: what the wallet calls it too. */
export const account = (words, n = 0) => derive(seedOf(words), [...PATH, n]);
