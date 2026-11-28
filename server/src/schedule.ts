export type CampaignPhase = "scheduled" | "live" | "ended";

export function campaignPhase(
  c: { startTime: number; endTime: number },
  nowMs: number,
): CampaignPhase {
  const s = Math.floor(nowMs / 1000);
  if (c.endTime !== 0 && s >= c.endTime) return "ended";
  if (s < c.startTime) return "scheduled";
  return "live";
}

export function isActiveWindow(c: { startTime: number; endTime: number }, nowMs: number): boolean {
  return campaignPhase(c, nowMs) === "live";
}

export function windowError(c: { startTime: number; endTime: number }, nowMs: number) {
  const phase = campaignPhase(c, nowMs);
  const message =
    phase === "scheduled"
      ? "This campaign is scheduled and has not opened yet."
      : phase === "ended"
        ? "This campaign has closed."
        : "This campaign is not open.";
  return { error: "campaign not active", phase, startTime: c.startTime, endTime: c.endTime, message };
}
