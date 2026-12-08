#!/usr/bin/env python3
"""brb_ebay_volume_reprice.py -- eBay prices per VOLUME for the copies the Title + Issue pull got wrong (Dec 7).

ebay_pricing_results.json is keyed Title + Issue and was searched with ONE copy's year, so a copy of another volume
(Hulk #1 2014 vs the 2008 comps) has no comps of its own. This re-searches eBay for exactly those copies - one search
per Title + Issue + YEAR - and only counts a sold listing whose title carries a year within 1 of the copy's year
(listings without a year can't be told apart between volumes, so they are skipped). Results go to
ebay_volume_prices.json (keyed "Title|||Issue|||Year"); the shared file is never touched.

Which copies: the same set brb_ebay_volume_repair.py repaired - a result exists for the Title + Issue and the copy's
Year is 2+ off that result's year (Dec 7: 185 copies).

Write: REPORT ONLY unless --apply. A NEW dated xlsx, eBay columns only, rows matched by Title + Issue + Year.
Held back (listed, not written): fewer than 3 clean year-matched sales; big rises (> 3x and +$50 over the copy's
current price) unless --include-rises. Guarded (brb_guard "ebay_write"), verified, idempotent.
Needs EBAY_APP_ID / EBAY_CERT_ID (~/.zshrc). Searches are cached 7 days (--refresh re-searches).

    python3 brb_ebay_volume_reprice.py            # search + report
    python3 brb_ebay_volume_reprice.py --apply    # write the confident ones
"""
import argparse, datetime, json, os, re, sys, time

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
from brb_apply_arcs import newest_xlsx, ni, INV            # noqa: E402
from brb_ebay_write import COLS, FETCHED, LOG_TAB, num      # noqa: E402

OUT = os.path.join(ROOT, "ebay_volume_prices.json")
FAKE = os.environ.get("BRB_EBAY_FAKE")                      # tests: a JSON {query: [[title, price], ...]}


def yr(x):
    m = re.match(r"\s*(\d{4})", str(x or ""))
    return int(m.group(1)) if m else None


def listings(title, issue, year, token):
    """[(listing title, price)] for the query '<title> #<issue> comic <year>'."""
    import brb_ebay_pricing as P
    q = f"{title} #{P.issue_query_str(issue)} comic {year}"
    if FAKE:
        return [tuple(x) for x in json.load(open(FAKE)).get(q, [])], None
    import requests
    a = lambda s: str(s).encode("ascii", "ignore").decode("ascii").strip()
    try:
        r = requests.get(P.EBAY_API_URL, timeout=15, headers={"Authorization": f"Bearer {token}", "X-EBAY-C-MARKETPLACE-ID": "EBAY_US"},
                         params={"q": a(q), "limit": 100, "fieldgroups": "MATCHING_ITEMS",
                                 "filter": "buyingOptions:{FIXED_PRICE},conditions:{USED|LIKE_NEW|VERY_GOOD|GOOD},soldItems:true"})
        if r.status_code != 200:
            return [], f"http_{r.status_code}"
        out = []
        for it in r.json().get("itemSummaries", []):
            try:
                out.append((it.get("title", ""), float(it.get("price", {}).get("value", 0))))
            except (TypeError, ValueError):
                pass
        return out, None
    except Exception as e:  # noqa: BLE001
        return [], str(e)


def year_matched(items, issue, year):
    """Prices of listings that are this issue (comp_title_ok) AND name a year within 1 of the copy's."""
    import brb_ebay_pricing as P
    iss = P.issue_query_str(issue)
    keep = []
    for t, p in items:
        ys = P._years_in(t or "")
        if p > 0 and ys and min(abs(y - year) for y in ys) <= 1 and P.comp_title_ok(t, iss, year):
            keep.append(p)
        if len(keep) >= 10:
            break
    return keep


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--include-rises", action="store_true")
    ap.add_argument("--refresh", action="store_true", help="re-search even when a search is under 7 days old")
    ap.add_argument("--results", default=os.path.join(ROOT, "ebay_pricing_results.json"))
    ap.add_argument("--copies", default="", help='also price these, e.g. "Transformers|30|2026;Hulk|1|2014" (Title|Issue|Year)')
    a = ap.parse_args()
    extra = {tuple(x.strip() for x in c.split("|")) for c in a.copies.split(";") if c.count("|") == 2}

    from brb_runlock import wait_for_turn
    wait_for_turn()
    import openpyxl
    import brb_ebay_pricing as P

    res = {}
    for k, v in json.load(open(a.results)).items():
        if "|||" in k and isinstance(v, dict) and yr(v.get("year")):
            t, _, i = k.partition("|||")
            res[(t.strip(), ni(i))] = yr(v.get("year"))

    src = newest_xlsx()
    wb = openpyxl.load_workbook(src)
    ws = [w for w in wb.worksheets if w.title.startswith(INV)][-1]
    H = [str(c.value).strip() if c.value is not None else "" for c in ws[1]]
    ci = lambda n: H.index(n) + 1 if n in H else None
    cT, cI, cY, cP = ci("Title"), ci("Issue #"), ci("Year"), ci("Publisher")
    groups = {}                                   # (title, issue, year) -> rows
    for r in range(2, ws.max_row + 1):
        key = (str(ws.cell(r, cT).value or "").strip(), ni(ws.cell(r, cI).value))
        ry, y = res.get(key), yr(ws.cell(r, cY).value)
        if (ry and y and abs(y - ry) >= 2) or (key[0], key[1], str(y)) in extra:
            groups.setdefault((*key, y), []).append(r)
    print(f"SOURCE: {os.path.basename(src)}   copies of another volume than the shared comps: "
          f"{sum(len(v) for v in groups.values())} in {len(groups)} Title + Issue + Year searches")

    cache = json.load(open(OUT)) if os.path.exists(OUT) else {}
    now = datetime.datetime.now()
    token = None if FAKE else P._get_oauth_token()
    if not FAKE and not token:
        sys.exit("ERROR: no eBay token - check EBAY_APP_ID / EBAY_CERT_ID in ~/.zshrc (source ~/.zshrc)")
    errs = 0
    for n, (t, i, y) in enumerate(sorted(groups), 1):
        k = f"{t}|||{i}|||{y}"
        old = cache.get(k)
        if old and not a.refresh and (now - datetime.datetime.fromisoformat(old["fetched_at"])).days < 7:
            continue
        items, err = listings(t, i, y, token)
        if err:
            errs += 1; print(f"  ! {t} #{i} ({y}): {err}"); continue
        prices = year_matched(items, i, y)
        st = P.compute_stats(prices) if prices else None
        cache[k] = {"title": t, "issue": i, "year": y, "fetched_at": now.isoformat(timespec="seconds"),
                    "seen": len(items), **({"median": st["median"], "avg": st["avg_price"], "low": st["low"],
                                            "high": st["high"], "count": st["count"]} if st else {"count": 0})}
        if n % 20 == 0:
            json.dump(cache, open(OUT, "w"), indent=0); print(f"  ...{n}/{len(groups)}", flush=True)
        if not FAKE:
            time.sleep(0.6)
    json.dump(cache, open(OUT, "w"), indent=0)

    plan, low, rises = [], [], []
    for (t, i, y), rows in groups.items():
        v = cache.get(f"{t}|||{i}|||{y}")
        if not v:
            continue
        if int(v.get("count") or 0) < 3:
            low.append((t, i, y, v.get("count") or 0)); continue
        new = float(v["median"])
        cur = num(ws.cell(rows[0], ci(COLS["median"])).value)
        if cur and new > 3 * cur and new - cur > 50 and not a.include_rises and (t, i, str(y)) not in extra:
            rises.append((t, i, y, cur, new, v["count"])); continue
        vals = {COLS["median"]: round(new, 2), COLS["avg"]: round(float(v["avg"]), 2), COLS["low"]: round(float(v["low"]), 2),
                COLS["high"]: round(float(v["high"]), 2), COLS["count"]: int(v["count"])}
        for r in rows:
            sets = {c: x for c, x in vals.items() if num(ws.cell(r, ci(c)).value) != x}
            if sets:
                if ci(FETCHED):
                    sets[FETCHED] = v["fetched_at"][:10]
                plan.append((r, t, i, y, cur, new, sets))

    print(f"  priced per volume  : {len({(p[1], p[2], p[3]) for p in plan})} searches -> {len(plan)} copies"
          f"   held: under 3 year-matched sales {len(low)}, big rises {len(rises)}   errors {errs}")
    for r, t, i, y, cur, new, _ in sorted(plan, key=lambda p: p[1])[:30]:
        print(f"    {t[:32]:<33} #{i:<6} {y}  ${cur or 0:>7.2f} -> ${new:>7.2f}")
    if rises:
        print("\n  HELD - big rises (check; --include-rises writes them):")
        for t, i, y, cur, new, c in rises[:15]:
            print(f"    {t[:32]:<33} #{i:<6} {y}  ${cur or 0:>7.2f} -> ${new:>7.2f}  ({c} sales)")
    if low:
        print(f"\n  HELD - fewer than 3 year-matched sales: {len(low)} (they keep the price they have now), e.g. "
              + ", ".join(f"{t} #{i} ({y})" for t, i, y, _ in low[:6]))
    if not a.apply:
        print("\nREPORT ONLY - nothing written. Re-run with --apply."); return
    if not plan:
        print("nothing to write"); return
    from brb_guard import check
    check("ebay_write", {"books repriced": len(plan)})
    maxc = ws.max_column
    keep = {r: list(v) for r, v in enumerate(ws.iter_rows(min_row=2, max_col=maxc, values_only=True), 2)}
    n_before, setcells = ws.max_row, set()
    for r, *_, sets in plan:
        for c, x in sets.items():
            ws.cell(r, ci(c)).value = x; setcells.add((r, ci(c)))
    if ws.max_row != n_before:
        sys.exit("ABORTED: row count changed - nothing written")
    for r, row in enumerate(ws.iter_rows(min_row=2, max_row=ws.max_row, max_col=maxc, values_only=True), 2):
        for c, (v, nv) in enumerate(zip(keep[r], row), 1):
            if (r, c) not in setcells and nv != v:
                sys.exit(f"ABORTED: row {r} col {c} changed unexpectedly - nothing written")
    stamp = datetime.datetime.now().strftime("%d%m_%H%M")
    if LOG_TAB in wb.sheetnames:
        wb[LOG_TAB].append([stamp, "eBay per-volume re-price",
                            f"{len(plan)} copies priced from comps of their own year (title must name a year within 1); "
                            f"{len(low)} thin and {len(rises)} big rises held. Confirmed by Robert."])
    out = os.path.join(ROOT, "attached_assets", f"comics_inventory_{stamp}.xlsx")
    wb.save(out)
    print(f"\nverified: only eBay columns changed.  WROTE: {os.path.basename(out)}")
    print('Next: python3 brb.py --commit "eBay per-volume re-price" --yes')


if __name__ == "__main__":
    main()
