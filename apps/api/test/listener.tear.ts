import { choice, expect, host, test } from "@anomaly/tear/mbt";
import type { SessionEvent } from "@angel/protocol";
import { updateRoom, watchRoom, type Room } from "../../mobile/src/room";

// The second translation has already finished while the first is still in flight.
const snapshot: Room = {
  type: "snapshot",
  session: {
    code: "LIST2345",
    title: "Meeting",
    source: "en",
    target: "es",
    status: "live",
    startedAt: 0,
    demo: false,
    stream: true,
  },
  listeners: 1,
  captions: [
    { id: 1, en: "One", es: "" },
    { id: 2, en: "Two", es: "Dos" },
  ],
};

type Action = { op: "pause" | "resume" | "finish-first" | "reconnect" };
const translations = (room: Room) => room.captions.map((line) => line.es);
type Reply = { before: ReturnType<typeof translations>; after: ReturnType<typeof translations> } | null;

function open() {
  let socket: WebSocket;
  let reader: Room;
  const watcher = watchRoom(
    snapshot.session.code,
    () => (socket = { close() {} } as WebSocket),
    ({ room }) => {
      if (room) reader = room;
    },
  );
  function send(message: SessionEvent) {
    socket.onmessage?.(new MessageEvent("message", { data: JSON.stringify(message) }));
  }
  send(snapshot);
  return { recorder: snapshot, read: () => reader, watcher, send };
}

const listener = host<ReturnType<typeof open>, Action, Reply, { recorder: Room; reader: Room }>({
  clock: "virtual",
  open,
  act(app, { op }) {
    if (op === "reconnect") {
      const before = translations(app.read());
      app.watcher.reconnect();
      app.send(app.recorder);
      return { before, after: translations(app.read()) };
    }
    const event: SessionEvent =
      op === "finish-first"
        ? { type: "caption", caption: { id: 1, en: "One", es: "Uno" } }
        : { type: "status", status: op === "pause" ? "paused" : "live" };
    app.recorder = updateRoom(app.recorder, event)!;
    app.send(event);
    return null;
  },
  observe: ({ recorder, read }) => ({ recorder, reader: read() }),
  close: ({ watcher }) => watcher.stop(),
});

export default test<Action, undefined, { listener: typeof listener }>({
  id: "listener-translations",
  maxSteps: 10,
  hosts: { listener },
  choices(w) {
    const { recorder } = w.snapshots.listener;
    const actions = [
      choice<Action>({ op: recorder.session.status === "live" ? "pause" : "resume" }),
      choice<Action>({ op: "reconnect" }),
    ];
    if (!recorder.captions[0]!.es) actions.push(choice<Action>({ op: "finish-first" }));
    return actions;
  },
  act(w, action) {
    w.hosts.listener.send(action);
  },
  reply(_w, _sent, reply) {
    const result = reply as Reply;
    if (result) expect(result.after, "reconnect-preserves-translations").toEqual(result.before);
  },
  check(w) {
    const { reader, recorder } = w.snapshots.listener;
    if (recorder.session.status === "paused" || recorder.captions.every((line) => line.es)) {
      expect(translations(reader), "completed-translations-drain").toEqual(translations(recorder));
    }
  },
});
