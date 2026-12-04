#!/usr/bin/env python3
"""
brb_cover_carry.py -- after a volume / title fix list is applied, carry each book's cover
from its OLD key (Title|||Issue|||OldVol) to its NEW key (NewTitle|||Issue|||NewVol).

Why (Dec 2): the app finds a cover by title + issue + volume. Fixing ~1,700 volumes left
402 covers filed under the old volume, so those books showed no cover although the image
was still in covers.json.

Year gate: a cover is carried only when its recorded date is within 1 year of the book's
Year - a cover that really belonged to the wrong volume stays behind and the book is left
for the year-gated refill. Undated covers are reported, not carried. Nothing is deleted;
a new key that already has a cover is never overwritten. Second run changes 0.

    python3 brb_cover_carry.py            # dry run: counts + sample
    python3 brb_cover_carry.py --apply    # writes covers.json (+ public copy)
"""
import argparse, glob, json, os, re, shutil, sys

ROOT = os.path.dirname(os.path.abspath(__file__))
COVERS = os.path.join(ROOT, "covers.json")
PUBLIC = os.path.join(ROOT, "artifacts/comics-inventory/public/covers.json")
FIX_GLOBS = ["*_volume_fix_*.json", "cap_volume_fix_*.json", "hulk_volume_fix_*.json", "avengers_volume_fix_*.json",
             "*_title_fix_*.json"]   # Dec 4: title renames carry their covers too


def yr(v):
    m = re.search(r"(19|20)\d\d", str(v or ""))
    return int(m.group(0)) if m else None


def ni(v):
    return str(v if v is not None else "").strip().lstrip("#")


def has(e):
    return isinstance(e, dict) and bool(e.get("url"))


def carry(fixes, covers):
    """Pure: returns (moves, undated, wrong_year). moves = [(old_key, new_key, entry)]."""
    moves, undated, wrong = [], [], []
    seen = set()
    for f in fixes:
        st = f.get("set") or {}
        if "Volume" not in st and "Title" not in st:
            continue
        iss = ni(f["issue"])
        old_v = ni(f.get("volume")) or "1"
        old = f"{f['title']}|||{iss}|||{old_v}"
        new = f"{st.get('Title', f['title'])}|||{iss}|||{ni(st.get('Volume', old_v)) or '1'}"
        if old == new or new in seen or has(covers.get(new)) or not has(covers.get(old)):
            continue
        e = covers[old]
        cy, by = yr(e.get("date")), yr(f.get("year"))
        if cy is None or by is None:
            undated.append((old, new)); continue
        if abs(cy - by) > 1:
            wrong.append((old, new, cy, by)); continue
        seen.add(new)
        moves.append((old, new, dict(e, source=(e.get("source") or "") + "+carried")))
    return moves, undated, wrong


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    a = ap.parse_args()
    files = sorted({p for g in FIX_GLOBS for p in glob.glob(os.path.join(ROOT, g))})
    fixes = [f for p in files for f in json.load(open(p))]
    covers = json.load(open(COVERS))
    moves, undated, wrong = carry(fixes, covers)
    print(f"fix lists read: {len(files)} ({len(fixes)} fixes)")
    print(f"covers to carry to the corrected volume: {len(moves)}")
    print(f"left behind - cover year is 2+ off the book (wrong-volume cover): {len(wrong)}")
    print(f"left behind - cover has no date to check: {len(undated)}")
    for old, new, _ in moves[:8]:
        print(f"  {old}  ->  {new}")
    for old, new, cy, by in wrong[:5]:
        print(f"  WRONG-YEAR {old} (cover {cy}, book {by}) - not carried")
    if not a.apply:
        print("DRY RUN - nothing written. Re-run with --apply.")
        return
    sys.path.insert(0, ROOT)
    from brb_guard import check
    check("cover_carry", {"covers carried": len(moves)})
    if not moves:
        print("nothing to write"); return
    for _, new, e in moves:
        covers[new] = e
    json.dump(covers, open(COVERS, "w"))
    shutil.copy(COVERS, PUBLIC)
    print(f"WROTE covers.json (+ public copy): {len(moves)} covers carried. Next: python3 brb.py --commit \"carry covers to corrected volumes\" --yes")


if __name__ == "__main__":
    main()
