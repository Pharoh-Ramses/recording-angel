import type { Language } from "@angel/protocol";

const BunSocket = WebSocket as typeof WebSocket &
  (new (url: URL, options: Bun.WebSocketOptions) => WebSocket);

type Speech = {
  draft: (text: string) => void;
  commit: (text: string, remainder: string) => void;
  warning: (failed: boolean) => void;
};

// Chunk finals are locked. Grok stitches them back together at the end of the utterance.
function suffix(text: string, committed: string) {
  if (!committed) return text;
  let offset = 0;
  let matched = 0;
  for (const character of text) {
    if (matched === committed.length) break;
    if (!/[\s\p{P}]/u.test(character)) {
      const lower = character.toLowerCase();
      if (!committed.startsWith(lower, matched)) return;
      matched += lower.length;
    }
    offset += character.length;
  }
  if (matched !== committed.length) return;
  // Skip punctuation from the locked phrase, but keep the sign of a new number.
  const rest = text.slice(offset);
  const start = rest.search(/[^\s\p{P}]|\p{Pd}[.,]?\p{Nd}/u);
  return start < 0 ? "" : rest.slice(start);
}

function normalized(text: string) {
  return text.toLowerCase().replace(/[\s\p{P}]/gu, "");
}

type Word = { text: string; start: number; end: number };

// A visible continuation is evidence that waiting might buy more context.
// A short sentence on its own ("Amen.") needs no extra delay.
export function needsContinuation(text: string, remainder: string) {
  if (/[.!?]["”’']?$/u.test(text) || !/[\p{L}\p{N}]/u.test(remainder)) return false;
  return (
    text.split(/\s+/u).length <= 3 || (/\b\p{Lu}\p{L}+$/u.test(text) && /^(?:\p{Lu}|of\b)/u.test(remainder))
  );
}

function phrases(language: Language, speech: Speech, target?: Language) {
  const space = language === "zh" || language === "ja" ? "" : " ";
  let locked = "";
  let interim = "";
  let committed = "";
  let utteranceStart = 0;
  let committedUntil: number | undefined;
  let chunkEnd: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let revision: ReturnType<typeof setTimeout> | undefined;
  let shown = "";

  function display() {
    clearTimeout(revision);
    revision = undefined;
    shown = [locked, interim].filter(Boolean).join(space);
    speech.draft(shown);
  }

  function flush() {
    clearTimeout(timer);
    clearTimeout(revision);
    revision = undefined;
    if (!locked) return display();
    committed += normalized(locked);
    committedUntil = chunkEnd;
    shown = interim;
    speech.commit(locked, interim);
    locked = "";
  }

  return {
    preview(text: string) {
      interim = text;
      // Send extensions immediately. Give a transient backtrack one short window
      // to recover without erasing the reader's current line.
      if ([locked, text].filter(Boolean).join(space).startsWith(shown)) return display();
      revision ??= setTimeout(display, 120);
    },
    chunk(part: string, words?: Word[]) {
      if (!part) return;
      chunkEnd = words?.at(-1)?.end;
      interim = suffix(interim, normalized(part)) ?? "";
      const continuation = !!locked;
      locked = [locked, part].filter(Boolean).join(space);
      if (continuation || /[.!?。！？؟।][”’"')\]]*$/u.test(part)) return flush();
      display();
      // Allow a nearby utterance final to supply punctuation and complete the
      // thought, without waiting for another multi-second chunk of speech.
      timer = setTimeout(() => {
        // Keep showing the English draft. A second locked chunk or an
        // utterance final still flushes immediately, without restarting this wait.
        if (language === "en" && target === "es" && needsContinuation(locked, interim)) {
          timer = setTimeout(flush, 1400);
        } else flush();
      }, 250);
    },
    end(text: string, words?: Word[], wholeSession = false) {
      interim = "";
      const prefix = wholeSession ? committed : committed.slice(utteranceStart);
      // A stitched final replaces any buffered chunk. Never replay an entire
      // meeting when a provider revision no longer matches the saved prefix.
      let rest = suffix(text, prefix);
      if (rest === undefined && committedUntil !== undefined && words?.length) {
        // Formatting can change "twenty" to "20". Keep words past the last
        // confirmed audio boundary if text alignment fails.
        const boundary = committedUntil;
        rest = words
          .filter((word) => word.start >= boundary)
          .map((word) => word.text)
          .join(space);
      }
      if (rest) {
        chunkEnd = words?.at(-1)?.end;
        locked = rest;
      }
      flush();
      utteranceStart = committed.length;
    },
    reset() {
      clearTimeout(timer);
      clearTimeout(revision);
      revision = undefined;
      committed = locked = interim = shown = "";
      committedUntil = chunkEnd = undefined;
      utteranceStart = 0;
    },
    get length() {
      return committed.length;
    },
  };
}

export function grokStream(
  options: { key: string; url?: string; keyterms?: string[]; target?: Language },
  language: Language,
  speech: Speech,
) {
  let socket: WebSocket | undefined;
  let ready = false;
  let delay = 250;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const backlog: Uint8Array[] = [];
  const line = phrases(language, speech, options.target);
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
    line.reset();
    disconnect();
    backlog.length = 0;
    finish?.();
  }

  function failed() {
    line.end("");
    line.reset();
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
      url.searchParams.set("endpointing", "400");
      for (const term of options.keyterms ?? []) url.searchParams.append("keyterm", term);
      const ws = new BunSocket(url, { headers: { Authorization: `Bearer ${options.key}` } });
      socket = ws;
      timer = setTimeout(failed, 8000);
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
            line.end(typeof event.text === "string" ? event.text.trim() : "", event.words, true);
            return finish ? close() : failed();
          }
          if (event.type !== "transcript.partial") return;
          if (typeof event.text !== "string" || typeof event.is_final !== "boolean") return failed();
          delay = 250;
          speech.warning(false);
          const text = event.text.trim();
          if (!event.is_final) return line.preview(text);
          if (event.speech_final) line.end(text, event.words);
          else line.chunk(text, event.words);
          if (line.length > 1_000_000) return failed();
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
