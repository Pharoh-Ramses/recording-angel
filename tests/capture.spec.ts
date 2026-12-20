import { execFileSync } from "node:child_process";
import { test, expect, type Page } from "@playwright/test";

test("microphone interruption flushes a final WAV and releases the device", async ({ page }) => {
  const bundle = execFileSync("bun", ["build", "apps/web/lib/microphone.ts", "--target=browser"]);
  await page.route("**/capture.js", (route) =>
    route.fulfill({ body: bundle, contentType: "text/javascript" }),
  );
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const path = "/capture.js";
    const { openMicrophone }: typeof import("../apps/web/lib/microphone") = await import(path);
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    navigator.mediaDevices.getUserMedia = async () => stream;
    const track = stream.getAudioTracks()[0];
    const chunks: Blob[] = [];
    const errors: string[] = [];
    const levels: number[] = [];
    let ready: () => void;
    const received = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const microphone = await openMicrophone(
      {
        async upload(_, chunk) {
          chunks.push(chunk);
        },
        record() {
          throw new Error("Legacy sessions must upload WAVs.");
        },
      },
      (value) => {
        levels.push(value);
        if (value > 0.2) ready();
      },
      (message) => errors.push(message),
      () => {},
    );
    microphone.connect({ code: "FEEDBACK" });
    await received;
    track.dispatchEvent(new Event("ended"));
    await Promise.all([microphone.stop(), microphone.stop()]);
    const view = new DataView(await chunks[0].arrayBuffer());
    return {
      errors,
      finalLevel: levels.at(-1),
      device: track.readyState,
      chunks: chunks.length,
      rate: view.getUint32(24, true),
      dataBytes: view.getUint32(40, true),
      size: view.byteLength,
    };
  });
  expect(result.errors).toEqual(["The microphone disconnected."]);
  expect(result).toMatchObject({ device: "ended", chunks: 1, rate: 16000, finalLevel: 0 });
  expect(result.dataBytes).toBeGreaterThan(0);
  expect(result.size).toBe(result.dataBytes + 44);
});

async function mockHost(page: Page) {
  const room = {
    code: "FEEDBACK",
    source: "fr",
    target: "pt",
    title: "Library",
    status: "paused",
    demo: false,
    startedAt: Date.now(),
  };
  let send: (event: unknown) => void;
  let disconnect!: () => void;
  let offline = false;
  await page.routeWebSocket("**/FEEDBACK/ws?host=1", (ws) => {
    if (offline) return;
    disconnect = () => {
      offline = true;
      ws.close({ code: 4001 });
    };
    send = (event: unknown) => {
      if (!offline) ws.send(JSON.stringify(event));
    };
    send({ type: "snapshot", session: room, captions: [], listeners: 0 });
  });
  await page.route("**/sessions", (route) => route.fulfill({ json: room }));
  await page.route("**/FEEDBACK/resume", async (route) => {
    send({ type: "status", status: "live" });
    await route.fulfill({ json: { ...room, status: "live" } });
  });
  await page.route("**/FEEDBACK/pause", async (route) => {
    send({ type: "status", status: "paused" });
    await route.fulfill({ json: room });
  });
  return { send: (event: unknown) => send(event), disconnect: () => disconnect() };
}

test("a successful resume lets the host pause the same microphone while captions reconnect", async ({
  page,
}) => {
  const { disconnect } = await mockHost(page);
  await page.route("**/FEEDBACK/audio", (route) => route.fulfill({ status: 204 }));
  await page.addInitScript(() => {
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    const tracks: MediaStreamTrack[] = [];
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await open(constraints);
      tracks.push(...stream.getAudioTracks());
      return stream;
    };
    Object.assign(window, { tracks });
  });
  await page.goto("/");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Start a session").click();
  await button("Start demo").click();
  await expect(page.getByText("0 listeners")).toBeVisible();
  disconnect();
  await expect(page.getByText("Connecting…")).toBeVisible();
  await button("Resume").click();
  await expect(button("Pause")).toBeEnabled();
  await expect(page.getByText("Captions paused")).toBeHidden();
  await button("Pause").click();
  await expect(button("Resume")).toBeEnabled();
  const states = await page.evaluate(() =>
    (window as typeof window & { tracks: MediaStreamTrack[] }).tracks.map((track) => track.readyState),
  );
  expect(states).toEqual(["ended"]);
});

test("only a live, visible microphone session keeps the screen on", async ({ page }) => {
  const { send } = await mockHost(page);
  await page.route("**/FEEDBACK/audio", (route) => route.fulfill({ status: 204 }));
  const events: string[] = [];
  await page.exposeFunction("recordWakeEvent", (event: string) => events.push(event));
  await page.addInitScript(() => {
    const record = (window as typeof window & { recordWakeEvent: (event: string) => void }).recordWakeEvent;
    let requests = 0;
    let current: EventTarget;
    window.addEventListener("drop-lock", () => current.dispatchEvent(new Event("release")));
    Object.defineProperty(navigator, "wakeLock", {
      value: {
        async request(type: string) {
          record(type);
          requests++;
          if (requests === 4) {
            await new Promise<void>((resolve) =>
              window.addEventListener("finish-retry", () => resolve(), { once: true }),
            );
          }
          if ([2, 4].includes(requests)) throw new DOMException("Low battery", "NotAllowedError");
          current = new (class extends EventTarget {
            async release() {
              record("release");
              this.dispatchEvent(new Event("release"));
            }
          })();
          return current;
        },
      },
    });
  });
  const visibility = (state: DocumentVisibilityState) =>
    page.evaluate((value) => {
      Object.defineProperty(document, "visibilityState", { value, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    }, state);

  await page.goto("/");
  const button = (name: string) => page.getByRole("button", { name });
  await button("Start a session").click();
  await button("Start demo").click();
  await expect(button("Resume")).toBeVisible();
  expect(events).toEqual([]);
  await button("Resume").click();
  await expect.poll(() => events).toEqual(["screen"]);
  await visibility("hidden");
  await expect.poll(() => events).toEqual(["screen", "release"]);
  await visibility("visible");
  const tip = page.getByRole("status").filter({ hasText: "Keep your screen on so captions don’t stop." });
  const retry = button("Retry keeping the screen on");
  await expect(tip).toBeVisible();
  await expect(retry).toHaveAccessibleDescription(/Keep your screen on/);
  send({ type: "status", status: "live", warning: "translation" });
  await expect(page.getByText(/Some translations are missing/)).toBeVisible();
  await expect(tip).toBeVisible();
  await visibility("hidden");
  await visibility("visible");
  await expect(tip).toBeHidden();
  await page.evaluate(() => window.dispatchEvent(new Event("drop-lock")));
  await expect(tip).toBeVisible();
  await retry.click();
  await expect(retry).toBeDisabled();
  await expect(retry).toHaveAccessibleDescription("Trying to keep your screen on…");
  await page.evaluate(() => window.dispatchEvent(new Event("finish-retry")));
  await expect(retry).toHaveAccessibleDescription("Screen may still lock. Check display settings.");
  await retry.click();
  const restored = page.getByRole("status").filter({ hasText: "Keeping your screen on." });
  await expect(restored).toBeVisible();
  await expect(retry).toBeHidden();
  await page.evaluate(() => window.dispatchEvent(new Event("drop-lock")));
  await expect(tip).toBeVisible();
  await button("Expand captions").click();
  await expect(tip).toBeHidden();
  await expect(retry).toBeHidden();
  await expect(restored).toBeHidden();
  await button("Pause").click();
  await expect(restored).toBeHidden();
  await expect
    .poll(() => events)
    .toEqual(["screen", "release", "screen", "screen", "screen", "screen", "screen", "release"]);
  await button("Resume").click();
  await expect.poll(() => events.at(-1)).toBe("screen");
  send({ type: "status", status: "ended" });
  await expect.poll(() => events.at(-1)).toBe("release");
});

test("a small phone keeps both alerts readable and lets the host dismiss an unsupported screen lock", async ({
  page,
}) => {
  const { send } = await mockHost(page);
  await page.route("**/FEEDBACK/audio", (route) => route.fulfill({ status: 204 }));
  await page.addInitScript(() => Object.defineProperty(navigator, "wakeLock", { value: undefined }));
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/");
  const button = (name: string) => page.getByRole("button", { name });
  await button("Start a session").click();
  await button("Start demo").click();
  await button("Resume").click();
  await expect(button("Got it")).toHaveAccessibleDescription(/Keep your screen on/);
  await expect(button("Retry")).toHaveCount(0);
  send({ type: "status", status: "live", warning: "translation" });
  const details = button("Translation gaps");
  await expect(details).toBeInViewport();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Some translations are missing");
  await details.click();
  await expect(page.getByRole("dialog")).toContainText("choose Français in the language menu");
  await page.keyboard.press("Escape");
  await expect(details).toBeFocused();
  const log = page.getByRole("log");
  const height = await log.evaluate((node) => node.clientHeight);
  await button("Got it").press("Enter");
  await expect(log).toBeFocused();
  await expect(page.getByText("Keep your screen on", { exact: false })).toBeHidden();
  await expect(page.getByText("Some translations are missing.")).toBeInViewport();
  expect(await log.evaluate((node) => node.clientHeight)).toBeGreaterThan(height);
});

test("a blocked clipboard still lets the host copy the link while captions arrive", async ({ page }) => {
  const { send } = await mockHost(page);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  await page.goto("/");
  await page.getByRole("button", { name: "Start a session" }).click();
  await page.getByRole("button", { name: "Start demo" }).click();
  await expect(page.getByText("0 listeners")).toBeVisible();
  const copy = page.getByRole("button", { name: "Copy link" });
  await copy.click();
  const field = page.getByRole("dialog").getByRole("textbox");
  await expect(field).toHaveValue(new URL("/s/FEEDBACK", page.url()).href);
  await expect(field).toBeFocused();
  expect(
    await field.evaluate(
      (input: HTMLTextAreaElement) =>
        input.selectionEnd === input.value.length &&
        input.selectionStart === 0 &&
        input.scrollWidth === input.clientWidth &&
        input.scrollHeight === input.clientHeight,
    ),
  ).toBe(true);
  send({ type: "caption", caption: { id: 1, fr: "Merci.", pt: "Obrigado." } });
  await expect(page.locator(".captions")).toContainText("Obrigado.");
  await page.keyboard.press("Escape");
  await expect(copy).toBeFocused();
});

test("the host waveform follows audio and the server signals transcription until pause", async ({ page }) => {
  const { send } = await mockHost(page);

  // A silent stream followed by a short tone exercises the real audio worklet and WAV upload.
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const audio = new AudioContext();
      const stream = audio.createMediaStreamDestination();
      const tone = audio.createOscillator();
      tone.connect(stream);
      window.addEventListener(
        "play-tone",
        () => {
          tone.start();
          tone.stop(audio.currentTime + 0.45);
        },
        { once: true },
      );
      return stream.stream;
    };
  });
  let finish!: () => void;
  const response = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route("**/FEEDBACK/audio", async (route) => {
    expect(route.request().headers()["content-type"]).toBe("audio/wav");
    send({ type: "status", status: "live", transcribing: true });
    await response;
    send({ type: "status", status: "live", transcribing: false });
    send({ type: "caption", caption: { id: 1, fr: "Bonjour.", pt: "Olá." } });
    await route.fulfill({ status: 204 });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Start a session" }).click();
  await page.getByRole("button", { name: "Start demo" }).click();
  await expect(page.getByText("0 listeners")).toBeVisible();
  await page.getByRole("button", { name: "Resume" }).click();
  await expect(page.getByText("Listening", { exact: true })).toBeVisible();
  const heights = () =>
    page
      .locator(".waveform span")
      .evaluateAll((bars) => Math.max(...bars.map((bar) => bar.getBoundingClientRect().height)));
  expect(await heights()).toBeLessThan(5);
  await page.evaluate(() => window.dispatchEvent(new Event("play-tone")));
  await expect(page.getByText("Speech detected")).toBeVisible();
  await expect.poll(heights).toBeGreaterThan(10);
  await expect(page.getByText("Transcribing…")).toBeVisible({ timeout: 8000 });
  finish();
  await expect(page.getByRole("log")).toContainText("Olá.");
  await expect(page.getByText("Listening", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.locator(".waveform")).toHaveCount(0);
});
