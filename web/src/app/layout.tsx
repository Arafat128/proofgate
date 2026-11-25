import type { ReactNode } from "react";
import Link from "next/link";
import { Providers } from "./providers";
import "./globals.css";

export const metadata = { title: "ProofGate", description: "Proof-based airdrop eligibility on Primus zkTLS + BNB testnet" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>
          <header className="nav">
            <Link href="/" className="brand">ProofGate</Link>
            <nav>
              <Link href="/">Campaigns</Link>
              <Link href="/dashboard">Project dashboard</Link>
              <Link href="/debug">Debug</Link>
            </nav>
            <span className="tag">BSC testnet</span>
          </header>
          <main>{children}</main>
        </Providers>
      </body>
    </html>
  );
}
