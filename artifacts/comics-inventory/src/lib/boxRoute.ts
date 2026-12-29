// Dec 28 (Robert: "let's clear Box Day in 2 days at most"): every open BOX_DAY.md check, grouped by the box it needs,
// walked in house order (top floor first - the Oversize page's order), and split into two days of equal work.
// Shared by the Box Day, Box View and Box Quest pages so all three show the same route.
import { DATA } from "@/data/data";
import { capOf } from "@/lib/boxes";
import { dupeGroups } from "@/lib/dupes";
import boxDayMd from "../../../../BOX_DAY.md?raw";

// Top of the house to the bottom. The Boiler Room sits after the basement front shelves. Unknown = last.
export const FLOORS: { key: RegExp; name: string; floor: string }[] = [
  { key: /Top Shelf/i, name: "Bedroom top shelf", floor: "Upstairs" },
  { key: /^Bedroom/i, name: "Bedroom", floor: "Upstairs" },
  { key: /^Basement Front A/i, name: "Front shelf A", floor: "Basement" },
  { key: /^Basement Front B/i, name: "Front shelf B", floor: "Basement" },
  { key: /^Basement Front C/i, name: "Front shelf C", floor: "Basement" },
  { key: /^Boiler Room/i, name: "Boiler room", floor: "Basement" },
];
export const placeOf = (loc: string) => {
  const i = FLOORS.findIndex(f => f.key.test(loc || ""));
  return i < 0 ? { i: FLOORS.length, name: "No location yet", floor: "Unknown" } : { i, ...FLOORS[i] };
};

export type Check = { text: string; section: string; box?: string };
export type Stop = { box: string; loc: string; code: string; place: ReturnType<typeof placeOf>; checks: Check[]; count?: number; cap?: number; over?: boolean };
export type Route = { days: Stop[][]; desk: Check[]; total: number };

const normBox = (b: string) => b.replace(/^BOX\s*/i, "").trim().replace(/^0+(?=\d)/, "").toUpperCase();

/** The box a Box Day line needs: the FIRST box it names ("Cover Box 2" = CC2, "box **16**", "CC5", "UNKNOWN"). */
export function boxOf(text: string): string {
  const re = /\bcover\s+box\s+(\d+)|\bbox(?:es)?\s*\**\s*#?\s*(CC\d+|\d+|UNKNOWN)\b|\b(CC\d+)\b|\b(UNKNOWN)\b/gi;
  const m = re.exec(text.replace(/\*\*/g, ""));
  if (!m) return "";
  if (m[1]) return `CC${m[1]}`;
  return normBox(m[2] || m[3] || m[4] || "");
}

export function openChecks(md: string = String(boxDayMd)): Check[] {
  const out: Check[] = [];
  let section = "", sub = "";
  for (const line of md.split("\n")) {
    const h = /^#{2,3}\s+(.*)$/.exec(line);
    if (h) { section = h[1].trim(); sub = ""; continue; }
    if (/^done$/i.test(section)) continue;
    // a "**Box 39** - 65 books ..." line heads the spot-check items under it (Dec 12 rebuilt-box list)
    const sb = /^\*\*Box\s+(CC\d+|\d+)\*\*/i.exec(line);
    if (sb) { sub = normBox(sb[1]); continue; }
    if (line.trim() === "") continue;
    const it = /^\s*-\s+\[ \]\s+(.*)$/.exec(line);
    if (it) out.push({ text: it[1].replace(/<!--.*?-->/g, "").replace(/\*\*/g, "").trim(), section, box: sub || undefined });
    else if (!/^\s/.test(line) && !/^\s*-\s+\[/.test(line)) sub = "";   // any other paragraph line ends that box
  }
  return out;
}

// Dec 29 (Robert: Box Quest "should integrate box fix day and oversize boxes, stopping at the right locations"): an
// over-capacity box (or one past 180 books - the Oversize page's line) is a stop too, with a recount check, even when
// it has no Box Day line of its own.
export const NEAR_FULL = 180;
export function buildRoute(checks: Check[] = openChecks(), days = 2, opts: { oversize?: boolean; dupes?: boolean } = {}): Route {
  const where = new Map<string, { loc: string; code: string }>();
  for (const b of DATA.boxes) where.set(normBox(String(b.Num)), { loc: b.Location || "", code: b.Code || "" });
  const byBox = new Map<string, Check[]>();
  const desk: Check[] = [];
  for (const c of checks) {
    const b = c.box || boxOf(c.text);
    if (!b) { desk.push(c); continue; }
    (byBox.get(b) || byBox.set(b, []).get(b)!).push(c);
  }
  const sizes = new Map<string, { count: number; cap: number }>();
  for (const b of DATA.boxes) {
    const k = normBox(String(b.Num)); if (!/^\d+$/.test(k)) continue;
    const count = Number(b.Comics) || 0, cap = capOf(k);
    sizes.set(k, { count, cap });
    if (opts.oversize && (count > cap || count > NEAR_FULL)) {
      const list = byBox.get(k) || byBox.set(k, []).get(k)!;
      if (!list.some(c => /site says \d+ (books )?\(cap/.test(c.text)))
        list.unshift({ text: `OVERSIZE - re-transcribe the whole box: the site says ${count} books (cap ${cap}${count > cap ? `, ${count - cap} over` : ", nearly full"}). List every book in it so Claude can rebuild the box`, section: "Oversize boxes" });
    }
  }
  // Dec 29 (Robert): "mark any known duplicates with a 'Pull if found' note" - every spare copy (same Title + Issue +
  // Volume + Year in real numbered boxes; CC / status boxes are never duplicates) is a check on ITS box's stop
  if (opts.dupes) {
    for (const g of dupeGroups(DATA.comics as never).groups as { Title: string; Issue: string; Volume?: string; Year?: string; Box?: string; Entry?: string }[][]) {
      const [keep, ...spares] = [...g].sort((a, b) => (Number(a.Entry) || 1e9) - (Number(b.Entry) || 1e9));
      for (const sp of spares) {
        const k = normBox(String(sp.Box || "")); if (!k) continue;
        (byBox.get(k) || byBox.set(k, []).get(k)!).push({
          text: `🔁 PULL IF FOUND: ${sp.Title} #${String(sp.Issue).replace(/^#/, "")} (Vol ${sp.Volume || "1"}, ${String(sp.Year || "").slice(0, 4)}) - spare copy${sp.Entry ? ` #${sp.Entry}` : ""}; the copy you keep is in box ${keep.Box}${keep.Entry ? ` (#${keep.Entry})` : ""}`,
          section: "Known duplicates" });
      }
    }
  }
  const num = (b: string) => (/^\d+$/.test(b) ? Number(b) : /^CC(\d+)$/.test(b) ? 1000 + Number(b.slice(2)) : 9999);
  const stops: Stop[] = [...byBox.entries()].map(([box, cs]) => {
    const w = where.get(box) || { loc: "", code: "" };
    const sz = sizes.get(box);
    return { box, loc: w.loc, code: w.code, place: placeOf(w.loc), checks: cs, count: sz?.count, cap: sz?.cap, over: !!sz && (sz.count > sz.cap || sz.count > NEAR_FULL) };
  }).sort((a, b) => a.place.i - b.place.i || a.code.localeCompare(b.code, undefined, { numeric: true }) || num(a.box) - num(b.box));
  // split the walk into `days` runs of about equal checks, cutting only between boxes
  const total = stops.reduce((n, s) => n + s.checks.length, 0);
  const out: Stop[][] = Array.from({ length: days }, () => []);
  let acc = 0;
  for (const s of stops) {
    const d = Math.min(days - 1, Math.floor((acc / Math.max(1, total)) * days));
    out[d].push(s); acc += s.checks.length;
  }
  return { days: out, desk, total: total + desk.length };
}
