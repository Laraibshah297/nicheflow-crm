import type { Metadata, Viewport } from "next";
import { Inter, Space_Grotesk } from "next/font/google";
import { ThemeProvider } from "@/components/providers/theme-provider";
import { appBaseUrl } from "@/lib/email";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const spaceGrotesk = Space_Grotesk({ subsets: ["latin"], variable: "--font-space-grotesk" });

const DESCRIPTION = "The CRM that speaks your industry's language: pipelines, online booking, reminders, quotes and invoices, set up for your trade.";

/** Absolute URLs for canonical links and social cards come from the runtime public URL. */
export function generateMetadata(): Metadata {
  return {
    metadataBase: new URL(appBaseUrl()),
    title: { default: "NicheFlow CRM", template: "%s · NicheFlow" },
    description: DESCRIPTION,
    applicationName: "NicheFlow",
    openGraph: { type: "website", siteName: "NicheFlow", title: "NicheFlow CRM", description: DESCRIPTION, locale: "en" },
    twitter: { card: "summary_large_image", title: "NicheFlow CRM", description: DESCRIPTION },
    formatDetection: { telephone: false },
  };
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0A0A0B" },
    { media: "(prefers-color-scheme: light)", color: "#FAFAFA" },
  ],
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className={`${inter.variable} ${spaceGrotesk.variable}`}>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
