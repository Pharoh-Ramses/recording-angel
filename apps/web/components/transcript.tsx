import type { Language, Session } from "@angel/protocol";
import { ArrowDown, AudioLines } from "lucide-react";
import { memo, useLayoutEffect, useRef, useState } from "react";
import { readerText } from "@/lib/reader-text";
import { useCaptionStream } from "@/lib/caption-stream";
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

// While following, cover the cut-off line at the top without moving the newest caption.
function firstVisibleLine(log: HTMLElement) {
  const top = log.getBoundingClientRect().top;
  // Both columns stretch to the same height and use the same line spacing.
  const paragraphs = log.querySelectorAll(".phrase > p:first-child");
  let inset = 0;
  for (let i = paragraphs.length - 1; i >= 0; i--) {
    const paragraph = paragraphs[i];
    const rect = paragraph.getBoundingClientRect();
    if (rect.top >= top) {
      inset = rect.top - top;
      continue;
    }
    const visible = rect.bottom - top;
    if (visible > 0) {
      const lineHeight = parseFloat(getComputedStyle(paragraph).lineHeight);
      // Avoid an orphaned word from just one column when there's room.
      if (inset && inset < log.clientHeight / 5 && visible < 2 * lineHeight) return inset;
      if (visible >= lineHeight) return visible % lineHeight;
    }
    break;
  }
  return inset;
}

const Phrase = memo(function Phrase({
  primary,
  target,
  source,
  translation,
  placeholder,
  busy,
  current,
  draft,
}: {
  primary: Language;
  target: Language;
  source?: string;
  translation?: string;
  placeholder?: string;
  busy: boolean;
  current: boolean;
  draft: boolean;
}) {
  return (
    <div className={draft ? "phrase draft" : "phrase"} aria-busy={draft}>
      {source && (
        <p lang={primary} dir="auto">
          {source}
        </p>
      )}
      {translation && (
        <p
          lang={target}
          dir="auto"
          className={current ? "translation current" : "translation"}
          aria-busy={busy}
        >
          {translation}
        </p>
      )}
      {placeholder && (
        <span className="translation-state" aria-busy={busy}>
          {placeholder}
        </span>
      )}
    </div>
  );
});

export function Captions({
  room,
  logRef,
  label,
  language,
  paused,
  both,
  size,
  host = false,
  online = true,
  warningText,
  locale = language,
}: {
  room?: Room;
  logRef?: React.RefObject<HTMLDivElement | null>;
  label?: string;
  language: Language;
  paused: boolean;
  both: boolean;
  size?: number;
  host?: boolean;
  online?: boolean;
  warningText?: React.ReactNode;
  locale?: Language;
}) {
  const text = readerText[locale];
  const localRef = useRef<HTMLDivElement>(null);
  const ref = logRef ?? localRef;
  const pinned = useRef({ top: 0, width: 0, height: 0 });
  const scroll = useRef<{ frame: number; target: number } | null>(null);
  const anchor = useRef<{ paragraph: Element; top: number } | null>(null);
  const [following, setFollowing] = useState(true);
  const { captions, session, warning } = room ?? {};
  const primary = both && session ? session.source : language;
  const target = session?.target;
  const live = online && !paused && session?.status === "live";
  const showTranslation = live && (both || language === target);
  const visible = useCaptionStream(live ? room?.reveals : undefined);
  const draft =
    live && primary === session.source ? room?.draft?.slice(0, visible.get("draft")).trimEnd() : undefined;
  const translating =
    !host &&
    showTranslation &&
    !warning &&
    (room?.draft || captions?.some((line) => !line[session.target] && !line.translationFailed));
  const missing = locale === "es" ? "Sin traducción" : "Translation unavailable";

  const current =
    target &&
    captions?.findLast((item) => (item[target] || item.translationDraft) && visible.get(item.id) !== 0)?.id;
  const lines =
    captions?.map((item) => {
      if (!target) return null;
      const source = primary !== target ? item[primary] : undefined;
      const full = item[target];
      const translated = full || (showTranslation ? item.translationDraft : undefined);
      const translation =
        both || primary === target ? translated?.slice(0, visible.get(item.id)).trimEnd() : undefined;
      if (!source && !translation) return null;
      const pending = live && !full && !item.translationFailed;
      const placeholder = item.translationFailed ? missing : pending ? text.translating : "—";
      return (
        <Phrase
          key={item.id}
          primary={primary}
          target={target}
          source={source}
          translation={translation}
          placeholder={host && !translation ? placeholder : undefined}
          busy={pending || (!!translation && translation !== full)}
          current={live && item.id === current}
          draft={false}
        />
      );
    }) ?? [];
  // Give the draft the id of the next source caption so confirmation keeps its DOM node.
  if (draft && target) {
    lines.push(
      <Phrase
        key={(captions?.at(-1)?.id ?? 0) + 1}
        primary={primary}
        target={target}
        source={draft}
        placeholder={host ? "…" : undefined}
        busy
        current={false}
        draft
      />,
    );
  }
  const waiting = !lines.some(Boolean);

  function waitingText() {
    if (session?.status === "ended") return text.unavailable;
    if (paused) return text.paused;
    if (translating) return text.translating;
    return room?.transcribing ? text.preparing : text.waiting;
  }

  function trackPosition(node: HTMLDivElement) {
    // A resize can clamp scrollTop and queue a scroll event before ResizeObserver
    // has pinned the new layout. That event isn't a request to read history.
    const { top: pinnedTop, width, height } = pinned.current;
    if (
      following &&
      (node.scrollTop === pinnedTop || node.clientWidth !== width || node.clientHeight !== height)
    )
      return;
    cancelScroll();
    const latest = node.scrollHeight - node.scrollTop - node.clientHeight < 4;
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

  function cancelScroll() {
    if (scroll.current) cancelAnimationFrame(scroll.current.frame);
    scroll.current = null;
  }

  function restorePosition(node: HTMLDivElement, animate = false) {
    if (following) {
      const width = node.clientWidth;
      const height = node.clientHeight;
      const target = node.scrollHeight - height;
      const start = node.scrollTop;
      const distance = target - start;
      const sameSize = pinned.current.width === width && pinned.current.height === height;
      if (animate && sameSize && scroll.current?.target === target) return;
      cancelScroll();
      function move(top: number) {
        node.scrollTop = top;
        pinned.current = { top: node.scrollTop, width, height };
        if (host && top === target) {
          const inset = node.scrollTop > 0 ? firstVisibleLine(node) : 0;
          node.parentElement?.style.setProperty("--caption-inset", `${inset}px`);
        }
      }
      // Ease a newly wrapped line. Snap on joins, resizes and large jumps.
      if (
        animate &&
        sameSize &&
        distance > 3 &&
        distance <= Math.min(height / 2, 160) &&
        !window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ) {
        const began = performance.now();
        function tick(time: number) {
          if (node.scrollTop !== pinned.current.top) return cancelScroll();
          const left = 1 - Math.min(1, Math.max(0, time - began) / 140);
          move(target - distance * left ** 3);
          scroll.current = left > 0 ? { frame: requestAnimationFrame(tick), target } : null;
        }
        scroll.current = { frame: requestAnimationFrame(tick), target };
      } else {
        move(target);
      }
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
  }

  useLayoutEffect(() => {
    if (ref.current) restorePosition(ref.current, !host);
  }, [following, captions, draft, warning, language, both, size, visible, showTranslation]);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new ResizeObserver(() => restorePosition(node));
    observer.observe(node);
    return () => {
      cancelScroll();
      observer.disconnect();
    };
  }, [following]);

  return (
    <>
      {warning && (
        <p role="alert" className="caption-warning">
          {warningText ?? text[warning]}
        </p>
      )}
      <div className="feed" data-following={following}>
        <div
          className="captions"
          style={{ fontSize: size }}
          ref={ref}
          role="log"
          aria-label={label}
          aria-live={host ? "off" : "polite"}
          aria-relevant="additions text"
          tabIndex={0}
          onScroll={(e) => trackPosition(e.currentTarget)}
        >
          {waiting && !warning && (
            <div className="waiting">
              <AudioLines size={32} aria-hidden="true" />
              {waitingText()}
            </div>
          )}
          {lines}
          {!host && !waiting && showTranslation && (
            <p className="translation-progress" aria-live="off">
              {translating && text.translating}
            </p>
          )}
        </div>
        {!following && (
          <button
            className="primary jump compact"
            onClick={() => {
              setFollowing(true);
              ref.current?.focus({ preventScroll: true });
            }}
          >
            <ArrowDown />
            {text.latest}
          </button>
        )}
      </div>
    </>
  );
}
