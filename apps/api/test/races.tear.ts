import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import { createClient } from "@libsql/client";
import type { SessionEvent } from "@angel/protocol";
import { wav } from "../../web/lib/audio";
import { HttpError } from "../src/http";
import { createRooms } from "../src/rooms";
import { openStore, type Store } from "../src/store";

const MINUTE = 60_000;
const CODE = "RACE2345";
const TOKEN = "b".repeat(43);

type Action =
  | { op: "upload"; slow: boolean }
  | { op: "pause" | "resume" | "end" }
  | { op: "save" | "share" | "revoke" | "delete" | "remove" }
  | { op: "attach"; isHost: boolean }
  | { op: "detach" }
  | { op: "advance"; minutes: number };

type Reply = {
  op: Action["op"];
  ok: boolean;
  status: number;
};

type Snapshot = {
  deleted: boolean;
  hostTalkExists: boolean;
  hostStatus: "live" | "paused" | "ended" | null;
  readerTalkExists: boolean;
  shareTokenExists: boolean;
  publicShareWorks: boolean;
  wsProbeLeakedAfterDelete: boolean;
  wsProbeCode: number | null;
  roomListeners: number;
  expectedListeners: number;
  peersConsistent: boolean;
  withinLifetime: boolean;
};

type TrackedPeer = {
  host: boolean;
  closed?: number;
  lastListeners: number;
  detach?: () => void;
};

// Simulates remote Turso (HTTP) response jitter: the SQLite write commits,
// then the caller receives the response after concurrent DB work can observe the commit.
function wrapStoreWithNetworkJitter(inner: Store): Store {
  return {
    ...inner,
    async status(code, status, expiresAt) {
      await inner.status(code, status, expiresAt);
      for (let i = 0; i < 4; i++) await Promise.resolve();
    },
  };
}

async function open() {
  const clock = { time: 0 };
  const now = () => clock.time;
  const db = createClient({ url: "file::memory:" });
  const rawStore = await openStore(db, now());
  const store = wrapStoreWithNetworkJitter(rawStore);
  await store.create({
    session: {
      code: CODE,
      title: "Private Stake Conference",
      source: "en",
      target: "es",
      status: "live",
      demo: false,
      startedAt: 0,
    },
    ownerId: "host",
    expiresAt: 20 * MINUTE,
    captions: [],
  });
  const rooms = await createRooms(
    {
      demo: false,
      store,
      verifyOwner: async () => null,
      provider: async (_wav, _source, signal) => {
        await Promise.resolve();
        if (signal.aborted) throw new Error("aborted");
        return { en: "Welcome", es: "Bienvenidos" };
      },
    },
    now,
  );
  return {
    clock,
    now,
    store,
    rawStore,
    rooms,
    deleted: false,
    peers: [] as TrackedPeer[],
  };
}

const raceHost = host<Awaited<ReturnType<typeof open>>, Action, Reply, Snapshot>({
  open,
  async act(env, action) {
    const { rooms, store, now } = env;
    try {
      if (action.op === "advance") {
        env.clock.time += action.minutes * MINUTE;
        return { op: "advance", ok: true, status: 200 };
      }

      if (action.op === "attach") {
        const tracked: TrackedPeer = { host: action.isHost, lastListeners: 0 };
        const detach = rooms.attach(CODE, {
          host: action.isHost,
          send(ev: SessionEvent) {
            if (ev.type === "snapshot") tracked.lastListeners = ev.listeners;
            if (ev.type === "listeners") tracked.lastListeners = ev.listeners;
          },
          close(code) {
            tracked.closed = code;
          },
        });
        tracked.detach = detach;
        if (detach && tracked.closed === undefined) env.peers.push(tracked);
        return { op: "attach", ok: true, status: 200 };
      }

      if (action.op === "detach") {
        const peer = env.peers.pop();
        if (peer && peer.closed === undefined) {
          peer.detach?.();
          peer.closed = 1000;
        }
        return { op: "detach", ok: true, status: 200 };
      }

      if (action.op === "upload") {
        const room = rooms.owned(CODE, "host");
        const clip = wav(Float32Array.of(0.4, -0.4));
        await rooms.upload(
          room,
          new Request("http://localhost/audio", {
            method: "POST",
            headers: { "Content-Type": "audio/wav" },
            body: clip,
          }),
        );
        return { op: "upload", ok: true, status: 204 };
      }

      if (action.op === "pause" || action.op === "resume" || action.op === "end") {
        const room = rooms.owned(CODE, "host");
        const target = action.op === "pause" ? "paused" : action.op === "resume" ? "live" : "ended";
        await rooms.control(room, target);
        return { op: action.op, ok: true, status: 200 };
      }

      if (action.op === "save") {
        const ok = await store.saveTalk(CODE, "reader", now());
        return { op: "save", ok, status: ok ? 204 : 404 };
      }

      if (action.op === "share" || action.op === "revoke") {
        const share = await rooms.withRoom(CODE, () =>
          store.setShare(CODE, "host", action.op === "share" ? TOKEN : null, now()),
        );
        return { op: action.op, ok: Boolean(share), status: share ? 200 : 404 };
      }

      if (action.op === "remove") {
        const result = await rooms.withRoom(CODE, () => store.deleteTalk(CODE, "reader", now()));
        return { op: "remove", ok: Boolean(result), status: result ? 204 : 404 };
      }

      // Host delete — exact flow from apps/api/src/server.ts
      const result = await rooms.withRoom(
        CODE,
        () => store.deleteTalk(CODE, "host", now()),
        (outcome) => outcome === "deleted",
      );
      if (result === "deleted") {
        env.deleted = true;
      }
      return { op: "delete", ok: result === "deleted", status: result ? 204 : 404 };
    } catch (err) {
      if (err instanceof HttpError) return { op: action.op, ok: false, status: err.status };
      throw err;
    }
  },

  async observe(env) {
    const { rooms, rawStore, now } = env;
    // Wait for any background mutations on the room if it still exists.
    try {
      const room = rooms.owned(CODE, "host");
      await room.mutations;
    } catch {
      // Room no longer exists in memory.
    }

    const hostTalk = await rawStore.talk(CODE, "host", now());
    const readerTalk = await rawStore.talk(CODE, "reader", now());
    const shared = await rawStore.sharedTalk(TOKEN);

    let wsProbeCode: number | null = null;
    let wsProbeSent = false;
    const detachProbe = rooms.attach(CODE, {
      host: true,
      send() {
        wsProbeSent = true;
      },
      close(code) {
        wsProbeCode = code;
      },
    });
    detachProbe?.();

    env.peers = env.peers.filter((p) => p.closed === undefined);
    const expectedListeners = env.peers.filter((p) => !p.host).length;

    let roomListeners = 0;
    let withinLifetime = true;
    try {
      const room = rooms.owned(CODE, "host");
      roomListeners = room.listeners;
      withinLifetime = room.expiresAt <= room.session.startedAt + 3 * 60 * MINUTE;
    } catch {
      roomListeners = 0;
    }

    const peersConsistent = env.peers.every((p) => p.lastListeners === roomListeners);

    return {
      deleted: env.deleted,
      hostTalkExists: Boolean(hostTalk),
      hostStatus: hostTalk?.talk.status ?? null,
      readerTalkExists: Boolean(readerTalk),
      shareTokenExists: Boolean(hostTalk?.shareToken),
      publicShareWorks: Boolean(shared),
      wsProbeLeakedAfterDelete: env.deleted && wsProbeSent,
      wsProbeCode,
      roomListeners,
      expectedListeners,
      peersConsistent,
      withinLifetime,
    };
  },

  close(env) {
    env.rooms.stop();
    env.rawStore.close();
  },
});

export default test<Action, undefined, { raceHost: typeof raceHost }>({
  id: "server-races",
  maxSteps: 12,
  concurrency: 3,
  hosts: { raceHost },
  choices: () => [
    choice<Action>({ op: "upload", slow: true }, 3),
    choice<Action>({ op: "pause" }, 2),
    choice<Action>({ op: "resume" }, 2),
    choice<Action>({ op: "end" }, 3),
    choice<Action>({ op: "save" }, 2),
    choice<Action>({ op: "share" }, 2),
    choice<Action>({ op: "revoke" }, 1),
    choice<Action>({ op: "delete" }, 3),
    choice<Action>({ op: "remove" }, 1),
    choice<Action>({ op: "attach", isHost: false }, 2),
    choice<Action>({ op: "attach", isHost: true }, 1),
    choice<Action>({ op: "detach" }, 2),
    choice<Action>({ op: "advance", minutes: 20 }, 1),
    choice<Action>({ op: "advance", minutes: 61 }, 1),
  ],
  act(w, a) {
    w.hosts.raceHost.send(a);
  },
  check(w) {
    const s = w.snapshots.raceHost;
    expect(s.publicShareWorks, "share-matches-owner").toEqual(s.shareTokenExists);
    expect(s.withinLifetime, "expires-within-3h-lifetime").toEqual(true);
    expect(s.roomListeners, "listener-count-matches-peers").toEqual(s.expectedListeners);
    expect(s.peersConsistent, "peers-saw-accurate-listener-count").toEqual(true);
    expect(s.wsProbeLeakedAfterDelete, "deleted-talk-never-leaks-on-ws").toEqual(false);
    if (s.deleted) {
      expect(s.hostTalkExists, "deleted-talk-absent-for-host").toEqual(false);
      expect(s.readerTalkExists, "deleted-talk-absent-for-reader").toEqual(false);
      expect(s.wsProbeCode, "deleted-talk-ws-4404").toEqual(4404);
    }
  },
});
