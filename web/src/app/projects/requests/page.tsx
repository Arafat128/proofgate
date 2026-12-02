"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { OwnerKeyField, readStoredOwnerKey } from "@/components/OwnerKeyField";
import { ProjectsTabs } from "@/components/ProjectsTabs";
import { api, type AdminTemplateRequest, type PublicConfig, type TemplateRequestStatus } from "@/lib/api";
import { requestKindLabel, requestStatus } from "@/lib/template-requests";

type Filter = "all" | "submitted" | TemplateRequestStatus;
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "new", label: "New" },
  { id: "submitted", label: "Submitted templates" },
  { id: "pending_review", label: "Pending review" },
  { id: "in_progress", label: "In progress" },
  { id: "changes_requested", label: "Changes requested" },
  { id: "done", label: "Done" },
  { id: "declined", label: "Declined" },
];

export default function TemplateRequestInbox() {
  const [token, setToken] = useState("");
  const [needKey, setNeedKey] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [requests, setRequests] = useState<AdminTemplateRequest[] | null>(null);
  const [listState, setListState] = useState<"loading" | "ready" | "error">("loading");
  const [newCount, setNewCount] = useState(0);
  const [pendingCount, setPendingCount] = useState(0);
  const [addOpen, setAddOpen] = useState(false);
  const [add, setAdd] = useState({ templateId: "", title: "", kind: "custom", notes: "", sourceKey: "" });

  useEffect(() => { setToken(readStoredOwnerKey()); }, []);

  const load = useCallback(() => {
    const q = filter === "all" ? "" : filter === "submitted" ? "?kind=submission" : `?status=${filter}`;
    setListState("loading");
    api<{ requests: AdminTemplateRequest[]; newCount: number; pendingCount?: number }>(`/api/admin/template-requests${q}`, { admin: token || undefined })
      .then((r) => {
        setRequests(r.requests);
        setNewCount(r.newCount);
        setPendingCount(r.pendingCount ?? 0);
        setErr("");
        setNeedKey(false);
        setListState("ready");
      })
      .catch((e: { status?: number; message?: string }) => {
        setRequests([]);
        if (e.status === 401) {
          setNeedKey(true);
          setErr("Enter your organizer access key to view the request inbox.");
          setListState("ready");
          return;
        }
        setErr(e.message ?? "Couldn’t load requests.");
        setListState("error");
      });
  }, [filter, token]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { api<PublicConfig>("/api/config").then((c) => { if (c.ownerKeyRequired) setNeedKey(true); }).catch(() => {}); }, []);

  async function addTemplate() {
    setErr("");
    try {
      await api("/api/admin/templates", { method: "POST", admin: token || undefined, body: JSON.stringify(add) });
      setMsg("Template added. It will show up in the create form.");
      setAdd({ templateId: "", title: "", kind: "custom", notes: "", sourceKey: "" });
      setAddOpen(false);
      load();
    } catch (e: unknown) {
      const ex = e as { message?: string; body?: { message?: string } };
      setErr(ex.body?.message ?? ex.message ?? "Couldn’t add the template.");
    }
  }

  return (
    <div className="wide">
      <p className="kicker">Organizers</p>
      <h1>For <em>projects</em></h1>
      <p className="lead">Requests for new checks, and templates people submitted for review.</p>
      <ProjectsTabs newCount={newCount + pendingCount} />

      {needKey && (
        <OwnerKeyField
          value={token}
          onChange={setToken}
          
        />
      )}
      {err && <div className="callout bad"><p style={{ margin: 0 }}>{err}</p></div>}
      {msg && <div className="callout ok"><p style={{ margin: 0 }}>{msg}</p></div>}

      <div className="choice" role="tablist" aria-label="Filter requests">
        {FILTERS.map((f) => (
          <button key={f.id} type="button" className={`choice-btn${filter === f.id ? " on" : ""}`} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
            {f.label}{f.id === "new" && newCount > 0 ? ` (${newCount})` : ""}{f.id === "submitted" && pendingCount > 0 ? ` (${pendingCount})` : ""}
          </button>
        ))}
      </div>

      <p className="mute">
        <Link href="/request#request-form">Open the public request form</Link>
        {" · "}
        Anyone can upvote requests on the <Link href="/request#open-requests">public request board</Link>.
      </p>

      {listState === "loading" && <p className="mute">Loading…</p>}
      {listState === "error" && (
        <p style={{ marginTop: 0 }}><button type="button" className="secondary" onClick={load}>Retry</button></p>
      )}
      {listState === "ready" && needKey && !token && (
        <p className="mute">Enter your organizer access key to review requests here. To suggest a check or upvote one, use the <Link href="/request#open-requests">public request board</Link>.</p>
      )}
      {listState === "ready" && !needKey && requests?.length === 0 && <p className="mute">No requests in this view.</p>}
      {listState === "ready" && !needKey && requests?.map((r) => {
        const st = requestStatus(r.status);
        return (
          <div className="card" key={r.id}>
            <div className="row">
              <div className="grow">
                <div className="badge-row">
                  <h3 style={{ margin: 0 }}>{r.title}</h3>
                  <span className="pill">{requestKindLabel(r.kind)}</span>
                  <span className={`pill ${st.tone}`}>{st.label}</span>
                </div>
                <p className="mute" style={{ marginBottom: 0 }}>{r.upvotes} upvote{r.upvotes === 1 ? "" : "s"}{r.projectName ? ` · ${r.projectName}` : ""}</p>
              </div>
              <Link href={`/projects/requests/${r.id}`} className="btn">Open</Link>
            </div>
          </div>
        );
      })}

      <h2>Add a template</h2>
      <p className="mute">After you create a template in <a href="https://dev.primuslabs.xyz" target="_blank" rel="noreferrer">Primus DevHub</a>, paste its ID here so it appears when you create a campaign.</p>
      {!addOpen ? (
        <button type="button" className="secondary" onClick={() => setAddOpen(true)}>Add template</button>
      ) : (
        <div className="card">
          <label htmlFor="add-tid">Primus template ID</label>
          <input id="add-tid" value={add.templateId} onChange={(e) => setAdd({ ...add, templateId: e.target.value })} placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" />
          <label htmlFor="add-title">Title shown to organizers</label>
          <input id="add-title" value={add.title} onChange={(e) => setAdd({ ...add, title: e.target.value })} placeholder="Has a GitHub account" />
          <label htmlFor="add-notes">Short note (optional)</label>
          <textarea id="add-notes" rows={2} value={add.notes} onChange={(e) => setAdd({ ...add, notes: e.target.value })} placeholder="What this check proves, in one or two sentences." />
          <label htmlFor="add-key">Account identifier (optional)</label>
          <input id="add-key" value={add.sourceKey} onChange={(e) => setAdd({ ...add, sourceKey: e.target.value })} placeholder="userId" />
          <div className="row">
            <button disabled={!add.templateId.trim() || add.title.trim().length < 3} onClick={addTemplate}>Save template</button>
            <button type="button" className="secondary" onClick={() => setAddOpen(false)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
