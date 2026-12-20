import type { Caption, Language, SessionEvent } from "./index";

// The API stops publishing updates for captions outside this window.
export const CAPTION_LIMIT = 50;

// Source captions arrive in order, but two translations can run concurrently.
// Only the oldest unfinished line can show a preview. Keep just the latest
// version of each later line until its turn, without holding back the source.
export function listenerStream() {
  const pending = new Map<number, Caption>();
  let gaps = new Set<number>();
  let target: Language;
  let live = false;
  let latest = 0;

  function settled(line: Caption) {
    return !!line[target] || line.translationFailed;
  }

  function sourceOnly(line: Caption) {
    return { ...line, [target]: "", translationDraft: undefined };
  }

  function drain(): SessionEvent[] {
    const ready: SessionEvent[] = [];
    for (const caption of pending.values()) {
      if (settled(caption)) ready.push({ type: "caption", caption });
      else if (!live) gaps.add(caption.id);
      else if (pending.size > CAPTION_LIMIT) {
        ready.push({ type: "caption", caption: { ...sourceOnly(caption), translationFailed: true } });
      } else {
        if (caption.translationDraft) ready.push({ type: "caption", caption });
        break;
      }
      pending.delete(caption.id);
    }
    return ready;
  }

  return (message: SessionEvent): SessionEvent[] => {
    if (message.type === "snapshot") {
      pending.clear();
      // A pause released the translations after these gaps. On reconnect,
      // keep only gaps that are still unfinished and in the new window.
      const previousGaps = gaps;
      gaps = new Set();
      target = message.session.target;
      live = message.session.status === "live";
      latest = message.captions.at(-1)?.id ?? 0;
      const captions = message.captions.map((line) => {
        if (!live || previousGaps.has(line.id)) {
          if (!settled(line)) gaps.add(line.id);
          return line.translationDraft ? sourceOnly(line) : line;
        }
        if (!pending.size && settled(line)) return line;
        pending.set(line.id, line);
        return pending.size === 1 ? line : sourceOnly(line);
      });
      return [{ ...message, captions }];
    }
    if (message.type === "status") {
      live = message.status === "live";
      if (!live) return [...drain(), message];
    }
    if (message.type !== "caption") return [message];

    const { caption } = message;
    if (caption.id > latest) {
      latest = caption.id;
      gaps.delete(latest - CAPTION_LIMIT);
      if (!live) return [message];
      if (!pending.size && settled(caption)) return [message];
      pending.set(caption.id, caption);
      if (pending.size === 1) return [message];
      const source = { ...message, caption: sourceOnly(caption) };
      return pending.size > CAPTION_LIMIT ? [source, ...drain()] : [source];
    }

    const held = pending.get(caption.id);
    // Never let a stale packet rewrite a finished translation. Only an empty
    // row left behind on pause or in older history can still take a final.
    if (!held) return settled(caption) && gaps.delete(caption.id) ? [message] : [];
    if (settled(held)) return [];
    pending.set(caption.id, caption);
    if (pending.keys().next().value !== caption.id) return [];
    return settled(caption) ? drain() : [message];
  };
}
