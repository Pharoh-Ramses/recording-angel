import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import { createClient } from "@libsql/client";
import { wav } from "../../web/lib/audio";
import { HttpError } from "../src/http";
import { createRooms } from "../src/rooms";
import { openStore } from "../src/store";

const MINUTE = 60_000;
const LIFETIME_MS = 3 * 60 * MINUTE;
const MAX_ACTIVE_PER_OWNER = 3;

type Owner = "alice" | "bob";
type Action =
  | { op: "create"; owner: Owner }
  | { op: "upload"; owner: Owner; slot: 0 | 1; fail: boolean }
  | { op: "end"; owner: Owner; slot: 0 | 1 }
  | { op: "pause"; owner: Owner; slot: 0 | 1 }
  | { op: "resume"; owner: Owner; slot: 0 | 1 }
  | { op: "advance"; minutes: number };

type Reply = {
  op: Action["op"];
  status: number;
  pastLifetime?: boolean;
};

type Snapshot = {
  aliceActive: number;
  bobActive: number;
  anyOverLifetime: boolean;
  canUploadAfterDrain: boolean;
};

async function open() {
  const clock = { time: 0 };
  const now = () => clock.time;
  const store = await openStore(createClient({ url: "file::memory:" }), now());
  const rooms = await createRooms(
    {
      demo: false,
      store,
      verifyOwner: async () => null,
      provider: async (bytes, _source, signal) => {
        const marker = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getInt16(44, true);
        await new Promise((resolve) => setTimeout(resolve, 1));
        if (signal.aborted) throw new Error("aborted");
        if (marker < 0) throw new Error("upstream 500");
        return { en: "Hello", es: "Hola" };
      },
    },
    now,
  );
  return {
    clock,
    now,
    store,
    rooms,
    ownedCodes: { alice: [] as string[], bob: [] as string[] },
  };
}

const limitsHost = host<Awaited<ReturnType<typeof open>>, Action, Reply, Snapshot>({
  open,
  async act(env, action) {
    const { rooms, now, ownedCodes } = env;
    try {
      if (action.op === "advance") {
        env.clock.time += action.minutes * MINUTE;
        return { op: "advance", status: 200 };
      }

      if (action.op === "create") {
        const created = await rooms.create({ title: "Meeting", source: "en", target: "es" }, action.owner);
        ownedCodes[action.owner].push(created.code);
        return { op: "create", status: 201 };
      }

      const list = ownedCodes[action.owner];
      const code = list[action.slot];
      if (!code) return { op: action.op, status: 404 };
      const room = rooms.owned(code, action.owner);
      const pastLifetime = now() >= room.session.startedAt + LIFETIME_MS;

      if (action.op === "upload") {
        const clip = wav(Float32Array.of(action.fail ? -0.5 : 0.5));
        await rooms.upload(
          room,
          new Request("http://localhost/audio", {
            method: "POST",
            headers: { "Content-Type": "audio/wav" },
            body: clip,
          }),
        );
        return { op: "upload", status: 204, pastLifetime };
      }

      const target = action.op === "pause" ? "paused" : action.op === "resume" ? "live" : "ended";
      await rooms.control(room, target);
      return { op: action.op, status: 200, pastLifetime };
    } catch (err) {
      if (err instanceof HttpError) return { op: action.op, status: err.status };
      throw err;
    }
  },

  async observe(env) {
    const { rooms, now, ownedCodes } = env;
    const countActive = (owner: Owner) => {
      let count = 0;
      for (const code of ownedCodes[owner]) {
        try {
          const room = rooms.owned(code, owner);
          if (room.session.status !== "ended" && now() < room.expiresAt) count++;
        } catch {
          // Forgotten
        }
      }
      return count;
    };

    let anyOverLifetime = false;
    let canUploadAfterDrain = true;
    for (const owner of ["alice", "bob"] as const) {
      for (const code of ownedCodes[owner]) {
        try {
          const room = rooms.owned(code, owner);
          await room.mutations;
          await room.uploads;
          if (room.expiresAt > room.session.startedAt + LIFETIME_MS) anyOverLifetime = true;
          if (room.pendingAudio !== 0) canUploadAfterDrain = false;
        } catch {
          // Forgotten
        }
      }
    }

    return {
      aliceActive: countActive("alice"),
      bobActive: countActive("bob"),
      anyOverLifetime,
      canUploadAfterDrain,
    };
  },

  close(env) {
    env.rooms.stop();
    env.store.close();
  },
});

export default test<Action, undefined, { limitsHost: typeof limitsHost }>({
  id: "room-limits-and-lifetime",
  maxSteps: 14,
  concurrency: 3,
  hosts: { limitsHost },
  choices: () => [
    choice<Action>({ op: "create", owner: "alice" }, 4),
    choice<Action>({ op: "create", owner: "bob" }, 2),
    choice<Action>({ op: "upload", owner: "alice", slot: 0, fail: false }, 3),
    choice<Action>({ op: "upload", owner: "alice", slot: 0, fail: true }, 2),
    choice<Action>({ op: "upload", owner: "alice", slot: 1, fail: false }, 2),
    choice<Action>({ op: "pause", owner: "alice", slot: 0 }, 1),
    choice<Action>({ op: "resume", owner: "alice", slot: 0 }, 2),
    choice<Action>({ op: "end", owner: "alice", slot: 0 }, 2),
    choice<Action>({ op: "end", owner: "alice", slot: 1 }, 1),
    choice<Action>({ op: "advance", minutes: 15 }, 2),
    choice<Action>({ op: "advance", minutes: 60 }, 2),
  ],
  act(w, a) {
    w.hosts.limitsHost.send(a);
  },
  reply(_w, _sent, reply) {
    const r = reply as Reply;
    if (r.pastLifetime && (r.op === "upload" || r.op === "resume")) {
      assert(
        r.status !== 204 && r.status !== 200,
        "no-activity-past-lifetime",
        `${r.op} succeeded past 3h lifetime`,
      );
    }
  },
  check(w) {
    const s = w.snapshots.limitsHost;
    expect(s.aliceActive <= MAX_ACTIVE_PER_OWNER, "alice-active-limit").toEqual(true);
    expect(s.bobActive <= MAX_ACTIVE_PER_OWNER, "bob-active-limit").toEqual(true);
    expect(s.anyOverLifetime, "expires-within-lifetime").toEqual(false);
    expect(s.canUploadAfterDrain, "pending-audio-never-leaks").toEqual(true);
  },
});
