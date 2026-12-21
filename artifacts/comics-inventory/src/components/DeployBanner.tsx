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
// Dec 21 (Robert): "very mechanical" - say what changed the way a person would, warmly, biggest news first.
const n = (x: number) => x.toLocaleString();
const s_ = (x: number, one: string, many: string) => (Math.abs(x) === 1 ? one : many);
const CHEERS = ["Look at that progress, bud.", "Every one of these is a book you never have to think about again.",
  "Quietly brilliant work.", "That's the good, steady kind of progress.", "Your collection is getting more honest by the day."];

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
  const d = (now_: number, p?: number) => (moved(now_, p) ? now_ - (p as number) : 0);
  const news: string[] = [];
  const dc = d(now.comics, prev.comics), dk = d(now.keys, prev.keys), ds = d(now.signed, prev.signed);
  const dw = d(now.writers, prev.writers), dp = d(now.pubdates, prev.pubdates), da = d(now.arcBooks, prev.arcBooks);
  if (dc > 0) news.push(`${n(dc)} new ${s_(dc, "book", "books")} joined the collection`);
  if (dc < 0) news.push(`${n(-dc)} ${s_(dc, "duplicate row was", "duplicate rows were")} tidied away`);
  if (late && moved(late.df, late.prev.dfBooks)) {
    const x = late.df - late.prev.dfBooks;
    news.push(x < 0 ? `Data Fix is ${n(-x)} ${s_(x, "book", "books")} lighter – ${n(late.df)} to go` : `${n(x)} ${s_(x, "book", "books")} landed on Data Fix to check`);
  }
  if (dw > 0) news.push(`${n(dw)} more ${s_(dw, "book knows its", "books know their")} writer`);
  if (dp > 0) news.push(`${n(dp)} more ${s_(dp, "book has", "books have")} a publication date`);
  if (da > 0) news.push(`${n(da)} more ${s_(da, "book sits", "books sit")} in a story arc`);
  if (late && moved(late.covPct, late.prev.coverPct) && late.covPct > late.prev.coverPct) news.push(`covers are now ${late.covPct}% complete`);
  if (dk > 0) news.push(`${n(dk)} new ${s_(dk, "key", "keys")} spotted`);
  if (ds > 0) news.push(`${n(ds)} more signed ${s_(ds, "book", "books")}`);
  const cheer = CHEERS[(DEPLOY_ID.length + now.comics) % CHEERS.length];
  return (
    <section className="db" role="status" aria-label="Updated this deploy">
      <style>{CSS}</style>
      <button className="db-x" onClick={close} aria-label="Close until the next deploy" title="Close — comes back after the next deploy">×</button>
      <div className="db-hd"><span className="db-k">💛 Since you last looked</span><span className="db-when">{when()}</span></div>
      <div className="db-what">{news.length ? <>{news.slice(0, 3).map((x, i) => <span key={x}>{i ? " · " : ""}{i ? x : x[0].toUpperCase() + x.slice(1)}</span>)}.</> : "A fresh update landed."} <span className="db-cheer">{cheer}</span></div>
      {news.length > 3 && <div className="db-more">Also: {news.slice(3).join(" · ")}.</div>}
      <details className="db-det"><summary>All the numbers</summary>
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
      </details>
    </section>
  );
}

const CSS = `
.db{position:relative;margin:6px 0 22px;padding:14px 44px 14px 16px;border-radius:16px;background:linear-gradient(135deg,#fff7d6,#f1fff0);border:1px solid rgba(0,0,0,.06);box-shadow:0 6px 22px rgba(0,0,0,.05);animation:dbIn .5s ease both}
.db-x{position:absolute;top:8px;right:10px;width:30px;height:30px;border-radius:999px;border:0;background:rgba(0,0,0,.06);color:#1d1d1f;font-size:1.2rem;line-height:1;cursor:pointer}
.db-x:hover{background:rgba(0,0,0,.12)}
.db-hd{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:baseline}
.db-k{font-weight:800;font-size:.78rem;letter-spacing:.14em;text-transform:uppercase;color:#b45309}
.db-when{font-size:.78rem;color:#6e6e73}
.db-what{font-weight:700;color:#1d1d1f;margin:6px 0 10px;overflow-wrap:anywhere}
.db-cheer{font-weight:500;color:#6e6e73}
.db-more{font-size:.84rem;color:#3a3a3c;margin:-4px 0 8px;overflow-wrap:anywhere}
.db-det summary{font-size:.78rem;color:#6e6e73;cursor:pointer;margin-bottom:6px}
.db-chips{display:flex;flex-wrap:wrap;gap:6px}
.db-chip{font-size:.8rem;background:#fff;border:1px solid rgba(0,0,0,.07);border-radius:999px;padding:4px 10px;color:#3a3a3c}
.db-chip b{color:#1d1d1f}
@keyframes dbIn{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:none}}
`;
