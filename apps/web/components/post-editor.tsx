import { post, type Language, type Post } from "@angel/protocol";
import { useEffect, useState } from "react";
import { ApiError } from "@/lib/api";
import { languages } from "./common";

type EditorProps = {
  initial: Post;
  language: Language;
  onCancel: () => void;
  save: (draft: Post) => Promise<void>;
};

export function PostEditor({ initial, language, onCancel, save }: EditorProps) {
  const [draft, setDraft] = useState(initial);
  const [active, setActive] = useState(language);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const es = language === "es";
  const fields = draft[active];
  const dirty = draft !== initial;
  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function update(field: keyof Post[Language], value: string) {
    setDraft({ ...draft, [active]: { ...fields, [field]: value } });
  }

  async function submit() {
    const result = post.safeParse(draft);
    if (!result.success) {
      const lang = result.error.issues[0].path[0];
      if (lang === "en" || lang === "es") setActive(lang);
      setError(
        es
          ? "Revisa el título y la transcripción. Ambos son obligatorios."
          : "Check the title and transcript. Both are required.",
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      await save(result.data);
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 409
          ? es
            ? "El discurso cambió. Copia tus cambios antes de volver a cargar la página."
            : "This talk has changed. Copy your edits before reloading the page."
          : es
            ? "No se pudo guardar. Vuelve a intentarlo."
            : "Couldn’t save your edits. Try again.",
      );
      setBusy(false);
    }
  }

  return (
    <form
      className="editor"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <h1>{es ? "Editar discurso" : "Edit talk"}</h1>
      <p>
        {es
          ? "Edita cada idioma por separado. Los lectores verán los cambios cuando guardes."
          : "Edit each language separately. Readers will see your changes when you save."}
      </p>
      <div className="filters" role="group" aria-label={es ? "Idioma del texto" : "Editing language"}>
        {(["en", "es"] as const).map((lang) => (
          <button
            type="button"
            key={lang}
            lang={lang}
            aria-pressed={active === lang}
            onClick={() => setActive(lang)}
          >
            {languages[lang]}
          </button>
        ))}
      </div>
      <fieldset disabled={busy}>
        <label>
          {es ? "Título" : "Title"}
          <input
            lang={active}
            value={fields.title}
            onChange={(e) => update("title", e.target.value)}
            required
            maxLength={160}
          />
        </label>
        <label>
          {es ? "Resumen" : "Summary"}
          <textarea
            lang={active}
            rows={3}
            value={fields.summary}
            onChange={(e) => update("summary", e.target.value)}
            maxLength={600}
          />
        </label>
        <label>
          {es ? "Transcripción" : "Transcript"}
          <textarea
            lang={active}
            rows={13}
            aria-describedby="breaks"
            value={fields.body}
            onChange={(e) => update("body", e.target.value)}
            required
            maxLength={500000}
          />
        </label>
        <p className="hint" id="breaks">
          {es ? "Separa los párrafos con una línea en blanco." : "Leave a blank line between paragraphs."}
        </p>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <div className="editor-actions">
        <button disabled={busy} type="button" onClick={onCancel}>
          {es ? "Cancelar" : "Cancel"}
        </button>
        <button disabled={busy || !dirty} className="primary compact">
          {busy ? (es ? "Guardando…" : "Saving…") : es ? "Guardar cambios" : "Save changes"}
        </button>
      </div>
    </form>
  );
}
