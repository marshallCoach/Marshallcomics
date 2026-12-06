#!/usr/bin/env python3
"""brb_variant_covers.py -- show the VARIANT cover you own, not the main one (Dec 6).

covers.json holds one cover per book (Title + Issue + Volume): the main cover. Your copy can be a
variant - its notes say "Skottie Young cover", "Nakayama variant", and since Dec 6 the Cover Artist
column names that variant artist. This step finds that variant's own image on the book's Fandom
page and stores it PER COPY (Title|||Issue|||Volume|||Box) in variant_covers.json, which the app
checks before covers.json. Other copies of the same book keep the main cover. READ-ONLY on the xlsx.

Which copies: Cover Artist is filled AND the copy's notes mention that artist with "cover"/"variant"
(or the copy lives in a CC cover-buy box), AND the Fandom page's MAIN cover is by someone else.
How the variant is found: Marvel/DC Fandom issue pages list every cover as Image1, Image2, ...
with an ImageN_Text ("Skottie Young Variant") and ImageN_Artist1 fields. The first non-main image
whose text / artist / filename names your Cover Artist's surname wins. No match -> nothing changes.

Page per book: your saved Fandom link (fandom_links.json) > series_map.json > "<Title> Vol <N> <issue>".
Report-only unless --apply; guarded (brb_guard "variant_covers"); cached (variant_cover_cache.json).

    python3 brb_variant_covers.py            # report
    python3 brb_variant_covers.py --apply    # write variant_covers.json (+ public copy)
"""
import argparse, collections, json, os, re, shutil, sys, time, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
from brb_apply_arcs import newest_xlsx, ni, INV            # noqa: E402

PUB = os.path.join(ROOT, "artifacts/comics-inventory/public")
OUT = os.path.join(ROOT, "variant_covers.json")
CACHE = os.path.join(ROOT, "variant_cover_cache_v2.json")    # v2 (Dec 6): main-cover artist fields included
API = {"Marvel": "https://marvel.fandom.com/api.php", "DC": "https://dc.fandom.com/api.php"}
UA = "BRB-Comics-inventory-research/1.0 (personal collection cataloguing)"
NOTE_COLS = ["Seller Notes / Variants / Caveats", "1st Appearances", "Key Issue — Why", "Arc / Story"]


def get(url):
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=20) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception:  # noqa: BLE001
            time.sleep(3 * (attempt + 1))
    return None


def wikitext(api, page):
    d = get(api + "?" + urllib.parse.urlencode({"action": "parse", "page": page, "prop": "wikitext",
                                                "format": "json", "formatversion": 2, "redirects": 1}))
    return (d or {}).get("parse", {}).get("wikitext", "") if d is not None else None


def file_url(api, fn):
    d = get(api + "?" + urllib.parse.urlencode({"action": "query", "titles": "File:" + fn, "prop": "imageinfo",
                                                "iiprop": "url", "format": "json", "formatversion": 2}))
    for p in (d or {}).get("query", {}).get("pages", []):
        if "imageinfo" in p:
            return p["imageinfo"][0]["url"].split("/revision/")[0]
    return None


def covers_on_page(wt):
    """[(n, filename, text, artists)] for Image1..ImageN, in order."""
    out = {}
    for m in re.finditer(r"(?im)^\|\s*Image(\d+)\s*=\s*([^\n|]+)", wt or ""):
        out.setdefault(int(m.group(1)), {})["file"] = m.group(2).strip()
    for m in re.finditer(r"(?im)^\|\s*Image(\d+)_Text\s*=\s*([^\n]+)", wt or ""):
        out.setdefault(int(m.group(1)), {})["text"] = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]", r"\1", m.group(2))
    for m in re.finditer(r"(?im)^\|\s*Image(\d+)_Artist\d*\s*=\s*([^\n|]+)", wt or ""):
        out.setdefault(int(m.group(1)), {}).setdefault("artists", []).append(m.group(2).strip())
    # Dec 6: DC pages name the MAIN cover's artist in CoverArtist1 / Cover Artist (not Image1_Artist) - without
    # it, Absolute Batman #1's own Dragotta variant looked like "a variant by the cover artist".
    for m in re.finditer(r"(?im)^\|\s*Cover\s?_?Artists?\d*(?:_\d+)?\s*=\s*([^\n|]+)", wt or ""):
        out.setdefault(1, {}).setdefault("artists", []).append(m.group(1).strip())
    return [(n, v.get("file", ""), v.get("text", ""), " ".join(v.get("artists", []))) for n, v in sorted(out.items()) if v.get("file")]


def surname(name):
    first = re.split(r"\s*(?:&|,|;|/| and )\s*", str(name or "").strip())[0]
    parts = [p for p in re.findall(r"[A-Za-z][A-Za-z'\-]+", first) if p.lower() not in ("jr", "sr", "iii")]
    return parts[-1].lower() if parts else ""


def note_tag(notes):
    """'b'..'h' when the notes say "Cover B" / "B Cover" / "Variant C"; '1:25' for a ratio variant; else ''.
    Cover A is the main cover, so it is never a tag."""
    m = re.search(r"\b(?:cover|variant)\s+([b-h])\b|\b([b-h])\s+cover\b", notes or "")
    if m:
        return (m.group(1) or m.group(2)).lower()
    m = re.search(r"\b1\s*:\s*(\d{1,4})\b", notes or "")
    return f"1:{m.group(1)}" if m else ""


def tag_matches(tag, cover):
    """Does a Fandom cover (n, file, text, artists) carry this letter / ratio in its caption or file name?"""
    text, fn = str(cover[2] or "").lower(), str(cover[1] or "").lower()
    if tag.startswith("1:"):
        r = tag[2:]
        return bool(re.search(rf"\b1\s*:\s*{r}\b|\b1\s+in\s+{r}\b", text) or re.search(rf"1[-_:]{r}\b", fn))
    return bool(re.search(rf"\b(?:cover|variant)\s+{tag}\b|\b{tag}\s+cover\b", text)
                or re.search(rf"[_ ](?:cover_?|variant_?)?{tag}(?:[_ .]|$)", fn.rsplit(".", 1)[0] + "."))


def page_for(title, vol, issue, links, smap):
    u = links.get(f"{title.lower()}|||{issue}")
    m = re.match(r"https?://(marvel|dc)\.fandom\.com/wiki/(.+)", u or "")
    if m:
        return ("Marvel" if m.group(1) == "marvel" else "DC"), urllib.parse.unquote(m.group(2)).replace("_", " ")
    s = smap.get(f"{title}|||{vol}")
    if s and s.get("fandom") and s.get("wiki") in API:
        return s["wiki"], f"{s['fandom']} {issue}"
    return None, f"{title} Vol {vol} {issue}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--limit", type=int, default=0)
    a = ap.parse_args()
    import openpyxl
    src = newest_xlsx()
    wb = openpyxl.load_workbook(src, read_only=True, data_only=True)
    ws = [w for w in wb.worksheets if w.title.startswith(INV)][-1]
    rows = ws.iter_rows(values_only=True)
    H = [str(h).strip() if h is not None else "" for h in next(rows)]
    g = lambda r, n: r[H.index(n)] if n in H else None
    links = json.load(open(os.path.join(PUB, "fandom_links.json"))) if os.path.exists(os.path.join(PUB, "fandom_links.json")) else {}
    smap = json.load(open(os.path.join(ROOT, "series_map.json"))) if os.path.exists(os.path.join(ROOT, "series_map.json")) else {}
    cache = json.load(open(CACHE)) if os.path.exists(CACHE) else {}
    old = json.load(open(OUT)) if os.path.exists(OUT) else {}

    cands = []
    note_vols = collections.defaultdict(set)      # (title, issue, artist surname or tag) -> {(volume, year)} whose notes name it
    for r in rows:
        t = str(g(r, "Title") or "").strip()
        ca = str(g(r, "Cover Artist") or "").strip()
        sn = surname(ca)
        box = str(g(r, "Box #") or "").strip()
        notes = " | ".join(str(g(r, c) or "") for c in NOTE_COLS).lower()
        tag = note_tag(notes)                     # Dec 6: "cover b" / "1:25" in the notes
        if not t or not (sn or tag):
            continue
        noted = bool(sn and re.search(rf"\b{re.escape(sn)}\b[^|]{{0,40}}\b(cover|variant)\b", notes))
        if not (noted or tag or re.match(r"(?i)^CC\d", box)):
            continue
        for k in ([sn] if noted else []) + ([f"tag:{tag}"] if tag else []):
            note_vols[(t, ni(g(r, "Issue #")), k)].add((ni(g(r, "Volume")) or "1", str(g(r, "Year") or "")[:4]))
        pub = str(g(r, "Publisher") or "")
        wiki = "Marvel" if pub.startswith("Marvel") else "DC" if pub.startswith("DC") else None
        vol = ni(g(r, "Volume")) or "1"
        iss = ni(g(r, "Issue #"))
        cands.append((t, iss, vol, box, ca, sn, wiki, str(g(r, "Year") or "")[:4], tag))
    if a.limit:
        cands = cands[:a.limit]
    print(f"SOURCE: {os.path.basename(src)}   copies whose notes / box say they're a variant (artist, cover letter or ratio): {len(cands)}")

    st, found, copied = collections.Counter(), {}, []
    for n, (t, iss, vol, box, ca, sn, wiki0, year, tag) in enumerate(cands, 1):
        # CLAUDE.md "Title + Issue + VOLUME" rule: the same variant note on 2+ volumes of one title+issue was
        # copied across them - only the newest volume (the note's era) is trusted; the rest wait for Box Day.
        vols = note_vols.get((t, iss, f"tag:{tag}" if tag else sn), set())
        if len({v for v, _ in vols}) > 1 and year != max(y for _, y in vols):
            st["note copied across volumes - Box Day"] += 1; copied.append((t, iss, vol, year, box)); continue
        wiki, page = page_for(t, vol, iss, links, smap)
        wiki = wiki or wiki0
        if wiki not in API:
            st["not Marvel/DC - skipped"] += 1; continue
        ck = f"{wiki}|{page}"
        if ck not in cache:
            wt = wikitext(API[wiki], page)
            if wt is None:
                print("Fandom unreachable - progress cached, re-run to resume")
                json.dump(cache, open(CACHE, "w"), indent=0); sys.exit(75)
            cache[ck] = covers_on_page(wt)
            if n % 25 == 0:
                json.dump(cache, open(CACHE, "w"), indent=0); print(f"  ...{n}/{len(cands)}")
            time.sleep(0.4)
        covers = cache[ck]
        if not covers:
            st["no Fandom page / no covers listed"] += 1; continue
        names = lambda c: f"{c[2]} {c[3]} {c[1]}".lower()
        clean = lambda hs: next((c for c in hs if "textless" not in names(c) and "virgin" not in names(c)), hs[0] if hs else None)
        hit, how = None, ""
        if tag:                                       # letter / ratio named in the notes wins - it's exact
            hit, how = clean([c for c in covers[1:] if tag_matches(tag, c)]), "letter/ratio"
            if not hit and not sn:
                st[f"cover {tag} not captioned on the page - left alone"] += 1; continue
        if not hit:
            if sn in names(covers[0]):
                st["main cover is already by this artist - nothing to change"] += 1; continue
            hit, how = clean([c for c in covers[1:] if sn and sn in names(c)]), "artist"
        if not hit:
            st["no variant by this artist / letter on the page"] += 1; continue
        fk = f"{wiki}|File:{hit[1]}"
        if fk not in cache:
            cache[fk] = file_url(API[wiki], hit[1]) or ""
            time.sleep(0.3)
        if not cache[fk]:
            st["variant image file not found"] += 1; continue
        key = f"{t}|||{iss}|||{vol}|||{box}"
        found[key] = {"url": cache[fk], "large": cache[fk], "artist": ca, "text": hit[2].strip()[:80] or f"Cover {tag.upper()}" if tag else hit[2].strip()[:80],
                      "page": page, "source": "fandom-variant", "matched_by": how}
        st[f"VARIANT COVER FOUND (by {how})"] += 1
    json.dump(cache, open(CACHE, "w"), indent=0)

    new = {k: v for k, v in found.items() if old.get(k, {}).get("url") != v["url"]}
    for k, v in st.most_common():
        print(f"  {v:>5}  {k}")
    print(f"\nnew or changed: {len(new)}  (already saved: {len(found) - len(new)})")
    if copied:
        print(f"skipped {len(copied)} copies whose variant note also sits on another volume (BOX_DAY.md), e.g.:")
        for t, iss, vol, year, box in copied[:6]:
            print(f"    {t} #{iss} Vol {vol} ({year}) box {box}")
    for k, v in list(new.items())[:20]:
        print(f"    {k.split('|||')[0][:34]:<35} #{k.split('|||')[1]:<5} box {k.split('|||')[3]:<5} -> {v['text'] or v['artist']}")
    if not a.apply:
        print("\nREPORT ONLY - re-run with --apply to save them (variant_covers.json)"); return
    if not new:
        print("nothing to write"); return
    from brb_guard import check
    check("variant_covers", {"variant covers set": len(new)})
    old.update(found)
    json.dump(dict(sorted(old.items())), open(OUT, "w"), indent=1, ensure_ascii=False)
    os.makedirs(PUB, exist_ok=True)
    shutil.copyfile(OUT, os.path.join(PUB, "variant_covers.json"))
    print(f"WROTE variant_covers.json (+ public copy): {len(new)} new/changed, {len(old)} total")


if __name__ == "__main__":
    main()
