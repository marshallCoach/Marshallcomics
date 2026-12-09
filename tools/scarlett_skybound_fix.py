#!/usr/bin/env python3
"""Dec 9: build scarlett_skybound_1209.json - Scarlett #1-3, #5 (Box 66) are filed as "DC (Jinxworld) 1993, Bendis /
Maleev", but their own notes say Kelly Thompson, and #4 (Box 67) is Image/Skybound 2024 by Kelly Thompson: they are
Scarlett (Skybound, Energon Universe). Reads gijoe.fandom.com (Scarlett_(Skybound)_01..05) through the same reader
brb_apply_fandom_pages uses, and writes a fix list ONLY (nothing touches the sheet - apply it with brb_fix_rows.py).
Runs on the Mac (the cloud session can't reach that wiki).   python3 tools/scarlett_skybound_fix.py
"""
import json, os, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import brb_apply_fandom_pages as F   # noqa: E402

ROWS = {"1": "4862", "2": "4863", "3": "4864", "5": "4865"}     # entry # of each Box 66 row
BASE, TITLE, VOL = "https://gijoe.fandom.com/api.php", "Scarlett (Skybound)", "ISSUE:s:"
MON = {m: i for i, m in enumerate("january february march april may june july august september october november december".split(), 1)}


def wiki_date(iss):
    """(date 'YYYY-MM-DD' or 'YYYY-MM-00', year, raw line) from the page's own date/release line - never guessed."""
    import re, urllib.parse, urllib.request
    for page in (f"{TITLE} {iss}", f"{TITLE} 0{iss}"):
        u = BASE + "?" + urllib.parse.urlencode({"action": "parse", "page": page, "prop": "wikitext", "format": "json", "formatversion": 2, "redirects": 1})
        try:
            wt = json.load(urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "brb-comics/1.0"}), timeout=30)).get("parse", {}).get("wikitext", "")
        except Exception:
            wt = ""
        if not wt:
            continue
        for line in wt.splitlines():
            if re.search(r"date|release|publish|on.?sale", line, re.I) and re.search(r"(19|20)\d\d", line):
                iso = re.search(r"((?:19|20)\d\d)-(\d\d)-(\d\d)", line)
                if iso:
                    return iso.group(0), int(iso.group(1)), line.strip()
                y = int(re.search(r"((?:19|20)\d\d)", line).group(1))
                mo = next((MON[w.lower()] for w in re.findall(r"[A-Za-z]+", line) if w.lower() in MON), 0)
                d = re.search(r"\b(\d{1,2})(?:st|nd|rd|th)?\b(?!\d)", re.sub(r"(19|20)\d\d", "", line))
                day = int(d.group(1)) if d and mo and 1 <= int(d.group(1)) <= 31 else 0
                return (f"{y}-{mo:02d}-{day:02d}" if mo else str(y)), y, line.strip()
        # Dec 9: no keyword line - try any line with a month name + year, then a "<year> comics" category
        for line in wt.splitlines():
            if re.search(r"(19|20)\d\d", line) and any(w.lower() in MON for w in re.findall(r"[A-Za-z]+", line)):
                y = int(re.search(r"((?:19|20)\d\d)", line).group(1))
                mo = next(MON[w.lower()] for w in re.findall(r"[A-Za-z]+", line) if w.lower() in MON)
                return f"{y}-{mo:02d}-00", y, line.strip()
        cat = re.search(r"\[\[Category:[^\]]*?((?:19|20)\d\d)[^\]]*\]\]", wt)
        if cat:
            return str(int(cat.group(1))), int(cat.group(1)), cat.group(0)
        print(f"  --- {page}: no date anywhere; its first template lines (paste these to Claude) ---")
        for line in [l for l in wt.splitlines() if l.strip().startswith(("|", "{{"))][:25]:
            print("    " + line[:120])
        return None, None, "(no date line on the page)"
    return None, None, "(page not found)"


fixes, missing = [], []
for iss, ent in ROWS.items():
    res = F.fetch_page(BASE, TITLE, VOL, iss)          # tries "1" then "01"
    if not res:
        missing.append(iss); continue
    _img, date, year, cred = res
    if not year:     # Dec 9: this wiki's date line isn't the DC/Marvel shape - read it from the raw page
        date, year, raw = wiki_date(iss)
        print(f"  #{iss} date line on the wiki: {raw!r}")
    if not year:
        missing.append(iss); continue
    st = {"Publisher": "Image", "Imprint": "Skybound", "Year": int(year)}
    if date:
        st["Publication Date"] = date
    for role, col in (("writer", "Writer(s)"), ("artist", "Artist(s)"), ("cover", "Cover Artist")):
        if cred.get(role):
            st[col] = " & ".join(cred[role][:2])
    fixes.append({"title": "Scarlett", "issue": iss, "box": "66", "year": "1993", "volume": "1", "where": {"#": ent},
                  "set": st, "old": {"Publisher": "DC (Jinxworld)", "Year": "1993"},
                  "why": f"gijoe.fandom.com Scarlett_(Skybound)_0{iss}: {date or year}, {cred}; the row's own notes say Kelly Thompson"})
    print(f"  #{iss} (#{ent}): " + ", ".join(f"{k} -> {v!r}" for k, v in st.items()))
if missing:
    print("  no page found for #" + ", #".join(missing) + " - left out")
if not fixes:
    sys.exit("nothing found - no fix list written")
out = os.path.join(ROOT, "scarlett_skybound_1209.json")
json.dump(fixes, open(out, "w"), indent=1, ensure_ascii=False)
print(f"wrote {os.path.basename(out)}: {len(fixes)} rows. Review above, then: python3 brb_fix_rows.py scarlett_skybound_1209.json")
