import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { event, recordingReply, session, type SessionEvent } from "@angel/protocol";
import { createClient } from "@libsql/client";
import { recordingFile } from "../src/recording";
import { startApi } from "../src/server";
import { openStore } from "../src/store";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
});

async function until(ready: () => boolean) {
  const deadline = Date.now() + 2500;
  while (!ready()) {
    if (Date.now() >= deadline) throw new Error("Timed out waiting for stream event");
    await Bun.sleep(5);
  }
}

function frame(offset: number, ...bytes: number[]) {
  const buffer = Buffer.alloc(4 + bytes.length);
  buffer.writeUInt32LE(offset);
  buffer.set(bytes, 4);
  return buffer;
}

async function fixture(translate = async (text: string, context?: string) => "translated " + text) {
  const directory = await mkdtemp(join(tmpdir(), "angel-stream-"));
  cleanup.push(() => rm(directory, { recursive: true, force: true }));
  const audio: Buffer[] = [];
  let doneText = "";
  let provider: Bun.ServerWebSocket<undefined> | undefined;
  let handshake: { auth: string | null; query: URLSearchParams } | undefined;
  const grok = Bun.serve({
    port: 0,
    fetch(request, server) {
      handshake = { auth: request.headers.get("authorization"), query: new URL(request.url).searchParams };
      if (!server.upgrade(request)) return new Response(null, { status: 400 });
    },
    websocket: {
      open(socket) {
        provider = socket;
      },
      message(socket, data) {
        if (typeof data !== "string") audio.push(Buffer.from(data));
        else if (JSON.parse(data).type === "audio.done")
          socket.send(JSON.stringify({ type: "transcript.done", text: doneText }));
      },
    },
  });
  cleanup.push(() => grok.stop(true));
  const store = await openStore(createClient({ url: "file::memory:" }), Date.now());
  const api = await startApi({
    webOrigin: "http://localhost:3000",
    port: 0,
    mode: {
      demo: false,
      store,
      provider: async () => null,
      verifyOwner: async (token) => token,
      formatPost: async () => ({}),
      streaming: {
        directory,
        key: "test-key",
        keyterms: ["one", "two"],
        url: grok.url.href.replace("http:", "ws:"),
        translate: (text, _pair, _signal, context) => translate(text, context),
        rebuild: async () => [],
      },
    },
  });
  cleanup.push(api.stop);
  const headers = { Authorization: "Bearer owner", "Content-Type": "application/json" };
  const post = (path: string, body?: unknown) =>
    fetch(new URL(path, api.server.url), { method: "POST", headers, body: JSON.stringify(body) });
  const input = { source: "en", target: "es", title: "Test", saveTranscript: true, formatPost: true };
  const room = session.parse(await (await post("/sessions", { ...input, recordAudio: true })).json());
  const path = "/sessions/" + room.code;
  function connect<T>(endpoint: string, parse: (data: unknown) => T) {
    const socket = new WebSocket(new URL(path + endpoint, api.server.url).href.replace("http:", "ws:"));
    const messages: T[] = [];
    socket.onmessage = ({ data }) => messages.push(parse(JSON.parse(data)));
    async function next() {
      await until(() => messages.length > 0);
      return messages.shift()!;
    }
    return { socket, next };
  }
  async function writer(token = "owner", captureId = crypto.randomUUID(), attempt = 1) {
    const peer = connect("/stream", recordingReply.parse);
    await until(() => peer.socket.readyState === 1);
    peer.socket.send(JSON.stringify({ type: "start", token, captureId, attempt }));
    return peer;
  }
  function viewer() {
    const peer = connect("/ws", event.parse);
    return {
      ...peer,
      async wait(predicate: (entry: SessionEvent) => boolean) {
        while (true) {
          const entry = await peer.next();
          if (predicate(entry)) return entry;
        }
      },
    };
  }
  return {
    post,
    input,
    path,
    room,
    store,
    writer,
    viewer,
    audio,
    async file() {
      const [stored] = await store.load(Date.now());
      return recordingFile(directory, stored!.recordingId!);
    },
    async grok(final = "") {
      doneText = final;
      await until(() => !!provider);
      const socket = provider!;
      socket.send(JSON.stringify({ type: "transcript.created" }));
      return {
        ...handshake!,
        say(text: string, is_final = false, speech_final = false) {
          socket.send(JSON.stringify({ type: "transcript.partial", text, is_final, speech_final }));
        },
        fail() {
          provider = undefined;
          socket.close();
        },
      };
    },
  };
}

test("recording requires disclosure and a single live owner, and resumes at synced PCM bytes", async () => {
  const { post, input, room, path, writer, file } = await fixture();
  expect(room.stream).toBe(true);
  expect((await post("/sessions", input)).status).toBe(409);
  expect((await post("/sessions", { ...input, formatPost: undefined, recordAudio: true })).status).toBe(409);
  expect((await post(path + "/audio")).status).toBe(409);
  expect((await (await writer("other")).next()).type).toBe("error");
  const first = await writer();
  expect(await first.next()).toEqual({ type: "ready", offset: 0 });
  expect((await (await writer()).next()).type).toBe("error");
  first.socket.send(frame(0, 1, 2, 0, 0));
  expect(await first.next()).toEqual({ type: "ack", offset: 4 });
  first.socket.close();
  await until(() => first.socket.readyState === 3);
  const second = await writer();
  expect(await second.next()).toEqual({ type: "ready", offset: 4 });
  second.socket.send(frame(4, 0, 0, 3, 4));
  expect(await second.next()).toEqual({ type: "ack", offset: 8 });
  second.socket.send(frame(10, 5, 6));
  expect((await second.next()).type).toBe("error");
  const name = await file();
  expect(await readFile(name)).toEqual(Buffer.from([1, 2, 0, 0, 0, 0, 3, 4]));
  expect((await stat(name)).mode & 0o077).toBe(0);
  expect((await post(path + "/pause")).status).toBe(200);
  expect((await (await writer()).next()).type).toBe("error");
});

test("partial phrases stay visible, translate together and never repeat after cumulative finals", async () => {
  const contexts: (string | undefined)[] = [];
  const first = Promise.withResolvers<void>();
  const app = await fixture(async (text, context) => {
    contexts.push(context);
    await first.promise;
    return "translated " + text;
  });
  const viewer = app.viewer();
  const writer = await app.writer();
  expect((await writer.next()).type).toBe("ready");
  writer.socket.send(frame(0, 0, 0, 1, 2));
  expect((await writer.next()).type).toBe("ack");
  const grok = await app.grok("Good morning, everyone. More to say. Next line.");
  expect(grok.auth).toBe("Bearer test-key");
  expect(grok.query.get("language")).toBe("en");
  expect(grok.query.getAll("keyterm")).toEqual(["one", "two"]);
  expect(grok.query.get("sample_rate")).toBe("16000");
  await until(() => app.audio.length > 0);
  expect(Buffer.concat(app.audio)).toEqual(Buffer.from([0, 0, 1, 2]));
  const nextCaption = () => viewer.wait((entry) => entry.type === "caption");
  grok.say("Good.");
  grok.say("Good morning, everyone.");
  await viewer.wait((entry) => entry.type === "status" && entry.draft === "Good morning, everyone.");
  expect(await app.viewer().next()).toMatchObject({ type: "snapshot", draft: "Good morning, everyone." });
  grok.say("Good morning,", true);
  grok.say("everyone");
  await viewer.wait((entry) => entry.type === "status" && entry.draft === "Good morning, everyone");
  expect(contexts).toEqual([]);
  grok.say("everyone.", true);
  grok.say("Good morning, everyone.", true, true);
  grok.say("More", true);
  grok.say("More to say.", true, true);
  grok.say("Next");
  for (const [id, en] of [
    [1, "Good morning, everyone."],
    [2, "More to say."],
  ]) {
    expect(await nextCaption()).toMatchObject({ caption: { id, en, es: "" } });
  }
  await viewer.wait((entry) => entry.type === "status" && entry.draft === "Next");
  const talk = () => app.store.talk(app.room.code, "owner", Date.now());
  expect((await talk())?.captions.map((line) => line.es)).toEqual(["", ""]);
  expect(contexts.length).toBe(1);
  first.resolve();
  for (let id = 1; id <= 2; id++) {
    expect(await nextCaption()).toMatchObject({ caption: { id, es: expect.stringMatching(/^translated /) } });
  }
  expect(contexts[1]).toContain("Good morning,");
  expect((await talk())?.captions[1]?.es).toBe("translated More to say.");
  expect(await app.viewer().next()).toMatchObject({ type: "snapshot", draft: "Next" });
  writer.socket.send(JSON.stringify({ type: "finish" }));
  expect(await writer.next()).toEqual({ type: "finished", offset: 4 });
  expect((await talk())?.captions.at(-1)).toMatchObject({ id: 3, en: "Next line." });
});

test("provider and translation outages warn viewers while recording continues and recovers", async () => {
  const app = await fixture(async (text) => {
    if (text === "one") throw new Error("provider detail");
    return "dos";
  });
  const viewer = app.viewer();
  const writer = await app.writer();
  expect((await writer.next()).type).toBe("ready");
  writer.socket.send(frame(0, 1, 2));
  expect((await writer.next()).type).toBe("ack");
  const one = await app.grok();
  one.say("one", true, true);
  await viewer.wait((entry) => entry.type === "status" && entry.warning === "translation");
  one.fail();
  await viewer.wait((entry) => entry.type === "status" && entry.warning === "transcription");
  writer.socket.send(frame(2, 3, 4));
  expect(await writer.next()).toEqual({ type: "ack", offset: 4 });
  expect(await readFile(await app.file())).toEqual(Buffer.from([1, 2, 3, 4]));
  (await app.grok()).say("two", true, true);
  await viewer.wait(
    (entry) => entry.type === "caption" && entry.caption.id === 2 && entry.caption.es === "dos",
  );
  expect(await app.viewer().next()).not.toHaveProperty("warning");
});

test("finish waits for queued writes, provider readiness and final source persistence", async () => {
  const app = await fixture();
  const writer = await app.writer();
  expect((await writer.next()).type).toBe("ready");
  writer.socket.send(frame(0, 1, 2));
  writer.socket.send(frame(2, 3, 4));
  writer.socket.send(JSON.stringify({ type: "finish" }));
  expect(await writer.next()).toEqual({ type: "ack", offset: 2 });
  expect(await writer.next()).toEqual({ type: "ack", offset: 4 });
  expect(app.audio).toEqual([]);
  await app.grok("Last words.");
  expect(await writer.next()).toEqual({ type: "finished", offset: 4 });
  expect(Buffer.concat(app.audio)).toEqual(Buffer.from([1, 2, 3, 4]));
  const talk = await app.store.talk(app.room.code, "owner", Date.now());
  expect(talk?.captions.map((line) => line.en)).toEqual(["Last words."]);
  await app.post(app.path + "/pause");
  expect(await (await app.post(app.path + "/resume")).json()).toMatchObject({ stream: true });
  expect(await (await app.writer()).next()).toEqual({ type: "ready", offset: 4 });
});

test("silence consumes one quota unit per ten seconds even across reconnections", async () => {
  const app = await fixture();
  let requests = 0;
  app.store.reserveGroqRequest = async () => ++requests === 1;
  const writer = await app.writer();
  expect((await writer.next()).type).toBe("ready");
  for (let i = 0; i < 40; i++) {
    const buffer = Buffer.alloc(8004);
    buffer.writeUInt32LE(i * 8000);
    writer.socket.send(buffer);
  }
  for (let i = 1; i <= 40; i++) expect(await writer.next()).toEqual({ type: "ack", offset: i * 8000 });
  expect(requests).toBe(1);
  writer.socket.close();
  await until(() => writer.socket.readyState === 3);
  const reconnect = await app.writer();
  expect(await reconnect.next()).toEqual({ type: "ready", offset: 320000 });
  reconnect.socket.send(frame(320000, 0, 0));
  expect((await reconnect.next()).type).toBe("error");
  expect(requests).toBe(2);
  expect((await stat(await app.file())).size).toBe(320000);
});

test("a fatal invalid frame cannot be followed by a successful queued write", async () => {
  const app = await fixture();
  const writer = await app.writer();
  expect((await writer.next()).type).toBe("ready");
  writer.socket.send(frame(0, 1));
  writer.socket.send(frame(0, 2, 3));
  expect((await writer.next()).type).toBe("error");
  const reconnect = await app.writer();
  expect(await reconnect.next()).toEqual({ type: "ready", offset: 0 });
});

test("a rejected reservation cancels queued frames before another quota check", async () => {
  const app = await fixture();
  let attempts = 0;
  app.store.reserveGroqRequest = async () => {
    await Bun.sleep(20);
    return ++attempts > 1;
  };
  const writer = await app.writer();
  await writer.next();
  writer.socket.send(frame(0, 1, 2));
  writer.socket.send(frame(0, 3, 4));
  expect((await writer.next()).type).toBe("error");
  expect(await (await app.writer()).next()).toEqual({ type: "ready", offset: 0 });
  expect(attempts).toBe(1);
  expect((await stat(await app.file())).size).toBe(0);
  expect(app.audio).toEqual([]);
});

test("a stalled provider gets a bounded suffix while the full recording reaches disk", async () => {
  const app = await fixture();
  const viewer = app.viewer();
  const writer = await app.writer();
  await writer.next();
  const pcm = Array.from({ length: 120 }, (_, i) => Buffer.alloc(3840, i));
  for (const [i, chunk] of pcm.entries()) writer.socket.send(frame(i * 3840, ...chunk));
  for (const _ of pcm) await writer.next();
  await viewer.wait((entry) => entry.type === "status" && entry.warning === "transcription");
  const full = Buffer.concat(pcm);
  expect(await readFile(await app.file())).toEqual(full);
  await app.grok();
  writer.socket.send(JSON.stringify({ type: "finish" }));
  expect(await writer.next()).toEqual({ type: "finished", offset: full.length });
  const delivered = Buffer.concat(app.audio);
  expect(delivered.length).toBeGreaterThan(0);
  expect(delivered.length).toBeLessThan(full.length);
  expect(delivered).toEqual(full.subarray(-delivered.length));
});

test("a reconnect replaces its half-open socket without taking over another microphone", async () => {
  const app = await fixture();
  const captureId = crypto.randomUUID();
  const first = await app.writer("owner", captureId);
  expect(await first.next()).toEqual({ type: "ready", offset: 0 });
  first.socket.send(frame(0, 1, 2));
  expect(await first.next()).toEqual({ type: "ack", offset: 2 });
  expect((await (await app.writer()).next()).type).toBe("error");
  const second = await app.writer("owner", captureId, 2);
  expect(await second.next()).toEqual({ type: "ready", offset: 2 });
  expect((await (await app.writer("owner", captureId, 1)).next()).type).toBe("error");
  second.socket.send(frame(2, 3, 4));
  expect(await second.next()).toEqual({ type: "ack", offset: 4 });
  second.socket.send(JSON.stringify({ type: "finish" }));
  const last = await app.writer("owner", captureId, 3);
  await app.grok("Last words.");
  expect(await last.next()).toEqual({ type: "ready", offset: 4 });
  expect(await readFile(await app.file())).toEqual(Buffer.from([1, 2, 3, 4]));
  expect((await app.store.talk(app.room.code, "owner", Date.now()))?.captions[0]?.en).toBe("Last words.");
});

test("finishing earlier translations cannot hide a later gap in the queue", async () => {
  const release = Promise.withResolvers<void>();
  const app = await fixture(async (text) => {
    await release.promise;
    return "translated " + text;
  });
  const viewer = app.viewer();
  const writer = await app.writer();
  await writer.next();
  writer.socket.send(frame(0, 1, 2));
  await writer.next();
  const grok = await app.grok();
  for (let i = 1; i <= 13; i++) grok.say(String(i), true, true);
  await viewer.wait((entry) => entry.type === "status" && entry.warning === "translation");
  release.resolve();
  await viewer.wait((entry) => entry.type === "caption" && entry.caption.es === "translated 12");
  expect(await app.viewer().next()).toMatchObject({ type: "snapshot", warning: "translation" });
  grok.say("14", true, true);
  await viewer.wait((entry) => entry.type === "caption" && entry.caption.es === "translated 14");
  expect(await app.viewer().next()).not.toHaveProperty("warning");
});

test("a last translation taking over a second reaches listeners before the host finishes", async () => {
  const app = await fixture(async () => {
    await Bun.sleep(1100);
    return "Hasta mañana.";
  });
  const viewer = app.viewer();
  const writer = await app.writer();
  await writer.next();
  writer.socket.send(frame(0, 1, 2));
  await writer.next();
  await app.grok("See you tomorrow.");
  writer.socket.send(JSON.stringify({ type: "finish" }));
  expect(await writer.next()).toEqual({ type: "finished", offset: 2 });
  await app.post(app.path + "/end");
  const last = await viewer.wait(
    (message) =>
      (message.type === "caption" && !!message.caption.es) ||
      (message.type === "status" && message.status === "ended"),
  );
  expect(last).toMatchObject({ type: "caption", caption: { es: "Hasta mañana." } });
});
