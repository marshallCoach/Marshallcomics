#!/usr/bin/env python3
"""brb_ebay_write.py -- write the title-checked eBay re-pull (Dec 4, v2 filter) into the xlsx.

REPORT ONLY unless --apply. Writes a NEW dated comics_inventory_DDMM_HHMM.xlsx (never in place),
waits for any running pipeline (brb_runlock), stops at the brb_guard limit, and verifies that no
cell outside the eBay columns (and the circular NM values, below) changed before saving.

Which books: every entry in ebay_pricing_results.json re-fetched at/after --since (date or date+time)
that found sales. Matched to the sheet by Title + Issue # AND YEAR (Dec 7, CLAUDE.md: a book is Title + Issue +
Volume): the results file is keyed Title + Issue only and the comps were searched with ONE copy's year, so a
copy whose Year is 2+ off that year is another volume (Amazing Spider-Man #1 1963 vs 2018) and is NOT priced.
A result without a year is only written when every copy of that Title + Issue sits within a year of each other.

Held back, listed, NOT written:
  * LOW CONFIDENCE - fewer than 3 clean sales (old value left as is)
  * BIG RISES      - new median > 3x the old AND +$50 (a real key, or a new wrong match?) -
                     pass --include-rises after checking them
Circular NM: where "Est. Raw Value (NM) $" equals the OLD eBay median (±$1) it was copied from eBay,
so it gets the new median too (Absolute Superman #19: NM 90 = the bad eBay 89.97). --no-nm skips this.

Idempotent: a second run finds every cell already equal and changes 0.

    python3 brb_ebay_write.py --since 2026-12-04T16:45                 # report
    python3 brb_ebay_write.py --since 2026-12-04T16:45 --apply         # write (after the report looked right)
    python3 brb_ebay_write.py --since 2026-12-04T16:45 --include-rises --apply
"""
import argparse, datetime, json, os, sys

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
from brb_apply_arcs import newest_xlsx, ni, INV   # noqa: E402

LOG_TAB = "📝 Data Integrity Log"
COLS = {"median": "eBay Median Sold $", "avg": "eBay Avg Sold $", "low": "eBay Low $",
        "high": "eBay High $", "count": "eBay Comp Count"}
FETCHED = "eBay Fetched"
NM = "Est. Raw Value (NM) $"


def num(v):
    try:
        return float(str(v).replace("$", "").replace(",", "").strip())
    except (TypeError, ValueError):
        return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--since", required=True,
                    help="only entries re-fetched at/after this date or time, e.g. 2026-12-04T16:45 (the v2 re-pull's start; "
                         "the weaker v1 re-pull ran earlier the same day)")
    ap.add_argument("--results", default=os.path.join(ROOT, "ebay_pricing_results.json"))
    ap.add_argument("--include-rises", action="store_true", help="also write the held-back big rises")
    ap.add_argument("--no-nm", action="store_true", help="leave circular NM values alone")
    ap.add_argument("--min-comps", type=int, default=3)
    a = ap.parse_args()

    from brb_runlock import wait_for_turn
    wait_for_turn()
    import openpyxl

    res = json.load(open(a.results))
    fresh = {}
    for k, v in res.items():
        if "|||" not in k or not isinstance(v, dict):
            continue
        if str(v.get("fetched_at", ""))[:len(a.since)] < a.since or v.get("median") in (None, "") or v.get("error"):
            continue
        t, _, i = k.partition("|||")
        fresh[(t.strip(), ni(i))] = v

    src = newest_xlsx()
    wb = openpyxl.load_workbook(src)
    ws = [w for w in wb.worksheets if w.title.startswith(INV)][-1]
    H = [str(c.value).strip() if c.value is not None else "" for c in ws[1]]
    ci = lambda n: H.index(n) + 1 if n in H else None
    cT, cI, cY = ci("Title"), ci("Issue #"), ci("Year")
    missing = [c for c in list(COLS.values()) if not ci(c)]
    if missing:
        sys.exit(f"ERROR: xlsx has no column(s) {missing}")
    cF, cN = ci(FETCHED), ci(NM)

    rows_by_key = {}
    for r in range(2, ws.max_row + 1):
        rows_by_key.setdefault((str(ws.cell(r, cT).value or "").strip(), ni(ws.cell(r, cI).value)), []).append(r)

    def yr(x):
        try:
            return int(str(x or "").strip()[:4])
        except ValueError:
            return None

    plan, low, rises, notfound, nm_resets, other_vol = [], [], [], [], 0, []
    for key, v in fresh.items():
        rows = rows_by_key.get(key)
        if not rows:
            notfound.append(key); continue
        # Dec 7: only the copies of the SAME volume - the comps were searched with this result's year
        ry = yr(v.get("year"))
        ys = {r: yr(ws.cell(r, cY).value) if cY else None for r in rows}
        if ry is not None:
            keep = [r for r in rows if ys[r] is None or abs(ys[r] - ry) <= 1]
        else:
            known = [y for y in ys.values() if y is not None]
            keep = rows if not known or max(known) - min(known) <= 1 else []
        other_vol += [(key, ys[r], ry) for r in rows if r not in keep]
        rows = keep
        if not rows:
            continue
        old = num(ws.cell(rows[0], ci(COLS["median"])).value)
        new = float(v["median"])
        cnt = int(v.get("count") or 0)
        if cnt < a.min_comps:
            low.append((key, old, new, cnt)); continue
        if old and new > 3 * old and new - old > 50 and not a.include_rises:
            rises.append((key, old, new, cnt)); continue
        vals = {COLS["median"]: round(new, 2), COLS["avg"]: round(float(v.get("avg") or new), 2),
                COLS["low"]: round(float(v.get("low") or new), 2), COLS["high"]: round(float(v.get("high") or new), 2),
                COLS["count"]: cnt}
        for r in rows:
            sets = {c: x for c, x in vals.items() if num(ws.cell(r, ci(c)).value) != x}
            if sets and cF:
                sets[FETCHED] = str(v.get("fetched_at", ""))[:10]
            nmv = num(ws.cell(r, cN).value) if cN else None
            if not a.no_nm and cN and old and nmv is not None and abs(nmv - old) <= 1.0 and abs(nmv - round(new)) > 1.0:
                sets[NM] = round(new); nm_resets += 1
            elif not a.no_nm and cN and nmv is None:
                sets[NM] = round(new); nm_resets += 1      # Dec 13: blank NM (a re-identified book) <- its own sold median
            if sets:
                plan.append((r, key, old, new, sets))

    books = len({p[1] for p in plan})
    cells = sum(len(p[4]) for p in plan)
    down = sum(1 for k in {p[1]: p for p in plan}.values() if k[2] and k[3] < k[2])
    print(f"SOURCE: {os.path.basename(src)}   re-fetched since {a.since}: {len(fresh)}")
    print(f"  books to reprice   : {books}  ({len(plan)} rows, {cells} cells; {down} cheaper, {books - down} same/higher)")
    print(f"  circular NM reset  : {nm_resets}" + ("  (skipped: --no-nm)" if a.no_nm else ""))
    print(f"  held: low confidence (<{a.min_comps} sales): {len(low)}   big rises: {len(rises)}   not in sheet: {len(notfound)}")
    print(f"  NOT priced - another volume (Year 2+ off the comps' year): {len(other_vol)} copies"
          + (" e.g. " + ", ".join(f"{k[0]} #{k[1]} ({y} vs {ry or '?'})" for k, y, ry in other_vol[:4]) if other_vol else ""))
    seen = set()
    show = []
    for r, key, old, new, sets in sorted(plan, key=lambda p: (p[3] - (p[2] or 0))):
        if key in seen:
            continue
        seen.add(key); show.append((key, old, new, sets))
    print("\n  Biggest corrections:")
    for key, old, new, sets in show[:15]:
        print(f"    {key[0][:36]:<37} #{key[1]:<6} ${old or 0:>8.2f} -> ${new:>7.2f}" + ("   NM reset" if NM in sets else ""))
    if rises:
        print("\n  HELD - big rises (check each; --include-rises writes them):")
        for key, old, new, cnt in sorted(rises, key=lambda x: x[1] - x[2])[:20]:
            print(f"    {key[0][:36]:<37} #{key[1]:<6} ${old or 0:>8.2f} -> ${new:>7.2f}  ({cnt} sales)")
    if low:
        print(f"\n  HELD - low confidence, first 10 of {len(low)}:")
        for key, old, new, cnt in low[:10]:
            print(f"    {key[0][:36]:<37} #{key[1]:<6} ${old or 0:>8.2f} -> ${new:>7.2f}  ({cnt} sales)")

    if not a.apply:
        print("\nREPORT ONLY - nothing written. Re-run with --apply."); return
    if not plan:
        print("nothing to write"); return
    from brb_guard import check
    check("ebay_write", {"books repriced": books, "NM values reset": nm_resets})

    maxc = ws.max_column
    keep = {r: list(v) for r, v in enumerate(ws.iter_rows(min_row=2, max_col=maxc, values_only=True), 2)}
    n_before = ws.max_row
    setcells = set()
    for r, _, _, _, sets in plan:
        for c, x in sets.items():
            ws.cell(r, ci(c)).value = x
            setcells.add((r, ci(c)))
    if ws.max_row != n_before:
        sys.exit("ABORTED: row count changed - nothing written")
    for r, now in enumerate(ws.iter_rows(min_row=2, max_row=ws.max_row, max_col=maxc, values_only=True), 2):
        for c, (v, nv) in enumerate(zip(keep[r], now), 1):
            if (r, c) not in setcells and nv != v:
                sys.exit(f"ABORTED: row {r} col {c} changed unexpectedly - nothing written")
    stamp = datetime.datetime.now().strftime("%d%m_%H%M")
    if LOG_TAB in wb.sheetnames:
        wb[LOG_TAB].append([stamp, "eBay re-price (title-checked comps)",
                            f"{books} books repriced from the {a.since} re-pull ({cells} cells, {nm_resets} circular NM values reset); "
                            f"{len(rises)} big rises and {len(low)} low-confidence books held back. Confirmed by Robert."])
    out = os.path.join(ROOT, "attached_assets", f"comics_inventory_{stamp}.xlsx")
    wb.save(out)
    print(f"\nverified: only eBay columns{'' if a.no_nm else ' + circular NM'} changed.  WROTE: {os.path.basename(out)}")
    print('Next: python3 brb.py --commit "eBay re-price (title-checked comps)" --yes')


if __name__ == "__main__":
    main()
