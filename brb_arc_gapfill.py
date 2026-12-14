#!/usr/bin/env python3
"""brb_arc_gapfill.py -- three safe ways to give a book with a blank Story Arc its arc (Robert, Dec 14:
"run the copy, sandwich and issue-number arc fixes").

READ-ONLY on the xlsx. Writes arc_gapfill.csv for the existing arc writer, which only fills BLANK arc cells,
proves every other column is untouched, skips books a Fandom link owns (brb_lock) and has a safety limit:
    python3 brb_apply_arcs.py --csv arc_gapfill.csv --fill-only            (dry run)
    python3 brb_apply_arcs.py --csv arc_gapfill.csv --fill-only --apply    (y-gated)

  A  COPY      another copy of the SAME book (Title + Issue + Volume, year within 1) already has an arc ->
               copy all its arc fields. Different years on the copies = not the same book, skipped.
  D  SANDWICH  the nearest issues below and above it in the same Title + Volume (each within 3 issues) are
               in the SAME arc, and that arc's parts line up (issue - part is the same both sides) -> it is
               the part in between. Confidence "Inferred (between parts)", source = the neighbours' source.
  H  ISSUE #   the issue cell has extra text ("5 Variant", "#12A", "7 (2nd print)", "3 Cover B") -> the plain
               number is used to find that issue's arc in the same Title + Volume (same year within 1).
               The book's own Issue # is NOT changed here - only its arc is filled.

  S  STANDALONE (Dec 14) a one-shot / special / lone #1 or an Annual with no arc gets Story Arc "Standalone" in its
               own file, arc_standalone.csv (applied the same way, its own safety limit). The site reads it as
               "arc settled, not a story arc"; any real arc found later replaces the label (brb_apply_arcs).
    python3 brb_apply_arcs.py --csv arc_standalone.csv --fill-only --apply

    python3 brb_arc_gapfill.py [--out arc_gapfill.csv] [--standalone-out arc_standalone.csv]
"""
import argparse, collections, csv, datetime, os, re, sys

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
from brb_apply_arcs import newest_xlsx, ni, yr, INV, NEW_COLS, same_arc, is_standalone, STANDALONE   # noqa: E402

# the site-wide title rule (lib/titleCount.ts): what counts as a one-shot
ONE_SHOT = re.compile(r"\b(one[- ]shot|special|sampler|preview|free comic book day|fcbd|halloween comicfest|treasury|ashcan)\b", re.I)
ANNUAL = re.compile(r"\bAnnual\b", re.I)

# "5 Variant", "#12A", "7 (2nd print)", "3 Cover B", "1 - Campbell variant", "22 Newsstand" -> 5, 12, 7, 3, 1, 22
ODD = re.compile(r"^#?\s*(\d{1,4})(?:\s*[A-Za-z]\b|\s*[-(:/,]|\s+(?:variant|var|cover|cvr|print|printing|2nd|3rd|newsstand|"
                 r"direct|facsimile|reprint|edition|ed|incentive|sketch|virgin|foil|exclusive|ratio)\b)", re.I)


def plain_number(issue):
    """'5 Variant' -> '5'; a plain number or anything we can't read with confidence -> None."""
    s = str(issue or "").strip()
    if re.fullmatch(r"#?\s*\d+", s):
        return None
    m = ODD.match(s)
    return m.group(1).lstrip("0") or "0" if m else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(ROOT, "arc_gapfill.csv"))
    ap.add_argument("--standalone-out", default=os.path.join(ROOT, "arc_standalone.csv"))
    a = ap.parse_args()

    import openpyxl
    src = newest_xlsx()
    wb = openpyxl.load_workbook(src, read_only=True, data_only=True)
    ws = [w for w in wb.worksheets if w.title.startswith(INV)][-1]
    rows = ws.iter_rows(values_only=True)
    H = [str(h).strip() if h is not None else "" for h in next(rows)]
    g = lambda r, n: (r[H.index(n)] if n in H and H.index(n) < len(r) else None)
    if "Story Arc" not in H:
        sys.exit("no Story Arc column yet - run the arc pipeline first")

    books = []
    for r in rows:
        t = str(g(r, "Title") or "").strip()
        if not t:
            continue
        books.append({"title": t, "issue": ni(g(r, "Issue #")), "vol": ni(g(r, "Volume")) or "1", "year": yr(g(r, "Year")),
                      "arc": {c: ("" if g(r, c) is None else str(g(r, c)).strip()) for c in NEW_COLS}})
    has_arc = lambda b: bool(b["arc"]["Story Arc"]) and not is_standalone(b["arc"]["Story Arc"])
    run = collections.defaultdict(list)                          # Title + Volume -> books
    for b in books:
        run[(b["title"].lower(), b["vol"])].append(b)

    out, st, seen = [], collections.Counter(), set()
    ex = collections.defaultdict(list)

    def emit(kind, b, vals):
        k = (b["title"], b["issue"], b["vol"], b["year"])
        if k in seen:                                            # one plan per book (copies share the row match)
            return
        seen.add(k)
        st[kind] += 1
        ex[kind].append(f"{b['title']} #{b['issue']} (Vol {b['vol']}, {b['year'] or '?'}) -> {vals['Story Arc']}"
                        + (f" pt {vals['Arc Part']}" if vals.get("Arc Part") else ""))
        out.append({"title": b["title"], "issue": b["issue"], "sheet_volume": b["vol"], "year": b["year"] or "",
                    **{c: vals.get(c, "") for c in NEW_COLS}})

    def donors(lst, issue, year):
        """Arc'd copies of this issue whose year is within 1 - and all of them must agree on the arc."""
        d = [x for x in lst if x["issue"] == issue and has_arc(x) and (not year or not x["year"] or abs(x["year"] - year) <= 1)]
        if not d:
            return None, "none"
        names = {x["arc"]["Story Arc"] for x in d}
        if len(names) > 1 and not all(same_arc(n, d[0]["arc"]["Story Arc"]) for n in names):
            return None, "copies disagree"
        return d[0], "ok"

    for (tl, v), lst in run.items():
        blanks = [b for b in lst if not has_arc(b)]
        if not blanks:
            continue
        # issue number -> arc'd books, for the sandwich look-up
        by_num = collections.defaultdict(list)
        for x in lst:
            if has_arc(x) and x["issue"].isdigit():
                by_num[int(x["issue"])].append(x)
        for b in blanks:
            # A: another copy of the same book
            d, why = donors(lst, b["issue"], b["year"])
            if d:
                emit("A copy of the same book", b, d["arc"]); continue
            if why == "copies disagree":
                st["A skipped: copies disagree on the arc"] += 1; continue
            # H: odd issue number -> the plain number's arc
            pn = plain_number(b["issue"])
            if pn:
                d, why = donors(lst, pn, b["year"])
                if d:
                    emit("H issue number with extra text", b, d["arc"]); continue
                st["H plain number has no arc either"] += 1
                continue
            # D: sandwiched between two parts of the same arc
            if not b["issue"].isdigit():
                continue
            n = int(b["issue"])
            lo = next((by_num[k] for k in range(n - 1, n - 4, -1) if by_num.get(k)), None)
            hi = next((by_num[k] for k in range(n + 1, n + 4) if by_num.get(k)), None)
            if not lo or not hi:
                continue
            L, R = lo[0], hi[0]
            if not same_arc(L["arc"]["Story Arc"], R["arc"]["Story Arc"]):
                continue
            if b["year"] and any(x["year"] and abs(x["year"] - b["year"]) > 1 for x in (L, R)):
                st["D skipped: year doesn't fit the neighbours"] += 1; continue
            pl, pr = L["arc"]["Arc Part"], R["arc"]["Arc Part"]
            part = ""
            if pl.isdigit() and pr.isdigit():
                if int(L["issue"]) - int(pl) != int(R["issue"]) - int(pr):
                    st["D skipped: parts don't line up (crossover)"] += 1; continue
                part = str(n - (int(L["issue"]) - int(pl)))
            vals = dict(L["arc"])
            vals.update({"Arc Part": part, "Arc Confidence": "Inferred (between parts)",
                         "Arc Length": L["arc"]["Arc Length"] or R["arc"]["Arc Length"],
                         "Finale Issue #": L["arc"]["Finale Issue #"] or R["arc"]["Finale Issue #"]})
            emit("D sandwiched between parts of one arc", b, vals)

    # S: one-shots and annuals that still have no arc (and weren't just given one above) -> "Standalone"
    this_year = datetime.date.today().year
    by_title = collections.defaultdict(list)
    for b in books:
        by_title[b["title"]].append(b)
    sa = []
    for t, lst in by_title.items():
        kind = None
        if ANNUAL.search(t):
            kind = "annual"
        else:
            issues = {b["issue"] for b in lst}
            only = next(iter(issues)) if len(issues) == 1 else None
            recent = any((b["year"] or 0) >= this_year for b in lst)
            if only is not None and (ONE_SHOT.search(t) or ((only in ("1", "0") or not only.isdigit()) and not recent)):
                kind = "one-shot"
        if not kind:
            continue
        for b in lst:
            k = (b["title"], b["issue"], b["vol"], b["year"])
            if b["arc"]["Story Arc"] or k in seen:
                continue
            seen.add(k)
            st[f"S standalone {kind}"] += 1
            if len(ex["S standalone"]) < 6:
                ex["S standalone"].append(f"{b['title']} #{b['issue']} ({b['year'] or '?'}) -> Standalone ({kind})")
            sa.append({"title": b["title"], "issue": b["issue"], "sheet_volume": b["vol"], "year": b["year"] or "",
                       "Story Arc": STANDALONE, "Arc Part": "", "Arc Length": "", "Finale Issue #": "",
                       "Crossover Event (Fandom)": "", "Arc Confidence": f"Standalone ({kind})", "Arc Source": ""})
    with open(a.standalone_out, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=["title", "issue", "sheet_volume", "year", *NEW_COLS])
        w.writeheader(); w.writerows(sa)

    with open(a.out, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=["title", "issue", "sheet_volume", "year", *NEW_COLS])
        w.writeheader(); w.writerows(out)
    print(f"SOURCE: {os.path.basename(src)}  ({len(books)} rows, {sum(1 for b in books if not has_arc(b))} with no arc)")
    for k, nn in sorted(st.items()):
        print(f"  {nn:>5}  {k}")
    for k in sorted(ex):
        print(f"\n{k} - e.g.")
        for e in ex[k][:6]:
            print(f"    {e}")
    print(f"\n{len(out)} books -> {os.path.basename(a.out)}   ·   {len(sa)} one-shots / annuals -> {os.path.basename(a.standalone_out)}")
    print("Next (dry run): python3 brb_apply_arcs.py --csv arc_gapfill.csv --fill-only")
    print("               python3 brb_apply_arcs.py --csv arc_standalone.csv --fill-only")


if __name__ == "__main__":
    main()
