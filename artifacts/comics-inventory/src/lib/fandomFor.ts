// Dec 13: one place that answers "what's this book's Fandom page?" - used by the book pop-out (ComicDrawer, e.g. the
// Titles page) and Oldest books. Most certain first: 1) the link a Fandom override owns (overrides.json, by entry #),
// 2) your saved link (fandom_links.json), 3) a best guess - the exact "Title Vol N Issue" page on the Marvel / DC
// wiki, else a wiki search.
import { linkFor } from "@/lib/fandomLinks";
import { fandomGuesses } from "@/components/CoverImage";
import { loadOverrides, entryOf } from "@/lib/overrides";

const BASE = import.meta.env.BASE_URL?.replace(/\/$/, "") ?? "";
type Book = { Title: string; Issue: string; Volume?: string; Year?: string; Publisher?: string };
export type FandomLink = { url: string; known: boolean; why: string };

let linksP: Promise<Record<string, string>> | null = null;
export function loadFandomLinks(): Promise<Record<string, string>> {
  if (!linksP) linksP = fetch(`${BASE}/fandom_links.json`).then(r => (r.ok ? r.json() : {})).catch(() => ({}))
    .then(o => (o && typeof o === "object" ? o as Record<string, string> : {}));
  return linksP;
}

export function fandomFor(c: Book, links: Record<string, string>, overrides: Record<string, string> = {}): FandomLink | null {
  const own = overrides[entryOf(c)];
  if (own) return { url: own, known: true, why: "The Fandom link that owns this book's data" };
  const known = linkFor(links, c.Title, c.Issue, c.Volume);
  if (known) return { url: known.replace(/^link:/, ""), known: true, why: "Your saved Fandom link" };
  const p = String(c.Publisher || "").toLowerCase(), i = String(c.Issue ?? "").replace(/^#/, ""), v = String(c.Volume || "1");
  const host = /marvel|timely|atlas|epic/.test(p) ? "marvel.fandom.com" : /^dc\b|vertigo|wildstorm/.test(p) ? "dc.fandom.com" : "";
  if (host && i) return { url: `https://${host}/wiki/${encodeURIComponent(`${c.Title} Vol ${v} ${i}`.replace(/ /g, "_"))}`, known: false,
                          why: "Best guess - check the year and creators match" };
  const g = fandomGuesses(c.Title, i, String(c.Year || ""), String(c.Publisher || ""))[0];
  return g ? { url: g.url, known: false, why: "Best guess (wiki search) - check it's the right book" } : null;
}

export async function loadFandomSources(): Promise<{ links: Record<string, string>; overrides: Record<string, string> }> {
  const [links, overrides] = await Promise.all([loadFandomLinks(), loadOverrides()]);
  return { links, overrides };
}
