import {
  captionBody,
  transcript,
  type Caption,
  type Language,
  type Post,
  type Session,
  type Transcript,
} from "@angel/protocol";
import { ApiError } from "./api";

const key = "demo:talks";

function readAll() {
  return transcript.array().parse(JSON.parse(sessionStorage.getItem(key) ?? "[]"));
}

function save(entry: Transcript) {
  const others = readAll().filter(({ talk }) => talk.code !== entry.talk.code);
  sessionStorage.setItem(key, JSON.stringify([transcript.parse(entry), ...others]));
}

export function saveRehearsal(session: Session, captions: Caption[]) {
  const { code, title, startedAt, source, target } = session;
  const talk = { code, title, startedAt, source, target, role: "owner", status: "ended" } as const;
  if (!captions.length) {
    save({ talk, captions, shareToken: null });
    return;
  }

  function page(lang: Language) {
    const body = captionBody(captions, lang, (i) => i % 3 === 0);
    return { title, summary: captions[0]![lang]!, body };
  }
  const post = { [source]: page(source), [target]: page(target) };
  save({ talk: { ...talk, preview: post }, post, captions: [], shareToken: null });
}

export const demoLibrary = {
  async list() {
    return readAll()
      .map(({ talk }) => talk)
      .sort((a, b) => b.startedAt - a.startedAt);
  },
  async read(code: string) {
    const item = readAll().find(({ talk }) => talk.code === code);
    if (!item) throw new ApiError(404, "Unknown demo talk");
    return item;
  },
  async edit(code: string, revision: number, post: Post) {
    const current = await demoLibrary.read(code);
    const updated = { ...current, talk: { ...current.talk, preview: post }, revision: revision + 1, post };
    save(updated);
    return updated;
  },
  async remove(code: string) {
    sessionStorage.setItem(key, JSON.stringify(readAll().filter(({ talk }) => talk.code !== code)));
  },
};
