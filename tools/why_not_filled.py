#!/usr/bin/env python3
"""tools/why_not_filled.py - REPORT ONLY (Dec 24): for the books the Dec 24 round found on Fandom exactly as-is but still
missing data, print what brb_fill_from_fandom (step 4) sees for each row and why it is not a target.
    python3 tools/why_not_filled.py        (then: git add logs/why_not_filled.txt && git commit -m "why [skip ci]" && git push)
"""
import glob, json, os, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import openpyxl                                              # noqa: E402
from brb_apply_arcs import _fn_key                           # noqa: E402
from brb_lock import row_locked, locked, entry_locked        # noqa: E402

prev = json.load(open(os.path.join(ROOT, "artifacts/comics-inventory/public/datafix_preview.json")))["books"]
want = {(b["title"], b["issue"], b["box"]): b for b in prev if b["kind"].startswith("as-is") and any(m != "cover" for m in b["missing"])}
x = max([f for f in glob.glob(os.path.join(ROOT, "attached_assets/comics_inventory_*.xlsx")) if " copy" not in f], key=_fn_key)
wb = openpyxl.load_workbook(x)
ws = next(w for w in wb.worksheets if w.title.startswith("\u2705 Clean Inventory"))
H = [str(c.value or "").strip() for c in ws[1]]
col = lambda n: H.index(n) + 1 if n in H else None
cT, cI, cB, cP, cE, cPD = col("Title"), col("Issue #"), col("Box #"), col("Publisher"), col("#"), col("Publication Date")
cov = json.load(open(os.path.join(ROOT, "covers.json")))
out = [f"sheet: {os.path.basename(x)}   books to explain: {len(want)}   link-owned entries: {len(locked())}", ""]
for r in range(2, ws.max_row + 1):
    t = str(ws.cell(r, cT).value or "").strip(); i = str(ws.cell(r, cI).value or "").strip().lstrip("#")
    b = str(ws.cell(r, cB).value or "").strip()
    if i.endswith(".0"):
        i = i[:-2]
    k = (t, i, b)
    if k not in want:
        continue
    pd = ws.cell(r, cPD).value if cPD else "(no column)"
    e = ws.cell(r, cE).value if cE else None
    pub = str(ws.cell(r, cP).value or "")
    reasons = []
    if row_locked(ws, r):
        reasons.append(f"LOCKED by link (entry #{e})")
    if pd not in (None, ""):
        reasons.append(f"Publication Date is NOT blank in the sheet: {pd!r} ({type(pd).__name__})")
    if not ("marvel" in pub.lower() or ("dc" in pub.lower() and "dark" not in pub.lower())):
        reasons.append(f"publisher {pub!r} is not Marvel/DC for --wide")
    out.append(f"{t} #{i} (box {b}, entry #{e}) missing {want[k]['missing']}: " + ("; ".join(reasons) or "IS a target - check the step 4 log for its MISS line"))
os.makedirs(os.path.join(ROOT, "logs"), exist_ok=True)
open(os.path.join(ROOT, "logs/why_not_filled.txt"), "w").write("\n".join(out) + "\n")
print("\n".join(out))
