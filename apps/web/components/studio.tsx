import { ArrowRight, Check, Copy, Expand, ExternalLink, Mic, Pause, Play, Square, Users } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState, type RefObject } from "react";
import type { Session } from "@angel/protocol";
import type { HostApi } from "@/lib/api";
import { saveRehearsal } from "@/lib/demo-library";
import { openMicrophone, type Microphone } from "@/lib/microphone";
import { useRoom } from "@/lib/use-room";
import { Brand, languages, Modal } from "./common";
import { Captions, Status } from "./transcript";

type StudioProps = {
  session: Session;
  api: HostApi;
  es: boolean;
  mic: RefObject<Microphone | null>;
  meter: RefObject<HTMLMeterElement | null>;
  setLevel: (value: number) => void;
  error: string;
  setError: (value: string) => void;
  interrupt: (message: string) => void;
  onFinish: () => void;
};

export function Studio({
  session,
  api,
  es,
  mic,
  meter,
  setLevel,
  error,
  setError,
  interrupt,
  onFinish,
}: StudioProps) {
  const { code, demo, source, title } = session;
  const { room, connection } = useRoom(code, true);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<"share" | "end" | null>(null);
  const [copied, setCopied] = useState(false);
  const [ended, setEnded] = useState(false);
  const [savedDemo, setSavedDemo] = useState(false);
  const sessionStatus = room?.session.status ?? session.status;
  const finished = ended || connection === "missing" || sessionStatus === "ended";
  const paused = sessionStatus === "paused" || (!demo && !mic.current);
  const target = source === "en" ? "es" : "en";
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

  async function command(operation: "pause" | "resume" | "end") {
    setBusy(true);
    setError("");
    try {
      if (operation === "resume") {
        if (!demo) mic.current = await openMicrophone(api, setLevel, interrupt);
        await api.command(code, operation);
        mic.current?.connect(code);
      } else {
        await mic.current?.stop();
        mic.current = null;
        await api.command(code, operation);
        if (operation === "end") {
          setEnded(true);
          if (demo) {
            saveRehearsal(session, room?.captions ?? []);
            setSavedDemo(true);
          }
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
        {!finished && (
          <span className="count">
            <Users size={18} />
            {room?.listeners ?? 0} {es ? "en línea" : room?.listeners === 1 ? "listener" : "listeners"}
          </span>
        )}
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
                  ? "La transcripción se guardó en Mis discursos."
                  : "Your transcript is on your dashboard."}
          </p>
          {(!demo || savedDemo) && (
            <a className="primary compact library-link" href={`/library/${code}`}>
              {es ? "Ver discurso" : "View talk"} <ArrowRight />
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
              <Status status={paused ? "paused" : sessionStatus} {...{ connection, es, demo }} />
              <h1>{title}</h1>
            </div>
            <div className="controls">
              {!demo && !paused && (
                <span className="meter">
                  <Mic size={20} />
                  <meter aria-label={es ? "Volumen" : "Input level"} ref={meter} />
                </span>
              )}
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
          {error && <p role="alert">{error}</p>}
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
                  {languages[source]} <ArrowRight size={16} /> {languages[target]}
                </span>
                {demo && <small>{es ? "Texto de ejemplo" : "Sample captions"}</small>}
              </div>
              <Captions captions={room?.captions || []} language={target} both size={24} es={es} />
            </section>
          </div>
        </main>
      )}
      {!finished && dialog === "share" && (
        <Modal title={shareTitle} wide close={() => setDialog(null)} es={es}>
          {shareCode}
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
          <p>
            {es
              ? "Los subtítulos se detendrán para todos y el enlace dejará de funcionar."
              : "Captions will stop for everyone and the join link will close."}
          </p>
          {!demo && (
            <p className="hint">
              {es
                ? "Tú y quienes guardaron el discurso podrán leer la transcripción hasta que la elimines."
                : "You and readers who saved this talk can revisit the transcript until you delete it."}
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
