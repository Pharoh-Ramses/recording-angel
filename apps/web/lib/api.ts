import { session, type Language } from "@angel/protocol";

export type GetToken = () => Promise<string | null>;

export function apiOrigin() {
  const configured = process.env.NEXT_PUBLIC_API_URL;
  return configured || `${window.location.protocol}//${window.location.hostname}:3001`;
}

export function hostApi(getToken: GetToken) {
  async function post(path: string, body?: string | Blob) {
    const token = await getToken();
    if (!token) throw new Error("Sign in again to host a session.");
    const response = await fetch(new URL("/sessions" + path, apiOrigin()), {
      method: "POST",
      body,
      signal: AbortSignal.timeout(35000),
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": body instanceof Blob ? "audio/wav" : "application/json",
      },
    });
    if (!response.ok) {
      const result = await response.json().catch(() => null);
      throw new Error(
        typeof result?.error === "string" ? result.error : "The session service is unavailable.",
      );
    }
    return response;
  }

  return {
    async create(title: string, source: Language) {
      return session.parse(await (await post("", JSON.stringify({ title, source }))).json());
    },
    async command(code: string, operation: "pause" | "resume" | "end") {
      return session.parse(await (await post(`/${code}/${operation}`)).json());
    },
    async upload(code: string, wav: Blob) {
      await post(`/${code}/audio`, wav);
    },
  };
}
export type HostApi = ReturnType<typeof hostApi>;
