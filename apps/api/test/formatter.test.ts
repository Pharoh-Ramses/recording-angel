import { expect, test } from "bun:test";
import { grokFormatter } from "../src/formatter";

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

test("Grok sees only the source language and chooses boundaries without rewriting either transcript", async () => {
  let request: Request | undefined;
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      request = new Request(req.url, { method: req.method, headers: req.headers, body: await req.text() });
      return Response.json(completion(outline));
    },
  });
  try {
    const format = grokFormatter("test-key", server.url.origin);
    const post = await format({ source: "es", target: "en" }, captions, new AbortController().signal);
    expect(request!.headers.get("Authorization")).toBe("Bearer test-key");
    expect(new URL(request!.url).pathname).toBe("/responses");
    const payload = (await request!.json()) as { input: string };
    expect(payload).toMatchObject({
      model: "grok-4.3",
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
    const format = grokFormatter("test-key", server.url.origin);
    const count = responses.length;
    for (let i = 0; i < count; i++) {
      await expect(
        format({ source: "en", target: "es" }, captions, new AbortController().signal),
      ).rejects.toThrow(/Grok/);
    }
  } finally {
    await server.stop(true);
  }
});

test("outlines and paragraph spacing follow the meeting's Japanese and French pair", async () => {
  const outline = {
    ja: { title: "新しい図書館", summary: "図書館の計画を説明します。" },
    fr: { title: "La nouvelle bibliothèque", summary: "Présentation du projet." },
    starts: [1, 3],
  };
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const payload = await req.json();
      expect(payload.text.format.schema.required).toEqual(["ja", "fr", "starts"]);
      expect(payload.instructions).toContain("Japanese");
      expect(payload.instructions).toContain("French");
      expect(payload.input).not.toContain("Bienvenue");
      return Response.json(completion(outline));
    },
  });
  try {
    const format = grokFormatter("test-key", server.url.origin);
    const captions = [
      { id: 1, ja: "ようこそ。", fr: "Bienvenue." },
      { id: 2, ja: "こんにちは。", fr: "Bonjour." },
      { id: 3, ja: "始めましょう。", fr: "Commençons." },
    ];
    const result = await format({ source: "ja", target: "fr" }, captions, new AbortController().signal);
    expect(result).toEqual({
      ja: { ...outline.ja, body: "ようこそ。こんにちは。\n\n始めましょう。" },
      fr: { ...outline.fr, body: "Bienvenue. Bonjour.\n\nCommençons." },
    });
  } finally {
    await server.stop(true);
  }
});
