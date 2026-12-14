import type { Language, Session } from "@angel/protocol";
import { ArrowDown, AudioLines } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { readerText } from "@/lib/reader-text";
import { useTranslationStream } from "@/lib/translation-stream";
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
  const anchor = useRef<{ paragraph: Element; top: number } | null>(null);
  const [following, setFollowing] = useState(true);
  const { captions, session, warning } = room ?? {};
  const primary = both && session ? session.source : language;
  const target = session?.target;
  const live = !paused && session?.status === "live";
  const showTranslation = live && (both || language === target);
  const { current, visible } = useTranslationStream(showTranslation ? room?.reveals : undefined);
  const draft = live && primary === session.source ? room?.draft : undefined;
  const translating =
    showTranslation && !warning && Boolean(room?.draft || captions?.at(-1)?.[session.target] === "");
  const waiting = !draft && !captions?.some((item) => item[primary]);

  function waitingText() {
    if (session?.status === "ended") return text.unavailable;
    if (paused) return text.paused;
    if (translating) return text.translating;
    return room?.transcribing ? text.preparing : text.waiting;
  }

  function trackPosition(node: HTMLDivElement) {
    const latest = node.scrollHeight - node.scrollTop - node.clientHeight < 2;
    setFollowing(latest);
    anchor.current = null;
    if (latest) return;
    const top = node.getBoundingClientRect().top;
    for (const paragraph of node.querySelectorAll("p[lang]")) {
      const rect = paragraph.getBoundingClientRect();
      if (rect.bottom > top) {
        anchor.current = { paragraph, top: rect.top - top };
        break;
      }
    }
  }

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (following) {
      node.scrollTop = node.scrollHeight;
      return;
    }
    // A delayed translation can grow above the reader, or the oldest caption can roll off.
    const saved = anchor.current;
    if (saved?.paragraph.isConnected) {
      const top = saved.paragraph.getBoundingClientRect().top - node.getBoundingClientRect().top;
      node.scrollTop += top - saved.top;
    } else {
      trackPosition(node);
    }
  }, [following, captions, draft, warning, language, both, size, visible]);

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
          onScroll={(e) => trackPosition(e.currentTarget)}
        >
          {waiting && !warning && (
            <div className="waiting">
              <AudioLines size={32} aria-hidden="true" />
              {waitingText()}
            </div>
          )}
          {captions?.map((item) => {
            const full = target && item[target];
            const translation = full?.slice(0, visible.get(item.id)).trimEnd();
            const translated = translation && (
              <p
                lang={target}
                dir="auto"
                className={item.id === current ? "translation current" : "translation"}
                aria-busy={translation !== full}
              >
                {translation}
              </p>
            );
            if (primary === target ? !translation : !item[primary]) return null;
            return (
              <div key={item.id} className="phrase">
                {primary === target ? (
                  translated
                ) : (
                  <p lang={primary} dir="auto">
                    {item[primary]}
                  </p>
                )}
                {both && translated}
              </div>
            );
          })}
          {draft && (
            <div className="phrase draft" aria-live="off">
              <p lang={primary} dir="auto">
                {draft}
              </p>
            </div>
          )}
          {!waiting && showTranslation && (
            <p className="translation-progress" aria-live="off">
              {translating && text.translating}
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
