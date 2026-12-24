#!/usr/bin/env python3
"""brb_mb_cover_fill.py - fill MISSING Star Trek covers from Memory Beta (Dec 24, Robert).

Star Trek is the biggest non-Marvel/DC group on Data Fix (~43 books, 33 of them only missing a cover). Memory Beta names
issue pages by STORY ('The Galileo Seven, Part 1' = IDW Star Trek #3), so a book is matched two ways:
  1. the series page's issue table (Star Trek (IDW volume 1) -> Issue 3 -> regular cover file + month/year), the series
     pages found by searching the book's title (and its subtitle: 'Star Trek: TNG - Intelligence Gathering' ->
     'Intelligence Gathering');
  2. fallback: the book's own Story Arc + Arc Part -> the page '<arc>, Part <n>' (Robert: "it might use arc data").
A cover is kept only when Memory Beta's date for that issue is within 1 year of the book's Year (Volume is not trusted:
Memory Beta numbers volumes differently). Two series that both fit with different covers = skipped as ambiguous.

  python3 brb_mb_cover_fill.py               # REPORT ONLY -> mb_cover_proposals.json (push it for Claude's review)
  python3 brb_mb_cover_fill.py --site        # same, reading the books from the site data (data3.ts) - no xlsx needed
  python3 brb_mb_cover_fill.py --apply       # writes the saved proposals into covers.json (no wiki calls)
Skips books with a cover, CC copies, non-number issues, and books a Fandom link owns (brb_lock).
Safety limit: brb_guard 'mb_cover_fill'.
"""
import argparse, glob, json, os, re, shutil, sys, time
ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
import brb_wiki_other as W                                   # noqa: E402
COVERS = os.path.join(ROOT, "covers.json")
PUBLIC = os.path.join(ROOT, "artifacts/comics-inventory/public/covers.json")
PROPOSALS = os.path.join(ROOT, "mb_cover_proposals.json")
WIKI = "MemoryBeta"


def has_cover(cov, t, i, v):
    return any((cov.get(k) or {}).get("url") for k in (f"{t}|||{i}|||{v}", f"{t}|||{i}", f"{t}|||#{i}"))


def norm_issue(v):
    t = str(v if v is not None else "").strip().lstrip("#")
    return t[:-2] if t.endswith(".0") else t


def year_of(v):
    m = re.search(r"\b(19|20)\d{2}\b", str(v or ""))
    return int(m.group(0)) if m else None


def keep(t, i, b):
    return "star trek" in t.lower() and re.fullmatch(r"\d+", i or "") and not re.fullmatch(r"CC\d+", b or "", re.I)


def books_xlsx():
    import openpyxl
    from brb_apply_arcs import _fn_key
    from brb_lock import row_locked
    x = max([f for f in glob.glob(os.path.join(ROOT, "attached_assets/comics_inventory_*.xlsx")) if " copy" not in f], key=_fn_key)
    ws = next(w for w in openpyxl.load_workbook(x).worksheets if w.title.startswith("\u2705 Clean Inventory"))
    H = [str(c.value or "").strip() for c in ws[1]]
    col = lambda n: H.index(n) + 1 if n in H else None
    cT, cI, cY, cV, cB = col("Title"), col("Issue #"), col("Year"), col("Volume"), col("Box #") or col("Box")
    cP, cA, cAP = col("Publication Date"), col("Story Arc"), col("Arc Part")
    g = lambda r, c: str(ws.cell(r, c).value or "").strip() if c else ""
    out = []
    for r in range(2, ws.max_row + 1):
        t, i, b = g(r, cT), norm_issue(ws.cell(r, cI).value), g(r, cB)
        if keep(t, i, b) and not row_locked(ws, r):
            out.append({"title": t, "issue": i, "vol": norm_issue(g(r, cV)) or "1", "year": year_of(g(r, cY)),
                        "pub": g(r, cP), "arc": g(r, cA), "part": norm_issue(g(r, cAP))})
    return os.path.basename(x), out


def books_site():
    t = open(os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts")).read()
    a = t.find("comics: ["); b = t.find("\n  ],\n  boxes", a)
    ov = set(json.load(open(os.path.join(ROOT, "artifacts/comics-inventory/public/overrides.json"))))
    out = []
    for r in t[a:b].split("\n  {")[1:]:
        if "Pub_Date:" not in r:
            continue
        g = lambda k: (re.search(rf"\b{k}: `([^`]*)`", r) or [None, ""])[1].strip()
        ti, i = g("Title"), norm_issue(g("Issue"))
        if keep(ti, i, g("Box")) and g("Entry") not in ov:
            out.append({"title": ti, "issue": i, "vol": g("Volume") or "1", "year": year_of(g("Year")),
                        "pub": g("Pub_Date"), "arc": g("Story_Arc"), "part": norm_issue(g("Arc_Part"))})
    return "data3.ts", out


def queries(title):
    t = re.sub(r"\s*[\u2014\u2013]\s*|\s+-\s+", ": ", title)
    t = re.sub(r"\bTNG\b", "The Next Generation", t); t = re.sub(r"\bDS9\b", "Deep Space Nine", t)
    t = re.sub(r"\bSNW\b", "Strange New Worlds", t); t = re.sub(r"\bTOS\b", "The Original Series", t)
    q = [t, f"{t} IDW"]
    if ":" in t:
        q.append(t.rsplit(":", 1)[1].strip())
    return list(dict.fromkeys(q))


def _n(t):
    return re.sub(r"[^a-z0-9]", "", t.lower())


def same_name(series, title):
    names = {_n(q) for q in queries(title) if not q.endswith(" IDW")} | {_n(title)}
    return bool(_n(series)) and _n(series) in names


def series_pages(wk, title, memo):
    if title not in memo:
        found = []
        base = re.split(r"\s*[:\u2014\u2013]\s*", title)[0]
        cands = wk.prefix(WIKI, f"{base} (IDW") + [p for q in queries(title) for p in wk.search(WIKI, q)[:8]]
        for p in cands:
                if p in found:
                    continue
                pt, wt = wk.page(WIKI, p)
                # Dec 24: the series' own name must BE the book's title (or its subtitle) - 'Star Trek (IDW volume 2)'
                # gave Seeds of Salvation and Sons of Star Trek Godshock covers before this check
                if pt and W.is_series_page(wt) and same_name(W.series_name(pt, wt), title):
                    found.append(pt)
        memo[title] = found
    return memo[title]


def match(wk, bk, memo):
    """-> (proposal dict, None) or (None, why)."""
    y = bk["year"]
    if not y:
        return None, "no year"
    fits = {}
    for sp in series_pages(wk, bk["title"], memo):
        row = W.issues_of(wk.page(WIKI, sp)[1]).get(bk["issue"])
        if not row or not row["year"] or abs(row["year"] - y) > 1:
            continue
        if not row["cover_file"]:
            pt, wt = wk.page(WIKI, row["page"])
            row = {**row, "cover_file": W.parse_issue(wt)["cover_file"] if pt else ""}
        if row["cover_file"]:
            fits[row["cover_file"]] = (sp, row)
    how = "issue table"
    if not fits and bk["issue"] == "1":                         # a one-shot with its own page ('Star Trek Annual 2023')
        pt, wt = wk.page(WIKI, bk["title"])
        d = W.parse_issue(wt) if pt and not W.is_series_page(wt) else None
        if d and d["cover_file"] and d["year"] and abs(d["year"] - y) <= 1:
            fits[d["cover_file"]] = (pt, {"page": pt, "year": d["year"], "month": d["month"], "cover_file": d["cover_file"]})
            how = "one-shot page"
    if not fits and bk.get("arc") and bk.get("part"):          # Robert: Memory Beta names issues by story part
        pt, wt = wk.page(WIKI, f"{bk['arc']}, Part {bk['part']}")
        if pt:
            d = W.parse_issue(wt)
            if d["cover_file"] and d["year"] and abs(d["year"] - y) <= 1:
                fits[d["cover_file"]] = (pt, {"page": pt, "year": d["year"], "month": d["month"], "cover_file": d["cover_file"]})
                how = "story arc + part"
    if not fits:
        return None, "no Memory Beta issue within a year"
    if len(fits) > 1:
        return None, "ambiguous: " + " / ".join(sp for sp, _ in fits.values())
    f, (sp, row) = next(iter(fits.items()))
    url = wk.image(WIKI, f)
    if not url:
        return None, f"file not found: {f}"
    return {**{k: bk[k] for k in ("title", "issue", "vol", "year")}, "url": url, "file": f, "series": sp,
            "page": row["page"], "mb_year": row["year"], "mb_month": row["month"], "how": how,
            "link": f"https://memory-beta.fandom.com/wiki/{row['page'].replace(' ', '_')}"}, None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--site", action="store_true")
    a = ap.parse_args()
    from brb_runlock import wait_for_turn
    wait_for_turn("brb_mb_cover_fill")
    if a.apply:
        from brb_guard import check
        props = json.load(open(PROPOSALS))["proposals"]
        cov = json.load(open(COVERS))
        todo = [p for p in props if not has_cover(cov, p["title"], p["issue"], p["vol"])]
        check("mb_cover_fill", {"covers added": len(todo)})
        for p in todo:
            cov[f"{p['title']}|||{p['issue']}|||{p['vol']}"] = {"url": p["url"], "large": p["url"], "source": "memory-beta",
                                                               "date": f"{p['mb_year']}-{(p['mb_month'] or 1):02d}-01",
                                                               "link": p["link"]}
        json.dump(cov, open(COVERS, "w")); shutil.copy(COVERS, PUBLIC)
        print(f"Set {len(todo)} Memory Beta covers ({len(props) - len(todo)} already had one). Next brb_all deploys them.")
        return
    src, rows = books_site() if a.site else books_xlsx()
    cov = json.load(open(COVERS if os.path.exists(COVERS) else PUBLIC))
    seen, todo = set(), []
    for bk in rows:
        k = (bk["title"], bk["issue"], bk["vol"])
        if k not in seen and not has_cover(cov, *k):
            seen.add(k); todo.append(bk)
    print(f"Source: {src}   Star Trek books with no cover: {len(todo)}", flush=True)
    wk, memo, props, misses = W.Wiki(), {}, [], []
    for bk in todo:
        p, why = match(wk, bk, memo)
        tag = f"{bk['title']} #{bk['issue']} v{bk['vol']} ({bk['year']})"
        if p:
            props.append(p); print(f"  + {tag}  <- {p['series']} / {p['page']} ({p['mb_year']}, {p['how']})")
        else:
            misses.append({**bk, "why": why}); print(f"  - {tag}  {why}")
    wk.save()
    json.dump({"date": time.strftime("%Y-%m-%d"), "looked_up": len(todo), "proposals": props, "misses": misses},
              open(PROPOSALS, "w"), indent=1)
    print(f"\nWOULD set {len(props)}/{len(todo)} covers - REPORT ONLY, nothing written -> {os.path.basename(PROPOSALS)}")


if __name__ == "__main__":
    main()
