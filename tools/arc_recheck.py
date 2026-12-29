#!/usr/bin/env python3
"""tools/arc_recheck.py - READ-ONLY (Dec 29, Robert: "using this approach as a template, recheck all of the arc names and
numbers"). The Avengers #675 / Vol 4 #1 bug: a book's arc (and often its dates) came from ANOTHER issue's Fandom page -
the right title but a different volume or issue number. For every such row this reads the book's OWN page
(Title Vol <Volume> <Issue>), checks the page's year fits the book, and proposes the arc + part from that page.
When the own page's year does not fit but the arc source's volume does, the book's VOLUME is probably wrong - listed
for Box Day instead (never changed here).
    python3 tools/arc_recheck.py bad_rows.json   -> fix_arc_recheck_1229.json (y-gated) + arc_recheck_1229.csv
"""
import csv, json, os, re, sys, time, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UA = {"User-Agent": "Mozilla/5.0 (comic catalogue script)"}


def page(host, title):
    q = urllib.parse.urlencode(dict(action="query", prop="revisions", rvprop="content", rvslots="main", redirects=1, format="json", titles=title))
    for k in range(3):
        try:
            d = json.load(urllib.request.urlopen(urllib.request.Request(f"https://{host}/api.php?{q}", headers=UA), timeout=30))
            p = next(iter(d.get("query", {}).get("pages", {}).values()), {})
            return (p.get("revisions") or [{}])[0].get("slots", {}).get("main", {}).get("*", "")
        except Exception:      # noqa: BLE001
            time.sleep(2 * (k + 1))
    return ""


def field(w, k):
    m = re.search(r"\|\s*" + k + r"\s*=\s*([^\n]*)", w)
    v = m.group(1).strip() if m else ""
    return "" if v.startswith("|") else v


def arc_of(story):
    """'Next Avengers (Part 1)' / 'Next Avengers, Part 2: Wonder Man Attacks?!!' / 'X Part 3' -> (name, part)"""
    s = re.sub(r"\[\[|\]\]|''+", "", story).strip()
    for rx in (r"^(.*?)\s*\(\s*Part\s+(\w+)\s*\)", r"^(.*?),?\s+Part\s+(\w+)\b", r"^(.*?):?\s+Chapter\s+(\w+)\b"):
        m = re.match(rx, s, re.I)
        if m and m.group(1).strip():
            return m.group(1).strip(" ,:-"), m.group(2)
    return s, ""


def main():
    bad = json.load(open(sys.argv[1]))
    fixes, rows = [], []
    for x in bad:
        host = "marvel.fandom.com"
        if re.search(r"^dc|dc comics", x.get("P", ""), re.I) or "dc.fandom" in x.get("srcurl", ""):
            host = "dc.fandom.com"
        title = re.sub(r"^The ", "", x["T"]) if host.startswith("marvel") else x["T"]
        own = f"{title} Vol {x['V']} {x['I']}"
        w = page(host, own)
        y = field(w, "Year")
        verdict, name, part = "", "", ""
        if not w:
            verdict = "no own page"
        elif y.isdigit() and x["Y"].isdigit() and abs(int(y) - int(x["Y"])) > 1:
            verdict = f"own page is {y}, the book is {x['Y']} - volume or year wrong (Box Day)"
        else:
            st = field(w, "StoryTitle1")
            name, part = arc_of(st) if st else ("", "")
            verdict = "fix" if name else "own page has no story title"
        rows.append({**x, "own_page": own, "own_year": y, "fandom_arc": name, "fandom_part": part, "verdict": verdict})
        if verdict == "fix" and name != x["SA"]:
            st = {"Story Arc": name, "Arc Source": f"https://{host}/wiki/{own.replace(' ', '_')}", "Arc Confidence": "Stated"}
            st["Arc Part"] = part
            fixes.append({"title": x["T"], "issue": x["I"], "box": x["B"], "year": x["Y"], "volume": x["V"],
                          "set": st, "old": {"Story Arc": x["SA"]},
                          "why": f"Dec 29 arc recheck: arc '{x['SA']}' came from {x['src']}; the book's own page ({own}) says '{name}'{' part ' + part if part else ''}"})
        time.sleep(0.25)
    json.dump(fixes, open(os.path.join(ROOT, "fix_arc_recheck_1229.json"), "w"), indent=1, ensure_ascii=False)
    with open(os.path.join(ROOT, "arc_recheck_1229.csv"), "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys())); w.writeheader(); w.writerows(rows)
    from collections import Counter
    print(Counter(r["verdict"].split(" - ")[0] if r["verdict"].startswith("own page is") else r["verdict"] for r in rows))
    print(f"fix list: {len(fixes)} rows (arc changes from each book's own page)")
    for fx in fixes[:15]:
        print("  ", fx["title"], "#" + fx["issue"], fx["year"], "box", fx["box"], ":", fx["old"]["Story Arc"][:28], "->", fx["set"]["Story Arc"][:34], fx["set"]["Arc Part"])


if __name__ == "__main__":
    main()
