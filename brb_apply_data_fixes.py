#!/usr/bin/env python3
"""brb_apply_data_fixes.py — apply the resolutions you made on the Data Fix page.

Reads a data-fixes export (the JSON the Data Fix page's Export button downloads)
and writes the concrete changes back into the canonical xlsx:

  kind "fandom"   — the Fandom URL is treated as SOURCE OF TRUTH for that title's
                    run. Its canonical volume (…/wiki/Title_Vol_N_ISS → N) is
                    applied to EVERY owned issue in the same GCD-defined series
                    window (same title + publisher + the run's year range) — so
                    all related volumes match. The URL is logged for reference.
  kind "solution" — vol:N / vol1 → set Volume (that row); trust-gcd → set Year
                    from the Publication Date (that row). Acknowledgement-only
                    picks change no data.

Matches rows by Title + Issue # + Box. Uses the local GCD subset only to define
each run's year window (never to override the Fandom volume). Dry-run default.

    python3 brb_apply_data_fixes.py
    python3 brb_apply_data_fixes.py --flags ~/Downloads/data-fixes-2026-09-13.json --apply
Then: python3 brb.py --commit "apply data-fix resolutions" --yes
"""
import argparse, csv, datetime, glob, json, os, re, sqlite3, sys
from collections import defaultdict, Counter
from brb_gcd_volume_check import parse_year_range, pub_match, tight

ROOT = os.path.dirname(os.path.abspath(__file__))
DB = os.path.join(ROOT, "gcd_local.sqlite")
VOL_RE = re.compile(r"/wiki/.+?_Vol_(\d+)(?:_|$)", re.I)  # trailing issue optional


def newest(dirs, pat):
    c = []
    for d in dirs:
        c += glob.glob(os.path.join(os.path.expanduser(d), pat))
    return max(c, key=_fn_key) if c else None


def _fn_key(f):
    # Prefer the DDMM_HHMM timestamp encoded in the filename over mtime: a
    # git checkout can refresh a stale file's mtime and make it wrongly "newest".
    m = re.search(r"_(\d{2})(\d{2})_(\d{2})(\d{2})", os.path.basename(f))
    if m:
        dd, mm, hh, mi = (int(x) for x in m.groups())
        return (1, __import__("brb_stamp").year(mm, f), mm, dd, hh, mi, os.path.getmtime(f))
    return (0, 0, 0, 0, 0, 0, os.path.getmtime(f))


def newest_xlsx():
    cands = [f for f in glob.glob(os.path.join(ROOT, "attached_assets/comics_inventory_*.xlsx"))
             if " copy" not in f and not os.path.basename(f).startswith("~$")]
    if not cands:
        sys.exit("no attached_assets/comics_inventory_*.xlsx found")
    return max(cands, key=os.path.getmtime)


def norm_issue(v):
    # Coalesce only None, never 0 — an int 0 issue (#0) must stay "0", not "".
    s = ("" if v is None else str(v)).strip().lstrip("#")
    try:
        f = float(s); return str(int(f)) if f == int(f) else s
    except ValueError:
        return s


def key(title, issue, box):
    return (str(title or "").strip().lower(), norm_issue(issue), str(box or "").strip())


def build_series_lookup():
    """title-tight-key -> list of series {yb, ye, pub}. None if no GCD db."""
    if not os.path.exists(DB):
        return None, None
    conn = sqlite3.connect(DB)
    by_key = defaultdict(list)
    for name, yb, ye, pub in conn.execute(
        "SELECT s.matched_title, s.year_began, s.year_ended, p.name "
        "FROM gcd_series s LEFT JOIN gcd_publisher p ON p.id = s.publisher_id"):
        if yb:
            by_key[tight(name)].append({"yb": yb, "ye": ye, "pub": pub})
    try:
        aliases = dict(conn.execute("SELECT alias, matched_title FROM gcd_title_alias"))
    except sqlite3.OperationalError:
        aliases = {}
    return by_key, aliases


def run_window(by_key, aliases, title, pub, year):
    """The (yb, ye) of the single GCD series whose window contains the row's
    year — i.e. the boundaries of that run. None if not uniquely resolvable."""
    if by_key is None:
        return None
    yr = parse_year_range(year)
    if not yr:
        return None
    pool = list(by_key.get(tight(title), []))
    al = aliases.get(title)
    if al:
        pool += by_key.get(tight(al), [])
    hits = [s for s in pool if pub_match(pub, s["pub"]) and s["yb"] <= yr[1] and (s["ye"] or 2100) >= yr[0]]
    if len(hits) != 1:
        return None
    return (hits[0]["yb"], hits[0]["ye"] or 2100)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--flags", help="path to a data-fixes-*.json export")
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()

    # Merge EVERY data-fixes export (Downloads + repo root), not just the newest,
    # so volume/notes resolutions exported in separate files aren't stranded.
    import glob as _glob
    if args.flags:
        paths = [args.flags] if os.path.exists(args.flags) else []
    else:
        paths = [p for p in set(_glob.glob(os.path.join(os.path.expanduser("~/Downloads"), "data-fixes*.json"))
                                + _glob.glob(os.path.join(ROOT, "data-fixes*.json"))
                                + _glob.glob("data-fixes*.json")) if os.path.exists(p)]
        paths.sort(key=os.path.getmtime)
    if not paths:
        sys.exit("no data-fixes export found — pass --flags <path> (export from the Data Fix page)")
    recs, _seen = [], set()
    for _p in paths:
        try:
            _r = json.load(open(_p))
        except Exception:  # noqa: BLE001
            continue
        for _rec in (_r if isinstance(_r, list) else []):
            if not isinstance(_rec, dict):
                continue
            _k = (_rec.get("kind"), str(_rec.get("title", "")).lower(), str(_rec.get("issue", "")),
                  str(_rec.get("box", "")), _rec.get("value") or "", str(_rec.get("year") or ""), str(_rec.get("vol") or ""))
            if _k in _seen:
                continue
            _seen.add(_k); _rec["_src"] = os.path.basename(_p); recs.append(_rec)
    # Precedence when two links disagree about the same book: cover extrapolation (built
    # from a sibling, no year check) < automatic links (year-verified) < links YOU pasted.
    # Applied lowest-first so the strongest source has the last word.
    def _rank(rec):
        src = rec.get("_src", "")
        return 0 if ("extrapolated-auto" in src or rec.get("auto")) else 1 if "autolink" in src else 2
    recs.sort(key=_rank)
    print(f"FIXES:  {len(paths)} export(s)  ({len(recs)} resolutions)")

    import openpyxl
    src = newest_xlsx()
    wb = openpyxl.load_workbook(src)
    ws = next(w for w in wb.worksheets if w.title.startswith("✅ Clean Inventory"))
    H = [str(c.value).strip() if c.value is not None else "" for c in ws[1]]

    def ci(n):
        return H.index(n) + 1 if n in H else None
    cT, cI, cB, cVol, cYear, cP, cPD = (ci("Title"), ci("Issue #"), ci("Box #"),
                                        ci("Volume"), ci("Year"), ci("Publisher"), ci("Publication Date"))

    # index rows by identity, and by tight-title for run propagation
    rowmap, by_title = defaultdict(list), defaultdict(list)
    for r in range(2, ws.max_row + 1):
        t = ws.cell(r, cT).value
        if not str(t or "").strip():
            continue
        rowmap[key(t, ws.cell(r, cI).value, ws.cell(r, cB).value)].append(r)
        by_title[tight(t)].append(r)

    by_key, aliases = build_series_lookup()
    if by_key is None:
        print("  (no gcd_local.sqlite — Fandom links will fix only their own row, not the run)")

    # (row, field) -> new_value. Keyed per field so a row that gets BOTH a volume
    # and a date fix keeps both (a row-only key silently dropped the first).
    pending = {}
    links, stats = [], Counter()
    COLS = {"Volume": cVol, "Year": cYear, "Publication Date": cPD}

    def set_cell(r, field, new, blank_only=False):
        col = COLS.get(field)
        cur = str(ws.cell(r, col).value or "").strip() if col else ""
        # blank_only (optional): only fill an empty cell, never overwrite.
        if blank_only and cur:
            stats["volume_kept_existing"] += 1
            return False
        if col and cur != str(new):
            pending[(r, field)] = str(new)
            return True
        if col:                    # a stronger source agrees with the sheet: cancel a weaker change
            pending.pop((r, field), None)
        return False

    for rec in recs:
        if rec.get("problem") in ("series-match", "arc-conflict", "reclaim"):   # handled by their own steps, not row fixes
            continue
        cands = rowmap.get(key(rec.get("title"), rec.get("issue"), rec.get("box")), [])
        # Same issue # in one box from different eras (FF #3 2013 + 2018, box 4): a record
        # that names its year / volume fixes THAT copy only. Nov 24: matching on
        # title+issue+box alone put every era's fix on the first copy (Batches 1-2).
        ry_, rv_ = str(rec.get("year") or "").strip()[:4], norm_issue(rec.get("vol"))
        if ry_ and cYear:
            cands = [c for c in cands if str(ws.cell(c, cYear).value or "").strip()[:4] == ry_]
        if rv_ and cVol and len(cands) > 1:
            cands = [c for c in cands if norm_issue(ws.cell(c, cVol).value) == rv_] or cands
        if not cands:
            stats["row_not_found"] += 1
            continue
        if not ry_ and cYear and len({str(ws.cell(c, cYear).value or "").strip()[:4] for c in cands}) > 1:
            # No year on the record and this box holds the issue from several eras: we can't
            # tell which copy it means, so change nothing (it used to take the first copy).
            stats["skipped_unpinned_several_eras"] += 1
            continue
        r = cands[0]
        kind, val = rec.get("kind"), str(rec.get("value", ""))
        if kind == "fandom":
            links.append([rec.get("title"), rec.get("issue"), rec.get("box"), val, rec.get("_src", "")])
            m = VOL_RE.search(val)
            if not m:
                stats["fandom_no_vol_in_url"] += 1
                continue
            V = m.group(1)
            if "extrapolated-auto" in rec.get("_src", "") or rec.get("auto"):
                stats["extrapolated_link_volume_ignored"] += 1   # sibling-built link: cover only, never Volume
                continue
            # A Fandom link is authoritative for the EXACT issue it names, so it
            # overwrites a wrong Volume on that seed row — but is never propagated
            # to sibling issues. A title's issues can span several volumes (legacy
            # renumbering: Avengers #203 is 1981 Vol 1, but the 2018 run is Vol 8),
            # and blanket propagation clobbered 81 correct Avengers volumes. Each
            # sibling issue is corrected by its own link.
            if set_cell(r, "Volume", V):
                stats["volume_set"] += 1
        elif kind == "solution":
            if val == "vol1":
                set_cell(r, "Volume", "1"); stats["volume_set"] += 1
            elif val.startswith("vol:"):
                set_cell(r, "Volume", val.split(":", 1)[1].strip()); stats["volume_set"] += 1
            elif val.startswith("year:"):
                set_cell(r, "Year", val.split(":", 1)[1].strip()); stats["year_set"] += 1
            elif val == "trust-gcd" and cPD:
                mm = re.match(r"(\d{4})", str(ws.cell(r, cPD).value or ""))
                if mm:
                    set_cell(r, "Year", mm.group(1)); stats["year_set"] += 1
            elif val == "trust-year" and cPD and cYear:
                # "Trust my Year": the on-sale date is the wrong edition (e.g. a
                # 2003 reprint date on a 1969 book). Rewrite the date to the
                # trusted year so the conflict clears in the DATA — it used to be
                # acknowledge-only, so the bad date stayed and the flag re-fired.
                # Month unknown -> YYYY-00-00 (same convention as Fandom dates);
                # the date fills only touch blanks, so they won't restore 2003.
                y = str(ws.cell(r, cYear).value or "").strip()
                pdv = str(ws.cell(r, cPD).value or "")
                mm = re.match(r"(\d{4})", pdv)
                if re.fullmatch(r"\d{4}", y) and (not mm or abs(int(mm.group(1)) - int(y)) > 1):
                    if set_cell(r, "Publication Date", f"{y}-00-00"):
                        stats["date_fixed_to_year"] += 1
                else:
                    stats["acknowledged_no_change"] += 1
            else:
                stats["acknowledged_no_change"] += 1

    print(f"SOURCE: {os.path.basename(src)}\n")
    print(("WOULD CHANGE " if not args.apply else "CHANGED ") + f"{len(pending)} cell(s):")
    shown = 0
    for (r, field) in sorted(pending):
        new = pending[(r, field)]
        print(f"  row {r}  {ws.cell(r, cT).value} #{norm_issue(ws.cell(r, cI).value)}: {field} -> {new}")
        shown += 1
        if shown >= 50:
            print(f"  … and {len(pending) - 50} more"); break

    if args.apply:
        from brb_guard import check
        check("data_fixes", {"Volumes changed": sum(1 for (_, f) in pending if f == "Volume"),
                             "Years changed": sum(1 for (_, f) in pending if f == "Year")})
        for (r, field), new in pending.items():
            ws.cell(r, COLS[field], new)

    print("\nSUMMARY")
    for k2 in ("fandom_runs", "fandom_run_rows", "fandom_single", "volume_set", "year_set", "date_fixed_to_year",
               "volume_kept_existing", "acknowledged_no_change", "fandom_no_vol_in_url", "row_not_found",
               "extrapolated_link_volume_ignored", "skipped_unpinned_several_eras"):
        if stats[k2]:
            print(f"  {k2:22s} {stats[k2]}")

    if links:
        csvp = os.path.join(ROOT, "data_fix_links_review.csv")
        with open(csvp, "w", newline="") as f:
            w = csv.writer(f); w.writerow(["Title", "Issue", "Box", "FandomURL", "Source"]); w.writerows(links)
        print(f"\nLOGGED {len(links)} Fandom link(s) -> {os.path.basename(csvp)}")

    if not args.apply:
        print("\nDRY RUN — nothing written. Re-run with --apply to write a new xlsx.")
        return
    if not pending:
        print("\nNo applicable resolutions — nothing written.")
        return
    out = os.path.join(ROOT, f"attached_assets/comics_inventory_{datetime.datetime.now():%d%m_%H%M}.xlsx")
    wb.save(out)
    print(f"\nWROTE: {os.path.basename(out)}  ({len(pending)} rows changed)")
    print("Next: python3 brb.py --commit \"apply data-fix resolutions\" --yes")


if __name__ == "__main__":
    main()
