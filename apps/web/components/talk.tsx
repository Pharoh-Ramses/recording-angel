"use client";

import { useAuth } from "@clerk/nextjs";
import type { Caption, Language, Transcript } from "@angel/protocol";
import { Check, Copy, Link2, Share2, Trash2 } from "lucide-react";
import { useState } from "react";
import { libraryApi } from "@/lib/api";
import { Modal } from "./common";

export function TalkText({ language, captions }: { language: Language; captions: Caption[] }) {
  const [both, setBoth] = useState(false);
  const es = language === "es";
  const other = es ? "en" : "es";
  return (
    <article className="panel talk-text" aria-label={es ? "Transcripción" : "Transcript"}>
      <div className="reader-controls">
        <button className="toggle" aria-pressed={both} onClick={() => setBoth(!both)}>
          <span>{both && <Check size={15} />}</span>
          {es ? "Ambos idiomas" : "Both languages"}
        </button>
        <small>{es ? "Traducción automática" : "Automatic translation"}</small>
      </div>
      {captions.length === 0 && (
        <p className="hint">
          {es ? "No hay subtítulos en esta transcripción." : "This transcript has no captions."}
        </p>
      )}
      {captions.map((caption) => (
        <div className="phrase" key={caption.id}>
          <p lang={language}>{caption[language]}</p>
          {both && <p lang={other}>{caption[other]}</p>}
        </div>
      ))}
    </article>
  );
}

export function TalkActions({ transcript, es }: { transcript: Transcript; es: boolean }) {
  const { getToken } = useAuth();
  const { code, role, status } = transcript.talk;
  const owner = role === "owner";
  const [dialog, setDialog] = useState<"share" | "remove" | null>(null);
  const [token, setToken] = useState(transcript.shareToken);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  if (owner && status !== "ended") return null;
  const shareLabel = es ? "Compartir" : "Share";
  const removeLabel = owner
    ? es
      ? "Eliminar discurso"
      : "Delete talk"
    : es
      ? "Quitar de mi biblioteca"
      : "Remove from library";
  const link = token ? new URL("/share#" + token, window.location.origin).href : "";
  function close() {
    if (busy) return;
    setError("");
    setCopied(false);
    setDialog(null);
  }
  async function change(action: "share" | "revoke" | "remove" | "copy") {
    const api = libraryApi(getToken);
    setBusy(true);
    setError("");
    setCopied(false);
    try {
      if (action === "share") setToken(await api.share(code));
      if (action === "revoke") {
        await api.revoke(code);
        setToken(null);
      }
      if (action === "remove") {
        await api.remove(code);
        window.location.replace("/library");
      }
      if (action === "copy") {
        await navigator.clipboard.writeText(link);
        setCopied(true);
      }
    } catch {
      setError(
        action === "copy"
          ? es
            ? "Selecciona el enlace y cópialo."
            : "Select the link and copy it manually."
          : es
            ? "No se pudo guardar el cambio. Vuelve a intentarlo."
            : "Couldn’t save the change. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="talk-actions">
      {owner && (
        <button className="primary compact" onClick={() => setDialog("share")}>
          <Share2 />
          {shareLabel}
        </button>
      )}
      <button
        className={owner ? "icon" : "secondary compact"}
        onClick={() => setDialog("remove")}
        aria-label={removeLabel}
        title={removeLabel}
      >
        <Trash2 />
        {!owner && removeLabel}
      </button>
      {dialog === "share" && (
        <Modal es={es} title={es ? "Compartir discurso" : "Share talk"} close={close}>
          <p>
            {es
              ? "Cualquier persona con el enlace puede leer la transcripción sin una cuenta. Puedes desactivar el enlace cuando quieras."
              : "Anyone with the link can read the transcript without an account. You can turn off the link at any time."}
          </p>
          {error && <p role="alert">{error}</p>}
          {token ? (
            <>
              <input
                readOnly
                aria-label={es ? "Enlace de lectura" : "Read-only link"}
                value={link}
                onFocus={(e) => e.target.select()}
              />
              <button className="primary full" disabled={busy} onClick={() => change("copy")}>
                {copied ? <Check /> : <Copy />}
                {copied ? (es ? "Copiado" : "Copied") : es ? "Copiar enlace" : "Copy link"}
              </button>
              <button className="return" disabled={busy} onClick={() => change("revoke")}>
                {es ? "Desactivar enlace" : "Revoke link"}
              </button>
              <p className="hint">
                {es
                  ? "Quienes guardaron el discurso durante la sesión conservarán el acceso."
                  : "Readers who saved the talk during the session will keep access."}
              </p>
            </>
          ) : (
            <button disabled={busy} className="primary full" onClick={() => change("share")}>
              <Link2 />
              {es ? "Crear enlace de lectura" : "Create read-only link"}
            </button>
          )}
        </Modal>
      )}
      {dialog === "remove" && (
        <Modal es={es} title={removeLabel} close={close}>
          <p>
            {owner
              ? es
                ? "Se eliminará la transcripción de todas las bibliotecas y dejarán de funcionar los enlaces compartidos. No se puede deshacer."
                : "This permanently deletes the transcript from everyone’s library and disables its shared link. This cannot be undone."
              : es
                ? "Solo se quitará de tu biblioteca. Una vez finalizada la sesión, no podrás guardarlo de nuevo."
                : "This only removes the talk from your library. After the session ends you won’t be able to save it again."}
          </p>
          {error && <p role="alert">{error}</p>}
          <button disabled={busy} className="danger full" onClick={() => change("remove")}>
            {removeLabel}
          </button>
          <button disabled={busy} className="return" onClick={close}>
            {es ? "Cancelar" : "Cancel"}
          </button>
        </Modal>
      )}
    </div>
  );
}
