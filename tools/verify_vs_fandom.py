#!/usr/bin/env python3
"""Dec 29 (Robert): "for any needs verify notes in the data, cross reference against the fandom data to confirm the
needs verify information and clear".

Reads every book whose notes carry a doubt flag (same words as src/lib/flags.ts DOUBT), reads the book's OWN Fandom page
(Title Vol N Issue - Marvel / DC only; year checked +-1) and settles the fragments Fandom can answer:
  - "Writer: needs verify" / "Artist: needs verify"  -> cleared when the page's writer / penciler matches the sheet's
  - "1st appearance: X (verify)"                     -> "(verify)" cleared when the page marks X as a first appearance
Edition / year / volume / printing doubts are NOT cleared: a page existing for the sheet's year doesn't prove which copy
is in the box (indicia = Box Day). A note naming a year 2+ off the sheet's (Storm #1 "2024" on a 1996 row) is skipped.
Everything else (signers, printings, "verify specific key", prices, comps) is NOT a Fandom question and stays.
Report-only: writes verify_vs_fandom_1229.csv + a y-gated fix list fix_verify_notes_1229.json (old text -> new text).

    python3 tools/verify_vs_fandom.py
"""
import csv, json, os, re, sys, time, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UA = {"User-Agent": "Mozilla/5.0 (comic catalogue script)"}
COL = {"Seller_Notes": "Seller Notes / Variants / Caveats", "Key_Reason": "Key Issue — Why", "First_App": "1st Appearances"}
DOUBT = re.compile(r"not in collection|needs? verify|\bverify\b|unverified|unconfirmed|check cover|must identify", re.I)
SETTLED = re.compile(r"^\s*⚠️?\s*corrected\b", re.I)


def rows():
    t = open(os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts"), encoding="utf-8").read()
    a, b = t.find("comics: ["), t.find("\n  ],\n  boxes")
    keys = ("Title", "Issue", "Box", "Volume", "Year", "Entry", "Publisher", "Writer", "Artist", *COL)
    for r in t[a:b].split("\n  {")[1:]:
        yield {k: (m.group(1) if m else "") for k in keys for m in [re.search(r"\b" + k + r": `([^`]*)`", r)]}


def wiki_of(pub):
    p = (pub or "").lower()
    return "marvel" if "marvel" in p else "dc" if (p.startswith("dc") or "dc comics" in p) else ""


def page_names(c):
    """Dec 29 (Robert, by default): the own page with AND without a leading "The" (tools/full_sweep.own_titles)."""
    t = c["Title"]; tail = f" Vol {c['Volume'] or '1'} {c['Issue'].lstrip('#')}"
    first = (re.sub(r"^The ", "", t) if wiki_of(c["Publisher"]) == "marvel" else t) + tail
    alt = (t[4:] if t.startswith("The ") else "The " + t) + tail
    return [first] + [x for x in (t + tail, alt + tail) if x != first]


def page_of(c, pages=None):
    """The spelling whose page exists and whose year fits the book wins; else the first that exists."""
    names = page_names(c)
    if pages is None:
        return names[0]
    sy = c["Year"][:4]
    ok = [n for n in names if n in pages]
    for n in ok:
        y = (re.search(r"\|\s*Year\s*=\s*(\d{4})", pages[n]) or [None, ""])[1]
        if y.isdigit() and sy.isdigit() and abs(int(y) - int(sy)) <= 1:
            return n
    return ok[0] if ok else names[0]


def fetch(wiki, titles):
    got = {}
    for i in range(0, len(titles), 50):
        q = urllib.parse.urlencode(dict(action="query", prop="revisions", rvprop="content", rvslots="main", redirects=1,
                                        format="json", titles="|".join(titles[i:i + 50])))
        for k in range(3):
            try:
                d = json.load(urllib.request.urlopen(urllib.request.Request(f"https://{wiki}.fandom.com/api.php?{q}", headers=UA), timeout=40))
                break
            except Exception:      # noqa: BLE001
                d = {}; time.sleep(2 * (k + 1))
        qd = d.get("query", {}); back = {}
        for n in qd.get("normalized", []): back[n["to"]] = n["from"]
        for rd in qd.get("redirects", []): back[rd["to"]] = back.get(rd["from"], rd["from"])
        for p in qd.get("pages", {}).values():
            w = (p.get("revisions") or [{}])[0].get("slots", {}).get("main", {}).get("*", "")
            if w:
                got[back.get(p["title"], p["title"])] = w
        time.sleep(0.3)
    return got


def field(w, k):
    return [re.sub(r"\[\[|\]\]|\{\{[^|}]*\||\}\}", "", m.group(1)).strip() for m in re.finditer(r"\|\s*" + k + r"\s*=\s*([^\n|]+)", w)]


def toks(s):
    return {x for x in re.findall(r"[a-z]{3,}", (s or "").lower())}


def person_match(sheet, names):
    st = toks(sheet)
    return bool(st) and any(len(st & toks(n)) >= 1 and (toks(n) & st) >= {max(toks(n), key=len)} for n in names if toks(n))


def first_app_names(w):
    out = []
    for line in w.split("\n"):
        if re.search(r"first appearance|\{\{1st\b|\{\{First\b", line, re.I):
            out.append(line)
    return "\n".join(out).lower()


def main():
    flagged = []
    for c in rows():
        fl = [(k, c[k]) for k in COL if c[k] and not SETTLED.match(c[k]) and DOUBT.search(c[k])]
        if fl and wiki_of(c["Publisher"]):
            flagged.append((c, fl))
    pages = {}
    for wiki in ("marvel", "dc"):
        pages[wiki] = fetch(wiki, sorted({n for c, _ in flagged if wiki_of(c["Publisher"]) == wiki for n in page_names(c)}))
    report, fixes = [], []
    for c, fl in flagged:
        wiki = wiki_of(c["Publisher"]); pg = page_of(c, pages[wiki]); w = pages[wiki].get(pg, "")
        yr = (re.search(r"\|\s*Year\s*=\s*(\d{4})", w) or [None, ""])[1]
        sy = c["Year"][:4]
        page_ok = bool(w) and yr.isdigit() and sy.isdigit() and abs(int(yr) - int(sy)) <= 1
        writers = field(w, r"Writer\d+_\d+") + field(w, r"Writer\d*")
        pencils = field(w, r"Penciler\d+_\d+") + field(w, r"Penciler\d*") + field(w, r"Artist\d+_\d+")
        fa = first_app_names(w)
        for k, old in fl:
            new, why = old, []
            years = [int(y) for y in re.findall(r"\b(19[3-9]\d|20[0-3]\d)\b", old)]
            off_year = sy.isdigit() and any(abs(y - int(sy)) > 1 for y in years)
            if page_ok and not off_year:
                if re.search(r"Writer:\s*needs verify", new, re.I) and person_match(c["Writer"], writers):
                    new = re.sub(r"\s*\|?\s*Writer:\s*needs verify", "", new, flags=re.I); why.append(f"writer {c['Writer']} = page")
                if re.search(r"(?<!cover )Artist:\s*needs verify", new, re.I) and person_match(c["Artist"], pencils):
                    new = re.sub(r"\s*\|?\s*(?<!Cover )(?<!cover )Artist:\s*needs verify", "", new); why.append(f"artist {c['Artist']} = page")
                if k in ("First_App", "Key_Reason") and re.search(r"1st appearance|first appearance", new, re.I) and re.search(r"\(verify\)", new, re.I):
                    m = re.search(r"(?:1st|first) appearances?:?\s*(?:of\s+)?([^(;|\]]+)", new, re.I)
                    names = [x.strip() for x in re.split(r";|,|/| and ", m.group(1)) if x.strip()] if m else []
                    # the surname / last word must be on a first-appearance line ("Absolute" alone proves nothing)
                    hits = [x for x in names if re.findall(r"[a-z]{3,}", x.lower()) and re.findall(r"[a-z]{3,}", x.lower())[-1] in fa]
                    if names and len(hits) == len(names):
                        new = re.sub(r"\s*\(verify\)", "", new, flags=re.I); why.append("first appearance(s) on the page: " + ", ".join(hits))
            new = re.sub(r"^\s*\|\s*|\s*\|\s*$", "", new).strip()
            still = bool(DOUBT.search(new))
            report.append({"Entry": c["Entry"], "Title": c["Title"], "Issue": c["Issue"], "Volume": c["Volume"], "Year": sy, "Box": c["Box"],
                           "field": k, "page": pg if w else "(no own page)", "page_year": yr, "cleared": "; ".join(why),
                           "still_flagged": "yes" if still else "no", "old": old, "new": new})
            if new != old:
                fixes.append({"title": c["Title"], "issue": c["Issue"], "box": c["Box"], "year": c["Year"], "volume": c["Volume"],
                              "set": {COL[k]: new}, "old": {COL[k]: old},
                              "why": f"Dec 29 verify-vs-Fandom: {pg} ({yr}) - " + "; ".join(why)})
    with open(os.path.join(ROOT, "verify_vs_fandom_1229.csv"), "w", newline="", encoding="utf-8") as f:
        wr = csv.DictWriter(f, fieldnames=list(report[0]) if report else ["Entry"]); wr.writeheader(); wr.writerows(report)
    json.dump(fixes, open(os.path.join(ROOT, "fix_verify_notes_1229.json"), "w"), indent=1, ensure_ascii=False)
    books = {r["Entry"] for r in report}
    clean = {e for e in books if all(r["still_flagged"] == "no" for r in report if r["Entry"] == e)}
    print(f"Marvel/DC books with a verify note: {len(books)} · notes: {len(report)} · own page found: "
          f"{len({r['Entry'] for r in report if r['page'] != '(no own page)'})}")
    print(f"notes changed: {len(fixes)} · books fully cleared (no doubt word left in these fields): {len(clean)}")


if __name__ == "__main__":
    sys.exit(main())
