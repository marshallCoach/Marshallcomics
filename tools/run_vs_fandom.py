#!/usr/bin/env python3
"""tools/run_vs_fandom.py - READ-ONLY (Dec 29, Robert: "I should have all of these books"): Fandom's full issue list for one
series volume vs the sheet. Counts the sheet's copies under the RIGHT volume and lists issue numbers of that title +
era sitting under ANOTHER volume (mis-filed), so a Box Day hunt can name what is really missing.
    python3 tools/run_vs_fandom.py "Avengers" 8 [marvel|dc]
"""
import json, re, sys, urllib.parse, urllib.request

ROOT = __import__("os").path.dirname(__import__("os").path.dirname(__import__("os").path.abspath(__file__)))
UA = {"User-Agent": "Mozilla/5.0 (comic catalogue script)"}


def fandom_issues(title, vol, wiki):
    q = urllib.parse.urlencode(dict(action="query", list="allpages", apprefix=f"{title} Vol {vol} ", aplimit=500, format="json"))
    d = json.load(urllib.request.urlopen(urllib.request.Request(f"https://{wiki}.fandom.com/api.php?{q}", headers=UA), timeout=30))
    pre = f"{title} Vol {vol} "
    return [p["title"][len(pre):] for p in d["query"]["allpages"] if re.fullmatch(r"[\d.]+(\.?NOW|\.HU|\.INH)?", p["title"][len(pre):])]


def year_span(title, vol, wiki, first, last):
    ys = []
    for n in (first, last):
        q = urllib.parse.urlencode(dict(action="query", prop="revisions", rvprop="content", rvslots="main", redirects=1, format="json", titles=f"{title} Vol {vol} {n}"))
        d = json.load(urllib.request.urlopen(urllib.request.Request(f"https://{wiki}.fandom.com/api.php?{q}", headers=UA), timeout=30))
        w = (next(iter(d["query"]["pages"].values())).get("revisions") or [{}])[0].get("slots", {}).get("main", {}).get("*", "")
        m = re.search(r"\|\s*Year\s*=\s*(\d{4})", w)
        if m:
            ys.append(int(m.group(1)))
    return (min(ys), max(ys)) if ys else (0, 9999)


def main():
    title, vol = sys.argv[1], sys.argv[2]
    wiki = sys.argv[3] if len(sys.argv) > 3 else "marvel"
    key = lambda s: float(re.sub(r"[^\d.]", "", s) or 0)
    iss = sorted(set(fandom_issues(title, vol, wiki)), key=key)
    y0, y1 = year_span(title, vol, wiki, iss[0], iss[-1])
    t = open(f"{ROOT}/artifacts/comics-inventory/src/data/data3.ts", encoding="utf-8").read()
    a, b = t.find("comics: ["), t.find("\n  ],\n  boxes")
    own, elsewhere = {}, {}
    for r in t[a:b].split("\n  {")[1:]:
        if "Pub_Date:" not in r:
            continue
        f = lambda k: (re.search(k + r": `([^`]*)`", r) or [None, ""])[1]
        if f("Title") != title:
            continue
        n, v, y = f("Issue").lstrip("#"), f("Volume") or "1", f("Year")[:4]
        if v == str(vol):
            own.setdefault(n, []).append(f("Box"))
        elif y.isdigit() and y0 - 1 <= int(y) <= y1 + 1 and n in iss:
            elsewhere.setdefault(n, []).append(f"Vol {v} {y} box {f('Box')}")
    missing = [n for n in iss if n not in own]
    print(f"{title} Vol {vol} ({y0}-{y1}) on Fandom: {len(iss)} issues · in the sheet under Vol {vol}: {len([n for n in iss if n in own])}")
    print(f"missing under Vol {vol}: {len(missing)} -> " + ", ".join("#" + n for n in missing))
    if elsewhere:
        print(f"of those, filed under another volume (same era): " + "; ".join(f"#{n} ({', '.join(v)})" for n, v in sorted(elsewhere.items(), key=lambda kv: key(kv[0])) if n in missing))
    print("boxes holding this run: " + ", ".join(sorted({b for bs in own.values() for b in bs})))
    json.dump({"title": title, "vol": vol, "years": [y0, y1], "fandom": iss, "own": own, "missing": missing, "elsewhere": elsewhere},
              open(f"{ROOT}/run_check_{re.sub(r'[^A-Za-z0-9]+', '_', title)}_v{vol}.json", "w"), indent=1)


if __name__ == "__main__":
    main()
