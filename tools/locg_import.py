#!/usr/bin/env python3
"""Build a League of Comic Geeks bulk-import file: KEY issues + CC-box books (Nov 30 2026).

Skips anything already in your LoCG collection (pass their latest export), so nothing is
re-added. Columns match LoCG's "League of Comic Geeks (Default)" preset.

    python3 tools/locg_import.py ~/Downloads/ComicGeeks-<date>.xlsx
    -> locg_import_keys_cc_<ddmm>.xlsx   (upload with the Default preset)

"Already there" = same series name (LoCG's '(2015 - 2016)' / '(Vol. 7)' tags ignored) +
same issue + our year inside LoCG's series years (+-1). Different volumes of one title
(Avengers #1 1963 vs 2018) are therefore NOT treated as the same book.
"""
import datetime as dt
import os
import re
import sys

import openpyxl

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts")
PUB = {"marvel": "Marvel Comics", "dc": "DC Comics", "image": "Image Comics", "idw": "IDW Publishing",
       "dark horse": "Dark Horse Comics", "boom": "BOOM! Studios", "dynamite": "Dynamite"}
HEAD = ["Publisher Name", "Series Name", "Full Title", "Release Date", "In Collection", "In Wish List",
        "Marked Read", "My Rating", "Media Format", "Price Paid", "Date Purchased", "Condition", "Notes", "Tags"]


def tkey(s):
    s = re.sub(r"\((?:vol\.?\s*\d+|\d{4}\s*-\s*(?:\d{4}|present)?)\)", "", str(s or ""), flags=re.I)
    s = re.sub(r"^the\s+", "", s.strip().lower())
    return re.sub(r"[^a-z0-9]", "", s.replace("&", "and"))


def inum(s):
    m = re.search(r"\d+(?:\.\d+)?", str(s or ""))
    if not m:
        return str(s or "").strip().lower()
    f = float(m.group(0))
    return str(int(f)) if f == int(f) else m.group(0)


def inventory():
    src = open(DATA, encoding="utf-8").read()
    i = src.index("\n  comics: ["); j = src.index("\n  boxes: [", i)
    g = lambda r, k: (re.search(r"\b%s: `([^`]*)`" % k, r) or [None, ""])[1]
    for r in re.split(r"\n  \{", src[i:j])[1:]:
        yield {k: g(r, k) for k in ("Title", "Issue", "Publisher", "Year", "Volume", "Key", "Key_Reason", "Box",
                                    "Pub_Date", "Condition", "Signed", "Signed_By", "Entry")}


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    exp = openpyxl.load_workbook(os.path.expanduser(sys.argv[1]), read_only=True).worksheets[0]
    have = {}
    for r in list(exp.iter_rows(values_only=True))[1:]:
        if not r or not r[1]:
            continue
        yrs = re.search(r"\((\d{4})\s*-\s*(\d{4}|Present)?\)", str(r[1]), re.I)
        lo = int(yrs.group(1)) if yrs else None
        hi = (dt.date.today().year if (yrs and (yrs.group(2) or "").lower() in ("present", "")) else int(yrs.group(2))) if yrs else None
        iss = re.search(r"#\s*([\d.]+)", str(r[2] or ""))
        have.setdefault((tkey(r[1]), inum(iss.group(1) if iss else "")), []).append((lo, hi))

    def already(c):
        spans = have.get((tkey(c["Title"]), inum(c["Issue"])))
        if not spans:
            return False
        y = int(c["Year"][:4]) if c["Year"][:4].isdigit() else None
        return y is None or any(lo is None or lo - 1 <= y <= (hi or lo) + 1 for lo, hi in spans)

    out, seen, skipped = [], set(), 0
    for c in inventory():
        is_key = c["Key"].strip().upper() == "YES"
        is_cc = bool(re.fullmatch(r"CC\d+", c["Box"].strip(), re.I))
        if not (c["Title"] and (is_key or is_cc)):
            continue
        k = (tkey(c["Title"]), inum(c["Issue"]), c["Year"][:4])
        if k in seen:
            continue                      # one row per book; LoCG tracks the issue, not each copy
        seen.add(k)
        if already(c):
            skipped += 1; continue
        pd = c["Pub_Date"]
        date = (pd[:8] + ("01" if pd.endswith("-00") else pd[8:10])) if re.match(r"\d{4}-\d{2}-\d{2}", pd) else \
               (f"{c['Year'][:4]}-01-01" if c["Year"][:4].isdigit() else "")
        pub = next((v for k2, v in PUB.items() if c["Publisher"].lower().startswith(k2)), c["Publisher"])
        iss = str(c["Issue"]).lstrip("#").strip()
        notes = "; ".join(x for x in [
            f"KEY: {c['Key_Reason']}" if is_key and c["Key_Reason"] else ("KEY" if is_key else ""),
            "cover-buy (CC box)" if is_cc else "",
            f"Signed by {c['Signed_By']}" if c["Signed"].upper().startswith("Y") and c["Signed_By"] else "",
            f"Box {c['Box']}" + (f" · entry #{c['Entry']}" if c["Entry"] else "")] if x)
        tags = ",".join(t for t in ["key" if is_key else "", "cover-buy" if is_cc else "",
                                    "signed" if c["Signed"].upper().startswith("Y") else ""] if t)
        out.append([pub, c["Title"], f"{c['Title']} #{iss}", date, 1, 0, 0, None, "Print", None, None,
                    c["Condition"] or None, notes, tags])

    out.sort(key=lambda r: (r[0], r[1].lower(), float(inum(r[2].split("#")[-1])) if inum(r[2].split("#")[-1]).replace(".", "").isdigit() else 0))
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "Comics"
    ws.append(HEAD)
    for r in out:
        ws.append(r)
    name = f"locg_import_keys_cc_{dt.date.today():%d%m}.xlsx"
    wb.save(os.path.join(ROOT, name))
    print(f"{len(out)} books to import ({sum('key' in r[13] for r in out)} keys, {sum('cover-buy' in r[13] for r in out)} CC)"
          f" · {skipped} skipped (already on LoCG) -> {name}")


if __name__ == "__main__":
    main()
