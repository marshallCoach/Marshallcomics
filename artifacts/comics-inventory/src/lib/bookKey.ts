// Dec 30: the TypeScript twin of brb_keys.py - ONE "same book" key for the site and the pipeline. Keep the two in step
// (tests/run_tests.py BrbKeys + SiteKeysMatchPython check both against the same pairs).
const blank = (v: unknown) => (v === null || v === undefined || (typeof v === "number" && Number.isNaN(v)) ? "" : String(v).trim());
const s0 = (v: unknown) => { const t = blank(v); return /^(nan|none)$/i.test(t) ? "" : t; };

export function titleKey(t: unknown): string {
  let s = s0(t).normalize("NFKC").toLowerCase();
  s = s.replace(/[\u2018\u2019\u201b\u2032]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2010-\u2015\u2212]/g, "-");
  s = s.replace(/&/g, " and ").replace(/\+/g, " and ").replace(/^the\s+/, "");
  s = s.normalize("NFKD").replace(/\p{M}/gu, "");
  return s.replace(/[^\p{L}\p{N}]+/gu, "");
}
export function issueKey(i: unknown): string {
  const s = s0(i).replace(/^#/, "").trim().toLowerCase();
  if (/^\d+(\.0+)?$/.test(s)) return String(parseInt(s, 10));
  if (/^\d+\.\d+$/.test(s)) return s.replace(/0+$/, "").replace(/\.$/, "");
  return s.replace(/\s+/g, " ");
}
export function volumeKey(v: unknown): string {
  const s = s0(v).toLowerCase().replace(/^(vol(ume)?\.?|v)\s*/, "");
  if (!s) return "1";
  return /^\d+(\.0+)?$/.test(s) ? String(parseInt(s, 10)) : s;
}
export function yearKey(y: unknown): string {
  const m = s0(y).match(/(1[89]\d{2}|20\d{2})/);
  return m ? m[1] : "";
}
export const bookKey = (title: unknown, issue: unknown, volume: unknown, year: unknown) =>
  [titleKey(title), issueKey(issue), volumeKey(volume), yearKey(year)].join("|");
