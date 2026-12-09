#!/usr/bin/env python3
"""tools/arc_source_check.py -- READ-ONLY (Dec 9): is each book's Story Arc from ITS OWN volume?

The arc columns were filled from a Fandom page (Arc Source). Since then the Dec 8-9 research fixed many Years and
Volumes, so an arc can now point at another volume's page (e.g. Uncanny X-Force Vol 1 #13 holding an arc read from
"Uncanny_X-Force_Vol_2_13"). This lists every book whose Arc Source names a different volume or issue than the row.
Reads the generated data3.ts (what the site shows). Writes arc_source_mismatch.csv. Changes nothing.

    python3 tools/arc_source_check.py
"""
import csv, os, re, urllib.parse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts")
OUT = os.path.join(ROOT, "arc_source_mismatch.csv")
FV = re.compile(r"\b([A-Za-z_]+): `((?:[^`\\]|\\.)*)`")


def main():
    text = open(DATA, encoding="utf-8").read()
    out, checked = [], 0
    for rec in text.split("\n  {")[1:]:
        d = dict(FV.findall(rec))
        src, arc = d.get("Arc_Source", ""), d.get("Story_Arc", "")
        if not d.get("Entry") or not arc or "fandom.com/wiki/" not in src:
            continue
        page = urllib.parse.unquote(src.split("/wiki/", 1)[1]).split("?")[0].split("#")[0]
        m = re.match(r"^(.+?)_Vol_(\d+)_(.+)$", page)
        if not m:
            continue
        checked += 1
        vol, iss = d.get("Volume") or "1", d.get("Issue", "").lstrip("#")
        if m.group(2) != vol or m.group(3).lstrip("0") != iss.lstrip("0"):
            out.append({"entry": d["Entry"], "title": d.get("Title", ""), "issue": iss, "volume": vol, "year": d.get("Year", ""),
                        "box": d.get("Box", ""), "story_arc": arc, "arc_source": src,
                        "source_vol": m.group(2), "source_issue": m.group(3)})
    with open(OUT, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(out[0]) if out else ["entry"]); w.writeheader(); w.writerows(out)
    print(f"arc sources checked: {checked}   from ANOTHER volume/issue: {len(out)}  -> {os.path.basename(OUT)}")
    for r in out[:15]:
        print(f"  {r['title']} #{r['issue']} Vol {r['volume']} ({r['year']}): arc '{r['story_arc'][:30]}' read from Vol {r['source_vol']} #{r['source_issue']}")


if __name__ == "__main__":
    main()
