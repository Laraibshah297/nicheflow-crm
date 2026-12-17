import Link from "next/link";
import { Logo } from "@/components/ui/logo";
import type { SiteConfig } from "@/config/site";

export function SiteFooter({ site }: { site: SiteConfig }) {
  const cols = [
    { title: "Product", links: [["/#features", "Features"], ["/#niches", "Industries"], ["/pricing", "Pricing"], ["/signup", "Create a workspace"]] },
    { title: "Account", links: [["/login", "Sign in"], ["/forgot-password", "Reset password"]] },
    { title: "Legal", links: [["/terms", "Terms of Service"], ["/privacy", "Privacy Policy"]] },
  ] as const;
  return (
    <footer className="border-t border-border/60" data-site-footer>
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:px-6 md:grid-cols-[1.4fr_repeat(3,1fr)]">
        <div className="space-y-3">
          <Logo />
          <p className="max-w-xs text-sm text-muted-foreground">The CRM that speaks your industry&apos;s language.</p>
          <a href={`mailto:${site.supportEmail}`} className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
            {site.supportEmail}
          </a>
        </div>
        {cols.map((c) => (
          <div key={c.title}>
            <h2 className="mb-3 text-sm font-semibold">{c.title}</h2>
            <ul className="space-y-2 text-sm text-muted-foreground">
              {c.links.map(([href, label]) => (
                <li key={href}>
                  <Link href={href} className="transition-colors hover:text-foreground">
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t border-border/60">
        <p className="mx-auto max-w-6xl px-4 py-6 text-xs text-muted-foreground sm:px-6">
          © {new Date().getFullYear()} {site.company}. All rights reserved.
          {site.address && <span className="block sm:inline sm:before:mx-2 sm:before:content-['·']">{site.address}</span>}
        </p>
      </div>
    </footer>
  );
}
