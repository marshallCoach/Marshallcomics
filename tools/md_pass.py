#!/usr/bin/env python3
"""tools/md_pass.py - the Marvel / DC Data Fix pass (Dec 24, Robert).

Two kinds of stuck Marvel / DC books:
  A. NAME VARIANTS - the wiki spells the series differently ('Batman: Black and White' = 'Batman Black and White',
     'X-Men Red' = 'X-Men: Red', 'Black Widow and Hawkeye' = 'Black Widow & Hawkeye'). Every spelling is tried as an
     exact page name '<spelling> Vol N <issue>'; a page counts only when its series name is the SAME as the book's once
     punctuation / '&' / 'The' are ignored (so 'Countdown Presents ... Wildstorm' or '... Infinity Comic' never match)
     and its Year is within 1 of the book's. Two volumes that both fit = skipped.
  B. SPECIALS (FCBD, one-shots) - a hand-checked map of book -> wiki page (SPECIALS below).
For each match it fills only what is BLANK: the cover (covers.json) and, through a fix list, Publication Date,
On Sale Date, Writer(s), Artist(s), Cover Artist. Title / volume / issue are never changed.

  python3 tools/md_pass.py            # REPORT ONLY (reads the site data) -> md_pass_proposals.json + fix_md_pass_1224.json
  python3 tools/md_pass.py --apply    # writes the proposed covers into covers.json (no wiki calls). The cells go in with:
  python3 brb_fix_rows.py fix_md_pass_1224.json --apply
Safety limit: brb_guard 'md_pass'.
"""
import json, os, re, shutil, sys, time, urllib.parse
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import brb_fandom_override as O                                   # noqa: E402
P = os.path.join(ROOT, "artifacts/comics-inventory")
COVERS, PUBLIC = os.path.join(ROOT, "covers.json"), os.path.join(P, "public/covers.json")
PROPOSALS = os.path.join(ROOT, "md_pass_proposals.json")
FIXLIST = os.path.join(ROOT, "fix_md_pass_1224.json")
# B. hand-checked (Dec 24): page exists, its Year matches the book's
SPECIALS = {
    ("Dawn of DC: Night Terrors", "FCBD", "56"): ("dc", "FCBD 2023 Dawn of DC: Knight Terrors Special Edition Vol 1 1"),
    ("Wolverine: Origin of an X-Men", "FCBD", "70"): ("marvel", "Free Comic Book Day 2009 (Wolverine: Origin of an X-Man) Vol 1 1"),
    ("X-Men: Hope", "one-shot", "12"): ("marvel", "X-Men: Hope Vol 1 1"),
    ("Avengers", "FCBD", "70"): ("marvel", "Free Comic Book Day 2012 (Avengers: Age of Ultron Point One) Vol 1 1"),
}
FIELDS = {"Pub_Date": "Publication Date", "Writer": "Writer(s)", "Artist": "Artist(s)", "Cover_Artist": "Cover Artist"}


def norm(t):
    # Dec 30 (QA phase 2): the shared key - brb_keys.title_key ("&" = and, "The" / dashes / punctuation ignored)
    from brb_keys import title_key
    return title_key(t)


def spellings(t):
    out = {t, t.replace(":", ""), t.replace(" & ", " and "), t.replace(" and ", " & "), t.replace("World's", "Worlds'"),
           re.sub(r"^The ", "", t), "The " + t}
    w = t.split(" ")
    for k in range(1, len(w)):                                   # 'X-Men Red' -> 'X-Men: Red'
        if not w[k - 1].endswith(":"):
            out.add(" ".join(w[:k]) + ": " + " ".join(w[k:]))
    return {s.strip() for s in out if s.strip()}


def books():
    import importlib.util
    spec = importlib.util.spec_from_file_location("dh", os.path.join(ROOT, "tools/data_history.py"))
    dh = importlib.util.module_from_spec(spec); spec.loader.exec_module(dh)
    t = open(os.path.join(P, "src/data/data3.ts"), encoding="utf-8").read()
    cov = json.load(open(PUBLIC))
    ck = {k for k, v in cov.items() if (v.get("url") if isinstance(v, dict) else v)}
    ovr = set(json.load(open(os.path.join(P, "public/overrides.json"))))
    a = t.find("comics: ["); b = t.find("\n  ],\n  boxes", a)
    out = []
    for r in t[a:b].split("\n  {")[1:]:
        if "Pub_Date:" not in r:
            continue
        d = {m.group(1): (m.group(2) if m.group(2) is not None else m.group(3)) for m in dh.FV.finditer(r)}
        g = lambda k: str(d.get(k, "") or "").strip()
        if not re.match(r"(marvel|dc)\b", g("Publisher").lower()) or g("Entry") in ovr or re.match(r"CC\d", g("Box")):
            continue
        ti, i, v = g("Title"), g("Issue").lstrip("#"), g("Volume")
        has = f"{ti}|||{i}|||{v or '1'}" in ck or f"{ti}|||{i}" in ck or f"{ti}|||#{i}" in ck
        blank = [k for k in FIELDS if not g(k)]
        if has and not blank:
            continue
        out.append({"title": ti, "issue": i, "vol": v, "year": g("Year")[:4], "box": g("Box"), "entry": g("Entry"),
                    "pub": g("Publisher"), "cover": not has, "blank": blank})
    return out


def find_page(fd, bk):
    """-> (wiki, page) or (None, why)."""
    if (bk["title"], bk["issue"], bk["box"]) in SPECIALS:
        return SPECIALS[(bk["title"], bk["issue"], bk["box"])]
    if not re.fullmatch(r"\d+", bk["issue"]) or not bk["year"].isdigit():
        return None, "special / non-number issue - not in the hand-checked list"
    wiki = "dc" if bk["pub"].lower().startswith("dc") else "marvel"
    names = [f"{s} Vol {n} {bk['issue']}" for s in sorted(spellings(bk["title"])) for n in range(1, 11)]
    exist = []
    import brb_mini_arcs as M
    for k in range(0, len(names), 50):
        j = M.api("Marvel" if wiki == "marvel" else "DC", {"action": "query", "titles": "|".join(names[k:k + 50])})
        exist += [p["title"] for p in (j.get("query") or {}).get("pages", []) if not p.get("missing")]
    fits = []
    for pg in dict.fromkeys(exist):
        m = re.match(r"^(.*) Vol (\d+) (\S+)$", pg)
        if not m or norm(m.group(1)) != norm(bk["title"]):
            continue
        _, wt = fd.page("Marvel" if wiki == "marvel" else "DC", pg)
        y = O.field(wt, "Year")
        if y.isdigit() and abs(int(y) - int(bk["year"])) <= 1:
            fits.append(pg)
    if len(fits) == 1:
        return wiki, fits[0]
    return None, ("ambiguous: " + " / ".join(fits)) if fits else "no page with this name spelling and year"


def main():
    if "--apply" in sys.argv:
        from brb_guard import check
        props = json.load(open(PROPOSALS))["covers"]
        cov = json.load(open(COVERS))
        todo = [p for p in props if not (cov.get(p["key"]) or {}).get("url")]
        check("md_pass", {"covers added": len(todo)})
        for p in todo:
            cov[p["key"]] = {"url": p["url"], "large": p["url"], "source": "fandom-mdpass", "link": p["link"]}
        json.dump(cov, open(COVERS, "w")); shutil.copy(COVERS, PUBLIC)
        print(f"Set {len(todo)} Marvel/DC covers ({len(props) - len(todo)} already had one). Next: the fix list, then brb_all.")
        return
    fd = O.Fandom()
    rows = books()
    print(f"Marvel / DC books on Data Fix this pass can look at: {len(rows)}", flush=True)
    covers, fixes, misses = [], [], []
    for bk in rows:
        wiki, page = find_page(fd, bk)
        tag = f"{bk['title']} #{bk['issue']} v{bk['vol']} ({bk['year']}) box {bk['box']}"
        if not wiki:
            misses.append({**bk, "why": page}); print(f"  - {tag}: {page}"); continue
        url = f"https://{wiki}.fandom.com/wiki/{urllib.parse.quote(page.replace(' ', '_'))}"
        special = (bk["title"], bk["issue"], bk["box"]) in SPECIALS   # hand-checked page: its reprint stories don't make it a collection
        tg = O.target_for(fd, url, bk["issue"], bk["title"], bk["year"], special)
        if not tg or "skip" in tg:
            misses.append({**bk, "why": (tg or {}).get("skip", "page unreadable")}); print(f"  - {tag}: unreadable"); continue
        w = tg["want"]
        got = []
        if bk["cover"] and tg.get("cover") and not any(c["key"] == f"{bk['title']}|||{bk['issue']}|||{bk['vol'] or '1'}" for c in covers):
            covers.append({"key": f"{bk['title']}|||{bk['issue']}|||{bk['vol'] or '1'}", "url": tg["cover"], "link": url,
                           "title": bk["title"], "issue": bk["issue"], "page": page}); got.append("cover")
        st = {FIELDS[k]: w[FIELDS[k]] for k in bk["blank"] if w.get(FIELDS[k])}
        if "Pub_Date" in bk["blank"] and w.get("On Sale Date"):
            st["On Sale Date"] = w["On Sale Date"]
        if st:
            fixes.append({"title": bk["title"], "issue": bk["issue"], "box": bk["box"], "year": bk["year"], "volume": bk["vol"],
                          "set": st, "old": {c: "" for c in st}, "why": f"Dec 24 Marvel/DC pass: blank cells from {page}"})
            got += list(st)
        print(f"  + {tag} <- {page}: {', '.join(got) or 'nothing blank to fill'}")
    fd.save()
    json.dump({"date": time.strftime("%Y-%m-%d"), "covers": covers, "misses": misses}, open(PROPOSALS, "w"), indent=1)
    json.dump(fixes, open(FIXLIST, "w"), indent=1, ensure_ascii=False)
    print(f"\nWOULD set {len(covers)} covers + fill {len(fixes)} books' blank cells - REPORT ONLY")


if __name__ == "__main__":
    main()
