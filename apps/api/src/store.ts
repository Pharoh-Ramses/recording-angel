import {
  caption as captionSchema,
  session as sessionSchema,
  type Caption,
  type Session,
} from "@angel/protocol";
import type { Client } from "@libsql/client";

export const CAPTION_LIMIT = 50;
export const ENDED_RETENTION_MS = 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
const DAILY_OWNER_REQUESTS = 1800;
const DAILY_API_REQUESTS = 12_000;

export type StoredRoom = {
  session: Session;
  ownerId: string;
  expiresAt: number;
  captions: Caption[];
};

export async function openStore(db: Client, now: number) {
  await db.batch(
    [
      `CREATE TABLE IF NOT EXISTS sessions (
      code TEXT PRIMARY KEY, title TEXT NOT NULL, source TEXT NOT NULL,
      status TEXT NOT NULL, started_at INTEGER NOT NULL, owner_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    )`,
      `CREATE TABLE IF NOT EXISTS captions (
      code TEXT NOT NULL, id INTEGER NOT NULL, en TEXT NOT NULL, es TEXT NOT NULL,
      PRIMARY KEY (code, id)
    ) WITHOUT ROWID`,
      "CREATE TABLE IF NOT EXISTS groq_requests (day INTEGER NOT NULL, owner_id TEXT NOT NULL)",
      "CREATE INDEX IF NOT EXISTS groq_requests_day_owner ON groq_requests (day, owner_id)",
    ],
    "write",
  );
  await db.batch(
    [
      ["DELETE FROM captions WHERE code IN (SELECT code FROM sessions WHERE expires_at <= ?)", [now]],
      ["UPDATE sessions SET status = 'ended' WHERE status <> 'ended' AND expires_at <= ?", [now]],
      ...pruneStatements(now),
    ],
    "write",
  );

  return {
    async load(): Promise<StoredRoom[]> {
      const [rooms, captions] = await db.batch(
        [
          "SELECT code, title, source, status, started_at, owner_id, expires_at FROM sessions",
          "SELECT code, id, en, es FROM captions ORDER BY code, id",
        ],
        "read",
      );
      const byCode = new Map<string, Caption[]>();
      for (const row of captions!.rows) {
        const code = String(row.code);
        const list = byCode.get(code) ?? [];
        list.push(captionSchema.parse(row));
        byCode.set(code, list);
      }
      return rooms!.rows.map((row) => ({
        session: sessionSchema.parse({ ...row, demo: false, startedAt: row.started_at }),
        ownerId: String(row.owner_id),
        expiresAt: Number(row.expires_at),
        captions: byCode.get(String(row.code)) ?? [],
      }));
    },

    async create({ session, ownerId, expiresAt }: StoredRoom) {
      const result = await db.execute({
        sql: `INSERT INTO sessions (code, title, source, status, started_at, owner_id, expires_at)
          VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (code) DO NOTHING`,
        args: [
          session.code,
          session.title,
          session.source,
          session.status,
          session.startedAt,
          ownerId,
          expiresAt,
        ],
      });
      return result.rowsAffected === 1;
    },

    async status(code: string, status: Session["status"], expiresAt: number) {
      await db.batch(
        [
          ["UPDATE sessions SET status = ?, expires_at = ? WHERE code = ?", [status, expiresAt, code]],
          ...(status === "ended" ? [{ sql: "DELETE FROM captions WHERE code = ?", args: [code] }] : []),
        ],
        "write",
      );
    },

    async saveCaption(code: string, expiresAt: number, caption: Caption | null) {
      await db.batch(
        [
          ["UPDATE sessions SET expires_at = ? WHERE code = ?", [expiresAt, code]],
          ...(caption
            ? [
                {
                  sql: "INSERT INTO captions (code, id, en, es) VALUES (?, ?, ?, ?)",
                  args: [code, caption.id, caption.en, caption.es],
                },
                {
                  sql: "DELETE FROM captions WHERE code = ? AND id <= ?",
                  args: [code, caption.id - CAPTION_LIMIT],
                },
              ]
            : []),
        ],
        "write",
      );
    },

    async reserveGroqRequest(now: number, ownerId: string) {
      const day = Math.floor(now / DAY_MS);
      const result = await db.execute({
        sql: `INSERT INTO groq_requests (day, owner_id)
          SELECT ?, ?
          WHERE (SELECT COUNT(*) FROM groq_requests WHERE day = ?) < ?
            AND (SELECT COUNT(*) FROM groq_requests WHERE day = ? AND owner_id = ?) < ?`,
        args: [day, ownerId, day, DAILY_API_REQUESTS, day, ownerId, DAILY_OWNER_REQUESTS],
      });
      return result.rowsAffected === 1;
    },

    async prune(now: number) {
      await db.batch(pruneStatements(now), "write");
    },

    close: () => db.close(),
  };
}

function pruneStatements(now: number) {
  return [
    {
      sql: "DELETE FROM sessions WHERE status = 'ended' AND expires_at <= ?",
      args: [now - ENDED_RETENTION_MS],
    },
    { sql: "DELETE FROM groq_requests WHERE day < ?", args: [Math.floor(now / DAY_MS)] },
  ];
}

export type Store = Awaited<ReturnType<typeof openStore>>;
