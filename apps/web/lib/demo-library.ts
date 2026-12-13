import { transcript, type Caption, type Post, type Session, type Transcript } from "@angel/protocol";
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
  const { code, title, startedAt, source } = session;
  const talk = { code, title, startedAt, source, role: "owner", status: "ended" } as const;
  if (!captions.length) {
    save({ talk, captions, shareToken: null });
    return;
  }

  const body = (lang: "en" | "es") =>
    captions.map((entry, i) => (i === 0 ? "" : i % 3 === 0 ? "\n\n" : " ") + entry[lang]).join("");
  const welcome = captions.length < 3;
  const post = {
    en: {
      title: welcome ? "A welcome to our ward" : "Small ways to serve one another",
      summary: welcome
        ? "The meeting opens with a welcome to everyone present."
        : "A weekly invitation to reach out to someone in the ward.",
      body: body("en"),
    },
    es: {
      title: welcome ? "Una bienvenida a nuestro barrio" : "Pequeñas formas de servirnos unos a otros",
      summary: welcome
        ? "La reunión comienza con una bienvenida a todos los presentes."
        : "Una invitación semanal a acercarnos a alguien del barrio.",
      body: body("es"),
    },
  };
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
