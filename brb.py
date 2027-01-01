#!/usr/bin/env python3
"""
brb.py — one command that runs the whole Marshall Comics local pipeline.

Instead of calling gen_data / gen_quest / validators individually, this
conductor runs them in the right order, from the single source of truth
(newest comics_inventory*.xlsx in attached_assets/), with the tripwire safety
rules baked in.

    python3 brb.py                 # the safe local pipeline (default)
    python3 brb.py --check         # read-only: detect + validate + fill-rates, NO writes
    python3 brb.py --skip-reingest # refresh quest data + reports, but don't rebuild data3.ts
    python3 brb.py --covers        # + re-fetch null covers        (needs COMIC_VINE_API_KEY)
    python3 brb.py --ebay          # + eBay pricing pass           (needs EBAY_APP_ID/CERT_ID)
    python3 brb.py --writers       # + overnight writer/artist fill, launched in background
    python3 brb.py --commit "msg"  # + git add generated files, commit, push (gated)
    python3 brb.py --yes           # don't pause at the pre-flight confirmation

Default pipeline (each step gates the next):
    1. detect     newest xlsx in attached_assets/ + row count + sheet
    2. validate   brb_validate.py — HARD-STOP before any write only if a
                  STRUCTURAL check fails (columns / blank title / blank box /
                  box-integer / issue-blank). Dupes, clones, capacity and year
                  are known-accepted todos and do NOT stop the run.
    3. reingest   node gen_data.mjs      -> data3.ts (+ copies covers.json)
    4. gen-quest  node gen_quest.mjs     -> box-quest.html (consolidation planner)
    5. quest-data node gen_quest_data.mjs-> quest-data.js (snapshot/guide/board)
    6. fill-rates brb_fill_rates.py      (report)

Credentials are never handled here — credentialed phases only CHECK that the
env var is set and tell you what to export if it isn't; you run those yourself.
"""
import argparse, json, os, re, subprocess, sys, glob

ROOT = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(ROOT, "attached_assets")
STATE_FILE = os.path.join(ROOT, ".brb_pipeline_state.json")

# Validator checks that must PASS before we write anything downstream. Dupes,
# clones, capacity and year are accepted/known states, not blockers.
HARD_STOP_CHECKS = [
    "Required columns",
    "Blank Title",
    "Blank Box #",
    "Box # values are positive integers",
    "Issue # blank rate",
]
# Row-count tripwires (vs. the previous recorded run of the same pipeline).
ROW_DROP_LIMIT = 50      # rows shouldn't fall by more than this without a purge
ROW_GROW_LIMIT = 1000    # a jump this large is almost certainly the wrong file

C = {"g": "\033[32m", "r": "\033[31m", "y": "\033[33m", "b": "\033[1m", "d": "\033[2m", "x": "\033[0m"}
def _fn_key(f):
    # Prefer the DDMM_HHMM timestamp in the filename over mtime: a git checkout
    # can refresh a stale file's mtime and make it wrongly "newest".
    m = re.search(r"_(\d{2})(\d{2})_(\d{2})(\d{2})", os.path.basename(f))
    if m:
        dd, mm, hh, mi = (int(x) for x in m.groups())
        return (1, __import__("brb_stamp").year(mm, f), mm, dd, hh, mi, os.path.getmtime(f))
    return (0, 0, 0, 0, 0, 0, os.path.getmtime(f))


def color(s, k): return f"{C[k]}{s}{C['x']}" if sys.stdout.isatty() else s
def banner(s): print("\n" + color("═" * 64, "d") + f"\n  {color(s, 'b')}\n" + color("═" * 64, "d"))
def ok(s):   print(color("  ✓ " + s, "g"))
def warn(s): print(color("  ⚠ " + s, "y"))
def err(s):  print(color("  ✗ " + s, "r"))


def run(cmd, label, cwd=ROOT, env=None):
    """Run a subprocess, stream nothing-fancy, return (exit_code, stdout)."""
    print(color(f"\n$ {' '.join(cmd)}", "d"))
    proc = subprocess.run(cmd, cwd=cwd, env=env, capture_output=True, text=True)
    if proc.stdout: print(proc.stdout.rstrip())
    if proc.stderr.strip(): print(proc.stderr.rstrip())
    return proc.returncode, proc.stdout + proc.stderr


# Files this pipeline regenerates every run. They are deterministic outputs of
# the source xlsx, so a local edit to any of them is a stale prior-run output —
# safe to drop in favor of origin before syncing, because this run rebuilds them.
APPLY_ASKS = True    # Dec 9: Robert saw the first report run (7 checks, counts right) - now writes asks_log.json

GEN_FILES = [
    "artifacts/comics-inventory/src/data/data3.ts",
    "covers.json",
    "artifacts/comics-inventory/public/covers.json",
    "artifacts/comics-inventory/public/box-quest.html",
    "artifacts/comics-inventory/public/quest-data.js",
]
GEN_FILES_OPT = [
    "BOX_DAY.md",                                                  # Dec 19: brb_box_day.py (site ticks)
    "grade_comps.csv",                                             # Dec 20: brb_grade_comps.py (low-grade spares, report)
    "grade_comps.json",
    "artifacts/comics-inventory/src/data/slab_photos_extra.json",  # Dec 19: "To slab" page (brb_review_edits)
    "artifacts/comics-inventory/public/slabbed",                   # ... and its photos
    "artifacts/comics-inventory/public/arc_conflicts.json",
    "artifacts/comics-inventory/public/series_match.json",
    "artifacts/comics-inventory/public/series_map.json",
    "artifacts/comics-inventory/public/series_held.json",
    "artifacts/comics-inventory/public/series_resolve_ambiguous.json",
    "artifacts/comics-inventory/public/volume_clashes.json",       # Dec 7: brb_volume_clash.py -> Data Fix
    "artifacts/comics-inventory/public/data_history.json",         # Dec 7: tools/data_history.py -> Data Health
    "artifacts/comics-inventory/public/comic_roulette.json",       # Dec 31: build_comic_roulette.py -> Roulette + Cover by character
    "artifacts/comics-inventory/src/data/unknownGuesses.json",     # Dec 28: tools/unknown_location_guess.py -> Unknown -> Box
    "artifacts/comics-inventory/public/dc_solicits.json",          # Dec 29: brb_all 7i (Pull List + home Coming up)
    "artifacts/comics-inventory/public/image_solicits.json",
    "unknown_location_guesses.csv",
    "artifacts/comics-inventory/public/asks_log.json",             # Dec 9: tools/asks_refresh.py -> Data Health
    "artifacts/comics-inventory/public/creator_clashes.json",      # Dec 9: brb_creator_guard.py (brb_all 7d)
    "artifacts/comics-inventory/public/pitch_flags.json",          # Dec 9: brb_pitch_guard.py (brb_all 7e)
    "artifacts/comics-inventory/public/page_freshness.json",       # Dec 9: tools/page_freshness.py (brb_all 7f)
    "volume_clash_cache.json",                                    # Dec 7: brb_volume_clash page-year cache (tracked seed)
    "artifacts/comics-inventory/public/variant_covers.json",
    "series_map.json",
    "variant_covers.json",                                          # Dec 31: root copy (brb_variant_covers) - 3-way merged in the sync
    "artifacts/comics-inventory/public/title_rename_proposals.json",
    "artifacts/comics-inventory/public/gcd_notfound.json",
    "artifacts/comics-inventory/public/validation-report.json",
    "validation-report.json",
    # Page snapshots derived from data3.ts (regenerated in step 5b below).
    "artifacts/comics-inventory/src/data/locationSnapshot.json",
    "artifacts/comics-inventory/src/data/ebaySellDupes.json",
    "artifacts/comics-inventory/public/fandom_links.json",
    "artifacts/comics-inventory/public/fandom_unresolved.json",
    "artifacts/comics-inventory/public/confirmed_variants.json",
    "artifacts/comics-inventory/public/resolved_flags.json",
    "artifacts/comics-inventory/public/overrides.json",        # Dec 13: books a Fandom link owns (off Data Fix for good)
    "artifacts/comics-inventory/public/overrides_log.json",    # Dec 13: what each override changed (Fixed for good page)
    "title_aliases.json",
]


def _last_line(s):
    lines = [l for l in (s or "").strip().splitlines() if l.strip()]
    return lines[-1].strip() if lines else ""


# Files the EARLIER brb_all steps write (covers fetched, series decisions) - brb.py does
# NOT rebuild them, so discarding them on sync threw the run's work away (Nov 26: a
# mid-run push from Claude made the sync drop 29 freshly fetched covers). Their run
# edits are carried across the rebase with a 3-way merge instead.
RUN_INPUTS = ["covers.json", "series_map.json", "title_aliases.json",
              "variant_covers.json"]   # Dec 31: brb_variant_covers --apply + a pin from Claude clashed in the autostash -> no deploy
# Dec 20: files an EARLIER brb_all step writes and this script never rebuilds. The sync used to `git checkout` them
# whenever origin had moved mid-run, so that run's 24 Box Day ticks and its override lists were thrown away. This
# run's copy wins over origin's (only the pipeline writes them); BOX_DAY.md is re-merged by brb_box_day (idempotent).
RUN_OUTPUTS = ["artifacts/comics-inventory/public/overrides.json", "artifacts/comics-inventory/public/overrides_log.json",
               "artifacts/comics-inventory/src/data/slab_photos_extra.json"]
# Dec 27: the same hole swallowed resolved_flags.json - a mid-run push dropped 95 Box Day resolutions, so the books
# stayed on Data Fix. Every file an EARLIER brb_all step writes and brb.py never rebuilds keeps this run's copy.
RUN_OUTPUTS += ["artifacts/comics-inventory/public/" + f for f in (
    "dc_solicits.json", "image_solicits.json",
    "resolved_flags.json", "creator_clashes.json", "pitch_flags.json", "page_freshness.json", "arc_conflicts.json",
    "variant_covers.json", "title_rename_proposals.json", "series_held.json", "series_match.json",
    "series_resolve_ambiguous.json", "confirmed_variants.json", "fandom_unresolved.json")]


def _save_run_outputs(paths=None):
    """{path: bytes} for each run-made file that differs from HEAD."""
    out = {}
    for p in (RUN_OUTPUTS if paths is None else paths):
        fp = os.path.join(ROOT, p)
        if not os.path.exists(fp):
            continue
        cur = open(fp, "rb").read()
        r = subprocess.run(["git", "show", f"HEAD:{p}"], cwd=ROOT, capture_output=True)
        if r.returncode != 0 or r.stdout != cur:
            out[p] = cur
    return out


def _restore_run_outputs(saved):
    for p, data in saved.items():
        with open(os.path.join(ROOT, p), "wb") as f:
            f.write(data)
        ok(f"kept this run's {p} across the sync")


def _json_or(text, default):
    try:
        return json.loads(text)
    except Exception:  # noqa: BLE001
        return default


def _save_run_edits():
    """{path: (base, local)} for each RUN_INPUTS dict this run changed vs HEAD."""
    saved = {}
    for p in RUN_INPUTS:
        fp = os.path.join(ROOT, p)
        if not os.path.exists(fp):
            continue
        local = _json_or(open(fp, encoding="utf-8").read(), None)
        r = subprocess.run(["git", "show", f"HEAD:{p}"], cwd=ROOT, capture_output=True, text=True)
        base = _json_or(r.stdout, None) if r.returncode == 0 else {}
        if isinstance(local, dict) and isinstance(base, dict) and local != base:
            saved[p] = (base, local)
    return saved


def _merge_run_edits(saved):
    """origin's file + this run's changes (keys it added/changed/removed vs the old HEAD)."""
    for p, (base, local) in saved.items():
        fp = os.path.join(ROOT, p)
        remote = _json_or(open(fp, encoding="utf-8").read(), {}) if os.path.exists(fp) else {}
        if not isinstance(remote, dict):
            remote = {}
        n = 0
        for k in set(base) | set(local):
            if local.get(k, None) != base.get(k, None):
                n += 1
                if k in local:
                    remote[k] = local[k]
                else:
                    remote.pop(k, None)
        compact = p == "covers.json"
        with open(fp, "w", encoding="utf-8") as f:
            json.dump(remote, f, ensure_ascii=False, **({} if compact else {"indent": 2}))
        ok(f"kept this run's {n} change(s) to {p} across the sync")
        if p == "covers.json":
            pub = os.path.join(ROOT, "artifacts/comics-inventory/public/covers.json")
            if os.path.exists(os.path.dirname(pub)):
                with open(pub, "w", encoding="utf-8") as f:
                    json.dump(remote, f, ensure_ascii=False)


def git_sync():
    """Bring the tree up to date with origin BEFORE regenerating, so the final
    push fast-forwards instead of wedging on a conflicted covers.json. Discards
    local changes to the generated files (stale outputs this run rebuilds) so the
    rebase can't conflict on them. Best-effort and non-fatal: if it can't sync
    cleanly it warns and continues, never halting the pipeline or leaving a
    half-finished merge behind."""
    banner("0 · GIT SYNC — fast-forward onto origin before regenerating")
    br = _last_line(run(["git", "rev-parse", "--abbrev-ref", "HEAD"], "git branch")[1]) or "main"
    if run(["git", "fetch", "origin", br], "git fetch")[0] != 0:
        warn("git fetch failed (offline?) — skipping sync, continuing.")
        return
    if _last_line(run(["git", "rev-list", "--count", f"HEAD..origin/{br}"], "commits behind")[1]) in ("", "0"):
        ok("Already up to date with origin.")
        return
    # Restore only the tracked generated files, then rebase onto origin.
    present = [f for f in (GEN_FILES + GEN_FILES_OPT) if os.path.exists(os.path.join(ROOT, f))]
    tracked = [l for l in run(["git", "ls-files", "--"] + present, "tracked generated")[1].splitlines()
               if l.strip()] if present else []
    saved = _save_run_edits()        # this run's covers / series decisions survive the sync
    saved_out = _save_run_outputs()  # Dec 20: and its override lists / slab photos
    if tracked:
        run(["git", "checkout", "--"] + tracked, "discard stale generated files")
    # Any OTHER tracked file still dirty — a stray local edit, or a generated file
    # not in our list — makes `git rebase` refuse ("cannot rebase: You have
    # unstaged changes"), which is why the final push kept getting rejected and
    # needed a manual `git pull --rebase`. Stash whatever tracked changes remain,
    # rebase, then restore them, so the sync is robust no matter what else is dirty.
    dirty = bool(_last_line(run(["git", "status", "--porcelain", "--untracked-files=no"],
                                 "any stray tracked edits?")[1]))
    stashed = dirty and run(["git", "stash", "push", "--quiet", "-m", "brb_sync_autostash"],
                            "stash stray tracked edits")[0] == 0
    if run(["git", "rebase", f"origin/{br}"], "git rebase onto origin")[0] != 0:
        run(["git", "rebase", "--abort"], "git rebase --abort")
        if stashed:
            run(["git", "stash", "pop"], "restore stashed edits")
        warn("Could not auto-sync (rebase conflicted). Continuing on local; if the "
             "final push is rejected, run: git pull --rebase origin " + br)
    elif stashed and run(["git", "stash", "pop"], "restore stashed edits")[0] != 0:
        run(["git", "checkout", "--"] + tracked, "re-discard generated files")
        if run(["git", "stash", "pop"], "retry restore stashed edits")[0] != 0:
            # Dec 31: a failed pop leaves the clashing file UNMERGED, and then `git commit` refuses - the 21:15 run
            # deployed nothing. Put every unmerged path back to the synced version before dropping the stash.
            um = [l for l in run(["git", "diff", "--name-only", "--diff-filter=U"], "unmerged after pop")[1].splitlines() if l.strip()]
            if um:
                run(["git", "checkout", "HEAD", "--"] + um, "clear unmerged files")
                run(["git", "reset", "-q"], "unstage")
            run(["git", "stash", "drop"], "drop autostash")
            warn("Synced with origin, but a stray local edit clashed and was dropped "
                 "from the autostash — re-apply it by hand if you still need it.")
        else:
            ok("Synced with origin — this run will rebuild generated files on top.")
    else:
        ok("Synced with origin — this run will rebuild generated files on top.")
    _merge_run_edits(saved)      # after rebase (or after an aborted one: base == HEAD again)
    _restore_run_outputs(saved_out)
    if os.path.exists(os.path.join(ROOT, "brb_box_day.py")):   # Dec 20: re-add this run's Box Day ticks (idempotent)
        run(["python3", "brb_box_day.py", "--apply"], "re-merge Box Day ticks")


def detect_xlsx():
    # Exclude iCloud/Dropbox conflict copies ("… copy.xlsx") and Excel lock files
    # ("~$…"), matching the brb_* tools — otherwise a sync-made copy can get picked
    # as the source of truth and deploy the wrong workbook.
    files = [f for f in glob.glob(os.path.join(ASSETS, "comics_inventory_*.xlsx"))
             if " copy" not in f and not os.path.basename(f).startswith("~$")]
    if not files:
        err(f"No comics_inventory_*.xlsx in {ASSETS}"); sys.exit(1)
    newest = max(files, key=_fn_key)
    return newest


def xlsx_rowcount(path):
    try:
        import openpyxl
        wb = openpyxl.load_workbook(path, read_only=True)
        for name in wb.sheetnames:
            if name.startswith("✅ Clean Inventory"):
                ws = wb[name]
                return ws.max_row - 1, name  # minus header
        ws = wb[wb.sheetnames[0]]
        return ws.max_row - 1, wb.sheetnames[0]
    except Exception as e:
        warn(f"Could not read row count ({e})")
        return None, None


def parse_validator(output):
    """Return (hard_failures, soft_failures) — lists of check names that hit ✗."""
    blocks = re.split(r"CHECK\s+\w+\s+—\s+", output)
    hard, soft = [], []
    for blk in blocks[1:]:
        name = blk.splitlines()[0].strip()
        failed = "✗" in blk.split("CHECK")[0]
        if not failed:
            continue
        if any(h in name for h in HARD_STOP_CHECKS):
            hard.append(name)
        else:
            soft.append(name)
    return hard, soft


def load_state():
    try:
        with open(STATE_FILE) as f: return json.load(f)
    except Exception:
        return {}


def save_state(file, rows):
    try:
        with open(STATE_FILE, "w") as f:
            json.dump({"file": os.path.basename(file), "rows": rows}, f, indent=2)
    except Exception:
        pass


def credentialed_phase(name, env_var, cmd, background=False, hint=""):
    if not os.environ.get(env_var):
        warn(f"Skipping {name}: {env_var} is not set in this shell.")
        print(color(f"    Run it yourself after: export {env_var}=...  {hint}", "d"))
        return
    banner(f"{name}")
    if background:
        # Sanitize the phase name into a safe filename — a label like
        # "Writer/artist fill" would otherwise become writer/artist_fill.log and
        # try to open a nonexistent writer/ directory.
        safe = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_") or "phase"
        log = os.path.join(ROOT, f"{safe}.log")
        with open(log, "a") as lf:
            p = subprocess.Popen(cmd, cwd=ROOT, stdout=lf, stderr=lf)
        ok(f"Launched in background (PID {p.pid}). Log: {os.path.relpath(log, ROOT)}")
        print(color(f"    Watch it: tail -f {os.path.relpath(log, ROOT)}", "d"))
    else:
        run(cmd, name)


def main():
    from brb_runlock import wait_for_turn
    wait_for_turn("brb.py")
    ap = argparse.ArgumentParser(add_help=True, description="Marshall Comics pipeline conductor")
    ap.add_argument("--check", "--dry-run", dest="check", action="store_true",
                    help="Read-only: detect + validate + fill-rates. No writes.")
    ap.add_argument("--skip-reingest", action="store_true", help="Skip the data3.ts rebuild.")
    ap.add_argument("--covers", action="store_true", help="Also re-fetch null covers (needs COMIC_VINE_API_KEY).")
    ap.add_argument("--ebay", action="store_true", help="Also run eBay pricing (needs EBAY_APP_ID/CERT_ID).")
    ap.add_argument("--writers", action="store_true", help="Also launch the overnight writer/artist fill (background).")
    ap.add_argument("--commit", metavar="MSG", help="git add generated files, commit with MSG, and push.")
    ap.add_argument("--yes", action="store_true", help="Don't pause at the pre-flight confirmation.")
    args = ap.parse_args()

    # ── 1. DETECT ────────────────────────────────────────────────────────────
    banner("1 · DETECT — source of truth")
    xlsx = detect_xlsx()
    rows, sheet = xlsx_rowcount(xlsx)
    print(f"  File  : {color(os.path.basename(xlsx), 'b')}")
    print(f"  Sheet : {sheet}")
    print(f"  Rows  : {rows:,}" if rows is not None else "  Rows  : (unreadable)")

    state = load_state()
    if state.get("rows") and rows is not None:
        delta = rows - state["rows"]
        if delta:
            same = state.get("file") == os.path.basename(xlsx)
            msg = f"Row count {'unchanged file' if same else 'new file'}: {state['rows']:,} → {rows:,} ({'+' if delta>=0 else ''}{delta})"
            if delta < -ROW_DROP_LIMIT or delta > ROW_GROW_LIMIT:
                err("TRIPWIRE — " + msg)
                if not args.yes and not args.check:
                    err("Unexpected row-count change. Re-run with --yes if this is intended, or --check to inspect first.")
                    sys.exit(2)
            else:
                warn(msg)

    # Pre-flight summary
    phases = ["validate", "fill-rates"] if args.check else \
        (["validate"] + ([] if args.skip_reingest else ["reingest"]) +
         ["gen-quest", "quest-data", "fill-rates"])
    print(f"\n  Mode  : {color('READ-ONLY (--check)', 'y') if args.check else color('WRITE', 'b')}")
    print(f"  Steps : {' → '.join(phases)}")
    if not args.yes and not args.check:
        try:
            resp = input(color("\n  Proceed? [y/N] ", "b"))
        except EOFError:
            resp = "n"
        if resp.strip().lower() not in ("y", "yes"):
            print("  Aborted."); sys.exit(0)

    # ── 0. GIT SYNC (write runs only) ────────────────────────────────────────
    # Sync before regenerating so the end-of-run push fast-forwards. Read-only
    # (--check) runs never touch the tree.
    if not args.check:
        git_sync()

    # ── 2. VALIDATE ──────────────────────────────────────────────────────────
    banner("2 · VALIDATE")
    code, out = run(["python3", "brb_validate.py", xlsx], "validate")
    hard, soft = parse_validator(out)
    if hard:
        err("Structural check(s) failed — refusing to reingest:")
        for h in hard: err("   " + h)
        err("Fix the data first. Nothing was written.")
        sys.exit(3)
    if soft:
        warn("Known/accepted checks failing (not blockers): " + "; ".join(soft))
    else:
        ok("All checks clean.")

    if args.check:
        banner("FILL RATES (read-only)")
        run(["python3", "brb_fill_rates.py", xlsx], "fill-rates")
        save_state(xlsx, rows)
        banner("DONE — read-only, nothing written")
        return

    # ── 3. REINGEST ──────────────────────────────────────────────────────────
    if not args.skip_reingest:
        banner("3 · REINGEST — node gen_data.mjs")
        code, out = run(["node", "gen_data.mjs"], "reingest")
        if code != 0:
            err("Reingest failed (see above). Stopping before derived files diverge.")
            sys.exit(4)

    # ── 4. BOX-QUEST consolidation planner ───────────────────────────────────
    banner("4 · GEN-QUEST — node gen_quest.mjs (consolidation planner)")
    run(["node", "gen_quest.mjs"], "gen-quest")

    # ── 5. QUEST DATA for the new pages ──────────────────────────────────────
    banner("5 · QUEST-DATA — node gen_quest_data.mjs (snapshot/guide/board)")
    run(["node", "gen_quest_data.mjs"], "quest-data")

    # ── 5b. PAGE SNAPSHOTS from data3.ts ─────────────────────────────────────
    # Location Check ("Where is it?") and the eBay sellable-duplicates list both
    # read a JSON snapshot derived from the just-regenerated data3.ts, so they
    # stay in lock-step with the deployed data. Non-fatal.
    banner("5b · PAGE SNAPSHOTS — location + eBay sellable duplicates")
    run(["python3", "brb_location_snapshot.py"], "location-snapshot")
    run(["python3", "brb_sell_dupes.py"], "sell-dupes")
    run(["python3", "brb_gen_fandom_links.py"], "fandom-links")
    # Dec 7: saved links that name ANOTHER volume -> Data Fix "Volume clash" (the year decides; READ-ONLY on
    # the xlsx, writes public/volume_clashes.json). Cached per page, so only new links cost a Fandom lookup.
    # Runs right after fandom-links (it reads that file) and before the commit. Non-fatal.
    run(["python3", "brb_volume_clash.py"], "volume-clash")
    # Dec 7: Data Health page - one snapshot per deploy day (from git history + today's data). Non-fatal.
    run(["python3", "tools/data_history.py"], "data-history")
    # Dec 31: Comic Roulette + Cover by character - vision-verified cover characters joined to each book's OWN cover
    # (it sat at Dec 3, so changed covers had lost their characters). Writes public/comic_roulette.json only. Non-fatal.
    run(["python3", "build_comic_roulette.py"], "roulette-data")
    # Dec 28: Unknown -> Box page data rebuilt whenever the UNKNOWN set changes (it sat at Nov 28: 509 vs 602). Non-fatal.
    run(["python3", "tools/unknown_location_guess.py", "--if-changed"], "unknown-guesses")
    # Dec 9: asks log keeps itself current - every ask with a "check" (volume clashes left, Box Day line
    # still open, ...) is re-counted and ticked / re-opened. Report-only until Robert sees one run (rule 2).
    run(["python3", "tools/asks_refresh.py"] + (["--apply"] if APPLY_ASKS else []), "asks-refresh")

    # ── 6. FILL RATES report ─────────────────────────────────────────────────
    banner("6 · FILL RATES")
    run(["python3", "brb_fill_rates.py", xlsx], "fill-rates")

    # ── 6b. GCD NOT-FOUND refresh ────────────────────────────────────────────
    # The Data Fix "Not in GCD" list excludes books that already have a cover.
    # covers.json grows every run, so a static list goes stale (581 cover-verified
    # books lingered once). Regenerate here when the local GCD db is present;
    # non-fatal so a machine without the db still completes the pipeline.
    if os.path.exists(os.path.join(ROOT, "gcd_local.sqlite")):
        banner("6b · GCD NOT-FOUND — python3 brb_gcd_notfound.py")
        run(["python3", "brb_gcd_notfound.py"], "gcd-notfound")
    else:
        warn("Skipping GCD not-found refresh (gcd_local.sqlite not present).")

    save_state(xlsx, rows)

    # ── Optional credentialed phases ─────────────────────────────────────────
    if args.covers:
        credentialed_phase("Covers re-fetch", "COMIC_VINE_API_KEY",
                            ["node", "fetchCovers.mjs", "--retry-nulls"],
                            hint="then: node fetchCovers.mjs --retry-nulls")
    if args.ebay:
        credentialed_phase("eBay pricing", "EBAY_APP_ID",
                            ["python3", "brb_ebay_pricing.py", "--min-value", "10"],
                            hint="(also needs EBAY_CERT_ID)")
    if args.writers:
        credentialed_phase("Writer/artist fill", "COMIC_VINE_API_KEY",
                            ["python3", "BRB_overnight_script_v2/run_overnight_v2.py"],
                            background=True, hint="(runs ~8h; safe-shutdown handler saves progress on kill)")

    # ── Optional git commit ──────────────────────────────────────────────────
    if args.commit:
        banner("GIT — commit generated files")
        # Full-workbook backup: copy the source xlsx (all tabs) to a LOCAL,
        # gitignored path so a Mac loss has a local restore point. It is NEVER
        # committed — the repo is public and the workbook holds values, box
        # locations and signing strategy. For off-machine safety, back the xlsx
        # up to a PRIVATE store (iCloud/Drive/a private repo), not this one.
        import shutil
        bkp_rel = "backups/comics_inventory_latest.xlsx"
        bkp = os.path.join(ROOT, bkp_rel)
        os.makedirs(os.path.dirname(bkp), exist_ok=True)
        try:
            shutil.copyfile(xlsx, bkp)
            ok(f"Local (uncommitted) workbook backup -> {bkp_rel}")
        except Exception as e:
            warn(f"Workbook backup skipped ({e})")
        # Widget data (GEN_FILES_OPT) is staged only if present so the Title
        # Fixes / Not-in-GCD widgets publish without a manual git add. The xlsx
        # backup is deliberately excluded from the commit.
        gen_files = list(GEN_FILES) + [f for f in GEN_FILES_OPT if os.path.exists(os.path.join(ROOT, f))]
        run(["git", "add", "-f"] + gen_files, "git add")
        code, out = run(["git", "commit", "-m", args.commit], "git commit")
        if code != 0 and re.search(r"unmerged|not possible|conflict|fatal", out, re.I):
            # Dec 31: this used to say "Nothing to commit" and exit 0 - brb_all reported DONE with nothing deployed
            err("git commit FAILED - nothing deployed:\n" + out.strip()[-600:])
            sys.exit(4)
        if code == 0:
            from brb_gitpush import push_merge      # Dec 24: GitHub newer (Claude pushed mid-run) -> merge + push again
            ok_, why = push_merge(ROOT, quiet=False)
            (ok if ok_ else warn)(f"git push: {why}")
        else:
            warn("Nothing to commit (no changes) — skipped push.")

    banner("DONE — pipeline complete")


if __name__ == "__main__":
    main()
