#!/usr/bin/env python3
"""tools/page_freshness.py -- which site pages still carry HAND-TYPED inventory facts? (Dec 9)

Pages built from data3.ts / the pipeline's JSON refresh themselves on every brb.py deploy. Pages that hard-code
books, box numbers, prices or dates go stale silently (Dec 9: Whatnot Shows, Seller Dashboard, Calendar, CGC and
eBay Pipeline all still showed the May / June plans until rebuilt). This scans artifacts/comics-inventory/src/pages
for the tell-tale patterns and lists each page with its count, so a stale page is caught by brb_all instead of by eye.

Signals (per page):
  box      a hard-coded box number in data   (box:"72"  box: 72  "Box 34 =")
  money    a hard-coded price / projection   (rawNM: 80, projectedLow:, expectedMin:, returnMin:)
  date     a hard-coded calendar date that is already in the past ("Aug 7", "Sep 23, 2026", "2026-07-10")
READ-ONLY. Writes artifacts/comics-inventory/public/page_freshness.json.
    python3 tools/page_freshness.py
"""
import datetime as dt
import glob
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PAGES = os.path.join(ROOT, "artifacts/comics-inventory/src/pages")
OUT = os.path.join(ROOT, "artifacts/comics-inventory/public/page_freshness.json")
MON = {m: i for i, m in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], 1)}
BOX = re.compile(r"""\bbox\s*:\s*["']?\d{1,3}["']?\s*[,}]|\bBox \d{1,3} =""", re.I)
MONEY = re.compile(r"\b(rawNM|rawVF|projected(?:Low|High)|expected(?:Min|Max)|return(?:Min|Max)|cgcCost|pressedCost)\s*:\s*\d")
DATE_TXT = re.compile(r"\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? (\d{1,2})(?:,? (20\d\d))?\b")
DATE_ISO = re.compile(r"\b(20\d\d)-(\d\d)-(\d\d)\b")
# Pages that are allowed to hold fixed facts: confirmed events, history logs, the site map's own copy.
ALLOW = {"NYCCHunt.tsx", "SiteMap.tsx", "OpsReference.tsx", "ComicHistory.tsx", "AbsoluteBatman.tsx",
         "DataFix.tsx"}   # DataFix: dated history labels ("restored Nov 19"), not plans


def scan(text, today):
    """Count the three signals in one page's source (pure, tested). Comment lines are skipped."""
    code = re.sub(r"/\*.*?\*/", "", text, flags=re.S)                         # block + JSX comments
    code = "\n".join(re.sub(r"(?<![:\"'])//.*$", "", l) for l in code.splitlines())   # line comments (not URLs)
    past = 0
    for m in DATE_TXT.finditer(code):
        y = int(m.group(3) or today.year)
        try:
            if dt.date(y, MON[m.group(1).lower()[:3]], int(m.group(2))) < today:
                past += 1
        except ValueError:
            pass
    for m in DATE_ISO.finditer(code):
        try:
            if dt.date(int(m.group(1)), int(m.group(2)), int(m.group(3))) < today - dt.timedelta(days=60):
                past += 1
        except ValueError:
            pass
    return {"box": len(BOX.findall(code)), "money": len(MONEY.findall(code)), "date": past}


def main():
    today = dt.date.today()
    items = []
    for f in sorted(glob.glob(os.path.join(PAGES, "*.tsx"))):
        name = os.path.basename(f)
        if name in ALLOW:
            continue
        c = scan(open(f, encoding="utf-8").read(), today)
        score = c["box"] + c["money"] + c["date"]
        if c["box"] + c["money"] >= 3 or c["date"] >= 5:
            items.append({"page": name, **c, "score": score})
    items.sort(key=lambda x: -x["score"])
    json.dump({"date": today.isoformat(), "items": items}, open(OUT, "w"), indent=1)
    print(f"pages with hand-typed books / boxes / prices / past dates: {len(items)}")
    for x in items:
        print(f"  {x['page']:28} box {x['box']:3}  price {x['money']:3}  past dates {x['date']:3}")
    print("REPORT ONLY - these pages need rebuilding on live data (tell Claude which).")


if __name__ == "__main__":
    sys.exit(main())
