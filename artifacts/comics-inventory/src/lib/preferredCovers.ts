// Dec 29 (Robert): "prioritize any covers by the list of cover artists, and show that instead" - for an upcoming issue,
// look at its own Fandom page (live, like lib/solicits) and, when one of these artists drew a variant, show that cover.
// Same artist list as tools/artist_variants_build.py (each name proved on real pages, Dec 29).
export const PREFERRED_ARTISTS: [string, RegExp][] = [
  ["Alex Ross", /alex ross|\bross (virgin |textless |sketch |homage |timeless |connecting )*(variant|cover)/i],
  ["Sanford Greene", /\bgreene\b/i], ["David Aja", /\baja\b/i], ["David Nakayama", /\bnakayama\b|\bdna\b/i],
  ["Peach Momoko", /\bmomoko\b/i], ["Taurin Clarke", /\btaurin\b/i], ["Rose Besch", /\bbesch\b/i], ["David Finch", /\bfinch\b/i],
];
export type Preferred = { url: string; artist: string; label: string };

const SS = "brbPrefCovers_v1";
const load = (): Record<string, Preferred | null> => { try { return JSON.parse(sessionStorage.getItem(SS) || "{}"); } catch { return {}; } };

/** {page: preferred cover} for Fandom issue pages (null = no listed artist). Textless versions are skipped when a
 *  normal version by the same artist exists. */
export async function preferredCovers(wiki: "marvel" | "dc", pages: string[]): Promise<Record<string, Preferred | null>> {
  const memo = load();
  const todo = [...new Set(pages)].filter(p => p && !(`${wiki}|${p}` in memo));
  for (let i = 0; i < todo.length; i += 50) {
    const chunk = todo.slice(i, i + 50);
    const pick: Record<string, { file: string; artist: string; label: string }> = {};
    try {
      const u = `https://${wiki}.fandom.com/api.php?action=query&prop=revisions&rvprop=content&rvslots=main&redirects=1&format=json&origin=*` +
                `&titles=${encodeURIComponent(chunk.join("|"))}`;
      const j = await (await fetch(u)).json();
      const back: Record<string, string> = {};
      for (const n of j?.query?.normalized ?? []) back[n.to] = n.from;
      for (const r of j?.query?.redirects ?? []) back[r.to] = back[r.from] ?? r.from;
      for (const p of Object.values(j?.query?.pages ?? {}) as { title: string; revisions?: { slots?: { main?: { "*"?: string } } }[] }[]) {
        const w = p.revisions?.[0]?.slots?.main?.["*"] || "";
        const imgs: Record<string, { file: string; text: string }> = {};
        for (const m of w.matchAll(/\|\s*Image(\d+)(_?[A-Za-z]+\d*)?\s*=\s*([^\n]*)/g)) {
          const e = (imgs[m[1]] ??= { file: "", text: "" });
          const val = m[3].replace(/[\u200e\u200f]/g, "").trim();
          if (!m[2]) e.file = val; else if (val) e.text += " " + val;
        }
        const cands: { file: string; artist: string; label: string; textless: boolean }[] = [];
        for (const [n, e] of Object.entries(imgs)) {
          if (n === "1" || !e.file) continue;
          const blob = `${e.file} ${e.text}`;
          const hit = PREFERRED_ARTISTS.find(([, rx]) => rx.test(blob));
          if (hit) cands.push({ file: e.file, artist: hit[0], label: e.text.trim() || e.file, textless: /textless|virgin/i.test(blob) });
        }
        const best = cands.find(c => !c.textless) || cands[0];
        if (best) pick[back[p.title] ?? p.title] = best;
      }
      const files = Object.values(pick).map(x => x.file);
      const url: Record<string, string> = {};
      if (files.length) {
        const ui = `https://${wiki}.fandom.com/api.php?action=query&prop=imageinfo&iiprop=url&format=json&origin=*` +
                   `&titles=${encodeURIComponent(files.map(f => "File:" + f).join("|"))}`;
        const ji = await (await fetch(ui)).json();
        for (const p of Object.values(ji?.query?.pages ?? {}) as { title: string; imageinfo?: { url: string }[] }[])
          if (p.imageinfo?.[0]?.url) url[p.title.replace(/^File:/, "").replace(/_/g, " ")] = p.imageinfo[0].url.split("/revision/")[0];
      }
      for (const pg of chunk) {
        const b = pick[pg];
        const u2 = b ? url[b.file.replace(/_/g, " ")] : "";
        memo[`${wiki}|${pg}`] = b && u2 ? { url: u2, artist: b.artist, label: b.label } : null;
      }
    } catch { /* covers are optional - the regular solicit cover stays */ }
  }
  try { sessionStorage.setItem(SS, JSON.stringify(memo)); } catch { /* private mode */ }
  const out: Record<string, Preferred | null> = {};
  for (const p of pages) out[p] = memo[`${wiki}|${p}`] ?? null;
  return out;
}
