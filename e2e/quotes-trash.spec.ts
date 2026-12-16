import { expect, test } from "@playwright/test";
import { db } from "./db";
import { SLUG, W, login, trackErrors, uniq, users } from "./helpers";

const tenant = () => db.tenant.findUniqueOrThrow({ where: { slug: SLUG } });

test("a client accepts a quote from its share link; staff see who and when", async ({ page, browser, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const errors = trackErrors(page);
  const t = await tenant();
  const entity = await db.entity.findFirstOrThrow({ where: { tenantId: t.id, deletedAt: null } });
  const number = `Q-E2E-${uniq()}`;
  const quote = await db.invoice.create({
    data: {
      tenantId: t.id, kind: "QUOTE", number, entityId: entity.id, status: "SENT", currency: t.currency, sentAt: new Date(),
      lineItems: [{ description: "Whitening", quantity: 1, unitPrice: 12000 }], subtotal: 12000, total: 12000,
      dueAt: new Date(Date.UTC(new Date().getUTCFullYear() + 1, 0, 31, 12)),
    },
  });

  await login(page, users.admin, `${W}/invoices?tab=quotes&open=${quote.id}`);
  await page.getByRole("button", { name: /Copy link/ }).click();
  const url = await page.locator("[data-share-url]").inputValue();

  const guest = await browser.newContext();
  const client = await guest.newPage();
  await client.goto(new URL(new URL(url).pathname, baseURL).toString());
  const form = client.locator("[data-quote-response]");
  await expect(form).toBeVisible();
  await form.getByRole("button", { name: /Accept/ }).click();
  await expect(form.getByText("Type your full name")).toBeVisible();
  await form.getByLabel("Your full name").fill("Ana Client");
  await form.getByLabel(/Note/).fill("Saturday mornings please");
  await form.getByRole("button", { name: /Accept/ }).click();
  await expect(client.locator('[data-quote-status="ACCEPTED"]')).toContainText("By Ana Client");
  await expect(client.locator("[data-quote-response]")).toHaveCount(0);
  await guest.close();

  await page.reload();
  await expect(page.locator("[data-client-response]")).toContainText("Accepted by Ana Client");
  await expect(page.locator("[data-client-response]")).toContainText("Saturday mornings please");
  await expect(page.getByRole("button", { name: /Convert to/ })).toBeVisible();
  errors.assertNone();
});

test("deleting a record sends it to the Trash, where a manager restores it", async ({ page }) => {
  const errors = trackErrors(page);
  const t = await tenant();
  const name = `Trash Test ${uniq()}`;
  const entity = await db.entity.create({ data: { tenantId: t.id, name, kind: "PERSON" } });

  await login(page, users.admin, `${W}/entities?open=${entity.id}`);
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText(name)).toHaveCount(0);

  await page.goto(`${W}/trash?type=entity`);
  const row = page.locator(`[data-trash-item="${entity.id}"]`);
  await expect(row).toContainText(name);
  await expect(row).toContainText("by Dental Clinic Admin");
  await row.getByRole("button", { name: `Restore ${name}` }).click();
  await expect(row).toHaveCount(0);

  await page.goto(`${W}/entities?q=${encodeURIComponent(name)}`);
  await expect(page.getByText(name)).toBeVisible();
  errors.assertNone();
});

test("staff can't see the Trash", async ({ page }) => {
  await login(page, users.staff, `${W}/trash`);
  await expect(page.getByRole("heading", { name: "Trash is for managers" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Trash" })).toHaveCount(0);
});

test.afterAll(async () => {
  await db.$disconnect();
});
