"use client";

/** Last resort when the root layout itself fails: no app CSS or fonts are guaranteed here. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: "100dvh", display: "grid", placeItems: "center", background: "#0A0A0B", color: "#FAFAFA", fontFamily: "system-ui, sans-serif" }}>
        <main style={{ maxWidth: 420, padding: 24, textAlign: "center" }}>
          <h1 style={{ fontSize: 24, margin: 0 }}>NicheFlow is having trouble</h1>
          <p style={{ color: "#A1A1AA", lineHeight: 1.5 }}>Please try again in a moment. Your data is safe.</p>
          {error.digest && <p style={{ color: "#A1A1AA", fontFamily: "monospace", fontSize: 12 }}>Reference: {error.digest}</p>}
          <button
            onClick={() => reset()}
            style={{ marginTop: 16, background: "#A3E635", color: "#0A0A0B", border: 0, borderRadius: 8, padding: "10px 16px", fontWeight: 600, cursor: "pointer" }}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
