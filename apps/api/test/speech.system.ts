import { js } from "@anomaly/tear/host/js";
import { choice, expect, test } from "@anomaly/tear/mbt";

type Part = { op: "chunk" | "final"; text: string };

// Tear routes the WebSocket in memory and advances past the 650 ms chunk timer.
const provider = js<(part: Part) => void, Part>({
  start() {
    let socket: Bun.ServerWebSocket<undefined>;
    Bun.serve({
      fetch(request, server) {
        server.upgrade(request);
      },
      websocket: {
        open(ws) {
          socket = ws;
          ws.send(JSON.stringify({ type: "transcript.created" }));
        },
        message() {},
      },
    });
    return ({ op, text }) => {
      socket.send(
        JSON.stringify({ type: "transcript.partial", text, is_final: true, speech_final: op === "final" }),
      );
    };
  },
  act(send, part, ctx) {
    send(part);
    if (part.op === "final") ctx.emit("stitched", part.text);
  },
});

const speech = js<{ commits: string[]; close: () => void }>({
  async start({ urls }) {
    const { grokStream } = await import("../src/grok");
    const commits: string[] = [];
    const url = urls.provider!.replace("http:", "ws:");
    const stream = grokStream({ key: "test", url }, "en", {
      draft() {},
      warning() {},
      commit: (text) => commits.push(text),
    });
    stream.send(new Uint8Array(2));
    return { commits, close: stream.close };
  },
  observe: ({ commits }) => commits.join(" "),
  stop: (app) => app.close(),
});

const part = (op: Part["op"], text: string) => choice({ provider: { op, text } });

export default test<{ provider: Part }>({
  id: "speech-stitching",
  maxSteps: 3,
  horizonMs: 700,
  hosts: { speech, provider },
  links: { speech: ["provider"] },
  choices({ snapshots }) {
    const options = [part("final", "Today's low is 5 degrees."), part("final", "Today's low is -5 degrees.")];
    switch (snapshots.speech) {
      case "":
        return [...options, part("chunk", "Today's"), part("chunk", "Today's low is")];
      case "Today's":
        return [...options, part("chunk", "low is")];
      case "Today's low is":
        return options;
      default:
        return [];
    }
  },
  check({ events, snapshots }) {
    const final = events.find((event) => event.name === "stitched");
    if (final) expect(snapshots.speech, "commits-match-stitched-speech").toEqual(final.data);
  },
});
