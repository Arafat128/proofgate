import type { ReactNode } from "react";
import { Instrument_Serif, Inter } from "next/font/google";
import { Providers } from "./providers";
import { SiteNav } from "@/components/SiteNav";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-sans-loaded",
  display: "swap",
});

const instrument = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
  variable: "--font-serif-loaded",
  display: "swap",
});

export const metadata = {
  title: "ProofGate",
  description: "Join a campaign and show you qualify — without sharing your password or your balance.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${instrument.variable}`}>
      <body>
        <div className="ambient" aria-hidden="true">
          <div className="ambient-glow" />
          <div className="ambient-glow two" />
        </div>
        <div id="app-root">
          <Providers>
            <SiteNav />
            <main>{children}</main>
          </Providers>
        </div>
      </body>
    </html>
  );
}
