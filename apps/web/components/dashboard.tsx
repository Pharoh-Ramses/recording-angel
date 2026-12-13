import { ArrowUpRight, Bookmark, Mic, Plus, Search } from "lucide-react";
import { useState } from "react";
import type { Language, Talk } from "@angel/protocol";

type Filter = "all" | Talk["role"];

export function Dashboard({ talks, language }: { talks: Talk[]; language: Language }) {
  const es = language === "es";
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const hosted = talks.filter((t) => t.role === "owner").length;
  const filters = [
    ["all", es ? "Todos" : "All", talks.length],
    ["owner", es ? "Organizados" : "Hosted", hosted],
    ["reader", es ? "Guardados" : "Saved", talks.length - hosted],
  ] as const;
  const search = query.trim().toLocaleLowerCase(language);
  const results = talks.filter(
    ({ role, preview, title }) =>
      (filter === "all" || filter === role) &&
      [title, preview?.en.title, preview?.es.title, preview?.en.summary, preview?.es.summary].some((text) =>
        text?.toLocaleLowerCase(language).includes(search),
      ),
  );
  const date = new Intl.DateTimeFormat(language, { dateStyle: "medium" });
  const searchLabel = es ? "Buscar discursos" : "Search talks";

  return (
    <>
      <div className="landing dashboard-cover">
        <h1>{es ? "Mis discursos" : "My talks"}</h1>
        <a className="primary compact library-link" href="/?host">
          <Plus /> {es ? "Nueva sesión" : "New session"}
        </a>
      </div>
      {talks.length === 0 ? (
        <div className="archive-notice">
          <h2>{es ? "Tu primer discurso" : "Your first talk"}</h2>
          <p>
            {es
              ? "Todas las sesiones que organices aparecerán aquí. También puedes guardar un discurso mientras lo escuchas."
              : "Every session you host will appear here. You can also save a talk while you listen."}
          </p>
        </div>
      ) : (
        <>
          <div className="dashboard-tools">
            <div className="filters" role="group" aria-label={es ? "Filtrar discursos" : "Filter talks"}>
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
                  : "No matching talks."
                : filter === "reader"
                  ? es
                    ? "Guarda un discurso durante la sesión para leerlo aquí."
                    : "Save a talk during a session to read it here."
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
            {results.map(({ code, title, role, startedAt, status, preview, formatting }) => {
              const heading = preview?.[language];
              return (
                <li key={code}>
                  <a href={`/library/${code}`}>
                    <div className="talk-meta">
                      <time dateTime={new Date(startedAt).toISOString()}>{date.format(startedAt)}</time>
                      <span>
                        {role === "owner" ? <Mic size={15} /> : <Bookmark size={15} />}
                        {role === "owner" ? (es ? "Organizado" : "Hosted") : es ? "Guardado" : "Saved"}
                      </span>
                    </div>
                    <div>
                      {status !== "ended" && (
                        <span className="status" data-status={status}>
                          {status === "live" ? (es ? "En vivo" : "Live") : es ? "En pausa" : "Paused"}
                        </span>
                      )}
                      <h2>{heading?.title || title}</h2>
                      {heading?.summary && <p>{heading.summary}</p>}
                      {formatting === "pending" && (
                        <p>{es ? "Preparando el discurso…" : "Preparing your talk…"}</p>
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
