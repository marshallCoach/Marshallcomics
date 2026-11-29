#!/usr/bin/env python3
"""Give every inventory row without an Entry # (the '#' column) a new, unique one.

Why (Nov 29 2026): the '#' entry number is the row's stable ID. The Edit page,
fix lists and restores match on it. Rows added by weekly intake never got one,
so the Edit page shows "no entry #" and has to fall back to Title/Issue/Box.

What it does: finds the highest '#' already used anywhere in the workbook, then
numbers the blank rows max+1, max+2, ... in sheet order. Only blank '#' cells are
written; an existing number is never changed. A second run changes nothing.

    python3 brb_assign_entries.py            # dry run: lists every row it would number
    python3 brb_assign_entries.py --apply    # writes a new comics_inventory_<stamp>.xlsx
"""
import argparse
import datetime
import os
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
from brb_apply_arcs import newest_xlsx, INV   # noqa: E402
LOG_TAB = "📝 Data Integrity Log"


def s(v):
    return str(v if v is not None else "").strip()


def main():
    from brb_runlock import wait_for_turn
    wait_for_turn()
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    a = ap.parse_args()
    import openpyxl
    src = newest_xlsx()
    wb = openpyxl.load_workbook(src)
    ws = [w for w in wb.worksheets if w.title.startswith(INV)][-1]
    H = [s(c.value) for c in ws[1]]
    if "#" not in H:
        sys.exit("no '#' column in the inventory tab - nothing to do")
    cE = H.index("#") + 1
    ci = lambda n: H.index(n) + 1 if n in H else None
    cT, cI, cB = ci("Title"), ci("Issue #"), ci("Box #") or ci("Box")

    # highest number used in ANY '#' column (inventory, Duplicates, other tabs)
    top = 0
    for w in wb.worksheets:
        hdr = [s(c.value) for c in w[1]] if w.max_row else []
        if "#" not in hdr:
            continue
        col = hdr.index("#")
        for r in w.iter_rows(min_row=2, values_only=True):
            v = s(r[col] if col < len(r) else "").lstrip("#")
            if v.isdigit():
                top = max(top, int(v))

    blank = [r for r in range(2, ws.max_row + 1) if s(ws.cell(r, cT).value) and not s(ws.cell(r, cE).value)]
    plan = [(r, top + i + 1) for i, r in enumerate(blank)]
    print(f"SOURCE: {os.path.basename(src)}   highest '#' in use: {top}   rows without '#': {len(plan)}")
    for r, n in plan:
        print(f"  row {r}: {s(ws.cell(r, cT).value)} #{s(ws.cell(r, cI).value)} (box {s(ws.cell(r, cB).value)})  -> '#' {n}")
    if not plan:
        print("nothing to write"); return
    if not a.apply:
        print("DRY RUN - nothing written. Re-run with --apply."); return

    from brb_guard import check
    check("assign_entries", {"entry numbers assigned": len(plan)})
    maxc = ws.max_column
    keep = [list(v) for v in ws.iter_rows(min_row=2, max_col=maxc, values_only=True)]
    as_int = any(isinstance(ws.cell(r, cE).value, int) for r in range(2, min(ws.max_row, 400) + 1))
    for r, n in plan:
        ws.cell(r, cE).value = n if as_int else str(n)
    # verify: only the planned '#' cells changed
    targets = {r for r, _ in plan}
    for r, (old, now) in enumerate(zip(keep, ws.iter_rows(min_row=2, max_col=maxc, values_only=True)), 2):
        for c, (v, nv) in enumerate(zip(old, now), 1):
            if nv != v and not (r in targets and c == cE):
                sys.exit(f"ABORTED: row {r} col {c} changed unexpectedly - nothing written")
    stamp = datetime.datetime.now().strftime("%d%m_%H%M")
    if LOG_TAB in wb.sheetnames:
        wb[LOG_TAB].append([stamp, "Entry numbers assigned",
                            f"{len(plan)} row(s) without a '#' numbered {top + 1}-{top + len(plan)}. Confirmed by Robert."])
    out = os.path.join(ROOT, "attached_assets", f"comics_inventory_{stamp}.xlsx")
    wb.save(out)
    print(f"verified: only {len(plan)} '#' cells filled.  WROTE: {os.path.basename(out)}")


if __name__ == "__main__":
    main()
