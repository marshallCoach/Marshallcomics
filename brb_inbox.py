#!/usr/bin/env python3
"""brb_inbox.py - hands-off exports (Dec 23, Robert: "no more uploads/downloads").

When the site is connected (Data Fix → "📤 Send to Mac"), every export is committed to the repo's inbox/<stamp>/ folder
instead of being downloaded. This step (brb_all 0b) copies each NEW inbox file into ~/Downloads under its normal name -
exactly where every brb_* step already looks - so nothing downstream changes. Then it removes the consumed files from
the repo (one "[skip ci]" commit), and remembers them in inbox_seen.json (local, gitignored) so a file is never applied
twice even if that cleanup push fails.

  python3 brb_inbox.py            # copy new files to ~/Downloads, clean the repo inbox
  python3 brb_inbox.py --check    # exit 0 if new files are waiting, 1 if not (used by tools/brb_auto.sh)
"""
import argparse, json, os, subprocess, sys

ROOT = os.path.dirname(os.path.abspath(__file__))
SEEN = os.path.join(ROOT, "inbox_seen.json")


def git(*a, check=False, binary=False):
    r = subprocess.run(["git", *a], cwd=ROOT, capture_output=True, text=not binary)
    if check and r.returncode:
        raise RuntimeError(f"git {' '.join(a)}: {(r.stderr or b'').strip() if not binary else r.stderr}")
    return r


def load_seen():
    try:
        return set(json.load(open(SEEN)))
    except (OSError, ValueError):
        return set()


def save_seen(s):
    json.dump(sorted(s), open(SEEN, "w"), indent=1)


def remote_inbox(ref="origin/main"):
    r = git("ls-tree", "-r", "--name-only", ref, "--", "inbox/")
    return [p for p in r.stdout.splitlines() if p.startswith("inbox/") and not p.endswith("/.keep")] if r.returncode == 0 else []


def free_name(folder, name):
    """Browser style: 'x.json', then 'x (1).json', 'x (2).json' - the names every step's glob already accepts."""
    stem, ext = os.path.splitext(name)
    cand, n = name, 0
    while os.path.exists(os.path.join(folder, cand)):
        n += 1
        cand = f"{stem} ({n}){ext}"
    return cand


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--no-fetch", action="store_true", help="tests")
    ap.add_argument("--no-push", action="store_true", help="tests")
    a = ap.parse_args()

    if not a.no_fetch:
        git("fetch", "-q", "origin", "main")
    seen = load_seen()
    paths = remote_inbox()
    new = [p for p in paths if p not in seen]
    if a.check:
        print(f"Inbox: {len(new)} new file(s) waiting")
        sys.exit(0 if new else 1)

    dl = os.path.expanduser("~/Downloads")
    os.makedirs(dl, exist_ok=True)
    placed = []
    for p in new:
        r = git("show", f"origin/main:{p}", binary=True)
        if r.returncode:
            print(f"  could not read {p} - left for the next run")
            continue
        name = free_name(dl, os.path.basename(p))
        with open(os.path.join(dl, name), "wb") as f:
            f.write(r.stdout)
        seen.add(p)
        placed.append(name)
    save_seen(seen)
    if placed:
        print(f"Inbox: {len(placed)} new file(s) -> ~/Downloads: {', '.join(placed)}")
    else:
        print("Inbox: nothing new")

    # Clean the repo inbox - only files already copied, only when this checkout is on origin/main.
    done = [p for p in paths if p in seen]
    head, orig = git("rev-parse", "HEAD").stdout.strip(), git("rev-parse", "origin/main").stdout.strip()
    if done and head == orig and not a.no_push:
        git("rm", "-q", "--ignore-unmatch", "--", *done)
        if git("commit", "-q", "-m", f"inbox: {len(done)} file(s) delivered to the Mac [skip ci]", "--", "inbox/").returncode == 0:
            if git("push", "-q", "origin", "HEAD:main").returncode:
                print("  (inbox cleanup push failed - will retry next run; the files will not re-apply)")
                git("reset", "-q", "--keep", "HEAD~1")    # undo only our cleanup commit; files come back
            else:
                print(f"  cleaned {len(done)} file(s) from the repo inbox")
    elif done and head != orig:
        print("  (repo inbox not cleaned this run - this checkout is behind origin; nothing re-applies)")
    # The ledger only needs paths still on origin; drop the rest so it never grows without bound.
    save_seen(seen & set(paths))


if __name__ == "__main__":
    main()
