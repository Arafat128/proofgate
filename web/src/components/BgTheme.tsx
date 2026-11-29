"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect } from "react";

export const DEFAULT_THEME = "ocean";

export const BG_THEMES = [
  { id: "aurora", label: "Aurora" },
  { id: "sunrise", label: "Sunrise" },
  { id: "ocean", label: "Ocean (default)" },
  { id: "mist", label: "Mist" },
  { id: "midnight", label: "Midnight blue" },
  { id: "gold", label: "BNB gold" },
] as const;

const ALIASES: Record<string, string> = {
  aurora: "aurora",
  sunrise: "sunrise",
  ocean: "ocean",
  mist: "mist",
  midnight: "midnight",
  "midnight-blue": "midnight",
  midnightblue: "midnight",
  gold: "gold",
  bnb: "gold",
  "bnb-gold": "gold",
  black: "black",
  ink: "black",
};

export function parseBgParam(raw: string | null | undefined): string {
  if (raw == null || raw === "") return DEFAULT_THEME;
  const key = raw.trim().toLowerCase().replace(/[\s_]+/g, "-");
  if (Object.prototype.hasOwnProperty.call(ALIASES, key)) return ALIASES[key]!;
  return DEFAULT_THEME;
}

export function applyBgTheme(id: string) {
  document.documentElement.setAttribute("data-theme", id || DEFAULT_THEME);
}

/** Applies the default Ocean theme, or ?bg= when present. Switcher only with ?bg= or on /debug. */
export function BgTheme() {
  const path = usePathname() ?? "/";
  const search = useSearchParams();
  const raw = search.get("bg");
  const theme = parseBgParam(raw);
  const sampling = raw !== null;
  const showSwitcher = sampling || path === "/debug";

  useEffect(() => { applyBgTheme(theme); }, [theme]);

  useEffect(() => {
    if (!sampling) return;
    const keep = theme;
    function onClick(e: MouseEvent) {
      const a = (e.target as HTMLElement | null)?.closest("a");
      if (!a || a.target === "_blank" || a.getAttribute("href")?.startsWith("#")) return;
      let url: URL;
      try { url = new URL(a.href, location.origin); } catch { return; }
      if (url.origin !== location.origin) return;
      if (url.searchParams.has("bg")) return;
      url.searchParams.set("bg", keep);
      a.setAttribute("href", `${url.pathname}${url.search}${url.hash}`);
    }
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [theme, sampling]);

  if (!showSwitcher) return null;

  function hrefFor(id: string) {
    const p = new URLSearchParams(search.toString());
    p.set("bg", id);
    return `${path}?${p.toString()}`;
  }

  return (
    <aside className="bg-switcher liquid-glass" aria-label="Background samples">
      <h2>Background samples</h2>
      <ol>
        {BG_THEMES.map((t, i) => (
          <li key={t.id}>
            <Link href={hrefFor(t.id)} className={theme === t.id ? "on" : ""} scroll={false} prefetch={false}>
              <span className="n">{i + 1}</span>
              {t.label}
            </Link>
          </li>
        ))}
      </ol>
      <div className="bg-default">
        <Link href={hrefFor("black")} className={theme === "black" ? "on" : ""} scroll={false} prefetch={false}>
          Black
        </Link>
      </div>
    </aside>
  );
}
