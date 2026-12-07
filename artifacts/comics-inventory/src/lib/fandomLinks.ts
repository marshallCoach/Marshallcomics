// Dec 7: fandom_links.json is keyed "title|||issue|||volume" (CLAUDE.md: a book is Title + Issue + VOLUME).
// Before that it was "title|||issue", so the last link saved for e.g. Amazing Spider-Man #172 was used for
// every volume's #172 (858 copies pointed at another volume's page). linkFor() reads the volume key, then
// "*" (a renamed series - any volume), then the old two-part key ONLY when its page is this volume.
export function linkFor(links: Record<string, string>, title: unknown, issue: unknown, volume: unknown): string | undefined {
  const t = String(title ?? "").trim().toLowerCase();
  const i = String(issue ?? "").trim().replace(/^#/, "");
  const v = String(volume ?? "").trim() || "1";
  const hit = links[`${t}|||${i}|||${v}`] || links[`${t}|||${i}|||*`];
  if (hit) return hit;
  const old = links[`${t}|||${i}`];
  if (!old) return undefined;
  const m = /\/wiki\/(.+?)_Vol_(\d+)_/.exec(old);
  const norm = (s: string) => decodeURIComponent(s).replace(/_/g, " ").toLowerCase().replace(/^the /, "").replace(/[^a-z0-9]+/g, " ").trim();
  if (m && norm(m[1]) === norm(t) && m[2] !== v) return undefined;   // same series, another volume
  return old;
}
