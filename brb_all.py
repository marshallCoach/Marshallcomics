#!/usr/bin/env python3
"""brb_all.py — ONE command that runs the whole enrichment pipeline and deploys.

Order (each step reads the newest attached_assets workbook and writes a new dated
one, so they chain automatically):

  0. COLLAPSE to a single "Clean Inventory" tab.   <- the linchpin. Many Mac tools
     read the FIRST tab while the app reads the LAST; with one tab they all agree,
     so every step below writes where the app actually reads.
  1. WEEKLY INTAKE   — if ~/Downloads/intake_*.csv exists  (brb_add_intake)
  2. DATA-FIX EXPORT — if ~/Downloads/data-fixes*.json exists (brb_apply_fandom_pages)
  3. FANDOM FILL     — fill blank creators/date on fandom-covered books (brb_fill_from_fandom)
  4. GCD FILL        — fill the rest from the local GCD db (brb_credits_gcd)
  5. DEPLOY          — brb.py (validate -> regen -> commit -> push), ONCE.

Nothing to do for a step => it is skipped and logged. A step that errors is logged
and the pipeline keeps going, so partial progress still deploys. Runs on the Mac.

    python3 brb_all.py
"""
import shutil
import glob, os, subprocess, sys, datetime
import openpyxl

ROOT = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(ROOT, "attached_assets")
DOWNLOADS = os.path.expanduser("~/Downloads")
PY = sys.executable
INV = "✅ Clean Inventory"


def _fn_key(f):
    import re
    m = re.search(r"_(\d{2})(\d{2})_(\d{2})(\d{2})", os.path.basename(f))
    if m:
        dd, mm, hh, mi = (int(x) for x in m.groups())
        return (1, __import__("brb_stamp").year(mm, f), mm, dd, hh, mi, os.path.getmtime(f))
    return (0, 0, 0, 0, 0, 0, os.path.getmtime(f))


def newest_xlsx():
    m = [f for f in glob.glob(os.path.join(ASSETS, "comics_inventory_*.xlsx"))
         if " copy" not in f and not os.path.basename(f).startswith("~$")]
    return max(m, key=_fn_key) if m else None


def newest(pattern, root=DOWNLOADS):
    m = glob.glob(os.path.join(root, pattern))
    return max(m, key=os.path.getmtime) if m else None


def archive(path):
    """Move a consumed input out of ~/Downloads so it is never re-applied. This
    is why 'FANDOM links to open: 57' kept reappearing every run — the export
    was never retired. New exports you download later are picked up fresh."""
    dest_dir = os.path.join(ROOT, "processed_exports")
    os.makedirs(dest_dir, exist_ok=True)
    dest = os.path.join(dest_dir, f"{datetime.datetime.now():%Y%m%d_%H%M%S}_{os.path.basename(path)}")
    try:
        os.replace(path, dest)
        print(f"  consumed -> processed_exports/{os.path.basename(dest)} (won't re-apply)")
    except OSError as e:
        print(f"  (could not archive {os.path.basename(path)}: {e})")


# ── Dec 18 (Robert): the terminal shows ONE line per step - ✓ with its headline numbers, or ⚠ with each kind of
# issue, its count and an example. Everything else (every tool's full output) goes to logs/brb_all_last.log, which
# is pushed after the deploy ([skip ci]) so Claude can read the whole run without a paste.
import re as _re
TERM = sys.stdout
LOG_PATH = os.path.join(ROOT, "logs", "brb_all_last.log")
# Dec 23: the run writes to an UNTRACKED file and copies it into the tracked log at the end. Writing straight into the
# tracked log lost the whole deploy step: brb.py's git sync stashes tracked edits, which swapped the file under the
# open handle, so everything after "git stash push" (validate, push, DONE) never reached the pushed log.
LIVE_LOG = os.path.join(ROOT, "logs", ".brb_all_live.log")
_cur = {"n": None}

HEADLINE = [r"^Inbox: ", r"^(WOULD fill|Filled) \d+/\d+ year-matched", r"^Pulled \d+ commit", r"^Code is up to date", r"newer commit\(s\) on origin", r"wrote \d+ confident cover",
            r"no new confident cover", r"to re-send: \d+", r"nothing to re-send", r"^CLEARED \d+", r"^FANDOM links to open",
            r"^Dates to set: .*Covers to set", r"^CHANGED \d+ cell", r"cells to fill \(blank only\)", r"^Rows to canonicalize", r"^Box Day ticks:",
            r"^\s*Rows touched:", r"^Filled — ", r"\d+ cell\(s\) changed on \d+", r"^nothing changed - all",
            r"^FIXED \d+ Year", r"titles to write: \d+", r"CREATORS FROM ANOTHER BOOK - listed", r"books with a pitch problem",
            r"pages with hand-typed", r"^APPLIED: ", r"books changed: \d+", r"^Intake file", r"^No ~/Downloads",
            r"RESULT: \d+ of \d+ CHECKS", r"✓  All Year values", r"Cover Images ", r"\.\.[0-9a-f]+ +main -> main",
            r"rejected|nothing to commit|^Already single-tab|WROTE single-tab"]
ISSUES = [("link skipped", r"^\s*SKIP "), ("series held for your call", r"^\s*HELD (?!FOR REVIEW)"), ("check failed", r"^\s*✗  \S"),
          ("error", r"Traceback|^!! |\bError\b|error:"), ("did not finish", r"did not finish"),
          ("row not found", r"row not found|no matching row"), ("edit kept over a link", r"^\s*kept \d+ edit"),
          ("ambiguous series", r"^Ambiguous \(\d+\)"), ("year held for review", r"HELD FOR REVIEW .*: [1-9]"),
          ("creator clashes listed (report only)", r"CREATORS FROM ANOTHER BOOK - listed: [1-9]"),
          ("pitch problems listed (report only)", r"books with a pitch problem: [1-9]"),
          ("books Fandom can't find", r"^Unresolved: [1-9]")]
# Dec 28 (Robert: "move the warnings off brb and onto Box Day wherever possible"): a warning that already has a home -
# a page that lists it, or the Box Day list - is PARKED: shown as one "→ where it lives" line and the step stays ✓.
# Only new, homeless problems keep the ⚠.
PARKED = {
    "known check failing (accepted, Box Day)": "Box Day (box recounts) + Duplicates page",
    "series held for your call": "Data Fix · Series match",
    "ambiguous series": "Data Fix · Series match",
    "books Fandom can't find": "Data Fix · Fandom fill",
    "creator clashes listed (report only)": "Action Plan",
    "pitch problems listed (report only)": "Action Plan",
    "edit kept over a link": "your later edits kept (as designed)",
}
# skipped-link reasons that are the override working as designed, not problems
LINK_OK = ("a newer link for book", "reverted on the Fixed for good page")
SEEN_PATH = os.path.join(ROOT, "logs", ".brb_seen_warnings.json")   # local only (gitignored): last run's warnings


def _seen_load():
    try:
        import json as _j
        return _j.load(open(SEEN_PATH, encoding="utf-8"))
    except (OSError, ValueError):
        return {}


_SEEN_OLD = None
_SEEN_NEW = {}


def _same_as_last(step, kind, ex):
    """True when this step printed exactly these warning lines last run too (seen once already, nothing new)."""
    global _SEEN_OLD
    if _SEEN_OLD is None:
        _SEEN_OLD = _seen_load()
    key = f"{step}|{kind}"
    cur = sorted(set(ex))
    _SEEN_NEW[key] = cur
    return _SEEN_OLD.get(key) == cur


def _seen_save():
    try:
        import json as _j
        os.makedirs(os.path.dirname(SEEN_PATH), exist_ok=True)
        _j.dump(_SEEN_NEW, open(SEEN_PATH, "w", encoding="utf-8"))
    except OSError:
        pass


_HL = [_re.compile(x) for x in HEADLINE]
_IS = [(k, _re.compile(x)) for k, x in ISSUES]


class _Tee:
    """sys.stdout while brb_all runs: every print goes to the log and to the current step's buffer, not the terminal."""
    def __init__(self, f):
        self.f, self.buf = f, []
    def write(self, t):
        self.f.write(t); self.f.flush()
        self.buf.extend(x for x in t.splitlines() if x.strip())
        return len(t)
    def flush(self):
        self.f.flush()
    def isatty(self):
        return False


def say(msg):
    TERM.write(msg + "\n"); TERM.flush()


def _finish():
    """Print the finished step's one line (+ one indented line per kind of issue)."""
    if _cur["n"] is None or not isinstance(sys.stdout, _Tee):
        return
    lines = [ln for ln in sys.stdout.buf if not ln.lstrip().startswith("$ ")]     # command echoes are not results
    heads = []
    for ln in lines:
        if any(r.search(ln) for r in _HL) and ln.strip() not in heads:
            heads.append(ln.strip())
    kinds = {}
    known = any("Known/accepted checks failing" in ln for ln in lines)     # the validator's accepted failures (Box Day)
    for ln in lines:
        for k, r in _IS:
            if r.search(ln):
                kinds.setdefault("known check failing (accepted, Box Day)" if known and k == "check failed" else k, []).append(ln.strip()); break
    sq = lambda t: _re.sub(r"\s{2,}", " ", t.strip())
    flagged = {e for ex in kinds.values() for e in ex}
    head = " · ".join([sq(h)[:70] for h in heads if h not in flagged][:3]) or "done"
    parked, live = [], {}
    for k, ex in kinds.items():
        if k == "link skipped":
            ok = [e for e in ex if any(s in e for s in LINK_OK)]
            rest = [e for e in ex if e not in ok]
            if ok:
                parked.append(f"{len(ok)} links skipped as designed")
            if rest and _same_as_last(_cur["n"], k, rest):
                parked.append(f"{len(rest)} old links skipped (same as last run)")
            elif rest:
                live[k] = rest
        elif k in PARKED:
            m = _re.search(r"(?::\s*|\()(\d+)", ex[0]) if len(ex) == 1 else None   # 'Unresolved: 64', 'Ambiguous (3)'
            n = len(ex) if len(ex) > 1 else (m.group(1) if m else "")
            parked.append(f"{n} {k} → {PARKED[k]}".strip())
        elif k in ("row not found",) and _same_as_last(_cur["n"], k, ex):
            parked.append(f"{len(ex)} {k} (same as last run)")
        else:
            live[k] = ex
    kinds = live
    mark = "⚠" if kinds else "✓"
    say(f"{mark} {str(_cur['n']):<3} {_cur['title'][:34]:<34} {head}")
    if parked:
        say("      → " + " · ".join(parked)[:150])
    for k, ex in kinds.items():
        if k == "link skipped":                       # 'SKIP Title / 1 / box: <reason>  [url]' -> count per reason
            why = {}
            for e in ex:
                body = e.split("  [")[0]                 # drop the link; titles can hold ':' ('100-Page Giant: Supergirl')
                m = _re.search(r" / [^/]*?:\s+(.+)$", body)   # the reason follows the last ' / <box>: '
                r = _re.sub(r"\(\d{4}\)", "", m.group(1)).strip() if m else "other"
                r = _re.sub(r"#\d+", "#N", r)                  # 'a newer link for book #12752 wins' groups together
                why[r] = why.get(r, 0) + 1
            say(f"      ⚠ {len(ex)} links skipped: " + "; ".join(f"{n} {r[:60]}" for r, n in sorted(why.items(), key=lambda x: -x[1])))
        elif len(ex) == 1:
            say(f"      ⚠ {k}: {sq(ex[0])[:120]}")
        else:
            say(f"      ⚠ {len(ex)} {k}, e.g. {sq(ex[0])[:110]}")
    sys.stdout.buf = []
    _cur["n"] = None


def banner(n, title):
    _finish()
    print("\n" + "=" * 68)
    print(f"  STEP {n} · {title}")
    print("=" * 68, flush=True)
    _cur.update(n=n, title=_re.sub(r"\s*\(.*", "", title))
    if isinstance(sys.stdout, _Tee):
        sys.stdout.buf = []


def run(cmd):
    print("$ " + " ".join(os.path.basename(c) if c.endswith(".py") else c for c in cmd), flush=True)
    if not isinstance(sys.stdout, _Tee):
        return subprocess.call(cmd, cwd=ROOT)
    p = subprocess.Popen(cmd, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                         encoding="utf-8", errors="replace", env={**os.environ, "PYTHONUNBUFFERED": "1"})
    for line in p.stdout:
        sys.stdout.write(line)
    return p.wait()


LOG_MAX = 5 * 1024 * 1024
# Dec 28 (Robert: "how can we fill the gap where you don't know if brb is done?"): a tiny status file pushed when a
# run STARTS (running) and again when it ends (done / done-with-errors / crashed). Claude reads it from GitHub, so it
# knows a run is going - and never pushes into the middle of one (that is what dropped the Box Day resolutions Dec 27).
STATUS_PATH = os.path.join(ROOT, "logs", "brb_all_status.json")
_STATUS = {}


def write_status(state, **extra):
    import json as _json
    _STATUS.update({"state": state, **extra})
    _STATUS.setdefault("started", datetime.datetime.now().astimezone().isoformat(timespec="seconds"))
    if state != "running":
        _STATUS["finished"] = datetime.datetime.now().astimezone().isoformat(timespec="seconds")
    os.makedirs(os.path.dirname(STATUS_PATH), exist_ok=True)
    with open(STATUS_PATH, "w", encoding="utf-8") as f:
        _json.dump(_STATUS, f, indent=1)


def push_status():
    """Push ONLY the status file (start of a run). Best-effort: offline or rejected = the run goes on."""
    g = lambda *a: subprocess.run(["git", *a], cwd=ROOT, capture_output=True, text=True)
    try:
        g("add", "-f", STATUS_PATH)
        if g("diff", "--cached", "--quiet").returncode == 0:
            return
        g("commit", "-q", "-m", "brb_all run started [skip ci]", "--", STATUS_PATH)
        from brb_gitpush import push_merge
        push_merge(ROOT)
    except Exception:   # noqa: BLE001 - never stop a run over the status note
        pass


def _secrets():
    """Values that must never reach git: the eBay keys from ~/.zshrc and this Mac's git email."""
    vals = [os.environ.get(k, "") for k in ("EBAY_APP_ID", "EBAY_CERT_ID", "EBAY_DEV_ID", "EBAY_TOKEN")]
    r = subprocess.run(["git", "config", "user.email"], cwd=ROOT, capture_output=True, text=True)
    vals.append(r.stdout.strip())
    return [v for v in vals if len(v) >= 6]


def redact(text, secrets):
    for v in secrets:
        text = text.replace(v, "[redacted]")
    return text


def other_logs():
    """Every other logs/*.log (cv_credits, gcd_rebuild, cv_cover_fill ...), secrets redacted in place, under 5 MB."""
    d = os.path.join(ROOT, "logs")
    out, sec = [], _secrets()
    for n in sorted(os.listdir(d)) if os.path.isdir(d) else []:
        fp = os.path.join(d, n)
        if not n.endswith(".log") or n.startswith(".") or fp == LOG_PATH or not os.path.isfile(fp) or os.path.getsize(fp) > LOG_MAX:
            continue
        try:
            txt = open(fp, encoding="utf-8", errors="replace").read()
            clean = redact(txt, sec)
            if clean != txt:
                open(fp, "w", encoding="utf-8").write(clean)
        except OSError:
            continue
        out.append(fp)
    return out


def push_log():
    """Commit + push the full log on its own ([skip ci] = no second site deploy) so Claude can read it."""
    g = lambda *a: subprocess.run(["git", *a], cwd=ROOT, capture_output=True, text=True)
    try:
        sys.stdout.flush()
        shutil.copyfile(LIVE_LOG, LOG_PATH)
        txt = open(LOG_PATH, encoding="utf-8", errors="replace").read()
        clean = redact(txt, _secrets())
        if clean != txt:
            open(LOG_PATH, "w", encoding="utf-8").write(clean)
    except OSError:
        pass
    logs = [LOG_PATH] + other_logs()             # Dec 28 (Robert): push EVERY log in logs/ so Claude never needs a paste
    if os.path.exists(STATUS_PATH):
        logs.append(STATUS_PATH)
    g("add", "-f", *logs)
    if g("diff", "--cached", "--quiet").returncode == 0:
        return
    g("commit", "-q", "-m", "brb_all run log [skip ci]", "--", *logs)
    from brb_gitpush import push_merge          # Dec 24: merge Claude's newer commits instead of failing
    ok, why = push_merge(ROOT)
    if ok and why != "pushed":
        say(f"  ({why})")
    say("  full log pushed - Claude can read it (logs/brb_all_last.log)" if ok
        else "  full log saved here: logs/brb_all_last.log (push failed - paste its tail if Claude asks)")


def collapse_single_tab():
    """Delete every Clean Inventory tab except the newest (last). Writes a new
    dated workbook only if there was more than one; otherwise no-op."""
    src = newest_xlsx()
    if not src:
        raise SystemExit("no attached_assets/comics_inventory_*.xlsx found — nothing to run")
    wb = openpyxl.load_workbook(src)
    inv = [w for w in wb.worksheets if w.title.startswith(INV)]
    if len(inv) <= 1:
        print(f"Already single-tab ({inv[0].title if inv else 'none'}) — no collapse needed.")
        return
    keep = inv[-1]
    print(f"{len(inv)} Clean Inventory tabs; keeping newest: {keep.title}")
    for w in inv[:-1]:
        print(f"  removing stale tab: {w.title}")
        wb.remove(w)
    out = os.path.join(ASSETS, f"comics_inventory_{datetime.datetime.now():%d%m_%H%M}.xlsx")
    wb.save(out)
    print(f"WROTE single-tab workbook: {os.path.basename(out)}")


def code_sync():
    """Fetch the latest CODE before any step runs. brb.py's own sync only happens at
    step 8, so fixes pushed since the last run used to take effect one run late
    (Nov 19: the GCD fix arrived at step 8, after step 3 had run the old code).
    Fast-forward only; if an incoming commit touches a file edited here, warn and
    carry on. Restarts itself if brb_all.py itself changed."""
    g = lambda *a: subprocess.run(["git", *a], cwd=ROOT, capture_output=True, text=True)
    if os.environ.get("BRB_NO_SYNC") or g("rev-parse", "--is-inside-work-tree").returncode != 0:
        return
    banner("0a", "CODE SYNC — latest scripts before anything runs")
    br = g("rev-parse", "--abbrev-ref", "HEAD").stdout.strip() or "main"
    if g("fetch", "-q", "origin", br).returncode != 0:
        print("fetch failed (offline?) - running the code you have."); return
    behind = g("rev-list", "--count", f"HEAD..origin/{br}").stdout.strip()
    if behind in ("", "0"):
        print("Code is up to date."); return
    # Dec 18: runs always leave caches edited (arc_trades_cache.json, fandom_release_cache.json ...), so the old
    # "tree must be clean" rule skipped EVERY sync and fixes landed a run late. A fast-forward is safe with edited
    # files: git refuses on its own if an incoming commit touches one of them (then we run the code we have).
    before = g("rev-parse", "HEAD:brb_all.py").stdout.strip()
    r = g("merge", "--ff-only", "-q", f"origin/{br}")
    if r.returncode != 0:
        print(f"{behind} newer commit(s) on origin, but they touch files edited here - not syncing now (step 8 will). "
              "This run uses the code you have."); return
    print(f"Pulled {behind} commit(s).")
    if g("rev-parse", "HEAD:brb_all.py").stdout.strip() != before:
        print("brb_all.py itself changed - restarting with the new version.")
        os.environ["BRB_NO_SYNC"] = "1"
        _finish(); sys.stdout.flush()
        os.execv(sys.executable, [sys.executable, os.path.abspath(__file__), *sys.argv[1:]])


def main():
    failures = []
    from brb_runlock import wait_for_turn
    wait_for_turn("brb_all")   # another run going? wait (re-check every minute), then sync + run
    if not os.environ.get("BRB_VERBOSE"):        # BRB_VERBOSE=1 python3 brb_all.py = the old full output
        os.makedirs(os.path.dirname(LOG_PATH), exist_ok=True)
        mode = "a" if os.environ.get("BRB_NO_SYNC") else "w"     # a restart after a code sync keeps the first half
        sys.stdout = _Tee(open(LIVE_LOG, mode, encoding="utf-8"))
        if mode == "w":
            say(f"brb_all {datetime.datetime.now():%d %b %H:%M} - one line per step (✓ passed / ⚠ issue); full detail -> logs/brb_all_last.log")
    code_sync()
    if isinstance(sys.stdout, _Tee):
        write_status("running")
        push_status()

    def step(n, title, fn):
        banner(n, title)
        try:
            fn()
        except SystemExit as e:        # a tool's own sys.exit(msg)
            if e.code not in (0, None):
                print(f"!! STEP {n} stopped: {e.code}")
                failures.append((n, title, str(e.code)))
        except Exception as e:
            print(f"!! STEP {n} error: {e}")
            failures.append((n, title, str(e)))

    # 0b — Dec 23 hands-off exports: files sent from the site ("📤 Send to Mac") land in ~/Downloads by their
    # usual names, so every step below picks them up as if downloaded.
    def inbox():
        if run([PY, os.path.join(ROOT, "brb_inbox.py")]):
            raise RuntimeError("brb_inbox failed")
    step("0b", "INBOX — exports sent from the site", inbox)

    # 0 — collapse (must succeed; if no workbook at all, abort)
    banner(0, "COLLAPSE to single Clean Inventory tab")
    collapse_single_tab()

    # 1 — weekly intake (optional input)
    def intake():
        # Dec 28: EVERY intake file, oldest first - it used to take only the newest, so a second file the same day
        # (World's Finest #34 + Spider-Man/Superman #1) sat in Downloads while Doom #1 went in.
        files = sorted(glob.glob(os.path.join(DOWNLOADS, "intake_*.csv")), key=os.path.getmtime)
        if not files:
            print("No ~/Downloads/intake_*.csv — skipping weekly intake.")
            return
        for csv_in in files:
            print(f"Intake file: {csv_in}")
            if run([PY, os.path.join(ROOT, "brb_add_intake.py"), "--csv", csv_in, "--apply"]):
                raise RuntimeError(f"brb_add_intake failed on {os.path.basename(csv_in)}")
            archive(csv_in)
    step(1, "WEEKLY INTAKE", intake)

    # 1b — auto-extrapolate HIGH-CONFIDENCE cover links (page name matches title)
    # into a data-fixes export, so step 2 applies them. Risky guesses stay manual
    # in the app's Cover guesses section. A constructed page that doesn't exist
    # 404s and self-skips in the apply, so nothing wrong is written.
    def extrapolate():
        if run([PY, os.path.join(ROOT, "brb_extrapolate_covers.py")]):
            raise RuntimeError("brb_extrapolate_covers failed")
    step("1b", "EXTRAPOLATE COVERS (confident sibling links)", extrapolate)

    # 1c — re-send ARCHIVED links for books that still have gaps (a parser got smarter,
    # or a cover was cleared), so step 2 fills them. NEW Nov 19: report-only until reviewed.
    APPLY_RELINK = True    # Nov 20: flagged-wrong covers are never re-sent; Robert saw 174/101 report runs
    def relink():
        if run([PY, os.path.join(ROOT, "brb_relink.py")] + (["--write"] if APPLY_RELINK else [])):
            raise RuntimeError("brb_relink failed")
    step("1c", "RE-SEND ARCHIVED LINKS FOR BOOKS WITH GAPS (" + ("write" if APPLY_RELINK else "report only") + ")", relink)

    # 2 — data-fix export from the site (optional input)
    def datafix():
        # Flagged-cover exports first (clears covers you marked wrong; covers you then
        # supplied by link are kept), so the Fandom-page step below can re-fill them.
        if run([PY, os.path.join(ROOT, "brb_fix_flagged_covers.py"), "--apply", "--quiet"]):
            raise RuntimeError("brb_fix_flagged_covers failed")
        jss = sorted(glob.glob(os.path.join(DOWNLOADS, "data-fixes*.json")) +
                     glob.glob(os.path.join(ROOT, "data-fixes*.json")), key=os.path.getmtime)
        if not jss:
            print("No ~/Downloads/data-fixes*.json — skipping Data Fix export.")
            # Dec 19: the series map still runs - it keeps the held list tidy (drops names no longer in the sheet,
            # e.g. 'Low Slain') from decisions already archived, and needs no new export to do that.
            if run([PY, os.path.join(ROOT, "brb_apply_series_map.py"), "--apply"]):
                raise RuntimeError("brb_apply_series_map failed")
            return
        print(f"Exports: {len(jss)} — {', '.join(os.path.basename(j) for j in jss)}")
        # Apply the NON-link resolutions first (set Volume, notes, confirm-variant,
        # year) — brb_apply_data_fixes was never wired in, so those edits used to be
        # read and archived without ever being applied. It merges every export too.
        if run([PY, os.path.join(ROOT, "brb_apply_data_fixes.py"), "--apply"]):
            raise RuntimeError("brb_apply_data_fixes failed")
        # Arc-name conflicts (Fandom vs Comic Vine): Keep / Use Comic Vine / pasted link.
        if run([PY, os.path.join(ROOT, "brb_apply_arc_decisions.py"), "--apply"]):
            raise RuntimeError("brb_apply_arc_decisions failed")
        # Series match decisions -> series_map.json (+ title_aliases for Map + rename)
        if run([PY, os.path.join(ROOT, "brb_apply_series_map.py"), "--apply"]):
            raise RuntimeError("brb_apply_series_map failed")
        # Then the Fandom links/images. No --flags: it discovers and MERGES every
        # export (a single-newest read used to strand links from earlier sessions).
        if run([PY, os.path.join(ROOT, "brb_apply_fandom_pages.py"), "--apply"]):
            raise RuntimeError("brb_apply_fandom_pages failed")
        for js in jss:
            archive(js)
    step(2, "DATA-FIX EXPORT (apply Fandom links)", datafix)

    # 2a / 4b are NEW (Nov 19) and run REPORT-ONLY until Robert has seen one real run's
    # numbers (engineering rule 2). To let them write, flip these to True.
    APPLY_IMAGE_PAGES = True   # Robert saw the Nov 19 run: 1 cell + 4 covers from his own links
    APPLY_DW_ARCS = True      # reviewed Nov 19: 64 rows, 0 skipped/ambiguous/unmatched

    # 2a — Image Comics release links pasted on Data Fix (imagecomics.com/comics/releases/...)
    def image_pages():
        args = [PY, os.path.join(ROOT, "brb_apply_image_pages.py")] + (["--apply"] if APPLY_IMAGE_PAGES else [])
        if run(args):
            raise RuntimeError("brb_apply_image_pages failed")
    step("2a", "IMAGE COMICS PAGES (" + ("apply" if APPLY_IMAGE_PAGES else "report only") + ")", image_pages)

    # 2b — canonicalize split title spellings from title_aliases.json (merges any
    # new title_aliases_*.json from Downloads first). Runs every time so a re-split
    # introduced by a later intake self-heals instead of re-flagging.
    def title_aliases():
        if run([PY, os.path.join(ROOT, "brb_apply_title_aliases.py"), "--apply"]):
            raise RuntimeError("brb_apply_title_aliases failed")
    step("2b", "TITLE ALIASES (canonicalize split spellings)", title_aliases)

    # 2c — rebuild the confirmed-variant list from every data-fixes export (incl.
    # processed_exports) so a CC1 "Cover's right" confirmation stops re-flagging
    # for good. No xlsx write — just regenerates the committed JSON the app reads.
    def confirmed_variants():
        if run([PY, os.path.join(ROOT, "brb_build_confirmed_variants.py")]):
            raise RuntimeError("brb_build_confirmed_variants failed")
        # General triage memory: every resolved (book, problem) across all exports,
        # so NO problem type re-asks once you've decided it.
        if run([PY, os.path.join(ROOT, "brb_build_resolved_flags.py")]):
            raise RuntimeError("brb_build_resolved_flags failed")
    step("2c", "TRIAGE MEMORY (confirmations + resolved flags persist)", confirmed_variants)

    # 2d — Box Day ticks (Dec 19): books ticked "📦 Box Day" on Fast covers / Fandom will fix go into BOX_DAY.md
    # (no xlsx cell). Every export is read, a book is listed once, so a second run adds nothing.
    def box_day():
        if run([PY, os.path.join(ROOT, "brb_box_day.py"), "--apply"]):
            raise RuntimeError("brb_box_day failed")
    step("2d", "BOX DAY TICKS (site -> BOX_DAY.md)", box_day)

    # Enrichment runs most-authoritative first so later non-destructive fills
    # can't degrade a better source: user links (above) -> GCD catalog -> Fandom.

    # 3 — fill from the local GCD database (authoritative catalog, blanks + union)
    def gcd_fill():
        if not os.path.exists(os.path.join(ROOT, "gcd_local.sqlite")):
            print("No gcd_local.sqlite — skipping GCD fill.")
            return
        # --no-conflicts: in an unattended run, only FILL blanks and UNION names —
        # never silently overwrite an existing credit GCD merely disagrees with
        # (those are logged to credits_gcd_changes.csv for a manual review pass).
        if run([PY, os.path.join(ROOT, "brb_credits_gcd.py"), "--no-conflicts"]):
            raise RuntimeError("brb_credits_gcd failed")
    step(3, "GCD FILL (authoritative catalog — blanks + union)", gcd_fill)

    # 4 — Fandom fills what GCD couldn't reach (not-in-GCD books) + unions
    def fandom_fill():
        # --wide: books without a Fandom cover too (Absolute Superman #1 had a Comic Vine cover
        # and was never looked up). NEW Nov 19: report-only until Robert has seen the numbers.
        APPLY_WIDE_FILL = True     # Robert saw the Nov 19 run: 77 blank cells, year-gated
        if run([PY, os.path.join(ROOT, "brb_fill_from_fandom.py"), "--no-deploy", "--wide"] + (["--wide-apply"] if APPLY_WIDE_FILL else [])):
            raise RuntimeError("brb_fill_from_fandom failed")
    step(4, "FANDOM FILL (gap-filler for books GCD can't reach)", fandom_fill)

    # 4b — Doctor Who story arcs from the TARDIS wiki series tables -> dw_arcs.csv,
    # applied by the existing safe arc writer (blank cells only).
    def dw_arcs():
        if run([PY, os.path.join(ROOT, "brb_dw_wiki.py")]):
            raise RuntimeError("brb_dw_wiki failed")
        args = [PY, os.path.join(ROOT, "brb_apply_arcs.py"), "--csv", os.path.join(ROOT, "dw_arcs.csv"), "--fill-only"]
        if run(args + (["--apply"] if APPLY_DW_ARCS else [])):
            raise RuntimeError("brb_apply_arcs (Doctor Who) failed")
    step("4b", "DOCTOR WHO ARCS (" + ("apply" if APPLY_DW_ARCS else "report only") + ")", dw_arcs)

    # 4c — story arcs for books added since the bulk arc fetch (weekly intakes never got
    # one). Report-only until Robert has seen one real run (engineering rule 2, Nov 26).
    APPLY_NEW_ARCS = True       # Robert saw the Nov 26 run: 359 rows, 0 skipped/ambiguous - approved
    def new_arcs():
        if run([PY, os.path.join(ROOT, "brb_arc_new.py")] + (["--apply"] if APPLY_NEW_ARCS else [])):
            print("  (arc step for new books did not finish - skipped, nothing written)")
    step("4c", "ARCS FOR NEW BOOKS (" + ("apply" if APPLY_NEW_ARCS else "report only") + ")", new_arcs)

    # 4d — finished mini-series (2-6 issues per Fandom, ended 45+ days ago) = ONE story arc (Dec 6).
    # Series whose own name has no wiki pages are first looked up by the wiki's search (title fit +
    # #1 year must match) - REPORT-ONLY until Robert has seen one real run (rule 2). The mini-series
    # write itself was reviewed on Dec 6 (857 rows, 0 unmatched) so it applies; fill-only = blanks only,
    # a second run changes nothing. Fandom results are cached, so later runs only look up new series.
    APPLY_SERIES_RESOLVE = True    # Robert reviewed the Dec 6 run (112 matched, all fit 1.0, 21 ambiguous held)
    APPLY_MINI_ARCS = True         # Robert approved the Dec 6 run (271 minis, 857 books)
    def mini_arcs():
        if run([PY, os.path.join(ROOT, "brb_series_resolve.py")] + (["--apply"] if APPLY_SERIES_RESOLVE else [])):
            print("  (series-name lookup did not finish - skipped, nothing written)")
        if run([PY, os.path.join(ROOT, "brb_mini_arcs.py")]):
            print("  (mini-series check did not finish - skipped, nothing written)"); return
        if run([PY, os.path.join(ROOT, "brb_apply_arcs.py"), "--csv", "mini_arcs.csv", "--fill-only"]
               + (["--apply"] if APPLY_MINI_ARCS else [])):
            print("  (mini-series arc write did not finish - skipped, nothing written)")
    step("4d", "MINI-SERIES = ONE ARC (series lookup " + ("apply" if APPLY_SERIES_RESOLVE else "report only")
         + ", arcs " + ("apply" if APPLY_MINI_ARCS else "report only") + ")", mini_arcs)

    # NOTE: Comic Vine credits fallback (brb_credits_cv.py) is NOT run here. It
    # rate-limits hard (HTTP 420) and resolves almost nothing for the obscure
    # non-Marvel/DC books it targets, so it stays a MANUAL tool you run in small
    # batches (python3 brb_credits_cv.py --limit 50) — never in the deploy path.

    # 5 — Publication Date from local GCD (offline, blanks only)
    def date_gcd():
        if not os.path.exists(os.path.join(ROOT, "gcd_local.sqlite")):
            print("No gcd_local.sqlite — skipping GCD date fill.")
            return
        if run([PY, os.path.join(ROOT, "brb_pubdate_fill.py")]):
            raise RuntimeError("brb_pubdate_fill failed")
    step(5, "DATE FILL — GCD (offline)", date_gcd)

    # 6 — Publication Date fallback from Comic Vine (needs COMIC_VINE_API_KEY)
    def date_cv():
        if not os.environ.get("COMIC_VINE_API_KEY"):
            print("No COMIC_VINE_API_KEY — skipping Comic Vine date fallback.")
            return
        if run([PY, os.path.join(ROOT, "brb_pubdate_cv.py")]):
            raise RuntimeError("brb_pubdate_cv failed")
    step(6, "DATE FILL — Comic Vine fallback", date_cv)

    # 7 — fix Year from the (now-filled) on-sale date, clearing date-conflicts.
    # Runs AFTER the date fills so it uses the freshest Publication Date. The tool
    # only pulls Year back to an OLDER on-sale date (the intake-stamp slip); a
    # newer on-sale date past 5y is held for review, never applied.
    def year_fix():
        if run([PY, os.path.join(ROOT, "brb_year_from_pubdate.py"), "--apply"]):
            raise RuntimeError("brb_year_from_pubdate failed")
    step(7, "YEAR FROM ON-SALE DATE (clear date-conflicts)", year_fix)

    # 7c — eBay listing titles for NEW keys / slabs / signed / $15+ books (Dec 8). Fill-only: a title you edited
    # in the sheet is never touched. Writes only once the "eBay Title" column exists (Robert's first manual
    # --apply); before that it just reports. Guarded (brb_guard "ebay_titles").
    def ebay_titles():
        if run([PY, os.path.join(ROOT, "brb_ebay_titles.py"), "--apply", "--only-if-column", "--refresh"]):
            print("  (eBay titles did not finish - skipped, nothing written)")
    step("7c", "EBAY LISTING TITLES (new books, fill-only)", ebay_titles)

    # 7d — CREATOR GUARD (Dec 9, after Tales of Suspense #98): do the sheet's Writer / Artist belong to THIS book?
    # Rows whose title / issue / volume / year / creators changed since their last check are compared with their
    # Fandom page; "both wrong" = another volume's (or an invented) credit. READ-ONLY - writes creator_clashes.json
    # + .csv, never a cell; confirmed rows go in a y-gated fix list. First run checks every Marvel/DC row (~5 min).
    def creator_guard():
        if run([PY, os.path.join(ROOT, "brb_creator_guard.py")]):
            print("  (creator guard did not finish - Fandom busy? it resumes next run)")
    step("7d", "CREATOR GUARD (report only)", creator_guard)

    # 7e — PITCH GUARD (Dec 9): does each Whatnot pitch / content note still describe THIS book? (copied first-
    # claims, a series that began after the book, creators not on the row). READ-ONLY: pitch_flags.json + .csv.
    def pitch_guard():
        if run([PY, os.path.join(ROOT, "brb_pitch_guard.py")]):
            print("  (pitch guard did not finish - skipped, nothing written)")
    step("7e", "PITCH GUARD (report only)", pitch_guard)

    # 7f — PAGE FRESHNESS (Dec 9): pages still holding hand-typed books / boxes / prices / past dates. Every page
    # built on data3.ts refreshes itself at step 8's deploy; this catches the ones that would silently go stale.
    def page_freshness():
        if run([PY, os.path.join(ROOT, "tools", "page_freshness.py")]):
            print("  (page freshness check did not finish - skipped)")
    step("7f", "PAGE FRESHNESS (report only)", page_freshness)

    # 7b — apply comic-edit exports from the site's Edit Comic page (optional)
    def edit_review():
        pats = ("comic_edit_*.json", "comic_edits_batch_*.json")
        found = any(glob.glob(os.path.join(d, p)) for d in (DOWNLOADS, ROOT) for p in pats)
        if not found:
            print("No comic_edit_*.json / comic_edits_batch_*.json — skipping Edit Comic review.")
            return
        if run([PY, os.path.join(ROOT, "brb_review_edits.py"), "--apply"]):
            raise RuntimeError("brb_review_edits failed")
    step("7b", "EDIT COMIC REVIEW (apply site edits/deletions)", edit_review)

    # 7g — FANDOM LINK OVERRIDES (Dec 13, Robert): a link pasted on Data Fix owns the book's data - title, volume,
    # issue, year, dates, creators, cover; eBay (and arcs, for a new series) reset; old values -> "Overrides" tab;
    # the book leaves Data Fix for good (public/overrides.json, by entry #). Runs LAST so no fill can undo it.
    # Dec 13: Robert saw the first real run (12 books / 41 cells) and asked for it to WRITE every run (his rule change).
    APPLY_FANDOM_OVERRIDE = True
    def fandom_override():
        if run([PY, os.path.join(ROOT, "brb_fandom_override.py")] + (["--apply"] if APPLY_FANDOM_OVERRIDE else [])):
            print("  (Fandom overrides did not finish - skipped, nothing written)")
    step("7g", "FANDOM LINK OVERRIDES (" + ("apply" if APPLY_FANDOM_OVERRIDE else "report only") + ")", fandom_override)

    # 7h — Dec 24: MISSING COVERS from Marvel/DC Fandom, year-gated (brb_cover_yeargate). It was never part of brb_all, so
    # a new book or a corrected Volume only got a cover by hand. After 7g so a pasted link always sets its own cover
    # first; fill-only (a book with a cover is never touched). Report-only until Robert has seen one run (rule 2).
    APPLY_COVER_YEARGATE = True    # Dec 24: Robert saw the preview (27 covers) and said turn it on
    def cover_yeargate():
        if run([PY, os.path.join(ROOT, "brb_cover_yeargate.py")] + ([] if APPLY_COVER_YEARGATE else ["--dry"])):
            raise RuntimeError("brb_cover_yeargate failed")
    step("7h", "MISSING COVERS - FANDOM YEAR-GATE (" + ("apply" if APPLY_COVER_YEARGATE else "report only") + ")", cover_yeargate)

    # 7i - Dec 29 (Robert: "ensure the next 2 weeks are populated"): DC + Image solicits for the Pull List and the home
    # "Coming up" rail. They were never in brb_all, so they sat on December and January's books never showed. Page data
    # only (public/*_solicits.json) - never the xlsx. Month = the one 3 days ahead (the next Wednesday's drop).
    def solicits():
        # Dec 29 (Robert): the home rail shows the next 3 Wednesday drops, which can span 2 months (Dec 30 - Jan 19):
        # fetch EVERY month in today .. today+24 days and merge them, or the earlier month's books never show.
        import json
        today = datetime.date.today()
        mons = sorted({(today + datetime.timedelta(days=d)).strftime("%Y-%m") for d in (0, 3, 24)})
        for s, out in (("brb_dc_solicits.py", "dc_solicits.json"), ("brb_image_solicits.py", "image_solicits.json")):
            path = os.path.join(ROOT, "artifacts/comics-inventory/public", out)
            items, ahead, seen = [], [], set()
            for mon in mons:
                if run([PY, os.path.join(ROOT, s), "--month", mon]):
                    print(f"{s} --month {mon} did not finish - keeping what the other month(s) found")
                    continue
                try:
                    d = json.load(open(path, encoding="utf-8"))
                except Exception:      # noqa: BLE001
                    continue
                for lst, dst in ((d.get("items") or [], items), (d.get("ahead") or [], ahead)):
                    for x in lst:
                        k = (str(x.get("series", "")).lower(), str(x.get("issue", "")))
                        if k not in seen:
                            seen.add(k); dst.append(x)
            if len(mons) > 1 and os.path.exists(path):
                d = json.load(open(path, encoding="utf-8"))
                d.update(month=mons[0] if len(mons) == 1 else f"{mons[0]}..{mons[-1]}", items=items, ahead=ahead)
                with open(path, "w", encoding="utf-8") as f:
                    f.write(json.dumps(d, indent=1, ensure_ascii=False) + "\n")
                print(f"{out}: {len(items)} issue(s) + {len(ahead)} look-ahead across {', '.join(mons)}")
    step("7i", "SOLICITS - DC + Image (pull list + coming up)", solicits)

    # 8 — regenerate + deploy, once
    banner(8, "DEPLOY (brb.py: validate -> regen -> commit -> push)")
    rc = run([PY, os.path.join(ROOT, "brb.py"), "--commit", "brb_all: full enrichment pipeline", "--yes"])

    _finish()
    out = print if not isinstance(sys.stdout, _Tee) else say
    out("=" * 68)
    if failures:
        out(f"  DONE with {len(failures)} step error(s) — deploy still ran:")
        for n, title, why in failures:
            out(f"    STEP {n} {title}: {why}")
    else:
        out("  DONE — all steps clean." + ("" if rc == 0 else f"  (deploy exit code {rc})"))
    out("=" * 68)
    if isinstance(sys.stdout, _Tee):
        print(f"exit {rc}")
        sys.stdout.flush()
        _seen_save()
        write_status("done" if not failures and rc == 0 else "done-with-errors", exit=rc,
                     errors=[f"STEP {n}: {why}"[:160] for n, _, why in failures])
        push_log()
    sys.exit(rc)


if __name__ == "__main__":
    try:
        main()
    except (Exception, KeyboardInterrupt) as e:     # crashed or Ctrl-C: say so, so Claude doesn't wait on a dead run
        if isinstance(sys.stdout, _Tee):
            write_status("crashed", error=f"{type(e).__name__}: {e}"[:200])
            push_log()
        raise
