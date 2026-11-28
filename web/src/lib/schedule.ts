import { useEffect, useState } from "react";

export type CampaignPhase = "scheduled" | "live" | "ended";

export function campaignPhase(c: { startTime: number; endTime: number }, nowMs = Date.now()): CampaignPhase {
  const s = Math.floor(nowMs / 1000);
  if (c.endTime !== 0 && s >= c.endTime) return "ended";
  if (s < c.startTime) return "scheduled";
  return "live";
}

export function toDatetimeLocal(unixSeconds: number): string {
  if (!unixSeconds) return "";
  const d = new Date(unixSeconds * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromDatetimeLocal(value: string): number {
  if (!value) return 0;
  const t = new Date(value).getTime();
  return Number.isFinite(t) ? Math.floor(t / 1000) : 0;
}

export function formatWhen(unixSeconds: number): string {
  if (!unixSeconds) return "";
  return new Date(unixSeconds * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** Short remaining time until a unix-seconds instant, e.g. "2 hours". */
export function startsIn(unixSeconds: number, nowMs = Date.now()): string {
  const ms = unixSeconds * 1000 - nowMs;
  if (ms <= 0) return "any moment";
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d >= 2) return `${d} days`;
  if (d === 1) return h >= 1 ? "1 day" : "1 day";
  if (h >= 2) return `${h} hours`;
  if (h === 1) return m >= 1 ? "1 hour" : "1 hour";
  if (m >= 2) return `${m} minutes`;
  if (m === 1) return "1 minute";
  return "less than a minute";
}

export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}
