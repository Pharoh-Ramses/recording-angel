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

test("translations reveal one word at a time, without replaying history or hiding saved words on pause", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await page.clock.install({ time: new Date("2026-01-01T12:00:00Z") });
  let send!: (event: unknown) => void;
  const history = { id: 1, en: "We are here.", es: "Ya estamos aquí." };
  const next = { id: 2, en: "Good morning to everyone!", es: "¡Buenos días a todos!" };
  const last = { id: 3, en: "Let us begin.", es: "Vamos a empezar." };
  await page.routeWebSocket("**/RECORDED/ws", (ws) => {
    send = (event) => ws.send(JSON.stringify(event));
    send({ type: "snapshot", session, listeners: 1, captions: [history, { ...next, es: "" }] });
  });
  await page.goto("/s/RECORDED");
  const log = page.getByRole("log");
  const phrases = log.locator("p[lang]");
  await expect(phrases).toHaveText([history.es]);
  await page.clock.pauseAt(new Date("2026-01-01T12:01:00Z"));
  send({ type: "caption", caption: next });
  await expect(phrases).toHaveText([history.es, "¡Buenos"]);
  await expect(phrases.last()).toHaveAttribute("aria-busy", "true");
  await page.clock.runFor(165);
  await expect(phrases.last()).toHaveText("¡Buenos días");
  send({ type: "status", status: "live", draft: "Now" });
  send({ type: "caption", caption: last });
  await expect(phrases).toHaveCount(2);
  await page.clock.runFor(490);
  await expect(phrases).toHaveText([history.es, next.es, "Vamos"]);
  await expect(phrases.nth(1)).toHaveAttribute("aria-busy", "false");
  expect(await phrases.nth(1).evaluate((p) => getComputedStyle(p).color)).not.toBe(
    await phrases.last().evaluate((p) => getComputedStyle(p).color),
  );
  send({ type: "status", status: "paused" });
  await expect(phrases).toHaveText([history.es, next.es, last.es]);
  send({ type: "status", status: "live" });
  await expect(phrases.last()).toHaveText(last.es);
  await page.emulateMedia({ reducedMotion: "reduce" });
  send({ type: "caption", caption: { ...next, id: 4 } });
  await expect(phrases).toHaveText([history.es, next.es, last.es, next.es]);
});

test("reading position survives late translations, a rolling caption window and new drafts", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 720 });
  let send!: (event: unknown) => void;
  const captions = Array.from({ length: 100 }, (_, i) => ({
    id: i + 1,
    en: "Source " + i,
    es: i === 70 ? "" : "Subtítulo " + i,
  }));
  await page.routeWebSocket("**/RECORDED/ws", (ws) => {
    send = (event) => ws.send(JSON.stringify(event));
    send({ type: "snapshot", session, listeners: 1, captions });
  });
  await page.goto("/s/RECORDED");
  const log = page.getByRole("log");
  const reading = log.getByText("Subtítulo 85", { exact: true });
  await reading.evaluate((p) => p.scrollIntoView({ block: "start" }));
  const jump = page.getByRole("button", { name: "Ir al final" });
  await expect(jump).toBeVisible();
  const top = () => reading.evaluate((p) => p.getBoundingClientRect().top);
  const before = await top();
  const es = "Ahora llegan varias palabras traducidas mucho más tarde.";
  send({ type: "caption", caption: { ...captions[70], es } });
  send({ type: "caption", caption: { id: 101, en: "Welcome", es: "" } });
  send({ type: "status", status: "live", draft: "And we are" });
  await expect(log.getByText(es)).toHaveCount(1);
  expect(Math.abs((await top()) - before)).toBeLessThan(2);
  await expect(jump).toBeVisible();
  await jump.click();
  await expect(log.getByText("Subtítulo 99")).toBeInViewport();
  send({ type: "caption", caption: { id: 101, en: "Welcome", es: "Bienvenidos a esta gran reunión." } });
  await expect(log.getByText("Bienvenidos a esta gran reunión.")).toBeInViewport();
  await expect(jump).toHaveCount(0);
});

test("bilingual readers see Japanese words appear in place without adding spaces or replaying on reconnect", async ({
  page,
}) => {
  const japanese = { ...session, target: "ja" };
  const caption = { id: 1, en: "We are going to the library today.", ja: "今日は図書館に行きます。" };
  let send!: (event: unknown) => void;
  let disconnect!: () => void;
  let complete = false;
  await page.clock.install({ time: new Date("2026-01-01T12:00:00Z") });
  await page.routeWebSocket("**/RECORDED/ws", (ws) => {
    send = (event) => ws.send(JSON.stringify(event));
    disconnect = () => void ws.close({ code: 4001 });
    send({
      type: "snapshot",
      session: japanese,
      listeners: complete ? 2 : 1,
      captions: [complete ? caption : { ...caption, ja: "" }],
    });
  });
  await page.goto("/s/RECORDED");
  await page.getByRole("button", { name: "両方の言語" }).click();
  const log = page.getByRole("log");
  const translated = log.locator("p[lang=ja]");
  await page.clock.pauseAt(new Date("2026-01-01T12:01:00Z"));
  await expect(translated).toHaveCount(0);
  complete = true;
  send({ type: "caption", caption });
  await expect(translated).toHaveText("今日");
  await expect(log.locator("p[lang=en]")).toHaveText(caption.en);
  await page.clock.runFor(160);
  await expect(translated).toHaveText("今日は");
  disconnect();
  await expect(translated).toHaveText(caption.ja);
  await page.clock.runFor(1100);
  await expect(page.getByText("2人が視聴中")).toBeVisible();
  await expect(translated).toHaveText(caption.ja);
});
