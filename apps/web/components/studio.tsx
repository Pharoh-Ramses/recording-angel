import {
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  Expand,
  ExternalLink,
  Link2,
  Maximize2,
  MicOff,
  Minimize2,
  Pause,
  Play,
  QrCode,
  Square,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { languages, type Session } from "@angel/protocol";
import type { HostApi } from "@/lib/api";
import { saveRehearsal } from "@/lib/demo-library";
import { openMicrophone, type Microphone } from "@/lib/microphone";
import { readerText } from "@/lib/reader-text";
import { useRoom } from "@/lib/use-room";
import { useScreenWakeLock } from "@/lib/use-screen-wake-lock";
import { AudioActivity, ListenerCount } from "./activity";
import { Brand, Modal } from "./common";
import { Captions, Status } from "./transcript";
import "./studio.css";

const screenMessages = {
  en: {
    blocked: "Keep your screen on so captions don’t stop.",
    retrying: "Trying to keep your screen on…",
    failed: "Screen may still lock. Check display settings.",
    restored: "Keeping your screen on.",
  },
  es: {
    blocked: "Mantén la pantalla activa para subtitular.",
    retrying: "Intentando mantener la pantalla activa…",
    failed: "Puede bloquearse. Revisa los ajustes de pantalla.",
    restored: "La pantalla se mantiene activa.",
  },
};

function SessionTitle({ title, es }: { title: string; es: boolean }) {
  const text = useRef<HTMLSpanElement>(null);
  const [clipped, setClipped] = useState(false);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    const element = text.current!;
    const observer = new ResizeObserver(() => {
      if (!open) setClipped(element.scrollHeight > element.clientHeight + 1);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [open]);

  return (
    <h1 dir="auto" title={title} aria-label={title}>
      <span id="session-title" ref={text} data-open={open}>
        {title}
      </span>
      {clipped && (
        <button
          type="button"
          aria-controls="session-title"
          aria-label={es ? "Título completo" : "Full session title"}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <ChevronDown size={18} />
        </button>
      )}
    </h1>
  );
}

type StudioProps = {
  session: Session;
  api: HostApi;
  es: boolean;
  mic: RefObject<Microphone | null>;
  level: RefObject<number>;
  setLevel: (value: number) => void;
  error: string;
  setError: (value: string) => void;
  interrupt: (message: string) => void;
  reconnecting: boolean;
  setReconnecting: (value: boolean) => void;
  onFinish: () => void;
};

export function Studio({
  session,
  api,
  es,
  mic,
  level,
  setLevel,
  error,
  setError,
  interrupt,
  reconnecting,
  setReconnecting,
  onFinish,
}: StudioProps) {
  const { code, demo, source, target, title } = session;
  const locale = es ? "es" : "en";
  const { room, connection } = useRoom(code, true);
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [dialog, setDialog] = useState<"share" | "end" | "code" | "link" | "translation" | null>(null);
  const captionLog = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState<"code" | "link" | null>(null);
  const copyTimer = useRef<number>(undefined);
  const copyField = useRef<HTMLTextAreaElement>(null);
  const [ended, setEnded] = useState(false);
  const [savedDemo, setSavedDemo] = useState(false);
  // A control request can succeed while the room socket reconnects. The next
  // snapshot or status event replaces the session object and takes precedence.
  const [confirmed, setConfirmed] = useState<{ snapshot: Session; status: Session["status"] }>();
  const snapshot = room?.session ?? session;
  const sessionStatus = confirmed?.snapshot === snapshot ? confirmed.status : snapshot.status;
  const finished = ended || connection === "missing" || sessionStatus === "ended";
  const paused = sessionStatus === "paused" || (!demo && !mic.current);
  const screenNotice = useScreenWakeLock(!demo && !paused && !finished);

  const url = new URL("/s/" + code, window.location.origin);
  const link = url.href;

  useEffect(() => () => window.clearTimeout(copyTimer.current), []);

  useEffect(() => {
    if (finished) {
      void mic.current?.stop();
      mic.current = null;
      return;
    }
    function confirmLeave(e: BeforeUnloadEvent) {
      e.preventDefault();
    }
    window.addEventListener("beforeunload", confirmLeave);
    return () => window.removeEventListener("beforeunload", confirmLeave);
  }, [mic, finished]);

  useEffect(() => {
    if (!demo && !mic.current && !finished && sessionStatus === "live" && error && !busy) {
      void api.command(code, "pause").catch(() => {});
    }
  }, [error, sessionStatus, busy, demo, code, finished, mic]);

  // End can finish a sample translation. The last socket update can arrive
  // on either side of the HTTP reply, so save from the settled room.
  useEffect(() => {
    if (!demo || !ended || savedDemo) return;
    if (connection === "online" && room?.session.status !== "ended") return;
    try {
      saveRehearsal(session, room?.captions.filter((line) => line[target]) ?? []);
      setSavedDemo(true);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not save this rehearsal.");
    }
  }, [demo, ended, savedDemo, connection, room, session, target, setError]);

  async function command(operation: "pause" | "resume" | "end") {
    setBusy(true);
    setError("");
    try {
      const startMic = operation === "resume" && !demo && !mic.current;
      if (startMic) {
        level.current = 0;
        mic.current = await openMicrophone(api, setLevel, interrupt, setReconnecting);
      } else if (operation !== "resume") {
        if (mic.current && !(await mic.current.stop())) return;
        mic.current = null;
      }
      const result = await api.command(code, operation);
      if (startMic) mic.current?.connect(result);
      if (operation === "end") {
        setEnded(true);
      } else {
        setConfirmed({ snapshot, status: result.status });
      }
    } catch (err) {
      await mic.current?.stop();
      mic.current = null;
      setError(err instanceof Error ? err.message : "Check your connection.");
    } finally {
      setBusy(false);
      setDialog(null);
    }
  }

  async function copy(kind: "code" | "link") {
    const value = kind === "code" ? code : link;
    setCopied(null);
    try {
      await navigator.clipboard.writeText(value);
      window.clearTimeout(copyTimer.current);
      setCopied(kind);
      copyTimer.current = window.setTimeout(() => setCopied(null), 2200);
    } catch {
      setDialog((current) => current ?? kind);
    }
  }

  const transcribing = connection === "online" && room?.transcribing;
  const compactWarning = screenNotice && room?.warning === "translation";
  const warning =
    room?.warning === "translation" ? (
      <>
        {es ? "Faltan algunas traducciones." : "Some translations are missing."}
        <span className="wide-label">
          {es
            ? " Los oyentes aún pueden leer los subtítulos originales."
            : " Listeners can still read the original captions."}
        </span>
      </>
    ) : (
      room?.warning && readerText[locale][room.warning]
    );
  const interruption =
    error ||
    (reconnecting &&
      (es
        ? "Reconectando el micrófono. El audio se guarda temporalmente en este dispositivo."
        : "Reconnecting the microphone. Audio is buffering on this device."));
  const activity = paused ? (
    <span className="paused-activity">
      {demo ? <Pause size={17} /> : <MicOff size={17} />}
      {es ? "Subtítulos en pausa" : "Captions paused"}
    </span>
  ) : (
    (connection === "online" || !demo) && (
      <AudioActivity level={level} es={es} demo={demo} transcribing={transcribing} />
    )
  );
  const listeners = connection === "online" && room && (
    <ListenerCount count={room.listeners} language={locale} announce={false} />
  );
  const shareTitle = es ? "Escanea para unirte" : "Scan to join";
  const qr = (
    <QRCodeSVG value={link} size={256} marginSize={4} fgColor="#112b46" level="M" title={shareTitle} />
  );
  const groupedCode = (
    <strong>
      {code.slice(0, 4)} {code.slice(4)}
    </strong>
  );
  const joinAt = (
    <span className="join-at">
      <span>{es ? "Únete en" : "Join at"} </span>
      <bdi>{url.host}</bdi>
    </span>
  );
  const copyCode = es ? "Copiar código" : "Copy code";
  const copyLink = es ? "Copiar enlace" : "Copy link";
  const codeCopied = es ? "Código copiado" : "Code copied";
  const linkCopied = es ? "Enlace copiado" : "Link copied";
  const openListener = es ? "Ver como oyente" : "Open listener view";
  const showQr = es ? "Mostrar código QR" : "Show QR code";
  const sizeLabel = expanded
    ? es
      ? "Restaurar vista"
      : "Restore layout"
    : es
      ? "Ampliar subtítulos"
      : "Expand captions";
  const endLabel = es ? "Finalizar sesión" : "End session";

  return (
    <div className={finished ? "workspace" : "workspace hosting"}>
      {(!expanded || finished) && (
        <header className="site-header">
          <Brand linked={finished} />
          {!finished && dialog !== "share" && listeners}
        </header>
      )}
      {finished ? (
        <main className="center panel">
          <Check size={36} />
          <h1>{es ? "Sesión finalizada" : "Session ended"}</h1>
          <p>
            {savedDemo
              ? es
                ? "La demostración se guardó solo en esta pestaña."
                : "This rehearsal is saved in this tab only."
              : demo
                ? es
                  ? "Ya no se comparten subtítulos."
                  : "Captions are no longer being shared."
                : es
                  ? "La transcripción se guardó en Mis reuniones."
                  : "Your transcript is on your dashboard."}
          </p>
          {session.stream && (
            <p>
              {es
                ? "Volveremos a transcribir el audio completo para preparar la versión final. Mientras tanto, puedes leer los subtítulos guardados."
                : "We’ll transcribe the full recording again for the final version. You can read the saved captions in the meantime."}
            </p>
          )}
          {(!demo || savedDemo) && (
            <a className="primary compact library-link" href={`/library/${code}`}>
              {es ? "Ver transcripción" : "View transcript"} <ArrowRight />
            </a>
          )}
          <button className="return" onClick={onFinish}>
            {es ? "Volver al inicio" : "Back home"}
          </button>
        </main>
      ) : (
        <main className="studio" data-expanded={expanded}>
          <div className="studio-head">
            <div className="studio-title">
              <Status status={paused ? "paused" : sessionStatus} {...{ connection, locale, demo }} />
              <SessionTitle title={title} es={es} />
              {expanded && (
                <div className="studio-audience">
                  {dialog !== "share" && listeners}
                  <button
                    className="icon show-qr"
                    aria-label={showQr}
                    title={showQr}
                    aria-haspopup="dialog"
                    onClick={() => setDialog("share")}
                  >
                    <QrCode />
                    <span>{es ? "Código QR" : "QR code"}</span>
                  </button>
                </div>
              )}
            </div>
            <div className="controls">
              <button
                className={paused ? "primary compact" : "secondary compact"}
                disabled={busy}
                onClick={() => command(paused ? "resume" : "pause")}
              >
                {paused ? <Play /> : <Pause />}
                {paused ? (es ? "Reanudar" : "Resume") : es ? "Pausar" : "Pause"}
              </button>
              <button
                className="secondary compact end-session"
                disabled={busy}
                onClick={() => setDialog("end")}
                aria-haspopup="dialog"
              >
                <Square />
                {endLabel}
              </button>
            </div>
          </div>
          {interruption && !dialog && <p role="alert">{interruption}</p>}
          <div className="studio-panels">
            <section
              className="panel preview"
              id="studio-captions"
              aria-label={es ? "Subtítulos" : "Captions"}
              data-paused={paused}
              data-compact-warning={compactWarning}
            >
              <div className="panel-title">
                <div className="source-heading">
                  <bdi lang={source}>{languages[source]}</bdi>
                  {dialog !== "share" && activity}
                </div>
                <div className="caption-tools">
                  <bdi lang={target}>{languages[target]}</bdi>
                  {compactWarning && (
                    <button
                      className="translation-gap"
                      type="button"
                      aria-haspopup="dialog"
                      onClick={() => setDialog("translation")}
                    >
                      {es ? "Faltan traducciones" : "Translation gaps"}
                    </button>
                  )}
                  <button
                    type="button"
                    className="icon"
                    aria-label={sizeLabel}
                    title={sizeLabel}
                    aria-controls="studio-captions"
                    onClick={() => setExpanded(!expanded)}
                  >
                    {expanded ? <Minimize2 /> : <Maximize2 />}
                  </button>
                </div>
              </div>
              <div className="screen-tip" data-status={screenNotice?.status}>
                <span role="status" id="screen-status">
                  {screenNotice && screenMessages[locale][screenNotice.status]}
                </span>
                {screenNotice?.dismiss && (
                  <button
                    type="button"
                    aria-describedby="screen-status"
                    onClick={() => {
                      screenNotice.dismiss?.();
                      captionLog.current?.focus({ preventScroll: true });
                    }}
                  >
                    {es ? "Entendido" : "Got it"}
                  </button>
                )}
                {(screenNotice?.retry || screenNotice?.status === "retrying") && (
                  <button
                    type="button"
                    aria-label={es ? "Reintentar mantener la pantalla activa" : "Retry keeping the screen on"}
                    aria-describedby="screen-status"
                    aria-disabled={!screenNotice.retry}
                    onClick={screenNotice.retry}
                  >
                    {es ? "Reintentar" : "Retry"}
                  </button>
                )}
              </div>
              <Captions
                logRef={captionLog}
                label={es ? "Subtítulos de la sesión" : "Session captions"}
                room={room}
                language={source}
                both
                locale={locale}
                paused={paused}
                host
                online={connection === "online"}
                warningText={warning}
              />
            </section>
            <aside className="panel share" aria-label={es ? "Compartir sesión" : "Share session"}>
              <div className="share-code">
                <button
                  className="expand"
                  onClick={() => setDialog("share")}
                  aria-haspopup="dialog"
                  aria-label={es ? "Escanea para unirte. Ampliar código QR" : "Scan to join. Enlarge QR code"}
                >
                  <span>
                    <span className="wide-label">{shareTitle}</span>
                    <span className="short-label">{es ? "Ampliar" : "Enlarge"}</span>
                    <Expand size={16} />
                  </span>
                  {qr}
                </button>
                <div className="join-code">
                  {copied === "code" ? <span className="join-at">{codeCopied}</span> : joinAt}
                  <button
                    className="copy-code"
                    title={copyCode}
                    aria-label={copyCode + " " + code.split("").join(" ")}
                    onClick={() => copy("code")}
                  >
                    {groupedCode}
                    {copied === "code" ? <Check size={16} /> : <Copy size={16} />}
                  </button>
                </div>
              </div>
              <button
                className={paused ? "secondary compact copy-link" : "primary compact copy-link"}
                onClick={() => copy("link")}
              >
                {copied === "link" ? <Check /> : <Link2 />}
                {copied === "link" ? (es ? "Copiado" : "Copied") : copyLink}
              </button>
              <span className="copy-feedback" role="status">
                {copied === "code" ? codeCopied : copied === "link" ? linkCopied : ""}
              </span>
              <a className="text-link" href={link} target="_blank" rel="noreferrer" aria-label={openListener}>
                <span className="wide-label">{openListener}</span>
                <span className="short-label">{es ? "Como oyente" : "Listener view"}</span>
                <ExternalLink size={15} />
              </a>
              {["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && (
                <p className="hint">
                  {es
                    ? "El enlace local solo funciona en este dispositivo."
                    : "This localhost link only works on this device."}
                </p>
              )}
            </aside>
          </div>
        </main>
      )}
      {!finished && dialog === "translation" && (
        <Modal title={es ? "Faltan traducciones" : "Translation gaps"} es={es} close={() => setDialog(null)}>
          <p>
            {es
              ? "Algunos subtítulos no se tradujeron. Puedes seguir hablando. Para leer los originales, los oyentes pueden elegir "
              : "Some captions weren’t translated. You can keep speaking. To read the originals, listeners can choose "}
            <bdi lang={source}>{languages[source]}</bdi>
            {es ? " en el menú de idiomas." : " in the language menu."}
          </p>
          <button type="button" className="secondary compact full" onClick={() => setDialog(null)}>
            {es ? "Listo" : "Done"}
          </button>
        </Modal>
      )}
      {!finished && dialog === "share" && (
        <Modal title={shareTitle} wide close={() => setDialog(null)} es={es}>
          {interruption && <p role="alert">{interruption}</p>}
          {warning && <p role="alert">{warning}</p>}
          <div className="share-code">
            {qr}
            <div className="join-code">
              {joinAt}
              {groupedCode}
            </div>
          </div>
          <div className="share-feedback">
            {listeners}
            {activity}
          </div>
        </Modal>
      )}
      {!finished && (dialog === "code" || dialog === "link") && (
        <Modal
          title={dialog === "code" ? copyCode : copyLink}
          es={es}
          close={() => setDialog(null)}
          initialFocus={copyField}
        >
          {interruption && <p role="alert">{interruption}</p>}
          <label>
            {es ? "Copia el texto seleccionado." : "Copy the selected text."}
            <textarea
              className="manual-copy"
              rows={dialog === "code" ? 1 : 2}
              ref={copyField}
              readOnly
              value={dialog === "code" ? code : link}
              onFocus={({ currentTarget }) => currentTarget.setSelectionRange(0, currentTarget.value.length)}
              onClick={({ currentTarget }) => currentTarget.select()}
            />
          </label>
          <button className="secondary compact full" onClick={() => setDialog(null)}>
            {es ? "Listo" : "Done"}
          </button>
        </Modal>
      )}
      {!finished && dialog === "end" && (
        <Modal
          title={es ? "¿Finalizar la sesión?" : "End this session?"}
          close={() => {
            if (!busy) setDialog(null);
          }}
          es={es}
        >
          {interruption && <p role="alert">{interruption}</p>}
          <p>
            {es
              ? "Los subtítulos se detendrán para todos y el enlace dejará de funcionar."
              : "Captions will stop for everyone and the join link will close."}
          </p>
          {!demo && (
            <p className="hint">
              {es
                ? "La transcripción quedará en Mis reuniones. Los oyentes que la guardaron tendrán acceso de lectura hasta que la elimines."
                : "The transcript will stay in My meetings. Listeners who saved it keep read-only access until you delete it."}
            </p>
          )}
          <button disabled={busy} className="danger full" onClick={() => command("end")}>
            {busy ? (es ? "Finalizando…" : "Ending…") : endLabel}
          </button>
          <button disabled={busy} className="return" onClick={() => setDialog(null)}>
            {es ? "Cancelar" : "Cancel"}
          </button>
        </Modal>
      )}
    </div>
  );
}
