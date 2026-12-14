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
    ap.add_argument("--links-dir", default=os.path.join(ROOT, "processed_exports"))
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
    # Dec 14 (Robert: "Fandom links take the lead"): a Fandom match picked on the page is also saved as a Data Fix link,
    # so once the row is added brb_fandom_override owns it - creators, dates, cover and notes come from the page too
    links = [{"id": f"{r[0]}|||{r[1]}|||{r[5]}", "title": r[0], "issue": r[1], "box": r[5], "problem": "missing-year",
              "kind": "fandom", "value": x["link"], "at": x.get("at") or "", "year": r[2], "vol": r[3]}
             for x, r in zip([x for x in ans if not x.get("skip") and re.fullmatch(r"(19|20)\d{2}", str(x.get("year") or ""))], rows)
             if re.match(r"https?://(marvel|dc)\.fandom\.com/wiki/", str(x.get("link") or ""))]
    if links:
        os.makedirs(a.links_dir, exist_ok=True)
        lp = os.path.join(a.links_dir, f"{os.path.splitext(os.path.basename(src))[0].replace('missing-years', '')}_data-fixes-missing-years.json".lstrip("_"))
        json.dump(links, open(lp, "w", encoding="utf-8"), indent=1, ensure_ascii=False)
        print(f"  {len(links)} Fandom link(s) -> {os.path.relpath(lp, ROOT)} (the override takes over those books after intake)")
    print(f"SOURCE: {os.path.basename(src)}  answers: {len(ans)}  -> {len(rows)} rows to add, {skipped} same book / not mine / no year")
    print(f"Next: python3 brb_add_intake.py --csv {os.path.basename(a.out)} --apply")


if __name__ == "__main__":
    main()
