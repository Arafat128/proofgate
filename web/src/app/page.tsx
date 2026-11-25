"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, type Campaign } from "@/lib/api";

export default function Home() {
  const [list, setList] = useState<Campaign[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { api<Campaign[]>("/api/campaigns").then(setList).catch((e) => setErr(e.message)); }, []);
  return (
    <>
      <h1>Prove it. Get on the list.</h1>
      <p className="mute">Pick a campaign, prove each rule from your own exchange / X session with Primus zkTLS, and claim your spot on-chain. Only pass/fail is revealed — no balances, no credentials.</p>
      {err && <p className="bad">API unreachable: {err}</p>}
      {list?.length === 0 && <p className="mute">No campaigns yet. Create one in the <Link href="/dashboard">project dashboard</Link>.</p>}
      {list?.map((c) => (
        <div className="card" key={c.id}>
          <div className="row"><strong className="grow">{c.name}</strong><Link href={`/c/${c.id}`}><button>Open</button></Link></div>
          <p className="mute">{c.description || "—"}</p>
          <div className="row">{c.rules.map((r) => <span className="pill" key={r.idx}>{r.label}</span>)}</div>
        </div>
      ))}
    </>
  );
}
