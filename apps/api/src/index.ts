import { verifyToken } from "@clerk/backend";
import { createClient } from "@libsql/client";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { groqProvider } from "./audio";
import { grokRebuild } from "./batch";
import { grokFormatter } from "./formatter";
import { grokTranslator } from "./grok-text";
import { startApi } from "./server";
import { openStore } from "./store";

export function clerkOwnerVerifier(secretKey: string, webOrigin: string, apiUrl?: string) {
  return async (token: string) => {
    try {
      const claims = await verifyToken(token, { secretKey, authorizedParties: [webOrigin], apiUrl });
      return claims.sid && claims.sub ? claims.sub : null;
    } catch {
      return null;
    }
  };
}

async function startFromEnv(env: NodeJS.ProcessEnv) {
  const port = Number(env.API_PORT ?? env.PORT ?? "3001");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("API_PORT must be a valid port.");

  const webUrl = new URL(env.WEB_ORIGIN ?? "http://localhost:3000");
  if (!["http:", "https:"].includes(webUrl.protocol) || webUrl.origin !== webUrl.href.slice(0, -1)) {
    throw new Error("WEB_ORIGIN must be an HTTP(S) origin.");
  }
  const webOrigin = webUrl.origin;
  if (env.DEMO_MODE === "true") return startApi({ port, webOrigin, mode: { demo: true } });

  const clerkKey = env.CLERK_SECRET_KEY?.trim();
  const groqKey = env.GROQ_API_KEY?.trim();
  const grokKey = env.GROK_API_KEY?.trim();
  if (!clerkKey || (!grokKey && !groqKey))
    throw new Error("Live mode requires CLERK_SECRET_KEY and either GROK_API_KEY or GROQ_API_KEY.");
  const databaseUrl = env.TURSO_DATABASE_URL?.trim() || "file:local.db";
  const authToken = env.TURSO_AUTH_TOKEN?.trim();
  if (!databaseUrl.startsWith("file:") && !authToken) {
    throw new Error("TURSO_AUTH_TOKEN is required for a remote database.");
  }
  const directory = resolve(env.RECORDING_DIR?.trim() || ".recordings");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const keyterms = (env.GROK_KEYTERMS ?? "")
    .split(",")
    .map((term) => term.trim())
    .filter(Boolean);
  if (keyterms.length > 100 || keyterms.some((term) => term.length > 50)) {
    throw new Error("GROK_KEYTERMS accepts up to 100 terms of 50 characters each.");
  }
  const db = createClient({ url: databaseUrl, authToken });
  try {
    const store = await openStore(db, Date.now());
    return await startApi({
      port,
      webOrigin,
      mode: {
        demo: false,
        store,
        provider: groqKey ? groqProvider(groqKey) : undefined,
        formatPost: grokKey ? grokFormatter(grokKey) : undefined,
        recordingDirectory: directory,
        streaming: grokKey
          ? {
              directory,
              key: grokKey,
              keyterms,
              translate: grokTranslator(grokKey),
              rebuild: grokRebuild({ grokKey, keyterms }),
            }
          : undefined,
        verifyOwner: clerkOwnerVerifier(clerkKey, webOrigin),
      },
    });
  } catch (error) {
    db.close();
    throw error;
  }
}

if (import.meta.main) {
  const api = await startFromEnv(process.env);
  console.log(`Caption API listening at ${api.server.url}`);
  async function shutdown() {
    await api.stop();
    process.exit(0);
  }
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
