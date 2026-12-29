// Next month's solicited issues for the pull list (Nov 26).
// Source: the Marvel Database + DC Database wikis (Fandom), read live in the browser
// (their API allows cross-site reads). Only issues the wiki already lists for that month are
// shown. Nothing is guessed. Image/Skybound/other publishers have no wiki source here.
//   Marvel: "Category:Comics Released in <Month>, <Year>"  (on-sale month)
//   DC:     "Category:<Year>, <Month>"                       (COVER month = on-sale month + 2; checked Nov 27:
//           Batgirl #25, on sale Nov 4 2026, is filed under "2027, January". So December's
//           on-sale DC books live under "2027, February", which fills in as DC solicits post.)
import { preferredCovers } from "@/lib/preferredCovers";
export type Solicit = { series: string; issue: string; page: string; wiki: "marvel" | "dc" | "image"; thumb?: string; month: string; blurb?: string };

const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];

export function nextMonth(d = new Date(), ahead = 1): { name: string; year: number } {
  const t = d.getFullYear() * 12 + d.getMonth() + ahead;
  return { name: MONTHS[t % 12], year: Math.floor(t / 12) };
}

// Same normalisation the page uses for titles, minus a leading "The".
export const solKey = (s: string) =>
  s.toLowerCase().replace(/^the\s+/, "").replace(/&/g, "and").replace(/[^a-z0-9]/g, "");

// Dec 4: hand-picked solicitation covers (Robert pastes the publisher's image link). They win over the
// wiki / solicit feed and survive brb_dc_solicits.py / brb_image_solicits.py refreshes.
// Key = "Series|issue", matched loosely through solKey (case, "the", "&"/"and", punctuation ignored).
const SOLICIT_COVERS: Record<string, string> = {
  "Batman: Reign of Assassins|1": "https://static.dc.com/2026-11/Batman%20Reign%20of%20Assassans%201%20main%20cover_Coipel_Lopes.jpg",
};
const SOL_COVER_BY_KEY = new Map(Object.entries(SOLICIT_COVERS).map(([k, v]) => { const [ser, i] = k.split("|"); return [`${solKey(ser)}|${i}`, v]; }));
export const solicitCover = (series: string, issue: string | number) =>
  SOL_COVER_BY_KEY.get(`${solKey(series)}|${String(issue).replace(/^#/, "").trim()}`);

const COLLECTED = /\b(TPB|HC|Omnibus|Epic Collection|Premier Collection|Facsimile|Library|Compendium|Treasury)\b/i;

async function members(wiki: string, cat: string): Promise<string[]> {
  const out: string[] = [];
  let cont = "";
  for (let i = 0; i < 6; i++) {
    const u = `https://${wiki}.fandom.com/api.php?action=query&list=categorymembers&cmnamespace=0&cmlimit=500&format=json&origin=*` +
              `&cmtitle=${encodeURIComponent("Category:" + cat)}${cont ? "&cmcontinue=" + encodeURIComponent(cont) : ""}`;
    const j = await (await fetch(u)).json();
    for (const m of j?.query?.categorymembers ?? []) out.push(m.title);
    cont = j?.continue?.cmcontinue;
    if (!cont) break;
  }
  return out;
}

async function thumbs(wiki: string, pages: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (let i = 0; i < pages.length; i += 50) {
    const u = `https://${wiki}.fandom.com/api.php?action=query&prop=pageimages&piprop=thumbnail&pithumbsize=240&format=json&origin=*` +
              `&titles=${encodeURIComponent(pages.slice(i, i + 50).join("|"))}`;
    try {
      const j = await (await fetch(u)).json();
      for (const p of Object.values(j?.query?.pages ?? {}) as { title: string; thumbnail?: { source: string } }[])
        // Bare image URL (Nov 30): the "/revision/latest/scale-to-width-down/N" thumb form did
        // not load on the live site; covers.json's bare form always has.
        if (p.thumbnail?.source) out[p.title] = p.thumbnail.source.split("/revision/")[0];
    } catch { /* covers are optional */ }
  }
  return out;
}

// "Avengers Vol 10 2" -> { series: "Avengers", issue: "2" }
function parsePage(t: string) {
  const m = t.match(/^(.*) Vol \d+ (\S+)$/);
  return m ? { series: m[1], issue: m[2] } : null;
}

const CACHE = "brbSolicits_v4";

// Returns { titleKey: Solicit[] } for the wanted titles only (all issues that month, lowest first).
// The solicitation text (wiki "| Solicit =" field), lightly de-wikified (Nov 30).
export function cleanSolicit(raw: string): string {
  return raw.replace(/<br\s*\/?>/gi, " ").replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, "$1").replace(/\{\{[^}]*\}\}/g, "")
    .replace(/'{2,}/g, "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
}
async function solicitTexts(wiki: string, pages: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (let i = 0; i < pages.length; i += 50) {
    const u = `https://${wiki}.fandom.com/api.php?action=query&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2&origin=*` +
              `&titles=${encodeURIComponent(pages.slice(i, i + 50).join("|"))}`;
    try {
      const j = await (await fetch(u)).json();
      for (const p of j?.query?.pages ?? []) {
        const w: string = p?.revisions?.[0]?.slots?.main?.content || "";
        const m = w.match(/\|\s*Solicit\s*=\s*([\s\S]*?)\n\s*\|/);
        if (m && cleanSolicit(m[1])) out[p.title] = cleanSolicit(m[1]);
      }
    } catch { /* optional */ }
  }
  return out;
}

/** `ahead` 0 = this month's on-sale books, 1 = next month's solicits (Dec 1: Pull List month picker). */
export async function loadSolicits(titles: { title: string; publisher: string }[], ahead = 1): Promise<Record<string, Solicit[]>> {
  const nm = nextMonth(new Date(), ahead);
  const month = `${nm.name} ${nm.year}`;
  const ck = `${CACHE}_${month}`;
  try {
    const c = JSON.parse(sessionStorage.getItem(ck) || "null");
    if (c && c.month === month && c.day === new Date().toDateString()) return c.data;
  } catch { /* no cache */ }

  const want = new Set(titles.map(t => solKey(t.title)));
  const cats: [("marvel" | "dc"), string][] = [
    ["marvel", `Comics Released in ${nm.name}, ${nm.year}`],
    ["dc", (dc => `${dc.year}, ${dc.name}`)(nextMonth(new Date(), ahead + 2))],   // cover month = on-sale + 2
  ];
  const res: Record<string, Solicit[]> = {};
  for (const [wiki, cat] of cats) {
    let pages: string[] = [];
    try { pages = await members(wiki, cat); } catch { continue; }
    const hits: Solicit[] = [];
    for (const p of pages) {
      if (COLLECTED.test(p)) continue;
      const pp = parsePage(p);
      if (!pp || !want.has(solKey(pp.series))) continue;
      hits.push({ series: pp.series, issue: pp.issue, page: p, wiki, month });
    }
    const [th, tx] = await Promise.all([thumbs(wiki, hits.map(h => h.page)), solicitTexts(wiki, hits.map(h => h.page))]);
    for (const h of hits) {
      h.thumb = th[h.page];
      if (tx[h.page]) h.blurb = tx[h.page];
      (res[solKey(h.series)] ||= []).push(h);
    }
  }
  for (const k in res) res[k].sort((a, b) => parseFloat(a.issue) - parseFloat(b.issue));
  try { sessionStorage.setItem(ck, JSON.stringify({ month, day: new Date().toDateString(), data: res })); } catch { /* ok */ }
  return res;
}

export const wikiUrl = (s: Solicit) => s.wiki === "image" ? s.page : `https://${s.wiki}.fandom.com/wiki/${encodeURIComponent(s.page.replace(/ /g, "_"))}`;

// Next issue by page name (Nov 30). The DC wiki files books by COVER month (on-sale + 2), so a
// month's DC solicits appear late; the next issue's own page ("<Title> Vol N <next>") often
// exists sooner. Only pages that exist are returned — nothing is guessed.
export async function loadNextIssues(items: { key: string; title: string; vol: string; next: string; wiki: "marvel" | "dc" }[]):
    Promise<Record<string, Solicit>> {
  const out: Record<string, Solicit> = {};
  for (const wiki of ["marvel", "dc"] as const) {
    const mine = items.filter(i => i.wiki === wiki);
    // Marvel Database drops a leading "The" from series names; the DC Database keeps it.
    const pageOf = (i: typeof mine[number]) => `${wiki === "marvel" ? i.title.replace(/^The\s+/i, "") : i.title} Vol ${i.vol} ${i.next}`;
    const byPage = new Map(mine.map(i => [pageOf(i), i]));
    const pages = [...byPage.keys()];
    for (let k = 0; k < pages.length; k += 50) {
      const u = `https://${wiki}.fandom.com/api.php?action=query&prop=pageimages&piprop=thumbnail&pithumbsize=240&redirects=1&format=json&origin=*` +
                `&titles=${encodeURIComponent(pages.slice(k, k + 50).join("|"))}`;
      try {
        const j = await (await fetch(u)).json();
        const norm = new Map<string, string>();
        for (const n of j?.query?.normalized ?? []) norm.set(n.to, n.from);
        for (const r of j?.query?.redirects ?? []) norm.set(r.to, norm.get(r.from) ?? r.from);
        for (const p of Object.values(j?.query?.pages ?? {}) as { title: string; missing?: string; thumbnail?: { source: string } }[]) {
          if ("missing" in p) continue;
          const it = byPage.get(norm.get(p.title) ?? p.title) ?? byPage.get(p.title);
          if (!it) continue;
          out[it.key] = { series: it.title, issue: it.next, page: p.title, wiki, month: "next",
                          thumb: solicitCover(it.title, it.next) ?? (p.thumbnail?.source ? p.thumbnail.source.split("/revision/")[0] : undefined) };
        }
      } catch { /* optional */ }
    }
  }
  return out;
}

// ── This week's new comics for the pull list (Nov 30, homepage carousel) ───────────────
// Marvel + DC: the wiki's release-month category, then each hit's own "| ReleaseDate =" line
// (checked Nov 30: Alien vs. X-Men Vol 1 4 -> "December 30, 2026"); only dated issues are used.
// DC (dc.com/comixnow) + Image: the dated lists brb_dc_solicits.py / brb_image_solicits.py write.
export type WeekBook = { series: string; issue: string; date: string; cover?: string; url: string; blurb?: string; source: string };
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** Monday..Sunday of the week containing `d` (offset 1 = next week). */
// Dec 29 (Robert): "weeks run Weds to Weds for comics - 2 weeks is 2 Wednesday releases". Week 0 = the next Wednesday
// drop on or after today (on a Thursday that is NEXT Wednesday - this week's books are already out), Wed -> Tue.
export function weekBounds(d = new Date(), offset = 0): [string, string] {
  const m = new Date(d.getFullYear(), d.getMonth(), d.getDate() + ((3 - d.getDay() + 7) % 7) + 7 * offset);
  const s = new Date(m.getFullYear(), m.getMonth(), m.getDate() + 6);
  return [iso(m), iso(s)];
}
async function releaseDates(wiki: string, pages: string[]): Promise<Record<string, { date: string; blurb?: string }>> {
  const out: Record<string, { date: string; blurb?: string }> = {};
  for (let i = 0; i < pages.length; i += 50) {
    const u = `https://${wiki}.fandom.com/api.php?action=query&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2&origin=*` +
              `&titles=${encodeURIComponent(pages.slice(i, i + 50).join("|"))}`;
    try {
      const j = await (await fetch(u)).json();
      for (const p of j?.query?.pages ?? []) {
        const w: string = p?.revisions?.[0]?.slots?.main?.content || "";
        const m = w.match(/\|\s*ReleaseDate\s*=\s*([A-Z][a-z]+ \d{1,2}, \d{4})/);
        const t = m ? new Date(`${m[1]} 12:00`) : null;
        if (!t || isNaN(+t)) continue;
        const sm = w.match(/\|\s*Solicit\s*=\s*([\s\S]*?)\n\s*\|/);
        out[p.title] = { date: iso(t), blurb: sm ? cleanSolicit(sm[1]) || undefined : undefined };
      }
    } catch { /* optional */ }
  }
  return out;
}
const WEEK_CACHE = "brbWeekBooks_v1";
export async function loadWeekBooks(titles: string[], offset = 0): Promise<WeekBook[]> {
  const [from, to] = weekBounds(new Date(), offset);
  const ck = `${from}|${titles.length}`;
  try { const c = JSON.parse(sessionStorage.getItem(WEEK_CACHE) || "null"); if (c?.k === ck && c.day === new Date().toDateString()) return c.data; } catch { /* none */ }
  const want = new Set(titles.map(solKey));
  const inWeek = (d: string) => d >= from && d <= to;
  const out: WeekBook[] = [];
  const seen = new Set<string>();
  const add = (b: WeekBook) => { const k = `${solKey(b.series)}|${b.issue}`; if (!seen.has(k) && inWeek(b.date)) { seen.add(k); out.push({ ...b, cover: solicitCover(b.series, b.issue) ?? b.cover }); } };
  // 1) dated publisher lists (repo JSON)
  for (const f of ["dc_solicits.json", "image_solicits.json"]) {
    try {
      const j = await (await fetch(`${import.meta.env.BASE_URL}${f}`)).json();
      for (const x of [...(j.items ?? []), ...(j.ahead ?? [])])
        if (want.has(solKey(x.series))) add({ series: x.series, issue: x.issue, date: x.date, cover: x.cover, url: x.url, blurb: x.blurb, source: f.startsWith("dc") ? "DC" : "Image" });
    } catch { /* file optional */ }
  }
  // 2) Marvel + DC wikis: the month(s) this week touches
  const months = [...new Set([from, to].map(d => d.slice(0, 7)))].map(ym => new Date(+ym.slice(0, 4), +ym.slice(5) - 1, 1));
  for (const m of months) {
    const mm = nextMonth(m, 0), dc = nextMonth(m, 2);
    const cats: [("marvel" | "dc"), string][] = [["marvel", `Comics Released in ${mm.name}, ${mm.year}`], ["dc", `${dc.year}, ${dc.name}`]];
    for (const [wiki, cat] of cats) {
      let pages: string[] = [];
      try { pages = await members(wiki, cat); } catch { continue; }
      const hits = pages.filter(p => !COLLECTED.test(p)).map(p => ({ p, pp: parsePage(p) })).filter(h => h.pp && want.has(solKey(h.pp.series)));
      if (!hits.length) continue;
      const [dates, th, pc] = await Promise.all([releaseDates(wiki, hits.map(h => h.p)), thumbs(wiki, hits.map(h => h.p)),
        preferredCovers(wiki, hits.map(h => h.p)).catch(() => ({} as Record<string, null>))]);   // Dec 29: preferred-artist variant first
      for (const h of hits) {
        const d = dates[h.p]; if (!d) continue;
        add({ series: h.pp!.series, issue: h.pp!.issue, date: d.date, cover: (pc as Record<string, { url: string } | null>)[h.p]?.url || th[h.p], blurb: d.blurb, source: wiki === "marvel" ? "Marvel" : "DC",
              url: `https://${wiki}.fandom.com/wiki/${encodeURIComponent(h.p.replace(/ /g, "_"))}` });
      }
    }
  }
  out.sort((a, b) => a.date.localeCompare(b.date) || a.series.localeCompare(b.series));
  try { sessionStorage.setItem(WEEK_CACHE, JSON.stringify({ k: ck, day: new Date().toDateString(), data: out })); } catch { /* ok */ }
  return out;
}

// ── Issue info for the homepage arc card (Nov 30) ──────────────────────────────────────
// Reads one or more issue pages (Marvel/DC Fandom) in a single API call: release date
// (ReleaseDate, else Day/Month/Year), the solicitation, the story title ("Season of the Witch,
// Part 1 of 5"), the pull quote and the creative team. Nothing is invented: a field the
// page doesn't have stays empty (the DC wiki often has no solicit text).
export type IssueInfo = { page: string; url: string; date?: string; solicit?: string; story?: string;
  quote?: string; speaker?: string; writer?: string; artist?: string };
const MONTHS_SHORT = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const infoCache = new Map<string, IssueInfo | null>();
const strip = (s?: string) => s ? cleanSolicit(s.replace(/\{\{[^}]*\}\}/g, "")).replace(/\s*\|\s*$/, "").trim() || undefined : undefined;
export async function loadIssueInfo(urls: string[]): Promise<Record<string, IssueInfo | null>> {
  const out: Record<string, IssueInfo | null> = {};
  const byWiki = new Map<string, string[]>();
  for (const u of urls) {
    if (infoCache.has(u)) { out[u] = infoCache.get(u)!; continue; }
    const m = /^https:\/\/(marvel|dc)\.fandom\.com\/wiki\/(.+)$/.exec(u.split(/[?#]/)[0]);
    if (!m) { out[u] = null; continue; }
    (byWiki.get(m[1]) ?? byWiki.set(m[1], []).get(m[1])!).push(decodeURIComponent(m[2]).replace(/_/g, " "));
  }
  for (const [wiki, pages] of byWiki) {
    try {
      const api = `https://${wiki}.fandom.com/api.php?action=query&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2&origin=*&redirects=1` +
        `&titles=${encodeURIComponent(pages.join("|"))}`;
      const j = await (await fetch(api)).json();
      const redir: Record<string, string> = {};
      for (const r of j?.query?.redirects ?? []) redir[r.to] = r.from;
      for (const n of j?.query?.normalized ?? []) redir[n.to] = n.from;
      for (const p of j?.query?.pages ?? []) {
        const w: string = p?.revisions?.[0]?.slots?.main?.content || "";
        const asked = redir[redir[p.title] ?? p.title] ?? redir[p.title] ?? p.title;
        const url = urls.find(u => decodeURIComponent(u).replace(/_/g, " ").endsWith(asked)) ?? "";
        if (!w) { if (url) { out[url] = null; infoCache.set(url, null); } continue; }
        // Dec 7: [ \t]* after "=" - an EMPTY field ("| Quotation =") used to swallow the newline and return the
        // next line ("| Speaker = | StoryTitle1 = ...") as the quote
        const f = (k: string) => { const m = w.match(new RegExp(`\\|[ \\t]*${k}[ \\t]*=[ \\t]*([^\\n]*)`)); const v = m ? m[1].trim() : ""; return /^\|/.test(v) ? "" : v; };
        const block = (k: string) => { const m = w.match(new RegExp(`\\|[ \\t]*${k}[ \\t]*=[ \\t]*([\\s\\S]*?)\\n[ \\t]*\\|`)); const v = m ? m[1].trim() : ""; return /^\|/.test(v) ? "" : v; };
        let date = f("ReleaseDate");
        if (!date) { const y = f("Year"), mo = parseInt(f("Month"), 10), d = f("Day");
          if (y) date = `${mo ? MONTHS_SHORT[mo - 1] + " " : ""}${d && mo ? d + ", " : ""}${y}`; }
        const info: IssueInfo = { page: p.title, url, date: date || undefined, solicit: strip(block("Solicit")),
          story: strip(f("StoryTitle1")), quote: strip(f("Quotation")), speaker: strip(f("Speaker")),
          writer: strip(f("Writer1_1")), artist: strip(f("Penciler1_1")) };
        if (url) { out[url] = info; infoCache.set(url, info); }
      }
    } catch { /* optional */ }
  }
  return out;
}
