/** Public, unauthenticated profile card for the create form. Never used as proof. */

export interface XProfileCard {
  handle: string;
  name: string | null;
  avatarUrl: string | null;
  restId: string | null;
}

const TIMEOUT_MS = 4000;

export async function lookupXProfile(handle: string, fetchImpl: typeof fetch = fetch): Promise<XProfileCard> {
  const card: XProfileCard = { handle, name: null, avatarUrl: null, restId: null };
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(`https://api.fxtwitter.com/${encodeURIComponent(handle)}`, {
      signal: ac.signal,
      headers: { accept: "application/json", "user-agent": "ProofGate/1.0 (profile lookup)" },
    });
    if (!res.ok) return card;
    const body = (await res.json()) as {
      user?: { name?: unknown; screen_name?: unknown; avatar_url?: unknown; id?: unknown; id_str?: unknown };
    };
    const u = body.user;
    if (!u) return card;
    if (typeof u.name === "string" && u.name.trim()) card.name = u.name.trim();
    if (typeof u.screen_name === "string" && u.screen_name.trim()) card.handle = u.screen_name.trim();
    if (typeof u.avatar_url === "string" && u.avatar_url.startsWith("https://")) card.avatarUrl = u.avatar_url;
    const id = u.id_str ?? u.id;
    if (id !== undefined && id !== null && String(id)) card.restId = String(id);
  } catch {
    /* leave empty card — the form still works with just @handle */
  } finally {
    clearTimeout(t);
  }
  return card;
}
