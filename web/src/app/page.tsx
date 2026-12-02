"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { CampaignPreview } from "@/components/CampaignPreview";
import { Reveal } from "@/components/Reveal";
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
      <section className="hero">
        <Reveal y={50} duration={0.85}>
          <p className="kicker">Proof-based eligibility</p>
          <h1 className="hero-title">Prove it, <em>privately</em>.</h1>
        </Reveal>
        <Reveal y={36} delay={0.15} duration={0.8}>
          <p className="hero-lead">
            Prove you qualify from your Binance or X account — without sharing your password, your balance, or your data. It usually takes a couple of minutes.
          </p>
          <div className="hero-actions">
            <Link href="/explore" className="btn">Explore campaigns <ArrowRight size={18} /></Link>
            <Link href="/projects" className="btn secondary">For projects</Link>
          </div>
          <div className="privacy" role="note"><p>{PRIVACY_LINE}</p></div>
        </Reveal>
      </section>

      <Reveal className="section-head" y={30} delay={0.1} duration={0.7}>
        <p className="kicker">Now open</p>
        <h2 style={{ marginTop: 0 }}>Live and upcoming</h2>
      </Reveal>
      {err && (
        <div className="callout bad">
          <h3>We couldn’t load campaigns</h3>
          <p className="mute">{err}. Please refresh the page and try again.</p>
        </div>
      )}
      {campaigns && open.length === 0 && (
        <div className="card">
          <p>No campaigns are open right now. You can <Link href="/explore">browse all campaigns</Link>, or if you’re on a project team, <Link href="/projects">create one</Link>.</p>
        </div>
      )}
      {open.map((c, i) => (
        <Reveal key={c.id} y={40} delay={Math.min(i * 0.15, 0.6)} duration={0.7}>
          <CampaignPreview c={c} href={`/c/${c.id}`} cta="Get started" />
        </Reveal>
      ))}
      {campaigns && campaigns.length > 0 && (
        <p><Link href="/explore">See all campaigns</Link></p>
      )}

      <footer className="footer">
        Creating a campaign for your community? <Link href="/projects">For projects</Link>. Need a new check? <Link href="/request#open-requests">Request or upvote a template</Link>.
      </footer>
    </>
  );
}
