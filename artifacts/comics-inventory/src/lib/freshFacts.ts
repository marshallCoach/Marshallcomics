// Fresh "Did you know" facts shared by every page that has a fact strip (Dec 14, Robert:
// "general comic facts, linked to the day, a book coming out next week and its solicitation").
// Three kinds, mixed in with each page's own collection facts:
//   1. On this day  - live from Wikipedia's "On this day" feed (en.wikipedia.org REST, CORS-open),
//                     only entries that mention comics; cached per day. Falls back to the creator
//                     birthdays below when the feed has nothing or can't be reached.
//   2. Next week    - a book on Robert's pull list that is out next week, with its solicitation
//                     (loadWeekBooks: Marvel/DC Fandom + the dc/image solicit JSONs); if none, any
//                     dated DC/Image solicit for next week.
//   3. Comic history - well-documented landmark facts (each with its Wikipedia page), tied to the
//                     collection when Robert owns that book.
// Nothing is invented: every fact is either fetched, read from the data, or from the list below.
import { useEffect, useMemo, useState } from "react";
import { DATA, type Comic } from "@/data/data";
import { loadWeekBooks, weekBounds } from "@/lib/solicits";
import { loadPullTitles } from "@/lib/pullTitles";

export type FreshFact = { icon: string; text: string; url?: string; kind: "today" | "nextweek" | "history" };

const comics = DATA.comics as Comic[];
const norm = (s: string) => String(s || "").toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const wiki = (page: string) => `https://en.wikipedia.org/wiki/${page}`;

// ── 3. Landmark books (cover dates as printed). `own` = title + issue to look up in the boxes. ──
const HISTORY: { text: string; page: string; own?: [string, string] }[] = [
  { text: "Action Comics #1 (cover date June 1938) introduced Superman, created by Jerry Siegel and Joe Shuster", page: "Action_Comics_1", own: ["Action Comics", "1"] },
  { text: "Detective Comics #27 (May 1939) introduced Batman, by Bob Kane and Bill Finger", page: "Detective_Comics_27", own: ["Detective Comics", "27"] },
  { text: "Batman #1 (Spring 1940) gave the Joker and Catwoman their first appearances", page: "Batman_(comic_book)", own: ["Batman", "1"] },
  { text: "Captain America Comics #1 went on sale in December 1940 with Cap punching Hitler on the cover - a year before the US entered World War II", page: "Captain_America_Comics", own: ["Captain America Comics", "1"] },
  { text: "Wonder Woman first appeared in All Star Comics #8 (cover-dated Dec 1941 - Jan 1942)", page: "Wonder_Woman", own: ["All Star Comics", "8"] },
  { text: "Showcase #4 (Oct 1956) introduced Barry Allen's Flash - the book usually credited with starting the Silver Age", page: "Showcase_(comic_book)", own: ["Showcase", "4"] },
  { text: "The Fantastic Four #1 (Nov 1961) by Stan Lee and Jack Kirby launched the Marvel Age of comics", page: "The_Fantastic_Four_(comic_book)", own: ["Fantastic Four", "1"] },
  { text: "The Hulk was grey in The Incredible Hulk #1 (May 1962) and turned green from issue #2", page: "Hulk", own: ["Incredible Hulk", "1"] },
  { text: "Spider-Man debuted in Amazing Fantasy #15 (Aug 1962) - the last issue of a series that was being cancelled", page: "Amazing_Fantasy_15", own: ["Amazing Fantasy", "15"] },
  { text: "Thor first appeared in Journey into Mystery #83 (Aug 1962)", page: "Thor_(Marvel_Comics)", own: ["Journey into Mystery", "83"] },
  { text: "Iron Man first appeared in Tales of Suspense #39 (Mar 1963)", page: "Iron_Man", own: ["Tales of Suspense", "39"] },
  { text: "The Punisher first appeared in The Amazing Spider-Man #129 (Feb 1974)", page: "Punisher", own: ["Amazing Spider-Man", "129"] },
  { text: "Wolverine's first full appearance was The Incredible Hulk #181 (Nov 1974), after a last-panel cameo in #180", page: "Wolverine_(character)", own: ["Incredible Hulk", "181"] },
  { text: "Giant-Size X-Men #1 (May 1975) introduced the new X-Men, including Storm, Colossus and Nightcrawler", page: "Giant-Size_X-Men", own: ["Giant-Size X-Men", "1"] },
  { text: "Teenage Mutant Ninja Turtles #1 (1984) was self-published by Kevin Eastman and Peter Laird", page: "Teenage_Mutant_Ninja_Turtles_(Mirage_Studios)" },
  { text: "Watchmen by Alan Moore and Dave Gibbons ran 12 issues, from Sept 1986 to Oct 1987", page: "Watchmen", own: ["Watchmen", "1"] },
  { text: "Neil Gaiman's The Sandman began in January 1989; issue #19 won the 1991 World Fantasy Award for short fiction", page: "The_Sandman_(comic_book)", own: ["Sandman", "19"] },
  { text: "Deadpool first appeared in The New Mutants #98 (Feb 1991), by Rob Liefeld and Fabian Nicieza", page: "Deadpool", own: ["New Mutants", "98"] },
  { text: "X-Men #1 (1991) by Chris Claremont and Jim Lee holds the Guinness record as the best-selling comic book of all time", page: "X-Men_(1991_series)", own: ["X-Men", "1"] },
  { text: "Image Comics was founded in 1992 by seven artists who left Marvel, including Todd McFarlane, Jim Lee and Rob Liefeld", page: "Image_Comics" },
  { text: "The Comics Code Authority was set up in 1954; Marvel dropped it in 2001 and DC in 2011", page: "Comics_Code_Authority" },
  { text: "The Walking Dead by Robert Kirkman began in October 2003 and ended with issue #193 in 2019", page: "The_Walking_Dead_(comic_book)", own: ["Walking Dead", "1"] },
  { text: "Free Comic Book Day started in 2002 and is held on the first Saturday in May", page: "Free_Comic_Book_Day" },
];

// Fallback "this week" birthdays (month is 1-12). Collection count is computed from the boxes.
const BIRTHDAYS: { name: string; m: number; d: number; y: number; page: string }[] = [
  { name: "Frank Miller", m: 1, d: 27, y: 1957, page: "Frank_Miller" },
  { name: "John Romita Sr.", m: 1, d: 24, y: 1930, page: "John_Romita_Sr." },
  { name: "Bill Finger", m: 2, d: 8, y: 1914, page: "Bill_Finger" },
  { name: "Will Eisner", m: 3, d: 6, y: 1917, page: "Will_Eisner" },
  { name: "Todd McFarlane", m: 3, d: 16, y: 1961, page: "Todd_McFarlane" },
  { name: "George Pérez", m: 6, d: 9, y: 1954, page: "George_P%C3%A9rez" },
  { name: "Neal Adams", m: 6, d: 15, y: 1941, page: "Neal_Adams" },
  { name: "John Byrne", m: 7, d: 6, y: 1950, page: "John_Byrne" },
  { name: "Joe Shuster", m: 7, d: 10, y: 1914, page: "Joe_Shuster" },
  { name: "Jim Lee", m: 8, d: 11, y: 1964, page: "Jim_Lee" },
  { name: "Jack Kirby", m: 8, d: 28, y: 1917, page: "Jack_Kirby" },
  { name: "Jerry Siegel", m: 10, d: 17, y: 1914, page: "Jerry_Siegel" },
  { name: "Bob Kane", m: 10, d: 24, y: 1915, page: "Bob_Kane" },
  { name: "Steve Ditko", m: 11, d: 2, y: 1927, page: "Steve_Ditko" },
  { name: "Neil Gaiman", m: 11, d: 10, y: 1960, page: "Neil_Gaiman" },
  { name: "Alan Moore", m: 11, d: 18, y: 1953, page: "Alan_Moore" },
  { name: "Chris Claremont", m: 11, d: 25, y: 1950, page: "Chris_Claremont" },
  { name: "Stan Lee", m: 12, d: 28, y: 1922, page: "Stan_Lee" },
];

/** Books in the boxes with this creator (exact name match) as writer, artist or cover artist. */
function creatorCount(name: string): number {
  const want = norm(name);
  return comics.filter(c => [c.Writer, c.Artist, c.Cover_Artist].some(v => String(v || "").split(/,|&|;|\/|\band\b/).some(x => norm(x) === want))).length;
}

function ownedCount(title: string, issue: string): number {
  const t = norm(title).replace(/^the/, "");
  return comics.filter(c => norm(c.Title).replace(/^the/, "") === t && String(c.Issue).replace(/^#/, "").trim() === issue).length;
}

/** Landmark facts: the ones Robert owns first (shuffled per day), then the rest. */
export function historyFacts(day = new Date()): FreshFact[] {
  const seed = day.getFullYear() * 400 + day.getMonth() * 32 + day.getDate();
  const order = HISTORY.map((h, i) => ({ h, r: ((i + 1) * 9301 + seed * 49297) % 233280 })).sort((a, b) => a.r - b.r).map(x => x.h);
  const out = order.map(h => {
    const n = h.own ? ownedCount(h.own[0], h.own[1]) : 0;
    return { icon: n ? "🏆" : "📜", kind: "history" as const, url: wiki(h.page),
      text: `${h.text}.${n ? ` You own ${n === 1 ? "a copy" : `${n} copies`}.` : ""}` };
  });
  return [...out.filter(f => f.icon === "🏆"), ...out.filter(f => f.icon !== "🏆")];
}

/** Creator birthdays within 3 days of today (fallback when the live feed has no comics entry). */
function birthdayFacts(day = new Date()): FreshFact[] {
  const y = day.getFullYear();
  const out: FreshFact[] = [];
  for (const b of BIRTHDAYS) {
    const d = new Date(y, b.m - 1, b.d);
    const diff = Math.round((+d - +new Date(y, day.getMonth(), day.getDate())) / 86400000);
    if (Math.abs(diff) > 3) continue;
    const n = creatorCount(b.name);
    const when = diff === 0 ? "today" : diff > 0 ? `this ${d.toLocaleDateString(undefined, { weekday: "long" })}` : `on ${MONTHS[b.m - 1]} ${b.d}`;
    out.push({ icon: "🎂", kind: "today", url: wiki(b.page),
      text: `${b.name} was born ${when === "today" ? "on this day" : when} in ${b.y}${diff === 0 ? "" : ` (${MONTHS[b.m - 1]} ${b.d})`}.${n ? ` ${n.toLocaleString()} of your books carry their name.` : ""}` });
  }
  return out;
}

// ── 1. Wikipedia "On this day", comics entries only ──
type OtdItem = { text: string; year?: number; pages?: { description?: string; extract?: string; content_urls?: { desktop?: { page?: string } } }[] };
const COMIC_RX = /\bcomic|cartoonist|graphic novel|manga|superhero|Marvel Comics|DC Comics|comic strip/i;
const OTD_KEY = "brbOnThisDay_v1";

async function onThisDay(day = new Date()): Promise<FreshFact[]> {
  const mm = String(day.getMonth() + 1).padStart(2, "0"), dd = String(day.getDate()).padStart(2, "0");
  const k = `${mm}-${dd}`;
  try { const c = JSON.parse(localStorage.getItem(OTD_KEY) || "null"); if (c?.k === k) return c.data; } catch { /* none */ }
  const r = await fetch(`https://en.wikipedia.org/api/rest_v1/feed/onthisday/all/${mm}/${dd}`);
  if (!r.ok) throw new Error(String(r.status));
  const j = await r.json();
  const out: FreshFact[] = [];
  const label = `${MONTHS[day.getMonth()]} ${day.getDate()}`;
  for (const [kind, icon, lead] of [["selected", "📅", ""], ["events", "📅", ""], ["births", "🎂", "Born "], ["deaths", "🕯️", "Died "]] as const) {
    for (const it of (j?.[kind] ?? []) as OtdItem[]) {
      const blob = [it.text, ...(it.pages ?? []).map(p => p.description || "")].join(" ");
      if (!COMIC_RX.test(blob)) continue;
      const url = it.pages?.[0]?.content_urls?.desktop?.page;
      const t = String(it.text || "").trim().replace(/\.$/, "");
      if (!t) continue;
      out.push({ icon, kind: "today", url, text: `On this day (${label}${it.year ? `, ${it.year}` : ""}): ${lead}${t}.` });
    }
  }
  const seen = new Set<string>();
  const data = out.filter(f => !seen.has(f.text) && seen.add(f.text)).slice(0, 8);
  try { localStorage.setItem(OTD_KEY, JSON.stringify({ k, data })); } catch { /* ok */ }
  return data;
}

// ── 2. A book out next week, with its solicitation ──
const short = (s: string, n = 220) => (s.length > n ? `${s.slice(0, n).replace(/\s+\S*$/, "")}…` : s);
async function nextWeek(): Promise<FreshFact[]> {
  const [from] = weekBounds(new Date(), 1);
  const fmt = (d: string) => new Date(`${d}T12:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const mk = (b: { series: string; issue: string; date: string; blurb?: string; url?: string }, pull: boolean): FreshFact => ({
    icon: "🗓️", kind: "nextweek", url: b.url,
    text: `Out next week${pull ? " on your pull" : ""} (${fmt(b.date)}): ${b.series} #${b.issue}${b.blurb ? ` - "${short(b.blurb.trim())}"` : "."}` });
  let pull: FreshFact[] = [];
  try {
    const titles = loadPullTitles();
    if (titles.length) pull = (await loadWeekBooks(titles, 1)).filter(b => b.blurb).map(b => mk(b, true));
  } catch { /* optional */ }
  if (pull.length) return pull.slice(0, 6);
  // none on the pull: any dated DC / Image solicit next week
  const [, to] = weekBounds(new Date(), 1);
  const any: FreshFact[] = [];
  for (const f of ["dc_solicits.json", "image_solicits.json"]) {
    try {
      const j = await (await fetch(`${import.meta.env.BASE_URL}${f}`)).json();
      for (const x of [...(j.items ?? []), ...(j.ahead ?? [])]) if (x.date >= from && x.date <= to && x.blurb) any.push(mk(x, false));
    } catch { /* optional */ }
  }
  return any.slice(0, 6);
}

// ── shared loader (one fetch per page load, shared by every page) ──
let cache: Promise<FreshFact[]> | null = null;
export function loadFreshFacts(): Promise<FreshFact[]> {
  if (cache) return cache;
  cache = (async () => {
    const [otd, nw] = await Promise.all([onThisDay().catch(() => [] as FreshFact[]), nextWeek().catch(() => [] as FreshFact[])]);
    const today = otd.length ? otd : birthdayFacts();
    const hist = historyFacts();
    // order: today, next week, history, today, next week, history ... (each list cycles once)
    const lists = [today, nw, hist];
    const out: FreshFact[] = [];
    for (let i = 0; out.length < today.length + nw.length + hist.length; i++)
      for (const l of lists) if (l[i]) out.push(l[i]);
    return out;
  })();
  return cache;
}

/** Fresh facts for a fact strip; history facts are there from the first render, the live ones join when loaded. */
export function useFreshFacts(): FreshFact[] {
  const [f, setF] = useState<FreshFact[]>(() => [...birthdayFacts(), ...historyFacts()]);
  useEffect(() => { let on = true; loadFreshFacts().then(x => { if (on && x.length) setF(x); }); return () => { on = false; }; }, []);
  return f;
}

/** Interleave a page's own facts with fresh ones: own, fresh, own, fresh ... */
export function mixFacts<T>(own: T[], fresh: T[]): T[] {
  const out: T[] = [];
  for (let i = 0; i < Math.max(own.length, fresh.length); i++) { if (own[i] !== undefined) out.push(own[i]); if (fresh[i] !== undefined) out.push(fresh[i]); }
  return out;
}
export const factText = (f: FreshFact) => `${f.icon} ${f.text}`;

/** A page's own string facts with the fresh ones mixed in (re-mixes when the live ones arrive). */
export function useMixedFacts(own: string[]): string[] {
  const fresh = useFreshFacts();
  return useMemo(() => mixFacts(own, fresh.map(factText)), [own, fresh]);
}
