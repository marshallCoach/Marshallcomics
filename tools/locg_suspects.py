#!/usr/bin/env python3
"""LoCG 'Not Found' -> data suspects (Nov 30 2026).

League of Comic Geeks couldn't match 360 books from the keys + CC import. Most are LoCG
naming differences, but a miss can also mean OUR row is wrong (bad year, wrong volume,
odd issue number, a title that isn't the series name). This cross-checks every miss
against the inventory and writes artifacts/comics-inventory/public/locg_suspects.json,
which Data Fix shows as '🔎 LoCG couldn't find these'.

    python3 tools/locg_suspects.py [tools/locg_notfound_1130.json]

kind = data    : at least one real data signal (listed in 'reasons')
       naming  : no data signal; the title/date format is the likely cause
       lookup  : nothing wrong found on our side - try LoCG's search by hand
Read-only on the inventory: it never writes the xlsx or covers.
"""
import collections, json, os, re, statistics, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts")
ERA = os.path.join(ROOT, "artifacts/comics-inventory/public/cover_era.json")
OUT = os.path.join(ROOT, "artifacts/comics-inventory/public/locg_suspects.json")


def inum(s):
    s = str(s or "").strip().lstrip("#")
    try:
        f = float(s); return str(int(f)) if f == int(f) else s
    except ValueError:
        return s


def nkey(t):
    t = re.sub(r"^the\s+", "", str(t or "").lower().strip())
    return re.sub(r"[^a-z0-9]", "", t.replace("&", "and"))


def yr(v):
    m = re.search(r"\b(19|20)\d{2}\b", str(v or ""))
    return int(m.group(0)) if m else None


def rows():
    src = open(DATA, encoding="utf-8").read()
    i = src.index("\n  comics: ["); j = src.index("\n  boxes: [", i)
    g = lambda r, k: (re.search(r"\b%s: `([^`]*)`" % k, r) or [None, ""])[1]
    for r in re.split(r"\n  \{", src[i:j])[1:]:
        yield {k: g(r, k) for k in ("Title", "Issue", "Year", "Volume", "Box", "Pub_Date", "Key", "Entry")}


def reasons_for(item, c, run_years, era, names_by_key):
    """Pure-ish: the data signals for one LoCG miss matched to inventory row c."""
    out = []
    t, iss = c["Title"], inum(c["Issue"])
    y = yr(c["Year"]); vol = c["Volume"] or "1"
    if re.search(r"⚠|NOT IN COLLECTION|DUPLICATE|\(variant\)|verify", t, re.I):
        out.append("Title holds a note, not just the series name")
    if "#" in t:
        out.append("Title contains an issue number")
    if not re.fullmatch(r"\d{1,4}", iss):
        out.append(f"Issue '{iss}' is not a plain number (LoCG lists point/odd issues differently)")
    ys = [x for x in run_years.get((t, vol), []) if x]
    if y and len(ys) >= 3:
        med = statistics.median(ys)
        if abs(y - med) > 6:
            out.append(f"Vol {vol} mixes eras: this copy {y}, most of the run ~{int(med)} - one side has the wrong Volume or Year")
    py = yr(c["Pub_Date"])
    if y and py and abs(py - y) > 1:
        out.append(f"Pub date {c['Pub_Date']} disagrees with Year {y}")
    e = era.get((t, iss, vol))
    if e:
        out.append(f"Cover is from {e['cy']} but the sheet says {e['ry']} ({e['bucket']})")
    others = [n for n in names_by_key.get(nkey(t), []) if n != t]
    if others:
        out.append("Same series also filed as: " + ", ".join(sorted(others)[:3]))
    return out


def naming_for(item):
    t = item["title"]; out = []
    if re.search(r" [—–-] ", t):
        out.append("Dash subtitle - LoCG usually uses ':' or drops it")
    if "/" in t or " and " in t.lower() or "&" in t or "+" in t:
        out.append("Team-up title - LoCG may order or join the names differently")
    if item["date"].endswith("-01-01"):
        out.append("Release date is a Jan 1 placeholder (no exact pub date)")
    if re.search(r"Giant-Size|Annual|Special|80-Page|FCBD|Free Comic Book Day", t, re.I):
        out.append("Special/annual - LoCG files these under their own series name")
    return out


def main():
    src = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "tools/locg_notfound_1130.json")
    miss = json.load(open(src, encoding="utf-8"))
    inv = list(rows())
    by_ti = collections.defaultdict(list)
    run_years = collections.defaultdict(list)
    names_by_key = collections.defaultdict(set)
    for c in inv:
        by_ti[(c["Title"], inum(c["Issue"]))].append(c)
        run_years[(c["Title"], c["Volume"] or "1")].append(yr(c["Year"]))
        names_by_key[nkey(c["Title"])].add(c["Title"])
    era = {}
    if os.path.exists(ERA):
        for x in json.load(open(ERA, encoding="utf-8")).get("items", []):
            era[(x["t"], x["iss"], x["vol"])] = x
    out, kinds = [], collections.Counter()
    for m in miss:
        cands = by_ti.get((m["title"], inum(m["issue"])), [])
        ly = yr(m["date"])
        c = next((r for r in cands if ly and yr(r["Year"]) and abs(yr(r["Year"]) - ly) <= 1), cands[0] if cands else None)
        if not c:
            kinds["not in inventory"] += 1
            out.append({**m, "kind": "gone", "reasons": ["No longer in the inventory under this title/issue (renamed or removed since the import)"]})
            continue
        data = reasons_for(m, c, run_years, era, names_by_key)
        name = naming_for(m)
        kind = "data" if data else "naming" if name else "lookup"
        kinds[kind] += 1
        out.append({**m, "kind": kind, "reasons": data + name, "vol": c["Volume"] or "1", "year": c["Year"],
                    "box": c["Box"], "entry": c["Entry"], "key": c["Key"].upper() == "YES"})
    order = {"data": 0, "naming": 1, "lookup": 2, "gone": 3}
    out.sort(key=lambda x: (order[x["kind"]], -len(x["reasons"]), x["title"]))
    json.dump({"source": os.path.basename(src), "counts": dict(kinds), "items": out}, open(OUT, "w", encoding="utf-8"), indent=1, ensure_ascii=False)
    print(f"{len(miss)} LoCG misses: " + ", ".join(f"{k} {v}" for k, v in kinds.most_common()))
    for x in [x for x in out if x["kind"] == "data"][:25]:
        print(f"  {x['title'][:40]:40} #{x['issue']:6} {x.get('year',''):5}  " + " | ".join(x["reasons"][:2]))
    print(f"WROTE {os.path.relpath(OUT, ROOT)}")


if __name__ == "__main__":
    main()
