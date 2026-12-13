"use client";

import { useState } from "react";
import { Check, Minus, Plus } from "lucide-react";
import { useRoom } from "@/lib/use-room";
import { Brand, LanguageMenu, useLanguage } from "./common";
import { Captions, Status } from "./transcript";
import { SaveTalk } from "./save-talk";

export function Listener({ code }: { code: string }) {
  const { room, connection } = useRoom(code);
  const [language, setLanguage] = useLanguage(room?.session.source === "es" ? "en" : "es");
  const es = language === "es";
  const [size, setSize] = useState(26);
  const [both, setBoth] = useState(false);
  const status = room?.session.status;
  const ended = status === "ended";
  const missing = connection === "missing";
  const header = (
    <header className="site-header">
      <Brand />
      <LanguageMenu language={language} onChange={setLanguage} />
    </header>
  );
  if (missing || !room || (ended && !room.captions.length)) {
    let title = es ? "Conectando…" : "Connecting…";
    if (missing) title = es ? "Sesión no disponible" : "Session unavailable";
    if (ended) title = es ? "Sesión finalizada" : "Session ended";
    return (
      <div className="workspace reader">
        {header}
        <main className="center panel">
          <h1>{title}</h1>
          {ended && <p>{es ? "Ya no se comparten subtítulos." : "Captions are no longer available."}</p>}
          {missing && (
            <p>
              {es
                ? "Verifica el código con el anfitrión. Es posible que la sesión haya terminado."
                : "Check the code with the host. The session may have ended."}
            </p>
          )}
          {connection === "retrying" && <p>{es ? "Reintentando la conexión…" : "Trying to reconnect…"}</p>}
          <a className="secondary compact" href="/">
            {es ? "Volver al inicio" : "Back home"}
          </a>
        </main>
      </div>
    );
  }
  return (
    <div className="workspace reader">
      {header}
      <main className="reader-panel">
        <div className="reader-head">
          {!room.session.demo && !ended && <SaveTalk code={code} es={es} />}
          <Status status={room.session.status} {...{ es, connection }} demo={room.session.demo} />
          <h1>{room.session.title}</h1>
        </div>
        <div className="reader-controls">
          <button className="toggle" aria-pressed={both} onClick={() => setBoth(!both)}>
            <span>{both && <Check size={15} />}</span>
            {es ? "Ambos idiomas" : "Both languages"}
          </button>
          <div className="sizing">
            <button
              className="icon"
              aria-label={es ? "Reducir texto" : "Smaller text"}
              disabled={size <= 18}
              onClick={() => setSize(size - 4)}
            >
              <Minus />
            </button>
            Aa
            <button
              className="icon"
              aria-label={es ? "Ampliar texto" : "Larger text"}
              disabled={size >= 42}
              onClick={() => setSize(size + 4)}
            >
              <Plus />
            </button>
          </div>
        </div>
        <Captions captions={room.captions} {...{ language, both, size, es }} />
        <footer>
          {ended ? (
            <a href={room.session.demo ? "/" : "/library"}>
              {room.session.demo
                ? es
                  ? "Volver al inicio"
                  : "Back home"
                : es
                  ? "Mi biblioteca"
                  : "My library"}
            </a>
          ) : room.session.demo ? (
            es ? (
              "Demostración con texto de ejemplo"
            ) : (
              "Demo with sample captions"
            )
          ) : es ? (
            "La traducción automática puede contener errores."
          ) : (
            "Automatic translations may contain mistakes."
          )}
        </footer>
      </main>
    </div>
  );
}
