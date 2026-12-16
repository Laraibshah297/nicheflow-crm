import { expect, test } from "@playwright/test";
import { W, login, trackErrors, users } from "./helpers";

test("email an invoice and open its public share link", async ({ page, browser, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const errors = trackErrors(page);
  await login(page, users.admin, `${W}/invoices`);
  const row = page.locator("tr[data-invoice]").filter({ hasNotText: /Void/i }).first();
  const number = (await row.getAttribute("data-invoice")) ?? "";
  await row.getByRole("link").first().click();
  await expect(page).toHaveURL(/open=/);

  await page.getByRole("button", { name: "Email", exact: true }).click();
  const panel = page.locator("[data-send-panel]");
  await expect(panel).toBeVisible();
  await panel.getByLabel("To").fill("client@example.com");
  await panel.getByLabel(/Message/).fill("Thanks for visiting — your bill is below.");
  await panel.getByRole("button", { name: "Send" }).click();
  await expect(page.locator("[data-sent-to]")).toContainText("client@example.com");

  await page.getByRole("button", { name: /Copy link/ }).click();
  const url = await page.locator("[data-share-url]").inputValue();
  expect(url).toMatch(/\/share\/invoices\//);

  // The share page needs no account.
  const guest = await browser.newContext();
  const shared = await guest.newPage();
  // The link is built from the public app URL; open the same path on the server under test.
  await shared.goto(new URL(new URL(url).pathname, baseURL).toString());
  await expect(shared.locator("[data-invoice-document]")).toContainText(number);
  await expect(shared.locator("[data-invoice-document]")).toContainText("Smile Dental Clinic");
  await guest.close();

  await page.reload();
  await expect(page.getByText("Viewed by client")).toBeVisible();
  errors.assertNone();
});

test("a made-up share token is a 404", async ({ page }) => {
  const res = await page.goto("/share/invoices/not-a-real-token-aaaaaaaaaaaaaaaaaaaaaaaa");
  expect(res?.status()).toBe(404);
});
