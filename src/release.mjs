// Files as Lattice lays them out, as its SDK reads them: one block { type, size, bytes } up
// to 1 MiB, or a root { type, size, chunks } that names one { bytes } a MiB. A release
// is one such file: the list of an app's paths, each with its file's root. Its root is the release's name.
// Runs in the browser too: `sdk` is the Lattice SDK, however it was loaded.
export const CHUNK = 1 << 20, INDEX = "application/vnd.keepsies.release+json";
/** What one of a file's Volumes may hold. */
export const LIMITS = { maximumEntries: 1, maximumBytes: CHUNK + 4096 };

/** A file's Volumes, its root first: [{ cid, bytes }]. */
export function pack(sdk, bytes, type = "application/octet-stream") {
  if (type.length > 255) throw new RangeError("A type is at most 255 characters.");
  const volume = (value) => { const block = sdk.encodeDagCbor(value); return { cid: sdk.cidV1DagCbor(block), bytes: block }; }, size = BigInt(bytes.length);
  if (bytes.length <= CHUNK) return [volume({ bytes, size, type })];
  const chunks = []; for (let at = 0; at < bytes.length; at += CHUNK) chunks.push(volume({ bytes: bytes.subarray(at, at + CHUNK) }));
  return [volume({ chunks: chunks.map((c) => c.cid), size, type }), ...chunks];
}
/** What a root block says: { type, size, bytes } or { type, size, chunks }. The block's own hash is already checked. */
export function readRoot(sdk, block) {
  const bad = () => { throw new Error("Not a file."); }, v = sdk.decodeDagCbor(block); if (v === null || typeof v !== "object") bad();
  const { type, bytes, chunks } = v, size = Number(v.size);
  if (typeof type !== "string" || typeof v.size !== "bigint" || !Number.isSafeInteger(size) || size < 0) bad();
  if (bytes instanceof Uint8Array ? bytes.length !== size || size > CHUNK : !Array.isArray(chunks) || chunks.length !== Math.ceil(size / CHUNK) || !chunks.every((c) => typeof c === "string" && sdk.isStandardCID(c))) bad();
  return { type, size, bytes, chunks };
}
/** A file's bytes, `get(cid)` giving each checked block. At most `most` bytes. */
export async function readFile(sdk, get, root, most, atOnce = 4) {
  const { type, size, bytes, chunks } = readRoot(sdk, await get(root)); if (size > most) throw new RangeError(`This file has ${size} bytes, more than ${most}.`);
  if (bytes) return { type, bytes };
  const out = new Uint8Array(size); let next = 0;
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let i; (i = next++) < chunks.length;) try {
      const part = sdk.decodeDagCbor(await get(chunks[i]))?.bytes;
      if (!(part instanceof Uint8Array) || part.length !== Math.min(CHUNK, size - i * CHUNK)) throw new Error(`Part ${i} is not what the file says.`);
      out.set(part, i * CHUNK);
    } catch (e) { next = Infinity; throw e; }
  }));
  return { type, bytes: out };
}
/** The Volumes of a release: { root, volumes: Map of cid to bytes }. files: [{ path, type, bytes }]. */
export function release(sdk, files) {
  const volumes = new Map(), add = (bytes, type) => { const all = pack(sdk, bytes, type); for (const v of all) volumes.set(v.cid, v.bytes); return all[0].cid; };
  const list = {}; for (const { path, type, bytes } of [...files].sort((a, b) => (a.path < b.path ? -1 : 1))) list[path] = add(bytes, type);
  return { root: add(new TextEncoder().encode(JSON.stringify({ files: list })), INDEX), volumes };
}
/** The paths of a release, from its own file. */
export function readList(sdk, { type, bytes }) {
  const { files } = type === INDEX ? JSON.parse(new TextDecoder().decode(bytes)) : {};
  if (!files || typeof files !== "object" || !Object.values(files).every((c) => typeof c === "string" && sdk.isStandardCID(c))) throw new Error("Not a release.");
  return new Map(Object.entries(files));
}
