"use client";

import { ArrowUpRight, Check, PenLine } from "lucide-react";
import { useState } from "react";
import {
  captionBody,
  languages,
  language as languageCode,
  type Language,
  type Post,
  type SharedTranscript,
  type Transcript,
} from "@angel/protocol";
import type { LibraryClient } from "@/lib/api";
import { TalkActions } from "./talk-actions";
import { PostEditor } from "./post-editor";

function readingCopy({ talk, captions, post }: SharedTranscript): Post {
  if (post) return post;
  function page(language: Language) {
    const body = captionBody(captions, language, (i) =>
      /[.!?…。！？؟।][”"’]?$/.test(captions[i - 1][talk.source]!),
    );
    return { title: talk.title, summary: "", body };
  }
  return { [talk.source]: page(talk.source), [talk.target]: page(talk.target) };
}

type ArticleProps = {
  language: Language;
  transcript: SharedTranscript;
  reading: Language;
  onRead: (language: Language) => void;
};

export function SharedArticle({ language, transcript }: Pick<ArticleProps, "language" | "transcript">) {
  const [chosen, setChosen] = useState<Language>();
  const { source, target } = transcript.talk;
  const reading = chosen ?? (language === source ? source : target);
  return <Article {...{ language, transcript, reading }} onRead={setChosen} />;
}

function Article({ language, transcript, reading, onRead }: ArticleProps) {
  const [both, setBoth] = useState(false);
  const es = language === "es";
  const { talk } = transcript;
  const { source, target } = talk;
  const other = reading === source ? target : source;
  const copy = readingCopy(transcript);
  const { title, summary, body } = copy[reading]!;
  const date = new Date(talk.startedAt);
  const paragraphs = body.split(/\n\s*\n/);
  const translation = both ? copy[other]!.body.split(/\n\s*\n/) : [];
  const paired = paragraphs.length === translation.length;

  return (
    <article className="article">
      <header>
        <time dateTime={date.toISOString()}>
          {new Intl.DateTimeFormat(language, { dateStyle: "long", timeStyle: "short" }).format(date)}
        </time>
        <h1 lang={reading} dir="auto">
          {title}
        </h1>
        {summary && (
          <p className="standfirst" lang={reading} dir="auto">
            {summary}
          </p>
        )}
        {talk.title !== title && <p className="meeting-name">{talk.title}</p>}
      </header>
      {!copy[source]!.body.trim() ? (
        <p className="archive-notice">
          {es ? "No hay subtítulos en esta transcripción." : "This transcript has no captions."}
        </p>
      ) : (
        <>
          <div className="reader-controls">
            <select
              className="reading-language"
              value={reading}
              aria-label={es ? "Idioma de la transcripción" : "Transcript language"}
              onChange={(event) => onRead(languageCode.parse(event.currentTarget.value))}
            >
              {[source, target].map((lang) => (
                <option key={lang} lang={lang} value={lang}>
                  {languages[lang]}
                </option>
              ))}
            </select>
            <button className="toggle" aria-pressed={both} onClick={() => setBoth(!both)}>
              <span>{both && <Check size={15} />}</span>
              {es ? "Ambos idiomas" : "Both languages"}
            </button>
          </div>
          {!body.trim() && (
            <p className="archive-notice">
              {es
                ? "La traducción aún no está disponible. Puedes leer el texto original."
                : "The translation isn’t available yet. You can read the original."}
            </p>
          )}
          <div className="article-body">
            {paragraphs.map((paragraph, i) => (
              <div className="phrase" key={i}>
                <p lang={reading} dir="auto">
                  {paragraph}
                </p>
                {both && paired && (
                  <p lang={other} dir="auto">
                    {translation[i]}
                  </p>
                )}
              </div>
            ))}
            {both && !paired && (
              <section lang={other} dir="auto">
                <h2>{languages[other]}</h2>
                {translation.map((paragraph, i) => (
                  <p className="phrase" key={i}>
                    {paragraph}
                  </p>
                ))}
              </section>
            )}
          </div>
        </>
      )}
    </article>
  );
}

type ViewProps = {
  transcript: Transcript;
  language: Language;
  api: LibraryClient;
  onSave: (result: Transcript) => void;
  onRetry: () => void;
};

export function TalkView({ transcript, language, api, onSave, onRetry }: ViewProps) {
  const [editing, setEditing] = useState<{ copy: Post; revision: number }>();
  const [saved, setSaved] = useState(false);
  const [retry, setRetry] = useState<"idle" | "sending" | "error">("idle");
  const es = language === "es";
  const { talk } = transcript;
  const [chosen, setChosen] = useState<Language>();
  const reading = chosen ?? (language === talk.target ? talk.target : talk.source);
  const ended = talk.status === "ended";
  const owner = talk.role === "owner";
  const pending = talk.formatting === "pending";
  const audioExpired = transcript.audioRetryUntil !== undefined && transcript.audioRetryUntil <= Date.now();

  async function retryFormatting() {
    if (!api.retry) return;
    setRetry("sending");
    try {
      await api.retry(talk.code);
      setRetry("idle");
      onRetry();
    } catch {
      setRetry("error");
    }
  }

  if (editing) {
    return (
      <PostEditor
        initial={editing.copy}
        pair={talk}
        reading={reading}
        es={es}
        onCancel={() => setEditing(undefined)}
        save={async (draft) => {
          const result = await api.edit(talk.code, editing.revision, draft);
          onSave(result);
          setEditing(undefined);
          setSaved(true);
          window.scrollTo(0, 0);
        }}
      />
    );
  }

  return (
    <>
      <div className="article-actions">
        {!ended && (
          <a href={`/s/${talk.code}`} className="text-link">
            {es ? "Seguir la sesión" : "Follow session"}
            <ArrowUpRight size={17} />
          </a>
        )}
        {owner && ended && !pending && (transcript.post || transcript.captions.length > 0) && (
          <button
            className="secondary compact"
            onClick={() => {
              setSaved(false);
              setEditing({ copy: readingCopy(transcript), revision: transcript.revision ?? 0 });
            }}
          >
            <PenLine /> {es ? "Editar" : "Edit transcript"}
          </button>
        )}
        <TalkActions transcript={transcript} es={es} api={api} />
      </div>
      {pending && (
        <p className="post-status" role="status">
          {es
            ? "Estamos preparando la versión final. Si se grabó la sesión, volvemos a transcribir el audio completo antes de crear el título, el resumen y los párrafos."
            : "We’re preparing the final transcript. For recorded sessions, we transcribe the full audio again before adding a title, summary and paragraphs."}
        </p>
      )}
      {owner && audioExpired && (
        <p className="post-status" role="status">
          {es
            ? "Se acabó el plazo de 24 horas para volver a procesar el audio. Conservamos los subtítulos disponibles."
            : "The 24-hour window to process the recording has closed. We kept the available captions."}
        </p>
      )}
      {owner && talk.formatting === "failed" && !audioExpired && (
        <p className="post-status" role="status">
          {retry === "error"
            ? es
              ? "No se pudo iniciar. Espera un minuto y vuelve a intentarlo."
              : "Couldn’t start processing. Wait a minute and try again."
            : es
              ? "No pudimos preparar la versión final. Conservamos los subtítulos disponibles."
              : "We couldn’t prepare the final transcript. We kept the available captions."}
          {api.retry && (
            <button className="return" disabled={retry === "sending"} onClick={retryFormatting}>
              {es ? "Reintentar" : "Try again"}
            </button>
          )}
        </p>
      )}
      {saved && (
        <p className="post-status" role="status">
          {es ? "Cambios guardados" : "Changes saved"}
        </p>
      )}
      <Article {...{ language, transcript, reading }} onRead={setChosen} />
    </>
  );
}
