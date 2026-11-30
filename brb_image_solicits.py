#!/usr/bin/env python3
"""Upcoming Image / Skybound covers for the pull list (Nov 29 2026).

The Pull List's "Coming in <month>" strip gets Marvel + DC solicits live from the
Fandom wikis. Image-published titles (Void Rivals, Transformers, G.I. Joe, ...)
have no wiki feed, so this step reads imagecomics.com instead:

  series page  /comics/series/<slug>        -> links to every release
  release page /comics/releases/<slug>-<n>  -> "Arriving: <date>" + cover image

It keeps single issues (not TP/HC/deluxe) whose Arriving date falls in the
target month, and writes artifacts/comics-inventory/public/image_solicits.json,
which the Pull List merges into the strip. It never touches the xlsx or covers.

Titles come from the Pull List's snapshot (publisher Image / Other in
PullList.tsx); add or fix slugs in SLUGS below. Unmatched titles are listed.

  python3 brb_image_solicits.py                # next month
  python3 brb_image_solicits.py --month 2027-01
  python3 brb_image_solicits.py --dry-run      # print, write nothing
"""
import argparse
import datetime as dt
import json
import os
import re
import sys
import time
import urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
PULL_TSX = os.path.join(ROOT, "artifacts/comics-inventory/src/pages/PullList.tsx")
OUT = os.path.join(ROOT, "artifacts/comics-inventory/public/image_solicits.json")
BASE = "https://imagecomics.com"
UA = {"User-Agent": "Mozilla/5.0 (BRB pull list; personal use)"}

# Pull-list title -> imagecomics.com series slug, where the plain slug differs
# (checked against /comics/series on Nov 29 2026). None = not an Image series.
SLUGS = {
    "Terminal - Any Finch cover": "terminal",
    "G.I. Joe": "g-i-joe",
}

COLLECTED = re.compile(r"-(tp|hc|tpb|deluxe|omnibus|compendium|vol-\d+|book-\d+)(-|$)", re.I)


def get(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode("utf-8", "replace")


def slugify(t):
    return re.sub(r"-+", "-", re.sub(r"[^a-z0-9]+", "-", t.lower())).strip("-")


def pull_titles():
    """Image / Other titles from PullList.tsx's snapshot lists."""
    src = open(PULL_TSX, encoding="utf-8").read()
    rows = re.findall(r'publisher:"(Image|Other)",\s*title:"([^"]+)"', src)
    return sorted({t for _, t in rows})


def month_bounds(ym):
    y, m = map(int, ym.split("-"))
    start = dt.date(y, m, 1)
    end = dt.date(y + (m == 12), m % 12 + 1, 1)
    return start, end


def issue_links(slug, html):
    """Release slugs for single issues of this series: <slug>-<n>[-cvr-...]."""
    out = {}
    for rel in set(re.findall(r'href="https://imagecomics\.com/comics/releases/([^"]+)"', html)):
        m = re.fullmatch(re.escape(slug) + r"-(\d+)(-.*)?", rel)
        if not m or COLLECTED.search(rel[len(slug):]):
            continue
        n = int(m.group(1))
        # prefer the plain release (no cover suffix) or cover A
        if n not in out or (m.group(2) is None) or ("cvr-a" in rel and "cvr-a" not in out[n]):
            out[n] = rel
    return out


def release_info(rel):
    html = get(f"{BASE}/comics/releases/{rel}")
    d = re.search(r"(?:Arriving|Released|Published):\s*([A-Z][a-z]+ \d{1,2}, \d{4})", html)
    cover = re.search(r'id="entry-cover-image">\s*<img[^>]*src="([^"]+)"', html)
    if not cover:
        cover = re.search(r'<meta content="([^"]+)" property="og:image"', html)
    date = dt.datetime.strptime(d.group(1), "%B %d, %Y").date() if d else None
    b = re.search(r'<meta content="([^"]*)" property="og:description"', html)
    import html as _h
    return date, (cover.group(1) if cover else ""), (_h.unescape(b.group(1)).strip() if b else "")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--month", help="YYYY-MM (default: next month)")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--titles", nargs="*", help="override the pull-list titles")
    a = ap.parse_args()

    today = dt.date.today()
    ym = a.month or f"{today.year + (today.month == 12)}-{today.month % 12 + 1:02d}"
    start, end = month_bounds(ym)
    titles = a.titles or pull_titles()
    print(f"Image solicits for {ym}  ({len(titles)} pull titles)")

    items, misses, ahead = [], [], []
    for t in titles:
        slug = SLUGS.get(t, slugify(t))
        try:
            html = get(f"{BASE}/comics/series/{slug}")
        except Exception as e:
            misses.append(f"{t}  (no series page '{slug}': {getattr(e, 'code', e)})")
            continue
        links = issue_links(slug, html)
        if not links:
            misses.append(f"{t}  (series '{slug}' has no single issues listed)")
            continue
        # newest few issues only - solicits are always at the top of the run
        later = None                             # earliest issue AFTER the month (look-ahead, Nov 30)
        for n in sorted(links, reverse=True)[:6]:
            time.sleep(0.4)                      # be polite
            date, cover, blurb = release_info(links[n])
            if date and date >= end:
                later = {"series": t, "issue": str(n), "date": date.isoformat(), "cover": cover,
                         "url": f"{BASE}/comics/releases/{links[n]}", "blurb": blurb}
            if date and start <= date < end:
                items.append({"series": t, "issue": str(n), "date": date.isoformat(),
                              "cover": cover, "url": f"{BASE}/comics/releases/{links[n]}", "blurb": blurb})
                print(f"  {t} #{n}  {date}  {cover[:70]}")
            elif date and date < start:
                break                            # older than the window: stop
        if later and not any(i["series"] == t for i in items):
            ahead.append(later)
            print(f"  {t} #{later['issue']}  {later['date']}  (look-ahead: nothing in {ym})")

    items.sort(key=lambda x: (x["date"], x["series"], int(x["issue"])))
    print(f"\n{len(items)} issue(s) in {ym}.")
    for m in misses:
        print("  not found:", m)

    data = {"month": ym, "generated": today.isoformat(), "source": "imagecomics.com", "items": items, "ahead": ahead}
    if a.dry_run:
        print("DRY RUN - nothing written.")
        return
    old = open(OUT, encoding="utf-8").read() if os.path.exists(OUT) else ""
    new = json.dumps(data, indent=1, ensure_ascii=False) + "\n"
    if old and json.loads(old).get("items") == items and json.loads(old).get("month") == ym and json.loads(old).get("ahead") == ahead:
        print("unchanged - nothing written.")
        return
    open(OUT, "w", encoding="utf-8").write(new)
    print(f"WROTE {os.path.relpath(OUT, ROOT)}")


if __name__ == "__main__":
    sys.exit(main())
