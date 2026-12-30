#!/usr/bin/env python3
"""
brb_validate.py — Read-only inventory health check.
Location: ~/marshallcomics/brb_validate.py
Run from:  ~/marshallcomics/

THIS SCRIPT MAKES ZERO WRITES. It reads one xlsx file and prints a report.

Usage (all run from ~/marshallcomics/):

    # Auto-detect latest *VALIDATED*.xlsx in attached_assets/:
    python3 brb_validate.py

    # Filename only — auto-resolved to attached_assets/:
    python3 brb_validate.py comics_inventory_0207_0130_VALIDATED.xlsx

    # Explicit relative or absolute path:
    python3 brb_validate.py attached_assets/comics_inventory_0207_0130_VALIDATED.xlsx

Optional: compare row count against a previous file (same resolution rules):
    python3 brb_validate.py --prev comics_inventory_0107_2230_VALIDATED.xlsx
"""

import sys
import os
import re
import glob as _glob
import pandas as pd
import argparse

# ── Paths ─────────────────────────────────────────────────────────────────────
REPO_ROOT  = os.path.dirname(os.path.abspath(__file__))
ASSETS_DIR = os.path.join(REPO_ROOT, "attached_assets")


def _resolve(raw: str) -> str:
    """Resolve a file argument: try raw path, then attached_assets/<basename>."""
    if os.path.exists(raw):
        return os.path.abspath(raw)
    candidate = os.path.join(ASSETS_DIR, os.path.basename(raw))
    if os.path.exists(candidate):
        return candidate
    return raw  # will fail with a clear message below


def _latest_validated() -> str:
    """Newest comics_inventory_*.xlsx by mtime in attached_assets/ — same
    convention as gen_data.mjs, so every script reads the one current file
    (not whichever happens to carry 'VALIDATED' in its name)."""
    matches = [f for f in _glob.glob(os.path.join(ASSETS_DIR, "comics_inventory_*.xlsx"))
               if not os.path.basename(f).startswith("~$")]
    return max(matches, key=os.path.getmtime) if matches else ""


# ── Box capacity table ────────────────────────────────────────────────────────
# Nov 24 (Robert chose A): the physical limit is CLAUDE.md's BOX_CAPACITY - 240 per box,
# same table as the box-quest page and the homepage. Over capacity is a warning
# (known/accepted in brb.py), never a stop. Box 106 = the signed box (labelled "Signed").
BOX_CAPACITY_DEFAULT    = 240
BOX_CAPACITY_EXCEPTIONS = {15: 150, 23: 155, 40: 80, 44: 200, 72: 100, 85: 155}

# Non-numeric Box # values that are deliberate status strings, not errors.
# These track active CGC/pressing submissions and must never be treated as invalid.
BOX_STATUS_ALLOWLIST = {
    "AT CGC",
    "AT MAGIC PRESSING → CGC",
    "AT CGC — Roy Thomas SS",
    "AT CGC — Terrificon 2026",
    "UNKNOWN — needs physical reassignment",
}

def is_excluded_from_dupes(v):
    """Rows excluded from duplicate detection (Checks 6 / 6b / 11).

    Status boxes (AT CGC / UNKNOWN …) AND the CC cover-display boxes (CC1..CCn):
    a comic in a CC box was deliberately pulled from its original box for its
    cover, so it is a known, intentional copy — never a duplicate."""
    s = str(v).strip()
    return s in BOX_STATUS_ALLOWLIST or bool(re.fullmatch(r"CC\d+", s))

REQUIRED_COLUMNS = ["Title", "Issue #", "Box #", "Publisher", "Year", "Writer(s)"]

# ── Helpers ───────────────────────────────────────────────────────────────────
def is_blank(v):
    return pd.isna(v) or str(v).strip() in ("", "nan", "None")

def _dup_flagged(df):
    """Boolean Series: rows carrying a real ⚠ Verify Duplicate value.

    Guards against the pandas 'string' dtype. When that column is read as
    string dtype, its empty cells are pd.NA, and a str-cast + isin() blank
    test does NOT recognise the NA sentinel — so EVERY row reads as flagged
    and the whole duplicate check (Checks 6, 6b, 11) silently runs on zero
    rows. Detect blanks with notna(), never by stringifying NA."""
    vd = df.get("⚠ Verify Duplicate")
    if vd is None:
        return pd.Series(False, index=df.index)
    s = vd.astype(str).str.strip()
    return vd.notna() & ~s.isin(["", "nan", "None", "<NA>", "NaN"])


def _money(v):
    """Parse a dollar amount from a cell like '$345', '345.0', or ''. Returns 0.0."""
    if v is None or (isinstance(v, float) and pd.isna(v)):
        return 0.0
    m = re.search(r"\d[\d,]*\.?\d*", str(v).replace(",", ""))
    try:
        return float(m.group(0)) if m else 0.0
    except (ValueError, AttributeError):
        return 0.0

def section(title):
    print(f"\n{'─' * 60}")
    print(f"  {title}")
    print('─' * 60)

def ok(msg):    print(f"  ✓  {msg}")
def fail(msg):  print(f"  ✗  {msg}")
def warn(msg):  print(f"  ⚠  {msg}")
def info(msg):  print(f"     {msg}")

# ── Checks ────────────────────────────────────────────────────────────────────

def check_required_columns(df):
    section("CHECK 1 — Required columns present")
    missing = [c for c in REQUIRED_COLUMNS if c not in df.columns]
    if missing:
        for c in missing:
            fail(f"Missing column: '{c}'")
        return False
    ok(f"All {len(REQUIRED_COLUMNS)} required columns present")
    return True


def check_row_count(df, prev_df=None):
    section("CHECK 2 — Row count")
    n = len(df)
    ok(f"Total rows: {n:,}")
    if prev_df is not None:
        prev_n = len(prev_df)
        delta = n - prev_n
        if delta < 0:
            fail(f"Row count DROPPED vs previous file: {prev_n:,} → {n:,} ({delta})")
            return False
        elif delta == 0:
            ok(f"Row count unchanged vs previous file ({prev_n:,})")
        else:
            ok(f"Row count grew vs previous file: {prev_n:,} → {n:,} (+{delta})")
    return True


def check_blank_titles(df):
    section("CHECK 3 — Blank Title fields")
    blank = df[df["Title"].apply(is_blank)]
    if len(blank):
        fail(f"{len(blank)} rows have a blank Title")
        for _, row in blank.head(10).iterrows():
            info(f"  Row index {row.name} — Box #{row.get('Box #','?')} Issue #{row.get('Issue #','?')}")
        if len(blank) > 10:
            info(f"  ... and {len(blank)-10} more")
        return False
    ok("No blank Title fields")
    return True


def check_blank_box_numbers(df):
    section("CHECK 4 — Blank Box # fields")
    blank = df[df["Box #"].apply(is_blank)]
    if len(blank):
        fail(f"{len(blank)} rows have a blank Box #")
        for _, row in blank.head(10).iterrows():
            info(f"  '{row.get('Title','?')}' #{row.get('Issue #','?')}")
        if len(blank) > 10:
            info(f"  ... and {len(blank)-10} more")
        return False
    ok("No blank Box # fields")
    return True


def check_box_capacity(df):
    section(f"CHECK 5 — Box capacity (default {BOX_CAPACITY_DEFAULT}; exceptions: "
            + ", ".join(f"{k}={v}" for k, v in sorted(BOX_CAPACITY_EXCEPTIONS.items())) + ")")
    # Normalize all box numbers to int before grouping — prevents "7" and "7.0" splitting
    numeric_mask = pd.to_numeric(df["Box #"], errors="coerce").notna()
    box_int = pd.to_numeric(df.loc[numeric_mask, "Box #"], errors="coerce").astype(int)
    counts = box_int.value_counts()
    violations = []
    for box_num, count in counts.items():
        cap = BOX_CAPACITY_EXCEPTIONS.get(box_num, BOX_CAPACITY_DEFAULT)
        if count > cap:
            violations.append((box_num, count, cap, count - cap))
    if violations:
        fail(f"{len(violations)} boxes over capacity:")
        for box_num, count, cap, over in sorted(violations):
            info(f"  Box {box_num:>3}: {count} comics  (cap {cap}, overage +{over})")
        return False
    ok(f"All {len(counts)} boxes within capacity")
    return True


def check_duplicate_rows(df):
    # Dec 30: brb_keys.dupe_key (Title + Issue + VOLUME + Year + Box; spelling, "&", "The", dashes ignored)
    section("CHECK 6 — Same-box duplicates (Title + Issue # + Volume + Year + Box #)")
    _flagged = _dup_flagged(df)
    # Reviewed & accepted multi-copies (flagged ⚠ Verify Duplicate) are not errors.
    physical = df[~df["Box #"].apply(is_excluded_from_dupes) & ~_flagged].copy()
    excluded = len(df) - len(physical)
    if excluded:
        info(f"{excluded} status-box / CC-box rows excluded from duplicate check")

    from brb_keys import dupe_key
    vol = physical["Volume"] if "Volume" in physical.columns else None
    k2 = physical.apply(lambda r: dupe_key(r.get("Title"), r.get("Issue #"), r.get("Volume") if vol is not None else "",
                                           r.get("Year"), str(r.get("Box #")).strip()), axis=1)

    dupes = physical[k2.duplicated(keep=False)]
    if len(dupes):
        groups_k2 = k2[k2.duplicated(keep=False)]
        n_groups_k2 = groups_k2.nunique()
        excess_k2 = len(dupes) - n_groups_k2  # net rows to purge, not total rows in groups
        fail(f"{n_groups_k2} same-box duplicate groups / {excess_k2} excess rows "
             f"(Title+Issue#+Volume+Year+Box#) — {len(dupes)} total rows across all groups")
        sample = dupes.assign(_k=k2[k2.duplicated(keep=False)]).groupby("_k").size().reset_index(name="count")
        for _, row in sample.head(10).iterrows():
            parts = row["_k"].split("|")
            info(f"  '{parts[0]}' #{parts[1]} Vol {parts[2]} {parts[3]} Box#{parts[4]} — {row['count']}x")
        if len(sample) > 10:
            info(f"  ... and {len(sample)-10} more groups")
        return False
    ok("No same-box duplicate Title+Issue#+Year+Box# combinations")
    return True


def check_cross_box_duplicates(df):
    # Matches Mac validator Rule 3: same Title+Issue#+Year across different boxes,
    # not flagged with '⚠ Verify Duplicate'
    section("CHECK 6b — Cross-box duplicates missing '⚠ Verify Duplicate' flag")
    physical = df[~df["Box #"].apply(is_excluded_from_dupes)].copy()

    from brb_keys import dupe_key          # Dec 30: same key as CHECK 6, without the box
    k3 = physical.apply(lambda r: dupe_key(r.get("Title"), r.get("Issue #"), r.get("Volume", ""), r.get("Year")), axis=1)

    dup_k3 = k3[k3.duplicated(keep=False)]
    cross_candidates = physical[k3.isin(dup_k3)].copy()
    cross_candidates["_k3"] = k3[k3.isin(dup_k3)]

    vd = df.get("⚠ Verify Duplicate")
    missing_rows = []
    for k, g in cross_candidates.groupby("_k3"):
        if g["Box #"].astype(str).str.strip().nunique() > 1:
            if vd is not None:
                unflagged = vd.loc[g.index].astype(str).str.strip().isin(["", "nan", "None"])
                if unflagged.any():
                    missing_rows.append(g[unflagged])
            else:
                missing_rows.append(g)

    if missing_rows:
        import pandas as _pd
        bad = _pd.concat(missing_rows)
        fail(f"{len(bad)} rows appear in multiple boxes without '⚠ Verify Duplicate' flag")
        for _, row in bad.head(10).iterrows():
            info(f"  '{row.get('Title','?')}' #{row.get('Issue #','?')} {row.get('Year','?')} Box#{row.get('Box #','?')}")
        if len(bad) > 10:
            info(f"  ... and {len(bad)-10} more")
        return False
    ok("All cross-box duplicates are flagged with '⚠ Verify Duplicate'")
    return True


def check_year_format(df):
    section("CHECK 7 — Year field (should be numeric, 1930–2030)")
    non_numeric = df[pd.to_numeric(df["Year"], errors="coerce").isna() & ~df["Year"].apply(is_blank)]
    out_of_range = df[
        pd.to_numeric(df["Year"], errors="coerce").notna() &
        (~pd.to_numeric(df["Year"], errors="coerce").between(1930, 2030))
    ]
    passed = True
    if len(non_numeric):
        warn(f"{len(non_numeric)} rows have non-numeric Year values")
        for _, row in non_numeric.head(5).iterrows():
            info(f"  '{row.get('Title','?')}' — Year='{row.get('Year','?')}'")
        passed = False
    if len(out_of_range):
        warn(f"{len(out_of_range)} rows have Year outside 1930–2030")
        for _, row in out_of_range.head(5).iterrows():
            info(f"  '{row.get('Title','?')}' — Year='{row.get('Year','?')}'")
        passed = False
    if passed:
        ok("All Year values are numeric and in range")
    return True  # year issues are warnings only, not failures


def check_writer_fill_rate(df):
    section("CHECK 8 — Writer(s) fill rate")
    total = len(df)
    filled = df[~df["Writer(s)"].apply(is_blank)]
    pct = 100 * len(filled) / total if total else 0
    msg = f"{len(filled):,} / {total:,} rows have Writer(s) filled ({pct:.1f}%)"
    if pct >= 80:
        ok(msg)
    elif pct >= 50:
        warn(msg)
    else:
        fail(msg)
    return pct >= 50


def check_box_number_range(df):
    section("CHECK 9 — Box # values are positive integers (or known status strings)")
    numeric = pd.to_numeric(df["Box #"], errors="coerce")
    # Allowlist members, "DUPLICATE — see row N" dedup pointers, and the CC
    # cool-covers display boxes (CC1..CC6) — real labelled boxes, not integers.
    is_allowed_status = df["Box #"].apply(
        lambda v: str(v).strip() in BOX_STATUS_ALLOWLIST
        or str(v).strip().startswith("DUPLICATE")
        or bool(re.fullmatch(r"CC\d+", str(v).strip()))
    )
    bad = df[
        ~is_allowed_status &
        (numeric.isna() | (numeric < 1) | (
            numeric != numeric.apply(lambda x: round(x) if pd.notna(x) else x)
        ))
    ]
    cgc_count = is_allowed_status.sum()
    if cgc_count:
        info(f"{cgc_count} rows have status Box # (AT CGC / AT MAGIC PRESSING) — excluded from check")
    if len(bad):
        fail(f"{len(bad)} rows have invalid Box # values (non-integer, < 1, or unrecognised status)")
        for _, row in bad.head(10).iterrows():
            info(f"  '{row.get('Title','?')}' — Box #='{row.get('Box #','?')}'")
        if len(bad) > 10:
            info(f"  ... and {len(bad)-10} more")
        return False
    ok("All Box # values are valid positive integers or known status strings")
    return True


def check_issue_number_present(df):
    section("CHECK 10 — Issue # blank rate")
    blank = df[df["Issue #"].apply(is_blank)]
    pct = 100 * len(blank) / len(df) if len(df) else 0
    msg = f"{len(blank):,} / {len(df):,} rows have blank Issue # ({pct:.1f}%)"

    # A blank Issue # on a KEY or a slab is never an acceptable warn: those books
    # are the ones a row-match/join/dedup must find, and they carry the most value.
    # Fail on them regardless of the overall rate.
    def _is_slab(row):
        key = str(row.get("Key Issue?", "")).strip().lower() in ("yes", "y", "true")
        cond = "cgc" in str(row.get("Condition", "")).lower()
        val = _money(row.get("Est. Raw Value"))
        return key or cond or val > 0

    slabs = blank[blank.apply(_is_slab, axis=1)] if len(blank) else blank

    if pct == 0:
        ok(msg)
    elif len(slabs):
        fail(msg)
    elif pct < 5:
        warn(msg)
    else:
        fail(msg)

    if len(slabs):
        fail(f"{len(slabs)} of those are KEYS or slabs (Key=YES / CGC / has value) "
             f"— un-addressable by ID:")
        for _, row in slabs.head(15).iterrows():
            tags = []
            if str(row.get("Key Issue?", "")).strip().lower() in ("yes", "y", "true"):
                tags.append("KEY")
            if "cgc" in str(row.get("Condition", "")).lower():
                tags.append("CGC")
            v = _money(row.get("Est. Raw Value"))
            if v > 0:
                tags.append(f"${v:g}")
            info(f"  '{row.get('Title','?')}' — Box #{row.get('Box #','?')}"
                 f"{' [' + ', '.join(tags) + ']' if tags else ''}")
        if len(slabs) > 15:
            info(f"  ... and {len(slabs)-15} more")

    return pct < 5 and len(slabs) == 0


def _norm_str(series):
    """Whitespace-trim + lowercase. Sensitive fields (Title/Signed?/Condition)
    have inconsistent casing and stray whitespace from manual entry/imports -
    without this, an exact-match key under-counts real clones (confirmed:
    naive match found 80 groups/82 excess rows vs. 81/83 normalized on the
    same file). Bake normalization in here rather than re-deriving it by hand
    each time - same failure category as the mixed-type Box # bug.

    NA-safe: under the pandas 'string' dtype a missing cell is pd.NA, which
    survives astype(str) as the sentinel '<NA>' and, left in a concatenated
    key, makes the WHOLE key NA. duplicated() then treats every NA key as
    equal, collapsing thousands of unrelated rows into one phantom clone
    group. Coerce NA to '' first so a blank field is just a blank."""
    return (series.fillna("").astype(str).str.strip().str.lower()
            .replace({"nan": "", "<na>": "", "none": ""}))


def check_exact_clones(df):
    # Stricter than CHECK 6 (Rule 2): same physical copy entered twice, not
    # just "same book, same box" (which legitimately includes multiple
    # distinct copies differing by condition/signature). Adds Condition and
    # Signed? to the key so genuine multi-copy ownership doesn't get flagged.
    section("CHECK 11 — Exact clones (Title+Issue#+Year+Condition+Signed?+Box#, normalized)")
    _flagged = _dup_flagged(df)
    physical = df[~df["Box #"].apply(is_excluded_from_dupes) & ~_flagged].copy()

    t    = _norm_str(physical["Title"])
    iss  = physical["Issue #"].astype(str).str.strip()
    yr   = physical["Year"].astype(str).str.strip()
    box  = physical["Box #"].astype(str).str.strip()
    cond = _norm_str(physical["Condition"]) if "Condition" in physical.columns else ""
    signed = _norm_str(physical["Signed?"]) if "Signed?" in physical.columns else ""
    k = t + "|" + iss + "|" + yr + "|" + cond + "|" + signed + "|" + box

    dupes = physical[k.duplicated(keep=False)]
    if len(dupes):
        groups = k[k.duplicated(keep=False)]
        n_groups = groups.nunique()
        excess = len(dupes) - n_groups  # net rows to purge, not total rows in groups
        fail(f"{n_groups} exact-clone groups / {excess} excess rows "
             f"(Title+Issue#+Year+Condition+Signed?+Box#, normalized) — "
             f"{len(dupes)} total rows across all groups")
        sample = dupes.assign(_k=groups).groupby("_k").size().reset_index(name="count")
        for _, row in sample.head(10).iterrows():
            parts = row["_k"].split("|")
            info(f"  '{parts[0]}' #{parts[1]} {parts[2]} cond='{parts[3]}' signed='{parts[4]}' Box#{parts[5]} — {row['count']}x")
        if len(sample) > 10:
            info(f"  ... and {len(sample)-10} more groups")
        return False
    ok("No exact-clone rows (Title+Issue#+Year+Condition+Signed?+Box#, normalized)")
    return True


# Title pairs a human has confirmed are GENUINELY DIFFERENT SERIES. The fuzzy
# matcher cannot tell "Tenth" from "Twelfth" Doctor, or a singular from a plural
# title, so without this they warn forever. Confirmed by Roberto 1907 with
# publisher source links (Titan Comics series 768/112/995; marvel.com series 37824).
REVIEWED_DISTINCT = [
    ("Doctor Who: New Adventures with the Eleventh Doctor", "Doctor Who: New Adventures with the Tenth Doctor"),
    ("Doctor Who: New Adventures with the Tenth Doctor", "Doctor Who: New Adventures with the Twelfth Doctor"),
    ("Doctor Who: New Adventures with the Eleventh Doctor", "Doctor Who: New Adventures with the Twelfth Doctor"),
    ("Doctor Who: The Tenth Doctor — Year Two", "Doctor Who: The Twelfth Doctor — Year Two"),
    ("The Spectacular Spider-Man", "The Spectacular Spider-Men"),
    ("She-Hulk", "She-Hulks"),
    # Titan's Doctor Who runs: Year One and Year Two are separate series, as are Tenth vs Twelfth (Nov 19)
    ("Doctor Who: The Eleventh Doctor - Year One", "Doctor Who: The Eleventh Doctor — Year Two"),
    ("Doctor Who: The Tenth Doctor - Year One", "Doctor Who: The Tenth Doctor — Year Two"),
    ("Doctor Who: The Tenth Doctor - Year One", "Doctor Who: The Twelfth Doctor - Year One"),
    ("Doctor Who: The Twelfth Doctor - Year One", "Doctor Who: The Twelfth Doctor — Year Two"),
]


def _reviewed_distinct(pair):
    a, b = pair
    return (a, b) in REVIEWED_DISTINCT or (b, a) in REVIEWED_DISTINCT


def _normalize_title(t):
    """Lowercase, strip punctuation/hyphens, collapse whitespace. Two titles
    that differ only by punctuation/case ('Batman Europa' vs 'Batman: Europa',
    'X Club' vs 'X-Club') normalize to the same string. Shared convention for
    the cover-fetch cache key and duplicate detection - a split here silently
    fragments a series across the whole pipeline."""
    import re as _re
    return _re.sub(r"[^a-z0-9]+", " ", str(t).lower()).strip()


def check_similar_titles(df):
    # Advisory (WARN, non-blocking): surfaces title-string inconsistencies that
    # fragment a single series - the class of bug behind the Legion of
    # Super-Heroes / Superheroes and Extreme / X-Treme X-Men cover misses.
    section("CHECK 12 — Title consistency (advisory)")
    import re as _re, difflib
    titles = sorted({str(t).strip() for t in df["Title"].dropna() if str(t).strip()})

    # 1. High-confidence: distinct titles that normalize to the same string.
    groups = {}
    for t in titles:
        groups.setdefault(_normalize_title(t), []).append(t)
    collisions = {k: v for k, v in groups.items() if len(set(v)) > 1}

    # 2. Advisory fuzzy: near-identical spellings, excluding differences that
    #    are only a trailing number/issue suffix (sequels/volumes are distinct).
    def _strip_tail_num(s):
        return _re.sub(r"\s*\d+$", "", s).strip()
    norms = sorted(groups.keys())
    fuzzy = []
    for i, a in enumerate(norms):
        for b in norms[i + 1:]:
            if abs(len(a) - len(b)) > 4:
                continue
            if _strip_tail_num(a) != a or _strip_tail_num(b) != b:
                if _strip_tail_num(a) == _strip_tail_num(b):
                    continue  # differ only by a trailing number -> sequel, skip
            if difflib.SequenceMatcher(None, a, b).ratio() >= 0.94:
                pair = (groups[a][0], groups[b][0])
                if _reviewed_distinct(pair):
                    continue  # human-confirmed different series — see REVIEWED_DISTINCT
                fuzzy.append(pair)

    if not collisions and not fuzzy:
        ok("No title-string inconsistencies detected")
        return True

    if collisions:
        warn(f"{len(collisions)} title(s) split by punctuation/case only "
             f"(same series, different spelling):")
        for _, v in sorted(collisions.items())[:15]:
            info("  " + "  ↔  ".join(f"'{x}'" for x in sorted(set(v))))
        if len(collisions) > 15:
            info(f"  ... and {len(collisions) - 15} more")
    if fuzzy:
        warn(f"{len(fuzzy)} near-identical title pair(s) — review (may include "
             f"real distinct series):")
        for a, b in fuzzy[:15]:
            info(f"  '{a}'  ~  '{b}'")
        if len(fuzzy) > 15:
            info(f"  ... and {len(fuzzy) - 15} more")
    return True  # advisory only — never blocks the pipeline


# ── Sheet loader ─────────────────────────────────────────────────────────────

def _load_inventory_sheet(path: str) -> pd.DataFrame:
    """Load the canonical inventory sheet. Prefer the newest '✅ Clean Inventory
    <stamp>' tab (the exact sheet gen_data.mjs reads — invSheets[-1]); only then
    fall back to the first sheet with all REQUIRED_COLUMNS, then sheet 0. Without
    this, the '🗑 Purged — Hallucinations' tab (which also has the columns and
    sorts earlier) was validated instead of the real 11k-row inventory."""
    xl = pd.ExcelFile(path)
    inv = [n for n in xl.sheet_names if str(n).startswith("✅ Clean Inventory")]
    if inv:
        name = inv[-1]
        print(f"     (using sheet '{name}')")
        return xl.parse(name)
    for name in xl.sheet_names:
        df = xl.parse(name)
        if all(c in df.columns for c in REQUIRED_COLUMNS):
            if name != xl.sheet_names[0]:
                print(f"     (using sheet '{name}')")
            return df
    # No sheet has all required columns — return sheet 0 so checks report the real errors
    print(f"     WARNING: no sheet contains all required columns.")
    print(f"     Available sheets: {xl.sheet_names}")
    return xl.parse(xl.sheet_names[0])


# ── Main ──────────────────────────────────────────────────────────────────────

def main():
    parser = argparse.ArgumentParser(
        description="BRB inventory read-only health check. Run from ~/marshallcomics/."
    )
    parser.add_argument(
        "xlsx", nargs="?", default=None,
        help="xlsx file: filename, relative path, or absolute path. "
             "Omit to auto-detect the latest *VALIDATED*.xlsx in attached_assets/."
    )
    parser.add_argument(
        "--prev", default=None,
        help="Optional: previous xlsx for row-count comparison (same resolution rules)."
    )
    args = parser.parse_args()

    # Resolve xlsx path
    if args.xlsx is None:
        xlsx_path = _latest_validated()
        if not xlsx_path:
            print(f"ERROR: No comics_inventory_*.xlsx found in {ASSETS_DIR}")
            sys.exit(1)
    else:
        xlsx_path = _resolve(args.xlsx)

    if not os.path.exists(xlsx_path):
        print(f"ERROR: File not found: {xlsx_path}")
        print(f"       Looked in: {ASSETS_DIR}")
        sys.exit(1)

    prev_path = _resolve(args.prev) if args.prev else None
    if prev_path and not os.path.exists(prev_path):
        print(f"ERROR: Previous file not found: {prev_path}")
        sys.exit(1)

    print(f"\n{'=' * 60}")
    print(f"  BRB INVENTORY VALIDATOR — READ ONLY")
    print(f"  File : {os.path.relpath(xlsx_path, REPO_ROOT)}")
    if prev_path:
        print(f"  Prev : {os.path.relpath(prev_path, REPO_ROOT)}")
    print(f"{'=' * 60}")

    df = _load_inventory_sheet(xlsx_path)
    prev_df = _load_inventory_sheet(prev_path) if prev_path else None

    results = []
    results.append(check_required_columns(df))
    results.append(check_row_count(df, prev_df))
    results.append(check_blank_titles(df))
    results.append(check_blank_box_numbers(df))
    results.append(check_box_capacity(df))
    results.append(check_duplicate_rows(df))
    results.append(check_cross_box_duplicates(df))
    results.append(check_year_format(df))
    results.append(check_writer_fill_rate(df))
    results.append(check_box_number_range(df))
    results.append(check_issue_number_present(df))
    results.append(check_exact_clones(df))
    results.append(check_similar_titles(df))

    passed = sum(results)
    total  = len(results)

    print(f"\n{'=' * 60}")
    if passed == total:
        print(f"  RESULT: ALL {total} CHECKS PASSED")
    else:
        print(f"  RESULT: {total - passed} of {total} CHECKS FAILED")
    print(f"{'=' * 60}\n")

    sys.exit(0 if passed == total else 1)


if __name__ == "__main__":
    main()
