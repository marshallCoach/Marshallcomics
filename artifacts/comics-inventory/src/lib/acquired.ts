// Dec 4 (Robert picked sources 1 + 4): when did this book join the collection?
// Date Added is mostly the May 2026 cataloguing import, so it only counts AFTER that window.
// Best evidence first:
//   1. "added"  - a real Date Added after the May 15-31 2026 import window (weekly intake etc.)
//   2. "signed" - a signing date on the slab label / notes (the book was owned by then)
//   3. "on-sale"- published 2000-2026 = its on-sale date (Robert, Dec 4: pub dates are reliable for 2000+)
// Books published before 2000 with only the import date can't be dated: returns null.
import { slabPhoto } from "@/components/Slab";

export type Acquired = { date: Date; how: "added" | "signed" | "on-sale" | "back-issue" };

// Dec 9 (Robert): every book dated before 1993 was bought in the last 3 years (Dec 2023 - Dec 2026) as a back
// issue. No exact day, so it is a window, never a week.
export const BACK_ISSUE_BEFORE = 1993;
export const BACK_ISSUE_FROM = new Date(Date.UTC(2023, 11, 1)), BACK_ISSUE_TO = new Date(Date.UTC(2026, 11, 31));
export const BACK_ISSUE_WINDOW = "Dec 2023 – Dec 2026";
export function isBackIssueBuy(c: { Year?: string }): boolean {
  const y = parseInt(String(c.Year || "").slice(0, 4), 10);
  return !isNaN(y) && y < BACK_ISSUE_BEFORE;
}
const MON = "jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec";
const IMPORT_FROM = Date.UTC(2026, 4, 15), IMPORT_TO = Date.UTC(2026, 4, 31, 23);

function parseAdded(s: string): Date | null {
  if (/ALL_BOXES/i.test(s)) return null;
  const m = s.match(new RegExp(`\\b(${MON})[a-z]*\\.?\\s+(\\d{1,2}),?\\s+(20\\d\\d)`, "i"));
  if (!m) return null;
  const t = Date.UTC(+m[3], MON.split("|").indexOf(m[1].toLowerCase().slice(0, 3)), +m[2]);
  return t >= IMPORT_FROM && t <= IMPORT_TO ? null : new Date(t);
}
// "signed 5/30/23", "on 10/10/26" (CGC Signature Series label wording)
function parseSigned(s: string): Date | null {
  const m = s.match(/\b(?:signed(?:\s+by\s+[^|]*?)?|on)\s+(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\b/i);
  if (!m) return null;
  const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
  return new Date(Date.UTC(y, +m[1] - 1, +m[2]));
}

export function acquired(c: { Title: string; Issue: string; Year?: string; Box?: string; Date_Added?: string; Seller_Notes?: string; Pub_Date?: string }): Acquired | null {
  const a = parseAdded(String(c.Date_Added || ""));
  if (a) return { date: a, how: "added" };
  const sp = slabPhoto(c);
  const s = parseSigned(`${sp?.signed ? "on " + sp.signed.replace(/^.*\bon\s+/i, "") : ""} | ${c.Seller_Notes || ""}`);
  if (s) return { date: s, how: "signed" };
  const p = String(c.Pub_Date || "").match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
  if (p && +p[1] >= 2000) return { date: new Date(Date.UTC(+p[1], Math.max(0, +p[2] - 1), Math.max(1, +(p[3] || 1)))), how: "on-sale" };
  if (isBackIssueBuy(c)) return { date: BACK_ISSUE_FROM, how: "back-issue" };
  return null;
}

export function acquiredLabel(c: Parameters<typeof acquired>[0]): string {
  const a = acquired(c);
  if (!a) return "";
  const d = a.date.toLocaleDateString(undefined, { month: "short", year: "numeric", ...(a.how === "on-sale" ? {} : { day: "numeric" }), timeZone: "UTC" });
  if (a.how === "back-issue") return `${BACK_ISSUE_WINDOW} (back issue)`;
  return a.how === "added" ? d : a.how === "signed" ? `by ${d} (signed)` : `≈ ${d} (on-sale date)`;
}
