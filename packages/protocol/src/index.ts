import { z } from "zod";
export { CAPTION_LIMIT, listenerStream } from "./listener";

export const languages = {
  en: "English",
  es: "Español",
  ar: "العربية",
  de: "Deutsch",
  fr: "Français",
  hi: "हिन्दी",
  it: "Italiano",
  ja: "日本語",
  ko: "한국어",
  pt: "Português",
  vi: "Tiếng Việt",
  zh: "中文",
} as const;

export type Language = keyof typeof languages;
export const languageCodes = Object.keys(languages) as Language[];
export const language = z.enum(languageCodes);
export const languagePair = z
  .object({ source: language, target: language })
  .refine(({ source, target }) => source !== target, { message: "Choose two different languages." });
export type LanguagePair = z.infer<typeof languagePair>;

// Older clients and stored rehearsals only specified the speaker's language.
function legacyTarget(value: unknown) {
  if (value && typeof value === "object" && "source" in value && !("target" in value)) {
    if (value.source === "en") return { ...value, target: "es" };
    if (value.source === "es") return { ...value, target: "en" };
  }
  return value;
}
const meeting = languagePair.safeExtend({ title: z.string().trim().min(1).max(80) });
export const sessionCode = z.string().regex(/^[A-Z0-9]{8}$/);
export const createSession = z.preprocess(
  legacyTarget,
  meeting.safeExtend({
    saveTranscript: z.literal(true).optional(),
    formatPost: z.literal(true).optional(),
    recordAudio: z.literal(true).optional(),
  }),
);
const status = z.enum(["live", "paused", "ended"]);
export const session = z.preprocess(
  legacyTarget,
  meeting.safeExtend({
    code: sessionCode,
    status,
    demo: z.boolean(),
    startedAt: z.number(),
    stream: z.literal(true).optional(),
  }),
);

const line = z.string().optional();
const lines = Object.fromEntries(languageCodes.map((key) => [key, line])) as Record<Language, typeof line>;
export const caption = z
  .object({ id: z.number().int(), ...lines })
  .refine((entry) => languageCodes.filter((key) => entry[key] !== undefined).length === 2);
export const postHeading = z.object({
  title: z.string().trim().min(1).max(160),
  summary: z.string().trim().max(600),
});
const postLanguage = postHeading.extend({ body: z.string().trim().min(1).max(500_000) });
export const post = z
  .partialRecord(language, postLanguage)
  .refine((entry) => Object.keys(entry).length === 2);
const revision = z.number().int().nonnegative();
export const postEdit = z.strictObject({ revision, post });
export type PostHeading = z.infer<typeof postHeading>;
export type Post = z.infer<typeof post>;
const info = meeting.safeExtend({ startedAt: z.number() });
export const talkInfo = z.preprocess(legacyTarget, info);
export const talk = z.preprocess(
  legacyTarget,
  info.safeExtend({
    code: sessionCode,
    status,
    role: z.enum(["owner", "reader"]),
    preview: z.partialRecord(language, postHeading).optional(),
    formatting: z.enum(["pending", "failed"]).optional(),
  }),
);
export const shareToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const sharedTranscript = z.object({
  talk: talkInfo,
  captions: z.array(caption),
  post: post.optional(),
});
export const transcript = sharedTranscript.extend({
  talk,
  audioRetryUntil: z.number().optional(),
  shareToken: shareToken.nullable(),
  revision: revision.optional(),
});
export type Talk = z.infer<typeof talk>;
export type Transcript = z.infer<typeof transcript>;
export type SharedTranscript = z.infer<typeof sharedTranscript>;
const activity = {
  transcribing: z.boolean().optional(),
  draft: z.string().optional(),
  warning: z.enum(["transcription", "translation"]).optional(),
};
// Translation progress travels only over the live socket. Transcript schemas strip it.
const liveCaption = caption.safeExtend({
  translationDraft: z.string().max(2000).optional(),
  translationFailed: z.literal(true).optional(),
});
export const event = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("snapshot"),
    session,
    captions: z.array(liveCaption),
    listeners: z.number(),
    ...activity,
  }),
  z.object({ type: z.literal("caption"), caption: liveCaption, draft: z.string().optional() }),
  z.object({ type: z.literal("status"), status, ...activity }),
  z.object({ type: z.literal("listeners"), listeners: z.number() }),
]);
export type Session = z.infer<typeof session>;
export type Caption = z.infer<typeof liveCaption>;
export type SessionEvent = z.infer<typeof event>;

export const recordingCommand = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("start"),
    token: z.string().min(1).max(8192),
    captureId: z.uuid(),
    attempt: z.number().int().positive(),
  }),
  z.strictObject({ type: z.literal("finish") }),
]);
export type RecordingStart = Extract<z.infer<typeof recordingCommand>, { type: "start" }>;
const offset = z.number().int().nonnegative().max(345_600_000).multipleOf(2);
export const recordingReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready"), offset }),
  z.object({ type: z.literal("ack"), offset }),
  z.object({ type: z.literal("finished"), offset }),
  z.object({ type: z.literal("error"), message: z.string() }),
]);
export type RecordingReply = z.infer<typeof recordingReply>;

// Both languages use the same paragraph boundaries, but not the same word spacing.
export function captionBody(
  captions: Caption[],
  lang: Language,
  startsParagraph: (index: number) => boolean,
) {
  const space = lang === "zh" || lang === "ja" ? "" : " ";
  return captions
    .map((entry, i) => {
      const line = entry[lang];
      if (line === undefined) throw new Error("Caption language does not match the meeting.");
      return (i === 0 ? "" : startsParagraph(i) ? "\n\n" : space) + line;
    })
    .join("");
}
