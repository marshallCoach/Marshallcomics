#!/usr/bin/env python3
"""brb_onsale_fill.py — fill the 'On Sale Date' column (exact on-sale DAY, from Fandom) — Dec 12, Robert chose option A.

Publication Date keeps the COVER month (what the Year checks and Wrapped use); the new 'On Sale Date' column holds the
day the book hit the shelf, so weeks can be read (pull-list gaps, Timeline, Wrapped by week). Source: Fandom issue pages'
ReleaseDate, cached in fandom_release_cache.json by tools/fandom_weeks.py. A day is written only when
tools/fandom_weeks.decide() accepts it: the book's own Fandom page (series_map name, else '<Title> Vol <V> <#>'),
Fandom year within 1 of the sheet Year, release month within -1..+3 of the sheet's cover month.

  * REPORT ONLY by default - prints what it would fill. --apply writes a NEW dated xlsx (never edits the source).
  * BLANKS ONLY - an On Sale Date already in the sheet is never changed -> a second run fills 0 cells.
  * brb_guard 'onsale_fill' limit: 300 cells (a weekly run). The first fill (~5,200) needs BRB_FORCE=1 after the dry run.

    python3 tools/fandom_weeks.py            # refresh the cache (Fandom) + report
    python3 brb_onsale_fill.py               # dry run: counts + sample
    BRB_FORCE=1 python3 brb_onsale_fill.py --apply
    python3 brb.py --commit "On Sale Date from Fandom" --yes
"""
import argparse, collections, datetime, json, os, sys

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT); sys.path.insert(0, os.path.join(ROOT, "tools"))
from brb_pubdate_fill import newest_xlsx      # noqa: E402
from fandom_weeks import decide, page_for     # noqa: E402
import brb_guard                              # noqa: E402

COL = "On Sale Date"
CACHE = os.path.join(ROOT, "fandom_release_cache.json")


def wiki_of(pub):
    p = str(pub or "").lower()
    return "Marvel" if "marvel" in p else "DC" if (p == "dc" or p.startswith("dc ") or "dc comics" in p) else None


def plan(rows, cache, smap):
    """rows: [{title, issue, volume, year, pub_date, publisher, onsale}] -> ({row index: day}, Counter) (pure, tested)."""
    out, st = {}, collections.Counter()
    for i, r in enumerate(rows):
        if str(r.get("onsale") or "").strip():
            st["already set (kept)"] += 1; continue
        w = wiki_of(r.get("publisher")); iss = str(r.get("issue") or "").strip()
        if not w or not iss.replace(".", "", 1).isdigit():
            st["not Marvel/DC numbered"] += 1; continue
        y = str(r.get("year") or "")[:4]
        day, why = decide(int(y) if y.isdigit() else None, r.get("pub_date"), cache.get(f"{w}|{page_for(r['title'], r.get('volume'), iss, smap)}", None))
        if day:
            out[i] = day; st["filled"] += 1
        else:
            st[why.split(" vs ")[0].split(" too far")[0].rstrip("0123456789 ")] += 1
    return out, st


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--apply", action="store_true"); a = ap.parse_args()
    if not os.path.exists(CACHE):
        sys.exit("no fandom_release_cache.json - run: python3 tools/fandom_weeks.py")
    import openpyxl
    cache = json.load(open(CACHE)); smap = json.load(open(os.path.join(ROOT, "series_map.json")))
    src = newest_xlsx(); wb = openpyxl.load_workbook(src)
    ws = next(w for w in wb.worksheets if w.title.startswith("✅ Clean Inventory"))
    H = [str(c.value).strip() if c.value is not None else "" for c in ws[1]]
    ci = lambda n: H.index(n) + 1 if n in H else None
    cT, cI, cV, cY, cP, cPD, cO = ci("Title"), ci("Issue #"), ci("Volume"), ci("Year"), ci("Publisher"), ci("Publication Date"), ci(COL)
    g = lambda r, c: ws.cell(r, c).value if c else None
    idx, rows = [], []
    for r in range(2, ws.max_row + 1):
        t = str(g(r, cT) or "").strip()
        if not t:
            continue
        idx.append(r)
        rows.append({"title": t, "issue": g(r, cI), "volume": g(r, cV), "year": g(r, cY), "publisher": g(r, cP),
                     "pub_date": str(g(r, cPD) or ""), "onsale": g(r, cO)})
    fill, st = plan(rows, cache, smap)
    print(f"SOURCE: {os.path.basename(src)}   rows: {len(rows):,}")
    for k, v in st.most_common():
        print(f"  {k:40} {v:6,}")
    for i in list(fill)[:8]:
        print(f"  e.g. {rows[i]['title']} #{rows[i]['issue']} (cover {rows[i]['pub_date'][:7]}) -> on sale {fill[i]}")
    if not a.apply:
        print("\nDRY RUN - nothing written. Re-run with --apply."); return
    if not fill:
        print("nothing to fill - no new file written"); return
    brb_guard.check("onsale_fill", {"cells filled": len(fill)})
    if cO is None:
        cO = ws.max_column + 1; ws.cell(1, cO, COL); print(f"added '{COL}' column at index {cO}")
    for i, day in fill.items():
        ws.cell(idx[i], cO, day)
    out = os.path.join(ROOT, f"attached_assets/comics_inventory_{datetime.datetime.now():%d%m_%H%M}.xlsx")
    wb.save(out)
    print(f"WROTE: {os.path.basename(out)}  ({len(fill):,} On Sale Dates; Publication Date untouched)")


if __name__ == "__main__":
    main()
