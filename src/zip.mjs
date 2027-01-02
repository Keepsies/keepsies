/** A folder as one zip file, made while it is sent: nothing is packed smaller, so how long it gets is known before it begins. */
import { lstat, open, readdir, readlink } from "node:fs/promises";
import { crc32 } from "node:zlib";

const BIG = 0xffffffff, SLASH = Buffer.from("/"), under = (dir, name) => Buffer.concat([dir, SLASH, name]);
const DIR = 0o040000, LINK = 0o120000, FILE = 0o100000, KIND = 0o170000;
/** Little-endian numbers in a row: [value, bytes]. */
const row = (...of) => Buffer.concat(of.map(([v, n]) => { const b = Buffer.alloc(n); if (n === 8) b.writeBigUInt64LE(BigInt(v)); else b.writeUIntLE(v, 0, n); return b; }));
const when = (t) => { const y = Math.min(Math.max(t.getFullYear(), 1980), 2107); return [[t.getHours() << 11 | t.getMinutes() << 5 | t.getSeconds() >> 1, 2], [(y - 1980) << 9 | (t.getMonth() + 1) << 5 | t.getDate(), 2]]; };
/** Fields too large for their place stand in an extra one, and only those. */
const extra = (...of) => of.length ? row([1, 2], [of.length * 8, 2], ...of.map((v) => [v, 8])) : Buffer.alloc(0);

/** What a folder holds, itself first, under `name`. A link stays a link: what it leads to may be anywhere. Names are kept as the disk has them, whatever they are. */
async function* walk(path, name) {
  const at = await lstat(path), kind = at.mode & KIND;
  if (kind === DIR) { yield { path, name: Buffer.concat([name, SLASH]), at, size: 0 }; for (const n of (await readdir(path, { encoding: "buffer" })).sort(Buffer.compare)) yield* walk(under(path, n), under(name, n)); }
  else if (kind === LINK) { const to = await readlink(path, { encoding: "buffer" }); yield { name, at, size: to.length, to }; }
  else if (kind === FILE) yield { path, name, at, size: at.size };
}
async function* bytes(f) {
  if (f.to) yield f.to; if (f.to || !f.size) return;
  const file = await open(f.path); let left = f.size;
  try { for await (const b of file.createReadStream({ end: f.size - 1, autoClose: false })) { left -= b.length; yield b; } } finally { await file.close(); }
  if (left) throw new Error("A file changed while it was sent.");
}
/** { length, stream() } of the zip of the folder at `path`, which opens as one folder called `name`. */
export async function zipped(path, name) {
  const files = []; let offset = 0;
  for await (const f of walk(Buffer.from(path), Buffer.from(name))) { f.big = f.size >= BIG; f.offset = offset; offset += 30 + f.name.length + (f.big ? 20 : 0) + f.size + (f.big ? 24 : 16); files.push(f); }
  const more = (f) => extra(...f.big ? [f.size, f.size] : [], ...f.offset >= BIG ? [f.offset] : []);
  const list = files.reduce((n, f) => n + 46 + f.name.length + more(f).length, 0), far = offset >= BIG || list >= BIG || files.length >= 0xffff;
  // What both of a file's entries say alike: version, flags (the checksum comes after the file, the name is UTF-8), stored as it is, time, checksum, sizes, length of the name.
  const same = (f) => [[f.big || f.offset >= BIG ? 45 : 20, 2], [0x808, 2], [0, 2], ...when(f.at.mtime), [f.crc, 4], [f.big ? BIG : f.size, 4], [f.big ? BIG : f.size, 4], [f.name.length, 2]];
  return { length: offset + list + (far ? 76 : 0) + 22, async *stream() {
    for (const f of files) {
      f.crc = 0; const x = f.big ? extra(f.size, f.size) : extra(), n = f.big ? 8 : 4; yield Buffer.concat([row([0x04034b50, 4], ...same(f), [x.length, 2]), f.name, x]);
      for await (const b of bytes(f)) { f.crc = crc32(b, f.crc); yield b; }
      yield row([0x08074b50, 4], [f.crc, 4], [f.size, n], [f.size, n]);
    }
    for (const f of files) { const x = more(f); yield Buffer.concat([row([0x02014b50, 4], [3 << 8 | 45, 2], ...same(f), [x.length, 2], [0, 2], [0, 2], [0, 2], [f.at.mode * 65536 + (f.name.at(-1) === 47 ? 16 : 0), 4], [Math.min(f.offset, BIG), 4]), f.name, x]); }
    const n = files.length;
    if (far) yield row([0x06064b50, 4], [44, 8], [3 << 8 | 45, 2], [45, 2], [0, 4], [0, 4], [n, 8], [n, 8], [list, 8], [offset, 8], [0x07064b50, 4], [0, 4], [offset + list, 8], [1, 4]);
    yield row([0x06054b50, 4], [0, 2], [0, 2], [Math.min(n, 0xffff), 2], [Math.min(n, 0xffff), 2], [Math.min(list, BIG), 4], [Math.min(offset, BIG), 4], [0, 2]);
  } };
}
