import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { event, session, sharedTranscript, transcript, type SessionEvent } from "@angel/protocol";
import { wav } from "../../web/lib/audio";
import { startApi } from "../src/server";
import { CAPTION_LIMIT, openStore } from "../src/store";

const MINUTE = 60_000;
const WEB_ORIGIN = "http://localhost:3000";

type Action =
  | { op: "upload"; outcome: "ok" | "silent" | "fail" }
  | { op: "pause" | "resume" | "end" }
  | { op: "save"; who: "host" | "reader" }
  | { op: "share" | "revoke" }
  | { op: "delete"; who: "host" | "reader" }
  | { op: "join" | "leave" }
  | { op: "advance"; minutes: number }
  | { op: "restart" };

type Reply = {
  op: Action["op"];
  status: number;
  who?: "host" | "reader";
  captionAdded?: boolean;
  wasEnded?: boolean;
  wasDeleted?: boolean;
  lateJoinLeak?: boolean;
};

type Snapshot = {
  hostStatus: "live" | "paused" | "ended" | null;
  hostCaptions: number;
  readerHasAccess: boolean;
  readerToken: string | null;
  hostHasShare: boolean;
  currentShareWorks: boolean;
  revokedShareWorks: boolean;
  wsCode: number | null;
  wsStatus: string | null;
  wsCaptions: number[];
  expectedWsCaptions: number[];
  wsTitleLeakedAfterDelete: boolean;
  deleted: boolean;
  archivedIdsSequential: boolean;
  attachedOpen: number;
};

type LiveWs = {
  socket: WebSocket;
  closed: Promise<number>;
  isClosed: boolean;
};

async function openServer(
  databaseUrl: string,
  clock: { time: number },
  mode: { next: "ok" | "silent" | "fail" },
) {
  const store = await openStore(createClient({ url: databaseUrl }), clock.time);
  return startApi({
    port: 0,
    webOrigin: WEB_ORIGIN,
    now: () => clock.time,
    mode: {
      demo: false,
      store,
      verifyOwner: async (token) => (token === "host" || token === "reader" ? token : null),
      provider: async (_wav, _source, signal) => {
        const current = mode.next;
        // Yield once so concurrent status changes can race with an in-flight provider call.
        await Promise.resolve();
        if (signal.aborted) throw new Error("aborted");
        if (current === "fail") throw new Error("provider failure");
        if (current === "silent") return null;
        return { en: "Peace be unto you", es: "La paz sea con vosotros" };
      },
    },
  });
}

function connectWs(base: URL, code: string) {
  const url = new URL(`/sessions/${code}/ws`, base);
  url.protocol = "ws:";
  const socket = new WebSocket(url);
  const events: SessionEvent[] = [];
  let resolveSnapshot: (() => void) | undefined;
  const firstEvent = new Promise<void>((resolve) => {
    resolveSnapshot = resolve;
  });
  let isClosed = false;
  socket.addEventListener("message", ({ data }) => {
    events.push(event.parse(JSON.parse(String(data))));
    resolveSnapshot?.();
  });
  const closed = new Promise<number>((resolve) => {
    socket.addEventListener("close", ({ code }) => {
      isClosed = true;
      resolveSnapshot?.();
      resolve(code);
    });
  });
  return {
    socket,
    events,
    firstEvent,
    closed,
    get isClosed() {
      return isClosed;
    },
  };
}

async function open() {
  const dir = mkdtempSync(join(tmpdir(), "angel-tear-"));
  const databaseUrl = `file:${join(dir, "test.db")}`;
  const clock = { time: 1_000_000 };
  const providerMode = { next: "ok" as "ok" | "silent" | "fail" };
  let api = await openServer(databaseUrl, clock, providerMode);

  const created = await fetch(new URL("/sessions", api.server.url), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer host" },
    body: JSON.stringify({ title: "Stake Conference", source: "en", saveTranscript: true }),
  });
  if (created.status !== 201) throw new Error(`Failed to create session: ${created.status}`);
  const room = session.parse(await created.json());

  return {
    dir,
    databaseUrl,
    clock,
    providerMode,
    get api() {
      return api;
    },
    set api(next) {
      api = next;
    },
    code: room.code,
    activeShareTokens: new Set<string>(),
    revokedShareTokens: new Set<string>(),
    deleted: false,
    peers: [] as LiveWs[],
  };
}

const app = host<Awaited<ReturnType<typeof open>>, Action, Reply, Snapshot>({
  open,
  async act(env, action) {
    const base = env.api.server.url;
    const req = (path: string, method: string, who?: "host" | "reader", body?: BodyInit) =>
      fetch(new URL(path, base), {
        method,
        headers: {
          ...(who && { Authorization: `Bearer ${who}` }),
          ...(body instanceof Blob && { "Content-Type": "audio/wav" }),
        },
        body,
      });

    if (action.op === "advance") {
      env.clock.time += action.minutes * MINUTE;
      return { op: "advance", status: 200 };
    }

    if (action.op === "restart") {
      for (const peer of env.peers.splice(0)) peer.socket.close();
      await env.api.stop();
      env.api = await openServer(env.databaseUrl, env.clock, env.providerMode);
      return { op: "restart", status: 200 };
    }

    if (action.op === "join") {
      try {
        const ws = connectWs(base, env.code);
        await ws.firstEvent;
        if (!ws.isClosed) env.peers.push(ws);
        const leaked = env.deleted && ws.events.length > 0;
        return { op: "join", status: 200, lateJoinLeak: leaked };
      } catch {
        return { op: "join", status: 0 };
      }
    }

    if (action.op === "leave") {
      const peer = env.peers.pop();
      if (peer && !peer.isClosed) {
        peer.socket.close();
        await peer.closed;
      }
      return { op: "leave", status: 200 };
    }

    try {
      if (action.op === "upload") {
        env.providerMode.next = action.outcome;
        const clip = wav(Float32Array.of(0.25, -0.25));
        const res = await req(`/sessions/${env.code}/audio`, "POST", "host", clip);
        return {
          op: "upload",
          status: res.status,
          captionAdded: res.status === 204 && action.outcome === "ok",
        };
      }

      if (action.op === "pause" || action.op === "resume" || action.op === "end") {
        const res = await req(`/sessions/${env.code}/${action.op}`, "POST", "host");
        return { op: action.op, status: res.status };
      }

      if (action.op === "save") {
        const res = await req(`/talks/${env.code}/save`, "POST", action.who);
        return { op: "save", status: res.status, who: action.who };
      }

      if (action.op === "share") {
        const res = await req(`/talks/${env.code}/share`, "POST", "host");
        if (res.status === 200) {
          const { token } = (await res.json()) as { token: string };
          env.activeShareTokens.add(token);
        }
        return { op: "share", status: res.status };
      }

      if (action.op === "revoke") {
        const res = await req(`/talks/${env.code}/share`, "DELETE", "host");
        if (res.status === 204) {
          for (const t of env.activeShareTokens) env.revokedShareTokens.add(t);
          env.activeShareTokens.clear();
        }
        return { op: "revoke", status: res.status };
      }

      if (action.op === "delete") {
        const res = await req(`/talks/${env.code}`, "DELETE", action.who);
        if (action.who === "host" && res.status === 204) {
          env.deleted = true;
          for (const t of env.activeShareTokens) env.revokedShareTokens.add(t);
          env.activeShareTokens.clear();
        }
        return {
          op: "delete",
          status: res.status,
          who: action.who,
          wasDeleted: action.who === "host" && res.status === 204,
        };
      }
      return { op: action.op, status: 400 };
    } catch {
      // A concurrent restart can close the socket mid-request.
      return { op: action.op, status: 0 };
    }
  },

  async observe(env) {
    const base = env.api.server.url;
    const get = (path: string, who?: "host" | "reader") =>
      fetch(new URL(path, base), { headers: who ? { Authorization: `Bearer ${who}` } : {} });

    const [hostRes, readerRes] = await Promise.all([
      get(`/talks/${env.code}`, "host"),
      get(`/talks/${env.code}`, "reader"),
    ]);

    const hostData = hostRes.status === 200 ? transcript.parse(await hostRes.json()) : null;
    const readerData = readerRes.status === 200 ? transcript.parse(await readerRes.json()) : null;

    let currentShareWorks = false;
    if (hostData?.shareToken) {
      const sharedRes = await get(`/shared/${hostData.shareToken}`);
      if (sharedRes.status === 200) {
        sharedTranscript.parse(await sharedRes.json());
        currentShareWorks = true;
      }
    }

    let revokedShareWorks = false;
    for (const token of env.revokedShareTokens) {
      if (token === hostData?.shareToken) continue;
      const sharedRes = await get(`/shared/${token}`);
      if (sharedRes.status === 200) revokedShareWorks = true;
    }

    // Probe a fresh anonymous WebSocket join and immediately close it.
    const probe = connectWs(base, env.code);
    await probe.firstEvent;
    const snap = probe.events[0]?.type === "snapshot" ? probe.events[0] : null;
    let wsCode: number | null = null;
    if (probe.isClosed) {
      wsCode = await probe.closed;
    } else {
      probe.socket.close();
      await probe.closed;
    }

    const captions = hostData?.captions ?? [];
    const archivedIdsSequential = captions.every((c, i) => c.id === i + 1);
    const wsCaptions = snap ? snap.captions.map((c) => c.id) : [];
    const expectedWsCaptions =
      !snap || snap.session.status === "ended" ? [] : captions.slice(-CAPTION_LIMIT).map((c) => c.id);

    // Clean up closed peers from tracking
    env.peers = env.peers.filter((p) => !p.isClosed);

    return {
      hostStatus: hostData?.talk.status ?? null,
      hostCaptions: captions.length,
      readerHasAccess: Boolean(readerData),
      readerToken: readerData?.shareToken ?? null,
      hostHasShare: Boolean(hostData?.shareToken),
      currentShareWorks,
      revokedShareWorks,
      wsCode,
      wsStatus: snap?.session.status ?? null,
      wsCaptions,
      expectedWsCaptions,
      wsTitleLeakedAfterDelete: env.deleted && Boolean(snap),
      deleted: env.deleted,
      archivedIdsSequential,
      attachedOpen: env.peers.length,
    };
  },

  async close(env) {
    for (const peer of env.peers.splice(0)) peer.socket.close();
    await env.api.stop();
    rmSync(env.dir, { recursive: true, force: true });
  },
});

export default test<Action, undefined, { app: typeof app }>({
  id: "session-library",
  maxSteps: 14,
  concurrency: 2,
  hosts: { app },
  choices: () => [
    choice<Action>({ op: "upload", outcome: "ok" }, 4),
    choice<Action>({ op: "upload", outcome: "silent" }, 1),
    choice<Action>({ op: "upload", outcome: "fail" }, 1),
    choice<Action>({ op: "pause" }, 2),
    choice<Action>({ op: "resume" }, 2),
    choice<Action>({ op: "end" }, 2),
    choice<Action>({ op: "save", who: "reader" }, 2),
    choice<Action>({ op: "save", who: "host" }, 1),
    choice<Action>({ op: "share" }, 3),
    choice<Action>({ op: "revoke" }, 2),
    choice<Action>({ op: "delete", who: "reader" }, 1),
    choice<Action>({ op: "delete", who: "host" }, 2),
    choice<Action>({ op: "join" }, 2),
    choice<Action>({ op: "leave" }, 1),
    choice<Action>({ op: "advance", minutes: 21 }, 2),
    choice<Action>({ op: "advance", minutes: 61 }, 1),
    choice<Action>({ op: "restart" }, 2),
  ],
  act(w, action) {
    w.hosts.app.send(action);
  },
  reply(_w, _sent, reply) {
    const r = reply as Reply;
    assert(r.status !== 500, "no-500-errors", `${r.op} returned 500`);
    assert(!r.lateJoinLeak, "no-leak-after-delete", "WS sent data after talk deletion");
  },
  check(w) {
    const s = w.snapshots.app;
    expect(s.currentShareWorks, "share-matches-owner").toEqual(s.hostHasShare);
    expect(s.revokedShareWorks, "revoked-or-deleted-token-dead").toEqual(false);
    expect(s.readerToken, "reader-never-sees-share-token").toEqual(null);
    expect(s.archivedIdsSequential, "archive-ids-sequential").toEqual(true);
    expect(s.wsCaptions, "ws-window-matches-archive").toEqual(s.expectedWsCaptions);
    expect(s.wsTitleLeakedAfterDelete, "deleted-talk-not-served-on-ws").toEqual(false);
    if (s.deleted) {
      expect(s.hostStatus, "deleted-talk-gone-for-host").toEqual(null);
      expect(s.readerHasAccess, "deleted-talk-gone-for-reader").toEqual(false);
      expect(s.wsCode, "deleted-talk-ws-4404").toEqual(4404);
      expect(s.attachedOpen, "deleted-talk-no-open-peers").toEqual(0);
    }
  },
});
