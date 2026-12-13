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


def row_locked(ws, r):
    """True when sheet row r (openpyxl worksheet) belongs to a book a Fandom link owns."""
    if not locked():
        return False
    k = id(ws)
    if k not in _cols:
        hdr = [("" if c.value is None else str(c.value)).strip() for c in ws[1]]
        _cols[k] = hdr.index("#") + 1 if "#" in hdr else None
    c = _cols[k]
    return bool(c) and entry_locked(ws.cell(r, c).value)
