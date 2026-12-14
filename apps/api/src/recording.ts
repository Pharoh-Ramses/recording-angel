import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Store } from "./store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function recordingFile(directory: string, jobId: string) {
  if (!UUID.test(jobId)) throw new Error("Invalid recording ID");
  return join(directory, jobId + ".pcm");
}

export async function removeRecording(path: string) {
  try {
    await rm(path, { force: true });
  } catch {
    console.error("Recording cleanup failed. Will retry.");
  }
}

export function startCleanup(directory: string, store: Store, now: () => number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  async function sweep() {
    clearTimeout(timer);
    let delay = 60_000;
    try {
      // List files first so a new recording cannot be missing from the database snapshot.
      const files = await readdir(directory);
      const keep = await store.retainedRecordings(now());
      for (const name of files) {
        const id = name.slice(0, -4);
        if (!name.endsWith(".pcm") || !UUID.test(id)) continue;
        const until = keep.get(id);
        if (until === undefined) await removeRecording(recordingFile(directory, id));
        else delay = Math.min(delay, until - now());
      }
    } catch {
      if (!stopped) console.error("Could not check recording expiry.");
    }
    if (!stopped) {
      clearTimeout(timer);
      timer = setTimeout(sweep, delay).unref();
    }
  }
  void sweep();
  return {
    sweep,
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
