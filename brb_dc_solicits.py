#!/usr/bin/env python3
"""Upcoming DC covers for the pull list (Nov 30 2026).

The DC Database wiki files books by COVER month (on-sale + 2), so a month's DC solicits
show up there late. This step reads two publisher-side sources instead:

  1. dc.com (primary)   - /comics lists recent + upcoming books (title, cover, link);
                          each comic page carries the real onSaleDate.
  2. comixnow.com       - /solicitations/YYYY/MM/?tab=comics lists the whole month;
     (backup)             each cover file is named <YYYYMMDD on-sale>-<slug>-<n>.jpg.

dc.com wins when both list the same series (Nov 30: comixnow said World's Finest #48,
dc.com's own link said #58). Writes artifacts/comics-inventory/public/dc_solicits.json,
which the Pull List merges into 'Coming in <month>'. Never touches the xlsx or covers.

  python3 brb_dc_solicits.py                 # next month
  python3 brb_dc_solicits.py --month 2027-01
  python3 brb_dc_solicits.py --dry-run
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
OUT = os.path.join(ROOT, "artifacts/comics-inventory/public/dc_solicits.json")
UA = {"User-Agent": "Mozilla/5.0 (Macintosh; BRB pull list; personal use)"}
DC = "https://www.dc.com"
CN = "https://comixnow.com"


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
        return r.read().decode("utf-8", "replace")


def key(s):
    """Series key: lower-case letters/digits only, no leading 'the', no '(2025-)' year tag."""
    s = re.sub(r"\(\d{4}-?\d{0,4}\)", "", s.lower())
    s = re.sub(r"^the\s+", "", s.strip())
    return re.sub(r"[^a-z0-9]", "", s.replace("&", "and"))


def pull_titles():
    src = open(PULL_TSX, encoding="utf-8").read()
    return sorted({t for t in re.findall(r'publisher:"DC",\s*title:"([^"]+)"', src)})


def month_bounds(ym):
    y, m = map(int, ym.split("-"))
    return dt.date(y, m, 1), dt.date(y + (m == 12), m % 12 + 1, 1)


# ── dc.com ───────────────────────────────────────────────────────────────────
def dc_listing(html):
    """[(series, issue, link, cover)] from the /comics page's embedded data."""
    s = html.replace('\\"', '"')
    out = []
    for block in s.split('"__typename":"DC_ComicBook"')[1:]:
        m = re.search(r'"title":\{"en_US":\{"short":"([^"]+)".*?"linkUrl":"([^"]+)","featuredImage":\{"imageUrl":"([^"]+)"', block, re.S)
        if not m:
            continue
        t, link, img = m.groups()
        n = re.search(r"-(\d+)$", link)
        if not n:
            continue
        sm = re.search(r'"summary":\{"en_US":\{"short":"([^"]*)"', block)
        series = re.sub(r"\s*#\S+$", "", re.sub(r"\s*\(\d{4}-?\d{0,4}\)", "", t)).strip()
        out.append((series, n.group(1), link, img, sm.group(1).strip() if sm else ""))
    return out


def dc_onsale(link):
    m = re.search(r'onSaleDate%\]","value":"(\d{4}-\d{2}-\d{2})"', get(DC + link))
    return dt.date.fromisoformat(m.group(1)) if m else None


# ── comixnow ─────────────────────────────────────────────────────────────────
COVER_RE = re.compile(r"(https://cdn2\.comixnow\.com/i/comix/dc/solit/\d{4}/\d{2}/(\d{8})-([a-z0-9-]+?)-(\d+(?:-\d+)?)-\d+\.jpg)")


def cn_month(ym):
    """{slug-without-issue: [(issue, date, cover, url)]} for one month of DC comics."""
    y, m = ym.split("-")
    html = get(f"{CN}/solicitations/{y}/{m}/?tab=comics")
    out = {}
    seen = set()
    for url, d, slug, iss in COVER_RE.findall(html):
        if url in seen:
            continue
        seen.add(url)
        date = dt.date(int(d[:4]), int(d[4:6]), int(d[6:]))
        out.setdefault(key(slug.replace("-", " ")), []).append((iss.split("-")[0], date, url,
                       f"{CN}/solicitations/{y}/{m}/comic/{slug}-{iss}/"))
    return out


def cn_blurb(url):
    """The solicitation text from a comixnow comic page (og:description)."""
    import html as _h
    try:
        time.sleep(0.4)
        m = re.search(r'<meta property="og:description" content="([^"]*)"', get(url))
        return _h.unescape(m.group(1)).strip() if m else ""
    except Exception:
        return ""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--month", help="YYYY-MM (default: next month)")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    today = dt.date.today()
    ym = a.month or f"{today.year + (today.month == 12)}-{today.month % 12 + 1:02d}"
    start, end = month_bounds(ym)
    titles = pull_titles()
    want = {key(t): t for t in titles}
    print(f"DC solicits for {ym}  ({len(titles)} DC pull titles)")

    items, have = [], set()
    # 1) dc.com
    try:
        for series, iss, link, img, blurb in dc_listing(get(DC + "/comics")):
            t = want.get(key(series))
            if not t or (t, iss) in have:
                continue
            time.sleep(0.5)
            d = dc_onsale(link)
            if d and start <= d < end:
                have.add((t, iss))
                items.append({"series": t, "issue": iss, "date": d.isoformat(), "cover": img, "url": DC + link, "source": "dc.com", "blurb": blurb})
                print(f"  dc.com    {t} #{iss}  {d}")
    except Exception as e:
        print(f"  dc.com unavailable ({e}) - using comixnow only")
    # 2) comixnow for series dc.com didn't cover
    try:
        cn = cn_month(ym)
        for k, t in want.items():
            if any(i["series"] == t for i in items):
                continue                                  # dc.com already has this series
            for iss, d, cover, url in cn.get(k, []):
                if start <= d < end and (t, iss) not in have:
                    have.add((t, iss))
                    items.append({"series": t, "issue": iss, "date": d.isoformat(), "cover": cover, "url": url, "source": "comixnow",
                                  "blurb": cn_blurb(url)})
                    print(f"  comixnow  {t} #{iss}  {d}")
    except Exception as e:
        print(f"  comixnow unavailable ({e})")

    items.sort(key=lambda x: (x["date"], x["series"], float(x["issue"])))
    # Look-ahead (Nov 30): titles with nothing this month get their NEXT solicited issue from the
    # following two months, so a cover that exists is shown (dated) instead of a blank tile.
    ahead = []
    nxt = ym
    for _ in range(2):
        y, m = map(int, nxt.split("-")); nxt = f"{y + (m == 12)}-{m % 12 + 1:02d}"
        try:
            cn2 = cn_month(nxt)
        except Exception:
            continue
        for k, t in want.items():
            if any(i["series"] == t for i in items + ahead):
                continue
            hits = sorted(cn2.get(k, []), key=lambda h: h[1])
            if hits:
                iss, d, cover, url = hits[0]
                ahead.append({"series": t, "issue": iss, "date": d.isoformat(), "cover": cover, "url": url,
                              "source": "comixnow", "blurb": cn_blurb(url)})
                print(f"  look-ahead {t} #{iss}  {d}")
    missing = [t for t in titles if not any(i["series"] == t for i in items + ahead)]
    print(f"\n{len(items)} issue(s) this month + {len(ahead)} look-ahead, covering {len(titles) - len(missing)} of {len(titles)} DC pull titles.")
    if missing:
        print("  none listed this month: " + ", ".join(missing))
    data = {"month": ym, "generated": today.isoformat(), "source": "dc.com + comixnow.com", "items": items, "ahead": ahead}
    if a.dry_run:
        print("DRY RUN - nothing written."); return
    if os.path.exists(OUT):
        old = json.load(open(OUT, encoding="utf-8"))
        if old.get("month") == ym and old.get("items") == items and old.get("ahead") == ahead:
            print("unchanged - nothing written."); return
    with open(OUT, "w", encoding="utf-8") as f:
        f.write(json.dumps(data, indent=1, ensure_ascii=False) + "\n")
    print(f"WROTE {os.path.relpath(OUT, ROOT)}")


if __name__ == "__main__":
    sys.exit(main())
