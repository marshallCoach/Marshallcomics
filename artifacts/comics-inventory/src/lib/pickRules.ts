// Dec 6: "Today's picks" themes. Every home visit rolls one theme (🎲 re-rolls) and deals 12 books
// from it. A theme only shows when it has enough books WITH real covers, so no placeholder rows.
// Every theme is computed from the sheet itself - nothing invented.
import { isCoverBuy } from "@/lib/coverBuy";
import { isSlab } from "@/components/Slab";
import type { DATA } from "@/data/data";

type Comic = (typeof DATA.comics)[number];
export type PickTheme = { emoji: string; title: string; blurb: string; books: Comic[]; pool: Comic[] };
type Rule = { emoji: string; title: string; blurb: string; test: (c: Comic) => boolean } |
            { make: (all: Comic[]) => { emoji: string; title: string; blurb: string; test: (c: Comic) => boolean } | null };

const yes = (s?: string) => /^(y|true)/i.test(String(s ?? "").trim());
const iss = (c: Comic) => String(c.Issue).replace(/^#/, "").trim();
const T = (re: RegExp) => (c: Comic) => re.test(c.Title);
const txt = (c: Comic) => `${c.Title} ${c.Story_Arc || ""} ${c.Crossover_Event || ""} ${c.Key_Reason || ""} ${c.First_App || ""}`;
const rnd = <X,>(a: X[]): X => a[Math.floor(Math.random() * a.length)];
const yr = (c: Comic) => parseInt(String(c.Year), 10) || 0;
const priceOf = (c: Comic) => Number((c as { eBay_Median?: number | null }).eBay_Median) || parseFloat(String(c.Value_NM || "").replace(/[^\d.]/g, "")) || 0;

// "1st Kamala Khan", "1st appearance of ..." - a real debut, not "1st Cable solo ongoing"
const FIRST_OK = /\b(1st|first)(\s+full)?\s+(appearance|app\b|[A-Z])/;
const FIRST_NOT = /\b(cover|variant|verify|print(ing)?|ongoing|solo|series|run|sampler|tie-in|event|title|comic)\b/i;
export const firstAppOf = (c: Comic): string => {
  for (const v of [c.First_App, c.Key_Reason]) { const t = String(v || "").trim(); if (FIRST_OK.test(t) && !FIRST_NOT.test(t)) return t; }
  return "";
};

// a name that appears on >= min books in `field` (split on & , ;) - picked at random
function spotlight(all: Comic[], field: "Cover_Artist" | "Writer" | "Artist", min: number): string | null {
  const n: Record<string, number> = {};
  for (const c of all) for (const p of String(c[field] || "").split(/,|&|;|\band\b/).map(s => s.trim()))
    if (p.length > 3 && !/^(various|n\/a|unknown|verify)/i.test(p)) n[p] = (n[p] || 0) + 1;
  const ok = Object.keys(n).filter(k => n[k] >= min);
  return ok.length ? rnd(ok) : null;
}
const has = (field: "Cover_Artist" | "Writer" | "Artist", name: string) => (c: Comic) =>
  String(c[field] || "").toLowerCase().includes(name.toLowerCase());

const CHARACTERS: [string, string, RegExp][] = [
  ["🐾", "Wakanda Forever", /black panther|wakanda|shuri/i],
  ["⛈️", "Storm Watch", /\bstorm\b|ororo/i],
  ["🃏", "Puddin' Picks", /harley/i],
  ["🗡️", "Snikt!", /wolverine|logan\b|laura kinney|x-23/i],
  ["🕸️", "Symbiote Season", /venom|carnage|symbiote/i],
  ["🔨", "Worthy", /\bthor\b|mjolnir|asgard/i],
  ["🌙", "Fist of Khonshu", /moon knight|khonshu/i],
  ["😈", "Victor's Library", /\bdoom\b/i],
  ["🃏", "Why So Serious?", /joker/i],
  ["🔥", "Rise of the Phoenix", /phoenix|jean grey/i],
  ["🌀", "Embiggen!", /ms\.? marvel|kamala/i],
  ["💚", "Hulk Smash", /\bhulk\b/i],
  ["🦊", "Nine Lives", /catwoman|selina/i],
  ["⭐", "Higher, Further, Faster", /captain marvel|carol danvers/i],
];
// Dec 6: colour themes - characters and titles named for (or dressed in) one colour
const COLORS: [string, string, RegExp][] = [
  ["❤️", "Seeing Red", /red hood|red hulk|red she-hulk|red sonja|red goblin|scarlet|crimson|daredevil|deadpool|carnage|red robin|red tornado/i],
  ["💚", "Shades of Green", /green lantern|green arrow|green goblin|hulk|she-hulk|gamora|poison ivy|swamp thing|martian manhunter|beast boy/i],
  ["🖤", "Back in Black", /black panther|black widow|black canary|black adam|black cat|black bolt|black lightning|venom|batman/i],
  ["💙", "Feeling Blue", /blue beetle|blue marvel|nightcrawler|mystique|beast|iceman|captain america/i],
  ["🥈", "Silver & Gold", /silver surfer|silver sable|booster gold|golden age|silver age|gold/i],
  ["🤍", "Snow White", /white tiger|white queen|emma frost|moon knight|frost|white vision/i],
  ["💜", "Purple Reign", /hawkeye|kate bishop|thanos|joker|psylocke|vision|purple man/i],
];
const DEATH = /(death of|deaths? |dies|died|killed|funeral|final issue|last stand|murder|rip|resurrect|return(s|ed)? from the dead|doomsday)/i;
const BIG2 = /^(marvel|dc)/i;
const ISSUE_MILESTONES = new Set(["25", "50", "75", "100", "150", "200", "250", "300", "350", "400", "500", "600", "700", "750", "800", "900", "1000"]);

const RULES: Rule[] = [
  { emoji: "⚡", title: "First Appearances", blurb: "Debuts - the first time someone walked onto the page", test: c => !!firstAppOf(c) },
  { emoji: "🦇", title: "The Bat-Family", blurb: "Gotham's finest (and worst)", test: T(/batman|batgirl|nightwing|robin|red hood|batwoman|catwoman|harley|gotham|detective comics|birds of prey|batwing|arkham|joker/i) },
  { emoji: "🧬", title: "Mutant Mayhem", blurb: "The X-books - children of the atom", test: T(/x-men|x-force|x-factor|wolverine|\bcable\b|deadpool|new mutants|\bstorm\b|magik|uncanny|marauders|excalibur|gambit|rogue|psylocke|x-23|krakoa/i) },
  { emoji: "🕷️", title: "Into the Spider-Verse", blurb: "Every web-head in the boxes", test: T(/spider/i) },
  { emoji: "🦸", title: "The House of El", blurb: "Superman, Supergirl, Superboy and family", test: T(/superman|supergirl|superboy|action comics|jon kent|power girl|\bsteel\b|kal-el/i) },
  { emoji: "🛡️", title: "Avengers Assemble", blurb: "Earth's Mightiest, and their solo books", test: T(/avengers|captain america|iron man|\bthor\b|\bhulk\b|black widow|hawkeye|\bvision\b|scarlet witch|ant-man|captain marvel|ms\.? marvel/i) },
  { emoji: "⚡", title: "The Speed Force", blurb: "Flash family - fastest books alive", test: T(/flash|impulse|kid flash|wally west/i) },
  { emoji: "💍", title: "In Brightest Day", blurb: "The Lantern Corps", test: T(/lantern/i) },
  { emoji: "🌊", title: "Gods & Kings", blurb: "Wonder Woman and Aquaman", test: T(/wonder woman|aquaman|atlantis|themyscira/i) },
  { emoji: "1️⃣", title: "Number Ones", blurb: "Where it all starts - #1 issues only", test: c => iss(c) === "1" },
  { emoji: "📅", title: "Annual Event", blurb: "Bigger, fatter, once-a-year books", test: T(/annual/i) },
  { emoji: "💯", title: "Milestone Issues", blurb: "#25, #50, #100 ... the anniversary numbers", test: c => ISSUE_MILESTONES.has(iss(c)) },
  { emoji: "✍️", title: "Signed, Sealed, Delivered", blurb: "Books with ink from the creators", test: c => yes(c.Signed) },
  { emoji: "🏅", title: "Slab City", blurb: "Graded and encased", test: c => isSlab(c) },
  { emoji: "🌌", title: "Absolute Power", blurb: "The Absolute Universe", test: T(/^absolute /i) },
  { emoji: "🧩", title: "Ultimate Universe", blurb: "Everything Ultimate", test: T(/^ultimate/i) },
  { emoji: "🧛", title: "Things That Go Bump", blurb: "Horror, magic and the Midnight Sons", test: c => /blood hunt|vampire|dracula|ghost rider|moon knight|midnight sons|swamp thing|zatanna|constantine|doctor strange|man-thing|werewolf|hellblazer|spawn/i.test(txt(c)) },
  { emoji: "🚀", title: "Cosmic", blurb: "Space, gods and galaxies", test: c => /guardians|silver surfer|\bnova\b|annihilation|thanos|galactus|infinity|cosmic|green lantern|star wars|star trek/i.test(c.Title) },
  { emoji: "🎨", title: "Bought for the Art", blurb: "Cover-buy boxes only", test: c => isCoverBuy(c) },
  { emoji: "💀", title: "Rest in Peace", blurb: "Deaths, funerals and comebacks", test: c => DEATH.test(txt(c)) },
  { make: () => { const [e, t, re] = rnd(COLORS); return { emoji: e, title: t, blurb: "A colour on the cover - or in the name", test: c => re.test(txt(c)) }; } },
  { make: all => {
      const n: Record<number, number> = {};
      for (const c of all) { const y = yr(c); if (y > 1950) n[y] = (n[y] || 0) + 1; }
      const ok = Object.keys(n).map(Number).filter(y => n[y] >= 12); if (!ok.length) return null;
      const y = rnd(ok); return { emoji: "📆", title: `Class of ${y}`, blurb: `Everything from ${y}`, test: c => yr(c) === y };
    } },
  { make: all => {
      const n: Record<string, number> = {};
      for (const c of all) { const p = String(c.Publisher || "").trim(); if (p && !BIG2.test(p)) n[p] = (n[p] || 0) + 1; }
      const ok = Object.keys(n).filter(p => n[p] >= 10); if (!ok.length) return null;
      const p = rnd(ok); return { emoji: "🏴", title: `Indie Spotlight: ${p}`, blurb: "Beyond the Big Two", test: c => String(c.Publisher || "").trim() === p };
    } },
  { make: () => { const p = rnd(["Marvel", "DC"]); return { emoji: p === "Marvel" ? "🟥" : "🟦", title: p === "Marvel" ? "Make Mine Marvel" : "The DC Vault",
      blurb: `${p} keys only`, test: c => String(c.Publisher || "").startsWith(p) && yes(c.Key) }; } },
  { emoji: "💎", title: "Hidden Gems", blurb: "Not flagged as keys, still worth $20+", test: c => !yes(c.Key) && priceOf(c) >= 20 },
  { make: all => { const n = spotlight(all, "Cover_Artist", 10); return n ? { emoji: "🖼️", title: `Covers by ${n}`, blurb: "Cover artist spotlight", test: has("Cover_Artist", n) } : null; } },
  { make: all => { const n = spotlight(all, "Writer", 12); return n ? { emoji: "✒️", title: `Written by ${n}`, blurb: "Writer spotlight", test: has("Writer", n) } : null; } },
  { make: all => { const n = spotlight(all, "Artist", 12); return n ? { emoji: "✏️", title: `Drawn by ${n}`, blurb: "Interior artist spotlight", test: has("Artist", n) } : null; } },
  { make: () => { const [e, t, re] = rnd(CHARACTERS); return { emoji: e, title: t, blurb: "Character spotlight", test: c => re.test(txt(c)) }; } },
  { make: () => { const d = rnd([1970, 1980, 1990, 2000, 2010]); return { emoji: "🕰️", title: `Straight Outta the ${String(d).slice(2)}s`, blurb: `Books from ${d}-${d + 9}`, test: c => yr(c) >= d && yr(c) < d + 10 }; } },
  { make: all => {
      const n: Record<string, number> = {};
      for (const c of all) if (c.Crossover_Event) n[c.Crossover_Event] = (n[c.Crossover_Event] || 0) + 1;
      const ok = Object.keys(n).filter(k => n[k] >= 8); if (!ok.length) return null;
      const ev = rnd(ok); return { emoji: "💥", title: `Event: ${ev}`, blurb: "Crossover tie-ins", test: c => c.Crossover_Event === ev };
    } },
  { make: all => {
      const n: Record<string, Set<string>> = {};
      for (const c of all) (n[iss(c)] ??= new Set()).add(c.Title);
      const ok = Object.keys(n).filter(k => n[k].size >= 12 && k !== "1"); if (!ok.length) return null;
      const k = rnd(ok); return { emoji: "🔢", title: `Every #${k}`, blurb: "Same number, different worlds", test: c => iss(c) === k };
    } },
  { make: () => {
      const m = new Date().getMonth() + 1, name = new Date().toLocaleString(undefined, { month: "long" });
      return { emoji: "🎂", title: `On Sale in ${name}`, blurb: `Books that hit the shelves in a past ${name}`,
               test: c => { const p = String((c as { Pub_Date?: string }).Pub_Date || ""); return /^\d{4}-\d{2}/.test(p) && +p.slice(5, 7) === m && +p.slice(0, 4) < new Date().getFullYear(); } };
    } },
];

/** One random theme with >= `min` books that `ok` accepts (e.g. "has a real cover"), dealt 12. */
export function rollPickTheme(all: Comic[], ok: (c: Comic) => boolean, min = 8, skip?: string): PickTheme | null {
  const order = [...RULES].sort(() => Math.random() - 0.5);
  for (const r of order) {
    const rule = "make" in r ? r.make(all) : r;
    if (!rule || rule.title === skip) continue;
    const seen = new Set<string>();
    const pool = all.filter(c => rule.test(c) && ok(c))
      .filter(c => { const k = `${c.Title}|${c.Issue}`; if (seen.has(k)) return false; seen.add(k); return true; });
    if (pool.length < min) continue;
    const books = [...pool].sort(() => Math.random() - 0.5).slice(0, 12);
    return { emoji: rule.emoji, title: rule.title, blurb: `${rule.blurb} · ${pool.length} in the collection`, books, pool };
  }
  return null;
}
export const PICK_RULE_COUNT = RULES.length;
/** Names for the slot-machine reel while it spins. */
export const REEL_NAMES = ["⚡ First Appearances", "🦇 The Bat-Family", "🧬 Mutant Mayhem", "1️⃣ Number Ones", "💀 Rest in Peace",
  "❤️ Seeing Red", "📆 Class of 1991", "🏴 Indie Spotlight", "📅 Annual Event", "🕷️ Into the Spider-Verse", "💯 Milestone Issues",
  "🖼️ Covers by…", "🐾 Wakanda Forever", "💥 Event: …", "🚀 Cosmic", "🕰️ Straight Outta the 90s"];
