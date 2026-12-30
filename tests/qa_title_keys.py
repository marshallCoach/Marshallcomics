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
            bad += bool(res)
            rows.append((os.path.relpath(path, ROOT), name, res, warn))
    for p, n, res, warn in rows:
        print(f"{'✗' if res else '✓'} {p}:{n}" + (f"  {len(res)} problem(s): " + "; ".join(res[:4]) if res else "") +
              (f"   (needs vol/year: {', '.join(warn)})" if warn else ""))
    print(f"\n{len(rows)} title normalizers checked - {bad} disagree with the rules above")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
