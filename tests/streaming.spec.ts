import { expect, test, type Page } from "@playwright/test";

const session = {
  title: "Sunday talks",
  source: "en",
  target: "es",
  demo: false,
  code: "RECORDED",
  status: "live",
  stream: true,
  startedAt: Date.now(),
};

test("a phone shows drafts only in the source language and keeps late translations in order", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  let send!: (event: unknown) => void;
  await page.routeWebSocket("**/RECORDED/ws", (ws) => {
    send = (event) => ws.send(JSON.stringify(event));
    send({ type: "snapshot", session, listeners: 1, captions: [], draft: "We meet" });
  });
  await page.goto("/s/RECORDED");
  const log = page.getByRole("log");
  await expect(log).toContainText("Traduciendo");
  await expect(log).not.toContainText("We meet");
  await page.getByRole("button", { name: "Ambos idiomas" }).click();
  await expect(log).toContainText("We meet");
  const draft = await log.getByText("We meet").elementHandle();
  send({ type: "status", status: "live", draft: "We meet again" });
  await expect(log).toContainText("We meet again");
  expect(await draft?.textContent()).toBe("We meet again");

  const first = { id: 1, en: "Welcome.", es: "" };
  send({ type: "caption", caption: first });
  send({ type: "caption", caption: { id: 2, en: "Thank you.", es: "" } });
  send({ type: "status", status: "live", draft: "Let us", warning: "translation" });
  await expect(page.getByRole("main").getByRole("alert")).toContainText("traducción");
  await expect(log).not.toContainText("We meet again");
  const original = await log.getByText(first.en).elementHandle();
  send({ type: "caption", caption: { ...first, es: "Bienvenidos." } });
  await expect(log.locator("p[lang]")).toHaveText(["Welcome.", "Bienvenidos.", "Thank you.", "Let us"]);
  expect(await original?.evaluate((node) => node.isConnected)).toBe(true);

  await page.getByRole("button", { name: "Ambos idiomas" }).click();
  await expect(log.locator("p[lang]")).toHaveText(["Bienvenidos."]);
  send({ type: "status", status: "live", draft: "Let us sing." });
  await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
  await expect(log).not.toContainText("Let us");
  await page.locator("summary").click();
  await page.getByRole("button", { name: "English" }).click();
  await expect(log.locator("p[lang]")).toHaveText(["Welcome.", "Thank you.", "Let us sing."]);
  send({ type: "status", status: "live", warning: "transcription" });
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Live captions interrupted");
  await expect(log).not.toContainText("Let us");
  send({ type: "status", status: "paused" });
  await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

async function resumeHost(page: Page) {
  let send!: (event: unknown) => void;
  const paused = { ...session, stream: undefined, status: "paused" };
  await page.routeWebSocket("**/RECORDED/ws?host=1", (ws) => {
    send = (event) => ws.send(JSON.stringify(event));
    send({ type: "snapshot", session: paused, listeners: 0, captions: [] });
  });
  await page.route("**/sessions", (route) => {
    expect(route.request().postDataJSON().recordAudio).toBeUndefined();
    return route.fulfill({ json: paused });
  });
  await page.route("**/RECORDED/resume", (route) => {
    send({ type: "status", status: "live", draft: "Good morning" });
    return route.fulfill({ json: session });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Start a session" }).click();
  await page.getByRole("button", { name: "Start demo" }).click();
  await expect(page.getByText("0 listeners")).toBeVisible();
  await page.getByRole("button", { name: "Resume" }).click();
}

test("a host records silence and a resampled tone, replays a partial frame and drains before pausing", async ({
  page,
}) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext({ sampleRate: 44100 });
      const destination = context.createMediaStreamDestination();
      const tone = context.createOscillator();
      tone.frequency.value = 1000;
      tone.connect(destination);
      window.addEventListener("tone", () => tone.start(), { once: true });
      return destination.stream;
    };
  });
  let connections = 0;
  let captureId: string | undefined;
  let offset = 8000;
  let replay: Buffer | undefined;
  let finish: (() => void) | undefined;
  let toneCycles = 0;
  let silence = false;
  let paused = false;
  await page.routeWebSocket("**/RECORDED/stream", (ws) => {
    const attempt = ++connections;
    const reply = (type: string) => ws.send(JSON.stringify({ type, offset }));
    let started = false;
    ws.onMessage(async (message) => {
      if (!started) {
        const start = JSON.parse(String(message));
        captureId ??= start.captureId;
        expect(captureId).toBeTruthy();
        expect(start).toEqual({ type: "start", token: "demo", captureId, attempt });
        started = true;
        if (attempt === 2) {
          await expect(page.getByRole("main").getByRole("alert")).toContainText("Reconnecting");
        }
        reply("ready");
        return;
      }
      if (typeof message === "string") {
        expect(JSON.parse(message)).toEqual({ type: "finish" });
        finish = () => reply("finished");
        return;
      }
      expect(message.readUInt32LE()).toBe(offset);
      const pcm = message.subarray(4);
      expect(pcm.length % 2).toBe(0);
      expect(pcm.length).toBeGreaterThan(0);
      expect(pcm.length).toBeLessThanOrEqual(8192);
      if (attempt === 1) {
        expect(pcm.length).toBe(3840);
        if (pcm.every((byte) => byte === 0)) silence = true;
        else {
          offset += 100;
          replay = pcm.subarray(100);
          void ws.close({ code: 4001 });
          return;
        }
      } else if (replay) {
        expect(pcm.subarray(0, replay.length).equals(replay)).toBe(true);
        replay = undefined;
      } else if (pcm.length === 3840) {
        let crossings = 0;
        for (let i = 2; i < pcm.length; i += 2) {
          if (pcm.readInt16LE(i - 2) <= 0 && pcm.readInt16LE(i) > 0) crossings++;
        }
        toneCycles = Math.max(toneCycles, crossings);
      }
      offset += pcm.length;
      reply("ack");
    });
  });
  await page.route("**/RECORDED/pause", (route) => {
    paused = true;
    return route.fulfill({ json: { ...session, status: "paused" } });
  });
  await resumeHost(page);
  await expect(page.getByRole("log")).toContainText("Good morning");
  await expect.poll(() => silence).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event("tone")));
  await expect.poll(() => toneCycles).toBeGreaterThan(115);
  expect(toneCycles).toBeLessThan(125);
  expect(connections).toBe(2);
  await page.getByRole("button", { name: "Pause" }).click();
  await expect.poll(() => !!finish).toBe(true);
  expect(paused).toBe(false);
  finish!();
  await expect.poll(() => paused).toBe(true);
  await expect(page.getByRole("button", { name: "Resume" })).toBeEnabled();
});

test("a gap in persisted audio interrupts the host and pauses the session", async ({ page }) => {
  let paused = false;
  await page.route("**/RECORDED/pause", (route) => {
    paused = true;
    return route.fulfill({ json: { ...session, status: "paused" } });
  });
  await page.routeWebSocket("**/RECORDED/stream", (ws) => {
    ws.onMessage((message) => {
      if (typeof message === "string") ws.send(JSON.stringify({ type: "ready", offset: 1024 }));
      else ws.send(JSON.stringify({ type: "ack", offset: 0 }));
    });
  });
  await resumeHost(page);
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Some audio could not be saved");
  await expect.poll(() => paused).toBe(true);
  await expect(page.getByRole("button", { name: "Resume" })).toBeEnabled();
});
