#!/usr/bin/env python3
"""tools/volume_doubles.py - READ-ONLY scan (Dec 29, Robert): inside each Title + Volume, flag for Box Day
  DOUBLE  two (or more) rows of the same issue while a neighbouring number is missing - e.g. #3 #4 #5 #5 #7: is the
          second #5 a real 2nd copy or a mis-numbered #6?
  YEAR    an issue whose year sits far outside its volume's run (3+ years from both neighbours) - wrong year or wrong volume?
CC (cover) boxes are never duplicates (CLAUDE.md) - their rows are left out of the DOUBLE check.
    python3 tools/volume_doubles.py            # prints counts + writes volume_doubles_1229.json
    python3 tools/volume_doubles.py --boxday   # also appends the new lines to BOX_DAY.md (each names its box)
"""
import collections, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def rows():
    t = open(os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts"), encoding="utf-8").read()
    a, b = t.find("comics: ["), t.find("\n  ],\n  boxes")
    for r in t[a:b].split("\n  {")[1:]:
        if "Pub_Date:" not in r:
            continue
        yield {k: (m.group(1) if m else "") for k in ("Title", "Issue", "Box", "Volume", "Year", "Entry", "Seller_Notes")
               for m in [re.search(k + r": `([^`]*)`", r)]}


def main():
    runs = collections.defaultdict(list)
    for c in rows():
        iss = c["Issue"].lstrip("#")
        if not re.fullmatch(r"\d+", iss) or not c["Title"]:
            continue
        runs[(c["Title"], c["Volume"] or "1")].append({**c, "n": int(iss)})
    out = []
    for (title, vol), cs in runs.items():
        have = {c["n"] for c in cs}
        byn = collections.defaultdict(list)
        for c in cs:
            if not c["Box"].upper().startswith("CC") and not c["Box"].upper().startswith("UNKNOWN"):
                byn[c["n"]].append(c)
        for n, same in byn.items():
            if len(same) < 2:
                continue
            gaps = [m for m in (n - 1, n + 1) if m > 0 and m not in have and min(have) < m < max(have)]
            if not gaps:
                continue        # a real 2nd copy is likely when the run around it is complete
            if any(re.search(r"variant|cover [a-h]\b|2nd copy|second copy|1:\d+|signed|duplicate", x["Seller_Notes"], re.I) for x in same):
                continue        # the notes already say it is a known variant / 2nd copy
            for c in same[1:]:
                out.append({"kind": "DOUBLE", "title": title, "vol": vol, "issue": n, "box": c["Box"], "entry": c["Entry"],
                            "year": c["Year"][:4], "text": f"**{title} #{n}** (Vol {vol}) - box {c['Box']}, entry #{c['Entry']} - "
                            f"{len(same)} copies of #{n} but no #{'/#'.join(map(str, gaps))} in the run: real 2nd copy, or is one of them #{gaps[0]}? <!-- vd:{c['Entry']} -->"})
        # YEAR: issue numbers rise with time inside a volume - flag a year outside the years of the nearest issue below and
        # above it (+-1 year), when both neighbours agree with each other (they are within 3 years)
        ys = sorted(((c["n"], int(c["Year"][:4]), c) for c in cs if c["Year"][:4].isdigit()), key=lambda x: (x[0], x[1]))
        for i, (n, y, c) in enumerate(ys):
            lo = next((yy for nn, yy, _ in reversed(ys[:i]) if nn < n), None)
            hi = next((yy for nn, yy, _ in ys[i + 1:] if nn > n), None)
            if lo is None or hi is None or hi - lo > 3 or lo > hi:
                continue
            if lo - 1 <= y <= hi + 1:
                continue
            out.append({"kind": "YEAR", "title": title, "vol": vol, "issue": n, "box": c["Box"], "entry": c["Entry"], "year": str(y),
                        "text": f"**{title} #{n}** (Vol {vol}) - box {c['Box']}, entry #{c['Entry']} - year {y}, but the issues either side "
                        f"are {lo}-{hi}: wrong year, or another volume? Read the indicia. <!-- vd:{c['Entry']} -->"})
    json.dump(out, open(os.path.join(ROOT, "volume_doubles_1229.json"), "w"), indent=1, ensure_ascii=False)
    k = collections.Counter(x["kind"] for x in out)
    print(f"DOUBLE (2 copies + a missing neighbour): {k['DOUBLE']}   YEAR (far off its volume): {k['YEAR']}")
    for x in out[:12]:
        print("  ", x["kind"], re.sub(r"\*\*|<!--.*?-->", "", x["text"])[:150])
    if "--boxday" in sys.argv:
        p = os.path.join(ROOT, "BOX_DAY.md"); md = open(p, encoding="utf-8").read()
        new = [x for x in out if x["entry"] and f"vd:{x['entry']}" not in md]
        if new:
            md += "\n\n## Dec 29 - doubles and year clashes inside a volume (tools/volume_doubles.py)\n"
            md += "".join(f"- [ ] {x['text']}\n" for x in sorted(new, key=lambda x: (x['box'], x['title'], x['issue'])))
            open(p, "w", encoding="utf-8").write(md)
        print(f"BOX_DAY.md: +{len(new)} lines")


if __name__ == "__main__":
    main()
