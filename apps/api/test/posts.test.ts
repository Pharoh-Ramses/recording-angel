import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import type { Session } from "@angel/protocol";
import type { Rebuild } from "../src/batch";
import { startPosts, type PostFormatter } from "../src/posts";
import { recordingFile } from "../src/recording";
import { createRooms } from "../src/rooms";
import { openStore, type Store } from "../src/store";

const session: Session = {
  code: "TALK2345",
  title: "Class",
  source: "en",
  target: "es",
  status: "live",
  startedAt: 0,
  demo: false,
  stream: true,
};
const { code } = session;
const live = { id: 1, en: "Test", es: "" };
const rebuilt = [{ id: 1, en: "Today's class.", es: "La clase de hoy." }];
const article = {
  en: { title: "Class", summary: "The class.", body: "Today's class." },
  es: { title: "Clase", summary: "La clase.", body: "La clase de hoy." },
};
const day = 24 * 60 * 60_000;
let directory: string;
let store: Store;
let posts: ReturnType<typeof startPosts> | undefined;
let time: number;
const now = () => time;
const details = () => store.talk(code, "owner", now());

function open() {
  return openStore(createClient({ url: "file:" + join(directory, "test.db") }), now());
}

function start(rebuild: Rebuild, format: PostFormatter = async () => article) {
  posts = startPosts(store, format, { directory, rebuild }, now);
  return posts;
}

async function blockRebuild() {
  const { promise, resolve } = Promise.withResolvers<AbortSignal>();
  const worker = start((_path, _pair, signal) => {
    resolve(signal);
    return new Promise(() => {});
  });
  return { worker, signal: await promise };
}

beforeEach(async () => {
  time = 0;
  directory = await mkdtemp(join(tmpdir(), "archive-"));
  store = await open();
});

afterEach(async () => {
  posts?.stop();
  posts = undefined;
  store.close();
  await rm(directory, { recursive: true });
});

async function record() {
  const recordingId = crypto.randomUUID();
  const room = { session, ownerId: "owner", expiresAt: 100, captions: [], recordingId };
  await store.create(room, true);
  const path = recordingFile(directory, recordingId);
  await Bun.write(path, new Uint8Array([0, 0, 1, 0]));
  return { path, room, exists: () => Bun.file(path).exists() };
}

async function until(condition: () => Promise<boolean>) {
  for (let i = 0; i < 200; i++) {
    if (await condition()) return;
    await Bun.sleep(5);
  }
  throw new Error("Archive job did not settle");
}

test("a stream survives restart and rebuilds after offline expiry even without live captions", async () => {
  const { path, room, exists } = await record();
  store.close();
  store = await open();
  expect(await store.load(now())).toEqual([room]);
  store.close();
  time = 200;
  store = await open();
  await store.disableFormatting();
  start(async (file) => {
    expect(file).toBe(path);
    expect(await Bun.file(file).bytes()).toEqual(new Uint8Array([0, 0, 1, 0]));
    return rebuilt;
  });
  await until(async () => Boolean((await details())?.post));
  expect(await details()).toMatchObject({ post: article, revision: 1, captions: rebuilt });
  expect(await exists()).toBe(false);
});

test("older formatting jobs with UUIDs stay on the caption-only path after migration", async () => {
  const { stream, ...legacy } = session;
  await store.create({ session: legacy, ownerId: "owner", expiresAt: 100, captions: [] }, true);
  await store.saveCaption(legacy, 100, live);
  store.close();
  const db = createClient({ url: "file:" + join(directory, "test.db") });
  await db.execute("ALTER TABLE recording_posts DROP COLUMN audio");
  store = await openStore(db, now());
  const [room] = await store.load(now());
  expect(room?.session).toEqual(legacy);
  expect(room?.recordingId).toBeUndefined();
  await store.status(code, "ended", now());
  expect(await store.nextPost()).toMatchObject({ audioUntil: null, captions: [live] });
});

test("shutdown leaves the recording and interrupted job ready to resume", async () => {
  const { exists } = await record();
  await store.status(code, "ended", now());
  const { worker, signal } = await blockRebuild();
  worker.stop();
  expect(signal.aborted).toBe(true);
  store.close();
  store = await open();
  expect(await exists()).toBe(true);
  expect((await details())?.talk.formatting).toBe("pending");
  start(async () => rebuilt);
  await until(async () => Boolean((await details())?.post));
  expect(await exists()).toBe(false);
});

test("a restart after saving rebuilt captions cleans leftover audio and retries only formatting", async () => {
  const { path, exists } = await record();
  await store.saveCaption(session, 100, live);
  await store.translateCaption(code, 1, "Prueba");
  await store.translateCaption(code, 1, "Too late");
  expect((await details())?.captions).toEqual([{ ...live, es: "Prueba" }]);
  await store.status(code, "ended", now());
  const worker = start(
    async () => rebuilt,
    async () => {
      throw new Error("Unavailable");
    },
  );
  await until(async () => (await details())?.talk.formatting === "failed");
  expect(await exists()).toBe(false);
  worker.stop();
  store.close();
  await Bun.write(path, new Uint8Array(4));
  store = await open();
  await store.translateCaption(code, 1, "Late");
  expect((await details())?.captions).toEqual(rebuilt);
  expect(await store.retryPost(code, "owner", now())).toBe(true);
  posts = startPosts(
    store,
    async (_pair, captions) => {
      expect(captions).toEqual(rebuilt);
      return article;
    },
    { directory },
    now,
  );
  await until(async () => Boolean((await details())?.post) && !(await exists()));
});

test("a failed rebuild keeps live captions and audio available for owner retry", async () => {
  const { exists } = await record();
  await store.saveCaption(session, 100, live);
  await store.status(code, "ended", now());
  let failed = false;
  const worker = start(async () => {
    if (failed) return rebuilt;
    failed = true;
    throw new Error("Provider failure");
  });
  await until(async () => (await details())?.talk.formatting === "failed");
  expect((await details())?.captions).toEqual([live]);
  expect(await exists()).toBe(true);
  expect(await store.retryPost(code, "owner", now())).toBe(true);
  worker.wake();
  await until(async () => Boolean((await details())?.post));
  expect((await details())?.captions).toEqual(rebuilt);
  expect(await exists()).toBe(false);
});

test("keyless cleanup respects the 24-hour deadline, removes orphans and ignores unrelated files", async () => {
  const { exists } = await record();
  await store.status(code, "ended", now());
  const orphan = recordingFile(directory, crypto.randomUUID());
  const other = join(directory, "unrelated.pcm");
  await Bun.write(orphan, "orphan");
  await Bun.write(other, "other");
  time = day - 100;
  const rooms = await createRooms(
    {
      demo: false,
      store,
      recordingDirectory: directory,
      provider: async () => null,
      verifyOwner: async () => null,
    },
    now,
  );
  try {
    await until(async () => !(await Bun.file(orphan).exists()));
    expect(await exists()).toBe(true);
    time = day;
    await until(async () => !(await exists()));
    expect(await Bun.file(other).exists()).toBe(true);
    expect((await details())?.talk.formatting).toBe("failed");
    expect((await details())?.audioRetryUntil).toBe(day);
    expect(await store.retryPost(code, "owner", now())).toBe(false);
    expect(() => recordingFile(directory, "../other")).toThrow();
  } finally {
    rooms.stop();
  }
});

test("owner edits and deletion cancel audio jobs and stale writes cannot replace a new talk", async () => {
  const { room, exists } = await record();
  await store.saveCaption(session, 100, live);
  await store.status(code, "ended", now());
  const { worker, signal } = await blockRebuild();
  await store.editPost(code, "owner", now(), 0, article);
  worker.cancel(code);
  expect(signal.aborted).toBe(true);
  await until(async () => !(await exists()));
  expect(await store.saveRebuild(code, room.recordingId, session, rebuilt)).toBe(false);
  await store.finishPost(code, room.recordingId, null);
  expect(await details()).toMatchObject({ post: article, captions: [live] });
  expect(await store.deleteTalk(code, "owner", now())).toBe("deleted");

  const next = await record();
  await store.status(code, "ended", now());
  expect(await store.saveRebuild(code, room.recordingId, session, rebuilt)).toBe(false);
  await store.finishPost(code, room.recordingId, article);
  expect(await details()).toMatchObject({ talk: { formatting: "pending" }, captions: [] });
  expect(await store.deleteTalk(code, "owner", now())).toBe("deleted");
  worker.cancel(code);
  await until(async () => !(await next.exists()));
  expect(await details()).toBeNull();
});

test("ending before any audio arrives does not generate a post or report a failed transcription", async () => {
  const { path, exists } = await record();
  await Bun.write(path, new Uint8Array());
  await store.status(code, "ended", now());
  start(async () => {
    throw new Error("No audio to transcribe");
  });
  await until(async () => (await details())?.talk.formatting !== "pending");
  const result = await details();
  expect(result?.talk.formatting).toBeUndefined();
  expect(result?.post).toBeUndefined();
  expect(result?.captions).toEqual([]);
  await until(async () => !(await exists()));
});

test("an empty second pass cannot erase live speech", async () => {
  const { exists } = await record();
  await store.saveCaption(session, 100, live);
  await store.status(code, "ended", now());
  start(async () => []);
  await until(async () => (await details())?.talk.formatting === "failed");
  expect((await details())?.captions).toEqual([live]);
  expect(await exists()).toBe(true);
});

test("a meeting ended before connecting its microphone has no job to retry", async () => {
  const { path } = await record();
  await rm(path);
  await store.status(code, "ended", now());
  start(async () => {
    throw new Error("Missing file");
  });
  await until(async () => (await details())?.talk.formatting !== "pending");
  expect((await details())?.talk.formatting).toBeUndefined();
});
