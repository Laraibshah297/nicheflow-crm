import { expect, test } from "@playwright/test";
import { SLUG, trackErrors } from "./helpers";

test.describe("production hardening", () => {
  test("health check, security headers and robots", async ({ request }) => {
    const health = await request.get("/api/health");
    expect(health.status()).toBe(200);
    const body = await health.json();
    expect(body.checks.database).toBe("ok");
    expect(body.checks.queues).toBeUndefined(); // only with the cron secret

    const login = await request.get("/login");
    const csp = login.headers()["content-security-policy"];
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(login.headers()["x-content-type-options"]).toBe("nosniff");
    expect(login.headers()["x-powered-by"]).toBeUndefined();

    // The booking page can be embedded on the business's website; its manage link cannot.
    expect((await request.get(`/book/${SLUG}`)).headers()["content-security-policy"]).toContain("frame-ancestors *");
    const manage = await request.get(`/book/${SLUG}/manage/${"x".repeat(43)}`);
    expect(manage.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(manage.headers()["referrer-policy"]).toBe("no-referrer");

    const robots = await (await request.get("/robots.txt")).text();
    expect(robots).toContain("Disallow: /w/");
    expect(robots).toContain("Sitemap:");
  });

  test("unknown pages get the 404 page without script errors", async ({ page }) => {
    const errors = trackErrors(page);
    const res = await page.goto("/this-does-not-exist");
    expect(res?.status()).toBe(404);
    await expect(page.locator("[data-not-found]")).toBeVisible();
    await expect(page.getByRole("heading", { name: "This page doesn't exist" })).toBeVisible();
    errors.assertNone();
  });
});
