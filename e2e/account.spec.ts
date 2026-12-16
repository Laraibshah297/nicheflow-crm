import bcrypt from "bcryptjs";
import { expect, test } from "@playwright/test";
import { db, latestEmail } from "./db";
import { alert, uniq } from "./helpers";

test("forgot password: email link → new password → other sessions signed out", async ({ page, browser }) => {
  const email = `reset+${uniq()}@example.com`;
  await db.user.create({ data: { email, name: "Rita Reset", passwordHash: await bcrypt.hash("old-password-1", 10) } });

  // Another device, signed in with the old password.
  const other = await (await browser.newContext()).newPage();
  await other.goto("/login");
  await other.fill("#email", email);
  await other.fill("#password", "old-password-1");
  await other.click("button[type=submit]");
  await other.waitForURL(/\/onboarding/);

  await page.goto("/login");
  await page.locator("[data-forgot-link]").click();
  await page.waitForURL(/\/forgot-password/);
  await page.fill("#email", email);
  await page.getByRole("button", { name: "Email me a reset link" }).click();
  await expect(page.locator("[data-reset-sent]")).toBeVisible();

  const mail = await latestEmail(email, "password.reset");
  const path = mail?.text.match(/\/reset-password\/[A-Za-z0-9_-]{43}/)?.[0];
  expect(path).toBeTruthy();
  await page.goto(path as string);
  await expect(page.getByText(email)).toBeVisible();
  await page.fill("#password", "new-password-1");
  await page.fill("#confirm", "different-1");
  await page.getByRole("button", { name: "Set new password" }).click();
  await expect(page.getByText("The passwords don't match")).toBeVisible();
  await page.fill("#confirm", "new-password-1");
  await page.getByRole("button", { name: "Set new password" }).click();
  await page.waitForURL(/\/onboarding/); // signed in on this device

  // The link is single use.
  await page.goto(path as string);
  await expect(page.locator("[data-reset-invalid]")).toBeVisible();

  // The other device is signed out.
  await other.goto("/onboarding");
  await expect(other).toHaveURL(/\/login/);
  await other.fill("#email", email);
  await other.fill("#password", "old-password-1");
  await other.click("button[type=submit]");
  await expect(alert(other)).toContainText("Incorrect email or password");
  await other.context().close();
});
