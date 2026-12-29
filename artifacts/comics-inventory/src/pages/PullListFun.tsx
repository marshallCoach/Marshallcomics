// Pull List redesign (Nov 30): Home-beta styling, a rotating "did you know" strip and per-card
// notes. Every fact is computed from the inventory / pull data on the page — nothing invented.
import { useEffect, useState } from "react";
import { ebayHeadline } from "@/utils/ebay";
import type { CurrentRun } from "@/lib/pullTitles";

type S = { title: string; publisher: string; cadence: string; type: string };
type Row = CurrentRun["issues"][number]["comic"];
type Coming = { s: { title: string }; kind: string; x: { issue: string; month: string } | null; next: string };

const money = (n: number) => "$" + (n >= 100 ? Math.round(n).toLocaleString() : n.toFixed(2).replace(/\.00$/, ""));
const firstNum = (s?: string) => { const m = String(s ?? "").match(/\$?(\d+(?:\.\d+)?)/); return m ? parseFloat(m[1]) : 0; };
export const bookValue = (c: Row) => {
  const e = ebayHeadline(c as { eBay_Median?: number | null; eBay_Avg?: number | null });
  return e != null && e > 0 ? e : firstNum((c as { Value_NM?: string }).Value_NM);
};
const isKey = (c: Row) => String((c as { Key?: string }).Key || "").toUpperCase() === "YES";
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso: string) => { const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? `${MON[+m[2] - 1]} ${+m[3]}` : ""; };
export const isoDay = day;

export type Fact = { icon: string; text: string; hint?: string };

export function buildFacts(series: S[], runs: Record<string, CurrentRun | null>, coming: Coming[], finished: number, month: string): Fact[] {
  const f: Fact[] = [];
  const withRun = series.map(s => ({ s, r: runs[s.title] })).filter((x): x is { s: S; r: CurrentRun } => !!x.r);
  if (withRun.length) {
    const longest = withRun.reduce((a, b) => (b.r.issues.length > a.r.issues.length ? b : a));
    f.push({ icon: "📚", text: `Your longest current run: ${longest.s.title} — ${longest.r.issues.length} issues of Vol ${longest.r.volume} in the boxes.` });
    const clean = withRun.filter(x => !x.r.gaps.length && x.r.issues.length >= 5).sort((a, b) => b.r.issues.length - a.r.issues.length)[0];
    if (clean) f.push({ icon: "✅", text: `${clean.s.title} is gap-free: #${clean.r.issues[0].issue} to #${clean.r.issues[clean.r.issues.length - 1].issue}, every issue in hand.` });
    const books = withRun.flatMap(x => x.r.issues.map(i => ({ t: x.s.title, i })));
    const keys = books.filter(b => isKey(b.i.comic));
    if (keys.length) {
      const top = keys.sort((a, b) => bookValue(b.i.comic) - bookValue(a.i.comic))[0];
      f.push({ icon: "🔑", text: `${keys.length} key issue${keys.length > 1 ? "s" : ""} hiding in your current runs — the pick: ${top.t} #${top.i.issue}.` });
    }
    const best = [...books].sort((a, b) => bookValue(b.i.comic) - bookValue(a.i.comic))[0];
    if (best && bookValue(best.i.comic) > 0)
      f.push({ icon: "💎", text: `Most valuable book from your pull: ${best.t} #${best.i.issue} at about ${money(bookValue(best.i.comic))}.`, hint: "eBay median where priced, else the sheet's NM value" });
    const boxN: Record<string, number> = {};
    for (const b of books) for (const bx of b.i.boxes) boxN[bx] = (boxN[bx] || 0) + 1;
    const topBox = Object.entries(boxN).sort((a, b) => b[1] - a[1])[0];
    if (topBox) f.push({ icon: "📦", text: `Box ${topBox[0]} is pull-list HQ — ${topBox[1]} of your current-run books live there.` });
    const vet = withRun.filter(x => x.r.yearFrom).sort((a, b) => a.r.yearFrom - b.r.yearFrom)[0];
    if (vet) f.push({ icon: "🏛", text: `The veteran: ${vet.s.title} Vol ${vet.r.volume} started in ${vet.r.yearFrom} and you're still reading it.` });
    const added = books.map(b => ({ b, d: Date.parse(String((b.i.comic as { Date_Added?: string }).Date_Added || "")) })).filter(x => Number.isFinite(x.d)).sort((a, b) => b.d - a.d)[0];
    if (added) f.push({ icon: "🆕", text: `Latest pull book into the boxes: ${added.b.t} #${added.b.i.issue} (${new Date(added.d).toLocaleDateString(undefined, { month: "short", day: "numeric" })}).` });
  }
  const dated = coming.filter(c => c.kind === "sol" && c.x && /^\d{4}-\d{2}-\d{2}$/.test(c.x.month));
  if (dated.length) {
    const byDay: Record<string, number> = {};
    for (const c of dated) byDay[c.x!.month] = (byDay[c.x!.month] || 0) + 1;
    const big = Object.entries(byDay).sort((a, b) => b[1] - a[1])[0];
    f.push({ icon: "📅", text: `${day(big[0])} is the big shop: ${big[1]} of your books land that Wednesday.` });
  }
  const sol = coming.filter(c => c.kind === "sol").length;
  if (sol) f.push({ icon: "🗓", text: `${sol} of your ${series.length} active titles have a ${month.split(" ")[0]} issue solicited.` });
  const pubs: Record<string, number> = {};
  for (const s of series) { const p = /marvel/i.test(s.publisher) ? "Marvel" : /^dc/i.test(s.publisher) ? "DC" : /image|skybound/i.test(s.publisher) ? "Image" : "Other"; pubs[p] = (pubs[p] || 0) + 1; }
  const lead = Object.entries(pubs).sort((a, b) => b[1] - a[1])[0];
  if (lead) f.push({ icon: "🏆", text: `${lead[0]} leads your pull with ${lead[1]} titles (${Object.entries(pubs).map(([p, n]) => `${p} ${n}`).join(" · ")}).` });
  const fresh = series.filter(s => s.cadence === "new").length;
  if (fresh) f.push({ icon: "🌱", text: `${fresh} brand-new series joined the pull — fresh #1 energy.` });
  if (finished) f.push({ icon: "🏁", text: `${finished} series finished or dropped — runs you saw through to a decision.` });
  return f;
}

export function FactStrip({ facts }: { facts: Fact[] }) {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused || facts.length < 2) return;
    const t = setInterval(() => setI(n => (n + 1) % facts.length), 6500);
    return () => clearInterval(t);
  }, [paused, facts.length]);
  if (!facts.length) return null;
  const f = facts[i % facts.length];
  return (
    <div className="pl-fact" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
      <span className="pl-fact-eyebrow">Did you know</span>
      <div className="pl-fact-body" key={i}>
        <span className="pl-fact-icon">{f.icon}</span>
        <span className="pl-fact-text">{f.text}{f.hint && <span className="pl-fact-hint"> · {f.hint}</span>}</span>
      </div>
      <div className="pl-fact-nav">
        <span className="pl-dots">{facts.map((_, k) => <button key={k} className={k === i % facts.length ? "on" : ""} aria-label={`Fact ${k + 1}`} onClick={() => setI(k)} />)}</span>
        <button className="pl-fact-next" onClick={() => setI(n => (n + 1) % facts.length)}>Next ↻</button>
      </div>
    </div>
  );
}

// Small, true notes for a title card.
export function cardNotes(run: CurrentRun | null, nextDate: string): { cls: string; text: string; title?: string }[] {
  const out: { cls: string; text: string; title?: string }[] = [];
  if (!run) return out;
  const keys = run.issues.filter(i => isKey(i.comic));
  if (keys.length) out.push({ cls: "key", text: `🔑 ${keys.length === 1 ? "Key #" + keys[0].issue : keys.length + " keys"}`, title: keys.map(k => "#" + k.issue).join(", ") });
  if (!run.gaps.length && run.issues.length >= 3) out.push({ cls: "ok", text: "✅ No gaps" });
  else if (run.gaps.length && run.gaps.length <= 25) out.push({ cls: "gap", text: `🧩 ${run.gaps.length} missing`, title: run.gaps.map(g => "#" + g).join(", ") });
  const top = [...run.issues].sort((a, b) => bookValue(b.comic) - bookValue(a.comic))[0];
  if (top && bookValue(top.comic) >= 10) out.push({ cls: "val", text: `⭐ #${top.issue} ~${money(bookValue(top.comic))}`, title: "Top book in this run (eBay median, else sheet NM)" });
  if (nextDate) out.push({ cls: "date", text: `📅 ${nextDate}` });
  return out;
}

export const PL_CSS = `
.pl{max-width:calc(1160px + var(--wide, 0px));margin:0 auto;padding:24px 16px 90px;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Segoe UI",Roboto,sans-serif;color:#1d1d1f}
.pl-hero{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:20px;background:linear-gradient(155deg,#fff 0%,#fff3ec 55%,#f4efff 100%);border:1px solid rgba(0,0,0,.05);border-radius:24px;padding:24px;box-shadow:0 1px 2px rgba(0,0,0,.04),0 12px 34px rgba(0,0,0,.07);margin-bottom:16px;animation:pl-rise .5s cubic-bezier(.2,.8,.2,1) both}
.pl-hero-text{min-width:0;display:flex;flex-direction:column;gap:8px}
.pl-eyebrow{font-size:.74rem;font-weight:700;letter-spacing:.09em;text-transform:uppercase;color:#86868b;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.pl-live{color:#16a34a}.pl-live.off{color:#86868b}
.pl-h1{font-size:clamp(1.9rem,4.4vw,2.8rem);font-weight:700;letter-spacing:-.02em;line-height:1.04;margin:0}
.pl-h1 em{font-style:normal;background:linear-gradient(90deg,#c8102e,#7c3aed);-webkit-background-clip:text;background-clip:text;color:transparent}
.pl-lede{margin:0;color:#6e6e73;font-size:1rem;line-height:1.5}
.pl-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:auto;padding-top:6px}
.pl-btn{border:none;border-radius:999px;padding:8px 16px;font:inherit;font-weight:600;font-size:.86rem;cursor:pointer;transition:transform .15s,box-shadow .15s,background .15s;background:rgba(0,0,0,.05);color:#1d1d1f}
.pl-btn:hover{background:rgba(0,0,0,.09)}.pl-btn:active{transform:scale(.97)}
.pl-btn.primary{background:#1d1d1f;color:#fff}.pl-btn.primary:hover{background:#000;box-shadow:0 6px 16px rgba(0,0,0,.18)}
.pl-tiles{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;min-width:0;align-content:start}
.pl-tile{background:#fff;border:1px solid rgba(0,0,0,.06);border-radius:16px;padding:12px 14px;text-align:left;font:inherit;color:inherit;min-width:0;transition:transform .15s,box-shadow .15s,border-color .15s}
button.pl-tile{cursor:pointer}button.pl-tile:hover{transform:translateY(-2px);box-shadow:0 8px 20px rgba(0,0,0,.08)}
.pl-tile.on{border-color:#1d1d1f;box-shadow:0 0 0 2px #1d1d1f inset}
.pl-tile.dark{background:#1d1d1f;color:#fff;border:none}.pl-tile.dark .pl-tile-l{color:#d2d2d7}
.pl-tile-n{font-size:1.7rem;font-weight:800;letter-spacing:-.02em;line-height:1;font-variant-numeric:tabular-nums}
.pl-tile-l{font-size:.78rem;color:#6e6e73;margin-top:4px;line-height:1.3}.pl-tile-l b{color:inherit}
.pl-fact{display:flex;align-items:center;gap:14px;flex-wrap:wrap;background:#1d1d1f;color:#f5f5f7;border-radius:18px;padding:12px 16px;margin-bottom:16px;min-height:52px}
/* Dec 1: fixed height so a longer fact (or the first one arriving) never pushes the page down */
.pl-fact{min-height:76px;box-sizing:border-box}
.pl-fact-text{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
@media (max-width:640px){.pl-fact{min-height:118px}}
.pl-hold{background:linear-gradient(90deg,#ececf0 0%,#f5f5f7 50%,#ececf0 100%);background-size:200% 100%;animation:pl-shim 1.4s linear infinite}
.pl-hold-list{min-height:70vh;border-radius:18px;display:flex;align-items:flex-start;justify-content:center;padding-top:40px;color:#86868b;font-size:.9rem}
.pl-coming-hold{background:linear-gradient(160deg,#fff 0%,#f6f3ff 100%);border:1px solid #e4defc;border-radius:18px;padding:14px 16px 16px;margin-bottom:22px}
.pl-coming-hold-t{display:block;font-size:.72rem;font-weight:700;letter-spacing:.09em;text-transform:uppercase;color:#7c6fd6;margin-bottom:12px}
.pl-coming-hold-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(88px,1fr));gap:10px}
.pl-coming-hold-grid span{aspect-ratio:2/3;margin-bottom:48px;border-radius:10px;background:linear-gradient(90deg,#ececf0 0%,#f5f5f7 50%,#ececf0 100%);background-size:200% 100%;animation:pl-shim 1.4s linear infinite}
@keyframes pl-shim{from{background-position:200% 0}to{background-position:-200% 0}}
.pl-sync{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:0 0 12px;padding:9px 14px;border-radius:14px;
  background:#1d1d1f;color:#fff;font-size:.85rem;font-weight:600;box-shadow:0 6px 18px rgba(0,0,0,.18)}
.pl-sync em{font-style:normal;font-weight:500;color:#a1a1aa}
.pl-sync.ok{background:#15803d}
.pl-sync.err{background:#b91c1c}
.pl-sync button{border:none;background:rgba(255,255,255,.18);color:#fff;border-radius:999px;padding:4px 12px;font:inherit;font-size:.8rem;cursor:pointer}
.pl-spin{width:14px;height:14px;border-radius:50%;border:2px solid rgba(255,255,255,.3);border-top-color:#fff;animation:pl-rot .8s linear infinite;flex-shrink:0}
@keyframes pl-rot{to{transform:rotate(360deg)}}
.pl-mpick{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.pl-mpick button{border:1px solid #d9d2ff;background:#fff;color:#5b4fc8;border-radius:999px;padding:5px 12px;font:inherit;font-size:.8rem;font-weight:700;cursor:pointer}
.pl-mpick button.on{background:#5b4fc8;border-color:#5b4fc8;color:#fff}
.pl-fact-eyebrow{font-size:.68rem;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:#f5c542;flex-shrink:0}
.pl-fact-body{flex:1 1 260px;min-width:0;display:flex;gap:10px;align-items:center;animation:pl-fade .45s ease both}
.pl-fact-icon{font-size:1.35rem;flex-shrink:0}.pl-fact-text{font-size:.95rem;line-height:1.4;overflow-wrap:anywhere}.pl-fact-hint{color:#a1a1a6;font-size:.8rem}
.pl-fact-nav{display:flex;gap:10px;align-items:center;margin-left:auto}
.pl-dots{display:flex;gap:4px}.pl-dots button{width:6px;height:6px;border-radius:50%;border:none;padding:0;background:#48484a;cursor:pointer}.pl-dots button.on{background:#f5c542;width:16px;border-radius:3px}
.pl-fact-next{border:1px solid #48484a;background:none;color:#f5f5f7;border-radius:999px;padding:3px 10px;font:inherit;font-size:.76rem;cursor:pointer}
.pl-bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;background:#fff;border:1px solid rgba(0,0,0,.06);border-radius:16px;padding:8px;margin:0 0 18px;box-shadow:0 1px 2px rgba(0,0,0,.03)}
.pl-search{flex:1 1 180px;min-width:0;border:none;background:#f5f5f7;border-radius:999px;padding:8px 14px;font:inherit;font-size:.88rem;outline:none}
.pl-seg{display:flex;background:#f5f5f7;border-radius:999px;padding:3px;gap:2px;flex-wrap:wrap}
.pl-seg button{border:none;background:none;border-radius:999px;padding:5px 11px;font:inherit;font-size:.8rem;font-weight:600;color:#6e6e73;cursor:pointer}
.pl-seg button.on{background:#fff;color:#1d1d1f;box-shadow:0 1px 3px rgba(0,0,0,.12)}
.pl-sel{border:none;background:#f5f5f7;border-radius:999px;padding:7px 12px;font:inherit;font-size:.8rem;font-weight:600;color:#3a3a3c;cursor:pointer;max-width:100%}
.pl-sec{display:flex;align-items:baseline;gap:10px;margin:26px 0 12px}
.pl-sec h3{margin:0;font-size:1.25rem;font-weight:700;letter-spacing:-.01em}
.pl-sec .n{font-size:.8rem;color:#86868b}.pl-sec .line{flex:1;height:1px;background:rgba(0,0,0,.08)}
.pl-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,250px),1fr));gap:16px}   /* Dec 28: 210x315 covers (were 140x210) */
.pl-card{background:#fff;border-radius:18px;border:1px solid rgba(0,0,0,.06);box-shadow:0 1px 2px rgba(0,0,0,.04),0 6px 18px rgba(0,0,0,.05);overflow:hidden;display:flex;flex-direction:column;position:relative;transition:transform .2s cubic-bezier(.2,.8,.2,1),box-shadow .2s;animation:pl-rise .45s cubic-bezier(.2,.8,.2,1) both}
.pl-card:hover{transform:translateY(-3px);box-shadow:0 2px 4px rgba(0,0,0,.05),0 14px 30px rgba(0,0,0,.10)}
.pl-card-top{padding:14px 14px 10px;display:flex;flex-direction:column;gap:9px;cursor:pointer}
.pl-cover{position:relative;align-self:center;border-radius:10px;padding:10px 0 4px;width:100%;display:flex;justify-content:center;background:radial-gradient(ellipse at 50% 60%,var(--glow,#eee) 0%,transparent 70%)}
.pl-cover img,.pl-cover>div{box-shadow:0 10px 22px rgba(0,0,0,.22);transition:transform .3s cubic-bezier(.2,.8,.2,1)}
.pl-card:hover .pl-cover img,.pl-card:hover .pl-cover>div{transform:translateY(-3px) rotate(-.8deg)}
.pl-ribbon{position:absolute;top:8px;left:-4px;font-size:.62rem;font-weight:800;letter-spacing:.1em;padding:3px 9px;border-radius:0 6px 6px 0;color:#3b2a00;background:linear-gradient(135deg,#f5c542,#d4a017);box-shadow:0 3px 8px rgba(180,130,0,.3)}
.pl-ribbon.mini{background:linear-gradient(135deg,#c4b5fd,#7c3aed);color:#fff}
.pl-chips{display:flex;gap:4px;flex-wrap:wrap}
.pl-chip{font-size:.66rem;font-weight:700;letter-spacing:.05em;padding:2px 8px;border-radius:999px;background:#f2f2f4;color:#3a3a3c}
.pl-title{font-size:1rem;font-weight:700;line-height:1.2;letter-spacing:-.01em;overflow-wrap:anywhere}
.pl-run{font-size:.78rem;color:#1d6fa4;font-weight:600}.pl-run.none{color:#86868b;font-weight:500}
.pl-notes{display:flex;gap:4px;flex-wrap:wrap}
.pl-note{font-size:.68rem;font-weight:700;border-radius:999px;padding:2px 7px;white-space:nowrap}
.pl-note.key{background:#fff4d6;color:#8a5a00}.pl-note.ok{background:#e8f7ee;color:#15803d}.pl-note.gap{background:#fff1e8;color:#b45309}
.pl-note.val{background:#f3e8ff;color:#6d28d9}.pl-note.date{background:#e8f1fd;color:#1d4ed8}
.pl-teaser{margin:0;font-size:.76rem;line-height:1.4;color:#515154;font-style:italic;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;background:#f8f6ff;border-radius:8px;padding:6px 8px}
.pl-teaser b{font-style:normal;color:#7c6fd6}
.pl-chev{position:absolute;top:10px;right:12px;color:#86868b;font-size:.8rem;pointer-events:none}
.pl-rows{display:flex;flex-direction:column;gap:8px}
.pl-row{background:#fff;border-radius:14px;border:1px solid rgba(0,0,0,.06);box-shadow:0 1px 2px rgba(0,0,0,.03);overflow:hidden}
.pl-row-top{display:flex;gap:12px;align-items:center;padding:10px 12px;cursor:pointer}
.pl-done{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px}
.pl-donecard{display:flex;gap:10px;align-items:center;background:#fafafa;border:1px solid rgba(0,0,0,.06);border-radius:14px;padding:8px 10px}
.pl-empty{padding:48px 20px;text-align:center;color:#86868b;border:1.5px dashed #d2d2d7;border-radius:18px}
@keyframes pl-rise{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
@keyframes pl-fade{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
@media (max-width:760px){.pl-hero{grid-template-columns:minmax(0,1fr);padding:18px}.pl-fact-nav{margin-left:0}.pl-grid{grid-template-columns:repeat(auto-fill,minmax(min(100%,250px),1fr));gap:10px}}
@media (prefers-reduced-motion:reduce){.pl-hero,.pl-card,.pl-fact-body{animation:none}.pl-card:hover{transform:none}}
`;
