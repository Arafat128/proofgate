"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

export function ProjectsTabs({ newCount = 0, showInbox = false }: { newCount?: number; showInbox?: boolean }) {
  const path = usePathname() ?? "/projects";
  const onCampaigns = path === "/projects";
  const onRequests = path.startsWith("/projects/requests");
  return (
    <div className="choice" role="tablist" aria-label="For projects">
      <Link href="/projects" className={`choice-btn${onCampaigns ? " on" : ""}`} aria-current={onCampaigns ? "page" : undefined}>Campaigns</Link>
      {showInbox && (
        <Link href="/projects/requests" className={`choice-btn${onRequests ? " on" : ""}`} aria-current={onRequests ? "page" : undefined}>
          Template requests{newCount > 0 ? <span className="count-badge">{newCount}</span> : null}
        </Link>
      )}
    </div>
  );
}
