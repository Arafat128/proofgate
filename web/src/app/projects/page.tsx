"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { decodeEventLog } from "viem";
import { useAccount, useConnect, useDisconnect, useSwitchChain, useWaitForTransactionReceipt, useWriteContract } from "wagmi";
import { bscTestnet } from "wagmi/chains";
import proofGateAbi from "@/abi/ProofGate.json";
import { API, api, type Campaign, type Participant, type PublicConfig, type TemplateInfo } from "@/lib/api";
import { explainRule, explainTemplate, explainWalletError, RULE_PRESETS, shortenAddress, TBNB_FAUCET, type RulePreset } from "@/lib/copy";
import { OrganizerSignIn, type OrganizerSession } from "@/components/OrganizerSignIn";
import { readSessionToken } from "@/lib/session";
import { ProjectsTabs } from "@/components/ProjectsTabs";
import { cleanFollowHandle, duplicateFollowHandles, FOLLOW_LIMIT_HINT, isValidFollowHandle, MAX_X_FOLLOW_RULES } from "@/lib/follow";
import { campaignPhase, formatWhen, fromDatetimeLocal, startsIn, toDatetimeLocal, useNow } from "@/lib/schedule";

interface DraftRule {
  uid: string;
  presetId: string;
  label: string;
  threshold: string;
  handle: string;
  templateId: string;
  conditions: string;
  sourceKey: string;
  passKey: string;
  passValue: string;
}

interface XProfileCard { handle: string; name: string | null; avatarUrl: string | null }

function isTemplateUuid(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id.trim());
}

function isValidHandle(raw: string): boolean {
  return isValidFollowHandle(raw);
}

let draftSeq = 0;
const lookupTimers: Record<string, number> = {};


function draftFromPreset(p: RulePreset): DraftRule {
  return {
    uid: `${p.id}#${++draftSeq}`,
    presetId: p.id,
    label: p.title,
    threshold: p.threshold?.defaultValue ?? "",
    handle: "",
    templateId: "",
    conditions: "",
    sourceKey: "",
    passKey: "",
    passValue: "",
  };
}

function friendlyLabel(d: DraftRule, preset?: RulePreset): string {
  if (preset?.threshold?.kind === "usd" && d.threshold) return `Traded over $${d.threshold} on Binance this month`;
  if (preset?.threshold?.kind === "percent" && d.threshold) return `Made at least ${d.threshold}% profit on Binance this month`;
  if (preset?.kind === "x_follow" && isValidHandle(d.handle)) {
    return `Follow @${cleanFollowHandle(d.handle)} on X`;
  }
  return d.label || preset?.title || "Requirement";
}

export default function Dashboard() {
  const [session, setSession] = useState<OrganizerSession | null>(null);
  const [err, setErr] = useState("");
  const [cfg, setCfg] = useState<PublicConfig | null>(null);
  const [templates, setTemplates] = useState<TemplateInfo[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [msg, setMsg] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [logoUrl, setLogoUrl] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [maxAge, setMaxAge] = useState(7 * 24 * 3600);
  const [draft, setDraft] = useState<DraftRule[]>([]);
  const [timing, setTiming] = useState<"now" | "schedule">("now");
  const [startLocal, setStartLocal] = useState("");
  const [endLocal, setEndLocal] = useState("");
  const [newRequests, setNewRequests] = useState(0);
  const [profiles, setProfiles] = useState<Record<string, XProfileCard | "loading" | "missing">>({});

  useEffect(() => {
    api<PublicConfig>("/api/config").then(setCfg).catch(() => {});
    api<TemplateInfo[]>("/api/templates").then(setTemplates).catch(() => {});
  }, []);
  const signedIn = !!session?.wallet || session?.via === "admin-token";
  const refresh = () => {
    if (!readSessionToken()) { setCampaigns([]); return; }
    api<Campaign[]>("/api/projects/campaigns").then(setCampaigns).catch((e) => setMsg(e.message));
  };
  useEffect(() => { refresh(); }, [session]);
  useEffect(() => {
    if (session?.role !== "superadmin") { setNewRequests(0); return; }
    api<{ newCount: number; pendingCount?: number }>("/api/admin/template-requests")
      .then((r) => setNewRequests(r.newCount + (r.pendingCount ?? 0)))
      .catch(() => {});
  }, [session]);

  const followTemplateId =
    templates.find((t) => t.kind === "x_follow" && isTemplateUuid(t.templateId ?? ""))?.templateId
    || (cfg?.xFollowTemplateId && isTemplateUuid(cfg.xFollowTemplateId) ? cfg.xFollowTemplateId : "")
    || "";
  const knownIds = new Set(RULE_PRESETS.map((p) => p.templateId));
  const extraPresets: RulePreset[] = templates
    .filter((t) => t.templateId && !knownIds.has(t.templateId) && t.status !== "needed" && t.kind !== "x_follow")
    .map((t) => ({
      id: `custom:${t.templateId}`,
      kind: t.kind || "custom",
      templateId: t.templateId!,
      title: t.title,
      blurb: [t.source, t.notes || "A check added from a requested template."].filter(Boolean).join(" — "),
    }));
  const pickerPresets = [
    ...RULE_PRESETS.map((p) => (p.id === "x_follow" && followTemplateId ? { ...p, templateId: followTemplateId } : p)),
    ...extraPresets,
  ];

  const followCount = draft.filter((r) => pickerPresets.find((p) => p.id === r.presetId)?.kind === "x_follow").length;
  const followAtLimit = followCount >= MAX_X_FOLLOW_RULES;
  const dupHandles = duplicateFollowHandles(
    draft.filter((r) => pickerPresets.find((p) => p.id === r.presetId)?.kind === "x_follow").map((r) => r.handle),
  );
  const togglePreset = (p: RulePreset) => {
    setDraft((d) => {
      if (p.kind === "x_follow") {
        if (d.filter((r) => r.presetId === p.id).length >= MAX_X_FOLLOW_RULES) return d;
        return [...d, draftFromPreset(p)];
      }
      const i = d.findIndex((r) => r.presetId === p.id);
      if (i >= 0) return d.filter((_, j) => j !== i);
      return [...d, draftFromPreset(p)];
    });
  };
  const upd = (i: number, p: Partial<DraftRule>) => setDraft((d) => d.map((r, j) => (j === i ? { ...r, ...p } : r)));

  function lookupHandle(uid: string, raw: string) {
    const handle = cleanFollowHandle(raw);
    if (!isValidHandle(handle)) {
      setProfiles((p) => {
        const next = { ...p };
        delete next[uid];
        return next;
      });
      return;
    }
    setProfiles((p) => ({ ...p, [uid]: "loading" }));
    const t0 = window.setTimeout(async () => {
      try {
        const card = await api<XProfileCard>(`/api/x/lookup?handle=${encodeURIComponent(handle)}`);
        setProfiles((p) => ({ ...p, [uid]: card.name || card.avatarUrl ? card : "missing" }));
      } catch {
        setProfiles((p) => ({ ...p, [uid]: "missing" }));
      }
    }, 400);
    // One timer per field so rapid typing cancels only that field's previous lookup.
    const prev = lookupTimers[uid];
    if (prev) window.clearTimeout(prev);
    lookupTimers[uid] = t0;
  }

  const creating = useRef(false);
  async function create() {
    if (creating.current) return;
    creating.current = true;
    try {
      for (const r of draft) {
        const preset = pickerPresets.find((p) => p.id === r.presetId);
        if (preset?.kind === "x_follow" && !isValidHandle(r.handle)) {
          setErr("Enter a valid X handle (1–15 letters, numbers, or underscores) for each Follow rule.");
          return;
        }
      }
      if (dupHandles.size > 0) {
        setErr("Each Follow rule needs a different X account. Remove the repeated one.");
        return;
      }
      const rules = draft.map((r) => {
        const preset = pickerPresets.find((p) => p.id === r.presetId);
        const attConditions = r.conditions.trim()
          ? JSON.parse(r.conditions)
          : preset?.id === "binance_pnl" && r.threshold
            ? [[{ field: "spotPnlRate", op: ">", value: String(Number(r.threshold) / 100) }]]
            : null;
        return {
          kind: preset?.kind ?? "custom",
          label: friendlyLabel(r, preset),
          templateId: r.templateId || preset?.templateId || "",
          attConditions,
          sourceKey: r.sourceKey || null,
          passKey: r.passKey || null,
          passValue: r.passValue || null,
          ...(preset?.kind === "x_follow" ? { targetHandle: cleanFollowHandle(r.handle) } : {}),
        };
      });
      const startTime = timing === "schedule" ? fromDatetimeLocal(startLocal) : 0;
      const endTime = timing === "schedule" ? fromDatetimeLocal(endLocal) : 0;
      if (timing === "schedule" && !startTime) {
        setErr("Pick a start date and time, or choose Start now.");
        return;
      }
      if (endTime && startTime && endTime <= startTime) {
        setErr("The end time must be after the start time.");
        return;
      }
      await api("/api/campaigns", { method: "POST", body: JSON.stringify({ name, description, logoUrl, websiteUrl, maxAgeSeconds: maxAge, startTime, endTime, rules }) });
      setErr(""); setMsg("Campaign created. Share the join page so people can verify. Publishing on BNB testnet is a separate step — use the Publish button on the campaign card below, with your own wallet and a little tBNB. If a requirement still needs a first confirmation, complete it on the join page first.");
      setName(""); setDescription(""); setLogoUrl(""); setWebsiteUrl(""); setDraft([]);
      setTiming("now"); setStartLocal(""); setEndLocal("");
      refresh();
    } catch (e: unknown) {
      const ex = e as { message?: string; status?: number; body?: { message?: string } };
      if (ex.status === 401) {
        setErr("Sign in with your wallet to create a campaign.");
        return;
      }
      setErr(ex.body?.message ?? ex.message ?? "Couldn’t create the campaign");
    } finally {
      creating.current = false;
    }
  }

  return (
    <div className="wide">
      <p className="kicker">Organizers</p>
      <h1>For <em>projects</em></h1>
      <p className="lead">Create a campaign for your community. People join from their own wallet and confirm each requirement themselves.</p>
      <ProjectsTabs newCount={newRequests} showInbox={session?.role === "superadmin"} />
      <p className="mute">Need a check we don’t have yet? <Link href="/request#request-form">Request a template</Link> or <Link href="/request#open-requests">upvote an existing request</Link>.</p>
      <h2>Create a campaign</h2>

      <OrganizerSignIn onChange={setSession} />
      {err && <div className="callout bad"><p style={{ margin: 0 }}>{err}</p></div>}
      {msg && <div className="callout ok"><p style={{ margin: 0 }}>{msg}</p></div>}

      <h2>New campaign</h2>
      <div className="card">
        <label htmlFor="campaign-name">Campaign name</label>
        <input id="campaign-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="For example, Acme early supporters" />
        <label htmlFor="campaign-desc">Short description (optional)</label>
        <textarea id="campaign-desc" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Who this campaign is for, in one or two sentences." />
        <label htmlFor="campaign-logo">Logo URL (optional)</label>
        <input id="campaign-logo" value={logoUrl} onChange={(e) => setLogoUrl(e.target.value)} placeholder="https://…" inputMode="url" />
        <label htmlFor="campaign-web">Website or X link (optional)</label>
        <input id="campaign-web" value={websiteUrl} onChange={(e) => setWebsiteUrl(e.target.value)} placeholder="https://x.com/yourproject" inputMode="url" />

        <label>What should people prove?</label>
        <p className="mute">Tap a card to add or remove it. You can pick more than one.</p>
        <div className="picker">
          {pickerPresets.map((p) => {
            const isFollow = p.kind === "x_follow";
            const count = draft.filter((d) => d.presetId === p.id).length;
            const on = count > 0;
            const full = isFollow && followAtLimit;
            return (
              <button
                type="button"
                key={p.id}
                className={`picker-card${on ? " on" : ""}`}
                onClick={() => togglePreset(p)}
                aria-pressed={on}
                disabled={full}
              >
                <span className="title">{p.title}</span>
                <span className="blurb">{p.blurb}</span>
                <span className="pill">{full ? FOLLOW_LIMIT_HINT : isFollow ? (on ? `Added ${count} · add another` : "Add") : on ? "Added" : "Add"}</span>
              </button>
            );
          })}
        </div>
        {followCount > 0 && (
          <p className="mute">
            {followCount} of {MAX_X_FOLLOW_RULES} accounts added{followAtLimit ? ` — ${FOLLOW_LIMIT_HINT}.` : ". Tap the follow card again to add another account."}
          </p>
        )}
        <p className="mute">Can’t find the check you need? <Link href="/request#request-form">Request a template</Link> or <Link href="/request#open-requests">upvote an existing request</Link>.</p>

        {draft.map((r, i) => {
          const preset = pickerPresets.find((p) => p.id === r.presetId);
          return (
            <div className="card" key={r.uid} style={{ boxShadow: "none" }}>
              <div className="row">
                <strong className="grow">{friendlyLabel(r, preset)}</strong>
                <button type="button" className="secondary" onClick={() => setDraft((d) => d.filter((_, j) => j !== i))}>Remove</button>
              </div>
              {preset?.threshold && (
                <>
                  <label>{preset.threshold.hint}</label>
                  <input
                    inputMode="numeric"
                    value={r.threshold}
                    onChange={(e) => upd(i, { threshold: e.target.value, label: friendlyLabel({ ...r, threshold: e.target.value }, preset) })}
                    placeholder={preset.threshold.defaultValue}
                  />
                </>
              )}
              {preset?.handle && (
                <FollowHandleField
                  id={`follow-handle-${r.uid}`}
                  duplicate={dupHandles.has(cleanFollowHandle(r.handle).toLowerCase())}
                  value={r.handle}
                  hint={preset.handle.hint}
                  profile={profiles[r.uid]}
                  templateReady={isTemplateUuid(preset.templateId)}
                  onChange={(handle) => {
                    upd(i, { handle, label: friendlyLabel({ ...r, handle }, preset) });
                    lookupHandle(r.uid, handle);
                  }}
                />
              )}
            </div>
          );
        })}

        <label>When should this campaign open?</label>
        <div className="choice" role="group" aria-label="When this campaign opens">
          <button type="button" className={`choice-btn${timing === "now" ? " on" : ""}`} aria-pressed={timing === "now"} onClick={() => setTiming("now")}>Start now</button>
          <button type="button" className={`choice-btn${timing === "schedule" ? " on" : ""}`} aria-pressed={timing === "schedule"} onClick={() => setTiming("schedule")}>Schedule</button>
        </div>
        {timing === "schedule" && (
          <div className="schedule-fields">
            <div>
              <label htmlFor="campaign-start">Start date and time</label>
              <input id="campaign-start" type="datetime-local" value={startLocal} onChange={(e) => setStartLocal(e.target.value)} />
            </div>
            <div>
              <label htmlFor="campaign-end">End date and time (optional)</label>
              <input id="campaign-end" type="datetime-local" value={endLocal} onChange={(e) => setEndLocal(e.target.value)} />
            </div>
            <p className="mute">Times are in your local timezone.</p>
          </div>
        )}

        <div className="row" style={{ marginTop: 16 }}>
          <button disabled={!name || draft.length === 0 || !signedIn || dupHandles.size > 0 || (timing === "schedule" && !startLocal)} onClick={create}>Create campaign</button>
        </div>
      </div>

      <h2>Your campaigns</h2>
      {campaigns.length === 0 && <p className="mute">None yet. Create a campaign above.</p>}
      {campaigns.map((c) => (
        <CampaignCard key={c.id} c={c} sessionWallet={session?.wallet ?? null} cfg={cfg} onChange={refresh} setMsg={setMsg} />
      ))}

      <details className="advanced">
        <summary>Advanced</summary>
        <p className="mute">Technical settings, publishing, and exports. Most organizers can ignore this until they’re ready to go further.</p>
        {cfg && (
          <p className="mute">
            {cfg.proofGateAddress ? <>Network contract: {cfg.proofGateAddress}</> : <>Network contract is not set up yet.</>}
          </p>
        )}
        <label>How long a check stays valid (seconds)</label>
        <input type="number" value={maxAge} onChange={(e) => setMaxAge(Number(e.target.value))} />
        <p className="mute">Used the next time you create a campaign. The default (one week) is fine.</p>

        {draft.map((r, i) => (
          <div key={r.uid} className="card" style={{ boxShadow: "none" }}>
            <strong>{r.label || r.presetId}</strong>
            <label>Custom check ID</label>
            <input value={r.templateId} onChange={(e) => upd(i, { templateId: e.target.value })} placeholder="Leave blank to use the standard one" />
            <label>Conditions JSON</label>
            <textarea rows={2} value={r.conditions} onChange={(e) => upd(i, { conditions: e.target.value })} placeholder='[[{"field":"spotPnlRate","op":">","value":"0.1"}]]' />
            <div className="row">
              <div className="grow"><label>Source key</label><input value={r.sourceKey} onChange={(e) => upd(i, { sourceKey: e.target.value })} /></div>
              <div className="grow"><label>Pass key</label><input value={r.passKey} onChange={(e) => upd(i, { passKey: e.target.value })} /></div>
              <div className="grow"><label>Expected value</label><input value={r.passValue} onChange={(e) => upd(i, { passValue: e.target.value })} /></div>
            </div>
          </div>
        ))}

        <h3>Available checks</h3>
        {templates.map((t, i) => {
          const copy = explainTemplate(t);
          return (
            <div className="card" key={i} style={{ boxShadow: "none" }}>
              <div className="row">
                <strong className="grow">{copy.title}</strong>
                <span className={`pill ${t.status === "needed" ? "bad" : "ok"}`}>{t.status === "needed" ? "Not available yet" : "Ready"}</span>
              </div>
              {t.templateId && <code>{t.templateId}</code>}
              {t.source?.startsWith("Community template") && <p><span className="pill">Community template</span></p>}
              <p className="mute">{t.source && !copy.blurb.includes(t.source) ? `${t.source}. ` : ""}{copy.blurb}</p>
            </div>
          );
        })}
      </details>
    </div>
  );
}

function CampaignCard({ c, sessionWallet, cfg, onChange, setMsg }: { c: Campaign; sessionWallet: string | null; cfg: PublicConfig | null; onChange: () => void; setMsg: (s: string) => void }) {
  const { isConnected, chainId: walletChainId, address: connectedWallet } = useAccount();
  const { connectors, connect } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain, error: switchError, isPending: switching } = useSwitchChain();
  const { writeContract, data: txHash, isPending, error, reset: resetTx } = useWriteContract();
  const wrongChain = isConnected && walletChainId != null && walletChainId !== bscTestnet.id;
  const walletMismatch = !!(sessionWallet && connectedWallet && sessionWallet.toLowerCase() !== connectedWallet.toLowerCase());
  const publishIssue = error ? explainWalletError(error) : switchError ? explainWalletError(switchError) : null;
  const receipt = useWaitForTransactionReceipt({ hash: txHash });
  const [linked, setLinked] = useState(false);
  const allReady = c.rules.every((r) => r.fingerprint);
  const claimUrl = typeof window !== "undefined" ? `${window.location.origin}/c/${c.id}` : `/c/${c.id}`;
  const [people, setPeople] = useState<Participant[] | null>(null);
  const now = useNow(1000);
  const phase = campaignPhase(c, now);
  const [editing, setEditing] = useState(false);
  const [editStart, setEditStart] = useState(toDatetimeLocal(c.startTime));
  const [editEnd, setEditEnd] = useState(toDatetimeLocal(c.endTime));
  const [delOpen, setDelOpen] = useState(false);
  const [delName, setDelName] = useState("");
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setEditStart(toDatetimeLocal(c.startTime));
    setEditEnd(toDatetimeLocal(c.endTime));
  }, [c.startTime, c.endTime]);

  async function act(body: { action?: "start-now" | "end-now"; startTime?: number; endTime?: number }) {
    try {
      const r = await api<Campaign & { onChainError?: string }>(`/api/campaigns/${c.id}/settings`, { method: "POST", body: JSON.stringify(body) });
      setEditing(false);
      setMsg(r.onChainError ?? (body.action === "start-now" ? "This campaign is open now." : body.action === "end-now" ? "This campaign is closed." : "Schedule updated."));
      onChange();
    } catch (e: unknown) {
      setMsg((e as { message?: string }).message ?? "Couldn’t update the schedule.");
    }
  }

  async function remove() {
    setDeleting(true);
    try {
      const r = await api<{ ok: boolean; closeError?: string }>(`/api/campaigns/${c.id}`, { method: "DELETE" });
      setMsg(r.closeError ?? "Campaign deleted.");
      onChange();
    } catch (e: unknown) {
      setMsg((e as { message?: string }).message ?? "Couldn’t delete this campaign.");
      setDeleting(false);
    }
  }

  useEffect(() => {
    api<{ participants: Participant[] }>(`/api/campaigns/${c.id}/participants`)
      .then((r) => setPeople(r.participants))
      .catch(() => setPeople([]));
  }, [c.id, c.chainCampaignId]);

  function downloadPeople() {
    const rows = people ?? [];
    const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const label = (st: Participant["status"]) => (st === "qualified" ? "qualified" : st === "not_eligible" ? "not eligible" : "in progress");
    const csv = [
      "wallet,date,status,requirements_met",
      ...rows.map((r) => [esc(r.wallet), esc(new Date(r.date).toISOString()), esc(label(r.status)), `${r.rulesProven}/${r.totalRules}`].join(",")),
    ].join("\n") + "\n";
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `proofgate-${c.id}-people.csv`;
    a.click();
  }


  useEffect(() => {
    if (!receipt.isSuccess || !receipt.data || linked) return;
    for (const log of receipt.data.logs) {
      try {
        const ev = decodeEventLog({ abi: proofGateAbi as never, data: log.data, topics: log.topics });
        if (ev.eventName === "CampaignCreated") {
          const chainCampaignId = Number((ev.args as unknown as { campaignId: bigint }).campaignId);
          api(`/api/campaigns/${c.id}/link`, { method: "POST", body: JSON.stringify({ chainCampaignId }) }).then(() => { setLinked(true); onChange(); });
        }
      } catch { /* other contract logs */ }
    }
  }, [receipt.isSuccess, receipt.data, linked, c.id, onChange]);

  async function publish() {
    if (wrongChain || walletMismatch) return;
    resetTx();
    try {
      const r = await api<{ args: { metadataURI: string; startTime: number; endTime: number; maxAge: number; rules: unknown[] } }>(`/api/campaigns/${c.id}/onchain-args`);
      const a = r.args;
      writeContract({
        abi: proofGateAbi as never, address: cfg!.proofGateAddress as `0x${string}`, functionName: "createCampaign", chainId: bscTestnet.id,
        args: [a.metadataURI, BigInt(a.startTime), BigInt(a.endTime), a.maxAge, a.rules],
      });
    } catch (e: unknown) {
      const err = e as { message?: string; body?: { uncalibrated?: number[] } };
      setMsg(err.message ?? "Couldn’t publish");
    }
  }

  async function download(kind: "csv" | "json") {
    const token = readSessionToken();
    const res = await fetch(`${API}/api/campaigns/${c.id}/export.${kind}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
    if (!res.ok) return setMsg(`Couldn’t download the ${kind.toUpperCase()} file.`);
    const blob = await res.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `proofgate-${c.id}.${kind}`;
    a.click();
  }

  async function copyLink() {
    await navigator.clipboard.writeText(claimUrl);
    setMsg("Link copied. Share it with the people who should join.");
  }

  return (
    <div className="card">
      <div className="row">
        <div className="grow">
          <h3>{c.name}</h3>
          <p className="mute">{c.description || " "}</p>
        </div>
        <div className="badge-row">
          <PhaseBadge c={c} now={now} />
          <span className={`pill ${c.chainCampaignId ? "ok" : ""}`}>{c.chainCampaignId ? "Published" : `${c.rules.length} requirement${c.rules.length === 1 ? "" : "s"}`}</span>
        </div>
      </div>
      <ul>
        {c.rules.map((r) => (
          <li key={r.idx}>{explainRule(r).title}</li>
        ))}
      </ul>
      <div className="row">
        <Link href={`/c/${c.id}`} className="btn">Open join page</Link>
        <Link href={`/projects/c/${c.id}/results`} className="btn secondary">Results</Link>
        <button className="secondary" onClick={copyLink}>Copy link</button>
        {phase === "scheduled" && <button className="secondary" onClick={() => act({ action: "start-now" })}>Start now</button>}
        {phase === "live" && <button className="secondary" onClick={() => act({ action: "end-now" })}>End now</button>}
        <button className="secondary" onClick={() => setEditing((v) => !v)}>{editing ? "Cancel schedule" : "Edit schedule"}</button>
        {delOpen ? null : <button className="danger" onClick={() => setDelOpen(true)}>Delete</button>}
      </div>
      {editing && (
        <div className="schedule-fields" style={{ marginTop: 12 }}>
          <div>
            <label htmlFor={`edit-start-${c.id}`}>Start date and time (leave blank to start immediately)</label>
            <input id={`edit-start-${c.id}`} type="datetime-local" value={editStart} onChange={(e) => setEditStart(e.target.value)} />
          </div>
          <div>
            <label htmlFor={`edit-end-${c.id}`}>End date and time (optional)</label>
            <input id={`edit-end-${c.id}`} type="datetime-local" value={editEnd} onChange={(e) => setEditEnd(e.target.value)} />
          </div>
          <div className="row">
            <button onClick={() => act({ startTime: fromDatetimeLocal(editStart), endTime: fromDatetimeLocal(editEnd) })}>Save schedule</button>
          </div>
        </div>
      )}
      {delOpen && (
        <div className="callout bad">
          <h3>Delete this campaign?</h3>
          <p>This cannot be undone. Anyone with the join link will see “This campaign was removed.” Type the campaign name to confirm, or click Delete again.</p>
          <label htmlFor={`del-name-${c.id}`}>Campaign name</label>
          <input id={`del-name-${c.id}`} value={delName} onChange={(e) => setDelName(e.target.value)} placeholder={c.name} autoComplete="off" />
          <div className="row">
            <button className="danger" disabled={deleting} onClick={remove}>Delete</button>
            <button className="secondary" disabled={deleting} onClick={() => { setDelOpen(false); setDelName(""); }}>Cancel</button>
          </div>
        </div>
      )}

      <h3 style={{ margin: "20px 0 8px" }}>Who’s in the campaign</h3>
      <p className="mute"><Link href={`/projects/c/${c.id}/results`}>Open the full results page</Link> for checks, the Sybil log, and tools to verify on-chain yourself.</p>
      {people === null ? (
        <p className="mute">Loading…</p>
      ) : people.length === 0 ? (
        <p className="mute">No one has joined yet. Share the join link to get started.</p>
      ) : (
        <div className="table-wrap">
          <table className="plain-table">
            <thead>
              <tr>
                <th>Wallet</th>
                <th>Date</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {people.map((r) => (
                <tr key={r.wallet}>
                  <td><code>{shortenAddress(r.wallet)}</code></td>
                  <td>{new Date(r.date).toLocaleString()}</td>
                  <td>{r.status === "qualified" ? "Qualified" : r.status === "not_eligible" ? "Not eligible" : "In progress"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="row">
        <button className="secondary" onClick={downloadPeople} disabled={!people?.length}>Download spreadsheet</button>
      </div>

      {!c.chainCampaignId && (
        <div className="callout" style={{ marginTop: 16 }} data-testid="publish-prompt">
          <h3>Publish on BNB testnet</h3>
          <p>People can already verify here. Publishing records the campaign on the network so they can save their spot on-chain. This uses your wallet and a little tBNB (test funds, not real money). We don’t publish this for you.</p>
          {!cfg?.proofGateAddress ? (
            <p className="mute">Publishing needs a contract address in your setup file. You can still share the join link.</p>
          ) : !allReady ? (
            <>
              <p>A first confirmation is still needed for: {c.rules.filter((r) => !r.fingerprint).map((r) => explainRule(r).title).join(", ")}. Open the join page, complete {c.rules.filter((r) => !r.fingerprint).length === 1 ? "it" : "them"} with your wallet (or wait until someone has verified), then come back to publish.</p>
              <p><Link href={`/c/${c.id}`} className="btn">Open join page to confirm</Link></p>
            </>
          ) : (
            <>
              {walletMismatch && (
                <div className="callout warn">
                  <h3>This isn’t the signed-in wallet</h3>
                  <p>You’re signed in as <code>{sessionWallet}</code>, but the connected wallet is <code>{connectedWallet}</code>. Switch to the signed-in wallet to publish — the on-chain record must come from the same account.</p>
                </div>
              )}
              {wrongChain && (
                <div className="callout warn">
                  <h3>Your wallet is on the wrong network</h3>
                  <p>Publishing uses BNB Smart Chain Testnet.</p>
                  <p><button onClick={() => switchChain({ chainId: bscTestnet.id })} disabled={switching}>{switching ? "Waiting for your wallet…" : "Switch to BSC testnet"}</button></p>
                </div>
              )}
              <div className="row">
                {!isConnected
                  ? connectors.map((k) => <button key={k.uid} onClick={() => connect({ connector: k })}>Connect {k.name === "Injected" ? "wallet" : k.name} to publish</button>)
                  : (
                    <>
                      <button disabled={wrongChain || walletMismatch || isPending} onClick={publish}>{isPending ? "Waiting for your wallet…" : "Publish on the network"}</button>
                      <button className="secondary" onClick={() => disconnect()}>Disconnect wallet</button>
                    </>
                  )}
              </div>
            </>
          )}
          {txHash && <p className="mute">Network request sent{receipt.isSuccess ? " and confirmed." : "…"}</p>}
          {publishIssue && !wrongChain && (
            <div className="callout bad" style={{ marginTop: 12 }}>
              <h3>{publishIssue.title}</h3>
              <p>{publishIssue.detail}{publishIssue.kind === "revert" && publishIssue.revertName ? ` (${publishIssue.revertName})` : ""}</p>
              {publishIssue.kind === "wrong_network" && (
                <p><button onClick={() => switchChain({ chainId: bscTestnet.id })} disabled={switching}>{switching ? "Waiting for your wallet…" : "Switch to BSC testnet"}</button></p>
              )}
              {publishIssue.kind === "insufficient_funds" && (
                <p><a href={TBNB_FAUCET} target="_blank" rel="noreferrer">Get tBNB from the official faucet</a></p>
              )}
            </div>
          )}
        </div>
      )}
      {!!c.chainCampaignId && (
        <p className="mute" style={{ marginTop: 16 }}>Published on BNB testnet (on-chain id {c.chainCampaignId}).</p>
      )}

      <details className="advanced">
        <summary>Advanced for this campaign</summary>
        {c.rules.map((r) => (
          <p key={r.idx} className="mute">
            {explainRule(r).title} — {r.fingerprint ? "ready to publish" : "needs a first confirmation"}
            {r.sourceKey ? ` · id field: ${r.sourceKey}` : ""}
          </p>
        ))}
        <div className="row">
          <button className="secondary" onClick={() => download("csv")}>Download addresses</button>
          <button className="secondary" onClick={() => download("json")}>Download Merkle file</button>
        </div>
      </details>
    </div>
  );
}

function PhaseBadge({ c, now }: { c: Campaign; now: number }) {
  const phase = campaignPhase(c, now);
  if (phase === "scheduled") {
    return <span className="pill scheduled">Scheduled · starts in {startsIn(c.startTime, now)}</span>;
  }
  if (phase === "ended") {
    return <span className="pill ended">Ended{c.endTime ? ` · ${formatWhen(c.endTime)}` : ""}</span>;
  }
  return <span className="pill live">Live</span>;
}


function FollowHandleField({
  id, duplicate, value, hint, profile, templateReady, onChange,
}: {
  id: string;
  duplicate: boolean;
  value: string;
  hint: string;
  profile?: XProfileCard | "loading" | "missing";
  templateReady: boolean;
  onChange: (v: string) => void;
}) {
  return (
    <>
      <label htmlFor={id}>{hint}</label>
      <input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="@yourproject"
        autoComplete="off"
        spellCheck={false}
      />
      {duplicate && <p className="mute" role="alert" style={{ color: "var(--bad, #c0392b)" }}>This account is already in the list. Use a different one.</p>}
      {typeof profile === "object" && (
        <div className="x-preview">
          {profile.avatarUrl && <img src={profile.avatarUrl} alt="" width={36} height={36} />}
          <div>
            <strong>{profile.name || `@${profile.handle}`}</strong>
            {profile.name && <div className="mute">@{profile.handle}</div>}
          </div>
        </div>
      )}
      {profile === "loading" && <p className="mute">Looking up this account…</p>}
      <p className="mute">Participants also prove which X account is theirs, so one X account = one wallet. People will open this profile while logged into X and prove they follow it. The proof is a snapshot — someone can unfollow later. You can ask them to prove again before you issue rewards if you need a later check.</p>
      {!templateReady && (
        <div className="callout warn">
          <p style={{ margin: 0 }}>The follow check isn’t set up yet, so people won’t be able to complete it until the follow template is added. You can still create the campaign.</p>
        </div>
      )}
    </>
  );
}
