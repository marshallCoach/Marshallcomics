#!/usr/bin/env python3
"""brb_fandom_override.py — a Fandom link you paste on Data Fix OVERRIDES the book's data (Dec 13, Robert).

Robert: "fandom links added to override the data, so that a fandom link is never needed to be entered twice ... add the
old data [to an Overrides tab] for future tracking ... things drop off data fix forever ... covers, creators, ebay
everything need to be reset."

For every Marvel/DC Fandom link in your data-fixes exports (~/Downloads, the repo root, processed_exports/):
  1. find the book it was pasted on (once) and remember it by its ENTRY # in the "Overrides" tab - so a later rename,
     re-year or re-volume never strands the link and it never has to be pasted again;
  2. read the Fandom page and set Title, Volume, Issue #, Year, Publication Date, On Sale Date, Writer(s), Artist(s),
     Cover Artist and Publisher to what the page says (a field Fandom leaves blank is never blanked);
  3. when the book's identity changed (title / volume / issue / year) RESET the eBay columns (and, for a new series,
     the arc columns) so the eBay + arc steps re-price / re-read it as the right book;
  4. set its cover to the page's cover image (covers.json, keyed by the NEW Title|||Issue|||Volume);
  5. log every changed cell (old -> new, link, date) to the "Overrides" tab - the undo record;
  6. write artifacts/comics-inventory/public/overrides.json {entry #: link} - the app drops those books from Data Fix,
     Fix mode and the Data Fix count for good.

Precedence: a link YOU pasted beats an auto-extrapolated one for the same book; the newest paste wins. The override runs
LAST in brb_all (after every fill), so no later step can undo it; a second run changes 0 cells (idempotent).

REPORT ONLY by default. --apply writes a NEW dated xlsx. Guard: brb_guard "fandom_override".
--since YYYY-MM-DD (default 2026-12-12) limits which exports count; --all uses every export ever made.

    python3 brb_fandom_override.py                 # what it WOULD change
    python3 brb_fandom_override.py --apply
    python3 brb.py --commit "Fandom link overrides" --yes
"""
import argparse, datetime, difflib, glob, json, os, re, sys, urllib.parse

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
import brb_guard                                   # noqa: E402
from brb_lock import held, cell_fixed           # noqa: E402  (Dec 20: links on hold; Dec 31: fix-list cells)

TAB = "Overrides"
TAB_HEAD = ["When", "Entry #", "Link id", "Fandom link", "Field", "Old", "New", "Source"]
PUBLIC = os.path.join(ROOT, "artifacts/comics-inventory/public")
OVERRIDES_JSON = os.path.join(PUBLIC, "overrides.json")
ROWKEYS_JSON = os.path.join(ROOT, "override_rowkeys.json")          # Dec 19: books a link owns that have no entry # (brb_lock)
OVERRIDES_LOG_JSON = os.path.join(PUBLIC, "overrides_log.json")   # Dec 13: the "Now fixed for good!" page reads this
REFRESH_JSON = os.path.join(ROOT, "override_refresh.json")   # entry #s whose identity changed -> re-price on eBay
CACHE = os.path.join(ROOT, "fandom_override_cache.json")
COVERS = [os.path.join(ROOT, "covers.json"), os.path.join(PUBLIC, "covers.json")]
OLD_BOOKS_CLEAN = ("2000", "2026-12-13")   # Robert, Dec 13: pre-2000 books' years were cleaned on the Oldest page - a
                                         # link pasted BEFORE Dec 13 never touches a book dated before 2000
SINCE = "2026-12-06"            # Robert, Dec 13: every link pasted on Data Fix / Fix mode in the last week counts (Fix mode went live Dec 10)
EBAY_COLS = ["eBay Median Sold $", "eBay Avg Sold $", "eBay Low $", "eBay High $", "eBay Comp Count", "eBay Title",
             # Dec 13 (Robert): the value estimates were made for the OLD (wrong) book - a $10 guess there must not
             # decide whether the right book gets priced. Blank -> brb_ebay_write fills NM from the new sold median.
             "Est. Raw Value (NM) $", "Est. Raw Value (VF) $"]
ARC_COLS = ["Story Arc", "Arc Part", "Arc Length", "Finale Issue #", "Arc Confidence", "Arc Source"]
MON = {m: i for i, m in enumerate(["january", "february", "march", "april", "may", "june", "july", "august",
                                   "september", "october", "november", "december"], 1)}
URL_RE = re.compile(r"^https?://(marvel|dc)\.fandom\.com/wiki/([^?#]+)", re.I)
OTHER_RE = re.compile(r"^https?://(memory-beta|buffy)\.fandom\.com/wiki/", re.I)   # Dec 24: brb_wiki_other


def s(v):
    return "" if v is None else str(v).strip()


def ni(v):
    """'5', 5, 5.0 -> '5' (issue / volume / year compare)."""
    t = s(v).lstrip("#")
    try:
        f = float(t)
        return str(int(f)) if f == int(f) else t
    except ValueError:
        return t


def clean_title(t):
    """The app's title: a trailing '(...)' is a disambiguator, unless it is only a year (gen_data parseTitle)."""
    m = re.match(r"^(.*?)\s*\(([^)]+)\)\s*$", s(t))
    return m.group(1) if m and not re.fullmatch(r"\d{4}", m.group(2).strip()) else s(t)


def unwiki(v):
    v = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]", r"\1", s(v))
    return re.sub(r"<[^>]+>|\{\{[^}]*\}\}", "", v).strip()


def field(wt, name):
    m = re.search(rf"^[ \t]*\|[ \t]*{name}[ \t]*=[ \t]*(.*)$", wt or "", re.M)   # Dec 14: [ \t] - an empty field never reads the next line ("| Appearing1 =")
    return unwiki(m.group(1)) if m else ""


def people(wt, prefix):
    """Writer1_1, Writer1_2, Writer2_1 ... -> 'A & B' (EVERY story on the page - a backup story's writer counts too;
    page order, no repeats). prefix 'Writer' / 'Penciler' (story numbered) or 'Image1_Artist' (cover, not numbered)."""
    out = []
    # Dec 16: [ \t] not \s around '=' - an EMPTY field (CoverArtist3 =) used to swallow the next line ("| Writer1_1 = ...")
    pat = rf"^[ \t]*\|[ \t]*{prefix}(\d+)_(\d+)[ \t]*=[ \t]*(.*)$" if prefix in ("Writer", "Penciler") else rf"^[ \t]*\|[ \t]*{prefix}()(\d+)[ \t]*=[ \t]*(.*)$"
    for _, _, v in sorted((int(a or 0), int(b), v) for a, b, v in re.findall(pat, wt or "", re.M)):
        v = unwiki(v)
        if v.startswith("|") or re.match(r"^\w+\s*=", v):
            continue                       # template syntax, never a name
        if v and v not in out:
            out.append(v)
    return " & ".join(out)


def release_day(wt):
    v = field(wt, "ReleaseDate")
    a = re.search(r"([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})", v)
    b = re.search(r"(\d{4})-(\d{2})-(\d{2})", v)
    try:
        if a and a.group(1).lower() in MON:
            return datetime.date(int(a.group(3)), MON[a.group(1).lower()], int(a.group(2))).isoformat()
        if b and b.group(3) != "00":
            return datetime.date(*map(int, b.groups())).isoformat()
    except ValueError:
        pass
    return ""


def identity(page_title):
    """'Outsiders Vol 5 2' -> ('Outsiders', '5', '2'); 'Inferno Vol 1' -> ('Inferno', '1', None); one-shot -> (name, '1', None)."""
    m = re.match(r"^(.*) Vol (\d+) (\S+)$", page_title)
    if m:
        return m.group(1), m.group(2), m.group(3)
    m = re.match(r"^(.*) Vol (\d+) (\d+): (.+)$", page_title)   # Dec 16: trade 'Fantastic Four Vol 1 1: Imaginauts'
    if m:
        return f"{m.group(1)}: {m.group(4)}", m.group(2), m.group(3)
    m = re.match(r"^(.*) Vol (\d+)$", page_title)
    if m:
        return m.group(1), m.group(2), None
    return page_title, "1", None


class Fandom:
    """Page reads (live API, cached; BRB_FANDOM_FIXTURE = a JSON file of {"Wiki|Page": wikitext | {"redirect": page}} for tests)."""
    def __init__(self):
        fx = os.environ.get("BRB_FANDOM_FIXTURE")
        self.fixture = json.load(open(fx)) if fx else None
        self.cache = {} if self.fixture is not None else (json.load(open(CACHE)) if os.path.exists(CACHE) else {})
        self.dirty = False

    def page(self, wiki, name):
        """(resolved title, wikitext) or (None, '')."""
        k = f"{wiki}|{name}"
        if self.fixture is not None:
            v = self.fixture.get(k)
            if isinstance(v, dict) and v.get("redirect"):
                return self.page(wiki, v["redirect"])
            return (name, v) if isinstance(v, str) else (None, "")
        if k not in self.cache:
            import brb_mini_arcs as M
            j = M.api(wiki, {"action": "parse", "page": name, "prop": "wikitext", "redirects": "1"})
            p = j.get("parse") if isinstance(j, dict) else None
            self.cache[k] = [p.get("title"), p.get("wikitext") or ""] if p else [None, ""]
            self.dirty = True
        t, w = self.cache[k]
        return t, w

    def image(self, wiki, filename):
        if not filename:
            return ""
        k = f"{wiki}|File:{filename}"
        if self.fixture is not None:
            return self.fixture.get(k, "")
        if k not in self.cache:
            import brb_mini_arcs as M
            j = M.api(wiki, {"action": "query", "titles": f"File:{filename}", "prop": "imageinfo", "iiprop": "url"})
            pages = (j.get("query") or {}).get("pages") or [] if isinstance(j, dict) else []
            info = (pages[0].get("imageinfo") or [{}])[0] if pages else {}
            # Dec 13: the bare image address - the ".../revision/latest?cb=" form does not load on the live site
            self.cache[k] = info.get("url", "").split("/revision/")[0]
            self.dirty = True
        return self.cache[k].split("/revision/")[0]

    def prefix(self, wiki, base):
        """Page titles that start with `base` (a series page's one-shots: '... 2003', '... 2005')."""
        k = f"{wiki}|?{base}"
        if self.fixture is not None:
            return self.fixture.get(k, [])
        if k not in self.cache:
            import brb_mini_arcs as M
            j = M.api(wiki, {"action": "query", "list": "prefixsearch", "pssearch": base, "pslimit": "20"})
            self.cache[k] = [x.get("title") for x in ((j.get("query") or {}).get("prefixsearch") or [])] if isinstance(j, dict) else []
            self.dirty = True
        return self.cache[k]

    def save(self):
        if self.dirty and self.fixture is None:
            json.dump(self.cache, open(CACHE, "w"))


CHAR_FIELDS = ("Featured", "Antagonists", "Villains", "Supporting", "OtherCharacters", "Races")


def firsts(wt):
    """Characters / teams whose FIRST appearance is in this issue (story 1's {{1st}} / {{1stFull}} marks; places and
    items are not counted). -> ['Superman (Kal-El) (full)', 'Jor-El', ...]"""
    out = []
    for name, body in re.findall(r"^\s*\|\s*([A-Za-z]+)1\s*=(.*?)(?=^\s*\|\s*[A-Za-z]+\d*\s*=|\Z)", wt or "", re.M | re.S):
        if name not in CHAR_FIELDS:
            continue
        for line in body.splitlines():
            m = re.search(r"\{\{1st(Full)?\}\}", line)
            if not m:
                continue
            who = re.sub(r"\{\{(?!a\|)[^}]*\}\}", "", line)
            who = re.sub(r"\{\{a\|(.*?)\}\}", r"\1", who)
            who = unwiki(who).lstrip("*").strip()
            if who:
                out.append(who + (" (full)" if m.group(1) else ""))
    return list(dict.fromkeys(out))


def notes_for(wt, title, issue, year, wiki, writer, artist):
    """Key / 1st appearances / content / pitch rebuilt from THIS book's own Fandom page (Dec 13, Robert) - every
    sentence comes from the page; nothing invented. Only used when a link turned the row into a different book."""
    f1 = firsts(wt)
    solicit = re.sub(r"\s+", " ", unwiki(field(wt, "Solicit")).replace("•", " ")).strip()
    synopsis = re.sub(r"\s+", " ", unwiki(field(wt, "Synopsis1"))).strip()
    story = re.sub(r"\s+", " ", unwiki(field(wt, "StoryTitle1"))).strip()
    blurb = solicit or synopsis
    first_sentence = re.split(r"(?<=[.!?])\s", blurb, maxsplit=1)[0][:300] if blurb else ""
    why = []
    if f1:
        why.append("1st appearance of " + ", ".join(f1[:5]) + (f" (+{len(f1) - 5} more)" if len(f1) > 5 else ""))
    if ni(issue) == "1":
        why.append(f"#1 issue of {title} ({year})")
    by = " & ".join(x for x in (writer, artist) if x)
    pitch = f"{title} #{ni(issue)} ({year}, {wiki})" + (f' - "{story}"' if story else "") + (f" by {by}" if by else "") + "."
    if first_sentence:
        pitch += " " + first_sentence
    if f1:
        pitch += " Key: 1st appearance of " + ", ".join(f1[:3]) + "."
    return {"Key Issue?": "YES" if why else "NO", "Key Issue — Why": "; ".join(why), "1st Appearances": "; ".join(f1),
            "Content / Solicitation Notes": blurb[:1000], "Whatnot Story Pitch": pitch}


COLLECTION_RE = re.compile(r"\b(TPB|HC|Omnibus|Hardcover|Trade Paperback|Epic Collection|Masterworks|Collection)\b", re.I)


def single_issue_in(wt, row_title, row_issue):
    """A TPB / omnibus page lists what it reprints (ReprintOf1, ReprintOf2 ...). Robert pastes those to point at the RUN,
    not to say 'this book is a TPB' (Dec 13) - so pick the reprinted issue with this book's issue # (closest series name)."""
    hits = []
    for rp in re.findall(r"^\s*\|\s*ReprintOf\d+\s*=\s*(.+)$", wt or "", re.M):
        name = unwiki(rp).strip()
        t, _, iss = identity(name)
        if iss is not None and ni(iss) == ni(row_issue):
            hits.append((difflib.SequenceMatcher(None, t.lower(), clean_title(row_title).lower()).ratio(), name))
    hits.sort(reverse=True)
    if not hits or (len(hits) > 1 and hits[0][0] - hits[1][0] < 0.05):
        return None              # none inside, or several #N one-shots that fit equally (Lords of Empyre) - leave it alone
    return hits[0][1]


def not_an_edit(old, new):
    """Dec 18: values no person typed - wiki comments ('Xermanico <!--Interlude -->') or the same names doubled by
    an accent ('Jorge Jimenez & Jorge Jiménez') - were 'kept as your edit' every run. They are leftovers of an old
    parser, so the link's clean value replaces them."""
    if "<!--" in old:
        return True
    import unicodedata
    fold = lambda v: {unicodedata.normalize("NFKD", x).encode("ascii", "ignore").decode().strip().lower()
                      for x in re.split(r"\s*&\s*|\s*,\s*", v) if x.strip()}
    return bool(new) and fold(old) == fold(new) and old != new


_OTHER = {}


def other_target(fd, url, row_issue, row_year):
    """Dec 24 (Robert): Memory Beta (Star Trek) / Buffy wiki links. Their page names are story titles, not
    '<Series> Vol N <issue>', so the link fills the book's DATA (date, on-sale day, writer, artist, cover artist, cover)
    and never renames it: Title / Volume / Issue / Publisher stay as the sheet has them. A page dated more than a year
    from the book, or a Buffy page whose issue number differs, is skipped. A series page = that issue's row in its table."""
    import brb_wiki_other as W
    m = W.URL_RE.match(url)
    wiki = W.WIKIS[m.group(1).lower()]
    key = id(fd.fixture) if fd.fixture is not None else 0
    if key not in _OTHER:
        _OTHER[key] = W.Wiki(fixture=fd.fixture)
    wk = _OTHER[key]
    name = urllib.parse.unquote(m.group(2)).replace("_", " ").strip()
    title, wt = wk.page(wiki, name)
    if not title:
        return None
    row = None
    if W.is_series_page(wt):
        row = W.issues_of(wt).get(ni(row_issue))
        if not row:
            return {"skip": f"series page ({title}) - no #{ni(row_issue)} in its issue list, book left alone"}
        title, wt = wk.page(wiki, row["page"])
        if not title:
            return None
    d = W.parse_issue(wt)
    yr = ni(row_year)
    if d["year"] and yr.isdigit() and abs(d["year"] - int(yr)) > 1:
        return {"skip": f"wrong era - {title} is {d['year']}, the book is {yr}; book left alone"}
    if d["number"] and ni(row_issue) and d["number"] != ni(row_issue):
        return {"skip": f"{title} is issue #{d['number']}, the book is #{ni(row_issue)}; book left alone"}
    want = {}
    if d["year"]:
        want["Publication Date"] = f"{d['year']}-{d['month']:02d}-00" if d["month"] else str(d["year"])
        if d["month"] and d["day"]:
            want["On Sale Date"] = f"{d['year']}-{d['month']:02d}-{d['day']:02d}"
        if not yr.isdigit():
            want["Year"] = str(d["year"])
    for col, k in (("Writer(s)", "writer"), ("Artist(s)", "artist"), ("Cover Artist", "cover_artist")):
        if d[k]:
            want[col] = d[k]
    cover = wk.image(wiki, d["cover_file"] or (row or {}).get("cover_file", ""))
    wk.save()
    return {"want": want, "cover": cover, "page": title, "wiki": wiki, "notes": {},
            "cover_date": f"{d['year']}-{(d['month'] or 1):02d}-01" if d["year"] else ""}


def target_for(fd, url, row_issue, row_title="", row_year="", row_is_tpb=False):
    """What the sheet should hold for a book whose Fandom link is `url` (None if the page doesn't exist;
    {'skip': why} when it is a collection page with no matching single issue inside)."""
    import brb_wiki_other as W
    if W.URL_RE.match(url):
        return other_target(fd, url, row_issue, row_year)
    m = URL_RE.match(url)
    if not m:
        return None
    wiki = "Marvel" if m.group(1).lower() == "marvel" else "DC"
    name = urllib.parse.unquote(m.group(2)).replace("_", " ").strip()
    title, wt = fd.page(wiki, name)
    if not title:
        return None
    # Dec 24: a REPRINT single issue (Marvel Tales Vol 2 113 reprints ASM) lists ReprintOf1 too - it is the book itself,
    # not a collection, when its own issue number is the book's and the title names no TPB / HC / Omnibus
    own_issue = identity(title)[2]
    collection = COLLECTION_RE.search(title) or (re.search(r"^\s*\|\s*ReprintOf1\s*=", wt or "", re.M)
                                                  and not (own_issue and ni(own_issue) == ni(row_issue)))
    if collection and row_is_tpb:
        pass                     # the book IS a trade (notes say TPB): its own page is right - title keeps no 'TPB' (below)
    elif collection:
        inner = single_issue_in(wt, row_title, row_issue)
        if not inner:
            return {"skip": f"collection page ({title}) - no #{ni(row_issue)} inside it, book left alone"}
        title, wt = fd.page(wiki, inner)
        if not title:
            return None
    t, vol, iss = identity(title)
    if collection and row_is_tpb:
        t = re.sub(r"\s+(TPB|HC|Omnibus|Hardcover|Trade Paperback)\b", "", t).strip()
    if iss is None and ni(row_issue):           # a series / one-shot page: prefer that issue's own page if it exists
        t2, w2 = fd.page(wiki, f"{t} Vol {vol} {ni(row_issue)}")
        if t2:
            title, wt = t2, w2
            t, vol, iss = identity(title)
        elif not field(wt, "Year"):
            # Dec 13: a series page whose one-shots are named by year ('Teen Titans/Outsiders Secret Files and
            # Origins 2003' / '... 2005') - take the one dated this book's Year
            for cand in fd.prefix(wiki, t):
                if cand == title or not re.fullmatch(rf"{re.escape(t)} (\d{{4}})", cand):
                    continue
                ct, cw = fd.page(wiki, cand)
                if ct and field(cw, "Year") == ni(row_year):
                    title, wt = ct, cw
                    t, vol, iss = identity(title)
                    break
    y = field(wt, "Year")
    y = y if re.fullmatch(r"\d{4}", y) else ""
    if iss is None and y and t.endswith(" " + y):  # 'Teen Titans/Outsiders Secret Files and Origins 2003'
        t = t[: -len(y) - 1]
    mo = field(wt, "Month").lower()
    mo = MON.get(mo) or (int(mo) if mo.isdigit() and 1 <= int(mo) <= 12 else None)
    want = {"Title": t, "Volume": vol, "Publisher": wiki}
    if iss is not None:
        want["Issue #"] = iss
    if y:
        want["Year"] = y
        want["Publication Date"] = f"{y}-{mo:02d}-00" if mo else y
    day = release_day(wt)
    if day:
        want["On Sale Date"] = day
    for col, pre in (("Writer(s)", "Writer"), ("Artist(s)", "Penciler"), ("Cover Artist", "Image1_Artist")):
        v = people(wt, pre) or (people(wt, "CoverArtist") if col == "Cover Artist" else "")   # DC pages: CoverArtist1
        if v:
            want[col] = v
    cover = fd.image(wiki, field(wt, "Image1") or field(wt, "Image"))   # Dec 13: DC pages call the cover "Image"
    # Dec 17 (Robert): "...?file=<image>" names the exact cover you want (a variant you own) - it wins over the page's
    # main cover. brb_apply_fandom_pages already honoured it, but this step runs last and put Cover A back.
    forced = (urllib.parse.parse_qs(urllib.parse.urlparse(url).query).get("file") or [""])[0].replace("+", " ").replace("_", " ").strip()
    if forced:
        cover = fd.image(wiki, forced) or cover
    notes = notes_for(wt, t, want.get("Issue #", row_issue), y or row_year, wiki, want.get("Writer(s)", ""), want.get("Artist(s)", ""))
    return {"want": want, "cover": cover, "page": title, "wiki": wiki, "notes": notes,
            "cover_date": f"{y}-{mo:02d}-01" if y and mo else (f"{y}-01-01" if y else "")}


def gather(since, everything):
    """Every Marvel/DC Fandom link from the data-fixes exports -> {link id: rec} (newest paste wins, yours beat auto)."""
    dirs = [os.path.expanduser("~/Downloads"), ROOT, os.path.join(ROOT, "processed_exports")]
    paths = set()
    for d in dirs:
        paths |= set(glob.glob(os.path.join(d, "data-fixes*.json"))) | set(glob.glob(os.path.join(d, "*_data-fixes*.json")))
    best, older = {}, 0
    for p in sorted(paths):
        if re.search(r"relink|extrapolated", os.path.basename(p), re.I):
            continue        # machine-made exports (archived re-sends, sibling guesses) never own a book - only YOUR pastes do
        try:
            recs = json.load(open(p))
        except Exception:  # noqa: BLE001
            continue
        for r in recs if isinstance(recs, list) else []:
            if not isinstance(r, dict) or r.get("kind") != "fandom" or not (URL_RE.match(s(r.get("value"))) or OTHER_RE.match(s(r.get("value")))):
                continue
            collection = bool(COLLECTION_RE.search(urllib.parse.unquote(s(r.get("value"))).replace("_", " ")))
            # Dec 13 (Robert): older TPB / omnibus links count too - they only ever map to the single issue inside
            if not everything and s(r.get("at"))[:10] < since and not collection:
                older += 1
                continue
            if held(r):
                continue            # Dec 20: Robert put this exact link on hold (override_holds.json)
            rid = s(r.get("id")) or f"{s(r.get('title'))}|||{ni(r.get('issue'))}|||{s(r.get('box'))}"
            rank = (0 if r.get("auto") else 1, s(r.get("at")))
            if rid not in best or rank >= best[rid][0]:
                best[rid] = (rank, {**r, "_id": rid})
    return {k: v[1] for k, v in best.items()}, older


def gather_reverts():
    """One-click reverts from the "Now fixed for good!" page (Dec 13): {entry #: newest revert time}."""
    out = {}
    for d in (os.path.expanduser("~/Downloads"), ROOT, os.path.join(ROOT, "processed_exports")):
        for p in set(glob.glob(os.path.join(d, "data-fixes*.json"))) | set(glob.glob(os.path.join(d, "*_data-fixes*.json"))):
            try:
                recs = json.load(open(p))
            except Exception:  # noqa: BLE001
                continue
            for r in recs if isinstance(recs, list) else []:
                if isinstance(r, dict) and r.get("problem") == "override-revert" and ni(r.get("entry")):
                    e, at = ni(r["entry"]), s(r.get("at"))
                    if at > out.get(e, ""):
                        out[e] = at
    return out


def owner_state(log):
    """entry # -> 'owned' | 'reverted' (the newest Overrides-tab activity wins)."""
    st = {}
    if log is not None:
        for row in log.iter_rows(min_row=2, values_only=True):
            if row and row[1] is not None:
                st[ni(row[1])] = "reverted" if s(row[4]) == "(reverted)" else ("owned" if s(row[7] if len(row) > 7 else "") != "revert" else st.get(ni(row[1]), "owned"))
    return st


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--since", default=SINCE, help="only exports dated on/after this day (YYYY-MM-DD)")
    ap.add_argument("--all", action="store_true", help="every export ever made (ignores --since)")
    a = ap.parse_args()
    import openpyxl
    from brb_pubdate_fill import newest_xlsx
    src = newest_xlsx()
    wb = openpyxl.load_workbook(src)
    ws = next(w for w in wb.worksheets if w.title.startswith("✅ Clean Inventory"))
    H = [s(c.value) for c in ws[1]]
    ci = lambda n: H.index(n) + 1 if n in H else None          # noqa: E731
    cE, cT, cI, cB, cY, cV = ci("#"), ci("Title"), ci("Issue #"), ci("Box #"), ci("Year"), ci("Volume")
    g = lambda r, c: ws.cell(r, c).value if c else None         # noqa: E731

    # the registry: links already applied, remembered by entry # (survives any rename)
    reg, log = {}, wb[TAB] if TAB in wb.sheetnames else None
    reident = set()                   # entries an earlier run turned into a different book (notes follow them)
    if log is not None:
        for row in log.iter_rows(min_row=2, values_only=True):
            if row and row[1] is not None and row[2] and row[3]:
                reg[(s(row[2]), s(row[3]))] = ni(row[1])
                if s(row[4]) in ("Title", "Volume", "Issue #", "Year"):
                    reident.add(ni(row[1]))
    by_entry = {ni(g(r, cE)): r for r in range(2, ws.max_row + 1) if cE and s(g(r, cE))}
    cover_keys = {e: f"{s(g(r, cT))}|||{ni(g(r, cI))}|||{ni(g(r, cV)) or '1'}" for e, r in by_entry.items()}

    # Dec 13: one-click reverts - put back the values the override replaced (first "Old" per field in the Overrides tab)
    reverts, revert_plans, done_reverts = gather_reverts(), [], set()
    if log is not None:
        for row in log.iter_rows(min_row=2, values_only=True):
            if row and s(row[4]) == "(reverted)":
                done_reverts.add((ni(row[1]), s(row[5])))
    for e, at in reverts.items():
        if (e, at) in done_reverts or e not in by_entry or log is None:
            continue
        first_old = {}
        for row in log.iter_rows(min_row=2, values_only=True):
            if row and ni(row[1]) == e and s(row[4]) not in ("", "(link saved)", "(reverted)") and s(row[7] if len(row) > 7 else "") != "revert":
                first_old.setdefault(s(row[4]), s(row[5]))
        r = by_entry[e]
        back = {f: (s(g(r, ci(f))), o) for f, o in first_old.items() if f != "Cover" and ci(f) and s(g(r, ci(f))) != o}
        revert_plans.append({"row": r, "entry": e, "at": at, "back": back})
    reverted_at = {p["entry"]: p["at"] for p in revert_plans}
    reverted_at.update({e: at for (e, at) in done_reverts})

    # Dec 14 (Robert): "the fixed books can be unlocked and edited, just not reverted without using the page".
    # The value each field held BEFORE a link first changed it (first "Old" in the Overrides tab). On later runs of the
    # SAME link: a field you have since edited to something new is KEPT (your edit wins); a field that went back to its
    # pre-link value is restored (only the Fixed for good page's Revert can put the old data back).
    pre_link, link_set = {}, {}
    if log is not None:
        for row in log.iter_rows(min_row=2, values_only=True):
            if row and row[1] is not None and s(row[4]) not in ("", "(link saved)", "(reverted)", "Cover") \
                    and s(row[7] if len(row) > 7 else "") != "revert":
                pre_link.setdefault((ni(row[1]), s(row[4])), s(row[5]))
                link_set[(ni(row[1]), s(row[4]))] = s(row[6])          # what the link last wrote (latest row wins)
    kept_edits = []

    links, older = gather(a.since, a.all)
    fd = Fandom()
    plans, skipped, claimed = [], [], set()
    # Dec 18: ONE link per book. Two of your links for the same entry # (Agent of Weapon X: the Dec 12 series page and the
    # Dec 14 "Deadpool Vol 2 57") were both applied every run, so the book flip-flopped between them. Newest paste wins
    # (yours beat auto); the older one is skipped.
    ent_of = {rid: (ni(rec.get("entry")) if ni(rec.get("entry")) in by_entry else reg.get((rid, s(rec["value"]))))
              for rid, rec in links.items()}
    newest = {}
    for rid, rec in links.items():
        e = ent_of[rid]
        if e:
            k = (0 if rec.get("auto") else 1, s(rec.get("at")), rid)
            if e not in newest or k > newest[e]:
                newest[e] = k
    for rid, rec in sorted(links.items()):
        url = s(rec["value"])
        ent = ent_of[rid]
        if ent and newest.get(ent, (0, "", rid))[2] != rid:
            skipped.append((rid, url, f"a newer link for book #{ent} wins"))
            continue
        if ent and ent in reverted_at and s(rec.get("at")) <= reverted_at[ent]:
            skipped.append((rid, url, "reverted on the Fixed for good page - paste a new link to fix it again"))
            continue
        if ent and ent in by_entry:
            rows_for = [by_entry[ent]]
        else:
            t, iss, box = (rid.split("|||") + ["", "", ""])[:3]
            cands = [r for r in range(2, ws.max_row + 1)
                     if clean_title(g(r, cT)).lower() == clean_title(t).lower() and ni(g(r, cI)) == ni(iss) and s(g(r, cB)) == box]
            for key, col in (("year", cY), ("vol", cV)):
                narrowed = [r for r in cands if ni(g(r, col)) == ni(rec.get(key))]
                if len(cands) > 1 and narrowed:
                    cands = narrowed
            cands = [r for r in cands if ni(g(r, cE)) not in claimed] or cands
            if not cands:
                skipped.append((rid, url, "book not found (renamed before the link was saved?)"))
                continue
            # Dec 20: identical copies with NO entry # share one Data Fix id (title|||issue|||box), so one link stands for all
            # of them. Only cands[0] was ever fixed - Aquaman #1 (2025) x3 in UNKNOWN: the other two kept re-flagging and
            # Robert pasted the link again and again. Every entry-less copy gets it now.
            blank = [r for r in cands if not ni(g(r, cE))]
            rows_for = blank if len(blank) > 1 and len(blank) == len(cands) else [cands[0]]
        for r in rows_for:
          yr = ni(g(r, cY))
          if yr.isdigit() and yr < OLD_BOOKS_CLEAN[0] and s(rec.get("at"))[:10] < OLD_BOOKS_CLEAN[1]:
              skipped.append((rid, url, f"pre-2000 book ({yr}) - years cleaned on the Oldest page; only a link pasted from Dec 13 changes it"))
              continue
          notes = s(g(r, ci("Seller Notes / Variants / Caveats")))
          is_tpb = bool(re.search(r"\b(TPB|trade paperback|HC|hardcover|omnibus)\b", f"{notes} {s(g(r, cT))}", re.I))
          tg = target_for(fd, url, g(r, cI), g(r, cT), g(r, cY), is_tpb)
          if tg is None or "skip" in tg:
              skipped.append((rid, url, tg["skip"] if tg else "Fandom page not found"))
              continue
          ent = ni(g(r, cE))
          if ent:
              claimed.add(ent)
          want = {c: v for c, v in tg["want"].items() if ci(c) or c == "On Sale Date"}
          changes = {}
          for col, new in want.items():
              old = g(r, ci(col)) if ci(col) else None
              same = ni(old) == ni(new) if col in ("Issue #", "Volume", "Year") else s(old) == s(new)
              if col == "Title" and re.sub(r"[^a-z0-9]", "", s(old).lower()) == re.sub(r"[^a-z0-9]", "", s(new).lower()):
                  same = True                     # Dec 16: 'A+X' vs 'A + X' is the same book - your spelling stays, no reset
              if col == "Publisher" and new.lower() in s(old).lower():
                  same = True                     # 'Marvel Comics' already says Marvel
              if col == "Publication Date" and s(old)[:7] == s(new)[:7] and len(s(new)) >= 7:
                  same = True                     # same month - keep a more exact day already there
              if not same:
                  changes[col] = (s(old), new)
          if (rid, url) in reg and ent:              # this link was applied on an earlier run
              for col in list(changes):
                  before, last = pre_link.get((ent, col)), link_set.get((ent, col))
                  if cell_fixed(g(r, cT), g(r, cI), g(r, cB), g(r, cV) if cV else "", col):
                      kept_edits.append((ent, col, changes[col][0], changes[col][1]))
                      del changes[col]               # Dec 31: a fix list set this cell - yours wins, even over the link
                      continue                       # (Aquaman #837: the Brad Walker fix was put back to John Timms)
                  if before is None or changes[col][0] in (before, last) or not_an_edit(changes[col][0], changes[col][1]):
                      continue                       # never changed by the link, reverted to the old value, or the link's own
                                                     # earlier value (e.g. a parser fix rebuilding notes) -> apply
                  kept_edits.append((ent, col, changes[col][0], changes[col][1]))
                  del changes[col]                   # edited since the link -> your edit stays
          ident = any(c in changes for c in ("Title", "Volume", "Issue #", "Year"))
          if ident or ni(g(r, cE)) in reident:
              # Dec 13 (Robert): key notes, 1st appearances, content and the Whatnot pitch were written for the OLD book -
              # rebuild them from this book's own Fandom page (blank where the page says nothing). Also for a book an
              # EARLIER run re-identified (Overrides tab), so a run made before this rule still gets its notes fixed.
              for col, new in tg.get("notes", {}).items():
                  if ci(col) and s(g(r, ci(col))) != s(new):
                      changes[col] = (s(g(r, ci(col))), new)
          if ident:   # Dec 13: eBay / arcs reset ONLY when the book changes identity THIS run (step 7c refills the
              # eBay Title afterwards - resetting it every run made the two steps fight over 42 books each night)
              for col in EBAY_COLS + (ARC_COLS if ("Title" in changes or "Volume" in changes) else []):
                  if ci(col) and s(g(r, ci(col))):
                      changes[col] = (s(g(r, ci(col))), "")
          # Dec 19: the cover goes under the title / issue / volume the ROW ends up with. It used Fandom's title even when
          # the sheet keeps its own ('Free Comic Book Day 2015' vs '... 2015 (Avengers)'), so the app never found it.
          fin = lambda col, cur: changes[col][1] if col in changes else cur
          key = f"{fin('Title', s(g(r, cT)))}|||{ni(fin('Issue #', g(r, cI)))}|||{ni(fin('Volume', g(r, cV))) or '1'}"
          rowkey = f"{s(fin('Title', s(g(r, cT)))).lower()}|||{ni(fin('Issue #', g(r, cI)))}|||{s(g(r, cB))}"
          plans.append({"row": r, "entry": ent, "rid": rid, "url": url, "src": "auto" if rec.get("auto") else "you", "rowkey": rowkey,
                        "changes": changes, "cover": tg["cover"], "cover_key": key, "cover_date": tg["cover_date"],
                        "new_link": (rid, url) not in reg})
    fd.save()

    covers = [json.load(open(p)) if os.path.exists(p) else {} for p in COVERS]
    cover_sets = [p for p in plans if p["cover"] and (covers[0].get(p["cover_key"]) or {}).get("url") != p["cover"]]
    changed = [p for p in plans if p["changes"]]
    print(f"SOURCE: {os.path.basename(src)}   Fandom links: {len(links)} ({'every export' if a.all else f'exports since {a.since}'}"
          + (f"; {older} older links not counted - --all to include them" if older else "") + ")")
    print(f"  books changed: {len(changed)}   cells: {sum(len(p['changes']) for p in changed)}   covers set: {len(cover_sets)}"
          f"   already matching: {len(plans) - len(changed)}   skipped: {len(skipped)}")
    for p in changed[:60]:
        print(f"  #{p['entry']} {p['rid'].split('|||')[0]} #{p['rid'].split('|||')[1]} ({p['src']}):")
        for col, (o, n) in p["changes"].items():
            print(f"      {col}: {o!r} -> {n!r}")
    for rid, url, why in skipped:
        print(f"  SKIP {rid.replace('|||', ' / ')}: {why}  [{url}]")
    if kept_edits:
        print(f"  kept {len(kept_edits)} edit(s) made after a link was applied (edits stick; only a revert to the OLD value is undone):")
        for e, col, cur, link_v in kept_edits[:20]:
            print(f"      #{e} {col}: keeping {cur!r} (link says {link_v!r})")
    for p in revert_plans:
        print(f"  REVERT #{p['entry']}: " + (", ".join(f"{f} {n!r} -> {o!r}" for f, (n, o) in p["back"].items()) or "nothing to put back"))
    if not a.apply:
        print("\nDRY RUN - nothing written. Re-run with --apply.")
        return
    if not changed and not cover_sets and not revert_plans and not any(p["new_link"] for p in plans):
        print("nothing to change - no new file written")
        _write_json(plans, reg, log, cover_keys)
        return
    brb_guard.check("fandom_override", {"books changed": len(changed), "covers set": len(cover_sets)})
    if log is None:
        log = wb.create_sheet(TAB)
        log.append(TAB_HEAD)
    stamp = datetime.datetime.now().strftime("%Y-%m-%d %H:%M")
    cO = ci("On Sale Date")
    for p in plans:
        r = p["row"]
        for col, (o, n) in p["changes"].items():
            c = ci(col)
            if c is None and col == "On Sale Date":
                c = cO = cO or ws.max_column + 1
                ws.cell(1, c, "On Sale Date"); H.append("On Sale Date")
            ws.cell(r, c).value = n if n != "" else None     # ws.cell(r, c, None) would NOT clear the cell
            log.append([stamp, p["entry"], p["rid"], p["url"], col, o, n, p["src"]])
        if p["new_link"] and not p["changes"]:      # remember the link even when the data already matched
            log.append([stamp, p["entry"], p["rid"], p["url"], "(link saved)", "", "", p["src"]])
    for p in revert_plans:
        for f, (n, o) in p["back"].items():
            v = (float(o) if "." in o else int(o)) if re.fullmatch(r"-?\d+(\.\d+)?", o) and f not in ("Title", "Issue #") else o
            ws.cell(p["row"], ci(f)).value = v if o != "" else None
            log.append([stamp, p["entry"], "", "", f, n, o, "revert"])
        log.append([stamp, p["entry"], "", "", "(reverted)", p["at"], "", "revert"])
    for p in cover_sets:
        log.append([stamp, p["entry"], p["rid"], p["url"], "Cover", (covers[0].get(p["cover_key"]) or {}).get("url", ""), p["cover"], p["src"]])
        for cv in covers:
            cv[p["cover_key"]] = {"url": p["cover"], "large": p["cover"], "date": p["cover_date"], "src": "fandom-override"}
    for path, cv in zip(COVERS, covers):
        if cover_sets and (os.path.exists(path) or path == COVERS[0]):
            os.makedirs(os.path.dirname(path), exist_ok=True)
            json.dump(cv, open(path, "w"))
    out = os.path.join(ROOT, f"attached_assets/comics_inventory_{datetime.datetime.now():%d%m_%H%M}.xlsx")
    wb.save(out)
    _write_json(plans, reg, log, cover_keys)
    # Dec 13: books that became a different book (title / volume / issue / year) get re-priced as that book -
    # `python3 brb_ebay_pricing.py --overrides` reads this list (any value, the 7-day skip ignored)
    refresh = sorted({p["entry"] for p in changed if p["entry"] and any(c in p["changes"] for c in ("Title", "Volume", "Issue #", "Year"))})
    old = json.load(open(REFRESH_JSON)) if os.path.exists(REFRESH_JSON) else []
    json.dump(sorted(set(old) | set(refresh)), open(REFRESH_JSON, "w"))
    if refresh:
        print(f"eBay: {len(refresh)} book(s) became a different book - queued in {os.path.basename(REFRESH_JSON)} (brb_ebay_pricing.py --overrides)")
    print(f"WROTE: {os.path.basename(out)}  ({len(changed)} books, {sum(len(p['changes']) for p in changed)} cells, "
          f"{len(cover_sets)} covers; old values in the '{TAB}' tab)")


def _write_json(plans, reg, log=None, keys=None):
    """{entry #: link} for every book a Fandom link now owns - the app drops these from Data Fix for good.
    Plus overrides_log.json: per book, what the link changed (old -> new) - the "Now fixed for good!" page."""
    if log is not None:
        books = {}
        for row in log.iter_rows(min_row=2, values_only=True):
            if not row or row[1] is None or not row[3]:
                continue
            e = ni(row[1])
            b = books.setdefault(e, {"link": s(row[3]), "first": s(row[0]), "last": s(row[0]), "src": s(row[7]) if len(row) > 7 else "",
                                     "was": s(row[2]).split("|||")[0], "changes": []})
            b["last"], b["link"] = s(row[0]), s(row[3])
            if s(row[4]) and s(row[4]) != "(link saved)":
                b["changes"].append([s(row[4]), s(row[5])[:200], s(row[6])[:200]])
        cov = json.load(open(COVERS[0])) if os.path.exists(COVERS[0]) else {}
        for e, b in books.items():        # Dec 13: a cover set from the book's link counts as a "new cover" on the page
            v = cov.get((keys or {}).get(e, ""))
            if not any(ch[0] == "Cover" for ch in b["changes"]) and isinstance(v, dict) and v.get("src") == "fandom-override" and v.get("url"):
                b["changes"].append(["Cover", "", v["url"]])
        st = owner_state(log)
        books = {e: b for e, b in books.items() if st.get(e) != "reverted"}
        os.makedirs(PUBLIC, exist_ok=True)
        json.dump(books, open(OVERRIDES_LOG_JSON, "w"), ensure_ascii=False, separators=(",", ":"))
    # Dec 19: a book with NO entry # could not be locked, so GCD re-added names the link had removed and the override took
    # them out again - every run (Batgirl #1, Black Panther #8, S.H.I.E.L.D. #1, DC vs. Vampires #7). Its row key locks it.
    json.dump(sorted({p["rowkey"] for p in plans if not p["entry"] and p.get("rowkey")}), open(ROWKEYS_JSON, "w"), indent=0)
    out = {ent: url for (rid, url), ent in reg.items() if ent}
    out.update({p["entry"]: p["url"] for p in plans if p["entry"]})   # a row with no entry # still gets fixed, just not remembered
    state = owner_state(log)
    out = {e: u for e, u in out.items() if state.get(e) != "reverted"}   # Dec 13: a reverted book is unlocked again
    os.makedirs(PUBLIC, exist_ok=True)
    json.dump(dict(sorted(out.items())), open(OVERRIDES_JSON, "w"), indent=0)


if __name__ == "__main__":
    main()
