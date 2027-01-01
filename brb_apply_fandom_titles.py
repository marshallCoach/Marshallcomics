#!/usr/bin/env python3
"""brb_apply_fandom_titles.py — propose & apply Fandom-canonical title fixes.

Titles are the key covers/data hang off, so renames are review-gated through a
widget on the site:

  PROPOSE (default):
    Reads the 'fandom' resolutions in a Data Fix export, pulls each URL's
    canonical title, and where your sheet title differs writes the proposals to
        artifacts/comics-inventory/public/title_rename_proposals.json
    Commit that, then approve/reject each on the site's "Title Fixes" widget and
    Export your approvals.

  APPLY (--approved <approved.json> --apply):
    Applies ONLY the renames you approved, across every owned issue of each
    title, and re-points that book's covers.json keys so nothing orphans.
    Writes a NEW dated xlsx + covers.json.

    python3 brb_apply_fandom_titles.py --flags ~/Downloads/data-fixes-merged.json
    python3 brb.py --commit "title rename proposals" --yes          # publish for the widget
    # …approve on the site, Export…
    python3 brb_apply_fandom_titles.py --approved ~/Downloads/title-renames-approved.json --apply
    python3 brb.py --commit "Fandom title corrections" --yes

  AUTO (Dec 10, Robert: "Fandom should override the existing title" for the Fix mode sweep):
    Every 'fandom' link in the export (auto-spread ones included) renames that book's Title to the Fandom series
    name. An ISSUE link renames that book only (Title + Issue + Volume, every copy); a VOLUME link (..._Vol_N)
    renames the whole Title + Volume; an issue link wins over a volume link for its own issue. A book whose links name two different series is skipped and listed. Every override
    is written to the '🔁 Fandom Title Overrides' tab. Covers move to the new key (never overwriting one). Run it AFTER
    brb_all has applied the export (that step finds rows by their OLD title).
    python3 brb_apply_fandom_titles.py --auto                 # dry run: every rename it would make
    python3 brb_apply_fandom_titles.py --auto --apply         # guarded (brb_guard fandom_titles), new dated xlsx
"""
import argparse, datetime, glob, json, os, re, sys, urllib.parse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from collections import defaultdict

ROOT = os.path.dirname(os.path.abspath(__file__))
COVERS = os.path.join(ROOT, "covers.json")
PUBLIC = os.path.join(ROOT, "artifacts/comics-inventory/public/covers.json")
PROPOSALS = os.path.join(ROOT, "artifacts/comics-inventory/public/title_rename_proposals.json")


def ni(v):
    s = str(v or "").strip().lstrip("#")
    try:
        f = float(s); return str(int(f)) if f == int(f) else s
    except ValueError:
        return s


def nv(v):
    try:
        return str(int(float(str(v).strip())))
    except (ValueError, TypeError):
        return "1"


def canon_from_url(u):
    m = re.match(r"https?://[^/]+/wiki/(.+)", u or "")
    if not m:
        return None
    path = urllib.parse.unquote(m.group(1))
    vm = re.search(r"^(.*?)_Vol_\d+(?:_|$)", path)  # trailing issue optional
    return vm.group(1).replace("_", " ").strip() if vm else None


def _fn_key(f):
    # Prefer the DDMM_HHMM timestamp in the filename over mtime: a git checkout
    # can refresh a stale file's mtime and make it wrongly "newest".
    m = re.search(r"_(\d{2})(\d{2})_(\d{2})(\d{2})", os.path.basename(f))
    if m:
        dd, mm, hh, mi = (int(x) for x in m.groups())
        return (1, __import__("brb_stamp").year(mm, f), mm, dd, hh, mi, os.path.getmtime(f))
    return (0, 0, 0, 0, 0, 0, os.path.getmtime(f))


def newest_xlsx():
    m = [f for f in glob.glob(os.path.join(ROOT, "attached_assets/comics_inventory_*.xlsx"))
         if " copy" not in f and not os.path.basename(f).startswith("~$")]
    if not m:
        sys.exit("no attached_assets/comics_inventory_*.xlsx found")
    return max(m, key=_fn_key)


def open_sheet():
    import openpyxl
    src = newest_xlsx()
    wb = openpyxl.load_workbook(src)
    ws = next(w for w in wb.worksheets if w.title.startswith("✅ Clean Inventory"))
    H = [str(c.value).strip() if c.value is not None else "" for c in ws[1]]
    idx = {n: (H.index(n) + 1) for n in ("Title", "Issue #", "Volume", "Year") if n in H}
    return wb, ws, idx, src


def rows_by_title(ws, cT):
    m = defaultdict(list)
    for r in range(2, ws.max_row + 1):
        t = str(ws.cell(r, cT).value or "").strip()
        if t:
            m[t].append(r)
    return m


def propose(flags):
    path = flags or max(glob.glob(os.path.expanduser("~/Downloads/data-fixes*.json")) +
                        glob.glob("data-fixes*.json"), key=os.path.getmtime, default=None)
    if not path or not os.path.exists(path):
        sys.exit("no data-fixes export found — pass --flags <path>")
    recs = [r for r in json.load(open(path)) if r.get("kind") == "fandom"]

    renames, conflicts = {}, defaultdict(set)
    for r in recs:
        old = (r.get("title") or "").strip()
        canon = canon_from_url(r.get("value"))
        if not old or not canon or canon == old:
            continue
        if old in renames and renames[old] != canon:
            conflicts[old].add(canon); conflicts[old].add(renames[old]); continue
        renames[old] = canon

    _, ws, idx, src = open_sheet()
    rf = rows_by_title(ws, idx["Title"])
    props = []
    for old, new in sorted(renames.items()):
        rows = rf.get(old, [])
        if not rows:
            continue
        issues = sorted({ni(ws.cell(r, idx["Issue #"]).value) for r in rows},
                        key=lambda s: (len(s), s))
        props.append({"old": old, "new": new, "count": len(rows), "issues": issues[:12]})

    os.makedirs(os.path.dirname(PROPOSALS), exist_ok=True)
    json.dump(props, open(PROPOSALS, "w"), indent=0)
    print(f"Proposed title renames: {len(props)}   (from {os.path.basename(path)})")
    for p in props[:30]:
        print(f"  '{p['old']}'  ->  '{p['new']}'   ({p['count']} issues)")
    if len(props) > 30:
        print(f"  … and {len(props) - 30} more")
    if conflicts:
        print(f"\n⚠ {len(conflicts)} conflicting canonical(s) skipped — resolve by hand: {list(conflicts)[:5]}")
    print(f"\nWROTE: {os.path.relpath(PROPOSALS, ROOT)}")
    print("Next: python3 brb.py --commit \"title rename proposals\" --yes")
    print("Then approve on the site's Title Fixes widget, Export, and run --approved.")


def apply(approved_path):
    if not approved_path or not os.path.exists(approved_path):
        sys.exit("no approvals file — pass --approved <title-renames-approved.json>")
    data = json.load(open(approved_path))
    # accept [{old,new}] or {old:new}
    renames = {d["old"]: d["new"] for d in data} if isinstance(data, list) else dict(data)
    if not renames:
        sys.exit("no approved renames in that file")

    wb, ws, idx, src = open_sheet()
    rf = rows_by_title(ws, idx["Title"])
    cov = json.load(open(COVERS))
    retitled = recov = 0
    for old, new in renames.items():
        for r in rf.get(old, []):
            issue, vol = ni(ws.cell(r, idx["Issue #"]).value), nv(ws.cell(r, idx["Volume"]).value)
            ws.cell(r, idx["Title"], new); retitled += 1
            for suffix in (f"|||{issue}|||{vol}", f"|||#{issue}", f"|||{issue}"):
                ok, nk = old + suffix, new + suffix
                if ok in cov:
                    cov[nk] = cov.pop(ok); recov += 1

    out = os.path.join(ROOT, f"attached_assets/comics_inventory_{datetime.datetime.now():%d%m_%H%M}.xlsx")
    wb.save(out)
    json.dump(cov, open(COVERS, "w"))
    if os.path.exists(PUBLIC):
        json.dump(cov, open(PUBLIC, "w"))
    print(f"Approved renames applied: {len(renames)}")
    print(f"WROTE: {os.path.basename(out)}  — {retitled} rows retitled, {recov} cover keys re-pointed")
    print("Next: python3 brb.py --commit \"Fandom title corrections\" --yes")


VOL_ONLY = re.compile(r"/wiki/[^?#]+?_Vol_\d+/?(?:[?#].*)?$")   # a volume/series page - no issue at the end


SERIES_OF = re.compile(r"/wiki/([^?#]+?_Vol_\d+)")
NAMESPACE = re.compile(r"/wiki/(?:Category|File|Template|Special|User):", re.I)


def target(r):
    """(canon_title, issue_or_None, fandom_series 'X Vol N' or None, source) for one export record, or None (pure).
    * kind 'fandom' issue link  -> that issue;  volume link (..._Vol_N) -> the whole title + volume
    * Series card ('series-match', link:<url> / map!:<X Vol N>) -> the whole title + volume (the card IS a series
      answer, even when the pasted page is an issue of it) - and the series lookup moves to the new title
    Non-Fandom links (Comic Vine, Image) never rename."""
    v, prob = str(r.get("value") or ""), r.get("problem")
    if prob == "series-match":
        if NAMESPACE.search(v):
            return None                                  # Category:/File: pages are not comics (Dec 10)
        link_issue = None
        if v.startswith("link:"):
            m = SERIES_OF.search(v[5:])
            if not m or "fandom.com" not in v:
                return None
            series = urllib.parse.unquote(m.group(1)).replace("_", " ").strip()
            li = re.search(r"_Vol_\d+_([^?#/]+)", v)
            link_issue = ni(urllib.parse.unquote(li.group(1))) if li else None
        elif v.startswith("map!:") or v.startswith("map:"):
            series = v.split(":", 1)[1].strip()
        else:
            return None
        canon = re.sub(r"\s+Vol \d+$", "", series).strip()
        return (canon, None, series, "series", link_issue) if canon else None
    if r.get("kind") != "fandom" or "fandom.com" not in v or NAMESPACE.search(v):
        return None
    canon = canon_from_url(v)
    if not canon:
        return None
    return canon, (None if VOL_ONLY.search(v) else ni(r.get("issue"))), None, "link", None


REPRINT = re.compile(r"^\|\s*ReprintOf\d+\s*=\s*(.+?)\s*$", re.M)
ISSUE_PG = re.compile(r"^(.+) Vol (\d+) (\S+)$")


def collection_page(r):
    """The TPB / collection issue page an answer points at ('X TPB Vol 1 1'), or None (pure)."""
    v = str(r.get("value") or "")
    if v.startswith("map!:") or v.startswith("map:"):
        return v.split(":", 1)[1].strip() + " 1"
    m = re.search(r"/wiki/([^?#]+)", v.replace("link:", "", 1))
    return urllib.parse.unquote(m.group(1)).replace("_", " ").strip() if m else None


def reprints(text):
    """Single issues a collection page reprints: ['Deadpool Vol 3 8', 'Thunderbolts Vol 2 130', ...] (pure)."""
    return [x for x in REPRINT.findall(text or "") if ISSUE_PG.match(x)]


def _fit(title, series):
    w = lambda x: set(re.findall(r"[a-z0-9]+", str(x).lower())) - {"the", "of", "and", "a"}
    a, b = w(title), w(series)
    return len(a & b) / len(b) if b else 0


def plan(records, rows, tpb=None):
    """Pure (tested). records: export dicts; rows: [(row, title, issue, vol)].
    Robert, Dec 10: "if I give an issue use the issue, if I give a volume use the volume" - an issue link renames
    that book (Title + Issue + Volume, every copy); a volume link or a Series card renames the whole Title + Volume;
    an issue link wins for its own issue. TPB answers map each book to the single issue the TPB reprints.
    Dec 10 guards (second export): a Series card whose pasted ISSUE is none of your rows' issue numbers means the
    numbering differs - a one-book card takes the link's issue (+ volume) (Marvel Comics #1000 #1 -> Marvel Comics
    #1000; the title-only rename is kept as the fallback for the year check); a multi-book card is skipped. A
    sequel title ('Ultimate Avengers 2') never collapses onto the original (Fandom renumbers). '#N' in a title must
    agree with the final issue. Category pages never rename.
    -> (renames {key: (new, url, series)}, changes [(row, old, new, issue, vol, url, new_vol, new_issue, alt)],
        conflicts {key: {reasons}});  alt = (title, issue, vol) to try if the primary fails the year check."""
    from brb_apply_series_map import is_collection
    want, meta, tpbk, link_iss = defaultdict(set), {}, {}, {}
    for r in records:
        t = target(r) if isinstance(r, dict) else None
        old = (r.get("title") or "").strip() if isinstance(r, dict) else ""
        if not t or not old:
            continue
        canon, issue, series, _, li = t
        k = (old, issue, nv(r.get("vol") or "1"))
        if is_collection(canon):
            cp = collection_page(r)
            if tpb and cp in tpb and tpb[cp]:
                tpbk[k] = (tpb[cp], str(r.get("value") or "").replace("link:", "", 1))
            else:
                want[k].add(canon + " [collection - no reprint list]"); want[k].add("")
            continue
        if canon == old and not series:
            continue
        if re.search(r"\s\d+$", old) and not re.search(r"\s\d+$", canon):
            want[k].add(f"'{canon}' renumbers the sequel '{old}' on Fandom - check issue numbers by hand"); want[k].add("")
            continue
        want[k].add(canon); meta.setdefault(k, (str(r.get("value") or "").replace("link:", "", 1), series))
        if li:
            link_iss[k] = li
    renames, conflicts = {}, {}
    for k, names in want.items():
        if len(names) == 1:
            renames[k] = (next(iter(names)), *meta[k])
        else:
            conflicts[k] = {n for n in names if n}
    group = defaultdict(list)
    for row, t, i, v in rows:
        group[(t, v)].append(i)
    for k in list(renames):                              # Series card pasted with an issue none of your rows has
        old, issue, v = k
        li = link_iss.get(k)
        if issue is None and li and li not in group[(old, v)] and len(group[(old, v)]) > 1:
            conflicts[k] = {f"your card link is #{li}, none of your {len(group[(old, v)])} rows is #{li} - numbering differs"}
            del renames[k]
    changes = []
    for row, t, i, v in rows:
        k = (t, i, v) if (t, i, v) in renames else (t, None, v)
        hit = renames.get(k) if (t, i, v) not in conflicts else None
        if hit and hit[0] != t:
            new, url, series = hit
            nissue = nvol = alt = None
            li = link_iss.get(k)
            if k[1] is None and li and li != i and len(group[(t, v)]) == 1:
                nissue = li
                nvol = re.sub(r".* Vol (\d+)$", r"\1", series) if series and re.search(r" Vol \d+$", series) else None
                alt = (new, i, v)                        # title-only fallback (Tales of Suspense ... #98)
            tag = re.search(r"#(\d+)", t)
            if tag and tag.group(1) != (nissue or i):
                conflicts[(t, i, v)] = {f"'#{tag.group(1)}' is in the title but the issue would be #{nissue or i}"}
                continue
            changes.append((row, t, new, i, v, url, nvol, nissue, alt)); continue
        tp = tpbk.get((t, i, v)) or tpbk.get((t, None, v))
        if tp:
            same = [ISSUE_PG.match(x) for x in tp[0] if ISSUE_PG.match(x).group(3) == i]
            if len({(m.group(1), m.group(2)) for m in same}) > 1:      # omnibus: prefer the series named like yours
                same = [m for m in same if _fit(t, m.group(1)) >= 0.99]   # only a series your title fully names
                                                                        # (Lords of Empyre #1: 3 one-shots -> skip)
            if len({(m.group(1), m.group(2)) for m in same}) == 1:
                changes.append((row, t, same[0].group(1), i, v, tp[1], same[0].group(2), None, None))
            else:
                conflicts[(t, i, v)] = {f"TPB reprints {len(same)} issues numbered #{i}"}
    return renames, changes, conflicts


def lookup_carries(renames, changes, own_exists):
    """Pure (tested). Which Series-card renames need their series lookup moved to the new title.
    Dec 10: only when Fandom has NO page for '<new title> Vol <your volume> <issue>' - 100-Page Giant: Batman v2 #1
    is Batman Giant Vol 2 #1 (exists), so it must NOT be pointed at the Vol 1 link Robert pasted on the card;
    Black Panther Prelude v7 has no 'Marvel's Black Panther Prelude Vol 7' -> the lookup moves to Vol 1.
    own_exists(wiki, page) -> bool.  -> (carry [(new|||vol, series, wiki)], kept [(new, vol, series)])"""
    carry, kept = [], []
    for (old, issue, vol), (new, link, series) in renames.items():
        rows = [c for c in changes if c[1] == old and c[4] == vol and not c[6]]
        if not series or issue is not None or not rows:
            continue
        wiki = "DC" if "dc.fandom" in str(link) else "Marvel"
        if re.sub(r".* Vol (\d+)$", r"\1", series) == vol or own_exists(wiki, f"{new} Vol {vol} {rows[0][3]}"):
            kept.append((new, vol, series))
        else:
            carry.append((f"{new}|||{vol}", series, wiki))
    return carry, kept


def gate_pages(c, renames, carried):
    """(primary page, alt page or None, wiki) a change must fit on Fandom (pure)."""
    row, old, new, i, v, url, nvol, nissue, alt = c
    wiki = "DC" if "dc.fandom" in str(url) else "Marvel"
    hit = renames.get((old, i, v)) or renames.get((old, None, v))
    series = hit[2] if hit else None
    if series and not nvol and f"{new}|||{v}" in carried:
        prim = f"{series} {nissue or i}"
    else:
        prim = f"{new} Vol {nvol or v} {nissue or i}"
    return prim, (f"{alt[0]} Vol {alt[2]} {alt[1]}" if alt else None), wiki


def year_gate(changes, renames, carried, row_year, page_year):
    """Pure (tested). Dec 10: every rename must fit Fandom - the new title's issue page, when it exists, has to be
    within 1 year of the book's Year (Tales of Suspense: CA & IM #98 (1967) must not become Tales of Suspense #71,
    1965). A failing primary tries its title-only fallback. No page at all = kept, listed as unverified.
    page_year(wiki, page) -> int | None.  -> (kept, dropped [(change, why)], unverified [change])"""
    fits = lambda y, by: y is not None and by is not None and abs(y - by) <= 1
    kept, dropped, unver = [], [], []
    for c in changes:
        prim, altp, wiki = gate_pages(c, renames, carried)
        by, y = row_year.get(c[0]), page_year(wiki, prim)
        if fits(y, by):
            kept.append(c); continue
        ya = page_year(wiki, altp) if altp else None
        if altp and fits(ya, by):
            kept.append(c[:6] + (None, None, None)); continue       # title-only rename, issue/volume stay yours
        if y is None and (not altp or ya is None):
            kept.append(c); unver.append(c); continue
        dropped.append((c, f"Fandom '{prim}' is {y}" + (f", '{altp}' is {ya}" if altp else "") + f" - your book is {by}"))
    return kept, dropped, unver


ONCE = os.path.join(ROOT, "fandom_titles_auto_done.json")   # Dec 10: Robert - "JUST for this one time"


def export_name(p):
    """data-fixes-2026-12-10.json whether it sits in Downloads or archived as 20261210_143000_data-fixes-2026-12-10.json"""
    return re.sub(r"^\d{8}_\d{6}_", "", os.path.basename(str(p or "")))


def auto(flags, do_apply, again=False):
    # Dec 10: brb_all ARCHIVES the export to processed_exports/<stamp>_data-fixes-....json after applying it -
    # and this step runs after brb_all - so look there too (newest download wins; archiving keeps its mtime)
    cands = (glob.glob(os.path.expanduser("~/Downloads/data-fixes*.json")) + glob.glob(os.path.join(ROOT, "data-fixes*.json")) +
             glob.glob(os.path.join(ROOT, "processed_exports", "*_data-fixes*.json")))
    # Dec 10: brb_all archived TWO exports in one run (the sweep + a small data-fixes-relink-...json) and the newest
    # one won - the wrong file. Prefer the standard Data Fix / Fix mode export name (data-fixes-YYYY-MM-DD.json).
    std = [c for c in cands if re.fullmatch(r"data-fixes-\d{4}-\d{2}-\d{2}(?: ?\(\d+\))?\.json", export_name(c))]
    path = flags or max(std or cands, key=os.path.getmtime, default=None)
    if not path or not os.path.exists(path):
        sys.exit("no data-fixes export found - pass --flags <path>")
    if os.path.exists(ONCE) and not again:
        done = json.load(open(ONCE))
        if export_name(done.get("export")) != export_name(path):
            sys.exit(f"ONE-TIME override already used on {done.get('export')} ({done.get('at')}). Fandom no longer renames "
                     f"titles automatically - use the Title Fixes proposals. (--again only if Robert asks for another one-off.)")
    recs = json.load(open(path))
    wb, ws, idx, src = open_sheet()
    rows = [(r, str(ws.cell(r, idx["Title"]).value or "").strip(), ni(ws.cell(r, idx["Issue #"]).value),
             nv(ws.cell(r, idx["Volume"]).value)) for r in range(2, ws.max_row + 1)]
    # TPB / collection answers: read each collection page's reprint list (Fandom) so books map to the single issue
    from brb_apply_series_map import is_collection
    tpb = {}
    pages = {}
    for r in recs:
        t = target(r) if isinstance(r, dict) else None
        if t and is_collection(t[0]) and collection_page(r):
            pages[collection_page(r)] = "DC" if "dc.fandom" in str(r.get("value")) else "Marvel"
    if pages:
        import brb_mini_arcs as M
        for pg, wiki in pages.items():
            j = M.api(wiki, {"action": "query", "prop": "revisions", "rvprop": "content", "rvslots": "main", "redirects": "1", "titles": pg})
            ps = j.get("query", {}).get("pages", [])
            txt = (ps[0].get("revisions") or [{}])[0].get("slots", {}).get("main", {}).get("content", "") if ps else ""
            tpb[pg] = reprints(txt)
    renames, changes, conflicts = plan(recs, rows, tpb)
    exists_cache = {}

    def own_exists(wiki, page):
        if (wiki, page) not in exists_cache:
            import brb_mini_arcs as M
            q = M.api(wiki, {"action": "query", "titles": page, "redirects": "1"}).get("query", {})
            exists_cache[(wiki, page)] = any("missing" not in p for p in q.get("pages", []))
        return exists_cache[(wiki, page)]
    carry, kept = lookup_carries(renames, changes, own_exists)
    carried = {k for k, _, _ in carry}
    cY = idx.get("Year")
    row_year = {}
    for r, *_ in changes:
        m = re.match(r"\s*(\d{4})", str(ws.cell(r, cY).value or "")) if cY else None
        row_year[r] = int(m.group(1)) if m else None
    want = defaultdict(set)
    for c in changes:
        prim, altp, wiki = gate_pages(c, renames, carried)
        want[wiki] |= {prim} | ({altp} if altp else set())
    years = {}
    import brb_mini_arcs as M
    for wiki, pgs in want.items():
        pgs = sorted(pgs)
        for k in range(0, len(pgs), 45):
            ch = pgs[k:k + 45]
            q = M.api(wiki, {"action": "query", "prop": "revisions", "rvprop": "content", "rvslots": "main",
                             "redirects": "1", "titles": "|".join(ch)}).get("query", {})
            al = {x["from"]: x["to"] for x in q.get("normalized", []) + q.get("redirects", [])}
            got = {p["title"]: (p.get("revisions") or [{}])[0].get("slots", {}).get("main", {}).get("content") for p in q.get("pages", [])}
            for pg in ch:
                txt = got.get(al.get(al.get(pg, pg), al.get(pg, pg)))
                ym = re.search(r"\|\s*Year\s*=\s*(\d{4})", txt or "")
                years[(wiki, pg)] = int(ym.group(1)) if ym else None
    changes, dropped, unver = year_gate(changes, renames, carried, row_year, lambda w, pg: years.get((w, pg)))
    print(f"SOURCE: {os.path.basename(src)}   export: {os.path.basename(path)}")
    print(f"books renamed: {len(renames)}   rows retitled (copies included): {len(changes)}   skipped: {len(conflicts)} by rule, {len(dropped)} by the year check")
    for _, o, n, i, v, _, nvol, niss, _ in changes[:80]:
        extra = (f" #{niss}" if niss else "") + (f" v{nvol}" if nvol else "")
        print(f"  '{o}' #{i} v{v}  ->  '{n}'{extra}" + ("  (issue/volume from your card link)" if niss else "  (from the TPB's reprint list)" if nvol else ""))
    for c, why in dropped:
        print(f"  SKIP '{c[1]}' #{c[3]} v{c[4]} -> '{c[2]}': year check - {why}")
    if unver:
        print(f"  (unverified - no Fandom page to year-check, renamed anyway: {len(unver)})")
    if len(changes) > 80:
        print(f"  ... and {len(changes) - 80} more (all go in the log tab)")
    for (o, i, v), names in list(conflicts.items())[:20]:
        print(f"  SKIP '{o}' {'#' + i if i else '(whole volume)'} v{v}: {sorted(names)}")
    for key, series, _ in carry:
        print(f"  lookup: '{key.split('|||')[0]}' v{key.split('|||')[1]} -> {series} (no page at your volume)")
    for new, vol, series in kept:
        print(f"  lookup kept: '{new}' v{vol} has its own Fandom page - NOT pointed at {series}")
    if not do_apply:
        print("DRY RUN - nothing written. Re-run with --auto --apply."); return
    if not changes:
        print("nothing to write"); return
    from brb_guard import check
    check("fandom_titles", {"rows renamed": len(changes)})
    n_before = ws.max_row
    cov = json.load(open(COVERS))
    moved = 0
    H = [str(c.value).strip() if c.value is not None else "" for c in ws[1]]
    col = lambda n: (H.index(n) + 1) if n in H else None
    cE, cYr, cB = col("#"), col("Year"), col("Box #") or col("Box")
    cell = lambda r, c: ws.cell(r, c).value if c else ""
    # Dec 10 (Robert): every override is noted in its own tab
    LOG = "🔁 Fandom Title Overrides"
    lg = wb[LOG] if LOG in wb.sheetnames else wb.create_sheet(LOG)
    if lg.cell(1, 1).value is not None and lg.cell(1, 12).value is None:
        lg.cell(1, 11).value, lg.cell(1, 12).value = "New Volume", "New Issue #"   # tab made by the first run
    if lg.cell(1, 1).value is None:                  # new tab: header in row 1 (append() would leave row 1 blank)
        for j, h in enumerate(["When", "#", "Old Title", "New Title", "Issue #", "Volume", "Year", "Box #", "Fandom link", "Export",
                               "New Volume", "New Issue #"], 1):
            lg.cell(1, j).value = h
    when = datetime.datetime.now().strftime("%Y-%m-%d %H:%M")
    for r, old, new, issue, vol, link, nvol, niss, _ in changes:
        lg.append([when, cell(r, cE), old, new, issue, vol, cell(r, cYr), cell(r, cB), link, os.path.basename(path), nvol or "", niss or ""])
    for r, old, new, issue, vol, _, nvol, niss, _ in changes:
        ws.cell(r, idx["Title"]).value = new
        if nvol:                                   # TPB answer / card link: that issue's volume too
            ws.cell(r, idx["Volume"]).value = int(nvol)
        if niss:                                   # one-book card whose link names its real issue number
            ws.cell(r, idx["Issue #"]).value = int(niss) if niss.isdigit() else niss
        ok, nk = f"{old}|||{issue}|||{vol}", f"{new}|||{niss or issue}|||{nvol or vol}"
        if ok in cov and not (isinstance(cov.get(nk), dict) and cov[nk].get("url")):
            cov[nk] = cov[ok]; moved += 1           # copy, never overwrite; the old key stays (harmless)
    if ws.max_row != n_before:
        sys.exit("ABORTED: row count changed - nothing written")
    # a Series card renamed the run: its series lookup moves to the new title too (the Fandom volume number can
    # differ from the sheet's: Black Panther Prelude v7 -> Marvel's Black Panther Prelude Vol 1)
    smap_p = os.path.join(ROOT, "series_map.json")
    smap = json.load(open(smap_p)) if os.path.exists(smap_p) else {}
    smap_added = 0
    for key, series, wiki in carry:
        if smap.get(key, {}).get("fandom") != series:
            smap[key] = {"fandom": series, "wiki": wiki, "confirmed": True}; smap_added += 1
    out = os.path.join(ROOT, f"attached_assets/comics_inventory_{datetime.datetime.now():%d%m_%H%M}.xlsx")
    wb.save(out)
    json.dump(cov, open(COVERS, "w"))
    if os.path.exists(PUBLIC):
        json.dump(cov, open(PUBLIC, "w"))
    if smap_added:
        txt = json.dumps(dict(sorted(smap.items())), indent=1, ensure_ascii=False)
        open(smap_p, "w").write(txt)
        pub = os.path.join(ROOT, "artifacts/comics-inventory/public/series_map.json")
        if os.path.exists(os.path.dirname(pub)):
            open(pub, "w").write(txt)
        print(f"series_map: {smap_added} lookups moved to the new titles")
    json.dump({"export": export_name(path), "at": datetime.datetime.now().isoformat(timespec="minutes"),
               "rows": len(changes), "xlsx": os.path.basename(out)}, open(ONCE, "w"), indent=1)
    print(f"WROTE: {os.path.basename(out)}  - {len(changes)} rows retitled, {moved} covers copied to the new title, "
          f"{len(changes)} lines added to the '{LOG}' tab")
    print("One-time override used - recorded in fandom_titles_auto_done.json; later exports will NOT rename titles.")
    print('Next: python3 brb.py --commit "Fandom titles (auto)" --yes')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--flags", help="data-fixes export (propose mode)")
    ap.add_argument("--approved", help="approved renames json (apply mode)")
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--auto", action="store_true", help="ONE-TIME: Fandom title overrides for every link in the export (Title + Volume scoped)")
    ap.add_argument("--again", action="store_true", help="allow the one-time override on another export (only when asked)")
    args = ap.parse_args()
    if args.auto:
        auto(args.flags, args.apply, args.again)
    elif args.approved:
        if not args.apply:
            sys.exit("--approved needs --apply (it writes the sheet)")
        apply(args.approved)
    else:
        propose(args.flags)


if __name__ == "__main__":
    main()
