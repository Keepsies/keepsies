// Finds the databases in an app's folder. Copying a live one file by file can
// give a backup that does not restore.
import { closeSync, openSync, readSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const SERVER = { PG_VERSION: "PostgreSQL", ibdata1: "MySQL or MariaDB" };
const DUMP = /\.(sql|dump|pgdump)(\.(gz|zst|bz2|xz))?$/i;
function isSQLite(file) {
  const head = Buffer.alloc(16); let fd;
  try { fd = openSync(file, "r"); readSync(fd, head, 0, 16, 0); return head.toString("latin1") === "SQLite format 3\0"; } catch { return false; } finally { if (fd !== undefined) closeSync(fd); }
}
/** Looks everywhere but in `skip`, relative folders. { sqlite: [relative path], servers: [{ path, kind }], newestDump: ms | 0, unreadable: [path] } */
export function findDatabases(root, skip = []) {
  const found = { sqlite: [], servers: [], newestDump: 0, unreadable: [] };
  const walk = (dir) => {
    if (skip.includes(relative(root, dir))) return;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { found.unreadable.push(relative(root, dir) || "."); return; }
    if (entries.some((e) => e.name === ".keepsies-data")) return;
    const server = entries.find((e) => e.isFile() && SERVER[e.name]);
    if (server) { found.servers.push({ path: relative(root, dir), kind: SERVER[server.name] }); return; }
    const names = new Set(entries.map((e) => e.name));
    for (const e of entries) {
      const path = join(dir, e.name);
      if (e.isDirectory()) walk(path);
      else if (e.isFile()) {
        if (DUMP.test(e.name)) { try { found.newestDump = Math.max(found.newestDump, statSync(path).mtimeMs); } catch {} }
        if ((/\.(db|db3|sqlite|sqlite3)$/i.test(e.name) || names.has(`${e.name}-wal`)) && isSQLite(path)) found.sqlite.push(relative(root, path));
      }
    }
  };
  walk(root);
  return found;
}
