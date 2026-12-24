#!/usr/bin/env python3
"""brb_wiki_other.py - read the non-Marvel/DC Fandom wikis (Dec 24, Robert): Memory Beta (Star Trek) and Buffy.

Their pages are NOT laid out like Marvel / DC (no '<Series> Vol N <issue>' names, different infobox fields):
  Memory Beta issue page   {{comic | cover image = X.jpg | writer = .. | artist = .. | cover artist = ..
                                   | published = {{srcdate|2023|May|31}} }}       named by STORY ('The Galileo Seven, Part 1')
  Memory Beta series page  {{comic series ..}} + an issue table: | [[<story page>|Issue 3]] | writers | artists |
                           [[November]] [[2011]] | [[file:iDW TOS 3.jpg|75px|Regular Cover]] ...
  Buffy issue page         {{ComicIssue | coverA = X.jpg | released = March 14, [[2007]] | series = .. | number = 1
                                        | writer = .. | penciller = .. | coverart = .. }}   previous / next chain
Used by brb_fandom_override.py (a pasted link) and brb_mb_cover_fill.py (missing covers, matched by issue table or by
the book's Story Arc + Arc Part - Memory Beta names issues by story part).
"""
import datetime, json, os, re, urllib.parse, urllib.request, time

ROOT = os.path.dirname(os.path.abspath(__file__))
WIKIS = {"memory-beta": "MemoryBeta", "buffy": "Buffy"}          # host prefix -> wiki key
HOSTS = {v: f"{k}.fandom.com" for k, v in WIKIS.items()}
URL_RE = re.compile(r"^https?://(memory-beta|buffy)\.fandom\.com/wiki/([^?#]+)", re.I)
UA = "brb-comics/1.0"
MON = {m: i for i, m in enumerate(["january", "february", "march", "april", "may", "june", "july", "august",
                                   "september", "october", "november", "december"], 1)}
CACHE = os.path.join(ROOT, ".wiki_other_cache.json")


class Wiki:
    """Cached API reads. fixture = {"Wiki|Page": wikitext, "Wiki|File:x": url, "Wiki|?search": [titles]} for tests."""
    def __init__(self, fixture=None):
        self.fixture = fixture
        self.cache = {} if fixture is not None else (json.load(open(CACHE)) if os.path.exists(CACHE) else {})
        self.dirty = False

    def _api(self, wiki, params):
        q = urllib.parse.urlencode({**params, "format": "json", "formatversion": "2"})
        for attempt in range(4):
            try:
                req = urllib.request.Request(f"https://{HOSTS[wiki]}/api.php?{q}", headers={"User-Agent": UA})
                with urllib.request.urlopen(req, timeout=40) as r:
                    return json.loads(r.read().decode("utf-8"))
            except Exception:
                time.sleep(3 * 2 ** attempt)
        return {}

    def _get(self, k, fn):
        if self.fixture is not None:
            return self.fixture.get(k)
        if k not in self.cache:
            self.cache[k] = fn()
            self.dirty = True
        return self.cache[k]

    def page(self, wiki, name):
        """(resolved title, wikitext) or (None, '')."""
        def f():
            p = self._api(wiki, {"action": "parse", "page": name, "prop": "wikitext", "redirects": "1"}).get("parse")
            return [p.get("title"), p.get("wikitext") or ""] if p else [None, ""]
        v = self._get(f"{wiki}|{name}", f)
        if isinstance(v, str):
            return name, v
        return tuple(v) if v else (None, "")

    def image(self, wiki, filename):
        if not filename:
            return ""
        def f():
            j = self._api(wiki, {"action": "query", "titles": f"File:{filename}", "prop": "imageinfo", "iiprop": "url"})
            pages = (j.get("query") or {}).get("pages") or []
            return ((pages[0].get("imageinfo") or [{}])[0] if pages else {}).get("url", "").split("/revision/")[0]
        return (self._get(f"{wiki}|File:{filename}", f) or "").split("/revision/")[0]

    def search(self, wiki, text):
        def f():
            j = self._api(wiki, {"action": "query", "list": "search", "srsearch": text, "srnamespace": "0", "srlimit": "10"})
            return [x.get("title") for x in ((j.get("query") or {}).get("search") or [])]
        return self._get(f"{wiki}|?{text}", f) or []

    def prefix(self, wiki, text):
        def f():
            j = self._api(wiki, {"action": "query", "list": "prefixsearch", "pssearch": text, "pslimit": "20"})
            return [x.get("title") for x in ((j.get("query") or {}).get("prefixsearch") or [])]
        return self._get(f"{wiki}|^{text}", f) or []

    def save(self):
        if self.dirty and self.fixture is None:
            json.dump(self.cache, open(CACHE, "w"))


def raw(wt, name):
    m = re.search(rf"^[ \t]*\|[ \t]*{name}[ \t]*=[ \t]*(.*)$", wt or "", re.M | re.I)
    return m.group(1).strip() if m else ""


def unwiki(v):
    v = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]", r"\1", v or "")
    return re.sub(r"<[^>]+>|\{\{[^}]*\}\}|'''?", "", v).strip()


def names(v, first_only=False):
    """'[[A]], [[B]]' / '[[A]]<br>B with [[C]]' -> 'A & B' (first_only: the regular cover's artist = first line)."""
    parts = re.split(r"<br\s*/?>", v or "", flags=re.I)
    if first_only:
        parts = parts[:1]
    out = []
    for p in parts:
        for n in re.split(r",\s*|\s+and\s+|\s*&\s*|\s+with\s+", unwiki(p)):
            n = re.sub(r"\s*\(.*?\)\s*$", "", n).strip()
            if n and n not in out:
                out.append(n)
    return " & ".join(out)


def parse_date(v):
    """-> (year, month or None, day or None) from '{{srcdate|2023|May|31}}', 'March 14, [[2007]]', '[[November]] [[2011]]'."""
    v = v or ""
    m = re.search(r"\{\{srcdate\|(\d{4})\|([A-Za-z]+)(?:\|(\d{1,2}))?", v)
    if m:
        return int(m.group(1)), MON.get(m.group(2).lower()), int(m.group(3)) if m.group(3) else None
    t = unwiki(v)
    m = re.search(r"([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})", t)
    if m and m.group(1).lower() in MON:
        return int(m.group(3)), MON[m.group(1).lower()], int(m.group(2))
    m = re.search(r"([A-Za-z]+)\s+(\d{4})", t)
    if m and m.group(1).lower() in MON:
        return int(m.group(2)), MON[m.group(1).lower()], None
    m = re.search(r"\b(\d{4})\b", t)
    return (int(m.group(1)), None, None) if m else (None, None, None)


def file_name(v):
    m = re.search(r"\[\[\s*file\s*:\s*([^|\]]+)", v or "", re.I)
    return (m.group(1) if m else unwiki(v)).strip()


def parse_issue(wt):
    """An issue page -> {year, month, day, writer, artist, cover_artist, cover_file, number, series} ('' when absent)."""
    y, mo, d = parse_date(raw(wt, "published") or raw(wt, "released"))
    num = unwiki(raw(wt, "number"))
    return {"year": y, "month": mo, "day": d,
            "writer": names(raw(wt, "writer")),
            "artist": names(raw(wt, "artist") or raw(wt, "penciller") or raw(wt, "penciler")),
            "cover_artist": names(raw(wt, "cover artist") or raw(wt, "coverart") or raw(wt, "cover art"), first_only=True),
            "cover_file": file_name(raw(wt, "cover image") or raw(wt, "coverA") or raw(wt, "image")),
            "number": num if re.fullmatch(r"\d+", num) else "",
            "series": unwiki(raw(wt, "series"))}


def series_table(wt):
    """A Memory Beta series page's issue table -> {issue number: {page, year, month, cover_file}}."""
    out = {}
    for row in re.split(r"\n\|-", wt or ""):
        m = re.search(r"\[\[([^|\]]+)\|\s*Issue\s+(\d+)\s*\]\]", row)
        if not m:
            continue
        y, mo, _ = parse_date(" ".join(re.findall(r"\[\[(?:January|February|March|April|May|June|July|August|September|"
                                                    r"October|November|December)\]\]\s*\[\[\d{4}\]\]", row)) or "")
        files = re.findall(r"\[\[\s*file\s*:\s*([^|\]]+)\|[^\]]*?\|([^\]|]*)\]\]", row, re.I)
        reg = next((f for f, cap in files if re.search(r"regular|cover a\b", cap, re.I)), files[0][0] if files else "")
        out[m.group(2)] = {"page": m.group(1).strip(), "year": y, "month": mo, "cover_file": reg.strip()}
    return out


def _columns(wt):
    """Column-style table (miniseries 'Omnibus' pages: Intelligence Gathering): a header row of issue pages, then
    'Number' / 'Published' / 'Cover A' rows with one cell per issue."""
    out = {}
    for tb in re.findall(r"\{\|.*?\n\|\}", wt or "", re.S):
        rows = re.split(r"\n\|-[^\n]*", tb)
        head = next((r for r in rows if re.search(r"^!", r.strip(), re.M) and "[[" in r), "")
        pages = re.findall(r"^!\s*\[\[([^|\]]+)(?:\|[^\]]*)?\]\]", head, re.M)
        if not pages:
            continue
        def cells(label):
            r = next((r for r in rows if re.match(rf"\s*\|\s*{label}", r, re.I)), "")
            return [c.strip() for c in r.split("||")[1:]] if r else []
        cells_ = cells
        cells = lambda label: [re.sub(r"\{\{\s*cent\s*\|(.*)\}\}", r"\1", c) for c in cells_(label)]   # {{cent|x}} -> x
        nums = [re.sub(r"\D", "", unwiki(c)) for c in cells("Number")]
        dates = cells("Published")
        covs = cells("Cover A") or cells("Cover")
        for k, pg in enumerate(pages):
            n = nums[k] if k < len(nums) and nums[k] else str(k + 1)
            y, mo, _ = parse_date(dates[k] if k < len(dates) else "")
            f = file_name(covs[k]) if k < len(covs) and "[[" in covs[k] else ""
            out[n] = {"page": pg.strip(), "year": y, "month": mo, "cover_file": f}
    return out


def _list(wt):
    """Numbered list ('# [[Godshock, Part 1]] ([[October]] [[2022]])') - issue n = the n-th line; cover from its page."""
    sec = (wt or "").split("==Issues==", 1)[1] if "==Issues==" in (wt or "") else ""
    sec = re.split(r"\n==[^=]", sec, 1)[0]
    out = {}
    for k, ln in enumerate(re.findall(r"^#\s*(.+)$", sec, re.M), 1):
        m = re.search(r"\[\[([^|\]]+)", ln)
        if not m:
            continue
        y, mo, _ = parse_date(ln[m.end():])
        n = re.search(r"Issue\s+(\d+)\s*$", m.group(1))
        out[n.group(1) if n else str(k)] = {"page": m.group(1).strip(), "year": y, "month": mo, "cover_file": ""}
    return out


def issues_of(wt):
    """Any Memory Beta series page -> {issue number: {page, year, month, cover_file ('' = read it from the page)}}."""
    return series_table(wt) or _columns(wt) or _list(wt)


def series_name(page_title, wt):
    """The series' own name: the infobox title ('Star Trek{{bsmall|volume 3}}' -> 'Star Trek'), else the page name
    without its '(IDW volume 1)' disambiguator."""
    t = re.sub(r"\{\{[^}]*\}\}", "", raw(wt, "title"))
    return unwiki(t) or re.sub(r"\s*\([^)]*\)\s*$", "", page_title or "")


def is_series_page(wt):
    return bool(re.search(r"\{\{\s*comic series", wt or "", re.I)) or "==Issues==" in (wt or "")
