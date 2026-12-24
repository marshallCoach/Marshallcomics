// Dec 21 (Robert): check a Fandom guess IN the page before committing it - the issue page's cover, title, volume,
// year and creators, read straight from the wiki (marvel / dc fandom api, origin=*). Read-only: nothing is saved here.
export type FandomPreview = {
  ok: boolean; why?: string; page?: string; url?: string; title?: string; vol?: string; issue?: string;
  year?: string; month?: string; release?: string; writer?: string; artist?: string; coverArtist?: string; cover?: string;
  series?: boolean;
};

const cache = new Map<string, Promise<FandomPreview>>();
const URL_RE = /^https?:\/\/(marvel|dc)\.fandom\.com\/wiki\/([^?#]+)(?:\?([^#]*))?/i;

const field = (wt: string, name: string) => {
  const m = new RegExp(`^\\|\\s*${name}\\s*=[ \\t]*(.*)$`, "mi").exec(wt);
  return m ? m[1].replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, "$1").replace(/<[^>]+>|\{\{[^}]*\}\}/g, "").trim() : "";
};
const people = (wt: string, prefix: string) => {
  const out: string[] = [];
  for (let i = 1; i <= 6; i++) { const v = field(wt, `${prefix}${i}`) || field(wt, `${prefix}1_${i}`); if (v && !out.includes(v)) out.push(v); }
  return out.join(" & ");
};

async function api(wiki: string, params: Record<string, string>) {
  const q = new URLSearchParams({ ...params, format: "json", formatversion: "2", origin: "*" });
  const r = await fetch(`https://${wiki}.fandom.com/api.php?${q}`);
  return r.ok ? r.json() : null;
}

export function previewFandom(url: string): Promise<FandomPreview> {
  const u = url.trim();
  if (!cache.has(u)) cache.set(u, load(u));
  return cache.get(u)!;
}

async function load(url: string): Promise<FandomPreview> {
  const m = URL_RE.exec(url);
  // Dec 24: Memory Beta (Star Trek) / Buffy links are read by the Mac run (brb_wiki_other) - no live preview here
  if (!m && /^https?:\/\/(memory-beta|buffy)\.fandom\.com\/wiki\//i.test(url))
    return { ok: false, why: "Memory Beta / Buffy link - saved; the next run fills its date, creators and cover (title stays yours)" };
  if (!m) return { ok: false, why: "Not a marvel.fandom.com / dc.fandom.com page" };
  const wiki = m[1].toLowerCase();
  const name = decodeURIComponent(m[2]).replace(/_/g, " ");
  const file = new URLSearchParams(m[3] || "").get("file");
  try {
    const j = await api(wiki, { action: "query", prop: "revisions", rvprop: "content", rvslots: "main", redirects: "1", titles: name });
    const pg = j?.query?.pages?.[0];
    if (!pg || pg.missing) return { ok: false, why: `Fandom has no page called "${name}"` };
    const wt: string = pg.revisions?.[0]?.slots?.main?.content || "";
    const t = /^(.*?) Vol (\d+) (\S+)$/.exec(pg.title) || /^(.*?) Vol (\d+)$/.exec(pg.title);
    const series = !!t && t.length === 3;
    const img = file ? decodeURIComponent(file).replace(/_/g, " ") : (field(wt, "Image1") || field(wt, "Image"));
    let cover = "";
    if (img) {
      const ij = await api(wiki, { action: "query", prop: "imageinfo", iiprop: "url", titles: `File:${img}` });
      cover = String(ij?.query?.pages?.[0]?.imageinfo?.[0]?.url || "").split("/revision/")[0];
    }
    return {
      ok: true, page: pg.title, url, series, cover,
      title: t ? t[1] : pg.title, vol: t ? t[2] : "", issue: t && !series ? t[3] : "",
      year: field(wt, "Year"), month: field(wt, "Month"), release: field(wt, "ReleaseDate"),
      writer: people(wt, "Writer1_"), artist: people(wt, "Penciler1_"), coverArtist: people(wt, "CoverArtist"),
    };
  } catch {
    return { ok: false, why: "Couldn't reach Fandom - check the link and try again" };
  }
}

/** What doesn't line up between the page and the copy (empty = looks right). */
export function previewClashes(p: FandomPreview, c: { Title?: string; Issue?: unknown; Year?: string; Volume?: string }): string[] {
  if (!p.ok) return [];
  const out: string[] = [];
  const norm = (s: string) => s.toLowerCase().replace(/^the\s+/, "").replace(/[^a-z0-9]+/g, "");
  const myIss = String(c.Issue ?? "").replace(/^#/, "").trim();
  if (p.series) out.push("This is a SERIES page - every issue of the run will use it");
  else if (p.issue && myIss && p.issue !== myIss) out.push(`Issue #${p.issue} - your copy is #${myIss}`);
  const y = parseInt(String(p.year).slice(0, 4), 10), my = parseInt(String(c.Year || "").slice(0, 4), 10);
  if (y && my && Math.abs(y - my) > 1) out.push(`Year ${y} - your sheet says ${my} (the link wins if you save it)`);
  if (p.vol && c.Volume && p.vol !== String(c.Volume).trim()) out.push(`Vol ${p.vol} - your sheet says Vol ${c.Volume}`);
  if (p.title && c.Title && norm(p.title) !== norm(String(c.Title))) out.push(`Title "${p.title}" - yours is "${c.Title}"`);
  return out;
}
