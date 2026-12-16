import { expect, test } from "@playwright/test";
import { W, login, uniq, users } from "./helpers";

const pages = ["", "/entities", "/pipeline", "/tasks", "/invoices", "/notifications", "/entities/import", "/pipeline/import", "/trash", "/settings/booking-page"];

test("core pages fit a phone screen and the bell is reachable", async ({ page }) => {
  await login(page, users.admin, `${W}/tasks`);
  // A long title is what pushes a list wider than the screen if a grid lets it.
  await page.fill("#quick-task", `Phone the lab about the replacement crown shade for the upper left molar ${uniq()}`);
  await page.getByRole("button", { name: "Add" }).click();
  await expect(page.locator("[data-task]").filter({ hasText: "replacement crown shade" }).first()).toBeVisible();
  for (const p of pages) {
    await page.goto(`${W}${p}`);
    await page.waitForLoadState("networkidle");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `horizontal overflow on ${p || "/"}`).toBeLessThanOrEqual(1);
  }
  // The public booking page, as a client sees it.
  await page.goto(`/book/smile-dental`);
  await page.locator("[data-book-service]").first().click();
  await page.locator("[data-book-date]").nth(2).click();
  await expect(page.locator("[data-book-slot], [data-book-no-slots]").first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), "overflow on /book").toBeLessThanOrEqual(1);
  await page.goto(`${W}/tasks`);
  const bell = page.locator("[data-bell]:visible").first();
  await bell.click();
  await expect(page.locator("[data-bell-panel]:visible")).toBeVisible();
});
