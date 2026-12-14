import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { session, event, transcript, type Caption, type Post, type SessionEvent } from "@angel/protocol";
import { createClient } from "@libsql/client";
import { groqProvider } from "../src/audio";
import { clerkOwnerVerifier } from "../src/index";
import { startApi } from "../src/server";
import { openStore } from "../src/store";
import type { PostFormatter } from "../src/posts";

const WEB_ORIGIN = "http://localhost:3000";
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
});

test("demo viewers receive captions, accurate counts, and pause, resume, and end events", async () => {
  const api = await startApi({ port: 0, webOrigin: WEB_ORIGIN, mode: { demo: true } });
  cleanup.push(api.stop);
  const url = api.server.url;
  expect(await (await fetch(new URL("/health", url))).json()).toEqual({ ok: true });
  await error(await create(url), 401);
  await error(await create(url, "demo", "fr"), 400);

  const room = session.parse(await (await create(url, "demo", "en", true, true)).json());
  expect(room).toMatchObject({ title: "Sunday meeting", status: "live", demo: true });
  await error(await library(url, "/talks", "GET", "demo"), 401);
  await error(await library(url, `/talks/${room.code}/save`, "POST", "demo"), 401);
  await error(await edit(url, room.code, "demo", { revision: 0, post: BLOG_POST }), 401);
  await error(await library(url, `/shared/${"x".repeat(43)}`), 404);
  expect(room.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
  const host = connect(url, room.code, true);
  expect(await host.next()).toEqual({ type: "snapshot", session: room, captions: [], listeners: 0 });
  const first = connect(url, room.code);
  expect(await first.next()).toMatchObject({ type: "snapshot", listeners: 1 });
  expect(await host.next()).toEqual({ type: "listeners", listeners: 1 });
  const second = connect(url, room.code);
  expect(await second.next()).toMatchObject({ type: "snapshot", listeners: 2 });
  expect(await first.next()).toEqual({ type: "listeners", listeners: 2 });
  expect(await host.next()).toEqual({ type: "listeners", listeners: 2 });

  const caption = await first.next();
  expect(await second.next()).toEqual(caption);
  expect(await host.next()).toEqual(caption);
  expect(caption).toMatchObject({
    type: "caption",
    caption: { id: 1, en: expect.any(String), es: expect.any(String) },
  });

  second.socket.close();
  expect(await first.next()).toEqual({ type: "listeners", listeners: 1 });
  await error(await post(url, room.code, "pause"), 401);
  expect(await (await post(url, room.code, "pause", "demo")).json()).toMatchObject({ status: "paused" });
  expect(await first.next()).toEqual({ type: "status", status: "paused" });
  const returning = connect(url, room.code);
  expect(await returning.next()).toMatchObject({
    type: "snapshot",
    session: { status: "paused" },
    captions: [expect.objectContaining({ id: 1 })],
    listeners: 2,
  });
  expect(await first.next()).toEqual({ type: "listeners", listeners: 2 });
  await error(await post(url, room.code, "audio", "demo", wav()), 409);
  expect((await post(url, room.code, "resume", "demo")).status).toBe(200);
  expect(await returning.next()).toEqual({ type: "status", status: "live" });
  expect(await returning.next()).toMatchObject({ type: "caption", caption: { id: 2 } });

  expect((await post(url, room.code, "end", "demo")).status).toBe(200);
  expect(await returning.next()).toEqual({ type: "status", status: "ended" });
  expect(await returning.closed).toBe(1000);
  const late = connect(url, room.code);
  expect(await late.next()).toMatchObject({ type: "snapshot", session: { status: "ended" }, captions: [] });
  expect(await late.closed).toBe(1000);
  const missing = connect(url, "00000000");
  expect(await missing.closed).toBe(4404);
});

test("live uploads use Clerk ownership, validate WAVs, and publish Groq captions in order", async () => {
  const fixture = await liveFixture();
  const { owner, other, wrongParty, transcriptions, translations } = fixture;
  const api = await fixture.start();
  const url = api.server.url;
  await error(await create(url, "demo"), 401);
  await error(await create(url, wrongParty), 401);
  await error(await create(url, owner, "en", false), 409);
  await error(await create(url), 401);
  const preflight = await fetch(new URL("/sessions", url), {
    method: "OPTIONS",
    headers: { Origin: WEB_ORIGIN },
  });
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get("access-control-allow-origin")).toBe(WEB_ORIGIN);
  const creation = await create(url, owner, "es");
  expect(creation.status).toBe(201);
  const room = session.parse(await creation.json());
  expect(room).toMatchObject({ demo: false, source: "es", target: "en", status: "live" });

  const viewer = connect(url, room.code);
  expect(await viewer.next()).toMatchObject({ type: "snapshot", captions: [], listeners: 1 });
  const host = connect(url, room.code, true);
  expect(await host.next()).toMatchObject({ type: "snapshot", listeners: 1 });
  await error(await post(url, room.code, "audio", other, wav()), 403);
  await error(await post(url, room.code, "end", other), 403);
  await error(
    await post(url, room.code, "audio", owner, new Blob([wav()], { type: "application/octet-stream" })),
    415,
  );
  await error(await post(url, room.code, "audio", owner, wav(1, 100, 2)), 400);
  await error(await post(url, room.code, "audio", owner, wav(1, 176_001)), 413);
  expect(transcriptions).toEqual([]);

  const first = post(url, room.code, "audio", owner, wav(1, 176_000));
  await until(() => transcriptions.length >= 1);
  expect(transcriptions).toEqual([1]);
  const second = post(url, room.code, "audio", owner, wav(2));
  const caption1: SessionEvent = {
    type: "caption",
    caption: { id: 1, es: "Mensaje 1 de la estaca.", en: "Stake message 1." },
  };
  const caption2: SessionEvent = {
    type: "caption",
    caption: { id: 2, es: "Mensaje 2 de la estaca.", en: "Stake message 2." },
  };
  for (const peer of [viewer, host]) {
    for (const caption of [caption1, caption2]) {
      expect(await peer.next()).toEqual({ type: "status", status: "live", transcribing: true });
      expect(await peer.next()).toEqual({ type: "status", status: "live", transcribing: false });
      expect(await peer.next()).toEqual(caption);
    }
  }
  expect((await first).status).toBe(204);
  expect((await second).status).toBe(204);
  expect(transcriptions).toEqual([1, 2]);
  expect(translations).toEqual([1, 2]);

  const inFlight = post(url, room.code, "audio", owner, wav(3));
  await until(() => transcriptions.length >= 3);
  expect(transcriptions).toEqual([1, 2, 3]);
  expect(await viewer.next()).toMatchObject({ type: "status", transcribing: true });
  const midClip = connect(url, room.code, true);
  expect(await midClip.next()).toMatchObject({ type: "snapshot", transcribing: true });
  expect((await post(url, room.code, "end", owner)).status).toBe(200);
  expect(await viewer.next()).toEqual({ type: "status", status: "ended" });
  expect(await viewer.closed).toBe(1000);
  await error(await inFlight, 409);
  await error(await post(url, room.code, "resume", owner), 409);
  expect(translations).toEqual([1, 2]);
  const reconnect = connect(url, room.code);
  expect(await reconnect.next()).toMatchObject({
    type: "snapshot",
    session: { status: "ended" },
    captions: [],
  });
}, 10_000);

test("restart bounds public replay and keeps full bilingual recordings for owners and saved readers", async () => {
  const fixture = await liveFixture();
  let now = Date.now();
  const api = await fixture.start(() => now);
  const url = api.server.url;
  const room = session.parse(await (await create(url, fixture.owner)).json());
  for (let id = 4; id <= 55; id++) {
    expect((await post(url, room.code, "audio", fixture.owner, wav(id))).status).toBe(204);
  }
  const talk = `/talks/${room.code}`;
  expect((await library(url, `${talk}/save`, "POST", fixture.other)).status).toBe(204);
  await api.stop();

  const restarted = await fixture.start(() => now);
  const viewer = connect(restarted.server.url, room.code);
  const snapshot = await viewer.next();
  expect(snapshot.type).toBe("snapshot");
  if (snapshot.type !== "snapshot") throw new Error("Expected a snapshot");
  expect(snapshot.captions.map(({ id }) => id)).toEqual(Array.from({ length: 50 }, (_, index) => index + 3));
  expect(snapshot.captions.at(-1)).toEqual({ id: 52, en: "Ward message 55.", es: "Mensaje 55 del barrio." });
  const expectedCaptions = Array.from({ length: 52 }, (_, index) => ({
    id: index + 1,
    en: `Ward message ${index + 4}.`,
    es: `Mensaje ${index + 4} del barrio.`,
  }));
  for (const [token, role] of [
    [fixture.owner, "owner"],
    [fixture.other, "reader"],
  ] as const) {
    expect(await (await library(restarted.server.url, talk, "GET", token)).json()).toEqual({
      talk: {
        code: room.code,
        title: room.title,
        source: "en",
        target: "es",
        startedAt: room.startedAt,
        status: "live",
        role,
      },
      captions: expectedCaptions,
      shareToken: null,
    });
  }
  expect((await post(restarted.server.url, room.code, "audio", fixture.owner, wav(56))).status).toBe(204);
  expect(await viewer.next()).toMatchObject({ type: "status", transcribing: true });
  expect(await viewer.next()).toMatchObject({ type: "status", transcribing: false });
  expect(await viewer.next()).toMatchObject({ type: "caption", caption: { id: 53 } });

  now += 21 * 60_000;
  await error(await library(restarted.server.url, `${talk}/save`, "POST", fixture.other), 404);
  const expired = connect(restarted.server.url, room.code);
  expect(await expired.next()).toMatchObject({
    type: "snapshot",
    session: { status: "ended" },
    captions: [],
  });
  expect(await viewer.next()).toEqual({ type: "status", status: "ended" });
  await error(await post(restarted.server.url, room.code, "audio", fixture.owner, wav()), 409);
  const share = await library(restarted.server.url, `${talk}/share`, "POST", fixture.owner);
  expect(share.status).toBe(200);
  const { token } = (await share.json()) as { token: string };
  await restarted.stop();

  now += 60 * 60_000;
  const archived = (await fixture.start(() => now)).server.url;
  expect(await connect(archived, room.code).closed).toBe(4404);
  expectedCaptions.push({ id: 53, en: "Ward message 56.", es: "Mensaje 56 del barrio." });
  expect(await (await library(archived, `/shared/${token}`)).json()).toEqual({
    talk: { title: room.title, source: "en", target: "es", startedAt: room.startedAt },
    captions: expectedCaptions,
  });
  expect(await (await library(archived, talk, "GET", fixture.other)).json()).toMatchObject({
    talk: { status: "ended", role: "reader" },
    captions: expectedCaptions,
    shareToken: null,
  });
}, 10_000);

test("library access, sharing, removal and deletion enforce owner and reader permissions", async () => {
  const fixture = await liveFixture();
  const { owner, other, wrongParty } = fixture;
  let now = Date.now();
  const url = (await fixture.start(() => now)).server.url;
  const room = session.parse(await (await create(url, owner, "es")).json());
  now++;
  const newer = session.parse(await (await create(url, owner)).json());
  const talk = `/talks/${room.code}`;
  const save = `${talk}/save`;
  const share = `${talk}/share`;
  await error(await library(url, "/talks"), 401);
  await error(await library(url, talk, "GET", wrongParty), 401);
  await error(await library(url, talk, "GET", other), 404);
  await error(await library(url, talk, "DELETE", owner), 404);
  await error(await library(url, share, "POST", owner), 404);
  expect(await (await library(url, "/talks", "GET", other)).json()).toEqual([]);
  expect((await post(url, room.code, "audio", owner, wav(4))).status).toBe(204);

  const preflight = await library(url, talk, "OPTIONS", undefined, WEB_ORIGIN);
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get("access-control-allow-methods")).toBe("GET, DELETE, OPTIONS");
  expect(preflight.headers.get("access-control-allow-origin")).toBe(WEB_ORIGIN);
  await error(await library(url, talk, "OPTIONS", undefined, `${WEB_ORIGIN}.example`), 403);

  expect((await post(url, room.code, "pause", owner)).status).toBe(200);
  for (const user of [owner, other, other]) {
    expect((await library(url, save, "POST", user)).status).toBe(204);
  }
  const ownerList = await library(url, "/talks", "GET", owner);
  expect(ownerList.headers.get("cache-control")).toBe("no-store");
  expect(await ownerList.json()).toEqual([
    {
      code: newer.code,
      title: newer.title,
      source: "en",
      target: "es",
      startedAt: now,
      status: "live",
      role: "owner",
    },
    {
      code: room.code,
      title: room.title,
      source: "es",
      target: "en",
      startedAt: room.startedAt,
      status: "paused",
      role: "owner",
    },
  ]);
  expect(await (await library(url, "/talks", "GET", other)).json()).toEqual([
    {
      code: room.code,
      title: room.title,
      source: "es",
      target: "en",
      startedAt: room.startedAt,
      status: "paused",
      role: "reader",
    },
  ]);
  expect((await library(url, talk, "DELETE", other)).status).toBe(204);
  await error(await library(url, talk, "GET", other), 404);
  expect((await library(url, save, "POST", other)).status).toBe(204);
  expect((await post(url, room.code, "end", owner)).status).toBe(200);
  await error(await library(url, save, "POST", other), 404);
  await error(await library(url, share, "POST", other), 404);
  await error(await library(url, share, "DELETE", other), 404);
  const responses = await Promise.all([
    library(url, share, "POST", owner),
    library(url, share, "POST", owner),
  ]);
  const [first, second] = (await Promise.all(responses.map((response) => response.json()))) as {
    token: string;
  }[];
  expect(first!.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(second).toEqual(first);
  const publicPath = `/shared/${first!.token}`;
  expect(await (await library(url, talk, "GET", owner)).json()).toMatchObject({ shareToken: first!.token });
  expect(await (await library(url, talk, "GET", other)).json()).toMatchObject({ shareToken: null });
  const publicResponse = await library(url, publicPath);
  expect(publicResponse.headers.get("cache-control")).toBe("no-store");
  expect(await publicResponse.json()).toEqual({
    talk: { title: room.title, source: room.source, target: room.target, startedAt: room.startedAt },
    captions: [{ id: 1, en: "Stake message 4.", es: "Mensaje 4 de la estaca." }],
  });
  expect((await library(url, share, "DELETE", owner)).status).toBe(204);
  await error(await library(url, publicPath), 404);
  const replacement = (await (await library(url, share, "POST", owner)).json()) as { token: string };
  expect(replacement.token).not.toBe(first!.token);
  expect((await library(url, talk, "DELETE", owner)).status).toBe(204);
  await error(await library(url, talk, "GET", owner), 404);
  await error(await library(url, talk, "GET", other), 404);
  await error(await library(url, `/shared/${replacement.token}`), 404);
  const db = createClient({ url: fixture.databaseUrl });
  try {
    const [captions, readers, sessions, recordings] = await db.batch(
      [
        ["SELECT id FROM captions WHERE code = ?", [room.code]],
        ["SELECT reader_id FROM recording_readers WHERE code = ?", [room.code]],
        ["SELECT code FROM sessions WHERE code = ?", [room.code]],
        ["SELECT code FROM recordings WHERE code = ?", [room.code]],
      ],
      "read",
    );
    expect(captions!.rows).toEqual([]);
    expect(readers!.rows).toEqual([]);
    expect(sessions!.rows).toEqual([]);
    expect(recordings!.rows).toEqual([]);
  } finally {
    db.close();
  }
  expect(await connect(url, room.code).closed).toBe(4404);
});

test("pre-feature meetings retain public behavior and age out without entering the library", async () => {
  const fixture = await liveFixture();
  const code = "OLDROOM2";
  const talk = `/talks/${code}`;
  let now = Date.now();
  const legacy = createClient({ url: fixture.databaseUrl });
  try {
    await legacy.batch(
      [
        `CREATE TABLE sessions (
        code TEXT PRIMARY KEY, title TEXT NOT NULL, source TEXT NOT NULL, status TEXT NOT NULL,
        started_at INTEGER NOT NULL, owner_id TEXT NOT NULL, expires_at INTEGER NOT NULL
      )`,
        `CREATE TABLE captions (
        code TEXT NOT NULL, id INTEGER NOT NULL, en TEXT NOT NULL, es TEXT NOT NULL,
        PRIMARY KEY (code, id)
      ) WITHOUT ROWID`,
        [
          "INSERT INTO sessions VALUES (?, 'Older room', 'en', 'live', ?, 'user_host', ?)",
          [code, now, now + 1],
        ],
        ["INSERT INTO captions VALUES (?, 1, 'One', 'Uno')", [code]],
        ["INSERT INTO sessions VALUES ('OLDROOM3', 'Sala', 'es', 'live', ?, 'user_host', ?)", [now, now + 1]],
        "INSERT INTO captions VALUES ('OLDROOM3', 1, 'Two', 'Dos')",
      ],
      "write",
    );
    const live = await fixture.start(() => now);
    expect(await connect(live.server.url, code).next()).toMatchObject({
      type: "snapshot",
      session: { source: "en", target: "es" },
      captions: [{ id: 1, en: "One", es: "Uno" }],
    });
    expect(await connect(live.server.url, "OLDROOM3").next()).toMatchObject({
      session: { source: "es", target: "en" },
      captions: [{ id: 1, en: "Two", es: "Dos" }],
    });
    expect(await (await library(live.server.url, "/talks", "GET", fixture.owner)).json()).toEqual([]);
    await error(await library(live.server.url, `${talk}/save`, "POST", fixture.other), 404);
    await live.stop();

    now++;
    const expired = await fixture.start(() => now);
    expect(await connect(expired.server.url, code).next()).toMatchObject({
      type: "snapshot",
      session: { status: "ended" },
      captions: [],
    });
    expect((await legacy.execute("SELECT id FROM captions")).rows).toEqual([]);
    await expired.stop();

    now += 60 * 60_000;
    const pruned = await fixture.start(() => now);
    expect(await connect(pruned.server.url, code).closed).toBe(4404);
    expect((await legacy.execute("SELECT code FROM sessions")).rows).toEqual([]);
  } finally {
    legacy.close();
  }
});

const BLOG_POST = {
  en: { title: "Serving our neighbors", summary: "Small acts of service.", body: "Visit a neighbor." },
  es: {
    title: "Servir a nuestros vecinos",
    summary: "Pequeños actos de servicio.",
    body: "Visita a un vecino.",
  },
};

test("opted-in talks format the full recording and publish owner edits to existing shares", async () => {
  const fixture = await liveFixture();
  const { owner, other } = fixture;
  const generation = deferredPost();
  const inputs: { source: string; target: string; captions: Caption[] }[] = [];
  const api = await fixture.start(Date.now, ({ source, target }, captions) => {
    inputs.push({ source, target, captions });
    return generation.promise;
  });
  const url = api.server.url;
  const { code } = session.parse(await (await create(url, owner, "es", true, true)).json());
  const path = `/talks/${code}`;
  expect((await library(url, `${path}/save`, "POST", other)).status).toBe(204);
  for (let id = 4; id <= 55; id++) {
    expect((await post(url, code, "audio", owner, wav(id))).status).toBe(204);
  }
  expect(inputs).toEqual([]);
  await error(await edit(url, code, owner, { revision: 0, post: BLOG_POST }), 409);
  expect((await post(url, code, "end", owner)).status).toBe(200);
  await until(() => inputs.length > 0);
  expect(inputs).toEqual([
    {
      source: "es",
      target: "en",
      captions: Array.from({ length: 52 }, (_, index) => ({
        id: index + 1,
        en: `Stake message ${index + 4}.`,
        es: `Mensaje ${index + 4} de la estaca.`,
      })),
    },
  ]);
  expect(await readTalk(url, code, other)).toMatchObject({
    talk: { title: "Sunday meeting", formatting: "pending" },
    captions: inputs[0]!.captions,
  });
  const { token } = await (await library(url, `${path}/share`, "POST", owner)).json();
  expect(await (await library(url, `/shared/${token}`)).json()).toMatchObject({
    captions: inputs[0]!.captions,
  });

  generation.resolve(BLOG_POST);
  const published = await waitForTalk(url, code, owner, (talk) => Boolean(talk.post));
  const preview = {
    en: { title: BLOG_POST.en.title, summary: BLOG_POST.en.summary },
    es: { title: BLOG_POST.es.title, summary: BLOG_POST.es.summary },
  };
  expect(published).toMatchObject({
    post: BLOG_POST,
    revision: 1,
    captions: inputs[0]!.captions,
    shareToken: token,
  });
  expect(published.talk).toEqual({
    title: "Sunday meeting",
    source: "es",
    target: "en",
    startedAt: expect.any(Number),
    code,
    status: "ended",
    role: "owner",
    preview,
  });
  expect(await (await library(url, "/talks", "GET", other)).json()).toEqual([
    { ...published.talk, role: "reader" },
  ]);
  expect(await readTalk(url, code, other)).toMatchObject({ post: BLOG_POST, captions: [], shareToken: null });

  const revision = published.revision;
  const replacement = { ...BLOG_POST, en: { title: "  A visit  ", summary: "   ", body: "  Call first.  " } };
  await error(await edit(url, code, undefined, { revision, post: replacement }), 401);
  await error(await edit(url, code, token, { revision, post: replacement }), 401);
  await error(await edit(url, code, other, { revision, post: replacement }), 404);
  await error(await edit(url, code, owner, { revision: "1", post: replacement }), 400);
  await error(await edit(url, code, owner, { revision, post: { en: replacement.en } }), 400);
  await error(await edit(url, code, owner, { revision, post: replacement }, "text/plain"), 415);
  await error(await edit(url, code, owner, { revision, post: "x".repeat(6_010_001) }), 413);

  const responses = await Promise.all([
    edit(url, code, owner, { revision, post: replacement }),
    edit(url, code, owner, { revision, post: replacement }),
  ]);
  expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
  const edited = transcript.parse(await responses.find(({ ok }) => ok)!.json());
  expect(edited).toMatchObject({
    post: { ...BLOG_POST, en: { title: "A visit", summary: "", body: "Call first." } },
    revision: 2,
    talk: { title: "Sunday meeting", preview: { ...preview, en: { title: "A visit", summary: "" } } },
  });
  expect(await (await library(url, `/shared/${token}`)).json()).toEqual({
    talk: { title: "Sunday meeting", source: "es", target: "en", startedAt: published.talk.startedAt },
    captions: [],
    post: edited.post,
  });
  expect(await readTalk(url, code, other)).toMatchObject({
    post: edited.post,
    captions: [],
    shareToken: null,
  });
  expect((await post(url, code, "end", owner)).status).toBe(200);
  expect(inputs).toHaveLength(1);
}, 10_000);

test("only configured opt-ins with captions format, and a failure preserves the recording", async () => {
  const fixture = await liveFixture();
  const { owner } = fixture;
  const unconfigured = await fixture.start();
  const previous = await recordedTalk(unconfigured.server.url, owner, 4);
  expect((await post(unconfigured.server.url, previous, "end", owner)).status).toBe(200);
  await unconfigured.stop();

  const inputs: string[] = [];
  const api = await fixture.start(Date.now, async (_source, captions) => {
    inputs.push(captions[0]!.en!);
    throw new Error("Provider failed");
  });
  const url = api.server.url;
  const ordinary = await recordedTalk(url, owner, 5, false);
  expect((await post(url, ordinary, "end", owner)).status).toBe(200);
  const empty = session.parse(await (await create(url, owner, "en", true, true)).json()).code;
  expect((await post(url, empty, "end", owner)).status).toBe(200);
  const broken = await recordedTalk(url, owner, 6);
  expect((await post(url, broken, "end", owner)).status).toBe(200);
  const failed = await waitForTalk(url, broken, owner, (talk) => talk.talk.formatting === "failed");
  expect(failed).toMatchObject({ captions: [{ id: 1, en: "Ward message 6.", es: "Mensaje 6 del barrio." }] });
  expect(failed.post).toBeUndefined();
  expect(failed.revision).toBeUndefined();
  for (const code of [previous, ordinary, empty]) {
    expect((await readTalk(url, code, owner)).talk.formatting).toBeUndefined();
  }
  expect(inputs).toEqual(["Ward message 6."]);

  await api.stop();
  const restarted = await fixture.start(Date.now, async (_source, captions) => {
    inputs.push(captions[0]!.en!);
    return BLOG_POST;
  });
  const next = await recordedTalk(restarted.server.url, owner, 7);
  expect((await post(restarted.server.url, next, "end", owner)).status).toBe(200);
  await waitForTalk(restarted.server.url, next, owner, (talk) => Boolean(talk.post));
  expect((await readTalk(restarted.server.url, broken, owner)).talk.formatting).toBe("failed");
  expect(inputs).toEqual(["Ward message 6.", "Ward message 7."]);

  const retry = (code: string, user: string) =>
    library(restarted.server.url, `/talks/${code}/retry`, "POST", user);
  await error(await retry(broken, fixture.other), 404);
  await error(await retry(ordinary, owner), 404);
  await error(await retry(next, owner), 404);
  expect((await retry(broken, owner)).status).toBe(204);
  await waitForTalk(restarted.server.url, broken, owner, (talk) => Boolean(talk.post));
  await error(await retry(broken, owner), 404);
  expect(inputs).toEqual(["Ward message 6.", "Ward message 7.", "Ward message 6."]);
});

test("edits and deletion win against in-flight formatter results", async () => {
  const fixture = await liveFixture();
  const { owner, other } = fixture;
  const jobs: (ReturnType<typeof deferredPost> & { signal: AbortSignal })[] = [];
  const api = await fixture.start(Date.now, (_source, _captions, signal) => {
    const job = { ...deferredPost(), signal };
    jobs.push(job);
    return job.promise;
  });
  const url = api.server.url;
  const editedCode = await recordedTalk(url, owner, 4);
  expect((await post(url, editedCode, "end", owner)).status).toBe(200);
  await until(() => jobs.length === 1);
  const replacement = { ...BLOG_POST, en: { ...BLOG_POST.en, title: "Owner's title" } };
  const edited = await edit(url, editedCode, owner, { revision: 0, post: replacement });
  expect(edited.status).toBe(200);
  expect(jobs[0]!.signal.aborted).toBe(true);

  const deletedCode = await recordedTalk(url, owner, 5);
  const path = `/talks/${deletedCode}`;
  expect((await library(url, `${path}/save`, "POST", other)).status).toBe(204);
  expect((await post(url, deletedCode, "end", owner)).status).toBe(200);
  await until(() => jobs.length === 2);
  const { token } = await (await library(url, `${path}/share`, "POST", owner)).json();
  expect((await library(url, path, "DELETE", owner)).status).toBe(204);
  expect(jobs[1]!.signal.aborted).toBe(true);
  for (const job of jobs) job.resolve(BLOG_POST);

  const next = await recordedTalk(url, owner, 6);
  expect((await post(url, next, "end", owner)).status).toBe(200);
  await until(() => jobs.length === 3);
  jobs[2]!.resolve(BLOG_POST);
  await waitForTalk(url, next, owner, (talk) => Boolean(talk.post));
  expect((await readTalk(url, editedCode, owner)).post).toEqual(replacement);
  await error(await library(url, path, "GET", owner), 404);
  await error(await library(url, path, "GET", other), 404);
  await error(await library(url, `/shared/${token}`), 404);
  await error(await edit(url, deletedCode, owner, { revision: 0, post: replacement }), 404);
});

test("a restart without a formatter leaves interrupted talks available to edit", async () => {
  const fixture = await liveFixture();
  const { owner } = fixture;
  const api = await fixture.start(Date.now, () => deferredPost().promise);
  const code = await recordedTalk(api.server.url, owner, 4);
  expect((await post(api.server.url, code, "end", owner)).status).toBe(200);
  expect((await readTalk(api.server.url, code, owner)).talk.formatting).toBe("pending");
  await api.stop();

  const restarted = await fixture.start();
  const url = restarted.server.url;
  expect((await readTalk(url, code, owner)).talk.formatting).toBe("failed");
  expect((await edit(url, code, owner, { revision: 0, post: BLOG_POST })).status).toBe(200);
  expect((await readTalk(url, code, owner)).post).toEqual(BLOG_POST);
});

test("restart recovers unfinished formatting and talks that expired while offline", async () => {
  const fixture = await liveFixture();
  const { owner } = fixture;
  let now = Date.now();
  const interrupted = deferredPost();
  const signals: AbortSignal[] = [];
  const api = await fixture.start(
    () => now,
    (_source, _captions, signal) => {
      signals.push(signal);
      return interrupted.promise;
    },
  );
  const first = await recordedTalk(api.server.url, owner, 4);
  expect((await post(api.server.url, first, "end", owner)).status).toBe(200);
  await until(() => signals.length > 0);
  const expired = await recordedTalk(api.server.url, owner, 5);
  await api.stop();
  expect(signals[0]!.aborted).toBe(true);
  now += 2 * 60 * 60_000;

  const inputs: string[] = [];
  const restarted = await fixture.start(
    () => now,
    async (_source, captions) => {
      inputs.push(captions[0]!.en!);
      return BLOG_POST;
    },
  );
  const url = restarted.server.url;
  expect((await waitForTalk(url, first, owner, (talk) => Boolean(talk.post))).post).toEqual(BLOG_POST);
  expect(await waitForTalk(url, expired, owner, (talk) => Boolean(talk.post))).toMatchObject({
    post: BLOG_POST,
    talk: { status: "ended" },
  });
  expect(inputs).toEqual(["Ward message 4.", "Ward message 5."]);
  interrupted.resolve({ ...BLOG_POST, en: { ...BLOG_POST.en, title: "Interrupted result" } });
  expect((await readTalk(url, first, owner)).post).toEqual(BLOG_POST);

  const expiresOnline = await recordedTalk(url, owner, 6);
  now += 20 * 60_000;
  const share = await library(url, `/talks/${expiresOnline}/share`, "POST", owner);
  expect(share.status).toBe(200);
  await waitForTalk(url, expiresOnline, owner, (talk) => Boolean(talk.post));
  expect(inputs).toEqual(["Ward message 4.", "Ward message 5.", "Ward message 6."]);
});

function deferredPost() {
  let resolve!: (post: Post) => void;
  const promise = new Promise<Post>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

async function recordedTalk(url: URL, owner: string, marker: number, formatPost = true) {
  const { code } = session.parse(await (await create(url, owner, "en", true, formatPost)).json());
  expect((await post(url, code, "audio", owner, wav(marker))).status).toBe(204);
  return code;
}

function edit(url: URL, code: string, owner: string | undefined, input: unknown, type = "application/json") {
  return fetch(new URL(`/talks/${code}/post`, url), {
    method: "POST",
    headers: { ...(owner && { Authorization: `Bearer ${owner}` }), "Content-Type": type },
    body: JSON.stringify(input),
  });
}

async function readTalk(url: URL, code: string, user: string) {
  return transcript.parse(await (await library(url, `/talks/${code}`, "GET", user)).json());
}

async function waitForTalk(
  url: URL,
  code: string,
  user: string,
  ready: (talk: Awaited<ReturnType<typeof readTalk>>) => boolean,
) {
  const deadline = Date.now() + 1500;
  while (true) {
    const talk = await readTalk(url, code, user);
    if (ready(talk)) return talk;
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for talk ${code}`);
    await Bun.sleep(5);
  }
}

function library(url: URL, path: string, method = "GET", token?: string, origin?: string) {
  return fetch(new URL(path, url), {
    method,
    headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(origin && { Origin: origin }) },
  });
}

async function create(
  url: URL,
  token?: string,
  source = "en",
  saveTranscript = true,
  formatPost = false,
  target?: string,
) {
  return fetch(new URL("/sessions", url), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify({
      title: " Sunday meeting ",
      source,
      target,
      saveTranscript: saveTranscript || undefined,
      formatPost: formatPost || undefined,
    }),
  });
}

function post(url: URL, code: string, action: string, token?: string, body?: Blob) {
  return fetch(new URL(`/sessions/${code}/${action}`, url), {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body,
  });
}

async function error(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ error: expect.any(String) });
}

function connect(base: URL, code: string, host = false) {
  const url = new URL(`/sessions/${code}/ws${host ? "?host=1" : ""}`, base);
  url.protocol = "ws:";
  const socket = new WebSocket(url);
  const events: SessionEvent[] = [];
  let index = 0;
  socket.addEventListener("message", ({ data }) => events.push(event.parse(JSON.parse(data))));
  const closed = new Promise<number>((resolve) =>
    socket.addEventListener("close", ({ code }) => resolve(code)),
  );
  return {
    socket,
    closed,
    async next() {
      const entry = index++;
      await until(() => events[entry] !== undefined);
      return events[entry]!;
    },
  };
}

async function until(ready: () => boolean) {
  const deadline = Date.now() + 1500;
  while (!ready()) {
    if (Date.now() >= deadline) throw new Error("Timed out waiting for an event");
    await Bun.sleep(5);
  }
}

function wav(marker = 1, samples = 100, channels = 1) {
  const bytes = new ArrayBuffer(44 + samples * channels * 2);
  const view = new DataView(bytes);
  view.setUint32(0, 0x52494646);
  view.setUint32(4, bytes.byteLength - 8, true);
  view.setUint32(8, 0x57415645);
  view.setUint32(12, 0x666d7420);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, 16_000, true);
  view.setUint32(28, 32_000 * channels, true);
  view.setUint16(32, 2 * channels, true);
  view.setUint16(34, 16, true);
  view.setUint32(36, 0x64617461);
  view.setUint32(40, bytes.byteLength - 44, true);
  view.setUint16(44, marker, true);
  return new Blob([bytes], { type: "audio/wav" });
}

async function liveFixture() {
  const directory = await mkdtemp(join(tmpdir(), "angel-api-test-"));
  cleanup.push(() => rm(directory, { recursive: true, force: true }));
  const databaseUrl = `file:${join(directory, "test.db")}`;
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: crypto.randomUUID() };
  async function token(sub: string, azp = WEB_ORIGIN) {
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const iat = Math.floor(Date.now() / 1000);
    const payload = `${encode({ alg: "RS256", typ: "JWT", kid: jwk.kid, cat: "cl_B7d4PD111AAA" })}.${encode({
      sub,
      azp,
      sid: "sess_local",
      iat,
      nbf: iat,
      exp: iat + 60,
      iss: "https://clerk.example",
    })}`;
    const signature = await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      pair.privateKey,
      new TextEncoder().encode(payload),
    );
    return `${payload}.${Buffer.from(signature).toString("base64url")}`;
  }

  const transcriptions: number[] = [];
  const translations: number[] = [];
  const stub = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === "/v1/jwks") {
        expect(request.headers.get("authorization")).toBe("Bearer sk_test_local");
        return Response.json({ keys: [jwk] });
      }
      expect(request.headers.get("authorization")).toBe("Bearer groq-local");
      if (path === "/audio/transcriptions") {
        const fields = await request.formData();
        expect(fields.get("model")).toBe("whisper-large-v3-turbo");
        expect(fields.get("prompt")).toBeNull();
        const file = fields.get("file");
        if (!(file instanceof File)) throw new Error("Expected WAV file");
        expect(["audio/wav", "audio/x-wav"]).toContain(file.type);
        const id = new DataView(await file.arrayBuffer()).getUint16(44, true);
        transcriptions.push(id);
        if (id === 1 || id === 3) await Bun.sleep(id === 1 ? 180 : 350);
        if (fields.get("language") === "fr") return Response.json({ text: "Bonjour à tous." });
        return Response.json({
          text: fields.get("language") === "es" ? `Mensaje ${id} de la estaca.` : `Ward message ${id}.`,
        });
      }
      expect(path).toBe("/chat/completions");
      const payload = (await request.json()) as { messages: { role: string; content: string }[] };
      const source = payload.messages[1]!.content;
      const direction = source.startsWith("Bonjour")
        ? "French to Portuguese"
        : source.startsWith("Mensaje")
          ? "Spanish to English"
          : "English to Spanish";
      expect(payload).toMatchObject({
        model: "openai/gpt-oss-120b",
        reasoning_effort: "low",
        include_reasoning: false,
        messages: [
          { role: "system", content: expect.stringContaining(direction) },
          { role: "user", content: expect.any(String) },
        ],
      });
      if (source.startsWith("Bonjour"))
        return Response.json({ choices: [{ message: { content: "Olá a todos." } }] });
      const id = Number(source.match(/\d+/)?.[0]);
      translations.push(id);
      return Response.json({
        choices: [
          {
            message: {
              content: source.startsWith("Mensaje") ? `Stake message ${id}.` : `Mensaje ${id} del barrio.`,
            },
          },
        ],
      });
    },
  });
  cleanup.push(() => stub.stop(true));
  const [owner, other, wrongParty] = await Promise.all([
    token("user_host"),
    token("user_other"),
    token("user_host", "https://unapproved.example"),
  ]);

  return {
    databaseUrl,
    owner,
    other,
    wrongParty,
    transcriptions,
    translations,
    async start(now = Date.now, formatPost?: PostFormatter) {
      const store = await openStore(createClient({ url: databaseUrl }), now());
      const api = await startApi({
        port: 0,
        webOrigin: WEB_ORIGIN,
        now,
        mode: {
          demo: false,
          store,
          verifyOwner: clerkOwnerVerifier("sk_test_local", WEB_ORIGIN, stub.url.href),
          provider: groqProvider("groq-local", stub.url.origin),
          formatPost,
        },
      });
      let stopped = false;
      const stop = async () => {
        if (stopped) return;
        stopped = true;
        await api.stop();
      };
      cleanup.push(stop);
      return { ...api, stop };
    },
  };
}

test("a French to Portuguese meeting keeps its pair across restart, editing and sharing", async () => {
  const fixture = await liveFixture();
  const { owner } = fixture;
  const api = await fixture.start();
  const url = api.server.url;
  await error(await create(url, owner, "fr", true, false, "fr"), 400);
  await error(await create(url, owner, "fr", true, false, "xx"), 400);
  await error(await create(url, owner, "xx", true, false, "pt"), 400);
  const { code } = session.parse(await (await create(url, owner, "fr", true, false, "pt")).json());
  expect((await post(url, code, "audio", owner, wav(4))).status).toBe(204);
  await api.stop();
  const restarted = (await fixture.start()).server.url;
  const captions = [{ id: 1, fr: "Bonjour à tous.", pt: "Olá a todos." }];
  expect(await connect(restarted, code).next()).toMatchObject({
    session: { source: "fr", target: "pt" },
    captions,
  });
  expect((await post(restarted, code, "end", owner)).status).toBe(200);
  await error(await edit(restarted, code, owner, { revision: 0, post: BLOG_POST }), 400);
  const article = {
    fr: { title: "Réunion", summary: "Introduction", body: "Bonjour." },
    pt: { title: "Reunião", summary: "Introdução", body: "Olá." },
  };
  expect((await edit(restarted, code, owner, { revision: 0, post: article })).status).toBe(200);
  expect(await readTalk(restarted, code, owner)).toMatchObject({
    talk: { preview: { pt: { title: "Reunião" }, fr: { title: "Réunion" } } },
    captions,
    post: article,
  });
  const { token } = await (await library(restarted, `/talks/${code}/share`, "POST", owner)).json();
  expect(await (await library(restarted, `/shared/${token}`)).json()).toMatchObject({
    talk: { source: "fr", target: "pt" },
    captions: [],
    post: article,
  });
});
