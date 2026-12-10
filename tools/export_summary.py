#!/usr/bin/env python3
"""What a Data Fix / Fix mode export will fix (Dec 10) - READ ONLY.

    python3 tools/export_summary.py                 # newest ~/Downloads/data-fixes*.json
    python3 tools/export_summary.py <export.json>

Buckets (how brb_all treats each record):
  PERMANENT now   - acknowledge answers (no art / nothing to find / variant calls ...): remembered for good by
                    brb_build_resolved_flags, the book never re-asks; series picks -> series_map.json
  FIXES IF IT WORKS - Fandom / image links: brb_apply_fandom_pages fills cover / credits / date from the page; a dead
                    or wrong page fills nothing and the book RE-SURFACES (by design, so a bad link is never hidden)
  DATA CHANGES    - Volume / Year / other set-values applied by brb_apply_data_fixes
"""
import collections, glob, json, os, sys

ACK = {"no-entry", "no-art", "research", "indie", "confirm-variant", "not-variant", "keep-fandom"}


def bucket(r):
    k, v, p = r.get("kind"), str(r.get("value", "")), r.get("problem", "")
    if p == "series-match":
        return "series"
    if k == "fandom":
        return "link-auto" if r.get("auto") else "link"
    if k == "solution" and v in ACK:
        return "ack"
    return "data"


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else max(glob.glob(os.path.expanduser("~/Downloads/data-fixes*.json")),
                                                     key=os.path.getmtime, default=None)
    if not path:
        sys.exit("no ~/Downloads/data-fixes*.json - pass the export path")
    recs = [r for r in json.load(open(path)) if isinstance(r, dict)]
    by = collections.defaultdict(list)
    for r in recs:
        by[bucket(r)].append(r)
    books = lambda rs: len({r.get("id") or f"{r.get('title')}|||{r.get('issue')}|||{r.get('box')}" for rs_ in [rs] for r in rs_})
    hosts = collections.Counter((str(r.get("value", "")).split("/")[2] if "://" in str(r.get("value", "")) else "?")
                                for r in by["link"] + by["link-auto"])
    vol_links = sum(1 for r in by["link"] + by["link-auto"] if str(r.get("value", "")).rstrip("/").split("_Vol_")[-1].isdigit())
    print(f"EXPORT: {os.path.basename(path)}   records: {len(recs)}   books: {books(recs)}")
    print(f"  PERMANENT now      {books(by['ack']):5} books   (answered: no art / nothing to find / variant - never re-asks)")
    print(f"                     {len(by['series']):5} series picks -> series_map (title lookups, permanent)")
    print(f"  FIXES IF IT WORKS  {books(by['link']):5} books you linked + {books(by['link-auto'])} auto-spread"
          f"   ({vol_links} volume links; sites: {', '.join(f'{h} {n}' for h, n in hosts.most_common(4))})")
    print(f"  DATA CHANGES       {books(by['data']):5} books   (volume / year / other values)")
    probs = collections.Counter(r.get("problem") for r in recs)
    print("  by problem: " + ", ".join(f"{p} {n}" for p, n in probs.most_common(8)))
    print("READ ONLY - nothing applied. Links re-surface on Data Fix if the page gives nothing (dead / wrong page).")


if __name__ == "__main__":
    main()
