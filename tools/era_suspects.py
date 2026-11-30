#!/usr/bin/env python3
"""Impossible-year finder (Nov 30 2026) - rows like World's Finest #5 '1942' written by Paul Levitz.

Three independent signals, all computed from the inventory itself (nothing looked up):
  creator   the row's Year is 8+ years before the writer's career on the sheet
            (writer's 5th-percentile year over 10+ books) - e.g. Levitz credited in 1942
  newbox    a pre-2023 Year on a book in a new-pull box (101 DC / 102 Marvel / 103 Other / CC5)
  run       the Year is 7+ years from the median of its own title + volume (3+ other issues)

A row is listed when at least one signal fires; 2+ signals = strong. Writes
artifacts/comics-inventory/public/era_suspects.json for Data Fix. Read-only on the xlsx.

    python3 tools/era_suspects.py
"""
import collections, json, os, re, statistics

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts")
OUT = os.path.join(ROOT, "artifacts/comics-inventory/public/era_suspects.json")
NEW_BOXES = {"101", "102", "103", "CC5"}


def yr(v):
    m = re.search(r"\b(19[3-9]\d|20[0-3]\d)\b", str(v or ""))
    return int(m.group(0)) if m else None


def writers(s):
    return [w.strip() for w in re.split(r",|&|\band\b|/", str(s or "")) if w.strip() and not re.search(r"various|unknown|n/a", w, re.I)]


def pct(vals, p):
    v = sorted(vals)
    return v[max(0, min(len(v) - 1, int(round(p * (len(v) - 1)))))]


def rows():
    src = open(DATA, encoding="utf-8").read()
    i = src.index("\n  comics: ["); j = src.index("\n  boxes: [", i)
    g = lambda r, k: (re.search(r"\b%s: `([^`]*)`" % k, r) or [None, ""])[1]
    for r in re.split(r"\n  \{", src[i:j])[1:]:
        yield {k: g(r, k) for k in ("Title", "Issue", "Year", "Volume", "Box", "Writer", "Value_NM", "Key", "Entry", "Pub_Date")}


def signals(c, career, runs):
    """Pure: the list of reasons this row's Year looks impossible."""
    y = yr(c["Year"]); out = []
    if not y:
        return out
    for w in writers(c["Writer"]):
        lo = career.get(w)
        if lo and y < lo - 8:
            out.append(("creator", f"{w} wrote for the sheet from ~{lo}; this says {y}"))
            break
    if c["Box"].strip().upper() in NEW_BOXES and y < 2023:
        out.append(("newbox", f"In Box {c['Box']} (new weekly pulls) but dated {y}"))
    others = [x for x in runs.get((c["Title"], c["Volume"] or "1"), []) if x]
    if len(others) >= 4:
        med = statistics.median(others)
        if abs(y - med) >= 7:
            out.append(("run", f"Rest of {c['Title']} Vol {c['Volume'] or '1'} is ~{int(med)}; this says {y}"))
    return out


def main():
    inv = list(rows())
    by_writer = collections.defaultdict(list)
    runs = collections.defaultdict(list)
    for c in inv:
        y = yr(c["Year"])
        if not y:
            continue
        for w in writers(c["Writer"]):
            by_writer[w].append(y)
        runs[(c["Title"], c["Volume"] or "1")].append(y)
    career = {w: pct(ys, 0.05) for w, ys in by_writer.items() if len(ys) >= 10}
    out = []
    for c in inv:
        sig = signals(c, career, runs)
        if sig:
            out.append({"title": c["Title"], "issue": c["Issue"], "year": c["Year"], "vol": c["Volume"] or "1", "box": c["Box"],
                        "writer": c["Writer"], "entry": c["Entry"], "key": c["Key"].upper() == "YES", "value": c["Value_NM"],
                        "kinds": [k for k, _ in sig], "reasons": [r for _, r in sig]})
    out.sort(key=lambda x: (-len(x["kinds"]), x["title"], x["vol"], float(re.sub(r"[^\d.]", "", x["issue"]) or 0)))
    n = collections.Counter(k for x in out for k in x["kinds"])
    strong = [x for x in out if len(x["kinds"]) >= 2]
    groups = collections.Counter((x["title"], x["vol"], x["box"]) for x in out)
    json.dump({"counts": {"rows": len(out), "strong": len(strong), **n}, "items": out}, open(OUT, "w", encoding="utf-8"), indent=1, ensure_ascii=False)
    print(f"Rows with an impossible-looking Year: {len(out)} of {len(inv)}  (2+ signals: {len(strong)})")
    print(f"  creator-era {n['creator']} · new-pull box {n['newbox']} · run mix {n['run']}")
    print(f"  in {len(groups)} title/volume/box groups; biggest:")
    for (t, v, b), k in groups.most_common(15):
        ex = next(x for x in out if (x["title"], x["vol"], x["box"]) == (t, v, b))
        print(f"   {k:3}  {t[:36]:36} v{v:3} box {b[:8]:8} e.g. #{ex['issue']} {ex['year']} - {ex['reasons'][0][:70]}")
    print(f"WROTE {os.path.relpath(OUT, ROOT)}")


if __name__ == "__main__":
    main()
