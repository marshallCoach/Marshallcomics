#!/usr/bin/env python3
"""brb_creator_guard.py -- do the sheet's creators belong to THIS book? (Dec 9, after Tales of Suspense #98)

Why: ToS #98 (Feb 1968) carried Christopher Priest / Travel Foreman since the pre-May import (writer taken
from the signature, artist from the 2018 revival). On Oct 12 a step fixed its Year to 1968, but credit steps
only fill BLANK cells, so the wrong names stayed for months. Nothing compared creators with the book again.

What it does (READ-ONLY on the xlsx - report only, writes no cell):
  * every Marvel/DC row whose Title / Issue / Volume / Year / Writer / Artist changed since its last check
    (first run: every Marvel/DC row) is compared with its Fandom page:
      page = your saved Fandom link > series_map.json name > "<Title> Vol <Volume> <Issue>"
  * a row is listed when the page's year fits the sheet (+/-1, so it IS this book) but
      "both"    none of the sheet's writers AND none of its artists appear on the page  (ToS #98 pattern)
      "writer"  none of the sheet's writers appear (artists do)                           (Outsiders 1985 pattern)
    Anthologies (more than 12 names on the page) and "Various" are never listed as "writer".
  * page year does NOT fit -> not this tool's job (Volume clash / year checks own that); counted only.

Writes  artifacts/comics-inventory/public/creator_clashes.json  (Data Health asks log counts it)
        creator_clashes.csv (same rows, for a fix list)
Cache   creator_guard_cache.json (page -> year + names), creator_guard_state.json (row -> what was checked)

    python3 brb_creator_guard.py              # check changed / new rows, write the report
    python3 brb_creator_guard.py --all        # re-check every Marvel/DC row (pages still come from the cache)
Exits 75 on a Fandom outage (cache + state saved; next run resumes).
"""
import argparse, collections, csv, json, os, re, sys, unicodedata, urllib.parse

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
from brb_apply_arcs import newest_xlsx, ni, INV            # noqa: E402
import brb_mini_arcs as M                                   # noqa: E402  api(), Outage

PUB = os.path.join(ROOT, "artifacts/comics-inventory/public")
OUT = os.path.join(PUB, "creator_clashes.json")
CSV_OUT = os.path.join(ROOT, "creator_clashes.csv")
CACHE = os.path.join(ROOT, "creator_guard_cache.json")
STATE = os.path.join(ROOT, "creator_guard_state.json")
LINKS = os.path.join(PUB, "fandom_links.json")
SMAP = os.path.join(ROOT, "series_map.json")
# [ \t]* (not \s*) around "=": an EMPTY field ("| CoverArtist3 = ") must not swallow the next line (Dec 9 bug:
# Absolute Superman #2's "| Writer1_1 = Jason Aaron" was eaten, so the right writer was flagged as wrong).
ROLE = re.compile(r"^\|[ \t]*(?:Writer|Penciler|Inker|Artist|CoverArtist|Plotter|Scripter|Layouts|Breakdowns|Finishes)"
                  r"\d*(?:_\d+)?[ \t]*=[ \t]*(\S.*)$", re.M)
CACHE_V = 2   # bump when page parsing changes: older cache entries are re-fetched
SKIP = {"various", "unknown", "n/a", "none", "uncredited", "staff"}
# Pen names: the sheet uses one, Fandom the other (Dennis Hopeless = Dennis Hallum on Fandom).
ALIASES = {"hopeless": "hallum", "priest": "owsley"}
WRITER = re.compile(r"^\|[ \t]*(?:Writer|Plotter|Scripter)\d*(?:_\d+)?[ \t]*=[ \t]*(\S.*)$", re.M)


def deaccent(s):
    return "".join(ch for ch in unicodedata.normalize("NFD", s) if unicodedata.category(ch) != "Mn")


def names(s):
    """'Gene Colan & Jack Kirby' -> ['Gene Colan', 'Jack Kirby'] (pure)."""
    out = []
    for n in re.split(r"\s*(?:&|,|/|;|\band\b|\+)\s*", re.sub(r"\(.*?\)", "", str(s or ""))):
        n = re.sub(r"\s+Jr\.?$|\s+Sr\.?$", "", n.strip(), flags=re.I).strip()
        if len(n) > 2 and n.lower() not in SKIP:
            out.append(n)
    return out


def tokens(full_names):
    """Every lower-case, accent-free word of every name - a surname OR a one-word name matches (pure)."""
    return {deaccent(w).lower().strip(".") for n in full_names for w in n.split() if w.strip(".")}   # "Ram V" keeps "v"


def surname(n):
    return deaccent(n.split()[-1]).lower().strip(".")


def page_creators(text, rx=ROLE):
    """Creator names from a Fandom issue page's wikitext (pure)."""
    out = []
    for v in rx.findall(text or ""):
        v = re.sub(r"<!--.*?-->|<!-.*|\[\[|\]\]|\{\{.*?\}\}|\(.*?\)", "", v).split("|")[0].strip()
        if v and v not in out:
            out.append(v)
    return out


def page_year(text):
    m = re.search(r"\|\s*Year\s*=\s*(\d{4})", text or "")
    return int(m.group(1)) if m else None


def verdict(writer, artist, year, creators, pyear, page_writers=None):
    """None (fine / not judgeable) | 'both' | 'writer' | 'other-book' (pure, tested).
    'writer' needs the page to LIST a writer (many pages only credit the art) - Dec 9 trial: 3 of 5 writer-only
    flags were a pen name or a page with no writer field; every 'both' flag was a real error."""
    if not creators or pyear is None or year is None:
        return None
    if abs(pyear - year) > 1:
        return "other-book"
    tok = tokens(creators)
    w, a = names(writer), names(artist)
    hit = lambda n: surname(n) in tok or ALIASES.get(surname(n)) in tok
    w_hit = any(hit(n) for n in w)
    a_hit = any(hit(n) for n in a)
    if w and a and not w_hit and not a_hit:
        return "both"
    if w and not w_hit and a_hit and page_writers and len(creators) <= 12:
        return "writer"
    return None


def wiki_of(pub):
    p = str(pub or "").lower()
    return "Marvel" if "marvel" in p else "DC" if (p == "dc" or p.startswith("dc ") or "dc comics" in p) else None


def yr(v):
    m = re.match(r"\s*(\d{4})", str(v or ""))
    return int(m.group(1)) if m else None


def fetch(wiki, pages, cache):
    """Fill cache[f'{wiki}|{page}'] = {'y': year, 'c': [names]} (None when no page), 40 titles per call."""
    todo = [p for p in pages if f"{wiki}|{p}" not in cache or (cache[f"{wiki}|{p}"] or {}).get("v") != CACHE_V]
    for k in range(0, len(todo), 40):
        chunk = todo[k:k + 40]
        j = M.api(wiki, {"action": "query", "prop": "revisions", "rvprop": "content", "rvslots": "main",
                         "redirects": "1", "titles": "|".join(chunk)})
        q = j.get("query", {})
        alias = {x["from"]: x["to"] for x in q.get("normalized", []) + q.get("redirects", [])}
        got = {p["title"]: ((p.get("revisions") or [{}])[0].get("slots", {}).get("main", {}).get("content"))
               for p in q.get("pages", [])}
        for p in chunk:
            n = alias.get(p, p)
            n = alias.get(n, n)
            t = got.get(n)
            cache[f"{wiki}|{p}"] = {"y": page_year(t), "c": page_creators(t), "w": page_creators(t, WRITER), "v": CACHE_V} if t else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--all", action="store_true", help="re-check every Marvel/DC row")
    a = ap.parse_args()
    import openpyxl
    src = newest_xlsx()
    wb = openpyxl.load_workbook(src, read_only=True, data_only=True)
    ws = [w for w in wb.worksheets if w.title.startswith(INV)][-1]
    rows = ws.iter_rows(values_only=True)
    H = [str(h).strip() if h is not None else "" for h in next(rows)]
    g = lambda r, n: r[H.index(n)] if n in H else None
    links = json.load(open(LINKS)) if os.path.exists(LINKS) else {}
    smap = json.load(open(SMAP)) if os.path.exists(SMAP) else {}
    cache = json.load(open(CACHE)) if os.path.exists(CACHE) else {}
    state = json.load(open(STATE)) if os.path.exists(STATE) else {}
    prev = {}
    if os.path.exists(OUT):
        try:
            prev = {x["id"]: x for x in json.load(open(OUT)).get("items", [])}
        except (ValueError, KeyError):
            prev = {}

    books = []
    for r in rows:
        t = str(g(r, "Title") or "").strip()
        i, v = ni(g(r, "Issue #")), ni(g(r, "Volume")) or "1"
        wiki = wiki_of(g(r, "Publisher"))
        if not t or not i or not wiki:
            continue
        e = str(g(r, "#") or "").strip()
        rid = e or f"{t}|{i}|{v}|{g(r, 'Box #')}"
        u = links.get(f"{t.lower()}|||{i}|||{v}") or ""
        m = re.match(rf"https?://{wiki.lower()}\.fandom\.com/wiki/(.+)", u)
        own = f"{(smap.get(f'{t}|||{v}') or {}).get('fandom') or f'{t} Vol {v}'} {i}"
        page = urllib.parse.unquote(m.group(1)).replace("_", " ") if m else own
        sig = [t, i, v, yr(g(r, "Year")), str(g(r, "Writer(s)") or ""), str(g(r, "Artist(s)") or ""), page]
        books.append((rid, wiki, page, sig, str(g(r, "Box #") or ""), own))

    todo = [b for b in books if a.all or state.get(b[0]) != b[3]]
    print(f"SOURCE: {os.path.basename(src)}   Marvel/DC rows: {len(books)}   to check (new or changed): {len(todo)}")
    try:
        for wiki in ("Marvel", "DC"):
            fetch(wiki, sorted({b[2] for b in todo if b[1] == wiki} | {b[5] for b in todo if b[1] == wiki and b[5] != b[2]}), cache)
    except M.Outage as ex:
        json.dump(cache, open(CACHE, "w"))
        print(f"Fandom outage ({ex}) - cache saved, nothing else written; the next run resumes.")
        sys.exit(75)

    items, st = dict(prev), collections.Counter()
    checked_ids = {b[0] for b in todo}
    for k in list(items):
        if k in checked_ids or k not in {b[0] for b in books}:
            items.pop(k)                                   # re-judged below, or the row is gone
    for rid, wiki, page, sig, box, own in todo:
        c = cache.get(f"{wiki}|{page}")
        t, i, v, y, w, ar, _ = sig
        if not c:
            st["no Fandom page"] += 1
        else:
            vd = verdict(w, ar, y, c["c"], c["y"], c.get("w"))
            # Dec 9: a saved link that names ANOTHER volume can be the wrong thing (Black Panther #4 Vol 8 was linked
            # to Vol 9 #4). When the book's own-volume page fits the sheet's creators, report the LINK, not the credits.
            oc = cache.get(f"{wiki}|{own}") if own != page else None
            if vd in ("both", "writer") and oc and verdict(w, ar, y, oc["c"], oc["y"], oc.get("w")) is None:
                vd = "link"
            st[vd or "creators fit"] += 1
            if vd in ("both", "writer", "link"):
                items[rid] = {"id": rid, "title": t, "issue": i, "vol": v, "year": y, "box": box, "kind": vd,
                              "writer": w, "artist": ar, "page": page, "wiki": wiki, "pageYear": c["y"],
                              "pageCreators": c["c"][:12], **({"ownPage": own} if vd == "link" else {})}
        state[rid] = sig
    json.dump(cache, open(CACHE, "w"))
    json.dump(state, open(STATE, "w"))
    out = sorted(items.values(), key=lambda x: (x["kind"] != "both", x["title"], x["vol"], x["issue"]))
    json.dump({"source": os.path.basename(src), "items": out}, open(OUT, "w", encoding="utf-8"), indent=1,
              ensure_ascii=False)
    with open(CSV_OUT, "w", newline="", encoding="utf-8") as f:
        wr = csv.writer(f)
        wr.writerow(["#", "Title", "Issue", "Volume", "Year", "Box", "Kind", "Sheet Writer", "Sheet Artist",
                     "Fandom page", "Page year", "Page creators"])
        for x in out:
            wr.writerow([x["id"], x["title"], x["issue"], x["vol"], x["year"], x["box"], x["kind"], x["writer"],
                         x["artist"], x["page"], x["pageYear"], "; ".join(x["pageCreators"])])
    print("  checked this run: " + ", ".join(f"{k} {n}" for k, n in st.most_common()))
    both = sum(1 for x in out if x["kind"] == "both"); lk = sum(1 for x in out if x["kind"] == "link")
    print(f"  CREATORS FROM ANOTHER BOOK - listed: {len(out)}  (both wrong {both}, writer only {len(out) - both - lk}, "
          f"saved link names another volume {lk})")
    for x in out[:25]:
        print(f"    {x['kind']:6} #{x['id']} {x['title']} #{x['issue']} {x['year']} V{x['vol']} box {x['box']}: "
              f"{x['writer']} / {x['artist']}  ->  Fandom: {', '.join(x['pageCreators'][:4])}")
    print("REPORT ONLY - no cell written. Rows -> creator_clashes.csv; confirmed ones go in a y-gated fix list.")


if __name__ == "__main__":
    main()
