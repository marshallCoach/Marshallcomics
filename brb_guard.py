#!/usr/bin/env python3
"""brb_guard.py — safety limits for every step that writes the inventory or covers.

A step that would change MORE than its limit stops BEFORE saving anything and exits 3
(brb_all then stops too), so a bug or a stale backlog can never mass-edit the data.
If the change really is intended: read the list the step printed, then re-run with
    BRB_FORCE=1 python3 <script> --apply          (one step)
    BRB_FORCE=1 python3 brb_all.py                (whole pipeline)
"""
import os, sys

# step -> {what: limit}. Sized from normal weekly runs, with headroom.
LIMITS = {
    "flagged_covers": {"covers cleared": 100},
    "cv_credits":     {"cells filled": 400},     # Dec 21: Comic Vine credits for the open Data Fix books (104 rows)
    "data_fixes":     {"Volumes changed": 120, "Years changed": 25},
    "fandom_pages":   {"Years overwritten": 25, "credits replaced (CONFLICT)": 60, "bad covers replaced": 500},
    "title_aliases":  {"rows renamed": 150},
    "year_from_pubdate": {"Years changed": 60, "stale dates cleared": 150},   # Dec 16: clearing a stale date under a Year you set is safe
    "review_edits":   {"rows deleted": 10, "fields changed": 300, "slab photos": 50},
    "fandom_fill_wide": {"cells filled": 200},
    "writer_fixes":   {"writer cells changed": 100},
    "reclaim_restore": {"rows added": 50},
    "restore_rows":   {"rows restored": 20},
    "assign_entries": {"entry numbers assigned": 250},
    "row_fixes":      {"cells changed": 75, "rows moved to Duplicates": 20},   # 50 -> 75 Nov 30 (Robert)
    "image_pages":    {"cells filled": 150, "covers added": 60},
    "gcd_credits":    {"cells cleaned (company/duplicate names)": 60, "names added (UNION)": 120},
    "cv_recheck":     {"covers cleared": 40},
    "cover_era":      {"covers cleared": 350},
    "cover_volume_fix": {"covers replaced": 900, "covers cleared": 300},   # Dec 14: covers from another Comic Vine series
    "cover_carry":    {"covers carried": 500},     # Dec 2: covers follow corrected volumes (402 expected)
    "fandom_titles":  {"rows renamed": 250},       # Dec 10: Fix mode sweep - Fandom title overrides (Title + Volume scoped)
    "cv_credits":     {"cells filled": 450},
    "variant_covers": {"variant covers set": 300},   # Dec 6: per-copy variant images from Fandom
    "mini_arcs":      {"rows given an arc": 2000},
    "arc_gapfill":    {"rows given an arc": 400},
    "arc_standalone": {"rows labelled Standalone": 900},
    "arc_fandom_trades": {"rows given an arc": 3000},     # Dec 14: Fandom storyline + collected-edition pages  # Dec 14: one-shots + annuals with no arc (~550 expected)       # Dec 14: copy / sandwich / issue-number arcs (~150 expected)      # Dec 5: finished minis (<=6 issues) = one arc each
    "ebay_titles":    {"titles set": 2500},   # Dec 8: eBay Title column (keys + slabs + signed, ~1,700)
    "ebay_write":     {"books repriced": 1500, "NM values reset": 600},   # Dec 4: title-checked re-pull (~1,100 books)       # Dec 4: blanks only; ~100 rows/hour max from Comic Vine
    "cover_restore":  {"covers restored": 450},
    "cover_yeargate": {"covers added": 300},
    "cv_cover_fill":  {"covers added": 200},     # Dec 24: Comic Vine missing covers, Dec 23 matcher (brb_cv_cover_fill)     # Dec 24: Fandom year-gated missing-cover fill (brb_all 7h)
    "mb_cover_fill":  {"covers added": 100},     # Dec 24: Memory Beta missing Star Trek covers (brb_mb_cover_fill)
    "md_pass":        {"covers added": 60},      # Dec 24: Marvel/DC pass - name-variant + special covers (tools/md_pass.py)
    "fandom_override": {"books changed": 250, "covers set": 150},   # Dec 16 (Robert): raised - his own pasted links   # Dec 13: your Fandom links own the data (weekly pastes)
    "onsale_fill":    {"cells filled": 300},       # Dec 12: On Sale Date from Fandom - weekly; first fill (~5,200) = BRB_FORCE=1 after the dry run    # Dec 2: covers a stale proxy save wiped (384 expected)   # Nov 30 one-off: A+B1 = ~323 wrong-era covers
}


def check(step, counts):
    """counts: {what: n}. Exit 3 (nothing saved) if any count exceeds its limit."""
    over = [(w, n, LIMITS.get(step, {}).get(w)) for w, n in counts.items()
            if LIMITS.get(step, {}).get(w) is not None and n > LIMITS[step][w]]
    if not over:
        return
    forced = os.environ.get("BRB_FORCE") == "1" or "--force" in sys.argv
    for w, n, lim in over:
        print(f"\n{'⚠️  FORCED' if forced else '⛔ SAFETY LIMIT'}: {step} would make {n} {w} (limit {lim}).")
    if forced:
        print("   BRB_FORCE=1 set - continuing.")
        return
    print("   Nothing has been saved. Check the list above - if it is right, re-run with")
    print(f"   BRB_FORCE=1 python3 {os.path.basename(sys.argv[0])} --apply   (or BRB_FORCE=1 python3 brb_all.py)")
    sys.exit(3)
