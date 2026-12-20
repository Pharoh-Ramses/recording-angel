import { expect, test, type Page } from "@playwright/test";
import jsQR from "jsqr";

async function decodeQr(page: Page, scope = page.getByRole("complementary")) {
  const png = await scope.getByRole("img", { name: "Scan to join" }).screenshot();
  const { pixels, width, height } = await page.evaluate(async (data) => {
    const image = new Image();
    image.src = "data:image/png;base64," + data;
    await image.decode();
    const canvas = document.createElement("canvas");
    const { width, height } = image;
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    return { pixels: Array.from(context.getImageData(0, 0, width, height).data), width, height };
  }, png.toString("base64"));
  const qr = jsQR(new Uint8ClampedArray(pixels), width, height);
  if (!qr) throw new Error("Could not read the QR code");
  return qr.data;
}

test("a host shares captions with a phone by QR and a second guest by code", async ({
  page: host,
  browser,
}) => {
  await host.goto("/");
  await host.getByRole("button", { name: "Start a session" }).click();
  await host.getByLabel("Meeting name").fill("Sunday talks");
  await host.getByRole("button", { name: "Start demo" }).click();
  await expect(host.getByRole("heading", { name: "Sunday talks" })).toBeVisible();
  const link = await decodeQr(host);
  const code = link.split("/").pop()!;
  expect(code).toMatch(/^[A-Z0-9]{8}$/);
  expect(link).toBe(new URL(`/s/${code}`, host.url()).href);
  expect((await host.locator(".share-code strong").innerText()).replace(" ", "")).toEqual(code);
  await host.getByRole("button", { name: "Scan to join" }).click();
  const projection = host.getByRole("dialog");
  const projectedQr = projection.getByRole("img", { name: "Scan to join" });
  await expect(projectedQr).toBeInViewport({ ratio: 1 });
  expect(await projectedQr.evaluate((qr) => qr.getBoundingClientRect().height / innerHeight)).toBeGreaterThan(
    0.7,
  );
  expect(await decodeQr(host, projection)).toBe(link);
  await host.keyboard.press("Escape");

  const phone = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await phone.goto(link);
  await expect(phone.getByText(/Bienvenidos. Me alegra/).first()).toBeVisible();
  await expect(phone.getByText(/Welcome, everyone/)).toHaveCount(0);
  await phone.getByRole("button", { name: "Ambos idiomas" }).click();
  await expect(phone.getByText(/Welcome, everyone/).first()).toBeVisible();
  await phone.getByRole("button", { name: "Ampliar texto" }).click();
  await expect(phone.getByRole("log")).toHaveCSS("font-size", "30px");
  await phone.locator("summary").click();
  await phone.getByRole("button", { name: "English" }).click();
  await expect(phone.getByRole("button", { name: "Both languages" })).toBeVisible();

  const guest = await browser.newPage();
  await guest.goto("/");
  await guest.getByRole("button", { name: "Join a session" }).click();
  await guest.getByLabel("Session code").fill(code.toLowerCase());
  await guest.getByRole("button", { name: "Join session" }).click();
  await expect(guest).toHaveURL(link);
  await expect(host.getByText("2 listeners")).toBeVisible();
  await host.getByRole("button", { name: "Pause" }).click();
  await expect(guest.getByRole("status")).toContainText("En pausa");
  await expect(phone.getByRole("status")).toContainText("Paused");
  await guest.reload();
  await expect(guest.getByText(/Bienvenidos/).first()).toBeVisible();
  await host.getByRole("button", { name: "Resume" }).click();
  await expect(guest.getByRole("status")).toContainText("En vivo");
  await expect(guest.getByText(/Gracias por enviarnos/).first()).toBeVisible();
  await host.getByRole("button", { name: "End session" }).click();
  await host.getByRole("dialog").getByRole("button", { name: "End session" }).click();
  await expect(guest.getByRole("status")).toContainText("Finalizada");
  await expect(phone.getByRole("status")).toContainText("Ended");
  await guest.reload();
  await expect(guest.getByRole("heading")).toContainText("Sesión finalizada");
  await expect(guest.getByText(/Bienvenidos/)).toHaveCount(0);
  await guest.close();
  await phone.close();
});

test("an invalid link lets a listener go home without an account", async ({ page }) => {
  await page.goto("/s/00000000");
  await expect(page.getByText("Session unavailable")).toBeVisible();
  await page.getByText("Back home").click();
  await expect(page.getByRole("button", { name: "Join a session" })).toBeVisible();
});

test("the phone view survives a dropped connection without duplicating a caption", async ({
  page,
  browser,
}) => {
  await page.goto("/");
  await page.getByText("Start a session").click();
  await page.getByText("Start demo").click();
  const guest = await browser.newPage({ viewport: { width: 360, height: 740 } });
  let reconnect = false;
  await guest.routeWebSocket("**/ws", (ws) => {
    const server = ws.connectToServer();
    server.onMessage((data) => {
      ws.send(data);
      if (!reconnect && String(data).includes("Bienvenidos")) {
        reconnect = true;
        ws.close({ code: 4001 });
      }
    });
  });
  await guest.goto(await decodeQr(page));
  await expect(guest.getByText(/Bienvenidos/)).toHaveCount(1);
  await expect(guest.getByText(/Gracias por/)).toBeVisible();
  expect(reconnect).toBe(true);
  await expect(guest.getByText(/Bienvenidos/)).toHaveCount(1);
  await page.getByText("End session").click();
  await page.getByRole("dialog").getByText("End session", { exact: true }).click();
  await expect(guest.getByRole("status")).toContainText("Finalizada");
  await guest.close();
});

test("a blank meeting can be translated, shared and edited without English or Spanish", async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  await page.getByRole("button", { name: "Start a session" }).click();
  await expect(page.getByLabel("Meeting name")).toHaveValue("");
  const source = page.getByLabel("Spoken language");
  const target = page.getByLabel("Translate to");
  await expect(source.locator("option")).toHaveCount(12);
  await source.selectOption("es");
  await expect(target).toHaveValue("en");
  await source.selectOption("pt");
  await target.selectOption("fr");
  await page.getByRole("button", { name: "Swap languages" }).click();
  await expect(source).toHaveValue("fr");
  await expect(target).toHaveValue("pt");
  await page.getByRole("button", { name: "Start demo" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /^Meeting · / })).toBeVisible();
  await expect(page.getByText("0 listeners")).toBeVisible();
  await expect(page.getByText("Sample captions")).toBeInViewport();
  await expect(page.getByRole("log")).toContainText("Bienvenue");
  await expect(page.getByRole("log")).toContainText("Boas-vindas");
  const guest = await browser.newPage({ viewport: { width: 320, height: 640 } });
  const url = await page.getByRole("link", { name: "Open listener view" }).getAttribute("href");
  expect(await decodeQr(page)).toBe(url);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copy code" }).click();
  const feedback = page.getByRole("complementary").getByRole("status");
  await expect(feedback).toHaveText("Code copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url!.split("/").pop());
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(feedback).toHaveText("Link copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);
  await page.getByRole("button", { name: "Scan to join" }).click();
  await expect(page.getByRole("dialog")).toContainText(new URL(url!).host);
  await guest.goto(url!);
  await expect(page.getByRole("dialog")).toContainText("1 listener");
  await expect(guest.getByText("1 ouvinte")).toBeVisible();
  await expect(guest.getByRole("log")).toContainText("Boas-vindas");
  await expect(guest.getByRole("log")).not.toContainText("Bienvenue");
  await guest.getByRole("button", { name: "Ambos os idiomas" }).click();
  await expect(guest.getByRole("log")).toContainText("Bienvenue");
  await guest.locator("summary").click();
  await guest.getByRole("button", { name: "Français" }).click();
  await expect(guest.getByRole("button", { name: "Les deux langues" })).toBeVisible();
  expect(await guest.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await guest.close();
  await expect(page.getByRole("dialog")).toContainText("0 listeners");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Scan to join" })).toBeFocused();
  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.getByText("Captions paused")).toBeVisible();
  await expect(page.locator(".waveform")).toHaveCount(0);
  await page.getByRole("button", { name: "Resume" }).click();
  await expect(page.locator(".waveform")).toBeVisible();
  await page.getByRole("button", { name: "End session" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "End session" }).click();
  await page.getByRole("link", { name: "View transcript" }).click();
  await page.getByLabel("Transcript language").selectOption("pt");
  await expect(page.locator(".article-body")).toContainText("Boas-vindas");
  await page.getByRole("button", { name: "Edit transcript" }).click();
  await expect(page.getByRole("button", { name: "Português" })).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("Title", { exact: true }).fill("Biblioteca");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toHaveText("Changes saved");
  await expect(page.getByLabel("Transcript language")).toHaveValue("pt");
  await expect(page.getByRole("heading", { name: "Biblioteca" })).toBeVisible();
  await page.getByRole("link", { name: "My meetings" }).click();
  await page.getByRole("searchbox").fill("biblioteca");
  await expect(page.getByRole("listitem")).toContainText("Français");
});

test("Arabic and English captions keep their own direction while processing and paused", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const session = {
    code: "TEXT2345",
    status: "live",
    source: "en",
    target: "ar",
    demo: true,
    title: "Design review",
    startedAt: Date.now(),
  };
  let send!: (value: unknown) => void;
  await page.routeWebSocket("**/TEXT2345/ws", (ws) => {
    send = (event) => ws.send(JSON.stringify(event));
    send({
      type: "snapshot",
      session,
      captions: [{ id: 1, en: "Welcome.", ar: "مرحبًا." }],
      listeners: 3,
      transcribing: true,
    });
  });
  await page.goto("/s/TEXT2345");
  await expect(page.getByRole("status")).toContainText("تحويل الكلام");
  await page.getByRole("button", { name: "اللغتان" }).click();
  await expect(page.getByText("مرحبًا.")).toHaveCSS("direction", "rtl");
  await expect(page.getByText("Welcome.")).toHaveCSS("direction", "ltr");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  send({ type: "status", status: "paused" });
  await expect(page.getByRole("status")).toContainText("متوقف مؤقتًا");
  await expect(page.getByRole("status")).not.toContainText("تحويل الكلام");
});
