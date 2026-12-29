import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/instrument-sans";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Open Generative AI",
  description: "A local image studio that never pays for the same request twice.",
  icons: "/icon.svg",
};

/** Light, dark, or whatever the system uses. The choice is a cookie, so that the first thing drawn already has it. */
export default async function RootLayout({ children }: { children: ReactNode }) {
  const theme = (await cookies()).get("azulejo-theme")?.value;
  return (
    <html lang="en" data-theme={theme === "dark" || theme === "light" ? theme : undefined}>
      <body>{children}</body>
    </html>
  );
}
