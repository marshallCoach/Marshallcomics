// Dec 13 (Robert): a Fandom link pasted on Data Fix OVERRIDES the book's data (brb_fandom_override.py, run last in
// brb_all) and the book drops off Data Fix for good. public/overrides.json = { entry #: Fandom link } for every
// book a link now owns - keyed by entry #, so a rename / re-year / re-volume never brings it back.
const BASE = import.meta.env.BASE_URL?.replace(/\/$/, "") ?? "";
let cache: Promise<Record<string, string>> | null = null;
export function loadOverrides(): Promise<Record<string, string>> {
  if (!cache) cache = fetch(`${BASE}/overrides.json`).then(r => (r.ok ? r.json() : {})).catch(() => ({}))
    .then(o => (o && typeof o === "object" ? o as Record<string, string> : {}));
  return cache;
}
export const entryOf = (c: unknown): string => String((c as { Entry?: string }).Entry ?? "").trim();
export const isOverridden = (ov: Record<string, string>, c: unknown): boolean => { const e = entryOf(c); return !!e && e in ov; };
