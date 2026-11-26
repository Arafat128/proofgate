import type { ReactNode } from "react";
import Link from "next/link";
import { Providers } from "./providers";
import "./globals.css";

export const metadata = {
  title: "ProofGate",
  description: "Show you qualify — without sharing your password or your balance.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>
          <header className="nav">
            <Link href="/" className="brand">ProofGate</Link>
            <nav>
              <Link href="/" className="nav-link">Join a list</Link>
              <Link href="/dashboard" className="nav-link">Create a list</Link>
            </nav>
          </header>
          <main>{children}</main>
        </Providers>
      </body>
    </html>
  );
}
