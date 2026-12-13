import { z } from "zod";

export const sessionCode = z.string().regex(/^[A-Z0-9]{8}$/);
export const createSession = z.object({
  title: z.string().trim().min(1).max(80),
  source: z.enum(["en", "es"]),
});
export const session = createSession.extend({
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
