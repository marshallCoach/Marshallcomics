#!/usr/bin/env python3
"""
tools/transcription_suspects.py -- READ-ONLY (Nov 29): find issue numbers that look like typos.

For every title + volume run, find a GAP (issue N missing inside the run) where another book
of the same run carries a number that is one keystroke away from N:
    swapped digits (21 <-> 12), one digit wrong (16 vs 18), one digit extra/missing (6 vs 66 / 60),
    or a second copy of a neighbouring issue (two #5s, no #6).
Evidence that it was typed in the same sitting raises confidence:
    ENTRY   the suspect's '#' entry number sits between its run-neighbours' entries
    DATE    it was added on the same day as its run-neighbours
    OUTLIER the suspect sits outside the run (e.g. #60 in a #1-#12 run) - nothing else explains it
Writes transcription_suspects.csv (repo root). Never touches the xlsx.
    python3 tools/transcription_suspects.py
"""
import collections, csv, json, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA3 = os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts")
CC_OR_STATUS = re.compile(r"^(CC\d+|AT |UNKNOWN|DUPLICATE)", re.I)


def records():
    s = open(DATA3, encoding="utf-8").read()
    s = s[s.index("  comics: ["):s.index("  boxes: [")]
    return [dict(re.findall(r"(\w+): `([^`]*)`", r)) for r in re.split(r"\n  \{", s)[1:]]


def one_key_away(a, b):
    """a, b digit strings. True when b could be a single slip typing a (or vice versa)."""
    if a == b:
        return None
    if len(a) == len(b):
        diff = [i for i in range(len(a)) if a[i] != b[i]]
        if len(diff) == 1:
            return "one digit different"
        if len(diff) == 2 and diff[1] == diff[0] + 1 and a[diff[0]] == b[diff[1]] and a[diff[1]] == b[diff[0]]:
            return "digits swapped"
        return None
    lo, hi = (a, b) if len(a) < len(b) else (b, a)
    if len(hi) - len(lo) != 1:
        return None
    for i in range(len(hi)):
        if hi[:i] + hi[i + 1:] == lo:
            return "extra digit" if hi == b else "missing digit"
    return None


def main():
    recs = records()
    runs = collections.defaultdict(list)
    for d in recs:
        iss = (d.get("Issue") or "").lstrip("#").strip()
        if not re.fullmatch(r"\d+", iss):
            continue
        runs[(d.get("Title", "").strip(), (d.get("Volume") or "1").strip())].append((int(iss), d))
    out = []
    for (title, vol), items in runs.items():
        nums = sorted({n for n, _ in items})
        if len(nums) < 4:
            continue
        # the dense core of the run: drop numbers far from their nearest neighbour
        core = [n for i, n in enumerate(nums)
                if min([abs(n - nums[j]) for j in (i - 1, i + 1) if 0 <= j < len(nums)] or [999]) <= 3]
        if len(core) < 3:
            continue
        lo, hi = min(core), max(core)
        gaps = [n for n in range(lo, hi + 1) if n not in set(nums)]
        if not gaps:
            continue
        copies = collections.Counter(n for n, _ in items)
        for g in gaps:
            nb = [d for n, d in items if n in (g - 1, g + 1)]
            nb_entries = sorted(int(d["Entry"]) for d in nb if (d.get("Entry") or "").isdigit())
            nb_dates = {d.get("Date_Added") for d in nb if d.get("Date_Added")}
            best = None
            for n, d in items:
                if n == 1 or CC_OR_STATUS.match(d.get("Box", "") or "") and copies[n] > 1:
                    continue                         # a lone #1 / an intentional CC copy is normal
                kind = one_key_away(str(g), str(n))
                if not kind:
                    continue
                if n in (g - 1, g + 1) and copies[n] == 1:
                    continue                         # it IS the gap's neighbour, nothing else to explain
                others = [x for x in nb if x is not d]
                nb_entries = sorted(int(x["Entry"]) for x in others if (x.get("Entry") or "").isdigit())
                nb_dates = {x.get("Date_Added") for x in others if x.get("Date_Added")}
                if not others:
                    continue                         # the gap has no other neighbour to anchor to
                outlier = not any(abs(n - m) <= 3 for m in nums if m != n)
                dup = copies[n] > 1
                if not (outlier or dup):
                    continue                         # n is a real issue in the run - not a slip
                e = int(d["Entry"]) if (d.get("Entry") or "").isdigit() else None
                adjacent = e is not None and any(abs(e - x) <= 2 for x in nb_entries)
                same_day = bool(d.get("Date_Added")) and d.get("Date_Added") in nb_dates
                ev, score = [], 0
                if outlier:
                    ev.append(f"#{n} has no neighbours (run #{lo}-#{hi})"); score += 2
                if dup:
                    ev.append(f"#{n} owned {copies[n]}x"); score += 1
                if adjacent:
                    ev.append(f"entry #{e} typed right next to #{g - 1}/#{g + 1} (entries {', '.join('#' + str(x) for x in nb_entries)})"); score += 3
                if same_day:
                    ev.append(f"added {d['Date_Added'][:12]} with its neighbours"); score += 1
                if kind in ("digits swapped", "missing digit", "extra digit"):
                    score += 1
                if not adjacent and score < 4:
                    continue
                tier = "HIGH" if adjacent and score >= 5 else "MEDIUM"
                rec = {"tier": tier, "score": score, "title": title, "volume": vol, "missing": g,
                       "suspect_issue": n, "why": kind, "year": d.get("Year", ""), "box": d.get("Box", ""),
                       "entry": d.get("Entry", ""), "date_added": d.get("Date_Added", ""),
                       "issue_raw": d.get("Issue", ""), "publisher": d.get("Publisher", ""),
                       "evidence": " | ".join(ev), "run": f"#{lo}-#{hi}"}
                if not best or score > best["score"]:
                    best = rec
            if best:
                out.append(best)
    out.sort(key=lambda r: (-r["score"], r["title"], r["missing"]))
    path = os.path.join(ROOT, "transcription_suspects.csv")
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(out[0].keys()) if out else ["tier"])
        w.writeheader(); w.writerows(out)
    # page data: one card per suspect BOOK (its best guess first, other possible gaps listed)
    by_book = collections.OrderedDict()
    for r in out:
        k = (r["title"], r["volume"], r["entry"] or f"{r['suspect_issue']}|{r['box']}")
        if k not in by_book:
            by_book[k] = dict(r, alternatives=[])
        elif str(r["missing"]) not in by_book[k]["alternatives"] and r["missing"] != by_book[k]["missing"]:
            by_book[k]["alternatives"].append(str(r["missing"]))
    page = os.path.join(ROOT, "artifacts/comics-inventory/src/data/typoSuspects.json")
    json.dump(list(by_book.values()), open(page, "w", encoding="utf-8"), ensure_ascii=False, indent=0)
    c = collections.Counter(r["tier"] for r in out)
    print(f"runs checked: {sum(1 for v in runs.values() if len(v) >= 4)}   suspects: {len(out)}  "
          f"(HIGH {c['HIGH']}, MEDIUM {c['MEDIUM']}, LOW {c['LOW']})   -> {os.path.basename(path)}")
    for r in out[:40]:
        print(f"  {r['tier']:6} {r['title']} (Vol {r['volume']}, {r['run']}): missing #{r['missing']}, have #{r['suspect_issue']} "
              f"[{r['why']}] box {r['box'][:10]}  {r['evidence']}")


if __name__ == "__main__":
    main()
