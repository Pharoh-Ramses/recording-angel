import type { Caption, Language, Session } from "@angel/protocol";
import { ArrowDown, AudioLines } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { useRoom } from "@/lib/use-room";

export function Status({
  status,
  connection,
  es,
  demo,
}: {
  status: Session["status"];
  connection: ReturnType<typeof useRoom>["connection"];
  es: boolean;
  demo: boolean;
}) {
  const label = {
    live: es ? "En vivo" : "Live",
    paused: es ? "En pausa" : "Paused",
    ended: es ? "Finalizada" : "Ended",
  };
  const waiting = connection !== "online";
  return (
    <div className="status" role="status" data-status={waiting ? "waiting" : status}>
      {demo && "Demo · "}
      {waiting ? (es ? "Conectando…" : "Connecting…") : label[status]}
    </div>
  );
}

export function Captions({
  captions,
  language,
  both,
  size,
  es,
}: {
  captions: Caption[];
  language: Language;
  both: boolean;
  size: number;
  es: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  const other = language === "en" ? "es" : "en";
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
            {es ? "Esperando las primeras palabras…" : "Waiting for the first words…"}
          </div>
        )}
        {captions.map((item) => (
          <div key={item.id} className="phrase">
            <p lang={language}>{item[language]}</p>
            {both && <p lang={other}>{item[other]}</p>}
          </div>
        ))}
      </div>
      {!following && (
        <button className="primary jump compact" onClick={() => setFollowing(true)}>
          <ArrowDown />
          {es ? "Ir al final" : "Jump to latest"}
        </button>
      )}
    </div>
  );
}
