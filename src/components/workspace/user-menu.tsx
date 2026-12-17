import { LogOut } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { signOutAction } from "@/server/actions/auth.actions";

export function UserMenu({ name, email }: { name: string | null; email: string }) {
  return (
    <div className="flex items-center gap-2 border-t pt-3">
      <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary text-xs font-semibold">
        {(name ?? email).charAt(0).toUpperCase()}
      </span>
      <Link href="/account" className="min-w-0 flex-1 rounded-md text-xs hover:text-primary" data-account-link title="Account settings">
        <span className="block truncate font-medium">{name ?? "Account"}</span>
        <span className="block truncate text-muted-foreground">{email}</span>
      </Link>
      <form action={signOutAction}>
        <Button type="submit" variant="ghost" size="icon" aria-label="Sign out">
          <LogOut />
        </Button>
      </form>
    </div>
  );
}
