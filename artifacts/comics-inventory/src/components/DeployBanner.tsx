// "Updated this deploy" (Dec 4) — the new homepage's version of the classic home's LATEST UPDATE
// banner. Appears after EVERY deploy (keyed to the build's git sha), closes with ×, and stays
// closed only until the next deploy. Numbers compare with the previous deploy this browser saw.
import { useEffect, useMemo, useState } from "react";
import { coverUrlSync, coversReady, hasVariantCover } from "@/components/CoverImage";
import { dataFixCounts } from "@/lib/problems";
import { DATA } from "@/data/data";
import { BUILD_STAMP, deployPrev, Trend } from "@/lib/trend";
import { realBoxCount } from "@/lib/boxes";

const SHA = (typeof __GIT_SHA__ !== "undefined" && __GIT_SHA__) ? __GIT_SHA__ : "";
const COMMIT = (typeof __GIT_COMMIT__ !== "undefined" && __GIT_COMMIT__) ? __GIT_COMMIT__ : "";
const DEPLOY_ID = SHA || BUILD_STAMP;
const CLOSED_KEY = "mc_update_banner_closed";            // same key the classic home uses
const comics = DATA.comics;
const BASE = import.meta.env.BASE_URL?.replace(/\/$/, "") ?? "";

const bad = /^(n\/a|unknown|\?|tbd|none)$/i;
const filled = (k: string) => comics.reduce((n, c) => { const v = String((c as unknown as Record<string, unknown>)[k] ?? "").trim(); return n + (v && !bad.test(v) ? 1 : 0); }, 0);
const yes = (v?: string) => String(v || "").toUpperCase() === "YES";

function when(): string {
  const d = new Date(BUILD_STAMP);
  return isNaN(+d) ? String(BUILD_STAMP) : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
// pipeline runs all share one commit subject — say what they are in plain words
function headline(): string {
  if (!COMMIT) return "Data refresh";
  if (/^brb_all|^brb\.py|full enrichment pipeline|^regen|generated files/i.test(COMMIT)) return "Data refresh from the pipeline (covers, credits, dates, arcs)";
  return COMMIT.replace(/\s*Co-Authored-By:.*$/i, "");
}

export default function DeployBanner() {
  const [closed, setClosed] = useState(() => { try { return localStorage.getItem(CLOSED_KEY) === DEPLOY_ID; } catch { return false; } });
  const now = useMemo(() => ({
    comics: comics.length,
    boxes: realBoxCount(DATA.boxes),
    keys: comics.filter(c => yes(c.Key)).length,
    signed: comics.filter(c => yes(c.Signed)).length,
    writers: filled("Writer"),
    pubdates: filled("Pub_Date"),
    arcBooks: filled("Story_Arc"),
  }), []);
  const prev = useMemo(() => deployPrev(now), [now]);
  // Dec 6: two async numbers - books still on Data Fix, and real covers vs placeholders/blanks.
  const [late, setLate] = useState<{ df: number; cov: number; covPct: number; prev: Record<string, number> } | null>(null);
  useEffect(() => {
    let on = true;
    (async () => {
      try {
        await coversReady();
        const cov = comics.filter(c => coverUrlSync(c as never) != null).length;
        const covPct = Math.floor((1000 * cov) / Math.max(1, comics.length)) / 10;
        const df = (await dataFixCounts(comics as never, BASE, c => coverUrlSync(c as never), coversReady, c => hasVariantCover(c as never))).remaining;
        const p = deployPrev({ dfBooks: df, coverPct: covPct });
        if (on) setLate({ df, cov, covPct, prev: p });
      } catch { /* optional */ }
    })();
    return () => { on = false; };
  }, []);
  if (closed) return null;
  const close = () => { try { localStorage.setItem(CLOSED_KEY, DEPLOY_ID); } catch { /* private mode */ } setClosed(true); };
  const pct = (n: number) => `${Math.floor((1000 * n) / Math.max(1, now.comics)) / 10}%`;
  const chips: [string, number, number | undefined, string?][] = [
    ["Comics", now.comics, prev.comics],
    ["Keys", now.keys, prev.keys],
    ["Signed", now.signed, prev.signed],
    ["Boxes", now.boxes, prev.boxes],
    ["Writers filled", now.writers, prev.writers, pct(now.writers)],
    ["Pub dates", now.pubdates, prev.pubdates, pct(now.pubdates)],
    ["Story arcs", now.arcBooks, prev.arcBooks, pct(now.arcBooks)],
  ];
  // Dec 15: nothing moved since the last deploy (or no earlier snapshot to compare) -> hide the banner
  const moved = (n: number, p?: number) => p !== undefined && p !== null && !Number.isNaN(p) && n !== p;
  const anyMoved = chips.some(([, n, p]) => moved(n, p))
    || (!!late && (moved(late.df, late.prev.dfBooks) || moved(late.covPct, late.prev.coverPct)));
  if (!anyMoved) return null;
  return (
    <section className="db" role="status" aria-label="Updated this deploy">
      <style>{CSS}</style>
      <button className="db-x" onClick={close} aria-label="Close until the next deploy" title="Close — comes back after the next deploy">×</button>
      <div className="db-hd"><span className="db-k">✨ Updated this deploy</span><span className="db-when">{when()}{SHA ? ` · ${SHA}` : ""}</span></div>
      <div className="db-what">{headline()}</div>
      <div className="db-chips">
        {chips.map(([label, n, p, extra]) => (
          <span key={label} className="db-chip"><b>{extra ?? n.toLocaleString()}</b> {label} <Trend now={n} prev={p} /></span>
        ))}
        {late && <>
          <span className="db-chip" title="Books with at least one open Data Fix problem (fewer is better)">
            <b>{late.df.toLocaleString()}</b> books to Data Fix <Trend now={late.df} prev={late.prev.dfBooks} goodUp={false} /></span>
          <span className="db-chip" title={`${late.cov.toLocaleString()} of ${comics.length.toLocaleString()} books show a real cover; the rest show a placeholder`}>
            <b>{late.covPct}%</b> real covers · {(comics.length - late.cov).toLocaleString()} placeholders <Trend now={late.covPct} prev={late.prev.coverPct} /></span>
        </>}
      </div>
    </section>
  );
}

const CSS = `
.db{position:relative;margin:0 0 18px;padding:14px 44px 14px 16px;border-radius:16px;background:linear-gradient(135deg,#fff7d6,#f1fff0);border:1px solid rgba(0,0,0,.06);box-shadow:0 6px 22px rgba(0,0,0,.05);animation:dbIn .5s ease both}
.db-x{position:absolute;top:8px;right:10px;width:30px;height:30px;border-radius:999px;border:0;background:rgba(0,0,0,.06);color:#1d1d1f;font-size:1.2rem;line-height:1;cursor:pointer}
.db-x:hover{background:rgba(0,0,0,.12)}
.db-hd{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:baseline}
.db-k{font-weight:800;font-size:.78rem;letter-spacing:.14em;text-transform:uppercase;color:#b45309}
.db-when{font-size:.78rem;color:#6e6e73}
.db-what{font-weight:700;color:#1d1d1f;margin:6px 0 10px;overflow-wrap:anywhere}
.db-chips{display:flex;flex-wrap:wrap;gap:6px}
.db-chip{font-size:.8rem;background:#fff;border:1px solid rgba(0,0,0,.07);border-radius:999px;padding:4px 10px;color:#3a3a3c}
.db-chip b{color:#1d1d1f}
@keyframes dbIn{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:none}}
`;
