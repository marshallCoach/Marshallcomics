// "🛡 To slab" (Dec 19, Robert): find a book, give it its CGC grade and the photo of its slab. Linked from Home's MVPs.
// Save downloads one Edit Comic file (comic_edit_*.json): brb_all step 7b (brb_review_edits) sets Condition to
// "CGC <grade>" (and the box to CC10 if ticked), saves the photo to public/slabbed/ and lists it in
// src/data/slab_photos_extra.json - so the Slabbed page, Home's "Signed by" and the comic pop-up all show it.
import { useMemo, useState } from "react";
import { DATA, type Comic } from "@/data/data";
import { CoverImage } from "@/components/CoverImage";
import { slabPhotoUrl, slabGrade, isSlab } from "@/components/Slab";

const comics = DATA.comics as Comic[];
const GRADES = ["10.0", "9.9", "9.8", "9.6", "9.4", "9.2", "9.0", "8.5", "8.0", "7.5", "7.0", "6.5", "6.0", "5.5", "5.0",
  "4.5", "4.0", "3.5", "3.0", "2.5", "2.0", "1.8", "1.5", "1.0", "0.5"];
const LABELS = ["Universal", "Signature Series", "Qualified", "Restored", "Conserved"];
const PAGES = ["White", "Off-white to white", "Off-white", "Cream to off-white", "Cream"];
const iss = (c: Comic) => String(c.Issue ?? "").replace(/^#/, "");
const norm = (s: string) => s.toLowerCase().replace(/^the\s+/, "").replace(/[^a-z0-9#. ]+/g, " ").replace(/\s+/g, " ").trim();
const entryOf = (c: Comic) => String((c as { Entry?: string }).Entry ?? "").trim();
const keyOf = (c: Comic) => entryOf(c) || `${c.Title}|${c.Issue}|${c.Volume}|${c.Box}`;

/** Shrink a phone photo in the browser (longest side 1600px, JPEG) so the export stays small. */
function shrink(file: File): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onerror = () => rej(new Error("read"));
    r.onload = () => {
      const img = new Image();
      img.onerror = () => rej(new Error("image"));
      img.onload = () => {
        const k = Math.min(1, 1600 / Math.max(img.width, img.height));
        const cv = document.createElement("canvas");
        cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
        cv.getContext("2d")!.drawImage(img, 0, 0, cv.width, cv.height);
        res(cv.toDataURL("image/jpeg", 0.85));
      };
      img.src = String(r.result);
    };
    r.readAsDataURL(file);
  });
}

export default function ToSlab() {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<Comic | null>(null);
  const [grade, setGrade] = useState("");
  const [label, setLabel] = useState("Universal");
  const [signed, setSigned] = useState("");
  const [cert, setCert] = useState("");
  const [pages, setPages] = useState("White");
  const [notes, setNotes] = useState("");
  const [toCC10, setToCC10] = useState(false);
  const [photo, setPhoto] = useState("");       // data URL from a file
  const [photoUrl, setPhotoUrl] = useState("");  // or a pasted image link
  const [msg, setMsg] = useState("");
  const [done, setDone] = useState<string[]>([]);

  const hits = useMemo(() => {
    const s = norm(q);
    if (s.length < 2) return [];
    const parts = s.split(" ");
    const num = parts.find(p => /^#?\d/.test(p))?.replace("#", "");
    const words = parts.filter(p => !/^#?\d/.test(p) || !num);
    return comics.filter(c => {
      const t = norm(String(c.Title));
      return words.every(w => t.includes(w) || (num && w === num)) && (!num || iss(c) === num || t.includes(num));
    }).sort((a, b) => Number(isSlab(b)) - Number(isSlab(a)) || String(a.Title).localeCompare(String(b.Title))
      || parseFloat(iss(a)) - parseFloat(iss(b))).slice(0, 40);
  }, [q]);

  function pick(c: Comic) {
    setSel(c); setMsg("");
    setGrade(slabGrade(c)); setLabel("Universal"); setSigned(String(c.Signed_By || "")); setCert(""); setPages("White");
    setNotes(""); setToCC10(false); setPhoto(""); setPhotoUrl("");
    setTimeout(() => document.getElementById("ts-editor")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  }

  async function onFile(f?: File) {
    if (!f) return;
    try { setPhoto(await shrink(f)); setPhotoUrl(""); } catch { setMsg("Couldn't read that photo - try another file"); }
  }

  function save() {
    if (!sel) return;
    if (!grade) { setMsg("Pick the grade on the slab"); return; }
    const url = photoUrl.trim();
    if (url && !/^https?:\/\/\S+$/i.test(url)) { setMsg("The image link must start with http"); return; }
    const changes: Record<string, string> = {};
    if (String(sel.Condition || "").trim() !== `CGC ${grade}`) changes.Condition = `CGC ${grade}`;
    if (toCC10 && String(sel.Box || "").toUpperCase() !== "CC10") changes.Box = "CC10";
    const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
    const payload = {
      type: "comic-edit",
      exportedAt: new Date().toISOString(),
      match: { Title: sel.Title, Issue: sel.Issue, Volume: sel.Volume || "1", Box: sel.Box, Signed_By: sel.Signed_By || "", Entry: entryOf(sel) },
      delete: false,
      changes,
      before: Object.fromEntries(Object.keys(changes).map(k => [k, String((sel as unknown as Record<string, unknown>)[k] ?? "")])),
      slab: { grade, label, signed: label === "Signature Series" ? signed.trim() : "", cert: cert.trim(), pages, notes: notes.trim(),
              year: String(sel.Year ?? "").slice(0, 4), box: toCC10 ? "CC10" : String(sel.Box ?? ""),
              image: photo || undefined, image_url: !photo && url ? url : undefined },
    };
    const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `comic_edit_${stamp}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    setDone(d => [...d, keyOf(sel)]);
    setMsg(`✓ Saved ${sel.Title} #${iss(sel)} - CGC ${grade}${photo || url ? " + slab photo" : ""}. It lands on the next brb_all run.`);
  }

  const current = sel ? slabPhotoUrl({ Title: sel.Title, Issue: String(sel.Issue), Year: sel.Year, Box: sel.Box }) : null;
  const preview = photo || (/^https?:\/\//i.test(photoUrl.trim()) ? photoUrl.trim() : "") || current || "";

  return (
    <div className="ts">
      <style>{CSS}</style>
      <h1>🛡 To slab</h1>
      <p className="ts-sub">Find a book, set its CGC grade and add the photo of its slab. Save downloads one file - the next brb_all run
        sets the grade, stores the photo and shows it everywhere slabs appear.</p>
      {msg && <div className={`ts-msg${msg.startsWith("✓") ? " ok" : ""}`}>{msg}</div>}
      <input className="ts-q" value={q} onChange={e => setQ(e.target.value)} placeholder="Search a book - e.g. hulk 181, absolute batman 1"
        aria-label="Search a book" autoFocus />
      {q.trim().length >= 2 && !hits.length && <p className="ts-sub">No book matches that.</p>}
      <div className="ts-hits">
        {hits.map(c => (
          <button key={keyOf(c) + c.Box} className={`ts-hit${sel && keyOf(sel) === keyOf(c) ? " on" : ""}`} onClick={() => pick(c)}>
            <CoverImage comic={c} width={44} height={66} titleLink={false} />
            <span className="ts-t"><b>{c.Title} #{iss(c)}</b>
              <span>Vol {c.Volume || "1"} · {c.Year} · Box {c.Box}{c.Condition ? ` · ${c.Condition}` : ""}</span>
              {done.includes(keyOf(c)) && <span className="ts-done">✓ saved this session</span>}
            </span>
            {isSlab(c) && <span className="ts-badge">{slabGrade(c) ? `CGC ${slabGrade(c)}` : "Slab box"}</span>}
          </button>
        ))}
      </div>

      {sel && (
        <section id="ts-editor" className="ts-ed">
          <div className="ts-ed-head">
            <CoverImage comic={sel} width={90} height={135} titleLink={false} />
            <div className="ts-t"><b>{sel.Title} #{iss(sel)}</b>
              <span>Vol {sel.Volume || "1"} · {sel.Year} · {sel.Publisher} · Box {sel.Box}</span>
              <span>Now: {sel.Condition || "no condition"}{sel.Signed_By ? ` · signed ${sel.Signed_By}` : ""}</span></div>
          </div>
          <div className="ts-grid">
            <label>Grade on the slab
              <select value={grade} onChange={e => setGrade(e.target.value)}>
                <option value="">Pick…</option>{GRADES.map(g => <option key={g}>{g}</option>)}</select></label>
            <label>Label
              <select value={label} onChange={e => setLabel(e.target.value)}>{LABELS.map(l => <option key={l}>{l}</option>)}</select></label>
            {label === "Signature Series" && <label>Signed by (as on the label)
              <input value={signed} onChange={e => setSigned(e.target.value)} placeholder="e.g. Alex Ross on 5/30/23" /></label>}
            <label>Cert # (optional)
              <input value={cert} onChange={e => setCert(e.target.value)} inputMode="numeric" placeholder="e.g. 4260576009" /></label>
            <label>Page quality
              <select value={pages} onChange={e => setPages(e.target.value)}>{PAGES.map(p => <option key={p}>{p}</option>)}</select></label>
            <label className="ts-wide">Label notes (optional)
              <input value={notes} onChange={e => setNotes(e.target.value)} placeholder="e.g. Virgin variant cover" /></label>
            <label className="ts-check"><input type="checkbox" checked={toCC10} onChange={e => setToCC10(e.target.checked)} /> It now lives in the slab box (CC10)</label>
          </div>
          <div className="ts-photo">
            <div className="ts-pv">{preview ? <img src={preview} alt="Slab photo" /> : <span>No slab photo yet</span>}</div>
            <div className="ts-pin">
              <label className="ts-file">📷 Take or choose a photo
                <input type="file" accept="image/*" onChange={e => onFile(e.target.files?.[0])} /></label>
              <span className="ts-or">or paste an image link</span>
              <input value={photoUrl} onChange={e => { setPhotoUrl(e.target.value); if (e.target.value) setPhoto(""); }} placeholder="https://…jpg" aria-label="Slab image link" />
              {current && !photo && !photoUrl && <span className="ts-or">Showing the slab photo already on file - a new one replaces it.</span>}
            </div>
          </div>
          <button className="ts-save" onClick={save}>💾 Save &amp; export</button>
        </section>
      )}
    </div>
  );
}

const CSS = `
.ts{max-width:900px;margin:0 auto;padding:20px 16px 80px}
.ts h1{margin:0 0 4px;font-size:1.6rem}
.ts-sub{color:var(--muted,#6e6e73);font-size:.86rem;max-width:70ch;margin:0 0 12px}
.ts-msg{background:#fef3c7;color:#92400e;border-radius:10px;padding:8px 12px;font-weight:700;font-size:.85rem;margin:0 0 12px;overflow-wrap:anywhere}
.ts-msg.ok{background:#dcfce7;color:#166534}
.ts-q{width:100%;box-sizing:border-box;padding:11px 14px;border-radius:12px;border:1px solid var(--border,#d2d2d7);font-size:1rem;background:var(--surface,#fff);color:inherit;margin:0 0 10px}
.ts-hits{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr));gap:8px}
.ts-hit{display:flex;gap:10px;align-items:center;text-align:left;background:var(--surface,#fff);border:2px solid var(--border,#e5e5ea);border-radius:12px;padding:8px;cursor:pointer;color:inherit;font:inherit;min-width:0}
.ts-hit.on{border-color:#2563eb}
.ts-t{display:flex;flex-direction:column;min-width:0;overflow-wrap:anywhere;flex:1}
.ts-t span{font-size:.75rem;color:var(--muted,#6e6e73)}
.ts-done{color:#15803d!important;font-weight:700}
.ts-badge{flex:none;font-size:.66rem;font-weight:800;background:#1d1d1f;color:#fff;border-radius:999px;padding:3px 8px}
.ts-ed{margin-top:18px;background:var(--surface,#fff);border:1px solid var(--border,#e5e5ea);border-radius:14px;padding:14px;min-width:0}
.ts-ed-head{display:flex;gap:14px;align-items:flex-start;margin-bottom:12px;min-width:0}
.ts-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr));gap:10px}
.ts-grid label{display:flex;flex-direction:column;gap:4px;font-size:.78rem;font-weight:700;color:var(--muted2,#3a3a3c);min-width:0}
.ts-grid select,.ts-grid input,.ts-pin input{padding:9px 10px;border-radius:8px;border:1px solid var(--border,#d2d2d7);font-size:.9rem;background:var(--surface,#fff);color:inherit;min-width:0;box-sizing:border-box;width:100%}
.ts-grid .ts-wide{grid-column:1/-1}
.ts-grid .ts-check{flex-direction:row;align-items:center;gap:8px;grid-column:1/-1}
.ts-grid .ts-check input{width:auto}
.ts-photo{display:flex;flex-wrap:wrap;gap:14px;margin-top:14px;align-items:flex-start}
.ts-pv{width:160px;height:240px;border-radius:10px;background:var(--surface2,#f2f2f7);display:flex;align-items:center;justify-content:center;overflow:hidden;flex:none}
.ts-pv img{width:100%;height:100%;object-fit:contain}
.ts-pv span{font-size:.78rem;color:var(--muted,#6e6e73);text-align:center;padding:8px}
.ts-pin{display:flex;flex-direction:column;gap:8px;flex:1 1 220px;min-width:0}
.ts-file{display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:10px 14px;border-radius:10px;background:#2563eb;color:#fff;font-weight:700;cursor:pointer;font-size:.9rem}
.ts-file input{display:none}
.ts-or{font-size:.76rem;color:var(--muted,#6e6e73)}
.ts-save{margin-top:14px;width:100%;border:0;border-radius:12px;background:#16a34a;color:#fff;font-weight:800;font-size:1rem;padding:12px;cursor:pointer}
`;
