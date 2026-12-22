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

test("the studio shows drafts immediately and pairs late, revised and missing translations with their source", async ({
  page,
}) => {
  const meeting = { ...session, demo: true, stream: undefined };
  let send!: (event: unknown) => void;
  await page.clock.install({ time: new Date("2026-01-01T12:00:00Z") });
  await page.route("**/sessions", (route) => route.fulfill({ json: meeting }));
  await page.routeWebSocket("**/RECORDED/ws?host=1", (ws) => {
    send = (event) => ws.send(JSON.stringify(event));
    send({ type: "snapshot", session: meeting, listeners: 0, captions: [] });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Start a session" }).click();
  await page.getByRole("button", { name: "Start demo" }).click();
  const log = page.getByRole("log", { name: "Session captions" });
  await expect(log.getByText("Waiting for the first words…")).toBeVisible();
  await page.clock.pauseAt(new Date("2026-01-01T12:01:00Z"));
  const first = { id: 1, en: "Every winter we gather", es: "" };
  const second = { id: 2, en: "with our whole family.", es: "" };
  const draft = "Today we have some wonderful news";
  const source = log.locator("p[lang=en]");
  send({ type: "status", status: "live", draft: first.en + " with" });
  // No timers or animation frames should be needed to read the full update.
  await expect(source).toHaveText(first.en + " with");
  const original = await source.elementHandle();
  send({ type: "caption", caption: first, draft: second.en });
  send({ type: "caption", caption: second, draft });
  await expect(source).toHaveText([first.en, second.en, draft]);
  expect(await original!.evaluate((p) => p.isConnected && p.textContent)).toBe(first.en);
  await expect(log.getByText("Translating…", { exact: true })).toHaveCount(2);
  const es = "con toda nuestra familia.";
  send({ type: "caption", caption: { ...second, es } });
  await expect(log.getByText(es)).toHaveAttribute("aria-busy", "false");
  send({ type: "caption", caption: { ...first, translationDraft: "Cada invierno" } });
  await expect(log.getByText("Cada invierno")).toHaveAttribute("aria-busy", "true");
  const longer = "Todos los inviernos nos reunimos para celebrar las fiestas";
  send({ type: "caption", caption: { ...first, es: longer } });
  await expect(log.getByText(longer)).toHaveAttribute("aria-busy", "false");
  await expect(source).toHaveText([first.en, second.en, draft]);
  const checkColumns = async () => {
    // Let the resize observer pin the draft before measuring either column.
    await expect(log.getByText(draft)).toBeInViewport({ ratio: 1 });
    for (const [enText, esText] of [
      [first.en, longer],
      [second.en, es],
    ]) {
      const left = await log.getByText(enText).boundingBox();
      const right = await log.getByText(esText).boundingBox();
      expect(left!.x + left!.width).toBeLessThan(right!.x);
      expect(left!.y).toBeCloseTo(right!.y, 0);
    }
    expect(await log.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
  };
  await checkColumns();
  await page.setViewportSize({ width: 320, height: 640 });
  await checkColumns();
  const third = { id: 3, en: draft, es: "" };
  send({ type: "caption", caption: third, draft: "Please listen" });
  send({ type: "caption", caption: { ...third, translationFailed: true } });
  await expect(log.getByText("Translation unavailable")).toBeVisible();
  await expect(log.getByText("Translating…")).toHaveCount(0);
  await expect(source.last()).toHaveText("Please listen");
  send({ type: "status", status: "paused" });
  await expect(source).toHaveText([first.en, second.en, third.en]);
  await expect(log.getByText("Translation unavailable")).toBeVisible();
});

test("the studio follows the latest captions across resizes unless the host is reading history", async ({
  page,
}) => {
  const meeting = {
    ...session,
    title: "Sunday gathering with the families of our local community",
    demo: true,
    stream: undefined,
  };
  const captions = Array.from({ length: 20 }, (_, i) => ({
    id: i + 1,
    en: `This is sentence number ${i + 1} in the live meeting.`,
    es: `Esta es la frase número ${i + 1} de la reunión en vivo.`,
  }));
  await page.route("**/sessions", (route) => route.fulfill({ json: meeting }));
  await page.routeWebSocket("**/RECORDED/ws?host=1", (ws) => {
    ws.send(JSON.stringify({ type: "snapshot", session: meeting, listeners: 1, captions }));
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Start a session" }).click();
  await page.getByRole("button", { name: "Start demo" }).click();
  const log = page.getByRole("log", { name: "Session captions" });
  const latest = log.getByText(captions[19].es);
  await expect(log).toHaveAttribute("aria-live", "off");
  await expect(page.getByText("1 listener", { exact: true })).toHaveAttribute("aria-live", "off");
  await expect(latest).toBeInViewport({ ratio: 1 });
  const share = page.getByRole("complementary");
  const qrBox = await share.getByRole("img", { name: "Scan to join" }).boundingBox();
  const joinBox = await share.getByText(/Join at/).boundingBox();
  expect(qrBox!.y + qrBox!.height).toBeLessThan(joinBox!.y);
  // A warning can disappear just before rotation. The taller log clamps scrollTop,
  // then the narrower viewport reflows the text before that scroll event arrives.
  await log.evaluate((node) => {
    node.style.top = "-24px";
    void node.scrollTop;
    node.style.removeProperty("top");
    node.style.bottom = "120px";
    node.dispatchEvent(new Event("scroll"));
  });
  await expect(latest).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Jump to latest" })).toBeHidden();
  await log.evaluate((node) => node.style.removeProperty("bottom"));
  await page.setViewportSize({ width: 320, height: 640 });
  const title = page.getByRole("heading", { name: meeting.title });
  const fullTitle = page.getByRole("button", { name: "Full session title" });
  await expect(fullTitle).toHaveAttribute("aria-expanded", "false");
  const folded = await title.evaluate((node) => node.clientHeight);
  await fullTitle.click();
  await expect(fullTitle).toHaveAttribute("aria-expanded", "true");
  expect(await title.evaluate((node) => node.clientHeight)).toBeGreaterThan(folded);
  await fullTitle.click();
  await expect(latest).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(latest).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Copy link" })).toBeInViewport();
  const height = await log.evaluate((node) => node.clientHeight);
  await page.getByRole("button", { name: "Expand captions" }).click();
  await expect(page.getByRole("complementary")).toBeHidden();
  await expect(page.getByRole("button", { name: "Pause" })).toBeInViewport();
  expect(await log.evaluate((node) => node.clientHeight)).toBeGreaterThan(height);
  await expect(latest).toBeInViewport({ ratio: 1 });
  const qr = page.getByRole("button", { name: "Show QR code" });
  await qr.click();
  await expect(page.getByRole("dialog").getByRole("img", { name: "Scan to join" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(qr).toBeFocused();
  await expect(page.getByRole("complementary")).toBeHidden();
  const earlier = log.getByText(captions[9].en);
  await earlier.evaluate((p) => p.scrollIntoView({ block: "start" }));
  const jump = page.getByRole("button", { name: "Jump to latest" });
  await expect(jump).toBeVisible();
  await page.getByRole("button", { name: "Restore layout" }).click();
  await expect(earlier).toBeInViewport();
  await page.setViewportSize({ width: 1200, height: 760 });
  await expect(earlier).toBeInViewport();
  await jump.click();
  await expect(log).toBeFocused();
  await expect(latest).toBeInViewport({ ratio: 1 });
  const desktopHeight = await log.evaluate((node) => node.clientHeight);
  await page.getByRole("button", { name: "Expand captions" }).click();
  expect(await log.evaluate((node) => node.clientHeight)).toBeGreaterThan(desktopHeight);
  await expect(page.getByText("1 listener", { exact: true })).toBeInViewport();
  await expect(latest).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 667, height: 375 });
  await expect(qr).toBeInViewport({ ratio: 1 });
  await expect(latest).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "Restore layout" }).click();
  await expect(page.getByRole("link", { name: "Open listener view" })).toBeInViewport({ ratio: 1 });
  await expect(latest).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(667);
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

test("a listener finishes each translation before the next one starts, even when results race", async ({
  page,
}) => {
  await page.clock.install({ time: new Date("2026-01-01T12:00:00Z") });
  const first = { id: 1, en: "Every winter we gather", es: "" };
  const second = { id: 2, en: "with our family.", es: "" };
  const third = { id: 3, en: "We sing together.", es: "" };
  let send!: (event: unknown) => void;
  await page.routeWebSocket("**/RECORDED/ws", (ws) => {
    send = (event) => ws.send(JSON.stringify(event));
    send({
      type: "snapshot",
      session,
      listeners: 1,
      captions: [{ ...first, translationDraft: "Cada invierno" }, second],
    });
  });
  await page.goto("/s/RECORDED");
  const log = page.getByRole("log");
  const target = log.locator("p[lang=es]");
  await expect(target).toHaveText(["Cada invierno"]);
  const original = await target.elementHandle();
  await page.clock.pauseAt(new Date("2026-01-01T12:01:00Z"));
  const caption = (line: typeof first & { translationDraft?: string }) =>
    send({ type: "caption", caption: line });
  caption({ ...second, translationDraft: "con todos" });
  caption({ ...second, es: "con nuestra familia." });
  caption(third);
  caption({ ...third, translationDraft: "Cantamos juntos" });
  send({ type: "listeners", listeners: 3 });
  await expect(page.getByText("3 oyentes")).toBeVisible();
  await page.clock.runFor(700);
  await expect(target).toHaveText(["Cada invierno"]);

  caption({ ...first, es: "Cada invierno nos reunimos" });
  await expect(target).toHaveText(["Cada invierno nos"]);
  await page.clock.runFor(200);
  await expect(target).toHaveText(["Cada invierno nos reunimos", "con"]);
  await page.clock.runFor(600);
  await expect(target).toHaveText(["Cada invierno nos reunimos", "con nuestra familia.", "Cantamos juntos"]);
  expect(await original!.evaluate((p) => p.isConnected && p.textContent)).toBe("Cada invierno nos reunimos");
  await expect(log.locator(".translation.current")).toHaveText("Cantamos juntos");
});

test("a stalled translation releases later words and still accepts its final in place", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const first = { id: 1, en: "One", es: "" };
  const second = { id: 2, en: "Two", es: "Dos" };
  let send!: (event: unknown) => void;
  await page.routeWebSocket("**/RECORDED/ws", (ws) => {
    send = (event) => ws.send(JSON.stringify(event));
    send({ type: "snapshot", session, listeners: 1, captions: [first, second] });
  });
  await page.goto("/s/RECORDED");
  const translations = page.getByRole("log").locator("p[lang=es]");
  await expect(translations).toHaveText(["Dos"]);
  send({ type: "caption", caption: { ...first, es: "Uno" } });
  await expect(translations).toHaveText(["Uno", "Dos"]);
});

test("a bilingual listener joining mid-translation keeps live speech and skips failed lines", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const first = { id: 1, en: "We gather.", es: "" };
  const second = { id: 2, en: "We sing.", es: "Cantamos." };
  const third = { id: 3, en: "We listen.", es: "" };
  let send!: (event: unknown) => void;
  await page.routeWebSocket("**/RECORDED/ws", (ws) => {
    send = (event) => ws.send(JSON.stringify(event));
    send({ type: "snapshot", session, listeners: 1, captions: [first, second] });
  });
  await page.goto("/s/RECORDED");
  const log = page.getByRole("log");
  const target = log.locator("p[lang=es]");
  await expect(log).toContainText("Traduciendo");
  await page.getByRole("button", { name: "Ambos idiomas" }).click();
  send({ type: "caption", caption: third, draft: "Next" });
  await expect(log.locator("p[lang=en]")).toHaveText([first.en, second.en, third.en, "Next"]);
  await expect(target).toHaveCount(0);
  send({ type: "caption", caption: { ...first, translationDraft: "Nos reunimos" } });
  await expect(target).toHaveText(["Nos reunimos"]);
  send({ type: "caption", caption: { ...first, translationFailed: true } });
  await expect(target).toHaveText([second.es]);

  send({ type: "caption", caption: { ...third, es: "Escuchamos." } });
  send({ type: "caption", caption: { ...second, es: "Cantamos juntos." } });
  send({ type: "caption", caption: { ...first, translationDraft: "Antiguo" } });
  send({ type: "status", status: "live", draft: "Next week" });
  await expect(log.locator("p[lang=en]").last()).toHaveText("Next week");
  await expect(target).toHaveText([second.es, "Escuchamos."]);
});

test("reconnecting after a pause keeps released translations and accepts a late final", async ({ page }) => {
  const first = { id: 1, en: "One", es: "" };
  const second = { id: 2, en: "Two", es: "Dos" };
  let resumed = false;
  let send!: (event: unknown) => void;
  let disconnect!: () => void;
  await page.routeWebSocket("**/RECORDED/ws", (ws) => {
    send = (event) => ws.send(JSON.stringify(event));
    disconnect = () => void ws.close({ code: 4001 });
    send({ type: "snapshot", session, listeners: resumed ? 2 : 1, captions: [first, second] });
  });
  await page.goto("/s/RECORDED");
  const log = page.getByRole("log");
  const translations = log.locator("p[lang=es]");
  await expect(log).toContainText("Traduciendo");
  await expect(translations).toHaveCount(0);
  send({ type: "status", status: "paused" });
  send({ type: "status", status: "live" });
  await expect(translations).toHaveText(["Dos"]);
  resumed = true;
  disconnect();
  await expect(page.getByText("2 oyentes")).toBeVisible();
  await expect(translations).toHaveText(["Dos"]);
  send({ type: "caption", caption: { ...first, es: "Uno" } });
  await expect(translations).toHaveText(["Uno", "Dos"]);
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
    // A pause releases completed translations even if an older job is still
    // finishing. Its final can arrive after the speaker resumes.
    send({ type: "snapshot", session: { ...session, status: "paused" }, listeners: 1, captions });
    send({ type: "status", status: "live" });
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

test("source and translation previews update in place, with no rewind, duplicates or stale drafts", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await page.clock.install({ time: new Date("2026-01-01T12:00:00Z") });
  let send!: (event: unknown) => void;
  await page.routeWebSocket("**/RECORDED/ws", (ws) => {
    send = (event) => ws.send(JSON.stringify(event));
    send({ type: "snapshot", session, listeners: 1, captions: [] });
  });
  await page.goto("/s/RECORDED");
  await page.getByRole("button", { name: "Ambos idiomas" }).click();
  await page.clock.pauseAt(new Date("2026-01-01T12:01:00Z"));
  const log = page.getByRole("log");
  const source = log.locator("p[lang=en]");
  const target = log.locator("p[lang=es]");
  send({ type: "status", status: "live", draft: "We are glad to see you here today" });
  await expect(source).toHaveText("We");
  const draft = await source.elementHandle();
  await page.clock.runFor(320);
  await expect(source).toHaveText("We are glad to see you here today");
  const line = { id: 1, en: "We are glad to see you", es: "" };
  send({ type: "caption", caption: line, draft: "here today" });
  await expect(source).toHaveText([line.en, "here today"]);
  expect(await draft!.evaluate((p) => p.isConnected && p.textContent)).toBe(line.en);
  const preview = (translationDraft: string) =>
    send({ type: "caption", caption: { ...line, translationDraft } });
  preview("Nos alegra");
  await expect(target).toHaveText("Nos");
  const translated = await target.elementHandle();
  await page.clock.runFor(100);
  await expect(target).toHaveText("Nos alegra");
  preview("Nos alegra mucho poder verles");
  await expect(target).toHaveText("Nos alegra mucho");
  await expect(target).toHaveAttribute("aria-busy", "true");
  const es = "Nos alegra mucho poder verles a todos.";
  send({ type: "caption", caption: { ...line, es } });
  await expect(target).toHaveText(/^Nos alegra mucho poder/);
  await page.clock.runFor(320);
  await expect(target).toHaveText(es);
  await expect(target).toHaveAttribute("aria-busy", "false");
  expect(await translated!.evaluate((p) => p.isConnected && p.textContent)).toBe(es);
  await expect(source).toHaveText([line.en, "here today"]);

  const second = { id: 2, en: "here today.", es: "" };
  send({ type: "caption", caption: second });
  send({ type: "caption", caption: { ...second, translationDraft: "aquí" } });
  await expect(target).toHaveText([es, "aquí"]);
  send({ type: "caption", caption: second });
  await expect(target).toHaveText([es]);
  send({ type: "caption", caption: { ...second, translationDraft: "aquí" } });
  await expect(target).toHaveCount(2);
  send({ type: "status", status: "paused" });
  send({ type: "status", status: "live" });
  await expect(target).toHaveText([es]);
});

test("a translation-only viewer sees a snapshot preview immediately and loses it on disconnect", async ({
  page,
}) => {
  let disconnect!: () => void;
  const line = { id: 1, en: "Good morning.", es: "", translationDraft: "¡Buenos días" };
  await page.routeWebSocket("**/RECORDED/ws", (ws) => {
    disconnect = () => void ws.close({ code: 4001 });
    ws.send(JSON.stringify({ type: "snapshot", session, listeners: 1, captions: [line] }));
  });
  await page.goto("/s/RECORDED");
  const log = page.getByRole("log");
  await expect(log.locator("p[lang]")).toHaveText([line.translationDraft]);
  await expect(log.locator(".waiting")).toHaveCount(0);
  disconnect();
  await expect(log.locator("p[lang]")).toHaveCount(0);
});

test("following eases a new line, respects a reader scrolling away and snaps for reduced motion", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install({ time: new Date("2026-01-01T12:00:00Z") });
  let send!: (event: unknown) => void;
  const lines = Array.from({ length: 20 }, (_, index) => ({
    id: index + 1,
    en: "Line",
    es: "Línea " + index,
  }));
  await page.routeWebSocket("**/RECORDED/ws", (ws) => {
    send = (event) => ws.send(JSON.stringify(event));
    send({ type: "snapshot", session, listeners: 1, captions: lines });
  });
  await page.goto("/s/RECORDED");
  const log = page.getByRole("log");
  const gap = () => log.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop);
  const append = async (id: number) => {
    const es = "Línea" + id;
    send({ type: "caption", caption: { id, en: "Line", es } });
    await expect(log.locator("p[lang]").last()).toHaveText(es);
  };
  await expect(log.getByText("Línea 19")).toBeInViewport();
  await page.clock.pauseAt(new Date("2026-01-01T12:01:00Z"));
  await append(21);
  const initial = await gap();
  expect(initial).toBeGreaterThan(30);
  await page.clock.runFor(48);
  expect(await gap()).toBeGreaterThan(0);
  expect(await gap()).toBeLessThan(initial);
  await page.clock.runFor(112);
  expect(await gap()).toBeLessThan(2);
  await append(22);
  await page.clock.runFor(32);
  const position = await log.evaluate((node) => (node.scrollTop -= 180));
  await page.clock.runFor(250);
  expect(await log.evaluate((node) => node.scrollTop)).toBeCloseTo(position, 0);
  const jump = page.getByRole("button", { name: "Ir al final" });
  await expect(jump).toBeVisible();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await jump.click();
  await append(23);
  expect(await gap()).toBeLessThan(2);
});

test("ending mid-preview saves the final rehearsal translation even when the socket trails the reply", async ({
  page,
}) => {
  const meeting = { ...session, demo: true, stream: undefined };
  let send!: (event: unknown) => void;
  const first = { id: 1, en: "Welcome.", es: "Bienvenidos." };
  const next = { id: 2, en: "Thanks everyone.", es: "" };
  await page.route("**/sessions", (route) => route.fulfill({ json: meeting }));
  await page.routeWebSocket("**/RECORDED/ws?host=1", (ws) => {
    send = (event) => ws.send(JSON.stringify(event));
    send({
      type: "snapshot",
      session: meeting,
      listeners: 0,
      captions: [first, { ...next, translationDraft: "Gracias" }],
    });
  });
  await page.route("**/RECORDED/end", (route) => route.fulfill({ json: { ...meeting, status: "ended" } }));
  await page.goto("/");
  await page.getByRole("button", { name: "Start a session" }).click();
  await page.getByRole("button", { name: "Start demo" }).click();
  await expect(page.getByRole("log")).toContainText("Gracias");
  await page.getByRole("button", { name: "End session" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "End session" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  send({ type: "caption", caption: { ...next, es: "Gracias a todos." } });
  send({ type: "status", status: "ended" });
  await page.getByRole("link", { name: "View transcript" }).click();
  await page.getByLabel("Transcript language").selectOption("es");
  await expect(page.locator(".article-body")).toContainText("Bienvenidos. Gracias a todos.");
});
