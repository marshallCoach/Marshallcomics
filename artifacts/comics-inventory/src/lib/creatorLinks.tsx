// Dec 9: creator names become wiki links (home hero card, Creators page). Marvel / DC creators go to their
// Fandom person page (Fandom redirects variants such as "Pat Olliffe" -> "Patrick Olliffe"); everyone else
// goes to a Comic Vine person search, so a link never points at a page that cannot exist.
import { Fragment } from "react";

const SKIP = /^(various|unknown|n\/?a|none|uncredited|staff|tbd|\?)$/i;
export type Wiki = "marvel" | "dc" | null;
export const wikiFor = (publisher?: string): Wiki => {
  const p = String(publisher || "").toLowerCase();
  return /marvel|epic|icon|timely|atlas/.test(p) ? "marvel" : /^dc\b|\bdc comics|vertigo|wildstorm|black label|milestone/.test(p) ? "dc" : null;
};
export const creatorUrl = (name: string, wiki: Wiki) => {
  const n = name.replace(/\(.*?\)/g, "").trim();
  return wiki ? `https://${wiki}.fandom.com/wiki/${encodeURIComponent(n.replace(/ /g, "_"))}`
              : `https://comicvine.gamespot.com/search/?i=person&q=${encodeURIComponent(n)}`;
};
/** "Gene Colan & Jack Kirby" -> two links, separators kept as text. */
export function CreditLinks({ names, publisher }: { names?: string; publisher?: string }) {
  const s = String(names || "");
  const parts = s.split(/(\s*(?:&|,|\/|;)\s*)/);
  const wiki = wikiFor(publisher);
  return (
    <>
      {parts.map((p, i) => {
        const n = p.trim();
        if (i % 2 === 1 || !n || SKIP.test(n) || n.length < 3) return <Fragment key={i}>{p}</Fragment>;
        return <a key={i} href={creatorUrl(n, wiki)} target="_blank" rel="noopener noreferrer"
          title={`${n} on ${wiki ? `${wiki === "dc" ? "DC" : "Marvel"} Fandom` : "Comic Vine"}`}>{n}</a>;
      })}
    </>
  );
}
