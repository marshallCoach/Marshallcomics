#!/usr/bin/env python3
"""
brb_apply_arcs.py -- write the arc columns into a NEW dated inventory workbook.

Reads   arc_extracted.csv (from brb_arc_extract.py) + newest attached_assets xlsx
Writes  a NEW comics_inventory_DDMM_HHMM.xlsx (the source file is never modified)
        arc_apply_report.csv (every extracted book that didn't match a row, and why)

Only these 7 columns are written (created at the far right if missing):
  Story Arc | Arc Part | Arc Length | Finale Issue # | Crossover Event (Fandom) |
  Arc Confidence | Arc Source
Every other column -- including "Arc / Story" and "Key Issue — Why" -- is verified
cell-for-cell identical before saving; any difference aborts without writing.

Rows are matched by CONTENT (title + issue + volume, year within +/-1), never by the
old rid numbers. Duplicate copies of the same book all get the same arc values.
Dry run by default.

    python3 brb_apply_arcs.py            # dry run: counts + samples, nothing written
    python3 brb_apply_arcs.py --apply    # write the new workbook
    python3 brb_apply_arcs.py --csv cv_arcs.csv --fill-only [--apply]
        # Comic Vine pass: only rows whose Story Arc is still blank, only blank cells --
        # Fandom arcs and events are never overwritten
Then:  python3 brb.py --commit "arc columns" --yes
"""
import argparse, collections, csv, datetime, glob, json, os, re, sys
import openpyxl
from brb_keys import title_key   # Dec 30: book titles use the shared key; norm() stays for arc names

ROOT = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(ROOT, "attached_assets")
INV = "✅ Clean Inventory"
NEW_COLS = ["Story Arc", "Arc Part", "Arc Length", "Finale Issue #",
            "Crossover Event (Fandom)", "Arc Confidence", "Arc Source"]


def _fn_key(f):
    m = re.search(r"_(\d{2})(\d{2})_(\d{2})(\d{2})", os.path.basename(f))
    if m:
        dd, mm, hh, mi = (int(x) for x in m.groups())
        return (1, __import__("brb_stamp").year(mm, f), mm, dd, hh, mi, os.path.getmtime(f))
    return (0, 0, 0, 0, 0, 0, os.path.getmtime(f))


def newest_xlsx():
    m = [f for f in glob.glob(os.path.join(ASSETS, "comics_inventory_*.xlsx"))
         if " copy" not in f and not os.path.basename(f).startswith("~$")]
    if not m:
        sys.exit("no attached_assets/comics_inventory_*.xlsx found")
    return max(m, key=_fn_key)


def norm(t):
    return re.sub(r"[^a-z0-9]+", " ", str(t or "").lower().replace("&", " and ")).strip()


def ni(v):
    s = str(v if v is not None else "").strip().lstrip("#")
    try:
        f = float(s)
        return str(int(f)) if f == int(f) else s
    except ValueError:
        return s


def yr(v):
    m = re.search(r"(\d{4})", str(v or ""))
    return int(m.group(1)) if m else None


STANDALONE = "Standalone"


def is_standalone(v):
    """Dec 14: the 'Standalone' label (a one-shot / annual with no arc) is a placeholder - any real arc replaces it."""
    return str(v or "").strip().lower() == "standalone"


def clean_arc(name):
    """Drop Comic Vine's series prefix in quotes ('"Amazing X-Men" The Once and Future Juggernaut')."""
    n = re.sub(r'^\s*["\u201c][^"\u201d]{1,60}["\u201d]\s+', "", str(name or "")).strip()
    return n or str(name or "").strip()


def same_arc(a, b):
    """True when two arc names are the same story (spelling/subtitle differences allowed)."""
    x, y = norm(clean_arc(a)), norm(clean_arc(b))
    if not x or not y:
        return False
    if x == y or x in y or y in x:
        return True
    tx, ty = set(x.split()), set(y.split())
    return len(tx & ty) / len(tx | ty) >= 0.6


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", default="arc_extracted.csv")
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--fill-only", action="store_true",
                    help="only rows with a blank Story Arc, only blank cells (never overwrite)")
    a = ap.parse_args()
    if not os.path.exists(a.csv):
        sys.exit(f"{a.csv} not found - run brb_arc_extract.py first")
    ext = list(csv.DictReader(open(a.csv, newline="", encoding="utf-8")))
    for e in ext:                                     # Comic Vine: '"Avengers" Original Sin' -> 'Original Sin'
        e["Story Arc"] = clean_arc(e.get("Story Arc", ""))

    src = newest_xlsx()
    wb = openpyxl.load_workbook(src)
    ws = [w for w in wb.worksheets if w.title.startswith(INV)][-1]
    H = [str(c.value).strip() if c.value is not None else "" for c in ws[1]]
    ci = lambda n: (H.index(n) + 1 if n in H else None)
    cT, cI, cV, cY = ci("Title"), ci("Issue #"), ci("Volume"), ci("Year")
    for n, c in (("Title", cT), ("Issue #", cI), ("Year", cY)):
        if not c:
            sys.exit(f"required column '{n}' missing")
    orig_max_col = ws.max_column
    cArc = ci("Story Arc")
    cBox = ci("Box #") or ci("Box")
    conflicts = []                                    # Comic Vine vs Fandom arc names -> Data Fix page

    # snapshot every existing cell (to prove nothing else changes)
    before = [[ws.cell(r, c).value for c in range(1, orig_max_col + 1)] for r in range(1, ws.max_row + 1)]

    # index inventory rows by (title, issue, volume)
    idx = collections.defaultdict(list)
    for r in range(2, ws.max_row + 1):
        t = ws.cell(r, cT).value
        if not str(t or "").strip():
            continue
        vol = str(ws.cell(r, cV).value or "1").strip() if cV else "1"
        idx[(title_key(t), ni(ws.cell(r, cI).value), ni(vol) or "1")].append(r)

    # Arcs proven wrong for a book (read from ANOTHER volume's page, Dec 9) - never written again,
    # whichever csv offers them. Keyed Title + Issue + Volume (+ Year) and the arc NAME, so a correct
    # arc for the same book can still fill.
    blocked = collections.defaultdict(list)
    bp = os.path.join(ROOT, "arc_blocked.json")
    for b in (json.load(open(bp, encoding="utf-8")) if os.path.exists(bp) else []):
        blocked[(title_key(b["title"]), ni(b["issue"]), ni(b.get("volume")) or "1")].append(b)

    gapfill = os.path.basename(a.csv).startswith(("arc_gapfill", "arc_standalone"))   # Dec 14: gap-fill passes
    standalone_pass = os.path.basename(a.csv).startswith("arc_standalone")
    cv_pass = os.path.basename(a.csv).startswith(("cv_arcs", "arc_fandom_trades"))   # real-arc sources that beat a mini stand-in
    cConf = ci("Arc Confidence")
    plan = {}                                         # row -> values
    lenonly = set()                                   # rows that keep their arc; fill length cells only
    eventonly = set()                                 # Comic Vine name routed to Event: fill Event only
    replace_sa = set()                                # rows labelled Standalone that now get a real arc (Dec 14)
    report, st = [], collections.Counter()
    for e in ext:
        key = (title_key(e["title"]), ni(e["issue"]), ni(e["sheet_volume"]) or "1")
        rows = idx.get(key, [])
        ey = yr(e["year"])
        exact = [r for r in rows if yr(ws.cell(r, cY).value) == ey]
        near = [r for r in rows if ey and yr(ws.cell(r, cY).value) and abs(yr(ws.cell(r, cY).value) - ey) <= 1]
        hit = exact or near
        if not hit:
            st["unmatched"] += 1
            report.append([e["title"], e["sheet_volume"], e["issue"], e["year"],
                           "no row with this title/issue/volume" if not rows else "year differs by more than 1"])
            continue
        if not exact and len({yr(ws.cell(r, cY).value) for r in near}) > 1:
            st["ambiguous"] += 1
            report.append([e["title"], e["sheet_volume"], e["issue"], e["year"], "ambiguous year match - skipped"])
            continue
        vals = [e.get(c, "") for c in NEW_COLS]
        if vals[0] and any(same_arc(b["arc"], vals[0]) and (not b.get("year") or not ey or abs(yr(b["year"]) - ey) <= 1)
                           for b in blocked.get(key, [])):
            st["blocked (wrong-volume arc)"] += 1
            report.append([e["title"], e["sheet_volume"], e["issue"], e["year"], "arc is on arc_blocked.json - skipped"])
            continue
        if a.fill_only and cArc and not vals[0]:          # event-only row: may only fill a blank Event cell
            for r in hit:
                eventonly.add(r)
            hit = list(hit)
        elif a.fill_only and cArc:
            kept = []
            for r in hit:
                have = str(ws.cell(r, cArc).value or "").strip()
                if is_standalone(have) and vals[0] and not is_standalone(vals[0]):
                    kept.append(r); replace_sa.add(r)     # a real arc replaces the Standalone label
                    continue
                # Dec 14 (Robert): a "Mini-series (whole run)" arc is a stand-in - when Comic Vine names a real,
                # different arc for the book (a cancelled ongoing with several stories), the real arc replaces it
                if (cv_pass and vals[0] and cConf and str(ws.cell(r, cConf).value or "").strip() == "Mini-series (whole run)"
                        and not same_arc(have, vals[0])):
                    kept.append(r); replace_sa.add(r); st["mini-series arc replaced by a real arc"] += 1
                    continue
                if not have:
                    kept.append(r)
                elif same_arc(have, vals[0]):
                    kept.append(r); lenonly.add(r)        # same arc: only blank Part/Length/Finale
                elif (vals[0] and not os.path.basename(a.csv).startswith("cv_arcs") and ci("Arc Source")
                      and "comicvine" in str(ws.cell(r, ci("Arc Source")).value or "").lower()):
                    # Dec 29 (Robert): "Fandom arc data should over-rule Comic Vine arc data" - a Fandom arc replaces an
                    # arc that came from Comic Vine (a Comic Vine run never replaces a Fandom arc: that stays a conflict)
                    kept.append(r); replace_sa.add(r); st["Comic Vine arc replaced by Fandom"] += 1
                else:
                    st["arc name differs - skipped"] += 1
                    cur = {n: ws.cell(r, ci(n)).value if ci(n) else None for n in NEW_COLS}
                    t, iss = str(ws.cell(r, cT).value).strip(), ni(ws.cell(r, cI).value)
                    box = str(ws.cell(r, cBox).value or "").strip() if cBox else ""
                    conflicts.append({
                        "id": f"{t}|||{iss}|||{box}", "title": t, "issue": iss, "box": box,
                        "vol": ni(ws.cell(r, cV).value) if cV else "1", "year": yr(ws.cell(r, cY).value),
                        "fandom": {"name": str(cur["Story Arc"] or ""), "part": str(cur["Arc Part"] or ""),
                                   "length": str(cur["Arc Length"] or ""), "source": str(cur["Arc Source"] or "")},
                        "cv": {"name": vals[0], "part": str(vals[1] or ""), "length": str(vals[2] or ""),
                               "finale": str(vals[3] or ""), "url": vals[6]}})
            if not kept:
                st["already had an arc"] += 1
                continue
            hit = kept
        # Dec 14 (Robert): books a Fandom link owns DO get their blank arc cells filled - the link never writes arcs
        # (it only clears them once, when it re-identifies a book), so a blank-only arc fill can't fight it.
        for r in hit:
            plan[r] = vals
        st["books matched"] += 1
        st["rows written"] += len(hit)

    print(f"SOURCE: {os.path.basename(src)}  ({ws.max_row - 1} rows)")
    print(f"extracted books: {len(ext)}  matched: {st['books matched']}  -> inventory rows: {st['rows written']}"
          f"  (copies included)  unmatched: {st['unmatched']}  ambiguous: {st['ambiguous']}"
          + (f"  blocked: {st['blocked (wrong-volume arc)']}" if st['blocked (wrong-volume arc)'] else "")
          + (f"  mini arcs replaced: {st['mini-series arc replaced by a real arc']}" if st['mini-series arc replaced by a real arc'] else ""))
    if a.fill_only:
        print(f"FILL-ONLY: {len(plan) - len(lenonly)} rows get a new arc, {len(lenonly)} keep their arc and get only "
              f"blank Part/Length/Finale; {st['arc name differs - skipped']} skipped (different arc name)")
    withname = sum(1 for v in plan.values() if v[0])
    withev = sum(1 for v in plan.values() if v[4])
    print(f"rows getting a Story Arc: {withname}   a Crossover Event: {withev}")
    print("sample:")
    for r in list(plan)[:8]:
        v = plan[r]
        print(f"  row {r}: {ws.cell(r, cT).value} #{ni(ws.cell(r, cI).value)} -> "
              f"{v[0] or '-'} | part {v[1] or '-'}/{v[2] or '-'} | {v[5] or '-'} | ev {v[4] or '-'}")

    with open(os.path.join(ROOT, "arc_apply_report.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["title", "sheet_volume", "issue", "year", "reason"])
        w.writerows(report)
    print("unmatched list -> arc_apply_report.csv")
    if a.fill_only and os.path.basename(a.csv).startswith("cv_arcs"):   # only Comic Vine runs own the conflict list
        cpath = os.path.join(ROOT, "artifacts/comics-inventory/public/arc_conflicts.json")
        os.makedirs(os.path.dirname(cpath), exist_ok=True)
        json.dump(conflicts, open(cpath, "w"), indent=0, ensure_ascii=False)
        print(f"{len(conflicts)} arc-name conflicts -> Data Fix page (public/arc_conflicts.json)")

    if not a.apply:
        print("\nDRY RUN - nothing written. Re-run with --apply.")
        return

    # columns: reuse if present, else append at the far right
    col = {}
    for name in NEW_COLS:
        col[name] = ci(name) or None
    nxt = ws.max_column + 1
    cells_changed = 0                                  # Dec 3: report (and save) only real changes
    for name in NEW_COLS:
        if not col[name]:
            ws.cell(1, nxt, name)
            col[name] = nxt
            nxt += 1
            cells_changed += 1
    from brb_lock import cell_fixed
    cBx = ci("Box #") or ci("Box")
    fixed_skip = 0
    for r, vals in plan.items():
        for name, v in zip(NEW_COLS, vals):
            if r in lenonly and name not in ("Arc Part", "Arc Length", "Finale Issue #"):
                continue
            # Dec 30: a cell your fix list set (even to blank) is yours - no arc file writes it again (Hulk #11 'House of M')
            if cell_fixed(ws.cell(r, cT).value, ws.cell(r, cI).value, ws.cell(r, cBx).value if cBx else "",
                          ws.cell(r, cV).value if cV else "1", name):
                fixed_skip += 1
                continue
            if r in eventonly and name != "Crossover Event (Fandom)":
                continue
            # a NEW arc brings its own provenance: its Source/Confidence replace an event-only
            # row's Fandom link (otherwise a Comic Vine arc would claim a Fandom source)
            new_arc = r not in lenonly and r not in eventonly and vals[0] and name in ("Arc Source", "Arc Confidence")
            if r in replace_sa:                        # Standalone / whole-run mini -> real arc: arc cells take the new value
                if v == "" and name == "Crossover Event (Fandom)":
                    continue                           # ...but an event name already there is kept
                if str(ws.cell(r, col[name]).value or "").strip() != str(v).strip():
                    cells_changed += 1
                ws.cell(r, col[name]).value = (v if v != "" else None)
                continue
            if a.fill_only and str(ws.cell(r, col[name]).value or "").strip() and not new_arc:
                continue                               # never overwrite existing data
            if v == "":
                continue                               # a blank in the CSV never clears a cell
            if str(ws.cell(r, col[name]).value or "").strip() != str(v).strip():
                cells_changed += 1
            ws.cell(r, col[name]).value = (v if v != "" else None)

    # verify every pre-existing column is untouched (arc columns excluded if they pre-existed)
    protected = [c for c in range(1, orig_max_col + 1) if c not in col.values()]
    diffs = 0
    for r in range(1, len(before) + 1):
        for c in protected:
            if ws.cell(r, c).value != before[r - 1][c - 1]:
                diffs += 1
    if diffs:
        sys.exit(f"ABORTED: {diffs} protected cell(s) changed - nothing written")
    print(f"verified: all {len(protected)} original columns identical (incl. Arc / Story, Key Issue — Why)")

    if not cells_changed:
        print(f"nothing changed - all {len(plan)} matched rows already hold these arc values; no xlsx written")
        return
    if os.path.basename(a.csv).startswith("mini_arcs"):          # Dec 5: mini-series pass has a safety limit
        from brb_guard import check
        check("mini_arcs", {"rows given an arc": len(plan)})
    if gapfill:                                                   # Dec 14: copy / sandwich / issue-number / standalone
        from brb_guard import check
        if standalone_pass:
            check("arc_standalone", {"rows labelled Standalone": len(plan) - len(lenonly)})
        else:
            check("arc_gapfill", {"rows given an arc": len(plan) - len(lenonly)})
    if os.path.basename(a.csv).startswith("arc_fandom_trades"):   # Dec 14: storyline / collected-edition arcs
        from brb_guard import check
        check("arc_fandom_trades", {"rows given an arc": len(plan) - len(lenonly)})
    out = os.path.join(ASSETS, f"comics_inventory_{datetime.datetime.now():%d%m_%H%M}.xlsx")
    wb.save(out)
    if fixed_skip:
        print(f"kept {fixed_skip} cell(s) your fix lists set (not re-filled)")
    print(f"WROTE: {os.path.basename(out)}  ({cells_changed} cell(s) changed on {len(plan)} matched rows)")
    print('Next: python3 brb.py --commit "arc columns" --yes')


if __name__ == "__main__":
    main()
