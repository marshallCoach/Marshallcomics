#!/usr/bin/env python3
"""brb_pubdate_cv.py — Comic Vine fallback for the Publication Date column.

Fills ONLY the rows GCD couldn't date (brb_pubdate_fill.py left blank). Queries
Comic Vine directly (free API — needs COMIC_VINE_API_KEY; NO Claude usage
credits) for each book's real on-sale date:
  1. store_date  (Comic Vine's actual on-sale date)  — preferred
  2. cover_date  (cover month)                        — fallback
Two-step match, same principle as the covers proxy: resolve the volume by
name + year + publisher, then read the issue inside it. Unmatched rows stay
blank — never guessed.

Runs on the Mac (that is where the key + internet live). Writes a NEW dated
xlsx; never edits the source. Fills blanks only unless --overwrite.

    python3 brb_pubdate_cv.py            # fill remaining blanks
    python3 brb_pubdate_cv.py --limit 50 # test on the first 50 blanks
Then: python3 brb.py --commit "Publication Date — Comic Vine fallback" --yes
"""
import argparse, datetime, glob, json, os, re, sys, time, urllib.error, urllib.parse, urllib.request
from brb_lock import row_locked                 # noqa: E402  (Dec 13: books a Fandom link owns)
from collections import Counter

ROOT = os.path.dirname(os.path.abspath(__file__))
API_KEY = os.environ.get("COMIC_VINE_API_KEY", "").strip()
CV = os.environ.get("BRB_CV_URL", "https://comicvine.gamespot.com/api")   # override = tests only
UA = "BlackReadBrown-Comics/1.0"
COLNAME = "Publication Date"


def _fn_key(f):
    # Prefer the DDMM_HHMM timestamp in the filename over mtime: a git checkout
    # can refresh a stale file's mtime and make it wrongly "newest".
    m = re.search(r"_(\d{2})(\d{2})_(\d{2})(\d{2})", os.path.basename(f))
    if m:
        dd, mm, hh, mi = (int(x) for x in m.groups())
        return (1, __import__("brb_stamp").year(mm, f), mm, dd, hh, mi, os.path.getmtime(f))
    return (0, 0, 0, 0, 0, 0, os.path.getmtime(f))


def newest_xlsx():
    cands = [f for f in glob.glob(os.path.join(ROOT, "attached_assets/comics_inventory_*.xlsx"))
             if " copy" not in f and not os.path.basename(f).startswith("~$")]
    if not cands:
        sys.exit("no attached_assets/comics_inventory_*.xlsx found")
    return max(cands, key=_fn_key)


def norm(t):
    # Dec 30 (QA phase 2): the shared key - brb_keys.title_key ("&" = and, "The" / dashes / punctuation ignored)
    from brb_keys import title_key
    return title_key(t)


def year_of(y):
    nums = [int(n) for n in re.findall(r"\d{4}", str(y or "")) if 1900 < int(n) < 2100]
    return nums[0] if nums else None


class Throttled(Exception):
    """Comic Vine HTTP 420 = hourly request limit used up. Retrying is pointless for
    up to an hour (Nov 19: ~120 retries with backoff burned ~50 min, then Ctrl-C lost
    every date already found). So the step stops, saves what it has, and the remaining
    blanks are picked up on the next run."""


def cv_get(path, params, tries=5):
    """GET with polite backoff on network hiccups; stops at once on the hourly limit."""
    params = {**params, "api_key": API_KEY, "format": "json"}
    url = f"{CV}/{path}/?{urllib.parse.urlencode(params)}"
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=30) as r:
                data = json.load(r)
            # status_code 107 = rate limited; 100 = invalid key
            if data.get("status_code") == 107:
                time.sleep(2 ** i * 5)
                continue
            if data.get("status_code") == 100:
                sys.exit("Comic Vine says the API key is invalid — check COMIC_VINE_API_KEY")
            return data
        except urllib.error.HTTPError as e:
            if e.code == 420:
                raise Throttled() from None
            if i == tries - 1:
                print(f"    ! giving up on request: {e}")
                return None
            time.sleep(2 ** i * 3)
        except Exception as e:  # noqa: BLE001 — network hiccup: back off and retry
            if i == tries - 1:
                print(f"    ! giving up on request: {e}")
                return None
            time.sleep(2 ** i * 3)
    return None


def resolve_volumes(cache, title, year, publisher):
    """Return a RANKED list of candidate volume ids (best first), not just one —
    so a book whose top-scored volume happens to lack the issue can still be dated
    from the next-best volume (legacy numbering, reprints, wrong-era guesses)."""
    ck = (norm(title), year)
    if ck in cache:
        return cache[ck]
    data = cv_get("search", {"resources": "volume", "query": title,
                             "field_list": "id,name,start_year,publisher", "limit": "20"})
    scored = []
    for v in (data or {}).get("results", []) or []:
        score = 0
        if norm(v.get("name")) == norm(title):
            score += 10
        sy = v.get("start_year")
        try:
            sy = int(sy)
        except (TypeError, ValueError):
            sy = None
        if year and sy:
            score += 8 if abs(sy - year) <= 1 else (4 if abs(sy - year) <= 3 else -min(10, abs(sy - year)))
        pub = (v.get("publisher") or {}).get("name", "") if isinstance(v.get("publisher"), dict) else ""
        if publisher and pub:
            pl, pn = publisher.lower(), pub.lower()
            score += 5 if (pl in pn or pn in pl) else -3
        if v.get("id") is not None:
            scored.append((score, v["id"]))
    scored.sort(key=lambda x: -x[0])
    # keep the plausible candidates (top 5, score not absurdly low) and try each.
    cands = [vid for sc, vid in scored[:5] if sc > -5]
    cache[ck] = cands
    time.sleep(0.4)
    return cands


def issue_date(vol_id, issue):
    inum = str(issue).strip().lstrip("#")
    try:
        f = float(inum); inum = str(int(f)) if f == int(f) else inum
    except ValueError:
        pass
    data = cv_get("issues", {"filter": f"volume:{vol_id},issue_number:{inum}",
                             "field_list": "store_date,cover_date"})
    time.sleep(0.4)
    for r in (data or {}).get("results", []) or []:
        sd, cd = r.get("store_date"), r.get("cover_date")
        if sd and str(sd)[:4].isdigit():
            return sd, "store_date"
        if cd and str(cd)[:4].isdigit():
            return cd, "cover_date"
    return None, "no_date"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--overwrite", action="store_true")
    ap.add_argument("--limit", type=int, default=0, help="only process the first N blanks (testing)")
    args = ap.parse_args()
    if not API_KEY:
        sys.exit("COMIC_VINE_API_KEY not set. Add it to ~/.zshrc and: source ~/.zshrc")

    import openpyxl
    src = newest_xlsx()
    wb = openpyxl.load_workbook(src)
    ws = next(w for w in wb.worksheets if w.title.startswith("✅ Clean Inventory"))
    H = [str(c.value).strip() if c.value is not None else "" for c in ws[1]]

    def ci(n):
        return H.index(n) + 1 if n in H else None
    cT, cI, cP, cY = ci("Title"), ci("Issue #"), ci("Publisher"), ci("Year")
    cPD = ci(COLNAME)
    if cPD is None:
        cPD = ws.max_column + 1
        ws.cell(1, cPD, COLNAME)
        print(f"added '{COLNAME}' column at index {cPD}")

    cache, stats = {}, Counter()
    from brb_ledger import Ledger
    from brb_year_from_pubdate import reviewed_year_sets as reviewed_years
    args._led = Ledger("pubdate_cv", root=ROOT)
    args._locks = reviewed_years()
    args._cB = ci("Box #") or ci("Box")
    stopped = ""
    try:
        _fill(ws, args, cT, cI, cP, cY, cPD, cache, stats)
    except Throttled:
        stopped = "Comic Vine hourly limit reached (HTTP 420)"
    except KeyboardInterrupt:
        stopped = "stopped by you (Ctrl-C)"
    if stopped:
        print(f"\n  {stopped} - saving the {stats['filled']} date(s) found so far; "
              "the rest are tried again next run.")
    args._led.save()
    if args._led.note():
        print("  " + args._led.note())
    if not stats["filled"] and not args.overwrite:
        print(f"\nSOURCE: {os.path.basename(src)}\nnothing filled - no new file written")
        return
    _save(wb, src, stats)


def _fill(ws, args, cT, cI, cP, cY, cPD, cache, stats):
    done = 0
    for r in range(2, ws.max_row + 1):
        title = str(ws.cell(r, cT).value or "").strip()
        if not title:
            continue
        if row_locked(ws, r):                     # Dec 13: a Fandom link owns this book (brb_lock)
            continue
        existing = str(ws.cell(r, cPD).value or "").strip()
        if existing and not args.overwrite:
            continue
        stats["blanks"] += 1
        issue = str(ws.cell(r, cI).value or "").strip() if cI else ""
        pub = str(ws.cell(r, cP).value or "").strip() if cP else ""
        year = year_of(ws.cell(r, cY).value) if cY else None
        led = getattr(args, "_led", None)
        lk = ledger_key(title, issue, year, pub)
        if led and not led.fresh(lk):            # Dec 3: same 38 'no date' books ate the hourly limit every run
            continue
        if args.limit and done >= args.limit:
            continue
        done += 1
        vols = resolve_volumes(cache, title, year, pub)
        if not vols:
            stats["no_volume"] += 1
            if led: led.miss(lk)
            continue
        date_str, kind = None, "no_date"
        for v in vols:                       # try each candidate volume until one dates
            date_str, kind = issue_date(v, issue)
            if date_str:
                break
        box = ws.cell(r, args._cB).value if getattr(args, "_cB", None) else ""
        if date_str and locked_conflict(getattr(args, "_locks", {}), title, issue, box, date_str):
            stats["locked_year_skip"] += 1
            if led: led.miss(lk)
            continue
        stats[kind] += 1
        if not date_str and led:
            led.miss(lk)
        if date_str:
            ws.cell(r, cPD, date_str)
            stats["filled"] += 1
        if done % 25 == 0:
            print(f"  …{done} processed · {stats['filled']} filled")


def ledger_key(title, issue, year, pub):
    from brb_ledger import key
    return key(title, issue, year, pub)


def locked_conflict(locks, title, issue, box, date_str):
    from brb_year_from_pubdate import locked_conflict as lc
    return lc(locks, title, issue, box, date_str)


def _save(wb, src, stats):
    out = os.path.join(ROOT, f"attached_assets/comics_inventory_{datetime.datetime.now():%d%m_%H%M}.xlsx")
    wb.save(out)
    print(f"\nSOURCE: {os.path.basename(src)}")
    print(f"OUTPUT: {os.path.basename(out)}")
    print("\nCOVERAGE (blanks only)")
    for k in ("blanks", "filled", "store_date", "cover_date", "no_volume", "no_date", "locked_year_skip"):
        if stats[k]:
            print(f"  {k:12s} {stats[k]}")
    print("\nNext: python3 brb.py --commit \"Publication Date — Comic Vine fallback\" --yes")


if __name__ == "__main__":
    main()
