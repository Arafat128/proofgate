"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect } from "react";

export const BG_THEMES = [
  { id: "aurora", label: "Aurora" },
  { id: "sunrise", label: "Sunrise" },
  { id: "ocean", label: "Ocean" },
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
  black: "",
  ink: "",
  default: "",
};

export function parseBgParam(raw: string | null | undefined): string {
  if (!raw) return "";
  const key = raw.trim().toLowerCase().replace(/[\s_]+/g, "-");
  return ALIASES[key] ?? "";
}

export function applyBgTheme(id: string) {
  const el = document.documentElement;
  if (id) el.setAttribute("data-theme", id);
  else el.removeAttribute("data-theme");
}

/** Applies ?bg= and shows a sample switcher only while that param is present. Default stays black. */
export function BgTheme() {
  const path = usePathname() ?? "/";
  const search = useSearchParams();
  const raw = search.get("bg");
  const theme = parseBgParam(raw);
  const sampling = raw !== null;

  useEffect(() => { applyBgTheme(theme); }, [theme]);

  useEffect(() => {
    if (!sampling) return;
    const param = theme || (raw && parseBgParam(raw) === "" && ["black", "ink", "default"].includes(raw.trim().toLowerCase()) ? "black" : theme);
    const keep = param || "black";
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
  }, [theme, sampling, raw]);

  if (!sampling) return null;

  function hrefFor(id: string) {
    const p = new URLSearchParams(search.toString());
    p.set("bg", id);
    return `${path}?${p.toString()}`;
  }

  const current = theme || (raw && ["black", "ink", "default", ""].includes(raw.trim().toLowerCase()) ? "black" : "");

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
        <Link href={hrefFor("black")} className={current === "black" ? "on" : ""} scroll={false} prefetch={false}>
          Default (black)
        </Link>
      </div>
    </aside>
  );
}
