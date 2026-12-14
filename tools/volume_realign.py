#!/usr/bin/env python3
"""volume_realign.py -- line every book's Volume up with Fandom's numbering (Dec 14, Robert: "my Batgirl volume 3 is
actually 2", "Batman volume 2 and 3 need merging", "Bishop volumes 1 and 2 ... this pattern is still happening - deep
dive into how to fix and realign").

Why it keeps happening: the sheet's Volume numbers were typed / guessed per run (and some came from GCD or Comic Vine,
which number volumes differently from Fandom). Fandom's "<Title> Vol N" is what every lookup uses, so a book under the
wrong N gets the wrong cover, year, arc and Data Fix flags - and a run split across two sheet volumes looks like two
titles with gaps.

How: for each Marvel/DC title in the sheet, list every '<Title> Vol N <issue>' page on its wiki (one call per title)
and read the Year of each volume's first and last issue (batched). A book belongs to Fandom volume N when N has that
issue number AND the book's year sits inside N's years (+/-1). When exactly ONE volume fits and it isn't the sheet's,
the book is proposed for a move. Books where no volume fits, or several do, are left alone and listed.
READ-ONLY. Writes volume_realign_fix.json (brb_fix_rows.py format, keyed by Entry #) + volume_realign_report.csv.
    python3 tools/volume_realign.py [--titles "Batgirl,Batman"] [--xlsx path]
Then: python3 brb_fix_rows.py volume_realign_fix.json            (dry run)  /  --apply
"""
import argparse, collections, csv, glob, json, os, re, sys, time, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from brb_apply_arcs import newest_xlsx, ni, yr, INV   # noqa: E402

API = {"Marvel": "https://marvel.fandom.com/api.php", "DC": "https://dc.fandom.com/api.php"}
UA = "BRB-Comics-inventory-research/1.0 (personal collection cataloguing)"
CACHE = os.path.join(ROOT, "volume_realign_cache.json")


def api(wiki, params):
    q = urllib.parse.urlencode({**params, "format": "json", "formatversion": "2"})
    for attempt in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(f"{API[wiki]}?{q}", headers={"User-Agent": UA}), timeout=40) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception:
            time.sleep(3 * 2 ** attempt)
    raise SystemExit(f"{wiki} wiki unreachable - progress cached, re-run to resume")


def volumes(wiki, title, cache):
    """{vol: {"issues": [...], "y0": year, "y1": year}} for every '<title> Vol N' on the wiki."""
    k = f"vols|{wiki}|{title}"
    if k in cache:
        return cache[k]
    vols, cont = collections.defaultdict(set), {}
    pat = re.compile(rf"^{re.escape(title)} Vol (\d+) (\d+)$")
    while True:
        j = api(wiki, {"action": "query", "list": "allpages", "apprefix": f"{title} Vol ", "apnamespace": "0", "aplimit": "500", **cont})
        for p in j.get("query", {}).get("allpages", []):
            m = pat.match(p["title"])
            if m:
                vols[m.group(1)].add(int(m.group(2)))
        if "continue" not in j:
            break
        cont = {"apcontinue": j["continue"]["apcontinue"]}
    ends = []
    for v, iss in vols.items():
        s = sorted(iss)
        ends += [f"{title} Vol {v} {s[0]}", f"{title} Vol {v} {s[-1]}"]
    years = {}
    for i in range(0, len(ends), 50):
        j = api(wiki, {"action": "query", "prop": "revisions", "rvprop": "content", "rvslots": "main", "titles": "|".join(ends[i:i + 50])})
        for p in j.get("query", {}).get("pages", []):
            wt = (p.get("revisions") or [{}])[0].get("slots", {}).get("main", {}).get("content", "")
            m = re.search(r"^\s*\|\s*Year\s*=\s*(\d{4})", wt, re.M)
            if m:
                years[p["title"]] = int(m.group(1))
        time.sleep(0.3)
    out = {}
    for v, iss in vols.items():
        s = sorted(iss)
        y0, y1 = years.get(f"{title} Vol {v} {s[0]}"), years.get(f"{title} Vol {v} {s[-1]}")
        out[v] = {"issues": s, "y0": y0, "y1": y1}
    cache[k] = out
    time.sleep(0.3)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--titles", default="", help="comma list (default: every Marvel/DC title)")
    ap.add_argument("--xlsx", default="")
    ap.add_argument("--out", default=os.path.join(ROOT, "volume_realign_fix.json"))
    a = ap.parse_args()
    import openpyxl
    src = a.xlsx or newest_xlsx()
    wb = openpyxl.load_workbook(src, read_only=True, data_only=True)
    ws = [w for w in wb.worksheets if w.title.startswith(INV)][-1]
    it = ws.iter_rows(values_only=True)
    H = [str(h).strip() if h is not None else "" for h in next(it)]
    g = lambda r, n: (r[H.index(n)] if n in H and H.index(n) < len(r) else None)
    want = {t.strip().lower() for t in a.titles.split(",") if t.strip()}
    books = collections.defaultdict(list)
    for r in it:
        t = str(g(r, "Title") or "").strip()
        pub = str(g(r, "Publisher") or "")
        wiki = "Marvel" if pub.startswith("Marvel") else "DC" if pub.startswith("DC") else None
        if not t or not wiki or (want and t.lower() not in want):
            continue
        iss = ni(g(r, "Issue #"))
        if not iss.isdigit():
            continue
        books[(wiki, t)].append({"entry": ni(g(r, "#")), "issue": int(iss), "vol": ni(g(r, "Volume")) or "1", "year": yr(g(r, "Year")),
                                 "box": str(g(r, "Box #") or "").strip(), "raw_issue": ni(g(r, "Issue #"))})
    cache = json.load(open(CACHE)) if os.path.exists(CACHE) else {}
    fixes, report, st = [], [], collections.Counter()
    print(f"SOURCE: {os.path.basename(src)}   titles: {len(books)}")
    try:
        for n, ((wiki, t), lst) in enumerate(sorted(books.items()), 1):
            vols = volumes(wiki, t, cache)
            if n % 50 == 0:
                json.dump(cache, open(CACHE, "w")); print(f"  ...{n}/{len(books)}")
            if not vols:
                st["title not on the wiki under this name"] += len(lst); continue
            for b in lst:
                fit = [v for v, d in vols.items() if b["issue"] in d["issues"] and b["year"] and d["y0"] and d["y1"]
                       and d["y0"] - 1 <= b["year"] <= d["y1"] + 1]
                if b["vol"] in fit:
                    st["already right"] += 1; continue
                if len(fit) == 1:
                    st["MOVE to the one volume that fits"] += 1
                    v = fit[0]
                    report.append([t, b["vol"], v, b["issue"], b["year"], b["box"], b["entry"], f"{vols[v]['y0']}-{vols[v]['y1']}"])
                    if b["entry"]:
                        fixes.append({"title": t, "issue": b["raw_issue"], "box": b["box"], "year": str(b["year"]), "volume": b["vol"],
                                      "where": {"#": b["entry"]}, "set": {"Volume": v}, "old": {"Volume": b["vol"]},
                                      "why": f"Fandom {t} Vol {v} has #{b['issue']} and runs {vols[v]['y0']}-{vols[v]['y1']}; "
                                             f"Vol {b['vol']} " + (f"runs {vols[b['vol']]['y0']}-{vols[b['vol']]['y1']}" if b['vol'] in vols else "doesn't exist")
                                             + " (Dec 14 volume realign)"})
                elif fit:
                    st["several volumes fit - left alone"] += 1
                else:
                    st["no volume fits (year or issue off) - left alone"] += 1
    finally:
        json.dump(cache, open(CACHE, "w"))
    json.dump(fixes, open(a.out, "w"), indent=1, ensure_ascii=False)
    with open(os.path.join(ROOT, "volume_realign_report.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f); w.writerow(["title", "sheet vol", "fandom vol", "issue", "year", "box", "entry", "fandom vol years"]); w.writerows(report)
    for k, v in st.most_common():
        print(f"  {v:>6}  {k}")
    moves = collections.Counter((r[0], r[1], r[2]) for r in report)
    print(f"\n{len(fixes)} books to move, e.g.:")
    for (t, f_, to), c in moves.most_common(40):
        print(f"    {t}: Vol {f_} -> Vol {to}  ({c})")


if __name__ == "__main__":
    main()
