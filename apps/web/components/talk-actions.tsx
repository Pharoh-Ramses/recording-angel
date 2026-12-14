"use client";

import type { Transcript } from "@angel/protocol";
import { Check, Copy, Link2, Share2, Trash2 } from "lucide-react";
import { useState } from "react";
import type { LibraryClient } from "@/lib/api";
import { Modal } from "./common";

export function TalkActions({
  transcript,
  es,
  api,
}: {
  transcript: Transcript;
  es: boolean;
  api: LibraryClient;
}) {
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
      ? "Eliminar transcripción"
      : "Delete transcript"
    : es
      ? "Quitar de mis reuniones"
      : "Remove from dashboard";
  const link = token ? new URL("/share#" + token, window.location.origin).href : "";
  function close() {
    if (busy) return;
    setError("");
    setCopied(false);
    setDialog(null);
  }
  async function change(action: "share" | "revoke" | "remove" | "copy") {
    setBusy(true);
    setError("");
    setCopied(false);
    try {
      if (action === "share" && api.share) setToken(await api.share(code));
      if (action === "revoke" && api.revoke) {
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
      {owner && api.share && (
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
        <Modal es={es} title={es ? "Compartir transcripción" : "Share transcript"} close={close}>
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
                  ? "Quienes guardaron la transcripción durante la sesión conservarán el acceso."
                  : "Readers who saved the transcript during the session will keep access."}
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
                ? "Se eliminará la transcripción de todas las cuentas y dejarán de funcionar los enlaces compartidos. No se puede deshacer."
                : "This permanently deletes the transcript from everyone’s dashboard and disables its shared link. This cannot be undone."
              : es
                ? "Solo se quitará de tus reuniones. Una vez finalizada la sesión, no podrás guardarla de nuevo."
                : "This only removes the transcript from your dashboard. After the session ends you won’t be able to save it again."}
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
