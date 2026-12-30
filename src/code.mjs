// Cuts a piece into n parts, any m of which make it whole again: Reed-Solomon
// over bytes (GF(256), polynomial 0x11d). The first m parts are the piece itself.
const EXP = new Uint8Array(510), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x = x << 1 ^ (x & 128 ? 0x11d : 0); }
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0), inv = (a) => EXP[255 - LOG[a]];
const TABLES = Array.from({ length: 256 }, (_, c) => Uint8Array.from({ length: 256 }, (_, x) => mul(c, x)));
/** What part i takes of each of the m: itself for i < m, else a Cauchy row, so that any m rows can be undone. */
const row = (i, m) => Array.from({ length: m }, (_, j) => (i < m ? Number(i === j) : inv(i ^ j)));
/** out = the sum of coefficient × part. */
function mix(coefficients, parts, size) {
  const out = Buffer.alloc(size);
  coefficients.forEach((c, j) => { if (!c) return; const t = TABLES[c], p = parts[j]; for (let k = 0; k < size; k++) out[k] ^= t[p[k]]; });
  return out;
}
export function encode(body, m, n) {
  if (!(m >= 1 && n >= m && n <= 256)) throw new Error("No such code.");
  const size = Math.ceil(body.length / m), whole = Buffer.alloc(size * m); body.copy(whole);
  const parts = Array.from({ length: m }, (_, j) => whole.subarray(j * size, (j + 1) * size));
  for (let i = m; i < n; i++) parts.push(mix(row(i, m), parts, size));
  return parts;
}
/** parts: Map(index => bytes), m or more of them; length: the piece's. */
export function decode(parts, m, length) {
  const have = [...parts].sort(([a], [b]) => a - b).slice(0, m), size = Math.ceil(length / m);
  if (have.length < m || have.some(([, p]) => p.length !== size)) throw new Error("Too few parts.");
  const a = have.map(([i]) => row(i, m)), b = have.map((_, i) => have.map((_, j) => Number(i === j)));
  for (let c = 0; c < m; c++) {
    const p = a.findIndex((r, i) => i >= c && r[c]); [a[c], a[p]] = [a[p], a[c]]; [b[c], b[p]] = [b[p], b[c]];
    const f = inv(a[c][c]); a[c] = a[c].map((x) => mul(x, f)); b[c] = b[c].map((x) => mul(x, f));
    for (let i = 0; i < m; i++) if (i !== c && a[i][c]) { const g = a[i][c]; a[i] = a[i].map((x, k) => x ^ mul(g, a[c][k])); b[i] = b[i].map((x, k) => x ^ mul(g, b[c][k])); }
  }
  return Buffer.concat(b.map((r) => mix(r, have.map(([, p]) => p), size))).subarray(0, length);
}
