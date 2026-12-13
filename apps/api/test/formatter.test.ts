import { expect, test } from "bun:test";
import { openAIFormatter } from "../src/formatter";

const captions = [
  { id: 1, es: "En nuestra calle", en: "On our street" },
  { id: 2, es: "vive un vecino.", en: "lives a neighbor." },
  { id: 3, es: "Lo visité el domingo.", en: "I visited him on Sunday." },
];
const outline = {
  en: { title: "A Sunday visit", summary: "The speaker visits a neighbor." },
  es: { title: "Una visita dominical", summary: "El orador visita a un vecino." },
  starts: [1, 3],
};

function completion(data: unknown) {
  return {
    status: "completed",
    output: [
      { type: "reasoning" },
      { type: "message", content: [{ type: "output_text", text: JSON.stringify(data) }] },
    ],
  };
}

test("Astra sees only the source language and chooses boundaries without rewriting either transcript", async () => {
  let request: Request | undefined;
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      request = new Request(req.url, { method: req.method, headers: req.headers, body: await req.text() });
      return Response.json(completion(outline));
    },
  });
  try {
    const format = openAIFormatter("test-key", server.url.origin);
    const post = await format("es", captions, new AbortController().signal);
    expect(request!.headers.get("Authorization")).toBe("Bearer test-key");
    expect(new URL(request!.url).pathname).toBe("/responses");
    const payload = (await request!.json()) as { input: string };
    expect(payload).toMatchObject({
      model: "gpt-6.3-astra",
      reasoning: { effort: "low" },
      store: false,
      text: { format: { type: "json_schema", strict: true } },
    });
    expect(payload.input).toContain("Lo visité el domingo.");
    expect(payload.input).not.toContain("On our street");
    expect(post).toEqual({
      en: { ...outline.en, body: "On our street lives a neighbor.\n\nI visited him on Sunday." },
      es: { ...outline.es, body: "En nuestra calle vive un vecino.\n\nLo visité el domingo." },
    });
  } finally {
    await server.stop(true);
  }
});

test("malformed, refused, incomplete or failed generations are never published", async () => {
  const responses = [
    Response.json(completion({ ...outline, starts: [1, 4] })),
    Response.json(completion({ ...outline, starts: [3, 1] })),
    Response.json(completion({ ...outline, en: { ...outline.en, summary: " " } })),
    Response.json({ ...completion(outline), status: "incomplete" }),
    Response.json({ status: "completed", output: [{ type: "message", content: [{ type: "refusal" }] }] }),
    new Response("private details", { status: 429 }),
  ];
  const server = Bun.serve({ port: 0, fetch: () => responses.shift()! });
  try {
    const format = openAIFormatter("test-key", server.url.origin);
    const count = responses.length;
    for (let i = 0; i < count; i++) {
      await expect(format("en", captions, new AbortController().signal)).rejects.toThrow(/OpenAI/);
    }
  } finally {
    await server.stop(true);
  }
});
