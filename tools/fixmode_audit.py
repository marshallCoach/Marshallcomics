#!/usr/bin/env python3
"""tools/fixmode_audit.py - REPORT ONLY (Dec 13): did every answer you gave in Fix mode / Data Fix actually take?

Robert: "re-check all the links submitted through the fix mode page and since it was created" (Fix mode: Dec 10).
Reads every data-fixes export (~/Downloads, the repo root, processed_exports/) dated on/after --since and checks:
  * series cards (problem series-match): is the decision in series_map.json - and is the card off the held list?
  * acknowledgements (no-entry / research / confirm-variant ...): are they in resolved_flags.json (never re-asked)?
  * Fandom links: counted here; whether each book's data now matches its page is what
    `python3 brb_fandom_override.py --since <day>` reports (books changed = links that had NOT reset the data).
Nothing is written.
    python3 tools/fixmode_audit.py                 # since Dec 10 (Fix mode's first day)
    python3 tools/fixmode_audit.py --since 2026-12-11
"""
import argparse, collections, glob, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUBLIC = os.path.join(ROOT, "artifacts/comics-inventory/public")
ACK = {"no-entry", "no-art", "research", "indie", "confirm-variant", "not-variant", "keep-fandom"}


def exports(since):
    paths = set()
    for d in (os.path.expanduser("~/Downloads"), ROOT, os.path.join(ROOT, "processed_exports")):
        paths |= set(glob.glob(os.path.join(d, "data-fixes*.json"))) | set(glob.glob(os.path.join(d, "*_data-fixes*.json")))
    for p in sorted(paths):
        if re.search(r"relink|extrapolated", os.path.basename(p)):
            continue                                    # machine-made, not your answers
        try:
            recs = json.load(open(p))
        except Exception:  # noqa: BLE001
            continue
        for r in recs if isinstance(recs, list) else []:
            if isinstance(r, dict) and str(r.get("at", ""))[:10] >= since:
                yield os.path.basename(p), r


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--since", default="2026-12-06"); a = ap.parse_args()
    smap = json.load(open(os.path.join(ROOT, "series_map.json"))) if os.path.exists(os.path.join(ROOT, "series_map.json")) else {}
    held = {h["key"] for h in json.load(open(os.path.join(PUBLIC, "series_held.json")))} if os.path.exists(os.path.join(PUBLIC, "series_held.json")) else set()
    rf = json.load(open(os.path.join(PUBLIC, "resolved_flags.json"))) if os.path.exists(os.path.join(PUBLIC, "resolved_flags.json")) else {}
    sys.path.insert(0, ROOT); sys.path.insert(0, os.path.join(ROOT, "tools"))
    titles = set()
    try:
        import title_volume_resolve as T
        titles = {r["Title"] for r in T.rows(open(os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts")).read())}
    except Exception:  # noqa: BLE001
        pass
    st, bad, seen = collections.Counter(), [], set()
    for src, r in exports(a.since):
        key = (r.get("id") or f"{r.get('title')}|||{r.get('issue')}|||{r.get('box')}", r.get("problem"), r.get("value"))
        if key in seen:
            continue
        seen.add(key)
        v = str(r.get("value", ""))
        if r.get("problem") == "series-match":
            k = f"{r.get('title', '')}|||{r.get('vol') or r.get('issue') or '1'}"
            m = smap.get(k) if isinstance(smap.get(k), dict) else {}
            took = (v == "skip-series" and m.get("skip")) or (v != "skip-series" and m.get("fandom"))
            st["series card - decision in series_map" if took else "series card - decision NOT applied"] += 1
            if not took:
                t0 = k.split("|||")[0]
                why = ("title no longer in the sheet (renamed / fixed by a link) - nothing to do" if titles and t0 not in titles else
                       "bulk 'map:' held - name doesn't fit; press Y on it in Fix mode" if v.startswith("map:") else
                       "link has no '_Vol_N' - paste the volume page" if v.startswith("link:") and "_Vol_" not in v else
                       "not read yet - the series step now reads archived exports (next brb_all)")
                bad.insert(0, f"  SERIES  {k.replace('|||', ' v')}: {v[:70]}  -> {why}  [{src}]")
            elif k in held:
                st["series card - decided but still on the held list (fixed Dec 13)"] += 1
        elif r.get("kind") == "fandom":
            st["Fandom link (checked by brb_fandom_override.py)"] += 1
        elif r.get("problem") == "arc-conflict":
            st["arc decision (kept by the arc step)"] += 1
        elif r.get("kind") == "solution" and v in ACK:
            rid = r.get("id") or ""
            if r.get("problem") in rf.get(rid, []):
                st["acknowledged - never re-asked"] += 1
            else:
                st["acknowledged - NOT remembered (book renamed since?)"] += 1
                bad.append(f"  ACK     {rid.replace('|||', ' / ')}: {r.get('problem')} = {v}  [{src}]")
        else:
            st[f"other ({r.get('kind')}: {v.split(':')[0][:20]})"] += 1
    print(f"Your Data Fix / Fix mode answers since {a.since}: {len(seen)}")
    for k, n in st.most_common():
        print(f"  {k:62} {n:5}")
    for line in bad[:40]:
        print(line)
    print(f"\nLinks: run  python3 brb_fandom_override.py --since {a.since} | head -8   ('books changed' = links that had NOT reset the data)")


if __name__ == "__main__":
    main()
