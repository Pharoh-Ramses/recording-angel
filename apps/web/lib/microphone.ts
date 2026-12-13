import { startCapture } from "./capture";
import type { HostApi } from "./api";

export async function openMicrophone(
  api: HostApi,
  onLevel: (level: number) => void,
  onError: (message: string) => void,
) {
  let room: string | undefined;
  let queued = 0;
  let pending = Promise.resolve();
  let failed = false;
  let capture: Awaited<ReturnType<typeof startCapture>> | undefined;

  function fail(message: string) {
    if (failed) return;
    failed = true;
    void capture?.stop();
    onError(message);
  }

  capture = await startCapture({
    onLevel,
    onError: fail,
    onChunk(wav) {
      if (!room || failed) return;
      if (queued >= 4) {
        fail("Captions fell behind. Check your connection and resume.");
        return;
      }
      const code = room;
      queued++;
      pending = pending
        .then(async () => {
          if (!failed) await api.upload(code, wav);
        })
        .catch((error) => fail(error.message))
        .finally(() => {
          queued--;
        });
    },
  });
  if (failed) void capture.stop();

  return {
    connect(code: string) {
      if (failed) throw new Error("The microphone stopped. Reconnect and try again.");
      room = code;
    },
    async stop() {
      await capture.stop();
      await pending;
    },
  };
}

export type Microphone = Awaited<ReturnType<typeof openMicrophone>>;
