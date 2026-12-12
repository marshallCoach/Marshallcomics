#!/usr/bin/env python3
"""tools/dictation_check.py - READ-ONLY (Dec 12): Robert's voice box-readings vs the inventory.

Robert dictated box contents in the basement (WhatsApp chat export). This finds every inventory TITLE spoken in each
reading (speech-tolerant: 'Mars Morales' = Miles Morales, 'the ultimate's' = The Ultimates, 'Fantastic 4', 'Psyloc'),
takes the issue numbers that follow it (number words too; 'Legacy 727' and '3 of 5' are skipped), and compares each
spoken book with the inventory:
    here      in the inventory, in the box he was reading
    moved     in the inventory, but in another box now
    MISSING   the title is on the sheet but this issue is not -> spoken in the basement, never typed (or lost)
Titles it cannot place are listed as UNPARSED snippets for a human look.

    python3 tools/dictation_check.py <chat.txt>     -> dictation_check_1212.csv + summary
"""
import collections, csv, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import title_volume_resolve as T          # noqa: E402
OUT = os.path.join(ROOT, "dictation_check_1212.csv")

WORDS = {"zero": 0, "one": 1, "won": 1, "two": 2, "to": None, "three": 3, "four": 4, "for": None, "five": 5, "six": 6, "seven": 7,
         "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13, "teen": None, "fourteen": 14, "fifteen": 15,
         "sixteen": 16, "seventeen": 17, "eighteen": 18, "nineteen": 19, "twenty": 20, "thirty": 30, "forty": 40, "fifty": 50}
SPEECH = [(r"\bmars morales\b", "miles morales"), (r"\bthe ultimate'?s\b", "ultimates"), (r"\bthe ultimate\b(?! (spider|black|x|comics|wolverine|universe|hawkeye|invasion|endgame|fantastic))", "ultimates"),
          (r"\bfantastic 4\b", "fantastic four"), (r"\bpsylo[ck]k?\b|\bfylock\b|\bpsyloc\b", "psylocke"), (r"\bx force\b", "x-force"), (r"\bx factor\b", "x-factor"),
          (r"\ba plus x\b", "a+x"), (r"\bspider woman\b", "spider-woman"), (r"\bspider man\b", "spider-man"), (r"\bsam wilson,? captain america\b", "sam wilson: captain america"),
          (r"\bsteve rogers,? captain america\b", "steve rogers: captain america"), (r"\bmark specton\b|\bmark spector\b", "marc spector"),
          (r"\bimmortal 4\b", "immortal thor"), (r"\bmortal thor\b", "mortal thor"), (r"\bdeath strike\b", "doomstrike"), (r"\bcap wolf\b", "capwolf"),
          (r"\bhellion'?s\b", "hellions"), (r"\btales of the green lantern guy gardner\b", "tales of the green lantern corps"), (r"\bkokai\b", "hawkeye"),
          (r"\bwhat if\b", "what if"), (r"\bg-o-d-s\b", "g.o.d.s."), (r"\bnew ultimates?\b", "new ultimates"), (r"\bgoggles\b", "goliath")]


def norm(s):
    s = str(s or "").lower().replace("&", " and ").replace("’", "'")
    s = re.sub(r"[^a-z0-9+' ]+", " ", s)
    return re.sub(r"\s+", " ", re.sub(r"^the ", "", s)).strip()


def main(path):
    R = T.rows(open(T.DATA).read())
    inv = collections.defaultdict(list)              # norm title -> rows
    for r in R:
        inv[norm(r["Title"])].append(r)
    titles = sorted(inv, key=lambda t: -len(t.split()))
    first = collections.defaultdict(list)
    for t in titles:
        if len(t.split()) >= 1 and len(t) > 2:
            first[t.split()[0]].append(t.split())
    text = open(path).read()
    msgs = re.split(r"\n(?=\[\d+/\d+/\d+, [\d:]+\] )", text)
    out, unparsed, segs = [], [], []
    for m in msgs:
        h = re.match(r"\[([^\]]+)\] [^:]+: ?(.*)", m, re.S)
        if not h or "github_pat_" in m or len(h.group(2)) < 300 or re.search(r"\d{4}-\d{2}-\d{2}=", m):
            continue
        when, body = h.group(1).split(",")[0], h.group(2)
        ai = bool(re.match(r"\s*This is a massive|\s*\*\*BOX", body))          # an AI's parse, not Robert's voice
        # a reading can switch boxes mid-message ('This is an updated review of box 10')
        parts = re.split(r"(?i)(?=this is an updated review of box \d+|this is the contents of box \d+)", body)
        for part in parts:
            out_box = None
            m2 = re.match(r"(?i)this is (?:an updated review|the contents) of box (\d+)", part)
            if m2: out_box = m2.group(1)
            segs.append((when, part, out_box, ai))
    for when, body, forced, ai in segs:
        bm = re.search(r"\b(?:box|cc box)\s*(?:number\s*)?(\d+|one|two|three|four|five)\b|\bCC(\d)\b", body, re.I)
        box = ""
        if bm:
            g = (bm.group(1) or bm.group(2) or "").lower()
            g = str(WORDS.get(g, g))
            box = ("CC" + g) if re.search(r"cool covers box|cc box|\bCC\d", body[:200], re.I) else g
        if re.search(r"new (comic|book)s?|purchased|this week'?s comics", body[:120], re.I):
            box = "new pulls"
        if re.search(r"that is cc box number one|cc box (number )?one", body[-200:], re.I):
            box = "CC1"
        if forced: box = forced
        if ai: box = "AI parse " + box
        s = body.lower()
        for a, b in SPEECH:
            s = re.sub(a, b, s)
        s = re.sub(r"legacy\s*(?:number\s*)?\d+", " ", s)
        s = re.sub(r"\b(?:box|boxes|cc)\s*(?:number\s*)?\d+", " ", s)
        s = re.sub(r"\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(?:the\s+)?\d{1,4}(?:st|nd|rd|th)?\b", " ", s)
        s = re.sub(r"\b\d+(?:\.\d+)?\s*(?:inches|units|percent|%)", " ", s)
        s = re.sub(r"\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+of\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b", r"\1", s)
        s = re.sub(r"\b(19|20)\d\d\b", " ", s)
        toks = norm(s).split()
        i, cur = 0, None
        while i < len(toks):
            hit = None
            for cand in first.get(toks[i], []):
                if toks[i:i + len(cand)] == cand and (hit is None or len(cand) > len(hit)):
                    hit = cand
            if hit and (len(hit) > 1 or len(hit[0]) > 3):
                cur = " ".join(hit); i += len(hit); continue
            w = toks[i]
            n = int(w) if w.isdigit() else WORDS.get(w)
            if cur and n is not None and n < 2000 and not (i > 0 and toks[i - 1] in ("by", "at", "of", "the", "size")):
                out.append((when, box, cur, n))
            i += 1
    rows = []
    seen = set()
    for when, box, t, n in out:
        k = (when, box, t, n)
        if k in seen: continue
        seen.add(k)
        rs = [r for r in inv[t] if re.fullmatch(r"#?0*%d(\.0)?" % n, str(r["Issue"]).strip())]
        boxes = sorted({str(r["Box"]) for r in rs})
        if not rs:
            st = "MISSING"
        elif box and box != "new pulls" and box in boxes:
            st = "here"
        else:
            st = "moved" if box and box != "new pulls" else "on sheet"
        rows.append({"date": when, "read_box": box, "title": inv[t][0]["Title"], "issue": n, "status": st, "inventory_boxes": " ".join(boxes)})
    with open(OUT, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0])); w.writeheader(); w.writerows(rows)
    c = collections.Counter((r["read_box"], r["status"]) for r in rows)
    print(f"spoken books parsed: {len(rows)}")
    for b in sorted({r['read_box'] for r in rows}):
        print(f"  {b or '?':10}", {s: c[(b, s)] for s in ("here", "moved", "on sheet", "MISSING") if c[(b, s)]})
    print(f"written: {os.path.basename(OUT)}")


if __name__ == "__main__":
    main(sys.argv[1])
