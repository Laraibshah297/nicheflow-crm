import { expect, test } from "@playwright/test";
import { W, login, trackErrors, uniq, users } from "./helpers";

test.beforeEach(async ({ page }) => login(page, users.admin));

test("records list, ⌘K search and CSV export", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto(`${W}/entities`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Patients");

  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.locator('dialog[open][aria-label="Search and commands"]');
  await expect(palette).toBeVisible();
  await expect(palette.getByRole("option", { name: /New Patient/ })).toBeVisible();
  await page.keyboard.press("Escape");

  const download = page.waitForEvent("download");
  await page.locator("[data-export]").first().click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.csv$/);
  errors.assertNone();
});

test("CSV import: map, check, import, then filter by tag", async ({ page }) => {
  const errors = trackErrors(page);
  const tag = uniq();
  const phone = `+92 300 ${String(Date.now()).slice(-7)}`;
  await page.goto(`${W}/entities`);
  await page.locator("[data-import-link]").click();
  await expect(page.locator("[data-import-wizard]")).toBeVisible();

  const csv = [
    "Full name,Email,Phone,Notes",
    `Ayesha Import ${tag},ayesha+${tag}@example.com,${phone},first`,
    `Bilal Import ${tag},bilal+${tag}@example.com,,second`,
    `Duplicate ${tag},ayesha+${tag}@example.com,,dup in file`,
    `,nobody+${tag}@example.com,,no name`,
  ].join("\n");
  await page.locator("[data-import-file]").setInputFiles({ name: "patients.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });

  await expect(page.locator("[data-mapping]")).toBeVisible();
  await expect(page.locator('[data-map-column="Full name"]')).toHaveValue("name");
  await expect(page.locator('[data-map-column="Email"]')).toHaveValue("email");
  await page.getByLabel(/Tag imported/).fill(`e2e-${tag}`);
  await page.getByRole("button", { name: /Check 4 rows/ }).click();

  const counts = page.locator("[data-review-counts]");
  await expect(counts).toBeVisible();
  await expect(counts.locator('[data-count="ready"]')).toContainText("2");
  await expect(counts.locator('[data-count="duplicate"]')).toContainText("1");
  await expect(counts.locator('[data-count="error"]')).toContainText("1");

  await page.locator("[data-import-confirm]").click();
  await expect(page.locator("[data-import-result]")).toContainText("2 created", { timeout: 30_000 });
  await page.getByRole("link", { name: /View imported/ }).click();
  await expect(page).toHaveURL(new RegExp(`tag=e2e-${tag}`));
  await expect(page.getByText(`Ayesha Import ${tag}`)).toBeVisible();
  await expect(page.getByText(`Bilal Import ${tag}`)).toBeVisible();
  errors.assertNone();
});
