import { execFileSync } from "node:child_process";
import { test, expect } from "@playwright/test";

test("microphone interruption flushes a final WAV and releases the device", async ({ page }) => {
  const bundle = execFileSync("bun", ["build", "apps/web/lib/capture.ts", "--target=browser"]);
  await page.route("**/capture.js", (route) =>
    route.fulfill({ body: bundle, contentType: "text/javascript" }),
  );
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const path = "/capture.js";
    const { startCapture }: typeof import("../apps/web/lib/capture") = await import(path);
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
    const microphone = await startCapture({
      onLevel(value) {
        levels.push(value);
        if (value > 0.2) ready();
      },
      onError: (message) => errors.push(message),
      onChunk: (chunk) => chunks.push(chunk),
    });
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
