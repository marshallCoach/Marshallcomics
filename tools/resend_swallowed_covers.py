#!/usr/bin/env python3
"""tools/resend_swallowed_covers.py — re-send every past cover link two bugs swallowed (Dec 19).

Bug 1: a {"url": None} "looked, found nothing" entry in covers.json made the image step think the book had a cover,
       so pasted image links were skipped.
Bug 2: the Data Fix "Save link" box saves any address as kind "fandom"; only Marvel/DC wiki pages were read, so
       Dark Horse / Dynamite / GCD / Titan / eBay / other-wiki links were dropped.
Both are fixed in brb_apply_fandom_pages.py. This scans EVERY export (~/Downloads, repo root, processed_exports/),
keeps the newest answer per book, and writes ~/Downloads/data-fixes-resend-covers-<date>.json with the cover links
for books that STILL have no cover - brb_all step 2 applies them. Skips: books with a working cover, books whose
newest answer is something else (Box Day, another link), Marvel/DC wiki links (step 2 already handles those),
Image Comics release pages (step 2a), and the X #7-10 links pulled on Dec 19.

    python3 tools/resend_swallowed_covers.py           # report
    python3 tools/resend_swallowed_covers.py --write   # write the file to ~/Downloads
"""
import argparse, datetime, glob, json, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WIKI = re.compile(r"^https?://(marvel|dc)\.fandom\.com/", re.I)


def s(v):
    return str(v if v is not None else "").strip()


def ni(v):
    t = s(v).lstrip("#")
    try:
        f = float(t)
        return str(int(f)) if f == int(f) else t
    except ValueError:
        return t


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--home", default=os.path.expanduser("~"))
    a = ap.parse_args()
    dl = os.path.join(a.home, "Downloads")
    paths = set()
    for d in (dl, ROOT, os.path.join(ROOT, "processed_exports")):
        paths |= set(glob.glob(os.path.join(d, "*data-fixes*.json")))
    newest = {}
    for p in sorted(paths):
        if "resend-covers" in os.path.basename(p):
            continue
        try:
            recs = json.load(open(p))
        except Exception:  # noqa: BLE001
            continue
        for r in recs if isinstance(recs, list) else []:
            if not isinstance(r, dict):
                continue
            k = s(r.get("entry")) or f"{s(r.get('title')).lower()}|{ni(r.get('issue'))}|{s(r.get('box'))}"
            if k not in newest or s(r.get("at")) >= s(newest[k].get("at")):
                newest[k] = r
    cov = json.load(open(os.path.join(ROOT, "covers.json")))
    has = lambda t, i, v: any((cov.get(k) or {}).get("url") for k in (f"{t}|||{i}|||{v or '1'}", f"{t}|||{i}", f"{t}|||#{i}"))
    out, why = [], {}
    for k, r in newest.items():
        v, kind = s(r.get("value")), r.get("kind")
        t, i = s(r.get("title")), ni(r.get("issue"))
        def skip(reason):
            why[reason] = why.get(reason, 0) + 1
        if kind not in ("image", "fandom") or not v.startswith("http"):
            continue                                  # not a link (Box Day, volume answer ...) - not ours
        if kind == "fandom" and WIKI.match(v):
            skip("Marvel/DC wiki link (step 2 handles it)"); continue
        if "imagecomics.com/comics/releases" in v:
            skip("Image Comics release page (step 2a)"); continue
        if t == "X" and i in ("7", "8", "9", "10"):
            skip("X #7-10 (pulled Dec 19)"); continue
        if has(t, i, s(r.get("vol"))):
            skip("book already has a cover"); continue
        out.append({**r, "at": datetime.datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ"),
                    "note": "Dec 19 re-send of a cover link swallowed by the found-nothing / Save-link bugs"})
    print(f"exports read: {len(paths)}   books with an answer: {len(newest)}   cover links to re-send: {len(out)}")
    for reason, n in sorted(why.items(), key=lambda x: -x[1]):
        print(f"  skipped {n}: {reason}")
    for r in out[:25]:
        print(f"  + {r.get('title')} #{ni(r.get('issue'))} ({r.get('kind')}) {s(r.get('value'))[:80]}")
    if len(out) > 25:
        print(f"  ... and {len(out) - 25} more")
    if a.write and out:
        os.makedirs(dl, exist_ok=True)
        f = os.path.join(dl, f"data-fixes-resend-covers-{datetime.date.today():%Y%m%d}.json")
        json.dump(out, open(f, "w"), indent=1, ensure_ascii=False)
        print(f"WROTE {f} - brb_all step 2 applies it")


if __name__ == "__main__":
    main()
