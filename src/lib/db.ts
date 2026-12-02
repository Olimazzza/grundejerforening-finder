// Storage for the PDF-analysis cache and user submissions.
// Postgres when DATABASE_URL is set (Neon on Render), otherwise a local SQLite file so the
// prototype still runs without any setup. Render's disk is wiped on every deploy, so
// production must have DATABASE_URL.

import path from "node:path";
import type { Utm } from "./geo";

export type SubmissionRow = {
  id: number;
  name: string;
  cvr: string | null;
  website: string | null;
  note: string | null;
  address: string;
  created_at: string;
};

export type NewSubmission = {
  point: Utm;
  planid: number | null;
  address: string;
  name: string;
  cvr: string | null;
  website: string | null;
  note: string | null;
};

export interface Store {
  getAnalysis(key: string): Promise<string | undefined>;
  putAnalysis(key: string, json: string): Promise<void>;
  submissionsNear(planIds: number[], point: Utm, radiusM: number): Promise<SubmissionRow[]>;
  addSubmission(s: NewSubmission): Promise<void>;
}

let store: Promise<Store> | undefined;

export function getStore(): Promise<Store> {
  store ??= (process.env.DATABASE_URL ? postgresStore(process.env.DATABASE_URL) : sqliteStore()).catch((e) => {
    store = undefined; // retry on the next request instead of caching the failure
    throw e;
  });
  return store;
}

async function postgresStore(url: string): Promise<Store> {
  const { default: postgres } = await import("postgres");
  // Neon's pooled URL (-pooler) goes through PgBouncer in transaction mode, where named
  // prepared statements can collide across clients, so turn them off there.
  const pooled = new URL(url).hostname.includes("-pooler");
  const sql = postgres(url, { max: 5, idle_timeout: 30, prepare: !pooled, onnotice: () => {} });
  await sql`
    CREATE TABLE IF NOT EXISTS pdf_analysis (
      doklink    TEXT PRIMARY KEY,
      result     TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS submission (
      id         SERIAL PRIMARY KEY,
      planid     INTEGER,
      x          DOUBLE PRECISION NOT NULL,
      y          DOUBLE PRECISION NOT NULL,
      address    TEXT NOT NULL,
      name       TEXT NOT NULL,
      cvr        TEXT,
      website    TEXT,
      note       TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  await sql`CREATE INDEX IF NOT EXISTS submission_planid ON submission(planid)`;

  return {
    async getAnalysis(key) {
      const [row] = await sql<{ result: string }[]>`SELECT result FROM pdf_analysis WHERE doklink = ${key}`;
      return row?.result;
    },
    async putAnalysis(key, json) {
      await sql`
        INSERT INTO pdf_analysis (doklink, result) VALUES (${key}, ${json})
        ON CONFLICT (doklink) DO UPDATE SET result = EXCLUDED.result, created_at = now()`;
    },
    async submissionsNear(planIds, { x, y }, r) {
      return sql<SubmissionRow[]>`
        SELECT id, name, cvr, website, note, address, to_char(created_at, 'YYYY-MM-DD HH24:MI:SS') AS created_at
        FROM submission
        WHERE planid = ANY(${planIds}::int[])
           OR (x BETWEEN ${x - r} AND ${x + r} AND y BETWEEN ${y - r} AND ${y + r})
        ORDER BY created_at DESC LIMIT 20`;
    },
    async addSubmission(s) {
      await sql`
        INSERT INTO submission (planid, x, y, address, name, cvr, website, note)
        VALUES (${s.planid}, ${s.point.x}, ${s.point.y}, ${s.address}, ${s.name}, ${s.cvr}, ${s.website}, ${s.note})`;
    },
  };
}

async function sqliteStore(): Promise<Store> {
  if (process.env.NODE_ENV === "production") {
    console.warn("DATABASE_URL er ikke sat: bruger SQLite på lokal disk. Data forsvinder ved genstart på Render.");
  }
  const { DatabaseSync } = await import("node:sqlite");
  const { mkdirSync } = await import("node:fs");
  const file = process.env.GF_DB_PATH ?? path.join(process.cwd(), "data", "gf.db");
  mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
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

  return {
    async getAnalysis(key) {
      const row = db.prepare("SELECT result FROM pdf_analysis WHERE doklink = ?").get(key) as { result: string } | undefined;
      return row?.result;
    },
    async putAnalysis(key, json) {
      db.prepare("INSERT OR REPLACE INTO pdf_analysis (doklink, result) VALUES (?, ?)").run(key, json);
    },
    async submissionsNear(planIds, { x, y }, r) {
      return db
        .prepare(
          `SELECT id, name, cvr, website, note, address, created_at FROM submission
           WHERE planid IN (SELECT value FROM json_each(?))
              OR (x BETWEEN ? AND ? AND y BETWEEN ? AND ?)
           ORDER BY created_at DESC LIMIT 20`,
        )
        .all(JSON.stringify(planIds), x - r, x + r, y - r, y + r) as SubmissionRow[];
    },
    async addSubmission(s) {
      db.prepare(
        "INSERT INTO submission (planid, x, y, address, name, cvr, website, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(s.planid, s.point.x, s.point.y, s.address, s.name, s.cvr, s.website, s.note);
    },
  };
}
