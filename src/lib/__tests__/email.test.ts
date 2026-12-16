import { describe, expect, it } from "vitest";
import { appBaseUrl, escapeHtml, isEmailAddress, oneLine, renderEmail } from "@/lib/email";
import { emailEnabled, mergePrefs, notificationLabel, readPrefs } from "@/lib/notifications";
import { getBlueprint } from "@/config/niches";

describe("email rendering", () => {
  it("escapes every dynamic value and keeps a text version", () => {
    const m = renderEmail("Hi <b>\r\nBcc: x@evil.test", {
      eyebrow: "Smile & Co",
      heading: `New task: <script>alert(1)</script>`,
      paragraphs: ["Line one\nline two"],
      facts: [["Due", `"Tomorrow"`]],
      table: { head: ["Item", "Amount"], rows: [["<img>", "10"]], foot: [["Total", "10"]] },
      cta: { label: "Open", url: "https://app.test/w/a?x=1&y=2" },
      footer: "Why you got this",
    });
    expect(m.subject).toBe("Hi <b> Bcc: x@evil.test"); // CR/LF removed: no header injection
    expect(m.html).not.toContain("<script>");
    expect(m.html).toContain("&lt;script&gt;");
    expect(m.html).toContain("&lt;img&gt;");
    expect(m.html).toContain("Smile &amp; Co");
    expect(m.html).toContain('href="https://app.test/w/a?x=1&amp;y=2"');
    expect(m.html).toContain("Line one<br>line two");
    expect(m.text).toContain("New task: <script>alert(1)</script>");
    expect(m.text).toContain("Due: \"Tomorrow\"");
    expect(m.text).toContain("Open: https://app.test/w/a?x=1&y=2");
    expect(m.text).toContain("Item | Amount");
  });

  it("helpers", () => {
    expect(escapeHtml(`<a href="x">'&`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;");
    expect(oneLine("a\r\n\tb   c", 4)).toBe("a b ");
    expect(appBaseUrl({ AUTH_URL: "https://crm.example.com/" })).toBe("https://crm.example.com");
    expect(appBaseUrl({ NEXT_PUBLIC_APP_URL: "http://localhost:3100" })).toBe("http://localhost:3100");
    expect(isEmailAddress("ana@clinic.pk")).toBe(true);
    expect(isEmailAddress("ana@clinic")).toBe(false);
    expect(isEmailAddress("a b@c.de")).toBe(false);
  });
});

describe("notification preferences", () => {
  it("email is on by default and per-type opt-out", () => {
    expect(emailEnabled({}, "task.assigned")).toBe(true);
    expect(emailEnabled({ email: { "task.assigned": false } }, "task.assigned")).toBe(false);
    expect(emailEnabled({ email: { "task.assigned": false } }, "task.due")).toBe(true);
    expect(emailEnabled("garbage", "task.due")).toBe(true);
    expect(readPrefs({ email: { "task.due": false, "made.up": false } })).toEqual({ email: { "task.due": false }, digest: "daily" });
  });

  it("digest frequency defaults to daily and partial updates keep the rest", () => {
    expect(readPrefs({ digest: "weekly" }).digest).toBe("weekly");
    expect(readPrefs({ digest: "hourly" }).digest).toBe("daily");
    const stored = { email: { "task.due": false }, digest: "weekly" };
    expect(mergePrefs(stored, { digest: "off" })).toEqual({ email: { "task.due": false }, digest: "off" });
    expect(mergePrefs(stored, { email: { "task.assigned": false } })).toEqual({ email: { "task.assigned": false }, digest: "weekly" });
  });

  it("labels use the workspace's own words", () => {
    const t = getBlueprint("dental").terminology;
    expect(notificationLabel("entity.assigned", t)).toBe("A patient is assigned to me");
    expect(notificationLabel("task.due", t)).toMatch(/^One of my .+ is due$/);
  });
});
