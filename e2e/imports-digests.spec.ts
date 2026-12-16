import { expect, test } from "@playwright/test";
import { db, latestEmail } from "./db";
import { SLUG, W, login, trackErrors, uniq, users } from "./helpers";

test("deal CSV import: pick a pipeline, link and create records, then see the cards", async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, users.admin, `${W}/pipeline`);
  await page.locator("[data-import-link]").click();
  await expect(page.locator("[data-import-wizard]")).toBeVisible();

  const tag = uniq();
  const tenant = await db.tenant.findUniqueOrThrow({ where: { slug: SLUG } });
  const known = await db.entity.create({ data: { tenantId: tenant.id, name: `Known Patient ${tag}`, email: `known+${tag}@example.com`, customData: {} } });
  const csv = [
    "Treatment plan,Patient,Email,Amount,Stage,Treatment Type",
    `Crown ${tag},Known Patient ${tag},known+${tag}@example.com,"35,000",Plan Accepted,Crown`,
    `Implant ${tag},New Patient ${tag},new+${tag}@example.com,120000,,Implant`,
    `Whitening ${tag},New Patient ${tag},new+${tag}@example.com,15000,Nowhere,Whitening`,
  ].join("\n");
  await page.locator("[data-import-file]").setInputFiles({ name: "plans.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });

  await expect(page.locator("[data-mapping]")).toBeVisible();
  await expect(page.locator('[data-map-column="Treatment plan"]')).toHaveValue("title");
  await expect(page.locator('[data-map-column="Patient"]')).toHaveValue("record_name");
  await expect(page.locator('[data-map-column="Amount"]')).toHaveValue("value");
  await expect(page.locator('[data-map-column="Treatment Type"]')).toHaveValue("custom.treatment_type");
  await page.locator("[data-import-pipeline]").selectOption("treatment");
  await expect(page.locator("[data-import-stages]")).toContainText("New Enquiry");
  await page.getByRole("button", { name: /Check 3 rows/ }).click();

  const counts = page.locator("[data-review-counts]");
  await expect(counts.locator('[data-count="ready"]')).toContainText("2");
  await expect(counts.locator('[data-count="error"]')).toContainText("1");
  await expect(page.locator("[data-new-records]")).toContainText("1 new patient");
  await expect(page.locator("[data-problems]")).toContainText('No stage called "Nowhere"');

  await page.locator("[data-import-confirm]").click();
  await expect(page.locator("[data-import-result]")).toContainText("2 created", { timeout: 30_000 });
  await expect(page.locator("[data-import-result]")).toContainText("1 new patient");
  await page.getByRole("link", { name: /View Treatment Pipeline/ }).click();
  await expect(page).toHaveURL(/view=list/);
  await expect(page.getByText(`Crown ${tag}`)).toBeVisible();
  await expect(page.getByText(`Implant ${tag}`)).toBeVisible();

  const crown = await db.deal.findFirstOrThrow({ where: { tenantId: tenant.id, title: `Crown ${tag}` }, include: { stage: true } });
  expect([crown.entityId, crown.stage.name, Number(crown.value)]).toEqual([known.id, "Plan Accepted", 35000]);
  errors.assertNone();
});

test("digest: choose weekly and email one now", async ({ page }) => {
  const errors = trackErrors(page);
  // Start from the default (an earlier failed run may have left "weekly").
  const member = await db.membership.findFirstOrThrow({ where: { tenant: { slug: SLUG }, user: { email: users.admin } } });
  const prefs = (member.notificationPrefs ?? {}) as Record<string, unknown>;
  await db.membership.update({ where: { id: member.id }, data: { notificationPrefs: { ...prefs, digest: "daily" } } });
  await login(page, users.admin, `${W}/notifications`);
  const form = page.locator("[data-digest-prefs]");
  await expect(form).toBeVisible();
  await form.getByLabel(/Weekly/).check();
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form.getByRole("status")).toHaveText("Digest preference saved.");

  const since = new Date();
  await form.locator("[data-digest-send-now]").click();
  await expect(form.getByRole("status")).toContainText(`Sent your weekly digest to ${users.admin}`);
  const mail = await latestEmail(users.admin, "digest.weekly");
  expect(mail && mail.createdAt >= since).toBe(true);
  expect(mail?.subject).toMatch(/^This week at /);

  // Leave the seeded account as it was.
  await form.getByLabel(/Daily/).check();
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form.getByRole("status")).toHaveText("Digest preference saved.");
  errors.assertNone();
});
