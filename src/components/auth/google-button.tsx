import { googleSignInAction } from "@/server/actions/auth.actions";
import { Button } from "@/components/ui/button";

export function GoogleButton({ callbackUrl }: { callbackUrl?: string }) {
  return (
    <form action={googleSignInAction.bind(null, callbackUrl)}>
      <Button type="submit" variant="outline" className="w-full">
        Continue with Google
      </Button>
    </form>
  );
}
