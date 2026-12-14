#!/usr/bin/env python3
"""brb_series_resolve.py -- find the Fandom series page for titles whose own name has no wiki pages
(Dec 6: the mini-series pass found 261 series with "no Fandom pages for this volume").

Input : mini_arc_cache.json entries marked "no issue pages on the wiki" (from brb_mini_arcs.py)
Output: series_resolve_proposals.json (always) and, with --apply, the confident ones merged into
        series_map.json + the public copy - the same lookup brb_mini_arcs / arc fetch / autolink use.
        Your titles are NOT renamed; this is lookup only. READ-ONLY on the xlsx.

A candidate is accepted only when ALL hold:
  * it comes from the wiki's own search for your title (Marvel or DC Fandom)
  * it is a "<Series> Vol N" with an issue #1 page
  * title_fit(your title, candidate) >= FIT_MIN (the rule brb_apply_series_map already uses) and it
    is not a collected edition (TPB / Omnibus / ...)
  * its #1 came out within 1 year of the EARLIEST year on your copies
Several candidates passing -> the best fit wins only if it beats the next by a clear margin, else
it is listed as "ambiguous" for you to pick on Data Fix -> Series match.

    python3 brb_series_resolve.py            # report (+ proposals file)
    python3 brb_series_resolve.py --apply    # add the confident matches to series_map.json
Then:  python3 brb_mini_arcs.py  ->  brb_apply_arcs.py --csv mini_arcs.csv --fill-only  (dry run, y-gated apply)
"""
import argparse, collections, json, os, re, shutil, sys, time

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
from brb_apply_arcs import newest_xlsx, ni, yr, INV                     # noqa: E402
from brb_apply_series_map import title_fit, is_collection, FIT_MIN       # noqa: E402
import brb_mini_arcs as M                                                 # noqa: E402  api, issue_pages, release_date, Outage

MAP = os.path.join(ROOT, "series_map.json")
PUB = os.path.join(ROOT, "artifacts/comics-inventory/public/series_map.json")
REJECT = os.path.join(ROOT, "series_map_reject.json")   # Dec 14: automatic matches proven wrong - never re-added
OUT = os.path.join(ROOT, "series_resolve_proposals.json")
AMB_PUB = os.path.join(ROOT, "artifacts/comics-inventory/public/series_resolve_ambiguous.json")   # Data Fix -> Series match
CACHE = os.path.join(ROOT, "series_resolve_cache.json")
VOL = re.compile(r"^(.*?) Vol (\d+)(?: \d+)?$")


def search(wiki, q):
    j = M.api(wiki, {"action": "query", "list": "search", "srsearch": q, "srnamespace": "0", "srlimit": "30"})
    return [h.get("title", "") for h in j.get("query", {}).get("search", [])]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--limit", type=int, default=0)
    a = ap.parse_args()

    mcache = json.load(open(M.CACHE)) if os.path.exists(M.CACHE) else {}
    todo = []
    for k, rec in mcache.items():
        if not rec.get("none"):
            continue
        wiki, _, base = k.partition("|")
        m = re.match(r"^(.*) Vol (\d+)$", base)
        if m:
            todo.append((wiki, m.group(1), m.group(2)))
    if not todo:
        sys.exit("no 'no Fandom pages' series in mini_arc_cache.json - run brb_mini_arcs.py first")

    import openpyxl
    wb = openpyxl.load_workbook(newest_xlsx(), read_only=True, data_only=True)
    ws = [w for w in wb.worksheets if w.title.startswith(INV)][-1]
    rows = ws.iter_rows(values_only=True)
    H = [str(h).strip() if h is not None else "" for h in next(rows)]
    gi = lambda r, n: r[H.index(n)] if n in H else None
    years = collections.defaultdict(list)
    owned = collections.defaultdict(list)
    for r in rows:
        t = str(gi(r, "Title") or "").strip()
        y = yr(gi(r, "Year"))
        if t:
            owned[(t, ni(gi(r, "Volume")) or "1")].append(ni(gi(r, "Issue #")))
        if t and y:
            years[(t, ni(gi(r, "Volume")) or "1")].append(y)

    smap = json.load(open(MAP)) if os.path.exists(MAP) else {}
    cache = json.load(open(CACHE)) if os.path.exists(CACHE) else {}
    if a.limit:
        todo = todo[:a.limit]
    print(f"series with no Fandom pages under their own name: {len(todo)}")
    st, sure, amb = collections.Counter(), {}, {}
    try:
        for n, (wiki, title, vol) in enumerate(todo, 1):
            key = f"{title}|||{vol}"
            if key in smap:
                st["already mapped"] += 1; continue
            y0 = min(years.get((title, vol), [0]) or [0])
            ck = f"{wiki}|{title}"
            if ck not in cache:
                bases = []
                for hit in search(wiki, title):
                    m = VOL.match(hit)
                    if m:
                        b = f"{m.group(1)} Vol {m.group(2)}"
                        if b not in bases:
                            bases.append(b)
                info = {}
                for b in bases[:8]:
                    if title_fit(title, b) < FIT_MIN or is_collection(b):
                        continue
                    d = M.release_date(wiki, f"{b} 1")
                    if d:
                        info[b] = d.year
                    time.sleep(0.3)
                cache[ck] = info
                if n % 20 == 0:
                    json.dump(cache, open(CACHE, "w"), indent=0)
                    print(f"  ...{n}/{len(todo)}")
            ok = sorted(((title_fit(title, b), b, y) for b, y in cache[ck].items()
                         if y0 and abs(y - y0) <= 1 and title_fit(title, b) >= FIT_MIN and not is_collection(b)),
                        reverse=True)
            if not ok:
                st["no fitting page with a matching year"] += 1; continue
            if len(ok) > 1 and ok[0][0] - ok[1][0] < 0.15:
                st["ambiguous - your call on Data Fix"] += 1
                amb[key] = [{"fandom": b, "wiki": wiki, "fit": round(f, 2), "year": y} for f, b, y in ok[:4]]
                continue
            f, b, y = ok[0]
            st["MATCHED"] += 1
            sure[key] = {"fandom": b, "wiki": wiki, "fit": round(f, 2), "year": y, "source": "series_resolve"}
    except M.Outage as e:
        json.dump(cache, open(CACHE, "w"), indent=0)
        print(f"Fandom ({e}) unreachable - progress cached, re-run to resume"); sys.exit(75)
    json.dump(cache, open(CACHE, "w"), indent=0)
    json.dump({"matched": sure, "ambiguous": amb}, open(OUT, "w"), indent=1, ensure_ascii=False)
    # Dec 6: ambiguous ones go to Data Fix -> Series match (same shape as series_match.json), where
    # picking a candidate saves a map:<page> decision that brb_apply_series_map.py applies.
    import urllib.parse
    host = {"Marvel": "marvel.fandom.com", "DC": "dc.fandom.com"}
    sm = []
    for k, cands in amb.items():
        t, _, v = k.partition("|||")
        iss = sorted(set(owned.get((t, v), [])), key=lambda x: (len(x), x))
        cs = [{"base": c["fandom"], "url": f"https://{host[c['wiki']]}/wiki/{urllib.parse.quote(c['fandom'].replace(' ', '_'))}",
               "verified": 0, "of": 0, "years": [c["year"]], "sim": c["fit"], "volmatch": 0} for c in cands]
        sm.append({"key": k, "wiki": cands[0]["wiki"], "title": t, "vol": v, "count": len(owned.get((t, v), [])),
                   "years": sorted(set(years.get((t, v), []))), "issues": iss[:12],
                   "reason": "several wiki series fit this name and year - pick the right one",
                   "best": cs[0], "conf": "medium", "cands": cs})
    os.makedirs(os.path.dirname(AMB_PUB), exist_ok=True)
    json.dump(sm, open(AMB_PUB, "w"), indent=1, ensure_ascii=False)

    for k, v in st.most_common():
        print(f"  {v:>5}  {k}")
    print("\nMatched (your title -> Fandom page):")
    for k, v in list(sure.items())[:25]:
        print(f"    {k.replace('|||', ' v'):<45} -> {v['fandom']}  (fit {v['fit']}, #1 in {v['year']})")
    if amb:
        print(f"\nAmbiguous ({len(amb)}) - in {os.path.basename(OUT)}, e.g.:")
        for k, v in list(amb.items())[:5]:
            print(f"    {k.replace('|||', ' v')}: " + " | ".join(c["fandom"] for c in v))
    if not a.apply:
        print("\nREPORT ONLY - re-run with --apply to add the matched ones to series_map.json"); return
    if not sure:
        print("nothing to add"); return
    rejected = json.load(open(REJECT)).get("rejected", {}) if os.path.exists(REJECT) else {}
    for k, v in sure.items():
        if rejected.get(k) == v["fandom"]:
            print(f"  not adding {k.replace('|||', ' v')} -> {v['fandom']} (series_map_reject.json: proven wrong)"); continue
        smap[k] = {"fandom": v["fandom"], "wiki": v["wiki"]}
    json.dump(dict(sorted(smap.items())), open(MAP, "w"), indent=1, ensure_ascii=False)
    os.makedirs(os.path.dirname(PUB), exist_ok=True)
    shutil.copyfile(MAP, PUB)
    # make brb_mini_arcs look these series up again under their Fandom name
    for k in sure:
        t, _, v = k.partition("|||")
        for w in ("Marvel", "DC"):
            mcache.pop(f"{w}|{t} Vol {v}", None)
    json.dump(mcache, open(M.CACHE, "w"), indent=0)
    print(f"\nADDED {len(sure)} series to series_map.json (+ public copy). Next: python3 brb_mini_arcs.py")


if __name__ == "__main__":
    main()
