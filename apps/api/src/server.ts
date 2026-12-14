import { createSession, postEdit, sessionCode, type Session } from "@angel/protocol";
import { HttpError, mediaType, readBody } from "./http";
import { createRooms, type Mode } from "./rooms";
import { recordingSocket } from "./stream";

const CONTROL = { pause: "paused", resume: "live", end: "ended" } as const satisfies Record<
  string,
  Session["status"]
>;
const TALK_METHODS = {
  save: ["POST"],
  share: ["POST", "DELETE"],
  post: ["POST"],
  retry: ["POST"],
  detail: ["GET", "DELETE"],
  read: ["GET"],
};
const MAX_POST_JSON_BYTES = 6_010_000;

type SocketData = {
  code: string;
  host: boolean;
  stream: boolean;
  writer?: ReturnType<typeof recordingSocket>;
  detach?: () => void;
};

async function readJson(request: Request, maxBytes: number): Promise<unknown> {
  if (mediaType(request) !== "application/json") throw new HttpError(415, "Expected application/json.");
  const body = await readBody(request, maxBytes);
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  } catch {
    throw new HttpError(400, "Invalid JSON.");
  }
}

export async function startApi(options: { port: number; webOrigin: string; mode: Mode; now?: () => number }) {
  const { mode, webOrigin } = options;
  const now = options.now ?? Date.now;
  const rooms = await createRooms(mode, now);
  async function verify(token?: string) {
    if (!token) return null;
    if (mode.demo) return token === "demo" ? "demo" : null;
    return token === "demo" ? null : mode.verifyOwner(token);
  }
  function verifiedUser(request: Request) {
    return verify(/^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1]);
  }

  let server: Bun.Server<SocketData>;
  try {
    server = Bun.serve<SocketData>({
      port: options.port,
      idleTimeout: 120,
      async fetch(request, server) {
        const origin = request.headers.get("origin");
        const headers = new Headers({ "Cache-Control": "no-store", Vary: "Origin" });
        if (origin === webOrigin) headers.set("Access-Control-Allow-Origin", webOrigin);
        try {
          if (origin && origin !== webOrigin) throw new HttpError(403, "Origin is not allowed.");

          const url = new URL(request.url);
          if (request.method === "GET" && url.pathname === "/health") {
            return Response.json({ ok: true }, { headers });
          }

          const talkRoute = /^\/talks\/([^/]+)(?:\/(save|share|post|retry))?$/.exec(url.pathname);
          const sharedRoute = /^\/shared\/([A-Za-z0-9_-]{43})$/.exec(url.pathname);
          const isLibrary = url.pathname === "/talks";
          if (isLibrary || talkRoute || sharedRoute) {
            const code = sessionCode.safeParse(talkRoute?.[1]);
            const action = talkRoute?.[2] as "save" | "share" | "post" | "retry" | undefined;
            const methods = TALK_METHODS[action ?? (talkRoute ? "detail" : "read")];
            const allow = [...methods, "OPTIONS"].join(", ");
            if (talkRoute && !code.success) throw new HttpError(404, "Talk not found.");
            if (request.method === "OPTIONS") {
              headers.set("Access-Control-Allow-Methods", allow);
              headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
              return new Response(null, { status: 204, headers });
            }
            if (!methods.includes(request.method)) {
              headers.set("Allow", allow);
              throw new HttpError(405, "Method not allowed.");
            }
            if (sharedRoute) {
              const shared = mode.demo ? null : await mode.store.sharedTalk(sharedRoute[1]!);
              if (!shared) throw new HttpError(404, "Shared talk not found.");
              return Response.json(shared, { headers });
            }
            const userId = mode.demo ? null : await verifiedUser(request);
            if (!userId || mode.demo) {
              headers.set("WWW-Authenticate", "Bearer");
              throw new HttpError(401, "Valid authorization is required.");
            }
            const { store } = mode;
            if (isLibrary) return Response.json(await store.talks(userId, now()), { headers });
            if (!code.success) throw new HttpError(404, "Talk not found.");
            const talkCode = code.data;
            if (action === "save") {
              await readBody(request, 0);
              if (!(await store.saveTalk(talkCode, userId, now()))) {
                throw new HttpError(404, "Talk is unavailable to save.");
              }
            } else if (action === "share") {
              const token =
                request.method === "POST"
                  ? Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")
                  : null;
              const share = await rooms.withRoom(talkCode, () =>
                store.setShare(talkCode, userId, token, now()),
              );
              if (!share) throw new HttpError(404, "Ended talk not found.");
              if (token) return Response.json({ token: share.share_token }, { headers });
            } else if (action === "retry") {
              await readBody(request, 0);
              await rooms.retryPost(talkCode, userId);
            } else if (action === "post") {
              const input = postEdit.safeParse(await readJson(request, MAX_POST_JSON_BYTES));
              if (!input.success) throw new HttpError(400, "Expected a valid revision and bilingual post.");
              const { revision, post } = input.data;
              const updated = await rooms.withRoom(talkCode, () =>
                store.editPost(talkCode, userId, now(), revision, post),
              );
              if (!updated) throw new HttpError(404, "Talk not found.");
              if (updated === "active") throw new HttpError(409, "End the talk before editing its post.");
              if (updated === "languages") throw new HttpError(400, "Use the meeting’s two languages.");
              if (updated === "stale")
                throw new HttpError(409, "The post changed. Reload it before editing.");
              rooms.cancelPost(talkCode);
              return Response.json(updated, { headers });
            } else if (request.method === "DELETE") {
              const result = await rooms.withRoom(
                talkCode,
                () => store.deleteTalk(talkCode, userId, now()),
                (outcome) => outcome === "deleted",
              );
              if (!result) {
                throw new HttpError(404, "Talk not found or unavailable to delete.");
              }
              if (result === "deleted") rooms.cancelPost(talkCode);
            } else {
              const talk = await store.talk(talkCode, userId, now());
              if (!talk) throw new HttpError(404, "Talk not found.");
              return Response.json(talk, { headers });
            }
            return new Response(null, { status: 204, headers });
          }

          const route = /^\/sessions\/([^/]+)\/(ws|stream|pause|resume|end|audio)$/.exec(url.pathname);
          const code = sessionCode.safeParse(route?.[1]);
          const action = route?.[2];
          const isCreate = url.pathname === "/sessions";

          if (request.method === "GET" && (action === "ws" || action === "stream")) {
            if (
              server.upgrade(request, {
                data: {
                  code: code.success ? code.data : "",
                  host: url.searchParams.get("host") === "1",
                  stream: action === "stream",
                },
              })
            )
              return;
            throw new HttpError(426, "Expected a WebSocket upgrade.");
          }

          if (!isCreate && (!code.success || action === "ws" || action === "stream")) {
            throw new HttpError(404, "Route not found.");
          }
          if (request.method === "OPTIONS") {
            headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
            headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
            return new Response(null, { status: 204, headers });
          }
          if (request.method !== "POST") {
            headers.set("Allow", "POST, OPTIONS");
            throw new HttpError(405, "Method not allowed.");
          }

          const ownerId = await verifiedUser(request);
          if (!ownerId) {
            headers.set("WWW-Authenticate", "Bearer");
            throw new HttpError(401, "Valid host authorization is required.");
          }

          if (isCreate) {
            const input = createSession.safeParse(await readJson(request, 4096));
            if (!input.success)
              throw new HttpError(400, "Expected a title and two different supported languages.");
            const { title, source, target, saveTranscript, formatPost, recordAudio } = input.data;
            if (!mode.demo && mode.streaming && (!recordAudio || !formatPost || !saveTranscript)) {
              throw new HttpError(409, "Refresh the page to review audio recording before going live.");
            }
            if (!mode.demo && !saveTranscript) {
              throw new HttpError(
                409,
                "Refresh the page to review how transcripts are saved before going live.",
              );
            }
            return Response.json(await rooms.create({ title, source, target }, ownerId, formatPost), {
              status: 201,
              headers,
            });
          }

          if (!code.success) throw new HttpError(404, "Session not found.");
          const room = rooms.owned(code.data, ownerId);
          if (action === "audio") {
            await rooms.upload(room, request);
            return new Response(null, { status: 204, headers });
          }
          if (action === "pause" || action === "resume" || action === "end") {
            return Response.json(await rooms.control(room, CONTROL[action]), { headers });
          }
          throw new HttpError(404, "Route not found.");
        } catch (error) {
          if (error instanceof HttpError) {
            return Response.json({ error: error.message }, { status: error.status, headers });
          }
          console.error("API request failed.");
          return Response.json({ error: "Internal server error." }, { status: 500, headers });
        }
      },
      websocket: {
        maxPayloadLength: 9 * 1024,
        backpressureLimit: 512 * 1024,
        closeOnBackpressureLimit: true,
        open(ws) {
          const { code, host } = ws.data;
          if (ws.data.stream) {
            ws.data.writer = recordingSocket(ws, async ({ token, captureId, attempt }, fail) => {
              const user = await verify(token);
              if (!user) throw new HttpError(401, "Valid host authorization is required.");
              if (ws.readyState !== WebSocket.OPEN) throw new HttpError(408, "Connection closed.");
              return rooms.stream(rooms.owned(code, user), { captureId, attempt }, fail);
            });
            return;
          }
          ws.data.detach = rooms.attach(code, {
            host,
            send: (event) => {
              ws.send(JSON.stringify(event));
            },
            close: (code, reason) => ws.close(code, reason),
          });
        },
        message(ws, data) {
          if (ws.data.writer) return ws.data.writer.message(data);
          ws.close(1008, "This connection is read only.");
        },
        close(ws, code) {
          if (ws.data.writer && code !== 1000) {
            console.warn("Recording socket closed unexpectedly", ws.data.code, code);
          }
          ws.data.writer?.close();
          ws.data.detach?.();
        },
      },
    });
  } catch (error) {
    await rooms.stop();
    throw error;
  }
  return {
    server,
    async stop() {
      await rooms.stop();
      await server.stop(true);
      if (!mode.demo) mode.store.close();
    },
  };
}
