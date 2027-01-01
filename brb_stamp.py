"""brb_stamp.py -- the YEAR of a comics_inventory_DDMM_HHMM.xlsx filename stamp (Jan 1 2027).

The stamp has day + month but no year, so every "newest sheet" picker sorted by (month, day): from Jan 1 a fresh
0101_xxxx file sorted BELOW 3112_xxxx and every step would have read the Dec 31 sheet. The year comes from the
file's mtime; a stamp month LATER than the mtime month is last year's (a Dec stamp on a file touched in January).
"""
import datetime, os


def year(month, path):
    t = datetime.datetime.fromtimestamp(os.path.getmtime(path))
    return t.year - (1 if int(month) > t.month else 0)
