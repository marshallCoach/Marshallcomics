#!/usr/bin/env python3
"""Freeze today's prices as the baseline the home page compares against (Nov 29 2026).

The home page shows ▲ / ▼ / ● next to a price: current price vs this baseline.
Run it BEFORE a price refresh deploys, so the arrows show what the refresh moved:

    python3 tools/price_baseline.py          # reads the deployed data3.ts

Price = the same headline the site uses: lower of eBay median / avg when either
exists, else the first number in Value_NM. Key = Entry # when present, else
Title|Issue|Volume|Box. Writes public/price_baseline.json (no xlsx involved).
"""
import datetime as dt
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts")
OUT = os.path.join(ROOT, "artifacts/comics-inventory/public/price_baseline.json")


def field(row, k):
    m = re.search(r"\b%s: (`([^`]*)`|(-?\d+(?:\.\d+)?)|null)" % k, row)
    if not m:
        return None
    return m.group(2) if m.group(2) is not None else (float(m.group(3)) if m.group(3) else None)


def headline(row):
    vals = [v for v in (field(row, "eBay_Median"), field(row, "eBay_Avg")) if isinstance(v, float)]
    if vals and min(vals) > 0:
        return round(min(vals), 2)
    m = re.search(r"\$?(\d+(?:\.\d+)?)", str(field(row, "Value_NM") or ""))
    return float(m.group(1)) if m else 0.0


def key(row):
    e = str(field(row, "Entry") or "").strip()
    if e:
        return "#" + e
    return "|".join(str(field(row, k) or "").strip() for k in ("Title", "Issue", "Volume", "Box"))


def main():
    import sys
    # Dec 7: re-freeze after a price CORRECTION (not a market move) so the home arrows don't show the fix
    # as a loss - e.g. the Dec 4-6 title-checked eBay re-pull was ~95% of a "-9% since Nov 29".
    note = sys.argv[sys.argv.index("--note") + 1] if "--note" in sys.argv else ""
    src = open(SRC, encoding="utf-8").read()
    start = src.index("\n  comics: [")
    end = src.index("\n  boxes: [", start)          # inventory rows only, not catalogs
    prices = {}
    for row in re.split(r"\n  \{", src[start:end])[1:]:
        if not field(row, "Title"):
            continue
        p = headline(row)
        if p > 0:
            prices[key(row)] = p
    data = {"date": dt.date.today().isoformat(), "count": len(prices), "note": note, "prices": prices}
    json.dump(data, open(OUT, "w", encoding="utf-8"), separators=(",", ":"))
    print(f"baseline: {len(prices)} priced books, total ${sum(prices.values()):,.0f} -> {os.path.relpath(OUT, ROOT)}")


if __name__ == "__main__":
    main()
