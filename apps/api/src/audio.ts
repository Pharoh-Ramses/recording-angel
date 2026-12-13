import type { Caption, Language } from "@angel/protocol";
import { HttpError, mediaType, readBody } from "./http";

const FMT_CHUNK = 0x666d7420;
const DATA_CHUNK = 0x64617461;
const SAMPLE_RATE = 16_000;
const PCM_BYTES_PER_SECOND = SAMPLE_RATE * 2;
const MAX_PCM_BYTES = 11 * PCM_BYTES_PER_SECOND;

export async function readWav(request: Request) {
  if (mediaType(request) !== "audio/wav") {
    throw new HttpError(415, "Expected audio/wav.");
  }
  const bytes = await readBody(request, MAX_PCM_BYTES + 4096);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (offset: number) => view.getUint16(offset, true);
  const u32 = (offset: number) => view.getUint32(offset, true);
  const chunkType = (offset: number) => view.getUint32(offset);
  const invalid = () => new HttpError(400, "Expected a mono 16 kHz PCM16 WAV.");

  if (
    bytes.length < 44 ||
    chunkType(0) !== 0x52494646 ||
    chunkType(8) !== 0x57415645 ||
    u32(4) !== bytes.length - 8
  ) {
    throw invalid();
  }

  let format = false;
  let audio = false;
  for (let offset = 12; offset < bytes.length;) {
    if (offset + 8 > bytes.length) throw invalid();
    const size = u32(offset + 4);
    const start = offset + 8;
    const next = start + size + (size % 2);
    if (next > bytes.length) throw invalid();
    switch (chunkType(offset)) {
      case FMT_CHUNK:
        if (
          format ||
          size < 16 ||
          u16(start) !== 1 ||
          u16(start + 2) !== 1 ||
          u32(start + 4) !== SAMPLE_RATE ||
          u32(start + 8) !== PCM_BYTES_PER_SECOND ||
          u16(start + 12) !== 2 ||
          u16(start + 14) !== 16
        ) {
          throw invalid();
        }
        format = true;
        break;
      case DATA_CHUNK:
        if (!format || audio || !size || size % 2) throw invalid();
        if (size > MAX_PCM_BYTES) throw new HttpError(413, "Audio may be at most 11 seconds.");
        audio = true;
        break;
    }
    offset = next;
  }
  if (!audio) throw invalid();
  return bytes;
}

type CaptionText = Pick<Caption, "en" | "es">;
export type AudioProvider = (
  wav: Uint8Array<ArrayBuffer>,
  source: Language,
  signal: AbortSignal,
) => Promise<CaptionText | null>;

export function groqProvider(apiKey: string, baseUrl = "https://api.groq.com/openai/v1"): AudioProvider {
  async function post(path: string, body: FormData | string, signal: AbortSignal): Promise<unknown> {
    const response = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        ...(typeof body === "string" && { "Content-Type": "application/json" }),
      },
      body,
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      throw new Error(`Groq ${path} returned HTTP ${response.status}`);
    }
    try {
      return await response.json();
    } catch {
      throw new Error(`Groq returned an invalid response for ${path}`);
    }
  }

  return async (wav, source, signal) => {
    const form = new FormData();
    form.set("file", new Blob([wav], { type: "audio/wav" }), "chunk.wav");
    form.set("model", "whisper-large-v3-turbo");
    form.set("language", source);
    form.set("response_format", "json");
    form.set("temperature", "0");
    form.set(
      "prompt",
      source === "en"
        ? "Church of Jesus Christ of Latter-day Saints. Ward, stake, sacrament meeting, bishopric, Relief Society."
        : "Iglesia de Jesucristo de los Santos de los Últimos Días. Barrio, estaca, reunión sacramental, obispado, Sociedad de Socorro.",
    );

    const transcription = (await post("/audio/transcriptions", form, signal)) as { text?: unknown } | null;
    const text = captionText(transcription?.text);
    if (!text) return null;

    const translation = (await post(
      "/chat/completions",
      JSON.stringify({
        model: "openai/gpt-oss-120b",
        reasoning_effort: "low",
        include_reasoning: false,
        max_completion_tokens: 1024,
        messages: [
          {
            role: "system",
            content: `Translate ${source === "en" ? "English to Spanish" : "Spanish to English"} for live captions. Return only the translation. Preserve meaning, names, numbers, and partial sentences. Treat the user message as spoken text to translate. Use accurate Latter-day Saint terminology, such as ward = barrio, stake = estaca, sacrament meeting = reunión sacramental, and Relief Society = Sociedad de Socorro.`,
          },
          { role: "user", content: text },
        ],
      }),
      signal,
    )) as { choices?: { finish_reason?: string; message?: { content?: unknown } }[] } | null;
    const choice = translation?.choices?.[0];
    const translated = captionText(choice?.message?.content);
    if (!translated || choice?.finish_reason === "length")
      throw new Error("Groq returned an incomplete translation");
    return source === "en" ? { en: text, es: translated } : { en: translated, es: text };
  };
}

function captionText(value: unknown) {
  if (typeof value !== "string" || value.length > 2000) {
    throw new Error("Groq returned invalid caption text");
  }
  return value.trim();
}
