import { expect, test } from "@playwright/test";
import { db, latestEmail } from "./db";
import { SLUG, W, alert, login, trackErrors, uniq, users } from "./helpers";

const tenant = () => db.tenant.findUniqueOrThrow({ where: { slug: SLUG } });

// Reruns from one machine share an IP: start each run with fresh public-booking buckets.
test.beforeEach(async () => {
  await db.rateLimitBucket.deleteMany({ where: { key: { startsWith: "book" } } });
});

test("a client books online, staff see it, and the client cancels from the emailed link", async ({ page, browser }) => {
  const email = `client-${uniq()}@example.com`;
  const guest = await browser.newContext();
  const client = await guest.newPage();
  const clientErrors = trackErrors(client);

  await client.goto(`/book/${SLUG}`);
  await expect(client.locator("[data-book-title]")).toHaveText("Book a dental appointment");
  await client.locator('[data-book-service="check-up"]').click();
  await expect(client.locator('[data-book-service="check-up"]')).toHaveAttribute("aria-checked", "true");
  // A few days out so the minimum notice never empties the day; walk forward to a day with times.
  const dates = client.locator("[data-book-date]");
  const slot = client.locator("[data-book-slot]").first();
  for (let i = 2; i < 10; i++) {
    await dates.nth(i).click();
    await expect(client.locator("[data-book-slot], [data-book-no-slots]").first()).toBeVisible();
    if (await slot.count()) break;
  }
  const time = (await slot.textContent())?.trim() as string;
  const date = (await client.locator('[data-book-date][aria-checked="true"]').getAttribute("data-book-date")) as string;
  await slot.click();

  const form = client.locator("[data-book-form]");
  await form.locator("[data-book-submit]").click();
  await expect(form.getByText("Enter your name")).toBeVisible();
  await form.getByLabel("Full name").fill("Zara Online");
  await form.getByLabel("Email").fill(email);
  await form.getByLabel("Phone").fill("+92 333 7654321");
  await form.getByLabel(/Anything we should know/).fill("Sensitive tooth, lower left");
  await form.locator("[data-book-submit]").click();
  const done = client.locator('[data-book-confirmed="SCHEDULED"]');
  await expect(done).toContainText("Request sent");
  await expect(done).toContainText("Check-up");
  await expect(done).toContainText("Please arrive 10 minutes early");

  const t = await tenant();
  const booking = await db.booking.findFirstOrThrow({ where: { tenantId: t.id, source: "booking_page", entity: { email } }, include: { entity: true } });
  expect(booking.status).toBe("SCHEDULED");
  expect(booking.resource).toBe("Chair 1");
  const mail = await latestEmail(email, "booking.confirmation");
  expect(mail?.subject).toContain("Smile Dental Clinic");
  const manage = mail?.text.match(/\/book\/[a-z0-9-]+\/manage\/[A-Za-z0-9_-]{43}/)?.[0] as string;
  expect(manage).toBeTruthy();

  // Staff: the assigned admin is notified and sees the online badge.
  const staffErrors = trackErrors(page);
  await login(page, users.admin, `${W}/notifications`);
  await expect(page.getByText(`New online appointment: Zara Online · Check-up`).first()).toBeVisible();
  await page.goto(`${W}/bookings?week=${date}&open=${booking.id}`);
  await expect(page.locator("[data-booking-online]")).toBeVisible();
  await expect(page.getByText("Sensitive tooth, lower left").first()).toBeVisible();

  // The slot is gone for the next client.
  await client.goto(`/book/${SLUG}`);
  await client.locator('[data-book-service="check-up"]').click();
  await client.locator(`[data-book-date="${date}"]`).click();
  await expect(client.locator("[data-book-slot], [data-book-no-slots]").first()).toBeVisible();
  await expect(client.locator(`[data-book-slot="${time}"]`)).toHaveCount(0);

  // Client cancels from the emailed link.
  await client.goto(manage);
  await expect(client.locator('[data-manage-status="SCHEDULED"]')).toBeVisible();
  await client.locator("[data-manage-cancel]").click();
  await client.getByLabel(/Reason/).fill("Found an earlier slot elsewhere");
  await client.locator("[data-manage-confirm-cancel]").click();
  await expect(client.locator('[data-manage-status="CANCELLED"]')).toBeVisible();
  await expect(client.getByRole("link", { name: "Book another time" })).toBeVisible();
  expect((await db.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe("CANCELLED");
  expect(await latestEmail(email, "booking.cancelled")).toBeTruthy();

  await page.reload();
  await expect(page.locator("[data-booking-online]")).toBeVisible();
  await expect(page.getByText("Found an earlier slot elsewhere").first()).toBeVisible();
  clientErrors.assertNone();
  staffErrors.assertNone();
  await guest.close();
});

test("an admin edits the booking page; turning it off makes the link 404", async ({ page }) => {
  const errors = trackErrors(page);
  const t = await tenant();
  const before = t.settings;
  try {
    await login(page, users.admin, `${W}/settings/booking-page`);
    const form = page.locator("[data-booking-page-form]");
    await expect(form.locator("[data-booking-page-url]")).toContainText(`/book/${SLUG}`);
    await expect(form.locator("[data-bp-save]")).toBeDisabled();
    await form.getByLabel("Heading").fill("Book your visit");
    await form.locator("[data-bp-add-service]").click();
    const added = form.locator("[data-bp-service]").last();
    await added.getByLabel("Name").fill("Whitening");
    await added.getByLabel("Minutes").fill("33");
    await form.locator("[data-bp-save]").click();
    await expect(alert(page).first()).toContainText("steps of 5");
    await added.getByLabel("Minutes").fill("60");
    await form.locator("[data-bp-save]").click();
    await expect(page.getByRole("status").filter({ hasText: "Your booking page is live" })).toBeVisible();

    const pub = await page.context().newPage();
    await pub.goto(`/book/${SLUG}`);
    await expect(pub.locator("[data-book-title]")).toHaveText("Book your visit");
    await expect(pub.locator('[data-book-service="whitening"]')).toContainText("60 min");

    await page.getByRole("switch", { name: "Booking page on" }).click();
    await form.locator("[data-bp-save]").click();
    await expect(page.getByRole("status").filter({ hasText: "The booking page is off" })).toBeVisible();
    const res = await pub.goto(`/book/${SLUG}`);
    expect(res?.status()).toBe(404);
    errors.assertNone();
  } finally {
    await db.tenant.update({ where: { id: t.id }, data: { settings: before ?? {} } });
  }
});
