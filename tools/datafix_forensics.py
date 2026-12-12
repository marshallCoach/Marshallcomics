#!/usr/bin/env python3
"""tools/datafix_forensics.py - READ-ONLY (Dec 12): WHY are the Data Fix books broken, and what is each one most likely?

Robert: "exhaustive check through the data fix books ... how did these issues get here, are they part of an existing
collection pattern, does it stand out, is it an annual, has data merged or mangled, transcription, 'sounds like' /
vocal slips, a story caption on a cover read as a title. Fuzzy logic, take more guesses - review only."

Data Fix set = the page's own rules (problems.ts): no pub date, year/volume conflict, no volume, no year, no cover,
cover-but-missing-data; minus resolved_flags.json. Each book gets every cause that fires (fuzzy, scored 0-1) and ONE
best guess at the real book. Nothing is written to the xlsx.

CAUSES
  format      title differs from an established title only by punctuation / case / 'The' / '&' / spacing
  typo        1-2 keystrokes from an established title (transcription slip)
  soundslike  same phonetic key as an established title, different spelling (dictation / vocal slip)
  banner      a cover banner / trade-dress line read as part of the title ('Dawn of DC: Cyborg' = Cyborg)
  caption     the subtitle is a story / arc name from the collection or a cover blurb ('Surfer No More', 'Part 3')
  merged      two titles or title + issue / variant / cover words fused into one field ('X #1', 'Foil Cover')
  annual      annual / special / one-shot / giant / sampler / FCBD / TPB that sits apart from its parent run
  digit       issue number one keystroke from a gap in its own run (transcription_suspects.csv)
  volume      year / volume breaks its run's pattern (pattern_audit_1212.csv, score >= 2)
  issuefield  the Issue cell holds words / a price / a year instead of an issue number ('#Public Enemies ...', '#2013')
  special     #0, a decimal (#4.9, #24.1) or point-one issue - numbering outside the run, like an annual
  pubconflict the title's books carry 2+ different publishers (rows mixed from different sources)
  conflict    the same Title + Issue sits on 2+ rows with different Volume / Year (rows merged or split)
  spinoff     'Established Title: Subtitle' - a spin-off / one-shot of a run you collect
  recent      2025-26 book: GCD / Fandom simply have not indexed it yet
  indie       not Marvel / DC - outside the Fandom wikis, so no auto-fill exists
  unknownbox  in UNKNOWN - never located physically (phantom candidate)
  standsout   the title appears once in 11,900 books and no Fandom/GCD match - nothing in the collection like it
  unmatched   none of the above: plain missing data (GCD/Fandom simply had nothing)
SOURCE (how the row got here): ALL_BOXES import / new-comics intake / physical transcription / CC transcription /
  May 2026 upload (by day) / other.

    python3 tools/datafix_forensics.py          # -> datafix_forensics_1212.csv + summary
"""
import collections, csv, difflib, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT); sys.path.insert(0, os.path.join(ROOT, "tools"))
from title_volume_resolve import rows as parse_rows   # noqa: E402
from brb_cover_era import lookup                      # noqa: E402

PUB = os.path.join(ROOT, "artifacts/comics-inventory/public")
OUT = os.path.join(ROOT, "datafix_forensics_1212.csv")

BANNERS = ["dawn of dc", "dc all in", "all in", "infinite frontier", "dc universe rebirth", "rebirth", "dc rebirth",
           "marvel now", "all-new all-different", "all new all different", "fresh start", "marvel legacy", "milestone returns",
           "planet dc", "free comic book day", "fcbd", "marvel knights", "year of the villain", "future state", "dc universe",
           "dc", "marvel", "new 52", "the new 52", "dark nights", "heroes reborn", "gang war", "blood hunt", "bloodhunt",
           "x-men", "ultimate comics", "ultimate", "secret wars", "civil war", "empyre", "king in black", "infinity warps",
           "war of the realms", "dc k.o.", "dc ko", "absolute", "one world under doom", "sins of sinister", "trial of magneto"]
BLURB = re.compile(r"\b(part|chapter|book|act)\s+\w+|\b(first|1st) app|\bfinal issue\b|\bdeath of\b|\bbegins\b|\breturns?\b|"
                   r"\bspecial edition\b|\bvariant\b|\bcover\b|\bfoil\b|\breprint\b|\bfacsimile\b|\bsketch|\bverify\b|\bprinting\b", re.I)
ANNUAL = re.compile(r"\b(annual|special|one[- ]shot|giant|king[- ]size|sketchbook|preview|sampler|free comic book day|fcbd|"
                    r"halloween|holiday|spectacular|100[- ]page|tpb|omnibus|treasury|secret files|handbook|director'?s cut)\b", re.I)


def norm(t):
    t = str(t or "").lower().replace("&", " and ").replace("’", "'")
    t = re.sub(r"^the\s+|\s+the\s+", " ", t)
    t = re.sub(r"[^a-z0-9]+", " ", t)
    return re.sub(r"\s+", " ", t).strip()


def phon(word):
    """small metaphone-style key: knights == nights, phoenix == fenix, kat == cat, x-men == ex men."""
    w = re.sub(r"[^a-z]", "", word.lower())
    if not w: return word
    for a, b in (("ph", "f"), ("kn", "n"), ("wr", "r"), ("ck", "k"), ("gh", ""), ("sch", "sk"), ("ch", "x"), ("sh", "x"),
                 ("q", "k"), ("c", "k"), ("z", "s"), ("x", "ks"), ("dg", "j"), ("v", "f")):
        w = w.replace(a, b)
    head, tail = w[0], re.sub(r"[aeiouyhw]", "", w[1:])
    return re.sub(r"(.)\1+", r"\1", head + tail)


def pkey(t): return " ".join(phon(x) for x in norm(t).split())


def lev(a, b):
    if abs(len(a) - len(b)) > 2: return 9
    d = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        p, d[0] = d[0], i
        for j, cb in enumerate(b, 1):
            p, d[j] = d[j], min(d[j] + 1, d[j - 1] + 1, p + (ca != cb))
    return d[-1]


def source(r):
    d = str(r.get("Date_Added") or "")
    for k, v in (("ALL_BOXES", "ALL_BOXES import"), ("intake", "new-comics intake"), ("CC box transcription", "CC transcription"),
                 ("CC transcription", "CC transcription"), ("transcription", "physical transcription"), ("walkthrough", "physical transcription"),
                 ("Terrificon", "Terrificon purchase"), ("presser", "presser return")):
        if k in d: return v
    m = re.match(r"May (\d+), 2026", d)
    if m: return f"May {m.group(1)} upload"
    if re.match(r"2026-\d\d-\d\d", d): return f"{d[:10]} batch"
    return "no date" if not d.strip() else "other"


def main():
    R = parse_rows(open(os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts")).read())
    covers = json.load(open(os.path.join(ROOT, "covers.json")))
    resolved = json.load(open(os.path.join(PUB, "resolved_flags.json")))
    smap = json.load(open(os.path.join(ROOT, "series_map.json")))
    gcd = {tuple(k.split("|||")[:2]) for k in json.load(open(os.path.join(PUB, "gcd_notfound.json")))}
    pat = {x["entry"]: x for x in csv.DictReader(open(os.path.join(ROOT, "pattern_audit_1212.csv"))) if int(x["score"]) >= 2}
    dig = collections.defaultdict(list)
    for x in csv.DictReader(open(os.path.join(ROOT, "transcription_suspects.csv"))):
        dig[x["entry"]].append(f'#{x["issue_raw"]} may be #{x["missing"]} ({x["why"]}, {x["tier"]})')

    tcount = collections.Counter(r["Title"] for r in R)
    established = {t for t, n in tcount.items() if n >= 3}
    fandom_names = {re.sub(r"\s+Vol\s+\d+$", "", v.get("fandom", "")) for v in smap.values() if isinstance(v, dict) and v.get("fandom")}
    vocab = established | fandom_names
    by_norm = collections.defaultdict(set); by_p = collections.defaultdict(set)
    for t in vocab:
        by_norm[norm(t)].add(t); by_p[pkey(t)].add(t)
    norm_list = list(by_norm)
    nospace = collections.defaultdict(set)
    for t in vocab:
        nospace[norm(t).replace(" ", "")].add(t)
    pubs = collections.defaultdict(set); vy = collections.defaultdict(set)
    for r in R:
        pubs[r["Title"]].add(str(r.get("Publisher") or "").strip())
        if not str(r.get("Box") or "").startswith("CC"):
            vy[(r["Title"], str(r.get("Issue")))].add((str(r.get("Volume") or ""), str(r.get("Year") or "")))
    arcs = collections.Counter(norm(r.get("Arc")) for r in R if r.get("Arc"))
    arcs = {a for a, n in arcs.items() if a and len(a) > 5}

    def problems(r):
        ps = []; pd = str(r.get("Pub_Date") or ""); y = str(r.get("Year") or "").strip(); m = re.match(r"(\d{4})", pd)
        if not pd: ps.append("no-date")
        elif m and re.fullmatch(r"\d{4}", y) and abs(int(m.group(1)) - int(y)) > 1: ps.append("date-conflict")
        if not str(r.get("Volume") or "").strip(): ps.append("no-volume")
        if not re.fullmatch(r"\d{4}", y): ps.append("no-year")
        e, _ = lookup(covers, r["Title"], str(r.get("Issue")), str(r.get("Volume") or "1"))
        if not (e and e.get("url")): ps.append("no-cover")
        elif any(not str(r.get(k) or "").strip() or re.fullmatch(r"(?i)n/a|unknown|\?|tbd|none|nan", str(r.get(k) or "").strip())
                 for k in ("Writer", "Artist", "Pub_Date", "Volume", "Year")):
            ps.append("cover-no-data")
        done = resolved.get(f'{r["Title"].strip()}|||{str(r.get("Issue")).strip()}|||{str(r.get("Box") or "").strip()}', [])
        return [p for p in ps if p not in done]

    out = []
    for r in R:
        ps = problems(r)
        if not ps:
            continue
        t, n = r["Title"], norm(r["Title"]); causes, guess, conf = [], "", 0.0

        def take(c, g, p):
            nonlocal guess, conf
            causes.append(c)
            if g and p > conf: guess, conf = g, p
        # format / typo / sounds-like against established titles + Fandom names (never against itself)
        same = {x for x in by_norm.get(n, set()) | nospace.get(n.replace(" ", ""), set()) if x != t}
        if same:
            best = sorted(same, key=lambda x: -tcount[x])[0]
            if best.replace("'", "") == t.replace("'", "") and best != t:   # World's vs Worlds' = two different series
                take("format", f"title = '{best}'? apostrophe moves - could be a different series", .4)
            else:
                take("format", f"title = '{best}'", .85)
        else:
            near = [c for c in difflib.get_close_matches(n, norm_list, n=4, cutoff=.84) if c != n]
            ty = [c for c in near if lev(c, n) <= 2 and len(n) > 5 and re.sub(r"\d", "", c) != re.sub(r"\d", "", n)]   # '3' vs '2' = another series
            if ty:
                take("typo", f"title = '{sorted(by_norm[ty[0]], key=lambda x: -tcount[x])[0]}'", .7)
            sl = {x for x in by_p.get(pkey(t), set()) if norm(x) != n}
            if sl:
                take("soundslike", f"title = '{sorted(sl, key=lambda x: -tcount[x])[0]}'", .65)
        # banner prefix / caption subtitle
        parts = re.split(r"\s*(?::|—| - )\s*", t, maxsplit=1)
        if len(parts) == 2:
            head, tail = norm(parts[0]), norm(parts[1])
            if head in BANNERS and by_norm.get(tail):
                take("banner", f"title = '{sorted(by_norm[tail], key=lambda x: -tcount[x])[0]}' (banner '{parts[0]}' dropped)", .75)
            elif by_norm.get(tail) and tcount[t] <= 2 and norm(parts[0]) not in by_norm:
                take("banner", f"title = '{sorted(by_norm[tail], key=lambda x: -tcount[x])[0]}' (prefix '{parts[0]}' looks like a banner)", .55)
            if tail in arcs and by_norm.get(head) and tcount[t] <= 2:
                take("caption", f"title = '{sorted(by_norm[head], key=lambda x: -tcount[x])[0]}' ('{parts[1]}' is a story arc - cover caption?)", .45)
        if BLURB.search(t) or re.search(r"#\s*\d", t) or not re.search(r"\d", str(r.get("Issue") or "0")):
            take("merged" if re.search(r"#\s*\d|/", t) or not re.search(r"\d", str(r.get("Issue") or "0")) else "caption",
                 "split the title: issue / cover words are inside it", .5)
        elif "/" in t and all(by_norm.get(norm(p)) for p in t.split("/")):
            take("merged", "two titles fused - a crossover or two rows merged", .45)
        if ANNUAL.search(t) or ANNUAL.search(str(r.get("Issue") or "")):
            base = norm(ANNUAL.sub("", t))
            take("annual", f"title = '{sorted(by_norm[base], key=lambda x: -tcount[x])[0]} Annual/Special'" if by_norm.get(base) else "", .5)
        if r.get("Entry") in dig:
            take("digit", dig[r["Entry"]][0], .6)
        if r.get("Entry") in pat:
            take("volume", pat[r["Entry"]]["why"][:140], .6)
        iss = str(r.get("Issue") or "").strip().lstrip("#")
        if not re.fullmatch(r"[A-Za-z]?-?\d+(?:\.\d+)?[A-Za-z]?", iss) or (re.fullmatch(r"(19|20)\d\d", iss) and iss == str(r.get("Year"))):
            take("issuefield", "move the words/year out of Issue; the real # is on the indicia", .55)
        elif re.fullmatch(r"0|\d+\.\d+", iss):
            causes.append("special")
        pb = {x for x in pubs[t] if x}
        if len(pb) >= 2:
            causes.append("pubconflict")
        if len(vy[(t, str(r.get("Issue")))]) >= 2:
            causes.append("conflict")
        head = re.split(r"\s*(?::|—| - )\s*", t, maxsplit=1)[0]
        if head != t and head in established and tcount[t] <= 2 and not any(c in causes for c in ("banner", "caption")):
            take("spinoff", f"spin-off of '{head}' - look up '{t}' as its own series", .4)
        y = re.match(r"\d{4}", str(r.get("Year") or ""))
        if y and int(y.group(0)) >= 2025:
            causes.append("recent")
        if str(r.get("Publisher") or "") not in ("Marvel", "DC"):
            causes.append("indie")
        if str(r.get("Box") or "").startswith("UNKNOWN"):
            causes.append("unknownbox")
        if tcount[t] == 1 and t not in fandom_names and not causes:
            causes.append("standsout")
        if not causes:
            causes.append("unmatched")
        pub = str(r.get("Publisher") or "")
        out.append({"entry": r.get("Entry") or "", "title": t, "issue": r.get("Issue"), "volume": r.get("Volume") or "", "year": r.get("Year") or "",
                    "box": r.get("Box") or "", "publisher": pub, "problems": " ".join(ps), "causes": " ".join(causes),
                    "best_guess": guess, "guess_conf": f"{conf:.2f}" if conf else "", "source": source(r),
                    "title_count": tcount[t], "pattern": "established (3+)" if tcount[t] >= 3 else "pair" if tcount[t] == 2 else "single",
                    "marvel_dc_not_in_gcd": "yes" if pub in ("Marvel", "DC") and (t, str(r.get("Issue"))) in gcd else ""})
    out.sort(key=lambda x: (x["causes"] == "unmatched", -float(x["guess_conf"] or 0), x["title"]))
    with open(OUT, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(out[0])); w.writeheader(); w.writerows(out)

    N = len(out); C = collections.Counter(c for x in out for c in x["causes"].split())
    print(f"Data Fix books: {N:,} of {len(R):,}   with a guess: {sum(1 for x in out if x['best_guess'])}")
    print("problems:", dict(collections.Counter(p for x in out for p in x["problems"].split()).most_common()))
    print("causes:  ", {k: f"{v} ({100 * v / N:.0f}%)" for k, v in C.most_common()})
    print("pattern: ", dict(collections.Counter(x["pattern"] for x in out)))
    allsrc = collections.Counter(source(r) for r in R); fsrc = collections.Counter(x["source"] for x in out)
    print("source (Data Fix share of that source):")
    for s, v in fsrc.most_common(14):
        print(f"   {s:24} {v:5}  = {100 * v / allsrc[s]:5.1f}% of its {allsrc[s]:,} rows")
    print("cause x source (non-unmatched):")
    cs = collections.Counter((c, x["source"].split(" upload")[0] if "upload" in x["source"] else x["source"]) for x in out for c in x["causes"].split() if c != "unmatched")
    for (c, s), v in cs.most_common(20):
        print(f"   {c:11} {s:24} {v}")
    print(f"Marvel/DC not in GCD inside Data Fix: {sum(1 for x in out if x['marvel_dc_not_in_gcd'])}")
    print(f"written: {os.path.basename(OUT)}")


if __name__ == "__main__":
    main()
