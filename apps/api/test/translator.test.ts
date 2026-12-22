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

test("Grok handles split UTF-8 and SSE frames, respects the final text and rejects incomplete events", async () => {
  let events: object[] = [];
  const server = Bun.serve({
    port: 0,
    fetch() {
      const payload = events.map((event) => "data: " + JSON.stringify(event) + "\r\n\r\n").join("");
      const bytes = new TextEncoder().encode(": heartbeat\r\n\r\n" + payload);
      return new Response(
        new ReadableStream({
          start(controller) {
            for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
            controller.close();
          },
        }),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    },
  });
  try {
    const run = grokTranslator("test", server.url.origin);
    const pair = { source: "en", target: "ja" } as const;
    const previews: string[] = [];
    const translate = () =>
      run("Today", pair, new AbortController().signal, undefined, (text) => previews.push(text));
    const delta = { type: "response.output_text.delta", delta: "今日は" };
    const completion = {
      type: "response.completed",
      response: {
        status: "completed",
        output: [{ type: "message", content: [{ type: "output_text", text: "今日は晴れです。" }] }],
      },
    };
    events = [delta, completion];
    expect(await translate()).toBe("今日は晴れです。");
    expect(previews).toEqual(["今日"]);
    events = [delta, { type: "response.incomplete" }, completion];
    await expect(translate()).rejects.toThrow("incomplete response");
    events = [{ ...delta, delta: "一".repeat(2001) }, completion];
    await expect(translate()).rejects.toThrow("oversized caption");
    events = [delta, { type: "response.output_text.done", text: "今日は晴れです。" }];
    await expect(translate()).rejects.toThrow("incomplete response");
  } finally {
    await server.stop(true);
  }
});

test("Spanish previews suppress an echoed fragment but keep the speaker's own repetition", async () => {
  const prior = { source: "the temple doors", translation: "las puertas del templo" };
  const server = Bun.serve({
    port: 0,
    fetch() {
      const events = [
        ...["Las puertas ", "del Templo ", "de Salt Lake se abrirán."].map((delta) => ({
          type: "response.output_text.delta",
          delta,
        })),
        { type: "response.completed", response: { status: "completed" } },
      ];
      return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), {
        headers: { "Content-Type": "text/event-stream" },
      });
    },
  });
  try {
    const run = grokTranslator("test", server.url.origin);
    const previews: string[] = [];
    const translate = (text: string) =>
      run(
        text,
        { source: "en", target: "es" },
        new AbortController().signal,
        prior.source,
        (value) => previews.push(value),
        prior,
      );
    expect(await translate("of Salt Lake will open.")).toBe("de Salt Lake se abrirán.");
    expect(previews).toEqual(["de Salt Lake se"]);
    expect(await translate("the temple doors of Salt Lake will open.")).toBe(
      "Las puertas del Templo de Salt Lake se abrirán.",
    );
  } finally {
    await server.stop(true);
  }
});

test("live translation keeps every text part when the provider splits a response", async () => {
  let output: object[] | undefined;
  const server = Bun.serve({
    port: 0,
    fetch() {
      const events = [
        { type: "response.output_text.delta", delta: "Hoy nos " },
        { type: "response.output_text.done", text: "Hoy nos" },
        { type: "response.output_text.delta", delta: " reunimos." },
        { type: "response.output_text.done", text: " reunimos." },
        { type: "response.completed", response: { status: "completed", output } },
      ];
      return new Response(events.map((event) => "data: " + JSON.stringify(event) + "\n\n").join(""), {
        headers: { "Content-Type": "text/event-stream" },
      });
    },
  });
  try {
    const run = grokTranslator("test", server.url.origin);
    const translate = () =>
      run("Today we meet.", { source: "en", target: "es" }, new AbortController().signal);
    expect(await translate()).toBe("Hoy nos reunimos.");
    output = [
      { type: "reasoning", content: [{ type: "output_text", text: "hidden" }] },
      {
        type: "message",
        content: [
          { type: "output_text", text: "Hoy" },
          { type: "output_text", text: " nos reunimos" },
        ],
      },
      { type: "message", content: [{ type: "output_text", text: " aquí." }] },
    ];
    expect(await translate()).toBe("Hoy nos reunimos aquí.");
  } finally {
    await server.stop(true);
  }
});

test("a copied or severely shortened live caption gets one context-free retry", async () => {
  const requests: { input: string; store: boolean }[] = [];
  const responses: string[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      requests.push(await request.json());
      const text = responses.shift();
      const events = [
        { type: "response.output_text.delta", delta: text },
        { type: "response.completed", response: { status: "completed" } },
      ];
      return new Response(events.map((event) => "data: " + JSON.stringify(event) + "\n\n").join(""), {
        headers: { "Content-Type": "text/event-stream" },
      });
    },
  });
  try {
    const run = grokTranslator("test", server.url.origin);
    const previews: string[] = [];
    const translate = (text: string) =>
      run(text, { source: "en", target: "es" }, new AbortController().signal, "Prior words", (value) =>
        previews.push(value),
      );
    const source = "A few weeks ago, my brother and I";
    responses.push(source, "Hace unas semanas, mi hermano y yo");
    expect(await translate(source)).toBe("Hace unas semanas, mi hermano y yo");
    expect(previews).toEqual([]);
    expect(requests[1]).toMatchObject({ input: source, store: false });
    responses.push("de vez en cuando", "De vez en cuando venían a visitar la biblioteca con sus hijos.");
    expect(
      await translate("From time to time they came to visit the library with their children."),
    ).toContain("con sus hijos");
    expect(previews).toEqual(["de vez en", ""]);
    responses.push("actual", "actual");
    await expect(translate("We remember how patiently she")).rejects.toThrow("incomplete translation");
    expect(requests).toHaveLength(6);
    responses.push("Santa María", "2026");
    expect(await translate("Santa María")).toBe("Santa María");
    expect(await translate("2026")).toBe("2026");
    expect(requests).toHaveLength(8);
  } finally {
    await server.stop(true);
  }
});
