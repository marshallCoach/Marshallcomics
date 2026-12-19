#!/usr/bin/env python3
"""
brb_apply_series_map.py -- turn your Data Fix "Series match" decisions into
series_map.json (lookup only: your titles stay as they are) and, where you chose
"Map + rename", a title alias (applied by brb_apply_title_aliases.py, which also
copies the covers across to the new title).

Decisions (problem "series-match" in data-fixes*.json):
  map:<Fandom series page>        e.g. map:IVX Vol 1
  maprename:<Fandom series page>  map it AND rename your title to the page's title
  link:<pasted Fandom URL>        series or issue page; the series is read off the URL
  skip-series                     not on Fandom - stop asking

    python3 brb_apply_series_map.py            # dry run
    python3 brb_apply_series_map.py --apply    # writes series_map.json (+ title_aliases.json)
Then re-run the arc fetch for the newly mapped series (cached pages cost nothing):
    python3 brb_arc_fetch.py && python3 brb_arc_extract.py
    python3 brb_apply_arcs.py --fill-only          (dry run, then --apply)
"""
import argparse, glob, json, os, re, shutil, urllib.parse

ROOT = os.path.dirname(os.path.abspath(__file__))
MAP = os.path.join(ROOT, "series_map.json")
PUB = os.path.join(ROOT, "artifacts/comics-inventory/public/series_map.json")
_RJ = os.path.join(ROOT, "series_map_reject.json")
REJECTED = json.load(open(_RJ)).get("rejected", {}) if os.path.exists(_RJ) else {}   # Dec 14: never re-add these
HELD_PUB = os.path.join(ROOT, "artifacts/comics-inventory/public/series_held.json")
FIT_MIN = 0.75   # share of YOUR title's words that must appear in the Fandom series name

# A collected edition is never "the series" for single issues: Nov 26 'The Immortal Iron Fist'
# was mapped to 'Immortal Iron Fist & The Immortal Weapons Omnibus Vol 1' (its "#1" is the 2023
# hardcover), so every issue link pointed at omnibus pages that don't exist.
COLLECTION_RE = re.compile(r"\b(?:omnibus|tpb|hc|hardcover|trade paperback|complete collection|epic collection|"
                           r"masterworks|compendium|treasury edition|box set|graphic novel|ogn|by the numbers)\b", re.I)


def is_collection(fandom):
    return bool(COLLECTION_RE.search(re.sub(r"\s+Vol \d+$", "", str(fandom or ""))))

_STOP = {"the", "vol", "of", "a", "an", "comic", "comics", "special", "tpb"}


def _words(s):
    s = str(s or "").lower().replace("&", " and ").replace("giant-size", "giant").replace("giant size", "giant")
    return set(re.findall(r"[a-z0-9]+", re.sub(r"[.']", "", s))) - _STOP


def title_fit(title, fandom):
    """0..1 - how much of your title the Fandom series name actually contains.
    A year match alone proves nothing for a one-shot: Nov 17 'Map all green'
    sent 'Low Slain' to Crime Syndicate and 'What If? Magic' to Strange Academy:
    Finals because those happened to have a #1 the same year."""
    base = re.sub(r"\s+Vol \d+$", "", str(fandom or ""))
    squash = lambda x: re.sub(r"[^a-z0-9]", "", re.sub(r"^the\s+", "", x.lower()))
    if squash(title) and squash(title) == squash(base):
        return 1.0
    a, b = _words(title), _words(base)
    return len(a & b) / len(a) if a and b else 0.0
ALIASES = os.path.join(ROOT, "title_aliases.json")


def norm_key(t):                                   # same as brb_apply_title_aliases.norm_key
    return re.sub(r"[^a-z0-9]+", " ", str(t or "").lower()).strip()


def base_from_url(u):
    p = urllib.parse.unquote(urllib.parse.urlparse(u).path.split("/wiki/", 1)[-1]).replace("_", " ")
    m = re.match(r"^(.+? Vol \d+)(?: \d+(?:\.\d+)?)?$", p)
    return m.group(1) if m else None


_titles = None
def sheet_titles():
    """Lower-case titles in the newest workbook ('' set when there is none - then nothing is dropped)."""
    global _titles
    if _titles is None:
        _titles = set()
        try:
            import openpyxl
            from brb_apply_arcs import newest_xlsx, INV
            f = newest_xlsx()
            if f:
                wb = openpyxl.load_workbook(f, read_only=True)
                ws = [w for w in wb.worksheets if w.title.startswith(INV)][-1]
                rows = ws.iter_rows(values_only=True)
                h = [str(x or "").strip() for x in next(rows)]
                ct = h.index("Title")
                _titles = {str(r[ct] or "").strip().lower() for r in rows if r and r[ct]}
        except (Exception, SystemExit):  # noqa: BLE001  (newest_xlsx exits when there is no workbook)
            _titles = set()
    return _titles


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    a = ap.parse_args()
    smap = json.load(open(MAP)) if os.path.exists(MAP) else {}
    aliases = json.load(open(ALIASES)) if os.path.exists(ALIASES) else {}
    paths = set()
    # Dec 13: archived exports too - a decision made in an export that was consumed before this step could read it
    # (or that the step rejected then) used to be lost for good: 15 series cards never applied
    for d in (os.path.expanduser("~/Downloads"), ROOT, os.path.join(ROOT, "processed_exports")):
        paths |= set(glob.glob(os.path.join(d, "data-fixes*.json"))) | set(glob.glob(os.path.join(d, "*_data-fixes*.json")))
    dec = {}
    for p in sorted(paths, key=os.path.getmtime):
        try:
            recs = json.load(open(p))
        except Exception:  # noqa: BLE001
            continue
        for r in recs if isinstance(recs, list) else []:
            if isinstance(r, dict) and r.get("problem") == "series-match":
                dec[f"{r.get('title', '')}|||{r.get('vol') or r.get('issue') or '1'}"] = r
    changes, held_new = [], {}
    for key, r in dec.items():
        title = key.split("|||")[0]
        v = str(r.get("value", ""))
        if v == "skip-series":
            new = {"fandom": None, "skip": True}
        elif v.startswith("map:") or v.startswith("map!:") or v.startswith("maprename:"):
            # map: = bulk/unreviewed (title-fit gated); map!: / maprename: = you picked it on its own
            new = {"fandom": v.split(":", 1)[1].strip()}
            if not v.startswith("map:"):
                new["confirmed"] = True
        elif v.startswith("link:"):
            b = base_from_url(v[5:])
            if not b:
                # Dec 13: a one-shot / collected / category page has no "Vol N" series - your answer still counts:
                # the card is decided (no series mapping) and stops asking. The book's own link fixes its data.
                new = {"fandom": None, "skip": True, "link": v[5:]}
            else:
                new = {"fandom": b, "confirmed": True}
        else:
            continue
        new["wiki"] = r.get("wiki", "")
        if new.get("fandom") and not new.get("confirmed") and (title_fit(title, new["fandom"]) < FIT_MIN
                                                               or is_collection(new["fandom"])):
            held_new[key] = new; continue
        if not new.get("confirmed") and REJECTED.get(key) and REJECTED.get(key) == new.get("fandom"):
            continue                                   # Dec 14: proven wrong (series_map_reject.json); your confirmed answer still wins
        if smap.get(key) != new:
            changes.append((key, smap.get(key), new))
            smap[key] = new
        if v.startswith("maprename:"):
            canon = re.sub(r"\s+Vol \d+$", "", new["fandom"])
            if canon != title:
                aliases[norm_key(title)] = {"canonical": canon, "source": "series-match"}
                smap[f"{canon}|||{key.split('|||')[1]}"] = new          # the renamed title maps too
                print(f"  rename: {title!r} -> {canon!r}")
    # Also re-check what is already on file: an unconfirmed mapping whose name doesn't fit
    # your title comes OUT of series_map (so arc fetch / autolink never use it) and waits
    # on Data Fix for a one-by-one call.
    # The held list PERSISTS until you decide each one (Nov 19: rebuilding it from scratch
    # emptied it on the next run, because held items are no longer in series_map).
    held = {}
    if os.path.exists(HELD_PUB):
        try:
            for h in json.load(open(HELD_PUB)):
                held[h["key"]] = {"fandom": h["fandom"], "wiki": h.get("wiki", "")}
        except Exception:  # noqa: BLE001
            pass
    for key, r in dec.items():                       # any decision other than a bulk map: resolves it
        if not str(r.get("value", "")).startswith("map:"):
            held.pop(key, None)
    held.update(held_new)
    # Dec 13: a series you already decided (confirmed map / maprename / link, or 'not on Fandom') never waits on the
    # held list again - 18 of 26 Fix mode series cards were decisions that had already landed in series_map.
    for k in list(held):
        m = smap.get(k)
        if isinstance(m, dict) and (m.get("confirmed") or m.get("skip")):
            held.pop(k)
    for key, m in list(smap.items()):
        if m.get("fandom") and not m.get("confirmed") and (title_fit(key.split("|||")[0], m["fandom"]) < FIT_MIN
                                                           or is_collection(m["fandom"])):
            held[key] = m; del smap[key]
    # Dec 18: a held name that no longer exists in the sheet (renamed since - 'Low Slain' is now Lois Lane Vol 2) waited
    # forever, because nothing can decide a series you no longer own under that name. Drop it.
    gone = [k for k in held if k.split("|||")[0].strip().lower() not in sheet_titles()] if sheet_titles() else []
    for k in gone:
        held.pop(k)
    if gone:
        print(f"  dropped {len(gone)} held name(s) no longer in the sheet: {', '.join(k.split('|||')[0] for k in gone[:8])}")
    print(f"decisions: {len(dec)}   map changes: {len(changes)}   held for review (name doesn't fit): {len(held)}")
    for k, m in sorted(held.items())[:5]:          # the full list lives on Data Fix -> Series match -> held
        print(f"  HELD {k.replace('|||', ' v')}  ->  {m['fandom']}   (fit {title_fit(k.split('|||')[0], m['fandom']):.2f})")
    if len(held) > 5:
        print(f"  ... and {len(held) - 5} more - decide them on Data Fix -> Series match -> held (they wait until you do)")
    for k, old, new in changes[:40]:
        print(f"  {k.replace('|||', ' v')}: -> {new.get('fandom') or 'not on Fandom'}")
    if not a.apply:
        print("DRY RUN - nothing written. Re-run with --apply."); return
    json.dump(dict(sorted(smap.items())), open(MAP, "w"), indent=1, ensure_ascii=False)
    os.makedirs(os.path.dirname(PUB), exist_ok=True)
    shutil.copyfile(MAP, PUB)
    json.dump([{"key": k, "title": k.split("|||")[0], "vol": k.split("|||")[1], "fandom": m["fandom"],
                "wiki": m.get("wiki", ""), "fit": round(title_fit(k.split("|||")[0], m["fandom"]), 2)}
               for k, m in sorted(held.items())], open(HELD_PUB, "w"), indent=1, ensure_ascii=False)
    json.dump(dict(sorted(aliases.items())), open(ALIASES, "w"), indent=0, ensure_ascii=False)
    print(f"WROTE series_map.json ({len(smap)} series) + title_aliases.json")


if __name__ == "__main__":
    main()
