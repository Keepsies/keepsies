// Small files kept whole: written beside, then renamed over.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export function readJSON(file, fallback) {
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : structuredClone(fallback);
}
export function writeFile(file, text, mode = 0o600) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, text, { mode });
  chmodSync(`${file}.tmp`, mode);
  renameSync(`${file}.tmp`, file);
}
export const writeJSON = (file, value, mode) => writeFile(file, `${JSON.stringify(value, null, 2)}\n`, mode);

/** A JSON file held in memory; `change` edits it and writes it at once. */
export class Store {
  constructor(file, initial) { this.file = file; this.value = { ...structuredClone(initial), ...readJSON(file, {}) }; }
  change(edit) { const next = structuredClone(this.value); const result = edit(next); writeJSON(this.file, next); this.value = next; return result; }
}
