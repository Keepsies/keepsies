// node check-sqlite.mjs <database>: ends with 1 when it is broken. A process of
// its own, since it blocks while it reads.
import { DatabaseSync } from "node:sqlite";
try {
  const db = new DatabaseSync(process.argv[2]), [row] = db.prepare("PRAGMA quick_check(1)").all(); db.close();
  if (Object.values(row)[0] !== "ok") process.exitCode = 1;
} catch (e) { if ([11, 26].includes(e.errcode & 0xff)) process.exitCode = 1; } // corrupt, or no database; not an extension only its app has
