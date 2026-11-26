"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, type Campaign } from "@/lib/api";
import { explainRule, PRIVACY_LINE } from "@/lib/copy";

export default function Home() {
  const [list, setList] = useState<Campaign[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { api<Campaign[]>("/api/campaigns").then(setList).catch((e) => setErr(e.message)); }, []);

  return (
    <>
      <h1>Show you qualify. Stay on the list.</h1>
      <p className="lead">Pick a list, connect your wallet, and confirm each requirement from your own account. It takes a couple of minutes.</p>
      <div className="privacy" role="note"><p>{PRIVACY_LINE}</p></div>

      {err && (
        <div className="callout bad">
          <h3>We couldn’t load the lists</h3>
          <p className="mute">{err}. Refresh the page, or check that the app is running.</p>
        </div>
      )}
      {list?.length === 0 && (
        <div className="card">
          <p>No lists yet. If you’re organizing one, you can <Link href="/dashboard">create it here</Link>.</p>
        </div>
      )}
      {list?.map((c) => (
        <div className="card" key={c.id}>
          <div className="row">
            <div className="grow">
              <h3>{c.name}</h3>
              <p className="mute">{c.description || `${c.rules.length} thing${c.rules.length === 1 ? "" : "s"} to confirm.`}</p>
              <div className="row">
                {c.rules.map((r) => <span className="pill" key={r.idx}>{explainRule(r).title}</span>)}
              </div>
            </div>
            <Link href={`/c/${c.id}`} className="btn">Get started</Link>
          </div>
        </div>
      ))}

      <footer className="footer">
        Organizing a list? <Link href="/dashboard">Create one</Link>.
      </footer>
    </>
  );
}
