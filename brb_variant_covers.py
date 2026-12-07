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
Report-only unless --apply; guarded (brb_guard "variant_covers"); cached (variant_cover_cache_v3.json).
Dec 7: reads DC pages ("Image =", ImageNText, CoverNArtist = the artist of cover B/C/D), uses the artist the
NOTES name over the Cover Artist column, ignores a saved link that is another volume's page and REMOVES saved
covers that came from one (CLAUDE.md: Title + Issue + VOLUME).

    python3 brb_variant_covers.py            # report
    python3 brb_variant_covers.py --apply    # write variant_covers.json (+ public copy)
"""
import argparse, collections, json, os, re, shutil, sys, time, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
from brb_apply_arcs import newest_xlsx, ni, INV            # noqa: E402

PUB = os.path.join(ROOT, "artifacts/comics-inventory/public")
OUT = os.path.join(ROOT, "variant_covers.json")
CACHE = os.path.join(ROOT, "variant_cover_cache_v3.json")    # v3 (Dec 7): DC "Image =" / ImageNText / CoverNArtist read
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
    # Dec 7: DC pages write the main cover as "Image =" (no number) and captions as "Image4Text" (no underscore)
    for m in re.finditer(r"(?im)^\|\s*Image(\d*)\s*=[ \t]*([^\n|]*)", wt or ""):
        f = m.group(2).replace("\u200e", "").strip()
        if f:
            out.setdefault(int(m.group(1) or 1), {})["file"] = f
    for m in re.finditer(r"(?im)^\|\s*Image(\d*)_?Text\s*=[ \t]*([^\n]*)", wt or ""):
        out.setdefault(int(m.group(1) or 1), {})["text"] = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]", r"\1", m.group(2)).strip()
    for m in re.finditer(r"(?im)^\|\s*Image(\d+)_Artist\d*\s*=\s*([^\n|]+)", wt or ""):
        out.setdefault(int(m.group(1)), {}).setdefault("artists", []).append(m.group(2).strip())
    # Dec 6: DC pages name the MAIN cover's artist in CoverArtist1 / Cover Artist (not Image1_Artist) - without
    # it, Absolute Batman #1's own Dragotta variant looked like "a variant by the cover artist".
    for m in re.finditer(r"(?im)^\|\s*Cover\s?_?Artists?\d*(?:_\d+)?\s*=[ \t]*([^\n|]+)", wt or ""):
        if m.group(1).strip():
            out.setdefault(1, {}).setdefault("artists", []).append(m.group(1).strip())
    return [(n, v.get("file", ""), v.get("text", ""), " ".join(v.get("artists", []))) for n, v in sorted(out.items()) if v.get("file")]


def letter_artists(wt):
    """Dec 7: DC pages name each cover's artist by position - Cover2Artist1 = cover B, Cover3Artist1 = cover C."""
    la = {}
    for m in re.finditer(r"(?im)^\|\s*Cover(\d+)_?Artist\d*\s*=[ \t]*([^\n|]+)", wt or ""):
        n, a = int(m.group(1)), m.group(2).strip()
        if a and 2 <= n <= 8:
            la.setdefault("bcdefgh"[n - 2], a)
    return la


NOT_A_NAME = {"card", "stock", "spot", "foil", "glow", "dark", "sketch", "virgin", "connecting", "homage", "variant",
              "cover", "covers", "legacy", "ratio", "incentive", "retailer", "foil", "the", "a", "an", "of", "and",
              "black", "white", "blank", "textless", "premium", "edition", "exclusive", "convention", "store", "trade",
              "dress", "logo", "wraparound", "wrap", "open", "order", "main", "regular", "standard", "new", "print",
              "comics", "comic", "action", "marvel", "dc", "color", "colour", "block", "red", "blue", "green", "gold",
              "silver", "artifact", "artifacts", "printing", "many", "most", "valuable", "which", "copy", "series",
              "anniversary", "movie", "photo", "video", "game", "gamer", "headshot", "team", "character", "party"}


def note_artist(notes):
    """Dec 7: the artist the NOTES name for this copy's cover, e.g. "cover c (lucio parrillo variant)" or
    "david nakayama cover" - often a different person from the Cover Artist column. '' when none."""
    for pat in (r"\bcover [b-h]\s*[(:\-–—]?\s*(?=((?:[^\W\d_]|['\-])+(?: (?:[^\W\d_]|['\-])+){1,2}?)\s+(?:card|spot|foil|glow|sketch|virgin|variant|cover))",
                # a name at the START of a note / sentence, then up to 4 words, then cover/variant:
                # "alex ross marvel dimensions variant" -> ross (never "dimensions")
                r"(?:^|[.;(|,]\s*)(?=((?:[^\W\d_]|['\-])+ (?:[^\W\d_]|['\-])+)(?: [^\s|]+){0,4}?\s+(?:cover|variant)\b)"):
        for m in re.finditer(pat, notes or ""):
            # a person's name comes FIRST: "stevan subić glow-in-the-dark card stock" -> subić, never "glow-in-the-dark"
            first2 = m.group(1).split()[:2]
            if len(first2) == 2 and not any(w in NOT_A_NAME or not re.fullmatch(r"(?:[^\W\d_]|['\-]){2,}", w) or w.count("-") > 1
                                             for w in first2):
                return first2[1]
    return ""


COVER_WORDS = ("variant", "connecting", "cover", "virgin", "textless", "sketch", "foil", "wraparound", "homage", "ratio")


def names_artist(sn, c):
    """Dec 7: is this Fandom cover (n, file, text, artists) BY the surname? The artists field counts as-is; in the
    caption / file name the surname must read as a name - after a first name ("David Nakayama ...") or right before
    a cover word ("Young Variant") - so "Young Guns Variant" is not a Skottie Young cover."""
    if has_name(sn, str(c[3] or "").lower()):
        return True
    for txt in (str(c[2] or ""), re.sub(r"\.[a-z]{3,4}$", "", str(c[1] or ""))):
        words = re.findall(r"(?:[^\W\d_]|['\-])+|\d+(?::\d+)?", txt.lower().replace("_", " "))
        for i, w in enumerate(words):
            if has_name(sn, w):
                prev = words[i - 1] if i else ""
                nxt = words[i + 1] if i + 1 < len(words) else ""
                if nxt in COVER_WORDS or nxt == "" or (prev and prev not in NOT_A_NAME and prev not in COVER_WORDS
                                                        and not re.fullmatch(r"vol|\d+", prev)):
                    return True
    return False


def has_name(sn, text):
    """Surname in the text - also with one typo for long names (Fandom has "Nakayma Variant")."""
    if not sn:
        return False
    if re.search(rf"(?<![^\W\d_]){re.escape(sn)}(?![^\W\d_])", text):
        return True
    if len(sn) < 6:
        return False
    for w in re.findall(r"(?:[^\W\d_]|['\-])+", text):
        if abs(len(w) - len(sn)) <= 1 and len(w) >= 5:
            a, b = (w, sn) if len(w) <= len(sn) else (sn, w)
            if len(a) == len(b):
                if sum(x != y for x, y in zip(a, b)) <= 1:
                    return True
            elif any(b[:i] + b[i + 1:] == a for i in range(len(b))):
                return True
    return False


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


def _norm(t):
    return re.sub(r"[^a-z0-9]+", " ", re.sub(r"^the ", "", str(t or "").lower())).strip()


def other_volume(title, vol, page):
    """True when page is '<same series> Vol N <issue>' with N != the sheet's volume."""
    m = re.match(r"^(.*) Vol (\d+) [^ ]+$", page or "")
    return bool(m and _norm(m.group(1)) == _norm(title) and m.group(2) != str(vol or "1"))


def link_for(links, title, issue, vol):
    """Your saved link for THIS volume: 'title|||issue|||vol', then '|||*' (renamed series); the pre-Dec 7
    two-part key 'title|||issue' still read during the switch-over (other_volume() then guards it)."""
    t = str(title or "").lower()
    return (links.get(f"{t}|||{issue}|||{vol or '1'}") or links.get(f"{t}|||{issue}|||*")
            or links.get(f"{t}|||{issue}"))


def page_for(title, vol, issue, links, smap):
    u = link_for(links, title, issue, vol)
    m = re.match(r"https?://(marvel|dc)\.fandom\.com/wiki/(.+)", u or "")
    if m:
        pg = urllib.parse.unquote(m.group(2)).replace("_", " ")
        # Dec 7: fandom_links is keyed Title + Issue (no volume), so it can hold ANOTHER volume's page
        # (Black Panther #1 Vol 9 got the Vol 6 Ross variant). Same series name + different Vol -> not ours.
        if not other_volume(title, vol, pg):
            return ("Marvel" if m.group(1) == "marvel" else "DC"), pg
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
        nsn = note_artist(notes)                  # Dec 7: the artist the NOTES name ("cover c (lucio parrillo variant)")
        if nsn == sn:
            nsn = ""
        if not t or not (sn or tag or nsn):
            continue
        noted = bool(sn and re.search(rf"\b{re.escape(sn)}\b[^|]{{0,40}}\b(cover|variant)\b", notes))
        if not (noted or tag or nsn or re.match(r"(?i)^CC\d", box)):
            continue
        for k in ([sn] if noted else []) + ([nsn] if nsn else []) + ([f"tag:{tag}"] if tag else []):
            note_vols[(t, ni(g(r, "Issue #")), k)].add((ni(g(r, "Volume")) or "1", str(g(r, "Year") or "")[:4]))
        pub = str(g(r, "Publisher") or "")
        wiki = "Marvel" if pub.startswith("Marvel") else "DC" if pub.startswith("DC") else None
        vol = ni(g(r, "Volume")) or "1"
        iss = ni(g(r, "Issue #"))
        cands.append((t, iss, vol, box, ca, sn, wiki, str(g(r, "Year") or "")[:4], tag, nsn))
    if a.limit:
        cands = cands[:a.limit]
    print(f"SOURCE: {os.path.basename(src)}   copies whose notes / box say they're a variant (artist, cover letter or ratio): {len(cands)}")

    st, found, copied = collections.Counter(), {}, []
    stale = {}                                    # Dec 7: saved covers taken from ANOTHER volume's page -> removed
    for k, v in old.items():
        kt, _, kv, _ = (k.split("|||") + ["", "", "", ""])[:4]
        if v.get("source") == "fandom-variant" and other_volume(kt, kv, v.get("page", "")):
            stale[k] = v
    for n, (t, iss, vol, box, ca, sn, wiki0, year, tag, nsn) in enumerate(cands, 1):
        # CLAUDE.md "Title + Issue + VOLUME" rule: the same variant note on 2+ volumes of one title+issue was
        # copied across them - only the newest volume (the note's era) is trusted; the rest wait for Box Day.
        vols = note_vols.get((t, iss, f"tag:{tag}" if tag else (nsn or sn)), set())
        if len({v for v, _ in vols}) > 1 and year != max(y for _, y in vols):
            st["note copied across volumes - Box Day"] += 1; copied.append((t, iss, vol, year, box)); continue
        wiki, page = page_for(t, vol, iss, links, smap)
        wiki = wiki or wiki0
        _lk = link_for(links, t, iss, vol)
        if _lk and other_volume(t, vol, urllib.parse.unquote(_lk.rsplit("/wiki/", 1)[-1]).replace("_", " ")):
            st["(saved Fandom link is another volume - ignored, sheet volume used)"] += 1
        if wiki not in API:
            st["not Marvel/DC - skipped"] += 1; continue
        ck = f"{wiki}|{page}"
        if ck not in cache:
            wt = wikitext(API[wiki], page)
            if wt is None:
                print("Fandom unreachable - progress cached, re-run to resume")
                json.dump(cache, open(CACHE, "w"), indent=0); sys.exit(75)
            cache[ck] = {"img": covers_on_page(wt), "let": letter_artists(wt)}
            if n % 25 == 0:
                json.dump(cache, open(CACHE, "w"), indent=0); print(f"  ...{n}/{len(cands)}")
            time.sleep(0.4)
        rec = cache[ck]
        covers = rec.get("img", []) if isinstance(rec, dict) else rec
        lets = rec.get("let", {}) if isinstance(rec, dict) else {}
        if not covers:
            st["no Fandom page / no covers listed"] += 1; continue
        names = lambda c: f"{c[2]} {c[3]} {c[1]}".lower().replace("_", " ")
        # a textless / virgin image only when it is the ONLY image of the matched cover (DC often uploads
        # just the textless one) - the right art without a logo beats the wrong cover
        clean = lambda hs: next((c for c in hs if "textless" not in names(c) and "virgin" not in names(c)), hs[0] if hs else None)
        hit, how = None, ""
        if tag:                                       # letter / ratio named in the notes wins - it's exact
            hit, how = clean([c for c in covers[1:] if tag_matches(tag, c)]), "letter/ratio"
            # Dec 7: DC pages rarely caption "Cover C" - but they name cover C's artist (Cover3Artist1);
            # that artist's image on the page is the one
            la = surname(lets.get(tag, "")) if not tag.startswith("1:") else ""
            if not hit and la and not has_name(la, names(covers[0])):
                hit, how = clean([c for c in covers[1:] if has_name(la, names(c))]), "letter/ratio"
            if not hit and not (sn or nsn):
                st[f"cover {tag} not captioned on the page - left alone"] += 1; continue
        if not hit:
            want = nsn or sn                          # the artist the notes name beats the column
            if has_name(want, names(covers[0])):
                st["main cover is already by this artist - nothing to change"] += 1; continue
            hit, how = clean([c for c in covers[1:] if names_artist(want, c)]), "artist"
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
    stale = {k: v for k, v in stale.items() if k not in found}
    for k, v in st.most_common():
        print(f"  {v:>5}  {k}")
    print(f"\nnew or changed: {len(new)}  (already saved: {len(found) - len(new)})")
    if copied:
        print(f"skipped {len(copied)} copies whose variant note also sits on another volume (BOX_DAY.md), e.g.:")
        for t, iss, vol, year, box in copied[:6]:
            print(f"    {t} #{iss} Vol {vol} ({year}) box {box}")
    for k, v in list(new.items())[:40]:
        print(f"    {k.split('|||')[0][:34]:<35} #{k.split('|||')[1]:<5} v{k.split('|||')[2]:<3} box {k.split('|||')[3]:<5} -> {v['text'] or v['artist']}  [{v['page']}]")
    if stale:
        print(f"\nREMOVE {len(stale)} saved variant cover(s) taken from ANOTHER volume's page (wrong image on the app):")
        for k, v in stale.items():
            print(f"    {k.replace('|||', ' | ')}  <- {v.get('page')}")
    if not a.apply:
        print("\nREPORT ONLY - re-run with --apply to save them (variant_covers.json)"); return
    if not new and not stale:
        print("nothing to write"); return
    from brb_guard import check
    check("variant_covers", {"variant covers set": len(new) + len(stale)})
    for k in stale:
        old.pop(k, None)
    old.update(found)
    json.dump(dict(sorted(old.items())), open(OUT, "w"), indent=1, ensure_ascii=False)
    os.makedirs(PUB, exist_ok=True)
    shutil.copyfile(OUT, os.path.join(PUB, "variant_covers.json"))
    print(f"WROTE variant_covers.json (+ public copy): {len(new)} new/changed, {len(stale)} removed, {len(old)} total")


if __name__ == "__main__":
    main()
