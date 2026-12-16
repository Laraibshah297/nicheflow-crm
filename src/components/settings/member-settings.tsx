"use client";

import { UserPlus } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { ROLES, canAssignRole, type Role } from "@/lib/rbac";
import { changeRoleAction, inviteMemberAction, removeMemberAction, revokeInvitationAction } from "@/server/actions/member.actions";
import type { MemberList } from "@/server/services/member.service";
import { ConfirmButton, CopyButton, SettingsSection, StatusLine, fieldError, useRunner } from "./kit";

const ROLE_HINT: Record<Role, string> = {
  OWNER: "Everything, incl. billing and owners",
  ADMIN: "Settings, members, webhooks",
  MANAGER: "All records, delete, reassign, export",
  STAFF: "Day-to-day work on records",
};
const label = (r: Role) => r.charAt(0) + r.slice(1).toLowerCase();

function useOrigin() {
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  return origin;
}

export function MemberSettings({ slug, data, actorRole }: { slug: string; data: MemberList; actorRole: Role }) {
  const origin = useOrigin();
  const assignable = ROLES.filter((r) => canAssignRole(actorRole, r));
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("STAFF");
  const [link, setLink] = useState<{ email: string; url: string } | null>(null);
  const invite = useRunner();
  const rows = useRunner();
  const inviteUrl = (token: string) => `${origin}/invite/${token}`;

  return (
    <div className="grid gap-6">
      <SettingsSection title="Invite a teammate" description="Invitations are links that work for 7 days and only for the invited email address. Share the link however you like.">
        <form
          className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_12rem_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            invite.run(() => inviteMemberAction(slug, { email, role }), {
              success: (d) => `Invitation created for ${d.email}. Copy the link below.`,
              onOk: (d) => {
                setLink({ email: d.email, url: inviteUrl(d.token) });
                setEmail("");
              },
            });
          }}
        >
          <FormField id="inv-email" label="Email" error={fieldError(invite.status, "email")}>
            <Input id="inv-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" aria-invalid={!!fieldError(invite.status, "email")} />
          </FormField>
          <FormField id="inv-role" label="Role">
            <NativeSelect id="inv-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {assignable.map((r) => <option key={r} value={r}>{label(r)} — {ROLE_HINT[r]}</option>)}
            </NativeSelect>
          </FormField>
          <Button type="submit" disabled={invite.pending || !email.trim()}><UserPlus aria-hidden /> Create invite link</Button>
        </form>
        <StatusLine status={invite.status} className="empty:hidden" />
        {link && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-accent/30 p-3" data-testid="invite-link">
            <code className="min-w-0 flex-1 truncate text-xs" title={link.url}>{link.url}</code>
            <CopyButton text={link.url} label="Copy link" />
          </div>
        )}
      </SettingsSection>

      {data.invitations.length > 0 && (
        <SettingsSection title={`Pending invitations (${data.invitations.length})`}>
          <ul className="divide-y rounded-lg border">
            {data.invitations.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm" data-invite={i.email}>
                <span className="font-medium">{i.email}</span>
                <Badge variant="secondary">{label(i.role)}</Badge>
                <span className="text-xs text-muted-foreground">expires {new Date(i.expiresAt).toLocaleDateString()}</span>
                <span className="ml-auto flex items-center gap-1">
                  {i.token && origin && <CopyButton text={inviteUrl(i.token)} label="Copy link" />}
                  {canAssignRole(actorRole, i.role) && (
                    <ConfirmButton label="Revoke" confirmLabel="Revoke invite" disabled={rows.pending} onConfirm={() => rows.run(() => revokeInvitationAction(slug, i.id), { success: `Revoked the invitation for ${i.email}.` })} />
                  )}
                </span>
              </li>
            ))}
          </ul>
        </SettingsSection>
      )}

      <SettingsSection title={`Members (${data.members.length})`} description="Admins can manage everyone except owners. A workspace always keeps at least one owner.">
        <StatusLine status={rows.status} className="-mt-2 empty:hidden" />
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-2 font-medium">Member</th>
                <th className="py-2 font-medium">Role</th>
                <th className="py-2 font-medium">Joined</th>
                <th className="py-2"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {data.members.map((m) => {
                const manageable = !m.isYou && canAssignRole(actorRole, m.role);
                return (
                  <tr key={m.id} className="border-t" data-member={m.email ?? m.id}>
                    <td className="py-2.5 pr-3">
                      <span className="font-medium">{m.name ?? m.email}</span>
                      {m.isYou && <Badge variant="lime" className="ml-2">You</Badge>}
                      {m.name && <p className="text-xs text-muted-foreground">{m.email}</p>}
                    </td>
                    <td className="py-2.5 pr-3">
                      {manageable ? (
                        <NativeSelect
                          aria-label={`Role for ${m.email ?? m.name}`}
                          className="h-8 w-36"
                          value={m.role}
                          disabled={rows.pending}
                          onChange={(e) => {
                            const next = e.target.value as Role;
                            rows.run(() => changeRoleAction(slug, { membershipId: m.id, role: next }), { success: `${m.email} is now ${label(next).toLowerCase()}.` });
                          }}
                        >
                          {assignable.map((r) => <option key={r} value={r}>{label(r)}</option>)}
                        </NativeSelect>
                      ) : (
                        <span title={m.isYou ? "You can't change your own role" : "Only an owner can change this"}>{label(m.role)}</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-muted-foreground">{new Date(m.joinedAt).toLocaleDateString()}</td>
                    <td className="py-2.5 text-right">
                      {manageable && (
                        <ConfirmButton
                          label="Remove"
                          confirmLabel="Remove member"
                          disabled={rows.pending}
                          onConfirm={() => rows.run(() => removeMemberAction(slug, m.id), { success: `Removed ${m.email}. Their records stay, unassigned.` })}
                        />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </SettingsSection>
    </div>
  );
}
