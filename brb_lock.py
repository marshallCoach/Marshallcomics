#!/usr/bin/env python3
"""brb_lock.py — a book a Fandom link owns is LOCKED: no other pipeline step writes it (Dec 13, Robert:
"repetitive use of the data fix page and applying fandom links ... end that now").

brb_fandom_override.py (brb_all step 7g) writes the book from your link and lists it in
artifacts/comics-inventory/public/overrides.json {entry #: link}. Every earlier writer - archived-link re-sends (1c),
Fandom pages (2), GCD credits (3), Fandom fill (4), date fills (5, 6), year-from-date (7) - skips those rows, so the
book can't flip back and forth between runs (it did: Nightwing #86 went 2022 -> 2003 from an archived Vol 2 link,
GCD re-added Avengers #10's wrong writers, a date fill rewrote years). One source owns a locked book: your link.

    from brb_lock import row_locked
    if row_locked(ws, r): continue
"""
import json, os

ROOT = os.path.dirname(os.path.abspath(__file__))
PATH = os.path.join(ROOT, "artifacts/comics-inventory/public/overrides.json")
_locks, _cols = None, {}


def ni(v):
    t = ("" if v is None else str(v)).strip().lstrip("#")
    try:
        f = float(t)
        return str(int(f)) if f == int(f) else t
    except ValueError:
        return t


HOLDS = os.path.join(ROOT, "override_holds.json")   # Dec 20: links Robert asked to HOLD (entry # + exact link)
_holds = None


def held(rec):
    """True for a pasted link Robert put on hold - same entry # and the same link. A different (newer) link for the
    book still applies. Dec 20: FF #5 / #413 links would have turned modern variants into 1962 / 1996 originals."""
    global _holds
    if _holds is None:
        try:
            _holds = {(ni(h.get("entry")), str(h.get("link", "")).strip()) for h in json.load(open(HOLDS))} if os.path.exists(HOLDS) else set()
        except Exception:  # noqa: BLE001
            _holds = set()
    return (ni(rec.get("entry")), str(rec.get("value", "")).strip()) in _holds


def locked():
    """Entry #s a Fandom link owns."""
    global _locks
    if _locks is None:
        try:
            _locks = {ni(k) for k in json.load(open(PATH))} if os.path.exists(PATH) else set()
        except Exception:  # noqa: BLE001
            _locks = set()
    return _locks


def entry_locked(entry):
    e = ni(entry)
    return bool(e) and e in locked()


_rowkeys = None


def rowkeys():
    """Dec 19: 'title|||issue|||box' of books a link owns that have no entry # (written by brb_fandom_override)."""
    global _rowkeys
    if _rowkeys is None:
        p = os.path.join(ROOT, "override_rowkeys.json")
        try:
            _rowkeys = set(json.load(open(p))) if os.path.exists(p) else set()
        except Exception:  # noqa: BLE001
            _rowkeys = set()
    return _rowkeys


def row_locked(ws, r):
    """True when sheet row r (openpyxl worksheet) belongs to a book a Fandom link owns."""
    if not locked() and not rowkeys():
        return False
    k = id(ws)
    if k not in _cols:
        hdr = [("" if c.value is None else str(c.value)).strip() for c in ws[1]]
        col = lambda *n: next((hdr.index(x) + 1 for x in n if x in hdr), None)
        _cols[k] = (col("#"), col("Title"), col("Issue #"), col("Box #", "Box"))
    c, ct, ci, cb = _cols[k]
    e = ws.cell(r, c).value if c else None
    if ni(e):
        return entry_locked(e)
    if not (ct and ci and cb and rowkeys()):
        return False
    v = lambda x: ("" if ws.cell(r, x).value is None else str(ws.cell(r, x).value)).strip()
    return f"{v(ct).lower()}|||{ni(v(ci))}|||{v(cb)}" in rowkeys()


# Dec 30 (Robert): a cell YOU set in a fix list (fix*.json "set") - even to blank - is yours. Automatic fill steps must
# not write it again. Hulk Vol 2 #11: fix_hulk11_event_1229 cleared a wrong 'House of M' event and step 4c (fill-only
# arcs) put it straight back in the same run, because a blank cell looks like a gap to a fill step.
_fixcells = None


def fixlist_cells():
    """{(title lower, issue, box, volume): {xlsx column, ...}} for every cell a fix list sets."""
    global _fixcells
    if _fixcells is None:
        import glob
        _fixcells = {}
        for f in glob.glob(os.path.join(ROOT, "*fix*.json")):
            try:
                recs = json.load(open(f, encoding="utf-8"))
            except Exception:      # noqa: BLE001
                continue
            for x in recs if isinstance(recs, list) else []:
                if isinstance(x, dict) and isinstance(x.get("set"), dict) and x.get("title"):
                    k = (str(x["title"]).strip().lower(), ni(x.get("issue")), str(x.get("box") or "").strip(),
                         ni(x.get("volume")) or "1")
                    st = x["set"]
                    if x.get("refill"):              # Dec 31: a fix that BLANKS a cell to make room for the right value
                        st = {c: v for c, v in st.items() if str(v).strip()}   # (arc bleed) doesn't lock the blank
                    _fixcells.setdefault(k, set()).update(st)                     # the row carries the NEW key once the fix is applied (Dec 31:
                    if any(st.get(c) for c in ("Title", "Issue #", "Box #", "Volume")):   # issue/box/volume too)
                        k2 = (str(st.get("Title") or x["title"]).strip().lower(), ni(st.get("Issue #") or x.get("issue")),
                              str(st.get("Box #") or x.get("box") or "").strip(), ni(st.get("Volume") or x.get("volume")) or "1")
                        _fixcells.setdefault(k2, set()).update(st)
    return _fixcells


def cell_fixed(title, issue, box, volume, column):
    """True when a fix list set this book's `column` - fill / auto steps leave it alone."""
    return column in fixlist_cells().get((str(title or "").strip().lower(), ni(issue), str(box or "").strip(),
                                          ni(volume) or "1"), ())
