import type { Language } from "@angel/protocol";

const names = new Intl.DisplayNames("en", { type: "language" });

export function languageName(code: Language) {
  return names.of(code);
}
