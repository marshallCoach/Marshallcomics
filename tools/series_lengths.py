#!/usr/bin/env python3
"""Real issue lists from Fandom for short runs (Dec 14, Robert: "check every book with 12 or less issues
against its Fandom series page", e.g. Age of Apocalypse Vol 1 = #1-14, so the sheet's #20 / #26 can't be it).

For every Marvel / DC title + volume where the boxes hold 12 or fewer different issues, list the series'
issue pages on the wiki (Special:AllPages prefix "<Series> Vol N ") and record which numbers exist.
Writes artifacts/comics-inventory/public/series_lengths.json (read-only check: never touches the xlsx):
  { "Title|||Vol": { "page": "Age of Apocalypse Vol 1", "wiki": "marvel", "issues": [1..14], "max": 14,
                     "owned": [...], "not_in_series": ["20", "26"] } }
The Titles page uses it to show only real gaps and to flag owned issues the series never had.

Usage:  python3 tools/series_lengths.py            (all short runs; resumes, ~1 request per run)
        python3 tools/series_lengths.py --refresh  (re-ask the wiki for runs already checked)
"""
import json, os, re, sys, time, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts")
MAP = os.path.join(ROOT, "artifacts/comics-inventory/public/series_map.json")
OUT = os.path.join(ROOT, "artifacts/comics-inventory/public/series_lengths.json")
MAX_OWNED = 12
UA = {"User-Agent": "brb-series-lengths/1.0"}


def books():
    """Title / Issue / Volume / Publisher for every comic row (line-based: data3.ts is one field group per line)."""
    out, cur, in_comics = [], None, False
    for line in open(DATA, encoding="utf-8"):
        if line.startswith("  comics: ["): in_comics = True; continue
        if in_comics and re.match(r"^  [a-zA-Z_]+: \[", line): break
        if not in_comics: continue
        m = re.match(r"\s*Title: `([^`]*)`, Issue: `([^`]*)`", line)
        if m:
            cur = {"Title": m.group(1).strip(), "Issue": m.group(2).strip().lstrip("#"), "Volume": "1", "Publisher": ""}
            out.append(cur)
        if cur is None: continue
        for k in ("Volume", "Publisher"):
            v = re.search(rf"\b{k}: `([^`]*)`", line)
            if v and v.group(1).strip(): cur[k] = v.group(1).strip()
    return out


def wiki_issues(wiki, page):
    """Numbers of the issue pages '<page> N' on the wiki (None if the call fails)."""
    nums, cont = set(), ""
    for _ in range(5):
        q = {"action": "query", "list": "allpages", "apprefix": page + " ", "aplimit": "500", "format": "json"}
        if cont: q["apcontinue"] = cont
        url = f"https://{wiki}.fandom.com/api.php?" + urllib.parse.urlencode(q)
        try:
            j = json.load(urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=20))
        except Exception:
            return None
        for p in j.get("query", {}).get("allpages", []):
            rest = p["title"][len(page) + 1:]
            if re.fullmatch(r"\d+", rest): nums.add(int(rest))
        cont = j.get("continue", {}).get("apcontinue", "")
        if not cont: break
    return sorted(nums)


def main():
    refresh = "--refresh" in sys.argv
    smap = json.load(open(MAP)) if os.path.exists(MAP) else {}
    done = {} if refresh or not os.path.exists(OUT) else json.load(open(OUT))
    runs = {}
    for b in books():
        pub = b["Publisher"].lower()
        if pub not in ("marvel", "dc"): continue
        runs.setdefault((b["Title"], b["Volume"], pub), set()).add(b["Issue"])
    todo = [(t, v, p, iss) for (t, v, p), iss in runs.items() if len(iss) <= MAX_OWNED]
    print(f"{len(todo)} Marvel/DC runs with {MAX_OWNED} or fewer different issues")
    asked = found = 0
    for t, v, pub, iss in sorted(todo):
        key = f"{t}|||{v}"
        if key in done and not refresh: continue
        m = smap.get(key) or {}
        wiki = (m.get("wiki") or pub).lower()
        page = m.get("fandom") or f"{t} Vol {v}"
        nums = wiki_issues(wiki, page)
        if not nums and not m.get("fandom") and t.lower().startswith("the "):
            page = f"{t[4:]} Vol {v}"; nums = wiki_issues(wiki, page)
        asked += 1
        time.sleep(0.25)
        if not nums:
            done[key] = {"page": page, "wiki": wiki, "issues": [], "max": 0, "owned": sorted(iss), "not_found": True}
            continue
        found += 1
        owned = sorted(iss, key=lambda x: (not x.isdigit(), int(x) if x.isdigit() else 0, x))
        beyond = [i for i in owned if i.isdigit() and int(i) not in nums]
        done[key] = {"page": page, "wiki": wiki, "issues": nums, "max": max(nums), "owned": owned, "not_in_series": beyond}
        if asked % 50 == 0:
            json.dump(done, open(OUT, "w"), indent=0, ensure_ascii=False); print(f"  {asked} asked, {found} found")
    json.dump(done, open(OUT, "w"), indent=0, ensure_ascii=False)
    bad = {k: v for k, v in done.items() if v.get("not_in_series")}
    print(f"asked {asked} · on the wiki {sum(1 for v in done.values() if v.get('max'))} · not found {sum(1 for v in done.values() if v.get('not_found'))}")
    print(f"runs holding issue numbers the series never had: {len(bad)} ({sum(len(v['not_in_series']) for v in bad.values())} issues)")
    for k, v in list(bad.items())[:25]:
        print(f"  {k.replace('|||', ' Vol ')}: series #1-{v['max']} · sheet has {', '.join('#' + x for x in v['not_in_series'])}")


if __name__ == "__main__":
    main()
