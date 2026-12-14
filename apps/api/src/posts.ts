import type { Caption, LanguagePair, Post } from "@angel/protocol";
import type { Rebuild } from "./batch";
import { failureReason } from "./grok-text";
import { recordingFile, removeRecording, startCleanup } from "./recording";
import type { Store } from "./store";

export type PostFormatter = (pair: LanguagePair, captions: Caption[], signal: AbortSignal) => Promise<Post>;

type Job = NonNullable<Awaited<ReturnType<Store["nextPost"]>>>;

export function startPosts(
  store: Store,
  format: PostFormatter | undefined,
  streaming?: { directory: string; rebuild?: Rebuild },
  now = Date.now,
) {
  const cleanup = streaming && startCleanup(streaming.directory, store, now);
  let stopped = false;
  let running = false;
  let requested = false;
  let active: { code: string; controller: AbortController } | undefined;

  async function run(job: Job, signal: AbortSignal) {
    let { captions } = job;
    if (job.audioUntil !== null) {
      const remaining = job.audioUntil - now();
      if (!streaming?.rebuild || remaining <= 0) throw new Error("Recording unavailable");
      const path = recordingFile(streaming.directory, job.jobId);
      const file = Bun.file(path);
      if (!file.size && (await store.skipEmptyRecording(job.code, job.jobId))) {
        await removeRecording(path);
        return null;
      }
      const deadline = AbortSignal.timeout(remaining);
      captions = await streaming.rebuild(path, job.pair, AbortSignal.any([signal, deadline]));
      signal.throwIfAborted();
      if (!captions.length || now() >= job.audioUntil) throw new Error("Recording expired or empty");
      if (!(await store.saveRebuild(job.code, job.jobId, job.pair, captions))) return null;
      await removeRecording(path);
      signal.throwIfAborted();
    }
    return format!(job.pair, captions, signal);
  }

  async function drain() {
    try {
      while (!stopped) {
        requested = false;
        const job = await store.nextPost(Boolean(streaming?.rebuild));
        if (stopped) return;
        if (requested) continue;
        if (!job) return;

        const controller = new AbortController();
        const { signal } = controller;
        active = { code: job.code, controller };
        let result: Post | null = null;
        try {
          const cancelled = new Promise<never>((_, reject) => {
            signal.addEventListener("abort", () => reject(signal.reason), { once: true });
          });
          result = await Promise.race([run(job, signal), cancelled]);
        } catch (error) {
          if (!signal.aborted) console.error("Transcript processing failed", job.code, failureReason(error));
        } finally {
          active = undefined;
        }
        if (!signal.aborted) await store.finishPost(job.code, job.jobId, result);
      }
    } catch {
      if (!stopped) {
        console.error("Post queue failed. Will retry.");
        setTimeout(wake, 15_000).unref();
      }
    } finally {
      running = false;
    }
  }

  function wake() {
    if (stopped || !format) return;
    requested = true;
    if (running) return;
    running = true;
    setTimeout(drain, 0).unref();
  }

  wake();
  return {
    wake,
    cancel(code: string) {
      requested = true;
      if (active?.code === code) active.controller.abort();
      void cleanup?.sweep();
    },
    stop() {
      stopped = true;
      cleanup?.stop();
      active?.controller.abort();
    },
  };
}
