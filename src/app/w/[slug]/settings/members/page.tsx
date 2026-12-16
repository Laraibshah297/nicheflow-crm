import { MemberSettings } from "@/components/settings/member-settings";
import { requireTenant } from "@/server/auth/context";
import { MemberService } from "@/server/services/member.service";

export const metadata = { title: "Members · Settings" };

export default async function MembersSettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await requireTenant(slug);
  return <MemberSettings slug={ctx.slug} data={await MemberService.list(ctx)} actorRole={ctx.role} />;
}
