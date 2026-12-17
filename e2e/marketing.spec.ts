import { expect, test } from "@playwright/test";
import { trackErrors } from "./helpers";

test("landing, vocabulary switcher, pricing and legal pages", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("speaks your industry");
  await page.click('[data-vocab-tab="garage"]');
  await expect(page.locator("[data-vocab-title]")).toHaveText("Job Cards");
  await page.click('[data-vocab-tab="law"]');
  await expect(page.locator("[data-vocab-title]")).not.toHaveText("Job Cards");

  await page.locator("[data-site-header]").getByRole("link", { name: "Pricing" }).click();
  await expect(page).toHaveURL(/\/pricing$/);
  await expect(page.locator("[data-plan]")).toHaveCount(3);
  await expect(page.locator('[data-plan="pro"]')).toContainText("$29");

  await page.locator("[data-site-footer]").getByRole("link", { name: "Terms of Service" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Terms of Service" })).toBeVisible();
  await page.locator("[data-site-footer]").getByRole("link", { name: "Privacy Policy" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Privacy Policy" })).toBeVisible();

  await page.goto("/signup");
  await expect(page.locator("[data-signup-legal]").getByRole("link", { name: "Terms of Service" })).toHaveAttribute("href", "/terms");
  errors.assertNone();
});

test("social card and sitemap", async ({ request }) => {
  const og = await request.get("/opengraph-image");
  expect(og.status()).toBe(200);
  expect(og.headers()["content-type"]).toContain("image/png");
  const sitemap = await (await request.get("/sitemap.xml")).text();
  for (const p of ["/pricing", "/terms", "/privacy"]) expect(sitemap).toContain(p);
});
