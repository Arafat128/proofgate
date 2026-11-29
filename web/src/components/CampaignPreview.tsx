"use client";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import type { Campaign } from "@/lib/api";
import { explainRule } from "@/lib/copy";
import { campaignPhase, formatWhen, startsIn, useNow } from "@/lib/schedule";

export function websiteLabel(url: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    if (host === "x.com" || host === "twitter.com") return "X";
    return host;
  } catch {
    return "Website";
  }
}

export function PhaseBadge({ c, now }: { c: Campaign; now?: number }) {
  const t = now ?? Date.now();
  const phase = campaignPhase(c, t);
  if (phase === "scheduled") {
    return <span className="pill scheduled">Upcoming · starts in {startsIn(c.startTime, t)}</span>;
  }
  if (phase === "ended") {
    return <span className="pill ended">Ended{c.endTime ? ` · ${formatWhen(c.endTime)}` : ""}</span>;
  }
  return <span className="pill live">Live</span>;
}

export function CampaignPreview({
  c, href, action, extra, cta = "Join",
}: {
  c: Campaign;
  href?: string;
  action?: ReactNode;
  extra?: ReactNode;
  cta?: string;
}) {
  const now = useNow(1000);
  return (
    <div className="card campaign-preview">
      <div className="row">
        {c.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="campaign-logo" src={c.logoUrl} alt="" referrerPolicy="no-referrer" />
        ) : null}
        <div className="grow">
          <div className="badge-row" style={{ marginBottom: 6 }}>
            <h3 style={{ margin: 0 }}>{c.name}</h3>
            <PhaseBadge c={c} now={now} />
          </div>
          <p className="mute">{c.description || `${c.rules.length} thing${c.rules.length === 1 ? "" : "s"} to confirm.`}</p>
          {c.websiteUrl ? (
            <p className="mute" style={{ marginTop: 0 }}>
              <a href={c.websiteUrl} target="_blank" rel="noreferrer">{websiteLabel(c.websiteUrl)}</a>
            </p>
          ) : null}
          <div className="row">
            {c.rules.map((r) => <span className="pill" key={r.idx}>{explainRule(r).title}</span>)}
          </div>
          {extra}
        </div>
        {action ?? (href ? <Link href={href} className="btn">{cta} <ArrowRight size={16} /></Link> : null)}
      </div>
    </div>
  );
}
