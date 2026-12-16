"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { acceptInvitationAction } from "@/server/actions/member.actions";

export function AcceptInviteButton({ token, workspace }: { token: string; workspace: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="grid gap-2">
      <Button
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await acceptInvitationAction(token);
            if (r.ok) router.push(`/w/${r.data.slug}`);
            else setError(r.error);
          })
        }
      >
        {pending ? "Joining…" : `Join ${workspace}`}
      </Button>
      <p role="status" aria-live="polite" className="min-h-5 text-sm text-destructive">{error}</p>
    </div>
  );
}
