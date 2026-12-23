import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { getPublicFactionName } from "@/lib/env";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export function generateMetadata(): Metadata {
  const factionName = getPublicFactionName();
  return {
    title: {
      default: `${factionName} — Recruitment Dossier`,
      template: `%s | ${factionName}`,
    },
    description: `Official recruitment application and staff review portal for ${factionName}.`,
  };
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable} dark`}>
      <body className="min-h-screen bg-[#0a0b0e] font-sans text-[#f3f4f6] antialiased">
        <div className="relative flex min-h-screen flex-col">{children}</div>
      </body>
    </html>
  );
}
