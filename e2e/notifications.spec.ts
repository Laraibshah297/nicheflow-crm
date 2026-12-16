import { expect, test } from "@playwright/test";
import { W, login, signedIn, trackErrors, uniq, users } from "./helpers";

test("assigning a task notifies the assignee in the bell", async ({ page, browser }) => {
  const errors = trackErrors(page);
  const title = `Call back about X-ray ${uniq()}`;
  await login(page, users.owner, `${W}/tasks?new=1`);
  await page.fill("#tk-title", title);
  await page.locator("#tk-assignee").selectOption({ label: "Bilal (Front Desk)" });
  await page.getByRole("button", { name: /New Task/i }).click();
  await expect(page).toHaveURL(/open=/);

  const staff = await signedIn(browser, users.staff);
  const bell = staff.locator("[data-bell]").first();
  await expect(bell.locator("[data-unread]")).toBeVisible();
  await bell.click();
  const panel = staff.locator("[data-bell-panel]");
  const item = panel.locator("[data-notification]").filter({ hasText: title });
  await expect(item).toBeVisible();
  await item.click();
  await expect(staff).toHaveURL(/\/tasks\?.*open=/);
  await expect(staff.getByRole("dialog")).toContainText(title);

  await staff.goto(`${W}/notifications`);
  await expect(staff.locator("[data-notification-prefs]")).toBeVisible();
  await staff.context().close();
  errors.assertNone();
});
