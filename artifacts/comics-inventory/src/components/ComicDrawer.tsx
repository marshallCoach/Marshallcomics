import { useEffect, useState, useCallback } from "react";
import IncorrectCoverButton from "@/components/IncorrectCoverButton";
import { ebayQuery, ebaySoldUrl, ebayLiveUrl } from "@/lib/ebayLink";
import { UPDATE_FIELDS, getComicFlag, setComicFlag, clearComicFlag } from "@/lib/comicFlags";
import { CoverImage, CoverModal, fmtPubDate } from "@/components/CoverImage";
import { acquiredLabel } from "@/lib/acquired";
import { ebayHeadline } from "@/utils/ebay";
import { fandomFor, loadFandomSources } from "@/lib/fandomFor";

export type DrawerComic = {
  Title: string;
  Issue: string;
  Volume?: string;
  Publisher?: string;
  Year?: string;
  Writer?: string;
  Artist?: string;
  Cover_Artist?: string;
  Arc?: string;
  Era?: string;
  Universe?: string;
  Key?: string;
  Key_Reason?: string;
  First_App?: string;
  Signed?: string;
  Signed_By?: string;
  Personal?: string;
  Condition?: string;
  CGC_Worth?: string;
  Value_NM?: string;
  Value_VF?: string;
  Start_Bid?: string;
  Platform?: string;
  Category?: string;
  Seller_Notes?: string;
  Story_Pitch?: string;
  Box?: string;
  Terrificon?: string;
  Imprint?: string;
  eBay_Avg?: number | null;
  eBay_Low?: number | null;
  eBay_High?: number | null;
  eBay_Count?: number | null;
  eBay_Median?: number | null;
};

function buildClaudePrompt(comic: DrawerComic, fields: string[], notes: string): string {
  const divider = "────────────────────────────────";
  const lines: string[] = [];

  lines.push("BOOK UPDATE REQUEST");
  lines.push(divider);
  lines.push(`Title:     ${comic.Title}`);
  lines.push(`Issue:     ${comic.Issue}${comic.Volume && comic.Volume !== "1" ? ` · Vol ${comic.Volume}` : ""}`);
  if (comic.Year)      lines.push(`Year:      ${comic.Year}`);
  if (comic.Publisher) lines.push(`Publisher: ${comic.Publisher}`);
  if (comic.Box)       lines.push(`Box:       ${comic.Box}`);
  if (comic.Era)       lines.push(`Era:       ${comic.Era}`);
  lines.push("");

  if (fields.length > 0) {
    lines.push("FIELDS TO UPDATE");
    lines.push(divider);
    fields.forEach(f => lines.push(`• ${f}`));
    lines.push("");
  }

  if (notes.trim()) {
    lines.push("NOTES");
    lines.push(divider);
    lines.push(notes.trim());
    lines.push("");
  }

  lines.push("CURRENT BOOK DATA");
  lines.push(divider);
  const dataFields: [string, string | undefined][] = [
    ["Title",        comic.Title],
    ["Issue",        comic.Issue],
    ["Volume",       comic.Volume],
    ["Publisher",    comic.Publisher],
    ["Year",         comic.Year],
    ["Box",          comic.Box],
    ["Era",          comic.Era],
    ["Universe",     comic.Universe],
    ["Imprint",      comic.Imprint],
    ["Writer",       comic.Writer],
    ["Artist",       comic.Artist],
    ["Cover Artist", comic.Cover_Artist],
    ["Arc / Event",  comic.Arc],
    ["Key",          comic.Key],
    ["Key Reason",   comic.Key_Reason],
    ["First App",    comic.First_App],
    ["Signed",       comic.Signed],
    ["Signed By",    comic.Signed_By],
    ["Personalization", comic.Personal],
    ["Condition",    comic.Condition],
    ["Value NM",     comic.Value_NM],
    ["Value VF",     comic.Value_VF],
    ["CGC Worth",    comic.CGC_Worth],
    ["Start Bid",    comic.Start_Bid],
    ["Platform",     comic.Platform],
    ["Category",     comic.Category],
    ["Story Pitch",  comic.Story_Pitch],
    ["Seller Notes", comic.Seller_Notes],
    ["Terrificon",   comic.Terrificon],
  ];
  dataFields.forEach(([label, val]) => {
    if (val && val !== "nan" && val.trim()) {
      lines.push(`${label.padEnd(16)}: ${val}`);
    }
  });
  lines.push("");
  lines.push(divider);
  lines.push("Please verify and update the flagged fields for this comic book entry.");

  return lines.join("\n");
}

function NotesModal({ comic, comicKey, fields, notes, onFieldsChange, onNotesChange, onClose }: {
  comic: DrawerComic;
  comicKey: string;
  fields: string[];
  notes: string;
  onFieldsChange: (fields: string[]) => void;
  onNotesChange: (notes: string) => void;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);

  const toggleField = (field: string) => {
    const next = fields.includes(field) ? fields.filter(f => f !== field) : [...fields, field];
    onFieldsChange(next);
    setComicFlag(comicKey, next, notes);
  };

  const handleNotesChange = (val: string) => {
    onNotesChange(val);
    setComicFlag(comicKey, fields, val);
  };

  const copyForClaude = async () => {
    const prompt = buildClaudePrompt(comic, fields, notes);
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      // Fallback: select a textarea
      const ta = document.getElementById("claude-prompt-preview") as HTMLTextAreaElement;
      if (ta) { ta.select(); document.execCommand("copy"); setCopied(true); setTimeout(() => setCopied(false), 2200); }
    }
  };

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  const prompt = buildClaudePrompt(comic, fields, notes);

  return (
    <>
      <div onClick={onClose} style={{ position:"fixed", inset:0, zIndex:9000, background:"rgba(0,0,0,0.55)" }} />
      <div style={{
        position:"fixed", top:"50%", left:"50%", transform:"translate(-50%,-50%)",
        zIndex:9001,
        width:"min(640px, 94vw)", maxHeight:"88vh",
        background:"var(--bg)", border:"2px solid #d97706",
        borderRadius:10, boxShadow:"0 20px 60px rgba(0,0,0,0.35)",
        display:"flex", flexDirection:"column",
        animation:"drawerSlideIn 0.18s ease-out",
      }}>
        {/* Header */}
        <div style={{ background:"#92400e", padding:"14px 18px 12px", borderRadius:"8px 8px 0 0", flexShrink:0 }}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start" }}>
            <div>
              <div style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"2px", color:"rgba(255,255,255,0.7)", marginBottom:3 }}>UPDATE NOTES</div>
              <div style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"2px", color:"#fff", lineHeight:1.1 }}>
                {comic.Title} <span style={{ opacity:0.75 }}>{comic.Issue}</span>
              </div>
              {(comic.Publisher || comic.Year || comic.Box) && (
                <div style={{ fontSize:"0.875rem", color:"rgba(255,255,255,0.65)", marginTop:4, fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" }}>
                  {[comic.Publisher, comic.Year, comic.Box ? `Box ${comic.Box}` : ""].filter(Boolean).join(" · ")}
                </div>
              )}
            </div>
            <button onClick={onClose} style={{ background:"rgba(255,255,255,0.2)", border:"none", color:"#fff", borderRadius:6, width:30, height:30, cursor:"pointer", fontSize:"0.875rem", display:"flex", alignItems:"center", justifyContent:"center", flexShrink:0 }}>×</button>
          </div>
        </div>

        {/* Scrollable body */}
        <div style={{ flex:1, overflowY:"auto", padding:"18px 20px" }}>

          {/* Field selector */}
          <div style={{ marginBottom:18 }}>
            <div style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"2px", color:"var(--muted)", marginBottom:8 }}>
              FIELDS NEEDING UPDATE
              {fields.length > 0 && <span style={{ marginLeft:8, color:"#d97706" }}>({fields.length} selected)</span>}
            </div>
            <div style={{ display:"flex", flexWrap:"wrap", gap:6 }}>
              {UPDATE_FIELDS.map(field => {
                const active = fields.includes(field);
                return (
                  <button
                    key={field}
                    onClick={() => toggleField(field)}
                    style={{
                      fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"1px",
                      padding:"5px 11px",
                      border:`1.5px solid ${active ? "#d97706" : "var(--border)"}`,
                      background: active ? "#d97706" : "var(--surface2)",
                      color: active ? "#fff" : "var(--muted2)",
                      borderRadius:4, cursor:"pointer", transition:"all 0.1s",
                    }}
                  >{field}</button>
                );
              })}
            </div>
          </div>

          {/* Notes field */}
          <div style={{ marginBottom:18 }}>
            <div style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"2px", color:"var(--muted)", marginBottom:6 }}>NOTES</div>
            <textarea
              value={notes}
              onChange={e => handleNotesChange(e.target.value)}
              placeholder="What needs to be corrected or added? Include any known values, sources, or context that will help…"
              style={{
                width:"100%", boxSizing:"border-box",
                padding:"10px 12px", minHeight:100,
                fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", lineHeight:1.6,
                color:"var(--text)", background:"var(--surface)",
                border:"1.5px solid var(--border)", borderRadius:6,
                resize:"vertical", outline:"none",
              }}
              onFocus={e => e.currentTarget.style.borderColor = "#d97706"}
              onBlur={e => e.currentTarget.style.borderColor = "var(--border)"}
            />
          </div>

          {/* Claude prompt preview */}
          <div>
            <div style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"2px", color:"var(--muted)", marginBottom:6 }}>CLAUDE PROMPT PREVIEW</div>
            <textarea
              id="claude-prompt-preview"
              readOnly
              value={prompt}
              style={{
                width:"100%", boxSizing:"border-box",
                padding:"10px 12px", height:160,
                fontFamily:"'Courier New',monospace", fontSize:"0.875rem", lineHeight:1.5,
                color:"var(--muted2)", background:"var(--surface)",
                border:"1px solid var(--border)", borderRadius:6,
                resize:"none", outline:"none",
              }}
            />
          </div>
        </div>

        {/* Footer */}
        <div style={{ padding:"12px 20px", borderTop:"1px solid var(--border)", flexShrink:0, display:"flex", gap:8 }}>
          <button
            onClick={copyForClaude}
            style={{
              flex:2, padding:"10px 0",
              fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"1.5px",
              background: copied ? "#16a34a" : "#d97706",
              border:"none", borderRadius:6, color:"#fff", cursor:"pointer", transition:"background 0.2s",
            }}
          >
            {copied ? "✓ Copied to Clipboard" : "Copy for Claude →"}
          </button>
          <button
            onClick={onClose}
            style={{
              flex:1, padding:"10px 0",
              fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"1.5px",
              background:"var(--surface2)", border:"1px solid var(--border)", borderRadius:6,
              color:"var(--muted2)", cursor:"pointer",
            }}
          >
            Done
          </button>
        </div>
      </div>
    </>
  );
}

export default function ComicDrawer({ comic, comicKey, onClose, onFlagChange }: {
  comic: DrawerComic | null;
  comicKey?: string;
  onClose: () => void;
  onFlagChange?: () => void;
}) {
  const [flagged,        setFlagged]        = useState(false);
  const [selectedFields, setSelectedFields] = useState<string[]>([]);
  const [notes,          setNotes]          = useState("");
  const [showNotes,      setShowNotes]      = useState(false);
  const [coverModalUrl,  setCoverModalUrl]  = useState<string | null | undefined>(undefined);

  // Load flag state when comic / key changes
  useEffect(() => {
    if (!comicKey) { setFlagged(false); setSelectedFields([]); setNotes(""); setShowNotes(false); return; }
    const existing = getComicFlag(comicKey);
    if (existing !== null) {
      setFlagged(true);
      setSelectedFields(existing.fields);
      setNotes(existing.notes || "");
    } else {
      setFlagged(false);
      setSelectedFields([]);
      setNotes("");
      setShowNotes(false);
    }
  }, [comicKey]);

  useEffect(() => {
    if (!comic) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (showNotes) { setShowNotes(false); }
        else { onClose(); }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [comic, onClose, showNotes]);

  const toggleFlag = useCallback(() => {
    if (!comicKey) return;
    if (flagged) {
      clearComicFlag(comicKey);
      setFlagged(false);
      setSelectedFields([]);
      setNotes("");
      setShowNotes(false);
    } else {
      setComicFlag(comicKey, [], "");
      setFlagged(true);
    }
    onFlagChange?.();
  }, [comicKey, flagged, onFlagChange]);

  const handleFieldsChange = useCallback((fields: string[]) => {
    setSelectedFields(fields);
    onFlagChange?.();
  }, [onFlagChange]);

  const [fsrc, setFsrc] = useState<{ links: Record<string, string>; overrides: Record<string, string> }>({ links: {}, overrides: {} });
  useEffect(() => { let live = true; loadFandomSources().then(x => { if (live) setFsrc(x); }); return () => { live = false; }; }, []);
  const handleNotesChange = useCallback((n: string) => {
    setNotes(n);
  }, []);

  if (!comic) return null;
  const fd = fandomFor(comic as never, fsrc.links, fsrc.overrides);

  const isKey    = (comic.Key    || "").toUpperCase() === "YES";
  const isSigned = (comic.Signed || "").toUpperCase() === "YES";
  const cvUrl    = `https://comicvine.gamespot.com/search/?q=${encodeURIComponent(comic.Title+" "+comic.Issue)}&resources=issue`;

  const pubColor: Record<string, string> = {
    MARVEL:"#c8102e", DC:"#1d6fa4", IMAGE:"#f97316", IDW:"#22c55e",
    "DARK HORSE":"#7c3aed", VALIANT:"#8b2be2",
  };
  const accentColor = pubColor[(comic.Publisher||"").toUpperCase()] || "#6b7280";

  function isVerify(signedBy?: string) {
    if (!signedBy) return false;
    const lower = signedBy.toLowerCase();
    return lower.includes("verify") || lower.includes("unconfirmed");
  }

  function Row({ label, val }: { label: string; val?: string }) {
    if (!val || val === "nan" || val.trim() === "") return null;
    return (
      <div style={{ display:"flex", gap:8, padding:"7px 0", borderBottom:"1px solid var(--border)" }}>
        <div style={{ flex:"0 0 110px", fontSize:"0.875rem", fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", letterSpacing:"1.5px", color:"var(--muted)", paddingTop:1 }}>{label}</div>
        <div style={{ flex:1, fontSize:"0.875rem", color:"var(--text)", lineHeight:1.5 }}>{val}</div>
      </div>
    );
  }

  const hasFieldsOrNotes = selectedFields.length > 0 || notes.trim().length > 0;

  return (
    <>
      {/* Overlay */}
      <div onClick={onClose} style={{ position:"fixed", inset:0, zIndex:8888, background:"rgba(0,0,0,0.4)", backdropFilter:"blur(1px)" }} />

      {/* Drawer */}
      <div style={{
        position:"fixed", top:0, right:0, bottom:0, zIndex:8889,
        width:"min(480px, 92vw)",
        background:"var(--bg)",
        borderLeft:"2px solid var(--border)",
        boxShadow:"-12px 0 40px rgba(0,0,0,0.2)",
        display:"flex", flexDirection:"column",
        animation:"drawerSlideIn 0.22s ease-out",
      }}>

        {/* Header strip */}
        <div style={{ background: flagged ? "#92400e" : accentColor, padding:"14px 18px 12px", flexShrink:0, transition:"background 0.2s" }}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start" }}>
            <div style={{ flex:1, paddingRight:12 }}>
              <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                <div style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"1.75rem", letterSpacing:"2px", color:"#fff", lineHeight:1.1 }}>{comic.Title}</div>
                {flagged && (
                  <span style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"1.5px", background:"rgba(255,255,255,0.25)", color:"#fff", border:"1px solid rgba(255,255,255,0.4)", borderRadius:3, padding:"2px 7px", flexShrink:0 }}>
                    UPDATE{selectedFields.length > 0 ? ` · ${selectedFields.length}` : ""}
                  </span>
                )}
              </div>
              <div style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"1px", color:"rgba(255,255,255,0.8)", marginTop:4 }}>
                {comic.Issue}
                {comic.Volume && comic.Volume !== "1" && <span style={{ marginLeft:6, fontSize:"0.875rem", background:"rgba(255,255,255,0.2)", borderRadius:3, padding:"1px 6px" }}>Vol {comic.Volume}</span>}
                {comic.Year && <span style={{ marginLeft:8, opacity:0.7 }}>{comic.Year}</span>}
              </div>
            </div>
            <button onClick={onClose} style={{ background:"rgba(255,255,255,0.2)", border:"none", color:"#fff", borderRadius:6, width:30, height:30, cursor:"pointer", fontSize:"0.875rem", display:"flex", alignItems:"center", justifyContent:"center", flexShrink:0 }}>×</button>
          </div>

          {/* Badges */}
          <div style={{ display:"flex", gap:5, marginTop:8, flexWrap:"wrap" }}>
            {comic.Publisher && <span style={{ fontSize:"0.875rem", fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", letterSpacing:"1px", background:"rgba(255,255,255,0.2)", color:"#fff", borderRadius:3, padding:"2px 7px" }}>{comic.Publisher}</span>}
            {comic.Era       && <span style={{ fontSize:"0.875rem", fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", letterSpacing:"1px", background:"rgba(255,255,255,0.15)", color:"rgba(255,255,255,0.9)", borderRadius:3, padding:"2px 7px" }}>{comic.Era}</span>}
            {comic.Box       && <span style={{ fontSize:"0.875rem", fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", letterSpacing:"1px", background:"rgba(255,255,255,0.15)", color:"rgba(255,255,255,0.9)", borderRadius:3, padding:"2px 7px" }}>Box {comic.Box}</span>}
            {isKey    && <span style={{ fontSize:"0.875rem", fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", letterSpacing:"1px", background:"#fff8e0", color:"#8a6000", borderRadius:3, padding:"2px 7px" }}>★ KEY</span>}
            {isSigned && !isVerify(comic.Signed_By) && <span style={{ fontSize:"0.875rem", fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", letterSpacing:"1px", background:"#f3e8ff", color:"#7c3aed", borderRadius:3, padding:"2px 7px" }}>✍ SIGNED</span>}
            {isSigned &&  isVerify(comic.Signed_By) && <span style={{ fontSize:"0.875rem", fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", letterSpacing:"1px", background:"#fef3c7", color:"#92400e", borderRadius:3, padding:"2px 7px" }}>✍ SIGNED — VERIFY</span>}
          </div>
        </div>

        {/* Scrollable body */}
        <div style={{ flex:1, overflowY:"auto", padding:"16px 18px" }}>

          {/* Cover image */}
          <div style={{ display:"flex", gap:14, marginBottom:14, alignItems:"flex-start" }}>
            <CoverImage
              comic={{ ...comic, Publisher: comic.Publisher ?? "", Year: comic.Year ?? "" }}
              width={80}
              height={120}
              objectFit="contain"
              onClick={(large) => setCoverModalUrl(large)}
              style={{ flexShrink:0, boxShadow:"0 4px 16px rgba(0,0,0,0.18)", borderRadius:5, background:"transparent" }}
            />
            <div style={{ flex:1, minWidth:0 }}>
              {isKey && comic.Key_Reason && (
                <div style={{ background:"#fff8e0", border:"1.5px solid #fde68a", borderRadius:6, padding:"8px 12px" }}>
                  <div style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"2px", color:"#8a6000", marginBottom:3 }}>KEY REASON</div>
                  <div style={{ fontSize:"0.875rem", color:"#5a4000", lineHeight:1.5 }}>{comic.Key_Reason}</div>
                  {comic.First_App && <div style={{ marginTop:4, fontSize:"0.875rem", color:"#8a6000", fontWeight:600 }}>1st App: {comic.First_App}</div>}
                </div>
              )}
              {(!isKey || !comic.Key_Reason) && comic.Story_Pitch && comic.Story_Pitch.trim() && comic.Story_Pitch !== "nan" && (
                <div style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", color:"var(--muted2)", lineHeight:1.5, fontStyle:"italic" }}>
                  "{comic.Story_Pitch.substring(0, 180)}"
                </div>
              )}
            </div>
          </div>

          {/* Story pitch (full, shown below the cover/key row for keys; shown normally for non-keys) */}
          {!isKey && comic.Story_Pitch && comic.Story_Pitch.trim() && comic.Story_Pitch !== "nan" && (
            <div style={{ background:"var(--surface)", border:"1px solid var(--border)", borderRadius:6, padding:"10px 14px", marginBottom:12, fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", color:"var(--text)", lineHeight:1.6, fontStyle:"italic" }}>
              "{comic.Story_Pitch}"
            </div>
          )}

          {/* Data rows */}
          <Row label="Writer"       val={comic.Writer} />
          <Row label="Artist"       val={comic.Artist} />
          <Row label="Cover Artist" val={comic.Cover_Artist} />
          <Row label="Arc / Event"  val={comic.Arc} />
          <Row label="Universe"     val={comic.Universe} />
          <Row label="Published"    val={fmtPubDate((comic as { Pub_Date?: string }).Pub_Date)} />
          <Row label="Acquired"     val={acquiredLabel(comic)} />
          <Row label="Imprint"      val={comic.Imprint} />
          <Row label="Condition"    val={comic.Condition} />
          <Row label="Value NM"     val={comic.Value_NM} />
          <Row label="Value VF"     val={comic.Value_VF} />
          <Row label="CGC Worth"    val={comic.CGC_Worth} />
          <Row label="Start Bid"    val={comic.Start_Bid} />
          <Row label="Platform"     val={comic.Platform} />
          <Row label="Category"     val={comic.Category} />
          <Row label="Terrificon"   val={comic.Terrificon} />

          {/* eBay market data — headline is the LOWER of median & avg */}
          {ebayHeadline(comic) != null && (
            <div style={{ marginTop:10, background:"var(--surface)", border:"1px solid var(--border)", borderRadius:6, padding:"10px 14px" }}>
              <div style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"2px", color:"var(--muted)", marginBottom:8 }}>
                EBAY ASKING PRICES
                {comic.eBay_Count != null && (
                  <span style={{ marginLeft:6, fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:0, fontStyle:"italic", color:"var(--muted)" }}>
                    ({comic.eBay_Count} listings)
                  </span>
                )}
              </div>
              <div style={{ display:"flex", gap:0 }}>
                <div style={{ flex:1, textAlign:"center", borderRight:"1px solid var(--border)" }}>
                  <div style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"1.5px", color:"var(--muted)", marginBottom:2 }}>EST</div>
                  <div style={{ fontSize:"0.875rem", fontWeight:700, color:"var(--text)", fontVariantNumeric:"tabular-nums" }}>${ebayHeadline(comic)!.toFixed(0)}</div>
                </div>
                <div style={{ flex:1, textAlign:"center", borderRight:"1px solid var(--border)" }}>
                  <div style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"1.5px", color:"var(--muted)", marginBottom:2 }}>LOW</div>
                  <div style={{ fontSize:"0.875rem", color:"#16a34a", fontVariantNumeric:"tabular-nums" }}>${comic.eBay_Low != null ? comic.eBay_Low.toFixed(0) : "—"}</div>
                </div>
                <div style={{ flex:1, textAlign:"center" }}>
                  <div style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"1.5px", color:"var(--muted)", marginBottom:2 }}>HIGH</div>
                  <div style={{ fontSize:"0.875rem", color:"#dc2626", fontVariantNumeric:"tabular-nums" }}>${comic.eBay_High != null ? comic.eBay_High.toFixed(0) : "—"}</div>
                </div>
              </div>
            </div>
          )}

          {/* Signing details */}
          {isSigned && (() => {
            const verify = isVerify(comic.Signed_By);
            return (
              <div style={{ background: verify ? "#fef3c7" : "#f3e8ff", border: `1px solid ${verify ? "#fcd34d" : "#d8b4fe"}`, borderRadius:6, padding:"10px 14px", marginTop:8 }}>
                <div style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"2px", color: verify ? "#92400e" : "#7c3aed", marginBottom:4 }}>
                  SIGNATURE{verify ? " — NEEDS VERIFICATION" : ""}
                </div>
                {comic.Signed_By && <div style={{ fontSize:"0.875rem", color: verify ? "#78350f" : "#4c1d95", fontWeight:600 }}>Signed by: {comic.Signed_By}</div>}
                {comic.Personal && <div style={{ fontSize:"0.875rem", color: verify ? "#92400e" : "#6d28d9", marginTop:4 }}>"{comic.Personal}"</div>}
                {verify && <div style={{ fontSize:"0.875rem", color:"#92400e", marginTop:6, fontStyle:"italic" }}>Physical verification required before grading submission.</div>}
              </div>
            );
          })()}

          {/* Seller notes */}
          {comic.Seller_Notes && comic.Seller_Notes.trim() && comic.Seller_Notes !== "nan" && (
            <div style={{ marginTop:8, padding:"10px 14px", background:"var(--surface)", border:"1px solid var(--border)", borderRadius:6 }}>
              <div style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"2px", color:"var(--muted)", marginBottom:4 }}>SELLER NOTES</div>
              <div style={{ fontSize:"0.875rem", color:"var(--muted2)", lineHeight:1.5 }}>{comic.Seller_Notes}</div>
            </div>
          )}

          {/* ── DATA FLAG SECTION ── */}
          {comicKey && (
            <div style={{ marginTop:16, borderTop:"1.5px solid var(--border)", paddingTop:14 }}>
              <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", gap:8 }}>
                <div style={{ flex:1 }}>
                  <div style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"2px", color: flagged ? "#d97706" : "var(--muted)", marginBottom:2 }}>DATA FLAG</div>
                  {flagged ? (
                    <div style={{ display:"flex", alignItems:"center", gap:6, flexWrap:"wrap" }}>
                      <span style={{ fontSize:"0.875rem", color:"#92400e", fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" }}>
                        {selectedFields.length > 0
                          ? `${selectedFields.length} field${selectedFields.length === 1 ? "" : "s"} flagged`
                          : "Flagged — no fields yet"}
                      </span>
                      {notes.trim() && <span style={{ fontSize:"0.875rem", color:"var(--muted)", fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontStyle:"italic" }}>· has notes</span>}
                      <button
                        onClick={() => setShowNotes(true)}
                        style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"1.5px", background:"none", border:"none", color: hasFieldsOrNotes ? "#d97706" : "var(--muted)", cursor:"pointer", padding:"0 2px", textDecoration:"underline", textDecorationStyle:"dotted" }}
                      >
                        {hasFieldsOrNotes ? "Edit Notes →" : "Open Notes →"}
                      </button>
                    </div>
                  ) : (
                    <div style={{ fontSize:"0.875rem", color:"var(--muted2)", fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" }}>Mark this book's data as needing an update</div>
                  )}
                </div>
                <button
                  onClick={toggleFlag}
                  style={{
                    fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"1.5px",
                    padding:"7px 13px",
                    border:`1.5px solid ${flagged ? "#d97706" : "var(--border)"}`,
                    background: flagged ? "#d97706" : "var(--surface2)",
                    color: flagged ? "#fff" : "var(--muted)",
                    borderRadius:5, cursor:"pointer", transition:"all 0.15s", flexShrink:0,
                  }}
                >
                  {flagged ? "✓ Flagged" : "+ Flag"}
                </button>
              </div>

              {/* Selected field chips summary */}
              {flagged && selectedFields.length > 0 && (
                <div style={{ marginTop:8, display:"flex", flexWrap:"wrap", gap:4 }}>
                  {selectedFields.map(f => (
                    <span key={f} style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"1px", color:"#92400e", background:"#fef3c7", border:"1px solid #fcd34d", borderRadius:3, padding:"2px 7px" }}>{f}</span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* eBay comps — compare it yourself */}
        <div style={{ padding:"10px 18px 0", borderTop:"1px solid var(--border)", flexShrink:0, display:"flex", gap:8, flexWrap:"wrap", alignItems:"center" }}>
          <span style={{ fontSize:"0.75rem", letterSpacing:"1.5px", color:"var(--muted)" }}>EBAY</span>
          <a href={ebaySoldUrl(comic)} target="_blank" rel="noopener noreferrer" title={ebayQuery(comic)} style={{ display:"inline-block", fontSize:"0.8rem", fontWeight:700, textDecoration:"none", borderRadius:5, padding:"5px 10px", border:"1px solid var(--border)", background:"var(--surface2)", color:"#1d6fa4" }}>💵 Sold prices ↗</a>
          <a href={ebayLiveUrl(comic)} target="_blank" rel="noopener noreferrer" title={ebayQuery(comic)} style={{ display:"inline-block", fontSize:"0.8rem", fontWeight:700, textDecoration:"none", borderRadius:5, padding:"5px 10px", border:"1px solid var(--border)", background:"var(--surface2)", color:"#1d6fa4" }}>🛒 For sale now ↗</a>
          <span style={{ fontSize:"0.72rem", color:"var(--muted)", overflowWrap:"anywhere" }}>“{ebayQuery(comic)}”</span>
        </div>

        {/* Dec 8: ready-made 80-char eBay listing title (brb_ebay_titles.py) - one tap copies it */}
        {(comic as { eBay_Title?: string }).eBay_Title && (
          <div style={{ padding:"8px 18px 0", display:"flex", gap:8, alignItems:"center", flexWrap:"wrap" }}>
            <span style={{ fontSize:"0.75rem", letterSpacing:"1.5px", color:"var(--muted)" }}>LISTING TITLE</span>
            <code style={{ fontSize:"0.8rem", background:"var(--surface2)", border:"1px solid var(--border)", borderRadius:5, padding:"4px 8px", overflowWrap:"anywhere", flex:"1 1 220px" }}>{(comic as { eBay_Title?: string }).eBay_Title}</code>
            <span style={{ fontSize:"0.7rem", color:"var(--muted)" }}>{((comic as { eBay_Title?: string }).eBay_Title || "").length}/80</span>
            <button onClick={e => { const b = e.currentTarget; navigator.clipboard?.writeText((comic as { eBay_Title?: string }).eBay_Title || "").then(() => { b.textContent = "✓ Copied"; setTimeout(() => { b.textContent = "📋 Copy"; }, 1500); }).catch(() => {}); }}
              style={{ fontSize:"0.8rem", fontWeight:700, borderRadius:5, padding:"5px 10px", border:"1px solid var(--border)", background:"var(--surface2)", color:"#1d6fa4", cursor:"pointer" }}>📋 Copy</button>
          </div>
        )}

        {/* Dec 6: flag a wrong cover right from the pop-out */}
        <div style={{ padding:"8px 18px 0", display:"flex", justifyContent:"flex-end" }}>
          <IncorrectCoverButton comic={comic as never} compact />
        </div>

        {/* Footer CTA */}
        <div style={{ padding:"12px 18px", borderTop:"1px solid var(--border)", flexShrink:0, display:"flex", gap:8, flexWrap:"wrap" }}>
          {/* Edit this book: opens Edit Comic searched to exactly this title + issue */}
          <button
            onClick={() => { window.dispatchEvent(new CustomEvent("brb:navigate", { detail: { tab: "editcomic", query: `${comic.Title} #${comic.Issue}` } })); onClose(); }}
            style={{ flex:1, padding:"9px 0", background:"var(--surface2)", border:"1px solid var(--border)", borderRadius:6, fontSize:"0.875rem", fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", letterSpacing:"1px", color:"var(--text)", cursor:"pointer" }}
          >
            ✏️ Edit
          </button>
          <a
            href={cvUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{ flex:1, textAlign:"center", padding:"9px 0", background:"var(--surface2)", border:"1px solid var(--border)", borderRadius:6, fontSize:"0.875rem", fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", letterSpacing:"1px", color:"var(--text)", textDecoration:"none" }}
          >
            Comic Vine →
          </a>
          {/* Dec 13: the book's Fandom page - the link that owns it, your saved link, or a best guess */}
          {fd && <a
            href={fd.url}
            target="_blank"
            rel="noopener noreferrer"
            title={fd.why}
            style={{ flex:1, textAlign:"center", padding:"9px 0", background:"var(--surface2)", border:`1px solid ${fd.known ? "#15803d" : "var(--border)"}`, borderRadius:6, fontSize:"0.875rem", fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", letterSpacing:"1px", color: fd.known ? "#15803d" : "var(--text)", textDecoration:"none" }}
          >
            {fd.known ? "Fandom ✓ →" : "Fandom (guess) →"}
          </a>}
          <button
            onClick={onClose}
            style={{ flex:1, padding:"9px 0", background: flagged ? "#d97706" : accentColor, border:"none", borderRadius:6, fontSize:"0.875rem", fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", letterSpacing:"1px", color:"#fff", cursor:"pointer" }}
          >
            Close
          </button>
        </div>
      </div>

      {/* Notes modal */}
      {showNotes && comicKey && (
        <NotesModal
          comic={comic}
          comicKey={comicKey}
          fields={selectedFields}
          notes={notes}
          onFieldsChange={handleFieldsChange}
          onNotesChange={handleNotesChange}
          onClose={() => setShowNotes(false)}
        />
      )}

      {/* Cover modal */}
      {coverModalUrl !== undefined && (
        <CoverModal
          comic={{ ...comic, Publisher: comic.Publisher ?? "", Year: comic.Year ?? "" }}
          largeUrl={coverModalUrl}
          onClose={() => setCoverModalUrl(undefined)}
        />
      )}

      <style>{`
        @keyframes drawerSlideIn {
          from { transform: translateX(100%); opacity: 0; }
          to   { transform: translateX(0);    opacity: 1; }
        }
      `}</style>
    </>
  );
}
