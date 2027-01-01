#!/usr/bin/env python3
"""tools/creator_cover_check.py -- is the Cover Artist right? (Dec 31, REPORT ONLY - writes nothing to the xlsx)

Robert: "using that same process, run a similar check on my 25 top creators and validate the returning data".
The David Aja case: CC1 Batman #2-5 said "David Aja" but were filed as the 2016 Vol 3 (Aja drew Vol 4 variants).
For the top N cover artists, every Marvel / DC book they are credited on is checked against ITS OWN volume's Fandom
page (Title Vol N Issue, with and without a leading "The"):
  main     - the artist drew the main cover
  variant  - the artist drew a variant on that page (the copy should be that variant)
  OTHER VOL- not on this volume's page, but on another volume's page of the same title + issue (filed in the wrong volume?)
  MISS     - on no volume's page (wrong credit, or Fandom is missing it)
  no page  - Fandom has no page for this volume/issue
Output: creator_cover_check_1231.csv + a summary. Cached in creator_cover_cache.json.

    python3 tools/creator_cover_check.py [--top 25]
"""
import argparse, collections, csv, json, os, re, subprocess, sys, time, unicodedata, urllib.parse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, "creator_cover_cache.json")
OUT = os.path.join(ROOT, "creator_cover_check_1231.csv")
SURNAME = {}
SPLIT = r"\s*(?:&|,|/|;|\+|\band\b)\s*"


def pkey(n):
    n = unicodedata.normalize("NFKD", str(n or ""))
    return re.sub(r"[^a-z]", "", "".join(c for c in n if not unicodedata.combining(c)).lower())


def rows():
    t = open(os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts"), encoding="utf-8").read()
    a, b = t.find("comics: ["), t.find("\n  ],\n  boxes")
    return [dict(re.findall(r"(\w+): `([^`]*)`", r)) for r in t[a:b].split("\n  {")[1:]]


def fetch(wiki, titles, cache):
    """{page title: wikitext or ''} for up to 50 titles per call (redirects followed)."""
    need = [x for x in titles if f"{wiki}|{x}" not in cache]
    for i in range(0, len(need), 50):
        chunk = need[i:i + 50]
        q = urllib.parse.urlencode({"action": "query", "prop": "revisions", "rvprop": "content", "format": "json",
                                    "redirects": 1, "titles": "|".join(chunk)})
        for attempt in range(3):
            r = subprocess.run(["curl", "-s", "--max-time", "60", f"https://{wiki}.fandom.com/api.php?{q}"],
                               capture_output=True, text=True)
            try:
                d = json.loads(r.stdout); break
            except Exception:  # noqa: BLE001
                time.sleep(3)
        else:
            continue
        back = {}
        for m in d.get("query", {}).get("normalized", []) + d.get("query", {}).get("redirects", []):
            back[m["to"]] = back.get(m["from"], m["from"])
        got = {}
        for p in d.get("query", {}).get("pages", {}).values():
            txt = (p.get("revisions") or [{}])[0].get("*", "")
            src = p["title"]
            while src in back and back[src] != src:
                src = back[src]
            got[src] = txt
            got[p["title"]] = txt
        for x in chunk:
            cache[f"{wiki}|{x}"] = got.get(x, got.get(x.replace("_", " "), ""))
        time.sleep(0.4)
    return {x: cache.get(f"{wiki}|{x}", "") for x in titles}


def cover_credits(txt):
    """(main artist keys, every cover artist key incl. variants) from a Fandom issue page."""
    main, allk = set(), set()
    texts = []                                    # variant image names / captions ("McGuinness Variant")
    for line in txt.split("\n"):
        m = re.match(r"\s*\|\s*([A-Za-z0-9_]+)\s*=\s*(.*)", line)
        if not m:
            continue
        f, v = m.group(1), m.group(2)
        if re.fullmatch(r"(Image\d*_Artist\d+|Cover\d*Artist\d*|CoverArtist\d+|Image\d+Text|Image\d+_Text|Image\d+)", f):
            if re.fullmatch(r"Image\d+(_?Text)?", f) and not re.fullmatch(r"Image1", f):
                texts.append(pkey(v))
            ks = {pkey(x) for x in re.split(SPLIT, re.sub(r"\[\[|\]\]|\(.*?\)", "", v)) if x.strip()}
            ks |= {pkey(v)}
            allk |= ks
            if re.fullmatch(r"(Image1_Artist\d+|CoverArtist\d+|Cover1Artist\d+)", f):
                main |= ks
    return main, allk | {"TXT:" + t for t in texts}


ROLE_COL = {"cover": "Cover_Artist", "writer": "Writer", "artist": "Artist"}
ROLE_FIELDS = {"writer": r"Writer\d+_\d+", "artist": r"(Penciler|Artist)\d+_\d+"}


def story_credits(txt, role):
    """(keys, keys) of the page's story credits for writer / interior artist (no variants for these)."""
    ks = set()
    for line in txt.split("\n"):
        m = re.match(r"\s*\|\s*([A-Za-z0-9_]+)\s*=\s*(.*)", line)
        if m and re.fullmatch(ROLE_FIELDS[role], m.group(1)) and m.group(2).strip():
            v = re.sub(r"\[\[|\]\]|\(.*?\)", "", m.group(2))
            ks |= {pkey(x) for x in re.split(SPLIT, v) if x.strip()} | {pkey(v)}
    return ks, ks


# Dec 31: the same person under another name form - Fandom uses legal names / full names
ALIASES = {"dennishopeless": "dennishallum", "priest": "christopherpriest", "jimowsley": "christopherpriest",
           "cafu": "carlosalbertofernandesdeoliveira", "dani": "danistrips"}
FIRST_LAST = {}          # key -> (first, last) tokens of the sheet's spelling


def names_in(k, keys, surname=""):
    k2 = ALIASES.get(k, k)
    if any(k and (k == x or k2 == x or (len(k) > 6 and k in x)) for x in keys):
        return True
    fl = FIRST_LAST.get(k)              # "Peter J. Tomasi" = "Peter Tomasi": first + last name, middle dropped
    if fl and any(x.startswith(fl[0]) and x.endswith(fl[1]) and len(x) <= len(fl[0]) + len(fl[1]) + 12 for x in keys if not x.startswith("TXT:")):
        return True
    # Dec 31: Marvel variants are named by SURNAME only ("Miles Morales Spider-Man Vol 1 10 McGuinness Variant")
    return len(surname) > 3 and any(x.startswith("TXT:") and surname in x for x in keys)


def page_titles(title, vol, iss):
    t = re.sub(r"\s+", " ", title).strip()
    opts = [t] + ([t[4:]] if t.lower().startswith("the ") else ["The " + t])
    return [f"{o} Vol {vol} {iss}" for o in opts]


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--top", type=int, default=25)
    ap.add_argument("--role", choices=list(ROLE_COL), default="cover"); ap.add_argument("--out", default=OUT); a = ap.parse_args()
    col = ROLE_COL[a.role]
    creds = cover_credits if a.role == "cover" else (lambda t: story_credits(t, a.role))
    R = rows()
    cnt, disp = collections.Counter(), {}
    for r in R:
        for n in {x.strip() for x in re.split(SPLIT, r.get(col, ""))}:
            if n and not re.search(r"various|unknown", n, re.I):
                cnt[pkey(n)] += 1; disp.setdefault(pkey(n), n)
    top = [k for k, _ in (cnt.most_common(a.top) if a.top else cnt.most_common())]
    for kk in top:
        toks = [pkey(x) for x in re.sub(r"\s+(jr\.?|sr\.?|ii+|iv)$", "", disp[kk], flags=re.I).split() if pkey(x)]
        if len(toks) >= 2:
            FIRST_LAST[kk] = (toks[0], toks[-1])
    SURNAME.update({k: pkey(re.sub(r"\s+(jr\.?|sr\.?|ii+|iv)$", "", disp[k], flags=re.I).split()[-1]) for k in top})
    cache = json.load(open(CACHE)) if os.path.exists(CACHE) else {}
    todo = []
    for r in R:
        wiki = {"Marvel": "marvel", "DC": "dc"}.get(r.get("Publisher", ""))
        if not wiki or not r.get("Issue", "").strip():
            continue
        cas = {pkey(x.strip()) for x in re.split(SPLIT, r.get(col, ""))}
        for k in top:
            if k in cas:
                todo.append((r, wiki, k))
    print(f"top {a.top} cover artists, {len(todo)} credits on Marvel/DC books")
    for wiki in ("marvel", "dc"):
        ts = sorted({pt for r, w, _ in todo if w == wiki for pt in page_titles(r["Title"], r.get("Volume") or "1", r["Issue"])})
        fetch(wiki, ts, cache); json.dump(cache, open(CACHE, "w"))
    res, misses = [], []
    for r, wiki, k in todo:
        vol = r.get("Volume") or "1"
        txts = [t for t in fetch(wiki, page_titles(r["Title"], vol, r["Issue"]), cache).values() if t]
        if not txts:
            res.append((r, k, "no page", "")); continue
        main_k, all_k = creds(txts[0] if len(txts) == 1 else "\n".join(txts))
        if not all_k:
            res.append((r, k, "no credit on page", "")); continue
        sur = SURNAME.get(k, "")
        if names_in(k, main_k):
            res.append((r, k, "main", ""))
        elif names_in(k, all_k, sur):
            res.append((r, k, "variant", ""))
        else:
            misses.append((r, wiki, k))
    # misses: look at the other volumes of the same title + issue
    for wiki in ("marvel", "dc"):
        ts = sorted({pt for r, w, _ in misses if w == wiki for v in range(1, 13) if str(v) != (r.get("Volume") or "1")
                     for pt in page_titles(r["Title"], v, r["Issue"])[:1]})
        fetch(wiki, ts, cache); json.dump(cache, open(CACHE, "w"))
    for r, wiki, k in misses:
        hit = ""
        for v in range(1, 13):
            if str(v) == (r.get("Volume") or "1"):
                continue
            pt = page_titles(r["Title"], v, r["Issue"])[0]
            t = cache.get(f"{wiki}|{pt}", "")
            if t and names_in(k, creds(t)[1], SURNAME.get(k, "")):
                yr = (re.search(r"\|\s*Year\s*=\s*(\d{4})", t) or [None, ""])[1]
                hit = f"Vol {v} ({yr})"; break
        res.append((r, k, "OTHER VOL" if hit else "MISS", hit))
    with open(a.out, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["artist", "result", "entry", "title", "issue", "volume", "year", "box", "cover_artist_cell", "notes", "found_on"])
        for r, k, st, hit in sorted(res, key=lambda x: (disp[x[1]], x[2], x[0]["Title"], x[0]["Issue"])):
            w.writerow([disp[k], st, r.get("Entry", ""), r["Title"], r["Issue"], r.get("Volume", ""), r.get("Year", ""), r["Box"],
                        r.get(col, ""), r.get("Seller_Notes", "")[:80], hit])
    tab = collections.defaultdict(collections.Counter)
    for r, k, st, _ in res:
        tab[disp[k]][st] += 1
    cols = ["main", "variant", "OTHER VOL", "MISS", "no page", "no credit on page"]
    print(f"{'artist':<22}" + "".join(f"{c:>10}" for c in cols) + "   checked-ok%")
    for k in top[:40]:
        c = tab[disp[k]]; n = sum(c.values()) or 1; known = n - c["no page"]
        print(f"{disp[k]:<22}" + "".join(f"{c[x]:>10}" for x in cols) + f"   {100 * (c['main'] + c['variant']) // max(1, known):>5}%")
    tot = collections.Counter(st for _, _, st, _ in res)
    print("TOTAL", dict(tot), "->", os.path.basename(a.out))


if __name__ == "__main__":
    main()
