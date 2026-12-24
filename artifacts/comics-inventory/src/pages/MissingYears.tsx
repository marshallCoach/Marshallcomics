// Missing Years (Dec 14, Robert: "a page that zooms in on the missing-year challenge, as efficient as the fast Data Fix
// page"). The tab scrub found books on the catalog tabs (Pulled Covers / Cover Box 2 / Cover Box 3 ...) that never made it
// into the inventory; they can't be added until they have a year. One book at a time:
//   * the Fandom matches load live (Marvel + DC, Vol 1-12 of that issue): cover, year, volume - one tap picks it
//   * or type the year, or mark it "not mine"
//   * "Is it the same book?" for the 12 that match an inventory book except the year
// Answers stay on this device until Export; on the Mac  python3 brb_missing_years.py  turns the export into rows for
// brb_add_intake.py (nothing is written from this page).
import { saveFile } from "@/lib/inbox";
import { useEffect, useMemo, useState } from "react";
import BoxDayTick from "@/components/BoxDayTick";

type Item = { id: string; kind: "year" | "check"; tab: string; title: string; issue: string; publisher?: string; variant?: string; pile?: string;
  tab_year?: string; inv_years?: string; inv_boxes?: string };
type Answer = { id: string; title: string; issue: string; tab: string; variant?: string; publisher?: string;
  year?: string; volume?: string; link?: string; box?: string; skip?: "not-mine" | "same-book" | "box-day"; at: string };
type Cand = { wiki: "marvel" | "dc"; page: string; vol: string; year: string; thumb?: string };

const LS = "brbMissingYears_v1";
const load = (): Record<string, Answer> => { try { return JSON.parse(localStorage.getItem(LS) || "{}"); } catch { return {}; } };
const save = (a: Record<string, Answer>) => { try { localStorage.setItem(LS, JSON.stringify(a)); } catch { /* private mode */ } };

const cleanTitle = (t: string) => t.replace(/\s*\([^)]*\)\s*/g, " ").replace(/\s+/g, " ").trim();
const variantsOf = (t: string) => [...new Set([cleanTitle(t), cleanTitle(t).replace(/ and /g, " & "), cleanTitle(t).replace(/ & /g, " and "),
  cleanTitle(t).replace(/^The /, ""), cleanTitle(t).split(" — ")[0]])].filter(Boolean);

async function candidates(it: Item): Promise<Cand[]> {
  const out: Cand[] = [];
  const n = String(it.issue).replace(/^#/, "").match(/\d+/)?.[0];
  if (!n) return out;
  const wikis: ("marvel" | "dc")[] = /^dc/i.test(it.publisher || "") ? ["dc", "marvel"] : ["marvel", "dc"];
  for (const wiki of wikis) {
    for (const t of variantsOf(it.title)) {
      const titles = Array.from({ length: 12 }, (_, k) => `${t} Vol ${k + 1} ${n}`);
      const u = `https://${wiki}.fandom.com/api.php?action=query&prop=revisions|pageimages&rvprop=content&rvslots=main&piprop=thumbnail&pithumbsize=240` +
                `&redirects=1&format=json&formatversion=2&origin=*&titles=${encodeURIComponent(titles.join("|"))}`;
      try {
        const j = await (await fetch(u)).json();
        for (const p of j?.query?.pages ?? []) {
          if (p.missing) continue;
          const wt: string = p?.revisions?.[0]?.slots?.main?.content || "";
          const y = wt.match(/\|\s*Year\s*=\s*(\d{4})/)?.[1] || "";
          const v = String(p.title).match(/ Vol (\d+) \d+$/)?.[1] || "";
          if (y && v && !out.some(c => c.page === p.title)) out.push({ wiki, page: p.title, vol: v, year: y, thumb: p?.thumbnail?.source });
        }
      } catch { /* offline: manual year still works */ }
    }
    if (out.length) break;          // found on the first wiki - don't mix in the other publisher's namesakes
  }
  return out.sort((a, b) => +b.year - +a.year);
}

export default function MissingYears() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [ans, setAns] = useState<Record<string, Answer>>(load);
  const [i, setI] = useState(0);
  const [cands, setCands] = useState<Cand[] | null>(null);
  const [typed, setTyped] = useState("");
  const [link, setLink] = useState("");
  const [linkMsg, setLinkMsg] = useState("");
  const [box, setBox] = useState("");
  const [showDone, setShowDone] = useState(false);
  useEffect(() => { fetch(`${import.meta.env.BASE_URL}missing_years.json`).then(r => r.json()).then(j => setItems(j.items || [])).catch(() => setItems([])); }, []);
  useEffect(() => { save(ans); }, [ans]);

  const todo = useMemo(() => (items || []).filter(x => showDone || !ans[x.id]), [items, ans, showDone]);
  const cur = todo[Math.min(i, Math.max(0, todo.length - 1))];
  useEffect(() => { setCands(null); setTyped(""); setBox(""); setLink(""); setLinkMsg(""); if (cur?.kind === "year") candidates(cur).then(setCands); }, [cur?.id]);
  const done = (items || []).filter(x => ans[x.id]).length;
  const total = items?.length || 0;

  function answer(a: Partial<Answer>) {
    if (!cur) return;
    setAns(m => ({ ...m, [cur.id]: { id: cur.id, title: cur.title, issue: cur.issue, tab: cur.tab, variant: cur.variant, publisher: cur.publisher,
      box: box.trim() || undefined, ...a, at: new Date().toISOString() } }));
    if (showDone) setI(n => n + 1);
  }
  // Dec 14 (Robert): paste your own Fandom link - its page gives the year + volume (typed year wins if the page has none).
  // The link rides the export; brb_missing_years.py hands it to the Fandom override, which then fills the rest of the book.
  async function useLink() {
    const m = link.trim().match(/^https?:\/\/(marvel|dc)\.fandom\.com\/wiki\/([^?#]+)/i);
    if (!m) { setLinkMsg("Paste a marvel.fandom.com or dc.fandom.com page link"); return; }
    const wiki = m[1].toLowerCase(), page = decodeURIComponent(m[2]).replace(/_/g, " ");
    setLinkMsg("Reading the page…");
    let year = "", vol = page.match(/ Vol (\d+) [\d.]+$/)?.[1] || "";
    try {
      const j = await (await fetch(`https://${wiki}.fandom.com/api.php?action=query&prop=revisions&rvprop=content&rvslots=main&redirects=1&format=json&formatversion=2&origin=*&titles=${encodeURIComponent(page)}`)).json();
      const p = j?.query?.pages?.[0];
      const wt: string = p?.revisions?.[0]?.slots?.main?.content || "";
      year = wt.match(/\|\s*Year[ \t]*=[ \t]*(\d{4})/)?.[1] || "";
      vol = String(p?.title || page).match(/ Vol (\d+) [\d.]+$/)?.[1] || vol;
      if (p?.missing) { setLinkMsg("That page doesn't exist on Fandom - check the link"); return; }
    } catch { /* offline - fall back to the typed year */ }
    if (!year && /^(19|20)\d{2}$/.test(typed)) year = typed;
    if (!year) { setLinkMsg("The page has no year - type the year too, then tap Use link again"); return; }
    answer({ year, volume: vol || undefined, publisher: wiki === "dc" ? "DC" : "Marvel", link: link.trim() });
  }
  function exportAll() {
    const blob = new Blob([JSON.stringify(Object.values(ans), null, 2)], { type: "application/json" });
    void saveFile(blob, `missing-years-${new Date().toISOString().slice(0, 10)}.json`);
  }

  return (
    <div className="my">
      <style>{CSS}</style>
      <header className="my-top">
        <div className="my-eye">Data Fix · Missing years</div>
        <h1>Give these books a year.</h1>
        <p>They're on your catalog tabs but not in the inventory yet - a year is all that's stopping them. Tap the right Fandom match (or type the year), then Export.</p>
        <div className="my-bar"><span style={{ width: `${total ? (100 * done) / total : 0}%` }} /></div>
        <div className="my-meta"><b>{done}</b> of {total} answered
          <button className="my-btn ghost" onClick={() => { setShowDone(s => !s); setI(0); }}>{showDone ? "Hide answered" : "Show answered"}</button>
          <button className="my-btn" onClick={exportAll} disabled={!done}>⬇ Export {done}</button>
        </div>
      </header>

      {items === null ? <div className="my-card">Loading…</div> : !cur ? (
        <div className="my-card my-win">🎉 Every book has an answer. Export, then run the block on your Mac.</div>
      ) : (
        <section className="my-card" key={cur.id}>
          <div className="my-from">{cur.tab}{cur.pile ? ` · ${cur.pile}` : ""} · {Math.min(i, todo.length - 1) + 1} of {todo.length}</div>
          <h2>{cur.title} <span>#{String(cur.issue).replace(/^#/, "")}</span></h2>
          {cur.variant && <div className="my-var">{cur.variant}</div>}
          {ans[cur.id] && <div className="my-had">Answered: {ans[cur.id].skip ? (ans[cur.id].skip === "same-book" ? "same book" : ans[cur.id].skip === "box-day" ? "📦 Box Day" : "not mine") : `${ans[cur.id].year}${ans[cur.id].volume ? ` · Vol ${ans[cur.id].volume}` : ""}`}</div>}

          {cur.kind === "check" ? (
            <>
              <p className="my-q">The tab says <b>{cur.tab_year}</b>; your inventory has this issue from <b>{cur.inv_years}</b> (Box {cur.inv_boxes}). Same book?</p>
              <div className="my-row">
                <button className="my-btn big" onClick={() => answer({ skip: "same-book" })}>✓ Same book - skip it</button>
                <button className="my-btn big ghost" onClick={() => answer({ year: cur.tab_year })}>＋ A second copy - add it ({cur.tab_year})</button>
              </div>
            </>
          ) : (
            <>
              <div className="my-cands">
                {cands === null ? <div className="my-load">Looking on Fandom…</div>
                  : cands.length === 0 ? <div className="my-load">No Fandom page under this name - type the year below.</div>
                  : cands.map(c => (
                    <button key={c.page} className="my-cand" onClick={() => answer({ year: c.year, volume: c.vol, publisher: c.wiki === "dc" ? "DC" : "Marvel",
                      link: `https://${c.wiki}.fandom.com/wiki/${encodeURIComponent(c.page.replace(/ /g, "_"))}` })}>
                      {c.thumb ? <img src={c.thumb} alt="" loading="lazy" /> : <span className="my-noimg">#{cur.issue}</span>}
                      <b>{c.year}</b><span>Vol {c.vol}</span><em>{c.page}</em>
                    </button>
                  ))}
              </div>
              {(() => {
                // Dec 14 (Robert): two links to look it up yourself - the wiki page we'd guess, and a search on the words the tab uses
                const wiki = /^dc/i.test(cur.publisher || "") ? "dc" : "marvel";
                const n = String(cur.issue).replace(/^#/, "");
                const guess = `${cleanTitle(cur.title)} Vol 1 ${n.match(/[\d.]+/)?.[0] || n}`;
                const words = [cur.title, cur.variant, `#${n}`].filter(Boolean).join(" ").replace(/[()]/g, " ").replace(/\s+/g, " ").trim();
                return (
                  <div className="my-links">
                    <a href={`https://${wiki}.fandom.com/wiki/${encodeURIComponent(guess.replace(/ /g, "_"))}`} target="_blank" rel="noopener noreferrer"
                      title="The Fandom page this book would have if it's Vol 1 - change the Vol number in the address if it isn't">🔮 Fandom guess: {guess} ↗</a>
                    <a href={`https://${wiki}.fandom.com/wiki/Special:Search?query=${encodeURIComponent(words)}&scope=internal&navigationSearch=true`} target="_blank" rel="noopener noreferrer"
                      title="Searches the wiki for the exact words on your tab">🔎 Search Fandom for "{words}" ↗</a>
                  </div>
                );
              })()}
              <div className="my-row">
                <input className="my-in" inputMode="numeric" maxLength={4} placeholder="Year" value={typed} onChange={e => setTyped(e.target.value.replace(/\D/g, ""))}
                  onKeyDown={e => { if (e.key === "Enter" && /^\d{4}$/.test(typed)) answer({ year: typed }); }} aria-label="Year" />
                <button className="my-btn" disabled={!/^(19|20)\d{2}$/.test(typed)} onClick={() => answer({ year: typed })}>Save year</button>
                <button className="my-btn ghost" onClick={() => answer({ skip: "not-mine" })}>Not mine / sold</button>
              </div>
              <div className="my-row">
                <input className="my-in my-link" placeholder="…or paste your own Fandom link" value={link} onChange={e => { setLink(e.target.value); setLinkMsg(""); }}
                  onKeyDown={e => { if (e.key === "Enter") useLink(); }} aria-label="Fandom link" />
                <button className="my-btn" disabled={!link.trim()} onClick={useLink}>Use link</button>
              </div>
              {linkMsg && <div className="my-load">{linkMsg}</div>}
            </>
          )}
          <div className="my-row my-boxrow">
            <input className="my-in" placeholder="Box (optional - blank = UNKNOWN)" value={box} onChange={e => setBox(e.target.value)} aria-label="Box" />
          </div>
          <BoxDayTick key={cur.id} comic={{ Title: cur.title, Issue: cur.issue, Box: box.trim() }} problem="no-year" page="Missing years"
            why="no year - read it off the indicia" onDone={() => answer({ skip: "box-day" })} />
          <div className="my-nav">
            <button className="my-btn ghost" disabled={i === 0} onClick={() => setI(n => Math.max(0, n - 1))}>← Back</button>
            <button className="my-btn ghost" onClick={() => setI(n => Math.min(todo.length - 1, n + 1))}>Skip for now →</button>
          </div>
        </section>
      )}
    </div>
  );
}

const CSS = `
.my{max-width:880px;margin:0 auto;padding:22px 16px 80px;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Segoe UI",Roboto,sans-serif;color:#1d1d1f}
.my-top h1{font-size:clamp(1.6rem,4vw,2.3rem);letter-spacing:-.02em;margin:4px 0 6px}
.my-top p{color:#6e6e73;margin:0 0 12px;max-width:620px}
.my-eye{font-size:.72rem;font-weight:700;letter-spacing:.16em;text-transform:uppercase;color:#a8862b}
.my-bar{height:8px;border-radius:999px;background:#ececf0;overflow:hidden}.my-bar span{display:block;height:100%;background:linear-gradient(90deg,#e9c46a,#b8860b);transition:width .4s}
.my-meta{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin:10px 0 18px;font-size:.9rem;color:#6e6e73}.my-meta b{color:#1d1d1f}
.my-card{background:#fff;border-radius:22px;padding:20px;box-shadow:0 10px 34px rgba(0,0,0,.07);border:1px solid rgba(0,0,0,.05)}
.my-win{font-size:1.1rem;text-align:center;padding:40px 20px}
.my-from{font-size:.78rem;color:#86868b}
.my-card h2{font-size:1.6rem;margin:4px 0 2px;letter-spacing:-.01em;overflow-wrap:anywhere}.my-card h2 span{color:#a8862b}
.my-var{font-size:.9rem;color:#6e6e73}
.my-had{display:inline-block;margin-top:6px;font-size:.78rem;font-weight:700;background:#ecfdf5;color:#047857;border-radius:999px;padding:3px 10px}
.my-q{font-size:.95rem;line-height:1.5}
.my-cands{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:12px;margin:14px 0}
.my-cand{all:unset;cursor:pointer;display:flex;flex-direction:column;gap:3px;padding:8px;border-radius:14px;background:#fafaf7;box-shadow:0 0 0 1px rgba(0,0,0,.06);min-width:0}
.my-cand:hover{box-shadow:0 0 0 2px #b8860b}
.my-cand img,.my-noimg{width:100%;aspect-ratio:2/3;object-fit:contain;border-radius:8px;background:#ececf0;display:flex;align-items:center;justify-content:center;color:#86868b;font-weight:800}
.my-cand b{font-size:1.1rem}.my-cand span{font-size:.78rem;color:#6e6e73}.my-cand em{font-style:normal;font-size:.7rem;color:#86868b;overflow-wrap:anywhere}
.my-link{flex:1 1 240px;min-width:0}
.my-links{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 12px}.my-links a{font-size:.82rem;font-weight:600;padding:6px 11px;border-radius:999px;background:#eef3ff;color:#1d4ed8;text-decoration:none;overflow-wrap:anywhere;max-width:100%}.my-links a:hover{background:#dbe6ff}
.my-load{color:#86868b;font-size:.9rem;padding:10px 0}
.my-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:10px}
.my-in{font:inherit;padding:10px 14px;border-radius:12px;border:1px solid rgba(0,0,0,.12);min-width:0;flex:1 1 120px;max-width:260px}
.my-boxrow .my-in{max-width:340px}
.my-btn{border:none;border-radius:999px;padding:10px 16px;font:inherit;font-weight:700;font-size:.88rem;cursor:pointer;background:#1d1d1f;color:#fff}
.my-btn.ghost{background:rgba(0,0,0,.06);color:#1d1d1f}
.my-btn.big{padding:12px 18px}
.my-btn:disabled{opacity:.4;cursor:default}
.my-nav{display:flex;justify-content:space-between;gap:8px;margin-top:18px;flex-wrap:wrap}
`;
