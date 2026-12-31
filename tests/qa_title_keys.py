#!/usr/bin/env python3
"""Deep QA (Dec 30): every title normalizer in brb_*.py / tools/*.py, hammered with the bug families we keep hitting.
Each script decides "same title?" with its OWN nt()/norm() - this runs all of them on the same pairs and shows where
they disagree. Functions are lifted out with ast (no module import, so no side effects).

    python3 tests/qa_title_keys.py
"""
import ast, glob, os, re, unicodedata, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SAME = [  # must count as the SAME title
    ("Spider-Man", "Spider Man"), ("X-Men: Phoenix — Endsong", "X-Men: Phoenix Endsong"), ("Journey Into Mystery", "Journey into Mystery"),
    ("Batman & Robin", "Batman and Robin"), ("World’s Finest", "World's Finest"), ("Avengers ", "Avengers"),
    ("X-Men – Red", "X-Men - Red"), ("Wolverine: Ronin — Hulk", "Wolverine: Ronin - Hulk"), ("The Immortal Iron Fist", "Immortal Iron Fist"),
]
DIFF = [  # must NOT count as the same title (different series)
    ("X-Men", "X-Men '92"), ("Thor", "Author"), ("Hulk", "Red Hulk"), ("Captain America", "Captain America: Sam Wilson"),
    ("Superman", "Superman/Batman"), ("Avengers", "Avengers Annual"), ("The Ω Hulk", "Hulk"), ("Flash", "Flashpoint"),
]
WARN = [  # same letters, different series - safe ONLY if Volume / Year are also checked
    ("The Marvels", "Marvels"), ("World's Finest", "Worlds' Finest"), ("The Deadman", "Deadman"),
]


# Dec 30 (QA phase 2): normalizers that are NOT book-title keys, kept on purpose (they never decide "same book").
NOT_TITLE_KEYS = {
    "brb_flag_dupes.py:norm": "cell-value compare", "brb_flag_dups.py:norm": "issue / year number tidy",
    "brb_price_gate.py:norm": "issue number to float", "brb_clear_verified_notes.py:norm": "note text",
    "brb_cv_verify_flags.py:norm": "note text", "brb_action_flags.py:norm": "flag text",
    "brb_apply_arcs.py:norm": "arc names (titles use brb_keys)", "brb_arc_extract.py:norm": "arc names",
    "brb_arc_review.py:norm": "arc names", "brb_cv_arcs.py:norm": "Comic Vine volume names with (year)",
    "brb_fuzzy_titles.py:norm": "word tokens for fuzzy scoring", "brb_cv_resolve_titles.py:norm": "word tokens for fuzzy scoring",
    "tools/cover_volume_fix.py:norm": "difflib similarity score", "tools/dictation_check.py:norm": "voice-dictation text",
    "tools/datafix_forensics.py:norm": "historic forensics (read-only)", "brb_reclaim_restore.py:nt": "historic Nov 19 restore (done)",
    "tools/sheet_tabs_audit.py:nt": "catalog tabs: strips (Vol N) / (year) notes first", "tools/arc_the_variants.py:norm": "arc names",
    "brb_dw_wiki.py:norm": "writer names (titles use brb_keys)",
}


def lift(path):
    src = open(path, encoding="utf-8").read()
    try:
        tree = ast.parse(src)
    except SyntaxError:
        return {}
    out = {}
    for node in tree.body:
        if isinstance(node, ast.FunctionDef) and node.name in ("nt", "norm", "norm_title") and len(node.args.args) == 1:
            ns = {"re": re, "unicodedata": unicodedata}
            try:
                exec(compile(ast.Module(body=[node], type_ignores=[]), path, "exec"), ns)
                fn = ns[node.name]
                fn("Test Title")
                out[node.name] = fn
            except Exception:      # noqa: BLE001
                pass
    return out


def main():
    rows, bad = [], 0
    sys.path.insert(0, ROOT)
    import brb_keys                      # the shared key (Dec 30) - must pass every rule
    for path in [os.path.join(ROOT, "brb_keys.py")] + sorted(p for p in glob.glob(os.path.join(ROOT, "brb_*.py")) if not p.endswith("brb_keys.py")) + sorted(glob.glob(os.path.join(ROOT, "tools", "*.py"))):
        fns = {"title_key": brb_keys.title_key} if path.endswith("brb_keys.py") else lift(path)
        for name, fn in fns.items():
            res = []
            for a, b in SAME:
                try:
                    if fn(a) != fn(b): res.append(f"SPLITS '{a}' / '{b}'")
                except Exception as e: res.append(f"ERR {e}")      # noqa: E701
            for a, b in DIFF:
                try:
                    if fn(a) == fn(b): res.append(f"MERGES '{a}' / '{b}'")
                except Exception as e: res.append(f"ERR {e}")      # noqa: E701
            warn = [f"{a}={b}" for a, b in WARN if fn(a) == fn(b)]
            rel = os.path.relpath(path, ROOT)
            why = NOT_TITLE_KEYS.get(f"{rel}:{name}")
            if why:
                rows.append((rel, name, [], [f"not a title key: {why}"])); continue
            bad += bool(res)
            rows.append((rel, name, res, warn))
    for p, n, res, warn in rows:
        tag = "·" if warn and warn[0].startswith("not a title key") else ("✗" if res else "✓")
        print(f"{tag} {p}:{n}" + (f"  {len(res)} problem(s): " + "; ".join(res[:4]) if res else "") +
              (f"   ({warn[0]})" if tag == "·" else (f"   (needs vol/year: {', '.join(warn)})" if warn else "")))
    print(f"\n{len(rows)} title normalizers checked - {bad} disagree with the rules above")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
