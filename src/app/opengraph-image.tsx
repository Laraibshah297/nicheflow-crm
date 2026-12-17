import { ImageResponse } from "next/og";

export const alt = "NicheFlow CRM: the CRM that speaks your industry's language";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** The social card for every page that doesn't set its own. */
export default function OpengraphImage() {
  const terms = ["Patients", "Job cards", "Matters", "Listings", "Merchants", "Clients"];
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", background: "#0A0A0B", color: "#FAFAFA", padding: 72, fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
          <div style={{ width: 56, height: 56, borderRadius: 14, background: "#A3E635", color: "#0A0A0B", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 34, fontWeight: 700 }}>N</div>
          <div style={{ fontSize: 34, fontWeight: 600 }}>NicheFlow</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
          <div style={{ fontSize: 72, fontWeight: 700, lineHeight: 1.05, maxWidth: 980 }}>The CRM that speaks your industry&apos;s language.</div>
          <div style={{ display: "flex", gap: 14 }}>
            {terms.map((t) => (
              <div key={t} style={{ display: "flex", border: "2px solid #3F6212", background: "#1F2A0E", color: "#D9F99D", borderRadius: 12, padding: "8px 18px", fontSize: 26 }}>
                {t}
              </div>
            ))}
          </div>
        </div>
      </div>
    ),
    size,
  );
}
