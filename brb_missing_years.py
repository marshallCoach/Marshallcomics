#!/usr/bin/env python3
"""brb_missing_years.py -- turn the Missing Years page's export into rows for brb_add_intake.py (Dec 14).

The page (Data Fix -> Missing years) answers the catalog-tab books that couldn't be added without a year
(catalog_scrub_no_year_1214.csv) and the "same book?" checks. Its Export downloads missing-years-YYYY-MM-DD.json.
This reads the newest one in ~/Downloads (or --json) and writes intake_missing_years.csv:
  * a year (picked from Fandom or typed)      -> one intake row (Box = what you typed, else UNKNOWN)
  * "A second copy - add it"                  -> one intake row with the tab's year
  * "Same book" / "Not mine / sold"           -> nothing added
READ-ONLY on the xlsx. Then:
    python3 brb_add_intake.py --csv intake_missing_years.csv            (dry run)
    python3 brb_add_intake.py --csv intake_missing_years.csv --apply
"""
import argparse, csv, glob, json, os, re

ROOT = os.path.dirname(os.path.abspath(__file__))
UNK = "UNKNOWN — needs physical reassignment"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", help="the page's export (default: newest ~/Downloads/missing-years-*.json)")
    ap.add_argument("--out", default=os.path.join(ROOT, "intake_missing_years.csv"))
    a = ap.parse_args()
    src = a.json or max(glob.glob(os.path.expanduser("~/Downloads/missing-years-*.json")), key=os.path.getmtime, default=None)
    if not src or not os.path.exists(src):
        raise SystemExit("no missing-years export found - Export it from Data Fix -> Missing years first")
    ans = json.load(open(src, encoding="utf-8"))
    rows, skipped = [], 0
    for x in ans:
        if x.get("skip") or not re.fullmatch(r"(19|20)\d{2}", str(x.get("year") or "")):
            skipped += 1
            continue
        note = f"From the {x.get('tab', 'catalog')} tab (Dec 14 scrub)" + (f"; {x['variant']}" if x.get("variant") else "") \
               + (f"; year/vol from {x['link']}" if x.get("link") else "; year typed on the Missing years page")
        rows.append([x["title"], re.sub(r"^#", "", str(x["issue"])).split()[0], x["year"], x.get("volume") or "", x.get("publisher") or "",
                     (x.get("box") or "").strip() or UNK, "", note])
    with open(a.out, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["title", "issue", "year", "volume", "publisher", "box", "era", "seller_notes"])
        w.writerows(rows)
    print(f"SOURCE: {os.path.basename(src)}  answers: {len(ans)}  -> {len(rows)} rows to add, {skipped} same book / not mine / no year")
    print(f"Next: python3 brb_add_intake.py --csv {os.path.basename(a.out)} --apply")


if __name__ == "__main__":
    main()
