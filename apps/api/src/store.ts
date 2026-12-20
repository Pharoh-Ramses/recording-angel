import {
  CAPTION_LIMIT,
  caption as captionSchema,
  languagePair,
  type LanguagePair,
  post as postSchema,
  session as sessionSchema,
  talk as talkSchema,
  talkInfo,
  type Caption,
  type Post,
  type Session,
  type Transcript,
} from "@angel/protocol";
import type { Client, Row } from "@libsql/client";

export { CAPTION_LIMIT };
export const ENDED_RETENTION_MS = 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
const DAILY_OWNER_REQUESTS = 1800;
const DAILY_API_REQUESTS = 12_000;

export type StoredRoom = {
  session: Session;
  recordingId?: string;
  ownerId: string;
  expiresAt: number;
  captions: Caption[];
};

const TALK_ACCESS = `FROM sessions s JOIN recordings r USING (code)
  LEFT JOIN recording_posts p USING (code)
  WHERE s.code IN (
    SELECT code FROM sessions WHERE owner_id = ?
    UNION ALL SELECT code FROM recording_readers WHERE reader_id = ?
  )`;
const TALK_SUMMARY = `SELECT s.code, s.title, s.source, s.target, s.started_at,
  CASE WHEN s.expires_at <= ? THEN 'ended' ELSE s.status END AS status,
  CASE WHEN s.owner_id = ? THEN 'owner' ELSE 'reader' END AS role,
  CASE WHEN p.state IN ('pending', 'failed') THEN p.state END AS formatting,
  CASE WHEN p.content IS NOT NULL THEN json_object(
    s.source, json_object('title', json_extract(p.content, '$.' || s.source || '.title'),
      'summary', json_extract(p.content, '$.' || s.source || '.summary')),
    s.target, json_object('title', json_extract(p.content, '$.' || s.target || '.title'),
      'summary', json_extract(p.content, '$.' || s.target || '.summary'))
  ) END AS preview`;
const UNRECORDED_ENDED = `status = 'ended'
  AND NOT EXISTS (SELECT 1 FROM recordings WHERE recordings.code = sessions.code)`;

function talkSummary(row: Row) {
  const { preview, formatting, ...summary } = row;
  return talkSchema.parse({
    ...summary,
    startedAt: row.started_at,
    ...(typeof preview === "string" && { preview: JSON.parse(preview) }),
    ...(formatting !== null && { formatting }),
  });
}

function talkQueries(code: string, userId: string, now: number) {
  return [
    {
      sql: `${TALK_SUMMARY}, p.content, p.revision,
        CASE WHEN p.audio = 'pcm' AND p.state = 'failed' THEN s.expires_at + ${DAY_MS} END AS audio_retry_until,
        CASE WHEN s.owner_id = ? THEN r.share_token END AS share_token
        ${TALK_ACCESS} AND s.code = ?`,
      args: [now, userId, userId, userId, userId, code],
    },
    {
      sql: `SELECT c.id, c.original, c.translation FROM captions c WHERE c.code IN (
        SELECT s.code ${TALK_ACCESS} AND s.code = ? AND (p.content IS NULL OR s.owner_id = ?)
      ) ORDER BY c.id`,
      args: [userId, userId, code, userId],
    },
  ];
}

function readCaption(row: Row, { source, target }: LanguagePair): Caption {
  return captionSchema.parse({ id: row.id, [source]: row.original, [target]: row.translation });
}

function talkDetails(row: Row, captions: Row[]): Transcript {
  const talk = talkSummary(row);
  return {
    talk,
    captions: captions.map((caption) => readCaption(caption, talk)),
    shareToken: row.share_token === null ? null : String(row.share_token),
    ...(typeof row.audio_retry_until === "number" && { audioRetryUntil: row.audio_retry_until }),
    ...(typeof row.content === "string" && {
      post: postSchema.parse(JSON.parse(row.content)),
      revision: Number(row.revision),
    }),
  };
}

function enqueuePosts(code?: string) {
  return {
    sql: `UPDATE recording_posts SET state = 'pending' WHERE state = 'waiting'
      AND code IN (SELECT code FROM sessions WHERE status = 'ended'${code === undefined ? "" : " AND code = ?"})
      AND (audio = 'pcm' OR EXISTS (SELECT 1 FROM captions WHERE captions.code = recording_posts.code))`,
    args: code === undefined ? [] : [code],
  };
}

export async function openStore(db: Client, now: number) {
  await db.batch(
    [
      `CREATE TABLE IF NOT EXISTS sessions (
      code TEXT PRIMARY KEY, title TEXT NOT NULL, source TEXT NOT NULL, target TEXT NOT NULL,
      status TEXT NOT NULL, started_at INTEGER NOT NULL, owner_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    )`,
      `CREATE TABLE IF NOT EXISTS captions (
      code TEXT NOT NULL, id INTEGER NOT NULL, original TEXT NOT NULL, translation TEXT NOT NULL,
      PRIMARY KEY (code, id)
    ) WITHOUT ROWID`,
      "CREATE TABLE IF NOT EXISTS groq_requests (day INTEGER NOT NULL, owner_id TEXT NOT NULL)",
      "CREATE INDEX IF NOT EXISTS groq_requests_day_owner ON groq_requests (day, owner_id)",
      "CREATE TABLE IF NOT EXISTS recordings (code TEXT PRIMARY KEY, share_token TEXT UNIQUE)",
      `CREATE TABLE IF NOT EXISTS recording_posts (
        code TEXT PRIMARY KEY, job_id TEXT, last_retry_at INTEGER, audio TEXT,
        state TEXT NOT NULL CHECK (state IN ('waiting', 'pending', 'failed', 'ready')),
        content TEXT, revision INTEGER NOT NULL DEFAULT 0
      )`,
      "CREATE INDEX IF NOT EXISTS recording_posts_state ON recording_posts (state)",
      `CREATE TABLE IF NOT EXISTS recording_readers (
        code TEXT NOT NULL, reader_id TEXT NOT NULL, PRIMARY KEY (code, reader_id)
      ) WITHOUT ROWID`,
      "CREATE INDEX IF NOT EXISTS recording_readers_reader ON recording_readers (reader_id, code)",
      "CREATE INDEX IF NOT EXISTS sessions_owner ON sessions (owner_id)",
      "CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions (expires_at)",
    ],
    "write",
  );
  const posts = await db.execute("PRAGMA table_info(recording_posts)");
  if (!posts.rows.some((row) => row.name === "audio")) {
    await db.execute("ALTER TABLE recording_posts ADD COLUMN audio TEXT");
  }
  // Legacy captions were stored in English/Spanish order regardless of which was spoken.
  const columns = await db.execute("PRAGMA table_info(sessions)");
  if (!columns.rows.some((row) => row.name === "target")) {
    await db.batch(
      [
        "ALTER TABLE sessions ADD COLUMN target TEXT",
        "UPDATE sessions SET target = CASE source WHEN 'en' THEN 'es' ELSE 'en' END",
        "ALTER TABLE captions RENAME COLUMN en TO original",
        "ALTER TABLE captions RENAME COLUMN es TO translation",
        `UPDATE captions SET original = translation, translation = original
        WHERE code IN (SELECT code FROM sessions WHERE source = 'es')`,
      ],
      "write",
    );
  }
  await db.batch(
    [
      ["UPDATE sessions SET status = 'ended' WHERE status <> 'ended' AND expires_at <= ?", [now]],
      enqueuePosts(),
      `DELETE FROM captions WHERE code IN (SELECT code FROM sessions WHERE ${UNRECORDED_ENDED})`,
      ...pruneStatements(now),
    ],
    "write",
  );

  return {
    async load(now: number): Promise<StoredRoom[]> {
      const [rooms, captions] = await db.batch(
        [
          [
            `SELECT s.*, CASE WHEN p.audio IS NOT NULL THEN p.job_id END AS recording_id
              FROM sessions s LEFT JOIN recording_posts p USING (code) WHERE s.expires_at > ?`,
            [now - ENDED_RETENTION_MS],
          ],
          [
            `SELECT c.code, c.id, c.original, c.translation, s.source, s.target FROM sessions s JOIN captions c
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
        list.push(readCaption(row, languagePair.parse(row)));
        byCode.set(code, list);
      }
      return rooms!.rows.map((row) => ({
        session: sessionSchema.parse({
          ...row,
          demo: false,
          startedAt: row.started_at,
          ...(row.recording_id && { stream: true }),
        }),
        ...(row.recording_id && { recordingId: String(row.recording_id) }),
        ownerId: String(row.owner_id),
        expiresAt: Number(row.expires_at),
        captions: byCode.get(String(row.code)) ?? [],
      }));
    },

    async create({ session, ownerId, expiresAt, recordingId }: StoredRoom, formatPost = false) {
      const results = await db.batch(
        [
          [
            `INSERT INTO recordings (code) SELECT ? WHERE NOT EXISTS (SELECT 1 FROM sessions WHERE code = ?)`,
            [session.code, session.code],
          ],
          ...(formatPost
            ? [
                {
                  sql: `INSERT INTO recording_posts (code, job_id, state, audio)
                  SELECT ?, ?, 'waiting', ? WHERE NOT EXISTS (SELECT 1 FROM sessions WHERE code = ?)`,
                  args: [
                    session.code,
                    recordingId ?? crypto.randomUUID(),
                    recordingId ? "pcm" : null,
                    session.code,
                  ],
                },
              ]
            : []),
          [
            `INSERT INTO sessions (code, title, source, target, status, started_at, owner_id, expires_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (code) DO NOTHING`,
            [
              session.code,
              session.title,
              session.source,
              session.target,
              session.status,
              session.startedAt,
              ownerId,
              expiresAt,
            ],
          ],
        ],
        "write",
      );
      return results.at(-1)!.rowsAffected === 1;
    },

    async status(code: string, status: Session["status"], expiresAt: number) {
      await db.batch(
        [
          ["UPDATE sessions SET status = ?, expires_at = ? WHERE code = ?", [status, expiresAt, code]],
          ...(status === "ended"
            ? [
                enqueuePosts(code),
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

    async saveCaption({ code, source, target }: Session, expiresAt: number, caption: Caption | null) {
      const [updated] = await db.batch(
        [
          ["UPDATE sessions SET expires_at = ? WHERE code = ? AND status = 'live'", [expiresAt, code]],
          ...(caption
            ? [
                {
                  sql: `INSERT INTO captions (code, id, original, translation)
                    SELECT code, ?, ?, ? FROM sessions WHERE code = ? AND status = 'live'`,
                  args: [caption.id, caption[source]!, caption[target]!, code],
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

    async translateCaption(code: string, id: number, translation: string) {
      await db.execute({
        sql: `UPDATE captions SET translation = ? WHERE code = ? AND id = ? AND translation = ''
          AND EXISTS (SELECT 1 FROM recording_posts p
            WHERE p.code = captions.code AND p.audio = 'pcm' AND p.state <> 'ready')`,
        args: [translation, code, id],
      });
    },

    async talks(userId: string, now: number) {
      const result = await db.execute({
        sql: `${TALK_SUMMARY} ${TALK_ACCESS} ORDER BY s.started_at DESC, s.code`,
        args: [now, userId, userId, userId],
      });
      return result.rows.map(talkSummary);
    },

    async talk(code: string, userId: string, now: number) {
      const [talk, captions] = await db.batch(talkQueries(code, userId, now), "read");
      const row = talk!.rows[0];
      return row ? talkDetails(row, captions!.rows) : null;
    },

    async editPost(code: string, userId: string, now: number, revision: number, post: Post) {
      const keys = Object.keys(post);
      const [updated, talk, captions] = await db.batch(
        [
          {
            sql: `INSERT INTO recording_posts (code, state, content, revision)
              SELECT s.code, 'ready', ?, COALESCE(p.revision, 0) + 1
              FROM sessions s JOIN recordings r USING (code) LEFT JOIN recording_posts p USING (code)
              WHERE s.code = ? AND s.owner_id = ? AND (s.status = 'ended' OR s.expires_at <= ?)
                AND COALESCE(p.revision, 0) = ?
                AND s.source IN (?, ?) AND s.target IN (?, ?)
              ON CONFLICT (code) DO UPDATE SET state = 'ready', content = excluded.content, revision = excluded.revision`,
            args: [JSON.stringify(post), code, userId, now, revision, ...keys, ...keys],
          },
          ...talkQueries(code, userId, now),
        ],
        "write",
      );
      const row = talk!.rows[0];
      if (!row || row.role !== "owner") return null;
      if (row.status !== "ended") return "active";
      if (!keys.includes(String(row.source)) || !keys.includes(String(row.target))) return "languages";
      if (!updated!.rowsAffected) return "stale";
      return talkDetails(row, captions!.rows);
    },

    async disableFormatting() {
      await db.batch(
        [
          "UPDATE recording_posts SET state = 'failed' WHERE state = 'pending' AND audio IS NULL",
          "DELETE FROM recording_posts WHERE state = 'waiting' AND audio IS NULL",
        ],
        "write",
      );
    },

    async retryPost(code: string, userId: string, now: number) {
      const result = await db.execute({
        sql: `UPDATE recording_posts SET state = 'pending', last_retry_at = ?
          WHERE code = ? AND state = 'failed' AND (last_retry_at IS NULL OR last_retry_at <= ?)
            AND EXISTS (SELECT 1 FROM sessions s WHERE s.code = recording_posts.code
              AND s.owner_id = ? AND s.status = 'ended' AND (audio IS NOT 'pcm' OR s.expires_at > ?))`,
        args: [now, code, now - 60_000, userId, now - DAY_MS],
      });
      return result.rowsAffected === 1;
    },

    async nextPost(canRebuild = true) {
      const next = `SELECT code FROM recording_posts WHERE state = 'pending'
        ${canRebuild ? "" : "AND audio IS NOT 'pcm'"} ORDER BY rowid LIMIT 1`;
      const [job, captions] = await db.batch(
        [
          `SELECT s.code, s.source, s.target, s.expires_at, p.job_id, p.audio
            FROM sessions s JOIN recording_posts p USING (code)
            WHERE s.code = (${next})`,
          `SELECT id, original, translation FROM captions JOIN recording_posts p USING (code)
            WHERE code = (${next}) AND p.audio IS NOT 'pcm' ORDER BY id`,
        ],
        "read",
      );
      const row = job!.rows[0];
      if (!row) return null;
      const pair = languagePair.parse(row);
      return {
        code: String(row.code),
        jobId: String(row.job_id),
        audioUntil: row.audio === "pcm" ? Number(row.expires_at) + DAY_MS : null,
        pair,
        captions: captions!.rows.map((caption) => readCaption(caption, pair)),
      };
    },

    async skipEmptyRecording(code: string, jobId: string) {
      const result = await db.execute({
        sql: `DELETE FROM recording_posts WHERE code = ? AND job_id = ? AND state = 'pending'
          AND audio = 'pcm' AND NOT EXISTS (SELECT 1 FROM captions WHERE code = ?)`,
        args: [code, jobId, code],
      });
      return result.rowsAffected === 1;
    },

    async saveRebuild(code: string, jobId: string, pair: LanguagePair, captions: Caption[]) {
      const pending = `code = ? AND job_id = ? AND state = 'pending' AND audio = 'pcm'`;
      const lines = captions.map((line) => [line.id, line[pair.source], line[pair.target]]);
      const [, , updated] = await db.batch(
        [
          [
            `DELETE FROM captions WHERE code = ? AND EXISTS (SELECT 1 FROM recording_posts WHERE ${pending})`,
            [code, code, jobId],
          ],
          [
            `INSERT INTO captions (code, id, original, translation)
              SELECT ?, value ->> 0, value ->> 1, value ->> 2 FROM json_each(?)
              WHERE EXISTS (SELECT 1 FROM recording_posts WHERE ${pending})`,
            [code, JSON.stringify(lines), code, jobId],
          ],
          [`UPDATE recording_posts SET audio = 'rebuilt' WHERE ${pending}`, [code, jobId]],
        ],
        "write",
      );
      return updated!.rowsAffected === 1;
    },

    async retainedRecordings(now: number) {
      const [, retained] = await db.batch(
        [
          [
            `UPDATE recording_posts SET state = 'failed' WHERE audio = 'pcm' AND state = 'pending'
              AND EXISTS (SELECT 1 FROM sessions s WHERE s.code = recording_posts.code AND s.expires_at <= ?)`,
            [now - DAY_MS],
          ],
          [
            `SELECT p.job_id, s.expires_at FROM recording_posts p JOIN sessions s USING (code)
              WHERE p.audio = 'pcm' AND p.state <> 'ready' AND s.expires_at > ?`,
            [now - DAY_MS],
          ],
        ],
        "write",
      );
      return new Map(retained!.rows.map((row) => [String(row.job_id), Number(row.expires_at) + DAY_MS]));
    },

    async finishPost(code: string, jobId: string, post: Post | null) {
      await db.execute({
        sql: `UPDATE recording_posts SET state = ?, content = ?, revision = ?
          WHERE code = ? AND job_id = ? AND state = 'pending'`,
        args: post ? ["ready", JSON.stringify(post), 1, code, jobId] : ["failed", null, 0, code, jobId],
      });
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
      const [reader, , , , owner] = await db.batch(
        [
          ["DELETE FROM recording_readers WHERE code = ? AND reader_id = ?", [code, userId]],
          [`DELETE FROM recording_readers WHERE ${ownedEnded}`, ownerArgs],
          [`DELETE FROM captions WHERE ${ownedEnded}`, ownerArgs],
          [`DELETE FROM recording_posts WHERE ${ownedEnded}`, ownerArgs],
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
      const [, , result] = await db.batch(
        [
          [
            "UPDATE sessions SET status = 'ended' WHERE code = ? AND owner_id = ? AND status <> 'ended' AND expires_at <= ?",
            [code, userId, now],
          ],
          enqueuePosts(code),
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
            `SELECT s.title, s.source, s.target, s.started_at, p.content FROM sessions s JOIN recordings r USING (code)
          LEFT JOIN recording_posts p USING (code) WHERE r.share_token = ?`,
            [token],
          ],
          [
            `SELECT id, original, translation FROM captions WHERE code = (
          SELECT r.code FROM recordings r LEFT JOIN recording_posts p USING (code)
          WHERE r.share_token = ? AND p.content IS NULL
        ) ORDER BY id`,
            [token],
          ],
        ],
        "read",
      );
      const row = talk!.rows[0];
      if (!row) return null;
      const info = talkInfo.parse({ ...row, startedAt: row.started_at });
      return {
        talk: info,
        captions: captions!.rows.map((caption) => readCaption(caption, info)),
        ...(typeof row.content === "string" && { post: postSchema.parse(JSON.parse(row.content)) }),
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
