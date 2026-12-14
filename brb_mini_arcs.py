#!/usr/bin/env python3
"""brb_mini_arcs.py -- a finished mini-series of 6 issues or fewer is ONE story arc (Robert, Dec 5).

READ-ONLY on the xlsx. Writes mini_arcs.csv for the existing arc writer:
    python3 brb_apply_arcs.py --csv mini_arcs.csv --fill-only            (dry run)
    python3 brb_apply_arcs.py --csv mini_arcs.csv --fill-only --apply    (y-gated)
which only fills rows whose Story Arc is BLANK - named arcs and events are never overwritten.

A series (Title + Volume) qualifies when:
  * none of your copies of it has a Story Arc yet
  * it is Marvel or DC (their Fandom wikis list every issue; other publishers are reported, skipped)
  * Fandom has issues 1..N of that volume with N between 2 and --max (default 6) - the series'
    REAL length, not how many you own (Absolute Martian Manhunter #1-3 owned, but it ran 12+)
  * the last issue came out at least --ended-days (default 45) ago, so a new ongoing that only has
    3 issues so far is not mistaken for a mini
Each book gets: Story Arc = the series title, Arc Part = its issue, Arc Length = N, Finale = N,
Arc Confidence = "Mini-series (whole run)", Arc Source = the Fandom volume page.

Cached in mini_arc_cache.json (a network failure is never cached); exits 75 on an outage.
    python3 brb_mini_arcs.py [--max 6] [--limit N]
"""
import argparse, collections, csv, datetime, json, os, re, sys, time, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
from brb_apply_arcs import newest_xlsx, ni, yr, INV, NEW_COLS   # noqa: E402

API = {"Marvel": "https://marvel.fandom.com/api.php", "DC": "https://dc.fandom.com/api.php"}
HOST = {"Marvel": "marvel.fandom.com", "DC": "dc.fandom.com"}
UA = "BRB-Comics-inventory-research/1.0 (personal collection cataloguing)"
CACHE = os.path.join(ROOT, "mini_arc_cache.json")
SERIES_MAP = os.path.join(ROOT, "artifacts/comics-inventory/public/series_map.json")
MONTHS = {m: i for i, m in enumerate(["january", "february", "march", "april", "may", "june", "july", "august",
                                      "september", "october", "november", "december"], 1)}


# Dec 6: a run of Annuals, Giants, Specials or anthologies is several separate stories, not one arc
NOT_ONE_STORY = re.compile(r"\b(annual|giant|giant-size|king-size|special|specials|one-shot|free comic book day|fcbd|"
                           r"holiday|halloween|christmas|anthology|tales|stories|presents|showcase|digest|sampler)\b", re.I)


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


def issue_pages(wiki, base):
    """Numbers of every '<base> <n>' page on the wiki (main namespace)."""
    nums, cont = set(), {}
    pat = re.compile(rf"^{re.escape(base)} (\d+)$")
    while True:
        j = api(wiki, {"action": "query", "list": "allpages", "apprefix": base + " ", "apnamespace": "0",
                       "aplimit": "500", **cont})
        for p in j.get("query", {}).get("allpages", []):
            m = pat.match(p.get("title", ""))
            if m:
                nums.add(int(m.group(1)))
        if "continue" not in j:
            return nums
        cont = {"apcontinue": j["continue"]["apcontinue"]}


def release_date(wiki, page):
    j = api(wiki, {"action": "query", "prop": "revisions", "rvprop": "content", "rvslots": "main",
                   "redirects": "1", "titles": page})
    pages = j.get("query", {}).get("pages", [])
    text = (pages[0].get("revisions") or [{}])[0].get("slots", {}).get("main", {}).get("content", "") if pages else ""
    m = re.search(r"\|\s*ReleaseDate\s*=\s*([A-Z][a-z]+) (\d{1,2}), (\d{4})", text)
    if m and m.group(1).lower() in MONTHS:
        return datetime.date(int(m.group(3)), MONTHS[m.group(1).lower()], int(m.group(2)))
    y = re.search(r"\|\s*Year\s*=\s*(\d{4})", text)
    mo = re.search(r"\|\s*Month\s*=\s*(\d{1,2}|[A-Za-z]+)", text)
    if y:
        mv = mo.group(1).lower() if mo else "12"
        mnum = int(mv) if mv.isdigit() else MONTHS.get(mv, 12)
        return datetime.date(int(y.group(1)), max(1, min(12, mnum)), 1)
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--max", type=int, default=6, help="longest series that counts as a mini (default 6)")
    ap.add_argument("--ended-days", type=int, default=45)
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--out", default=os.path.join(ROOT, "mini_arcs.csv"))
    a = ap.parse_args()

    import openpyxl
    src = newest_xlsx()
    wb = openpyxl.load_workbook(src, read_only=True, data_only=True)
    ws = [w for w in wb.worksheets if w.title.startswith(INV)][-1]
    rows = ws.iter_rows(values_only=True)
    H = [str(h).strip() if h is not None else "" for h in next(rows)]
    g = lambda r, n: r[H.index(n)] if n in H else None
    groups = collections.defaultdict(list)
    for r in rows:
        t = str(g(r, "Title") or "").strip()
        if not t:
            continue
        groups[(t, ni(g(r, "Volume")) or "1")].append(r)

    smap = json.load(open(SERIES_MAP)) if os.path.exists(SERIES_MAP) else {}
    cache = json.load(open(CACHE)) if os.path.exists(CACHE) else {}
    today = datetime.date.today()
    st = collections.Counter()
    out, minis = [], []
    cands = []
    for (t, v), rs in sorted(groups.items()):
        if NOT_ONE_STORY.search(t):
            st["annual / giant / special / anthology - not one story"] += 1; continue
        if any(str(g(r, "Story Arc") or "").strip() and str(g(r, "Story Arc")).strip().lower() != "standalone" for r in rs):
            st["already has an arc"] += 1; continue
        iss = [ni(g(r, "Issue #")) for r in rs]
        if not all(i.isdigit() for i in iss) or max(int(i) for i in iss) > a.max:
            st["owned issues above the max / not plain numbers"] += 1; continue
        pubs = {str(g(r, "Publisher") or "").strip() for r in rs}
        m = smap.get(f"{t}|||{v}")
        wiki = (m or {}).get("wiki") or ("Marvel" if any(p.startswith("Marvel") for p in pubs) else
                                         "DC" if any(p.startswith("DC") for p in pubs) else None)
        if wiki not in API:
            st["not Marvel/DC - skipped"] += 1; continue
        base = re.sub(r"( Vol \d+) \d+$", r"\1", (m or {}).get("fandom") or f"{t} Vol {v}")   # "X Vol 1 5" -> "X Vol 1"
        if not re.search(r" Vol \d+$", base):
            base = f"{base} Vol {v}"
        cands.append((t, v, rs, wiki, base))
    if a.limit:
        cands = cands[:a.limit]
    print(f"SOURCE: {os.path.basename(src)}   series with no arc and owned issues 1..{a.max}: {len(cands)}")

    try:
        for n, (t, v, rs, wiki, base) in enumerate(cands, 1):
            ck = f"{wiki}|{base}"
            if ck not in cache:
                nums = issue_pages(wiki, base)
                if not nums:
                    cache[ck] = {"none": "no issue pages on the wiki"}
                else:
                    total = max(nums)
                    rec = {"total": total, "complete": set(range(1, total + 1)) <= nums}
                    if 2 <= total <= a.max:
                        d = release_date(wiki, f"{base} {total}")
                        rec["last"] = d.isoformat() if d else ""
                    cache[ck] = rec
                if n % 20 == 0:
                    json.dump(cache, open(CACHE, "w"), indent=0)
                    print(f"  ...{n}/{len(cands)}")
                time.sleep(0.4)
            rec = cache[ck]
            # Dec 14: a series cached under a smaller --max has no end date yet - fetch it now (once, then cached)
            if not rec.get("none") and 2 <= rec.get("total", 0) <= a.max and "last" not in rec:
                d = release_date(wiki, f"{base} {rec['total']}")
                rec["last"] = d.isoformat() if d else ""
                time.sleep(0.4)
                if n % 20 == 0:
                    json.dump(cache, open(CACHE, "w"), indent=0)
            if rec.get("none"):
                st["no Fandom pages for this volume"] += 1; continue
            total = rec["total"]
            if total > a.max:
                st[f"series runs longer than {a.max} (not a mini)"] += 1; continue
            if total < 2:
                st["one-shot (1 issue) - left alone"] += 1; continue
            if not rec.get("complete"):
                st["wiki is missing an issue in 1..N - skipped"] += 1; continue
            last = rec.get("last") or ""
            if not last or (today - datetime.date.fromisoformat(last)).days < a.ended_days:
                st["not finished yet (or no date) - skipped"] += 1; continue
            owned = sorted({int(ni(g(r, "Issue #"))) for r in rs})
            if max(owned) > total:
                st["you own an issue past the wiki's last - skipped"] += 1; continue
            st["MINI-SERIES -> one arc"] += 1
            url = f"https://{HOST[wiki]}/wiki/{urllib.parse.quote(base.replace(' ', '_'))}"
            minis.append((t, v, total, len(owned), base))
            for r in rs:
                vals = {"Story Arc": t, "Arc Part": ni(g(r, "Issue #")), "Arc Length": str(total), "Finale Issue #": str(total),
                        "Crossover Event (Fandom)": "", "Arc Confidence": "Mini-series (whole run)", "Arc Source": url}
                out.append({"title": t, "issue": ni(g(r, "Issue #")), "sheet_volume": v, "year": yr(g(r, "Year")) or "",
                            **{c: vals.get(c, "") for c in NEW_COLS}})
    except Outage as e:
        json.dump(cache, open(CACHE, "w"), indent=0)
        print(f"Fandom ({e}) unreachable - progress cached, re-run to resume"); sys.exit(75)
    json.dump(cache, open(CACHE, "w"), indent=0)

    with open(a.out, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=["title", "issue", "sheet_volume", "year", *NEW_COLS])
        w.writeheader(); w.writerows(out)
    print()
    for k, n in st.most_common():
        print(f"  {n:>5}  {k}")
    print(f"\n{len(minis)} mini-series -> {len(out)} rows in {os.path.basename(a.out)}. Examples:")
    for t, v, total, own, base in minis[:15]:
        print(f"    {t} (Vol {v}) - {total} issues, you own {own}")
    print("\nNext (dry run): python3 brb_apply_arcs.py --csv mini_arcs.csv --fill-only")


if __name__ == "__main__":
    main()
