#!/usr/bin/env python3
"""Dec 9: build scarlett_skybound_1209.json - Scarlett #1-3, #5 (Box 66) are filed as "DC (Jinxworld) 1993, Bendis /
Maleev", but their own notes say Kelly Thompson, and #4 (Box 67) is Image/Skybound 2024 by Kelly Thompson: they are
Scarlett (Skybound, Energon Universe). Reads gijoe.fandom.com (Scarlett_(Skybound)_01..05) through the same reader
brb_apply_fandom_pages uses, and writes a fix list ONLY (nothing touches the sheet - apply it with brb_fix_rows.py).
Runs on the Mac (the cloud session can't reach that wiki).   python3 tools/scarlett_skybound_fix.py
"""
import json, os, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import brb_apply_fandom_pages as F   # noqa: E402

ROWS = {"1": "4862", "2": "4863", "3": "4864", "5": "4865"}     # entry # of each Box 66 row
BASE, TITLE, VOL = "https://gijoe.fandom.com/api.php", "Scarlett (Skybound)", "ISSUE:s:"
fixes, missing = [], []
for iss, ent in ROWS.items():
    res = F.fetch_page(BASE, TITLE, VOL, iss)          # tries "1" then "01"
    if not res:
        missing.append(iss); continue
    _img, date, year, cred = res
    st = {"Publisher": "Image", "Imprint": "Skybound", "Year": int(year)}
    if date:
        st["Publication Date"] = date
    for role, col in (("writer", "Writer(s)"), ("artist", "Artist(s)"), ("cover", "Cover Artist")):
        if cred.get(role):
            st[col] = " & ".join(cred[role][:2])
    fixes.append({"title": "Scarlett", "issue": iss, "box": "66", "year": "1993", "volume": "1", "where": {"#": ent},
                  "set": st, "old": {"Publisher": "DC (Jinxworld)", "Year": "1993"},
                  "why": f"gijoe.fandom.com Scarlett_(Skybound)_0{iss}: {date or year}, {cred}; the row's own notes say Kelly Thompson"})
    print(f"  #{iss} (#{ent}): " + ", ".join(f"{k} -> {v!r}" for k, v in st.items()))
if missing:
    print("  no page found for #" + ", #".join(missing) + " - left out")
if not fixes:
    sys.exit("nothing found - no fix list written")
out = os.path.join(ROOT, "scarlett_skybound_1209.json")
json.dump(fixes, open(out, "w"), indent=1, ensure_ascii=False)
print(f"wrote {os.path.basename(out)}: {len(fixes)} rows. Review above, then: python3 brb_fix_rows.py scarlett_skybound_1209.json")
