// node snapshot-sqlite.mjs <database> <copy>: a consistent copy of a live
// SQLite database. A process of its own, since it blocks while it copies.
import { DatabaseSync } from "node:sqlite";
import { rmSync } from "node:fs";
const [, , from, to] = process.argv;
rmSync(to, { force: true });
const db = new DatabaseSync(from, { readOnly: true });
db.exec("PRAGMA busy_timeout = 30000");
db.prepare("VACUUM INTO ?").run(to);
db.close();
