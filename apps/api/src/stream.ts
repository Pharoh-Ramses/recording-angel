import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { recordingCommand, type RecordingReply, type RecordingStart } from "@angel/protocol";
import { HttpError } from "./http";
import { recordingFile } from "./recording";

const TEN_SECONDS = 320_000;
const MAX_AUDIO = TEN_SECONDS * 6 * 60 * 3;

export async function openRecording(directory: string, id: string, reserve: () => Promise<void>) {
  const flags = constants.O_APPEND | constants.O_CREAT | constants.O_WRONLY | constants.O_NOFOLLOW;
  const file = await open(recordingFile(directory, id), flags, 0o600);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size % 2 || stat.size > MAX_AUDIO) throw new Error("Invalid recording");
    if (!stat.size) {
      const parent = await open(directory, "r");
      try {
        await parent.sync();
      } finally {
        await parent.close();
      }
    }
    let offset = stat.size;
    let writeFailed = false;
    return {
      get offset() {
        return offset;
      },
      async write(frame: Buffer, forward?: (pcm: Buffer) => void) {
        if (writeFailed) throw new Error("Recording stopped");
        try {
          if (
            frame.length < 6 ||
            frame.length > 8196 ||
            frame.length % 2 ||
            frame.readUInt32LE() !== offset
          ) {
            throw new HttpError(400, "Audio frames are missing or out of order.");
          }
          const pcm = frame.subarray(4);
          const end = offset + pcm.length;
          if (end > MAX_AUDIO) throw new HttpError(413, "Recording limit reached.");
          if (Math.ceil(end / TEN_SECONDS) > Math.ceil(offset / TEN_SECONDS)) await reserve();
          await file.writeFile(pcm);
          // Overlap recognition with disk sync, but only acknowledge durable bytes.
          forward?.(pcm);
          await file.sync();
          offset = end;
          return pcm;
        } catch (error) {
          writeFailed = true;
          throw error;
        }
      },
      close: () => file.close(),
    };
  } catch (error) {
    await file.close();
    throw error;
  }
}

type Writer = {
  offset: number;
  write: (frame: Buffer) => Promise<number>;
  finish: () => Promise<number>;
  close: () => void;
};

export function recordingSocket(
  ws: Bun.ServerWebSocket<unknown>,
  start: (command: RecordingStart, fail: (error: unknown) => void) => Promise<Writer>,
) {
  let state: "start" | "opening" | Writer | "finishing" | "closed" = "start";
  let pending = 0;
  const timeout = setTimeout(() => fail(new HttpError(408, "Recording authorization timed out.")), 10_000);

  function close() {
    clearTimeout(timeout);
    if (typeof state === "object") state.close();
    state = "closed";
  }

  function reply(message: RecordingReply) {
    if (state !== "closed") ws.send(JSON.stringify(message));
  }

  function fail(error: unknown) {
    if (state === "closed") return;
    reply({ type: "error", message: error instanceof HttpError ? error.message : "Could not record audio." });
    close();
    ws.close(1008);
  }

  async function message(data: string | Buffer) {
    if (typeof data === "string") {
      const command = recordingCommand.parse(JSON.parse(data));
      if (state === "start" && command.type === "start") {
        state = "opening";
        const writer = await start(command, fail);
        if (ws.readyState !== WebSocket.OPEN) return writer.close();
        clearTimeout(timeout);
        state = writer;
        reply({ type: "ready", offset: writer.offset });
        return;
      }
      if (typeof state === "object" && command.type === "finish") {
        const writer = state;
        state = "finishing";
        reply({ type: "finished", offset: await writer.finish() });
        close();
        ws.close(1000);
        return;
      }
    } else if (typeof state === "object" && ++pending <= 256) {
      const offset = await state.write(data);
      pending--;
      reply({ type: "ack", offset });
      return;
    }
    throw new HttpError(400, "Unexpected recording message.");
  }

  return { message: (data: string | Buffer) => void message(data).catch(fail), close };
}
