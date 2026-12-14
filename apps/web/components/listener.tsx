"use client";

import { useState } from "react";
import { Check, Minus, Plus } from "lucide-react";
import { readerText } from "@/lib/reader-text";
import { useRoom } from "@/lib/use-room";
import { Brand, LanguageMenu, useLanguage } from "./common";
import { Captions, Status } from "./transcript";
import { ListenerCount } from "./activity";
import { SaveTalk } from "./save-talk";

export function Listener({ code }: { code: string }) {
  const { room, connection } = useRoom(code);
  const [language, setLanguage] = useLanguage(room?.session.target ?? "en", room?.session);
  const text = readerText[language];
  const es = language === "es";
  const [size, setSize] = useState(26);
  const [both, setBoth] = useState(false);
  const status = room?.session.status;
  const ended = status === "ended";
  const missing = connection === "missing";
  const header = (
    <header className="site-header">
      <Brand />
      <LanguageMenu language={language} pair={room?.session} onChange={setLanguage} />
    </header>
  );
  if (missing || !room || (ended && !room.captions.length)) {
    let title = text.connecting;
    if (missing) title = es ? "Sesión no disponible" : "Session unavailable";
    if (ended) title = text.closed;
    return (
      <div className="workspace reader">
        {header}
        <main className="center panel">
          <h1>{title}</h1>
          {ended && <p>{text.unavailable}</p>}
          {missing && (
            <p>
              {es
                ? "Verifica el código con el anfitrión. Es posible que la sesión haya terminado."
                : "Check the code with the host. The session may have ended."}
            </p>
          )}
          {connection === "retrying" && <p>{es ? "Reintentando la conexión…" : "Trying to reconnect…"}</p>}
          <a className="secondary compact" href="/">
            {text.home}
          </a>
        </main>
      </div>
    );
  }
  return (
    <div className="workspace reader">
      {header}
      <main className="reader-panel" dir={language === "ar" ? "rtl" : "ltr"}>
        <div className="reader-head">
          {!room.session.demo && !ended && <SaveTalk code={code} language={language} />}
          <div className="reader-status">
            <Status
              status={room.session.status}
              connection={connection}
              locale={language}
              demo={room.session.demo}
              transcribing={room.transcribing}
            />
            {!ended && connection === "online" && (
              <ListenerCount count={room.listeners} language={language} />
            )}
          </div>
          <h1 dir="auto">{room.session.title}</h1>
        </div>
        <div className="reader-controls">
          <button className="toggle" aria-pressed={both} onClick={() => setBoth(!both)}>
            <span>{both && <Check size={15} />}</span>
            {text.both}
          </button>
          <div className="sizing" dir="ltr">
            <button
              className="icon"
              aria-label={text.smaller}
              disabled={size <= 18}
              onClick={() => setSize(size - 4)}
            >
              <Minus />
            </button>
            Aa
            <button
              className="icon"
              aria-label={text.larger}
              disabled={size >= 42}
              onClick={() => setSize(size + 4)}
            >
              <Plus />
            </button>
          </div>
        </div>
        <Captions
          captions={room.captions}
          {...{ language, both, size }}
          locale={language}
          other={language === room.session.source ? room.session.target : room.session.source}
          paused={status === "paused"}
          transcribing={connection === "online" && room.transcribing}
        />
        <footer>
          {ended ? (
            <a href={room.session.demo ? "/" : "/library"}>
              {room.session.demo ? text.home : text.dashboard}
            </a>
          ) : room.session.demo ? (
            text.demo
          ) : (
            text.notice
          )}
        </footer>
      </main>
    </div>
  );
}
