import { assert, choice, host, test } from "@anomaly/tear/mbt";
import { createClient } from "@libsql/client";
import { HttpError } from "../src/http";
import { createRooms } from "../src/rooms";
import { openStore } from "../src/store";

const captureId = "01f51c52-3296-4bd0-adfc-d8898121c601";
type Action = { op: "connect"; attempt: number };

async function open(directory: string) {
  const store = await openStore(createClient({ url: "file::memory:" }), 0);
  const rooms = await createRooms(
    {
      demo: false,
      store,
      provider: undefined,
      verifyOwner: async () => null,
      streaming: {
        directory,
        key: "test",
        translate: async () => "",
        rebuild: async () => [],
      },
    },
    () => 0,
  );
  const { code } = await rooms.create({ source: "en", target: "es", title: "Meeting" }, "host");
  return { rooms, store, room: rooms.owned(code, "host") };
}

const recording = host<Awaited<ReturnType<typeof open>>, Action, string, number>({
  open: ({ dataDir }) => open(dataDir),
  async act({ rooms, room }, { attempt }) {
    try {
      // As in recordingSocket, a displaced writer closes when it gets an error.
      const writer = await rooms.stream(room, { captureId, attempt }, () => writer.close());
      return "ready";
    } catch (error) {
      if (error instanceof HttpError && error.status === 409) return error.message;
      throw error;
    }
  },
  observe: ({ room }) => room.recording?.attempt ?? 0,
  async close({ rooms, store }) {
    await rooms.stop();
    store.close();
  },
});

export default test<Action, undefined, { recording: typeof recording }>({
  id: "recording-reconnect",
  maxSteps: 6,
  concurrency: 2,
  hosts: { recording },
  choices({ snapshots }) {
    const next = snapshots.recording + 1;
    return [next, next + 1].map((attempt) => choice<Action>({ op: "connect", attempt }));
  },
  act(w, action) {
    w.hosts.recording.send(action);
  },
  reply({ snapshots }, { action }) {
    assert(
      snapshots.recording >= action.attempt,
      "newest-recording-attempt-wins",
      `Attempt ${action.attempt} arrived but attempt ${snapshots.recording} is still active`,
    );
  },
});
