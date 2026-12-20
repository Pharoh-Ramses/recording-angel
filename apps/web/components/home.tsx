"use client";

import { SignInButton, UserButton, useAuth, useClerk } from "@clerk/nextjs";
import { ArrowRight, ArrowRightLeft, BookOpen, CircleHelp, Mic, QrCode, Radio, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  sessionCode,
  languageCodes,
  languages,
  language as languageCode,
  type Session,
  type LanguagePair,
} from "@angel/protocol";
import { ApiError, hostApi, type GetToken } from "@/lib/api";
import { openMicrophone, type Microphone } from "@/lib/microphone";
import { Brand, LanguageMenu, Modal, useLanguage } from "./common";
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
  const [reconnecting, setReconnecting] = useState(false);
  const [error, setError] = useState("");
  const level = useRef(0);
  const signedIn = access.mode === "clerk" && !!access.userId;
  const [resumeCode, setResumeCode] = useState("");
  const mic = useRef<Microphone | null>(null);
  const demo = access.mode === "demo";
  const api = hostApi(access.mode === "clerk" ? access.getToken : async () => (demo ? "demo" : null), demo);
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
    level.current = Math.max(value, level.current);
  }

  function interrupt(message: string) {
    setError(message);
    mic.current = null;
  }

  async function start(meeting?: LanguagePair & { title: string }) {
    setBusy(true);
    setError("");
    try {
      if (meeting && !demo) {
        level.current = 0;
        mic.current = await openMicrophone(api, setLevel, interrupt, setReconnecting);
      }
      const started = meeting
        ? await api.create(meeting.title, meeting.source, meeting.target)
        : await api.command(resumeCode, "pause");
      sessionStorage.setItem(key, started.code);
      setSession(started);
      setDialog(null);
      mic.current?.connect(started);
    } catch (err) {
      await mic.current?.stop();
      mic.current = null;
      if (!meeting && err instanceof ApiError && [404, 409].includes(err.status)) {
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
        {...{ session, api, mic, level, setLevel, error, setError, interrupt, es }}
        {...{ reconnecting, setReconnecting }}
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
              aria-label={es ? "Mis reuniones" : "Dashboard"}
            >
              <BookOpen />
              <span>{es ? "Mis reuniones" : "Dashboard"}</span>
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
            ? "Comparte un enlace para que todos puedan leer los subtítulos en vivo en su idioma."
            : "Share one link for live meeting captions in two languages. Anyone can join from their phone."}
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
        <div className="policy-links">
          <a href="/privacy">{es ? "Política de privacidad" : "Privacy policy"}</a>
          <a href="/terms">{es ? "Términos de servicio" : "Terms of service"}</a>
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
                  ? "Accede a tu cuenta, elige los dos idiomas y permite el acceso al micrófono."
                  : "Sign in, choose the spoken and translated languages, then allow microphone access."}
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
                  ? "Lee el original, la traducción o ambos. Inicia sesión para guardar la transcripción durante la reunión."
                  : "Read the original, the translation or both. Sign in during the meeting to save a transcript."}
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
            <SessionForm es={es} start={start} busy={busy}>
              {demo ? (
                <p className="hint">
                  {es
                    ? "Esta demostración usa subtítulos de ejemplo. El micrófono permanecerá apagado."
                    : "This demo uses sample captions. Your microphone stays off."}
                </p>
              ) : (
                <>
                  <p className="hint" id="recording-notice">
                    {es
                      ? "Pide permiso a quienes participen. Con Grok activado, grabamos todo el audio, incluidos los silencios. Grok de xAI transcribe y traduce la sesión en vivo y de nuevo al terminar. Sin Grok, Groq transcribe y traduce fragmentos cortos y no guardamos el audio."
                      : "Get everyone’s permission before going live. With Grok enabled, we record all audio, including silence. xAI’s Grok transcribes and translates the session live and again after it ends. Without Grok, Groq transcribes and translates short clips and we don’t store audio."}
                  </p>
                  <p className="hint" id="retention-notice">
                    {es
                      ? "Borramos la grabación al guardar el texto final. Si falla el procesamiento, la grabación caduca 24 horas después de la sesión. Si el servicio está apagado, la borramos al reiniciarlo. Durante la sesión, cualquiera con el código puede leer y guardar el texto en ambos idiomas. Lo conservamos hasta que lo elimines."
                      : "We delete our recording once we save the final text. If processing fails, the recording expires 24 hours after the session ends. If offline, we delete it on restart. Anyone with the code can read and save the bilingual transcript during the session. We keep it until you delete it."}
                  </p>
                </>
              )}
              {error && <p role="alert">{error}</p>}
              <button
                disabled={busy}
                className="primary full"
                aria-describedby={demo ? undefined : "recording-notice retention-notice"}
              >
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
                <button type="button" disabled={busy} className="return" onClick={() => start()}>
                  {es ? "Volver a" : "Return to"} {resumeCode}
                </button>
              )}
            </SessionForm>
          )}
        </Modal>
      )}
    </div>
  );
}

function SessionForm({
  es,
  start,
  busy,
  children,
}: {
  es: boolean;
  start: (meeting: LanguagePair & { title: string }) => void;
  busy: boolean;
  children: React.ReactNode;
}) {
  const [{ source, target }, setPair] = useState<LanguagePair>(
    es ? { source: "es", target: "en" } : { source: "en", target: "es" },
  );
  function swap() {
    setPair({ source: target, target: source });
  }
  function selector(field: keyof LanguagePair, label: string) {
    const value = field === "source" ? source : target;
    return (
      <label>
        {label}
        <select
          name={field}
          disabled={busy}
          value={value}
          onChange={(event) => {
            const next = languageCode.parse(event.currentTarget.value);
            if (next === value) return;
            if (next === source || next === target) swap();
            else setPair({ source, target, [field]: next });
          }}
        >
          {languageCodes.map((code) => (
            <option key={code} lang={code} value={code}>
              {languages[code]}
            </option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const name = String(new FormData(event.currentTarget).get("title")).trim();
        const stamp = new Intl.DateTimeFormat(es ? "es" : "en", {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        }).format(new Date());
        start({ title: name || (es ? "Reunión" : "Meeting") + " · " + stamp, source, target });
      }}
    >
      <label>
        {es ? "Nombre de la reunión" : "Meeting name"}
        <input
          name="title"
          maxLength={80}
          autoComplete="off"
          disabled={busy}
          placeholder={es ? "Opcional" : "Optional"}
        />
      </label>
      <div className="language-pair">
        {selector("source", es ? "Idioma hablado" : "Spoken language")}
        <button
          className="icon"
          type="button"
          disabled={busy}
          aria-label={es ? "Intercambiar idiomas" : "Swap languages"}
          onClick={swap}
        >
          <ArrowRightLeft />
        </button>
        {selector("target", es ? "Traducir a" : "Translate to")}
      </div>
      {children}
    </form>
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
