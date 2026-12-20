import { expect, test } from "bun:test";
import { queueWords, visibleEnd } from "./caption-stream";

test("frequent previews preserve the visible prefix and drain promptly across scripts", () => {
  for (const [language, words, space] of [
    ["es", ["¡Buenos", "días", "a", "todas", "las", "familias!"], " "],
    ["ja", ["今日", "は", "図書館", "に", "行き", "ます。"], ""],
    ["ar", ["نرحب", "بكم", "جميعًا", "في", "هذا", "اللقاء."], " "],
  ] as const) {
    for (const gap of [0, 5, 20, 80, 200, 1000]) {
      let queue: ReturnType<typeof queueWords> = [];
      let previous = "";
      let now = 0;
      for (let i = 2; i <= words.length; i++) {
        const text = words.slice(0, i).join(space);
        const shown = previous.slice(0, queue[0] && visibleEnd(queue[0], now)).trimEnd();
        queue = queueWords(queue, 1, text, previous, language, now, true);
        const line = queue[0]!;
        const next = text.slice(0, visibleEnd(line, now)).trimEnd();
        expect(next.startsWith(shown)).toBe(true);
        expect(next.length).toBeGreaterThan(0);
        expect(text.slice(0, visibleEnd(line, now + 320))).toBe(text);
        previous = text;
        now += gap;
      }
    }
  }
});

test("source revisions replace immediately and translation bursts have a bounded tail", () => {
  const text = "A sentence with a lot of words. ".repeat(6).trim();
  let queue = queueWords([], "draft", text, "", "en", 0, true);
  expect(visibleEnd(queue[0]!, 0)).toBe(2);
  for (let i = 1; i <= 12; i++) queue = queueWords(queue, i, text, "", "en", 10, false);
  queue = queueWords(queue, "draft", "An updated hypothesis.", text, "en", 20, true);
  expect(queue.some((line) => line.id === "draft")).toBe(false);
  for (let time = 10; time <= 1090; time += 16) {
    const active = queue.filter((line) => {
      const end = visibleEnd(line, time);
      return end && end < text.length;
    });
    expect(active.length).toBeLessThanOrEqual(1);
  }
  for (const line of queue) {
    expect(text.slice(0, visibleEnd(line, 1090))).toBe(text);
  }
  expect(queueWords(queue, 13, text, "", "en", 5000, false)).toHaveLength(1);
});

test("correcting a queued preview cannot jump ahead of the words still on screen", () => {
  const first = "Hoy nos reunimos en familia.";
  let queue = queueWords([], 1, first, "", "es", 0, false);
  queue = queueWords(queue, 2, "Nos alegra", "", "es", 10, true);
  queue = queueWords(queue, 2, "Qué alegría.", "Nos alegra", "es", 20, true);
  const [earlier, later] = queue;
  expect(visibleEnd(later!, 20)).toBe(0);
  expect(first.slice(0, visibleEnd(earlier!, later!.start))).toBe(first);
  expect(visibleEnd(later!, later!.start)).toBeGreaterThan(0);
});
