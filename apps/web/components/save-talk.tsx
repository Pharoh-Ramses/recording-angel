"use client";

import { ClerkProvider, useAuth, useClerk } from "@clerk/nextjs";
import { Bookmark, BookmarkCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { ApiError, libraryApi } from "@/lib/api";

type SaveProps = { code: string; es: boolean };

export function SaveTalk(props: SaveProps) {
  if (!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) return null;
  return (
    <ClerkProvider>
      <SaveButton {...props} />
    </ClerkProvider>
  );
}

function SaveButton({ code, es }: SaveProps) {
  const { getToken, isLoaded, userId } = useAuth();
  const clerk = useClerk();
  const [state, setState] = useState<"ready" | "saving" | "saved" | "closed" | "failed">("ready");
  const redirect = `/s/${code}?save=1`;
  const intent = "save:" + code;

  useEffect(() => {
    if (!userId) {
      setState("ready");
      return;
    }
    let ignore = false;
    const api = libraryApi(getToken);
    const requested = Boolean(
      new URLSearchParams(location.search).has("save") && sessionStorage.getItem(intent),
    );
    if (requested) setState("saving");
    const clearIntent = () => {
      sessionStorage.removeItem(intent);
      history.replaceState(null, "", location.pathname);
    };
    const result = requested
      ? api.save(code).then(() => true)
      : api.list().then((talks) => talks.some((t) => t.code === code));
    result
      .then((saved) => {
        if (ignore) return;
        if (requested) clearIntent();
        if (saved) setState("saved");
      })
      .catch((error) => {
        if (ignore) return;
        if (requested) {
          clearIntent();
          setState(saveFailure(error));
        }
      });
    return () => {
      ignore = true;
    };
  }, [code, userId, getToken, intent]);

  async function save() {
    if (!userId) {
      sessionStorage.setItem(intent, "1");
      clerk.openSignIn({ forceRedirectUrl: redirect, signUpForceRedirectUrl: redirect });
      return;
    }
    setState("saving");
    try {
      await libraryApi(getToken).save(code);
      setState("saved");
    } catch (error) {
      setState(saveFailure(error));
    }
  }

  return (
    <div className="save-talk">
      {state === "saved" ? (
        <a href={`/library/${code}`} target="_blank" rel="noreferrer">
          <BookmarkCheck size={18} />
          {es ? "Guardado" : "Saved"}
        </a>
      ) : (
        <button disabled={!isLoaded || state === "saving" || state === "closed"} onClick={save}>
          <Bookmark size={18} />
          {state === "failed"
            ? es
              ? "Reintentar"
              : "Retry save"
            : state === "closed"
              ? es
                ? "Sesión finalizada"
                : "Session ended"
              : state === "saving"
                ? es
                  ? "Guardando…"
                  : "Saving…"
                : es
                  ? "Guardar discurso"
                  : "Save talk"}
        </button>
      )}
    </div>
  );
}

function saveFailure(error: unknown) {
  return error instanceof ApiError && [404, 409, 410].includes(error.status) ? "closed" : "failed";
}
