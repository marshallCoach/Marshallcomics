#!/usr/bin/env python3
"""brb_ebay_titles.py -- an 80-character eBay listing title for every key, slab and signed book (Dec 8).

Writes the "eBay Title" column (added at the end if missing). REPORT ONLY unless --apply.
Robert's choices (Dec 8): keys + every slab + every signed book + any book worth more than $15 (eBay median, else
NM value; --min-value); a grade only for slabs ("CGC 9.8"), never a raw
grade; buyer words first, then "Key" and "MCU"/"Movie" tags when there is room.

Built from the sheet only - nothing is invented:
  Title #Issue  CGC 9.8  Signed <signer> [COA]  1st Appearance <who>  <artist> Variant  <year>  <publisher>  Key  MCU
  <story arc> (short, e.g. Days of Future Past) and <writer> <artist>   (creators fill the spare room - full names, else surnames, else left out)
  * "1st Appearance <who>" only when First Appearances / Key Issue - Why say "1st ..." and are NOT marked (verify)
  * Origin / Death of <who> the same way; Variant / Virgin / Foil / Newsstand / 1:25 from the notes
  * MCU when the notes mention MCU / Disney+ / Marvel Studios; Movie when they mention a film or movie
Too long? Dropped in this order until it fits 80: MCU/Movie, Key, publisher, "1st Appearance" -> "1st App",
variant artist, year; then the character name is shortened. Title, issue, slab and signature are never dropped.

Fill-only: a cell you edited by hand is never overwritten. --refresh also rewrites cells that still hold the
title this script wrote last time (ebay_titles_auto.json), so improvements reach untouched cells only.
Guarded (brb_guard "ebay_titles"), every other cell verified unchanged, idempotent.

    python3 brb_ebay_titles.py              # report + 30 examples
    python3 brb_ebay_titles.py --apply      # write the column (new dated xlsx)
"""
import argparse, datetime, json, os, re, sys

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
from brb_apply_arcs import newest_xlsx, ni, INV            # noqa: E402

COL = "eBay Title"
LOG_TAB = "📝 Data Integrity Log"
AUTO = os.path.join(ROOT, "ebay_titles_auto.json")
MAX = 80
PUB = [(r"marvel", "Marvel"), (r"\bdc\b|dc comics|vertigo|wildstorm", "DC"), (r"image|skybound", "Image"),
       (r"dark horse", "Dark Horse"), (r"\bidw\b", "IDW"), (r"boom", "BOOM"), (r"valiant", "Valiant"),
       (r"dynamite", "Dynamite"), (r"titan", "Titan")]


def yes(v):
    return str(v or "").strip().upper().startswith("Y")


def clean(s):
    return re.sub(r"\s+", " ", str(s or "").replace("—", "-").replace("–", "-")).strip()


def who_of(text, word, book_title=""):
    """'1st appearance of Hobgoblin; ...' -> 'Hobgoblin' (word = 1st|origin|death)."""
    t = clean(text)
    if not t or re.search(r"\(?verify\)?|\?", t, re.I):
        return ""
    pats = {"1st": r"\b(?:1st|first)\s+(?:full\s+)?(?:app(?:earance)?\.?\s*(?:of\s+)?:?\s*)?(.+)",
            "origin": r"\borigin\s+(?:of\s+)?(.+)|^(.+?)\s+origin\b",
            "death": r"\bdeath\s+of\s+(.+)"}
    m = re.search(pats[word], t, re.I)
    if not m:
        return ""
    w = next(g for g in m.groups() if g)
    alias = re.match(r"\s*[^;,(|]+?\s*\(([^)]{2,25})\)", w)       # "Man-Ape (M'Baku)" -> keep M'Baku (Dec 8 check)
    w = re.split(r"\s*[;,(|]\s*|\s+-\s+|\.\s|\s+and\s+(?:the\s+)?1st|\s+in\s+|\s+issue\b|\s+cameo\b", w)[0].strip(" .:-")
    w = re.sub(r"^(?:appearance|app)\s+(?:of\s+)?", "", w, flags=re.I)
    w = re.sub(r"^the\s+", "", w, flags=re.I)
    if not w or len(w) > 40 or re.search(r"\b(issue|solo|series|ongoing|run|era|recap|story|print|printing)\b", w, re.I):
        return ""
    bt = re.sub(r"[^a-z0-9 ]", "", book_title.lower())
    if bt and (re.sub(r"[^a-z0-9 ]", "", w.lower()) in bt or bt in re.sub(r"[^a-z0-9 ]", "", w.lower())):
        return ""                                                      # "1st Appearance Marvel Premiere" on Marvel Premiere #1
    w = " ".join(x if x[:1].isupper() or x in ("of", "the", "and", "a", "vs", "vs.") else x[:1].upper() + x[1:]
                 for x in w.split())                                   # "black costume Spider-Man" -> "Black Costume Spider-Man"
    if alias and alias.group(1).lower() not in w.lower() and not re.search(r"verify|\?|\d{4}", alias.group(1)):
        w += " " + alias.group(1).strip()
    return w


def title_for(r):
    t, iss = clean(r["Title"]), str(r["Issue #"] if r["Issue #"] is not None else "").strip().lstrip("#")   # Dec 9: issue 0 is real
    cond, notes = clean(r["Condition"]), " | ".join(clean(r[k]) for k in ("Seller Notes / Variants / Caveats", "Key Issue — Why"))
    slab = ""
    m = re.search(r"\b(CGC|CBCS|PGX)\b\D{0,8}(\d{1,2}(?:\.\d)?)", cond, re.I)
    if m and not re.search(r"needs", cond, re.I):
        slab = f"{m.group(1).upper()} {m.group(2)}"
    sig = ""
    if yes(r["Signed?"]):
        by = clean(r["Signed By"])
        who = re.split(r"\s*[,;&/(]\s*|\s+and\s+", by)[0].strip()
        sig = "Signed " + (who if who and not re.search(r"verify|unknown|\?", who, re.I) else "")
        if re.search(r"\bCOA\b", by + " " + notes, re.I):
            sig += " COA"
        sig = sig.strip()
    first = who_of(r["1st Appearances"], "1st", t) or who_of(r["Key Issue — Why"], "1st", t)
    origin = "" if first else (who_of(r["1st Appearances"], "origin", t) or who_of(r["Key Issue — Why"], "origin", t))
    death = "" if first or origin else who_of(r["Key Issue — Why"], "death", t)
    # Dec 8 sold-listing check: famous arc names are searched ("Days of Future Past") - used when short and there is room
    arc = clean(r.get("Story Arc") or "")
    arc = arc if 4 <= len(arc) <= 28 and arc.lower() != t.lower() and not re.search(r"verify|\?|part \d", arc, re.I) else ""
    var = ""
    if re.search(r"\bnewsstand\b", notes, re.I):
        var = "Newsstand"
    else:
        rm = re.search(r"\b1\s*:\s*(\d{2,4})\b", notes)
        kind = "Virgin" if re.search(r"\bvirgin\b", notes, re.I) else "Foil" if re.search(r"\bfoil\b", notes, re.I) else \
               "Variant" if re.search(r"\bvariant\b|\bcover [b-h]\b", notes, re.I) else ""
        if kind:
            ca = re.split(r"\s*[&,(/]\s*|\s+and\s+", clean(r["Cover Artist"]))[0]
            sur = ca.split()[-1] if ca and not re.search(r"various|unknown", ca, re.I) else ""
            var = " ".join(x for x in (f"1:{rm.group(1)}" if rm else "", sur, kind) if x)
    year = (re.match(r"\d{4}", str(r["Year"] or "")) or [""])[0]
    # Dec 9 (Robert: "1st Print: yes"): modern sellers tag first printings - 2010+ books whose notes don't say reprint
    reprint = re.search(r"\b(?:[2-9]|\d{2,})(?:nd|rd|th)\s+print|\b(?:second|third|fourth|fifth)\s+print|\breprint|\bfacsimile", notes, re.I)   # "1st print" is NOT a reprint (Dec 9)
    prnt = "1st Print" if year and int(year) >= 2010 and not reprint else ""
    pub = next((n for p, n in PUB if re.search(p, clean(r["Publisher"]), re.I)), "")
    key = "Key" if yes(r["Key Issue?"]) else ""
    def first_name(v):
        n = re.split(r"\s*[&,;(/]\s*|\s+and\s+", clean(v))[0].strip()
        return "" if not n or re.search(r"various|unknown|verify|\?", n, re.I) else n
    wr, ar = first_name(r["Writer(s)"]), first_name(r["Artist(s)"])
    signer = sig.replace("Signed", "").replace("COA", "").strip().lower()
    names = [x for x in dict.fromkeys((wr, ar)) if x and x.lower() != signer]     # the signer is already in the title
    sur = lambda n: [p for p in n.split() if not re.fullmatch(r"(?i)jr\.?|sr\.?|ii|iii|iv", p)][-1]
    creators_full = " ".join(names)
    creators_short = " ".join(dict.fromkeys(sur(x) for x in names))
    tag = "MCU" if re.search(r"\bMCU\b|disney\+|marvel studios", notes, re.I) else \
          "Movie" if re.search(r"\b(movie|film)\b", notes, re.I) else ""

    def build(first_word="1st Appearance", n_who=None, drop=(), creators=""):
        who = first or origin or death
        if n_who:
            who = " ".join(who.split()[:n_who])
        lead = f"{first_word} {who}" if first else f"Origin {who}" if origin else f"Death of {who}" if death else ""
        parts = [f"{t} #{iss}", slab, sig, lead, "" if "var" in drop else var, "" if "print" in drop else prnt, "" if "arc" in drop else arc, "" if "year" in drop else year,
                 "" if "pub" in drop else pub, "" if "key" in drop else key, "" if "tag" in drop else tag, creators]
        return re.sub(r"\s+", " ", " ".join(p for p in parts if p)).strip()

    tries = [dict(creators=creators_full), dict(creators=creators_short), dict(), dict(drop=("print",)), dict(drop=("print", "tag")),
             dict(drop=("print", "tag", "arc")), dict(drop=("print", "tag", "arc", "key")), dict(drop=("print", "tag", "arc", "key", "pub")),
             dict(first_word="1st App", drop=("print", "tag", "arc", "key", "pub")),
             dict(first_word="1st App", drop=("print", "tag", "arc", "key", "pub", "var")),
             dict(first_word="1st App", drop=("print", "tag", "arc", "key", "pub", "var", "year")),
             dict(first_word="1st App", n_who=2, drop=("print", "tag", "arc", "key", "pub", "var", "year")),
             dict(first_word="1st App", n_who=1, drop=("print", "tag", "arc", "key", "pub", "var", "year"))]
    if prnt and re.match(r"(?i)absolute\s", t) and pub == "DC":     # Dec 9: Absolute line always keeps "1st Print"
        tries = [dict(kw, drop=tuple(d for d in kw.get("drop", ()) if d != "print")) for kw in tries]
    for kw in tries:
        s = build(**kw)
        if len(s) <= MAX:
            return s
    return s[:MAX].rsplit(" ", 1)[0]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--refresh", action="store_true", help="also rewrite cells still holding this script's last title")
    ap.add_argument("--min-value", type=float, default=15.0, help="also title any book worth more than this (default $15)")
    ap.add_argument("--only-if-column", action="store_true", help="brb_all: write only once the column exists (first write is manual)")
    a = ap.parse_args()
    from brb_runlock import wait_for_turn
    wait_for_turn()
    import openpyxl
    src = newest_xlsx()
    wb = openpyxl.load_workbook(src)
    ws = [w for w in wb.worksheets if w.title.startswith(INV)][-1]
    H = [str(c.value).strip() if c.value is not None else "" for c in ws[1]]
    need = ["Title", "Issue #", "Year", "Publisher", "Condition", "Signed?", "Signed By", "1st Appearances", "Key Issue?",
            "Key Issue — Why", "Seller Notes / Variants / Caveats", "Cover Artist", "Writer(s)", "Artist(s)"]
    opt = [n for n in ("Story Arc",) if n in H]                         # optional columns
    price_cols = [n for n in ("eBay Median Sold $", "Est. Raw Value (NM) $") if n in H]

    def worth(r):
        for n in price_cols:
            m = re.search(r"\d+(?:\.\d+)?", str(ws.cell(r, H.index(n) + 1).value or "").replace(",", ""))
            if m and float(m.group()) > 0:
                return float(m.group())
        return 0.0
    miss = [n for n in need if n not in H]
    if miss:
        sys.exit(f"ERROR: xlsx has no column(s) {miss}")
    new_col = COL not in H
    ci = (H.index(COL) + 1) if not new_col else len(H) + 1
    auto = json.load(open(AUTO)) if os.path.exists(AUTO) else {}
    cE = H.index("#") + 1 if "#" in H else None
    plan, kept, lens = [], 0, []
    for r in range(2, ws.max_row + 1):
        row = {n: ws.cell(r, H.index(n) + 1).value for n in need + opt}
        if not row["Title"]:
            continue
        slab = re.search(r"\b(CGC|CBCS|PGX)\b", str(row["Condition"] or ""), re.I)
        if not (yes(row["Key Issue?"]) or yes(row["Signed?"]) or slab or worth(r) > a.min_value):
            continue
        new = title_for(row)
        lens.append(len(new))
        cur = "" if new_col else str(ws.cell(r, ci).value or "").strip()
        ent = str(ws.cell(r, cE).value) if cE else str(r)
        if cur == new:
            continue
        if cur and not (a.refresh and auto.get(ent) == cur):
            kept += 1; continue
        plan.append((r, ent, cur, new))
    print(f"SOURCE: {os.path.basename(src)}   books in scope: {len(lens)}   titles to write: {len(plan)}"
          f"   hand-edited kept: {kept}   longest {max(lens) if lens else 0}/{MAX}   average {sum(lens) // max(1, len(lens))}")
    for r, ent, cur, new in plan[:30]:
        print(f"  {len(new):>2}  {new}")
    if a.only_if_column and new_col:
        print("\n(brb_all) no 'eBay Title' column yet - the first write is yours: python3 brb_ebay_titles.py --apply"); return
    if not a.apply:
        print("\nREPORT ONLY - nothing written. Re-run with --apply."); return
    if not plan:
        print("nothing to write"); return
    from brb_guard import check
    check("ebay_titles", {"titles set": len(plan)})
    maxc = ws.max_column
    keep = {r: list(v) for r, v in enumerate(ws.iter_rows(min_row=1, max_col=maxc, values_only=True), 1)}
    if new_col:
        ws.cell(1, ci).value = COL
    for r, ent, cur, new in plan:
        ws.cell(r, ci).value = new
        auto[ent] = new
    for r, row in enumerate(ws.iter_rows(min_row=1, max_row=ws.max_row, max_col=maxc, values_only=True), 1):
        for c, (v, nv) in enumerate(zip(keep[r], row), 1):
            if c != ci and nv != v:
                sys.exit(f"ABORTED: row {r} col {c} changed unexpectedly - nothing written")
    stamp = datetime.datetime.now().strftime("%d%m_%H%M")
    if LOG_TAB in wb.sheetnames:
        wb[LOG_TAB].append([stamp, "eBay titles", f"{len(plan)} '{COL}' cells written (keys, slabs, signed; 80-char eBay titles). Confirmed by Robert."])
    out = os.path.join(ROOT, "attached_assets", f"comics_inventory_{stamp}.xlsx")
    wb.save(out)
    json.dump(auto, open(AUTO, "w"), indent=0, ensure_ascii=False)
    print(f"\nverified: only '{COL}' changed.  WROTE: {os.path.basename(out)}")
    print('Next: python3 brb.py --commit "eBay titles" --yes')


if __name__ == "__main__":
    main()
