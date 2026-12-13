"use client";

import { SignInButton, UserButton, useAuth, useClerk } from "@clerk/nextjs";
import { ArrowRight, BookOpen, CircleHelp, Mic, QrCode, Radio, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { sessionCode, type Session, type Language } from "@angel/protocol";
import { ApiError, hostApi, type GetToken } from "@/lib/api";
import { openMicrophone, type Microphone } from "@/lib/microphone";
import { Brand, languages, LanguageMenu, Modal, useLanguage } from "./common";
import { Studio } from "./studio";

type Access =
  | { mode: "demo" | "unconfigured" }
  | { mode: "clerk"; getToken: GetToken; userId: string | null | undefined; signIn: () => void };

export function ClerkHome() {
  const { userId, getToken } = useAuth();
  const clerk = useClerk();
  return (
    <Home
      mode="clerk"
      getToken={getToken}
      userId={userId}
      signIn={() => clerk.openSignIn({ forceRedirectUrl: "/?host", signUpForceRedirectUrl: "/?host" })}
    />
  );
}

export function Home(access: Access) {
  const [language, setLanguage] = useLanguage("en");
  const es = language === "es";
  const [dialog, setDialog] = useState<"start" | "help" | "join" | null>(null);
  const [session, setSession] = useState<Session>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const meter = useRef<HTMLMeterElement>(null);
  const signedIn = access.mode === "clerk" && !!access.userId;
  const [resumeCode, setResumeCode] = useState("");
  const mic = useRef<Microphone | null>(null);
  const demo = access.mode === "demo";
  const api = hostApi(access.mode === "clerk" ? access.getToken : async () => (demo ? "demo" : null));
  const key = "host:" + (access.mode === "clerk" ? access.userId : access.mode);

  useEffect(() => {
    setResumeCode(sessionStorage.getItem(key) || "");
    if ((signedIn || demo) && new URLSearchParams(window.location.search).has("host")) {
      setDialog("start");
      history.replaceState(null, "", "/");
    }
  }, [key, signedIn, demo]);

  useEffect(
    () => () => {
      void mic.current?.stop();
    },
    [],
  );

  function close() {
    if (busy) return;
    setDialog(null);
    setError("");
  }

  function setLevel(value: number) {
    if (meter.current) meter.current.value = value;
  }

  function interrupt(message: string) {
    setError(message);
    mic.current = null;
  }

  async function start(title: string, source: Language, resume = false) {
    setBusy(true);
    setError("");
    try {
      if (!resume && !demo) mic.current = await openMicrophone(api, setLevel, interrupt);
      const started = resume ? await api.command(resumeCode, "pause") : await api.create(title, source);
      sessionStorage.setItem(key, started.code);
      setSession(started);
      setDialog(null);
      mic.current?.connect(started.code);
    } catch (err) {
      await mic.current?.stop();
      mic.current = null;
      if (resume && err instanceof ApiError && [404, 409].includes(err.status)) {
        sessionStorage.removeItem(key);
        setResumeCode("");
      }
      setError(err instanceof Error ? err.message : "Unable to start this session.");
    } finally {
      setBusy(false);
    }
  }

  if (session)
    return (
      <Studio
        {...{ session, api, mic, meter, setLevel, error, setError, interrupt, es }}
        onFinish={() => {
          sessionStorage.removeItem(key);
          setResumeCode("");
          setSession(undefined);
          setError("");
        }}
      />
    );

  const startLabel = es ? "Crear una sesión" : "Start a session";
  const joinLabel = es ? "Unirse a una sesión" : "Join a session";
  const helpLabel = es ? "Cómo funciona" : "How it works";
  return (
    <div className="landing">
      <header className="site-header">
        <Brand />
        <nav className={signedIn || demo ? "signed-in" : undefined}>
          <button className="help" onClick={() => setDialog("help")} aria-label={helpLabel}>
            <CircleHelp size={19} />
            <span>{helpLabel}</span>
          </button>
          <LanguageMenu language={language} onChange={setLanguage} />
          {(signedIn || demo) && (
            <a
              className="secondary compact library-link"
              href="/library"
              aria-label={es ? "Mis discursos" : "Dashboard"}
            >
              <BookOpen />
              <span>{es ? "Mis discursos" : "Dashboard"}</span>
            </a>
          )}
          {access.mode === "clerk" &&
            (access.userId ? (
              <UserButton />
            ) : (
              <SignInButton mode="modal">
                <button className="secondary compact">{es ? "Acceder" : "Sign in"}</button>
              </SignInButton>
            ))}
        </nav>
      </header>
      <main className="hero">
        <div className="eyebrow">
          <Wave />
          {es ? "Traducción en vivo" : "Live translation"}
        </div>
        <h1>
          {es ? "Sigue la reunión" : "Follow along in"}
          <br />
          <em>{es ? "en tu idioma." : "your language."}</em>
        </h1>
        <p>
          {es
            ? "Subtítulos y traducciones en vivo para las reuniones de la Iglesia, en tu teléfono."
            : "Live captions and translations for church meetings, right on your phone."}
        </p>
        <div className="actions">
          <button
            className="primary"
            onClick={() => {
              if (access.mode === "clerk" && !access.userId) access.signIn();
              else setDialog("start");
            }}
          >
            <Mic />
            {startLabel}
          </button>
          <button className="secondary" onClick={() => setDialog("join")}>
            <QrCode />
            {joinLabel}
          </button>
        </div>
      </main>
      {dialog === "join" && <Join {...{ es, close }} title={joinLabel} />}
      {dialog === "help" && (
        <Modal title={helpLabel} {...{ es, close }}>
          <div className="guide">
            <Mic />
            <div>
              <strong>{es ? "Para el anfitrión" : "For hosts"}</strong>
              <p>
                {es
                  ? "Accede a tu cuenta, elige el idioma del orador y permite el acceso al micrófono."
                  : "Sign in, choose the speaker’s language and allow microphone access."}
              </p>
            </div>
            <QrCode />
            <div>
              <strong>{es ? "Comparte el código" : "Share the code"}</strong>
              <p>
                {es
                  ? "Escanea el código QR con la cámara o introduce el código de la sesión. No necesitas una cuenta."
                  : "Scan the QR code with your camera or enter the session code. No account needed to join."}
              </p>
            </div>
            <Users />
            <div>
              <strong>{es ? "Lee a tu ritmo" : "Follow along"}</strong>
              <p>
                {es
                  ? "Lee en español, inglés o ambos. Para volver a leer el discurso, inicia sesión y guárdalo durante la reunión."
                  : "Read in English, Spanish or both. To revisit a talk, sign in and save it during the meeting."}
              </p>
            </div>
          </div>
          <button className="primary full" onClick={close}>
            {es ? "Entendido" : "Got it"}
          </button>
        </Modal>
      )}
      {dialog === "start" && (
        <Modal title={startLabel} {...{ es, close }}>
          {access.mode === "unconfigured" ? (
            <p>
              {es ? "Falta configurar el acceso para anfitriones." : "Host sign-in has not been set up yet."}
            </p>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const fields = new FormData(e.currentTarget);
                void start(String(fields.get("title")).trim(), fields.get("source") === "es" ? "es" : "en");
              }}
            >
              <label>
                {es ? "Nombre de la reunión" : "Meeting name"}
                <input
                  name="title"
                  required
                  pattern=".*\S.*"
                  maxLength={80}
                  defaultValue={es ? "Conferencia de estaca" : "Stake Conference"}
                />
              </label>
              <label>
                {es ? "Idioma del orador" : "Speaker’s language"}
                <select name="source">
                  <option value="en">
                    {languages.en} → {languages.es}
                  </option>
                  <option value="es">
                    {languages.es} → {languages.en}
                  </option>
                </select>
              </label>
              <p className="hint">
                {demo
                  ? es
                    ? "Esta demostración usa subtítulos de ejemplo. El micrófono permanecerá apagado."
                    : "This demo uses sample captions. Your microphone stays off."
                  : es
                    ? "Pide permiso al orador. Groq procesa el audio. Al terminar, podemos enviar la transcripción a Grok de xAI para crear el título, resumir el discurso y separar los párrafos. Guardamos el texto en ambos idiomas hasta que lo elimines. Quien tenga el código puede leer y guardar el discurso durante la sesión."
                    : "Get the speaker’s permission. Groq processes audio. After the session, we may send the transcript to xAI’s Grok for a title, summary and paragraph breaks. We keep the bilingual text until you delete it. Anyone with the code can read and save the talk during the session."}
              </p>
              {error && <p role="alert">{error}</p>}
              <button disabled={busy} className="primary full">
                <Radio />
                {busy
                  ? es
                    ? "Iniciando…"
                    : "Starting…"
                  : demo
                    ? es
                      ? "Iniciar demostración"
                      : "Start demo"
                    : es
                      ? "Activar micrófono"
                      : "Go live"}
              </button>
              {resumeCode && (
                <button
                  type="button"
                  disabled={busy}
                  className="return"
                  onClick={() => start("", "en", true)}
                >
                  {es ? "Volver a" : "Return to"} {resumeCode}
                </button>
              )}
            </form>
          )}
        </Modal>
      )}
    </div>
  );
}

function Join({ es, close, title }: { es: boolean; close: () => void; title: string }) {
  const [code, setCode] = useState("");
  const router = useRouter();
  return (
    <Modal {...{ title, es, close }}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (sessionCode.safeParse(code).success) router.push("/s/" + code);
        }}
      >
        <label>
          {es ? "Código de la sesión" : "Session code"}
          <input
            autoFocus
            className="code"
            value={code}
            placeholder="ABCD 1234"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) =>
              setCode(
                e.target.value
                  .toUpperCase()
                  .replace(/[^A-Z0-9]/g, "")
                  .slice(0, 8),
              )
            }
          />
        </label>
        <p className="hint">
          {es
            ? "Pide el código al anfitrión o escanea su código QR con la cámara. No necesitas una cuenta."
            : "Enter the host’s code or scan their QR code with your phone’s camera. No account needed."}
        </p>
        <button disabled={code.length !== 8} className="primary full">
          {es ? "Unirse" : "Join session"}
          <ArrowRight />
        </button>
      </form>
    </Modal>
  );
}

function Wave() {
  return (
    <svg
      width="39"
      height="25"
      viewBox="0 0 39 25"
      stroke="currentColor"
      strokeWidth="2.6"
      strokeLinecap="round"
      aria-hidden="true"
    >
      {[4, 10, 18, 9, 23, 15, 7, 12, 4].map((h, i) => (
        <path key={i} d={`M${2 + i * 4.3} ${(25 - h) / 2}v${h}`} />
      ))}
    </svg>
  );
}
