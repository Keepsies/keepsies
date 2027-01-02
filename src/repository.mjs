// What a backup on the network begins with: restic's own key file and settings, made from the key on paper and not by
// chance. restic makes new ones each time it begins, and two beginnings under one key could then not be read together. A
// machine that replaces a lost one may have to begin while those that keep the old backup are away: made this way both
// write the same, and when the old ones are back there is one backup, with all that either put in it.
//
// The format is restic's (its design document, "Keys, Encryption and MAC"), and restic is what opens it. A file is a
// nonce, the text under AES-256 in counter mode, and Poly1305-AES over that.
import { createCipheriv, createHash, hkdfSync, randomBytes, scryptSync } from "node:crypto";
import { seedOf } from "./words.mjs";

const SCRYPT = { N: 32768, r: 8, p: 1 }; // restic's own; what is behind it is no password but twelve random words
const number = (b) => BigInt(`0x${Buffer.from(b).reverse().toString("hex") || "0"}`), sha256 = (b) => createHash("sha256").update(b).digest("hex");

/** Poly1305 (RFC 8439) of a text, under a key r and what is added last, s. */
export function poly1305(r, s, text) {
  const p = (1n << 130n) - 5n, by = number(r) & 0x0ffffffc0ffffffc0ffffffc0fffffffn; let a = 0n;
  for (let i = 0; i < text.length; i += 16) { const b = text.subarray(i, i + 16); a = ((a + number(b) + (1n << BigInt(8 * b.length))) * by) % p; }
  return Buffer.from(((a + number(s)) % (1n << 128n)).toString(16).padStart(32, "0"), "hex").reverse();
}
const keysOf = (b) => ({ encrypt: b.subarray(0, 32), k: b.subarray(32, 48), r: b.subarray(48, 64) });
function sealed({ encrypt, k, r }, nonce, text) {
  const c = createCipheriv("aes-256-ctr", encrypt, nonce), body = Buffer.concat([c.update(text), c.final()]), s = createCipheriv("aes-128-ecb", k, null).setAutoPadding(false).update(nonce);
  return Buffer.concat([nonce, body, poly1305(r, s, body)]);
}

/** Whether a polynomial over two elements, of degree 53 and with no root, has no factor: x to the 2^53rd is x again. 53 is prime, so that is enough. */
function whole(f) {
  let x = 2n;
  for (let i = 0; i < 53; i++) { let y = 0n; for (let j = 0n; j < 53n; j++) if ((x >> j) & 1n) y |= 1n << (2n * j); for (let j = 104n; j >= 53n; j--) if ((y >> j) & 1n) y ^= f << (j - 53n); x = y; }
  return x === 2n;
}
const rooted = (f) => f.toString(2).replaceAll("0", "").length % 2 === 0;

/** What the backup of machine n of this key begins with: { config, keys: { name: bytes } }. Always the same. From the words and not the machine's coin key: who is given that, out of a wallet, is not given the files. */
export function beginning(key, n = 0) {
  const from = (use, size) => Buffer.from(hkdfSync("sha256", seedOf(key), "keepsies/v2", `repository ${n} ${use}`, size)), master = keysOf(from("master", 64)), salt = from("salt", 64);
  const nonce = (text) => from(`nonce ${sha256(text)}`, 16); // another text, another nonce: one used for two would show both
  let cut, i = 0; do cut = (number(from(`cut ${i++}`, 7)) & ((1n << 53n) - 1n)) | (1n << 53n) | 1n; while (rooted(cut) || !whole(cut));
  const text = JSON.stringify({ mac: { k: master.k.toString("base64"), r: master.r.toString("base64") }, encrypt: master.encrypt.toString("base64") });
  const data = sealed(keysOf(scryptSync(key, salt, 64, { ...SCRYPT, maxmem: 2 ** 26 })), nonce(text), Buffer.from(text));
  const file = Buffer.from(JSON.stringify({ created: "2027-01-01T00:00:00Z", username: "", hostname: "", kdf: "scrypt", ...SCRYPT, salt: salt.toString("base64"), data: data.toString("base64") }));
  const settings = JSON.stringify({ version: 2, id: from("id", 32).toString("hex"), chunker_polynomial: cut.toString(16) }), config = sealed(master, nonce(settings), Buffer.from(settings));
  return { config, keys: { [sha256(file)]: file } };
}

/** An index as restic writes one, of these packs, under the keys `restic cat masterkey` tells: { name, body }. */
export function indexOf({ encrypt, mac }, packs) {
  const of = (x) => Buffer.from(x, "base64"), body = sealed({ encrypt: of(encrypt), k: of(mac.k), r: of(mac.r) }, randomBytes(16), Buffer.from(JSON.stringify({ packs })));
  return { name: sha256(body), body };
}
