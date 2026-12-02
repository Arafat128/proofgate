import type { ReactNode } from "react";
import { Instrument_Serif, Inter } from "next/font/google";
import { Providers } from "./providers";
import { SiteNav } from "@/components/SiteNav";
import "./globals.css";
import "./themes.css";
import { Suspense } from "react";
import { BgTheme } from "@/components/BgTheme";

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
  openGraph: {
    title: "ProofGate",
    description: "Join a campaign and show you qualify — without sharing your password or your balance.",
    type: "website",
  },
  twitter: {
    card: "summary",
    title: "ProofGate",
    description: "Join a campaign and show you qualify — without sharing your password or your balance.",
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${instrument.variable}`} data-theme="ocean" suppressHydrationWarning>
      <body>
        <script dangerouslySetInnerHTML={{ __html: `(function(){try{var q=new URLSearchParams(location.search).get("bg");var a={aurora:"aurora",sunrise:"sunrise",ocean:"ocean",mist:"mist",midnight:"midnight","midnight-blue":"midnight",midnightblue:"midnight",gold:"gold",bnb:"gold","bnb-gold":"gold",black:"black",ink:"black"};var t="ocean";if(q!=null){var k=String(q).trim().toLowerCase().replace(/[\s_]+/g,"-");if(Object.prototype.hasOwnProperty.call(a,k))t=a[k];}document.documentElement.setAttribute("data-theme",t);}catch(e){}})();` }} />
        <div className="ambient" aria-hidden="true">
          <div className="ambient-glow" />
          <div className="ambient-glow two" />
          <div className="ambient-glow three" />
        </div>
        <div id="app-root">
          <Providers>
            <Suspense fallback={null}><BgTheme /></Suspense>
            <SiteNav />
            <main>{children}</main>
          </Providers>
        </div>
      </body>
    </html>
  );
}
