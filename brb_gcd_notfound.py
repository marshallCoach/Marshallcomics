#!/usr/bin/env python3
"""brb_gcd_notfound.py — list every owned comic that GCD has NO series for.

Re-checks the whole sheet against the local GCD catalog (same title+publisher
matching as brb_gcd_volume_check) and emits the books GCD can't place at all —
these are the ones needing a Fandom link or a manual call. Output feeds the
Data Fix page's "Not in GCD" category:

    artifacts/comics-inventory/public/gcd_notfound.json
    ["Title|||Issue|||Box", ...]

Read-only on the xlsx. Run on the Mac (GCD is local). Commit the JSON so the
site picks it up:  python3 brb.py --commit "GCD not-found list" --yes
"""
import glob, json, os, re, sqlite3, sys
from collections import defaultdict
from brb_gcd_volume_check import pub_match, tight

ROOT = os.path.dirname(os.path.abspath(__file__))
DB = os.path.join(ROOT, "gcd_local.sqlite")
OUT = os.path.join(ROOT, "artifacts/comics-inventory/public/gcd_notfound.json")
COVERS = os.path.join(ROOT, "covers.json")


COVERBUY_BOXES = {"CC1", "CC2", "CC3", "CC4", "CC5", "CC6"}


def _fn_key(f):
    # Prefer the DDMM_HHMM timestamp in the filename over mtime: a git checkout
    # can refresh a stale file's mtime and make it wrongly "newest".
    mm = re.search(r"_(\d{2})(\d{2})_(\d{2})(\d{2})", os.path.basename(f))
    if mm:
        dd, mo, hh, mi = (int(x) for x in mm.groups())
        return (1, __import__("brb_stamp").year(mo, f), mo, dd, hh, mi, os.path.getmtime(f))
    return (0, 0, 0, 0, 0, 0, os.path.getmtime(f))


def latest_xlsx():
    m = [f for f in glob.glob(os.path.join(ROOT, "attached_assets/comics_inventory_*.xlsx"))
         if " copy" not in f and not os.path.basename(f).startswith("~$")]
    if not m:
        sys.exit("no attached_assets/comics_inventory_*.xlsx found")
    return max(m, key=_fn_key)


def norm_issue(v):
    # Coalesce only None, never 0 — an int 0 issue (#0) must stay "0", not "".
    s = ("" if v is None else str(v)).strip().lstrip("#")
    try:
        f = float(s); return str(int(f)) if f == int(f) else s
    except ValueError:
        return s


def main():
    if not os.path.exists(DB):
        sys.exit(f"GCD database not found: {DB}")
    conn = sqlite3.connect(DB)
    by_key = defaultdict(list)
    for name, yb, pub in conn.execute(
        "SELECT s.matched_title, s.year_began, p.name "
        "FROM gcd_series s LEFT JOIN gcd_publisher p ON p.id = s.publisher_id"):
        by_key[tight(name)].append({"yb": yb, "pub": pub})
    try:
        aliases = dict(conn.execute("SELECT alias, matched_title FROM gcd_title_alias"))
    except sqlite3.OperationalError:
        aliases = {}

    from brb_gcd_lookup import _by_name

    def has_series(title, pub):
        pool = list(by_key.get(tight(title), []))
        al = aliases.get(title)
        if al:
            pool += by_key.get(tight(al), [])
        if not pool:                         # Dec 23: GCD's own spelling (TNG, dashes, 'The', '/')
            pool = [{"yb": r[2], "pub": r[5]} for r in _by_name(conn, title)]
        return any(pub_match(pub, s["pub"]) for s in pool) if pub else bool(pool)

    # A book you've already resolved with a Fandom/image link now has a cover;
    # it should leave the "Not in GCD" queue even though it's still not in GCD.
    # Build a (title-lower, issue) set of everything that has a real cover.
    resolved = set()
    try:
        cov = json.load(open(COVERS))
    except (OSError, ValueError):
        cov = {}
    for k, e in cov.items():
        val = (e.get("url") if isinstance(e, dict) else e) if e else None
        if not val:
            continue
        parts = k.split("|||")
        if len(parts) >= 2:
            resolved.add((parts[0].strip().lower(), norm_issue(parts[1])))

    import openpyxl
    xlsx = latest_xlsx()
    wb = openpyxl.load_workbook(xlsx, read_only=True, data_only=True)
    ws = next(wb[n] for n in wb.sheetnames if n.startswith("✅ Clean Inventory"))
    rows = list(ws.iter_rows(values_only=True))
    H = list(rows[0])
    ti, ii, pi, bi = (H.index(c) for c in ("Title", "Issue #", "Publisher", "Box #"))

    notfound, total, resolved_skipped = [], 0, 0
    for r in rows[1:]:
        title = str(r[ti] or "").strip()
        if not title:
            continue
        total += 1
        if has_series(title, str(r[pi] or "").strip()):
            continue
        if (title.lower(), norm_issue(r[ii])) in resolved:   # already has a cover → resolved
            resolved_skipped += 1
            continue
        if str(r[bi] or "").strip() in COVERBUY_BOXES:   # cover-buy/variant — GCD won't list it
            resolved_skipped += 1
            continue
        notfound.append(f"{title}|||{norm_issue(r[ii])}|||{str(r[bi] or '').strip()}")

    notfound = sorted(set(notfound))
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    json.dump(notfound, open(OUT, "w"), indent=0)
    print(f"Inventory: {os.path.basename(xlsx)}")
    print(f"Rows checked: {total:,}")
    print(f"NOT in GCD:   {len(notfound):,}  ({100*len(notfound)/total:.1f}%)")
    print(f"Excluded (resolved — has a cover): {resolved_skipped:,}")
    print(f"Wrote: {os.path.relpath(OUT, ROOT)}")
    print("Next: python3 brb.py --commit \"GCD not-found list\" --yes")


if __name__ == "__main__":
    main()
