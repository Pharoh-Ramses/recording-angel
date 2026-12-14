import type { Session } from "@angel/protocol";
import type { HostApi } from "./api";
import { createSegmenter, maxFrames, wav, wavRate } from "./audio";
import { startCapture } from "./capture";

type AudioApi = Pick<HostApi, "upload" | "record">;

function wavUploader(api: AudioApi, code: string, fail: (message: string) => void) {
  let queued = 0;
  let pending = Promise.resolve();
  let failed = false;
  const segments = createSegmenter(wavRate, (samples) => {
    if (queued >= 4) return fail("Captions fell behind. Check your connection and resume.");
    queued++;
    pending = pending
      .then(() => {
        if (!failed) return api.upload(code, wav(samples));
      })
      .catch((error) => {
        failed = true;
        fail(error.message);
      })
      .finally(() => {
        queued--;
      });
  });
  return {
    push: segments.push,
    finish() {
      segments.flush();
      return pending;
    },
  };
}

export async function openMicrophone(
  api: AudioApi,
  onLevel: (level: number) => void,
  onError: (message: string) => void,
  onRetry: (retrying: boolean) => void,
) {
  const frames: Float32Array[] = [];
  let output: ReturnType<HostApi["record"]> | undefined;
  let stopping: Promise<boolean> | undefined;
  let error = "";

  function fail(message: string) {
    if (error) return;
    error = message;
    void stop().then(() => onError(message));
  }

  function onFrame(frame: Float32Array) {
    if (output) onLevel(output.push(frame));
    else if (frames.length < maxFrames) frames.push(frame);
    else fail("Could not start recording. Check your connection and resume.");
  }

  const capture = await startCapture({ onFrame, onError: fail });
  window.addEventListener("pagehide", stop);
  function stop() {
    window.removeEventListener("pagehide", stop);
    return (stopping ??= capture.stop().then(async () => {
      onLevel(0);
      await output?.finish();
      return !error;
    }));
  }

  return {
    connect(session: Pick<Session, "code" | "stream">) {
      if (error) throw new Error(error);
      output = session.stream
        ? api.record(session.code, fail, onRetry)
        : wavUploader(api, session.code, fail);
      frames.forEach(onFrame);
      frames.length = 0;
    },
    stop,
  };
}

export type Microphone = Awaited<ReturnType<typeof openMicrophone>>;
