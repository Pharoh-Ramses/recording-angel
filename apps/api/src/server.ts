import { createSession, sessionCode, type Session } from "@angel/protocol";
import { HttpError, mediaType, readBody } from "./http";
import { createRooms, type Mode } from "./rooms";

const CONTROL = { pause: "paused", resume: "live", end: "ended" } as const satisfies Record<
  string,
  Session["status"]
>;

type SocketData = {
  code: string;
  host: boolean;
  detach?: () => void;
};

export async function startApi(options: { port: number; webOrigin: string; mode: Mode; now?: () => number }) {
  const { mode, webOrigin } = options;
  const rooms = await createRooms(mode, options.now ?? Date.now);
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
          const route = /^\/sessions\/([^/]+)\/(ws|pause|resume|end|audio)$/.exec(url.pathname);
          const code = sessionCode.safeParse(route?.[1]);
          const action = route?.[2];
          const isCreate = url.pathname === "/sessions";

          if (request.method === "GET" && action === "ws") {
            if (
              server.upgrade(request, {
                data: {
                  code: code.success ? code.data : "",
                  host: url.searchParams.get("host") === "1",
                },
              })
            )
              return;
            throw new HttpError(426, "Expected a WebSocket upgrade.");
          }

          if (!isCreate && (!code.success || action === "ws")) {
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

          const token = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
          const ownerId =
            token &&
            (mode.demo
              ? token === "demo"
                ? "demo"
                : null
              : token === "demo"
                ? null
                : await mode.verifyOwner(token));
          if (!ownerId) {
            headers.set("WWW-Authenticate", "Bearer");
            throw new HttpError(401, "Valid host authorization is required.");
          }

          if (isCreate) {
            if (mediaType(request) !== "application/json") {
              throw new HttpError(415, "Expected application/json.");
            }
            const body = await readBody(request, 4096);
            let payload: unknown;
            try {
              payload = JSON.parse(new TextDecoder().decode(body));
            } catch {
              throw new HttpError(400, "Invalid JSON.");
            }
            const input = createSession.safeParse(payload);
            if (!input.success) throw new HttpError(400, "Expected a title and source language (en or es).");
            return Response.json(await rooms.create(input.data, ownerId), { status: 201, headers });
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
          console.error("API request failed:", error instanceof Error ? error.message : "Unknown error");
          return Response.json({ error: "Internal server error." }, { status: 500, headers });
        }
      },
      websocket: {
        maxPayloadLength: 1024,
        backpressureLimit: 512 * 1024,
        closeOnBackpressureLimit: true,
        open(ws) {
          const { code, host } = ws.data;
          ws.data.detach = rooms.attach(code, {
            host,
            send: (event) => {
              ws.send(JSON.stringify(event));
            },
            close: (code, reason) => ws.close(code, reason),
          });
        },
        message(ws) {
          ws.close(1008, "This connection is read only.");
        },
        close(ws) {
          ws.data.detach?.();
        },
      },
    });
  } catch (error) {
    rooms.stop();
    throw error;
  }
  return {
    server,
    async stop() {
      rooms.stop();
      await server.stop(true);
      if (!mode.demo) mode.store.close();
    },
  };
}
