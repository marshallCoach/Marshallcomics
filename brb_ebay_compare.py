#!/usr/bin/env python3
"""brb_ebay_compare.py -- READ-ONLY: what did the title-checked eBay re-pull (Dec 4) change?

Compares the backup taken before the re-pull with the re-pulled file, book by book (median sold $):
counts of books that went down / up / stayed, the biggest drops and rises, and a few named checks
(Absolute Superman #19 was the $70-vs-$9 case). Writes nothing.

    python3 brb_ebay_compare.py
    python3 brb_ebay_compare.py --old ebay_pricing_results_pre_titlecheck_1204.json --new ebay_pricing_results.json
"""
import argparse, json, os

ROOT = os.path.dirname(os.path.abspath(__file__))
WATCH = [("Absolute Superman", "19"), ("Absolute Batman", "19"), ("Absolute Batman", "6"), ("Absolute Martian Manhunter", "1"),
         ("Absolute Wonder Woman", "20"), ("The Immortal Hulk", "1"), ("Uncanny X-Men", "142"), ("The Flash", "197")]


def med(e):
    if not e:
        return None
    v = e.get("median") or e.get("avg")
    try:
        return float(v) if v else None
    except (TypeError, ValueError):
        return None


def norm_issue(i):
    s = str(i).strip().lstrip("#")
    return s[:-2] if s.endswith(".0") else s


def show(k):
    t, _, i = k.partition("|||")
    return f"{t} #{norm_issue(i)}"[:44]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--old", default=os.path.join(ROOT, "ebay_pricing_results_pre_titlecheck_1204.json"))
    ap.add_argument("--new", default=os.path.join(ROOT, "ebay_pricing_results.json"))
    a = ap.parse_args()
    old, new = json.load(open(a.old)), json.load(open(a.new))

    rows = []
    for k, e in new.items():
        # --from-xlsx runs record what the SHEET showed before (Dec 4) - compare against that
        xb = (e or {}).get("xlsx_median_before")
        o, n = (float(xb) if xb else med(old.get(k))), med(e)
        if o is None and n is None:
            continue
        rows.append((k, o, n, (e or {}).get("count") or 0))
    same = [r for r in rows if r[1] and r[2] and abs(r[2] - r[1]) <= max(1.0, 0.10 * r[1])]
    down = [r for r in rows if r[1] and r[2] and r[2] < r[1] and r not in same]
    up = [r for r in rows if r[1] and r[2] and r[2] > r[1] and r not in same]
    lost = [r for r in rows if r[1] and not r[2]]
    gained = [r for r in rows if r[2] and not r[1]]
    tot = lambda rs, i: sum(r[i] or 0 for r in rs)

    print(f"OLD {os.path.basename(a.old)}  ->  NEW {os.path.basename(a.new)}")
    print(f"  books compared        : {len(rows):,}")
    print(f"  about the same (±10%) : {len(same):,}")
    print(f"  went DOWN             : {len(down):,}   (${tot(down, 1):,.0f} -> ${tot(down, 2):,.0f})")
    print(f"  went UP               : {len(up):,}   (${tot(up, 1):,.0f} -> ${tot(up, 2):,.0f})")
    print(f"  no comps any more     : {len(lost):,}   (every old sale failed the title check)")
    print(f"  newly priced          : {len(gained):,}")

    print("\n  Biggest DROPS (old -> new median, comps now):")
    for k, o, n, c in sorted(down, key=lambda r: r[2] - r[1])[:15]:
        print(f"    {show(k):<45} ${o:>8.2f} -> ${n:>7.2f}  ({c})")
    print("\n  Biggest RISES (worth a look - a real key, or a new wrong match?):")
    for k, o, n, c in sorted(up, key=lambda r: r[1] - r[2])[:10]:
        print(f"    {show(k):<45} ${o:>8.2f} -> ${n:>7.2f}  ({c})")
    if lost:
        print("\n  Lost all comps (top 10 by old price):")
        for k, o, n, c in sorted(lost, key=lambda r: -r[1])[:10]:
            print(f"    {show(k):<45} ${o:>8.2f} -> none")

    print("\n  Named checks:")
    idx = {}
    for k in set(old) | set(new):
        t, _, i = k.partition("|||")
        idx[(t.lower(), norm_issue(i))] = k
    for t, i in WATCH:
        k = idx.get((t.lower(), i))
        if not k:
            print(f"    {t} #{i:<6} not in either file"); continue
        o, n = med(old.get(k)), med(new.get(k))
        f = lambda v: f"${v:.2f}" if v else "none"
        print(f"    {t} #{i:<6} {f(o):>9} -> {f(n):>9}   new comps: {(new.get(k) or {}).get('prices')}")
    print("\nREPORT ONLY - nothing written.")


if __name__ == "__main__":
    main()
