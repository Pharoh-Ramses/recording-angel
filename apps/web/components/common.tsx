import { Check, ChevronDown, Globe, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Language } from "@angel/protocol";

export const languages = { en: "English", es: "Español" };

export function useLanguage(initial: Language) {
  const [language, setLanguage] = useState(initial);
  useEffect(() => {
    const saved = localStorage.getItem("language");
    setLanguage(saved === "en" || saved === "es" ? saved : initial);
  }, [initial]);
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);
  function choose(value: Language) {
    localStorage.setItem("language", value);
    setLanguage(value);
  }
  return [language, choose] as const;
}

export function Brand() {
  return (
    <a href="/" className="brand">
      <img alt="" width="62" height="62" src="/moroni.webp" />
      Recording Angel
    </a>
  );
}

export function LanguageMenu({
  language,
  onChange,
}: {
  language: Language;
  onChange: (value: Language) => void;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (menu.current && event.target instanceof Node && !menu.current.contains(event.target))
        menu.current.open = false;
    }
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);
  return (
    <details
      className="language"
      ref={menu}
      onKeyDown={(e) => {
        if (e.key === "Escape") e.currentTarget.open = false;
      }}
    >
      <summary>
        <Globe size={19} />
        {languages[language]}
        <ChevronDown size={16} />
      </summary>
      <div>
        {(["en", "es"] as const).map((value) => (
          <button
            lang={value}
            key={value}
            onClick={() => {
              if (menu.current) menu.current.open = false;
              onChange(value);
            }}
          >
            {languages[value]}
            {value === language && <Check size={16} />}
          </button>
        ))}
      </div>
    </details>
  );
}

export function Modal({
  title,
  children,
  close,
  es,
  wide = false,
}: {
  title: string;
  children: React.ReactNode;
  close: () => void;
  es: boolean;
  wide?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      className={wide ? "wide" : ""}
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
      aria-labelledby="dialog-title"
    >
      <div className="sheet">
        <button type="button" className="icon close" aria-label={es ? "Cerrar" : "Close"} onClick={close}>
          <X size={21} />
        </button>
        <h2 id="dialog-title">{title}</h2>
        {children}
      </div>
    </dialog>
  );
}
