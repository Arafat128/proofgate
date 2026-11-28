import type { ReactNode } from "react";
import { Providers } from "./providers";
import { SiteNav } from "@/components/SiteNav";
import "./globals.css";

export const metadata = {
  title: "ProofGate",
  description: "Join a campaign and show you qualify — without sharing your password or your balance.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>
          <SiteNav />
          <main>{children}</main>
        </Providers>
      </body>
    </html>
  );
}
