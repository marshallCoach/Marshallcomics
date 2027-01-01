#!/usr/bin/env python3
"""brb_add_intake.py — append this week's new-comic pulls to the canonical xlsx.

Reads a simple CSV and appends one row per line to the newest
attached_assets/comics_inventory_*.xlsx, mapping by header name. Sets
Date Added = today. Leaves creators/values/cover blank for the GCD + Fandom
pipelines to fill later. Warns on same-box duplicates (Title+Issue+Year+Box).
Dry-run by default; --apply writes a NEW dated xlsx (never edits in place).

CSV columns (header row required, order-free, extras ignored):
    title,issue,year,volume,publisher,box,era
'volume' and 'era' may be blank. 'era' defaults to Modern.
Optional enrichment columns (written only when present + non-blank), so a rich
new-pull paste lands creators/cover/price in one step, nothing lost:
    writer,artist,cover_artist,cover_price,condition,imprint,seller_notes
    signed,signed_by   (Nov 23: slabs / signed books land with their signature)
    date               (Dec 12: YYYY-MM-DD the week it was bought, when entered late)

    python3 brb_add_intake.py --csv intake_2026-09-15.csv
    python3 brb_add_intake.py --csv intake_2026-09-15.csv --apply
Then: python3 brb.py --commit "Weekly intake 2026-09-15" --yes
"""
import argparse, csv, datetime, glob, os, sys
import re

ROOT = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(ROOT, "attached_assets")


def _fn_key(f):
    # Prefer the DDMM_HHMM timestamp in the filename over mtime: a git checkout
    # can refresh a stale file's mtime and make it wrongly "newest".
    m = re.search(r"_(\d{2})(\d{2})_(\d{2})(\d{2})", os.path.basename(f))
    if m:
        dd, mm, hh, mi = (int(x) for x in m.groups())
        return (1, __import__("brb_stamp").year(mm, f), mm, dd, hh, mi, os.path.getmtime(f))
    return (0, 0, 0, 0, 0, 0, os.path.getmtime(f))


def newest_xlsx():
    m = [f for f in glob.glob(os.path.join(ASSETS, "comics_inventory_*.xlsx"))
         if " copy" not in f and not os.path.basename(f).startswith("~$")]
    if not m:
        sys.exit("no attached_assets/comics_inventory_*.xlsx found")
    return max(m, key=_fn_key)


def ni(v):
    s = str(v or "").strip().lstrip("#")
    try:
        f = float(s); return str(int(f)) if f == int(f) else s
    except ValueError:
        return s


def fandom_volumes(books):
    """Dec 16 (Robert): new buys take their volume from Fandom. books: [(publisher, title, issue, year)] ->
    {(title, issue): vol} for every Marvel / DC book whose '<title> Vol N <issue>' page is dated this year or the
    next (Fandom uses the cover date, a month or two ahead) - exactly one such volume, or no answer. Batched, cached,
    best-effort: no network = no answer, the run never stops for it."""
    import json, urllib.request, urllib.parse
    if os.environ.get("BRB_NO_NET") == "1":
        return {}
    cache_p = os.path.join(ROOT, "intake_fandom_cache.json")
    try:
        cache = json.load(open(cache_p))
    except (OSError, ValueError):
        cache = {}
    out = {}
    for pub, title, issue, year in books:
        wiki = "marvel" if "marvel" in pub.lower() else "dc" if re.search(r"\bdc\b", pub.lower()) else ""
        if not wiki or not re.fullmatch(r"\d+(\.\d+)?", issue) or not str(year)[:4].isdigit():
            continue
        key = f"{wiki}|{title}|{issue}"
        if key not in cache:
            names = [f"{title} Vol {v} {issue}" for v in range(1, 13)]
            q = urllib.parse.urlencode({"action": "query", "prop": "revisions", "rvprop": "content", "rvslots": "main",
                                        "format": "json", "titles": "|".join(names)})
            try:
                req = urllib.request.Request(f"https://{wiki}.fandom.com/api.php?{q}", headers={"User-Agent": "curl/8.5.0"})
                d = json.load(urllib.request.urlopen(req, timeout=30))
            except Exception:
                continue
            found = {}
            for pg in d.get("query", {}).get("pages", {}).values():
                rev = (pg.get("revisions") or [{}])[0]
                w = (rev.get("slots", {}).get("main", {}) or {}).get("*", "")
                m = re.search(r"^\|\s*Year\s*=\s*(\d{4})", w, re.M)
                v = re.search(r" Vol (\d+) ", pg.get("title", ""))
                if m and v:
                    found[v.group(1)] = int(m.group(1))
            cache[key] = found
        y = int(str(year)[:4])
        fits = [v for v, fy in cache[key].items() if y <= fy <= y + 1]
        if len(fits) == 1:
            out[(title, issue)] = fits[0]
    try:
        json.dump(cache, open(cache_p, "w"), indent=0)
    except OSError:
        pass
    return out


def main():
    from brb_runlock import wait_for_turn
    wait_for_turn()          # never write the xlsx while a run is going
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", required=True, help="intake CSV (title,issue,year,volume,publisher,box,era)")
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--restamp", action="store_true",
                    help="don't add rows; fix Date_Added marker on existing rows matching the CSV "
                         "(title+issue+box) so Recent Purchases picks them up")
    args = ap.parse_args()

    if not os.path.exists(args.csv):
        sys.exit(f"CSV not found: {args.csv}")
    rows = list(csv.DictReader(open(args.csv, encoding="utf-8-sig")))
    if not rows:
        sys.exit("CSV has no data rows")
    # Shape check BEFORE anything is written (Nov 26: a Gemini file had one row shifted a
    # column - the price landed in Condition and the notes in Signed?). Any bad row stops
    # the intake; fix the CSV and rerun.
    bad = []
    for n, rec in enumerate(rows, 2):
        why = []
        if rec.get(None):
            why.append(f"{len(rec[None])} extra cell(s) - a comma too many?")
        if (rec.get("signed") or "").strip().upper() not in ("", "YES", "NO"):
            why.append(f"signed={rec.get('signed')!r} (must be YES/NO)")
        if re.fullmatch(r"\$?\d+(\.\d+)?", (rec.get("condition") or "").strip()):
            why.append(f"condition={rec.get('condition')!r} looks like a price - columns shifted")
        if not (rec.get("title") or "").strip() or not str(rec.get("year") or "").strip()[:4].isdigit():
            why.append("title / year missing")
        if why:
            bad.append(f"  line {n}: {rec.get('title')} #{rec.get('issue')}: " + "; ".join(why))
    if bad:
        print("INTAKE STOPPED - fix these lines in the CSV, nothing was written:")
        print("\n".join(bad))
        sys.exit(2)
    print(f"INTAKE: {os.path.basename(args.csv)}  ({len(rows)} rows)")

    import openpyxl
    src = newest_xlsx()
    wb = openpyxl.load_workbook(src)
    ws = next(w for w in wb.worksheets if w.title.startswith("✅ Clean Inventory"))
    H = [str(c.value).strip() if c.value is not None else "" for c in ws[1]]

    def ci(n):
        return H.index(n) + 1 if n in H else None
    cT, cI, cY, cV, cP, cB, cE, cD = (ci("Title"), ci("Issue #"), ci("Year"), ci("Volume"),
                                      ci("Publisher"), ci("Box #"), ci("Era"), ci("Date Added"))
    cPD = ci("Publication Date")
    if cPD is None:
        cPD = ws.max_column + 1; ws.cell(1, cPD, "Publication Date")
    # Optional enrichment columns — written when the intake CSV supplies them, so a
    # rich paste (new pulls WITH creators/cover/price/notes) lands fully-formed in
    # one step instead of needing a separate creator-fill batch. Blank/absent = skip.
    OPT = {"writer": ci("Writer(s)"), "artist": ci("Artist(s)"),
           "cover_artist": ci("Cover Artist"), "cover_price": ci("Cover Price"),
           "condition": ci("Condition"), "imprint": ci("Imprint"),
           "seller_notes": ci("Seller Notes / Variants / Caveats"),
           "signed": ci("Signed?"), "signed_by": ci("Signed By"),
           "arc": ci("Story Arc")}       # optional: the story arc, if the CSV names one (Nov 26)
    for name, col in (("Title", cT), ("Issue #", cI), ("Year", cY), ("Box #", cB)):
        if col is None:
            sys.exit(f"required column '{name}' not found in sheet")

    # existing keys for same-box dup warn (Title+Issue+Year+Box, per validator rule 2)
    existing = set()
    titles, recent_vols, recent_top = {}, {}, {}
    _sq = lambda s: re.sub(r"[^a-z0-9]", "", re.sub(r"^the\s+", "", s.lower().replace("&", " and ")))
    for r in range(2, ws.max_row + 1):
        t0 = str(ws.cell(r, cT).value or "").strip()
        t = t0.lower()
        if t:
            existing.add((t, ni(ws.cell(r, cI).value), ni(ws.cell(r, cY).value), str(ws.cell(r, cB).value or "").strip()))
            titles.setdefault(_sq(t0), t0)
            y = str(ws.cell(r, cY).value or "")[:4]
            if y.isdigit() and int(y) >= datetime.date.today().year - 1 and cV:
                vv = ni(ws.cell(r, cV).value) or "1"
                recent_vols.setdefault(t, set()).add(vv)
                try:
                    n_ = float(ni(ws.cell(r, cI).value))
                    recent_top[(t, vv)] = max(recent_top.get((t, vv), -1), n_)
                except ValueError:
                    pass

    # Nov 26 checks, BEFORE anything is written:
    #   SKIP  - the exact book is already in that box (a re-run / duplicate file: the double
    #           intake). Dec 3: the book is skipped and LOGGED (intake_duplicates.csv) - the rest
    #           of the intake still goes in. A real 2nd copy is entered as "5 (variant)".
    #   CHECK - your sheet spells the title differently, or files this year's run under another
    #           volume. Printed for you to fix in the CSV; does not block.
    skip_dupes, check = {}, []
    # Dec 16 (Robert): fix the CHECKs automatically. Spelling -> the sheet's spelling when only that spelling has this
    # year's run; volume -> the run this issue continues (highest owned issue within 12 below it), or, for a title on
    # your Pull List, its single current run. A volume the CSV gives that already fits its run is kept.
    pull = set()
    try:
        pl = open(os.path.join(ROOT, "artifacts/comics-inventory/src/pages/PullList.tsx"), encoding="utf-8").read()
        pull = {_sq(x) for x in re.findall(r'title:"([^"]+)"', pl)}
    except OSError:
        pass
    for rec in rows:
        t = (rec.get("title") or "").strip()
        known = titles.get(_sq(t))
        if known and known != t and t.lower() not in recent_vols and known.lower() in recent_vols:
            print(f"  AUTO title: '{t}' -> '{known}' (your sheet's spelling)")
            rec["title"] = t = known
    fv = fandom_volumes([((r.get("publisher") or ""), (r.get("title") or "").strip(), ni(r.get("issue")), str(r.get("year") or ""))
                         for r in rows])
    for rec in rows:
        t = (rec.get("title") or "").strip()
        v = ni(rec.get("volume")) or "1"
        if (t, ni(rec.get("issue"))) in fv:     # Fandom leads; the sheet's run / Pull List only when Fandom can't say
            new = fv[(t, ni(rec.get("issue")))]
            if new != v:
                print(f"  AUTO volume: {t} #{ni(rec.get('issue'))} Vol {v} -> Vol {new} (Fandom)")
                rec["volume"] = new
            if new not in recent_vols.get(t.lower(), {new}):
                check.append(f"  CHECK run: Fandom files {t} #{ni(rec.get('issue'))} as Vol {new} - this year's other issues sit under Vol "
                             + "/".join(sorted(recent_vols[t.lower()])) + " (fix those on Data Fix)")
            continue
        vols = recent_vols.get(t.lower())
        if not vols:
            continue
        v = ni(rec.get("volume")) or "1"
        try:
            n = float(ni(rec.get("issue")))
        except ValueError:
            continue
        fits = lambda vv: 0 < n - recent_top.get((t.lower(), vv), -99) <= 12
        if v in vols and fits(v):
            continue
        cands = sorted((vv for vv in vols if fits(vv)), key=lambda vv: n - recent_top[(t.lower(), vv)])
        new = cands[0] if cands else (next(iter(vols)) if len(vols) == 1 and _sq(t) in pull and v not in vols else "")
        if new and new != v:
            print(f"  AUTO volume: {t} #{ni(rec.get('issue'))} Vol {v} -> Vol {new}" + ("" if cands else " (Pull List title, current run)"))
            rec["volume"] = new
    for rec in rows:
        t = (rec.get("title") or "").strip()
        k = (t.lower(), ni(rec.get("issue")), ni(rec.get("year")), str(rec.get("box") or "").strip())
        if k in existing:
            skip_dupes[k] = rec
        known = titles.get(_sq(t))
        if known and known != t:
            check.append(f"  CHECK title: '{t}' - your sheet spells it '{known}'")
        vols = recent_vols.get(t.lower())
        v = ni(rec.get("volume")) or "1"
        if vols and v not in vols:
            check.append(f"  CHECK volume: {t} #{ni(rec.get('issue'))} is Vol {v}, this year's run is filed as Vol {'/'.join(sorted(vols))}")
    if check:
        print("\n".join(dict.fromkeys(check)))
    if skip_dupes:
        print(f"⚠ {len(skip_dupes)} book(s) already in the inventory - SKIPPED and logged to intake_duplicates.csv "
              f"(a 2nd copy? re-enter it as '<issue> (variant)'); the rest of the intake continues:")
        for k, rec in skip_dupes.items():
            print(f"  ALREADY IN BOX {k[3]}: {(rec.get('title') or '').strip()} #{k[1]} ({k[2]})")

    today = datetime.date.today().isoformat()
    # Date_Added must carry the "new-comics intake" marker — RecentPurchases.tsx
    # filters on /new-comics intake/i, so a bare date never shows there.
    stamp = datetime.date.today().strftime("%B %d, %Y") + " (new-comics intake)"

    # --restamp: fix Date_Added on rows already added (match by title+issue+box), add nothing
    if args.restamp:
        idx = {}
        for r in range(2, ws.max_row + 1):
            t = str(ws.cell(r, cT).value or "").strip().lower()
            if t:
                idx.setdefault((t, ni(ws.cell(r, cI).value), str(ws.cell(r, cB).value or "").strip()), r)
        fixed = 0
        for rec in rows:
            k = ((rec.get("title") or "").strip().lower(), ni(rec.get("issue")), str(rec.get("box") or "").strip())
            r = idx.get(k)
            if r and cD:
                ws.cell(r, cD, stamp)
                ws.cell(r, cPD, today)  # today as publish date → shows on Release Timeline
                fixed += 1
                print(f"  restamp: {rec.get('title')} #{ni(rec.get('issue'))} Box {k[2]} -> Date_Added={stamp}, Pub_Date={today}")
            elif not r:
                print(f"  NOT FOUND (skip): {rec.get('title')} #{ni(rec.get('issue'))} Box {k[2]}")
        print(f"\n  Rows restamped: {fixed}")
        if not args.apply:
            print("  DRY RUN — nothing written. Re-run with --restamp --apply."); return
        out = os.path.join(ASSETS, f"comics_inventory_{datetime.datetime.now():%d%m_%H%M}.xlsx")
        wb.save(out)
        print(f"\n  WROTE: {os.path.basename(out)}  ({fixed} rows restamped)")
        print(f"  Next: python3 brb.py --commit \"Restamp intake Date_Added\" --yes")
        return

    added, dups = 0, []
    at = ws.max_row + 1
    for rec in rows:
        title = (rec.get("title") or "").strip()
        issue = ni(rec.get("issue"))
        year = str(rec.get("year") or "").strip()
        box = str(rec.get("box") or "").strip()
        cover_buy = ""
        if "," in box:      # Dec 16 (Robert): "102, CC1" = ONE copy stored in 102 (titles / arcs) that COUNTS as a CC1
            parts = [b.strip() for b in box.split(",") if b.strip()]                      # cover-buy - never two rows
            cover_buy = next((b for b in parts if re.match(r"(?i)^CC\d", b)), "")
            box = next((b for b in parts if not re.match(r"(?i)^CC\d", b)), parts[0])
            print(f"  NOTE {title} #{issue}: stored in Box {box}" + (f", counts as a {cover_buy.upper()} cover-buy" if cover_buy else ""))
        if not title or not box:
            print(f"  SKIP (missing title/box): {rec}"); continue
        k = (title.lower(), issue, ni(year), box)
        if k in skip_dupes:
            continue                                   # already in the inventory - logged above
        if k in existing:
            dups.append(f"{title} #{issue} ({year}) Box {box}")
        ws.cell(at, cT, title)
        ws.cell(at, cI, issue)
        ws.cell(at, cY, year)
        if cP: ws.cell(at, cP, (rec.get("publisher") or "").strip())
        if cB: ws.cell(at, cB, box)
        if cV and (rec.get("volume") or "").strip():
            ws.cell(at, cV, (rec.get("volume") or "").strip())
        if cE: ws.cell(at, cE, (rec.get("era") or "Modern").strip())
        # Optional 'date' column (YYYY-MM-DD, Dec 12): a book bought in an earlier week but
        # entered late (Absolute Superman #25, Nov 4) keeps its real week, not today's.
        d_in = (rec.get("date") or "").strip()
        try:
            d_row = datetime.date.fromisoformat(d_in) if d_in else None
        except ValueError:
            sys.exit(f"INTAKE STOPPED: date {d_in!r} for {title} #{issue} is not YYYY-MM-DD")
        row_stamp = d_row.strftime("%B %d, %Y") + " (new-comics intake)" if d_row else stamp
        # Dec 17: a back-fill (catalog scrub, "I have it", Missing years) is ADDED to the sheet, not bought this week -
        # it must never show on Recent Purchases
        if re.search(r"scrub|catalog tab|cover box \d tab|robert dec \d+:|missing|not on any tab|added to sheet", (rec.get("seller_notes") or ""), re.I):
            row_stamp = (d_row or datetime.date.today()).strftime("%B %d, %Y") + " (added to sheet)"
        row_today = d_row.isoformat() if d_row else today
        if cD: ws.cell(at, cD, row_stamp)
        # Stamp today as the on-sale date ONLY for a genuinely new release (Year is
        # this year or last). A back issue in the weekly haul (e.g. a 1993 Meteor
        # Man, a 2024 GL) used to get today's date too — a fake 2026 on-sale date
        # that step 7 then "corrected" the Year toward (GL 2024 -> 2026). Left
        # blank, the GCD/Comic Vine date fills put in the real on-sale date.
        cur_y = datetime.date.today().year
        if cPD and re.fullmatch(r"\d{4}", ni(year)) and int(ni(year)) >= cur_y - 1:
            ws.cell(at, cPD, row_today)  # new pull = released ~that week → Recent + Release Timeline
        if cover_buy and OPT.get("seller_notes"):
            rec = {**rec, "seller_notes": " | ".join(x for x in ((rec.get("seller_notes") or "").strip(), f"Cover-buy: {cover_buy.upper()}") if x)}
        for key, colidx in OPT.items():  # optional enrichment, only when supplied
            val = (rec.get(key) or "").strip()
            if colidx and val:
                ws.cell(at, colidx, val)
        print(f"  + {title} #{issue} ({year}) {rec.get('publisher','')} -> Box {box}"
              + (f"  Vol {rec.get('volume')}" if (rec.get('volume') or '').strip() else ""))
        existing.add(k); added += 1; at += 1

    if dups:
        print(f"\n  ⚠ {len(dups)} already in inventory (same Title+Issue+Year+Box) — added anyway, verify:")
        for d in dups:
            print(f"     {d}")

    print(f"\n  Rows to add: {added}" + (f"   (skipped as already in: {len(skip_dupes)})" if skip_dupes else ""))
    if not args.apply:
        print("  DRY RUN — nothing written. Re-run with --apply.")
        return
    if skip_dupes:
        log = os.path.join(ROOT, "intake_duplicates.csv")
        new_file = not os.path.exists(log)
        with open(log, "a", newline="") as fh:
            w = csv.writer(fh)
            if new_file:
                w.writerow(["logged", "intake_file", "title", "issue", "year", "box", "volume", "what_to_do"])
            for k, rec in skip_dupes.items():
                w.writerow([today, os.path.basename(args.csv), (rec.get("title") or "").strip(), k[1], k[2], k[3],
                            (rec.get("volume") or "").strip(), "2nd copy? re-add as '<issue> (variant)'; else nothing"])
        print(f"  LOGGED {len(skip_dupes)} skipped duplicate(s) -> intake_duplicates.csv")
    if not added:
        print("  Nothing new to add - no xlsx written.")
        return
    out = os.path.join(ASSETS, f"comics_inventory_{datetime.datetime.now():%d%m_%H%M}.xlsx")
    wb.save(out)
    print(f"\n  WROTE: {os.path.basename(out)}  (+{added} rows)")
    print(f"  Next: python3 brb.py --commit \"Weekly intake {today}\" --yes")


if __name__ == "__main__":
    main()
