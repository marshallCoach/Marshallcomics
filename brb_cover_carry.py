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
# Dec 10: EVERY fix list in the repo root (any name). The Dec 4 name patterns missed volfix_ / volmap_ / sweep_ /
# titlevol_ lists, so their covers stayed under the old volume. A move only happens when a book in the CURRENT
# sheet (data3) sits at the new key with a fitting year - a list that was never applied can't seed a cover.
DATA3 = os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts")


def fix_lists():
    out = []
    for p in sorted(glob.glob(os.path.join(ROOT, "*.json"))):
        try:
            d = json.load(open(p))
        except Exception:  # noqa: BLE001
            continue
        if isinstance(d, list) and d and all(isinstance(f, dict) and "set" in f and "title" in f and "issue" in f for f in d):
            out.append((p, d))
    return out


def live_keys():
    """{'Title|||Issue|||Vol': {years}} from the deployed data3.ts (what the app looks covers up by)."""
    src = open(DATA3).read() if os.path.exists(DATA3) else ""
    a, b = src.find("\n  comics: ["), src.find("\n  boxes: [")
    live = {}
    for chunk in re.split(r"\n  \{", src[a:b])[1:] if a >= 0 and b > a else []:
        f = dict(re.findall(r"\b([A-Za-z_]+): `([^`]*)`", chunk))
        if f.get("Title"):
            k = f"{f['Title'].strip()}|||{ni(f.get('Issue'))}|||{ni(f.get('Volume')) or '1'}"
            live.setdefault(k, set()).add(yr(f.get("Year")))
    return live


def yr(v):
    m = re.search(r"(19|20)\d\d", str(v or ""))
    return int(m.group(0)) if m else None


def ni(v):
    return str(v if v is not None else "").strip().lstrip("#")


def has(e):
    return isinstance(e, dict) and bool(e.get("url"))


def carry(fixes, covers, live=None):
    """Pure: returns (moves, undated, wrong_year). moves = [(old_key, new_key, entry)].
    live (optional) = {new_key: {years}} of books in the current sheet - when given, only keys a book really uses move."""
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
        if live is not None and not any(y is not None and yr(f.get("year")) is not None and abs(y - yr(f.get("year"))) <= 1
                                        for y in live.get(new, ())):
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
    lists = fix_lists()
    files = [p for p, _ in lists]
    fixes = [f for _, d in lists for f in d]
    covers = json.load(open(COVERS))
    live = live_keys()
    moves, undated, wrong = carry(fixes, covers, live)
    if moves:                                         # a volume changed twice (A -> B -> C): carry the chain too
        tmp = dict(covers, **{n: e for _, n, e in moves})
        more = carry(fixes, tmp, live)[0]
        moves += [m for m in more if m[1] not in {n for _, n, _ in moves}]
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
