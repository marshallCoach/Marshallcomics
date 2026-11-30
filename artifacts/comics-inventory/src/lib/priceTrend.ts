// Shared price helpers (Nov 30): market price (eBay first, sheet NM fallback) and the trend
// vs the frozen baseline written by tools/price_baseline.py (public/price_baseline.json).
import { useEffect, useState } from "react";
import { ebayHeadline } from "@/utils/ebay";

type PriceLike = { Value_NM?: string; Entry?: string; Title?: string; Issue?: string; Volume?: string; Box?: string };
export type Baseline = { date: string; prices: Record<string, number> };

const firstNum = (s?: string) => { const m = String(s ?? "").match(/\$?(\d+(?:\.\d+)?)/); return m ? parseFloat(m[1]) : 0; };
export const priceOf = (c: PriceLike) => {
  const eb = ebayHeadline(c as { eBay_Median?: number | null; eBay_Avg?: number | null });
  return eb != null && eb > 0 ? eb : firstNum(c.Value_NM);
};
export const money = (n: number) => "$" + Math.round(n).toLocaleString();
export const baseKey = (c: PriceLike) => {
  const e = String(c.Entry ?? "").trim();
  return e ? "#" + e : [c.Title, c.Issue, c.Volume, c.Box].map(v => String(v ?? "").trim()).join("|");
};
export const shortDate = (d: string) => { const x = new Date(`${d}T00:00:00Z`); return isNaN(+x) ? d : x.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" }); };
export function trendOf(now: number, was: number | undefined) {
  if (!was || was <= 0 || now <= 0) return null;
  const pct = (100 * (now - was)) / was;
  return { pct, dir: pct >= 5 ? "up" : pct <= -5 ? "down" : "flat" } as const;
}
let cache: Promise<Baseline | null> | null = null;
export function useBaseline() {
  const [b, setB] = useState<Baseline | null>(null);
  useEffect(() => {
    cache ??= fetch(`${import.meta.env.BASE_URL}price_baseline.json`).then(r => (r.ok ? r.json() : null)).catch(() => null);
    let on = true; cache.then(v => on && setB(v)); return () => { on = false; };
  }, []);
  return b;
}
