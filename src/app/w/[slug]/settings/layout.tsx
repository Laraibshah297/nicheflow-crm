import { ShieldAlert } from "lucide-react";
import Link from "next/link";
import { SettingsNav } from "@/components/settings/settings-nav";
import { hasRole } from "@/lib/rbac";
import { requireTenant } from "@/server/auth/context";

export const metadata = { title: "Settings" };

/** Settings are ADMIN+ (PRD §5). Staff and managers get an explanation, never the forms. */
export default async function SettingsLayout({ children, params }: { children: React.ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await requireTenant(slug);
  if (!hasRole(ctx.role, "ADMIN"))
    return (
      <div className="mx-auto grid max-w-md justify-items-center gap-3 py-24 text-center">
        <ShieldAlert className="size-8 text-muted-foreground" aria-hidden />
        <h1 className="font-display text-xl font-semibold">Settings are for admins</h1>
        <p className="text-sm text-muted-foreground">
          Your role in {ctx.name} is {ctx.role.toLowerCase()}. Ask an owner or admin if you need a change to stages, fields, members or webhooks.
        </p>
        <Link href={`/w/${ctx.slug}`} className="text-sm text-primary underline-offset-4 hover:underline">Back to overview</Link>
      </div>
    );
  return (
    // grid-cols-1 = minmax(0, 1fr): wide tab strips and tables scroll inside their own boxes
    // instead of stretching the page past the viewport on phones.
    <div className="grid grid-cols-1 gap-6">
      <header className="grid gap-1">
        <p className="text-sm text-muted-foreground">{ctx.name}</p>
        <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">Settings</h1>
      </header>
      <SettingsNav slug={ctx.slug} />
      {children}
    </div>
  );
}
