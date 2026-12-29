// Dec 29 (Robert): a small publisher mark on each title in the Titles A-Z list. A styled text badge in the
// publisher's colours (pubColors) - not the publishers' trademarked logo artwork.
import { pubColors } from "@/utils/coverThumbnails";

const SHORT: [RegExp, string][] = [
  [/marvel/i, "MARVEL"], [/^dc|vertigo|wildstorm/i, "DC"], [/image|skybound/i, "image"], [/dark horse/i, "DH"],
  [/boom/i, "BOOM!"], [/idw/i, "IDW"], [/dynamite/i, "DYN"], [/titan/i, "TITAN"], [/valiant/i, "VAL"], [/mad cave/i, "MAD CAVE"],
];

export default function PubMark({ publisher }: { publisher: string }) {
  const label = SHORT.find(([r]) => r.test(publisher || ""))?.[1] || (publisher || "?").split(/\s+/)[0].slice(0, 6).toUpperCase();
  const c = pubColors(publisher || "");
  const dc = label === "DC";
  return (
    <span title={publisher} aria-label={publisher} style={{
      flex: "none", display: "inline-grid", placeItems: "center", minWidth: dc ? 26 : 34, height: 26, padding: dc ? 0 : "0 6px",
      borderRadius: dc ? "50%" : 5, background: c.bg, color: c.text, fontSize: label.length > 5 ? ".5rem" : ".62rem",
      fontWeight: 900, letterSpacing: label === "image" ? 0 : ".04em", fontStyle: label === "image" ? "italic" : "normal",
      boxShadow: "inset 0 0 0 1.5px rgba(255,255,255,.35)", lineHeight: 1 }}>{label}</span>
  );
}
