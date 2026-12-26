#!/usr/bin/env python3
"""tools/drop_blank_covers.py - remove Comic Vine's grey 'blank' placeholder image from covers.json (Dec 26, Robert:
Firefly #2 / #35 / #36 showed a placeholder). With it gone the book counts as having no cover, so the cover fills
(brb_cv_cover_fill, Fast covers) look it up again. Run on the Mac (covers.json is written there)."""
import json, os, shutil
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
P, PUB = os.path.join(ROOT, "covers.json"), os.path.join(ROOT, "artifacts/comics-inventory/public/covers.json")
c = json.load(open(P))
bad = [k for k, v in c.items() if "-blank." in str((v or {}).get("url") if isinstance(v, dict) else v)]
for k in bad:
    del c[k]
json.dump(c, open(P, "w")); shutil.copy(P, PUB)
print(f"Removed {len(bad)} placeholder cover(s): {', '.join(bad) or 'none'}")
