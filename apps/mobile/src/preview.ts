import type { Language } from "@angel/protocol";

const words = new Map<Language, Intl.Segmenter>();

// Reveal only whole new words in an incoming burst. Corrected hypotheses
// replace the old phrase immediately. An unsegmented script stays intact.
export function previewSteps(text: string, visible: string, language: Language) {
  if (!text.startsWith(visible) || text === visible) return [text];
  const ends: number[] = [];
  if (typeof Intl.Segmenter === "function") {
    let segmenter = words.get(language);
    if (!segmenter) {
      segmenter = new Intl.Segmenter(language, { granularity: "word" });
      words.set(language, segmenter);
    }
    for (const part of segmenter.segment(text)) {
      if (part.isWordLike && part.index > visible.length) ends.push(part.index);
    }
  } else {
    for (const part of text.matchAll(/\S+/gu)) {
      if (part.index > visible.length) ends.push(part.index);
    }
  }
  const steps = ends
    .map((end) => text.slice(0, end).trimEnd())
    .filter((step) => step.length > visible.length);
  return [...steps, text];
}
