#!/usr/bin/env python3
"""brb_cv_covers.py — fill MISSING covers for non-Marvel/DC titles via the local
Comic Vine proxy (artifacts/api-server, needs COMIC_VINE_API_KEY on :5001).

The Fandom year-gate resolver (brb_cover_yeargate.py) only knows the Marvel and
DC Fandom wikis, so Image/IDW/BOOM!/Wildstorm books (Die, Star Trek, Firefly,
Wildcats: Version 3.0, ...) always come back blank there. Comic Vine covers all
publishers and the proxy already applies the SAME hard year-gate, so it's the
right source for these. The proxy holds the API key and writes covers.json
itself — Roberto runs this; Code never makes the credentialed call.

For each inventory row whose cover is currently missing and whose publisher is
NOT Marvel/DC, this calls /covers/search?...&refresh=1 (refresh so a prior null
is re-tried). Year-gated inside the proxy, so a wrong-era cover is never written.

Usage (proxy must be up on :5001 with the key):
    cd artifacts/api-server && COMIC_VINE_API_KEY=... npm start   # one terminal
    python3 brb_cv_covers.py                 # all missing non-M/DC covers
    python3 brb_cv_covers.py --limit 50      # first 50 (rate-limit friendly)
    python3 brb_cv_covers.py --titles "Die,Star Trek,Firefly,Wildcats: Version 3.0"
"""
import argparse, difflib, glob, json, os, re, time, urllib.parse, urllib.request
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

ROOT = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(ROOT, "attached_assets")
COVERS = os.path.join(ROOT, "covers.json")
PROXY = "http://localhost:5001/api/covers/search"
SET = "http://localhost:5001/api/covers/set"
SKIP_PUB = {"marvel", "dc", "dc comics"}
STOP = {"the", "a", "an", "of", "and", "or", "vs"}


def base(t):
    """Normalized title for matching: drop a trailing (YYYY), non-alnum -> space."""
    s = re.sub(r"\(\s*\d{4}\s*\)", " ", str(t or "").lower())
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def name_ok(inv, cv):
    """Guard against CV substring mis-matches (short titles: "Die" ->
    "Rough Riders: Ride or Die"). Accept only a real volume-name match:
    normalized equality, or the inventory tokens fully inside CV's name with a
    high overall similarity. Rejects "contains one shared word" false hits."""
    if not cv:
        return False
    bi, bc = base(inv), base(cv)
    if bi == bc:
        return True
    ti = {w for w in bi.split() if w not in STOP and len(w) > 1}
    tc = {w for w in bc.split() if w not in STOP and len(w) > 1}
    ratio = difflib.SequenceMatcher(None, bi, bc).ratio()
    return (ti and ti <= tc and ratio >= 0.7) or ratio >= 0.85


def undated_ok(inv, cvname, cover_date):
    """Nov 30: the proxy's year gate only rejects a CONFIRMED wrong year; a blank CV
    cover_date passes. That let Transformers #13-15 (2023, Skybound) take covers from
    'Transformers: Classics' (an undated reprint series). Rule: an undated match is
    only trusted when CV's series name IS the inventory title (not a subtitle variant)."""
    if str(cover_date or "").strip():
        return True
    return base(inv) == base(cvname)


def latest_xlsx():
    # Dec 23: pick the sheet brb_all uses (newest DDMM_HHMM in the NAME), not the newest file on disk - by mtime this
    # chose its own old *_CVCREDITS output (a Dec 20 copy) and filled credits into a sheet the pipeline never reads.
    from brb_apply_arcs import _fn_key
    m = [f for f in glob.glob(os.path.join(ASSETS, "comics_inventory_*.xlsx"))
         if " copy" not in f and not os.path.basename(f).startswith("~$")]
    return max(m, key=_fn_key) if m else None


def ni(v):
    s = str(v).strip().lstrip("#")
    try:
        f = float(s); return str(int(f)) if f == int(f) else s
    except (ValueError, TypeError):
        return s


def nv(v):
    try:
        return str(int(float(str(v).strip())))
    except (ValueError, TypeError):
        return "1"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--titles", default="", help="comma-list to restrict to")
    ap.add_argument("--flags", default="", help="flagged-covers JSON: restrict to exactly these (title,issue) books")
    ap.add_argument("--delay", type=float, default=19.0, help="seconds between CV calls (200/hr)")
    ap.add_argument("--recheck", action="store_true",
                    help="audit covers ALREADY written by Comic Vine: list undated subtitle matches "
                         "(e.g. 'Transformers' <- 'Transformers: Classics'). Report-only unless --apply.")
    ap.add_argument("--apply", action="store_true", help="with --recheck: blank the listed covers via the proxy")
    ap.add_argument("--skip-oneword", action="store_true",
                    help="skip single-word titles (Die, Black, Doom, ...) — CV can't "
                         "disambiguate common words, so they only burn calls to get "
                         "rejected. Do those manually via the Missing Covers page.")
    args = ap.parse_args()
    # Dec 23: two runs at once (a second terminal) both read the same half-written sheet and the newest-file pick
    # could deploy the half-done one - wait for any other run (brb_all or Comic Vine) to finish first.
    from brb_runlock import wait_for_turn
    wait_for_turn("brb_cv_covers")
    only = {t.strip().lower() for t in args.titles.split(",") if t.strip()}
    # --flags scopes to the exact (title, issue) pairs the user flagged, so a
    # prolific title (Batman, Fantastic Four) doesn't drag in hundreds of
    # unrelated blank issues — only the specific flagged books are fetched.
    flag_pairs = None
    if args.flags:
        fl = json.load(open(args.flags))
        flag_pairs = {(str(f["Title"]).strip().lower(), ni(f["Issue"])) for f in fl}

    covers = json.load(open(COVERS))

    def has(t, iss, vol):
        for k in (f"{t}|||{iss}|||{vol}", f"{t}|||{iss}"):
            e = covers.get(k)
            if e and e.get("url"):
                return True
        return False

    import openpyxl
    x = latest_xlsx()
    ws = next(w for w in openpyxl.load_workbook(x, read_only=True, data_only=True).worksheets if w.title.startswith("✅ Clean Inventory"))
    rows = list(ws.iter_rows(values_only=True)); H = list(rows[0]); C = {n: H.index(n) for n in H if n}

    def g(r, n):
        i = C.get(n); return r[i] if i is not None else None

    if args.recheck:
        return recheck(rows, g, covers, args.apply)

    # Dec 7: remember misses (wrong-title / undated rejects, no cover) for 30 days - every long-run hour used
    # to re-ask Comic Vine about the same 60 books (Star Trek, Transformers ...) and burn the quota on them.
    # The key holds title + volume + issue + year, so fixing any of those retries the book at once.
    from brb_ledger import Ledger, key as lkey
    led = Ledger("cv_covers")
    todo = []; seen = set(); oneword_skipped = 0
    for r in rows[1:]:
        t = str(g(r, "Title") or "").strip(); iss = ni(g(r, "Issue #")); vol = nv(g(r, "Volume"))
        pub = str(g(r, "Publisher") or "").strip(); yr = str(g(r, "Year") or "").strip()
        if not t or not iss:
            continue
        if flag_pairs is not None and (t.lower(), iss) not in flag_pairs:
            continue
        if only:
            # An explicit --titles list overrides the publisher skip: if you name
            # a title, fetch it regardless of publisher (lets CV rescue Marvel/DC
            # books the Fandom year-gate can't resolve — legacy numbering, too-new).
            if t.lower() not in only:
                continue
        elif pub.lower() in SKIP_PUB:
            continue
        if has(t, iss, vol):
            continue
        if (t, iss, vol) in seen:
            continue
        # Single-word titles are the common-word collisions ("Die" -> German
        # books, "Black" -> Deadpool) the guard just rejects. Skip here — after
        # the has-cover/publisher filters — so the count reflects only books
        # that would actually have been fetched, not every one-word title.
        if args.skip_oneword and len(t.split()) == 1 and not only:
            oneword_skipped += 1
            continue
        if not only and not led.fresh(lkey(t, vol, iss, yr)):
            continue
        seen.add((t, iss, vol)); todo.append((t, iss, vol, pub, yr))

    if args.limit:
        todo = todo[:args.limit]
    print(f"missing non-Marvel/DC covers to fetch via CV proxy: {len(todo)}"
          + (f"   (skipped {oneword_skipped} single-word titles → do manually)" if oneword_skipped else ""),
          flush=True)
    if led.note():
        print("  " + led.note("covers"), flush=True)

    def reject(t, iss, vol):
        """Blank a wrong CV match through the proxy (it owns covers.json) so the
        book stays an honest blank instead of showing another title's cover."""
        body = json.dumps({"title": t, "issue": iss, "volume": vol, "url": None, "large": None}).encode()
        try:
            urllib.request.urlopen(urllib.request.Request(SET, data=body, headers={"Content-Type": "application/json"}), timeout=20).read()
        except Exception:
            pass

    filled = rejected = 0
    for i, (t, iss, vol, pub, yr) in enumerate(todo, 1):
        q = urllib.parse.urlencode({"title": t, "issue": iss, "volume": vol,
                                    "publisher": pub, "year": yr, "refresh": "1"})
        try:
            with urllib.request.urlopen(f"{PROXY}?{q}", timeout=40) as resp:
                d = json.load(resp)
            m = d.get("match") or {}
            cvname = m.get("volume_name") or m.get("volume") or ""
            lk = lkey(t, vol, iss, yr)
            if d.get("cover_url") and name_ok(t, cvname) and not undated_ok(t, cvname, m.get("cover_date")):
                reject(t, iss, vol); rejected += 1; led.miss(lk)
                print(f"  [{i}/{len(todo)}] {t} #{iss} REJECT undated '{cvname}' (no date to year-check)", flush=True)
            elif d.get("cover_url") and name_ok(t, cvname):
                filled += 1; led.hit(lk)
                print(f"  [{i}/{len(todo)}] {t} #{iss} -> {cvname} ({m.get('cover_date','?')})", flush=True)
            elif d.get("cover_url"):
                # CV returned a cover but for a different title — blank it.
                reject(t, iss, vol); rejected += 1; led.miss(lk)
                print(f"  [{i}/{len(todo)}] {t} #{iss} REJECT wrong-title '{cvname}'", flush=True)
            else:
                led.miss(lk)                         # Comic Vine has no cover for it
            if not d.get("cached"):
                time.sleep(args.delay)   # only sleep on a real CV call
        except Exception as e:
            print(f"  [{i}/{len(todo)}] {t} #{iss} ERR {e}", flush=True)
    led.save()
    print(f"\nFilled {filled}/{len(todo)} via Comic Vine (year-gated); rejected {rejected} wrong-title matches. Run: node gen_data.mjs", flush=True)


def reject_cover(t, iss, vol):
    body = json.dumps({"title": t, "issue": iss, "volume": vol, "url": None, "large": None}).encode()
    urllib.request.urlopen(urllib.request.Request(SET, data=body, headers={"Content-Type": "application/json"}), timeout=20).read()


def recheck(rows, g, covers, apply):
    """List (and with --apply blank) Comic Vine covers that fail undated_ok."""
    bad, seen, unknown = [], set(), 0
    for r in rows[1:]:
        t = str(g(r, "Title") or "").strip(); iss = ni(g(r, "Issue #")); vol = nv(g(r, "Volume"))
        if not t or (t, iss, vol) in seen:
            continue
        seen.add((t, iss, vol))
        e = covers.get(f"{t}|||{iss}|||{vol}")
        if not e or not e.get("url") or "comicvine" not in str(e.get("url")):
            continue
        if str(e.get("date") or "").strip():
            continue
        cvname = e.get("volume_name") or ""
        if not cvname:
            unknown += 1          # older entry: series name not recorded, can't judge
            continue
        if not undated_ok(t, cvname, ""):
            bad.append((t, iss, vol, cvname, str(g(r, "Year") or ""), str(g(r, "Box #") or "")))
    print(f"Comic Vine covers with NO date whose series name differs from the title: {len(bad)}"
          + (f"   ({unknown} undated older entries have no series name recorded - not judged)" if unknown else ""))
    for t, iss, vol, cvname, yr, box in bad:
        print(f"  {t} #{iss} ({yr}, Box {box})  <- '{cvname}'")
    if not apply:
        print("REPORT ONLY - re-run with --recheck --apply to blank these (they go back on Missing Covers).")
        return
    import brb_guard
    brb_guard.check("cv_recheck", {"covers cleared": len(bad)})
    done = 0
    for t, iss, vol, *_ in bad:
        try:
            reject_cover(t, iss, vol); done += 1
        except Exception as ex:
            print(f"  ERR {t} #{iss}: {ex}")
    print(f"Blanked {done}/{len(bad)} covers via the proxy. Run: node gen_data.mjs")


if __name__ == "__main__":
    main()
