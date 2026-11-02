import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";

// Local SQLite file — fine for the prototype. Swap for Postgres (e.g. Neon) before deploying,
// since serverless hosts don't keep a writable disk.
const DB_PATH = process.env.GF_DB_PATH ?? path.join(process.cwd(), "data", "gf.db");

let db: DatabaseSync | undefined;

export function getDb(): DatabaseSync {
  if (db) return db;
  mkdirSync(path.dirname(DB_PATH), { recursive: true });
  db = new DatabaseSync(DB_PATH);
  db.exec(`
    CREATE TABLE IF NOT EXISTS pdf_analysis (
      doklink    TEXT PRIMARY KEY,
      result     TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS submission (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      planid     INTEGER,
      x          REAL NOT NULL,
      y          REAL NOT NULL,
      address    TEXT NOT NULL,
      name       TEXT NOT NULL,
      cvr        TEXT,
      website    TEXT,
      note       TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS submission_planid ON submission(planid);
  `);
  return db;
}
