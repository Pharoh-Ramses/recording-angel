import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import { createClient } from "@libsql/client";
import { openStore, type Store } from "../src/store";

const MINUTE = 60_000;
const CODE = "EXPR2345";
const TOKEN = "c".repeat(43);

type Action =
  { op: "advance"; minutes: number } | { op: "save" | "share" | "revoke" | "delete" | "remove" | "end" };

type Reply = {
  op: Action["op"];
  ok: boolean;
  wasEndedBefore: boolean;
  wasDeletedBefore: boolean;
};

type Snapshot = {
  ownerStatus: "live" | "paused" | "ended" | null;
  ownerHasShare: boolean;
  publicShareWorks: boolean;
  orphanReader: boolean;
};

async function open() {
  const clock = { time: 0 };
  const store = await openStore(createClient({ url: "file::memory:" }), 0);
  await store.create({
    session: {
      code: CODE,
      title: "Ward Conference",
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
  return { clock, store, deleted: false };
}

const expiryHost = host<Awaited<ReturnType<typeof open>>, Action, Reply, Snapshot>({
  open,
  async act(env, action) {
    const { store, clock } = env;
    const before = await store.talk(CODE, "host", clock.time);
    const wasEndedBefore = before?.talk.status === "ended";
    const wasDeletedBefore = env.deleted;

    if (action.op === "advance") {
      clock.time += action.minutes * MINUTE;
      return { op: "advance", ok: true, wasEndedBefore, wasDeletedBefore };
    }
    if (action.op === "end") {
      if (before) await store.status(CODE, "ended", Math.min(clock.time, 20 * MINUTE));
      return { op: "end", ok: Boolean(before), wasEndedBefore, wasDeletedBefore };
    }
    if (action.op === "save") {
      const ok = await store.saveTalk(CODE, "reader", clock.time);
      return { op: "save", ok, wasEndedBefore, wasDeletedBefore };
    }
    if (action.op === "share" || action.op === "revoke") {
      const row = await store.setShare(CODE, "host", action.op === "share" ? TOKEN : null, clock.time);
      return { op: action.op, ok: Boolean(row), wasEndedBefore, wasDeletedBefore };
    }
    if (action.op === "remove") {
      const result = await store.deleteTalk(CODE, "reader", clock.time);
      return { op: "remove", ok: result === "removed", wasEndedBefore, wasDeletedBefore };
    }
    const result = await store.deleteTalk(CODE, "host", clock.time);
    if (result === "deleted") env.deleted = true;
    return { op: "delete", ok: result === "deleted", wasEndedBefore, wasDeletedBefore };
  },
  async observe({ store, clock }) {
    const owner = await store.talk(CODE, "host", clock.time);
    const reader = await store.talk(CODE, "reader", clock.time);
    const shared = await store.sharedTalk(TOKEN);
    return {
      ownerStatus: owner?.talk.status ?? null,
      ownerHasShare: Boolean(owner?.shareToken),
      publicShareWorks: Boolean(shared),
      orphanReader: !owner && Boolean(reader),
    };
  },
  close({ store }) {
    store.close();
  },
});

export default test<Action, undefined, { expiryHost: typeof expiryHost }>({
  id: "store-expiry-consistency",
  maxSteps: 10,
  hosts: { expiryHost },
  choices: () => [
    choice<Action>({ op: "advance", minutes: 21 }, 2),
    choice<Action>({ op: "save" }, 2),
    choice<Action>({ op: "share" }, 3),
    choice<Action>({ op: "revoke" }, 1),
    choice<Action>({ op: "remove" }, 1),
    choice<Action>({ op: "delete" }, 2),
    choice<Action>({ op: "end" }, 1),
  ],
  act(w, a) {
    w.hosts.expiryHost.send(a);
  },
  reply(_w, _sent, reply) {
    const r = reply as Reply;
    if (r.wasEndedBefore && !r.wasDeletedBefore && (r.op === "share" || r.op === "delete")) {
      assert(
        r.ok,
        "ended-talk-allows-owner-share-and-delete",
        `${r.op} failed on talk that store.talk() reported as ended`,
      );
    }
    if (r.wasEndedBefore && r.op === "save") {
      assert(!r.ok, "ended-talk-rejects-save", "save succeeded on an ended talk");
    }
  },
  check(w) {
    const s = w.snapshots.expiryHost;
    expect(s.publicShareWorks, "share-matches-owner").toEqual(s.ownerHasShare);
    expect(s.orphanReader, "no-orphan-reader").toEqual(false);
  },
});
