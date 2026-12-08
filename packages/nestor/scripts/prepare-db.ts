import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { migrate } from "reylo";

const packageRoot = path.resolve(import.meta.dirname, "..");
const reyloDir = path.join(packageRoot, "reylo");
const devDbFile = path.join(reyloDir, "dev.db");

mkdirSync(reyloDir, { recursive: true });
const db = new DatabaseSync(devDbFile);
try {
  db.exec("PRAGMA foreign_keys = ON;");
  await migrate(db);
} finally {
  db.close();
}
