import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { event, recordingReply, session, type SessionEvent } from "@angel/protocol";
import { createClient } from "@libsql/client";
import { grokTranslator } from "../src/grok-text";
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

async function fixture(
  translate: (
    text: string,
    context: string | undefined,
    preview: (value: string) => void,
    signal: AbortSignal,
  ) => Promise<string> = async (text) => "translated " + text,
) {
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
        translate: (text, _pair, signal, context, preview) => translate(text, context, preview!, signal),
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
        say(
          text: string,
          is_final = false,
          speech_final = false,
          words?: { text: string; start: number; end: number }[],
        ) {
          socket.send(JSON.stringify({ type: "transcript.partial", text, is_final, speech_final, words }));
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
  expect(contexts.length).toBe(2);
  first.resolve();
  expect([await nextCaption(), await nextCaption()]).toEqual(
    expect.arrayContaining(
      [1, 2].map((id) =>
        expect.objectContaining({
          caption: expect.objectContaining({ id, es: expect.stringMatching(/^translated /) }),
        }),
      ),
    ),
  );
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
  await viewer.wait((entry) => entry.type === "caption" && entry.caption.translationFailed === true);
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
  const recovered = await app.viewer().next();
  expect(recovered).not.toHaveProperty("warning");
  expect(recovered).toMatchObject({
    captions: [
      { id: 1, translationFailed: true },
      { id: 2, es: "dos" },
    ],
  });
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

test("a locked chunk reaches listeners promptly with its remaining draft, even without a pause", async () => {
  const app = await fixture();
  const viewer = app.viewer();
  const writer = await app.writer();
  await writer.next();
  writer.socket.send(frame(0, 0, 1));
  await writer.next();
  const grok = await app.grok("We heard the news and rejoiced.");
  grok.say("We heard the news and");
  await viewer.wait((e) => e.type === "status" && e.draft === "We heard the news and");
  grok.say("We heard");
  grok.say("We heard the news and rejoiced");
  const next = await viewer.wait((e) => e.type === "status");
  expect(next).toMatchObject({ draft: "We heard the news and rejoiced" });
  const start = performance.now();
  grok.say("We heard the news", true);
  const first = await viewer.wait((e) => e.type === "caption");
  expect(first).toMatchObject({ caption: { en: "We heard the news", es: "" }, draft: "and rejoiced" });
  const elapsed = Math.round(performance.now() - start);
  console.log("Locked chunk to listener (local provider):", elapsed, "ms");
  expect(elapsed).toBeLessThan(600);
  expect(await app.viewer().next()).toMatchObject({ draft: "and rejoiced" });
  grok.say("We heard the news and rejoiced.", true, true);
  writer.socket.send(JSON.stringify({ type: "finish" }));
  expect(await writer.next()).toMatchObject({ type: "finished" });
  const talk = await app.store.talk(app.room.code, "owner", Date.now());
  expect(talk?.captions.map((line) => line.en)).toEqual(["We heard the news", "and rejoiced."]);
});

test("an unfinished name stays visible until the next lock, then translates once", async () => {
  const calls: string[] = [];
  const app = await fixture(async (text) => {
    calls.push(text);
    return "En la Iglesia de Jesucristo.";
  });
  const viewer = app.viewer();
  const writer = await app.writer();
  await writer.next();
  writer.socket.send(frame(0, 0, 1));
  await writer.next();
  const full = "In the Church of Jesus Christ.";
  const grok = await app.grok(full);
  grok.say(full);
  grok.say("In the Church of Jesus", true);
  await viewer.wait((e) => e.type === "status" && e.draft === full);
  await Bun.sleep(400);
  expect(await app.viewer().next()).toMatchObject({ captions: [], draft: full });
  grok.say("Christ.", true);
  grok.say(full, true, true);
  writer.socket.send(JSON.stringify({ type: "finish" }));
  expect(await writer.next()).toMatchObject({ type: "finished" });
  expect(calls).toEqual([full]);
});

test("a short fragment with speculative speech still commits if the provider stalls", async () => {
  const app = await fixture();
  const viewer = app.viewer();
  const writer = await app.writer();
  await writer.next();
  writer.socket.send(frame(0, 0, 1));
  await writer.next();
  const grok = await app.grok();
  grok.say("We desire to be part of");
  grok.say("We desire to", true);
  const line = await viewer.wait((e) => e.type === "caption");
  expect(line).toMatchObject({ caption: { en: "We desire to" }, draft: "be part of" });
});

test("a stalled translation cannot block the next one or misplace its preview", async () => {
  const gates = Array.from({ length: 4 }, () => Promise.withResolvers<void>());
  const started: string[] = [];
  const app = await fixture(async (text, context, preview) => {
    const index = started.push(text) - 1;
    preview("preview " + text);
    await gates[index]?.promise;
    return "translated " + text;
  });
  const viewer = app.viewer();
  const writer = await app.writer();
  await writer.next();
  writer.socket.send(frame(0, 0, 1));
  await writer.next();
  const grok = await app.grok();
  for (const text of ["one", "two", "three", "four", "five"]) grok.say(text, true, true);
  grok.say("still speaking");
  await viewer.wait((e) => e.type === "status" && e.draft === "still speaking");
  expect(started).toEqual(["one", "two", "three", "four"]);
  gates[1]!.resolve();
  await viewer.wait((e) => e.type === "caption" && e.caption.es === "translated five");
  expect(await app.viewer().next()).toMatchObject({
    draft: "still speaking",
    captions: [
      { id: 1, translationDraft: "preview one", es: "" },
      { id: 2, es: "translated two" },
      { id: 3, translationDraft: "preview three", es: "" },
      { id: 4, translationDraft: "preview four", es: "" },
      { id: 5, es: "translated five" },
    ],
  });
  for (const gate of gates) gate.resolve();
  const final = await viewer.wait((e) => e.type === "caption" && e.caption.es === "translated one");
  expect(final).not.toHaveProperty("caption.translationDraft");
});

test("a streamed translation reaches a listener before completion and only the final is stored", async () => {
  const streams: ReadableStreamDefaultController<Uint8Array>[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      expect(await request.json()).toMatchObject({ stream: true, store: false });
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            streams.push(controller);
          },
        }),
        {
          headers: { "Content-Type": "text/event-stream; charset=utf-8" },
        },
      );
    },
  });
  cleanup.push(() => server.stop(true));
  const translate = grokTranslator("test", server.url.origin);
  const app = await fixture((text, context, preview, signal) =>
    translate(text, { source: "en", target: "es" }, signal, context, preview),
  );
  const viewer = app.viewer();
  const writer = await app.writer();
  await writer.next();
  writer.socket.send(frame(0, 0, 1));
  await writer.next();
  const grok = await app.grok();
  const talk = () => app.store.talk(app.room.code, "owner", Date.now());
  const send = (data: object) => {
    const bytes = new TextEncoder().encode("data: " + JSON.stringify(data) + "\r\n\r\n");
    streams.at(-1)!.enqueue(bytes);
  };
  grok.say("Good morning to all.", true, true);
  await until(() => streams.length === 1);
  send({ type: "response.reasoning_summary_text.delta", delta: "never show this " });
  send({ type: "response.output_text.delta", delta: "Bue" });
  const start = performance.now();
  send({ type: "response.output_text.delta", delta: "nos días a to" });
  const preview = await viewer.wait((e) => e.type === "caption" && !!e.caption.translationDraft);
  expect(preview).toMatchObject({ caption: { id: 1, es: "", translationDraft: "Buenos días a" } });
  const elapsed = Math.round(performance.now() - start);
  console.log("Complete words to listener (local SSE):", elapsed, "ms");
  expect(elapsed).toBeLessThan(500);
  expect(await app.viewer().next()).toMatchObject({ captions: [{ translationDraft: "Buenos días a" }] });
  expect((await talk())?.captions).toEqual([{ id: 1, en: "Good morning to all.", es: "" }]);
  send({ type: "response.output_text.delta", delta: "dos." });
  send({ type: "response.completed", response: { status: "completed" } });
  streams[0]!.close();
  const final = await viewer.wait((e) => e.type === "caption" && !!e.caption.es);
  expect(final).toEqual({
    type: "caption",
    caption: { id: 1, en: "Good morning to all.", es: "Buenos días a todos." },
  });

  grok.say("Another sentence.", true, true);
  await until(() => streams.length === 2);
  send({ type: "response.output_text.delta", delta: "Otra fra" });
  await viewer.wait((e) => e.type === "caption" && e.caption.translationDraft === "Otra");
  streams[1]!.close();
  const withdrawn = await viewer.wait((e) => e.type === "caption");
  expect(withdrawn).toEqual({
    type: "caption",
    caption: { id: 2, en: "Another sentence.", es: "", translationFailed: true },
  });
  await viewer.wait((e) => e.type === "status" && e.warning === "translation");
  expect((await talk())?.captions.map((line) => line.es)).toEqual(["Buenos días a todos.", ""]);
});

test("a revised number in a stitched final keeps the new words without repeating the meeting", async () => {
  const app = await fixture();
  const writer = await app.writer();
  await writer.next();
  writer.socket.send(frame(0, 0, 1));
  await writer.next();
  const grok = await app.grok("There were 20. We left.");
  grok.say("There were twenty.", true, false, [{ text: "twenty.", start: 0.5, end: 1 }]);
  grok.say("There were 20. We left.", true, true, [
    { text: "There", start: 0, end: 0.3 },
    { text: "were", start: 0.3, end: 0.5 },
    { text: "20.", start: 0.5, end: 1 },
    { text: "We", start: 1, end: 1.25 },
    { text: "left.", start: 1.25, end: 1.5 },
  ]);
  writer.socket.send(JSON.stringify({ type: "finish" }));
  expect(await writer.next()).toMatchObject({ type: "finished" });
  const talk = await app.store.talk(app.room.code, "owner", Date.now());
  expect(talk?.captions.map((line) => line.en)).toEqual(["There were twenty.", "We left."]);
});

test("drafts keep advancing during a stalled source write and commits retain the latest remainder", async () => {
  const app = await fixture();
  const viewer = app.viewer();
  const writer = await app.writer();
  await writer.next();
  writer.socket.send(frame(0, 0, 1));
  await writer.next();
  const grok = await app.grok();
  const save = app.store.saveCaption;
  const blocked = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  app.store.saveCaption = async (...args) => {
    blocked.resolve();
    await release.promise;
    return save(...args);
  };
  grok.say("First.", true, true);
  await blocked.promise;
  try {
    grok.say("Second.", true, true);
    grok.say("Now we");
    grok.say("Now we continue");
    const draft = "First. Second. Now we continue";
    await viewer.wait((e) => e.type === "status" && e.draft === draft);
    expect(await app.viewer().next()).toMatchObject({ captions: [], draft });
  } finally {
    release.resolve();
  }
  const nextSource = () => viewer.wait((e) => e.type === "caption" && e.caption.es === "");
  expect(await nextSource()).toMatchObject({
    caption: { id: 1, en: "First." },
    draft: "Second. Now we continue",
  });
  expect(await nextSource()).toMatchObject({ caption: { id: 2, en: "Second." }, draft: "Now we continue" });
  expect(await app.viewer().next()).toMatchObject({ draft: "Now we continue" });
});

test("a listener joining while the last source write is stalled still sees the draft", async () => {
  const app = await fixture();
  const viewer = app.viewer();
  const writer = await app.writer();
  await writer.next();
  writer.socket.send(frame(0, 0, 1));
  await writer.next();
  const grok = await app.grok("Final words.");
  grok.say("Final words");
  await viewer.wait((e) => e.type === "status" && e.draft === "Final words");
  const blocked = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const save = app.store.saveCaption;
  app.store.saveCaption = async (...args) => {
    blocked.resolve();
    await release.promise;
    return save(...args);
  };
  writer.socket.send(JSON.stringify({ type: "finish" }));
  await blocked.promise;
  try {
    expect(await app.viewer().next()).toMatchObject({ draft: "Final words.", captions: [] });
    expect(await viewer.wait((e) => e.type === "status")).toMatchObject({ draft: "Final words." });
  } finally {
    release.resolve();
  }
  expect(await writer.next()).toMatchObject({ type: "finished" });
  expect(await viewer.wait((e) => e.type !== "listeners")).toMatchObject({
    type: "caption",
    caption: { en: "Final words." },
  });
});
