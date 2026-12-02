const SESSION_KEY = "pg-session";

export function readSessionToken(): string {
  try {
    return sessionStorage.getItem(SESSION_KEY) ?? "";
  } catch {
    return "";
  }
}

export function storeSessionToken(token: string) {
  try {
    if (token) sessionStorage.setItem(SESSION_KEY, token);
    else sessionStorage.removeItem(SESSION_KEY);
  } catch { /* private mode */ }
}

export function clearSessionToken() {
  storeSessionToken("");
}
