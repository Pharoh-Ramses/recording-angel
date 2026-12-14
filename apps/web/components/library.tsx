"use client";

import { SignInButton, UserButton, useAuth } from "@clerk/nextjs";
import { ArrowLeft } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Language, SharedTranscript, Talk, Transcript } from "@angel/protocol";
import { ApiError, libraryApi, readShared, type LibraryClient } from "@/lib/api";
import { demoLibrary } from "@/lib/demo-library";
import { Brand, LanguageMenu, useLanguage } from "./common";
import { Dashboard } from "./dashboard";
import { SharedArticle, TalkView } from "./talk";
import "./archive.css";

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
            ? "Esta transcripción ya no está disponible para ti."
            : "This transcript is unavailable to you."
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

export function Library({ code }: { code?: string }) {
  if (process.env.NEXT_PUBLIC_DEMO_MODE === "true") {
    return <Archive code={code} api={demoLibrary} loaded />;
  }
  return <AccountLibrary code={code} />;
}

function AccountLibrary({ code }: { code?: string }) {
  const { isLoaded, userId, getToken } = useAuth();
  const api = useMemo(() => libraryApi(getToken), [getToken]);
  return <Archive key={userId} code={code} api={userId ? api : undefined} loaded={isLoaded} />;
}

function Archive({ code, api, loaded }: { code?: string; api?: LibraryClient; loaded: boolean }) {
  const [language, setLanguage] = useLanguage("en");
  const es = language === "es";
  const demo = api === demoLibrary;
  return (
    <div className="workspace archive">
      <header className="site-header">
        <Brand />
        <nav>
          <LanguageMenu language={language} onChange={setLanguage} />
          {api && !demo && <UserButton />}
        </nav>
      </header>
      <main>
        {demo && (
          <p className="demo-note">
            {es
              ? "Demostración · Los cambios solo se guardan en esta pestaña"
              : "Demo · Changes are saved in this tab only"}
          </p>
        )}
        {!loaded ? (
          <Notice es={es} />
        ) : api ? (
          <MyTalks code={code} language={language} api={api} />
        ) : (
          <div className="archive-notice panel">
            <h1>{es ? "Mis reuniones" : "My meetings"}</h1>
            <p>
              {es
                ? "Inicia sesión para leer las transcripciones de tus reuniones."
                : "Sign in to read transcripts from meetings you hosted or saved."}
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

function MyTalks({ code, language, api }: { code?: string; language: Language; api: LibraryClient }) {
  const es = language === "es";
  const [data, setData] = useState<LibraryData>();
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState<Failure>();
  useEffect(() => {
    let stale = false;
    let timer: number;
    async function load() {
      try {
        const result = await (code ? api.read(code) : api.list());
        if (stale) return;
        setData(result);
        setError(undefined);
        const talks = Array.isArray(result) ? result : [result.talk];
        if (talks.some((talk) => talk.formatting === "pending" || talk.status !== "ended")) {
          timer = window.setTimeout(load, 4000);
        }
      } catch (err) {
        if (!stale) setError(failure(err));
      }
    }
    void load();
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [code, api, refresh]);

  return (
    <>
      {code && (
        <a className="library-back" href="/library">
          <ArrowLeft size={17} />
          {es ? "Mis reuniones" : "My meetings"}
        </a>
      )}
      {!data || error ? (
        <Notice es={es} error={error} />
      ) : Array.isArray(data) ? (
        <Dashboard talks={data} language={language} />
      ) : (
        <TalkView
          transcript={data}
          language={language}
          api={api}
          onSave={setData}
          onRetry={() => setRefresh((i) => i + 1)}
        />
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
        {!data ? <Notice es={es} error={error} /> : <SharedArticle language={language} transcript={data} />}
      </main>
    </div>
  );
}
