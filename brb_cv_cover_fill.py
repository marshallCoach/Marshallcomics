#!/usr/bin/env python3
"""brb_cv_cover_fill.py - fill MISSING covers from Comic Vine with the Dec 23 matcher (Dec 24).

Why: brb_cv_covers.py goes through the old api-server proxy, which still picks a series by "start year near the book's
year" - the flaw that broke Comic Vine credits (Void Rivals #33 (2026) is in the 2023 volume). This uses
brb_cv_credits.resolve_volumes (exact name incl. dash / apostrophe spellings, started by year+1, long enough for the
issue, newest first) and keeps a cover only when that issue's own cover date is within a year of the book.

  python3 brb_cv_cover_fill.py                # REPORT ONLY: looks up every book with no cover, saves
                                              #   cv_cover_proposals.json (push it so Claude can review), writes nothing
  python3 brb_cv_cover_fill.py --apply        # writes the saved proposals into covers.json - no Comic Vine calls
  python3 brb_cv_cover_fill.py --limit 10     # first 10 books only (a quick look)

Skips: books that already have a cover, CC (cover box) copies and variant-labelled issues (the Cover A would be the
wrong image for a variant), issues that are not a number, and books a Fandom link owns (brb_lock).
Safety limit: brb_guard 'cv_cover_fill'. Needs COMIC_VINE_API_KEY (~/.zshrc).
"""
import argparse, glob, json, os, re, shutil, sys, time
ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
import brb_cv_credits as CV                                   # noqa: E402
COVERS = os.path.join(ROOT, "covers.json")
PUBLIC = os.path.join(ROOT, "artifacts/comics-inventory/public/covers.json")
PROPOSALS = os.path.join(ROOT, "cv_cover_proposals.json")


def has_cover(cov, t, i, v):
    return any((cov.get(k) or {}).get("url") for k in (f"{t}|||{i}|||{v}", f"{t}|||{i}", f"{t}|||#{i}"))


def issue_cover(vol_id, iss, year, vol_start=None):
    """(medium url, large url, cover year) for issue #iss of CV volume vol_id when its cover year fits, else None."""
    d = CV.cv("issues", filter=f"volume:{vol_id},issue_number:{iss}", field_list="id,issue_number,cover_date,store_date,image", limit=5)
    time.sleep(CV.DELAY)
    for res in d.get("results") or []:
        if CV.norm_issue(res.get("issue_number")) != CV.norm_issue(iss):
            continue
        cy = CV.year_of(res.get("cover_date") or res.get("store_date"))
        if year and cy and abs(cy - year) > 1:
            return ("wrong-era", cy)
        # Dec 24: an UNDATED issue proved nothing - Cyberforce (2013) took 1997-volume covers. Undated is kept only when
        # its series started within a year of the book.
        vs = CV._num(vol_start) if vol_start is not None else None
        if year and not cy and not (vs and abs(vs - year) <= 1):
            return ("wrong-era", vs)
        img = res.get("image") or {}
        med = img.get("medium_url") or img.get("original_url")
        if med and "blank" not in med:
            return (med, img.get("super_url") or img.get("original_url") or med, cy)
    return None


def books(ws):
    from brb_lock import row_locked
    H = [str(c.value or "").strip() for c in ws[1]]
    col = lambda n: H.index(n) + 1 if n in H else None
    cT, cI, cY, cV, cB = col("Title"), col("Issue #"), col("Year"), col("Volume"), col("Box #") or col("Box")
    cov = json.load(open(COVERS))
    out, seen = [], set()
    for r in range(2, ws.max_row + 1):
        t = str(ws.cell(r, cT).value or "").strip()
        i = CV.norm_issue(ws.cell(r, cI).value)
        v = str(ws.cell(r, cV).value or "").strip() or "1"
        v = v[:-2] if v.endswith(".0") else v
        b = str(ws.cell(r, cB).value or "").strip()
        y = CV.year_of(ws.cell(r, cY).value)
        if not t or not re.fullmatch(r"\d+(\.\d+)?", i or "") or re.fullmatch(r"CC\d+", b, re.I):
            continue
        if has_cover(cov, t, i, v) or (t, i, v) in seen or row_locked(ws, r):
            continue
        seen.add((t, i, v))
        out.append({"title": t, "issue": i, "vol": v, "year": y})
    return out


def lookup(todo, verbose=True):
    props, groups = [], {}
    for b in todo:
        groups.setdefault((b["title"], b["year"]), []).append(b)
    for n, ((t, y), bs) in enumerate(groups.items(), 1):
        need = max(int(float(b["issue"])) for b in bs) or None
        vols = CV.resolve_volumes(t, y, need)
        if verbose:
            print(f"  [{n}/{len(groups)}] {t!r} ({y}): {len(vols)} candidate volume(s)", flush=True)
        for b in bs:
            for vol in vols:
                hit = issue_cover(vol["id"], b["issue"], y, vol.get("start_year"))
                if not hit:
                    continue
                if hit[0] == "wrong-era":
                    if verbose:
                        print(f"      #{b['issue']}: volume {vol['id']} has it from {hit[1]} - wrong era, skipped", flush=True)
                    continue
                props.append({**b, "url": hit[0], "large": hit[1], "date": str(hit[2] or ""), "cv_volume": vol["id"],
                              "cv_name": vol.get("name"), "cv_start": vol.get("start_year")})
                if verbose:
                    print(f"      #{b['issue']} -> {vol.get('name')} ({vol.get('start_year')}) cover {hit[2]}", flush=True)
                break
    return props


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--limit", type=int, default=0)
    a = ap.parse_args()
    from brb_runlock import wait_for_turn
    wait_for_turn("brb_cv_cover_fill")
    if a.apply:
        from brb_guard import check
        props = json.load(open(PROPOSALS))["proposals"]
        cov = json.load(open(COVERS))
        todo = [p for p in props if not has_cover(cov, p["title"], p["issue"], p["vol"])]
        check("cv_cover_fill", {"covers added": len(todo)})
        for p in todo:
            cov[f"{p['title']}|||{p['issue']}|||{p['vol']}"] = {"url": p["url"], "large": p["large"], "date": p["date"],
                                                               "source": "comicvine-fill", "volume_id": p["cv_volume"]}
        json.dump(cov, open(COVERS, "w")); shutil.copy(COVERS, PUBLIC)
        print(f"Set {len(todo)} Comic Vine covers ({len(props) - len(todo)} already had one). Next brb_all deploys them.")
        return
    if not CV.KEY:
        sys.exit("ERROR: COMIC_VINE_API_KEY not set (source ~/.zshrc)")
    import openpyxl
    from brb_apply_arcs import _fn_key
    x = max([f for f in glob.glob(os.path.join(ROOT, "attached_assets/comics_inventory_*.xlsx")) if " copy" not in f], key=_fn_key)
    ws = next(w for w in openpyxl.load_workbook(x).worksheets if w.title.startswith("\u2705 Clean Inventory"))
    todo = books(ws)
    if a.limit:
        todo = todo[: a.limit]
    print(f"Sheet: {os.path.basename(x)}   books with no cover to look up: {len(todo)}", flush=True)
    props = lookup(todo)
    json.dump({"date": time.strftime("%Y-%m-%d"), "looked_up": len(todo), "proposals": props}, open(PROPOSALS, "w"), indent=1)
    print(f"\nWOULD set {len(props)}/{len(todo)} covers - REPORT ONLY, nothing written -> {os.path.basename(PROPOSALS)}")
    print("Push it for Claude:  git add cv_cover_proposals.json && git commit -m 'CV cover proposals [skip ci]' && git push")


if __name__ == "__main__":
    main()
