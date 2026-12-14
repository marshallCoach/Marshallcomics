#!/usr/bin/env python3
"""tools/cover_volume_fix.py - covers matched to the WRONG Comic Vine series (Dec 14).

Comic Vine cover matches carry the series they came from ("volume_name"). When that series isn't the book's title
the cover is another book's: Captain America and the Falcon #1 showed the Kirby "Madbomb" collection, The Flash #172
a "Cooking Papa" cover, Fantastic Four #648 a "Condorito" one. For every cover whose Comic Vine series doesn't match:
  1. Marvel / DC book with a Fandom issue page that has an image  -> REPLACE with the Fandom cover (Title Vol N Issue)
  2. the two names are nothing alike (similarity < 0.5) and no Fandom cover -> CLEAR it (no cover beats a wrong one)
  3. close names ("Justice League vs. The Legion..." for "Justice League vs. Legion...") -> left alone
REPORT-ONLY by default (engineering rule 2): prints the counts + writes cover_volume_fix_report.csv.
    python3 tools/cover_volume_fix.py            report
    python3 tools/cover_volume_fix.py --apply    write covers.json + public/covers.json (brb_guard "cover_volume_fix")
Re-runs are idempotent: a replaced cover has source "fandom" and no volume_name, so it is never picked again.
Cache: cover_volume_fix_cache.json (Fandom answers).
"""
import csv, difflib, json, os, re, sys, time, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
COVERS = [os.path.join(ROOT, "covers.json"), os.path.join(ROOT, "artifacts/comics-inventory/public/covers.json")]
DATA = os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts")
CACHE = os.path.join(ROOT, "cover_volume_fix_cache.json")
REPORT = os.path.join(ROOT, "cover_volume_fix_report.csv")
UA = {"User-Agent": "brb-cover-volume-fix/1.0"}


def norm(t):
    t = (t or "").lower().replace("&", " and ").replace("/", " and ")
    t = re.sub(r"^\s*the\s+", "", t)
    return re.sub(r"[^a-z0-9]", "", t)


def similar(a, b):
    return difflib.SequenceMatcher(None, norm(a), norm(b)).ratio()


EDITION = re.compile(r"masterworks|omnibus|epic collection|essential|collection|\btpb\b|hardcover|infinity comic|facsimile|"
                     r"true believers|marvel tales|giant-size|annual|special|digest|treasury|director", re.I)
STOP = {"the", "of", "and", "a", "an", "vol", "comics"}


def same_words(title, series):
    """Probably the same series: every word of one name is in the other (word order / 'The' / '&' ignored) and the
    Comic Vine series isn't a reprint / annual / special edition of it ("Marvel Masterworks: Captain America")."""
    if EDITION.search(series) and not EDITION.search(title):
        return False
    w = lambda t: {x for x in re.findall(r"[a-z0-9]+", t.lower().replace("&", " and ")) if x not in STOP}
    a, b = w(title), w(series)
    # the Comic Vine name may be SHORTER ("Ultimates" for "Ultimate Comics Ultimates"), never longer: a longer one is a
    # different book that contains the title ("Wolverine and Deadpool" for Deadpool, "Mr. Terrific: Year One")
    return bool(a) and bool(b) and b <= a and len(a - b) <= 2


def publishers():
    """title -> publisher, from data3.ts (line based: Title/Issue/Publisher share a line)."""
    pub = {}
    for line in open(DATA, encoding="utf-8"):
        m = re.match(r"\s*Title: `([^`]*)`, Issue: `[^`]*`, Publisher: `([^`]*)`", line)
        if m:
            pub.setdefault(m.group(1).strip(), m.group(2).strip())
    return pub


def split_key(k):
    p = k.split("|||")
    title, issue = p[0], (p[1] if len(p) > 1 else "").lstrip("#")
    vol = p[2] if len(p) > 2 and p[2].isdigit() else "1"
    return title, issue, vol


def fandom_images(wiki, pages, cache):
    """page title -> image url ('' when the page or its image is missing). Batches of 50, cached."""
    todo = [p for p in pages if f"{wiki}|{p}" not in cache]
    for i in range(0, len(todo), 50):
        chunk = todo[i:i + 50]
        q = {"action": "query", "titles": "|".join(chunk), "prop": "pageimages", "piprop": "original",
             "redirects": "1", "format": "json"}
        for attempt in range(3):
            try:
                req = urllib.request.Request(f"https://{wiki}.fandom.com/api.php", data=urllib.parse.urlencode(q).encode(), headers=UA)
                r = json.load(urllib.request.urlopen(req, timeout=60))
                break
            except Exception as e:      # network blip - retry, then give up on this chunk (not cached = asked again next run)
                print(f"  fandom {wiki}: {e} - retry"); time.sleep(5); r = None
        if r is None:
            continue
        back = {}
        for x in r["query"].get("normalized", []):
            back[x["to"]] = x["from"]
        for x in r["query"].get("redirects", []):
            back[x["to"]] = back.get(x["from"], x["from"])
        for pg in r["query"].get("pages", {}).values():
            asked = back.get(pg["title"], pg["title"])
            url = (pg.get("original") or {}).get("source", "")
            cache[f"{wiki}|{asked}"] = url.split("/revision/")[0] if url else ""
        for p in chunk:
            cache.setdefault(f"{wiki}|{p}", "")
        time.sleep(0.3)
    return {p: cache.get(f"{wiki}|{p}", "") for p in pages}


def main():
    apply = "--apply" in sys.argv
    covers = json.load(open(COVERS[0]))
    pub = publishers()
    cache = json.load(open(CACHE)) if os.path.exists(CACHE) else {}
    found = []
    for k, v in covers.items():
        if not isinstance(v, dict) or not v.get("volume_name"):
            continue
        title, issue, vol = split_key(k)
        if norm(title) == norm(v["volume_name"]):
            continue
        found.append((k, title, issue, vol, v))
    # ask Fandom for the Marvel / DC ones
    want = {"marvel": [], "dc": []}
    for k, title, issue, vol, v in found:
        p = pub.get(title, "")
        wiki = "dc" if re.match(r"dc|vertigo|wildstorm", p, re.I) else "marvel" if re.match(r"marvel", p, re.I) else ""
        if wiki and re.fullmatch(r"[\d.]+", issue):
            want[wiki].append(f"{title} Vol {vol} {issue}")
    imgs = {}
    for wiki, pages in want.items():
        got = fandom_images(wiki, sorted(set(pages)), cache)
        imgs.update({(wiki, p): u for p, u in got.items()})
    json.dump(cache, open(CACHE, "w"))
    plan = []
    for k, title, issue, vol, v in found:
        p = pub.get(title, "")
        wiki = "dc" if re.match(r"dc|vertigo|wildstorm", p, re.I) else "marvel" if re.match(r"marvel", p, re.I) else ""
        url = imgs.get((wiki, f"{title} Vol {vol} {issue}"), "") if wiki else ""
        sim = similar(title, v["volume_name"])
        act = "replace" if url else ("clear" if sim < 0.5 else "leave" if same_words(title, v["volume_name"]) else "review")
        plan.append({"key": k, "title": title, "issue": issue, "vol": vol, "publisher": p, "cv_series": v["volume_name"],
                     "similarity": f"{sim:.2f}", "action": act, "new": url, "old": v.get("url", "")})
    with open(REPORT, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(plan[0].keys()) if plan else ["key"]); w.writeheader(); w.writerows(plan)
    n = {a: sum(1 for x in plan if x["action"] == a) for a in ("replace", "clear", "review", "leave")}
    print(f"covers from another Comic Vine series: {len(plan)}")
    print(f"  {n['replace']:5}  REPLACE with the Fandom cover")
    print(f"  {n['clear']:5}  CLEAR (names nothing alike, no Fandom cover)")
    print(f"  {n['review']:5}  REVIEW - suspicious, no Fandom cover found (listed in the report; not changed)")
    print(f"  {n['leave']:5}  left alone (same words - the same series under another name)")
    for x in [x for x in plan if x["action"] in ("replace", "clear")][:12]:
        print(f"    {x['action']:7} {x['title']} #{x['issue']} (Vol {x['vol']}) - was '{x['cv_series']}'")
    print(f"report -> {os.path.basename(REPORT)}")
    if not apply:
        print("REPORT ONLY - nothing written. Re-run with --apply."); return
    from brb_guard import check
    check("cover_volume_fix", {"covers replaced": n["replace"], "covers cleared": n["clear"]})
    for x in plan:
        if x["action"] == "replace":
            covers[x["key"]] = {"url": x["new"], "large": x["new"], "source": "fandom", "prev_url": x["old"],
                                "note": f"Dec 14 cover_volume_fix: was Comic Vine '{x['cv_series']}'"}
        elif x["action"] == "clear":
            covers.pop(x["key"], None)
    for p in COVERS:
        json.dump(covers, open(p, "w"))
    print(f"WROTE covers.json + public/covers.json ({n['replace']} replaced, {n['clear']} cleared)")


if __name__ == "__main__":
    main()
