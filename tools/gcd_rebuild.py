#!/usr/bin/env python3
"""tools/gcd_rebuild.py - rebuild gcd_local.sqlite from a fresh GCD dump, safely (Dec 23).

    python3 tools/gcd_rebuild.py ~/Downloads/<gcd dump>.zip     (or the unzipped .sql)

1. Backs up the current gcd_local.sqlite (gcd_local_backup_YYYYMMDD.sqlite).
2. Rebuilds it with the loose title matching (gcd_build_local_db.py) + creator credits (gcd_add_credits.py).
   The builder stops before touching anything if the dump's table layout changed.
3. Copies your title aliases across, then checks the new copy is at least as big as the old one -
   if anything failed or shrank, the backup is put back and nothing changes.
4. Re-counts 'Not in GCD' (brb_gcd_notfound.py). The next brb_all uses the new copy for credits + dates.
"""
import glob, os, shutil, sqlite3, subprocess, sys, zipfile, datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB = os.path.join(ROOT, "gcd_local.sqlite")
PY = sys.executable


def counts(path):
    c = sqlite3.connect(path)
    out = {}
    for t in ("gcd_series", "gcd_issue", "gcd_story", "gcd_story_credit"):
        try:
            out[t] = c.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
        except sqlite3.OperationalError:
            out[t] = 0
    c.close()
    return out


def find_sql(src):
    if src.lower().endswith(".sql"):
        return src
    if src.lower().endswith(".zip"):
        dest = os.path.join(os.path.dirname(src), "gcd_dump_unzipped")
        os.makedirs(dest, exist_ok=True)
        print(f"Unzipping {os.path.basename(src)} (a few minutes) ...", flush=True)
        with zipfile.ZipFile(src) as z:
            z.extractall(dest)
        sqls = sorted(glob.glob(os.path.join(dest, "**", "*.sql"), recursive=True), key=os.path.getsize, reverse=True)
        if not sqls:
            sys.exit("No .sql file inside that zip - download the MySQL dump from comics.org/download.")
        return sqls[0]
    sys.exit("Give me the GCD dump: the .zip from comics.org/download or the .sql inside it.")


def run(cmd):
    print("$ " + " ".join(os.path.basename(c) if i < 2 else c for i, c in enumerate(cmd)), flush=True)
    return subprocess.call(cmd, cwd=ROOT)


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    sys.path.insert(0, ROOT)
    from brb_runlock import wait_for_turn           # never swap the GCD file under a running brb_all / Comic Vine run
    wait_for_turn("gcd_rebuild")
    sql = find_sql(os.path.expanduser(sys.argv[1]))
    print(f"Dump: {sql}  ({os.path.getsize(sql) / 1e9:.1f} GB)", flush=True)
    # Dec 24: date AND time - a second run the same day overwrote the first backup
    backup = os.path.join(ROOT, f"gcd_local_backup_{datetime.datetime.now():%Y%m%d_%H%M}.sqlite")
    had_old = os.path.exists(DB)
    if had_old:
        shutil.copy2(DB, backup)
        before = counts(backup)
        print(f"Backed up the current copy -> {os.path.basename(backup)}  {before}", flush=True)
    else:
        before = {}

    def restore(why):
        if had_old:
            shutil.copy2(backup, DB)
        sys.exit(f"STOP: {why} - the previous GCD copy was put back, nothing changed.")

    if run([PY, "gcd_build_local_db.py", sql]) != 0:
        restore("the series/issue/story build failed")
    if run([PY, "gcd_add_credits.py", sql]) != 0:
        restore("the credits step failed")

    if had_old:                                          # keep the title aliases gcd_rescan_* added
        n = sqlite3.connect(DB)
        n.execute("CREATE TABLE IF NOT EXISTS gcd_title_alias (alias TEXT PRIMARY KEY, matched_title TEXT, match_mode TEXT)")
        n.execute("ATTACH DATABASE ? AS old", (backup,))
        try:
            n.execute("INSERT OR IGNORE INTO gcd_title_alias SELECT * FROM old.gcd_title_alias")
        except sqlite3.OperationalError:
            pass
        n.commit(); n.execute("DETACH DATABASE old"); n.close()

    after = counts(DB)
    print(f"New copy: {after}", flush=True)
    shrank = [t for t in ("gcd_series", "gcd_issue", "gcd_story_credit") if before.get(t) and after[t] < before[t] * 0.95]
    if shrank:
        restore(f"the new copy is smaller than the old one ({', '.join(shrank)})")
    print(f"Skdoosh! series {before.get('gcd_series', 0):,} -> {after['gcd_series']:,}, issues {before.get('gcd_issue', 0):,} -> "
          f"{after['gcd_issue']:,}, credits {before.get('gcd_story_credit', 0):,} -> {after['gcd_story_credit']:,}", flush=True)
    run([PY, "brb_gcd_notfound.py"])


if __name__ == "__main__":
    main()
