import { z } from "zod";

export const sessionCode = z.string().regex(/^[A-Z0-9]{8}$/);
const meeting = z.object({
  title: z.string().trim().min(1).max(80),
  source: z.enum(["en", "es"]),
});
export const createSession = meeting.extend({
  saveTranscript: z.literal(true).optional(),
  formatPost: z.literal(true).optional(),
});
export const session = meeting.extend({
  code: sessionCode,
  status: z.enum(["live", "paused", "ended"]),
  demo: z.boolean(),
  startedAt: z.number(),
});
export const caption = z.object({
  id: z.number().int(),
  en: z.string(),
  es: z.string(),
});
export const postHeading = z.object({
  title: z.string().trim().min(1).max(160),
  summary: z.string().trim().max(600),
});
const postLanguage = postHeading.extend({ body: z.string().trim().min(1).max(500_000) });
export const post = z.object({ en: postLanguage, es: postLanguage });
const revision = z.number().int().nonnegative();
export const postEdit = z.strictObject({ revision, post });
export type PostHeading = z.infer<typeof postHeading>;
export type Post = z.infer<typeof post>;
export const talkInfo = session.pick({ title: true, source: true, startedAt: true });
export const talk = talkInfo.extend({
  code: sessionCode,
  status: session.shape.status,
  role: z.enum(["owner", "reader"]),
  preview: z.object({ en: postHeading, es: postHeading }).optional(),
  formatting: z.enum(["pending", "failed"]).optional(),
});
export const shareToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const sharedTranscript = z.object({
  talk: talkInfo,
  captions: z.array(caption),
  post: post.optional(),
});
export const transcript = sharedTranscript.extend({
  talk,
  shareToken: shareToken.nullable(),
  revision: revision.optional(),
});
export type Talk = z.infer<typeof talk>;
export type Transcript = z.infer<typeof transcript>;
export type SharedTranscript = z.infer<typeof sharedTranscript>;
export const event = z.discriminatedUnion("type", [
  z.object({ type: z.literal("snapshot"), session, captions: z.array(caption), listeners: z.number() }),
  z.object({ type: z.literal("caption"), caption }),
  z.object({ type: z.literal("status"), status: session.shape.status }),
  z.object({ type: z.literal("listeners"), listeners: z.number() }),
]);
export type Session = z.infer<typeof session>;
export type Caption = z.infer<typeof caption>;
export type SessionEvent = z.infer<typeof event>;
export type Language = Session["source"];
