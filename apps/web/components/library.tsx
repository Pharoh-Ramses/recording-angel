"use client";

import { SignInButton, UserButton, useAuth } from "@clerk/nextjs";
import { ArrowLeft, ArrowUpRight, BookOpen, Bookmark, ChevronRight, Mic } from "lucide-react";
import { useEffect, useState } from "react";
import type { Language, SharedTranscript, Talk, Transcript } from "@angel/protocol";
import { ApiError, libraryApi, readShared } from "@/lib/api";
import { Brand, LanguageMenu, useLanguage } from "./common";
import { TalkActions, TalkText } from "./talk";

type LibraryData = Talk[] | Transcript;
type Failure = "unavailable" | "offline";

function failure(error: unknown): Failure {
  return error instanceof ApiError && [403, 404, 410].includes(error.status) ? "unavailable" : "offline";
}

function Notice({ error, es }: { error?: Failure; es: boolean }) {
  return (
    <div className="archive-notice" role="status">
      {!error
        ? es
          ? "Cargando…"
          : "Loading…"
        : error === "unavailable"
          ? es
            ? "Este discurso ya no está disponible para ti."
            : "This talk is unavailable to you."
          : es
            ? "No se pudo cargar. Revisa tu conexión."
            : "Couldn’t load this page. Check your connection."}
      {error === "offline" && (
        <button className="return" onClick={() => location.reload()}>
          {es ? "Reintentar" : "Try again"}
        </button>
      )}
    </div>
  );
}

function dateLabel(time: number, language: Language) {
  return new Intl.DateTimeFormat(language, { dateStyle: "medium", timeStyle: "short" }).format(time);
}

function details(talk: Talk, es: boolean) {
  const owner = talk.role === "owner";
  const label = owner ? (es ? "Organizaste" : "Hosted") : es ? "Guardado" : "Saved";
  if (talk.status === "ended") return label;
  return label + " · " + (talk.status === "live" ? (es ? "En vivo" : "Live") : es ? "En pausa" : "Paused");
}

function TalkList({ talks, language }: { talks: Talk[]; language: Language }) {
  const es = language === "es";
  return (
    <>
      <div className="eyebrow">
        <BookOpen size={18} />
        {es ? "Transcripciones" : "Transcripts"}
      </div>
      <h1>{es ? "Mi biblioteca" : "My library"}</h1>
      {talks.length ? (
        <ul className="talk-list">
          {talks.map((talk) => (
            <li key={talk.code}>
              <a href={`/library/${talk.code}`}>
                <div className="talk-icon">
                  {talk.role === "owner" ? <Mic size={21} /> : <Bookmark size={21} />}
                </div>
                <span>
                  <strong>{talk.title}</strong>
                  <small>
                    {dateLabel(talk.startedAt, language)} · {details(talk, es)}
                  </small>
                </span>
                <ChevronRight size={20} />
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <div className="archive-notice panel">
          <h2>{es ? "Tu primer discurso" : "Your first talk"}</h2>
          <p>
            {es
              ? "Las reuniones que organices aparecerán aquí. Si estás escuchando, toca Guardar discurso durante la sesión."
              : "Talks you host appear here automatically. When listening, choose Save talk during a session."}
          </p>
          <a className="secondary compact" href="/">
            {es ? "Ir al inicio" : "Back home"}
            <ArrowUpRight />
          </a>
        </div>
      )}
    </>
  );
}

export function Library({ code }: { code?: string }) {
  const { isLoaded, userId } = useAuth();
  const [language, setLanguage] = useLanguage("en");
  const es = language === "es";
  return (
    <div className="workspace archive">
      <header className="site-header">
        <Brand />
        <nav>
          <LanguageMenu language={language} onChange={setLanguage} />
          {userId && <UserButton />}
        </nav>
      </header>
      <main>
        {!isLoaded ? (
          <Notice es={es} />
        ) : userId ? (
          <MyTalks key={userId} code={code} language={language} />
        ) : (
          <div className="archive-notice panel">
            <h1>{es ? "Mi biblioteca" : "My library"}</h1>
            <p>
              {es
                ? "Inicia sesión para leer los discursos que organizaste o guardaste."
                : "Sign in to read talks you hosted or saved."}
            </p>
            <SignInButton mode="modal" forceRedirectUrl={code ? `/library/${code}` : "/library"}>
              <button className="primary compact">{es ? "Iniciar sesión" : "Sign in"}</button>
            </SignInButton>
          </div>
        )}
      </main>
    </div>
  );
}

function MyTalks({ code, language }: { code?: string; language: Language }) {
  const { getToken } = useAuth();
  const es = language === "es";
  const [data, setData] = useState<LibraryData>();
  const [error, setError] = useState<Failure>();
  useEffect(() => {
    let stale = false;
    const api = libraryApi(getToken);
    const read = code ? api.read(code) : api.list();
    read
      .then((result) => {
        if (!stale) setData(result);
      })
      .catch((err) => {
        if (!stale) setError(failure(err));
      });
    return () => {
      stale = true;
    };
  }, [code, getToken]);
  return (
    <>
      {code && (
        <a className="library-back" href="/library">
          <ArrowLeft size={17} />
          {es ? "Mi biblioteca" : "My library"}
        </a>
      )}
      {!data ? (
        <Notice es={es} error={error} />
      ) : Array.isArray(data) ? (
        <TalkList talks={data} language={language} />
      ) : (
        <>
          <div className="talk-heading">
            <div>
              <h1>{data.talk.title}</h1>
              <p>
                {dateLabel(data.talk.startedAt, language)} · {details(data.talk, es)}
              </p>
            </div>
            <TalkActions transcript={data} es={es} />
          </div>
          {data.talk.status !== "ended" && (
            <a href={`/s/${code}`} className="text-link">
              {es ? "Seguir la sesión en vivo" : "Follow the live session"}
              <ArrowUpRight size={17} />
            </a>
          )}
          <TalkText language={language} captions={data.captions} />
        </>
      )}
    </>
  );
}

export function SharedTalk() {
  const [language, setLanguage] = useLanguage("en");
  const es = language === "es";
  const [data, setData] = useState<SharedTranscript>();
  const [error, setError] = useState<Failure>();
  useEffect(() => {
    let version = 0;
    function load() {
      const id = ++version;
      setData(undefined);
      setError(undefined);
      readShared(location.hash.slice(1))
        .then((result) => {
          if (id === version) setData(result);
        })
        .catch((err) => {
          if (id === version) setError(failure(err));
        });
    }
    load();
    window.addEventListener("hashchange", load);
    return () => {
      version++;
      window.removeEventListener("hashchange", load);
    };
  }, []);
  return (
    <div className="workspace archive">
      <header className="site-header">
        <Brand />
        <LanguageMenu language={language} onChange={setLanguage} />
      </header>
      <main>
        {!data ? (
          <Notice es={es} error={error} />
        ) : (
          <>
            <div className="eyebrow">
              <BookOpen size={18} />
              {es ? "Discurso compartido" : "Shared talk"}
            </div>
            <h1>{data.talk.title}</h1>
            <p>{dateLabel(data.talk.startedAt, language)}</p>
            <TalkText language={language} captions={data.captions} />
          </>
        )}
      </main>
    </div>
  );
}
