#!/usr/bin/env python3
"""brb_ebay_volume_repair.py -- undo eBay prices an earlier write put on ANOTHER VOLUME's copies (Dec 7).

Before Dec 7 brb_ebay_write.py matched ebay_pricing_results.json by Title + Issue only, so every copy of e.g.
Hulk #1 got the 2008 comps' price - the 2014 and 2022 copies too. This finds copies whose Year is 2+ off the
result's year AND whose eBay median still equals that result's median (so it was copied, not their own), and
puts back their eBay columns (+ the NM value, where the write reset it) from the xlsx saved BEFORE that write.
If the older file had the same price (or no row), the eBay columns are blanked instead - unpriced, not wrong.

REPORT ONLY unless --apply. Writes a NEW dated xlsx (never in place), waits for running pipelines (brb_runlock),
guarded (brb_guard "ebay_write"), verifies no other cell changed, idempotent (2nd run: nothing to repair).

    python3 brb_ebay_volume_repair.py                       # report (auto-picks the pre-write xlsx)
    python3 brb_ebay_volume_repair.py --apply
    python3 brb_ebay_volume_repair.py --restore-from attached_assets/comics_inventory_0412_1547.xlsx
"""
import argparse, datetime, glob, json, os, re, sys

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
from brb_apply_arcs import newest_xlsx, ni, INV, _fn_key   # noqa: E402
from brb_ebay_write import COLS, FETCHED, NM, LOG_TAB, num  # noqa: E402

EB = list(COLS.values()) + [FETCHED]


def yr(x):
    m = re.match(r"\s*(\d{4})", str(x or ""))
    return int(m.group(1)) if m else None


def sheet(wb):
    return [w for w in wb.worksheets if w.title.startswith(INV)][-1]


def pre_write_file(src, wb):
    """The newest xlsx saved before the first 'eBay re-price' entry in the Data Integrity Log."""
    stamp = None
    if LOG_TAB in wb.sheetnames:
        for row in wb[LOG_TAB].iter_rows(values_only=True):
            if row and row[0] and "eBay re-price" in str(row[1] or ""):
                stamp = str(row[0]); break
    files = [f for f in glob.glob(os.path.join(ROOT, "attached_assets", "comics_inventory_*.xlsx"))
             if " copy" not in f and not os.path.basename(f).startswith("~$") and f != src]
    if stamp and re.fullmatch(r"\d{4}_\d{4}", stamp):
        dd, mm, hh, mi = int(stamp[0:2]), int(stamp[2:4]), int(stamp[5:7]), int(stamp[7:9])
        cut = (1, mm, dd, hh, mi)
        files = [f for f in files if _fn_key(f)[0] and (1,) + _fn_key(f)[2:6] < cut]   # [1] is the year (Jan 1 2027)
    return max(files, key=_fn_key) if files else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--results", default=os.path.join(ROOT, "ebay_pricing_results.json"))
    ap.add_argument("--restore-from", help="xlsx from BEFORE the eBay write (default: picked from the Data Integrity Log)")
    a = ap.parse_args()

    from brb_runlock import wait_for_turn
    wait_for_turn()
    import openpyxl

    res = {}
    for k, v in json.load(open(a.results)).items():
        if "|||" in k and isinstance(v, dict) and v.get("median") not in (None, "") and yr(v.get("year")):
            t, _, i = k.partition("|||")
            res[(t.strip(), ni(i))] = v

    src = newest_xlsx()
    wb = openpyxl.load_workbook(src)
    ws = sheet(wb)
    H = [str(c.value).strip() if c.value is not None else "" for c in ws[1]]
    ci = lambda n: H.index(n) + 1 if n in H else None
    cT, cI, cY, cB, cE = ci("Title"), ci("Issue #"), ci("Year"), ci("Box #"), ci("#")
    cM, cN = ci(COLS["median"]), ci(NM)

    bad = []          # (row, key, row year, result year, bad median)
    for r in range(2, ws.max_row + 1):
        key = (str(ws.cell(r, cT).value or "").strip(), ni(ws.cell(r, cI).value))
        v = res.get(key)
        if not v:
            continue
        y, ry = yr(ws.cell(r, cY).value), yr(v.get("year"))
        if y is None or abs(y - ry) <= 1:
            continue
        med = num(ws.cell(r, cM).value)
        if med is not None and abs(med - round(float(v["median"]), 2)) < 0.005:
            bad.append((r, key, y, ry, med))

    old_path = a.restore_from or pre_write_file(src, wb)
    old = {}
    if old_path and bad:
        ow = sheet(openpyxl.load_workbook(old_path, read_only=True, data_only=True))
        rows = ow.iter_rows(values_only=True)
        OH = [str(h).strip() if h is not None else "" for h in next(rows)]
        oi = lambda n: OH.index(n) if n in OH else None
        for row in rows:
            ent = row[oi("#")] if oi("#") is not None else None
            k2 = (str(row[oi("Title")] or "").strip(), ni(row[oi("Issue #")]), str(row[oi("Box #")] or ""), yr(row[oi("Year")]))
            vals = {c: (row[oi(c)] if oi(c) is not None else None) for c in EB + [NM]}
            if ent not in (None, ""):
                old[("#", str(ent))] = vals
            old[k2] = vals

    plan = []
    for r, key, y, ry, med in bad:
        ent = ws.cell(r, cE).value if cE else None
        o = old.get(("#", str(ent))) if ent not in (None, "") else None
        o = o or old.get((key[0], key[1], str(ws.cell(r, cB).value or ""), y))
        sets = {}
        if o and num(o.get(COLS["median"])) is not None and abs(num(o[COLS["median"]]) - med) >= 0.005:
            for c in EB:
                if ci(c) and ws.cell(r, ci(c)).value != o.get(c):
                    sets[c] = o.get(c)
            how = f"restored ${num(o[COLS['median']]):.2f}"
            if cN and o.get(NM) is not None and num(ws.cell(r, cN).value) == round(med) and num(o.get(NM)) != round(med):
                sets[NM] = o.get(NM)
        else:
            for c in EB:
                if ci(c) and ws.cell(r, ci(c)).value not in (None, ""):
                    sets[c] = None
            how = "blanked (no earlier price of its own)"
        if sets:
            plan.append((r, key, y, ry, med, how, sets))

    print(f"SOURCE: {os.path.basename(src)}   restore from: {os.path.basename(old_path) if old_path else 'NONE FOUND'}")
    print(f"  copies carrying another volume's eBay price: {len(bad)}   to repair: {len(plan)}"
          f"  ({sum(1 for p in plan if p[5].startswith('restored'))} restored, {sum(1 for p in plan if p[5].startswith('blanked'))} blanked,"
          f" {sum(1 for p in plan if NM in p[6])} NM values put back)")
    for r, key, y, ry, med, how, _ in plan[:25]:
        print(f"    {key[0][:32]:<33} #{key[1]:<6} {y} (comps {ry})  ${med:>7.2f} -> {how}")
    if not a.apply:
        print("\nREPORT ONLY - nothing written. Re-run with --apply."); return
    if not plan:
        print("nothing to repair"); return
    from brb_guard import check
    check("ebay_write", {"books repriced": len(plan)})

    maxc = ws.max_column
    keep = {r: list(v) for r, v in enumerate(ws.iter_rows(min_row=2, max_col=maxc, values_only=True), 2)}
    n_before, setcells = ws.max_row, set()
    for r, *_, sets in plan:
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
        wb[LOG_TAB].append([stamp, "eBay volume repair",
                            f"{len(plan)} copies of another volume had the comps' price (Title + Issue match): restored from "
                            f"{os.path.basename(old_path) if old_path else '-'} or blanked. Confirmed by Robert."])
    out = os.path.join(ROOT, "attached_assets", f"comics_inventory_{stamp}.xlsx")
    wb.save(out)
    print(f"\nverified: only eBay columns + reset NM values changed.  WROTE: {os.path.basename(out)}")
    print('Next: python3 brb.py --commit "eBay volume repair" --yes')


if __name__ == "__main__":
    main()
