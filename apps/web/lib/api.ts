import {
  session,
  sharedTranscript,
  shareToken,
  talk,
  transcript,
  type Language,
  type Post,
} from "@angel/protocol";
import { openRecording } from "./recording";

export type GetToken = () => Promise<string | null>;

export function apiOrigin() {
  const configured = process.env.NEXT_PUBLIC_API_URL;
  return configured || `${window.location.protocol}//${window.location.hostname}:3001`;
}

export function socketUrl(code: string, endpoint: "stream" | "ws") {
  const url = new URL(`/sessions/${code}/${endpoint}`, apiOrigin());
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request(
  path: string,
  method: "GET" | "POST" | "DELETE",
  getToken?: GetToken,
  body?: string | Blob,
) {
  const headers = new Headers();
  if (getToken) {
    const token = await getToken();
    if (!token) throw new ApiError(401, "Please sign in again.");
    headers.set("Authorization", "Bearer " + token);
  }
  if (body) headers.set("Content-Type", body instanceof Blob ? "audio/wav" : "application/json");
  const response = await fetch(new URL(path, apiOrigin()), {
    method,
    body,
    headers,
    cache: "no-store",
    signal: AbortSignal.timeout(35000),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new ApiError(
      response.status,
      typeof result?.error === "string" ? result.error : "The session service is unavailable.",
    );
  }
  return response;
}

export function hostApi(getToken: GetToken, demo = false) {
  const post = (path: string, body?: string | Blob) => request("/sessions" + path, "POST", getToken, body);

  return {
    async create(title: string, source: Language, target: Language) {
      const consent = demo ? {} : { saveTranscript: true, formatPost: true, recordAudio: true };
      const response = await post("", JSON.stringify({ title, source, target, ...consent }));
      return session.parse(await response.json());
    },
    async command(code: string, operation: "pause" | "resume" | "end") {
      return session.parse(await (await post(`/${code}/${operation}`)).json());
    },
    async upload(code: string, wav: Blob) {
      await post(`/${code}/audio`, wav);
    },
    record(code: string, onError: (message: string) => void, onRetry: (retrying: boolean) => void) {
      return openRecording(socketUrl(code, "stream"), getToken, onError, onRetry);
    },
  };
}
export type HostApi = ReturnType<typeof hostApi>;

export function libraryApi(getToken: GetToken) {
  return {
    async list() {
      return talk.array().parse(await (await request("/talks", "GET", getToken)).json());
    },
    async read(code: string) {
      return transcript.parse(await (await request(`/talks/${code}`, "GET", getToken)).json());
    },
    async edit(code: string, revision: number, post: Post) {
      const payload = JSON.stringify({ revision, post });
      const response = await request(`/talks/${code}/post`, "POST", getToken, payload);
      return transcript.parse(await response.json());
    },
    async retry(code: string) {
      await request(`/talks/${code}/retry`, "POST", getToken);
    },
    async save(code: string) {
      await request(`/talks/${code}/save`, "POST", getToken);
    },
    async remove(code: string) {
      await request(`/talks/${code}`, "DELETE", getToken);
    },
    async share(code: string) {
      const response = await request(`/talks/${code}/share`, "POST", getToken);
      return shareToken.parse((await response.json()).token);
    },
    async revoke(code: string) {
      await request(`/talks/${code}/share`, "DELETE", getToken);
    },
  };
}

export async function readShared(token: string) {
  if (!shareToken.safeParse(token).success) throw new ApiError(404, "Invalid link.");
  return sharedTranscript.parse(await (await request("/shared/" + token, "GET")).json());
}

export type LibraryClient = Pick<ReturnType<typeof libraryApi>, "list" | "read" | "edit" | "remove"> &
  Partial<Pick<ReturnType<typeof libraryApi>, "share" | "revoke" | "retry">>;
