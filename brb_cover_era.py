#!/usr/bin/env python3
"""brb_cover_era.py — sort the 'wrong-era' covers (brb_cover_audit.py) into what to do (Nov 30).

A cover whose stored date is >2 years off the row's Year is EITHER a wrong cover OR a wrong
row year. Evidence used (all from the data, nothing guessed):

  A  OLD COVER on a modern row (e.g. Batman #13 2017 showing the 1942 cover) -> cover wrong.
  B1 NEW COVER, but the rest of that title+volume's covers agree with the sheet's years
     (>=3 issues and >=60% agree)                                            -> cover wrong.
  B2 NEW COVER and the run's other covers DISAGREE too (<30% agree, >=3 issues)
     -> the row's Year/Volume is suspect: ask (pull one book from the box).
  B3 NEW COVER, too little evidence either way                               -> parked.
  LINK  cover came from a Fandom page LINK (source fandom-page). Links are re-applied every
     run (links are truth), so blanking would flip-flop: the LINK must be fixed instead.

Default is REPORT ONLY (writes cover_era_review.xlsx + public/cover_era.json).
  python3 brb_cover_era.py            # report
  python3 brb_cover_era.py --apply    # blank A + B1 covers via the proxy (:5001), guarded
Blanked books go back on Missing Covers; the next year-gated cover pass refills them.
"""
import argparse, collections, glob, json, os, re, sys, urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
COVERS = os.path.join(ROOT, "covers.json")
OUT_JSON = os.path.join(ROOT, "artifacts/comics-inventory/public/cover_era.json")
SET = "http://localhost:5001/api/covers/set"


def yr(v):
    n = [int(t) for t in re.findall(r"\d{4}", str(v or "")) if 1900 < int(t) < 2100]
    return n[0] if n else None


def ni(v):
    s = str(v if v is not None else "").strip().lstrip("#")
    try:
        f = float(s); return str(int(f)) if f == int(f) else s
    except ValueError:
        return s


def nv(v):
    try:
        return str(int(float(str(v).strip())))
    except (ValueError, TypeError):
        return "1"


def lookup(covers, t, iss, vol):
    """Same priority as the app: volume key, then legacy keys. Returns (entry, key)."""
    for k in (f"{t}|||{iss}|||{vol}", f"{t}|||{iss}", f"{t}|||#{iss}"):
        if k in covers and covers[k] is not None:
            return covers[k], k
    return None, None


def bucket(row_year, cover_year, source, run_agree, run_total):
    """Pure decision (tested). Returns A / B1 / B2 / B3 / LINK."""
    if source == "fandom-page":
        return "LINK"
    if cover_year < row_year:
        return "A"
    if run_total >= 3 and run_agree >= 3 and run_agree / run_total >= 0.6:
        return "B1"
    if run_total >= 3 and run_agree / run_total < 0.3:
        return "B2"
    return "B3"


def load_rows():
    import openpyxl
    xs = [f for f in glob.glob(os.path.join(ROOT, "attached_assets/comics_inventory_*.xlsx")) if not os.path.basename(f).startswith("~$")]
    if not xs:
        sys.exit("no inventory xlsx in attached_assets/")
    x = max(xs, key=os.path.getmtime)
    ws = next(w for w in openpyxl.load_workbook(x, read_only=True, data_only=True).worksheets if w.title.startswith("✅ Clean Inventory"))
    rows = list(ws.iter_rows(values_only=True)); H = list(rows[0]); C = {n: H.index(n) for n in H if n}
    g = lambda r, n: r[C[n]] if n in C else None
    out = []
    for r in rows[1:]:
        t = str(g(r, "Title") or "").strip()
        if t:
            out.append({"t": t, "iss": ni(g(r, "Issue #")), "vol": nv(g(r, "Volume")), "ry": yr(g(r, "Year")), "box": str(g(r, "Box #") or "")})
    return os.path.basename(x), out


def classify(rows, covers):
    agree, total = collections.Counter(), collections.Counter()
    for r in rows:
        e, k = lookup(covers, r["t"], r["iss"], r["vol"])
        cy = yr(e.get("date")) if e and e.get("url") else None
        if cy and r["ry"]:
            total[(r["t"], r["vol"])] += 1
            agree[(r["t"], r["vol"])] += abs(cy - r["ry"]) <= 2
    res, seen = [], set()
    for r in rows:
        key3 = (r["t"], r["iss"], r["vol"])
        if not r["ry"] or key3 in seen:
            continue
        e, k = lookup(covers, *key3)
        if not e or not e.get("url"):
            continue
        cy = yr(e.get("date"))
        if not cy or abs(cy - r["ry"]) <= 2:
            continue
        seen.add(key3)
        tv = (r["t"], r["vol"])
        b = bucket(r["ry"], cy, e.get("source", ""), agree[tv] - 0, total[tv])
        res.append({**r, "cy": cy, "key": k, "source": e.get("source", "") or "comicvine", "bucket": b,
                    "run": f"{agree[tv]}/{total[tv]}", "url": e.get("url")})
    return res


def blank(t, iss, vol):
    body = json.dumps({"title": t, "issue": iss, "volume": vol, "url": None, "large": None}).encode()
    urllib.request.urlopen(urllib.request.Request(SET, data=body, headers={"Content-Type": "application/json"}), timeout=20).read()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true", help="blank bucket A + B1 covers via the proxy")
    a = ap.parse_args()
    src, rows = load_rows()
    res = classify(rows, json.load(open(COVERS)))
    n = collections.Counter(x["bucket"] for x in res)
    print(f"SOURCE: {src}   wrong-era covers: {len(res)}")
    print(f"  A    old cover on a modern book  -> cover wrong, blank : {n['A']}")
    print(f"  B1   run agrees with the sheet   -> cover wrong, blank : {n['B1']}")
    print(f"  B2   run disagrees too           -> CHECK THE BOOK     : {n['B2']}")
    print(f"  B3   too little evidence         -> parked             : {n['B3']}")
    print(f"  LINK came from a Fandom link     -> fix the link       : {n['LINK']}")
    groups = collections.defaultdict(list)
    for x in res:
        if x["bucket"] == "B2":
            groups[(x["t"], x["vol"], x["box"])].append(x)
    if groups:
        print("\nB2 — pull ONE book from the box and read its indicia year:")
        for i, ((t, v, b), l) in enumerate(sorted(groups.items(), key=lambda g: -len(g[1])), 1):
            print(f"  {i}. {t} (Vol {v}) in Box {b}: sheet says {min(x['ry'] for x in l)}-{max(x['ry'] for x in l)}, "
                  f"covers say {min(x['cy'] for x in l)}-{max(x['cy'] for x in l)}  ({len(l)} books: #" + ", #".join(x['iss'] for x in l) + ")")
    with open(OUT_JSON, "w") as f:
        json.dump({"source": src, "counts": dict(n), "items": res}, f, indent=1, ensure_ascii=False)
    try:
        import openpyxl
        wb = openpyxl.Workbook(); ws = wb.active; ws.title = "Cover era"
        ws.append(["Bucket", "Title", "Issue", "Volume", "Box", "Sheet year", "Cover year", "Run agree", "Cover source", "Cover URL"])
        for x in sorted(res, key=lambda x: (x["bucket"], x["t"], x["vol"])):
            ws.append([x["bucket"], x["t"], x["iss"], x["vol"], x["box"], x["ry"], x["cy"], x["run"], x["source"], x["url"]])
        wb.save(os.path.join(ROOT, "cover_era_review.xlsx"))
    except Exception as ex:
        print("  (xlsx not written:", ex, ")")
    print(f"\n  Written: cover_era_review.xlsx + {os.path.relpath(OUT_JSON, ROOT)}")
    todo = [x for x in res if x["bucket"] in ("A", "B1")]
    if not a.apply:
        print(f"REPORT ONLY - re-run with --apply to blank {len(todo)} covers (A + B1).")
        return
    import brb_guard
    brb_guard.check("cover_era", {"covers cleared": len(todo)})
    done = 0
    for x in todo:
        try:
            blank(x["t"], x["iss"], x["vol"]); done += 1
        except Exception as ex:
            sys.exit(f"proxy not reachable on :5001 ({ex}) - start it, then re-run. Blanked {done} so far.")
    print(f"Blanked {done}/{len(todo)} covers via the proxy. Next: the year-gated cover pass refills them, then node gen_data.mjs")


if __name__ == "__main__":
    main()
