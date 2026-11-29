"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const links = [
  { href: "/explore", label: "Explore campaigns", active: (p: string) => p === "/explore" },
  { href: "/my", label: "My campaigns", active: (p: string) => p === "/my" },
  { href: "/projects", label: "For projects", active: (p: string) => p === "/projects" || p === "/dashboard" || p.startsWith("/projects") },
];

export function SiteNav() {
  const path = usePathname() ?? "/";
  return (
    <header className="nav">
      <div className="nav-pill liquid-glass">
        <Link href="/" className="brand">ProofGate</Link>
        <nav>
          {links.map((l) => (
            <Link key={l.href} href={l.href} className={`nav-link${l.active(path) ? " on" : ""}`}>
              {l.label}
            </Link>
          ))}
        </nav>
      </div>
    </header>
  );
}
