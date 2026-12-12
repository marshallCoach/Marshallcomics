#!/usr/bin/env python3
"""tools/sheet_tabs_audit.py - READ-ONLY (Dec 12): every side tab of the xlsx checked against the inventory.

Robert: "exhaustively check every tab in the sheet for clues as to data consistency, missing issues and forced
duplicates; review the duplicates for missing issues from runs and arcs".

Each tab is a second, independent record of books. A book listed there but ABSENT from ✅ Clean Inventory is a clue;
it is strong when it would fill a hole in a run you own (#N-1 and #N+1 owned, same title):
  Purged — Hallucinations   rows deleted as phantoms      -> purged but fills a hole = maybe a REAL book purged
  Duplicates                rows moved out as 2nd copies  -> no remaining copy in the inventory = FORCED duplicate
  Pulled Covers / Cover Box 2 / Cover Box 3 catalogs (hand lists)  -> listed but not in the inventory = never typed
  Cover Characters          an older snapshot of the collection (10k rows) -> book in the snapshot, gone now
  Fandom Title Overrides    renames -> the new Title + Issue collides with another row (forced duplicate) or the old
                            title's run now has a hole
  Data Integrity Log        row-count checkpoints -> every drop
Matching is fuzzy: titles folded (case, 'The', punctuation, '(The New 52)'-style tags), issue '#13 [DUPLICATE]' -> 13.

    python3 tools/sheet_tabs_audit.py <inventory.xlsx>   -> sheet_tabs_audit_1212.csv + summary
"""
import collections, csv, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "sheet_tabs_audit_1212.csv")


def nt(t):
    t = re.sub(r"\((?:the new 52|vol\.?\s*\d+|\d{4}(?:\s*[-–]\s*\d{0,4})?|[^)]*)\)", " ", str(t or "").lower())
    t = t.replace("&", " and ")
    t = re.sub(r"^the\s+", "", t.strip())
    return re.sub(r"[^a-z0-9]+", "", t)


def ni(v):
    m = re.search(r"-?\d+(?:\.\d+)?", str(v or "").replace("#", " "))
    if not m: return str(v or "").strip().lower()
    f = float(m.group(0)); return str(int(f)) if f == int(f) else str(f)


def yr(v):
    m = re.search(r"(19|20)\d\d", str(v or "")); return int(m.group(0)) if m else None


def rows_of(ws, hdr_hint):
    """(header, [row dicts]) - header row = the first row containing hdr_hint (title banner rows skipped)."""
    it = list(ws.iter_rows(values_only=True))
    for i, r in enumerate(it[:6]):
        vals = [str(v).strip() if v is not None else "" for v in r]
        if hdr_hint in vals:
            H = vals
            return H, [dict(zip(H, x)) for x in it[i + 1:] if any(v not in (None, "") for v in x)]
    return [], []


def main(path):
    import openpyxl
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    tab = lambda pre: next((w for w in wb.worksheets if w.title.startswith(pre)), None)
    H, INV = rows_of(tab("✅ Clean Inventory"), "Title")
    have = collections.defaultdict(list)          # norm title -> [(issue, year, row)]
    for r in INV:
        have[nt(r.get("Title"))].append((ni(r.get("Issue #")), yr(r.get("Year")), r))
    owned = lambda t, i, y=None: any(x[0] == i and (y is None or x[1] is None or abs(x[1] - y) <= 1) for x in have.get(nt(t), []))
    def hole(t, i):
        """True when #i-1 and #i+1 (or i-2 / i+2) of the same title are owned, #i is not."""
        try: n = int(float(i))
        except ValueError: return False
        iss = {x[0] for x in have.get(nt(t), [])}
        return str(n) not in iss and ((str(n - 1) in iss and str(n + 1) in iss) or (str(n - 1) in iss and str(n + 2) in iss) or (str(n - 2) in iss and str(n + 1) in iss))
    out = []
    add = lambda **k: out.append(k)

    # Purged
    _, P = rows_of(tab("🗑 Purged"), "Title")
    for r in P:
        t, i = r.get("Title"), ni(r.get("Issue #"))
        if owned(t, i, yr(r.get("Year"))):
            add(tab="Purged", title=t, issue=i, year=yr(r.get("Year")), box=r.get("Box #") or "", finding="purged, but a row for it still exists", signal="ok", detail="")
        elif hole(t, i):
            add(tab="Purged", title=t, issue=i, year=yr(r.get("Year")), box=r.get("Box #") or "", finding="PURGED but fills a hole in a run you own - maybe a real book", signal="strong",
                detail=f"writer {r.get('Writer(s)') or '?'}; arc {r.get('Arc / Story') or '?'}")
        else:
            add(tab="Purged", title=t, issue=i, year=yr(r.get("Year")), box=r.get("Box #") or "", finding="purged, not in the inventory, no hole", signal="none", detail="")
    # Duplicates
    _, D = rows_of(tab("Duplicates"), "Title")
    for r in D:
        t, i = r.get("Title"), ni(r.get("Issue"))
        note = str(r.get("Issue") or "") + " " + str(r.get("Whatnot Use") or "")
        if owned(t, i, yr(r.get("Year"))):
            sig, f = "ok", "original still in the inventory"
        elif re.search(r"already in (the )?inventory as|PHANTOM|legacy-number copy", note, re.I):
            sig, f = "ok", "moved with a stated reason (legacy number / phantom) - the book is covered"
        elif hole(t, i):
            sig, f = "strong", "FORCED duplicate: no copy left in the inventory AND it fills a hole in the run"
        else:
            sig, f = "medium", "FORCED duplicate: no copy left in the inventory"
        add(tab="Duplicates", title=t, issue=i, year=yr(r.get("Year")), box=r.get("Box #") or "", finding=f, signal=sig, detail=note.strip()[:120])
    # hand catalogs
    for pre in ("Pulled Covers Catalog", "Cover Box 2 Catalog", "Cover Box 3 Catalog"):
        _, C = rows_of(tab(pre), "Title")
        for r in C:
            t, i = r.get("Title"), ni(r.get("Issue"))
            if not t: continue
            if owned(t, i):
                continue
            add(tab=pre, title=t, issue=i, year=yr(r.get("Year")), box="", finding="on the hand catalog, NOT in the inventory" + (" - fills a hole" if hole(t, i) else ""),
                signal="strong" if hole(t, i) else "medium", detail=str(r.get("Cover Notes") or r.get("Notes") or "")[:120])
    # Cover Characters snapshot
    _, S = rows_of(tab("Cover Characters"), "Title")
    gone = 0
    for r in S:
        t, i = r.get("Title"), ni(r.get("Issue"))
        if t and not owned(t, i):
            gone += 1
            add(tab="Cover Characters", title=t, issue=i, year="", box="", finding="in the older snapshot, gone from the inventory" + (" - fills a hole" if hole(t, i) else ""),
                signal="strong" if hole(t, i) else "medium", detail=f"vol {r.get('Volume') or '?'}")
    # Fandom Title Overrides
    _, F = rows_of(tab("🔁 Fandom Title Overrides"), "Old Title")
    for r in F:
        new_t, old_t, i = r.get("New Title"), r.get("Old Title"), ni(r.get("New Issue #") or r.get("Issue #"))
        same = [x for x in have.get(nt(new_t), []) if x[0] == i]
        if len(same) > 1 and len({str(x[2].get("Box #")) for x in same}) == 1:
            add(tab="Fandom Title Overrides", title=new_t, issue=i, year=yr(r.get("Year")), box=r.get("Box #") or "", finding=f"rename from '{old_t}' left {len(same)} rows of the same book in one box (forced duplicate?)",
                signal="medium", detail=str(r.get("Fandom link") or "")[:120])
        if hole(old_t, ni(r.get("Issue #"))) and nt(old_t) != nt(new_t):
            add(tab="Fandom Title Overrides", title=old_t, issue=ni(r.get("Issue #")), year=yr(r.get("Year")), box=r.get("Box #") or "", finding=f"renamed to '{new_t}' and left a hole in '{old_t}'",
                signal="medium", detail="")
    # Data Integrity Log
    _, L = rows_of(tab("📝 Data Integrity Log"), "label")
    drops = [r for r in L if re.fullmatch(r"-\d+", str(r.get("delta") or "").strip())]
    for r in drops:
        add(tab="Data Integrity Log", title=r.get("label"), issue="", year="", box="", finding=f"row count {r.get('before')} -> {r.get('after')} ({r.get('delta')})", signal="info", detail=str(r.get("ts")))
    # ---- within-box duplicates (Robert Dec 12): same Title + Issue + Volume + Year twice in ONE box (CC boxes skipped)
    grp = collections.defaultdict(list)
    for r in INV:
        b = str(r.get("Box #") or "").strip()
        if not b or b.startswith("CC") or b.startswith("UNKNOWN"):
            continue
        grp[(nt(r.get("Title")), ni(r.get("Issue #")), str(r.get("Volume") or "1"), yr(r.get("Year")), b)].append(r)
    vols = collections.defaultdict(lambda: collections.defaultdict(set))     # title -> vol -> issues
    for r in INV:
        vols[nt(r.get("Title"))][str(r.get("Volume") or "1")].add(ni(r.get("Issue #")))
    for (t, i, v, y, b), rs in grp.items():
        if len(rs) < 2:
            continue
        own = vols[t][v]
        try: n = int(float(i))
        except ValueError: n = None
        why, sig = [], "medium"
        miss = [str(k) for k in (n - 1, n + 1) if n is not None and k > 0 and str(k) not in own]
        if miss and (str(n - 2) in own or str(n + 2) in own):
            why.append(f"run is missing #{'/#'.join(miss)} - one copy may be that issue (typo)"); sig = "strong"
        for v2, iss in vols[t].items():
            if v2 != v and n is not None and i not in iss and any(str(k) in iss for k in (n - 1, n + 1)):
                why.append(f"Vol {v2} of this title has #{n - 1}/#{n + 1} but no #{i} - one copy may be Vol {v2}"); sig = "strong"
        es = sorted(int(r.get("#")) for r in rs if str(r.get("#") or "").isdigit())
        conds = {str(r.get("Condition") or "").strip() for r in rs}
        signed = {str(r.get("Signed?") or "").strip().upper() for r in rs}
        if len(es) >= 2 and es[-1] - es[0] == 1:
            why.append("typed back to back (entries %s) - double entry?" % "/".join(map(str, es)))
        if len(signed) > 1 or len(conds - {"", "VG/Fine (5.0)"}) > 1:
            why.append("different condition / signature - probably 2 real copies"); sig = "info" if sig == "medium" else sig
        if any("Verify Duplicate" in str(v_) for r in rs for v_ in r.values() if v_):
            why.append("already flagged ⚠ Verify Duplicate")
        add(tab="Within-box duplicates", title=rs[0].get("Title"), issue=i, year=y, box=b, finding=f"{len(rs)} rows of the same book in Box {b}",
            signal=sig, detail=" | ".join(why) or "no other clue - count the copies")
    # box summary vs inventory
    _, B = rows_of(tab("Box Summary"), "Box #")
    cnt = collections.Counter(str(r.get("Box #") or "").strip() for r in INV)
    for r in B:
        b = str(r.get("Box #") or "").strip(); n = r.get("Comics")
        if b and isinstance(n, (int, float)) and int(n) != cnt.get(b, 0):
            add(tab="Box Summary", title=f"Box {b}", issue="", year="", box=b, finding=f"summary says {int(n)} books, inventory has {cnt.get(b, 0)}", signal="info", detail="")

    with open(OUT, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["tab", "signal", "title", "issue", "year", "box", "finding", "detail"]); w.writeheader()
        for x in sorted(out, key=lambda x: (["strong", "medium", "info", "ok", "none"].index(x["signal"]), x["tab"], str(x["title"]))):
            w.writerow({k: x.get(k, "") for k in w.fieldnames})
    c = collections.Counter((x["tab"], x["signal"]) for x in out)
    print(f"inventory rows: {len(INV):,}")
    for t in ("Within-box duplicates", "Purged", "Duplicates", "Pulled Covers Catalog", "Cover Box 2 Catalog", "Cover Box 3 Catalog", "Cover Characters", "Fandom Title Overrides", "Data Integrity Log", "Box Summary"):
        parts = {s: c[(t, s)] for s in ("strong", "medium", "info", "ok", "none") if c[(t, s)]}
        if parts: print(f"  {t:24} {parts}")
    print(f"written: {os.path.basename(OUT)}")


if __name__ == "__main__":
    main(sys.argv[1])
