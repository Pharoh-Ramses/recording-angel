import type { Caption, Language, Session } from "@angel/protocol";
import { ArrowDown, AudioLines } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { readerText } from "@/lib/reader-text";
import type { useRoom } from "@/lib/use-room";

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
  captions,
  host,
  language,
  other,
  paused,
  transcribing,
  both,
  size,
  locale,
}: {
  captions: Caption[];
  host?: boolean;
  language: Language;
  other: Language;
  paused: boolean;
  transcribing?: boolean;
  both: boolean;
  size: number;
  locale: Language;
}) {
  const text = readerText[locale];
  const ref = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  useEffect(() => {
    if (ref.current && following) ref.current.scrollTop = ref.current.scrollHeight;
  }, [following, captions, language, both, size]);
  return (
    <div className="feed">
      <div
        className="captions"
        style={{ fontSize: size }}
        ref={ref}
        role="log"
        aria-live="polite"
        tabIndex={0}
        onScroll={(e) => {
          const node = e.currentTarget;
          setFollowing(node.scrollHeight - node.scrollTop - node.clientHeight < 48);
        }}
      >
        {!captions.length && (
          <div className="waiting">
            <AudioLines size={32} />
            {paused
              ? text.paused
              : transcribing
                ? text.preparing
                : host
                  ? locale === "es"
                    ? "Los subtítulos aparecerán aquí en unos segundos."
                    : "Captions will appear here after a short delay."
                  : text.waiting}
          </div>
        )}
        {captions.map((item) => (
          <div key={item.id} className="phrase">
            <p lang={language} dir="auto">
              {item[language]}
            </p>
            {both && (
              <p lang={other} dir="auto">
                {item[other]}
              </p>
            )}
          </div>
        ))}
      </div>
      {!following && (
        <button className="primary jump compact" onClick={() => setFollowing(true)}>
          <ArrowDown />
          {text.latest}
        </button>
      )}
    </div>
  );
}
