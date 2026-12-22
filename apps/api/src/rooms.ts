import {
  captionBody,
  type Caption,
  type Session,
  type SessionEvent,
  type RecordingStart,
  type Language,
} from "@angel/protocol";
import { readWav, type AudioProvider } from "./audio";
import type { Rebuild } from "./batch";
import { grokStream } from "./grok";
import { failureReason, type grokTranslator } from "./grok-text";
import { HttpError } from "./http";
import { startPosts, type PostFormatter } from "./posts";
import { CAPTION_LIMIT, ENDED_RETENTION_MS, type Store, type StoredRoom } from "./store";
import { openRecording } from "./stream";

const IDLE_MS = 20 * 60_000;
const LIFETIME_MS = 3 * 60 * 60_000;
const MAX_ACTIVE = 100;
const MAX_ROOMS = 1000;
const MAX_ACTIVE_PER_OWNER = 3;
const MAX_PENDING_AUDIO = 24;
const MAX_ROOM_PENDING_AUDIO = 3;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

type Peer = {
  host: boolean;
  send: (event: SessionEvent) => void;
  close: (code: number, reason: string) => void;
};

type Connection = Pick<RecordingStart, "captureId" | "attempt">;

type Room = StoredRoom & {
  peers: Set<Peer>;
  listeners: number;
  phase: AbortController;
  mutations: Promise<unknown>;
  uploads: Promise<unknown>;
  pendingAudio: number;
  activity: Pick<Extract<SessionEvent, { type: "status" }>, "transcribing" | "draft" | "warning">;
  recording?: Connection & { release: () => Promise<void> };
  speech?: ReturnType<typeof grokStream>;
  disconnected?: ReturnType<typeof setTimeout>;
  translations: ReturnType<typeof translationQueue>;
  translationGap: number;
  translation: AbortController;
  demoTimer?: ReturnType<typeof setTimeout>;
};

type Streaming = {
  directory: string;
  key: string;
  keyterms?: string[];
  url?: string;
  translate: ReturnType<typeof grokTranslator>;
  rebuild: Rebuild;
};

export type Mode =
  | { demo: true }
  | {
      demo: false;
      store: Store;
      provider: AudioProvider | undefined;
      formatPost?: PostFormatter;
      streaming?: Streaming;
      recordingDirectory?: string;
      verifyOwner: (token: string) => Promise<string | null>;
    };

export async function createRooms(mode: Mode, now: () => number) {
  const rooms = new Map<string, Room>();
  const creatingOwners = new Set<string>();
  let pendingCreates = 0;
  let pendingAudio = 0;
  let needsPrune = false;
  let stopped = false;
  if (!mode.demo) {
    if (!mode.formatPost) await mode.store.disableFormatting();
    for (const stored of await mode.store.load(now())) {
      // In-flight translation jobs do not survive an API restart.
      for (const line of stored.captions) {
        if (line[stored.session.target] === "") line.translationFailed = true;
      }
      rooms.set(stored.session.code, runtimeRoom(stored));
    }
  }
  const posts = mode.demo
    ? undefined
    : startPosts(
        mode.store,
        mode.formatPost,
        mode.streaming ?? (mode.recordingDirectory ? { directory: mode.recordingDirectory } : undefined),
        now,
      );

  function expireAt(session: Session, time: number) {
    return Math.min(time + IDLE_MS, session.startedAt + LIFETIME_MS);
  }

  function publish(room: Room, event: SessionEvent) {
    for (const peer of room.peers) peer.send(event);
  }

  function addCaption(room: Room, caption: Caption, draft?: string) {
    room.captions.push(caption);
    if (room.captions.length > CAPTION_LIMIT) room.captions.shift();
    publish(room, { type: "caption", caption, draft });
    if ((room.session.stream || room.session.demo) && room.activity.draft !== draft) {
      activity(room, { draft, transcribing: !!draft });
    }
  }

  function activity(room: Room, change: Room["activity"]) {
    room.activity = { ...room.activity, ...change };
    publish(room, { type: "status", status: room.session.status, ...room.activity });
  }

  function updateWarning(room: Room, interrupted = room.activity.warning === "transcription") {
    const warning = interrupted ? "transcription" : room.translationGap ? "translation" : undefined;
    if (room.activity.warning !== warning) activity(room, { warning });
  }

  async function saveCaption(
    room: Room,
    store: Store,
    phase: AbortSignal,
    text: Omit<Caption, "id"> | null,
    remainingDraft?: () => string | undefined,
  ) {
    assertLive(room, phase);
    const expiresAt = expireAt(room.session, now());
    const caption = text && { ...text, id: (room.captions.at(-1)?.id ?? 0) + 1 };
    await persistDeadline(room, expiresAt, async () => {
      if (!(await store.saveCaption(room.session, expiresAt, caption))) {
        throw new HttpError(409, "Session is no longer live.");
      }
    });
    if (caption) addCaption(room, caption, remainingDraft?.());
    return caption;
  }

  function liveSpeech(room: Room, store: Store, options: Streaming) {
    const { code, source, target } = room.session;
    const phase = room.phase.signal;
    const { signal } = room.translation;

    function translate(caption: Caption, context: string) {
      function missed() {
        if (room.captions.includes(caption)) {
          delete caption.translationDraft;
          caption.translationFailed = true;
          publish(room, { type: "caption", caption });
        }
        room.translationGap = Math.max(room.translationGap, caption.id);
        updateWarning(room);
      }
      if (room.translations.size >= 12) return missed();
      room.translations.push(async () => {
        try {
          if (signal.aborted) return;
          const timeout = AbortSignal.any([signal, AbortSignal.timeout(12_000)]);
          const prior = room.captions.find((line) => line.id === caption.id - 1);
          const result = await options.translate(
            caption[source]!,
            room.session,
            timeout,
            context,
            (text) => {
              if (phase.aborted || timeout.aborted || !room.captions.includes(caption)) return;
              caption.translationDraft = text || undefined;
              publish(room, { type: "caption", caption });
            },
            prior?.[target] ? { source: prior[source]!, translation: prior[target] } : undefined,
          );
          timeout.throwIfAborted();
          await store.translateCaption(code, caption.id, result);
          if (signal.aborted || !room.captions.includes(caption)) return;
          delete caption.translationDraft;
          caption[target] = result;
          publish(room, { type: "caption", caption });
          if (caption.id > room.translationGap) room.translationGap = 0;
          updateWarning(room);
        } catch (error) {
          if (!signal.aborted) {
            console.warn("Live translation failed", code, caption.id, failureReason(error));
            missed();
          }
        }
      });
    }

    // Drafts needn't wait behind disk writes. Include unsaved phrases until
    // their caption event replaces them with the most recent remainder.
    const saving: string[] = [];
    const space = source === "ja" || source === "zh" ? "" : " ";
    let interim = "";
    function draft(skip = 0) {
      if (!room.speech) return;
      return [...saving.slice(skip), interim].filter(Boolean).join(space) || undefined;
    }
    function preview(text: string) {
      interim = text;
      const next = draft();
      if (!phase.aborted && next !== room.activity.draft) {
        activity(room, { draft: next, transcribing: !!next });
      }
    }

    return grokStream({ ...options, target }, source, {
      draft: preview,
      warning(failed) {
        if (failed && room.activity.warning !== "transcription") {
          console.warn("Live speech stream interrupted", code);
        }
        updateWarning(room, failed);
      },
      commit(text, remainder) {
        if (room.pendingAudio >= MAX_PENDING_AUDIO) return updateWarning(room, true);
        room.pendingAudio++;
        saving.push(text);
        preview(remainder);
        void queue(room, "mutations", async () => {
          try {
            const context = captionBody(room.captions.slice(-3), source, () => false).slice(-600);
            const caption = await saveCaption(room, store, phase, { [source]: text, [target]: "" }, () =>
              draft(1),
            );
            if (caption && !phase.aborted) translate(caption, context);
          } catch {
            if (!phase.aborted) {
              const remaining = draft(1);
              activity(room, { draft: remaining, transcribing: !!remaining });
              updateWarning(room, true);
            }
          } finally {
            saving.shift();
            room.pendingAudio--;
          }
        });
      },
    });
  }

  function stopSpeech(room: Room) {
    clearTimeout(room.disconnected);
    room.speech?.close();
    room.speech = undefined;
    if (room.activity.draft) activity(room, { draft: undefined, transcribing: false });
  }

  function finishDemoLine(room: Room) {
    const caption = room.captions.at(-1);
    const { target } = room.session;
    if (!caption || caption[target]) return;
    delete caption.translationDraft;
    caption[target] = DEMO_CAPTIONS[(caption.id - 1) % DEMO_CAPTIONS.length]![target];
    publish(room, { type: "caption", caption });
  }

  // Start a rehearsal with a full pair, then replay the same draft, source,
  // preview and final events a listener gets from a live microphone.
  function scheduleDemo(room: Room, stage: "start" | "draft" | "source" | "preview" | "final" = "start") {
    const delays = { start: 400, draft: 900, source: 1050, preview: 350, final: 700 };
    room.demoTimer = setTimeout(() => {
      if (stopped || room.session.status !== "live" || now() >= room.expiresAt) return;
      const last = room.captions.at(-1);
      const id = (last?.id ?? 0) + 1;
      const { source, target } = room.session;
      const sample = DEMO_CAPTIONS[(id - 1) % DEMO_CAPTIONS.length]!;
      switch (stage) {
        case "start":
          addCaption(room, { id, [source]: sample[source], [target]: sample[target] });
          return scheduleDemo(room, "draft");
        case "draft":
          activity(room, { draft: demoPrefix(sample[source], source), transcribing: true });
          return scheduleDemo(room, "source");
        case "source":
          addCaption(room, { id, [source]: sample[source], [target]: "" });
          return scheduleDemo(room, "preview");
        case "preview":
          if (last) {
            last.translationDraft = demoPrefix(
              DEMO_CAPTIONS[(last.id - 1) % DEMO_CAPTIONS.length]![target],
              target,
            );
            publish(room, { type: "caption", caption: last });
          }
          return scheduleDemo(room, "final");
        case "final":
          finishDemoLine(room);
          return scheduleDemo(room, "draft");
      }
    }, delays[stage]);
  }

  async function persistDeadline(room: Room, expiresAt: number, write: () => Promise<void>) {
    const previous = room.expiresAt;
    room.expiresAt = Math.max(previous, expiresAt);
    try {
      await write();
      room.expiresAt = expiresAt;
    } catch (error) {
      room.expiresAt = previous;
      throw error;
    }
  }

  async function setStatus(room: Room, status: Session["status"]) {
    const time = now();
    const expiresAt =
      status === "ended"
        ? Math.min(time, room.expiresAt)
        : room.session.demo
          ? room.expiresAt
          : expireAt(room.session, time);
    if (mode.demo) room.expiresAt = expiresAt;
    else
      await persistDeadline(room, expiresAt, () => mode.store.status(room.session.code, status, expiresAt));

    if (mode.demo) finishDemoLine(room);
    room.phase.abort();
    for (const caption of room.captions) delete caption.translationDraft;
    stopSpeech(room);
    room.activity = {};
    clearTimeout(room.demoTimer);
    room.phase = new AbortController();
    room.session = { ...room.session, status };
    if (status === "ended") {
      room.translation.abort();
      room.captions.length = 0;
      posts?.wake();
    }
    publish(room, { type: "status", status });
    if (status === "ended") {
      const peers = [...room.peers];
      room.peers.clear();
      room.listeners = 0;
      for (const peer of peers) peer.close(1000, "Session ended.");
    }
    if (mode.demo && status === "live") scheduleDemo(room);
    return room.session;
  }

  function expire(room: Room) {
    return queue(room, "mutations", async () => {
      if (room.session.status !== "ended" && now() >= room.expiresAt) {
        await setStatus(room, "ended");
      }
    });
  }

  function assertLive(room: Room, phase: AbortSignal) {
    if (phase.aborted || room.session.status !== "live" || now() >= room.expiresAt) {
      throw new HttpError(409, "Session is no longer live for this upload.");
    }
  }

  const sweep = setInterval(() => {
    const time = now();
    for (const [code, room] of rooms) {
      if (room.session.status === "ended") {
        if (room.expiresAt + ENDED_RETENTION_MS <= time) {
          rooms.delete(code);
          needsPrune = true;
        }
      } else if (room.expiresAt <= time) {
        void expire(room).catch(logFailure);
      }
    }
    if (!mode.demo && needsPrune) {
      needsPrune = false;
      void mode.store.prune(time).catch(() => {
        needsPrune = true;
        logFailure();
      });
    }
  }, 15_000);
  sweep.unref();

  return {
    async retryPost(code: string, userId: string) {
      if (mode.demo || !mode.formatPost || !posts) throw new HttpError(503, "Formatting is unavailable.");
      if (!(await mode.store.retryPost(code, userId, now()))) {
        throw new HttpError(404, "No failed post available to retry.");
      }
      posts.wake();
    },

    cancelPost(code: string) {
      posts?.cancel(code);
    },

    async withRoom<T>(
      code: string,
      operation: () => Promise<T>,
      forget?: (result: T) => boolean,
    ): Promise<T> {
      const room = rooms.get(code);
      if (!room) return operation();
      return queue(room, "mutations", async () => {
        if (room.session.status !== "ended" && now() >= room.expiresAt) {
          await setStatus(room, "ended");
        }
        const result = await operation();
        if (forget?.(result) && room.session.status === "ended") rooms.delete(code);
        return result;
      });
    },

    async create(input: Pick<Session, "source" | "target" | "title">, ownerId: string, formatPost?: true) {
      const startedAt = now();
      const active = [...rooms.values()].filter(
        (room) => room.session.status !== "ended" && startedAt < room.expiresAt,
      );
      if (active.length + pendingCreates >= MAX_ACTIVE || rooms.size + pendingCreates >= MAX_ROOMS) {
        throw new HttpError(429, "Too many sessions. Try again later.");
      }
      if (
        !mode.demo &&
        (creatingOwners.has(ownerId) ||
          active.filter((room) => room.ownerId === ownerId).length >= MAX_ACTIVE_PER_OWNER)
      ) {
        throw new HttpError(429, "End an active session or wait before creating another.");
      }

      pendingCreates++;
      creatingOwners.add(ownerId);
      try {
        for (let attempt = 0; attempt < 5; attempt++) {
          const code = Array.from(
            crypto.getRandomValues(new Uint8Array(8)),
            (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length],
          ).join("");
          if (rooms.has(code)) continue;
          const session: Session = { ...input, code, status: "live", demo: mode.demo, startedAt };
          if (!mode.demo && mode.streaming) session.stream = true;
          const room = runtimeRoom({
            session,
            recordingId: session.stream ? crypto.randomUUID() : undefined,
            ownerId,
            expiresAt: expireAt(session, startedAt),
            captions: [],
          });
          if (
            !mode.demo &&
            !(await mode.store.create(room, Boolean(session.stream || (mode.formatPost && formatPost))))
          )
            continue;
          rooms.set(code, room);
          if (mode.demo) scheduleDemo(room);
          return session;
        }
        throw new HttpError(503, "Could not allocate a session code. Try again.");
      } finally {
        pendingCreates--;
        creatingOwners.delete(ownerId);
      }
    },

    attach(code: string, peer: Peer) {
      const room = rooms.get(code);
      if (!room || room.expiresAt + ENDED_RETENTION_MS <= now()) {
        peer.close(4404, "Session not found.");
        return;
      }
      if (room.session.status === "ended" || now() >= room.expiresAt) {
        peer.send({
          type: "snapshot",
          session: { ...room.session, status: "ended" },
          captions: [],
          listeners: 0,
        });
        peer.close(1000, "Session ended.");
        if (room.session.status !== "ended") void expire(room).catch(logFailure);
        return;
      }

      room.peers.add(peer);
      if (!peer.host) room.listeners++;
      peer.send({
        type: "snapshot",
        session: room.session,
        captions: room.captions,
        listeners: room.listeners,
        ...room.activity,
      });
      if (!peer.host) {
        for (const other of room.peers) {
          if (other !== peer) other.send({ type: "listeners", listeners: room.listeners });
        }
      }
      return () => {
        if (room.peers.delete(peer) && !peer.host) {
          room.listeners--;
          publish(room, { type: "listeners", listeners: room.listeners });
        }
      };
    },

    owned(code: string, ownerId: string) {
      const room = rooms.get(code);
      if (!room) throw new HttpError(404, "Session not found.");
      if (room.ownerId !== ownerId) throw new HttpError(403, "Only the host can change this session.");
      return room;
    },

    control(room: Room, status: Session["status"]) {
      return queue(room, "mutations", async () => {
        if (room.session.status !== "ended" && now() >= room.expiresAt) {
          await setStatus(room, "ended");
        }
        if (room.session.status === status) return room.session;
        if (room.session.status === "ended") throw new HttpError(409, "Session has ended.");
        return setStatus(room, status);
      });
    },

    async stream(room: Room, connection: Connection, fail: (error: unknown) => void) {
      if (mode.demo || !mode.streaming || !room.session.stream || !room.recordingId) {
        throw new HttpError(409, "Recording is not available for this session.");
      }
      const { store, streaming } = mode;
      const { recordingId } = room;
      const phase = room.phase.signal;
      const released = Promise.withResolvers<void>();
      const recording = {
        ...connection,
        release() {
          fail(new HttpError(409, "The microphone reconnected."));
          return released.promise;
        },
      };
      const acquire = async () => {
        assertLive(room, phase);
        const active = room.recording;
        if (active) {
          if (active.captureId !== connection.captureId)
            throw new HttpError(409, "Another host is recording.");
          if (active.attempt >= connection.attempt) throw new HttpError(409, "Outdated connection.");
          return active;
        }
        const file = await openRecording(streaming.directory, recordingId, async () => {
          if (!(await store.reserveGroqRequest(now(), room.ownerId))) {
            throw new HttpError(429, "Daily audio limit reached.");
          }
          await saveCaption(room, store, phase, null);
        });
        if (phase.aborted) {
          await file.close();
          phase.throwIfAborted();
        }
        clearTimeout(room.disconnected);
        room.recording = recording;
        return file;
      };
      let result = await queue(room, "mutations", acquire);
      while ("release" in result) {
        // Closing also uses the mutation queue. Wait outside it, then recheck
        // in case a newer attempt acquired the microphone during the handoff.
        await result.release();
        result = await queue(room, "mutations", acquire);
      }
      const file = result;
      const abort = () => {
        if (stopped) void close().catch(logFailure);
        else fail(new HttpError(409, "Session is no longer live."));
      };
      phase.addEventListener("abort", abort, { once: true });
      function close() {
        phase.removeEventListener("abort", abort);
        return queue(room, "mutations", async () => {
          if (room.recording !== recording) return;
          room.recording = undefined;
          if (room.speech) room.disconnected = setTimeout(() => stopSpeech(room), 10_000);
          await file.close().finally(released.resolve);
        });
      }
      return {
        offset: file.offset,
        write(frame: Buffer) {
          return queue(room, "mutations", async () => {
            assertLive(room, phase);
            await file.write(frame, (pcm) => {
              if (phase.aborted) return;
              room.speech ??= liveSpeech(room, store, streaming);
              room.speech.send(pcm);
            });
            return file.offset;
          });
        },
        async finish() {
          try {
            await room.mutations;
            const speech = room.speech;
            await speech?.finish();
            // Keep the draft visible while the final source write is in flight.
            await room.mutations;
            if (room.speech === speech) stopSpeech(room);
            if (room.translations.size && !phase.aborted)
              await Promise.race([room.translations.finish(), Bun.sleep(4000)]);
            return file.offset;
          } finally {
            await close();
          }
        },
        close: () => void close().catch(logFailure),
      };
    },

    async upload(room: Room, request: Request) {
      if (mode.demo) throw new HttpError(409, "Demo sessions do not accept audio.");
      if (room.session.stream) throw new HttpError(409, "This session requires streaming audio.");
      const { store, provider } = mode;
      if (!provider) throw new HttpError(503, "Clip transcription is unavailable. Start a new session.");
      const phase = room.phase.signal;
      assertLive(room, phase);
      if (room.pendingAudio >= MAX_ROOM_PENDING_AUDIO || pendingAudio >= MAX_PENDING_AUDIO) {
        throw new HttpError(429, "Too many audio uploads. Try again later.");
      }
      room.pendingAudio++;
      pendingAudio++;
      try {
        await queue(room, "uploads", async () => {
          assertLive(room, phase);
          const wav = await readWav(request);
          assertLive(room, phase);
          if (!(await store.reserveGroqRequest(now(), room.ownerId))) {
            throw new HttpError(429, "Daily audio limit reached.");
          }
          assertLive(room, phase);
          room.activity = { transcribing: true };
          publish(room, { type: "status", status: "live", transcribing: true });
          let text: Awaited<ReturnType<AudioProvider>>;
          try {
            text = await provider(wav, room.session, phase);
          } catch {
            assertLive(room, phase);
            logFailure();
            throw new HttpError(502, "Audio processing failed.");
          } finally {
            if (!phase.aborted) {
              room.activity = {};
              publish(room, { type: "status", status: "live", transcribing: false });
            }
          }
          await queue(room, "mutations", () => saveCaption(room, store, phase, text));
        });
      } finally {
        room.pendingAudio--;
        pendingAudio--;
      }
    },

    async stop() {
      stopped = true;
      posts?.stop();
      clearInterval(sweep);
      for (const room of rooms.values()) {
        clearTimeout(room.demoTimer);
        room.phase.abort();
        room.translation.abort();
        stopSpeech(room);
      }
      await Promise.all([...rooms.values()].map((room) => room.mutations));
    },
  };
}

function runtimeRoom(stored: StoredRoom): Room {
  return {
    ...stored,
    peers: new Set(),
    listeners: 0,
    phase: new AbortController(),
    mutations: Promise.resolve(),
    uploads: Promise.resolve(),
    pendingAudio: 0,
    activity: {},
    translations: translationQueue(),
    translationGap: 0,
    translation: new AbortController(),
  };
}

// Context comes from confirmed source captions, so a slow request needn't block the next one.
export function translationQueue() {
  const waiting: (() => Promise<void>)[] = [];
  const active = new Set<Promise<void>>();
  return {
    get size() {
      return waiting.length + active.size;
    },
    push(job: () => Promise<void>) {
      waiting.push(job);
      if (active.size >= 4) return;
      const worker = Promise.resolve().then(async () => {
        try {
          while (waiting.length) await waiting.shift()!();
        } finally {
          active.delete(worker);
        }
      });
      active.add(worker);
    },
    finish: () => Promise.all(active),
  };
}

function queue<T>(room: Room, key: "mutations" | "uploads", operation: () => Promise<T>) {
  const result = room[key].then(operation);
  room[key] = result.catch(() => {});
  return result;
}

function logFailure() {
  console.error("Room operation failed.");
}

function demoPrefix(text: string, language: Language) {
  const words = new Intl.Segmenter(language, { granularity: "word" }).segment(text);
  const middle = words.containing(Math.floor(text.length / 2));
  return text.slice(0, middle?.index || text.length).trimEnd();
}

const DEMO_CAPTIONS = [
  {
    en: "Welcome, everyone. I’m glad we could all meet today.",
    es: "Bienvenidos. Me alegra que hayamos podido reunirnos hoy.",
    ar: "أهلًا بالجميع. يسعدني أننا تمكنّا من الاجتماع اليوم.",
    de: "Herzlich willkommen. Ich freue mich, dass wir heute alle zusammenkommen konnten.",
    fr: "Bienvenue à tous. Je suis ravi que nous ayons pu nous réunir aujourd’hui.",
    hi: "आप सभी का स्वागत है। मुझे खुशी है कि आज हम सब मिल सके।",
    it: "Benvenuti a tutti. Mi fa piacere che oggi siamo riusciti a riunirci.",
    ja: "皆さん、ようこそ。今日こうして集まれてうれしいです。",
    ko: "여러분, 환영합니다. 오늘 이렇게 다 같이 만나서 반갑습니다.",
    pt: "Boas-vindas a todos. Fico feliz que tenhamos conseguido nos reunir hoje.",
    vi: "Chào mừng mọi người. Tôi rất vui vì hôm nay chúng ta có thể gặp nhau.",
    zh: "欢迎大家。很高兴今天能和大家相聚。",
  },
  {
    en: "Thank you for sending in your ideas for the new library.",
    es: "Gracias por enviarnos sus ideas para la nueva biblioteca.",
    ar: "شكرًا لإرسال أفكاركم للمكتبة الجديدة.",
    de: "Vielen Dank für Ihre Ideen für die neue Bibliothek.",
    fr: "Merci de nous avoir envoyé vos idées pour la nouvelle bibliothèque.",
    hi: "नई लाइब्रेरी के लिए अपने सुझाव भेजने के लिए धन्यवाद।",
    it: "Grazie per averci inviato le vostre idee per la nuova biblioteca.",
    ja: "新しい図書館について、アイデアをお寄せいただきありがとうございます。",
    ko: "새 도서관을 위한 아이디어를 보내 주셔서 감사합니다.",
    pt: "Agradeço a todos pelas ideias que enviaram para a nova biblioteca.",
    vi: "Cảm ơn mọi người đã gửi ý tưởng cho thư viện mới.",
    zh: "感谢大家为新图书馆提出建议。",
  },
  {
    en: "Many of you asked for a quiet place to study.",
    es: "Muchos pidieron un lugar tranquilo para estudiar.",
    ar: "طلب كثير منكم مكانًا هادئًا للدراسة.",
    de: "Viele von Ihnen wünschen sich einen ruhigen Ort zum Lernen.",
    fr: "Vous avez été nombreux à demander un endroit calme pour étudier.",
    hi: "आप में से कई लोगों ने पढ़ाई के लिए एक शांत जगह की माँग की थी।",
    it: "Molti di voi hanno chiesto un posto tranquillo per studiare.",
    ja: "静かに勉強できる場所がほしいというご意見が多く寄せられました。",
    ko: "많은 분들이 조용히 공부할 수 있는 공간을 요청하셨습니다.",
    pt: "Muitos de vocês pediram um lugar tranquilo para estudar.",
    vi: "Nhiều người đã đề nghị có một nơi yên tĩnh để học tập.",
    zh: "很多人希望有一个安静的学习空间。",
  },
  {
    en: "Let’s look at the plans together and hear your questions.",
    es: "Veamos los planos juntos y escuchemos sus preguntas.",
    ar: "لنطّلع معًا على المخططات ونستمع إلى أسئلتكم.",
    de: "Schauen wir uns die Pläne gemeinsam an und besprechen wir Ihre Fragen.",
    fr: "Regardons les plans ensemble, puis nous écouterons vos questions.",
    hi: "आइए, हम मिलकर नक्शे देखें और आपके सवाल सुनें।",
    it: "Guardiamo insieme i progetti e ascoltiamo le vostre domande.",
    ja: "一緒に図面を見ながら、皆さんのご質問を伺いましょう。",
    ko: "함께 설계도를 보면서 여러분의 질문을 들어 보겠습니다.",
    pt: "Vamos analisar as plantas juntos e ouvir as suas perguntas.",
    vi: "Hãy cùng xem bản vẽ và lắng nghe các câu hỏi của mọi người.",
    zh: "我们一起看看设计图，再听听大家的问题。",
  },
] satisfies Record<Language, string>[];
