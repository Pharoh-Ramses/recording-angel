import { expect, test } from "bun:test";
import { groqTranslator } from "../src/audio";

test("live translation supplies previous speech separately and rejects truncated output", async () => {
  const requests: { messages: { content: string }[] }[] = [];
  const groq = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      requests.push(await request.json());
      return Response.json({
        choices: [
          {
            message: { content: "de nuestra comunidad." },
            finish_reason: requests.length === 1 ? "stop" : "length",
          },
        ],
      });
    },
  });
  try {
    const translate = groqTranslator("local", groq.url.origin);
    const pair = { source: "en", target: "es" } as const;
    const { signal } = new AbortController();
    const previous = "I want to thank all the members";
    const current = "of our community.";
    expect(await translate(current, pair, signal, previous)).toEqual("de nuestra comunidad.");
    const [instructions, speech] = requests[0]!.messages;
    expect(instructions!.content).toContain("English to Spanish");
    expect(instructions!.content).not.toContain(previous);
    expect(JSON.parse(speech!.content)).toEqual({ previous, current });
    await expect(translate(current, pair, signal)).rejects.toThrow(/incomplete translation/);
  } finally {
    await groq.stop(true);
  }
});
