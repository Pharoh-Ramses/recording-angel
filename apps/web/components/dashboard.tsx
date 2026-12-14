import { ArrowUpRight, Bookmark, Mic, Plus, Search } from "lucide-react";
import { useState } from "react";
import { languages, type Language, type Talk } from "@angel/protocol";

type Filter = "all" | Talk["role"];

export function Dashboard({ talks, language }: { talks: Talk[]; language: Language }) {
  const es = language === "es";
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const hosted = talks.filter((t) => t.role === "owner").length;
  const filters = [
    ["all", es ? "Todas" : "All", talks.length],
    ["owner", es ? "Organizadas" : "Hosted", hosted],
    ["reader", es ? "Guardadas" : "Saved", talks.length - hosted],
  ] as const;
  const search = query.trim().toLocaleLowerCase(language);
  const results = talks.filter(
    ({ role, preview, title, source, target }) =>
      (filter === "all" || filter === role) &&
      [
        title,
        preview?.[source]?.title,
        preview?.[target]?.title,
        preview?.[source]?.summary,
        preview?.[target]?.summary,
      ].some((text) => text?.toLocaleLowerCase(language).includes(search)),
  );
  const date = new Intl.DateTimeFormat(language, { dateStyle: "medium" });
  const searchLabel = es ? "Buscar reuniones" : "Search meetings";

  return (
    <>
      <div className="dashboard-cover">
        <h1>{es ? "Mis reuniones" : "My meetings"}</h1>
        <a className="primary compact library-link" href="/?host">
          <Plus /> {es ? "Nueva sesión" : "New session"}
        </a>
      </div>
      {talks.length === 0 ? (
        <div className="archive-notice">
          <h2>{es ? "Tu primera reunión" : "Your first meeting"}</h2>
          <p>
            {es
              ? "Todas las sesiones que organices aparecerán aquí. También puedes guardar una transcripción mientras escuchas."
              : "Every session you host will appear here. You can also save a transcript while you listen."}
          </p>
        </div>
      ) : (
        <>
          <div className="dashboard-tools">
            <div className="filters" role="group" aria-label={es ? "Filtrar reuniones" : "Filter meetings"}>
              {filters.map(([value, label, count]) => (
                <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>
                  {label} <span>{count}</span>
                </button>
              ))}
            </div>
            <label className="archive-search">
              <Search size={18} />
              <input
                type="search"
                aria-label={searchLabel}
                placeholder={searchLabel}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
          </div>
          {results.length === 0 && (
            <div className="archive-notice" role="status">
              {search
                ? es
                  ? "No hay coincidencias."
                  : "No matching meetings."
                : filter === "reader"
                  ? es
                    ? "Guarda una transcripción durante la sesión para leerla aquí."
                    : "Save a transcript during a session to read it here."
                  : es
                    ? "Todavía no has organizado una sesión."
                    : "You haven’t hosted a session yet."}
              {search && (
                <button className="return" onClick={() => setQuery("")}>
                  {es ? "Borrar búsqueda" : "Clear search"}
                </button>
              )}
            </div>
          )}
          <ul className="talk-list">
            {results.map(({ code, title, role, startedAt, status, preview, formatting, source, target }) => {
              const reading = language === target ? target : source;
              const heading = preview?.[reading];
              return (
                <li key={code}>
                  <a href={`/library/${code}`}>
                    <div className="talk-meta">
                      <time dateTime={new Date(startedAt).toISOString()}>{date.format(startedAt)}</time>
                      <span>
                        {role === "owner" ? <Mic size={15} /> : <Bookmark size={15} />}
                        {role === "owner" ? (es ? "Organizada" : "Hosted") : es ? "Guardada" : "Saved"}
                      </span>
                      <span className="talk-pair">
                        <bdi lang={source}>{languages[source]}</bdi> →{" "}
                        <bdi lang={target}>{languages[target]}</bdi>
                      </span>
                    </div>
                    <div>
                      {status !== "ended" && (
                        <span className="status" data-status={status}>
                          {status === "live" ? (es ? "En vivo" : "Live") : es ? "En pausa" : "Paused"}
                        </span>
                      )}
                      <h2 dir="auto" lang={heading ? reading : undefined}>
                        {heading?.title || title}
                      </h2>
                      {heading?.summary && (
                        <p dir="auto" lang={reading}>
                          {heading.summary}
                        </p>
                      )}
                      {formatting === "pending" && (
                        <p>{es ? "Preparando la transcripción…" : "Preparing your transcript…"}</p>
                      )}
                      {heading && heading.title !== title && <small>{title}</small>}
                    </div>
                    <ArrowUpRight size={22} />
                  </a>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </>
  );
}
