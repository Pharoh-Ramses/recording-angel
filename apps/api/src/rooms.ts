import type { Caption, Session, SessionEvent, Language } from "@angel/protocol";
import { readWav, type AudioProvider } from "./audio";
import { HttpError } from "./http";
import { startPosts, type PostFormatter } from "./posts";
import { CAPTION_LIMIT, ENDED_RETENTION_MS, type Store, type StoredRoom } from "./store";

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

type Room = StoredRoom & {
  peers: Set<Peer>;
  listeners: number;
  phase: AbortController;
  mutations: Promise<unknown>;
  uploads: Promise<unknown>;
  pendingAudio: number;
  transcribing: boolean;
  demoTimer?: ReturnType<typeof setTimeout>;
};

export type Mode =
  | { demo: true }
  | {
      demo: false;
      store: Store;
      provider: AudioProvider;
      formatPost?: PostFormatter;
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
      rooms.set(stored.session.code, runtimeRoom(stored));
    }
  }
  const posts = mode.demo
    ? undefined
    : startPosts(
        mode.store,
        mode.formatPost,
        mode.recordingDirectory ? { directory: mode.recordingDirectory } : undefined,
        now,
      );

  function expireAt(session: Session, time: number) {
    return Math.min(time + IDLE_MS, session.startedAt + LIFETIME_MS);
  }

  function publish(room: Room, event: SessionEvent) {
    for (const peer of room.peers) peer.send(event);
  }

  function addCaption(room: Room, caption: Caption) {
    room.captions.push(caption);
    if (room.captions.length > CAPTION_LIMIT) room.captions.shift();
    publish(room, { type: "caption", caption });
  }

  function scheduleDemo(room: Room, delay = 400) {
    room.demoTimer = setTimeout(() => {
      if (stopped || room.session.status !== "live" || now() >= room.expiresAt) return;
      const id = (room.captions.at(-1)?.id ?? 0) + 1;
      const { source, target } = room.session;
      const sample = DEMO_CAPTIONS[(id - 1) % DEMO_CAPTIONS.length]!;
      addCaption(room, { id, [source]: sample[source], [target]: sample[target] });
      scheduleDemo(room, 3000);
    }, delay);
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

    room.phase.abort();
    room.transcribing = false;
    clearTimeout(room.demoTimer);
    room.phase = new AbortController();
    room.session = { ...room.session, status };
    if (status === "ended") {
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
      void mode.store.prune(time).catch((error) => {
        needsPrune = true;
        logFailure(error);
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
          const room = runtimeRoom({
            session,
            ownerId,
            expiresAt: expireAt(session, startedAt),
            captions: [],
          });
          if (!mode.demo && !(await mode.store.create(room, Boolean(mode.formatPost && formatPost))))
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
        ...(room.transcribing && { transcribing: true }),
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

    async upload(room: Room, request: Request) {
      if (mode.demo) throw new HttpError(409, "Demo sessions do not accept audio.");
      const { store, provider } = mode;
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
          room.transcribing = true;
          publish(room, { type: "status", status: "live", transcribing: true });
          let text: Awaited<ReturnType<AudioProvider>>;
          try {
            text = await provider(wav, room.session, phase);
          } catch (error) {
            assertLive(room, phase);
            logFailure(error);
            throw new HttpError(502, "Audio processing failed.");
          } finally {
            if (!phase.aborted) {
              room.transcribing = false;
              publish(room, { type: "status", status: "live", transcribing: false });
            }
          }
          await queue(room, "mutations", async () => {
            assertLive(room, phase);
            const expiresAt = expireAt(room.session, now());
            const caption = text && { ...text, id: (room.captions.at(-1)?.id ?? 0) + 1 };
            await persistDeadline(room, expiresAt, async () => {
              if (!(await store.saveCaption(room.session, expiresAt, caption))) {
                throw new HttpError(409, "Session is no longer live for this upload.");
              }
            });
            if (caption) addCaption(room, caption);
          });
        });
      } finally {
        room.pendingAudio--;
        pendingAudio--;
      }
    },

    stop() {
      stopped = true;
      posts?.stop();
      clearInterval(sweep);
      for (const room of rooms.values()) {
        clearTimeout(room.demoTimer);
        room.phase.abort();
      }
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
    transcribing: false,
  };
}

function queue<T>(room: Room, key: "mutations" | "uploads", operation: () => Promise<T>) {
  const result = room[key].then(operation);
  room[key] = result.catch(() => {});
  return result;
}

function logFailure(error: unknown) {
  console.error("Room operation failed:", error instanceof Error ? error.message : "Unknown error");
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
