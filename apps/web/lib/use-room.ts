import { useEffect, useState } from "react";
import { event, sessionCode, type Caption, type SessionEvent } from "@angel/protocol";
import { socketUrl } from "./api";
import { queueTranslation } from "./translation-stream";

export type Room = Extract<SessionEvent, { type: "snapshot" }> & {
  reveals?: ReturnType<typeof queueTranslation>;
};

function addCaption(room: Room, caption: Caption, received: number): Room {
  const { captions, session } = room;
  const index = captions.findIndex((line) => line.id === caption.id);
  if (index < 0 && captions.length && caption.id < captions[captions.length - 1].id) return room;
  const translation = caption[session.target];
  const reveals =
    translation && !captions[index]?.[session.target] && session.status === "live"
      ? queueTranslation(room.reveals, caption.id, translation, session.target, received)
      : room.reveals;
  if (index >= 0) {
    const updated = captions.slice();
    updated[index] = caption;
    return { ...room, captions: updated, reveals };
  }
  return {
    ...room,
    reveals,
    captions: [...captions.slice(-99), caption],
    draft: caption[session.target] ? room.draft : undefined,
  };
}

export function useRoom(code: string, host = false) {
  const [room, setRoom] = useState<Room>();
  const [connection, setConnection] = useState<"connecting" | "online" | "retrying" | "missing">(
    "connecting",
  );

  useEffect(() => {
    setRoom(undefined);
    setConnection("connecting");
    if (!sessionCode.safeParse(code).success) {
      setConnection("missing");
      return;
    }
    let socket: WebSocket;
    let timer: number;
    let attempt = 0;
    let stopped = false;

    function connect() {
      const url = socketUrl(code, "ws");
      if (host) url.searchParams.set("host", "1");
      socket = new WebSocket(url);
      socket.onmessage = ({ data }) => {
        if (stopped) return;
        const message = event.parse(JSON.parse(data));
        if (message.type === "snapshot") {
          attempt = 0;
          setConnection("online");
          setRoom(message);
          if (message.session.status === "ended") stopped = true;
        } else {
          const received = performance.now();
          if (message.type === "status" && message.status === "ended") stopped = true;
          setRoom((current) => {
            if (!current) return;
            switch (message.type) {
              case "status":
                return {
                  ...current,
                  reveals: message.status === "live" ? current.reveals : undefined,
                  transcribing: message.transcribing,
                  draft: message.draft,
                  warning: message.warning,
                  session: { ...current.session, status: message.status },
                };
              case "listeners":
                return { ...current, listeners: message.listeners };
              case "caption":
                return addCaption(current, message.caption, received);
            }
          });
        }
        if (stopped) socket.close();
      };
      socket.onclose = ({ code }) => {
        if (stopped) return;
        if (code === 4404) {
          setConnection("missing");
          return;
        }
        setConnection("retrying");
        setRoom(
          (current) =>
            current && {
              ...current,
              draft: undefined,
              transcribing: false,
              warning: undefined,
              reveals: undefined,
            },
        );
        timer = window.setTimeout(connect, Math.min(1000 * 2 ** attempt++, 10000));
      };
    }
    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      socket.close();
    };
  }, [code, host]);
  return { room, connection };
}
