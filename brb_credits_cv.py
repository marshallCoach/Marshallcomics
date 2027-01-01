#!/usr/bin/env python3
"""brb_credits_cv.py — Comic Vine fallback for Writer / Artist / Cover Artist.

Fills ONLY the credit cells GCD and Fandom couldn't reach — mostly Titan, IDW,
Image, Dark Horse and other non-Marvel/DC books that have no Fandom wiki. Comic
Vine covers those publishers well. Free API (needs COMIC_VINE_API_KEY; NO Claude
usage credits).

Same two-step match as the date fallback: resolve the volume by name + year +
publisher, then read that issue's person_credits:
  writer  -> Writer(s)
  penciler / artist (not cover) -> Artist(s)
  cover   -> Cover Artist
Fill-only by default (never overwrites an existing credit); unmatched rows stay
blank — never guessed. Writes a NEW dated xlsx; never edits the source.

    python3 brb_credits_cv.py --dry-run --limit 60   # REPORT ONLY: writes cv_credits_proposals_a.json, _b ... (<=70 cells each)
    python3 brb_fix_rows.py cv_credits_proposals_a.json   # then review + --apply through the guarded writer
    python3 brb_credits_cv.py            # (old path) fill remaining blank credits into a new xlsx
Dec 10 safety: the matched issue's cover year must be within 1 of the sheet Year (Title + Issue + VOLUME rule),
names join with " & " like the sheet, and Cover Artist is skipped for CC-box copies (variants) and when Comic Vine
lists 3+ cover artists (variant covers mixed in).
Then: python3 brb.py --commit "credits — Comic Vine fallback" --yes
"""
import argparse, datetime, glob, json, os, re, sys, time, urllib.error, urllib.parse, urllib.request
from collections import Counter

ROOT = os.path.dirname(os.path.abspath(__file__))
API_KEY = os.environ.get("COMIC_VINE_API_KEY", "").strip()
CV = "https://comicvine.gamespot.com/api"
UA = "BlackReadBrown-Comics/1.0"
CRED_COLS = {"writer": "Writer(s)", "artist": "Artist(s)", "cover": "Cover Artist"}


def _fn_key(f):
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


def is_blank(v):
    return v is None or str(v).strip() in ("", "nan", "None")


THROTTLED = False      # Dec 4: set when Comic Vine's hourly limit wins — stop, save, resume next hour


def cv_get(path, params, tries=6):
    global THROTTLED
    params = {**params, "api_key": API_KEY, "format": "json"}
    url = f"{CV}/{path}/?{urllib.parse.urlencode(params)}"
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=30) as r:
                data = json.load(r)
            if data.get("status_code") == 107:   # rate limited (JSON-level)
                time.sleep(30 * (i + 1))
                continue
            if data.get("status_code") == 100:
                sys.exit("Comic Vine says the API key is invalid — check COMIC_VINE_API_KEY")
            return data
        except urllib.error.HTTPError as e:
            # 420/429 = Comic Vine throttling at the HTTP layer (NOT a JSON body).
            # These need a long, linear cool-down — exponential-3s backs off too
            # little and just burns the retry budget, which is why the old run
            # "gave up" on every book. Wait 45s, 90s, 135s… and keep trying.
            if e.code in (420, 429):
                if i == tries - 1:
                    print(f"    ! still throttled (HTTP {e.code}) after {tries} tries — stopping for this hour")
                    THROTTLED = True
                    return None
                time.sleep(45 * (i + 1))
                continue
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


def resolve_volume(cache, title, year, publisher):
    ck = (norm(title), year)
    if ck in cache:
        return cache[ck]
    data = cv_get("search", {"resources": "volume", "query": title,
                             "field_list": "id,name,start_year,publisher", "limit": "20"})
    best, best_score = None, -1e9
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
        if score > best_score:
            best_score, best = score, v.get("id")
    cache[ck] = best
    time.sleep(1.0)
    return best


def _dedup(names):
    out = []
    for n in names:
        n = (n or "").strip()
        if n and n not in out:
            out.append(n)
    return " & ".join(out)          # Dec 10: the sheet joins names with " & " (2,860 rows vs 9 with ", ")


def credits_from(pc):
    """person_credits -> {'writer','artist','cover'} (pure, tested). Penciler is the primary artist;
    3+ cover names = variant covers mixed in -> no cover credit."""
    writers, pencilers, artists, covers = [], [], [], []
    for p in pc or []:
        if not isinstance(p, dict):
            continue
        name = p.get("name", "")
        role = (p.get("role") or "").lower()
        if "writer" in role:
            writers.append(name)
        if "cover" in role:
            covers.append(name)
        if "pencil" in role:
            pencilers.append(name)
        elif "artist" in role or "inker" in role:
            artists.append(name)
    art = pencilers or artists
    cov = _dedup(covers)
    return {"writer": _dedup(writers), "artist": _dedup(art), "cover": cov if 0 < cov.count(" & ") + 1 <= 2 else ""}


def year_fits(cover_date, sheet_year):
    """Comic Vine cover_date '1987-05-01' vs the sheet Year: within 1, or unknown on either side -> False (pure)."""
    m = re.match(r"(\d{4})", str(cover_date or ""))
    return bool(m and sheet_year and abs(int(m.group(1)) - sheet_year) <= 1)


def issue_credits(vol_id, issue, sheet_year=None):
    """Return {'writer','artist','cover'} name strings for this issue, from
    Comic Vine's person_credits. Penciler is treated as the primary artist.
    Dec 10: returns {'year_off': cover_date} when the issue's year doesn't fit the sheet (another volume)."""
    inum = str(issue).strip().lstrip("#")
    try:
        f = float(inum); inum = str(int(f)) if f == int(f) else inum
    except ValueError:
        pass
    data = cv_get("issues", {"filter": f"volume:{vol_id},issue_number:{inum}",
                             "field_list": "person_credits,cover_date"})
    time.sleep(1.0)
    results = (data or {}).get("results", []) or []
    # results is a list of issue dicts; iterate (don't index) and take the first
    # one that actually carries person_credits. Comic Vine occasionally returns a
    # bare list for an empty result, so guard the type.
    hit = None
    for r in results:
        if isinstance(r, dict) and r.get("person_credits"):
            hit = r
            break
    if not hit:
        return None
    if sheet_year is not None and not year_fits(hit.get("cover_date"), sheet_year):
        return {"year_off": hit.get("cover_date") or "no date"}
    return credits_from(hit["person_credits"])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--overwrite", action="store_true")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--dry-run", action="store_true", help="report only: write cv_credits_proposals.json, never the xlsx")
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
    cE, cV, cB = ci("#"), ci("Volume"), ci("Box #") or ci("Box")
    proposals = []
    cCred = {role: ci(col) for role, col in CRED_COLS.items()}
    missing_cols = [col for role, col in CRED_COLS.items() if cCred[role] is None]
    if missing_cols:
        sys.exit(f"missing credit column(s): {missing_cols}")

    # Dec 4: remember rows Comic Vine had nothing for (30 days) so an hourly loop spends its quota
    # on NEW rows; a throttled lookup is never remembered as a miss.
    from brb_ledger import Ledger, key as lkey
    led = Ledger("credits_cv", root=ROOT)
    cache, stats, done = {}, Counter(), 0
    for r in range(2, ws.max_row + 1):
        if THROTTLED:
            stats["stopped_throttled"] = 1
            break
        title = str(ws.cell(r, cT).value or "").strip()
        if not title:
            continue
        # a row needs work if ANY credit cell is blank
        blanks = [role for role in CRED_COLS if is_blank(ws.cell(r, cCred[role]).value)]
        if not blanks and not args.overwrite:
            continue
        stats["rows_with_blank"] += 1
        issue = str(ws.cell(r, cI).value or "").strip() if cI else ""
        pub = str(ws.cell(r, cP).value or "").strip() if cP else ""
        year = year_of(ws.cell(r, cY).value) if cY else None
        lk = lkey(title, issue, year, pub)
        if not args.overwrite and not led.fresh(lk):
            continue
        if args.limit and done >= args.limit:
            continue
        done += 1
        vol = resolve_volume(cache, title, year, pub)
        if not vol:
            if not THROTTLED:
                stats["no_volume"] += 1
                led.miss(lk)
            continue
        cr = issue_credits(vol, issue, year)
        if cr and "year_off" in cr:
            stats["year_off"] += 1                 # Comic Vine's issue is another volume - never used
            if stats["year_off"] <= 5:
                print(f"    year off: {title} #{issue} ({year}) - Comic Vine issue dated {cr['year_off']}")
            continue
        if cr is None:
            if not THROTTLED:
                stats["no_issue"] += 1
                led.miss(lk)
            continue
        touched = False
        box = str(ws.cell(r, cB).value or "").strip() if cB else ""
        sets, olds = {}, {}
        for role in CRED_COLS:
            val = cr.get(role, "")
            if not val:
                continue
            if role == "cover" and re.match(r"(?i)^cc\d", box):
                continue                           # a CC copy may be a variant cover
            cell = ws.cell(r, cCred[role])
            if args.dry_run:
                if is_blank(cell.value):
                    sets[CRED_COLS[role]] = val
                    olds[CRED_COLS[role]] = "" if cell.value is None else str(cell.value)
                    stats[f"filled_{role}"] += 1
                continue
            if args.overwrite or is_blank(cell.value):
                if is_blank(cell.value) or str(cell.value).strip() != val:
                    cell.value = val
                    stats[f"filled_{role}"] += 1
                    touched = True
        if sets:
            touched = True
            proposals.append({"title": title, "issue": str(ws.cell(r, cI).value or "").strip().lstrip("#"), "box": box,
                              "year": str(ws.cell(r, cY).value or "")[:4], "volume": str(ws.cell(r, cV).value or "1").strip(),
                              "where": {"#": str(ws.cell(r, cE).value or "").strip()} if cE else {},
                              "set": sets, "old": olds, "why": f"blank on the sheet; Comic Vine volume {vol} #{issue} credits it (year checked)"})
        if touched:
            stats["rows_filled"] += 1
        elif not THROTTLED:
            led.miss(lk)                       # found the issue but it lists no usable credits
        if done % 25 == 0:
            print(f"  …{done} processed · {stats['rows_filled']} rows filled")

    led.save()
    if led.note():
        print("  " + led.note())
    if stats["stopped_throttled"]:
        print("  Comic Vine hourly limit reached — saving what was found; run again next hour to continue.")
    cells = stats["filled_writer"] + stats["filled_artist"] + stats["filled_cover"]
    if args.dry_run:
        # brb_guard allows 75 cells per brb_fix_rows run -> files of <= 70 cells (_a, _b, ...)
        chunks, cur, n = [], [], 0
        for f in proposals:
            if cur and n + len(f["set"]) > 70:
                chunks.append(cur); cur, n = [], 0
            cur.append(f); n += len(f["set"])
        if cur:
            chunks.append(cur)
        for old in glob.glob(os.path.join(ROOT, "cv_credits_proposals*.json")):
            os.remove(old)                          # never leave a stale list from an earlier dry run
        names = []
        for k, ch in enumerate(chunks):
            out = os.path.join(ROOT, f"cv_credits_proposals_{'abcdefghijklmnopqrstuvwxyz'[k]}.json")
            json.dump(ch, open(out, "w"), indent=1, ensure_ascii=False)
            names.append(os.path.basename(out))
        print(f"\nSOURCE: {os.path.basename(src)}   checked: {done}   proposed rows: {len(proposals)}   cells: {cells}")
        for k in ("rows_with_blank", "filled_writer", "filled_artist", "filled_cover", "no_volume", "no_issue", "year_off", "stopped_throttled"):
            if stats[k]:
                print(f"  {k:16s} {stats[k]}")
        for f in proposals[:12]:
            print(f"  {f['title']} #{f['issue']} ({f['year']}, box {f['box']}): " + ", ".join(f"{c} -> {v}" for c, v in f["set"].items()))
        print(f"REPORT ONLY - xlsx untouched. Wrote {', '.join(names) or 'nothing'}. Review, then: python3 brb_fix_rows.py <file>")
        return
    if not cells:
        print(f"\nSOURCE: {os.path.basename(src)}\nnothing filled - no new file written")
        return
    from brb_guard import check
    check("cv_credits", {"cells filled": cells})
    out = os.path.join(ROOT, f"attached_assets/comics_inventory_{datetime.datetime.now():%d%m_%H%M}.xlsx")
    wb.save(out)
    print(f"\nSOURCE: {os.path.basename(src)}")
    print(f"OUTPUT: {os.path.basename(out)}")
    print("\nCOVERAGE")
    for k in ("rows_with_blank", "rows_filled", "filled_writer", "filled_artist",
              "filled_cover", "no_volume", "no_issue", "stopped_throttled"):
        if stats[k]:
            print(f"  {k:16s} {stats[k]}")
    print("\nNext: python3 brb.py --commit \"credits — Comic Vine fallback\" --yes")


if __name__ == "__main__":
    main()
