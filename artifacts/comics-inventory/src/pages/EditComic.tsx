import { useEffect, useMemo, useState } from "react";
import { DATA, type Comic } from "@/data/data";
import { CoverImage } from "@/components/CoverImage";
import IncorrectCoverButton from "@/components/IncorrectCoverButton";
import { getFocusQueue, setFocusQueue, focusQuery, fandomGuess, type FocusQueue, type FocusItem } from "@/lib/focusQueue";
import { comicId } from "@/lib/problems";
import { guessFandom, type Guess } from "./dataFixWins";

const BASE = import.meta.env.BASE_URL?.replace(/\/$/, "") ?? "";
const nIss = (i: unknown) => String(i ?? "").replace(/^#/, "").trim();
const numIss = (i: unknown) => { const v = parseFloat(nIss(i)); return Number.isFinite(v) ? v : 1e9; };
// Open items Claude logged for review (public/open_items.json) - shown on the book they're about.
type OpenItem = FocusItem & { id: string; kind?: string };

// Fields the editor exposes, in display order. Everything here is ordinary
// data work (creator credits included) — no confirmation gate. Value/credit
// corrections, box moves, condition, signing, dates all live here.
const FIELDS: { key: keyof Comic; label: string; wide?: boolean }[] = [
  { key: "Title", label: "Title", wide: true },
  { key: "Issue", label: "Issue #" },
  { key: "Volume", label: "Volume" },
  { key: "Year", label: "Year" },
  { key: "Publisher", label: "Publisher" },
  { key: "Imprint", label: "Imprint" },
  { key: "Box", label: "Box #" },
  { key: "Condition", label: "Condition" },
  { key: "Signed", label: "Signed? (Yes/No)" },
  { key: "Signed_By", label: "Signed By" },
  { key: "Value_NM", label: "Value (NM)" },
  { key: "Cover_Price", label: "Cover Price" },
  { key: "Pub_Date", label: "Publication Date" },
  { key: "Date_Added", label: "Date Added" },
  { key: "Era", label: "Era" },
  { key: "Category", label: "Category" },
  { key: "Key", label: "Key? (Yes/No)" },
  { key: "Key_Reason", label: "Key Reason" },
  { key: "First_App", label: "First Appearance" },
  { key: "Writer", label: "Writer(s)", wide: true },
  { key: "Artist", label: "Artist(s)", wide: true },
  { key: "Cover_Artist", label: "Cover Artist", wide: true },
  { key: "Seller_Notes", label: "Seller Notes", wide: true },
  { key: "Arc", label: "Arc / Story", wide: true },
  { key: "Story_Pitch", label: "Whatnot Story Pitch", wide: true },
  { key: "Content", label: "Content / Solicitation Notes", wide: true },
];

// Nov 27: the '#' entry number is the only thing that tells two look-alike records apart
// (Wolverine #8, Nov 27: the export matched on title/issue/vol/box and hit the only real copy).
const entryOf = (c: Comic) => String((c as { Entry?: string }).Entry ?? "").trim();
// Fandom links share the Data Fix store (brbDataFixes_v1, keyed by comicId) and its
// export format (data-fixes*.json in ~/Downloads, merged by brb_all step 2), so a link
// pasted here is the same as one pasted on Data Fix: it fixes the cover/credits/volume
// on the Mac and the book leaves the Data Fix list.
const LS_FIXES = "brbDataFixes_v1";
type FixRec = { id: string; title: string; issue: string; box: string; problem: string; kind: string; value: string; at: string; year?: string; vol?: string; entry?: string };
function loadFixes(): Record<string, FixRec> {
  try { const o = JSON.parse(localStorage.getItem(LS_FIXES) || "{}"); return o && typeof o === "object" ? o : {}; } catch { return {}; }
}
const savedFandom = (c: Comic) => { const r = loadFixes()[comicId(c)]; return r && r.kind === "fandom" ? r.value : ""; };
const isUrl = (s: string) => /^https?:\/\/\S+$/i.test(s.trim());

const idOf = (c: Comic) => `${c.Title}|||${c.Issue}|||${c.Volume || "1"}|||${c.Box}|||${c.Signed_By || ""}|||${c.Year || ""}|||${entryOf(c)}`;

export default function EditComic({ initQuery }: { initQuery?: string } = {}) {
  const comics = DATA.comics as Comic[];
  const [q, setQ] = useState(initQuery || "");
  const [selId, setSelId] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [del, setDel] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [fandom, setFandom] = useState("");        // Fandom page link (draft)
  const [fandomOrig, setFandomOrig] = useState(""); // link already saved for this book
  const [guess, setGuess] = useState<Guess | null | "none" | "busy">(null);   // best Fandom guess (Nov 30)
  const [focus, setFocus] = useState<FocusQueue | null>(() => getFocusQueue());
  const [openItems, setOpenItems] = useState<OpenItem[]>([]);
  useEffect(() => {
    fetch(`${BASE}/open_items.json`).then(r => r.json()).then(d => setOpenItems(Array.isArray(d?.items) ? d.items : [])).catch(() => {});
  }, []);

  // the inventory row a focus item points at (title + issue, then box / volume when given)
  function findItem(it: FocusItem): Comic | null {
    const t = it.title.trim().toLowerCase(), i = nIss(it.issue);
    const pool = comics.filter(c => c.Title.trim().toLowerCase() === t && nIss(c.Issue) === i);
    return pool.find(c => (!it.box || String(c.Box) === it.box) && (!it.volume || String(c.Volume || "1") === it.volume))
      ?? pool.find(c => !it.box || String(c.Box) === it.box) ?? pool[0] ?? null;
  }

  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (s.length < 2) return [];
    // Nov 30: exact "Title #Issue" matches first, then titles that START with the query,
    // then anything containing it - so "World's Finest #5" lists World's Finest #5 before
    // Batman/Superman: World's Finest #5 / #50 / #55.
    const rank = (c: Comic) => {
      const ti = `${c.Title} #${nIss(c.Issue)}`.toLowerCase();
      return ti === s ? 0 : ti.startsWith(s) ? 1 : 2;
    };
    return comics
      .filter(c => {
        const hay = `${c.Title} #${c.Issue} ${c.Volume} ${c.Box} ${c.Signed_By || ""}`.toLowerCase();
        return hay.includes(s);
      })
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, 40);
  }, [q, comics]);

  const selected = useMemo(() => comics.find(c => idOf(c) === selId) || null, [selId, comics]);
  useEffect(() => { setGuess(null); }, [selId]);
  const isMarvelDC = !!selected && /marvel|^dc|dc comics/i.test(String(selected.Publisher || ""));
  const findGuess = async () => {
    if (!selected) return;
    setGuess("busy");
    try { setGuess((await guessFandom(selected)) ?? "none"); } catch { setGuess("none"); }
  };
  // Nov 27: ~160 real rows (new weekly pulls in 101/102/103/CC*) have no entry # yet, so "no entry"
  // alone can't mean "catalog record". A no-entry book is safe to edit when no other record shares
  // its Title+Issue+Volume+Box (brb_review_edits matches on exactly that). Look-alikes (the
  // Wolverine #8 case) and ALL deletes still need an entry #. Fandom links never need one.
  const twinKey = (c: Comic) => `${c.Title.trim().toLowerCase()}|||${nIss(c.Issue)}|||${String(c.Volume || "1").trim()}|||${String(c.Box).trim()}`;
  const lookAlikes = useMemo(() => {
    if (!selected) return 0;
    const k = twinKey(selected);
    return comics.filter(c => c !== selected && twinKey(c) === k).length;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, comics]);
  const noEntry = !!selected && !entryOf(selected);
  const fieldsLocked = noEntry && lookAlikes > 0;      // can't tell this record from its twin

  function select(c: Comic) {
    const f: Record<string, string> = {};
    for (const { key } of FIELDS) f[key as string] = String((c as any)[key] ?? "");
    setForm(f);
    const fl = savedFandom(c); setFandom(fl); setFandomOrig(fl);
    setSelId(idOf(c));
    setDel(false);
    setSaved(null);
  }

  // Arriving from an (e) link on a search result: seed the query and, when it
  // resolves to a single book, open it straight away so there's no second search.
  useEffect(() => {
    if (initQuery === undefined) return;
    setQ(initQuery || "");
    setSelId(null);
    const s = (initQuery || "").trim().toLowerCase();
    if (s.length < 2) return;
    const hits = comics.filter(c =>
      `${c.Title} #${c.Issue} ${c.Volume} ${c.Box} ${c.Signed_By || ""}`.toLowerCase().includes(s));
    const fq = getFocusQueue();
    setFocus(fq);
    const cur = fq?.items[fq.idx];
    const exact = cur && focusQuery(cur).toLowerCase() === s ? findItem(cur) : null;
    // An exact "Title #Issue" match opens straight away (one copy); several copies stay listed, exact ones first.
    const exactHits = comics.filter(c => `${c.Title} #${nIss(c.Issue)}`.toLowerCase() === s);
    if (exact) select(exact);
    else if (hits.length === 1) select(hits[0]);
    else if (exactHits.length === 1) select(exactHits[0]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initQuery]);

  const fandomChanged = () => !!selected && isUrl(fandom) && fandom.trim() !== fandomOrig;
  const dirty = () => (Object.keys(changedFields()).length > 0 || fandomChanged()) && !saved;
  const leaveOk = () => !dirty() || window.confirm("You have unsaved changes on this book. Leave without exporting them?");

  // ── Focus list: step through Data Fix problems ──
  function goFocus(idx: number) {
    if (!focus || idx < 0 || idx >= focus.items.length || !leaveOk()) return;
    const next = { ...focus, idx };
    setFocusQueue(next); setFocus(next);
    const it = next.items[idx];
    setQ(focusQuery(it));
    const c = findItem(it);
    if (c) select(c); else { setSelId(null); setForm({}); }
  }
  function endFocus() { setFocusQueue(null); setFocus(null); }

  // ── Same-title stepper: every issue of this title, in issue order ──
  const siblings = useMemo(() => {
    if (!selId) return [] as Comic[];
    const cur = comics.find(c => idOf(c) === selId);
    if (!cur) return [];
    return comics.filter(c => c.Title === cur.Title)
      .sort((a, b) => numIss(a.Issue) - numIss(b.Issue) || String(a.Volume).localeCompare(String(b.Volume)) || String(a.Box).localeCompare(String(b.Box)));
  }, [selId, comics]);
  const sibIdx = siblings.findIndex(c => idOf(c) === selId);
  function goSibling(d: number) {
    const c = siblings[sibIdx + d];
    if (!c || !leaveOk()) return;
    setQ(`${c.Title} #${nIss(c.Issue)}`);
    select(c);
  }

  function setField(k: string, v: string) {
    setForm(prev => ({ ...prev, [k]: v }));
    setSaved(null);
  }

  function changedFields(): Record<string, string> {
    if (!selected) return {};
    const out: Record<string, string> = {};
    for (const { key } of FIELDS) {
      const orig = String((selected as any)[key] ?? "");
      if (form[key as string] !== orig) out[key as string] = form[key as string];
    }
    return out;
  }

  function save() {
    if (!selected) return;
    const changes = changedFields();
    if (noEntry && del) {
      window.alert("This book has no entry # yet, so it can't be deleted from here (a delete must target one exact row). Delete it in the xlsx on the Mac.");
      return;
    }
    if (fieldsLocked && Object.keys(changes).length) {
      window.alert(`This record has no entry # and ${lookAlikes} look-alike${lookAlikes === 1 ? "" : "s"} (same title, issue, volume and box), so a field edit could land on the wrong copy. Pick the copy that shows an entry #. A Fandom link still saves.`);
      if (!fandomChanged()) return;
    }
    if (del) {
      if (!window.confirm(`DELETE from inventory:\n\n${selected.Title} #${selected.Issue} (${selected.Year || "?"}, Vol ${selected.Volume || "1"}, Box ${selected.Box})\n${entryOf(selected) ? `Entry #${entryOf(selected)}` : "No entry #"}${selected.Signed_By ? `\nSIGNED by ${selected.Signed_By}` : ""}\n\nThis exports a deletion request for review in brb_all. Are you sure?`)) return;
    } else if (Object.keys(changes).length === 0 && !fandomChanged()) {
      window.alert(fandom.trim() && !isUrl(fandom) ? "The Fandom link must start with https://" : "No fields changed.");
      return;
    }
    const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
    const download = (obj: unknown, name: string) => {
      const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
    const files: string[] = [];
    if (!del && fandomChanged()) {
      const rec: FixRec = { id: comicId(selected), title: selected.Title, issue: String(selected.Issue ?? ""), box: selected.Box ?? "",
        problem: "edit-page", kind: "fandom", value: fandom.trim(), at: new Date().toISOString(),
        year: String(selected.Year ?? "").slice(0, 4), vol: String(selected.Volume ?? ""), entry: entryOf(selected) || undefined };
      const all = loadFixes(); all[rec.id] = rec;
      try { localStorage.setItem(LS_FIXES, JSON.stringify(all)); } catch { /* storage full/blocked - the export still carries it */ }
      download([rec], `data-fixes-edit-${stamp}.json`);
      files.push(`data-fixes-edit-${stamp}.json`);
      setFandomOrig(fandom.trim());
    }
    if (!del && (Object.keys(changes).length === 0 || fieldsLocked)) { setSaved(files.join(" + ")); return; }
    const payload = {
      type: "comic-edit",
      exportedAt: new Date().toISOString(),
      match: {
        Title: selected.Title,
        Issue: selected.Issue,
        Volume: selected.Volume || "1",
        Box: selected.Box,
        Signed_By: selected.Signed_By || "",
        Entry: entryOf(selected),     // exact row - brb_review_edits matches on this first
      },
      delete: del,
      changes: del ? {} : changes,
      // Dec 9: what each changed field held when you edited it - brb_review_edits skips a field that has
      // changed in the sheet since (a newer fix landed first), so an old export never undoes it.
      before: del ? {} : Object.fromEntries(Object.keys(changes).map(k => [k, String((selected as unknown as Record<string, unknown>)[k] ?? "")])),
    };
    // second download a beat later so the browser doesn't drop it
    setTimeout(() => download(payload, `comic_edit_${stamp}.json`), files.length ? 400 : 0);
    setSaved([...files, `comic_edit_${stamp}.json`].join(" + "));
  }

  const changes = changedFields();
  const changedKeys = new Set(Object.keys(changes));
  const nChanges = Object.keys(changes).length + (fandomChanged() ? 1 : 0);
  // Dec 9 (Robert): after Save & export, jump to the top of the page (the confirmation shows there too)
  useEffect(() => { if (saved) window.scrollTo({ top: 0, behavior: "smooth" }); }, [saved]);

  return (
    <div style={{ maxWidth: "calc(900px + var(--wide))", margin: "0 auto", padding: "20px 18px 60px" }}>
      {saved && (
        <div role="status" style={{ background: "#2ec28a1f", border: "1px solid #2ec28a", color: "#1f8a5f", borderRadius: 10, padding: "10px 14px", marginBottom: 14, fontWeight: 600, fontSize: ".88rem", overflowWrap: "anywhere" }}>
          ✓ Exported {saved} — brb_all picks it up from Downloads
        </div>
      )}
      <style>{`
        .ec-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px 16px}
        .ec-f.wide{grid-column:1/-1}
        .ec-f label{display:block;font-size:.72rem;letter-spacing:.5px;color:var(--muted);margin-bottom:3px;text-transform:uppercase}
        .ec-f input{width:100%;box-sizing:border-box;padding:7px 9px;border-radius:6px;border:1.5px solid var(--border,#2c2c38);background:var(--surface,#1c1c24);color:var(--text,#eee);font:inherit;font-size:.9rem}
        .ec-f input.chg{border-color:#e0a21b;background:#fff6da;color:#3a2e05}
        .ec-guess{border:1px solid var(--border,#2c2c38);background:var(--surface2,#26262f);color:inherit;border-radius:999px;padding:3px 10px;font:inherit;font-size:.78rem;font-weight:600;cursor:pointer}
        .ec-res{border:1px solid var(--border,#2c2c38);border-radius:8px;overflow:hidden;margin-top:8px}
        .ec-row{display:block;width:100%;text-align:left;background:var(--surface,#1c1c24);border:0;border-bottom:1px solid var(--border,#2c2c38);color:var(--text,#eee);padding:8px 11px;font:inherit;font-size:.86rem;cursor:pointer}
        .ec-row:hover{background:var(--surface2,#26262f)}
        .ec-focus{border:2px solid #e0a21b;background:rgba(224,162,27,.08);border-radius:10px;padding:10px 12px;margin:0 0 14px}
        .ec-focus-top{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;font-size:.92rem}
        .ec-focus-btns,.ec-prob-links{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}
        .ec-focus-btns button,.ec-steps button{font:inherit;font-size:.85rem;font-weight:700;padding:7px 12px;border-radius:7px;border:1px solid var(--border,#2c2c38);background:var(--surface2,#26262f);color:var(--text,#eee);cursor:pointer}
        .ec-focus-btns button:disabled,.ec-steps button:disabled{opacity:.4;cursor:default}
        .ec-focus-miss{margin-top:8px;font-size:.82rem;color:#b45309}
        .ec-prob{border-left:4px solid #c8102e;background:rgba(200,16,46,.06);border-radius:6px;padding:9px 12px;margin:0 0 12px;font-size:.88rem;line-height:1.45;overflow-wrap:anywhere}
        .ec-prob-links a{font-size:.82rem;color:#1d6fa4;text-decoration:none;border:1px solid var(--border,#2c2c38);border-radius:6px;padding:4px 9px;background:var(--surface,#1c1c24)}
        .ec-steps{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 14px;font-size:.85rem}
        .ec-steps span{text-align:center;min-width:0;overflow-wrap:anywhere}
        @media(max-width:560px){.ec-grid{grid-template-columns:1fr}}
      `}</style>

      <h1 style={{ margin: "0 0 4px", fontSize: "1.6rem" }}>Edit Comic Details</h1>
      <p style={{ color: "var(--muted,#888)", margin: "0 0 16px", fontSize: ".9rem", maxWidth: "62ch" }}>
        Find a comic, edit any field, and Save to export an edit file. Review and apply it on the Mac with{" "}
        <code>python3 brb_review_edits.py</code> (bundled into <code>brb_all</code>). Deletions export a removal request — nothing changes in inventory until you apply it.
      </p>

      {focus && (() => {
        const it = focus.items[focus.idx];
        return (
          <div className="ec-focus">
            <div className="ec-focus-top">
              <b>🎯 {focus.label}</b>
              <span>{focus.idx + 1} of {focus.items.length}</span>
            </div>
            <div className="ec-focus-btns">
              <button disabled={focus.idx === 0} onClick={() => goFocus(focus.idx - 1)}>‹ Prev problem</button>
              <button disabled={focus.idx >= focus.items.length - 1} onClick={() => goFocus(focus.idx + 1)}>Next problem ›</button>
              <button onClick={() => { if (leaveOk()) window.dispatchEvent(new CustomEvent("brb:navigate", { detail: { tab: "datafix" } })); }}>↩ Data Fix</button>
              <button onClick={endFocus}>✕ End</button>
            </div>
            {!findItem(it) && <div className="ec-focus-miss">“{focusQuery(it)}” isn't in the current data (already fixed or renamed?) — skip it with Next.</div>}
          </div>
        );
      })()}

      <input
        value={q}
        onChange={e => setQ(e.target.value)}
        placeholder="Search title / issue / box / signer…"
        style={{ width: "100%", boxSizing: "border-box", padding: "10px 12px", borderRadius: 8, border: "1.5px solid var(--border,#2c2c38)", background: "var(--surface,#1c1c24)", color: "var(--text,#eee)", font: "inherit", fontSize: "0.95rem" }}
      />

      {!selected && q.trim().length >= 2 && (
        <div className="ec-res">
          {results.length === 0 ? (
            <div style={{ padding: 12, color: "var(--muted)" }}>No matches.</div>
          ) : results.map(c => (
            <button key={idOf(c)} className="ec-row" onClick={() => select(c)}>
              <b>{c.Title}</b> #{c.Issue}{c.Volume && c.Volume !== "1" ? ` · Vol ${c.Volume}` : ""} · Box {c.Box}
              {c.Year ? ` · ${c.Year}` : ""}{c.Signed_By ? ` · ✍ ${c.Signed_By}` : ""}{c.Condition ? ` · ${c.Condition}` : ""}
              {entryOf(c) ? ` · #${entryOf(c)}` : <span style={{ color: "#b45309" }}> · no entry #</span>}
            </button>
          ))}
        </div>
      )}

      {selected && (
        <div style={{ marginTop: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 14, marginBottom: 14 }}>
            <div style={{ display: "flex", gap: 14, alignItems: "flex-start", minWidth: 0 }}>
              <CoverImage comic={selected} width={88} height={132} objectFit="contain"
                style={{ borderRadius: 4, background: "#0d0d12", border: "1px solid var(--border,#2c2c38)", flexShrink: 0 }} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: "1.05rem" }}>{selected.Title} #{selected.Issue}</div>
                <div style={{ fontSize: ".82rem", color: "var(--muted,#888)", marginTop: 2 }}>
                  {selected.Publisher}{selected.Volume && selected.Volume !== "1" ? ` · Vol ${selected.Volume}` : ""} · Box {selected.Box}
                </div>
                {selected.Signed_By && <div style={{ fontSize: ".82rem", color: "var(--red,#c0392b)", marginTop: 2 }}>✍ {selected.Signed_By}</div>}
                <div style={{ marginTop: 6 }}><IncorrectCoverButton comic={selected as never} compact /></div>
                <div style={{ fontSize: ".78rem", color: "var(--muted,#888)", marginTop: 2 }}>
                  {selected.Year || "?"} · {entryOf(selected) ? `entry #${entryOf(selected)}` : fieldsLocked
                    ? <span style={{ color: "#e0556f", fontWeight: 600 }}>no entry # · {lookAlikes} look-alike{lookAlikes === 1 ? "" : "s"} - fields locked (Fandom link still works)</span>
                    : <span style={{ color: "#b45309", fontWeight: 600 }}>no entry # yet - edits match on title/issue/volume/box</span>}
                </div>
              </div>
            </div>
            <button onClick={() => { setSelId(null); setForm({}); setDel(false); setSaved(null); }}
              style={{ background: "var(--surface2,#26262f)", border: "1px solid var(--border,#2c2c38)", color: "var(--muted2,#aaa)", borderRadius: 6, padding: "6px 12px", cursor: "pointer", font: "inherit", fontSize: ".82rem", flexShrink: 0 }}>
              ← Pick another
            </button>
          </div>

          {(() => {
            const it = focus?.items[focus.idx];
            const fromFocus = it && findItem(it) && idOf(findItem(it)!) === idOf(selected) ? [it] : [];
            const logged = openItems.filter(o => o.title.trim().toLowerCase() === selected.Title.trim().toLowerCase()
              && nIss(o.issue) === nIss(selected.Issue) && (!o.box || o.box === String(selected.Box)));
            const probs = [...fromFocus, ...logged.filter(o => !fromFocus.some(f => f.problem === o.problem))];
            return (
              <div className="ec-prob">
                {probs.length ? probs.map((p, i) => (
                  <div key={i}><b>⚠ Problem:</b> {p.problem}{p.next && <div style={{ marginTop: 3, color: "#b45309" }}>→ <b>Next:</b> {p.next}</div>}</div>
                )) : <div style={{ color: "var(--muted,#888)" }}>No logged problem on this book.</div>}
                <div className="ec-prob-links">
                  {probs.filter(p => p.link).map((p, i) => <a key={i} href={p.link} target="_blank" rel="noopener noreferrer">🔗 {p.linkLabel || "Check this page"} ↗</a>)}
                  <a href={fandomGuess(selected)} target="_blank" rel="noopener noreferrer">🔍 Fandom guess: {selected.Title} Vol {selected.Volume || "1"} #{nIss(selected.Issue)} ↗</a>
                </div>
              </div>
            );
          })()}

          {siblings.length > 1 && (
            <div className="ec-steps">
              <button disabled={sibIdx <= 0} onClick={() => goSibling(-1)}>‹ #{sibIdx > 0 ? nIss(siblings[sibIdx - 1].Issue) : ""}</button>
              <span>{sibIdx + 1} of {siblings.length} in <b>{selected.Title}</b></span>
              <button disabled={sibIdx >= siblings.length - 1} onClick={() => goSibling(1)}>#{sibIdx < siblings.length - 1 ? nIss(siblings[sibIdx + 1].Issue) : ""} ›</button>
            </div>
          )}

          <div className="ec-grid">
            {FIELDS.map(({ key, label, wide }) => (
              <div key={key as string} className={`ec-f${wide ? " wide" : ""}`}>
                <label>{label}</label>
                <input
                  className={changedKeys.has(key as string) ? "chg" : ""}
                  value={form[key as string] ?? ""}
                  disabled={del || fieldsLocked}
                  onChange={e => setField(key as string, e.target.value)}
                />
              </div>
            ))}
          </div>

          <div className="ec-f wide" style={{ marginTop: 12 }}>
            <label>Fandom page (fixes cover, credits, date &amp; volume on the next brb_all)</label>
            <input className={fandomChanged() ? "chg" : ""} value={fandom} disabled={del}
              placeholder="https://marvel.fandom.com/wiki/Amazing_Spider-Man_Vol_7_1004"
              onChange={e => { setFandom(e.target.value); setSaved(null); }} />
            {fandom.trim() && !isUrl(fandom) && <div style={{ color: "#e0556f", fontSize: ".75rem", marginTop: 3 }}>Paste the full link (starts with https://)</div>}
            {selected && !del && (
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 6, fontSize: ".8rem" }}>
                {isMarvelDC ? (
                  guess === null ? <button type="button" className="ec-guess" onClick={findGuess}>🔍 Best Fandom guess</button>
                  : guess === "busy" ? <span style={{ color: "var(--muted2,#aaa)" }}>Searching the wiki…</span>
                  : guess === "none" ? <span style={{ color: "var(--muted2,#aaa)" }}>No matching page found — try the search ↗ below</span>
                  : <>
                      <span style={{ fontWeight: 700, color: guess.strong ? "#16a34a" : "#d97706" }}>{guess.strong ? "✓" : "⚠"} {guess.page}</span>
                      <span style={{ color: "var(--muted2,#aaa)" }}>{guess.why}</span>
                      <a href={guess.url} target="_blank" rel="noopener noreferrer">Check ↗</a>
                      <button type="button" className="ec-guess" onClick={() => { setFandom(guess.url); setSaved(null); }}>Use this</button>
                    </>
                ) : null}
                <a href={`https://www.google.com/search?q=${encodeURIComponent(`${selected.Title} #${String(selected.Issue).replace(/^#/, "")} ${selected.Year || ""} ${selected.Publisher || ""} fandom comic`)}`}
                  target="_blank" rel="noopener noreferrer">Search the web ↗</a>
              </div>
            )}
          </div>

          <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 18, color: del ? "#e0556f" : "var(--muted2,#aaa)", cursor: "pointer", fontWeight: 600 }}>
            <input type="checkbox" checked={del} onChange={e => setDel(e.target.checked)} />
            Delete this comic from inventory
          </label>

          <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 16 }}>
            <button onClick={save}
              style={{ background: del ? "#c0392b" : "var(--red,#c0392b)", color: "#fff", border: "none", borderRadius: 8, padding: "10px 20px", cursor: "pointer", font: "inherit", fontWeight: 600 }}>
              {del ? "Export deletion request" : `Save & export (${nChanges} change${nChanges === 1 ? "" : "s"})`}
            </button>
            {saved && <span style={{ color: "#2ec28a", fontSize: ".86rem" }}>✓ Exported {saved} — brb_all picks it up from Downloads</span>}
          </div>
        </div>
      )}
    </div>
  );
}
