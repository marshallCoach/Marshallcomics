#!/usr/bin/env python3
"""
brb_cover_restore.py -- put back covers a stale cover-server save wiped out.

Dec 2: the Comic Vine proxy (artifacts/api-server) read covers.json once at start and wrote
its whole old copy back on every save, so the Dec 1 brb_all run (brb_cv_covers via the proxy)
erased 384 covers the year-gated refill had added (234 keys dropped, 148 set back to blank).
The proxy is fixed (re-reads the file when it changes); this restores the lost entries from a
published git copy.

Restores a key only when: the reference copy had a cover there, made by the year-gated refill
(source *-yg) or a Fandom page link (fandom-page); and the current file has no cover for that
key (missing or blank). Never overwrites a cover. Second run changes 0.

    python3 brb_cover_restore.py                 # dry run vs the Dec 1 queue publish (a56a247)
    python3 brb_cover_restore.py --apply
    python3 brb_cover_restore.py --from <ref>    # another published copy
"""
import argparse, glob, json, os, shutil, subprocess, sys, urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
COVERS = os.path.join(ROOT, "covers.json")
PUBLIC = os.path.join(ROOT, "artifacts/comics-inventory/public/covers.json")
GOOD_SOURCES = ("-yg", "fandom-page")


def has(e):
    return isinstance(e, dict) and bool(e.get("url"))


def restorable(ref, cur):
    """Pure: keys to put back -> {key: entry}."""
    out = {}
    for k, e in ref.items():
        if not has(e) or has(cur.get(k)):
            continue
        src = str(e.get("source") or "")
        if src.endswith(GOOD_SOURCES[0]) or src.startswith(GOOD_SOURCES[1]):
            out[k] = e
    return out


def flagged_wrong():
    """Every cover you flagged 'incorrect' (applied or not) - those must stay cleared."""
    out = []
    for d in (ROOT, os.path.join(ROOT, "processed_exports"), os.path.expanduser("~/Downloads")):
        for p in glob.glob(os.path.join(d, "*flagged-covers-*.json")):
            try:
                j = json.load(open(p))
            except Exception:
                continue
            for e in (j if isinstance(j, list) else list(j.values())):     # same shapes brb_fix_flagged_covers reads
                if isinstance(e, dict) and (e.get("kind") or "incorrect") == "incorrect":
                    out.append((e.get("Title"), e.get("Issue")))
    return out


def proxy_up():
    try:
        urllib.request.urlopen("http://localhost:5001/api/covers/search?title=x&issue=1", timeout=2)
        return True
    except Exception as e:
        return getattr(e, "code", None) is not None     # an HTTP error still means it's running


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--from", dest="ref", default="a56a247")
    a = ap.parse_args()
    ref = json.loads(subprocess.check_output(["git", "show", f"{a.ref}:covers.json"], cwd=ROOT))
    cur = json.load(open(COVERS))
    todo = restorable(ref, cur)
    sys.path.insert(0, ROOT)
    from brb_fix_flagged_covers import key_matches
    flags = flagged_wrong()
    skip = [k for k in todo if any(key_matches(k, t, i) for t, i in flags)]
    for k in skip:
        todo.pop(k)
    print(f"flagged-wrong covers on file: {len(flags)} - {len(skip)} of them kept cleared")
    blank = sum(1 for k in todo if k in cur)
    print(f"reference copy: {a.ref}   covers to restore: {len(todo)}  ({len(todo) - blank} missing keys, {blank} blanked)")
    for k in list(todo)[:8]:
        print(f"  {k}  <- {todo[k].get('source')}")
    if not a.apply:
        print("DRY RUN - nothing written. Re-run with --apply."); return
    if proxy_up():
        print("\n⚠️  The cover server (:5001) is running. If it was started before you pulled the Dec 2 fix,"
              "\n   stop it (Ctrl-C in its tab) and start it again, or its old copy can overwrite this restore.")
    from brb_guard import check
    check("cover_restore", {"covers restored": len(todo)})
    if not todo:
        print("nothing to write"); return
    cur.update(todo)
    json.dump(cur, open(COVERS, "w"))
    shutil.copy(COVERS, PUBLIC)
    print(f"WROTE covers.json (+ public copy): {len(todo)} covers restored.")


if __name__ == "__main__":
    main()
