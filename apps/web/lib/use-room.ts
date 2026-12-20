import { useEffect, useState } from "react";
import { event, listenerStream, sessionCode, type Caption, type SessionEvent } from "@angel/protocol";
import { socketUrl } from "./api";
import { queueWords } from "./caption-stream";

export type Room = Extract<SessionEvent, { type: "snapshot" }> & {
  reveals?: ReturnType<typeof queueWords>;
};

function clearPreviews(captions: Caption[]) {
  return captions.map((line) => (line.translationDraft ? { ...line, translationDraft: undefined } : line));
}

function addCaption(
  room: Room,
  message: Extract<SessionEvent, { type: "caption" }>,
  received?: number,
): Room {
  const { caption } = message;
  const { captions, session } = room;
  const index = captions.findIndex((line) => line.id === caption.id);
  if (index < 0 && captions.length && caption.id < captions[captions.length - 1].id) return room;
  const prior = captions[index];
  const { target } = session;
  // A final filling an old gap after a pause belongs to history. It should
  // never type itself back in above a more recent translation.
  const historical =
    index >= 0 && captions.some((line, i) => i > index && (line[target] || line.translationDraft));
  const translation = caption[target] || caption.translationDraft;
  const previous = prior?.[target] || prior?.translationDraft;
  let reveals = room.reveals;
  if (received !== undefined && session.status === "live" && !historical) {
    reveals = queueWords(
      room.reveals,
      caption.id,
      translation,
      previous,
      target,
      received,
      !!(caption.translationDraft || prior?.translationDraft),
    );
  }
  if (index >= 0) {
    const updated = captions.slice();
    updated[index] = caption;
    return { ...room, captions: updated, reveals };
  }
  const commit = caption[target] === "" && !caption.translationDraft;
  if (commit) reveals = reveals?.filter((line) => line.id !== "draft");
  return {
    ...room,
    reveals,
    captions: [...captions.slice(-99), caption],
    draft: commit ? message.draft : room.draft,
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
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    function resetMotion() {
      setRoom((current) => current && { ...current, reveals: undefined });
    }
    motion.addEventListener("change", resetMotion);
    let socket: WebSocket;
    let timer: number;
    let attempt = 0;
    let stopped = false;

    function connect() {
      const url = socketUrl(code, "ws");
      if (host) url.searchParams.set("host", "1");
      const order = host ? undefined : listenerStream();
      socket = new WebSocket(url);
      function receive(message: SessionEvent) {
        if (message.type === "snapshot") {
          attempt = 0;
          setConnection("online");
          setRoom(message);
          if (message.session.status === "ended") stopped = true;
        } else {
          // The recorder monitors the actual stream. Only pace words for listeners.
          const received = host || motion.matches ? undefined : performance.now();
          if (message.type === "status" && message.status === "ended") stopped = true;
          setRoom((current) => {
            if (!current) return;
            switch (message.type) {
              case "status":
                return {
                  ...current,
                  captions: message.status === "live" ? current.captions : clearPreviews(current.captions),
                  reveals:
                    message.status === "live" && received !== undefined
                      ? queueWords(
                          current.reveals,
                          "draft",
                          message.draft,
                          current.draft,
                          current.session.source,
                          received,
                          true,
                        )
                      : undefined,
                  transcribing: message.transcribing,
                  draft: message.draft,
                  warning: message.warning,
                  session: { ...current.session, status: message.status },
                };
              case "listeners":
                return { ...current, listeners: message.listeners };
              case "caption":
                return addCaption(current, message, received);
            }
          });
        }
      }

      socket.onmessage = ({ data }) => {
        if (stopped) return;
        const message = event.parse(JSON.parse(data));
        for (const update of order ? order(message) : [message]) receive(update);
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
              captions: clearPreviews(current.captions),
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
      motion.removeEventListener("change", resetMotion);
      clearTimeout(timer);
      socket.close();
    };
  }, [code, host]);
  return { room, connection };
}
