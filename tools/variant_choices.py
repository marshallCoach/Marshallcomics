#!/usr/bin/env python3
"""tools/variant_choices.py - READ-ONLY (Dec 29, Robert): for every book still on Data Fix's "Likely variants" grid,
look up its Marvel/DC Fandom issue page and list the alternate covers by Alex Ross, Sanford Greene, David Aja,
David Nakayama (DNA) or Peach Momoko, so the site can offer them as one-tap picks.

The page is the book's saved Fandom link, else Title_Vol_<Volume>_<Issue>; it must name the book's own volume and its
year must fit the book's year (+-1) - Title + Issue + VOLUME, never title + issue alone.
    python3 tools/variant_choices.py likely_variant_books.json   # [{"title","issue","box"}]  (scraped from the grid)
Writes artifacts/comics-inventory/public/variant_choices.json. Never touches the xlsx.
"""
import json, os, re, sys, time, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "artifacts/comics-inventory/public/variant_choices.json")
ARTISTS = {"Alex Ross": r"\bross\b", "Sanford Greene": r"\bgreene\b", "David Aja": r"\baja\b",
           "David Nakayama": r"\bnakayama\b|\bdna\b", "Peach Momoko": r"\bmomoko\b"}
UA = {"User-Agent": "Mozilla/5.0 (comic catalogue script)"}


def api(host, **q):
    q.update(format="json")
    req = urllib.request.Request(f"https://{host}/api.php?" + urllib.parse.urlencode(q), headers=UA)
    for k in range(3):
        try:
            return json.load(urllib.request.urlopen(req, timeout=30))
        except Exception:      # noqa: BLE001 - retry once or twice, then give up on this page
            time.sleep(2 * (k + 1))
    return {}


def rows():
    t = open(os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts"), encoding="utf-8").read()
    a, b = t.find("comics: ["), t.find("\n  ],\n  boxes")
    for r in t[a:b].split("\n  {")[1:]:
        if "Pub_Date:" not in r:
            continue
        yield {k: (m.group(1) if m else "") for k in ("Title", "Issue", "Box", "Volume", "Year", "Entry", "Publisher")
               for m in [re.search(k + r": `([^`]*)`", r)]}


def page_for(c, links):
    k = f"{c['Title'].lower()}|||{c['Issue'].lstrip('#')}|||{c['Volume'] or '1'}"
    u = str(links.get(k, "")).replace("link:", "")
    m = re.match(r"https://(marvel|dc)\.fandom\.com/wiki/([^?#]+)", u)
    if m and re.search(rf"_Vol_{re.escape(c['Volume'] or '1')}_", m.group(2)):
        return f"{m.group(1)}.fandom.com", urllib.parse.unquote(m.group(2)).replace("_", " ")
    pub = c["Publisher"].lower()
    host = "marvel.fandom.com" if "marvel" in pub else "dc.fandom.com" if pub.startswith("dc") else ""
    if not host:
        return "", ""
    t = re.sub(r"^The ", "", c["Title"]) if host.startswith("marvel") else c["Title"]
    return host, f"{t} Vol {c['Volume'] or '1'} {c['Issue'].lstrip('#')}"


def main():
    want = json.load(open(sys.argv[1]))
    links = json.load(open(os.path.join(ROOT, "artifacts/comics-inventory/public/fandom_links.json")))
    idx = {}
    for c in rows():
        idx.setdefault((c["Title"], c["Issue"].lstrip("#"), c["Box"]), []).append(c)
    books, skipped = [], []
    for w in want:
        cs = idx.get((w["title"], str(w["issue"]).lstrip("#"), w["box"]), [])
        if not cs:
            skipped.append((w, "no row matches")); continue
        for c in cs:                     # two volumes in one box: check each one's own page
            check(c, w, links, books, skipped)
    finish(books, skipped)


def check(c, w, links, books, skipped):
    host, page = page_for(c, links)
    if not host:
        skipped.append((w, "not a Marvel/DC book")); return
    d = api(host, action="query", prop="revisions", rvprop="content", rvslots="main", redirects=1, titles=page)
    p = next(iter(d.get("query", {}).get("pages", {}).values()), {})
    txt = (p.get("revisions") or [{}])[0].get("slots", {}).get("main", {}).get("*", "")
    if not txt:
        skipped.append((w, f"no Fandom page {page}")); return
    y = re.search(r"\|\s*Year\s*=\s*(\d{4})", txt)
    if y and c["Year"][:4].isdigit() and abs(int(y.group(1)) - int(c["Year"][:4])) > 1:
        skipped.append((w, f"{page} is {y.group(1)}, the book is {c['Year'][:4]} - another volume")); return
    imgs = {}
    # Marvel: Image3_Text / Image3_Artist1; DC: Image7Text - and file names can carry an invisible U+200E mark
    for m in re.finditer(r"\|\s*Image(\d+)(_?[A-Za-z]+\d*)?\s*=\s*([^\n]*)", txt):
        n, kind, val = m.group(1), (m.group(2) or ""), m.group(3).replace("\u200e", "").replace("\u200f", "").strip()
        e = imgs.setdefault(n, {"file": "", "text": []})
        if not kind:
            e["file"] = val
        else:
            e["text"].append(val)
    cands = []
    for n, e in sorted(imgs.items(), key=lambda kv: int(kv[0])):
        if n == "1" or not e["file"]:
            continue           # Image1 = the regular cover
        blob = " ".join([e["file"]] + e["text"])
        for a, rx in ARTISTS.items():
            if re.search(rx, blob, re.I):
                cands.append({"artist": a, "file": e["file"], "label": " ".join(x for x in e["text"] if x and not re.search(r"^\[\[|^\d", x))[:80] or e["file"]})
                break
    if cands:
        ii = api(host, action="query", prop="imageinfo", iiprop="url", titles="|".join("File:" + x["file"] for x in cands))
        urls = {v.get("title", "").replace("File:", ""): (v.get("imageinfo") or [{}])[0].get("url", "")
                for v in ii.get("query", {}).get("pages", {}).values()}
        norm = {k.replace("_", " "): u for k, u in urls.items()}
        for x in cands:
            x["image"] = norm.get(x["file"].replace("_", " "), "")
            # Dec 30: bare file URL - the "/revision/latest?cb=" form did not load on the live site (blank tiles)
            x["image"] = re.sub(r"/revision/latest.*$", "", x["image"])
            x["link"] = f"https://{host}/wiki/{page.replace(' ', '_')}?file={urllib.parse.quote(x['file'].replace(' ', '_'))}"
    books.append({"id": f"{c['Title']}|||{c['Issue']}|||{c['Box']}", "entry": c["Entry"], "page": page, "wiki": host.split(".")[0],
                  "variants": [x for x in cands if x.get("image")]})
    time.sleep(0.3)
def finish(books, skipped):
    json.dump({"built": time.strftime("%Y-%m-%d"), "artists": list(ARTISTS), "books": books}, open(OUT, "w"), indent=1, ensure_ascii=False)
    have = [b for b in books if b["variants"]]
    print(f"books checked: {len(books)}   with a Ross/Greene/Aja/Nakayama/Momoko alternate: {len(have)}   skipped: {len(skipped)}")
    for b in have:
        print("  ★", b["id"].replace("|||", " / "), "->", "; ".join(f"{v['artist']}: {v['label'][:40]}" for v in b["variants"]))
    for w, why in skipped:
        print("  skip", w["title"], "#" + str(w["issue"]), "box", w["box"], "-", why)


if __name__ == "__main__":
    main()
