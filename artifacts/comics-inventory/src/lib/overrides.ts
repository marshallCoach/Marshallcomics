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

// Dec 13: per book, what its Fandom link changed - { entry #: { link, first, last, src, was, changes: [field, old, new][] } }
export type OverrideLog = Record<string, { link: string; first: string; last: string; src: string; was: string; changes: [string, string, string][] }>;
let logP: Promise<OverrideLog> | null = null;
export function loadOverridesLog(): Promise<OverrideLog> {
  if (!logP) logP = fetch(`${BASE}/overrides_log.json`).then(r => (r.ok ? r.json() : {})).catch(() => ({}))
    .then(o => (o && typeof o === "object" ? o as OverrideLog : {}));
  return logP;
}
export const KIND_OF: Record<string, "identity" | "creators" | "dates" | "cover" | "notes" | "ebay"> = {
  "Title": "identity", "Volume": "identity", "Issue #": "identity", "Year": "identity", "Publisher": "identity",
  "Writer(s)": "creators", "Artist(s)": "creators", "Cover Artist": "creators",
  "Publication Date": "dates", "On Sale Date": "dates", "Cover": "cover",
  "Key Issue?": "notes", "Key Issue — Why": "notes", "1st Appearances": "notes", "Content / Solicitation Notes": "notes", "Whatnot Story Pitch": "notes",
};
export const kindOf = (field: string) => KIND_OF[field] || (/ebay|raw value|story arc|arc |finale/i.test(field) ? "ebay" : "notes");
