#!/usr/bin/env python3
"""brb_volume_clash.py -- copies whose saved Fandom link names ANOTHER volume of the same series (Dec 7).

READ-ONLY on the xlsx. Writes artifacts/comics-inventory/public/volume_clashes.json for Data Fix -> "Volume clashes".
For every such copy it reads the release year of BOTH pages (the sheet volume's page and the linked page) and
compares them with the sheet's Year:
  * "fandom"    the year fits ONLY the linked page    -> the sheet's Volume is probably wrong (one click: use the link)
  * "check"     the year fits neither / both pages    -> needs your eyes (or the book: BOX_DAY.md)
  * (not listed) the year fits ONLY the sheet's page   -> the sheet is right, the link was for another copy
Dec 7 run: 858 clashes -> 733 sheet right, 67 Fandom right, 56 to check. So a link is NOT trusted over the
sheet blindly: the year decides.

    python3 brb_volume_clash.py            # writes the JSON (+ prints the counts)
Cached in volume_clash_cache.json (page -> year); exits 75 on a Fandom outage.
"""
import collections, json, os, re, sys, time, urllib.parse

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
from brb_apply_arcs import newest_xlsx, ni, INV            # noqa: E402
import brb_mini_arcs as M                                   # noqa: E402  release_date, Outage

PUB = os.path.join(ROOT, "artifacts/comics-inventory/public")
LINKS = os.path.join(PUB, "fandom_links.json")
OUT = os.path.join(PUB, "volume_clashes.json")
CACHE = os.path.join(ROOT, "volume_clash_cache.json")
VOL = re.compile(r"^(.*) Vol (\d+) ([^ ]+)$")


def norm(t):
    # Dec 30 (QA phase 2): the shared key - brb_keys.title_key ("&" = and, "The" / dashes / punctuation ignored)
    from brb_keys import title_key
    return title_key(t)


def yr(v):
    m = re.search(r"\d{4}", str(v or ""))
    return int(m.group(0)) if m else None


def main():
    import openpyxl
    links = json.load(open(LINKS)) if os.path.exists(LINKS) else {}
    wb = openpyxl.load_workbook(newest_xlsx(), read_only=True, data_only=True)
    ws = [w for w in wb.worksheets if w.title.startswith(INV)][-1]
    rows = ws.iter_rows(values_only=True)
    H = [str(h).strip() if h is not None else "" for h in next(rows)]
    g = lambda r, n: r[H.index(n)] if n in H else None
    cache = json.load(open(CACHE)) if os.path.exists(CACHE) else {}

    def year_of(wiki, page):
        k = f"{wiki}|{page}"
        if k not in cache:
            d = M.release_date(wiki, page)
            cache[k] = d.year if d else None
            time.sleep(0.25)
            if len(cache) % 50 == 0:
                json.dump(cache, open(CACHE, "w"))
        return cache[k]

    out, st = [], collections.Counter()
    try:
        for r in rows:
            t = str(g(r, "Title") or "").strip()
            i = ni(g(r, "Issue #"))
            v = ni(g(r, "Volume")) or "1"
            if not t or not i:
                continue
            tl = t.lower()
            u = links.get(f"{tl}|||{i}|||{v}") or links.get(f"{tl}|||{i}")   # new key, or the pre-Dec 7 one
            m = re.match(r"https?://(marvel|dc)\.fandom\.com/wiki/(.+)", u or "")
            if not m:
                continue
            page = urllib.parse.unquote(m.group(2)).replace("_", " ")
            pm = VOL.match(page)
            if not pm or norm(pm.group(1)) != norm(t) or pm.group(2) == v:
                continue
            wiki = "Marvel" if m.group(1) == "marvel" else "DC"
            own = f"{pm.group(1)} Vol {v} {i}"
            y = yr(g(r, "Year"))
            yo, yl = year_of(wiki, own), year_of(wiki, page)
            fit_own = y is not None and yo is not None and abs(yo - y) <= 1
            fit_link = y is not None and yl is not None and abs(yl - y) <= 1
            if fit_own and not fit_link:
                st["sheet right - the link was for another copy (not listed)"] += 1
                continue
            kind = "fandom" if fit_link and not fit_own else "check"
            st["Fandom right - sheet Volume probably wrong" if kind == "fandom" else "check - year fits neither / both"] += 1
            out.append({"title": t, "issue": i, "vol": v, "year": y, "box": str(g(r, "Box #") or ""), "kind": kind,
                        "linkVol": pm.group(2), "url": u, "page": page, "linkYear": yl, "ownPage": own, "ownYear": yo})
    except M.Outage as e:
        json.dump(cache, open(CACHE, "w"))
        print(f"Fandom ({e}) unreachable - progress cached, re-run to resume"); sys.exit(75)
    json.dump(cache, open(CACHE, "w"))
    os.makedirs(PUB, exist_ok=True)
    out.sort(key=lambda x: (x["kind"] != "fandom", x["title"], x["vol"], float(re.sub(r"[^\d.]", "", x["issue"]) or 0)))
    json.dump(out, open(OUT, "w"), indent=0, ensure_ascii=False)
    for k, n in st.most_common():
        print(f"  {n:>5}  {k}")
    print(f"wrote {os.path.relpath(OUT, ROOT)}: {len(out)} copies for Data Fix -> Volume clashes")


if __name__ == "__main__":
    main()
