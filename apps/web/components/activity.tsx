import { useEffect, useState, type RefObject } from "react";
import { Users } from "lucide-react";
import type { Language } from "@angel/protocol";
import { readerText } from "@/lib/reader-text";
import { voiceLevel } from "@/lib/audio";

export function ListenerCount({
  count,
  language,
  announce = true,
}: {
  count: number;
  language: Language;
  announce?: boolean;
}) {
  return (
    <span className="count" aria-live={announce ? "polite" : "off"} aria-atomic="true">
      <Users size={17} aria-hidden="true" />
      {readerText[language].listeners(count)}
    </span>
  );
}

const quiet = Array<number>(17).fill(0);

export function AudioActivity({
  level,
  demo,
  es,
  transcribing,
}: {
  level: RefObject<number>;
  demo: boolean;
  es: boolean;
  transcribing?: boolean;
}) {
  const [levels, setLevels] = useState(quiet);
  useEffect(() => {
    if (demo) return;
    const timer = window.setInterval(() => {
      const sample = level.current >= voiceLevel ? level.current : 0;
      level.current = 0;
      setLevels((history) => {
        if (!sample && !history.some(Boolean)) return history;
        return [...history.slice(1), sample];
      });
    }, 60);
    return () => window.clearInterval(timer);
  }, [demo, level]);

  const speaking = levels.some(Boolean);
  const label = demo
    ? es
      ? "Texto de ejemplo"
      : "Sample captions"
    : transcribing
      ? es
        ? "Transcribiendo…"
        : "Transcribing…"
      : speaking
        ? es
          ? "Voz detectada"
          : "Speech detected"
        : es
          ? "Escuchando"
          : "Listening";
  return (
    <div className="activity" data-active={speaking || transcribing || demo}>
      <div className="waveform" aria-hidden="true" data-demo={demo}>
        {levels.map((sample, i) => (
          <span
            key={i}
            style={
              demo
                ? { animationDelay: `-${(i * 0.47) % 1.3}s` }
                : { transform: `scaleY(${0.12 + sample * 0.88})` }
            }
          />
        ))}
      </div>
      <span className={transcribing ? "processing" : undefined}>{label}</span>
    </div>
  );
}
