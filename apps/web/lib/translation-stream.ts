import type { Language } from "@angel/protocol";
import { useLayoutEffect, useMemo, useState } from "react";

type Reveal = { id: number; ends: number[]; start: number; interval: number };

function wordEnds(text: string, language: Language) {
  if (!Intl.Segmenter) return Array.from(text.matchAll(/\S+/gu), (m) => m.index + m[0].length);
  const words = new Intl.Segmenter(language, { granularity: "word" });
  const starts = [];
  for (const part of words.segment(text)) {
    if (part.isWordLike) starts.push(part.index);
  }
  // Keep punctuation and spacing between words, including in scripts without spaces.
  return [...starts.slice(1), text.length];
}

function finish(line: Reveal) {
  return line.start + line.interval * line.ends.length;
}

// Keep the full caption intact. Only incoming translations get a reveal schedule.
export function queueTranslation(
  queue: Reveal[] = [],
  id: number,
  text: string,
  language: Language,
  now: number,
) {
  let pending = queue.filter((item) => finish(item) > now);
  const last = pending.at(-1);
  const delay = last ? finish(last) - now : 0;
  // Speed up a burst without changing the word currently on screen.
  if (delay > 1500) {
    const scale = 1500 / delay;
    pending = pending.map((item) => ({
      ...item,
      start: now + (item.start - now) * scale,
      interval: item.interval * scale,
    }));
  }
  const start = now + Math.min(delay, 1500);
  const ends = wordEnds(text, language);
  const interval = Math.min(150, 3000 / ends.length);
  return [...pending, { id, ends, start, interval }];
}

export function useTranslationStream(queue?: Reveal[]) {
  const [now, setNow] = useState(0);
  useLayoutEffect(() => {
    if (!queue?.length) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let timer: number;
    function update() {
      clearTimeout(timer);
      const time = motion.matches ? Infinity : performance.now();
      setNow(time);
      const line = queue?.find((item) => time < finish(item));
      if (!line) return;
      const next = Math.floor((time - line.start) / line.interval) + 1;
      timer = window.setTimeout(update, Math.ceil(line.start + next * line.interval - time));
    }
    update();
    motion.addEventListener("change", update);
    return () => {
      clearTimeout(timer);
      motion.removeEventListener("change", update);
    };
  }, [queue]);

  return useMemo(() => {
    const visible = new Map<number, number>();
    let current: number | undefined;
    for (const line of queue ?? []) {
      const word = Math.floor((now - line.start) / line.interval);
      if (word < 0 && current !== undefined) {
        visible.set(line.id, 0);
        continue;
      }
      current = line.id;
      const end = line.ends[Math.max(0, word)];
      if (end !== undefined) visible.set(line.id, end);
    }
    return { current, visible };
  }, [queue, now]);
}
