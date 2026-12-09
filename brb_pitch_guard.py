#!/usr/bin/env python3
"""brb_pitch_guard.py -- does each book's Whatnot pitch still describe THIS book? (Dec 9)

Why: the "Whatnot Story Pitch" (and "Content / Solicitation Notes") were written once by the pre-May AI pass
and are never refreshed when a Year / Volume / creator is corrected. Dec 9 scan: 149 books carried a pitch
copied from a DIFFERENT book (24 Captain America 1971-73 books: "Sam Wilson's first solo series - 1983, written
by Christopher Priest"; Absolute Batman #2-8: "First full Damian Wayne"), 21 named a series that started after
the book came out, 88 named a creator who is not on the book.

Flags (READ-ONLY on the xlsx - report only, writes no cell):
  copied-first   the same text sits on 2+ different books AND claims a first ("first" / "1st") the row's own
                 Key / 1st Appearances fields don't back - a first appearance happens in ONE issue
  series-after   "(YYYY)" names a series that began after the book's Year (+1)
  creator        names a creator (any Writer / Artist / Cover / Signer in the collection) whose surname is not
                 anywhere on the row (credits, signer, key, notes, title)
  copied         same text on 2+ different books (information only - many are true, e.g. one run's blurb)

Writes  artifacts/comics-inventory/public/pitch_flags.json + pitch_flags.csv
    python3 brb_pitch_guard.py
"""
import collections, csv, json, os, re, sys

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
from brb_apply_arcs import newest_xlsx, ni, INV            # noqa: E402

PUB = os.path.join(ROOT, "artifacts/comics-inventory/public")
OUT = os.path.join(PUB, "pitch_flags.json")
CSV_OUT = os.path.join(ROOT, "pitch_flags.csv")
FIELDS = {"pitch": "Whatnot Story Pitch", "content": "Content / Solicitation Notes"}
OWN = ("writer", "artist", "cover", "signed", "key", "first", "seller", "title", "arc")
COLS = {"title": "Title", "issue": "Issue #", "vol": "Volume", "year": "Year", "box": "Box #", "id": "#",
        "writer": "Writer(s)", "artist": "Artist(s)", "cover": "Cover Artist", "signed": "Signed By",
        "key": "Key Issue — Why", "first": "1st Appearances", "seller": "Seller Notes / Variants / Caveats",
        "arc": "Arc / Story", **FIELDS}
FIRST = re.compile(r"\b(first|1st)\b", re.I)
SKIP = {"various", "unknown", "n/a", "none", "uncredited"}


def names(s):
    return [n.strip() for n in re.split(r"\s*(?:&|,|/|;|\band\b|\+)\s*", str(s or ""))
            if len(n.strip()) > 3 and n.strip().lower() not in SKIP]


def yr(v):
    m = re.match(r"\s*(\d{4})", str(v or ""))
    return int(m.group(1)) if m else None


def check(rows):
    """rows: dicts with the COLS keys -> {row index: [(field, kind, detail)]} (pure, tested)."""
    vocab = {n for r in rows for f in ("writer", "artist", "cover", "signed") for n in names(r.get(f))
             if len(n.split()) >= 2}
    pat = re.compile(r"\b(" + "|".join(sorted(map(re.escape, vocab), key=len, reverse=True)) + r")\b") if vocab else None
    flags = collections.defaultdict(list)
    for field in FIELDS:
        groups = collections.defaultdict(set)
        for i, r in enumerate(rows):
            t = str(r.get(field) or "").strip()
            if len(t) > 60:
                groups[t].add((str(r.get("title")).strip().lower(), ni(r.get("issue"))))
        for i, r in enumerate(rows):
            t = str(r.get(field) or "").strip()
            if not t:
                continue
            own = " ".join(str(r.get(k) or "") for k in OWN).lower()
            y = yr(r.get("year"))
            if len(groups.get(t, ())) > 1:
                if FIRST.search(t) and not FIRST.search(" ".join(str(r.get(k) or "") for k in ("key", "first"))):
                    flags[i].append((field, "copied-first", f"same text on {len(groups[t])} books"))
                else:
                    flags[i].append((field, "copied", f"same text on {len(groups[t])} books"))
            ser = [int(x) for x in re.findall(r"\((19\d\d|20\d\d)\)", t)]
            if y and ser and min(ser) > y + 1:
                flags[i].append((field, "series-after", f"({min(ser)}) on a {y} book"))
            if pat:
                bad = sorted({n for n in pat.findall(t) if n.split()[-1].lower() not in own})
                if bad:
                    flags[i].append((field, "creator", ", ".join(bad)))
    return flags


def main():
    import openpyxl
    src = newest_xlsx()
    wb = openpyxl.load_workbook(src, read_only=True, data_only=True)
    ws = [w for w in wb.worksheets if w.title.startswith(INV)][-1]
    it = ws.iter_rows(values_only=True)
    H = [str(h).strip() if h is not None else "" for h in next(it)]
    rows = []
    for r in it:
        d = {k: (r[H.index(c)] if c in H else None) for k, c in COLS.items()}
        if str(d["title"] or "").strip():
            rows.append(d)
    flags = check(rows)
    items, st = [], collections.Counter()
    for i, fl in sorted(flags.items()):
        kinds = sorted({k for _, k, _ in fl})
        if kinds == ["copied"]:
            st["copied only (info)"] += 1
            continue
        r = rows[i]
        for f, k, _ in fl:
            if k != "copied":
                st[f"{f}: {k}"] += 1
        items.append({"id": str(r["id"] or ""), "title": str(r["title"]).strip(), "issue": ni(r["issue"]),
                      "vol": ni(r["vol"]) or "1", "year": yr(r["year"]), "box": str(r["box"] or ""),
                      "flags": [{"field": f, "kind": k, "detail": d} for f, k, d in fl],
                      "pitch": str(r["pitch"] or ""), "content": str(r["content"] or "")})
    json.dump({"source": os.path.basename(src), "items": items}, open(OUT, "w", encoding="utf-8"), indent=1,
              ensure_ascii=False)
    with open(CSV_OUT, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["#", "Title", "Issue", "Volume", "Year", "Box", "Flags", "Pitch"])
        for x in items:
            w.writerow([x["id"], x["title"], x["issue"], x["vol"], x["year"], x["box"],
                        "; ".join(f"{y['field']} {y['kind']}: {y['detail']}" for y in x["flags"]), x["pitch"]])
    print(f"SOURCE: {os.path.basename(src)}   books with a pitch problem: {len(items)}")
    for k, n in st.most_common():
        print(f"  {n:5}  {k}")
    for x in items[:15]:
        print(f"    #{x['id']} {x['title']} #{x['issue']} {x['year']}: "
              + "; ".join(f"{y['kind']} ({y['detail']})" for y in x["flags"] if y["kind"] != "copied"))
    print("REPORT ONLY - no cell written. Rows -> pitch_flags.csv; rewrites go in a y-gated fix list.")


if __name__ == "__main__":
    main()
