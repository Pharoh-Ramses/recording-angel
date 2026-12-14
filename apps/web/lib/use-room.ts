import { useEffect, useState } from "react";
import { event, sessionCode, type SessionEvent } from "@angel/protocol";
import { apiOrigin } from "./api";

type Room = Extract<SessionEvent, { type: "snapshot" }>;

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
      const url = new URL(`/sessions/${code}/ws`, apiOrigin());
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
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
          if (message.type === "status" && message.status === "ended") stopped = true;
          setRoom((current) => {
            if (!current) return;
            switch (message.type) {
              case "status":
                return {
                  ...current,
                  transcribing: message.transcribing,
                  session: { ...current.session, status: message.status },
                };
              case "listeners":
                return { ...current, listeners: message.listeners };
              case "caption":
                return { ...current, captions: [...current.captions.slice(-99), message.caption] };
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
