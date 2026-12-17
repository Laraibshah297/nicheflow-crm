import { expect, test } from "@playwright/test";
import { db } from "./db";
import { login, trackErrors, users, W } from "./helpers";

const OTHER = "torque-garage";

test.afterAll(async () => {
  await db.user.update({ where: { email: users.owner }, data: { totpEnabledAt: null } });
  await db.tenant.update({ where: { slug: OTHER }, data: { plan: "business", planUntil: null, planTrial: false, planNote: "Demo workspace", planNoticeKey: null } });
});

test("Plan & usage shows the plan, usage and features", async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, users.admin, `${W}/settings/plan`);
  await expect(page.locator("[data-plan-name]")).toHaveText("Business");
  await expect(page.locator('[data-plan-status="active"]')).toBeVisible();
  await expect(page.getByRole("meter", { name: "Team members" })).toHaveAttribute("aria-valuemax", "50");
  await expect(page.getByRole("meter", { name: "Records" })).toBeVisible();
  await expect(page.locator('[data-feature="webhooks"][data-on="1"]')).toBeVisible();
  await expect(page.locator("[data-upgrade]")).toHaveAttribute("href", /^mailto:.+subject=Upgrade%20workspace%20smile-dental/);
  await expect(page.getByRole("link", { name: "Plan & usage" })).toHaveAttribute("aria-current", "page");
  errors.assertNone();
});

test("the operator console is hidden from others and moves a workspace to Free", async ({ page, browser }) => {
  const errors = trackErrors(page);

  // Not in PLATFORM_ADMIN_EMAILS: a plain 404.
  const staffCtx = await browser.newContext();
  const staff = await staffCtx.newPage();
  await login(staff, users.staff);
  const res = await staff.goto("/admin");
  expect(res?.status()).toBe(404);
  await staffCtx.close();

  // Listed, but production also wants two-factor on the operator's account.
  await login(page, users.owner);
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "Turn on two-factor first" })).toBeVisible();
  // (Mark it on directly: the session is already signed in, so no code is asked for again.)
  await db.user.update({ where: { email: users.owner }, data: { totpEnabledAt: new Date() } });
  await page.reload();
  await expect(page.locator("[data-admin-page]")).toBeVisible();
  await page.fill("#q", OTHER);
  await page.getByRole("button", { name: "Search" }).click();
  const row = page.locator(`[data-admin-row="${OTHER}"]`);
  await expect(row).toBeVisible();
  await expect(page.locator("[data-admin-row]")).toHaveCount(1);
  await row.locator("summary").click();
  const form = row.locator(`[data-plan-editor="${OTHER}"]`);
  await form.getByLabel("Plan").selectOption("free");
  await form.getByLabel(/^Note/).fill("Downgraded in e2e");
  await form.getByRole("button", { name: "Save plan" }).click();
  await expect(form.getByText("Saved.")).toBeVisible();
  await expect(row.locator("[data-admin-status]")).toHaveText("Free");

  // The workspace now sees Free, and webhooks say they're paused.
  await page.goto(`/w/${OTHER}/settings/plan`);
  await expect(page.locator("[data-plan-name]")).toHaveText("Free");
  await expect(page.locator('[data-feature="api"][data-on="0"]')).toBeVisible();
  await page.goto(`/w/${OTHER}/settings/webhooks`);
  await expect(page.locator("[data-plan-notice]")).toContainText("Webhooks aren't included in the Free plan");
  expect(await db.auditLog.count({ where: { tenant: { slug: OTHER }, action: "plan_change" } })).toBeGreaterThan(0);
  errors.assertNone();
});
