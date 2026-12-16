import { expect, test } from "@playwright/test";
import { db, latestEmail } from "./db";
import { SLUG, W, login, trackErrors, uniq, users } from "./helpers";

const tenant = () => db.tenant.findUniqueOrThrow({ where: { slug: SLUG } });
const cronSecret = process.env.CRON_SECRET;

test("a due booking gets a reminder; the client confirms from it and adds it to their calendar", async ({ page, browser, request }) => {
  test.skip(!cronSecret || cronSecret === "replace-me", "CRON_SECRET is not set");
  await db.rateLimitBucket.deleteMany({ where: { key: { startsWith: "book" } } });
  const t = await tenant();
  const email = `remind-${uniq()}@example.com`;
  const entity = await db.entity.create({ data: { tenantId: t.id, name: "Rehan Reminder", email, kind: "PERSON" } });
  const startsAt = new Date(Date.now() + 5 * 3_600_000);
  const booking = await db.booking.create({
    data: { tenantId: t.id, entityId: entity.id, title: "Root canal review", startsAt, endsAt: new Date(startsAt.getTime() + 30 * 60_000), status: "SCHEDULED", createdAt: new Date(Date.now() - 3_600_000) },
  });

  const res = await request.post("/api/cron/webhooks", { headers: { Authorization: `Bearer ${cronSecret}` } });
  expect(res.ok()).toBe(true);
  expect((await res.json()).reminders.reminded).toBeGreaterThanOrEqual(1);
  const mail = await latestEmail(email, "booking.reminder");
  expect(mail?.subject).toContain("Reminder: your appointment with Smile Dental Clinic");
  const manage = mail?.text.match(/\/book\/[a-z0-9-]+\/manage\/[A-Za-z0-9_-]{43}(?!\/)/)?.[0] as string;
  expect(manage).toBeTruthy();

  const guest = await browser.newContext();
  const client = await guest.newPage();
  const clientErrors = trackErrors(client);
  await client.goto(manage);
  await expect(client.getByText("Please confirm you can make it")).toBeVisible();
  await client.locator("[data-manage-confirm]").click();
  await expect(client.locator('[data-manage-status="CONFIRMED"]')).toBeVisible();
  await expect(client.locator("[data-manage-confirm]")).toHaveCount(0);
  const href = (await client.locator("[data-manage-calendar]").getAttribute("href")) as string;
  const ics = await client.request.get(href);
  expect(ics.headers()["content-type"]).toContain("text/calendar");
  const body = await ics.text();
  expect(body).toContain("BEGIN:VEVENT");
  expect(body).toContain("SUMMARY:Root canal review — Smile Dental Clinic");
  expect(body).toContain("STATUS:CONFIRMED");
  clientErrors.assertNone();
  await guest.close();

  const errors = trackErrors(page);
  await login(page, users.owner, `${W}/bookings?week=${startsAt.toISOString().slice(0, 10)}&open=${booking.id}`);
  await expect(page.locator("[data-booking-reminded]")).toBeVisible();
  errors.assertNone();
});

test("an admin changes when reminders go out", async ({ page }) => {
  const errors = trackErrors(page);
  const t = await tenant();
  const before = t.settings;
  try {
    await login(page, users.admin, `${W}/settings/booking-page`);
    const form = page.locator("[data-reminders-form]");
    await expect(form.getByLabel(/Send reminders for appointments/)).toBeChecked();
    await expect(form.locator("[data-rm-save]")).toBeDisabled();
    await form.getByLabel("Send it").selectOption({ label: "2 days before" });
    await form.locator("[data-rm-save]").click();
    await expect(page.getByRole("status").filter({ hasText: "Reminders are on" })).toBeVisible();
    const saved = await tenant();
    expect((saved.settings as { bookingReminders: { hoursBefore: number } }).bookingReminders.hoursBefore).toBe(48);
    errors.assertNone();
  } finally {
    await db.tenant.update({ where: { id: t.id }, data: { settings: before ?? {} } });
  }
});
