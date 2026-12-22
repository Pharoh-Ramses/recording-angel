import { event, listenerStream, type Caption, type SessionEvent } from "@angel/protocol";

export type Room = Extract<SessionEvent, { type: "snapshot" }>;
export type Connection = "connecting" | "online" | "retrying" | "missing";
export type Feed = { room?: Room; connection: Connection };

function committedOnly(line: Caption): Caption {
  if (line.translationDraft === undefined) return line;
  const { translationDraft, ...committed } = line;
  return committed;
}

function clearActivity(room: Room): Room {
  return {
    ...room,
    draft: undefined,
    transcribing: false,
    warning: undefined,
    captions: room.captions.map(committedOnly),
  };
}

export function updateRoom(room: Room | undefined, message: SessionEvent): Room | undefined {
  if (room?.session.status === "ended") return room;
  if (message.type === "snapshot") {
    return message.session.status === "live" ? message : clearActivity(message);
  }
  if (!room) return;
  switch (message.type) {
    case "listeners":
      return { ...room, listeners: message.listeners };
    case "status": {
      const { status, warning, transcribing, draft } = message;
      const next = { ...room, session: { ...room.session, status }, warning, transcribing, draft };
      return status === "live" ? next : clearActivity(next);
    }
    case "caption": {
      const { captions, session } = room;
      const line = message.caption;
      const index = captions.findIndex((item) => item.id === line.id);
      if (index >= 0) {
        // Replacing the whole row also withdraws previews. An older translation
        // finishing must not clear the next phrase that the speaker is saying.
        const next = captions.slice();
        next[index] = session.status === "live" ? line : committedOnly(line);
        return { ...room, captions: next };
      }
      if (line.id < (captions.at(-1)?.id ?? 0)) return room;
      return {
        ...room,
        captions: [...captions.slice(-99), line],
        draft: line[session.target] || line.translationDraft ? room.draft : message.draft,
      };
    }
  }
}

// One socket per foreground reader. Retired sockets may still deliver queued
// messages and close callbacks after a manual retry or an app state transition.
export function watchRoom(
  code: string,
  open: (code: string) => WebSocket,
  publish: (feed: Feed) => void,
  host = false,
) {
  const order = host
    ? undefined
    : listenerStream((updates) => {
        for (const update of updates) room = updateRoom(room, update);
        publish({ connection: "online", room });
      });
  let room: Room | undefined;
  let socket: WebSocket | undefined;
  let timer: ReturnType<typeof setTimeout>;
  let attempt = 0;
  let done = false;

  function disconnect() {
    order?.cancel();
    clearTimeout(timer);
    const old = socket;
    socket = undefined;
    old?.close();
  }

  function lost(missing = false) {
    disconnect();
    if (room) room = clearActivity(room);
    done = missing;
    publish({ connection: missing ? "missing" : "retrying", room });
    if (!done) timer = setTimeout(connect, Math.min(1000 * 2 ** attempt++, 10000));
  }

  function connect() {
    if (done) return;
    disconnect();
    let current: WebSocket;
    try {
      current = socket = open(code);
    } catch {
      lost();
      return;
    }
    let ready = false;
    timer = setTimeout(lost, 10000);
    // Android registers the native socket only after the handshake. close()
    // during CONNECTING can be a no-op when a screen unmounts or retries.
    current.onopen = () => {
      if (socket !== current) current.close();
    };
    current.onmessage = ({ data }) => {
      if (socket !== current) return;
      let message: SessionEvent;
      try {
        message = event.parse(JSON.parse(data));
      } catch {
        lost();
        return;
      }
      if (message.type === "snapshot") {
        if (message.session.code !== code) return lost();
        clearTimeout(timer);
        ready = true;
        attempt = 0;
      }
      if (!ready) return;
      for (const update of order ? order(message) : [message]) room = updateRoom(room, update);
      if (room?.session.status === "ended") {
        done = true;
        disconnect();
      }
      publish({ connection: "online", room });
    };
    current.onclose = ({ code }) => {
      if (socket === current) lost(code === 4404);
    };
    current.onerror = () => {
      if (socket === current) lost();
    };
  }
  connect();
  return {
    suspend() {
      if (done) return;
      disconnect();
      if (room) room = clearActivity(room);
      publish({ connection: "retrying", room });
    },
    reconnect: connect,
    stop() {
      done = true;
      disconnect();
    },
  };
}
