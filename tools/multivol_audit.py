#!/usr/bin/env python3
"""tools/multivol_audit.py -- every title with 2+ Fandom volumes, checked for the Dec 14 review patterns (Robert:
"review all other books that have multiple volumes for the same problems").

What the Batman / Captain America / X-Men / Spider-Man reviews kept finding, now checked for every such title:
  1. WRONG VOLUME - the book's own notes or writer belong to another volume of the same title
     (Box 48 "Batman Vol 2 #30" whose notes say "Batman (Tom King) #30"; "X-Men Vol 5 #2 ... Jed McKay").
  2. WRONG YEAR FOR THE VOLUME - the year fits another volume that has the issue, not the sheet's one.
  3. WRONG WRITER - the right volume, but the Writer(s) cell names nobody on the Fandom page (ASM Vol 6 #50 "Nick Spencer").
For each book: its issue number's page in every Fandom volume of the title that has it (volume_realign_cache.json says
which), read Year + writers, and score each volume: notes name one of its writers (strongest), the Writer(s) cell does,
the year fits (+/-1). A move is proposed only when ONE other volume clearly wins; a writer fix only when the sheet's
volume is right (year fits) and its Writer(s) cell shares no surname with the page.
Books a pasted Fandom link owns (public/overrides.json) are never proposed - the link already decided them.
READ-ONLY. Writes multivol_fix.json (brb_fix_rows.py format, by Entry #) + multivol_report.csv.
    python3 tools/multivol_audit.py
Cache: multivol_cache.json.
"""
import collections, csv, json, os, re, sys, time, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts")
VOLS = os.path.join(ROOT, "volume_realign_cache.json")
OVR = os.path.join(ROOT, "artifacts/comics-inventory/public/overrides.json")
CACHE = os.path.join(ROOT, "multivol_cache.json")
OUT = os.path.join(ROOT, "multivol_fix.json")
REPORT = os.path.join(ROOT, "multivol_report.csv")
API = {"Marvel": "https://marvel.fandom.com/api.php", "DC": "https://dc.fandom.com/api.php"}
UA = {"User-Agent": "brb-multivol-audit/1.0"}
FIELDS = ("Title", "Issue", "Publisher", "Year", "Volume", "Box", "Entry", "Writer", "Seller_Notes", "Content", "eBay_Title")


def books():
    s = open(DATA, encoding="utf-8").read()
    s = s[:s.find("\n  catalogs: {\n", 3000)]
    out = []
    for rec in s.split("\n  {\n"):
        if "Title: `" not in rec:
            continue
        g = lambda f: (re.search(r"\b" + f + r": `([^`]*)`", rec) or [0, ""])[1]
        out.append({f: g(f).strip() for f in FIELDS})
    return out


def fold(t):
    import unicodedata
    return "".join(c for c in unicodedata.normalize("NFKD", t or "") if not unicodedata.combining(c))


def surnames(names):
    names = fold(re.sub(r"<!--.*?-->", "", names or ""))
    out = set()
    for n in re.split(r"&|,|;| and |/", names or ""):
        w = re.findall(r"[A-Za-zÀ-ÿ'\-]+", n)
        if w and w[-1].lower() not in ("jr", "sr", "iii", "ii", "iv"):
            out.add(w[-1].lower())
        elif len(w) > 1:
            out.add(w[-2].lower())
    return {x for x in out if len(x) > 2}


def fetch(wiki, pages, cache):
    need = [p for p in pages if f"{wiki}|{p}" not in cache]
    for i in range(0, len(need), 50):
        chunk = need[i:i + 50]
        q = {"action": "query", "titles": "|".join(chunk), "prop": "revisions", "rvprop": "content", "rvslots": "main",
             "redirects": "1", "format": "json", "formatversion": "2"}
        r = None
        for _ in range(3):
            try:
                req = urllib.request.Request(API[wiki], data=urllib.parse.urlencode(q).encode(), headers=UA)
                r = json.load(urllib.request.urlopen(req, timeout=60)); break
            except Exception as e:      # retry a blip; an unanswered chunk is simply asked again next run
                print(f"  {wiki}: {e} - retry"); time.sleep(5)
        if r is None:
            continue
        back = {}
        for x in r["query"].get("normalized", []):
            back[x["to"]] = x["from"]
        for x in r["query"].get("redirects", []):
            back[x["to"]] = back.get(x["from"], x["from"])
        for p in r["query"].get("pages", []):
            asked = back.get(p["title"], p["title"])
            # a redirect to ANOTHER volume ("Spider-Man Vol 1 240" -> "Spider-Man Vol 2 240") means this volume has no such page
            av, rv = re.search(r" Vol (\d+) ", asked + " "), re.search(r" Vol (\d+) ", p["title"] + " ")
            if av and rv and av.group(1) != rv.group(1):
                cache[f"{wiki}|{asked}"] = {"missing": True, "year": 0, "writers": ""}
                continue
            wt = "" if p.get("missing") else ((p.get("revisions") or [{}])[0].get("slots", {}).get("main", {}).get("content", ""))
            y = re.search(r"^\s*\|\s*Year[ \t]*=[ \t]*(\d{4})", wt, re.M)
            ws = [re.sub(r"<!--.*?-->|<[^>]+>", "", w).strip() for w in re.findall(r"^\s*\|\s*Writer\d+_\d+[ \t]*=[ \t]*([^\n|]+)", wt, re.M)]
            cache[f"{wiki}|{asked}"] = {"missing": bool(p.get("missing")), "year": int(y.group(1)) if y else 0,
                                        "writers": "; ".join(dict.fromkeys(w.strip() for w in ws if w.strip()))}
        for p in chunk:
            cache.setdefault(f"{wiki}|{p}", {"missing": True, "year": 0, "writers": ""})
        time.sleep(0.3)
    return {p: cache.get(f"{wiki}|{p}") for p in pages}


def main():
    vols = json.load(open(VOLS)) if os.path.exists(VOLS) else {}
    owned = set(map(str, (json.load(open(OVR)) if os.path.exists(OVR) else {}).keys()))
    cache = json.load(open(CACHE)) if os.path.exists(CACHE) else {}
    todo = []
    for b in books():
        wiki = "Marvel" if b["Publisher"].startswith("Marvel") else "DC" if b["Publisher"].startswith("DC") else ""
        fv = vols.get(f"vols|{wiki}|{b['Title']}") if wiki else None
        if not fv or len(fv) < 2 or not re.fullmatch(r"\d+", b["Issue"].lstrip("#")):
            continue
        n = int(b["Issue"].lstrip("#"))
        cands = [v for v, d in fv.items() if n in d.get("issues", [])]
        if not cands:
            continue
        b.update(wiki=wiki, n=n, cands=cands, vol=b["Volume"] or "1")
        todo.append(b)
    print(f"books in titles with 2+ Fandom volumes: {len(todo)}")
    pages = collections.defaultdict(set)
    for b in todo:
        for v in set(b["cands"]) | {b["vol"]}:
            pages[b["wiki"]].add(f"{b['Title']} Vol {v} {b['n']}")
    info = {}
    for wiki, ps in pages.items():
        got = fetch(wiki, sorted(ps), cache)
        info.update({(wiki, p): x for p, x in got.items()})
        json.dump(cache, open(CACHE, "w"))
    have = {(b["Title"], b["Issue"].lstrip("#"), b["Volume"] or "1") for b in books()}
    fixes, rep, st = [], [], collections.Counter()
    for b in todo:
        y = int(b["Year"][:4]) if b["Year"][:4].isdigit() else 0
        wsur = surnames(b["Writer"])
        wfull = {re.sub(r"\s+", " ", fold(w).strip().lower()) for w in re.split(r"&|;|,| and ", b["Writer"] or "") if len(w.strip().split()) >= 2}
        # your own notes only: the eBay title was BUILT from the Writer(s) cell, so it repeats the error it should catch
        notes = fold(b["Seller_Notes"]).lower()
        score = {}
        for v in set(b["cands"]) | {b["vol"]}:
            pg = info.get((b["wiki"], f"{b['Title']} Vol {v} {b['n']}")) or {"missing": True}
            if pg.get("missing"):
                continue
            psur = surnames(pg["writers"])
            # FULL names only ("Eve L. Ewing" is not "Al Ewing"), or the notes naming this volume outright ("Vol 4 - Wood")
            full = [re.sub(r"\s+", " ", fold(w).strip().lower()) for w in pg["writers"].split(";") if len(w.strip().split()) >= 2]
            in_vol = False     # "Vol 8 - Ewing" labels in notes use the same broken numbering - never trusted alone
            in_notes = any(re.search(rf"(?<![a-z]){re.escape(x)}(?![a-z])", notes) for x in full) or in_vol
            score[v] = {"year": pg["year"], "writers": pg["writers"], "yfit": bool(y and pg["year"] and abs(pg["year"] - y) <= 1),
                        # same surname is not enough when both sides give first names ("Al Ewing" is not "Eve L. Ewing")
                        "wfit": bool(psur & wsur) and (not wfull or not full or bool(wfull & {fold(x) for x in full})),
                        "wsur": bool(psur & wsur), "nfit": in_notes, "vfit": in_vol}
        cur = score.get(b["vol"])
        rank = lambda v: (score[v]["nfit"] * 4 + score[v]["wfit"] * 2 + score[v]["yfit"] * 1)
        best = sorted(score, key=lambda v: -rank(v))
        top = best[0] if best else None
        clear = top and (len(best) == 1 or rank(best[0]) > rank(best[1]))
        row = {"entry": b["Entry"], "title": b["Title"], "issue": b["Issue"], "sheet_vol": b["vol"], "year": b["Year"], "box": b["Box"],
               "writer": b["Writer"], "action": "", "to_vol": "", "page_year": "", "page_writers": "", "why": ""}
        locked = b["Entry"] in owned
        dup = (b["Title"], str(b["n"]), top) in have if top else False
        if top and clear and top != b["vol"] and dup and (score[top]["nfit"] or score[top]["wfit"]):
            row.update(action="BOX DAY", to_vol=top, page_year=score[top]["year"], page_writers=score[top]["writers"],
                       why=f"looks like Vol {top} but you already have Vol {top} #{b['n']} - a second copy, or a different book?")
            st["box day (moving it would duplicate a book you have)"] += 1
        elif top and clear and top != b["vol"] and not score[top]["vfit"] and score[top]["nfit"] and not score[top]["wfit"] \
                and cur and cur["wfit"] and cur["yfit"]:
            # the notes name another volume's writer, but the Writer(s) cell and year both fit the sheet's volume - the
            # notes may be about a different printing / a legacy number ("No Surrender #678") -> a person decides
            row.update(action="REVIEW", to_vol=top, page_year=score[top]["year"], page_writers=score[top]["writers"],
                       why=f"your notes name {score[top]['writers']} (Vol {top}) but the writer + year fit Vol {b['vol']}")
            st["review (notes and writer disagree)"] += 1
        elif top and clear and top != b["vol"] and (score[top]["nfit"] or (score[top]["wfit"] and score[top]["yfit"])) \
                and not (cur and cur["nfit"]):
            t = score[top]
            new = {"Volume": top}
            if not t["yfit"] and t["year"]:
                new["Year"] = str(t["year"])
            if not t["wfit"] and t["writers"]:
                new["Writer(s)"] = t["writers"].replace("; ", " & ")
            why = ("your notes name " if t["nfit"] else "the writer + year match ") + f"{b['Title']} Vol {top} #{b['n']} ({t['year']}, {t['writers']})"
            row.update(action="MOVE (locked - left)" if locked else "MOVE", to_vol=top, page_year=t["year"], page_writers=t["writers"], why=why)
            st["move" + (" (locked)" if locked else "")] += 1
            if not locked and b["Entry"]:
                fixes.append({"title": b["Title"], "issue": b["Issue"], "box": b["Box"], "year": b["Year"], "volume": b["Volume"],
                              "where": {"#": b["Entry"]}, "set": new, "old": {},
                              "why": f"Dec 14 multi-volume audit: {why} - not Vol {b['vol']}"
                                     + (f" ({cur['year']}, {cur['writers']})" if cur else " (that volume has no such issue)") + "."})
        elif cur and cur["yfit"] and not cur["wsur"] and not cur["nfit"] and cur["writers"] and wsur and cur["writers"].count(";") < 2 and \
                not any(re.search(rf"(?<![a-z]){re.escape(x)}(?![a-z])", notes) for x in wfull) and \
                not any(score[v]["wfit"] for v in score):
            row.update(action="WRITER (locked - left)" if locked else "WRITER", to_vol=b["vol"], page_year=cur["year"], page_writers=cur["writers"],
                       why=f"Fandom {b['Title']} Vol {b['vol']} #{b['n']} is written by {cur['writers']}")
            st["writer" + (" (locked)" if locked else "")] += 1
            if not locked and b["Entry"]:
                fixes.append({"title": b["Title"], "issue": b["Issue"], "box": b["Box"], "year": b["Year"], "volume": b["Volume"],
                              "where": {"#": b["Entry"]}, "set": {"Writer(s)": cur["writers"].replace("; ", " & ")}, "old": {},
                              "why": f"Dec 14 multi-volume audit: {row['why']}, not {b['Writer']}."})
        elif not cur:
            row.update(action="CHECK", why=f"Fandom has no {b['Title']} Vol {b['vol']} #{b['n']} and no other volume clearly fits")
            st["check (no page for the sheet's volume, nothing clearly better)"] += 1
        elif not cur["yfit"]:
            row.update(action="CHECK", page_year=cur["year"], page_writers=cur["writers"], why="year doesn't fit the volume and nothing clearly better")
            st["check (year off, nothing clearly better)"] += 1
        else:
            st["ok"] += 1
        if row["action"]:
            rep.append(row)
    json.dump(fixes, open(OUT, "w"), indent=1, ensure_ascii=False)
    with open(REPORT, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rep[0].keys()) if rep else ["entry"]); w.writeheader(); w.writerows(rep)
    for k, v in sorted(st.items(), key=lambda x: -x[1]):
        print(f"  {v:6}  {k}")
    print(f"{len(fixes)} fixes -> {os.path.basename(OUT)}   report -> {os.path.basename(REPORT)}")


if __name__ == "__main__":
    main()
