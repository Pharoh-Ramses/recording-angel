import { execFileSync } from "node:child_process";
import { test, expect } from "@playwright/test";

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

test("the host waveform follows audio and the server signals transcription until pause", async ({ page }) => {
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
  await page.routeWebSocket("**/FEEDBACK/ws?host=1", (ws) => {
    send = (event: unknown) => ws.send(JSON.stringify(event));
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
