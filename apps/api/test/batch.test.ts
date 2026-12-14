import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { grokRebuild } from "../src/batch";

const pair = { source: "en", target: "es" } as const;
const pcm = Buffer.alloc(2_000_000);
pcm.writeInt16LE(1234, 64_000);
pcm.writeInt16LE(-234, pcm.length - 2);
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0)) await fn();
});

async function provider(fetch: (request: Request) => Promise<Response>) {
  const dir = await mkdtemp(join(tmpdir(), "speech-"));
  const path = join(dir, "private.pcm");
  await Bun.write(path, pcm);
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch });
  cleanup.push(
    () => server.stop(true),
    () => rm(dir, { recursive: true }),
  );
  const rebuild = grokRebuild({
    grokKey: "grok",
    grokBase: server.url.origin,
    keyterms: ["Class", "Bogotá"],
  });
  return () => rebuild(path, pair, new AbortController().signal);
}

function completion(translations: unknown[], status = "completed") {
  const text = JSON.stringify({ translations });
  return Response.json({
    status,
    output: [{ type: "message", content: [{ type: "output_text", text }] }],
  });
}

test("uploads the entire PCM last, then translates bounded groups of sentences with context", async () => {
  const lines = Array.from({ length: 81 }, (_, i) => `Item ${i}: ${"long ".repeat(20)}done.`);
  const batches: { before?: string; after?: string; lines: { id: number; text: string }[] }[] = [];
  const rebuild = await provider(async (request) => {
    if (new URL(request.url).pathname === "/stt") {
      expect(request.headers.get("authorization")).toBe("Bearer grok");
      const body = await request.formData();
      expect([...body.keys()].at(-1)).toBe("file");
      expect(body.getAll("keyterm")).toEqual(["Class", "Bogotá"]);
      expect(Object.fromEntries(body)).toMatchObject({
        language: "en",
        model: "grok-voice-transcribe-2.0",
        audio_format: "pcm",
        sample_rate: "16000",
      });
      const file = body.get("file") as File;
      expect(file.name).toBe("recording.pcm");
      expect(pcm.equals(Buffer.from(await file.arrayBuffer()))).toBe(true);
      return Response.json({ duration: pcm.length / 32000, text: lines.join(" ") });
    }
    expect(new URL(request.url).pathname).toBe("/responses");
    expect(request.headers.get("authorization")).toBe("Bearer grok");
    const payload = await request.json();
    expect(payload).toMatchObject({
      model: "grok-4.3",
      store: false,
      reasoning: { effort: "none" },
      text: { format: { name: "translations", type: "json_schema", strict: true } },
    });
    expect(payload.instructions).toContain("English");
    expect(payload.instructions).toContain("Spanish");
    const group = JSON.parse(payload.input);
    batches.push(group);
    return completion(group.lines.map(({ id }: { id: number }) => ({ id, text: `Número ${id}.` })));
  });
  expect(await rebuild()).toEqual(lines.map((en, i) => ({ id: i + 1, en, es: `Número ${i + 1}.` })));
  expect(batches.length).toBeGreaterThan(1);
  for (const batch of batches) {
    expect(batch.lines.length).toBeLessThanOrEqual(32);
    expect(batch.lines.map((line) => line.text).join("").length).toBeLessThanOrEqual(4000);
    expect(batch.before).toBe(lines[batch.lines[0]!.id - 2]);
    expect(batch.after).toBe(lines[batch.lines.at(-1)!.id]);
  }
});

test("a long unpunctuated sentence never loses words at a batch boundary", async () => {
  const text = "Welcome to the meeting ".repeat(500).trim();
  const rebuild = await provider(async (request) => {
    if (request.url.endsWith("/stt")) return Response.json({ duration: pcm.length / 32000, text });
    const { lines } = JSON.parse((await request.json()).input);
    return completion(lines);
  });
  expect((await rebuild()).map((line) => line.en).join(" ")).toBe(text);
});

test("rejects missing, duplicate, empty or truncated translations and provider failures", async () => {
  const a = { id: 1, text: "Uno." };
  const b = { id: 2, text: "Dos." };
  const results = [
    completion([a]),
    completion([a, a]),
    completion([a, { ...b, text: " " }]),
    completion([a, b], "incomplete"),
    new Response("private details", { status: 429 }),
  ];
  const rebuild = await provider(async (request) => {
    if (request.url.endsWith("/stt"))
      return Response.json({ duration: pcm.length / 32000, text: "One. Two." });
    return results.shift()!;
  });
  while (results.length > 1) await expect(rebuild()).rejects.toThrow(/Grok transcript translation/);
  await expect(rebuild()).rejects.toThrow("Grok transcript translation: HTTP 429");
});

test("a truncated transcription cannot replace the live transcript", async () => {
  const rebuild = await provider(async (request) => {
    if (request.url.endsWith("/stt")) return Response.json({ text: "Only the beginning.", duration: 5.5 });
    return completion([{ id: 1, text: "Solo el principio." }]);
  });
  await expect(rebuild()).rejects.toThrow(/duration/);
});
