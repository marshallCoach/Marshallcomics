#!/usr/bin/env python3
"""tools/data_history.py -- how clean the data was on every day it was deployed (Dec 7).

Reads each day's LAST committed data3.ts (+ covers.json) from git history, plus today's working copy, and
writes artifacts/comics-inventory/public/data_history.json for the Data Health page: per day the book count,
the % filled of each field, covers, keys, signed, books still in UNKNOWN, priced books.
Incremental: days already in the file are kept (keyed by commit), only new days are read. READ-ONLY on the xlsx.

    python3 tools/data_history.py            # (Mac: full history; a shallow clone gives fewer days)
"""
import json, os, re, subprocess, sys, datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = "artifacts/comics-inventory/src/data/data3.ts"
COVERS = "artifacts/comics-inventory/public/covers.json"
OUT = os.path.join(ROOT, "artifacts/comics-inventory/public/data_history.json")
FIELDS = {"writer": "Writer", "artist": "Artist", "coverArtist": "Cover_Artist", "pubDate": "Pub_Date",
          "volume": "Volume", "arc": "Story_Arc", "condition": "Condition", "year": "Year"}
# Dec 9: corrections = fields whose value CHANGED on an existing book (keyed by Entry) since the previous deploy day.
# Filling a blank counts as a fill (the % above), not a correction.
# Box moves are re-organising, not corrections; formatting-only edits ("#1" -> "1", "A & B" -> "B, A") don't count.
FIX_FIELDS = ("Title", "Issue", "Year", "Volume", "Publisher", "Writer", "Artist", "Cover_Artist", "Pub_Date", "Story_Arc")


def norm(f, v):
    v = v.lower().strip()
    if f == "Issue":
        return v.lstrip("#").lstrip("0") or "0"
    if f in ("Writer", "Artist", "Cover_Artist"):
        return " ".join(sorted(re.sub(r"[^a-z\s]", " ", re.sub(r"\band\b|&|,|/|;", " ", v)).split()))
    if f == "Pub_Date":
        return re.sub(r"\D", "", v)[:6]                 # year + month; day / "-00" style doesn't count
    return re.sub(r"[^a-z0-9]", "", v)
FV = re.compile(r"\b([A-Za-z_]+): (?:`((?:[^`\\]|\\.)*)`|(-?[\d.]+))")


def git(*a):
    return subprocess.run(["git", *a], cwd=ROOT, capture_output=True, text=True, errors="replace").stdout


def entries(text):
    """{Entry: {field: value}} for the correction count."""
    out = {}
    for r in text.split("\n  {")[1:]:
        d = {m.group(1): (m.group(2) if m.group(2) is not None else m.group(3)) for m in FV.finditer(r)}
        if d.get("Entry") and d.get("Title"):
            out[d["Entry"]] = {f: norm(f, str(d.get(f, "") or "")) for f in FIX_FIELDS}
    return out


def corrections(prev, cur):
    """(cells changed, books touched) - only non-blank -> different values on books present both days."""
    cells = books = same = 0
    retitled = 0
    for e, d in cur.items():
        p = prev.get(e)
        if not p:
            continue
        same += 1
        retitled += bool(p["Title"]) and d["Title"] != p["Title"]
        n = sum(1 for f in FIX_FIELDS if p[f] and d[f] != p[f])
        cells += n; books += n > 0
    if same and retitled > 0.1 * same:     # entry numbers were re-assigned that day (a re-import) - not comparable
        return 0, 0
    return cells, books


def snapshot(text, covers_text):
    a = text.find("comics: [")
    b = text.find("\n  ],\n  boxes", a)
    body = text[a:b if b > 0 else None]
    recs = body.split("\n  {")[1:]
    n = 0
    fill = {k: 0 for k in FIELDS}
    keys = signed = unknown = priced = covered = 0
    try:
        cov = json.loads(covers_text) if covers_text else {}
    except ValueError:
        cov = {}
    ck = {k for k, v in cov.items() if (v.get("url") if isinstance(v, dict) else v)}
    for r in recs:
        d = {m.group(1): (m.group(2) if m.group(2) is not None else m.group(3)) for m in FV.finditer(r)}
        if not d.get("Title"):
            continue
        n += 1
        for k, f in FIELDS.items():
            v = str(d.get(f, "") or "").strip()
            if v and v.lower() not in ("unknown", "n/a", "?", "-", "various?"):
                fill[k] += 1
        keys += str(d.get("Key", "")).upper().startswith("Y")
        signed += str(d.get("Signed", "")).upper().startswith("Y")
        unknown += str(d.get("Box", "")).upper().startswith("UNKNOWN")
        priced += any(str(d.get(x, "") or "").strip() not in ("", "0") for x in ("eBay_Median", "Value_NM"))
        t, i, v = d["Title"], str(d.get("Issue", "")).lstrip("#"), str(d.get("Volume", "") or "1")
        covered += f"{t}|||{i}|||{v}" in ck or f"{t}|||{i}" in ck or f"{t}|||#{i}" in ck
    if not n:
        return None
    pct = lambda x: round(100 * x / n, 2)
    return {"books": n, **{k: pct(v) for k, v in fill.items()}, "covers": pct(covered) if ck else None,
            "keys": keys, "signed": signed, "unknown": unknown, "priced": pct(priced)}


OVR = "artifacts/comics-inventory/public/overrides.json"
RFL = "artifacts/comics-inventory/public/resolved_flags.json"


def datafix_count(text, covers_text, ovr_text, rf_text):
    """Dec 24 (Robert): books open on Data Fix that day - the page's rules (no date / date clashes with year / no
    volume / bad year / no cover / cover but credits blank), minus books a Fandom link owns and problems already
    resolved. Main inventory records only (they carry Pub_Date). Approximate: the page also subtracts this
    browser's saved answers."""
    def js(t):
        try:
            return json.loads(t) if t else {}
        except ValueError:
            return {}
    cov, ovr, rf = js(covers_text), set(js(ovr_text)), js(rf_text)
    ck = {k for k, v in cov.items() if (v.get("url") if isinstance(v, dict) else v)}
    a = text.find("comics: ["); b = text.find("\n  ],\n  boxes", a)
    n = 0
    for r in text[a:b if b > 0 else None].split("\n  {")[1:]:
        if "Pub_Date:" not in r:
            continue
        d = {m.group(1): (m.group(2) if m.group(2) is not None else m.group(3)) for m in FV.finditer(r)}
        g = lambda k: str(d.get(k, "") or "").strip()
        e = g("Entry")
        if not g("Title") or e in ovr or f"#{e}" in ovr:
            continue
        pd, yr, vol = g("Pub_Date"), g("Year"), g("Volume")
        ps = []
        if not pd:
            ps.append("no-date")
        elif re.match(r"\d{4}", pd) and re.fullmatch(r"\d{4}", yr) and abs(int(pd[:4]) - int(yr)) > 1:
            ps.append("date-conflict")
        if not vol:
            ps.append("no-volume")
        if not re.fullmatch(r"\d{4}", yr):
            ps.append("no-year")
        t, i = g("Title"), g("Issue").lstrip("#")
        if not (f"{t}|||{i}|||{vol or '1'}" in ck or f"{t}|||{i}" in ck or f"{t}|||#{i}" in ck):
            ps.append("no-cover")
        elif not (g("Writer") and g("Artist") and pd and vol and re.fullmatch(r"\d{4}", yr)):
            ps.append("cover-no-data")
        done = rf.get(f"#{e}", []) if isinstance(rf, dict) else []
        n += any(p not in done for p in ps)
    return n


def main():
    old = json.load(open(OUT)) if os.path.exists(OUT) else []
    have = {e["sha"]: e for e in old if e.get("sha") != "working"}
    days = {}
    for line in git("log", "--format=%H %cs", "--", DATA).splitlines():
        sha, day = line.split()
        days.setdefault(day, sha)           # git log is newest first -> the day's last deploy
    out, prev = [], None
    for day, sha in sorted(days.items()):
        cached = have.get(sha[:10]) or have.get(sha)
        if cached and cached.get("fixv") == 2:          # v2 count (Dec 9: formatting/box moves excluded)
            if "datafix" not in cached and day >= "2026-11-24":   # Dec 24: backfill the last month once
                cached["datafix"] = datafix_count(git("show", f"{sha}:{DATA}"), git("show", f"{sha}:{COVERS}"),
                                                  git("show", f"{sha}:{OVR}"), git("show", f"{sha}:{RFL}"))
            out.append(cached); prev = None; continue      # corrections already counted for this day
        text = git("show", f"{sha}:{DATA}")
        snap = cached or snapshot(text, git("show", f"{sha}:{COVERS}"))
        if snap:
            cur_e = entries(text)
            if prev is None and out:                       # previous day's entries (cached day) - read once
                prev = entries(git("show", f"{days[out[-1]['date']]}:{DATA}")) if out[-1]["date"] in days else {}
            fx = corrections(prev or {}, cur_e) if out else (0, 0)
            rec = {**{k: v for k, v in snap.items() if k not in ("fixed", "fixedBooks", "fixv")}, "date": day, "sha": sha[:10],
                   "fixed": fx[0], "fixedBooks": fx[1], "fixv": 2,
                   "datafix": datafix_count(text, git("show", f"{sha}:{COVERS}"), git("show", f"{sha}:{OVR}"), git("show", f"{sha}:{RFL}"))}
            out.append(rec); prev = cur_e
            print(f"  {day} {rec['books']:>6} books  {fx[0]:>5} corrections", flush=True)
    today = datetime.date.today().isoformat()
    text = open(os.path.join(ROOT, DATA), encoding="utf-8").read()
    cur = snapshot(text, open(os.path.join(ROOT, COVERS), encoding="utf-8").read() if os.path.exists(os.path.join(ROOT, COVERS)) else "")
    if cur:
        last = [e for e in out if e["date"] != today]
        base = entries(git("show", f"{days[last[-1]['date']]}:{DATA}")) if last and last[-1]["date"] in days else {}
        fx = corrections(base, entries(text)) if base else (0, 0)
        rd = lambda p: open(os.path.join(ROOT, p), encoding="utf-8").read() if os.path.exists(os.path.join(ROOT, p)) else ""
        out = last + [{"date": today, "sha": "working", **cur, "fixed": fx[0], "fixedBooks": fx[1], "fixv": 2,
                       "datafix": datafix_count(text, rd(COVERS), rd(OVR), rd(RFL))}]
    json.dump(out, open(OUT, "w"), indent=0)
    print(f"data_history.json: {len(out)} days ({out[0]['date']} -> {out[-1]['date']})" if out else "no history")


if __name__ == "__main__":
    main()
