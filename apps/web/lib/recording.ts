import { recordingReply, type RecordingReply } from "@angel/protocol";
import { frameLevel, frameSamples, maxFrames, pcm16, wavRate } from "./audio";
import type { GetToken } from "./api";

const bytesPerSecond = wavRate * 2;
const frameBytes = frameSamples * 2;
const interrupted = "Recording interrupted. Check your connection and resume.";

export function openRecording(
  url: URL,
  getToken: GetToken,
  onError: (message: string) => void,
  onRetry: (retrying: boolean) => void,
) {
  const captureId = crypto.randomUUID();
  const buffer = new Uint8Array(maxFrames * frameBytes);
  let size = 0;
  let offset: number | undefined;
  let sent = 0;
  let socket: WebSocket;
  let phase: "connecting" | "ready" | "finishing" | "closed" = "connecting";
  let retries = 0;
  let attempt = 0;
  let timer: number;
  let drained: (() => void) | undefined;

  function close(error?: string) {
    if (phase === "closed") return;
    phase = "closed";
    clearTimeout(timer);
    socket.close();
    onRetry(false);
    if (error) onError(error);
    drained?.();
  }

  function retry() {
    if (phase === "closed") return;
    socket.onclose = socket.onmessage = socket.onopen = null;
    socket.close();
    clearTimeout(timer);
    if (++retries > 3) return close(interrupted);
    phase = "connecting";
    onRetry(true);
    timer = window.setTimeout(connect, 500 * retries);
  }

  function watchdog() {
    clearTimeout(timer);
    timer = window.setTimeout(retry, phase === "finishing" ? 30000 : 8000);
  }

  function send() {
    if (phase !== "ready" || offset === undefined || socket.readyState !== WebSocket.OPEN) return;
    while (sent < offset + size && sent - offset < bytesPerSecond) {
      const start = sent - offset;
      const bytes = buffer.subarray(start, Math.min(start + frameBytes, size));
      const packet = new Uint8Array(4 + bytes.length);
      new DataView(packet.buffer).setUint32(0, sent, true);
      packet.set(bytes, 4);
      socket.send(packet);
      sent += bytes.length;
    }
    if (drained && sent === offset + size) {
      phase = "finishing";
      socket.send(JSON.stringify({ type: "finish" }));
      watchdog();
    }
  }

  function receive(reply: RecordingReply) {
    if (reply.type === "error") return close(reply.message || interrupted);
    if ((reply.type === "ready") !== (phase === "connecting")) return close(interrupted);
    if (offset === undefined) {
      offset = reply.offset;
      sent = offset;
    }
    if (reply.offset < offset || reply.offset > sent) {
      return close("Some audio could not be saved. Resume to continue recording.");
    }
    if (reply.type === "finished") {
      return close(phase === "finishing" && reply.offset === sent ? undefined : interrupted);
    }
    const saved = reply.offset - offset;
    if (saved) {
      buffer.copyWithin(0, saved, size);
      size -= saved;
      offset = reply.offset;
      retries = 0;
    }
    if (reply.type === "ready") {
      sent = offset;
      phase = "ready";
      onRetry(false);
    }
    if (saved || reply.type === "ready") watchdog();
    send();
  }

  function connect() {
    const current = new WebSocket(url);
    socket = current;
    watchdog();
    current.onclose = () => retry();
    current.onopen = async () => {
      const token = await getToken().catch(() => null);
      if (current !== socket || current.readyState !== WebSocket.OPEN) return;
      if (!token) return close("Please sign in again.");
      current.send(JSON.stringify({ type: "start", token, captureId, attempt: ++attempt }));
    };
    current.onmessage = ({ data }) => {
      try {
        receive(recordingReply.parse(JSON.parse(data)));
      } catch {
        close(interrupted);
      }
    };
  }
  connect();
  return {
    push(frame: Float32Array) {
      const bytes = pcm16(frame);
      if (size + bytes.length > buffer.length) {
        close(interrupted);
        return 0;
      }
      buffer.set(bytes, size);
      size += bytes.length;
      send();
      return frameLevel(frame);
    },
    finish() {
      if (phase === "closed") return Promise.resolve();
      return new Promise<void>((resolve) => {
        drained = resolve;
        send();
      });
    },
  };
}
