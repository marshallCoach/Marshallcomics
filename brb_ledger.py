#!/usr/bin/env python3
"""brb_ledger.py -- shared "already tried, nothing there" memory for the lookup steps.

Dec 3: every brb_all run re-asked the wikis / Comic Vine about the same ~250 books and got the
same "page not found" / "no date" answer (Fandom fill alone: ~200 pages, 5-8 min per run).
A step records a miss here and skips that book for DAYS days.

The key holds everything a fix can change (title, volume, issue, year), so a corrected book is
a NEW key and is tried again on the very next run. Local file per step (gitignored):
    ledger_<name>.json   {key: "YYYY-MM-DD"}
Delete the file to retry everything.
"""
import datetime, json, os

ROOT = os.path.dirname(os.path.abspath(__file__))


def key(*parts):
    return "|||".join(str(p if p is not None else "").strip().lower() for p in parts)


class Ledger:
    def __init__(self, name, days=30, root=ROOT, today=None):
        self.path = os.path.join(root, f"ledger_{name}.json")
        self.days = days
        self.today = today or datetime.date.today()
        try:
            self.data = json.load(open(self.path))
        except Exception:
            self.data = {}
        self.skipped = 0

    def fresh(self, k):
        """True when k should be tried (never missed, or the miss is older than DAYS)."""
        d = self.data.get(k)
        if not d:
            return True
        try:
            age = (self.today - datetime.date.fromisoformat(d)).days
        except ValueError:
            return True
        if age >= self.days:
            return True
        self.skipped += 1
        return False

    def miss(self, k):
        self.data[k] = self.today.isoformat()

    def hit(self, k):
        self.data.pop(k, None)

    def save(self):
        json.dump(self.data, open(self.path, "w"), indent=0, sort_keys=True)

    def note(self, what="book(s)"):
        if self.skipped:
            return (f"skipped {self.skipped} {what} - same lookup found nothing in the last {self.days} days "
                    f"(retried sooner if you fix the title/volume/issue/year; delete {os.path.basename(self.path)} to retry all)")
        return ""
