#!/usr/bin/env python3
"""brb_review_edits.py — review & apply comic edits exported from the site's
"Edit Comic" page (Cleanup section). Each export is a comic_edit_*.json file:

    {
      "type": "comic-edit",
      "match":   {"Title": ..., "Issue": ..., "Volume": ..., "Box": ..., "Signed_By": ...},
      "delete":  false,
      "changes": {"Value_NM": "$120", "Cover_Artist": "Jim Lee", ...}
    }

Field edits are ordinary data work (creator credits included) — applied freely.
"Credits" confirmation in CLAUDE.md is about AI/compute spend, NOT this.

It matches each edit to ONE inventory row by Title+Issue+Volume+Box (+Signed By
as a tiebreak for intended duplicates), prints a diff, and:

    python3 brb_review_edits.py            # dry run — show every edit + diff
    python3 brb_review_edits.py --apply    # write changes / delete rows -> new dated xlsx

Non-destructive: --apply writes a NEW dated workbook, never the source. Deletions
need the row to match exactly or they're skipped and reported. Consumed edit
files are moved to processed_exports/ so they never re-apply. Bundled into
brb_all.py as its edit-review step.
"""
import argparse, glob, os, re, json, datetime, openpyxl

ROOT = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(ROOT, "attached_assets")
DOWNLOADS = os.path.expanduser("~/Downloads")
INV = "✅ Clean Inventory"

# data3 field key -> xlsx column header
COLMAP = {
    "Title": "Title", "Issue": "Issue #", "Volume": "Volume", "Year": "Year",
    "Publisher": "Publisher", "Imprint": "Imprint", "Box": "Box #",
    "Condition": "Condition", "Signed": "Signed?", "Signed_By": "Signed By",
    "Value_NM": "Est. Raw Value (NM) $", "Cover_Price": "Cover Price",
    "Pub_Date": "Publication Date", "Date_Added": "Date Added", "Era": "Era",
    "Category": "Whatnot Category", "Key": "Key Issue?",
    "Key_Reason": "Key Issue — Why", "First_App": "1st Appearances",
    "Writer": "Writer(s)", "Artist": "Artist(s)", "Cover_Artist": "Cover Artist",
    "Seller_Notes": "Seller Notes / Variants / Caveats",
    # Nov 23: editable from the Edit page too (JLA #1 still carried Last Laugh text here)
    "Arc": "Arc / Story", "Story_Pitch": "Whatnot Story Pitch", "Content": "Content / Solicitation Notes",
}


def nt(t):
    # Dec 30 (QA phase 2): the shared key - brb_keys.title_key ("&" = and, "The" / dashes / punctuation ignored)
    from brb_keys import title_key
    return title_key(t)


def ni(i):
    # NOTE: use "is None", not "or", so a #0 issue (integer 0, which is falsy)
    # normalizes to "0" and matches instead of silently becoming "".
    return re.sub(r"\.0$", "", str(i if i is not None else "").replace("#", "").strip())


def nv(v):
    return re.sub(r"\.0$", "", str(v if v is not None else "").strip())


def _fn_key(f):
    m = re.search(r"_(\d{2})(\d{2})_(\d{2})(\d{2})", os.path.basename(f))
    if m:
        dd, mm, hh, mi = (int(x) for x in m.groups())
        return (1, __import__("brb_stamp").year(mm, f), mm, dd, hh, mi, os.path.getmtime(f))
    return (0, 0, 0, 0, 0, 0, os.path.getmtime(f))


def newest_xlsx():
    m = [f for f in glob.glob(os.path.join(ASSETS, "comics_inventory_*.xlsx"))
         if " copy" not in f and not os.path.basename(f).startswith("~$")]
    return max(m, key=_fn_key) if m else None


def find_edits():
    """Edit exports from ~/Downloads and the repo root, oldest first so a later
    edit to the same book wins. Single-edit files (comic_edit_*.json, from the
    Edit Comic page) and batch files (comic_edits_batch_*.json, from the
    Condition Entry page) are both picked up."""
    pats = ("comic_edit_*.json", "comic_edits_batch_*.json")
    files = []
    for p in pats:
        files += glob.glob(os.path.join(DOWNLOADS, p)) + glob.glob(os.path.join(ROOT, p))
    return sorted(set(files), key=os.path.getmtime)


def archive(path):
    dest_dir = os.path.join(ROOT, "processed_exports")
    os.makedirs(dest_dir, exist_ok=True)
    dest = os.path.join(dest_dir, f"{datetime.datetime.now():%Y%m%d_%H%M%S}_{os.path.basename(path)}")
    try:
        os.replace(path, dest)
        print(f"  consumed -> processed_exports/{os.path.basename(dest)}")
    except OSError as e:
        print(f"  (could not archive {os.path.basename(path)}: {e})")


def build_index(ws, H):
    """One pass over the sheet → {(title,issue,vol,box): [rows]} plus per-row
    signer, so each edit is an O(1) lookup instead of a full-sheet scan. A batch
    of thousands of edits would be O(edits × rows) otherwise."""
    def ci(n):
        return H.index(n) + 1 if n in H else None
    cT, cI, cV, cB, cS = (ci(COLMAP[k]) for k in ("Title", "Issue", "Volume", "Box", "Signed_By"))
    cEntry = ci("#")   # stable row id — lets an edit target ONE specific row
    idx, signer, entry_idx = {}, {}, {}
    for r in range(2, ws.max_row + 1):
        vol = (nv(ws.cell(r, cV).value) or "1") if cV else "1"
        key = (nt(ws.cell(r, cT).value) if cT else "",
               ni(ws.cell(r, cI).value) if cI else "",
               vol,
               nv(ws.cell(r, cB).value) if cB else "")
        idx.setdefault(key, []).append(r)
        if cS:
            signer[r] = nv(ws.cell(r, cS).value)
        if cEntry:
            ev = ws.cell(r, cEntry).value
            if ev is not None and str(ev).strip():
                entry_idx[str(ev).strip()] = r
    return idx, signer, entry_idx


def match_rows(index, signer, entry_idx, m):
    """Rows matching an edit's identity via the prebuilt index. An exact Entry id
    (the stable '#' column) targets exactly ONE row — the only safe way to act on
    one of two byte-identical duplicate rows, which Title+Issue+Volume+Box can't
    tell apart. Otherwise: Title+Issue+Volume+Box, narrowed by Signed By on a tie."""
    if m.get("Entry") not in (None, ""):
        r = entry_idx.get(str(m["Entry"]).strip())
        return [r] if r else []
    want = (nt(m.get("Title")), ni(m.get("Issue")), nv(m.get("Volume") or "1"), nv(m.get("Box")))
    hits = list(index.get(want, []))
    if len(hits) > 1 and m.get("Signed_By"):
        narrowed = [r for r in hits if signer.get(r) == nv(m.get("Signed_By"))]
        if narrowed:
            hits = narrowed
    return hits


SLAB_DIR = os.path.join(ROOT, "artifacts/comics-inventory/public/slabbed")
SLAB_JSON = os.path.join(ROOT, "artifacts/comics-inventory/src/data/slab_photos_extra.json")


def save_slab(item, m, apply):
    """Dec 19 ("To slab" page): store the slab photo (a shrunk JPEG sent as a data URL, or an image link) and list it in
    slab_photos_extra.json, which the app merges into its slab photos. One record per book (title+issue+year+box);
    a newer save replaces it. Returns True when something was (or would be) written."""
    import base64, hashlib
    sl = item.get("slab") or {}
    img, url = sl.get("image") or "", (sl.get("image_url") or "").strip()
    if not img and not url:
        return False
    title, issue = str(m.get("Title") or "").strip(), ni(m.get("Issue"))
    rec = {k: str(v).strip() for k, v in (("title", title), ("issue", issue), ("grade", sl.get("grade", "")), ("year", sl.get("year", "")),
           ("box", sl.get("box", "")), ("label", sl.get("label", "")), ("signed", sl.get("signed", "")), ("cert", sl.get("cert", "")),
           ("pages", sl.get("pages", "")), ("notes", sl.get("notes", ""))) if str(v or "").strip()}
    if img:
        mm = re.match(r"^data:image/(jpeg|jpg|png|webp);base64,(.+)$", img, re.S)
        if not mm:
            print(f"    ✗ slab photo for {title} #{issue}: not an image - SKIPPED"); return False
        data = base64.b64decode(mm.group(2))
        if len(data) > 4_000_000:
            print(f"    ✗ slab photo for {title} #{issue}: {len(data)//1000} KB is too big - SKIPPED"); return False
        ext = "jpg" if mm.group(1) in ("jpeg", "jpg") else mm.group(1)
        rec["file"] = f"slab-{re.sub(r'[^a-z0-9]+', '-', title.lower()).strip('-')[:40]}-{issue}-{hashlib.sha1(data).hexdigest()[:8]}.{ext}"
    else:
        if not re.match(r"^https?://\S+$", url):
            print(f"    ✗ slab image link for {title} #{issue} is not a link - SKIPPED"); return False
        rec["file"] = url
    cur = json.load(open(SLAB_JSON)) if os.path.exists(SLAB_JSON) else []
    same = lambda x: (nt(x.get("title")), ni(x.get("issue")), x.get("year", ""), x.get("box", "").upper()) == \
        (nt(rec["title"]), rec["issue"], rec.get("year", ""), rec.get("box", "").upper())
    if any(same(x) and x == rec for x in cur):
        return False                                          # already on file - a second run writes nothing
    print(f"    🛡 slab: {title} #{issue} CGC {rec.get('grade', '?')} -> {rec['file'] if not img else 'public/slabbed/' + rec['file']}")
    if apply:
        if img:
            os.makedirs(SLAB_DIR, exist_ok=True)
            open(os.path.join(SLAB_DIR, rec["file"]), "wb").write(data)
        cur = [x for x in cur if not same(x)] + [rec]
        os.makedirs(os.path.dirname(SLAB_JSON), exist_ok=True)
        json.dump(cur, open(SLAB_JSON, "w"), indent=1, ensure_ascii=False)
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()

    edits = find_edits()
    if not edits:
        print("No comic_edit_*.json in ~/Downloads or repo root — nothing to review.")
        return

    src = newest_xlsx()
    if not src:
        raise SystemExit("no attached_assets/comics_inventory_*.xlsx found")
    wb = openpyxl.load_workbook(src)
    ws = [w for w in wb.worksheets if w.title.startswith(INV)][-1]
    H = [str(c.value).strip() if c.value is not None else "" for c in ws[1]]

    def ci(n):
        return H.index(n) + 1 if n in H else None

    index, signer, entry_idx = build_index(ws, H)
    n_edit = n_del = n_skip = 0
    n_slab = [0]
    del_rows = []  # collect row numbers to delete, apply after field edits

    for path in edits:
        try:
            payload = json.load(open(path))
        except Exception as e:
            print(f"\n✗ {os.path.basename(path)}: unreadable ({e})"); n_skip += 1; continue
        # One file may hold a single edit or a batch of them (Condition Entry).
        if payload.get("type") == "comic-edit-batch":
            items = payload.get("edits", [])
        elif payload.get("type") == "comic-edit":
            items = [payload]
        else:
            print(f"\n✗ {os.path.basename(path)}: not a comic-edit file"); n_skip += 1; continue

        # fill_only (file- or edit-level): only write into a BLANK cell, never
        # overwrite an existing value — so a bulk condition sweep can't clobber a
        # grade you entered by hand since this export was made.
        file_fill_only = bool(payload.get("fill_only"))

        print(f"\n• {os.path.basename(path)} — {len(items)} edit(s)")
        file_applied = file_unmatched = 0
        for payload_i in items:
            m = payload_i.get("match", {})
            label = f'{m.get("Title")} #{m.get("Issue")} (Vol {m.get("Volume") or "1"}, Box {m.get("Box")})'
            rows = match_rows(index, signer, entry_idx, m)
            if len(rows) == 0:
                print(f"    ✗ {label}: no matching row — SKIPPED"); n_skip += 1; file_unmatched += 1; continue

            if payload_i.get("delete"):
                # Deleting the wrong copy is unrecoverable, so a delete must match ONE row.
                if len(rows) > 1:
                    print(f"    ✗ {label}: {len(rows)} rows match — DELETE SKIPPED (add Signed By)"); n_skip += 1; continue
                r = rows[0]
                print(f"    🗑  DELETE {label} (row {r})")
                del_rows.append(r); n_del += 1; file_applied += 1
                continue

            # A field fill applies to EVERY matching row: duplicate copies of the
            # same book (same title/issue/vol/box) all take the same value, so
            # there is nothing to disambiguate — not a skip.
            changes = payload_i.get("changes", {})
            before = payload_i.get("before") or {}       # Dec 9: values at edit time (newer exports carry them)
            fill_only = file_fill_only or bool(payload_i.get("fill_only"))
            applied = 0
            for r in rows:
                for fk, newv in changes.items():
                    if isinstance(newv, str):
                        newv = newv.strip()          # ' Declan Shalvey' -> 'Declan Shalvey'
                    col = COLMAP.get(fk)
                    c = ci(col) if col else None
                    if not c:
                        print(f"    (skip unknown field {fk})"); continue
                    old = nv(ws.cell(r, c).value)
                    if nv(newv) == old:
                        continue
                    if fk in before and nv(before[fk]) != old:
                        print(f"    ↷ {label} · {fk}: sheet now {old!r} (was {before[fk]!r} when you edited) - newer data kept, edit skipped")
                        continue
                    if fill_only and old:
                        print(f"    ↷ {label} · {fk}: keeps {old!r} (fill-only, not overwritten)")
                        continue
                    tag = f" (copy row {r})" if len(rows) > 1 else ""
                    print(f"    {label}{tag} · {fk}: {old!r} -> {newv!r}")
                    if args.apply:
                        ws.cell(r, c, newv)
                    applied += 1
            if payload_i.get("slab") and not payload_i.get("delete"):
                if save_slab(payload_i, m, args.apply):            # Dec 19: the "To slab" page
                    applied += 1; n_slab[0] += 1
            if applied == 0:
                print(f"    ({label}: no effective change)")
            else:
                n_edit += applied; file_applied += 1

        # Dec 18: a file whose edits are all applied or superseded ("no effective change") was never archived, so the same
        # 4 files were re-read every run. Retire it once nothing in it is still waiting for its row to appear.
        if args.apply and (file_applied or not file_unmatched):
            archive(path)

    if args.apply:
        from brb_guard import check
        check("review_edits", {"rows deleted": len(set(del_rows)), "fields changed": n_edit, "slab photos": n_slab[0]})
    # delete rows last, bottom-up so indices stay valid
    if args.apply and del_rows:
        for r in sorted(set(del_rows), reverse=True):
            ws.delete_rows(r, 1)

    print(f"\n{'APPLIED' if args.apply else 'WOULD APPLY'}: "
          f"{n_edit} field change(s), {n_del} deletion(s), {n_skip} skipped.")
    if not args.apply:
        print("Dry run — re-run with --apply to write a new xlsx.")
        return
    if n_edit == 0 and n_del == 0:
        print("Nothing applied — no new workbook written.")
        return
    out = os.path.join(ASSETS, f"comics_inventory_{datetime.datetime.now():%d%m_%H%M}.xlsx")
    wb.save(out)
    print("SAVED:", os.path.basename(out))
    print("Next: python3 brb.py --commit apply-comic-edits --yes   (or let brb_all deploy)")


if __name__ == "__main__":
    main()
