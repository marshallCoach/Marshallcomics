#!/usr/bin/env python3
"""brb_cover_linkcheck.py — validate every cover link actually resolves (free).

The free way to "check all covers": HEAD each cover URL in covers.json and flag
any that no longer load (dead CDN links, moved images). Reports them to
cover_deadlinks.csv. With --clear it removes the dead entries from covers.json
so the cover pipeline re-fetches them next run. No usage $.

    python3 brb_cover_linkcheck.py            # check + report only
    python3 brb_cover_linkcheck.py --clear    # also prune dead entries
Then re-fetch the pruned ones:
    python3 brb_cover_yeargate.py
    python3 brb.py --commit "cover link check + re-fetch" --yes
"""
import argparse, csv, json, os, sys, time, urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
COVERS = os.path.join(ROOT, "covers.json")
PUBLIC = os.path.join(ROOT, "artifacts/comics-inventory/public/covers.json")
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15"
# Dec 9: an overnight check called 7,310 links "dead" - every Fandom image after ~13,000 checks failed, i.e. the CDN
# throttled the checker, not the images. Only a definite 404 / 410 is DEAD now; 403 / 429 / 5xx / network errors are
# UNKNOWN (never pruned), and after 20 unknowns in a row the run slows itself down.
DEAD, ALIVE, UNKNOWN = "dead", "alive", "unknown"
RESUME = os.path.join(ROOT, "cover_linkcheck_resume.txt")


def status(url):
    if not url:
        return ALIVE
    for method in ("HEAD", "GET"):
        try:
            req = urllib.request.Request(url, method=method, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=20) as r:
                return ALIVE if 200 <= r.status < 400 else UNKNOWN
        except urllib.error.HTTPError as e:
            if e.code == 405 and method == "HEAD":
                continue          # some CDNs reject HEAD — retry as GET
            return DEAD if e.code in (404, 410) else UNKNOWN
        except Exception:
            return UNKNOWN
    return UNKNOWN


def alive(url):          # kept for callers/tests: True unless definitely dead
    return status(url) != DEAD


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--clear", action="store_true", help="prune dead entries from covers.json")
    ap.add_argument("--start", type=int, default=0, help="resume from this index (for a paused run)")
    ap.add_argument("--delay", type=float, default=0.1)
    ap.add_argument("--only-csv", help="re-check only the Keys listed in this CSV (e.g. cover_deadlinks.csv)")
    # Dec 12: throttling stretched one overnight check to ~20 h and held the deploy behind it. --max-minutes stops
    # cleanly (report written); --resume continues next night from where the last capped run stopped.
    ap.add_argument("--max-minutes", type=float, default=0, help="stop after this many minutes (0 = no cap)")
    ap.add_argument("--resume", action="store_true", help=f"start where the last capped run stopped ({os.path.basename(RESUME)})")
    args = ap.parse_args()
    if args.resume and os.path.exists(RESUME):
        try:
            args.start = int(open(RESUME).read().strip() or 0)
        except ValueError:
            args.start = 0
    t0, stopped_at = time.time(), None

    cov = json.load(open(COVERS))
    keys = list(cov.keys())
    if args.only_csv:                     # re-check just the links a previous run listed
        with open(args.only_csv) as f:
            want = {row["Key"] for row in csv.DictReader(f)}
        keys = [k for k in keys if k in want]
    dead, unknown, streak, delay = [], [], 0, args.delay
    print(f"covers.json entries to check: {len(keys):,}  — from index {args.start}")
    for i, k in enumerate(keys):
        if i < args.start:
            continue
        if args.max_minutes and time.time() - t0 >= args.max_minutes * 60:
            stopped_at = i
            print(f"  TIME CAP: {args.max_minutes:g} min reached at {i}/{len(keys)} - stopping; next --resume starts at {i}")
            break
        entry = cov[k]
        url = entry.get("url") if isinstance(entry, dict) else entry
        st = status(url)
        if st == DEAD:
            dead.append((k, url)); streak = 0
        elif st == UNKNOWN:
            unknown.append((k, url)); streak += 1
            if streak >= 20 and delay < 5:
                delay = min(5.0, max(1.0, delay * 4)); streak = 0
                print(f"  (20 blocked/failed in a row - the host is throttling; slowing to {delay:.1f}s per link)")
        else:
            streak = 0
        if (i + 1) % 200 == 0:
            print(f"  …{i + 1}/{len(keys)} checked · {len(dead)} dead (404/410) · {len(unknown)} unknown (blocked/failed)")
        time.sleep(delay)

    csvp = os.path.join(ROOT, "cover_deadlinks.csv")
    with open(csvp, "w", newline="") as f:
        w = csv.writer(f); w.writerow(["Key", "DeadURL"]); w.writerows(dead)
    with open(os.path.join(ROOT, "cover_unknownlinks.csv"), "w", newline="") as f:
        w = csv.writer(f); w.writerow(["Key", "URL"]); w.writerows(unknown)
    print(f"\nDEAD cover links (404/410): {len(dead):,} / {len(keys):,}   unknown (blocked/failed - NOT pruned): {len(unknown):,} -> cover_unknownlinks.csv")
    print(f"Report: {os.path.basename(csvp)}")
    if args.resume or args.max_minutes:
        with open(RESUME, "w") as f:          # finished the list -> next run starts from the top again
            f.write(str(stopped_at if stopped_at is not None else 0))

    if args.clear and dead:
        for k, _ in dead:
            cov.pop(k, None)
        json.dump(cov, open(COVERS, "w"))
        if os.path.exists(PUBLIC):
            json.dump(cov, open(PUBLIC, "w"))
        print(f"CLEARED {len(dead):,} dead entries from covers.json — re-fetch with brb_cover_yeargate.py")
    elif dead:
        print("(report only — re-run with --clear to prune them for re-fetch)")


if __name__ == "__main__":
    main()
