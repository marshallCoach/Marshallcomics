#!/usr/bin/env python3
"""tools/transcription_gaps.py - READ-ONLY (Dec 12): did the transcription skip books?

Robert: "I didn't stop collecting and it's unlikely I missed individual issues - my concern is the transcription.
Check purchases by date / publish date, cross-reference CC, for a transcription that may have been missed - one week
missing across multiple titles." Cover buying only became widespread in the last 3 years; before that the pull list
and arcs should be deeply consistent.

For every run (Title + Volume, CC copies COUNT as owned) with 4+ issues from 1999 on:
  gap kinds   isolated = #N missing, #N-1 and #N+1 owned (the transcription fingerprint)
              short    = 2-3 in a row missing        long = 4+ (a real break / late start - reported, not scored)
              renumber = a jump of 30+ (legacy numbering) - ignored
  explained   the missing # is owned under another volume / a near title (format slip), or is a known typo suspect
              (transcription_suspects.csv), or sits between two entries typed back to back with a book of the same #
              but a different title in between (MIS-TITLED)
  dating      on-sale month of each missing issue = interpolated from the run neighbours' Pub_Date (YYYY-MM)
  clustering  missing issues per month / per box / per upload day, against how many books that month/box/day holds
              -> months, boxes and upload days with an outsized miss rate = a stack that was never typed
  --fandom    (optional) Marvel/DC isolated gaps: does the issue exist on Fandom and what is its release date
  --gcd       (optional, Mac only - needs gcd_local.sqlite) every hole: is it in GCD, and its ON-SALE DATE -> holes
              grouped by on-sale WEEK (Wednesday); weeks where 3+ titles miss an issue = a stack never typed

    python3 tools/transcription_gaps.py [--fandom]   -> transcription_gaps_1212.csv + summary
"""
import collections, csv, json, os, re, statistics, sys, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT); sys.path.insert(0, os.path.join(ROOT, "tools"))
from title_volume_resolve import rows as parse_rows   # noqa: E402

OUT = os.path.join(ROOT, "transcription_gaps_1212.csv")


def norm(t):
    # Dec 30 (QA phase 2): the shared key - brb_keys.title_key ("&" = and, "The" / dashes / punctuation ignored)
    from brb_keys import title_key
    return title_key(t)


def ym(v):
    m = re.match(r"(\d{4})-(\d{2})", str(v or ""))
    if m and 1 <= int(m.group(2)) <= 12:
        return int(m.group(1)) * 12 + int(m.group(2)) - 1
    return None


def mstr(k): return f"{k // 12}-{k % 12 + 1:02d}" if k is not None else ""


def source(d):
    d = str(d or "")
    if "ALL_BOXES" in d: return "ALL_BOXES import"
    if "intake" in d: return "new-comics intake"
    if "transcription" in d or "walkthrough" in d: return "physical transcription"
    m = re.match(r"May (\d+), 2026", d)
    if m: return f"May {m.group(1)} upload"
    if re.match(r"2026-\d\d-\d\d", d): return d[:10] + " batch"
    return "other/blank"


def gcd_dates(gaps):
    """fill g['gcd'] / g['gcd_date'] from the local GCD subset (on_sale_date, else key_date)."""
    import sqlite3, brb_gcd_lookup as G
    db = os.path.join(ROOT, "gcd_local.sqlite")
    if not os.path.exists(db):
        print("no gcd_local.sqlite here - run this on the Mac"); return
    con = sqlite3.connect(db)
    cols = {r[1] for r in con.execute("PRAGMA table_info(gcd_issue)")}
    dcol = "on_sale_date" if "on_sale_date" in cols else "key_date"
    sc = {}
    for g in gaps:
        k = (g["title"], g["publisher"], g["est_on_sale"][:4])
        if k not in sc:
            y = int(k[2]) if k[2].isdigit() else None
            try:
                sc[k] = G.find_series(con, g["title"], y, g["publisher"])
            except Exception:
                sc[k] = None
        s = sc[k]
        if not s:
            g["gcd"] = "series not in GCD subset"; continue
        sid = s[0] if isinstance(s, (tuple, list)) else s["id"]
        hit = None
        for num, d, kd in con.execute(f"SELECT number, {dcol}, key_date FROM gcd_issue WHERE series_id = ? AND (variant_of_id IS NULL OR variant_of_id = '' OR variant_of_id = 'NULL')" if "variant_of_id" in cols else f"SELECT number, {dcol}, key_date FROM gcd_issue WHERE series_id = ?", (sid,)):
            if G.norm_issue(num) == G.norm_issue(g["missing"]):
                hit = (d or kd or ""); break
        g["gcd"] = "exists" if hit is not None else "no such issue in GCD"
        g["gcd_date"] = (hit or "").replace("-00", "")
    con.close()


def main(fandom=False, gcd=False):
    R = parse_rows(open(os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts")).read())
    for r in R:
        r["_v"] = str(r.get("Volume") or "1"); r["_y"] = int(r["Year"]) if str(r.get("Year") or "").isdigit() else 0
        r["_e"] = int(r["Entry"]) if str(r.get("Entry") or "").isdigit() else None
        r["_n"] = int(r["Issue"]) if re.fullmatch(r"\d+", str(r.get("Issue") or "")) else None
    byE = {r["_e"]: r for r in R if r["_e"] is not None}
    typo = {(x["title"], x["volume"], x["missing"]) for x in csv.DictReader(open(os.path.join(ROOT, "transcription_suspects.csv")))}
    runs = collections.defaultdict(list)
    for r in R:
        if r["_n"] is not None:
            runs[(r["Title"], r["_v"])].append(r)
    owned_any = collections.defaultdict(set)          # norm title -> issue numbers (any volume) for 'explained'
    for r in R:
        if r["_n"] is not None:
            owned_any[norm(r["Title"])].add((r["_n"], r["_y"]))

    gaps = []
    for (t, v), rs in runs.items():
        ns = sorted({r["_n"] for r in rs})
        yrs = [r["_y"] for r in rs if r["_y"]]
        if len(ns) < 4 or not yrs or statistics.median(yrs) < 1999:
            continue
        byn = collections.defaultdict(list)
        for r in rs:
            byn[r["_n"]].append(r)
        for a, b in zip(ns, ns[1:]):
            d = b - a - 1
            if d <= 0 or d >= 30:
                continue
            kind = "isolated" if d == 1 else "short" if d <= 3 else "long"
            lo, hi = byn[a], byn[b]
            mlo = [ym(r.get("Pub_Date")) for r in lo if ym(r.get("Pub_Date")) is not None]
            mhi = [ym(r.get("Pub_Date")) for r in hi if ym(r.get("Pub_Date")) is not None]
            for n in range(a + 1, b):
                est = None
                if mlo and mhi:
                    est = round(min(mlo) + (min(mhi) - min(mlo)) * (n - a) / (b - a))
                elif mlo or mhi:
                    est = (mlo or mhi)[0] + (n - a if mlo else -(b - n))
                why = []
                if (t, v, str(n)) in typo:
                    why.append("typo suspect (a neighbour's # may be this one)")
                yy = [r["_y"] for r in lo + hi if r["_y"]]
                other = [x for x in owned_any[norm(t)] if x[0] == n and yy and abs(x[1] - statistics.median(yy)) <= 1]
                if other:
                    why.append("owned under another volume / spelling of the title")
                # MIS-TITLED: a book typed between the neighbours' entries carries #n under another title
                es = sorted(r["_e"] for r in lo + hi if r["_e"] is not None)
                mis = ""
                if len(es) >= 2:
                    e1 = max(e for e in es if e in [r["_e"] for r in lo]) if any(r["_e"] for r in lo) else None
                    e2 = min(e for e in es if e in [r["_e"] for r in hi]) if any(r["_e"] for r in hi) else None
                    if e1 and e2 and 0 < e2 - e1 <= 4:
                        for e in range(e1 + 1, e2):
                            x = byE.get(e)
                            if x and x["_n"] == n and x["Title"] != t:
                                mis = f"entry {e} '{x['Title']}' #{n} (Box {x['Box']})"
                if mis:
                    why.append("MIS-TITLED: " + mis)
                box = collections.Counter(r["Box"] for r in lo + hi if not str(r["Box"]).startswith("CC")).most_common(1)
                gaps.append({"title": t, "volume": v, "missing": n, "kind": kind, "between": f"#{a} and #{b}",
                             "est_on_sale": mstr(est), "_m": est, "box": box[0][0] if box else (lo + hi)[0]["Box"],
                             "publisher": lo[0].get("Publisher") or "", "source": source(lo[0].get("Date_Added")),
                             "neighbour_entries": " / ".join(str(r["_e"]) for r in lo[:1] + hi[:1]),
                             "explained": "; ".join(why), "run_size": len(ns), "fandom": "", "fandom_date": ""})
    # ---- optional Fandom check of the unexplained isolated Marvel/DC gaps
    if fandom:
        import brb_mini_arcs as M
        smap = json.load(open(os.path.join(ROOT, "series_map.json")))
        todo = [g for g in gaps if g["kind"] == "isolated" and not g["explained"] and g["publisher"] in ("Marvel", "DC")]
        names = {}
        for g in todo:
            base = (smap.get(f'{g["title"]}|||{g["volume"]}') or {}).get("fandom") if isinstance(smap.get(f'{g["title"]}|||{g["volume"]}'), dict) else None
            base = base or f'{g["title"]} Vol {g["volume"]}'
            names[id(g)] = (("Marvel" if g["publisher"] == "Marvel" else "DC"), f'{base} {g["missing"]}')
        for wiki in ("Marvel", "DC"):
            batch = [(gid, nm) for gid, (w, nm) in names.items() if w == wiki]
            for i in range(0, len(batch), 40):
                part = batch[i:i + 40]
                try:
                    j = M.api(wiki, {"action": "query", "prop": "revisions", "rvprop": "content", "rvslots": "main", "redirects": 1,
                                     "titles": "|".join(nm for _, nm in part)})
                except Exception as ex:
                    print("  fandom error:", ex); continue
                pages = {}
                for p in j.get("query", {}).get("pages", []):
                    txt = ((p.get("revisions") or [{}])[0].get("slots", {}).get("main", {}).get("content")) or (p.get("revisions") or [{}])[0].get("content", "")
                    pages[p.get("title")] = (not p.get("missing"), txt or "")
                red = {x["from"]: x["to"] for x in j.get("query", {}).get("redirects", [])}
                norm_map = {x["from"]: x["to"] for x in j.get("query", {}).get("normalized", [])}
                for gid, nm in part:
                    k = norm_map.get(nm, nm); k = red.get(k, k)
                    ok, txt = pages.get(k, (False, ""))
                    g = next(x for x in todo if id(x) == gid)
                    g["fandom"] = "exists" if ok else "no page"
                    m = re.search(r"\|\s*ReleaseDate\s*=\s*([^\n|]+)", txt)
                    if m: g["fandom_date"] = m.group(1).strip()
                time.sleep(.6)
    if gcd:
        for g in gaps:
            g.setdefault("gcd", ""); g.setdefault("gcd_date", "")
        gcd_dates(gaps)
    for g in gaps:
        g.setdefault("gcd", ""); g.setdefault("gcd_date", "")
        if g["gcd_date"] and ym(g["gcd_date"]) is not None:
            g["_m"] = ym(g["gcd_date"]); g["est_on_sale"] = g["gcd_date"] + " (GCD)"
            continue
        if g["fandom_date"]:
            m = re.search(r"(\w+)\s+(\d{1,2}),?\s+(\d{4})", g["fandom_date"])
            if m:
                mon = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]
                if m.group(1).lower() in mon:
                    g["_m"] = int(m.group(3)) * 12 + mon.index(m.group(1).lower()); g["est_on_sale"] = mstr(g["_m"]) + " (Fandom)"

    scored = [g for g in gaps if g["kind"] in ("isolated", "short")]
    unexpl = [g for g in scored if not g["explained"]]
    # ---- clustering: by month, box, source - against how many books each holds
    held_m = collections.Counter(ym(r.get("Pub_Date")) for r in R if ym(r.get("Pub_Date")) is not None and r["_y"] >= 1999)
    held_b = collections.Counter(r["Box"] for r in R)
    held_s = collections.Counter(source(r.get("Date_Added")) for r in R)
    cm = collections.Counter(g["_m"] for g in unexpl if g["_m"] is not None)
    cb = collections.Counter(g["box"] for g in unexpl)
    cs = collections.Counter(g["source"] for g in unexpl)
    rate = lambda c, h: {k: (v, h.get(k, 0), v / max(1, h.get(k, 0) + v)) for k, v in c.items()}
    allrate = len(unexpl) / max(1, sum(held_m.values()))
    with open(OUT, "w", newline="") as f:
        keys = [k for k in gaps[0] if not k.startswith("_")]
        w = csv.DictWriter(f, fieldnames=keys); w.writeheader()
        for g in sorted(gaps, key=lambda g: (g["kind"] != "isolated", bool(g["explained"]), g["title"], g["missing"])):
            w.writerow({k: g[k] for k in keys})
    K = collections.Counter(g["kind"] for g in gaps)
    print(f"runs checked: {sum(1 for (t, v), rs in runs.items() if len({r['_n'] for r in rs}) >= 4)}  gaps: {dict(K)}")
    print(f"isolated+short: {len(scored)}  explained: {len(scored) - len(unexpl)}  UNEXPLAINED: {len(unexpl)}")
    print("explanations:", dict(collections.Counter(e.split(':')[0].split(' (')[0] for g in scored for e in g['explained'].split('; ') if e)))
    if fandom:
        print("fandom:", dict(collections.Counter(g["fandom"] for g in unexpl if g["fandom"])))
    print(f"baseline miss rate: {100 * allrate:.2f}% of dated books")
    print("months with the most unexplained holes (holes / books that month):")
    for k, (v, h, rt) in sorted(rate(cm, held_m).items(), key=lambda kv: -kv[1][0])[:12]:
        print(f"   {mstr(k)}  {v:3} holes / {h:4} books  {100 * rt:5.1f}%   {'<<' if rt > 4 * allrate and v >= 3 else ''}")
    print("boxes:")
    for k, (v, h, rt) in sorted(rate(cb, held_b).items(), key=lambda kv: -kv[1][0])[:12]:
        print(f"   Box {k:8} {v:3} holes / {h:4} books  {100 * rt:5.1f}%")
    print("source (upload day) of the run around each hole:")
    for k, (v, h, rt) in sorted(rate(cs, held_s).items(), key=lambda kv: -kv[1][0])[:12]:
        print(f"   {k:24} {v:3} holes / {h:5} rows  {100 * rt:5.1f}%")
    if gcd or fandom:
        import datetime
        print("GCD:", dict(collections.Counter(g["gcd"] for g in unexpl)))
        wk = collections.defaultdict(list)
        for g in unexpl:
            d = None
            m = re.match(r"(\d{4})-(\d{2})-(\d{2})", g["gcd_date"])
            if m and m.group(3) != "00":
                d = datetime.date(*map(int, m.groups()))
            f = re.search(r"([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})", g.get("fandom_date") or "")
            if not d and f:
                try: d = datetime.datetime.strptime(f"{f.group(1)} {f.group(2)} {f.group(3)}", "%B %d %Y").date()
                except ValueError: d = None
            if d:
                w = d - datetime.timedelta(days=(d.weekday() - 2) % 7)   # the Wednesday of its on-sale week
                wk[w].append(g)
        print("ON-SALE WEEKS where 3+ different titles are missing an issue (a stack never typed?):")
        for w, gs in sorted(wk.items(), key=lambda kv: -len({g["title"] for g in kv[1]})):
            if len({g["title"] for g in gs}) >= 3:
                print(f"   week of {w}: {len(gs)} holes - " + " · ".join(f"{g['title']} #{g['missing']} (Box {g['box']})" for g in gs)[:400])
    print(f"written: {os.path.basename(OUT)}")


if __name__ == "__main__":
    main("--fandom" in sys.argv, "--gcd" in sys.argv)
