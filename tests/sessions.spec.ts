import { expect, test, type Page } from "@playwright/test";
import jsQR from "jsqr";

async function decodeQr(page: Page) {
  const png = await page.getByRole("img", { name: "Scan to join" }).screenshot();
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

  const phone = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await phone.goto(link);
  await expect(phone.getByText(/Bienvenidos, hermanos y hermanas/).first()).toBeVisible();
  await expect(phone.getByText(/Welcome, brothers/)).toHaveCount(0);
  await phone.getByRole("button", { name: "Ambos idiomas" }).click();
  await expect(phone.getByText(/Welcome, brothers/).first()).toBeVisible();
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
  await expect(guest.getByText(/Gracias por la bondad/).first()).toBeVisible();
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
  await expect(page.getByText("Sesión no disponible")).toBeVisible();
  await page.getByText("Volver al inicio").click();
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
