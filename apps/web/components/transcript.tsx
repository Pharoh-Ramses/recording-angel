import type { Language, Session } from "@angel/protocol";
import { ArrowDown, AudioLines } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { readerText } from "@/lib/reader-text";
import type { Room, useRoom } from "@/lib/use-room";

export function Status({
  status,
  connection,
  locale,
  demo,
  transcribing,
}: {
  status: Session["status"];
  connection: ReturnType<typeof useRoom>["connection"];
  locale: Language;
  demo: boolean;
  transcribing?: boolean;
}) {
  const text = readerText[locale];
  const waiting = connection !== "online";
  return (
    <div className="status" role="status" data-status={waiting ? "waiting" : status}>
      {demo && "Demo · "}
      {waiting ? text.connecting : text[status]}
      {!waiting && status === "live" && transcribing && (
        <span className="processing">{text.transcribing}</span>
      )}
    </div>
  );
}

export function Captions({
  room,
  language,
  paused,
  both,
  size,
  locale = language,
}: {
  room?: Room;
  language: Language;
  paused: boolean;
  both: boolean;
  size: number;
  locale?: Language;
}) {
  const text = readerText[locale];
  const ref = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  const { captions, session, warning } = room ?? {};
  const primary = both && session ? session.source : language;
  const target = session?.target;
  const live = !paused && session?.status === "live";
  const draft = live && primary === session.source ? room?.draft : undefined;
  const translating =
    live &&
    (both || language === target) &&
    !warning &&
    Boolean(room?.draft || captions?.at(-1)?.[session.target] === "");
  const waiting = !draft && !captions?.some((item) => item[primary]);

  function waitingText() {
    if (session?.status === "ended") return text.unavailable;
    if (paused) return text.paused;
    if (translating) return text.translating;
    return room?.transcribing ? text.preparing : text.waiting;
  }

  useLayoutEffect(() => {
    if (ref.current && following) ref.current.scrollTop = ref.current.scrollHeight;
  }, [following, captions, draft, warning, language, both, size, translating]);

  return (
    <>
      {warning && (
        <p role="alert" className="caption-warning">
          {text[warning]}
        </p>
      )}
      <div className="feed">
        <div
          className="captions"
          style={{ fontSize: size }}
          ref={ref}
          role="log"
          aria-live="polite"
          aria-relevant="additions"
          tabIndex={0}
          onScroll={(e) => {
            const node = e.currentTarget;
            setFollowing(node.scrollHeight - node.scrollTop - node.clientHeight < 48);
          }}
        >
          {waiting && !warning && (
            <div className="waiting">
              <AudioLines size={32} aria-hidden="true" />
              {waitingText()}
            </div>
          )}
          {captions?.map((item) =>
            item[primary] ? (
              <div key={item.id} className="phrase">
                <p lang={primary} dir="auto">
                  {item[primary]}
                </p>
                {both && target && item[target] && (
                  <p lang={target} dir="auto">
                    {item[target]}
                  </p>
                )}
              </div>
            ) : null,
          )}
          {draft && (
            <div className="phrase draft" aria-live="off">
              <p lang={primary} dir="auto">
                {draft}
              </p>
            </div>
          )}
          {!waiting && translating && (
            <p className="translation-progress" aria-live="off">
              {text.translating}
            </p>
          )}
        </div>
        {!following && (
          <button className="primary jump compact" onClick={() => setFollowing(true)}>
            <ArrowDown />
            {text.latest}
          </button>
        )}
      </div>
    </>
  );
}
