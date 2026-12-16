import { expect, test, type Page } from "@playwright/test";
import { PASSWORD, W, alert, login, uniq, users } from "./helpers";

/** Submit the login form and wait for the server action round-trip. */
async function submitAndWait(page: Page) {
  await Promise.all([page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/login")), page.click("button[type=submit]")]);
}

test("signed-out visitors are sent to login", async ({ page }) => {
  await page.goto(W);
  await expect(page).toHaveURL(/\/login/);
});

test("wrong password is rejected, right one signs in", async ({ page }) => {
  await page.goto("/login");
  await page.fill("#email", users.admin);
  await page.fill("#password", "not-the-password");
  await page.click("button[type=submit]");
  await expect(alert(page)).toContainText(/invalid|incorrect/i);
  await login(page, users.admin);
  await expect(page.getByRole("navigation", { name: "Workspace" }).first()).toContainText("Patients");
  // Signed in: the auth pages send you on.
  await page.goto("/login");
  await expect(page).toHaveURL(/\/w\//);
});

test("repeated failures lock the account for a while", async ({ page }) => {
  const email = `nobody+${uniq()}@example.com`;
  await page.goto("/login");
  for (let i = 0; i < 10; i++) {
    await page.fill("#email", email);
    await page.fill("#password", `wrong-${i}`);
    await submitAndWait(page);
    await expect(alert(page)).toBeVisible();
  }
  await page.fill("#password", PASSWORD);
  await submitAndWait(page);
  await expect(alert(page)).toContainText(/Too many failed attempts/);
});

test("signup and onboarding create a workspace from a niche", async ({ page }) => {
  const tag = uniq();
  await page.goto("/signup");
  await page.fill("#name", "E2E Owner");
  await page.fill("#email", `e2e+${tag}@example.com`);
  await page.fill("#password", "supersecret1");
  await page.click("button[type=submit]");
  await page.waitForURL(/\/onboarding/);
  await page.fill("#name", `E2E Garage ${tag}`);
  await page.getByRole("button", { name: /Continue/ }).click();
  await page.locator("label:has(input[value=garage])").click();
  const create = page.getByRole("button", { name: /Create workspace/ });
  for (let i = 0; i < 4 && !(await create.isVisible()); i++) await page.getByRole("button", { name: /Continue/ }).click();
  await create.click();
  await page.waitForURL(/\/w\/e2e-garage/, { timeout: 60_000 });
  await expect(page.getByRole("navigation", { name: "Workspace" }).first()).toContainText("Vehicles");
});
