#!/usr/bin/env python3
"""Dec 11 - Year vs publication date, ONE year apart (brb_year_from_pubdate only fixes gaps of 2+). REPORT/PLAN only.

Robert: "pub date wins". A 60-book Fandom spot-check: Fandom backed the publication date 54x, the sheet Year 5x - so a
blanket rule would break ~8%. Fandom referees every Marvel/DC book:
  Fandom year == pub-date year  -> fix list: Year := pub-date year
  Fandom year == sheet Year     -> held: the DATE is the suspect (listed)
  no Fandom page / neither      -> held (listed)
Non-Marvel/DC books have no referee -> listed only. Years Robert set in a fix list (brb_year_from_pubdate locks) never move.
Writes yeargap1_1211.json (one list - apply with BRB_FORCE=1 after reading the dry run) + yeargap1_held_1211.csv.
"""
import csv, json, os, re, sys, time
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [ROOT, os.path.join(ROOT, "tools")]
import title_volume_resolve as T
import brb_mini_arcs as M
from brb_year_from_pubdate import reviewed_years, ni

R = T.rows(open(os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts")).read())
smap = json.load(open(os.path.join(ROOT, "series_map.json")))
cache = json.load(open(os.path.join(ROOT, "titlevol_cache.json")))["pages"] if os.path.exists(os.path.join(ROOT, "titlevol_cache.json")) else {}
locks = reviewed_years()
cand = []
for r in R:
    y, p = r["Year"][:4], (r.get("Pub_Date") or "")[:4]
    if y.isdigit() and p.isdigit() and abs(int(y) - int(p)) == 1:
        cand.append(r)
need = {}
for r in cand:
    w = T.wiki_of(r["Publisher"])
    if not w:
        continue
    t, i, v = r["Title"].strip(), r["Issue"].lstrip("#").strip(), (r.get("Volume") or "1").strip()
    pg = f"{((smap.get(f'{t}|||{v}') or {}).get('fandom') or f'{t} Vol {v}').rsplit(' Vol ', 1)[0]} Vol {v} {i}"
    r["_pg"], r["_w"] = pg, w
    if f"{w}|{pg}" not in cache:
        need.setdefault(w, set()).add(pg)
for w, pgs in need.items():
    pgs = sorted(pgs)
    for k in range(0, len(pgs), 45):
        q = M.api(w, {"action": "query", "prop": "revisions", "rvprop": "content", "rvslots": "main", "redirects": "1",
                      "titles": "|".join(pgs[k:k + 45])}).get("query", {})
        al = {x["from"]: x["to"] for x in q.get("normalized", []) + q.get("redirects", [])}
        got = {p["title"]: (p.get("revisions") or [{}])[0].get("slots", {}).get("main", {}).get("content") for p in q.get("pages", [])}
        for pg in pgs[k:k + 45]:
            txt = got.get(al.get(al.get(pg, pg), al.get(pg, pg)))
            m = re.search(r"\|\s*Year\s*=\s*(\d{4})", txt or "")
            cache[f"{w}|{pg}"] = {"y": int(m.group(1)) if m else None} if txt else None
        time.sleep(0.2)
fix, held = [], []
for r in cand:
    Y, P = int(r["Year"][:4]), int(r["Pub_Date"][:4])
    key = (r["Title"].strip().lower(), ni(r["Issue"]), r["Box"].strip())
    row = [r["Entry"], r["Title"], r["Issue"], r.get("Volume") or "1", Y, r["Pub_Date"], r["Box"]]
    if key in locks:
        held.append(row + ["", "you set this Year in a fix list"]); continue
    if not r.get("_w"):
        held.append(row + ["", "not Marvel/DC - no Fandom referee"]); continue
    fy = (cache.get(f"{r['_w']}|{r['_pg']}") or {}).get("y")
    if fy == P:
        fix.append({"title": r["Title"], "issue": r["Issue"].lstrip("#"), "box": r["Box"], "year": str(Y), "volume": r.get("Volume") or "1",
                    "where": {"#": r["Entry"]}, "set": {"Year": P}, "old": {"Year": str(Y)},
                    "why": f"publication date {r['Pub_Date']} and Fandom '{r['_pg']}' ({fy}) agree; sheet Year {Y}"})
    else:
        held.append(row + [fy or "", "Fandom backs your Year - the DATE is suspect" if fy == Y else "no Fandom year" if fy is None else f"Fandom says {fy}"])
json.dump(fix, open(os.path.join(ROOT, "yeargap1_1211.json"), "w"), indent=1, ensure_ascii=False)
with open(os.path.join(ROOT, "yeargap1_held_1211.csv"), "w", newline="") as f:
    w = csv.writer(f); w.writerow(["#", "Title", "Issue", "Volume", "Year", "Pub_Date", "Box", "Fandom year", "Why held"]); w.writerows(held)
from collections import Counter
print(f"1-year gaps: {len(cand)}   fix (Fandom = pub date): {len(fix)}   held: {len(held)}")
for k, n in Counter(h[-1] if not h[-1].startswith("Fandom says") else "Fandom says a third year" for h in held).most_common():
    print(f"  held  {n:5}  {k}")
