#!/usr/bin/env python3
"""tools/pattern_audit.py - READ-ONLY (Dec 12): books whose Year / Volume break the collection's own patterns.

Robert: "look for books that break patterns, out of year or volume context - focus on the Marvel and DC
not-in-GCD books, they are a red flag". Every signal is computed from the inventory itself (no lookups):

  creator   Year is 6+ years outside the writer's (or artist's) span on the sheet (5th-95th pct, 8+ books)
  run       Year is 5+ years from the median of its own Title + Volume (3+ other dated issues)
  order     issue order fights the dates inside its Title + Volume (a lower # dated 2+ yrs AFTER a higher #)
  fitsvol   Year sits outside its own volume's years but inside ANOTHER volume of the same title,
            and that other volume is missing this issue number (the classic wrong-volume label)
  orphan    the only issue of its volume, while another volume of the title holds #N-2..#N+2 but not #N
  pubdate   Year and Publication Date disagree by 2+ years
  newbox    pre-2023 Year in a new-pull box (101 / 102 / 103) - those boxes hold new weekly comics
  added     added to the sheet 60+ days BEFORE its own publication date (impossible)
  samevol   the same Title + Issue + Year sits in two different volumes (one label is wrong)
  boxera    Year is 15+ years outside the 10th-90th pct of its box (30+ dated books; CC/status boxes skipped)
  gapfill   its box holds 2+ books of ANOTHER volume of the title, which is missing this # (inside its run)
  writerfit its writer appears in another volume of the title but in no other issue of its own volume
  gcd       Marvel / DC book the Grand Comics Database can't find (gcd_notfound.json) - weight 2

Score = signals (gcd counts 2). Writes pattern_audit_1212.csv (every flagged row) and prints the top.
    python3 tools/pattern_audit.py
"""
import collections, csv, datetime, json, os, re, statistics, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
from title_volume_resolve import rows as parse_rows   # noqa: E402

DATA = os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts")
GCD = os.path.join(ROOT, "artifacts/comics-inventory/public/gcd_notfound.json")
OUT = os.path.join(ROOT, "pattern_audit_1212.csv")
NEW_BOXES = {"101", "102", "103"}
MON = {m: i for i, m in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], 1)}


def yr(v):
    m = re.search(r"\b(19[3-9]\d|20[0-3]\d)\b", str(v or ""))
    return int(m.group(0)) if m else None


def num(v):
    m = re.match(r"^\s*#?(-?\d+(?:\.\d+)?)\s*$", str(v or ""))
    return float(m.group(1)) if m else None


def pdate(v):
    """'2026-06-29' / 'May 20, 2026' / 'October 07, 2026 (new-comics intake)' -> date (day 1 when unknown)."""
    s = str(v or "")
    m = re.search(r"(\d{4})-(\d{2})(?:-(\d{2}))?", s)
    if m:
        y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3) or 0)
        if 1 <= mo <= 12:
            return datetime.date(y, mo, max(1, min(d or 1, 28)))
    m = re.search(r"([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})", s)
    if m and m.group(1).lower() in MON:
        return datetime.date(int(m.group(3)), MON[m.group(1).lower()], min(int(m.group(2)), 28))
    return None


def people(v):
    return [p.strip() for p in re.split(r"\s*(?:&|,| and |/)\s*", str(v or "")) if p.strip() and p.strip().lower() not in ("various", "n/a", "unknown")]


def pct(xs, p):
    xs = sorted(xs); k = (len(xs) - 1) * p; f = int(k)
    return xs[f] + (xs[min(f + 1, len(xs) - 1)] - xs[f]) * (k - f)


def is_cc(b): return bool(re.match(r"^CC\d+", b or ""))


def main():
    R = parse_rows(open(DATA).read())
    gcd = set()
    try:
        gcd = {tuple(k.split("|||")[:3]) for k in json.load(open(GCD))}
    except Exception:
        pass
    for r in R:
        r["_y"] = yr(r.get("Year")); r["_n"] = num(r.get("Issue")); r["_v"] = str(r.get("Volume") or "1").strip() or "1"
        r["_box"] = str(r.get("Box") or "").strip(); r["_pub"] = str(r.get("Publisher") or "").strip()
    dated = [r for r in R if r["_y"]]
    flags = collections.defaultdict(list)            # entry-ish key -> [(signal, detail)]
    key = lambda r: r.get("Entry") or f'{r["Title"]}|{r["Issue"]}|{r["_v"]}|{r["_box"]}'

    # creator span (writer + artist)
    for field in ("Writer", "Artist"):
        span = collections.defaultdict(list)
        for r in dated:
            for p in people(r.get(field)):
                span[p].append(r["_y"])
        for r in dated:
            for p in people(r.get(field)):
                ys = span[p]
                if len(ys) >= 8:
                    lo, hi = pct(ys, .05), pct(ys, .95)
                    if r["_y"] < lo - 6 or r["_y"] > hi + 6:
                        flags[key(r)].append(("creator", f"{field.lower()} {p} works {int(lo)}-{int(hi)} on the sheet"))
                        break

    # runs (Title + Volume)
    runs = collections.defaultdict(list)
    for r in R:
        runs[(r["Title"], r["_v"])].append(r)
    for (t, v), rs in runs.items():
        ds = [r for r in rs if r["_y"]]
        for r in ds:
            others = [o["_y"] for o in ds if o is not r]
            if len(others) >= 3:
                med = statistics.median(others)
                if abs(r["_y"] - med) >= 5:
                    flags[key(r)].append(("run", f"its Vol {v} run centres on {int(med)}"))
        # order: lower issue dated 2+ years after a higher issue (count the row that disagrees with most)
        ns = [r for r in ds if r["_n"] is not None and r["_n"] >= 0]
        if len(ns) >= 3:
            for r in ns:
                bad = sum(1 for o in ns if o is not r and ((o["_n"] > r["_n"] and o["_y"] <= r["_y"] - 2) or (o["_n"] < r["_n"] and o["_y"] >= r["_y"] + 2)))
                if bad >= max(2, (len(ns) - 1) // 2 + 1):
                    flags[key(r)].append(("order", f"dated against {bad} of {len(ns) - 1} issues in its run"))

    # volumes of a title: fitsvol + orphan + samevol
    bytitle = collections.defaultdict(lambda: collections.defaultdict(list))
    for r in R:
        bytitle[r["Title"]][r["_v"]].append(r)
    for t, vols in bytitle.items():
        if len(vols) < 2:
            continue
        issues = {v: {r["_n"] for r in rs if r["_n"] is not None} for v, rs in vols.items()}
        for v, rs in vols.items():
            for r in rs:
                n = r["_n"]
                own = [o["_y"] for o in rs if o is not r and o["_y"]]
                if r["_y"] and len(own) >= 2 and (r["_y"] < min(own) - 2 or r["_y"] > max(own) + 2):
                    for v2, rs2 in vols.items():
                        if v2 == v:
                            continue
                        ys2 = [o["_y"] for o in rs2 if o["_y"]]
                        if len(ys2) >= 2 and min(ys2) - 1 <= r["_y"] <= max(ys2) + 1 and n is not None and n not in issues[v2]:
                            flags[key(r)].append(("fitsvol", f"its year fits Vol {v2} ({min(ys2)}-{max(ys2)}), which has no #{r['Issue']}"))
                            break
                if n is not None and len(issues[v]) == 1:
                    for v2 in vols:
                        if v2 != v and n not in issues[v2] and len({n - 2, n - 1, n + 1, n + 2} & issues[v2]) >= 2:
                            flags[key(r)].append(("orphan", f"only issue of Vol {v}; Vol {v2} has its neighbours but no #{r['Issue']}"))
                            break
        # gapfill: the row's box holds 2+ books of another volume, that volume lacks this #, and the # sits
        # inside (or right next to) that volume's run - e.g. JSA #10-#18 'v1 2000' in Box 54 = the 2025 run's gap
        # writerfit: the row's writer shows up in another volume but in no other book of its own volume
        for v, rs in vols.items():
            for r in rs:
                n = r["_n"]
                if n is None:
                    continue
                for v2, rs2 in vols.items():
                    if v2 == v or n in issues[v2] or not issues[v2]:
                        continue
                    same_box = [o for o in rs2 if o["_box"] == r["_box"] and r["_box"] and not r["_box"].startswith("UNKNOWN")]
                    if len(same_box) >= 2 and min(issues[v2]) - 2 <= n <= max(issues[v2]) + 2:
                        flags[key(r)].append(("gapfill", f"Box {r['_box']} holds Vol {v2} of this title, which is missing #{r['Issue']}"))
                    wr = set(people(r.get("Writer")))
                    if wr and wr & {p for o in rs2 for p in people(o.get("Writer"))} and not wr & {p for o in rs if o is not r for p in people(o.get("Writer"))} \
                            and len([o for o in rs if o is not r]) >= 2:
                        flags[key(r)].append(("writerfit", f"writer matches Vol {v2}, not its own Vol {v}"))
        seen = collections.defaultdict(set)
        for v, rs in vols.items():
            for r in rs:
                if r["_n"] is not None and r["_y"]:
                    seen[(r["_n"], r["_y"])].add(v)
        for v, rs in vols.items():
            for r in rs:
                vs = seen.get((r["_n"], r["_y"]), set())
                if len(vs) > 1:
                    flags[key(r)].append(("samevol", f"#{r['Issue']} {r['_y']} also sits in Vol {', '.join(sorted(vs - {v}))}"))

    # box era
    boxes = collections.defaultdict(list)
    for r in dated:
        if r["_box"] and not is_cc(r["_box"]) and re.match(r"^\d+$", r["_box"]):
            boxes[r["_box"]].append(r["_y"])
    for r in dated:
        ys = boxes.get(r["_box"])
        if ys and len(ys) >= 30:
            lo, hi = pct(ys, .10), pct(ys, .90)
            if r["_y"] < lo - 15 or r["_y"] > hi + 15:
                flags[key(r)].append(("boxera", f"Box {r['_box']} holds {int(lo)}-{int(hi)}"))

    for r in R:
        py = yr(r.get("Pub_Date"))
        if r["_y"] and py and abs(py - r["_y"]) >= 2:
            flags[key(r)].append(("pubdate", f"pub date {r.get('Pub_Date')}"))
        if r["_box"] in NEW_BOXES and r["_y"] and r["_y"] < 2023:
            flags[key(r)].append(("newbox", f"new-pull box {r['_box']}"))
        a, p = pdate(r.get("Date_Added")), pdate(r.get("Pub_Date"))
        if a and p and re.search(r"\d{4}-\d{2}-\d{2}", str(r.get("Pub_Date") or "")) and (p - a).days > 60:
            flags[key(r)].append(("added", f"added {a} but published {p}"))
        if r["_pub"] in ("Marvel", "DC") and (r["Title"], str(r.get("Issue")), r["_box"]) in gcd:
            flags[key(r)].append(("gcd", "Marvel/DC, not in GCD"))

    byk = {key(r): r for r in R}
    out = []
    for k, fs in flags.items():
        r = byk[k]; sig = sorted({s for s, _ in fs})
        if set(sig) <= {"gapfill", "gcd"} and "gapfill" in sig:
            sig = [x for x in sig if x != "gapfill"]     # a title box holds every volume: a gap alone means nothing
            if not sig:
                continue
        score = len(sig) + (1 if "gcd" in sig else 0)
        if sig == ["gcd"]:
            score = 1                                   # GCD alone is a hint, not a pattern break
        out.append({"score": score, "signals": " ".join(sig), "entry": r.get("Entry") or "", "title": r["Title"], "issue": r.get("Issue"),
                    "volume": r["_v"], "year": r.get("Year"), "pub_date": r.get("Pub_Date") or "", "box": r["_box"], "publisher": r["_pub"],
                    "writer": r.get("Writer") or "", "why": " | ".join(d for _, d in fs)})
    out.sort(key=lambda x: (-x["score"], x["title"], num(x["issue"]) or 0))
    with open(OUT, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(out[0])); w.writeheader(); w.writerows(out)
    c = collections.Counter(s for x in out for s in x["signals"].split())
    print(f"rows: {len(R):,}   flagged: {len(out):,}   score>=3: {sum(x['score'] >= 3 for x in out)}   score 2: {sum(x['score'] == 2 for x in out)}")
    print("signals:", dict(c.most_common()))
    print(f"written: {os.path.basename(OUT)}")


if __name__ == "__main__":
    main()
