import { verifyToken } from "@clerk/backend";
import { createClient } from "@libsql/client";
import { groqProvider } from "./audio";
import { openAIFormatter } from "./formatter";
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
  const openAIKey = env.OPENAI_API_KEY?.trim();
  if (!clerkKey || !groqKey) throw new Error("CLERK_SECRET_KEY and GROQ_API_KEY are required in live mode.");
  const databaseUrl = env.TURSO_DATABASE_URL?.trim() || "file:local.db";
  const authToken = env.TURSO_AUTH_TOKEN?.trim();
  if (!databaseUrl.startsWith("file:") && !authToken) {
    throw new Error("TURSO_AUTH_TOKEN is required for a remote database.");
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
        provider: groqProvider(groqKey),
        formatPost: openAIKey ? openAIFormatter(openAIKey) : undefined,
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
