import { expect, test } from "@playwright/test";

test("a host can find, read, edit, and delete a rehearsal in the dashboard", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Dashboard" }).click();
  await expect(page.getByText("Your first meeting")).toBeVisible();
  await page.getByRole("link", { name: "New session" }).click();
  await page.getByLabel("Meeting name").fill("Ward conference");
  await page.getByRole("button", { name: "Start demo" }).click();
  await expect(page.getByText(/Welcome, everyone/).first()).toBeVisible();
  await page.getByRole("button", { name: "End session" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "End session" }).click();
  await page.getByRole("link", { name: "View transcript" }).click();
  await expect(page.getByRole("article")).toContainText("Ward conference");
  await page.getByRole("button", { name: "Edit transcript" }).click();
  await page.getByLabel("Title", { exact: true }).fill("Taking care of our neighbors");
  await page.getByLabel("Summary").fill("A reflection on serving our community.");
  await page.getByLabel("Transcript").fill("Welcome to the meeting.\n\nHow can we serve?");
  await page.getByRole("button", { name: "Español" }).click();
  await page.getByLabel("Transcript").fill("Bienvenidos a la reunión.\n\n¿Cómo podemos servir?");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toHaveText("Changes saved");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Taking care of our neighbors" })).toBeVisible();
  await expect(page.getByText("How can we serve?", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Both languages" }).click();
  await expect(page.getByText("¿Cómo podemos servir?", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Edit transcript" }).click();
  await page.getByLabel("Title", { exact: true }).fill("Discard this");
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("link", { name: "My meetings" }).click();
  await page.getByRole("button", { name: /Saved/ }).click();
  await expect(page.getByText("Taking care of our neighbors")).toHaveCount(0);
  await page.getByRole("button", { name: /Hosted/ }).click();
  await page.getByRole("searchbox").fill("unrelated talk");
  await expect(page.getByText("No matching meetings.")).toBeVisible();
  await page.getByRole("searchbox").fill("ward conference");
  await expect(page.getByText("A reflection on serving our community.")).toBeVisible();
  await page.getByText("Taking care of our neighbors").click();
  await page.getByRole("button", { name: "Delete transcript" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete transcript" }).click();
  await expect(page.getByText("Your first meeting")).toBeVisible();
});

test("shared posts display the corrected text on a phone without host controls", async ({ page }) => {
  const token = "a".repeat(43);
  await page.setViewportSize({ width: 360, height: 760 });
  await page.route("**/shared/" + token, (route) =>
    route.fulfill({
      json: {
        talk: { title: "Ward conference", source: "en", startedAt: 1700000000000 },
        captions: [],
        post: {
          en: {
            title: "Quiet acts of service",
            summary: "A neighbor needs a hand.",
            body: "Hello.\n\nIt started with a visit.",
          },
          es: {
            title: "Pequeños actos de servicio",
            summary: "Un vecino necesita ayuda.",
            body: "Hola.\n\nTodo empezó con una visita.",
          },
        },
      },
    }),
  );
  await page.goto("/share#" + token);
  await expect(page.getByRole("heading", { name: "Quiet acts of service" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Edit|Delete|Share/ })).toHaveCount(0);
  await page.locator("summary").click();
  await page.getByRole("button", { name: "Español" }).click();
  await expect(page.getByRole("heading", { name: "Pequeños actos de servicio" })).toBeVisible();
  await expect(page.getByText("Todo empezó con una visita.")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});
