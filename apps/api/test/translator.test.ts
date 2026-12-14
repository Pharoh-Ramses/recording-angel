import { expect, test } from "bun:test";
import { groqTranslator } from "../src/audio";
import { grokTranslator } from "../src/grok-text";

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

test("Grok translates the current phrase without storing speech or accepting partial output", async () => {
  const requests: { input: string; instructions: string }[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      expect(new URL(request.url).pathname).toBe("/responses");
      expect(request.headers.get("Authorization")).toBe("Bearer grok");
      requests.push(await request.json());
      if (requests.length === 3) return new Response("private text", { status: 429 });
      return Response.json({
        status: requests.length === 1 ? "completed" : "incomplete",
        output: [{ type: "message", content: [{ type: "output_text", text: " de nuestra comunidad. " }] }],
      });
    },
  });
  try {
    const translate = grokTranslator("grok", server.url.origin);
    const pair = { source: "en", target: "es" } as const;
    const { signal } = new AbortController();
    const previous = "I want to thank all the members";
    const current = "of our community.";
    expect(await translate(current, pair, signal, previous)).toBe("de nuestra comunidad.");
    expect(requests[0]).toMatchObject({
      model: "grok-4.3",
      reasoning: { effort: "none" },
      store: false,
      max_output_tokens: 1024,
    });
    expect(requests[0]!.instructions).toContain("English to Spanish");
    expect(requests[0]!.instructions).not.toContain(previous);
    expect(JSON.parse(requests[0]!.input)).toEqual({ current, previous });
    await expect(translate(current, pair, signal)).rejects.toThrow("incomplete response");
    await expect(translate(current, pair, signal)).rejects.toThrow("Grok live translation: HTTP 429");
  } finally {
    await server.stop(true);
  }
});
