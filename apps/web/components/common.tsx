import { Check, ChevronDown, Globe, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { languages, type Language, type LanguagePair } from "@angel/protocol";

const interfaceLanguages: Language[] = ["en", "es"];

export function useLanguage(initial: Language, pair?: LanguagePair) {
  const key = pair ? "captionLanguage" : "language";
  const [preferred, setPreferred] = useState<string | null>(null);
  const choices = pair ? [pair.source, pair.target] : interfaceLanguages;
  const language = choices.find((code) => code === preferred) ?? initial;
  useEffect(() => {
    setPreferred(localStorage.getItem(key));
  }, [key]);
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);
  function choose(value: Language) {
    localStorage.setItem(key, value);
    setPreferred(value);
  }
  return [language, choose] as const;
}

export function Brand({ linked = true }: { linked?: boolean }) {
  const mark = (
    <>
      <img alt="" width="62" height="62" src="/moroni.webp" />
      Recording Angel
    </>
  );
  return linked ? (
    <a href="/" className="brand">
      {mark}
    </a>
  ) : (
    <span className="brand">{mark}</span>
  );
}

export function LanguageMenu({
  language,
  pair,
  onChange,
}: {
  language: Language;
  pair?: LanguagePair;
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
        <bdi lang={language}>{languages[language]}</bdi>
        <ChevronDown size={16} />
      </summary>
      <div>
        {(pair ? [pair.source, pair.target] : interfaceLanguages).map((value) => (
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
  initialFocus,
}: {
  title: string;
  children: React.ReactNode;
  close: () => void;
  es: boolean;
  wide?: boolean;
  initialFocus?: React.RefObject<HTMLElement | null>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    if (initialFocus?.current) initialFocus.current.autofocus = true;
    element?.showModal();
    return () => element?.close();
  }, [initialFocus]);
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
