// Next month's solicited issues for the pull list (Nov 26).
// Source: the Marvel Database + DC Database wikis (Fandom), read live in the browser
// (their API allows cross-site reads). Only issues the wiki already lists for that month are
// shown. Nothing is guessed. Image/Skybound/other publishers have no wiki source here.
//   Marvel: "Category:Comics Released in <Month>, <Year>"  (on-sale month)
//   DC:     "Category:<Year>, <Month>"                       (COVER month = on-sale month + 2; checked Nov 27:
//           Batgirl #25, on sale Nov 4 2026, is filed under "2027, January". So December's
//           on-sale DC books live under "2027, February", which fills in as DC solicits post.)
export type Solicit = { series: string; issue: string; page: string; wiki: "marvel" | "dc" | "image"; thumb?: string; month: string; blurb?: string };

const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];

export function nextMonth(d = new Date(), ahead = 1): { name: string; year: number } {
  const t = d.getFullYear() * 12 + d.getMonth() + ahead;
  return { name: MONTHS[t % 12], year: Math.floor(t / 12) };
}

// Same normalisation the page uses for titles, minus a leading "The".
export const solKey = (s: string) =>
  s.toLowerCase().replace(/^the\s+/, "").replace(/&/g, "and").replace(/[^a-z0-9]/g, "");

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

export async function loadSolicits(titles: { title: string; publisher: string }[]): Promise<Record<string, Solicit[]>> {
  const nm = nextMonth();
  const month = `${nm.name} ${nm.year}`;
  try {
    const c = JSON.parse(sessionStorage.getItem(CACHE) || "null");
    if (c && c.month === month && c.day === new Date().toDateString()) return c.data;
  } catch { /* no cache */ }

  const want = new Set(titles.map(t => solKey(t.title)));
  const cats: [("marvel" | "dc"), string][] = [
    ["marvel", `Comics Released in ${nm.name}, ${nm.year}`],
    ["dc", (dc => `${dc.year}, ${dc.name}`)(nextMonth(new Date(), 3))],   // cover month = on-sale + 2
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
  try { sessionStorage.setItem(CACHE, JSON.stringify({ month, day: new Date().toDateString(), data: res })); } catch { /* ok */ }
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
                          thumb: p.thumbnail?.source ? p.thumbnail.source.split("/revision/")[0] : undefined };
        }
      } catch { /* optional */ }
    }
  }
  return out;
}
