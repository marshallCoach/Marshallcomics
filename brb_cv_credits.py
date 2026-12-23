#!/usr/bin/env python3
"""
brb_cv_credits.py — fill blank Writer(s) / Artist(s) / Cover Artist from Comic
Vine, for the rows local GCD cannot resolve.

Why: after the GCD passes, ~1,200 cells remain blank (Cover Artist 758, Artist
437, Writer 164) across ~797 rows GCD has no series/issue for. Comic Vine has
them. This is the last automated lever before manual research.

Method — two steps, mirroring the proven covers.ts pattern:
  1. resolve the row's series to a CV volume  (filter=name, scored by year)
  2. fetch that volume's issue and read person_credits, mapping:
       writer                       -> Writer(s)
       penciler/artist/inker        -> Artist(s)
       cover                        -> Cover Artist

SAFETY — the hard-won rules from this project:
  - ONLY writes cells that are currently BLANK. Never overwrites an existing
    credit (this is the is_blank guard whose absence once clobbered good data).
  - Volume resolution requires a year match, so a same-named wrong-era volume
    cannot be used (the JLA #100 / X-Men 1963 failure mode).
  - Never writes the source file; emits a new *_CVCREDITS.xlsx.
  - Resumable: --state keeps a JSON of processed rows so a crash/restart does
    not redo work, and results are flushed incrementally.

Needs COMIC_VINE_API_KEY. Rate-limited (CV allows ~200/hr) -> overnight job.
Do NOT run alongside a cover fetch; they share the same quota.

EFFICIENCY: the 982 rows needing credits span only ~336 distinct title+year
groups, so this resolves ONE volume per group and pulls that volume's issues in
a single call, then maps credits onto every row of the group. That is ~672 calls
(~3.5 hrs) instead of ~1,964 (~10.4 hrs).

Dry-run makes NO API calls — it prints the plan (groups, calls, ETA) so you can
size the job without spending quota.

Usage:
    export COMIC_VINE_API_KEY=...            # or rely on ~/.zshrc
    python3 brb_cv_credits.py                # plan only, no API calls
    python3 brb_cv_credits.py --limit 5 --apply   # small live sample
    python3 brb_cv_credits.py --apply             # full run
"""
import argparse, glob, json, os, re, time, urllib.parse, urllib.request
from collections import defaultdict
import openpyxl
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from brb_guard import check                 # noqa: E402  (Dec 21: safety limit)
from brb_lock import row_locked             # noqa: E402  (Dec 21: never touch a Fandom-owned book)

ROOT = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(ROOT, "attached_assets")
API = "https://comicvine.gamespot.com/api"
KEY = os.environ.get("COMIC_VINE_API_KEY", "")
UA = "MarshallComicsInventory/1.0"
DELAY = 19.0          # CV free tier ~200/hr
STATE = os.path.join(ROOT, ".cv_credits_state.json")

WRITER_ROLES = {"writer", "script", "plot"}
ARTIST_ROLES = {"penciler", "penciller", "artist", "inker", "painter", "layouts"}
COVER_ROLES = {"cover", "coverartist", "cover artist"}


def latest_xlsx():
    # Dec 23: pick the sheet brb_all uses (newest DDMM_HHMM in the NAME), not the newest file on disk - by mtime this
    # chose its own old *_CVCREDITS output (a Dec 20 copy) and filled credits into a sheet the pipeline never reads.
    from brb_apply_arcs import _fn_key
    m = [f for f in glob.glob(os.path.join(ASSETS, "comics_inventory_*.xlsx"))
         if " copy" not in f and not os.path.basename(f).startswith("~$")]
    return max(m, key=_fn_key) if m else None


def blank(v):
    return v is None or str(v).strip() in ("", "nan", "None")


def norm_issue(v):
    s = str(v).strip().lstrip("#")
    try:
        f = float(s)
        return str(int(f)) if f == int(f) else s
    except (ValueError, TypeError):
        return s


def year_of(v):
    m = re.findall(r"(19|20)\d{2}", str(v or ""))
    n = [int(x) for x in re.findall(r"\d{4}", str(v or "")) if 1900 < int(x) < 2100]
    return n[0] if n else None


VERBOSE = False


def cv(path, **params):
    p = {"api_key": KEY, "format": "json", **params}
    url = f"{API}/{path}/?{urllib.parse.urlencode(p)}"
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        d = json.load(r)
    # CV signals problems in-band with status_code, not HTTP errors
    if d.get("status_code") not in (1, None):
        print(f"    [CV ERROR] status_code={d.get('status_code')} {d.get('error')}", flush=True)
    return d


_volcache = {}


def _num(v):
    try:
        return int(float(str(v).strip()))
    except (TypeError, ValueError):
        return None


def _norm(t):
    return re.sub(r"[^a-z0-9]", "", str(t or "").lower().replace("&", "and"))


def _split_subtitle(title):
    """'Star Trek: DS9 — Too Long a Sacrifice' -> ('startrek', 'toolongasacrifice'): the series word and the subtitle."""
    t = str(title or "")
    parts = re.split(r"\s*[\u2014\u2013]\s*|\s+-\s+", t)
    if len(parts) < 2:
        return None, None
    return _norm(t.split(":")[0]), _norm(parts[-1])


def _name_ok(name, want, pre, suf):
    n = _norm(name)
    if n == want:
        return True
    # a subtitle-only hit counts only when the series word is there too (no stray "Too Long a Sacrifice" novels)
    return bool(pre and suf and n.endswith(suf) and n.startswith(pre))


def resolve_volumes(title, year, need=None):
    """Dec 23: the CV volumes that could hold this book, best first. A book's Year is the year of THAT issue, not the
    year its series started: Void Rivals #33 (2026) lives in the 2023 volume, so the old "start year within 2 of the
    book's year" gate picked a 2025 reprint volume and missed the real one. Now: exact name, started no later than a
    year after the book, holds at least issue #need, newest such volume first. The issue's own cover date is checked
    afterwards (credits_for), so a wrong volume still writes nothing."""
    k = (title.lower(), year, need)
    if k in _volcache:
        return _volcache[k]
    want = _norm(title)
    pre, suf = _split_subtitle(title)
    ok = lambda v: _name_ok(v.get("name"), want, pre, suf)
    results, near = [], []
    try:
        # Dec 23: the first full pass found no volume for ~25 groups. Two causes: (1) an em dash in the name
        # ("Star Trek: DS9 — Too Long a Sacrifice") gets 0 results from CV's name filter, and (2) "Transformers" returns
        # 300+ names and the 2023 volume is not in the first pages. So: the name as is (3 pages), then newest-added
        # first, then the dash spelled out / dropped, then just the subtitle (kept only if the series word matches too).
        tries = [(title, None, 3)]
        if year and year >= 2000:
            tries.append((title, "date_added:desc", 2))
        ascii_t = re.sub(r"\s*[\u2014\u2013]\s*", " - ", title).replace("\u2019", "'")
        for q in (ascii_t, ascii_t.replace(" - ", " "), re.sub(r"['\u2019]", "", ascii_t)):
            if q != title and (q, None, 1) not in tries:
                tries.append((q, None, 1))
        if suf and len(suf) >= 6:
            tries.append((title.split("\u2014")[-1].split(" - ")[-1].strip() if "\u2014" in title or " - " in title
                          else title.split(":")[-1].strip(), None, 1))
        for q, sort, pages in tries:
            for page in range(pages):
                kw = {"filter": f"name:{q}", "field_list": "id,name,start_year,count_of_issues", "limit": 100,
                      "offset": page * 100}
                if sort:
                    kw["sort"] = sort
                d = cv("volumes", **kw)
                got = d.get("results", []) or []
                results += got
                time.sleep(DELAY)
                total = _num(d.get("number_of_total_results")) or 0
                if any(ok(v) for v in got) or (page + 1) * 100 >= total or not got:
                    break
            if any(ok(v) for v in results):
                break
    except Exception as e:
        print(f"    [EXC resolve_volume] {title!r}: {type(e).__name__}: {e}", flush=True)
    uniq = {}
    for v in results:
        uniq.setdefault(v.get("id"), v)
    results = list(uniq.values())
    cands = []
    for v in results:
        if not ok(v):
            continue
        sy = _num(v.get("start_year"))
        if sy is None:
            continue
        near.append(sy)
        if year and sy > year + 1:                    # started after the book came out - can't hold it
            continue
        cnt = _num(v.get("count_of_issues"))
        if need and cnt is not None and cnt < need:   # too short to hold this issue number
            continue
        cands.append((sy, v))
    cands.sort(key=lambda t: -t[0])                   # newest fitting volume first
    out = [v for _, v in cands[:3]]
    if VERBOSE and not out:
        print(f"    [no volume] {title!r} year={year} #{need} - {len(results)} CV results, "
              f"name-matched start years={sorted(set(near))[:8]}", flush=True)
    _volcache[k] = out
    return out


def resolve_volume(title, year):
    """Kept for callers/tests that want one volume."""
    v = resolve_volumes(title, year)
    return v[0] if v else None


def volume_issue_credits(volume_id):
    """All issues of a volume WITH credits, in as few calls as possible.
    CV's issue-list endpoint sometimes omits person_credits; if so, fall back to
    per-issue detail calls for the issues we actually need."""
    out = {}
    try:
        d = cv("issues", filter=f"volume:{volume_id}",
               field_list="id,issue_number,person_credits", limit=100)
        for res in d.get("results", []) or []:
            num = norm_issue(res.get("issue_number"))
            pc = res.get("person_credits")
            if pc is None:
                return None          # list endpoint has no credits -> caller falls back
            out[num] = _map_credits(pc)
    except Exception as e:
        print(f"    [EXC issue-list] volume {volume_id}: {type(e).__name__}: {e}", flush=True)
        return None
    finally:
        time.sleep(DELAY)
    if VERBOSE:
        print(f"    [volume {volume_id}] {len(out)} issues with credits", flush=True)
    return out


def _map_credits(pc):
    w = a = c = None
    for p in pc or []:
        roles = {x.strip().lower() for x in str(p.get("role", "")).split(",")}
        name = p.get("name")
        if not name:
            continue
        if not w and roles & WRITER_ROLES:
            w = name
        if not a and roles & ARTIST_ROLES:
            a = name
        if not c and roles & COVER_ROLES:
            c = name
    return {"writer": w, "artist": a, "cover": c}


def credits_for(volume_id, issue):
    # Dec 21: the issues LIST endpoint never returns person_credits, so this fallback found nothing (sample run: 3 volumes
    # resolved, 0 credits). Find the issue id from the list, then read the credits from the issue's own detail page.
    try:
        d = cv("issues", filter=f"volume:{volume_id},issue_number:{issue}", field_list="id,issue_number", limit=1)
        res = (d.get("results") or [None])[0]
        if not res or not res.get("id"):
            if VERBOSE:
                print(f"    [no issue] #{issue} not in CV volume {volume_id}", flush=True)
            return None
        time.sleep(DELAY)
        res = (cv(f"issue/4000-{res['id']}", field_list="id,person_credits,issue_number,cover_date,store_date")
               .get("results") or {})
        if VERBOSE:
            print(f"    [issue #{issue}] {len(res.get('person_credits') or [])} credits on CV", flush=True)
        w = a = c = None
        for p in res.get("person_credits", []) or []:
            roles = {x.strip().lower() for x in str(p.get("role", "")).split(",")}
            name = p.get("name")
            if not name:
                continue
            if not w and roles & WRITER_ROLES:
                w = name
            if not a and roles & ARTIST_ROLES:
                a = name
            if not c and roles & COVER_ROLES:
                c = name
        return {"writer": w, "artist": a, "cover": c, "year": year_of(res.get("cover_date") or res.get("store_date"))}
    except Exception:
        return None
    finally:
        time.sleep(DELAY)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("xlsx", nargs="?", default=None)
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--out", default=None)
    ap.add_argument("--titles", default="", help="comma-list: restrict to groups whose title contains one of these (case-insensitive) — e.g. for a few indie books CV can reach but GCD/Fandom can't")
    ap.add_argument("--verbose", action="store_true", help="explain every lookup (use with --limit)")
    args = ap.parse_args()
    # Dec 23: two runs at once (a second terminal) both read the same half-written sheet and the newest-file pick
    # could deploy the half-done one - wait for any other run (brb_all or Comic Vine) to finish first.
    from brb_runlock import wait_for_turn
    wait_for_turn("brb_cv_credits")
    global VERBOSE
    VERBOSE = args.verbose

    if not KEY:
        raise SystemExit("ERROR: COMIC_VINE_API_KEY not set (source ~/.zshrc)")
    xlsx = os.path.abspath(args.xlsx) if args.xlsx else latest_xlsx()
    print(f"Source: {os.path.basename(xlsx)}   (mode: {'APPLY' if args.apply else 'DRY-RUN'})")

    state = {}
    if os.path.exists(STATE):
        state = json.load(open(STATE))

    wb = openpyxl.load_workbook(xlsx)
    ws = next(wb[n] for n in wb.sheetnames if n.startswith("✅ Clean Inventory"))
    H = [c.value for c in next(ws.iter_rows(max_row=1))]
    C = {n: H.index(n) for n in H if n}
    ti, ii, yi, wi, ai, ci = (C["Title"], C["Issue #"], C["Year"],
                              C["Writer(s)"], C["Artist(s)"], C["Cover Artist"])

    # ---- group rows by (title, year): one volume resolve per GROUP, not per row
    groups = defaultdict(list)
    for row in ws.iter_rows(min_row=2):
        if blank(row[wi].value) or blank(row[ai].value) or blank(row[ci].value):
            groups[(str(row[ti].value or "").strip(), year_of(row[yi].value))].append(row)
    only = [t.strip().lower() for t in args.titles.split(",") if t.strip()]
    if only:
        groups = defaultdict(list, {g: rows for g, rows in groups.items()
                                    if any(o in g[0].lower() for o in only)})
        print(f"  --titles filter: {len(groups)} group(s) match {only}")
    nrows = sum(len(v) for v in groups.values())
    todo = [g for g in groups if state.get(f"G3::{g[0]}::{g[1]}") not in ("done", "novol2")]   # Dec 23: "novol" (old search) is retried once   # Dec 23: G3 = new volume rule
    if args.limit:
        todo = todo[: args.limit]
    print(f"  rows needing credits : {nrows}")
    print(f"  distinct title+year groups: {len(groups)}  ({len(todo)} not yet done)")
    print(f"  estimated CV calls   : ~{len(todo)*2}  (~{len(todo)*2*DELAY/3600:.1f} hrs)")

    if not args.apply:
        print("\n[DRY RUN] No API calls made, nothing written.")
        print("  run a small live sample:  python3 brb_cv_credits.py --limit 5 --apply")
        return

    fw = fa = fc = 0
    nogroup = 0
    for n, gkey in enumerate(todo, 1):
        title, year = gkey
        rows_in = groups[gkey]
        if VERBOSE:
            print(f"  [{n}/{len(todo)}] {title!r} year={year} ({len(rows_in)} rows)", flush=True)
        need = max([n for n in (_num(norm_issue(r[ii].value)) for r in rows_in) if n] or [0]) or None
        vols = resolve_volumes(title, year, need)
        if not vols:
            nogroup += 1
            state[f"G3::{title}::{year}"] = "novol2"   # CV has no volume by this name - not retried (Dec 23 v2 search)
            continue
        if VERBOSE:
            print("    -> volumes " + ", ".join(f"{v['id']} {v.get('name')!r} ({v.get('start_year')}, "
                                                f"{v.get('count_of_issues')} iss)" for v in vols), flush=True)
        got = False
        for row in rows_in:
            if row_locked(ws, row[0].row):
                continue                      # a Fandom link owns this book (brb_lock)
            iss = norm_issue(row[ii].value)
            cr = None
            for vol in vols:
                c = credits_for(vol["id"], iss)
                if not c:
                    continue
                if year and c.get("year") and abs(c["year"] - year) > 1:
                    if VERBOSE:
                        print(f"    [wrong era] #{iss} in volume {vol['id']} is {c['year']}, book is {year}", flush=True)
                    continue
                cr = c
                break
            if not cr:
                continue
            got = got or any(cr.get(x) for x in ("writer", "artist", "cover"))
            if blank(row[wi].value) and cr["writer"]:
                row[wi].value = cr["writer"]; fw += 1
            if blank(row[ai].value) and cr["artist"]:
                row[ai].value = cr["artist"]; fa += 1
            if blank(row[ci].value) and cr["cover"]:
                row[ci].value = cr["cover"]; fc += 1
        if got:                               # Dec 21: a group that found nothing is retried next run
            state[f"G3::{title}::{year}"] = "done"
        if n % 5 == 0:
            check("cv_credits", {"cells filled": fw + fa + fc})
            json.dump(state, open(STATE, "w"))
            out = args.out or xlsx.replace(".xlsx", "_CVCREDITS.xlsx")
            wb.save(out)                      # incremental flush — survives a crash
            print(f"  [{n}/{len(todo)} groups] W+{fw} A+{fa} CA+{fc} unresolved={nogroup}", flush=True)

    check("cv_credits", {"cells filled": fw + fa + fc})
    json.dump(state, open(STATE, "w"))
    out = args.out or xlsx.replace(".xlsx", "_CVCREDITS.xlsx")
    wb.save(out)
    print(f"\n  Writers +{fw}   Artists +{fa}   Cover Artists +{fc}   groups unresolved {nogroup}")
    print(f"  Written: {out}")


if __name__ == "__main__":
    main()
