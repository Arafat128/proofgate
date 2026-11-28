"use client";
import { useEffect, useMemo, useState } from "react";
import { CampaignPreview } from "@/components/CampaignPreview";
import { api, type Campaign } from "@/lib/api";
import { campaignPhase, type CampaignPhase } from "@/lib/schedule";

type Filter = "open" | "live" | "scheduled" | "ended";

export default function Explore() {
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [err, setErr] = useState("");
  const [filter, setFilter] = useState<Filter>("open");
  useEffect(() => { api<Campaign[]>("/api/campaigns").then(setCampaigns).catch((e) => setErr(e.message)); }, []);

  const shown = useMemo(() => {
    const list = campaigns ?? [];
    if (filter === "open") return list.filter((c) => campaignPhase(c) !== "ended");
    return list.filter((c) => campaignPhase(c) === (filter as CampaignPhase));
  }, [campaigns, filter]);

  return (
    <>
      <h1>Explore campaigns</h1>
      <p className="lead">Browse live and upcoming campaigns. Open one to confirm you qualify.</p>

      <div className="choice" role="tablist" aria-label="Filter campaigns">
        {([
          ["open", "Live & upcoming"],
          ["live", "Live"],
          ["scheduled", "Upcoming"],
          ["ended", "Ended"],
        ] as const).map(([id, label]) => (
          <button key={id} type="button" className={`choice-btn${filter === id ? " on" : ""}`} aria-pressed={filter === id} onClick={() => setFilter(id)}>
            {label}
          </button>
        ))}
      </div>

      {err && (
        <div className="callout bad">
          <h3>We couldn’t load campaigns</h3>
          <p className="mute">{err}. Refresh the page, or check that the app is running.</p>
        </div>
      )}
      {campaigns && shown.length === 0 && (
        <div className="card">
          <p className="mute" style={{ margin: 0 }}>
            {filter === "ended" ? "No ended campaigns to show." : "No campaigns in this view right now."}
          </p>
        </div>
      )}
      {shown.map((c) => (
        <CampaignPreview key={c.id} c={c} href={`/c/${c.id}`} cta={campaignPhase(c) === "ended" ? "View" : "Get started"} />
      ))}
    </>
  );
}
