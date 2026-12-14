#!/usr/bin/env python3
"""tools/audit_build.py - READ-ONLY (Dec 12): one conclusive list for the site's Data Fix -> 🧭 Audit page.

Merges every Dec 12 finding into public/audit_findings.json, one row per book (or per missing issue):
  ready     fix lists already written and waiting for Robert's y (pattern_*_1212, earthprime, wrong-era covers)
  missing   issues that should be in a run you pulled but were never transcribed (transcription_gaps_1212.csv),
            minus the holes today's fix lists fill; dated + clustered by month / box / week
  datafix   Data Fix books with a root cause and a best guess (datafix_forensics_1212.csv)
  boxday    open Box Day questions with the likely answer + probability (box_day_likely_1212.csv)
  fastfix   books newly on Fix mode's One-key list (fixmode_hints.json 'suggested')
Never touches the xlsx.   python3 tools/audit_build.py
"""
import collections, csv, glob, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT); sys.path.insert(0, os.path.join(ROOT, "tools"))
from title_volume_resolve import rows as parse_rows   # noqa: E402
OUT = os.path.join(ROOT, "artifacts/comics-inventory/public/audit_findings.json")


def rd(f):
    p = os.path.join(ROOT, f)
    return list(csv.DictReader(open(p))) if os.path.exists(p) else []


def main():
    R = parse_rows(open(os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts")).read())
    E = {r.get("Entry"): r for r in R}
    items = []
    # Dec 13: books a pasted Fandom link owns (brb_fandom_override.py) leave the datafix / fastfix sections for good
    ovp = os.path.join(ROOT, "artifacts/comics-inventory/public/overrides.json")
    owned = set(json.load(open(ovp))) if os.path.exists(ovp) else set()
    add = lambda **k: None if (k.get("sec") in ("datafix", "fastfix") and str(k.get("entry") or "") in owned) else items.append(k)

    # ---- ready: fix lists waiting for y
    filled = set()                      # (title, vol, issue) a pending fix list will create -> not 'missing'
    for f in sorted(glob.glob(os.path.join(ROOT, "pattern_*_1212.json"))) + [os.path.join(ROOT, "earthprime_year_fix_1212.json")]:
        if not os.path.exists(f): continue
        for x in json.load(open(f)):
            s = x.get("set", {}); t = s.get("Title", x["title"]); v = s.get("Volume", x["volume"])
            filled.add((t, str(v), str(x["issue"])))
            ch = ", ".join(f"{k} {x['old'].get(k, '')!s} → {val or '(blank)'}" for k, val in s.items())
            add(sec="ready", title=x["title"], issue=str(x["issue"]), vol=str(x["volume"]), year=str(x["year"]), box=str(x["box"]),
                entry=x.get("where", {}).get("#", ""), finding=x["why"].replace("Pattern audit Dec 12: ", ""), answer=ch, conf=.85,
                action=f"apply {os.path.basename(f)}", group=os.path.basename(f).replace("_1212.json", "").replace("pattern_", ""))
    try:
        import brb_cover_era as CE
        rows = [{"t": r["Title"].strip(), "iss": CE.ni(r["Issue"]), "vol": CE.nv(r.get("Volume")), "ry": CE.yr(r["Year"]), "box": str(r["Box"] or "")} for r in R if r["Title"]]
        for x in CE.classify(rows, json.load(open(os.path.join(ROOT, "covers.json")))):
            if x["bucket"] in ("A", "B1") and not (x["t"] == "Earth-Prime" and x["iss"] == "3"):
                add(sec="ready", title=x["t"], issue=x["iss"], vol=x["vol"], year=str(x["ry"]), box=x["box"], entry="",
                    finding=f"cover dated {x['cy']} on a {x['ry']} book (run agrees with the sheet {x['run']})", answer="blank the cover; the year-gated pass refills it",
                    conf=.8, action="brb_cover_era.py --apply", group="wrong-era covers")
    except Exception as ex:
        print("cover era skipped:", ex)

    # ---- missing issues
    gaps = [g for g in rd("transcription_gaps_1212.csv") if g["kind"] in ("isolated", "short")]
    # Dec 14: a hole is closed once the book is in the sheet (intake / tab scrub) - title + issue + volume, never title + issue alone
    have = {(str(r.get("Title", "")).strip().lower(), str(r.get("Issue", "")).strip().lstrip("#"), str(r.get("Volume", "")).strip()) for r in R}
    keep = [g for g in gaps if not g["explained"] and (g["title"], g["volume"], g["missing"]) not in filled
            and (g["title"].strip().lower(), str(g["missing"]).strip().lstrip("#"), str(g["volume"]).strip()) not in have]
    mon = collections.Counter(g["est_on_sale"][:7] for g in keep if g["est_on_sale"])
    hot = {m for m, n in mon.items() if n >= 6}
    for g in keep:
        conf = .75 if g["kind"] == "isolated" else .55
        if g.get("fandom") == "exists": conf += .1
        if g.get("fandom") == "no page": conf -= .3
        if g["est_on_sale"][:7] in hot: conf += .05
        add(sec="missing", title=g["title"], issue=g["missing"], vol=g["volume"], year=g["est_on_sale"][:4], box=g["box"], entry=g["neighbour_entries"],
            finding=f"{'only' if g['kind'] == 'isolated' else 'short'} hole between {g['between']} in a {g['run_size']}-issue run"
                    + (f"; Fandom: {g['fandom']}" if g.get("fandom") else "") + (f" ({g['fandom_date']})" if g.get("fandom_date") else ""),
            answer=f"on sale ~{g['est_on_sale']} - look in Box {g['box']}; if found, add the row", conf=round(min(conf, .95), 2),
            action="Box Day: look for it (else a buy)", group=g["est_on_sale"][:7] or "undated")
    # ---- data fix forensics
    ERR = ("issuefield", "merged", "conflict", "format", "typo", "soundslike", "banner", "caption", "pubconflict", "volume", "digit")
    for x in rd("datafix_forensics_1212.csv"):
        cs = x["causes"].split()
        if not (x["best_guess"] or any(c in ERR for c in cs)):
            continue
        main_c = next((c for c in ERR + ("annual", "special", "spinoff") if c in cs), cs[0])
        add(sec="datafix", title=x["title"], issue=x["issue"], vol=x["volume"], year=x["year"], box=x["box"], entry=x["entry"],
            finding=f"{main_c} ({x['problems']}) · came in via {x['source']} · {x['pattern']} title", answer=x["best_guess"] or "-",
            conf=float(x["guess_conf"] or .3), action="Data Fix / Fix mode", group=main_c)
    # ---- box day
    for x in rd("box_day_likely_1212.csv"):
        add(sec="boxday", title=x["item"], issue="", vol="", year="", box="", entry="", finding=f"{x['section']} · {x['rows']} rows ({x['in_run']} in runs, {x['in_arc']} in arcs, {x['missing_fields']} blank fields) · {x['evidence']}",
            answer=x["likely_answer"], conf=float(x["probability"]), action=x["action"], group=x["section"], priority=float(x["priority"] or 0))
    # ---- sheet tabs (Dec 12): side tabs vs the inventory - within-box duplicates, hand catalogs, forced duplicates
    for x in rd("sheet_tabs_audit_1212.csv"):
        if x["signal"] not in ("strong", "medium") or x["tab"] == "Cover Characters":
            continue
        cat = x["tab"].startswith(("Cover Box", "Pulled Covers"))
        add(sec="tabs", title=x["title"], issue=x["issue"], vol="", year=x["year"], box=x["box"], entry="",
            finding=f"{x['tab']}: {x['finding']}", answer=x["detail"] or "-", conf=.75 if x["signal"] == "strong" else .5,
            action="Box Day: count the copies" if x["tab"].startswith("Within") else "Box Day: find it, then add the row" if cat else "review",
            group="within-box duplicates" if x["tab"].startswith("Within") else "hand catalog, not in inventory" if cat else x["tab"])
    # ---- fast fix
    hints = json.load(open(os.path.join(ROOT, "artifacts/comics-inventory/public/fixmode_hints.json")))
    for k, v in (hints.get("suggested") or {}).items():
        t, i, vol = k.split("|||")
        add(sec="fastfix", title=t, issue=i, vol=vol, year="", box="", entry="", finding=v["why"], answer=v["page"], conf=.85,
            action="⚡ Fix mode (One-key)", group="one-key")
    counts = collections.Counter(x["sec"] for x in items)
    summary = {
        "built": __import__("datetime").date.today().isoformat(), "counts": dict(counts),
        "gaps": {"isolated_short": len(gaps), "explained": sum(1 for g in gaps if g["explained"]), "filled_by_fix_lists": sum(1 for g in gaps if not g["explained"] and (g["title"], g["volume"], g["missing"]) in filled), "open": len(keep)},
        "hot_months": sorted(([m, n] for m, n in mon.items() if n >= 5), key=lambda x: -x[1])[:12],
        "boxes": collections.Counter(g["box"] for g in keep).most_common(10),
    }
    # Dec 12 (Robert): actions that clear MANY books at once go first
    acts = collections.defaultdict(lambda: {"books": 0, "conf": []})
    for x in items:
        if x["sec"] == "ready":
            k = "Apply the 10 pattern fix lists + Earth-Prime (one command)" if x["group"] != "wrong-era covers" else "Blank the wrong-era covers (brb_cover_era.py --apply)"
        elif x["sec"] == "missing" and x["group"] in hot:
            k = f"Box Day: find the {x['group']} stack (holes across several pull titles)"
        elif x["sec"] == "tabs" and x["group"] in ("within-box duplicates", "hand catalog, not in inventory"):
            k = "Box Day: " + ("count the within-box duplicate pairs" if x["group"].startswith("within") else "find the cover-project books missing from the sheet")
        elif x["sec"] == "fastfix":
            k = "⚡ Fix mode: One-key books (Fandom-checked)"
        elif x["sec"] == "datafix" and x["group"] in ("format", "issuefield", "pubconflict", "conflict"):
            k = f"Data Fix: {x['group']} slips (same fix pattern)"
        else:
            continue
        acts[k]["books"] += 1; acts[k]["conf"].append(x["conf"])
    for x in items:
        if x["sec"] == "boxday" and not x["action"].startswith("apply"):
            m = re.search(r"· (\d+) rows", x["finding"])
            n = int(m.group(1)) if m else 0
            if n >= 3:
                acts["Box Day: " + x["title"]] = {"books": n, "conf": [x["conf"]]}
    summary["actions"] = sorted(([k, v["books"], round(sum(v["conf"]) / len(v["conf"]), 2)] for k, v in acts.items()), key=lambda a: -a[1] * a[2])[:20]
    json.dump({"summary": summary, "items": items}, open(OUT, "w"), ensure_ascii=False, separators=(",", ":"))
    print(summary); print(f"written: {os.path.relpath(OUT, ROOT)} ({len(items)} rows, {os.path.getsize(OUT) // 1024} KB)")


if __name__ == "__main__":
    main()
