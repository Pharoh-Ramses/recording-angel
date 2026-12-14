import type { Caption, LanguagePair, Post } from "@angel/protocol";
import type { Store } from "./store";

export type PostFormatter = (pair: LanguagePair, captions: Caption[], signal: AbortSignal) => Promise<Post>;

export function startPosts(store: Store, format: PostFormatter) {
  let stopped = false;
  let running = false;
  let requested = false;
  let active: { code: string; controller: AbortController } | undefined;

  async function drain() {
    try {
      while (!stopped) {
        requested = false;
        const job = await store.nextPost();
        if (stopped) return;
        if (!job) {
          if (requested) continue;
          return;
        }

        const controller = new AbortController();
        const { signal } = controller;
        active = { code: job.code, controller };
        let result: Post | null = null;
        try {
          const cancelled = new Promise<never>((_, reject) => {
            signal.addEventListener("abort", () => reject(signal.reason), { once: true });
          });
          result = await Promise.race([format(job.pair, job.captions, signal), cancelled]);
        } catch {
          if (!signal.aborted) console.error("Post formatting failed for talk", job.code);
        } finally {
          active = undefined;
        }
        if (!signal.aborted) await store.finishPost(job.code, job.jobId, result);
      }
    } catch (error) {
      if (!stopped) {
        console.error("Post queue failed:", error instanceof Error ? error.message : "Unknown error");
        setTimeout(wake, 15_000).unref();
      }
    } finally {
      running = false;
    }
  }

  function wake() {
    if (stopped) return;
    requested = true;
    if (running) return;
    running = true;
    setTimeout(drain, 0).unref();
  }

  wake();
  return {
    wake,
    cancel(code: string) {
      if (active?.code === code) active.controller.abort();
    },
    stop() {
      stopped = true;
      active?.controller.abort();
    },
  };
}
