import { ArrowRight, Check, Copy, Expand, ExternalLink, Pause, Play, Square } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState, type RefObject } from "react";
import { languages, type Session } from "@angel/protocol";
import type { HostApi } from "@/lib/api";
import { saveRehearsal } from "@/lib/demo-library";
import { openMicrophone, type Microphone } from "@/lib/microphone";
import { readerText } from "@/lib/reader-text";
import { useRoom } from "@/lib/use-room";
import { AudioActivity, ListenerCount } from "./activity";
import { Brand, Modal } from "./common";
import { Captions, Status } from "./transcript";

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
  const [dialog, setDialog] = useState<"share" | "end" | null>(null);
  const [copied, setCopied] = useState(false);
  const [ended, setEnded] = useState(false);
  const [savedDemo, setSavedDemo] = useState(false);
  const sessionStatus = room?.session.status ?? session.status;
  const finished = ended || connection === "missing" || sessionStatus === "ended";
  const paused = sessionStatus === "paused" || (!demo && !mic.current);

  const url = new URL("/s/" + code, window.location.origin);
  const link = url.href;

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
      if (operation === "resume") {
        if (!demo) {
          level.current = 0;
          mic.current = await openMicrophone(api, setLevel, interrupt, setReconnecting);
        }
        const resumed = await api.command(code, operation);
        mic.current?.connect(resumed);
      } else {
        if (mic.current && !(await mic.current.stop())) return;
        mic.current = null;
        await api.command(code, operation);
        if (operation === "end") {
          setEnded(true);
        }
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

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      window.prompt(es ? "Copia el enlace" : "Copy the link", link);
    }
  }

  const transcribing = connection === "online" && room?.transcribing;
  const interruption =
    error ||
    (reconnecting &&
      (es
        ? "Reconectando el micrófono. El audio se guarda temporalmente en este dispositivo."
        : "Reconnecting the microphone. Audio is buffering on this device."));
  const activity = !paused && (connection === "online" || !demo) && (
    <AudioActivity level={level} es={es} demo={demo} transcribing={transcribing} />
  );
  const listeners = connection === "online" && room && (
    <ListenerCount count={room.listeners} language={locale} />
  );
  const shareTitle = es ? "Escanea para unirte" : "Scan to join";
  const shareCode = (
    <div className="share-code">
      <QRCodeSVG value={link} size={256} marginSize={4} fgColor="#112b46" level="M" title={shareTitle} />
      <strong>
        {code.slice(0, 4)} {code.slice(4)}
      </strong>
    </div>
  );
  const endLabel = es ? "Finalizar sesión" : "End session";

  return (
    <div className="workspace">
      <header className="site-header">
        <Brand />
        {!finished && listeners}
      </header>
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
        <main className="studio">
          <div className="studio-head">
            <div>
              <Status status={paused ? "paused" : sessionStatus} {...{ connection, locale, demo }} />
              <h1 dir="auto">{title}</h1>
            </div>
            <div className="controls">
              <button
                className="secondary compact"
                disabled={busy}
                onClick={() => command(paused ? "resume" : "pause")}
              >
                {paused ? <Play /> : <Pause />}
                {paused ? (es ? "Reanudar" : "Resume") : es ? "Pausar" : "Pause"}
              </button>
              <button className="danger compact" disabled={busy} onClick={() => setDialog("end")}>
                <Square />
                {endLabel}
              </button>
            </div>
          </div>
          {interruption && !dialog && <p role="alert">{interruption}</p>}
          <div className="studio-panels">
            <aside className="panel share">
              <button className="expand" onClick={() => setDialog("share")}>
                {shareTitle}
                <Expand size={17} />
              </button>
              {shareCode}
              <button className="secondary compact full" onClick={copy}>
                {copied ? <Check /> : <Copy />}
                {copied ? (es ? "Copiado" : "Copied") : es ? "Copiar enlace" : "Copy link"}
              </button>
              <a className="text-link" href={link} target="_blank" rel="noreferrer">
                {es ? "Ver como oyente" : "Open listener view"}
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
            <section className="panel preview">
              <div className="panel-title">
                <span>
                  <bdi lang={source}>{languages[source]}</bdi> <ArrowRight size={16} />{" "}
                  <bdi lang={target}>{languages[target]}</bdi>
                </span>
                {dialog !== "share" && activity}
              </div>
              <Captions room={room} language={source} both size={24} locale={locale} paused={paused} />
            </section>
          </div>
        </main>
      )}
      {!finished && dialog === "share" && (
        <Modal title={shareTitle} wide close={() => setDialog(null)} es={es}>
          {interruption && <p role="alert">{interruption}</p>}
          {room?.warning && <p role="alert">{readerText[locale][room.warning]}</p>}
          {shareCode}
          <div className="share-feedback">
            {listeners}
            {activity}
          </div>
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
                ? "Tú y quienes guardaron la transcripción podrán leerla hasta que la elimines."
                : "You and anyone who saved the transcript can read it until you delete it."}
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
