/** Most "follow an X account" requirements one campaign may include. Mirrors the API limit. */
export const MAX_X_FOLLOW_RULES = 5;

export const FOLLOW_LIMIT_HINT = `Up to ${MAX_X_FOLLOW_RULES} accounts`;

export function cleanFollowHandle(raw: string): string {
  let s = raw.trim().replace(/^@+/, "");
  s = s.replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//i, "");
  s = s.split(/[/?#]/)[0] ?? s;
  return s.trim();
}

export function isValidFollowHandle(raw: string): boolean {
  return /^[A-Za-z0-9_]{1,15}$/.test(cleanFollowHandle(raw));
}

/** Handles (lowercase, no @) that appear more than once in the list. Blank entries are ignored. */
export function duplicateFollowHandles(handles: string[]): Set<string> {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const h of handles) {
    const key = cleanFollowHandle(h).toLowerCase();
    if (!key) continue;
    if (seen.has(key)) dup.add(key);
    seen.add(key);
  }
  return dup;
}
