import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/ui/logo";

export const metadata = { title: "Page not found", robots: { index: false } };

export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center px-6 py-16" data-not-found>
      <div className="max-w-md text-center">
        <Link href="/" className="inline-block">
          <Logo />
        </Link>
        <p className="mt-10 font-display text-6xl font-semibold text-primary">404</p>
        <h1 className="mt-3 text-2xl font-semibold">This page doesn&apos;t exist</h1>
        <p className="mt-2 text-muted-foreground">
          The link may be old, or the page was moved. If someone sent it to you, ask them for a new one.
        </p>
        <div className="mt-8 flex justify-center gap-3">
          <Button asChild>
            <Link href="/app">Go to my workspace</Link>
          </Button>
          <Button variant="outline" asChild>
            <Link href="/">Home</Link>
          </Button>
        </div>
      </div>
    </main>
  );
}
