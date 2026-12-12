#!/usr/bin/env python3
"""tools/fastfix_suggest.py - READ-ONLY (Dec 12): put more Data Fix books on Fix mode's One-key list.

Fix mode shows a book as One-key when its Fandom page is verified. Books whose SHEET TITLE is not Fandom's name never
verify - exactly the ones datafix_forensics found (format slips, banner / caption titles, typos). For every Marvel/DC
book still on Data Fix (no cover, or cover but missing data) that is not verified yet, this tries Fandom pages built
from title variants and keeps a page only when:
  * exactly ONE candidate page exists for that issue number, and
  * its Year is within 1 of the sheet's Year, and
  * the sheet's writer/artist surnames overlap the page's creators (when the sheet has any).
Accepted pages go to public/fixmode_hints.json -> "suggested" {Title|||Issue|||Vol: {page, wiki, why}}; Fix mode shows
them One-key ("✓ Fandom checked ... your title differs"). Nothing touches the xlsx; Robert's Y in Fix mode = a normal
export, applied by the usual pipeline.

    python3 tools/fastfix_suggest.py            # uses + refreshes titlevol_cache.json
"""
import csv, json, os, re, sys, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT); sys.path.insert(0, os.path.join(ROOT, "tools"))
import title_volume_resolve as T          # noqa: E402
from brb_cover_era import lookup          # noqa: E402

HINTS = os.path.join(ROOT, "artifacts/comics-inventory/public/fixmode_hints.json")
BANNER = re.compile(r"^(dawn of dc|dc all in|all in|infinite frontier|dc universe rebirth|rebirth|marvel now!?|fresh start|"
                    r"marvel legacy|milestone returns|planet dc|free comic book day|fcbd|marvel knights|bloodhunt|blood hunt|"
                    r"dark nights|future state|dc k\.?o\.?|empyre|king in black|war of the realms)\s*[:—-]\s*", re.I)


def variants(title, guess):
    """candidate Fandom series names for a sheet title (most specific first)."""
    out = []
    add = lambda s: s and s not in out and out.append(s.strip())
    g = re.match(r"title = '([^']+)'", guess or "")
    if g: add(g.group(1))
    t = title.strip()
    add(t)
    add(re.sub(r"^The\s+", "", t))
    add(t.replace(" & ", " and ")); add(t.replace(" and ", " & "))
    add(t.replace(" — ", ": ").replace(" - ", ": "))
    add(re.sub(r"\s*[—-]\s*", " ", t))
    add(BANNER.sub("", t))
    add(t.replace("Bloodhunt", "Blood Hunt")); add(t.replace("Blood Hunt", "Bloodhunt"))
    add(t.replace("World's", "Worlds'")); add(t.replace("Worlds'", "World's"))
    add(re.sub(r"\s*:\s*", " ", t))
    return [v for v in out if v]


def main():
    R = T.rows(open(T.DATA).read())
    covers = json.load(open(os.path.join(ROOT, "covers.json")))
    smap = json.load(open(T.SMAP))
    hints = json.load(open(HINTS))
    ver = hints.get("verified", {})
    resolved = json.load(open(os.path.join(ROOT, "artifacts/comics-inventory/public/resolved_flags.json")))
    guesses = {}
    fx = os.path.join(ROOT, "datafix_forensics_1212.csv")
    if os.path.exists(fx):
        for x in csv.DictReader(open(fx)):
            guesses[x["entry"]] = x["best_guess"]
    cache = json.load(open(T.CACHE)) if os.path.exists(T.CACHE) else {"pages": {}, "search": {}}
    import brb_mini_arcs as M

    todo = []
    for r in R:
        w = T.wiki_of(r.get("Publisher"))
        iss = str(r.get("Issue") or "").strip()
        vol = str(r.get("Volume") or "1").strip() or "1"
        if not w or not re.fullmatch(r"\d+(?:\.\d+)?", iss):
            continue
        e, _ = lookup(covers, r["Title"], iss, vol)
        problem = "no-cover" if not (e and e.get("url")) else ("cover-no-data" if any(not str(r.get(k) or "").strip() for k in ("Writer", "Artist", "Pub_Date", "Volume", "Year")) else None)
        cid = f'{r["Title"].strip()}|||{iss}|||{str(r.get("Box") or "").strip()}'
        if not problem or problem in resolved.get(cid, []) or iss in ver.get(f'{r["Title"].strip()}|||{vol}', []):
            continue
        y = int(r["Year"][:4]) if str(r.get("Year") or "")[:4].isdigit() else None
        cands = []
        for name in variants(r["Title"], guesses.get(r.get("Entry"), "")):
            sm = (smap.get(f"{name}|||{vol}") or {}).get("fandom") if isinstance(smap.get(f"{name}|||{vol}"), dict) else None
            for base in ([sm] if sm else []) + [f"{name} Vol {vol}"] + [f"{name} Vol {v}" for v in ("1", "2", "3", "4", "5", "6") if v != vol]:
                p = f"{base} {iss}"
                if p not in cands:
                    cands.append(p)
        todo.append((r, w, y, cands[:24]))
    need = {}
    for r, w, y, cands in todo:
        for p in cands:
            if f"{w}|{p}" not in cache["pages"]:
                need.setdefault(w, []).append(p)
    for w, pages in need.items():
        pages = list(dict.fromkeys(pages))
        print(f"fetching {len(pages)} {w} pages...")
        for k in range(0, len(pages), 45):
            ch = pages[k:k + 45]
            try:
                j = M.api(w, {"action": "query", "prop": "revisions", "rvprop": "content", "rvslots": "main", "redirects": "1", "titles": "|".join(ch)})
            except Exception as ex:
                print("  fandom error:", ex); continue
            q = j.get("query", {})
            al = {x["from"]: x["to"] for x in q.get("normalized", []) + q.get("redirects", [])}
            got = {p["title"]: (p.get("revisions") or [{}])[0].get("slots", {}).get("main", {}).get("content") for p in q.get("pages", [])}
            for p in ch:
                n = al.get(al.get(p, p), al.get(p, p))
                cache["pages"][f"{w}|{p}"] = T.page_info(got[n]) if got.get(n) else None
            time.sleep(0.25)
        json.dump(cache, open(T.CACHE, "w"))

    sugg, held = {}, []
    for r, w, y, cands in todo:
        own = set(T.surnames(r.get("Writer"), r.get("Artist")))
        ok = []
        for p in cands:
            info = cache["pages"].get(f"{w}|{p}")
            if not info or not info.get("y") or y is None or abs(info["y"] - y) > 1:
                continue
            if own and not own & set(info.get("c") or []):
                continue
            ok.append(p)
        key = f'{r["Title"].strip()}|||{str(r.get("Issue")).strip()}|||{str(r.get("Volume") or "1").strip() or "1"}'
        pages = list(dict.fromkeys(ok))
        if len(pages) == 1:
            series = T.ISSUE_PAGE.match(pages[0])
            why = f"✓ Fandom checked: '{pages[0]}' exists, year fits" + (", creators match" if own else "")
            if series and series.group(1) != r["Title"].strip():
                why += f" - Fandom names the series '{series.group(1)}'"
            sugg[key] = {"page": pages[0], "wiki": w, "why": why}
        elif len(pages) > 1:
            held.append((key, pages))
    hints["suggested"] = sugg
    json.dump(hints, open(HINTS, "w"), indent=0, ensure_ascii=False)
    print(f"Data Fix Marvel/DC books not verified: {len(todo)}   one clear Fandom page: {len(sugg)}   ambiguous (held): {len(held)}")
    for k, v in list(sugg.items())[:25]:
        print("  +", k, "->", v["page"])
    for k, p in held[:8]:
        print("  ? ", k, "->", " | ".join(p[:3]))


if __name__ == "__main__":
    main()
