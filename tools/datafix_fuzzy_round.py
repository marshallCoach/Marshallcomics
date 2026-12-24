#!/usr/bin/env python3
"""tools/datafix_fuzzy_round.py - VIEW ONLY (Dec 24): Marvel/DC books with a missing cover or missing data, one round.

For each book it tries, against Fandom (live API) and the local GCD copy:
  as-is    - our title + volume + issue, page year within 1 of our Year
  volume?  - our title + issue + year, ANY volume (our volume set aside)
  year?    - our title + volume + issue, page exists in another year (our Year set aside)
  title?   - Fandom search for '<issue> <year>' pages under a close title (our title set aside)
  issue?   - our title + volume + year, the series has exactly one issue in that year (our issue # set aside)
A find is 'confirmed' when Fandom and GCD agree on the same series + issue + year (GCD alone or Fandom alone = 'one
source'). Writes artifacts/comics-inventory/public/datafix_preview.json for the temporary Data Fix preview page.
Nothing in the sheet or covers.json changes.  Usage:  python3 tools/datafix_fuzzy_round.py
"""
import json, os, re, sqlite3, sys, time, difflib, urllib.parse, urllib.request
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from brb_gcd_lookup import tight, title_variants          # noqa: E402
OUT = os.path.join(ROOT, "artifacts/comics-inventory/public/datafix_preview.json")
UA = {"User-Agent": "brb-comics/1.0"}
yr = lambda v: int(m.group(0)) if (m := re.search(r"(19|20)\d\d", str(v or ""))) else None


def books():
    cov = json.load(open(os.path.join(ROOT, "covers.json")))
    s = open(os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts")).read()
    seen, out = set(), []
    for m in re.finditer(r"\{\s*\n\s*Title: `([^`]*)`, Issue: `([^`]*)`(.*?)\n  \}", s, re.S):
        b = m.group(3); g = lambda k: (re.search(k + r": `([^`]*)`", b) or [None, ""])[1]
        # Dec 24: only the main inventory records carry Pub_Date + Writer - the site's secondary lists (keys, slabs ...)
        # repeat a book WITHOUT those fields, and counting them made 56 phantom 'missing data' books.
        if not g("Box") or "Pub_Date:" not in b or "Writer:" not in b:
            continue
        key = (m.group(1), m.group(2), g("Box"), g("Volume"), g("Year"))
        if key in seen:
            continue
        seen.add(key)
        pub = g("Publisher").lower()
        if not re.match(r"(marvel|dc)\b", pub):
            continue
        t, i, v = m.group(1), m.group(2), g("Volume")
        has_cov = any((cov.get(k) or {}).get("url") for k in (f"{t}|||{i}|||{v}", f"{t}|||{i}", f"{t}|||#{i}"))
        gaps = [k for k in ("Writer", "Artist", "Cover_Artist", "Pub_Date") if not g(k).strip()]
        if has_cov and not gaps:
            continue
        out.append({"title": t, "issue": i, "vol": v, "year": yr(g("Year")), "box": g("Box"), "entry": g("Entry") or "",
                    "wiki": "marvel" if pub.startswith("marvel") else "dc", "missing": (["cover"] if not has_cov else []) + gaps})
    return out


def api(wiki, **p):
    url = f"https://{wiki}.fandom.com/api.php?" + urllib.parse.urlencode({**p, "format": "json"})
    for _ in range(3):
        try:
            return json.load(urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30))
        except Exception:                                    # noqa: BLE001
            time.sleep(2)
    return {}


def page_years(wiki, titles):
    """{requested title: (resolved title, [years], has_image)} for existing pages, 40 per call."""
    out = {}
    for n in range(0, len(titles), 40):
        chunk = titles[n:n + 40]
        d = api(wiki, action="query", titles="|".join(chunk), prop="pageimages|categories", piprop="original",
                cllimit="max", redirects=1).get("query", {})
        norm = {a["from"]: a["to"] for a in d.get("normalized", [])}
        red = {a["from"]: a["to"] for a in d.get("redirects", [])}
        pages = {p["title"]: p for p in d.get("pages", {}).values()}
        for t in chunk:
            rt = red.get(norm.get(t, t), norm.get(t, t))
            p = pages.get(rt)
            if not p or "missing" in p:
                continue
            ys = sorted({int(m.group(1)) for c in p.get("categories", []) for m in [re.search(r"Category:((?:19|20)\d\d), ", c["title"])] if m})
            out[t] = (rt, ys, bool(p.get("original")))
        time.sleep(0.3)
    return out


def gcd_has(conn, title, issue, year):
    """GCD series (any spelling variant) holding this issue with a cover date within a year: [(name, began, key_date)]."""
    keys = title_variants(title)
    hits = []
    for sid, name, yb in conn.execute("SELECT id, name, year_began FROM gcd_series"):
        if tight(name) in keys or tight(re.sub(r"^The\s+", "", name or "")) in keys:
            r = conn.execute("SELECT key_date FROM gcd_issue WHERE series_id = ? AND number = ?", (sid, issue)).fetchone()
            if r and year and yr(r[0]) and abs(yr(r[0]) - year) <= 1:
                hits.append((name, yb, r[0]))
    return hits


def main():
    B = books()
    print(f"Marvel/DC books with a missing cover or missing data: {len(B)}", flush=True)
    conn = sqlite3.connect(os.path.join(ROOT, "gcd_local.sqlite"))
    numeric = lambda b: re.fullmatch(r"\d+(\.\d+)?", b["issue"]) and b["year"]
    # one batched pass: every volume 1..12 for every testable book
    want = {"marvel": set(), "dc": set()}
    for b in B:
        if numeric(b):
            for v in range(1, 13):
                want[b["wiki"]].add(f"{b['title']} Vol {v} {b['issue']}")
    found = {w: page_years(w, sorted(t)) for w, t in want.items()}
    print("Fandom pages checked:", sum(len(x) for x in want.values()), flush=True)
    res = []
    for b in B:
        r = {**b, "fandom": None, "gcd": [], "kind": "not testable" if not numeric(b) else "no match", "confirmed": False}
        if numeric(b):
            pages = [(v, found[b["wiki"]].get(f"{b['title']} Vol {v} {b['issue']}")) for v in range(1, 13)]
            pages = [(v, p) for v, p in pages if p]
            fit = [(v, p) for v, p in pages if p[1] and min(abs(y - b["year"]) for y in p[1]) <= 1]
            mine = next(((v, p) for v, p in pages if str(v) == b["vol"]), None)
            if fit and any(str(v) == b["vol"] for v, _ in fit):
                v, p = next((v, p) for v, p in fit if str(v) == b["vol"]); r["kind"] = "as-is (pipeline gap)"
            elif fit:
                v, p = fit[0]; r["kind"] = f"volume? Fandom says Vol {v}"
            elif mine and mine[1][1]:
                v, p = mine; r["kind"] = f"year? Fandom Vol {v} #{b['issue']} is {p[1][0]}"
            else:
                v = p = None
            if p:
                r["fandom"] = {"page": p[0], "vol": v, "years": p[1], "image": p[2]}
                gy = p[1][0] if r["kind"].startswith("year?") else b["year"]
                r["gcd"] = gcd_has(conn, b["title"], b["issue"], gy)[:2]
                # Dec 24: a 'year?' find is never confirmed - GCD always holds the OTHER-era book too (Batman: Black and
                # White #1 'confirmed' as 1996 for a 2013 Vol 2 copy). It is a question for Robert, not a fix.
                r["confirmed"] = bool(r["gcd"]) and not r["kind"].startswith("year?")
            elif b["year"]:
                # title set aside: Fandom search for this issue + year
                d = api(b["wiki"], action="query", list="search", srsearch=f'"{b["issue"]}" {b["year"]} {b["title"]}', srlimit=8)
                hits = [h["title"] for h in d.get("query", {}).get("search", []) if re.search(rf"Vol \d+ {re.escape(b['issue'])}$", h["title"])]
                close = [h for h in hits if difflib.SequenceMatcher(None, tight(b["title"]), tight(h.split(" Vol ")[0])).ratio() >= 0.7]
                if close:
                    py = page_years(b["wiki"], close[:1]).get(close[0])
                    if py and py[1] and min(abs(y - b["year"]) for y in py[1]) <= 1:
                        r["kind"] = f"title? Fandom '{close[0].split(' Vol ')[0]}'"
                        r["fandom"] = {"page": py[0], "vol": close[0].split(" Vol ")[1].split()[0], "years": py[1], "image": py[2]}
                        r["gcd"] = gcd_has(conn, close[0].split(" Vol ")[0], b["issue"], b["year"])[:2]
                        r["confirmed"] = bool(r["gcd"])
                time.sleep(0.3)
        res.append(r)
    from collections import Counter
    c = Counter(r["kind"].split("?")[0] + ("?" if "?" in r["kind"] else "") for r in res)
    conf = sum(1 for r in res if r["confirmed"])
    print("Result kinds:", dict(c))
    print(f"Confirmed by Fandom + GCD: {conf}   Fandom only: {sum(1 for r in res if r['fandom'] and not r['confirmed'])}")
    json.dump({"date": time.strftime("%Y-%m-%d"), "books": res}, open(OUT, "w"), indent=1, ensure_ascii=False)
    print(f"-> {os.path.relpath(OUT, ROOT)}  (VIEW ONLY - nothing changed)")


if __name__ == "__main__":
    main()
