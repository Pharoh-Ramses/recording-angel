import type { Language } from "@angel/protocol";
import { useLayoutEffect, useMemo, useState } from "react";

type Line = number | "draft";
type Reveal = {
  id: Line;
  ends: number[];
  received: number;
  start: number;
  interval: number;
  streaming: boolean;
};
const segmenters = new Map<Language, Intl.Segmenter>();

function wordEnds(text: string, language: Language) {
  if (!Intl.Segmenter) return Array.from(text.matchAll(/\S+/gu), (m) => m.index + m[0].length);
  let words = segmenters.get(language);
  if (!words) {
    words = new Intl.Segmenter(language, { granularity: "word" });
    segmenters.set(language, words);
  }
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

function wordAt(line: Reveal, now: number) {
  return Math.floor((now - line.start) / line.interval);
}

export function visibleEnd(line: Reveal, now: number) {
  const word = wordAt(line, Math.max(now, line.received));
  return word < 0 ? 0 : line.ends[word];
}

// Pace only unseen words. Revisions and already visible prefixes never type out again.
export function queueWords(
  queue: Reveal[] = [],
  id: Line,
  text: string | undefined,
  previous: string | undefined,
  language: Language,
  now: number,
  streaming: boolean,
) {
  if (text === previous) return queue;
  const old = queue.find((line) => line.id === id);
  let pending = queue.filter((line) => line.id !== id && finish(line) > now);
  if (!text || (previous && !text.startsWith(previous))) return pending;
  const from = (old && visibleEnd(old, now)) ?? previous?.length ?? 0;
  const first = text.length - text.slice(from).trimStart().length;
  const ends = wordEnds(text, language).filter((end) => end > first);
  if (!ends.length) return pending;

  // Full captions can arrive together. Limit the backlog and keep source and
  // incremental updates independent of a slow or out-of-order translation.
  let start = now;
  if (!streaming) {
    const last = pending.findLast((line) => !line.streaming);
    const delay = last ? finish(last) - now : 0;
    if (delay > 480) {
      const scale = 480 / delay;
      pending = pending.map((line) =>
        line.streaming
          ? line
          : {
              ...line,
              received: now,
              start: now + (line.start - now) * scale,
              interval: line.interval * scale,
            },
      );
    }
    start += Math.min(delay, 480);
  }
  const interval = streaming ? Math.min(85, 320 / ends.length) : Math.min(150, 600 / ends.length);
  return [...pending, { id, ends, received: now, start, interval, streaming }];
}

export function useCaptionStream(queue?: Reveal[]) {
  const [now, setNow] = useState(0);
  useLayoutEffect(() => {
    if (!queue?.length) return;
    let timer: number;
    function update() {
      const time = performance.now();
      setNow(time);
      let next = Infinity;
      for (const line of queue ?? []) {
        const word = Math.max(0, wordAt(line, time) + 1);
        if (word < line.ends.length) next = Math.min(next, line.start + word * line.interval);
      }
      if (next < Infinity) timer = window.setTimeout(update, Math.max(16, Math.ceil(next - time)));
    }
    update();
    return () => clearTimeout(timer);
  }, [queue]);

  return useMemo(() => {
    const visible = new Map<Line, number>();
    for (const line of queue ?? []) {
      const end = visibleEnd(line, now);
      if (end !== undefined) visible.set(line.id, end);
    }
    return visible;
  }, [queue, now]);
}
