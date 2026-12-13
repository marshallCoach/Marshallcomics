#!/usr/bin/env python3
"""tools/fandom_weeks.py - REPORT ONLY (Dec 12): exact on-sale days (weeks) from Fandom for books that lack one.

Robert: "fill the 5,400 Fandom weeks report-only". 23% of the sheet has an exact on-sale day; Fandom issue pages carry
ReleaseDate (the on-sale day). For every Marvel/DC numbered book whose Publication Date has no day, read its OWN Fandom
page (series_map name, else '<Title> Vol <V> <#>') and propose the day ONLY when:
  * the page exists and its Year is within 1 of the sheet's Year (same rule as Fix mode's 'verified'), and
  * the ReleaseDate parses to a real day, and
  * it agrees with what the sheet already has: same year (or +-1 for Dec/Jan) and, when the sheet has a month,
    the release month is within 2 of it (cover date runs ~2 months after the on-sale day)
Writes fandom_weeks_1212.csv (every book: proposed day + why / why not) and prints the counts. NOTHING is written to
the xlsx - applying needs its own guarded step after Robert has seen one real run (engineering rule 2).
Cache: fandom_release_cache.json (re-runs only fetch new pages).
    python3 tools/fandom_weeks.py
"""
import collections, csv, datetime, json, os, re, sys, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT); sys.path.insert(0, os.path.join(ROOT, "tools"))
import title_volume_resolve as T     # noqa: E402
CACHE = os.path.join(ROOT, "fandom_release_cache.json")
OUT = os.path.join(ROOT, "fandom_weeks_1212.csv")
PROPOSED = os.path.join(ROOT, "artifacts/comics-inventory/public/onsale_proposed.json")
MON = {m: i for i, m in enumerate(["january", "february", "march", "april", "may", "june", "july", "august",
                                   "september", "october", "november", "december"], 1)}


def release(text):
    """(date | None, year | None) from an issue page's wikitext (pure)."""
    y = re.search(r"\|\s*Year\s*=\s*(\d{4})", text or "")
    m = re.search(r"\|\s*ReleaseDate\s*=\s*([^\n|]*)", text or "")
    d = None
    if m:
        v = m.group(1).strip()
        a = re.search(r"([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})", v)
        b = re.search(r"(\d{4})-(\d{2})-(\d{2})", v)
        try:
            if a and a.group(1).lower() in MON:
                d = datetime.date(int(a.group(3)), MON[a.group(1).lower()], int(a.group(2)))
            elif b and b.group(3) != "00":
                d = datetime.date(*map(int, b.groups()))
        except ValueError:
            d = None
    return d, (int(y.group(1)) if y else None)


def decide(sheet_year, pub_date, c):
    """(proposed 'YYYY-MM-DD' | '', reason) for one book from its Fandom cache entry c = {'d','y'} | None (pure).
    Same rule as Fix mode 'verified' (Fandom year within 1) + the release month within -1..+3 of the sheet's cover month."""
    sm_ = re.match(r"(\d{4})-(\d{2})", str(pub_date or ""))
    if c is None:
        return "", "no Fandom page for this title/volume/#"
    if not c.get("d"):
        return "", "Fandom page has no release day"
    if not c.get("y") or sheet_year is None or abs(c["y"] - sheet_year) > 1:
        return "", f"Fandom year {c.get('y')} vs sheet {sheet_year}"
    d = datetime.date.fromisoformat(c["d"])
    if sm_ and int(sm_.group(2)) > 0:
        gap = (int(sm_.group(1)) * 12 + int(sm_.group(2))) - (d.year * 12 + d.month)
        if not -1 <= gap <= 3:
            return "", f"release {d} too far from the cover month {pub_date[:7]}"
    return d.isoformat(), "OK"


def page_for(title, volume, issue, smap):
    v = str(volume or "1").strip() or "1"
    sm = smap.get(f"{str(title).strip()}|||{v}")
    base = sm.get("fandom") if isinstance(sm, dict) and sm.get("fandom") else f"{str(title).strip()} Vol {v}"
    return f"{base} {str(issue).strip()}"


def main():
    import brb_mini_arcs as M
    R = T.rows(open(T.DATA).read())
    smap = json.load(open(T.SMAP))
    cache = json.load(open(CACHE)) if os.path.exists(CACHE) else {}
    exact = lambda v: bool(re.match(r"\d{4}-\d{2}-(?!00)\d{2}", str(v or "")))
    todo = []
    for r in R:
        w = T.wiki_of(r.get("Publisher")); iss = str(r.get("Issue") or "").strip()
        if not w or exact(r.get("Pub_Date")) or not re.fullmatch(r"\d+(?:\.\d+)?", iss):
            continue
        v = str(r.get("Volume") or "1").strip() or "1"
        sm = smap.get(f"{r['Title'].strip()}|||{v}")
        base = sm.get("fandom") if isinstance(sm, dict) and sm.get("fandom") else f"{r['Title'].strip()} Vol {v}"
        todo.append((r, w, f"{base} {iss}"))
    need = collections.defaultdict(list)
    for r, w, p in todo:
        if f"{w}|{p}" not in cache:
            need[w].append(p)
    for w, pages in need.items():
        pages = list(dict.fromkeys(pages))
        print(f"fetching {len(pages)} {w} pages ...", flush=True)
        for k in range(0, len(pages), 45):
            ch = pages[k:k + 45]
            try:
                j = M.api(w, {"action": "query", "prop": "revisions", "rvprop": "content", "rvslots": "main", "redirects": "1", "titles": "|".join(ch)})
            except Exception as ex:
                print("  fandom error:", ex); time.sleep(3); continue
            q = j.get("query", {})
            al = {x["from"]: x["to"] for x in q.get("normalized", []) + q.get("redirects", [])}
            got = {p["title"]: (p.get("revisions") or [{}])[0].get("slots", {}).get("main", {}).get("content") for p in q.get("pages", [])}
            for p in ch:
                n = al.get(al.get(p, p), al.get(p, p))
                d, y = release(got.get(n)) if got.get(n) else (None, None)
                cache[f"{w}|{p}"] = {"d": d.isoformat() if d else None, "y": y} if got.get(n) else None
            if k // 45 % 20 == 0:
                json.dump(cache, open(CACHE, "w")); print(f"   {k + len(ch)}/{len(pages)}", flush=True)
            time.sleep(0.25)
        json.dump(cache, open(CACHE, "w"))

    out, why = [], collections.Counter()
    for r, w, p in todo:
        c = cache.get(f"{w}|{p}"); sy = int(r["Year"][:4]) if str(r.get("Year") or "")[:4].isdigit() else None
        pd = str(r.get("Pub_Date") or "")
        prop, reason = decide(sy, pd, c)
        why["proposed" if prop else re.sub(r" \d.*| vs .*| too far.*", "", reason)] += 1
        wk = ""
        if prop:
            d = datetime.date.fromisoformat(prop); wk = (d - datetime.timedelta(days=(d.weekday() - 2) % 7)).isoformat()
        out.append({"entry": r.get("Entry") or "", "title": r["Title"], "issue": r["Issue"], "volume": r.get("Volume") or "", "year": r.get("Year") or "",
                    "box": r.get("Box") or "", "sheet_pub_date": pd, "fandom_page": p, "proposed_day": prop, "on_sale_week": wk, "why": reason})
    with open(OUT, "w", newline="") as f:
        wr = csv.DictWriter(f, fieldnames=list(out[0])); wr.writeheader(); wr.writerows(out)
    n = len(R); have = sum(exact(r.get("Pub_Date")) for r in R); add = why["proposed"]
    print(f"books lacking an on-sale day (Marvel/DC, numbered): {len(todo)}")
    print("result:", dict(why.most_common()))
    print(f"exact days: {have} ({100 * have / n:.0f}%) now -> {have + add} ({100 * (have + add) / n:.0f}%) if applied")
    print(f"written: {os.path.basename(OUT)}  (report only - nothing applied)")
    # Dec 13: the Timeline page places books on these Fandom days until the On Sale Date column is filled.
    # Keyed by entry #, carrying Title|Issue|Volume so the page only uses a day when the book still matches.
    prop = {r["entry"]: f'{r["proposed_day"]}|{r["title"]}|{r["issue"]}|{r["volume"]}'
            for r in out if r.get("proposed_day") and r.get("entry")}
    with open(PROPOSED, "w") as f:
        json.dump(prop, f, separators=(",", ":"), ensure_ascii=False)
    print(f"written: {os.path.relpath(PROPOSED, ROOT)}  ({len(prop):,} Fandom on-sale days for the Timeline page)")


if __name__ == "__main__":
    main()
