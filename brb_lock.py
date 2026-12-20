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
