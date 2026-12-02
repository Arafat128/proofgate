"use client";
import { useSearchParams } from "next/navigation";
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

/** Applies the default Ocean theme, or ?bg= when present. No theme switcher is shown on the public site. */
export function BgTheme() {
  const search = useSearchParams();
  const theme = parseBgParam(search.get("bg"));
  useEffect(() => { applyBgTheme(theme); }, [theme]);
  return null;
}
