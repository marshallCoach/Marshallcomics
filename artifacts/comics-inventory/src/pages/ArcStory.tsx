// "Arcs" explainer — what turning 11k loose issues into stories means, told with
// the collection's own covers. Every number is computed live from the data, except
// the pipeline counts in "How it happened" (from the Nov 2026 fetch logs).
import { useEffect, useMemo, useRef, useState } from "react";
import { useMixedFacts } from "@/lib/freshFacts";
import { DATA, type Comic } from "@/data/data";
import { CoverImage, coversReady, coverUrlSync } from "@/components/CoverImage";
import { arcOf, eventOf, arcIssueRange } from "@/lib/arc";
import { openArc, navTo } from "@/lib/nav";
import { ebayLiveUrl } from "@/lib/ebayLink";
import { priceOf, money } from "@/lib/priceTrend";
import CbrBadge from "@/components/CbrBadge";

const ALL: Comic[] = DATA.comics;
const n0 = (v?: string) => { const n = parseFloat(String(v ?? "").replace(/^#/, "")); return Number.isFinite(n) ? n : null; };
type Group = { key: string; title: string; vol: string; name: string; books: Comic[]; parts: Set<number>; length: number | null; missing: number[] };

function useCountUp(target: number, run: boolean, ms = 1400) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (!run) return;
    let raf = 0; const t0 = performance.now();
    const tick = (t: number) => { const p = Math.min(1, (t - t0) / ms); setV(Math.round(target * (1 - Math.pow(1 - p, 3)))); if (p < 1) raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick); return () => cancelAnimationFrame(raf);
  }, [target, run, ms]);
  return v;
}

function Stat({ value, label, sub, run }: { value: number; label: string; sub?: string; run: boolean }) {
  const v = useCountUp(value, run);
  return <div className="as-stat"><div className="as-stat-n">{v.toLocaleString()}</div><div className="as-stat-l">{label}</div>{sub && <div className="as-stat-s">{sub}</div>}</div>;
}

const boxLabel = (b: string) => (/^\d+$/.test((b || "").trim()) ? `Box ${b.trim()}` : (b || "—").trim());
/** "Box 88" / "Boxes 12, 88, CC1" — every box the arc's books sit in, numeric boxes first. */
function boxesOf(books: Comic[]) {
  const bx = [...new Set(books.map(b => (b.Box || "").trim()).filter(Boolean))]
    .sort((a, b) => (/^\d+$/.test(a) && /^\d+$/.test(b) ? +a - +b : /^\d+$/.test(a) ? -1 : /^\d+$/.test(b) ? 1 : a.localeCompare(b)));
  if (!bx.length) return "";
  return bx.length === 1 ? boxLabel(bx[0]) : `Boxes ${bx.map(b => (/^\d+$/.test(b) ? b : b)).join(", ")}`;
}

/** One cover per issue, in reading order. Extra copies of the same issue (Nov 29: three
 *  Black Panther #1s in boxes 1, 7, 106) collapse into one cover with a "×3" badge. */
function onePerIssue(books: Comic[]) {
  const m = new Map<string, { b: Comic; boxes: string[] }>();
  for (const b of [...books].sort((x, y) => (arcOf(x)?.part ?? 99) - (arcOf(y)?.part ?? 99))) {
    const k = String(b.Issue).replace(/^#/, "").trim();
    const e = m.get(k);
    if (e) e.boxes.push((b.Box || "").trim()); else m.set(k, { b, boxes: [(b.Box || "").trim()] });
  }
  return [...m.values()];
}

function Strip({ g, size = 120 }: { g: Group; size?: number }) {
  return (
    <button className="as-strip" onClick={() => openArc(g.title, g.name, g.vol)} title={`Open ${g.name}`}>
      {onePerIssue(g.books).map(({ b, boxes }) => (
        <div className="as-frame" key={String(b.Issue)}>
          <div style={{ position: "relative" }}>
            <CoverImage comic={b} width={size} height={Math.round(size * 1.5)} titleLink={false} style={{ borderRadius: 4 }} />
            {boxes.length > 1 && <i className="as-copies" title={`${boxes.length} copies`}>×{boxes.length}</i>}
          </div>
          <span>{arcOf(b)?.part ? `pt ${arcOf(b)!.part}` : `#${b.Issue}`}</span>
          <em className="as-box">{[...new Set(boxes)].map(boxLabel).join(", ").replace(/, Box /g, ", ")}</em>
        </div>
      ))}
    </button>
  );
}

const yr = (c: Comic) => parseInt(String(c.Year), 10) || 0;
const isKey = (c: Comic) => (c.Key || "").toUpperCase() === "YES";
const firstName = (s?: string) => String(s || "").split(/,|&/)[0].trim();
const top = (l: string[]) => { const m: Record<string, number> = {}; for (const x of l) if (x && !/^various$/i.test(x)) m[x] = (m[x] || 0) + 1; return Object.entries(m).sort((a, b) => b[1] - a[1])[0]; };

/** Quick, true numbers about one arc (from its own books). */
function arcChips(g: Group) {
  const books = onePerIssue(g.books).map(x => x.b);
  const ys = books.map(yr).filter(Boolean);
  const out: string[] = [`📖 ${g.length ?? books.length} parts`];
  if (ys.length) out.push(`🗓 ${Math.min(...ys)}${Math.max(...ys) !== Math.min(...ys) ? `–${Math.max(...ys)}` : ""}`);
  const w = top(books.map(b => firstName(b.Writer))); if (w) out.push(`✍️ ${w[0]}`);
  const v = books.reduce((a, b) => a + priceOf(b), 0); if (v > 0) out.push(`💰 ${money(v)}`);
  const k = books.filter(isKey).length; if (k) out.push(`🔑 ${k} key${k === 1 ? "" : "s"}`);
  const bx = boxesOf(g.books); if (bx) out.push(`📦 ${bx}`);
  return out;
}

export default function ArcStory() {
  const [heroStep, setHeroStep] = useState(0);
  const [factI, setFactI] = useState(0);
  const [moreDone, setMoreDone] = useState(6);
  const [moreClose, setMoreClose] = useState(10);
  const [moreEv, setMoreEv] = useState(6);
  const [ready, setReady] = useState(false);
  const [assembled, setAssembled] = useState(false);
  useEffect(() => { coversReady().then(() => setReady(true)); }, []);
  useEffect(() => { if (!ready) return; const t = setTimeout(() => setAssembled(true), 700); return () => clearTimeout(t); }, [ready]);

  const d = useMemo(() => {
    const withArc = ALL.filter(c => arcOf(c));
    const withPart = withArc.filter(c => arcOf(c)!.part);
    const withLen = withArc.filter(c => arcOf(c)!.length);
    const groups = new Map<string, Group>();
    for (const c of withArc) {
      const a = arcOf(c)!; const vol = String(c.Volume || "1"); const key = `${c.Title}|${vol}|${a.name}`;
      const g = groups.get(key) ?? { key, title: c.Title, vol, name: a.name, books: [], parts: new Set<number>(), length: null, missing: [] };
      g.books.push(c); if (a.part) g.parts.add(a.part); if (a.length) g.length = Math.max(g.length ?? 0, a.length);
      groups.set(key, g);
    }
    for (const g of groups.values()) {
      const range = arcIssueRange(g.books);
      const owned = new Set(g.books.map(b => n0(String(b.Issue))));
      g.missing = range ? range.filter(i => !owned.has(i)) : [];
    }
    const G = [...groups.values()];
    const hasCovers = (g: Group) => g.books.filter(b => coverUrlSync(b)).length >= Math.min(3, g.books.length);
    const complete = G.filter(g => g.length && g.length >= 3 && g.length <= 12 && g.missing.length === 0 && g.parts.size >= g.length)
      .sort((a, b) => (b.length! - a.length!) || a.title.localeCompare(b.title));
    const close = G.filter(g => g.length && g.length >= 3 && g.missing.length > 0 && g.missing.length <= 2)
      .sort((a, b) => a.missing.length - b.missing.length || (b.length! - a.length!));
    const ev = new Map<string, Comic[]>();
    for (const c of ALL) { const e = eventOf(c); if (e) (ev.get(e) ?? ev.set(e, []).get(e)!).push(c); }
    const events = [...ev.entries()].sort((a, b) => b[1].length - a[1].length);
    const heroPool = ready ? complete.filter(g => g.length! >= 4 && g.length! <= 7 && hasCovers(g)) : [];
    const fallback = G.find(g => g.name === "Race Against Time") ?? complete[0] ?? [...G].sort((a, b) => b.parts.size - a.parts.size)[0];
    const ladder = withArc.find(c => arcOf(c)!.part && arcOf(c)!.length && eventOf(c) && (c.Key || "").toUpperCase() === "YES" && (!ready || coverUrlSync(c)))
      ?? withArc.find(c => arcOf(c)!.part && eventOf(c)) ?? withPart[0];
    // "Did you know" — computed from the arcs themselves (Nov 30)
    const facts: string[] = [];
    if (complete.length) { const L = [...complete].sort((a, b) => b.length! - a.length!)[0]; facts.push(`🏆 Your longest complete story is ${L.name} (${L.title}): all ${L.length} parts.`); }
    const perTitle = top(G.map(g => g.title)); if (perTitle) facts.push(`📚 ${perTitle[0]} has the most stories in your boxes: ${perTitle[1]} arcs.`);
    if (events[0]) facts.push(`💥 ${events[0][0]} is your biggest event: ${events[0][1].length} books across ${new Set(events[0][1].map(b => b.Title)).size} titles.`);
    const keyArc = [...G].sort((a, b) => b.books.filter(isKey).length - a.books.filter(isKey).length)[0];
    if (keyArc && keyArc.books.filter(isKey).length >= 2) facts.push(`🔑 ${keyArc.name} (${keyArc.title}) holds ${keyArc.books.filter(isKey).length} key books.`);
    const one = close.filter(g => g.missing.length === 1).length; if (one) facts.push(`🎯 ${one} stories are one issue away from complete.`);
    const wr = top(withArc.map(b => firstName(b.Writer))); if (wr) facts.push(`✍️ ${wr[0]} wrote more of your arc books than anyone: ${wr[1]}.`);
    const oldest = [...complete].sort((a, b) => Math.min(...a.books.map(yr).filter(Boolean), 9999) - Math.min(...b.books.map(yr).filter(Boolean), 9999))[0];
    if (oldest) { const y = Math.min(...oldest.books.map(yr).filter(Boolean)); if (y < 9999) facts.push(`🕰️ Your oldest complete story is ${oldest.name} (${oldest.title}, ${y}).`); }
    return { withArc, withPart, withLen, groups: G, complete, close, events, heroPool, fallback, facts, ladder,
      missingTotal: close.reduce((s, g) => s + g.missing.length, 0),
      cv: withArc.filter(c => /comicvine/i.test((c as { Arc_Source?: string }).Arc_Source || "")).length };
  }, [ready]);
  const dfacts = useMixedFacts(d.facts);   // Dec 14: + fresh comic facts

  const hero = d.heroPool.length ? d.heroPool[heroStep % d.heroPool.length] : d.fallback;
  function nextHero() { setAssembled(false); setHeroStep(n => n + 1); setTimeout(() => setAssembled(true), 60); }
  useEffect(() => {
    if (dfacts.length < 2) return;
    const t = setInterval(() => setFactI(i => (i + 1) % dfacts.length), 6500);
    return () => clearInterval(t);
  }, [dfacts.length]);
  const heroBooks = useMemo(() => hero ? onePerIssue(hero.books).map(x => x.b).slice(0, 7) : [], [hero]);
  const scatter = useMemo(() => heroBooks.map((_, i) => ({ x: (i * 53) % 90 - 45, y: ((i * 37) % 70) - 35, r: ((i * 29) % 50) - 25 })), [heroBooks]);
  // Size the hero covers to the row they sit in (not the window): one row when it fits at
  // 110px+, otherwise rows of 4 so the covers stay big on phones.
  const rowRef = useRef<HTMLDivElement>(null);
  const [rowW, setRowW] = useState(800);
  useEffect(() => {
    const el = rowRef.current; if (!el) return;
    const ro = new ResizeObserver(() => setRowW(el.clientWidth || 800)); ro.observe(el);
    return () => ro.disconnect();
  }, [hero?.key]);
  const n = Math.max(1, heroBooks.length);
  const fit = (k: number) => Math.floor((rowW - 6 * (k - 1)) / k);
  const perRow = fit(n) >= 110 ? n : Math.min(4, n);
  const cw = Math.max(48, Math.min(150, fit(perRow)));
  const pct = Math.round((d.withArc.length / Math.max(1, ALL.length)) * 100);
  const lad = d.ladder; const la = lad ? arcOf(lad) : null;

  return (
    <div className="as-page">
      {/* 1 — hero: loose covers snap into a story */}
      <section className="as-hero">
        <div className="as-kicker">STORY ARCS · {new Date().toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" }).toUpperCase()}</div>
        <h1>Your boxes now tell stories.</h1>
        <p>Every comic used to be a single item in a list. Now {d.withArc.length.toLocaleString()} of them know which story they belong to, which part they are, and what comes next.</p>
        <div ref={rowRef} className={`as-assemble${assembled ? " on" : ""}`} key={hero?.key}>
          {heroBooks.map((b, i) => (
            <div key={i} className="as-card" style={{ ["--x" as string]: `${scatter[i].x}px`, ["--y" as string]: `${scatter[i].y}px`, ["--r" as string]: `${scatter[i].r}deg`, transitionDelay: `${i * 90}ms` }}>
              <CoverImage comic={b} width={cw} height={Math.round(cw * 1.5)} titleLink={false} style={{ borderRadius: 5 }} />
              <span className="as-pt">pt {arcOf(b)?.part ?? i + 1}</span>
            </div>
          ))}
        </div>
        {hero && <>
          <div className="as-herorow">
            <button className="as-heroname" onClick={() => openArc(hero.title, hero.name, hero.vol)}>
              {hero.title} · <b>{hero.name}</b> → read it in order</button>
            {d.heroPool.length > 1 && <button className="as-next" onClick={nextHero} title="Load another complete arc">Next arc ↻</button>}
          </div>
          <div className="as-chips">{arcChips(hero).map(c => <span key={c}>{c}</span>)}</div>
          {d.heroPool.length > 1 && <div className="as-count">{(heroStep % d.heroPool.length) + 1} of {d.heroPool.length} complete arcs</div>}
        </>}
      </section>
      {dfacts.length > 0 && (
        <button className="as-fact" onClick={() => setFactI(i => (i + 1) % dfacts.length)} title="Next fact">
          <span className="as-fact-eye">Did you know</span>
          <span className="as-fact-txt" key={factI}>{dfacts[factI % dfacts.length]}</span>
        </button>
      )}

      {/* 2 — the numbers */}
      <section className="as-stats">
        <Stat run={ready} value={d.withArc.length} label="books with a story arc" sub={`${pct}% of the collection`} />
        <Stat run={ready} value={d.groups.length} label="distinct stories" sub="title + volume + arc" />
        <Stat run={ready} value={d.withPart.length} label="books placed as a part" sub="part 2 of 6, part 3…" />
        <Stat run={ready} value={d.events.length} label="crossover events" sub={`${d.events.reduce((s, e) => s + e[1].length, 0).toLocaleString()} tie-in books`} />
      </section>

      {/* 3 — the ladder */}
      {lad && la && (
        <section className="as-block">
          <h2>From one issue to the whole universe</h2>
          <p className="as-lede">Every book now sits on a ladder. Here's one of yours:</p>
          <div className="as-ladder">
            <div className="as-rung"><CoverImage comic={lad} width={140} height={210} titleLink={false} style={{ borderRadius: 6 }} /><div><b>The issue</b><span>{lad.Title} #{lad.Issue} ({lad.Year})</span></div></div>
            <div className="as-arrow">↓ is</div>
            <div className="as-rung r2"><div className="as-big">Part {la.part}{la.length ? ` of ${la.length}` : ""}</div><div><b>Its place</b><span>where it sits in the telling</span></div></div>
            <div className="as-arrow">↓ of</div>
            <div className="as-rung r3"><div className="as-big">{la.name}</div><div><b>The story arc</b><span>the chapter of the run it belongs to</span></div></div>
            <div className="as-arrow">↓ inside</div>
            <div className="as-rung r4"><div className="as-big">{eventOf(lad)}</div><div><b>The event</b><span>the line-wide crossover around it</span></div></div>
          </div>
        </section>
      )}

      {/* 4 — complete arcs */}
      <section className="as-block">
        <h2>🏆 {d.complete.length} stories you own every part of</h2>
        <p className="as-lede">Start to finish, in your boxes. Tap one to read the covers in order.</p>
        <div className="as-strips">{d.complete.slice(0, moreDone).map(g => (
          <div key={g.key} className="as-strip-wrap">
            <div className="as-strip-hd"><b>{g.name}</b><CbrBadge books={g.books} /> <span>{g.title}{g.vol !== "1" ? ` v${g.vol}` : ""} · {g.length} parts · 📦 {boxesOf(g.books)}</span></div>
            <Strip g={g} />
          </div>
        ))}</div>
        {d.complete.length > moreDone && <button className="as-more" onClick={() => setMoreDone(n => n + 6)}>Show 6 more · {d.complete.length - moreDone} to go</button>}
      </section>

      {/* 5 — so close */}
      <section className="as-block">
        <h2>🎯 So close: {d.close.length} stories missing just 1 or 2 issues</h2>
        <p className="as-lede">This is new: arcs turn into a shopping list. {d.missingTotal} issues would complete {d.close.length} stories.</p>
        <div className="as-close">{d.close.slice(0, moreClose).map(g => (
          <div key={g.key} className="as-close-row" role="button" tabIndex={0} onClick={() => openArc(g.title, g.name, g.vol)}>
            <span className="as-close-name"><b>{g.name}</b><CbrBadge books={g.books} /> · {g.title}{g.vol !== "1" ? ` v${g.vol}` : ""}</span>
            <span className="as-meter"><span style={{ width: `${Math.round(100 * (g.length! - g.missing.length) / g.length!)}%` }} /></span>
            <span className="as-need">need {g.missing.map(m => (
              <a key={m} className="as-buy" href={ebayLiveUrl({ Title: g.title, Issue: String(m), Year: String(yr(g.books[0]) || "") })} target="_blank" rel="noopener noreferrer"
                onClick={e => e.stopPropagation()} title="Find it on eBay (cheapest first)">#{m} ↗</a>))}
              <em className="as-box"> · 📦 {boxesOf(g.books)}</em></span>
          </div>
        ))}</div>
        {d.close.length > moreClose && <button className="as-more" onClick={() => setMoreClose(n => n + 10)}>Show 10 more · {d.close.length - moreClose} to go</button>}
      </section>

      {/* 6 — events */}
      <section className="as-block">
        <h2>💥 The events running through your boxes</h2>
        <div className="as-events">{d.events.slice(0, moreEv).map(([e, books]) => {
          const fan = books.filter(b => !ready || coverUrlSync(b)).slice(0, 5);
          return (
            <div key={e} className="as-event">
              <div className="as-fan">{fan.map((b, i) => (
                <div key={i} style={{ transform: `translateX(${i * 30}px) rotate(${(i - 2) * 6}deg)`, zIndex: i }}>
                  <CoverImage comic={b} width={100} height={150} titleLink={false} style={{ borderRadius: 6 }} />
                </div>))}</div>
              <b>{e}</b><span>{books.length} books · {new Set(books.map(b => b.Title)).size} titles</span>
            </div>
          );
        })}</div>
        {d.events.length > moreEv && <button className="as-more" onClick={() => setMoreEv(n => n + 6)}>Show 6 more · {d.events.length - moreEv} to go</button>}
      </section>

      {/* 7 — how it happened */}
      <section className="as-block">
        <h2>How we got here</h2>
        <div className="as-flow">
          <div><b>📚 10,027</b><span>of your issues looked up on the Marvel &amp; DC Fandom wikis (9,089 found, 90.6%)</span></div>
          <i>→</i>
          <div><b>🧠 Reading the pages</b><span>"Part 3 of 6", story titles and solicit text turned into arcs, parts and events</span></div>
          <i>→</i>
          <div><b>🔭 Comic Vine</b><span>a second source for the gaps: 2,383 more books matched over two nights</span></div>
          <i>→</i>
          <div><b>🧑‍⚖️ You</b><span>394 disagreements put on Data Fix for your call</span></div>
        </div>
      </section>

      {/* 8 — what it unlocks */}
      <section className="as-block">
        <h2>What it unlocks</h2>
        <div className="as-unlocks">
          <button onClick={() => hero && openArc(hero.title, hero.name, hero.vol)}><b>( a ) on every cover</b><span>jump straight to the arc, in order, with missing parts shown</span></button>
          <button onClick={() => navTo("showcase")}><b>🎠 Showcase</b><span>"Arc in Full" reels play a whole story, part by part</span></button>
          <button onClick={() => navTo("everything")}><b>📋 Every Book</b><span>Story Arc and Event columns: search "Hush" or "Civil War"</span></button>
          <div><b>🔜 Next</b><span>reading order across titles, completion %, an arc want list</span></div>
        </div>
      </section>

      {/* 9 — honest status */}
      <section className="as-note">
        <b>Checked, not guessed.</b> Fandom supplies the core. Comic Vine filled gaps, but every Comic Vine arc was checked against the cover year of
        the exact issue: 310 from the wrong run were dropped and 962 that were really events (Civil War II, Reign of X…) moved to the Event column.
        {d.cv > 0 && <> {d.cv.toLocaleString()} year-checked Comic Vine arcs remain.</>}
      </section>
    </div>
  );
}
