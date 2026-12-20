import { session, sharedTranscript } from "@angel/protocol";
import Constants from "expo-constants";
import { Platform } from "react-native";

export const demo = process.env.EXPO_PUBLIC_DEMO === "true";
const host =
  Platform.OS === "web" ? "localhost" : Constants.expoConfig?.hostUri?.split(":")[0] || "localhost";
export const webOrigin = demo
  ? "http://localhost:8086"
  : process.env.EXPO_PUBLIC_WEB_ORIGIN || "https://recordingangel.org";
const api = demo
  ? `http://${host}:3811`
  : process.env.EXPO_PUBLIC_API_URL || "https://recording-angel-api-production.up.railway.app";

export function inviteLink(code: string) {
  const base = demo && Platform.OS !== "web" ? `exp://${host}:8086/--` : webOrigin;
  return base + "/s/" + code;
}

export function openListener(code: string) {
  const url = api.replace(/^http/, "ws") + "/sessions/" + code + "/ws";
  // React Native otherwise sends the API host, which the server rejects.
  return Platform.OS === "web"
    ? new WebSocket(url)
    : new WebSocket(url, [], { headers: { origin: webOrigin } });
}

export async function rehearsal(operation: "start" | "pause" | "resume" | "end", code?: string) {
  if (!demo) throw new Error("Rehearsal controls require the demo server.");
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 10000);
  try {
    const response = await fetch(api + "/sessions" + (operation === "start" ? "" : `/${code}/${operation}`), {
      method: "POST",
      signal: abort.signal,
      headers: { Authorization: "Bearer demo", "Content-Type": "application/json" },
      body:
        operation === "start"
          ? JSON.stringify({ title: "Community meeting", source: "en", target: "es" })
          : undefined,
    });
    if (!response.ok) throw new Error("Demo unavailable.");
    return session.parse(await response.json());
  } finally {
    clearTimeout(timer);
  }
}

export async function readShared(token: string, signal: AbortSignal) {
  const response = await fetch(api + "/shared/" + token, { signal });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Transcript unavailable.");
  return sharedTranscript.parse(await response.json());
}
