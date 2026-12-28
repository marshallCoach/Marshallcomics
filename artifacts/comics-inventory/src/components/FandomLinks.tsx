// Dec 28 (Robert): every Data Fix book offers the same two ways to find its page -
//   1. 🎯 Fandom guess - the issue page we think it is (saved link > series map > Title_Vol_N_Issue)
//   2. 🔎 Every word - a search with every word of the title, plus "comic", "fandom" and the issue number
import { fandomGuess } from "@/lib/focusQueue";

type Book = { Title: string; Issue: string | number; Volume?: string; Publisher?: string };

export function everyWordSearch(c: Book): string {
  const words = String(c.Title || "").replace(/[^\p{L}\p{N}'&]+/gu, " ").trim();
  const iss = String(c.Issue ?? "").replace(/^#/, "").trim();
  return `https://www.google.com/search?q=${encodeURIComponent(`${words} comic fandom ${iss}`.replace(/\s+/g, " ").trim())}`;
}

export default function FandomLinks({ comic, small = false }: { comic: Book; small?: boolean }) {
  let guess = fandomGuess(comic);
  // Star Trek / Buffy books live on their own wikis (Memory Beta, Buffyverse) - search there, not all of Fandom
  const other = /star trek/i.test(comic.Title) ? "memory-beta" : /buffy|^angel\b/i.test(comic.Title) ? "buffy" : "";
  if (other && /google\.com/.test(guess)) {
    const iss = String(comic.Issue ?? "").replace(/^#/, "").trim();
    guess = `https://${other}.fandom.com/wiki/Special:Search?query=${encodeURIComponent(`${comic.Title} ${iss}`)}`;
  }
  const st = { fontSize: small ? ".7rem" : ".75rem", fontWeight: 600, color: "#0e7490", textDecoration: "none", whiteSpace: "nowrap" as const };
  return (
    <span className="fd-links" style={{ display: "inline-flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
      <a href={guess} target="_blank" rel="noopener noreferrer" style={st}
        title={/google\.com/.test(guess) ? "No page guess for this book - a Fandom site search" : guess}>🎯 Fandom guess ↗</a>
      <a href={everyWordSearch(comic)} target="_blank" rel="noopener noreferrer" style={st}
        title="Every word of the title + comic + fandom + the issue number">🔎 Every word ↗</a>
    </span>
  );
}
