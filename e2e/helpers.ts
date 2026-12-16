import { expect, type Browser, type Page } from "@playwright/test";

export const PASSWORD = process.env.SEED_DEMO_PASSWORD ?? "demo12345";
export const SLUG = "smile-dental";
export const W = `/w/${SLUG}`;

export const users = {
  owner: "owner@nicheflow.dev",
  admin: "dental@nicheflow.dev",
  staff: "staff@nicheflow.dev",
} as const;

/** Short unique suffix so reruns against the same database never collide. */
export const uniq = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

export async function login(page: Page, email: string, next = W) {
  await page.goto(`/login?callbackUrl=${encodeURIComponent(next)}`);
  await page.fill("#email", email);
  await page.fill("#password", PASSWORD);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/w\//);
  if (!page.url().includes(next)) await page.goto(next);
}

/** A signed-in page in its own browser context (separate cookies). */
export async function signedIn(browser: Browser, email: string, next = W) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await login(page, email, next);
  return page;
}

/** Fails the test on uncaught page errors. */
export function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return { assertNone: () => expect(errors, errors.join("\n")).toEqual([]) };
}

/** The page's own alerts (Next's route announcer also has role="alert"). */
export const alert = (page: Page) => page.locator('[role="alert"]:not(#__next-route-announcer__)');
