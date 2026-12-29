#!/usr/bin/env python3
"""tools/full_sweep.py - READ-ONLY full sweep (Dec 29, Robert: "full sweep marvel and dc and image").

Every Marvel / DC book is checked against its OWN Fandom issue page (Title Vol <Volume> <Issue> - Title + Issue + VOLUME,
never title + issue alone), 50 pages per API call:
  PAGE    the page exists (else the title / volume / issue in the sheet may be wrong)
  YEAR    the page's year fits the book's year (+-1)   - else the volume (or year) is probably wrong -> Box Day
  ARC     the page's story names an arc + part that differs from the sheet's Story Arc -> y-gated fix list
Every Marvel / DC run (title + volume, 3+ books) is counted against Fandom's own issue list (report only - missing issues
become Box Day hunts only for runs Robert says he owns in full).
Image books are checked against imagecomics.com release pages (page exists + year fits; Image pages carry no arcs).
Writes full_sweep_1229.json + full_sweep_1229.csv + fix_full_sweep_arcs_1229.json. Never touches the xlsx.
    python3 tools/full_sweep.py            # resumable: pages already read are cached in .full_sweep_cache.json
"""
import csv, json, os, re, sys, time, urllib.parse, urllib.request
from collections import Counter, defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, ".full_sweep_cache.json")
UA = {"User-Agent": "Mozilla/5.0 (comic catalogue script)"}
WORDS = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
         "eleven": 11, "twelve": 12, "i": 1, "ii": 2, "iii": 3, "iv": 4, "v": 5, "vi": 6, "vii": 7, "viii": 8, "ix": 9, "x": 10}


def get(url, tries=3):
    for k in range(tries):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=40).read().decode("utf-8", "replace")
        except Exception:      # noqa: BLE001
            time.sleep(2 * (k + 1))
    return ""


def rows():
    t = open(os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts"), encoding="utf-8").read()
    a, b = t.find("comics: ["), t.find("\n  ],\n  boxes")
    keys = ("Title", "Issue", "Box", "Volume", "Year", "Entry", "Publisher", "Story_Arc", "Arc_Source", "Arc_Part")
    for r in t[a:b].split("\n  {")[1:]:
        if "Pub_Date:" in r:
            yield {k: (m.group(1) if m else "") for k in keys for m in [re.search(k + r": `([^`]*)`", r)]}


def wiki_of(pub):
    p = (pub or "").lower()
    return "marvel" if "marvel" in p else "dc" if (p.startswith("dc") or "dc comics" in p) else "image" if re.search(r"image|skybound", p) else ""


def field(w, k):
    m = re.search(r"\|\s*" + k + r"\s*=\s*([^\n]*)", w)
    v = m.group(1).strip() if m else ""
    return "" if v.startswith("|") else v


def arc_of(story):
    s = re.sub(r"\[\[|\]\]|''+|<[^>]+>", "", story).split("|")[-1].strip(' "“”')
    for rx in (r"^(.*?)\s*\(\s*Part\s+(\w+)\s*\)", r"^(.*?),?\s+Part\s+(\w+)\b", r"^(.*?):?\s+Chapter\s+(\w+)\b"):
        m = re.match(rx, s, re.I)
        if m and m.group(1).strip(" ,:-"):
            p = m.group(2).lower()
            p = str(WORDS.get(p, p)) if (p.isdigit() or p in WORDS) else ""
            return m.group(1).strip(" ,:-\"“”"), p
    return s, ""


def own_title(c):
    t = c["Title"]
    if wiki_of(c["Publisher"]) == "marvel":
        t = re.sub(r"^The ", "", t)
    return f"{t} Vol {c['Volume'] or '1'} {c['Issue'].lstrip('#')}"


def own_titles(c):
    """Both spellings of the book's own page - with and without a leading "The" (Dec 29, Robert: by default).
    Marvel usually drops it, DC usually keeps it, but not always: The Marvels (2021) is "The Marvels Vol 1"
    (Marvels Vol 1 = the 1994 series), DC's "The Deadman Vol 1" (2027) vs Deadman Vol 1 (1985)."""
    t = c["Title"]; tail = f" Vol {c['Volume'] or '1'} {c['Issue'].lstrip('#')}"
    alt = t[4:] if t.startswith("The ") else "The " + t
    first = own_title(c)
    return [first] + [x for x in (t + tail, alt + tail) if x != first]


def pick_page(c, wiki, cache):
    """The page whose year fits the book (+-1) wins; else the first one that exists; else the primary spelling."""
    names = own_titles(c)
    got = [(n, cache.get(f"{wiki}|{n}", {"exists": False})) for n in names]
    sy = c["Year"][:4]
    for n, p in got:
        if p.get("exists") and str(p.get("year", "")).isdigit() and sy.isdigit() and abs(int(p["year"]) - int(sy)) <= 1:
            return n, p
    for n, p in got:
        if p.get("exists"):
            return n, p
    return names[0], got[0][1]


def fetch_pages(wiki, titles, cache, log):
    todo = [t for t in titles if f"{wiki}|{t}" not in cache]
    for i in range(0, len(todo), 50):
        chunk = todo[i:i + 50]
        q = urllib.parse.urlencode(dict(action="query", prop="revisions", rvprop="content", rvslots="main", redirects=1,
                                        format="json", titles="|".join(chunk)))
        raw = get(f"https://{wiki}.fandom.com/api.php?{q}")
        try:
            d = json.loads(raw) if raw else {}
        except ValueError:
            d = {}
        qd = d.get("query", {})
        back = {}
        for n in qd.get("normalized", []):
            back[n["to"]] = n["from"]
        for rd in qd.get("redirects", []):
            back[rd["to"]] = back.get(rd["from"], rd["from"])
        got = {}
        for p in qd.get("pages", {}).values():
            w = (p.get("revisions") or [{}])[0].get("slots", {}).get("main", {}).get("*", "")
            src = back.get(p.get("title", ""), p.get("title", ""))
            imgs = {}
            for m in re.finditer(r"\|\s*Image(\d+)(_?[A-Za-z]+\d*)?\s*=\s*([^\n]*)", w):   # Marvel Image3_Text, DC Image7Text
                n, kind, val = m.group(1), m.group(2) or "", m.group(3).replace("\u200e", "").replace("\u200f", "").strip()
                e = imgs.setdefault(n, ["", ""])
                if not kind:
                    e[0] = val
                elif val:
                    e[1] = (e[1] + " | " + val).strip(" |")
            got[src] = {"exists": "missing" not in p, "year": field(w, "Year"), "story": field(w, "StoryTitle1"),
                        "release": field(w, "ReleaseDate"), "page": p.get("title", ""),
                        "imgs": [[n, f, x] for n, (f, x) in sorted(imgs.items(), key=lambda kv: int(kv[0])) if f and n != "1"]}
        for t in chunk:
            cache[f"{wiki}|{t}"] = got.get(t) or got.get(t.replace("_", " ")) or {"exists": False}
        if (i // 50) % 10 == 0:
            log(f"  {wiki}: {min(i + 50, len(todo))}/{len(todo)} pages read")
            json.dump(cache, open(CACHE, "w"))
        time.sleep(0.4)
    json.dump(cache, open(CACHE, "w"))


def run_lists(wiki, runs, cache, log):
    out = {}
    for k, (title, vol) in enumerate(runs):
        key = f"{wiki}|RUN|{title} Vol {vol}"
        if key not in cache:
            pre = f"{title} Vol {vol} "
            q = urllib.parse.urlencode(dict(action="query", list="allpages", apprefix=pre, aplimit=500, format="json"))
            raw = get(f"https://{wiki}.fandom.com/api.php?{q}")
            try:
                ap = json.loads(raw)["query"]["allpages"] if raw else []
            except (ValueError, KeyError):
                ap = []
            cache[key] = sorted({p["title"][len(pre):] for p in ap if re.fullmatch(r"[\d.]+", p["title"][len(pre):])})
            time.sleep(0.25)
        out[(title, vol)] = cache[key]
        if k % 100 == 0:
            log(f"  {wiki} runs: {k}/{len(runs)}")
            json.dump(cache, open(CACHE, "w"))
    json.dump(cache, open(CACHE, "w"))
    return out


def image_check(c, cache):
    slug = re.sub(r"[^a-z0-9]+", "-", c["Title"].lower()).strip("-")
    n = c["Issue"].lstrip("#")
    key = f"image|{slug}-{n}"
    if key not in cache:
        html = get(f"https://imagecomics.com/comics/releases/{slug}-{n}", tries=2)
        m = re.search(r"(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+(\d{4})", html)
        cache[key] = {"exists": bool(html) and "Page Not Found" not in html[:4000] and f"{slug}-{n}" in html,
                      "year": m.group(2) if m else "", "page": f"https://imagecomics.com/comics/releases/{slug}-{n}"}
        time.sleep(0.3)
    return cache[key]


def main():
    t0 = time.time()
    log = lambda s: print(f"[{time.time() - t0:6.0f}s] {s}", flush=True)
    cache = json.load(open(CACHE)) if os.path.exists(CACHE) else {}
    allr = list(rows())
    by_wiki = defaultdict(list)
    for c in allr:
        w = wiki_of(c["Publisher"])
        if w and re.fullmatch(r"[\d.]+", c["Issue"].lstrip("#")):
            by_wiki[w].append(c)
    log(f"books: marvel {len(by_wiki['marvel'])}  dc {len(by_wiki['dc'])}  image {len(by_wiki['image'])}")
    for wiki in ("marvel", "dc"):
        fetch_pages(wiki, sorted({n for c in by_wiki[wiki] for n in own_titles(c)}), cache, log)
    results, fixes = [], []
    for wiki in ("marvel", "dc"):
        for c in by_wiki[wiki]:
            pg, p = pick_page(c, wiki, cache)
            r = {**c, "wiki": wiki, "own_page": pg, "page_year": p.get("year", ""), "issue": "", "fandom_arc": "", "fandom_part": ""}
            if not p.get("exists"):
                r["issue"] = "NO PAGE"
            elif p.get("year", "").isdigit() and c["Year"][:4].isdigit() and abs(int(p["year"]) - int(c["Year"][:4])) > 1:
                r["issue"] = "YEAR"
            elif p.get("story"):
                name, part = arc_of(p["story"])
                r["fandom_arc"], r["fandom_part"] = name, part
                if part and name and name.lower() != c["Story_Arc"].lower():
                    r["issue"] = "ARC"
                    src = f"https://{wiki}.fandom.com/wiki/{pg.replace(' ', '_')}"
                    fixes.append({"title": c["Title"], "issue": c["Issue"], "box": c["Box"], "year": c["Year"][:4], "volume": c["Volume"] or "1",
                                  "set": {"Story Arc": name, "Arc Part": part, "Arc Source": src, "Arc Confidence": "Stated"},
                                  "old": {"Story Arc": c["Story_Arc"]},
                                  "why": f"Dec 29 full sweep: the book's own page ({pg}) names '{name}' part {part}; the sheet had '{c['Story_Arc'] or '(blank)'}'"})
            results.append(r)
    log("image release pages")
    for k, c in enumerate(by_wiki["image"]):
        p = image_check(c, cache)
        r = {**c, "wiki": "image", "own_page": p.get("page", ""), "page_year": p.get("year", ""), "issue": "", "fandom_arc": "", "fandom_part": ""}
        if not p.get("exists"):
            r["issue"] = "NO PAGE"
        elif p.get("year", "").isdigit() and c["Year"][:4].isdigit() and abs(int(p["year"]) - int(c["Year"][:4])) > 1:
            r["issue"] = "YEAR"
        results.append(r)
        if k % 50 == 0:
            json.dump(cache, open(CACHE, "w"))
    json.dump(cache, open(CACHE, "w"))
    runs_out = {}
    for wiki in ("marvel", "dc"):
        cnt = Counter((c["Title"], c["Volume"] or "1") for c in by_wiki[wiki])
        runs = [k for k, n in cnt.items() if n >= 3]
        fname = lambda t: re.sub(r"^The ", "", t) if wiki == "marvel" else t
        fl = run_lists(wiki, [(fname(t), v) for t, v in runs], cache, log)
        for t, v in runs:
            iss = fl.get((fname(t), v), [])
            own = {c["Issue"].lstrip("#") for c in by_wiki[wiki] if c["Title"] == t and (c["Volume"] or "1") == v}
            if iss:
                runs_out[f"{t} Vol {v}"] = {"wiki": wiki, "fandom": len(iss), "own": len([x for x in iss if x in own]),
                                            "missing": [x for x in iss if x not in own]}
    json.dump({"built": time.strftime("%Y-%m-%d %H:%M"), "rows": results, "runs": runs_out},
              open(os.path.join(ROOT, "full_sweep_1229.json"), "w"), ensure_ascii=False)
    with open(os.path.join(ROOT, "full_sweep_1229.csv"), "w", newline="") as f:
        cols = ["issue", "wiki", "Title", "Issue", "Volume", "Year", "page_year", "Box", "Entry", "Story_Arc", "fandom_arc", "fandom_part", "own_page"]
        w = csv.DictWriter(f, fieldnames=cols, extrasaction="ignore"); w.writeheader()
        w.writerows(sorted([r for r in results if r["issue"]], key=lambda r: (r["issue"], r["Title"], r["Volume"], r["Issue"])))
    json.dump(fixes, open(os.path.join(ROOT, "fix_full_sweep_arcs_1229.json"), "w"), indent=1, ensure_ascii=False)
    k = Counter((r["wiki"], r["issue"] or "ok") for r in results)
    log("DONE " + json.dumps({f"{a}:{b}": n for (a, b), n in sorted(k.items())}))
    full = sum(1 for v in runs_out.values() if not v["missing"])
    log(f"runs checked: {len(runs_out)}  complete vs Fandom: {full}  arc fixes: {len(fixes)}")


if __name__ == "__main__":
    main()
