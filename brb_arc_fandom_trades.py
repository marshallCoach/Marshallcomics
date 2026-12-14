#!/usr/bin/env python3
"""brb_arc_fandom_trades.py -- arcs from Fandom's STORYLINE and COLLECTED-EDITION pages (Robert, Dec 14:
"scan Fandom for any type of arc data for books missing it").

The first arc fetch (brb_arc_fetch) only read each issue's own StoryArc / story-title fields. Two other Fandom
sources name the story an issue belongs to, and both link TO the issue page, so a backlinks lookup finds them:
  1. DC storyline pages (Category:Storylines) - "Batman and Robin: Born to Kill", with First / Last issue.
     Part = issue - First + 1, Length = Last - First + 1 (same series + volume only).     -> "Stated (storyline page)"
     Dec 14: Marvel "Story Arc" pages too (Category:Story Arcs - "Agent of Weapon X", Name / First / Last), same rule.
  2. Trade paperbacks / hardcovers that reprint the issue:
       Marvel  "A-Force TPB Vol 1 1: Hypertime"  (ReprintOf1..N list the issues)
       DC      "Batman and Robin: Born to Kill (Collected)"  (StoryArcs field, else the title)
     The arc name is the trade's subtitle; part / length come from the trade's issues of THIS series + volume.
     Generic trades are ignored (omnibus, complete collection, epic collection, "by <creator>", Marvel classic-reprint lines,
     more than 12 issues of the series).                                                    -> "Collected edition"
A storyline page beats a trade; of several trades the smallest one holding the issue wins.

Safety: the issue page must be the sheet's book (its Year within 1 of the sheet year) or nothing is emitted.
Targets: a BLANK Story Arc, the "Standalone" label, or a "Mini-series (whole run)" stand-in (a cancelled ongoing
with several stories) - a real named arc from these pages replaces a stand-in (CLAUDE.md rule 10). READ-ONLY on the xlsx; writes arc_fandom_trades.csv for:
    python3 brb_apply_arcs.py --csv arc_fandom_trades.csv --fill-only            (dry run)
    python3 brb_apply_arcs.py --csv arc_fandom_trades.csv --fill-only --apply
Cached in arc_trades_cache.json (git-tracked, so a run on another machine starts warm); a network failure is never
cached; exits 75 on an outage (re-run resumes).
    python3 brb_arc_fandom_trades.py [--limit N]
"""
import argparse, collections, csv, json, os, re, sys, time, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
from brb_apply_arcs import newest_xlsx, ni, yr, INV, NEW_COLS, is_standalone   # noqa: E402

API = {"Marvel": "https://marvel.fandom.com/api.php", "DC": "https://dc.fandom.com/api.php"}
HOST = {"Marvel": "marvel.fandom.com", "DC": "dc.fandom.com"}
UA = "BRB-Comics-inventory-research/1.0 (personal collection cataloguing)"
CACHE = os.path.join(ROOT, "arc_trades_cache.json")
SERIES_MAP = os.path.join(ROOT, "artifacts/comics-inventory/public/series_map.json")
def bad_name(n):
    """Wiki fragments that are not a story name: '| Aliases =', bold-markup sentences, '*Teen Titans (Volume 3) #42'."""
    return (not n or len(n) > 80 or n[0] in "|*=#{[" or chr(39) * 2 in n
            or bool(re.search(r"\(Volume \d+\)|#\d", n)))


GENERIC = re.compile(r"(complete collection|omnibus|epic collection|ma[s]terworks|essential|showcase presents|compendium|"
                     r"library edition|deluxe|absolute edition|classic|treasury|^by |\bby [A-Z][a-z]+ [A-Z]|the saga of|"
                     r"^vol(ume)?\.? ?\d+$|^book \d+$|^part \d+$|^\d+$|year one$|^collection$|^the collection$)", re.I)
TRADE_M = re.compile(r"^(.+?) (TPB|HC|GN|Premiere HC|Digest|OGN)( Vol \d+)?( \d+)?: (.+)$")


class Outage(Exception):
    pass


def api(wiki, params):
    q = urllib.parse.urlencode({**params, "format": "json", "formatversion": "2"})
    for attempt in range(6):
        try:
            req = urllib.request.Request(f"{API[wiki]}?{q}", headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=40) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception:
            time.sleep(min(60, 5 * 2 ** attempt))
    raise Outage(wiki)


def unlink(s):
    """[[Page|Text]] -> Text, [[Page]] -> Page; drop templates / refs."""
    s = re.sub(r"\[\[(?:[^\]|]*\|)?([^\]]*)\]\]", r"\1", str(s or ""))
    s = re.sub(r"\{\{[^}]*\}\}|<[^>]+>", "", s)
    return re.sub(r"\s+", " ", s).strip(" ;,")


def field(wt, name, raw=False):
    m = re.search(rf"^[ \t]*\|[ \t]*{name}[ \t]*=[ \t]*(.*)$", wt, re.M)   # [ \t]: an empty field never eats the next line
    v = m.group(1).strip() if m else ""
    return v if raw else unlink(v)


def issue_ref(s):
    """'Batman and Robin Vol 2 #1' / 'Batman and Robin Vol 2 1' / '[[Batman and Robin Vol 2 1|...]]' -> (series, n)."""
    s = re.sub(r"\[\[([^|\]]+).*", r"\1", str(s or "")).strip()
    m = re.match(r"^(.+ Vol \d+) #?(\d+)$", s)
    return (m.group(1), int(m.group(2))) if m else (None, None)


KEEP = re.compile(r"^\s*\|\s*(Year|OfficialName|Name|Title|First|Last|StoryArcs|ReprintOf\d+)\s*=", re.M)
KEEP_CATS = ("Category:Storylines", "Category:Collected Editions", "Category:Story Arcs")   # Dec 14: + Marvel story arc pages


def slim(wt):
    """Only what this scanner reads (keeps the git-tracked cache small): the template fields above, plus
    any line linking '<Series> Vol N M' (a DC collected edition's contents)."""
    return "\n".join(l for l in wt.splitlines() if KEEP.match(l) or re.search(r"\[\[[^\]|]+ Vol \d+ \d+", l))[:8000]


def pages_content(wiki, titles, cache):
    """wikitext + categories for pages (50 per call), cached under 'page|<wiki>|<title>'."""
    need = [t for t in titles if f"page|{wiki}|{t}" not in cache]
    for i in range(0, len(need), 50):
        chunk = need[i:i + 50]
        j = api(wiki, {"action": "query", "prop": "revisions|categories", "rvprop": "content", "rvslots": "main",
                       "cllimit": "max", "redirects": "1", "titles": "|".join(chunk)})
        q = j.get("query", {})
        redir = {r["from"]: r["to"] for r in q.get("redirects", [])}
        got = {}
        for p in q.get("pages", []):
            wt = ((p.get("revisions") or [{}])[0].get("slots", {}).get("main", {}).get("content", "")) if not p.get("missing") else ""
            cats = [c["title"] for c in p.get("categories", [])]
            got[p["title"]] = {"wt": slim(wt), "cats": [c for c in cats if c in KEEP_CATS], "missing": bool(p.get("missing"))}
        for t in chunk:
            cache[f"page|{wiki}|{t}"] = got.get(redir.get(t, t)) or {"wt": "", "cats": [], "missing": True}
        time.sleep(0.3)
    return {t: cache[f"page|{wiki}|{t}"] for t in titles}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--out", default=os.path.join(ROOT, "arc_fandom_trades.csv"))
    a = ap.parse_args()

    import openpyxl
    src = newest_xlsx()
    wb = openpyxl.load_workbook(src, read_only=True, data_only=True)
    ws = [w for w in wb.worksheets if w.title.startswith(INV)][-1]
    rows = ws.iter_rows(values_only=True)
    H = [str(h).strip() if h is not None else "" for h in next(rows)]
    g = lambda r, n: (r[H.index(n)] if n in H and H.index(n) < len(r) else None)
    smap = json.load(open(SERIES_MAP)) if os.path.exists(SERIES_MAP) else {}
    cache = json.load(open(CACHE)) if os.path.exists(CACHE) else {}

    targets = {}
    for r in rows:
        t = str(g(r, "Title") or "").strip()
        arc = str(g(r, "Story Arc") or "").strip()
        mini = str(g(r, "Arc Confidence") or "").strip() == "Mini-series (whole run)"
        if not t or (arc and not is_standalone(arc) and not mini):   # blank, Standalone or a whole-run mini stand-in
            continue
        iss, v = ni(g(r, "Issue #")), ni(g(r, "Volume")) or "1"
        if not iss.isdigit():
            continue
        pub = str(g(r, "Publisher") or "")
        m = smap.get(f"{t}|||{v}") or {}
        wiki = m.get("wiki") or ("Marvel" if pub.startswith("Marvel") else "DC" if pub.startswith("DC") else None)
        if wiki not in API:
            continue
        base = re.sub(r"( Vol \d+) \d+$", r"\1", m.get("fandom") or f"{t} Vol {v}")
        if not re.search(r" Vol \d+$", base):
            base = f"{base} Vol {v}"
        k = (t, v, iss, yr(g(r, "Year")))
        targets.setdefault(k, {"title": t, "vol": v, "issue": iss, "year": k[3], "wiki": wiki, "series": base,
                               "page": f"{base} {int(iss)}"})
    todo = list(targets.values())
    if a.limit:
        todo = todo[:a.limit]
    print(f"SOURCE: {os.path.basename(src)}   Marvel/DC books with no arc (or Standalone): {len(todo)}")

    st, out, ex = collections.Counter(), [], collections.defaultdict(list)
    try:
        # 1) the issue pages themselves (year check) - batched
        by_wiki = collections.defaultdict(list)
        for b in todo:
            by_wiki[b["wiki"]].append(b["page"])
        issue = {}
        for wiki, pages in by_wiki.items():
            issue.update({(wiki, t): p for t, p in pages_content(wiki, sorted(set(pages)), cache).items()})
        json.dump(cache, open(CACHE, "w"))
        # 2) backlinks of each issue page -> storyline / collected candidates
        for n, b in enumerate(todo, 1):
            ip = issue[(b["wiki"], b["page"])]
            if ip.get("missing"):
                st["issue page not on the wiki"] += 1; continue
            py = yr(field(ip["wt"], "Year"))
            if b["year"] and py and abs(py - b["year"]) > 1:
                st["issue page is a different year - skipped"] += 1; continue
            # Dec 14: Marvel backlinks re-asked under "bl2" - they now also keep story-arc pages ("Agent of Weapon X")
            ck = f"{'bl2' if b['wiki'] == 'Marvel' else 'bl'}|{b['wiki']}|{b['page']}"
            if ck not in cache:
                j = api(b["wiki"], {"action": "query", "list": "backlinks", "bltitle": b["page"], "blnamespace": "0", "bllimit": "500"})
                cache[ck] = [p["title"] for p in j.get("query", {}).get("backlinks", [])
                             if b["wiki"] == "DC" and (p["title"].endswith("(Collected)") or " Vol " not in p["title"] and "(" not in p["title"])
                             or b["wiki"] == "Marvel" and (TRADE_M.match(p["title"]) or " Vol " not in p["title"])]
                time.sleep(0.25)
                if n % 100 == 0:
                    json.dump(cache, open(CACHE, "w")); print(f"  ...{n}/{len(todo)}")
            b["cands"] = cache[ck]
        json.dump(cache, open(CACHE, "w"))
        # 3) read the candidate pages
        cand_pages = collections.defaultdict(set)
        for b in todo:
            for c in b.get("cands", []):
                cand_pages[b["wiki"]].add(c)
        cp = {}
        for wiki, ps in cand_pages.items():
            cp.update({(wiki, t): p for t, p in pages_content(wiki, sorted(ps), cache).items()})
        json.dump(cache, open(CACHE, "w"))
    except Outage as e:
        json.dump(cache, open(CACHE, "w"))
        print(f"Fandom ({e}) unreachable - progress cached, re-run to resume"); sys.exit(75)

    def url(wiki, page):
        return f"https://{HOST[wiki]}/wiki/{urllib.parse.quote(page.replace(' ', '_'))}"

    for b in todo:
        if "cands" not in b:
            continue
        n_iss = int(b["issue"])
        best = None                                # (rank, size, vals)
        for c in b["cands"]:
            p = cp.get((b["wiki"], c)) or {}
            wt, cats = p.get("wt", ""), p.get("cats", [])
            if b["wiki"] == "DC" and "Category:Storylines" in cats or b["wiki"] == "Marvel" and "Category:Story Arcs" in cats:
                fs, fn = issue_ref(field(wt, "First", raw=True)); ls, ln = issue_ref(field(wt, "Last", raw=True))
                name = field(wt, "OfficialName") or field(wt, "Name") or field(wt, "Title") or re.sub(r"\s*\([^)]*Story Arc\)$", "", c).split(": ", 1)[-1]
                if bad_name(name) or GENERIC.search(name):
                    continue
                # only a storyline whose First..Last covers THIS book in THIS series counts - a page that merely
                # mentions the issue (52 #1 on "New Teen Titans", a crossover in other titles) is not its arc
                if not (fs == b["series"] and ls == b["series"] and fn and ln and fn <= n_iss <= ln and ln - fn <= 24):
                    continue
                part, length = str(n_iss - fn + 1), str(ln - fn + 1)
                vals = {"Story Arc": name, "Arc Part": part, "Arc Length": length, "Finale Issue #": str(ln) if length else "",
                        "Arc Confidence": "Stated (storyline page)", "Arc Source": url(b["wiki"], c)}
                cand = (0, int(length or 99), vals)
            else:
                if b["wiki"] == "Marvel":
                    m = TRADE_M.match(c)
                    if not m:
                        continue
                    name = m.group(5).strip()
                    reps = [issue_ref(x) for x in re.findall(r"\|\s*ReprintOf\d+\s*=\s*([^\n|]+)", wt)]
                else:
                    if "Category:Collected Editions" not in cats:
                        continue
                    name = (field(wt, "StoryArcs").split(";")[0].split(": ", 1)[-1].strip()
                            or re.sub(r"\s*\(Collected\)$", "", c).split(": ", 1)[-1].strip())
                    reps = [issue_ref(x) for x in re.findall(r"\[\[([^\]|]+ Vol \d+ \d+)", wt)]
                if bad_name(name) or GENERIC.search(name) or name.lower() == b["title"].lower():
                    continue
                mine = sorted({nn for s, nn in reps if s == b["series"] and nn})
                if n_iss not in mine or len(mine) > 12:
                    continue                       # not reprinted here / an omnibus
                per = collections.Counter(s for s, nn in reps if s and nn)
                if per and per.most_common(1)[0][0] != b["series"] and per[b["series"]] < per.most_common(1)[0][1]:
                    continue                       # this series is only a bonus reprint in someone else's trade
                if mine != list(range(mine[0], mine[-1] + 1)):
                    continue                       # scattered issues (bonus extras), not one story
                run = mine
                vals = {"Story Arc": name, "Arc Part": str(n_iss - run[0] + 1) if run else "",
                        "Arc Length": str(len(run)) if run else "", "Finale Issue #": str(run[-1]) if run else "",
                        "Arc Confidence": "Collected edition", "Arc Source": url(b["wiki"], c)}
                cand = (1, len(mine), vals)
            if best is None or cand[:2] < best[:2]:
                best = cand
        if not best:
            st["no storyline or named trade"] += 1; continue
        kind = "storyline page" if best[0] == 0 else "collected edition"
        st[f"ARC from a {kind}"] += 1
        v = best[2]
        if len(ex[kind]) < 8:
            ex[kind].append(f"{b['title']} #{b['issue']} (Vol {b['vol']}) -> {v['Story Arc']}" + (f" pt {v['Arc Part']}/{v['Arc Length']}" if v["Arc Part"] else ""))
        out.append({"title": b["title"], "issue": b["issue"], "sheet_volume": b["vol"], "year": b["year"] or "",
                    **{c: v.get(c, "") for c in NEW_COLS}})

    with open(a.out, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=["title", "issue", "sheet_volume", "year", *NEW_COLS])
        w.writeheader(); w.writerows(out)
    for k, nn in st.most_common():
        print(f"  {nn:>5}  {k}")
    for k, l in ex.items():
        print(f"\n{k} - e.g."); [print(f"    {e}") for e in l]
    print(f"\n{len(out)} books -> {os.path.basename(a.out)}")
    print("Next (dry run): python3 brb_apply_arcs.py --csv arc_fandom_trades.csv --fill-only")


if __name__ == "__main__":
    main()
