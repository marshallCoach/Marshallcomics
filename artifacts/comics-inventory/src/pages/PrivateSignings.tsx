// Signings (rebuilt Dec 9). Was "CGC Signings - 2026": hand-typed creators, deadlines ("Roy Thomas JULY 10 - OPEN
// NOW") and fees that went stale the day they passed. Now it is built from the live inventory:
//   who to get signed  - every creator (writer / artist / cover artist, split into individuals) ranked by the market
//                        value of the books you own by them that they have NOT signed yet
//   signed so far      - who has already signed what
//   your signings      - events YOU add (name, date, where); each lists the books to bring, matched automatically
// Nothing here is a quoted deadline or fee.
import { useEffect, useMemo, useState } from "react";
import { DATA, type Comic } from "@/data/data";
import ComicDrawer from "@/components/ComicDrawer";
import { CoverImage } from "@/components/CoverImage";
import { priceOf, money } from "@/lib/priceTrend";
import { bookLabel, inHand, signersOf } from "@/lib/selling";

type Ev = { id: string; who: string; date: string; where: string };
const LS_EV = "brbSigningEvents_v1";
const SKIP = /^(various|unknown|n\/a|none|uncredited|staff)$/i;
const people = (s?: string) => String(s || "").split(/\s*(?:&|,|\/|;|\band\b|\+)\s*/)
  .map(n => n.replace(/\(.*?\)/g, "").trim()).filter(n => n.length > 3 && n.includes(" ") && !SKIP.test(n));
const sur = (n: string) => n.split(/\s+/).pop()!.toLowerCase();

const CSS = `
.sg{max-width:1100px;margin:0 auto;padding:0 16px 56px}
.sg-hero{padding:22px 0 6px}.sg-hero h2{margin:0}.sg-hero p{margin:4px 0 0;color:var(--muted2);font-size:.88rem}
.sg-tabs{display:flex;gap:6px;flex-wrap:wrap;margin:14px 0 10px}
.sg-tab{border:1.5px solid var(--border);background:var(--surface);border-radius:999px;padding:7px 14px;cursor:pointer;font-weight:600;color:var(--muted2)}
.sg-tab.on{background:var(--text);color:var(--surface);border-color:var(--text)}
.sg-tools{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px}
.sg-tools input{border:1.5px solid var(--border);border-radius:8px;padding:7px 10px;background:var(--surface);color:var(--text);min-width:0;flex:1 1 160px}
.sg-tools button{border:0;border-radius:999px;padding:8px 14px;font-weight:600;cursor:pointer;background:var(--red);color:#fff}
.sg-list{display:grid;gap:8px}
.sg-row{background:var(--surface);border:1.5px solid var(--border);border-radius:12px;padding:10px 12px;min-width:0}
.sg-head{display:flex;gap:10px;align-items:baseline;cursor:pointer;flex-wrap:wrap}
.sg-head b{font-size:1rem}.sg-head span{color:var(--muted2);font-size:.8rem}.sg-head em{margin-left:auto;font-style:normal;font-weight:700;color:#15803d;font-variant-numeric:tabular-nums}
.sg-books{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,210px),1fr));gap:8px;margin-top:10px}
.sg-book{display:flex;gap:8px;align-items:center;cursor:pointer;min-width:0;font-size:.82rem}
.sg-book .m{min-width:0;flex:1}.sg-book b{display:block;overflow-wrap:anywhere}.sg-book small{color:var(--muted2)}
.sg-ev{display:flex;gap:6px;flex-wrap:wrap;align-items:center}.sg-x{background:none;border:0;color:var(--muted2);cursor:pointer;margin-left:auto}
.sg-note{font-size:.8rem;color:var(--muted2);margin:0 0 10px}
`;

type Tab = "who" | "signed" | "events";

export default function PrivateSignings() {
  const all = DATA.comics as Comic[];
  const [tab, setTab] = useState<Tab>("who");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<Comic | null>(null);
  const [events, setEvents] = useState<Ev[]>(() => { try { return JSON.parse(localStorage.getItem(LS_EV) || "[]"); } catch { return []; } });
  const [draft, setDraft] = useState<Ev>({ id: "", who: "", date: "", where: "" });
  useEffect(() => { try { localStorage.setItem(LS_EV, JSON.stringify(events)); } catch { /* ignore */ } }, [events]);

  const { who, signed } = useMemo(() => {
    const w = new Map<string, Comic[]>(), s = new Map<string, Comic[]>();
    for (const c of all) {
      if (!inHand(c)) continue;
      const signers = signersOf(c).map(sur);
      for (const n of new Set([...people(c.Writer), ...people(c.Artist), ...people(c.Cover_Artist)]))
        if (!signers.includes(sur(n))) (w.get(n) ?? w.set(n, []).get(n)!).push(c);
      for (const n of signersOf(c)) (s.get(n) ?? s.set(n, []).get(n)!).push(c);
    }
    const rank = (m: Map<string, Comic[]>) => [...m.entries()].map(([name, books]) => ({ name,
      books: [...books].sort((a, b) => priceOf(b) - priceOf(a)), value: books.reduce((n, c) => n + priceOf(c), 0) }))
      .sort((a, b) => b.value - a.value);
    return { who: rank(w), signed: rank(s) };
  }, [all]);
  const byName = useMemo(() => new Map(who.map(x => [x.name.toLowerCase(), x])), [who]);
  const ql = q.trim().toLowerCase();
  const list = (tab === "who" ? who : signed).filter(x => !ql || x.name.toLowerCase().includes(ql)).slice(0, 60);

  const Books = ({ books }: { books: Comic[] }) => (
    <div className="sg-books">
      {books.slice(0, 24).map(c => (
        <div key={(c.Entry || "") + bookLabel(c) + c.Box} className="sg-book" onClick={() => setDrawer(c)}>
          <CoverImage comic={c} width={34} height={51} style={{ borderRadius: 3, flexShrink: 0 }} titleLink={false} />
          <div className="m"><b>{bookLabel(c)}</b><small>{c.Year} · Box {c.Box} · {money(priceOf(c))}</small></div>
        </div>
      ))}
      {books.length > 24 && <small className="sg-note">+ {books.length - 24} more</small>}
    </div>
  );
  const add = () => {
    if (!draft.who.trim()) return;
    setEvents(e => [...e, { ...draft, id: String(Date.now()) }].sort((a, b) => a.date.localeCompare(b.date)));
    setDraft({ id: "", who: "", date: "", where: "" });
  };

  return (
    <div className="sg">
      <style>{CSS}</style>
      <div className="sg-hero">
        <h2>Signings</h2>
        <p>Live from your inventory: whose signature would add the most, who has signed already, and a bring-list for every signing you plan.</p>
      </div>
      <div className="sg-tabs">
        {([["who", `✍️ Who to get signed (${who.length})`], ["signed", `✅ Signed so far (${signed.length})`], ["events", `📅 Your signings (${events.length})`]] as [Tab, string][])
          .map(([id, l]) => <button key={id} className={`sg-tab${tab === id ? " on" : ""}`} onClick={() => { setTab(id); setOpen(null); }}>{l}</button>)}
      </div>

      {tab !== "events" && <>
        <div className="sg-tools"><input placeholder="Search a creator" value={q} onChange={e => setQ(e.target.value)} /></div>
        <p className="sg-note">{tab === "who" ? "Creators ranked by the market value of the books you own by them that they haven't signed yet (books on a shelf)."
          : "Every signer in the collection and the books they signed."}</p>
        <div className="sg-list">
          {list.map(x => (
            <div key={x.name} className="sg-row">
              <div className="sg-head" onClick={() => setOpen(open === x.name ? null : x.name)}>
                <b>{x.name}</b><span>{x.books.length} book{x.books.length === 1 ? "" : "s"}</span><em>{money(x.value)}</em>
              </div>
              {open === x.name && <Books books={x.books} />}
            </div>
          ))}
        </div>
      </>}

      {tab === "events" && <>
        <p className="sg-note">Add a signing you're going to - the books to bring are matched from your shelves automatically.</p>
        <div className="sg-tools">
          <input placeholder="Creator (e.g. Jim Lee)" value={draft.who} onChange={e => setDraft({ ...draft, who: e.target.value })} />
          <input type="date" value={draft.date} onChange={e => setDraft({ ...draft, date: e.target.value })} />
          <input placeholder="Where" value={draft.where} onChange={e => setDraft({ ...draft, where: e.target.value })} />
          <button onClick={add}>Add</button>
        </div>
        <div className="sg-list">
          {events.map(ev => {
            const match = byName.get(ev.who.trim().toLowerCase()) ?? who.find(x => sur(x.name) === sur(ev.who.trim() || "?"));
            return (
              <div key={ev.id} className="sg-row">
                <div className="sg-ev"><b>{ev.who}</b><span className="sg-note" style={{ margin: 0 }}>{ev.date}{ev.where ? ` · ${ev.where}` : ""}</span>
                  <span className="sg-note" style={{ margin: 0 }}>{match ? `· bring ${match.books.length} books (${money(match.value)})` : "· no unsigned books by this name"}</span>
                  <button className="sg-x" onClick={() => setEvents(e => e.filter(x => x.id !== ev.id))} aria-label="Remove">✕</button></div>
                {match && <Books books={match.books} />}
              </div>
            );
          })}
          {!events.length && <p className="sg-note">No signings added yet.</p>}
        </div>
      </>}
      {drawer && <ComicDrawer comic={drawer as never} onClose={() => setDrawer(null)} />}
    </div>
  );
}
