// 🏆 badge on an arc that is one of CBR's 100 greatest storylines (Dec 15) - see lib/cbrTop100.ts.
import type { Comic } from "@/data/data";
import { cbrOfBooks } from "@/lib/cbrTop100";

export default function CbrBadge({ books }: { books: Comic[] }) {
  const s = cbrOfBooks(books);
  if (!s) return null;
  return (
    <span title={`CBR's 100 greatest comic storylines: #${s.rank} ${s.name}`}
      style={{ display: "inline-block", marginLeft: 6, padding: "1px 7px", borderRadius: 999, background: "#fff4d6", color: "#92400e",
        border: "1px solid #f5d78e", fontSize: ".72rem", fontWeight: 800, whiteSpace: "nowrap", verticalAlign: "middle" }}>
      🏆 CBR #{s.rank}
    </span>
  );
}
