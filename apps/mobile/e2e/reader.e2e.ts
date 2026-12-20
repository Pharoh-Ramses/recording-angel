import { expect, test, type WebSocketRoute } from "@playwright/test";
import type { SessionEvent } from "@angel/protocol";

test("create, pause, resume, join by link and end on the local API", async ({ page, context }) => {
  await page.goto("/");
  await page.getByText("Try a live demo").click({ timeout: 45000 });
  await expect(page.getByText(/Bienvenidos/)).toBeVisible();
  await page.getByText("Both").click();
  await expect(page.getByText(/Welcome, everyone/)).toBeVisible();
  const code = await page.getByText(/^[A-Z0-9]{8}$/).textContent();
  await page.getByText("Pause", { exact: true }).click();
  const guest = await context.newPage();
  await guest.goto("/");
  await guest.getByPlaceholder("8-character code or link").fill("http://localhost:8086/s/" + code);
  await guest.getByText("Join session", { exact: true }).click();
  await expect(guest.getByText("Paused", { exact: true })).toBeVisible();
  await page.getByText("Resume").click();
  await expect(guest.getByText(/Gracias por/).first()).toBeVisible();
  await page.getByText("End", { exact: true }).click();
  await expect(guest.getByText("Session ended")).toBeVisible();
  await guest.getByRole("button", { name: "Back home" }).click();
  await guest.getByPlaceholder("8-character code or link").fill(code!.toLowerCase());
  await guest.getByText("Join session", { exact: true }).click();
  await expect(guest.getByText("Live captions are no longer available.")).toBeVisible();
});

test("a burst of translation previews and a reconnect preserve the reader’s place", async ({ page }) => {
  const session = {
    code: "ABCD1234",
    title: "Stream",
    source: "en",
    target: "es",
    demo: false,
    status: "live",
    startedAt: 1,
  } as const;
  const captions = Array.from({ length: 20 }, (_, i) => ({
    id: i + 1,
    en: "Original " + i,
    es: "Final " + i,
  }));
  let peer: WebSocketRoute;
  let connections = 0;
  const send = (message: SessionEvent) => peer.send(JSON.stringify(message));
  const row = { id: 21, en: "Thanks", es: "" };
  await page.routeWebSocket("**/sessions/ABCD1234/ws", (ws) => {
    peer = ws;
    connections++;
    send({
      type: "snapshot",
      session,
      listeners: 1,
      captions: [...captions, { ...row, translationDraft: connections === 1 ? "Gra" : "Rejoined" }],
      draft: "Next phrase",
    });
  });
  await page.goto("/s/ABCD1234");
  await expect(page.getByText("Gra", { exact: true })).toBeInViewport({ timeout: 20000 });
  await expect(page.getByText("Next phrase")).toHaveCount(0);
  await page.getByText("Both").click();
  const log = page.getByLabel("Live captions", { exact: true });
  await expect(page.getByText("Next phrase")).toBeInViewport();
  for (const translationDraft of ["Grac", "Graci", "Gracia", "Gracias"]) {
    send({ type: "caption", caption: { ...row, translationDraft } });
  }
  await expect(page.getByText("Gracias", { exact: true })).toHaveCount(1);
  send({ type: "caption", caption: row });
  await expect(page.getByText("Gracias", { exact: true })).toHaveCount(0);
  send({ type: "caption", caption: { ...row, es: "Muchas gracias" } });
  await expect(page.getByText("Muchas gracias")).toBeInViewport();
  await expect(page.getByText("Next phrase")).toBeInViewport();
  await log.evaluate((el) => (el.scrollTop = 50));
  const jump = page.getByRole("button", { name: "Jump to latest" });
  await expect(jump).toBeVisible();
  send({ type: "caption", caption: { id: 22, en: "Next phrase", es: "" } });
  await expect(page.getByText("Next phrase")).not.toBeInViewport();
  await expect(page.getByText("Original 1", { exact: true })).toBeInViewport();
  await jump.click();
  await expect(page.getByText("Next phrase")).toBeInViewport();
  await peer!.close({ code: 4001 });
  await expect(page.getByText("Rejoined")).toBeInViewport();
  await expect(page.getByText("Thanks")).toHaveCount(1);
  await page.getByRole("button", { name: "Larger text" }).click();
  await page.getByRole("button", { name: "Dark mode" }).click();
  await page.getByText("English").click();
  await expect(page.getByText("Rejoined")).toHaveCount(0);
  await expect(page.getByText("Next phrase")).toBeInViewport();
});

test("read a shared post by token and fall back gracefully when revoked", async ({ page }) => {
  const token = "A".repeat(43);
  await page.route("**/shared/" + token, (route) =>
    route.fulfill({
      json: {
        talk: { title: "A talk", startedAt: 1, source: "en", target: "es" },
        captions: [],
        post: {
          en: { title: "English", summary: "", body: "Welcome.\n\nThank you." },
          es: { title: "Spanish", summary: "", body: "Bienvenidos.\n\nGracias." },
        },
      },
    }),
  );
  await page.goto("/");
  const field = page.getByPlaceholder("8-character code or link");
  await field.fill("http://localhost:8086/share#" + token);
  await page.getByText("Read transcript").click();
  await expect(page.getByText("Gracias.")).toBeVisible();
  await page.getByText("Both").click();
  await expect(page.getByText("Thank you.")).toBeVisible();
  await page.getByRole("button", { name: "Back home" }).click();
  await field.fill("http://localhost:8086/share#" + "B".repeat(43));
  await page.getByText("Read transcript").click();
  await expect(page.getByText("This link is no longer valid.")).toBeVisible();
});
