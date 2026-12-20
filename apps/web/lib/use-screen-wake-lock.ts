import { useEffect, useState } from "react";

type ScreenNotice = {
  status: "blocked" | "retrying" | "failed" | "restored";
  retry?: () => void;
  dismiss?: () => void;
};

export function useScreenWakeLock(active: boolean) {
  const [notice, setNotice] = useState<ScreenNotice>();

  useEffect(() => {
    if (!active) {
      setNotice(undefined);
      return;
    }
    if (!navigator.wakeLock) {
      setNotice({ status: "blocked", dismiss: () => setNotice(undefined) });
      return;
    }
    let lock: WakeLockSentinel | undefined;
    let feedbackTimer: number | undefined;
    let generation = 0;

    function clearFeedback() {
      window.clearTimeout(feedbackTimer);
      document.removeEventListener("click", sync);
    }

    function release() {
      generation++;
      clearFeedback();
      void lock?.release().catch(() => {});
      lock = undefined;
    }

    function sync() {
      void requestLock(false);
    }

    function retry() {
      void requestLock(true);
    }

    async function requestLock(retrying: boolean) {
      if (document.visibilityState !== "visible") return release();
      if (lock && !lock.released) return;
      clearFeedback();
      const request = ++generation;
      if (retrying) setNotice({ status: "retrying" });
      try {
        const held = await navigator.wakeLock.request("screen");
        // A pause, page hide or unmount may have happened during the request.
        if (request !== generation) return await held.release();
        lock = held;
        setNotice(retrying ? { status: "restored" } : undefined);
        if (retrying) feedbackTimer = window.setTimeout(() => setNotice(undefined), 2500);
        held.addEventListener(
          "release",
          () => {
            if (request !== generation || document.visibilityState !== "visible") return;
            lock = undefined;
            clearFeedback();
            setNotice({ status: "blocked", retry });
            // Recovery on an unrelated tap is silent. Only Retry shows feedback.
            document.addEventListener("click", sync, { once: true });
          },
          { once: true },
        );
      } catch {
        if (request !== generation) return;
        setNotice({ status: retrying ? "failed" : "blocked", retry });
        if (retrying) {
          feedbackTimer = window.setTimeout(() => setNotice({ status: "blocked", retry }), 6000);
        }
      }
    }

    void sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      release();
    };
  }, [active]);

  return active ? notice : undefined;
}
