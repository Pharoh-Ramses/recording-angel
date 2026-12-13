import {
  caption as captionSchema,
  session as sessionSchema,
  talk as talkSchema,
  talkInfo,
  type Caption,
  type Session,
} from "@angel/protocol";
import type { Client, Row } from "@libsql/client";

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

const TALK_ACCESS = `FROM sessions s JOIN recordings r USING (code)
  WHERE s.code IN (
    SELECT code FROM sessions WHERE owner_id = ?
    UNION ALL SELECT code FROM recording_readers WHERE reader_id = ?
  )`;
const TALK_SUMMARY = `SELECT s.code, s.title, s.source, s.started_at,
  CASE WHEN s.expires_at <= ? THEN 'ended' ELSE s.status END AS status,
  CASE WHEN s.owner_id = ? THEN 'owner' ELSE 'reader' END AS role`;
const UNRECORDED_ENDED = `status = 'ended'
  AND NOT EXISTS (SELECT 1 FROM recordings WHERE recordings.code = sessions.code)`;

function talkSummary(row: Row) {
  return talkSchema.parse({ ...row, startedAt: row.started_at });
}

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
      "CREATE TABLE IF NOT EXISTS recordings (code TEXT PRIMARY KEY, share_token TEXT UNIQUE)",
      `CREATE TABLE IF NOT EXISTS recording_readers (
        code TEXT NOT NULL, reader_id TEXT NOT NULL, PRIMARY KEY (code, reader_id)
      ) WITHOUT ROWID`,
      "CREATE INDEX IF NOT EXISTS recording_readers_reader ON recording_readers (reader_id, code)",
      "CREATE INDEX IF NOT EXISTS sessions_owner ON sessions (owner_id)",
      "CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions (expires_at)",
    ],
    "write",
  );
  await db.batch(
    [
      ["UPDATE sessions SET status = 'ended' WHERE status <> 'ended' AND expires_at <= ?", [now]],
      `DELETE FROM captions WHERE code IN (SELECT code FROM sessions WHERE ${UNRECORDED_ENDED})`,
      ...pruneStatements(now),
    ],
    "write",
  );

  return {
    async load(now: number): Promise<StoredRoom[]> {
      const [rooms, captions] = await db.batch(
        [
          ["SELECT * FROM sessions WHERE expires_at > ?", [now - ENDED_RETENTION_MS]],
          [
            `SELECT c.code, c.id, c.en, c.es FROM sessions s JOIN captions c
              ON c.code = s.code AND c.id >= COALESCE((
                SELECT id FROM captions WHERE code = s.code ORDER BY id DESC LIMIT 1 OFFSET ?
              ), 0)
              WHERE s.status <> 'ended' AND s.expires_at > ? ORDER BY s.code, c.id`,
            [CAPTION_LIMIT - 1, now],
          ],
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
      const [, result] = await db.batch(
        [
          [
            `INSERT INTO recordings (code) SELECT ? WHERE NOT EXISTS (SELECT 1 FROM sessions WHERE code = ?)`,
            [session.code, session.code],
          ],
          [
            `INSERT INTO sessions (code, title, source, status, started_at, owner_id, expires_at)
          VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (code) DO NOTHING`,
            [
              session.code,
              session.title,
              session.source,
              session.status,
              session.startedAt,
              ownerId,
              expiresAt,
            ],
          ],
        ],
        "write",
      );
      return result!.rowsAffected === 1;
    },

    async status(code: string, status: Session["status"], expiresAt: number) {
      await db.batch(
        [
          ["UPDATE sessions SET status = ?, expires_at = ? WHERE code = ?", [status, expiresAt, code]],
          ...(status === "ended"
            ? [
                {
                  sql: `DELETE FROM captions WHERE code = ?
                AND NOT EXISTS (SELECT 1 FROM recordings WHERE code = ?)`,
                  args: [code, code],
                },
              ]
            : []),
        ],
        "write",
      );
    },

    async saveCaption(code: string, expiresAt: number, caption: Caption | null) {
      const [updated] = await db.batch(
        [
          ["UPDATE sessions SET expires_at = ? WHERE code = ? AND status = 'live'", [expiresAt, code]],
          ...(caption
            ? [
                {
                  sql: `INSERT INTO captions (code, id, en, es)
                    SELECT code, ?, ?, ? FROM sessions WHERE code = ? AND status = 'live'`,
                  args: [caption.id, caption.en, caption.es, code],
                },
                {
                  sql: `DELETE FROM captions WHERE code = ? AND id <= ?
                    AND NOT EXISTS (SELECT 1 FROM recordings WHERE code = ?)
                    AND EXISTS (SELECT 1 FROM sessions WHERE code = ? AND status = 'live')`,
                  args: [code, caption.id - CAPTION_LIMIT, code, code],
                },
              ]
            : []),
        ],
        "write",
      );
      return updated!.rowsAffected === 1;
    },

    async talks(userId: string, now: number) {
      const result = await db.execute({
        sql: `${TALK_SUMMARY} ${TALK_ACCESS} ORDER BY s.started_at DESC, s.code`,
        args: [now, userId, userId, userId],
      });
      return result.rows.map(talkSummary);
    },

    async talk(code: string, userId: string, now: number) {
      const [talk, captions] = await db.batch(
        [
          [
            `${TALK_SUMMARY}, CASE WHEN s.owner_id = ? THEN r.share_token END AS share_token
          ${TALK_ACCESS} AND s.code = ?`,
            [now, userId, userId, userId, userId, code],
          ],
          [
            `SELECT c.id, c.en, c.es FROM captions c WHERE c.code IN (
          SELECT s.code ${TALK_ACCESS} AND s.code = ?
        ) ORDER BY c.id`,
            [userId, userId, code],
          ],
        ],
        "read",
      );
      const row = talk!.rows[0];
      if (!row) return null;
      return {
        talk: talkSummary(row),
        captions: captions!.rows.map((caption) => captionSchema.parse(caption)),
        shareToken: row.share_token === null ? null : String(row.share_token),
      };
    },

    async saveTalk(code: string, userId: string, now: number) {
      const eligible = `FROM sessions s JOIN recordings r USING (code)
        WHERE s.code = ? AND s.status IN ('live', 'paused') AND s.expires_at > ?`;
      const [, result] = await db.batch(
        [
          [
            `INSERT OR IGNORE INTO recording_readers (code, reader_id)
          SELECT s.code, ? ${eligible} AND s.owner_id <> ?`,
            [userId, code, now, userId],
          ],
          [`SELECT 1 ${eligible}`, [code, now]],
        ],
        "write",
      );
      return Boolean(result!.rows.length);
    },

    async deleteTalk(code: string, userId: string, now: number) {
      const ownedEnded = `code IN (
        SELECT s.code FROM sessions s JOIN recordings r USING (code)
        WHERE s.code = ? AND s.owner_id = ? AND (s.status = 'ended' OR s.expires_at <= ?)
      )`;
      const ownerArgs = [code, userId, now];
      const [reader, , , owner] = await db.batch(
        [
          ["DELETE FROM recording_readers WHERE code = ? AND reader_id = ?", [code, userId]],
          [`DELETE FROM recording_readers WHERE ${ownedEnded}`, ownerArgs],
          [`DELETE FROM captions WHERE ${ownedEnded}`, ownerArgs],
          [`DELETE FROM sessions WHERE ${ownedEnded}`, ownerArgs],
          [
            "DELETE FROM recordings WHERE code = ? AND NOT EXISTS (SELECT 1 FROM sessions WHERE code = ?)",
            [code, code],
          ],
        ],
        "write",
      );
      if (owner!.rowsAffected) return "deleted";
      if (reader!.rowsAffected) return "removed";
      return null;
    },

    async setShare(code: string, userId: string, token: string | null, now: number) {
      const [, result] = await db.batch(
        [
          [
            "UPDATE sessions SET status = 'ended' WHERE code = ? AND owner_id = ? AND status <> 'ended' AND expires_at <= ?",
            [code, userId, now],
          ],
          [
            `UPDATE recordings SET share_token = ${token === null ? "NULL" : "COALESCE(share_token, ?)"}
              WHERE code IN (SELECT code FROM sessions WHERE code = ? AND owner_id = ? AND (status = 'ended' OR expires_at <= ?))
              RETURNING share_token`,
            token === null ? [code, userId, now] : [token, code, userId, now],
          ],
        ],
        "write",
      );
      return result!.rows[0];
    },

    async sharedTalk(token: string) {
      const [talk, captions] = await db.batch(
        [
          [
            `SELECT s.title, s.source, s.started_at FROM sessions s JOIN recordings r USING (code)
          WHERE r.share_token = ?`,
            [token],
          ],
          [
            `SELECT id, en, es FROM captions WHERE code = (
          SELECT code FROM recordings WHERE share_token = ?
        ) ORDER BY id`,
            [token],
          ],
        ],
        "read",
      );
      const row = talk!.rows[0];
      if (!row) return null;
      return {
        talk: talkInfo.parse({ ...row, startedAt: row.started_at }),
        captions: captions!.rows.map((caption) => captionSchema.parse(caption)),
      };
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
      sql: `DELETE FROM sessions WHERE expires_at <= ? AND ${UNRECORDED_ENDED}`,
      args: [now - ENDED_RETENTION_MS],
    },
    { sql: "DELETE FROM groq_requests WHERE day < ?", args: [Math.floor(now / DAY_MS)] },
  ];
}

export type Store = Awaited<ReturnType<typeof openStore>>;
