#!/usr/bin/env python3
"""Keep the Data Health asks log current on every pipeline run (Dec 9).

public/asks_log.json is Robert's asks, done / open. Most open asks are a COUNT the data
already knows (volume clashes left, wrong-era covers left, a Box Day line still open), so
instead of waiting for Claude to flip them, every brb.py run re-checks each ask that has a
"check" and sets:
    status = "done" when the count reaches 0, "open" while anything is left
    live   = "11 left - checked 2026-12-09"   (shown on Data Health under the ask)
Asks with no "check" are never touched (they stay hand-kept).

Check kinds (item["check"] = {"kind": ..., ...}):
    volume_clashes            copies listed in public/volume_clashes.json
    vol_collisions            groups: same Title + Issue + Volume, 3+ years apart (data3.ts)
    cover_era  bucket=LINK    rows of that bucket in public/cover_era.json (skipped if the file is absent)
    cover_ok   key=T|||I|||V  the book has a cover and it is not on the wrong-era list
    creator_clashes kinds=[both] rows brb_creator_guard.py lists (sheet creators belong to another book)
    boxday     match=[...]    each text's line in BOX_DAY.md is still open (no ✅, not struck, not under ## Done)

    python3 tools/asks_refresh.py           # report: what would change
    python3 tools/asks_refresh.py --apply   # write public/asks_log.json
"""
import datetime as dt
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUB = os.path.join(ROOT, "artifacts/comics-inventory/public")
LOG = os.path.join(PUB, "asks_log.json")
DATA3 = os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts")


def _load(p):
    try:
        return json.load(open(p, encoding="utf-8"))
    except (OSError, ValueError):
        return None


def boxday_open(text, match):
    """How many of the `match` texts still have an OPEN line in BOX_DAY.md (pure, tested)."""
    lines, section, left = text.splitlines(), "", 0
    secs = []
    for ln in lines:
        if ln.startswith("## "):
            section = ln
        secs.append(section)
    for m in match:
        hits = [(ln, s) for ln, s in zip(lines, secs) if m in ln]
        if any(not ("✅" in ln or "~~" in ln or "✅" in s or s.strip().startswith("## Done")) for ln, s in hits):
            left += 1
    return left


def vol_collisions():
    src = open(DATA3, encoding="utf-8").read()
    start, end = src.index("\n  comics: ["), src.index("\n  boxes: [")
    groups = {}
    for row in re.split(r"\n  \{", src[start:end])[1:]:
        f = {k: (re.search(r"\b%s: `([^`]*)`" % k, row) or [None, ""])[1] for k in ("Title", "Issue", "Volume", "Year")}
        if not f["Title"].strip():
            continue
        k = (f["Title"].strip(), f["Issue"].lstrip("#").strip(), f["Volume"] or "1")
        if f["Year"][:4].isdigit():
            groups.setdefault(k, []).append(int(f["Year"][:4]))
    return sum(1 for ys in groups.values() if len(ys) > 1 and max(ys) - min(ys) >= 3)


def count(chk):
    """Items left for one check, or None when the evidence file is missing (ask left as it is)."""
    k = chk.get("kind")
    if k == "volume_clashes":
        d = _load(os.path.join(PUB, "volume_clashes.json"))
        return None if d is None else len(d)
    if k == "vol_collisions":
        return vol_collisions() if os.path.exists(DATA3) else None
    if k == "cover_era":
        d = _load(os.path.join(PUB, "cover_era.json"))
        return None if d is None else sum(1 for x in d.get("items", []) if x.get("bucket") == chk.get("bucket"))
    if k == "creator_clashes":
        d = _load(os.path.join(PUB, "creator_clashes.json"))
        return None if d is None else sum(1 for x in d.get("items", []) if x.get("kind") in chk.get("kinds", ["both"]))
    if k == "pitch_flags":
        d = _load(os.path.join(PUB, "pitch_flags.json"))
        return None if d is None else sum(1 for x in d.get("items", []) if any(
            f.get("field") == "pitch" and f.get("kind") in ("copied-first", "series-after", "creator") for f in x.get("flags", [])))
    if k == "page_freshness":
        d = _load(os.path.join(PUB, "page_freshness.json"))
        return None if d is None else len(d.get("items", []))
    if k == "cover_ok":
        covers, era = _load(os.path.join(ROOT, "covers.json")) or {}, _load(os.path.join(PUB, "cover_era.json"))
        t, i, v = chk["key"].split("|||")
        wrong = any((x.get("t"), str(x.get("iss")), str(x.get("vol"))) == (t, i, v) for x in (era or {}).get("items", []))
        return 0 if (covers.get(chk["key"]) or {}).get("url") and not wrong else 1
    if k == "boxday":
        p = os.path.join(ROOT, "BOX_DAY.md")
        return boxday_open(open(p, encoding="utf-8").read(), chk["match"]) if os.path.exists(p) else None
    return None


def refresh(items, today, counter=count):
    """Apply the checks to the items in place; returns [(ask, old status, new status, n)] (pure, tested)."""
    changes = []
    for it in items:
        chk = it.get("check")
        if not chk:
            continue
        n = counter(chk)
        if n is None:
            continue
        status = "done" if n == 0 else "open"
        live = (f"0 left - closed by the pipeline {today}" if n == 0 else f"{n} left - checked {today}")
        if status != it.get("status") or (it.get("live") or "").split(" - ")[0] != live.split(" - ")[0]:
            changes.append((it["ask"], it.get("status"), status, n))
            it["status"], it["live"] = status, live
            if status == "done":
                it["date"] = today
    return changes


def main():
    apply = "--apply" in sys.argv
    d = _load(LOG)
    if not d:
        sys.exit("asks_log.json not found - nothing to refresh")
    today = dt.date.today().isoformat()
    changes = refresh(d["items"], today)
    checked = sum(1 for i in d["items"] if i.get("check"))
    print(f"asks log: {checked} asks with a check, {len(changes)} changed")
    for ask, old, new, n in changes:
        print(f"  {'✓' if new == 'done' else '✗'} {ask[:70]}  ({old} -> {new}, {n} left)")
    if not apply:
        print("REPORT ONLY - nothing written (brb.py writes once APPLY_ASKS is on).")
        return
    if changes:
        d["updated"] = today
        json.dump(d, open(LOG, "w", encoding="utf-8"), indent=1, ensure_ascii=False)
        print(f"WROTE {os.path.relpath(LOG, ROOT)}")


if __name__ == "__main__":
    main()
