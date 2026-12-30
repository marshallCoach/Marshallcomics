#!/usr/bin/env python3
"""tools/artist_variants_build.py - READ-ONLY (Dec 29, Robert): rebuild public/artist_variants.json (Data Fix "Artist
variants" block) from each book's OWN Fandom page (cached by tools/full_sweep.py):
  - every Marvel/DC book from 2024 on, plus every book whose notes already say it is a variant / has a variant cover
  - whose page lists an alternate cover by one of ARTISTS below
Each name is proved on at least one real page before the file is written (a name that matches nothing is reported).
    python3 tools/artist_variants_build.py
"""
import json, os, re, time, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, ".full_sweep_cache.json")
OUT = os.path.join(ROOT, "artifacts/comics-inventory/public/artist_variants.json")
UA = {"User-Agent": "Mozilla/5.0 (comic catalogue script)"}
ARTISTS = {"Alex Ross": r"alex ross|\bross (virgin |textless |sketch |homage |timeless |connecting )*(variant|cover)", "Sanford Greene": r"\bgreene\b", "David Aja": r"\baja\b",
           "David Nakayama": r"\bnakayama\b|\bdna\b", "Peach Momoko": r"\bmomoko\b", "Taurin Clarke": r"\btaurin\b",
           "Rose Besch": r"\bbesch\b", "David Finch": r"\bfinch\b"}
NOTED = r"variant|cover [b-h]\b|1:\d+|virgin|incentive|foil|homage"


def rows():
    t = open(os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts"), encoding="utf-8").read()
    a, b = t.find("comics: ["), t.find("\n  ],\n  boxes")
    keys = ("Title", "Issue", "Box", "Volume", "Year", "Entry", "Publisher", "Seller_Notes", "Cover_Artist", "Arc")
    for r in t[a:b].split("\n  {")[1:]:
        if "Pub_Date:" in r:
            yield {k: (m.group(1) if m else "") for k in keys for m in [re.search(k + r": `([^`]*)`", r)]}


def wiki_of(p):
    p = (p or "").lower()
    return "marvel" if "marvel" in p else "dc" if (p.startswith("dc") or "dc comics" in p) else ""


def own_title(c, wiki):
    # Dec 29: with AND without a leading "The" - the cached page whose year fits wins (full_sweep.pick_page)
    import sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from full_sweep import pick_page
    return pick_page({**c, "Publisher": "Marvel" if wiki == "marvel" else "DC Comics"}, wiki, _CACHE())[0]


_C = {}
def _CACHE():
    if "c" not in _C:
        _C["c"] = json.load(open(CACHE)) if os.path.exists(CACHE) else {}
    return _C["c"]


def urls(wiki, files):
    out = {}
    files = list(files)
    for i in range(0, len(files), 50):
        q = urllib.parse.urlencode(dict(action="query", prop="imageinfo", iiprop="url", format="json",
                                        titles="|".join("File:" + f for f in files[i:i + 50])))
        try:
            d = json.load(urllib.request.urlopen(urllib.request.Request(f"https://{wiki}.fandom.com/api.php?{q}", headers=UA), timeout=40))
        except Exception:      # noqa: BLE001
            continue
        for p in d.get("query", {}).get("pages", {}).values():
            u = (p.get("imageinfo") or [{}])[0].get("url", "")
            if u:
                out[p["title"].replace("File:", "").replace("_", " ")] = u
        time.sleep(0.3)
    return out


def main():
    cache = json.load(open(CACHE))
    proof = {a: [] for a in ARTISTS}
    books, need = [], {"marvel": set(), "dc": set()}
    for c in rows():
        wiki = wiki_of(c["Publisher"])
        if not wiki or not re.fullmatch(r"[\d.]+", c["Issue"].lstrip("#")):
            continue
        p = cache.get(f"{wiki}|{own_title(c, wiki)}") or {}
        if not p.get("exists") or not p.get("imgs"):
            continue
        y = c["Year"][:4]
        if p.get("year", "").isdigit() and y.isdigit() and abs(int(p["year"]) - int(y)) > 1:
            continue                                   # another volume's page - never trust it
        noted = bool(re.search(NOTED, c["Seller_Notes"] + " " + c["Arc"], re.I))
        recent = y.isdigit() and int(y) >= 2024
        vs = []
        for n, f, txt in p["imgs"]:
            blob = f"{f} {txt}"
            for a, rx in ARTISTS.items():
                if re.search(rx, blob, re.I):
                    proof[a].append(own_title(c, wiki))
                    label = txt.split(" | ")[0] if txt else f.rsplit(".", 1)[0]
                    vs.append({"artist": a, "label": label[:80], "file": f, "wiki": wiki})
                    need[wiki].add(f)
                    break
        if vs and (recent or noted):
            books.append({"id": f"{c['Title']}|||{c['Issue']}|||{c['Box']}", "entry": c["Entry"], "title": c["Title"], "issue": c["Issue"].lstrip("#"),
                          "vol": c["Volume"] or "1", "year": y, "box": c["Box"], "cover_artist": c["Cover_Artist"], "page": p.get("page", own_title(c, wiki)),
                          "wiki": wiki, "why": "notes say variant" if noted else "2024+ book", "variants": vs})
    found = {w: urls(w, need[w]) for w in need}
    for b in books:
        for v in b["variants"]:
            v["image"] = found[v["wiki"]].get(v["file"].replace("_", " "), "")
            # Dec 30: bare file URL - the "/revision/latest?cb=" form did not load on the live site (blank tiles)
            v["image"] = re.sub(r"/revision/latest.*$", "", v["image"])
            v["link"] = f"https://{v['wiki']}.fandom.com/wiki/{b['page'].replace(' ', '_')}?file={urllib.parse.quote(v['file'].replace(' ', '_'))}"
            del v["file"], v["wiki"]
        b["variants"] = [v for v in b["variants"] if v["image"]]
    books = [b for b in books if b["variants"]]
    json.dump({"built": time.strftime("%Y-%m-%d"), "artists": list(ARTISTS), "books": books}, open(OUT, "w"), indent=1, ensure_ascii=False)
    print(f"books with a listed-artist alternate: {len(books)}  (notes say variant: {sum(b['why'] == 'notes say variant' for b in books)}, 2024+: {sum(b['why'] == '2024+ book' for b in books)})")
    for a, pages in proof.items():
        print(f"  proof {a:15} {len(pages):5} covers found on your books' pages" + (f" - e.g. {pages[0]}" if pages else "  <- NO MATCH, check the spelling"))


if __name__ == "__main__":
    main()
