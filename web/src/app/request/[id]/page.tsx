"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api, type PublicTemplateRequest } from "@/lib/api";
import { requestStatus } from "@/lib/template-requests";

export default function RequestStatusPage() {
  const { id } = useParams<{ id: string }>();
  const [req, setReq] = useState<PublicTemplateRequest | null>(null);
  const [err, setErr] = useState("");
  const [voteMsg, setVoteMsg] = useState("");

  useEffect(() => {
    api<PublicTemplateRequest>(`/api/template-requests/${id}`)
      .then(setReq)
      .catch((e: { status?: number; body?: { message?: string }; message?: string }) => {
        setErr(e.body?.message ?? (e.status === 404 ? "This request was not found." : e.message ?? "Couldn’t load this request."));
      });
  }, [id]);

  async function upvote() {
    try {
      const r = await api<{ upvotes: number }>(`/api/template-requests/${id}/upvote`, { method: "POST", body: JSON.stringify({}) });
      setReq((cur) => cur ? { ...cur, upvotes: r.upvotes } : cur);
      setVoteMsg("Thanks — your vote was counted.");
    } catch (e: unknown) {
      const ex = e as { body?: { message?: string } };
      setVoteMsg(ex.body?.message ?? "Couldn’t record your vote.");
    }
  }

  if (err) {
    return (
      <div className="callout bad">
        <h3>We couldn’t open this request</h3>
        <p>{err}</p>
        <p style={{ marginBottom: 0 }}><Link href="/request" className="btn secondary">Request a template</Link></p>
      </div>
    );
  }
  if (!req) return <p className="mute">Loading…</p>;

  const st = requestStatus(req.status);
  return (
    <>
      <p className="mute" style={{ marginBottom: 8 }}><Link href="/request">← All template requests</Link></p>
      <div className="badge-row">
        <h1 style={{ marginBottom: 0 }}>{req.title}</h1>
        <span className={`pill ${st.tone}`}>{st.label}</span>
      </div>
      <p className="mute">Request ID <code>{req.id}</code> · {req.upvotes} upvote{req.upvotes === 1 ? "" : "s"}</p>

      {req.status === "done" && (
        <div className="callout ok">
          <h3>Template ready</h3>
          <p>This check is available when you create a campaign{req.templateId ? <> (template ID <code>{req.templateId}</code>)</> : ""}.</p>
          <p style={{ marginBottom: 0 }}><Link href="/projects" className="btn">Create a campaign</Link></p>
        </div>
      )}
      {req.status === "declined" && (
        <div className="callout">
          <h3>Declined</h3>
          <p>{req.ownerNote || "We can’t build this check right now."}</p>
        </div>
      )}
      {req.status === "in_progress" && (
        <div className="callout warn">
          <h3>In progress</h3>
          <p>We’re looking at how to build this check.{req.ownerNote ? ` ${req.ownerNote}` : ""}</p>
        </div>
      )}
      {req.status === "new" && req.ownerNote ? (
        <div className="callout"><p>{req.ownerNote}</p></div>
      ) : null}

      {req.description && <p className="lead">{req.description}</p>}
      <div className="card">
        {req.sourceUrl && <p><strong>Source.</strong> <a href={req.sourceUrl} target="_blank" rel="noreferrer">{req.sourceUrl}</a></p>}
        {req.exampleCondition && <p><strong>Example condition.</strong> {req.exampleCondition}</p>}
        {req.projectName && <p><strong>Project.</strong> {req.projectName}</p>}
        {req.ownerNote && req.status === "done" && <p><strong>Note.</strong> {req.ownerNote}</p>}
      </div>

      <div className="row">
        <button type="button" className="secondary" onClick={upvote}>Upvote · {req.upvotes}</button>
        <Link href="/request" className="btn secondary">Request another</Link>
      </div>
      {voteMsg && <p className="mute">{voteMsg}</p>}
    </>
  );
}
