#!/usr/bin/env python3
"""tools/gcd_fuzzy.py - REPORT ONLY (Dec 24): Marvel/DC books with no GCD series, fuzzy-matched against the FULL GCD.

    python3 tools/gcd_fuzzy.py ~/Downloads/2026-12-15.db          # Marvel/DC
    python3 tools/gcd_fuzzy.py ~/Downloads/2026-12-15.db --all    # every publisher (Dec 24)

Uses GCD's own SQLite download (the .db next to the .sql) - every series, not our extracted copy. For each Marvel/DC
title that has no series by its loose name, it looks for close GCD names (same publisher family), then keeps only
candidates that hold that issue number with a cover date within a year of the book. Writes gcd_fuzzy_candidates.csv
(repo root) - nothing in the sheet or GCD copy changes. Claude reviews the list; accepted pairs become title aliases.
"""
import csv, difflib, glob, json, os, re, sqlite3, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from brb_gcd_lookup import title_variants, tight, norm_issue      # noqa: E402
from brb_apply_arcs import _fn_key                                 # noqa: E402
OUT = os.path.join(ROOT, "gcd_fuzzy_candidates.csv")


def sheet_books():
    import openpyxl
    files = [f for f in glob.glob(os.path.join(ROOT, "attached_assets", "comics_inventory_*.xlsx"))
             if " copy" not in f and not os.path.basename(f).startswith("~$")]
    x = max(files, key=_fn_key)
    wb = openpyxl.load_workbook(x, read_only=True, data_only=True)
    ws = wb[next(n for n in wb.sheetnames if n.startswith("\u2705 Clean Inventory"))]
    rows = ws.iter_rows(values_only=True)
    H = [str(h or "").strip() for h in next(rows)]
    ix = {k: H.index(k) for k in ("Title", "Issue #", "Year", "Publisher", "Box #") if k in H}
    out = []
    for r in rows:
        t = str(r[ix["Title"]] or "").strip()
        if t:
            out.append({k: str(r[i] if r[i] is not None else "").strip() for k, i in ix.items()})
    print(f"Sheet: {os.path.basename(x)}  ({len(out):,} rows)", flush=True)
    return out


def yr(v):
    m = re.search(r"(19|20)\d{2}", str(v or ""))
    return int(m.group(0)) if m else None


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    ALL = "--all" in sys.argv            # Dec 24: every publisher, not only Marvel/DC
    if not args or not os.path.exists(os.path.expanduser(args[0])):
        sys.exit(__doc__)
    db = sqlite3.connect(os.path.expanduser(args[0]))
    db.row_factory = sqlite3.Row
    from brb_gcd_volume_check import _parent
    def fam(p):
        p = p or ""
        if re.search(r"\bmarvel\b", p, re.I):
            return "marvel"
        if re.search(r"\bdc\b", p, re.I):
            return "dc"
        if not ALL or not p.strip():
            return None
        # 'IDW' = 'IDW Publishing', 'Titan' = 'Titan Comics', 'Skybound' = Image (imprint -> parent)
        k = re.sub(r"\b(publishing|publications|comics|comic|studios|studio|entertainment|press|books|inc|llc)\b", " ", _parent(p).lower())
        return tight(k) or None
    where = "" if ALL else "AND (p.name LIKE '%Marvel%' OR p.name LIKE '%DC%') "
    series = db.execute("SELECT s.id, s.name, s.year_began, s.year_ended, s.issue_count, p.name AS pub "
                        "FROM gcd_series s JOIN gcd_publisher p ON p.id = s.publisher_id "
                        f"WHERE s.deleted = 0 {where}").fetchall()
    from collections import defaultdict
    by_key, names = {}, defaultdict(list)
    for s in series:
        f = fam(s["pub"])
        if not f:
            continue
        for k in (tight(s["name"]), tight(re.sub(r"^The\s+", "", s["name"]))):
            by_key.setdefault((f, k), []).append(s)
        names[f].append(tight(s["name"]))
    print(f"Full GCD: {len(series):,} {'series (all publishers)' if ALL else 'Marvel/DC series'}", flush=True)

    books = [b for b in sheet_books() if fam(b.get("Publisher"))]
    decided = set()                      # Dec 24: reviewed already (accepted -> gcd_aliases.json, rejected -> _rejects)
    for fn in ("gcd_aliases.json", "gcd_alias_rejects.json"):
        try:
            decided |= set(json.load(open(os.path.join(ROOT, fn))))
        except (OSError, ValueError):
            pass
    missing = {}
    for b in books:
        f = fam(b["Publisher"])
        if b["Title"] in decided:
            continue
        if any((f, v) in by_key for v in title_variants(b["Title"])):
            continue
        missing.setdefault((f, b["Title"]), []).append(b)
    print(f"{'Titles' if ALL else 'Marvel/DC titles'} with no GCD series by name: {len(missing)}  ({sum(map(len, missing.values())):,} books)", flush=True)

    rows, keyset = [], {f: sorted(set(n)) for f, n in names.items()}
    for (f, title), bks in sorted(missing.items(), key=lambda x: -len(x[1])):
        near = difflib.get_close_matches(tight(title), keyset.get(f, []), n=6, cutoff=0.72)
        best = None
        for k in near:
            for s in by_key.get((f, k), []):
                hits = 0
                for b in bks:
                    iss = db.execute("SELECT key_date FROM gcd_issue WHERE series_id = ? AND deleted = 0 AND number = ?",
                                     (s["id"], norm_issue(b["Issue #"]))).fetchone()
                    by, iy = yr(b["Year"]), yr(iss["key_date"] if iss else None)
                    if iss and (not by or not iy or abs(by - iy) <= 1):
                        hits += 1
                score = difflib.SequenceMatcher(None, tight(title), k).ratio()
                cand = (hits / len(bks), score, s)
                if hits and (not best or cand[:2] > best[:2]):
                    best = cand
        if best:
            frac, score, s = best
            conf = "high" if score >= 0.9 and frac >= 0.8 else ("medium" if score >= 0.8 else "low")
            rows.append([conf, title, len(bks), s["name"], s["year_began"], s["pub"], f"{score:.2f}", f"{frac:.0%}", s["id"],
                         "; ".join(sorted({f"#{b['Issue #']} ({b['Year']})" for b in bks})[:8])])
        else:
            rows.append(["none", title, len(bks), "", "", "", "", "", "", "; ".join(sorted({f"#{b['Issue #']} ({b['Year']})" for b in bks})[:8])])
    with open(OUT, "w", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["confidence", "sheet title", "books", "GCD series", "GCD began", "GCD publisher", "name score",
                    "issues found", "gcd series id", "your issues"])
        w.writerows(sorted(rows, key=lambda r: ({"high": 0, "medium": 1, "low": 2, "none": 3}[r[0]], -r[2])))
    from collections import Counter
    c = Counter(r[0] for r in rows)
    print(f"Candidates: high {c['high']}  medium {c['medium']}  low {c['low']}  none {c['none']}  -> {os.path.basename(OUT)}")
    print("REPORT ONLY - nothing changed. Push it for Claude:  git add gcd_fuzzy_candidates.csv && git commit -m 'GCD fuzzy report' && git push")


if __name__ == "__main__":
    main()
