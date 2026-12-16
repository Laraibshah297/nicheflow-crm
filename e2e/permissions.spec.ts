import { expect, test } from "@playwright/test";
import { W, alert, login, users } from "./helpers";

test.beforeEach(async ({ page }) => login(page, users.staff));

test("staff cannot open settings, export or import", async ({ page }) => {
  await page.goto(`${W}/settings`);
  await expect(page.getByRole("heading", { name: "Settings are for admins" })).toBeVisible();
  await page.goto(`${W}/settings/booking-page`);
  await expect(page.getByRole("heading", { name: "Settings are for admins" })).toBeVisible();
  await expect(page.locator("[data-booking-page-form]")).toHaveCount(0);

  const res = await page.request.get(`${W.replace("/w/", "/api/w/")}/export/entities`);
  expect(res.status()).toBe(403);

  await page.goto(`${W}/entities`);
  await expect(page.locator("[data-import-link]")).toHaveCount(0);
  await page.goto(`${W}/entities/import`);
  await expect(alert(page)).toContainText("Only managers and above can import");
  await expect(page.locator("[data-import-wizard]")).toHaveCount(0);
  await page.goto(`${W}/pipeline`);
  await expect(page.locator("[data-import-link]")).toHaveCount(0);
  await page.goto(`${W}/pipeline/import`);
  await expect(alert(page)).toContainText("Only managers and above can import");
  await expect(page.locator("[data-import-wizard]")).toHaveCount(0);
});

test("another workspace is a 404 for non-members", async ({ page }) => {
  const res = await page.goto("/w/veritas-law");
  expect(res?.status()).toBe(404);
});
