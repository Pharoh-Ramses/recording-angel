import { expect, test } from "bun:test";
import { session } from "@angel/protocol";
import { startApi } from "../../api/src/server";
import { watchRoom, type Feed } from "../src/room";

test("a listener rejoins the real demo on a fresh port and stops when the room closes", async () => {
  const webOrigin = "http://localhost:8086";
  const api = await startApi({ port: 0, webOrigin, mode: { demo: true } });
  const base = "http://localhost:" + api.server.port;
  const headers = { Origin: webOrigin, Authorization: "Bearer demo", "Content-Type": "application/json" };
  const socket = (code: string) =>
    new WebSocket(base.replace("http:", "ws:") + "/sessions/" + code + "/ws", {
      headers: { origin: webOrigin },
    });
  let listener: ReturnType<typeof watchRoom> | undefined;
  let last: Feed = { connection: "connecting" };
  let peer: WebSocket;
  async function waitFor(predicate: (feed: Feed) => boolean) {
    const deadline = Date.now() + 3500;
    while (!predicate(last) && Date.now() < deadline) await Bun.sleep(10);
    expect(predicate(last)).toBe(true);
  }
  try {
    const create = await fetch(base + "/sessions", {
      method: "POST",
      headers,
      body: JSON.stringify({ title: "Mobile", source: "ar", target: "ja" }),
    });
    const { code } = session.parse(await create.json());
    const command = async (action: string) => {
      const response = await fetch(base + "/sessions/" + code + "/" + action, { method: "POST", headers });
      expect(response.ok).toBe(true);
    };
    listener = watchRoom(
      code,
      (value) => (peer = socket(value)),
      (next) => {
        last = next;
      },
    );
    await waitFor(({ room }) => !!room?.captions[0]?.ja && !!room.captions[0]?.ar);
    await command("pause");
    await waitFor(({ room }) => room?.session.status === "paused");
    peer!.close();
    await waitFor(({ connection }) => connection === "retrying");
    await command("resume");
    await waitFor(({ connection, room }) => connection === "online" && room?.session.status === "live");
    expect(last.room?.listeners).toBe(1);
    expect(last.room?.captions.map((line) => line.id)).toEqual([1, 2]);
    await command("end");
    await waitFor(({ room }) => room?.session.status === "ended");
    listener.stop();
    listener = watchRoom("00000000", socket, (next) => {
      last = next;
    });
    await waitFor(({ connection }) => connection === "missing");
  } finally {
    listener?.stop();
    await api.stop();
  }
}, 10000);
