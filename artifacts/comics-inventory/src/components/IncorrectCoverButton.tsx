// Dec 6: "🚩 Incorrect cover" on the comic pop-out and Edit Comic (it used to live only in the
// zoomed cover view). Same flag store and same id as the cover pop-up, so a flag set here shows
// there too, counts in the header's "N flagged", and the next pipeline run re-fetches the cover.
import { useEffect, useState } from "react";
import { coverId, flagKind, setFlagKind, FLAGS_CHANGED_EVENT, type FlagKind } from "@/lib/coverFlags";

type C = { Title: string; Issue: string | number; Box?: string; Cover_Artist?: string; Publisher?: string; Year?: string };

export default function IncorrectCoverButton({ comic, compact = false }: { comic: C; compact?: boolean }) {
  const like = { Title: comic.Title, Issue: comic.Issue, Box: String(comic.Box ?? ""),
                 Cover_Artist: comic.Cover_Artist, Publisher: comic.Publisher, Year: comic.Year };
  const id = coverId(like);
  const [kind, setKind] = useState<FlagKind | null>(() => flagKind(id));
  useEffect(() => {
    setKind(flagKind(id));
    const h = () => setKind(flagKind(id));
    window.addEventListener(FLAGS_CHANGED_EVENT, h);
    return () => window.removeEventListener(FLAGS_CHANGED_EVENT, h);
  }, [id]);
  const on = kind === "incorrect";
  return (
    <button type="button" onClick={e => { e.stopPropagation(); setKind(setFlagKind(like, "incorrect")); }}
      title={on ? "Flagged - the next pipeline run replaces this cover. Click to unflag." : "This cover image is the wrong book or wrong cover - flag it to be re-fetched"}
      style={{ padding: compact ? "6px 10px" : "9px 12px", borderRadius: 6, cursor: "pointer", fontSize: compact ? "0.78rem" : "0.85rem",
               fontWeight: 700, letterSpacing: "0.5px", whiteSpace: "nowrap",
               border: `1.5px solid ${on ? "#c8102e" : "var(--border)"}`, background: on ? "#fff0f0" : "var(--surface2)",
               color: on ? "#c8102e" : "var(--muted2, #666)" }}>
      {on ? "🚩 Flagged incorrect" : "🚩 Incorrect cover"}
    </button>
  );
}
