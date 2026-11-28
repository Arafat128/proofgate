"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, type PublicTemplateRequest } from "@/lib/api";
import { requestStatus } from "@/lib/template-requests";

const empty = {
  title: "",
  description: "",
  sourceUrl: "",
  exampleCondition: "",
  projectName: "",
  contactX: "",
  contactTelegram: "",
  contactEmail: "",
  wallet: "",
  company: "",
};

export default function RequestTemplatePage() {
  const [form, setForm] = useState(empty);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ id: string } | null>(null);
  const [board, setBoard] = useState<PublicTemplateRequest[] | null>(null);

  function refreshBoard() {
    api<{ requests: PublicTemplateRequest[] }>("/api/template-requests")
      .then((r) => setBoard(r.requests))
      .catch(() => setBoard([]));
  }

  useEffect(() => { refreshBoard(); }, []);

  function set<K extends keyof typeof empty>(key: K, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function submit() {
    setErr("");
    setBusy(true);
    try {
      const r = await api<{ id: string }>("/api/template-requests", { method: "POST", body: JSON.stringify(form) });
      setDone({ id: r.id });
      setForm(empty);
      refreshBoard();
    } catch (e: unknown) {
      const ex = e as { message?: string; body?: { message?: string }; status?: number };
      setErr(ex.body?.message ?? ex.message ?? "Couldn’t send the request.");
    } finally {
      setBusy(false);
    }
  }

  async function upvote(id: string) {
    try {
      await api(`/api/template-requests/${id}/upvote`, { method: "POST", body: JSON.stringify({}) });
      refreshBoard();
    } catch (e: unknown) {
      const ex = e as { status?: number; body?: { message?: string } };
      setErr(ex.body?.message ?? "Couldn’t record your vote.");
    }
  }

  const canSend = form.title.trim().length >= 3 && form.description.trim().length >= 10 && form.sourceUrl.trim() && form.exampleCondition.trim()
    && (form.contactX.trim() || form.contactTelegram.trim() || form.contactEmail.trim());

  return (
    <>
      <p className="mute" style={{ marginBottom: 8 }}><Link href="/projects">← For projects</Link></p>
      <h1>Request a template</h1>
      <p className="lead">Tell us what you’d like people to be able to prove. If we can build it in Primus, it will show up as a check you can use in a campaign.</p>

      {done && (
        <div className="callout ok">
          <h3>Request sent</h3>
          <p>Your request ID is <code>{done.id}</code>. You can come back any time to check its status.</p>
          <p style={{ marginBottom: 0 }}><Link href={`/request/${done.id}`} className="btn">View status</Link></p>
        </div>
      )}

      {err && <div className="callout bad"><p style={{ margin: 0 }}>{err}</p></div>}

      <div className="card">
        <h2 style={{ marginTop: 0 }}>What should people prove?</h2>
        <label htmlFor="req-title">Title</label>
        <input id="req-title" value={form.title} onChange={(e) => set("title", e.target.value)} placeholder="For example, GitHub account older than 1 year" maxLength={120} />

        <label htmlFor="req-desc">Description</label>
        <textarea id="req-desc" rows={4} value={form.description} onChange={(e) => set("description", e.target.value)} placeholder="What this check is for, and why it matters for your campaign." maxLength={2000} />

        <label htmlFor="req-url">Website or data source (URL)</label>
        <input id="req-url" value={form.sourceUrl} onChange={(e) => set("sourceUrl", e.target.value)} placeholder="https://github.com" inputMode="url" maxLength={500} />

        <label htmlFor="req-cond">Example condition</label>
        <input id="req-cond" value={form.exampleCondition} onChange={(e) => set("exampleCondition", e.target.value)} placeholder="GitHub account older than 1 year" maxLength={400} />

        <label htmlFor="req-project">Project or campaign name (optional)</label>
        <input id="req-project" value={form.projectName} onChange={(e) => set("projectName", e.target.value)} placeholder="Acme early supporters" maxLength={120} />

        <p className="mute">How can we reach you? Add at least one.</p>
        <label htmlFor="req-x">X handle</label>
        <input id="req-x" value={form.contactX} onChange={(e) => set("contactX", e.target.value)} placeholder="@yourhandle" maxLength={80} />
        <label htmlFor="req-tg">Telegram</label>
        <input id="req-tg" value={form.contactTelegram} onChange={(e) => set("contactTelegram", e.target.value)} placeholder="@yourhandle" maxLength={80} />
        <label htmlFor="req-email">Email</label>
        <input id="req-email" value={form.contactEmail} onChange={(e) => set("contactEmail", e.target.value)} placeholder="you@example.com" inputMode="email" maxLength={120} />

        <label htmlFor="req-wallet">Wallet (optional)</label>
        <input id="req-wallet" value={form.wallet} onChange={(e) => set("wallet", e.target.value)} placeholder="0x…" maxLength={64} />

        <div className="hp" aria-hidden="true">
          <label htmlFor="req-company">Company website</label>
          <input id="req-company" tabIndex={-1} autoComplete="off" value={form.company} onChange={(e) => set("company", e.target.value)} />
        </div>

        <div className="row" style={{ marginTop: 16 }}>
          <button disabled={!canSend || busy} onClick={submit}>{busy ? "Sending…" : "Send request"}</button>
        </div>
      </div>

      <h2>Requested templates</h2>
      <p className="mute">See what others have asked for, and upvote the ones you’d also use. One vote per wallet or visitor.</p>
      {board === null && <p className="mute">Loading…</p>}
      {board?.length === 0 && <p className="mute">No requests yet. Yours could be the first.</p>}
      {board?.map((r) => {
        const st = requestStatus(r.status);
        return (
          <div className="card" key={r.id}>
            <div className="row">
              <div className="grow">
                <div className="badge-row">
                  <h3 style={{ margin: 0 }}>{r.title}</h3>
                  <span className={`pill ${st.tone}`}>{st.label}</span>
                </div>
              </div>
              <button type="button" className="secondary" onClick={() => upvote(r.id)}>Upvote · {r.upvotes}</button>
              <Link href={`/request/${r.id}`} className="btn secondary">Status</Link>
            </div>
          </div>
        );
      })}
    </>
  );
}
