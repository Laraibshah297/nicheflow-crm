import { expect, test } from "@playwright/test";
import { db } from "./db";
import { SLUG, W, login, trackErrors, uniq, users } from "./helpers";

test("booking CSV import: day-first dates, history and future rows, records created", async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, users.admin, `${W}/bookings`);
  await page.locator("[data-import-link]").click();
  await expect(page.locator("[data-import-wizard]")).toBeVisible();

  const tag = uniq();
  const tenant = await db.tenant.findUniqueOrThrow({ where: { slug: SLUG } });
  const csv = [
    "Appointment Date,Time,Duration,Patient,Email,Status,Procedure",
    `14/02/2020,9:30 am,45,Old Patient ${tag},old+${tag}@example.com,Attended,Scaling`,
    `03/06/2031,14:00,30,Old Patient ${tag},old+${tag}@example.com,,Check-up`,
    `31/02/2031,10:00,30,Bad Date ${tag},,,`,
  ].join("\n");
  await page.locator("[data-import-file]").setInputFiles({ name: "appointments.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });

  await expect(page.locator("[data-mapping]")).toBeVisible();
  await expect(page.locator('[data-map-column="Appointment Date"]')).toHaveValue("date");
  await expect(page.locator('[data-map-column="Time"]')).toHaveValue("start_time");
  await expect(page.locator('[data-map-column="Patient"]')).toHaveValue("record_name");
  await expect(page.locator('[data-map-column="Procedure"]')).toHaveValue("custom.procedure");
  await expect(page.locator("[data-import-booking-hint]")).toContainText(tenant.timezone);
  await page.getByLabel("Dates in the file look like").selectOption("dmy");
  await page.getByRole("button", { name: /Check 3 rows/ }).click();

  const counts = page.locator("[data-review-counts]");
  await expect(counts.locator('[data-count="ready"]')).toContainText("2");
  await expect(counts.locator('[data-count="error"]')).toContainText("1");
  await expect(page.locator("[data-new-records]")).toContainText("1 new patient");
  await expect(page.locator("[data-problems]")).toContainText('"31/02/2031" is not a date');

  await page.locator("[data-import-confirm]").click();
  await expect(page.locator("[data-import-result]")).toContainText("2 created", { timeout: 30_000 });

  const rows = await db.booking.findMany({ where: { tenantId: tenant.id, entity: { email: `old+${tag}@example.com` } }, orderBy: { startsAt: "asc" } });
  expect(rows.map((b) => [b.status, b.source, (b.endsAt.getTime() - b.startsAt.getTime()) / 60_000, (b.customData as { procedure?: string }).procedure])).toEqual([
    ["COMPLETED", "import", 45, "Scaling"],
    ["SCHEDULED", "import", 30, "Check-up"],
  ]);
  await page.getByRole("link", { name: /View appointments/i }).click();
  await expect(page).toHaveURL(/\/bookings$/);
  errors.assertNone();
});
