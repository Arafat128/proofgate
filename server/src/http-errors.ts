import type { ZodError } from "zod";

/** Public 400 body: a short message and, when safe, a field name. Never include Zod issue objects. */
export function publicParseError(kind: string, err: ZodError, fallback = "Please check the form and try again."): {
  error: string;
  message: string;
  field?: string;
} {
  const first = err.issues[0];
  const raw = first?.path?.[0];
  const field = typeof raw === "string" && /^[A-Za-z][A-Za-z0-9_]{0,64}$/.test(raw) ? raw : undefined;
  return {
    error: kind,
    message: field ? `Please check the ${field} field.` : fallback,
    ...(field ? { field } : {}),
  };
}
