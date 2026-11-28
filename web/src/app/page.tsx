"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { CampaignPreview } from "@/components/CampaignPreview";
import { api, type Campaign } from "@/lib/api";
import { PRIVACY_LINE } from "@/lib/copy";
import { campaignPhase } from "@/lib/schedule";

export default function Home() {
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { api<Campaign[]>("/api/campaigns").then(setCampaigns).catch((e) => setErr(e.message)); }, []);
  const open = (campaigns ?? []).filter((c) => campaignPhase(c) !== "ended");

  return (
    <>
      <h1>Join a campaign</h1>
      <p className="lead">Confirm you qualify from your own account — no passwords, and we never see your balance. It usually takes a couple of minutes.</p>
      <div className="privacy" role="note"><p>{PRIVACY_LINE}</p></div>

      <h2>Live and upcoming</h2>
      {err && (
        <div className="callout bad">
          <h3>We couldn’t load campaigns</h3>
          <p className="mute">{err}. Refresh the page, or check that the app is running.</p>
        </div>
      )}
      {campaigns && open.length === 0 && (
        <div className="card">
          <p>No campaigns are open right now. You can <Link href="/explore">browse all campaigns</Link>, or if you’re on a project team, <Link href="/projects">create one</Link>.</p>
        </div>
      )}
      {open.map((c) => (
        <CampaignPreview key={c.id} c={c} href={`/c/${c.id}`} cta="Get started" />
      ))}
      {campaigns && campaigns.length > 0 && (
        <p><Link href="/explore">See all campaigns</Link></p>
      )}

      <footer className="footer">
        Creating a campaign for your community? <Link href="/projects">For projects</Link>.
      </footer>
    </>
  );
}
