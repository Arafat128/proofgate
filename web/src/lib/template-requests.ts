import type { TemplateRequestKind, TemplateRequestStatus } from "./api";

export const REQUEST_STATUS: Record<TemplateRequestStatus, { label: string; tone: string }> = {
  new: { label: "New", tone: "scheduled" },
  in_progress: { label: "In progress", tone: "scheduled" },
  pending_review: { label: "Pending review", tone: "scheduled" },
  changes_requested: { label: "Changes requested", tone: "ended" },
  done: { label: "Done · template ready", tone: "live" },
  declined: { label: "Declined", tone: "ended" },
};

export function requestStatus(status: string) {
  return REQUEST_STATUS[(status as TemplateRequestStatus)] ?? { label: status, tone: "ended" };
}

export function requestKindLabel(kind?: TemplateRequestKind) {
  return kind === "submission" ? "Submitted template" : "Request";
}
