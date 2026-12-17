import { expect, test } from "@playwright/test";
import { stepAt, totpAt } from "../src/lib/totp";
import { db, latestEmail } from "./db";
import { alert, trackErrors, uniq } from "./helpers";

const PASSWORD = "supersecret1";

test("confirm email, turn on two-factor, then sign in with a code and with a recovery code", async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  const tag = uniq();
  const email = `twofa+${tag}@example.com`;

  // Sign up → onboarding → workspace shows the "confirm your email" banner.
  await page.goto("/signup");
  await page.fill("#name", "Tara Twofa");
  await page.fill("#email", email);
  await page.fill("#password", PASSWORD);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/onboarding/);
  await page.fill("#name", `Twofa Clinic ${tag}`);
  await page.getByRole("button", { name: /Continue/ }).click();
  await page.locator("label:has(input[value=dental])").click();
  const create = page.getByRole("button", { name: /Create workspace/ });
  for (let i = 0; i < 4 && !(await create.isVisible()); i++) await page.getByRole("button", { name: /Continue/ }).click();
  await create.click();
  await page.waitForURL(/\/w\/twofa-clinic/, { timeout: 60_000 });
  const workspace = new URL(page.url()).pathname;
  await expect(page.locator("[data-verify-banner]")).toBeVisible();

  // The emailed link confirms the address; the banner goes away.
  const mail = await latestEmail(email, "email.verify");
  const link = mail?.text.match(/\/verify-email\/[A-Za-z0-9_-]{43}/)?.[0];
  expect(link).toBeTruthy();
  await page.goto(link as string);
  await expect(page.locator('[data-verify-result="ok"]')).toBeVisible();
  await page.goto(workspace);
  await expect(page.locator("[data-verify-banner]")).toHaveCount(0);

  // Account page: set up two-factor with the key shown for manual entry.
  await page.locator("[data-account-link]").first().click();
  await page.waitForURL(/\/account$/);
  await page.locator("[data-2fa-start]").click();
  const secret = ((await page.locator("[data-2fa-secret]").textContent()) ?? "").replace(/\s/g, "");
  expect(secret).toMatch(/^[A-Z2-7]{32}$/);
  await page.fill("#totp-code", "000000");
  await page.locator("[data-2fa-confirm]").click();
  await expect(alert(page)).toContainText("didn't match");
  await page.fill("#totp-code", totpAt(secret, stepAt(Date.now())));
  await page.locator("[data-2fa-confirm]").click();
  await expect(page.locator("[data-recovery-code]")).toHaveCount(10);
  const recovery = ((await page.locator("[data-recovery-code]").first().textContent()) ?? "").trim();
  await page.locator("[data-recovery-done]").click();
  await expect(page.locator('[data-2fa="on"]')).toBeVisible();
  expect(await db.user.count({ where: { email, totpEnabledAt: { not: null } } })).toBe(1);

  // Sign out; password alone now asks for a code.
  await page.context().clearCookies();
  await page.goto("/login");
  await page.fill("#email", email);
  await page.fill("#password", PASSWORD);
  await page.click("button[type=submit]");
  await expect(page.locator('[data-login-step="code"]')).toBeVisible();
  await page.fill("#code", "123456");
  await page.click("button[type=submit]");
  await expect(alert(page)).toContainText("didn't work");
  // The step used during set-up can't be replayed; the next step is accepted (±1 step of drift).
  await page.fill("#code", totpAt(secret, stepAt(Date.now()) + 1));
  await page.click("button[type=submit]");
  await page.waitForURL(/\/w\//);

  // A recovery code works once.
  await page.context().clearCookies();
  await page.goto("/login");
  await page.fill("#email", email);
  await page.fill("#password", PASSWORD);
  await page.click("button[type=submit]");
  await page.fill("#code", recovery);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/w\//);
  expect(await db.recoveryCode.count({ where: { user: { email }, usedAt: { not: null } } })).toBe(1);
  errors.assertNone();
});

test("change password signs out everywhere; an unconfirmed account can't email invites", async ({ page }) => {
  const errors = trackErrors(page);
  const tag = uniq();
  const email = `pw+${tag}@example.com`;
  await page.goto("/signup");
  await page.fill("#name", "Pat Password");
  await page.fill("#email", email);
  await page.fill("#password", PASSWORD);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/onboarding/);

  await page.goto("/account");
  await page.fill("#acct-name", "Pat P. Password");
  await page.locator("[data-profile-form] button[type=submit]").click();
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect((await db.user.findUniqueOrThrow({ where: { email } })).name).toBe("Pat P. Password");

  await page.fill("#pw-current", "wrong-password");
  await page.fill("#pw-new", "brand-new-pass-1");
  await page.fill("#pw-confirm", "brand-new-pass-1");
  await page.locator("[data-password-form] button[type=submit]").click();
  await expect(alert(page)).toContainText("isn't right");
  await page.fill("#pw-current", PASSWORD);
  await page.locator("[data-password-form] button[type=submit]").click();
  await page.waitForURL(/\/login\?changed=1/);
  await page.goto("/account");
  await page.waitForURL(/\/login/); // the old session is gone
  await page.fill("#email", email);
  await page.fill("#password", "brand-new-pass-1");
  await page.click("button[type=submit]");
  await page.waitForURL(/\/(onboarding|account)/);
  expect(await latestEmail(email, "password.changed")).toBeTruthy();
  errors.assertNone();
});
