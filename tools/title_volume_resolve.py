#!/usr/bin/env python3
"""Title / volume resolver (Dec 10) - REPORT ONLY: writes proposal fix lists, never touches the xlsx.

For every Marvel/DC book whose own Fandom page ("<Title> Vol <V> <Issue>", or its series_map name) is missing or
was published years away from the sheet's Year, search Fandom for "<Title> <Issue>" and keep only issue pages of the
SAME issue number. A candidate is accepted only when:
  * its Year is within 1 of the sheet Year, AND
  * its creators include the sheet's writer or artist (when the sheet has any), AND
  * it is the ONLY candidate passing both (a tie is held, never guessed).
Books with no sheet creators are accepted only for a volume-only change of the same series.

Outputs (root):
  titlevol_volume_<tag>.json  - Volume-only fixes (same series, other volume)       -> brb_fix_rows.py
  titlevol_title_review_<tag>.csv - Title (+Volume) PROPOSALS for review only: most are naming conventions (World's Finest
                                vs Fandom "Worlds' Finest") that belong in series_map, not a renamed cell
  titlevol_hold_<tag>.csv     - everything not decided, with the reason
Each fix list holds at most 70 rows (brb_guard row_fixes limit is 75 cells); extra rows spill to _b, _c ...

    python3 tools/title_volume_resolve.py            # uses + refreshes titlevol_cache.json
"""
import collections, csv, datetime, json, os, re, sys, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
DATA = os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts")
SMAP = os.path.join(ROOT, "series_map.json")
CACHE = os.path.join(ROOT, "titlevol_cache.json")
ISSUE_PAGE = re.compile(r"^(.+) Vol (\d+) (\S+)$")
CREDIT = re.compile(r"^\|[ \t]*(?:Writer|Penciler|Inker|Artist|CoverArtist|Plotter|Scripter|Layouts|Breakdowns|Finishes)"
                    r"\d*(?:_\d+)?[ \t]*=[ \t]*(\S.*)$", re.M)


def rows(src):
    """data3.ts -> list of {field: value} (pure)."""
    a, b = src.index("\n  comics: ["), src.index("\n  boxes: [")
    out = []
    for chunk in re.split(r"\n  \{", src[a:b])[1:]:
        f = dict(re.findall(r"\b([A-Za-z_]+): `([^`]*)`", chunk))
        if f.get("Title"):
            out.append(f)
    return out


def wiki_of(pub):
    p = str(pub or "").lower()
    return "Marvel" if "marvel" in p else "DC" if (p == "dc" or p.startswith("dc ") or "dc comics" in p) else None


def norm(t):
    """Series name for comparing: lower, no leading 'The', punctuation folded (pure)."""
    t = re.sub(r"^the\s+", "", str(t).lower().strip())
    return re.sub(r"[^a-z0-9]+", " ", t.replace("&", " and ")).strip()


def surnames(*fields):
    out = set()
    for f in fields:
        for n in re.split(r"\s*(?:&|,|/|;|\band\b|\+)\s*", re.sub(r"\(.*?\)", "", str(f or ""))):
            n = re.sub(r"\s+(Jr|Sr)\.?$", "", n.strip(), flags=re.I)
            if len(n) > 2 and n.lower() not in ("various", "unknown", "n/a", "none"):
                out.add(n.split()[-1].lower().strip("."))
    return out


def page_info(text):
    """{'y': year, 'c': {creator surnames}} from an issue page's wikitext (pure)."""
    y = re.search(r"\|\s*Year\s*=\s*(\d{4})", text or "")
    names = set()
    for v in CREDIT.findall(text or ""):
        v = re.sub(r"<!--.*?-->|\[\[|\]\]|\{\{.*?\}\}|\(.*?\)", "", v).split("|")[0].strip()
        if v:
            names.add(v.split()[-1].lower().strip("."))
    return {"y": int(y.group(1)) if y else None, "c": sorted(names)}


def decide(book, cands):
    """book: {title, base, vol, issue, year, creators:set}; cands: {page: {'y','c'}} -> (verdict, page | reason).
    verdict 'volume' | 'title' | 'hold' (pure, tested)."""
    fit = {}
    for p, info in cands.items():
        m = ISSUE_PAGE.match(p)
        if not m or m.group(3) != book["issue"] or not info or info.get("y") is None:
            continue
        if abs(info["y"] - book["year"]) > 1:
            continue
        fit[p] = info
    if not fit:
        return "hold", "no Fandom issue page of this issue number fits the year"
    same = lambda p: norm(ISSUE_PAGE.match(p).group(1)) in (norm(book["base"]), norm(book["title"]))
    if book["creators"]:
        hit = [p for p, i in fit.items() if book["creators"] & set(i["c"])]
        if len(hit) != 1:
            return "hold", (f"{len(hit)} year-fitting pages share the sheet's creators" if hit
                            else f"{len(fit)} page(s) fit the year but none credit the sheet's creators")
        p = hit[0]
    else:
        pick = [p for p in fit if same(p)]
        if len(pick) != 1:
            return "hold", "no creators on the sheet to confirm a series change"
        p = pick[0]
    vol, series = ISSUE_PAGE.match(p).group(2), norm(ISSUE_PAGE.match(p).group(1))
    if series == norm(book["title"]):
        return ("volume", p) if vol != book["vol"] else ("hold", "own page already fits - nothing to change")
    if series == norm(book["base"]):   # Dec 10: series_map names ANOTHER series (Green Lantern -> Absolute Green Lantern)
        return "hold", f"series_map sends this title to '{ISSUE_PAGE.match(p).group(1)}' - check series_map, not the Volume"
    return "title", p


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--hints", action="store_true",
                    help="only write public/fixmode_hints.json (Fix mode's 'is this book's Fandom page verified?'), no fix lists")
    args = ap.parse_args()
    import brb_mini_arcs as M
    R = rows(open(DATA).read())
    smap = json.load(open(SMAP)) if os.path.exists(SMAP) else {}
    cache = json.load(open(CACHE)) if os.path.exists(CACHE) else {"pages": {}, "search": {}}
    save = lambda: json.dump(cache, open(CACHE, "w"))

    def fetch(wiki, pages):
        todo = [p for p in pages if f"{wiki}|{p}" not in cache["pages"]]
        for k in range(0, len(todo), 45):
            ch = todo[k:k + 45]
            j = M.api(wiki, {"action": "query", "prop": "revisions", "rvprop": "content", "rvslots": "main",
                             "redirects": "1", "titles": "|".join(ch)})
            q = j.get("query", {})
            al = {x["from"]: x["to"] for x in q.get("normalized", []) + q.get("redirects", [])}
            got = {p["title"]: (p.get("revisions") or [{}])[0].get("slots", {}).get("main", {}).get("content")
                   for p in q.get("pages", [])}
            for p in ch:
                n = al.get(al.get(p, p), al.get(p, p))
                cache["pages"][f"{wiki}|{p}"] = page_info(got[n]) if got.get(n) else None
            time.sleep(0.2)

    # 1. own pages
    books = []
    for r in R:
        w = wiki_of(r.get("Publisher"))
        y = r.get("Year", "")[:4]
        if not w or not y.isdigit() or not r.get("Entry"):
            continue
        t, i, v = r["Title"].strip(), r["Issue"].lstrip("#").strip(), (r.get("Volume") or "1").strip()
        base = ((smap.get(f"{t}|||{v}") or {}).get("fandom") or f"{t} Vol {v}").rsplit(" Vol ", 1)[0]
        books.append({"r": r, "wiki": w, "title": t, "base": base, "vol": v, "issue": i, "year": int(y),
                      "own": f"{base} Vol {v} {i}", "creators": surnames(r.get("Writer"), r.get("Artist"))})
    for w in ("Marvel", "DC"):
        fetch(w, sorted({b["own"] for b in books if b["wiki"] == w}))
    save()
    bad = [b for b in books if not (cache["pages"].get(f"{b['wiki']}|{b['own']}") or {}).get("y")
           or abs(cache["pages"][f"{b['wiki']}|{b['own']}"]["y"] - b["year"]) > 1]
    print(f"Marvel/DC books {len(books)}   own page missing or years off: {len(bad)}", flush=True)

    # 2. search candidates
    for n, b in enumerate(bad):
        for q in (f"{b['title']} {b['issue']}", f"{b['title']} {b['issue']} {b['year']}"):
            k = f"{b['wiki']}|{q}"
            if k not in cache["search"]:
                j = M.api(b["wiki"], {"action": "query", "list": "search", "srsearch": q, "srnamespace": "0", "srlimit": "15"})
                cache["search"][k] = [x["title"] for x in j.get("query", {}).get("search", [])]
                time.sleep(0.2)
        if n % 100 == 0:
            save(); print(f"  searched {n}/{len(bad)}", flush=True)
    save()
    for w in ("Marvel", "DC"):
        want = set()
        for b in bad:
            if b["wiki"] != w:
                continue
            for q in (f"{b['title']} {b['issue']}", f"{b['title']} {b['issue']} {b['year']}"):
                want |= {p for p in cache["search"][f"{w}|{q}"] if (ISSUE_PAGE.match(p) or [None] * 4)[3] == b["issue"]}
        fetch(w, sorted(want))
    save()

    # 3. decide
    tag = datetime.date.today().strftime("%m%d")
    out = {"volume": [], "title": []}
    hold = []
    seen_title = {}
    for b in books:   # the sheet's own spelling for a Fandom series, so a title fix reuses it
        seen_title.setdefault((b["wiki"], norm(b["base"])), b["title"])
    why = collections.Counter()
    hints = {}   # Dec 10: Fix mode - every Marvel/DC book NOT listed here has a verified own page
    for b in bad:
        cands = {}
        for q in (f"{b['title']} {b['issue']}", f"{b['title']} {b['issue']} {b['year']}"):
            for p in cache["search"][f"{b['wiki']}|{q}"]:
                if f"{b['wiki']}|{p}" in cache["pages"]:
                    cands[p] = cache["pages"][f"{b['wiki']}|{p}"]
        v, p = decide(b, cands)
        r = b["r"]
        hints[f"{b['title']}|||{b['issue']}|||{b['vol']}"] = (
            {"s": "hold", "why": p} if v == "hold" else
            {"s": v, "page": p, "wiki": b["wiki"], "why": f"Fandom '{p}' ({cache['pages'][b['wiki'] + '|' + p]['y']}) fits the year"
             + (" and credits the sheet's creators" if b["creators"] else "")})
        why[v if v != "hold" else f"hold: {p}"] += 1
        if v == "hold":
            hold.append([r["Entry"], b["title"], b["issue"], b["vol"], b["year"], r["Box"], b["wiki"], p]); continue
        m = ISSUE_PAGE.match(p)
        newt = seen_title.get((b["wiki"], norm(m.group(1))), m.group(1))
        sets = {"Volume": int(m.group(2))} if v == "volume" else {"Title": newt, "Volume": int(m.group(2))}
        olds = {"Volume": b["vol"]} if v == "volume" else {"Title": b["title"], "Volume": b["vol"]}
        info = cache["pages"][f"{b['wiki']}|{p}"]
        out[v].append({"title": r["Title"], "issue": b["issue"], "box": r["Box"], "year": str(b["year"]), "volume": b["vol"],
                       "where": {"#": r["Entry"]}, "set": sets, "old": olds,
                       "why": f"own page '{b['own']}' missing/years off; Fandom '{p}' ({info['y']}) fits the year"
                              + (f" and credits {', '.join(sorted(b['creators'] & set(info['c'])))}" if b["creators"] else "")})
    if args.hints:
        out_h = os.path.join(ROOT, "artifacts/comics-inventory/public/fixmode_hints.json")
        badset = {id(b) for b in bad}
        verified = {}   # Dec 10: ONLY books whose own page was fetched and fits get Fix mode's green tick
        for b in books:
            if id(b) not in badset:
                verified.setdefault(f"{b['title']}|||{b['vol']}", set()).add(b["issue"])
        verified = {k: sorted(v) for k, v in sorted(verified.items())}
        json.dump({"built": datetime.date.today().isoformat(), "checked": len(books), "verified": verified, "unverified": hints},
                  open(out_h, "w"), ensure_ascii=False, separators=(",", ":"))
        print(f"wrote fixmode_hints.json: {len(books)} Marvel/DC books checked, {len(hints)} without a verified page")
        return
    with open(os.path.join(ROOT, f"titlevol_title_review_{tag}.csv"), "w", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["#", "Title", "Issue", "Volume", "Year", "Box", "Fandom title", "Fandom volume", "Why"])
        for f in sorted(out["title"], key=lambda f: (f["title"], f["set"]["Title"])):
            w.writerow([f["where"]["#"], f["title"], f["issue"], f["volume"], f["year"], f["box"], f["set"]["Title"], f["set"]["Volume"], f["why"]])
    print(f"wrote titlevol_title_review_{tag}.csv: {len(out['title'])} title proposals (review only)")
    for v, fx in [("volume", out["volume"])]:
        for k in range(0, len(fx), 70):
            name = f"titlevol_{v}_{tag}{'' if k == 0 else '_' + 'bcdefgh'[k // 70 - 1]}.json"
            json.dump(fx[k:k + 70], open(os.path.join(ROOT, name), "w"), indent=1, ensure_ascii=False)
            print(f"wrote {name}: {len(fx[k:k + 70])} fixes")
    with open(os.path.join(ROOT, f"titlevol_hold_{tag}.csv"), "w", newline="") as fh:
        csv.writer(fh).writerows([["#", "Title", "Issue", "Volume", "Year", "Box", "Wiki", "Why held"]] + hold)
    for k, n in why.most_common():
        print(f"  {n:5}  {k}")
    print("REPORT ONLY - nothing written to the xlsx. Review, then brb_fix_rows.py <list> (dry run) and --apply.")


if __name__ == "__main__":
    main()
