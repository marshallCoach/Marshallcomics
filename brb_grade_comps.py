#!/usr/bin/env python3
"""brb_grade_comps.py — a $ value at each book's OWN grade for every copy graded below VF (Dec 20, Robert).

Robert's rule: a copy with no real grade counts as Good. For every such copy (and every copy graded under 7.0) that has
no verified $ at its grade yet, the value comes from, in order:
  A. eBay listings for that book whose title states a grade within 1.5 points of yours (3+) - ASKING prices: eBay's
     Browse search returns live listings, not sales (Dec 20); real sold prices need Marketplace Insights access
  C. a published grade-ratio table (grade_ratio_table.json: {"source": "...", "ratios": {"2.0": 0.x, ...}}) x NM price -
     only when Robert has supplied one; there is none in the repo until then, so C is skipped
  B. the pipeline's own condition ratio (brb_ebay_pricing.CONDITION_MULTIPLIERS) x NM price - an estimate, labelled so
Then it RE-CHECKS: every copy whose new value differs from today's estimate (brb_ebay_pricing.condition_adjusted_value)
by more than $5, up or down, is listed.

REPORT ONLY - the sheet is never written. Outputs grade_comps.csv / .json (pushed by brb_all). eBay results are cached
(grade_comps_cache.json, 30 days) and calls are capped per run (--max-calls, default 1500 of the 5,000/day free tier),
so a big first run finishes over a day or two; books most valuable at NM go first.

    python3 brb_grade_comps.py --dry-run          # counts + the first books, no eBay calls
    python3 brb_grade_comps.py                    # run (resumes where the last run stopped)
    python3 brb_grade_comps.py --spares-only      # only the spare copies (the sell list)
"""
import argparse, csv, datetime, json, os, re, sys, time
from collections import defaultdict

import requests

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
import brb_ebay_pricing as E   # noqa: E402  (reuses its xlsx reader, eBay token, title checks and stats)

OUT_CSV = os.path.join(ROOT, "grade_comps.csv")
OUT_JSON = os.path.join(ROOT, "grade_comps.json")
CACHE = os.path.join(ROOT, "grade_comps_cache.json")
TABLE_C = os.path.join(ROOT, "grade_ratio_table.json")
DELTA = 5.0         # re-check: flag a change bigger than this, up or down
NEAR = 1.5          # a sold copy counts when its grade is within this many points of yours
MIN_SALES = 3       # fewer comps than this near your grade = not enough (Dec 20: 2 let one $300 variant set the value)
MIN_NM = 8.0        # only spares worth $8+ at NM (Robert, Dec 20)

# grade words sellers use in titles -> CGC-style number (most specific first)
GRADE_WORDS = [
    (r"\bnm\s*/\s*m\b|\bnm\+", 9.6), (r"\bnm-|\bnear mint-", 9.2), (r"\bnm\b|\bnear mint\b", 9.4),
    (r"\bvf\s*/\s*nm\b|\bvf-nm\b", 9.0), (r"\bvf\+", 8.5), (r"\bvf-", 7.5), (r"\bvf\b|\bvery fine\b", 8.0),
    (r"\bfn\s*/\s*vf\b|\bf\s*/\s*vf\b|\bfine\s*/\s*very fine\b", 7.0), (r"\bfn\+|\bfine\+", 6.5), (r"\bfn-|\bfine-", 5.5),
    (r"\bvg\s*/\s*fn\b|\bvg\s*/\s*f\b|\bvg-fn\b", 5.0), (r"\bfn\b|\bfine\b", 6.0), (r"\bvg\+", 4.5), (r"\bvg-", 3.5),
    (r"\bvg\b|\bvery good\b", 4.0), (r"\bg\s*/\s*vg\b|\bgd\s*/\s*vg\b", 3.0), (r"\bgd\+|\bg\+", 2.5),
    (r"\bgd\b|\bgood\b", 2.0), (r"\bfr\s*/\s*gd\b|\bfa\s*/\s*gd\b", 1.5), (r"\bfr\b|\bfair\b", 1.0), (r"\bpr\b|\bpoor\b", 0.5),
]


def listing_grade(title):
    """The grade a seller wrote in a listing title, or None (ungraded listings are not used)."""
    t = str(title or "").lower()
    m = re.search(r"(?<![\d.#])(10\.0|[0-9]\.[0-9])(?![\d])", t)       # "5.0", "9.4" - not "#1.5" issue numbers
    if m and 0.5 <= float(m.group(1)) <= 10.0:
        return float(m.group(1))
    for pat, g in GRADE_WORDS:
        if re.search(pat, t):
            return g
    return None


def _norm(t):
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9#.&]+", " ", str(t or "").lower())).strip()


def series_ok(listing, title, issue, year):
    """The listing is THIS series + issue + era: the book's title runs straight into the issue number (only a volume,
    year or "2nd series" between), no variant letter / second issue after it, and it names a year within 1.
    Dec 20 run: without this, Secret Wars II, Spider-Man 2099, Captain America Comics, Mega Man #42, coins, Masterworks
    and a $300 B&W variant were all priced as the book."""
    t, nt = _norm(listing), _norm(re.sub(r"^\s*the\s+", "", str(title), flags=re.I))
    iss = re.escape(str(issue).lower())
    pat = (rf"(?:^|\s){re.escape(nt)}\s(?:vol\.?\s?\d+\s|v\d+\s|(?:19[3-9]\d|20[0-4]\d)\s|\d+(?:st|nd|rd|th)\s(?:series|volume)\s)?"
           rf"(?:#\s?|no\.?\s|issue\s)?0*{iss}a?(?![\w.])")
    m = re.search(pat, t)
    if not m:
        return False
    if re.match(r"\s*(?:&|and|-|to)\s*#?\d", t[m.end():]):                  # "#141 & 142", "#1 - 3"
        return False
    if re.search(r"\bvariant\b|\bcvr\s?[b-z]\b|\bcover\s[b-z]\b|\bincentive\b", t):
        return False
    try:
        by = int(str(year)[:4])
    except ValueError:
        return True
    ys = [int(y) for y in re.findall(r"(?<!\d)(19[3-9]\d|20[0-4]\d)(?!\d)", t)]
    return bool(ys) and min(abs(y - by) for y in ys) <= 1


def copy_grade(cond):
    """Your copy's grade from the sheet's Condition; no real grade = Good (2.0)."""
    t = str(cond or "").upper()
    m = re.search(r"(\d{1,2}\.\d)", t)
    if m:
        return float(m.group(1))
    if re.fullmatch(r"\s*\d(\.\d)?\s*", t):
        return float(t)
    for pat, g in (("VF/NM", 9.0), ("NM", 9.2), ("NEAR MINT", 9.2), ("FN/VF", 7.0), ("F/VF", 7.0), ("VF", 8.0), ("VERY FINE", 8.0),
                   ("VG/F", 5.0), ("GOOD/FINE", 4.0), ("FINE", 6.0), ("FN", 6.0), ("VG", 4.0), ("POOR", 1.0), ("FAIR", 1.0)):
        if pat in t:
            return g
    return 2.0


def spares(df):
    """Unsigned spare copies graded below 7.0 (or ungraded) whose NM price is $8+."""
    col = lambda *n: next((c for c in n if c in df.columns), None)
    cT, cI, cV, cY, cB, cC = col("Title"), col("Issue #"), col("Volume"), col("Year"), col("Box #", "Box"), col("Condition")
    cS, cSB, cE = col("Signed?"), col("Signed By"), col("#")
    cMed, cNM = col("eBay Median Sold $"), col("Est. Raw Value (NM) $")
    s = lambda v: "" if v is None or str(v) in ("nan", "None") else str(v).strip()
    num = lambda v: float(m.group()) if (m := re.search(r"\d+(?:\.\d+)?", s(v))) else 0.0
    groups = defaultdict(list)
    for _, r in df.iterrows():
        box = s(r[cB]).upper()
        if not s(r[cT]) or box.startswith(("CC", "AT ", "DUPLICATE")) or "UNKNOWN" in box:
            continue
        iss = re.sub(r"\.0$", "", s(r[cI]).lstrip("#"))
        k = (s(r[cT]).lower().removeprefix("the "), iss, s(r[cV]).replace(".0", "") or "1", s(r[cY])[:4])
        groups[k].append(r)
    out = []
    signed = lambda r: s(r[cS]).lower().startswith("yes") or bool(s(r[cSB])) if cS else False
    for k, rows in groups.items():
        if len(rows) < 2:
            continue
        rows.sort(key=lambda r: (signed(r), copy_grade(r[cC])), reverse=True)
        for r in rows[1:]:
            notes = f"{s(r[cC])} {s(r.get('Seller Notes / Variants / Caveats', ''))}"
            if signed(r) or re.search(r"not a true duplicate|display copy", notes, re.I):
                continue
            g = copy_grade(r[cC])
            nm = (num(r[cMed]) if cMed else 0) or (num(r[cNM]) if cNM else 0)
            if g < 7.0 and nm >= MIN_NM:
                out.append({"row": r.name, "title": s(r[cT]), "issue": k[1], "volume": k[2], "year": k[3], "box": s(r[cB]),
                            "entry": s(r[cE]) if cE else "", "condition": s(r[cC]) or "(no grade)", "grade": g, "nm": round(nm, 2),
                            "publisher": s(r.get("Publisher", ""))})
    return sorted(out, key=lambda x: -x["nm"])


def targets(df, spares_only=False):
    """Every copy graded under 7.0 (no real grade = Good) with an NM price - or only the spare copies."""
    if spares_only:
        return spares(df)
    col = lambda *n: next((c for c in n if c in df.columns), None)
    cT, cI, cV, cY, cB, cC, cE = col("Title"), col("Issue #"), col("Volume"), col("Year"), col("Box #", "Box"), col("Condition"), col("#")
    cMed, cNM = col("eBay Median Sold $"), col("Est. Raw Value (NM) $")
    s = lambda v: "" if v is None or str(v) in ("nan", "None") else str(v).strip()
    num = lambda v: float(m.group()) if (m := re.search(r"\d+(?:\.\d+)?", s(v))) else 0.0
    out = []
    for i, r in df.iterrows():
        if not s(r[cT]) or re.search(r"\bcgc\b|\bcbcs\b|\bpgx\b", s(r[cC]), re.I):
            continue                                       # slabs are valued by their grade label elsewhere
        g = copy_grade(r[cC])
        nm = (num(r[cMed]) if cMed else 0) or (num(r[cNM]) if cNM else 0)
        if g < 7.0 and nm > 0:
            out.append({"row": i, "title": s(r[cT]), "issue": re.sub(r"\.0$", "", s(r[cI]).lstrip("#")), "volume": s(r[cV]).replace(".0", "") or "1",
                        "year": s(r[cY])[:4], "box": s(r[cB]), "entry": s(r[cE]) if cE else "", "condition": s(r[cC]) or "(no grade)",
                        "grade": g, "nm": round(nm, 2), "publisher": s(r.get("Publisher", ""))})
    return sorted(out, key=lambda x: -x["nm"])


def table_c():
    """Robert's published grade table, if he has supplied one: (source, {grade: ratio of NM})."""
    if not os.path.exists(TABLE_C):
        return None
    t = json.load(open(TABLE_C))
    return t.get("source", "?"), {float(k): float(v) for k, v in (t.get("ratios") or {}).items()}


def ratio_c(tab, g):
    """Ratio for grade g from table C (nearest grade at or below; none if the table has nothing that low)."""
    ks = sorted(k for k in tab if k <= g)
    return tab[ks[-1]] if ks else None


def sold_with_grades(book, token):
    """Sold listings for this book that pass the comp checks, with the grade from each title."""
    iq = E.issue_query_str(book["issue"])
    q = f"{book['title']} #{iq} comic {book['year']}".encode("ascii", "ignore").decode("ascii")
    params = {"q": q, "limit": 200, "fieldgroups": "MATCHING_ITEMS",
              "filter": "buyingOptions:{FIXED_PRICE},conditions:{USED|LIKE_NEW|VERY_GOOD|GOOD|ACCEPTABLE},soldItems:true"}
    try:
        resp = requests.get(E.EBAY_API_URL, params=params, timeout=20,
                            headers={"Authorization": f"Bearer {token}", "X-EBAY-C-MARKETPLACE-ID": "EBAY_US"})
        if resp.status_code != 200:
            return None, f"http_{resp.status_code}"
        items = resp.json().get("itemSummaries", [])
    except Exception as e:  # noqa: BLE001
        return None, str(e)[:80]
    comps = []
    for it in items:
        t = it.get("title", "")
        if not E.comp_title_ok(t, iq, book["year"]):
            continue
        g = listing_grade(t)
        try:
            p = float((it.get("price") or {}).get("value", 0))
        except (TypeError, ValueError):
            p = 0
        if g is not None and p > 0:
            comps.append({"grade": g, "price": p, "title": t})
    return comps, None


def value_copy(b, old, cached, tc):
    """A -> C -> B for one copy. b = target row, old = today's estimate, cached = this book's cache entry (None = not
    looked up yet), tc = table C or None. Returns (value, basis, near comps, change vs today, re-check?)."""
    near = [c for c in (cached or {}).get("comps", []) if abs(c["grade"] - b["grade"]) <= NEAR
            and series_ok(c["title"], b["title"], b["issue"], b["year"])]
    st = E.compute_stats([c["price"] for c in near]) if len(near) >= MIN_SALES else None
    if st:
        val, basis = st["median"], f"A eBay asking near grade ({len(near)} listings{', LOW' if st['low_confidence'] else ''})"
    elif cached is None:
        val, basis = None, "waiting - eBay look-up next run"
    elif tc and ratio_c(tc[1], b["grade"]) is not None:
        val, basis = round(b["nm"] * ratio_c(tc[1], b["grade"]), 2), f"C {tc[0]}"
    else:
        val, basis = old, "B pipeline ratio (estimate)"
    delta = round(val - old, 2) if (val is not None and old) else None
    return val, basis, near, delta, bool(delta is not None and abs(delta) > DELTA)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--spares-only", action="store_true")
    ap.add_argument("--max-calls", type=int, default=1500)
    a = ap.parse_args()
    src = E._resolve_xlsx()
    if not src:
        sys.exit("no attached_assets/comics_inventory_*.xlsx")
    df, tab = E._load(src)
    rows = targets(df, a.spares_only)
    key = lambda b: f"{b['title'].lower()}|{b['issue']}|{b['volume']}|{b['year']}"
    books = list(dict.fromkeys(key(b) for b in rows))
    cache = json.load(open(CACHE)) if os.path.exists(CACHE) else {}
    fresh = lambda k: k in cache and cache[k].get("at", "") >= (datetime.date.today() - datetime.timedelta(days=30)).isoformat()
    todo = [k for k in books if not fresh(k)]
    tc = table_c()
    print(f"SOURCE: {os.path.basename(src)}   copies graded under VF (no grade = Good): {len(rows)}   books: {len(books)}   "
          f"eBay look-ups due: {len(todo)} (this run: {min(len(todo), a.max_calls)})   table C: {tc[0] if tc else 'none supplied - B is the fallback'}")
    if a.dry_run:
        for b in rows[:25]:
            print(f"  {b['title']} #{b['issue']} ({b['year']}) box {b['box']} · {b['condition']} (~{b['grade']}) · NM ${b['nm']}")
        return
    token = E._get_oauth_token()
    if not token and todo:
        sys.exit("no eBay token - EBAY_APP_ID / EBAY_CERT_ID must be in ~/.zshrc (see CLAUDE.md)")
    first = {key(b): b for b in reversed(rows)}
    calls = 0
    for k in todo:
        if calls >= a.max_calls:
            break
        comps, err = sold_with_grades(first[k], token)
        calls += 1
        if err is None:
            cache[k] = {"at": datetime.date.today().isoformat(), "comps": comps}
        if calls % 50 == 0:
            print(f"  ... {calls} look-ups"); json.dump(cache, open(CACHE, "w"))
        time.sleep(E.DELAY)
    json.dump(cache, open(CACHE, "w"))
    out, n = [], {"A": 0, "C": 0, "B": 0, "waiting": 0}
    for b in rows:
        old = E.condition_adjusted_value(df.loc[b["row"]]) or None
        val, basis, near, delta, recheck = value_copy(b, old, cache.get(key(b)), tc)
        n["A" if basis.startswith("A") else "C" if basis.startswith("C") else "B" if basis.startswith("B") else "waiting"] += 1
        out.append({**{x: b[x] for x in ("title", "issue", "volume", "year", "box", "entry", "condition", "grade", "nm")},
                    "value_at_grade": val, "basis": basis, "old_estimate": old, "delta": delta,
                    "recheck": recheck, "comps": near[:5]})
    flags = sorted([o for o in out if o["recheck"]], key=lambda o: -abs(o["delta"]))
    print(f"\nVALUED: A (eBay asking prices near grade) {n['A']} · C (table) {n['C']} · B (ratio) {n['B']} · waiting for look-up {n['waiting']}")
    print(f"RE-CHECK - value moved more than ${DELTA:.0f}: {len(flags)} (up {sum(1 for f in flags if f['delta'] > 0)}, down {sum(1 for f in flags if f['delta'] < 0)})")
    for f in flags[:25]:
        print(f"  {'+' if f['delta'] > 0 else ''}{f['delta']:.2f}  {f['title']} #{f['issue']} ({f['year']}) box {f['box']} · {f['condition']} · "
              f"${f['old_estimate']:.2f} -> ${f['value_at_grade']:.2f} [{f['basis']}]")
    json.dump({"source": os.path.basename(src), "near_points": NEAR, "delta": DELTA, "counts": n, "rows": out},
              open(OUT_JSON, "w"), indent=1, ensure_ascii=False)
    with open(OUT_CSV, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["Title", "Issue", "Vol", "Year", "Box", "Condition", "Grade used", "NM $", "Value at your grade $", "Basis",
                    "Today's estimate $", "Change $", "Re-check (>$5)"])
        for o in sorted(out, key=lambda o: (not o["recheck"], -(o["value_at_grade"] or 0))):
            w.writerow([o["title"], o["issue"], o["volume"], o["year"], o["box"], o["condition"], o["grade"], o["nm"],
                        o["value_at_grade"] if o["value_at_grade"] is not None else "", o["basis"],
                        o["old_estimate"] if o["old_estimate"] is not None else "", o["delta"] if o["delta"] is not None else "",
                        "YES" if o["recheck"] else ""])
    print(f"WROTE {os.path.basename(OUT_CSV)} + {os.path.basename(OUT_JSON)} (report only - the sheet is untouched)")


if __name__ == "__main__":
    main()
