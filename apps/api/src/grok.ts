import type { Language } from "@angel/protocol";

const BunSocket = WebSocket as typeof WebSocket &
  (new (url: URL, options: Bun.WebSocketOptions) => WebSocket);

type Speech = {
  draft: (text: string) => void;
  commit: (text: string) => void;
  warning: (failed: boolean) => void;
};

// Chunk finals are locked. Grok stitches them back together at the end of the utterance.
function suffix(text: string, committed: string) {
  if (!committed) return text;
  let offset = 0;
  let matched = 0;
  for (const character of text) {
    if (!/[\s\p{P}]/u.test(character)) {
      if (matched === committed.length) break;
      const lower = character.toLowerCase();
      if (!committed.startsWith(lower, matched)) return text;
      matched += lower.length;
    }
    offset += character.length;
  }
  return matched === committed.length ? text.slice(offset) : text;
}

export function grokStream(
  options: { key: string; url?: string; keyterms?: string[] },
  language: Language,
  speech: Speech,
) {
  let socket: WebSocket | undefined;
  let ready = false;
  let delay = 250;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const backlog: Uint8Array[] = [];
  let finish: (() => void) | undefined;

  function disconnect() {
    clearTimeout(timer);
    timer = undefined;
    const previous = socket;
    socket = undefined;
    ready = false;
    previous?.close();
  }

  function close() {
    disconnect();
    backlog.length = 0;
    finish?.();
  }

  function failed() {
    speech.draft("");
    speech.warning(true);
    if (finish) return close();
    disconnect();
    timer = setTimeout(() => {
      timer = undefined;
      if (backlog.length) connect();
    }, delay);
    delay = Math.min(delay * 2, 8000);
  }

  function connect() {
    try {
      const url = new URL(options.url ?? "wss://api.x.ai/v1/stt");
      url.searchParams.set("model", "grok-voice-transcribe-2.0");
      url.searchParams.set("sample_rate", "16000");
      url.searchParams.set("language", language);
      url.searchParams.set("encoding", "pcm");
      url.searchParams.set("interim_results", "true");
      url.searchParams.set("endpointing", "500");
      for (const term of options.keyterms ?? []) url.searchParams.append("keyterm", term);
      const ws = new BunSocket(url, { headers: { Authorization: `Bearer ${options.key}` } });
      socket = ws;
      timer = setTimeout(failed, 8000);
      let committed = "";
      let start = 0;
      ws.onerror = ws.onclose = () => {
        if (socket === ws) failed();
      };
      ws.onmessage = ({ data }) => {
        if (socket !== ws) return;
        try {
          if (typeof data !== "string" || data.length > 2_000_000) return failed();
          const event = JSON.parse(data);
          if (event.type === "transcript.created" && !ready) {
            clearTimeout(timer);
            ready = true;
            speech.warning(false);
            for (const buffer of backlog) ws.send(buffer);
            backlog.length = 0;
            if (finish) ws.send('{"type":"audio.done"}');
            return;
          }
          if (!ready || event.type === "error") return failed();
          if (event.type === "transcript.done") {
            if (typeof event.text === "string") {
              const tail = suffix(event.text.trim(), committed);
              if (tail) speech.commit(tail);
            }
            return finish ? close() : failed();
          }
          if (event.type !== "transcript.partial") return;
          if (typeof event.text !== "string" || typeof event.is_final !== "boolean") return failed();
          delay = 250;
          speech.warning(false);
          const text = event.text.trim();
          if (!event.is_final) return speech.draft(text);
          speech.draft("");
          const part = event.speech_final ? suffix(text, committed.slice(start)) : text;
          if (part) {
            committed += part.toLowerCase().replace(/[\s\p{P}]/gu, "");
            speech.commit(part);
            if (committed.length > 1_000_000) return failed();
          }
          if (event.speech_final) start = committed.length;
        } catch {
          failed();
        }
      };
    } catch {
      failed();
    }
  }

  return {
    send(audio: Uint8Array) {
      if (ready && socket) {
        if (socket.readyState !== WebSocket.OPEN || socket.bufferedAmount >= 320_000) {
          failed();
        } else {
          try {
            socket.send(audio);
            return;
          } catch {
            failed();
          }
        }
      }
      if (backlog.length === 80) {
        backlog.shift();
        speech.warning(true);
      }
      backlog.push(audio);
      if (!socket && !timer) connect();
    },
    async finish() {
      if (!socket && backlog.length) {
        clearTimeout(timer);
        connect();
      }
      const current = socket;
      if (!current) return close();
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(failed, 3000);
        finish = () => {
          clearTimeout(timeout);
          resolve();
        };
        if (ready) {
          try {
            current.send('{"type":"audio.done"}');
          } catch {
            failed();
          }
        }
      });
    },
    close,
  };
}
