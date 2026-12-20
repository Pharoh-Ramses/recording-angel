import { expect, test } from "bun:test";
import { CAPTION_LIMIT, event, sharedTranscript, type SessionEvent } from "@angel/protocol";
import { parseInvite } from "../src/invite";
import { previewSteps } from "../src/preview";
import { updateRoom, watchRoom, type Feed, type Room } from "../src/room";

const origin = "https://recordingangel.org";
const code = "AB12CD34";
const meeting = { title: "Hello", source: "en", target: "es", startedAt: 1 } as const;
const first = { id: 1, en: "Thank you", es: "" };
const snapshot: Room = {
  type: "snapshot",
  session: { ...meeting, code, status: "live", demo: false, stream: true },
  listeners: 1,
  captions: [{ ...first, translationDraft: "Gra" }],
  draft: "Next",
};

test("codes, web, Expo Go and installed app links never select a server", () => {
  for (const input of [
    " ab12 cd34 ",
    "AB12-cd34",
    origin + "/s/ab12cd34?save=1",
    "exp://10.0.2.2:8086/--/s/" + code,
    "recordingangel://s/" + code,
  ]) {
    expect(parseInvite(input, origin)).toEqual({ code });
  }
  const token = "Xy_8-" + "z".repeat(38);
  expect(parseInvite(origin + "/share#" + token, origin)).toEqual({ token });
  for (const invalid of [
    code + "A",
    "AB12",
    origin + ".example/s/" + code,
    origin + "/share#short",
    origin + "/s/" + code + "/end",
    "file:///s/" + code,
  ]) {
    expect(parseInvite(invalid, origin)).toBeUndefined();
  }
});

test("snapshot previews update, withdraw and finalize in place without disturbing later speech", () => {
  let room = updateRoom(undefined, event.parse(snapshot))!;
  expect(room.captions[0].translationDraft).toBe("Gra");
  const second = { id: 2, en: "Next", es: "" };
  room = updateRoom(room, { type: "caption", caption: second, draft: "phrase" })!;
  for (const caption of [
    { ...first, translationDraft: "Gracias" },
    first,
    { ...first, es: "Muchas gracias" },
  ]) {
    room = updateRoom(room, event.parse({ type: "caption", caption }))!;
    expect(room.captions).toEqual([caption, second]);
    expect(room.draft).toBe("phrase");
  }
  expect(sharedTranscript.parse({ talk: meeting, captions: snapshot.captions }).captions).toEqual([first]);
  room = updateRoom(room, { type: "caption", caption: { id: 3, en: "phrase", es: "" } })!;
  expect(room.draft).toBeUndefined();
});

test("history is bounded and delayed translations cannot reinsert evicted rows", () => {
  let room = snapshot;
  for (let id = 2; id <= 102; id++) room = updateRoom(room, { type: "caption", caption: { ...first, id } })!;
  expect(room.captions).toHaveLength(100);
  expect(updateRoom(room, { type: "caption", caption: { ...first, es: "late" } })).toBe(room);
});

function simulate(host = false) {
  const sockets: WebSocket[] = [];
  let feed: Feed = { connection: "connecting" };
  const watcher = watchRoom(
    code,
    () => {
      const socket = {
        close() {
          closed.push(socket);
        },
      } as WebSocket;
      sockets.push(socket);
      return socket;
    },
    (next) => {
      feed = next;
    },
    host,
  );
  const closed: WebSocket[] = [];
  return {
    watcher,
    sockets,
    closed,
    read: () => feed,
    send(message: SessionEvent, socket = sockets.at(-1)!) {
      socket.onmessage?.(new MessageEvent("message", { data: JSON.stringify(message) }));
    },
  };
}

test("the listener holds later translations through a retry while the recorder sees each result", () => {
  const second = { id: 2, en: "Next", es: "Luego" };
  const third = { id: 3, en: "We sing", es: "", translationDraft: "Cantamos" };
  for (const host of [false, true]) {
    const { send, read, watcher } = simulate(host);
    send({ ...snapshot, captions: [first, second] });
    send({ type: "caption", caption: { ...third, translationDraft: undefined }, draft: "together" });
    send({ type: "caption", caption: third });
    send({ type: "caption", caption: { ...first, translationDraft: "Gracias" } });
    send({ type: "caption", caption: first });
    expect(read().room!.captions.map((line) => line.es || line.translationDraft)).toEqual(
      host ? [undefined, "Luego", "Cantamos"] : [undefined, undefined, undefined],
    );
    expect(read().room!.captions.map((line) => line.en)).toEqual([first.en, second.en, third.en]);
    send({ type: "caption", caption: { ...first, translationFailed: true } });
    expect(read().room!.captions).toEqual([{ ...first, translationFailed: true }, second, third]);
    expect(read().room!.draft).toBe("together");
    watcher.stop();
  }
});

test("foreground resync retires stale sockets, drops drafts and honors a terminal status", () => {
  const { watcher, sockets, closed, read, send } = simulate();
  const old = sockets[0];
  send(snapshot);
  watcher.suspend();
  expect(read().room?.captions).toEqual([first]);
  expect(read().room?.draft).toBeUndefined();
  watcher.reconnect();
  old.onopen?.(new Event("open"));
  expect(closed).toEqual([old, old]);
  send({ type: "status", status: "ended" }, old);
  send({ type: "status", status: "ended" });
  expect(read().connection).toBe("retrying");
  send({ ...snapshot, listeners: 2 });
  expect(read().room?.listeners).toBe(2);
  send({ type: "status", status: "paused" });
  expect(read().room?.captions).toEqual([first]);
  send({ type: "status", status: "ended" });
  send(snapshot);
  watcher.reconnect();
  expect(read().room?.session.status).toBe("ended");
  expect(sockets.length).toBe(2);
  watcher.stop();
});

test("pausing keeps completed translations and discards buffered previews before resuming", () => {
  const { send, read, watcher } = simulate();
  const second = { id: 2, en: "Next", es: "Luego" };
  const third = { id: 3, en: "We sing", es: "" };
  send({ ...snapshot, captions: [first, second, { ...third, translationDraft: "Cantamos" }] });
  expect(read().room!.captions[1].es).toBe("");
  send({ type: "status", status: "paused" });
  expect(read().room!.captions).toEqual([first, second, third]);
  send({ type: "status", status: "live" });
  const fourth = { id: 4, en: "Today", es: "Hoy" };
  send({ type: "caption", caption: fourth });
  send({ type: "caption", caption: { ...first, es: "Gracias" } });
  expect(read().room!.captions).toEqual([{ ...first, es: "Gracias" }, second, third, fourth]);
  watcher.stop();
});

test("one stalled job can outlast many later results, but not the live caption window", () => {
  const { send, read, watcher } = simulate();
  send(snapshot);
  for (let id = 2; id <= CAPTION_LIMIT; id++) {
    send({ type: "caption", caption: { id, en: "Next", es: "Luego " + id } });
  }
  expect(read().room!.captions.every((line) => !line.es)).toBe(true);
  send({ type: "caption", caption: { id: CAPTION_LIMIT + 1, en: "Last", es: "Fin" } });
  const rows = read().room!.captions;
  expect(rows[0]).toEqual({ ...first, translationFailed: true });
  expect(rows[1].es).toBe("Luego 2");
  expect(rows.at(-1)?.es).toBe("Fin");
  watcher.stop();
});

test("a malformed frame retries and an ended snapshot never reopens", () => {
  const { watcher, sockets, read, send } = simulate();
  sockets[0].onmessage?.(new MessageEvent("message", { data: "{" }));
  expect(read().connection).toBe("retrying");
  watcher.reconnect();
  send({ ...snapshot, session: { ...snapshot.session, status: "ended" }, captions: [] });
  watcher.reconnect();
  expect(read().room?.session.status).toBe("ended");
  expect(sockets.length).toBe(2);
  watcher.stop();
});

test("pacing never replays a visible prefix or slices an unsegmented word", () => {
  expect(previewSteps("Muchas gracias por venir.", "Muchas", "es")).toEqual([
    "Muchas gracias",
    "Muchas gracias por",
    "Muchas gracias por venir.",
  ]);
  expect(previewSteps("A correction", "A different phrase", "en")).toEqual(["A correction"]);
  expect(previewSteps("مرحبا بالعالم", "مرحبا", "ar")).toEqual(["مرحبا بالعالم"]);
  const result = previewSteps("図書館に行きます。", "図書館", "ja");
  expect(result.every((value) => value.startsWith("図書館"))).toBe(true);
  expect(result.at(-1)).toBe("図書館に行きます。");
});
