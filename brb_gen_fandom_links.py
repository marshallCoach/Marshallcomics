#!/usr/bin/env python3
"""brb_gen_fandom_links.py — collect every Fandom link supplied so far into a small
JSON the app can read, so pages (Missing Covers, Data Fix) can show which books
already have a link on file. Scans the data-fix exports in ~/Downloads and the
consumed copies in processed_exports/.

Writes artifacts/comics-inventory/public/fandom_links.json, keyed
"title.lower()|||issue|||volume" (issue without a leading #). Regenerated every deploy.

Dec 7: the key carries the VOLUME (CLAUDE.md: a book is Title + Issue + Volume). Keyed by Title + Issue only,
the last link saved for "Amazing Spider-Man #172" won for every volume's #172 - 858 copies in 79 titles were
pointed at another volume's page. Volume = the row's own volume in the export ("vol"); older exports without it
use the page's "Vol N" when the page is that title's own series, else "*" (a renamed series - any volume).
"""
import glob, json, os, re

ROOT = os.path.dirname(os.path.abspath(__file__))
DOWNLOADS = os.path.expanduser("~/Downloads")
PROCESSED = os.path.join(ROOT, "processed_exports")
OUT = os.path.join(ROOT, "artifacts/comics-inventory/public/fandom_links.json")


def _n(t):
    return re.sub(r"[^a-z0-9]+", " ", re.sub(r"^the ", "", str(t or "").lower())).strip()


def volume_of(title, url, vol):
    """The volume a link belongs to: the export's own row volume, else the page's Vol N when the page is this
    title's own series, else '*'."""
    v = str(vol or "").strip()
    if v:
        return v
    m = re.search(r"/wiki/(.+?)_Vol_(\d+)(?:_|$)", url or "")
    if m:
        import urllib.parse
        stem = urllib.parse.unquote(m.group(1)).replace("_", " ")
        if _n(stem) == _n(title):
            return m.group(2)
    return "*"


def key(title, issue, vol="*"):
    return f"{str(title or '').strip().lower()}|||{re.sub(r'^#', '', str(issue or '').strip())}|||{vol}"


def main():
    links = {}
    files = 0
    for d in (DOWNLOADS, PROCESSED):
        for f in glob.glob(os.path.join(d, "*.json")):
            if "data-fix" not in os.path.basename(f).lower():
                continue
            try:
                recs = json.load(open(f))
            except Exception:  # noqa: BLE001
                continue
            files += 1
            for rec in (recs if isinstance(recs, list) else []):
                if not isinstance(rec, dict):
                    continue
                url = rec.get("value") or rec.get("url") or ""
                title = rec.get("title")
                if "/wiki/" in url and title:
                    links[key(title, rec.get("issue"), volume_of(title, url, rec.get("vol")))] = url
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    json.dump(dict(sorted(links.items())), open(OUT, "w"), indent=0)
    print(f"fandom_links.json: {len(links)} link(s) from {files} export file(s)")


if __name__ == "__main__":
    main()
