#!/usr/bin/env python3
"""brb_keys.py - ONE definition of "the same book" for every script (Dec 30, Senior QA finding #1).

The QA audit (tests/qa_title_keys.py) found 31 different title normalizers, all disagreeing somewhere: 17 split
"Batman & Robin" / "Batman and Robin", 17 kept a leading "The" while 14 dropped it, 3 split "Spider-Man" /
"Spider Man", 13 merged "The Ω Hulk" with "Hulk". A restore, a dedupe and a scrub each saw a different book - the
ghosts in docs/five_ws_unknown_ghosts_1230.md. New code imports from here; old scripts move over one at a time.

    from brb_keys import title_key, issue_key, volume_key, year_key, book_key, same_book

Rules (each one has a test in tests/run_tests.py BrbKeys):
  title   case, accents, curly quotes, dashes, hyphens, spaces and punctuation ignored; "&" = "and";
          a leading "The" ignored; letters of any alphabet kept (Ω, é) so "The Ω Hulk" never equals "Hulk".
  issue   "#" / leading zeros / ".0" ignored: "#007" = "7" = 7.0; text issues ("Annual 2", "½") kept, lowercased.
  volume  blank = "1"; "Vol 3" / "v3" / 3.0 = "3".
  year    first 4-digit year in the value ("2025-12-17" -> "2025"); blank stays blank.
  book    title + issue + VOLUME + year - never title + issue alone (CLAUDE.md, Dec 6).
"""
import re
import unicodedata

def _s(v) -> str:
    """str() that treats None / NaN (pandas) / 'nan' / 'None' as blank."""
    if v is None or (isinstance(v, float) and v != v):
        return ""
    t = str(v).strip()
    return "" if t.lower() in ("nan", "none") else t


_DASHES = "\u2010\u2011\u2012\u2013\u2014\u2015\u2212"
_QUOTES = {"\u2018": "'", "\u2019": "'", "\u201b": "'", "\u2032": "'", "\u201c": '"', "\u201d": '"'}


def title_key(t) -> str:
    s = unicodedata.normalize("NFKC", _s(t)).lower().strip()
    for a, b in _QUOTES.items():
        s = s.replace(a, b)
    for d in _DASHES:
        s = s.replace(d, "-")
    s = s.replace("&", " and ").replace("+", " and ")
    s = re.sub(r"^the\s+", "", s)
    s = unicodedata.normalize("NFKD", s)
    s = "".join(ch for ch in s if not unicodedata.combining(ch))     # é -> e
    return re.sub(r"[\W_]+", "", s)                                   # \W keeps letters of every alphabet


def issue_key(i) -> str:
    s = _s(i).strip().lstrip("#").strip().lower()
    if re.fullmatch(r"\d+(\.0+)?", s):
        return str(int(float(s)))
    if re.fullmatch(r"\d+\.\d+", s):
        return s.rstrip("0").rstrip(".")
    return re.sub(r"\s+", " ", s)


def volume_key(v) -> str:
    s = _s(v).strip().lower()
    s = re.sub(r"^(vol(ume)?\.?|v)\s*", "", s)
    if not s:
        return "1"
    return str(int(float(s))) if re.fullmatch(r"\d+(\.0+)?", s) else s


def year_key(y) -> str:
    m = re.search(r"(1[89]\d{2}|20\d{2})", _s(y))
    return m.group(1) if m else ""


def book_key(title, issue, volume, year="") -> tuple:
    """The identity of a book: title + issue + volume + year."""
    return (title_key(title), issue_key(issue), volume_key(volume), year_key(year))


def same_book(a: dict, b: dict, year_slack: int = 0) -> bool:
    """a / b: dicts with Title, Issue, Volume, Year (data3 or xlsx-style names both accepted)."""
    g = lambda d, *ks: next((d[k] for k in ks if k in d and d[k] not in (None, "")), "")
    ka = book_key(g(a, "Title", "title"), g(a, "Issue", "Issue #", "issue"), g(a, "Volume", "volume", "vol"), g(a, "Year", "year"))
    kb = book_key(g(b, "Title", "title"), g(b, "Issue", "Issue #", "issue"), g(b, "Volume", "volume", "vol"), g(b, "Year", "year"))
    if ka[:3] != kb[:3]:
        return False
    if not ka[3] or not kb[3]:
        return True
    return abs(int(ka[3]) - int(kb[3])) <= year_slack


def dupe_key(title, issue, volume, year, box=None) -> str:
    """Duplicate key for the validator (CHECK 6 / 6b), brb_flag_dups and the site (lib/dupes.ts) - Dec 30: was
    title.lower()|issue|year(|box), which missed 8 same-book groups spelled two ways (Wildcats: Version 3.0 /
    Wildcats Version 3.0 ...). Rule 2 (same box) passes box; rule 3 (cross-box) leaves it None."""
    k = "|".join(book_key(title, issue, volume, year))
    return k if box is None else k + "|" + str(box).strip()


# tests/qa_title_keys.py lifts every 1-argument nt / norm / norm_title function: this is the reference one.
def norm(t):
    return title_key(t)
