#!/usr/bin/env python3
"""Dec 30 (Robert): "arcs with 'the' - find and fix all similar through the collection".

Finds Story Arc names on the SAME title that differ only by a leading "The", case, quotes, hyphens or punctuation
("Search for She Hulk" #71/#76 vs "The Search for She-Hulk" #72) and gives each group ONE spelling:
  the spelling the books' OWN Fandom issue pages print as their story title (Title Vol N Issue, with and without "The",
  year-fitted - tools/full_sweep cache), majority vote. A storyline page title is NOT used: "Accursed" / "Shazam" /
  "New Teen Titans" are character / team pages. No own-page vote = the group is listed for review, never guessed. Groups are per title (any volume) - an unrelated title that happens to use
  a similar name is never touched. Writes fix_arc_the_1230.json (y-gated) + arc_the_1230.csv.
"""
import collections, csv, json, os, re, time, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UA = {"User-Agent": "Mozilla/5.0 (comic catalogue script)"}


def rows():
    t = open(os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts"), encoding="utf-8").read()
    a, b = t.find("comics: ["), t.find("\n  ],\n  boxes")
    return [dict(re.findall(r"(\w+): `([^`]*)`", r)) for r in t[a:b].split("\n  {")[1:]]


def norm(s):
    s = s.lower().replace("’", "'").strip().strip('"“”')
    s = re.sub(r"^the\s+", "", s)
    return re.sub(r"[\W_]+", "", s)           # \W keeps letters like Ω, so 'The Ω Hulk' never equals 'Hulk'


def wiki_of(pub):
    p = (pub or "").lower()
    return "marvel" if "marvel" in p else "dc" if (p.startswith("dc") or "dc comics" in p) else ""


def fandom_pages(wiki, names):
    if not wiki or not names:
        return {}
    q = urllib.parse.urlencode(dict(action="query", redirects=1, format="json", titles="|".join(names)))
    try:
        d = json.load(urllib.request.urlopen(urllib.request.Request(f"https://{wiki}.fandom.com/api.php?{q}", headers=UA), timeout=30))
    except Exception:      # noqa: BLE001
        return {}
    qd = d.get("query", {}); back = {}
    for n in qd.get("normalized", []): back[n["to"]] = n["from"]
    for r in qd.get("redirects", []): back[r["to"]] = back.get(r["from"], r["from"])
    out = {}
    for p in qd.get("pages", {}).values():
        if "missing" in p:
            continue
        target = re.sub(r"\s*\((?:event|story ?arc|storyline|arc|crossover|comic)\)\s*$", "", p["title"], flags=re.I)
        out[back.get(p["title"], p["title"])] = target
    return out


def own_votes(ds, cache):
    import sys
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from full_sweep import pick_page, arc_of
    v = collections.Counter()
    for d in ds:
        w = wiki_of(d.get("Publisher"))
        if not w:
            continue
        c = {"Title": d.get("Title", ""), "Issue": d.get("Issue", ""), "Volume": d.get("Volume", ""), "Year": d.get("Year", ""),
             "Publisher": d.get("Publisher", "")}
        _, p = pick_page(c, w, cache)
        if p.get("exists") and p.get("story"):
            name, _part = arc_of(p["story"])
            if name:
                v[name.strip(' "“”')] += 1
    return v


def main():
    R = rows()
    groups = collections.defaultdict(list)
    for d in R:
        v = d.get("Story_Arc", "").strip()
        if v and v.lower() != "standalone" and not v.startswith("Mini-series"):
            groups[(re.sub(r"^the\s+", "", d.get("Title", "").lower()), norm(v))].append(d)
    fixes, report, review = [], [], []
    cache = json.load(open(os.path.join(ROOT, ".full_sweep_cache.json")))
    for (title, k), ds in sorted(groups.items()):
        spell = collections.Counter(d["Story_Arc"].strip() for d in ds)
        if len(spell) < 2 or not k:
            continue
        votes = {n: c for n, c in own_votes(ds, cache).items() if norm(n) == k}
        if not votes:
            review.append({"Title": title, "spellings": dict(spell)})
            continue
        best = max(votes, key=lambda n: (votes[n], n.startswith("The ")))
        why = "own Fandom pages: " + ", ".join(f"'{n}' x{c}" for n, c in votes.items())
        keys = collections.Counter((d["Title"], d["Issue"], d["Box"], d["Year"][:4], d.get("Volume", ""), d["Story_Arc"]) for d in ds)
        for (t, i, bx, y, v, old), n in keys.items():
            if old == best:
                continue
            f = {"title": t, "issue": i, "box": bx, "year": y, "volume": v, "set": {"Story Arc": best}, "old": {"Story Arc": old},
                 "where": {"Story Arc": old}, "why": f"Dec 30 'The' arc review: one spelling per arc on {t} - '{best}' ({why}); was '{old}'"}
            if n > 1:
                f["rows"] = n
            fixes.append(f)
            report.append({"Title": t, "Issue": i, "Volume": v, "Year": y, "Box": bx, "old": old, "new": best, "why": why})
    json.dump(fixes, open(os.path.join(ROOT, "fix_arc_the_1230.json"), "w"), indent=1, ensure_ascii=False)
    with open(os.path.join(ROOT, "arc_the_1230.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=["Title", "Issue", "Volume", "Year", "Box", "old", "new", "why"]); w.writeheader(); w.writerows(report)
    grp = {(r["Title"], r["new"]) for r in report}
    json.dump(review, open(os.path.join(ROOT, "arc_the_review_1230.json"), "w"), indent=1, ensure_ascii=False)
    print(f"groups with no own-page vote (listed in arc_the_review_1230.json, not changed): {len(review)}")
    print(f"arc spelling groups fixed: {len(grp)} · rows: {sum(f.get('rows', 1) for f in fixes)} · fix entries: {len(fixes)}")


if __name__ == "__main__":
    main()
