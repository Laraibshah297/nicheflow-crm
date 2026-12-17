"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";

/** Any unexpected error below the root layout. The server already logged it (onRequestError). */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="grid min-h-dvh place-items-center px-6 py-16" data-error-page>
      <div className="max-w-md text-center">
        <h1 className="text-2xl font-semibold">Something went wrong</h1>
        <p className="mt-2 text-muted-foreground">
          We couldn&apos;t load this page. Your data is safe. Try again, and if it keeps happening, contact support with the
          reference below.
        </p>
        {error.digest && (
          <p className="mt-4 font-mono text-xs text-muted-foreground">
            Reference: <span data-error-digest>{error.digest}</span>
          </p>
        )}
        <div className="mt-8 flex justify-center gap-3">
          <Button onClick={() => reset()}>Try again</Button>
          <Button variant="outline" asChild>
            <Link href="/app">Go to my workspace</Link>
          </Button>
        </div>
      </div>
    </main>
  );
}
