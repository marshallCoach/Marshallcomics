#!/usr/bin/env python3
"""tools/box_day_likely.py - READ-ONLY (Dec 12): every open BOX_DAY.md question with the answer the DATA points to.

Robert: "exhaustively check the Box Day fix, based on likelihood, based on books in runs and arcs missing data".
For each open item: the likely answer, a probability (from the sheet's own evidence - neighbours in the run, writer
credits, entry order, date added, box, legacy numbering - plus Claude's comics knowledge, tagged in `basis`), and an
IMPACT score from the books it touches:
    run      the book sits in a run of 3+ (Title + Volume) -> +2, and fills a gap in it -> +2
    arc      the book belongs to a story arc of 2+ books on the sheet -> +2
    missing  each blank data field (writer / artist / cover artist / pub date / volume / year) -> +1
Order of work on Box Day = impact x (1 - probability): high-impact items the data can't settle go first;
items at >= 85% can be applied from the data with a y-gated fix list (no box needed) if Robert says so.

    python3 tools/box_day_likely.py      # -> box_day_likely_1212.csv + summary
basis: D = the sheet's own data · K = Claude's comics knowledge (not verified here - Fandom is blocked) · R = Robert's earlier answers
"""
import collections, csv, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
from title_volume_resolve import rows as parse_rows   # noqa: E402

# (item, section, refs [(title, issue, vol|None, box|None)], likely answer, probability, basis, evidence)
ITEMS = [
 # ---- 1 · indicia year / volume
 ("Suicide Squad v2 #1-12 year", "1 indicia", [("Suicide Squad", None, "2", None)], "2001-02 (Giffen Vol 2) for #3-12", .85, "D+K",
  "credits on #3-12 = Keith Giffen (2001 series); covers on file dated 2002; fix list pattern_suicidesquad_1212 ready"),
 ("Defenders #6-12 year/volume", "1 indicia", [("Defenders", None, "1", "21")], "2012-13 Vol 4 (Fraction)", .9, "D",
  "writer Matt Fraction on 9 rows; Box 21 holds 2007-22; fix list pattern_defenders_1212 ready"),
 ("Savage Avengers v7 #1-3", "1 indicia", [("Savage Avengers", n, "1", None) for n in ("1", "2", "3")], "already fixed: Vol 1 2019 - item is stale", .9, "D", "the sheet now says Vol 1 2019 (Boxes 6, 27)"),
 ("The Outsiders #2,#4,#9", "1 indicia", [("The Outsiders", None, "1", None)], "2024 Outsiders Vol 5", .9, "D",
  "writers Lanzing & Kelly on 5 rows; fix list pattern_outsiders_1212 ready"),
 ("Avengers 'Vol 7' #1-6 logo", "1 indicia", [("Avengers", n, "7", None) for n in ("1", "2", "3", "4", "5", "6")], "logo 'All-New, All-Different Avengers' (2015)", .55, "K", "Waid 2015 AND 2016 runs both exist; rows say 2016"),
 ("Incredible Hulk #4 (2025)", "1 indicia", [("The Incredible Hulk", "4", None, "22")], "Incredible Hulk 2023 Vol 6 #4", .7, "D", "Box 22 = Hulk box; 2023 run in hand"),
 ("Incredible Hulk #336 (2026)", "1 indicia", [("Incredible Hulk", "336", None, "102")], "2026 facsimile edition", .7, "D+K", "new-pull Box 102; Marvel issues facsimiles of key issues"),
 ("Mighty Thor v2 #3 (2018)", "1 indicia", [("Mighty Thor", "3", "2", "5")], "already fixed: Mighty Thor Vol 2 2016 - item is stale", .9, "D", "the sheet now says Mighty Thor #3 Vol 2 2016"),
 ("Mortal Thor #5 (2024)", "1 indicia", [("The Mortal Thor", "5", None, "102")], "Mortal Thor #5 (2025) - rename + year", .75, "D", "Mortal Thor (2025) rows #3, #4, #9 exist and #5 is missing; 'The' + 2024 look like an intake typo"),
 ("The Flash #27-28 (2024)", "1 indicia", [("The Flash", "27", None, "54"), ("The Flash", "28", None, "54")], "2026 Vol 6 -> fix year", .65, "D", "Box 54 holds 2016-2026; Vol 6 #27-28 fall in 2025-26"),
 ("Superman #1 (2026)", "1 indicia", [("Superman", "1", None, "101")], "2026 variant / new #1", .6, "D", "new-pull Box 101"),
 ("Batman and Robin #5-7 (2014-15)", "1 indicia", [("Batman and Robin", "5", None, "57"), ("Batman and Robin", "6", None, "57"), ("Batman and Robin", "7", None, "57")], "2012 Vol 2", .75, "K", "Tomasi Vol 2 #5-7 = 2012"),
 ("Fantastic Four #593", "1 indicia", [("Fantastic Four", "593", None, "18")], "FF #593 (2011)", .7, "D", "writer Hickman fits #593"),
 # cover-guess books
 ("Age of Apocalypse #0/#20/#26", "1 cover", [("Age of Apocalypse", "0", None, None), ("Age of Apocalypse", "20", None, None), ("Age of Apocalypse", "26", None, None)],
  "#20/#26 = typed #2/#6 with an extra digit OR another series; #0 = real Point One-style issue", .4, "D", "2012 run is #1-14; #2/#6 already owned -> if typos, they are duplicates"),
 ("Storm #14 (2015)", "1 cover", [("Storm", "14", None, None)], "Storm (2014) #11 or another title", .45, "K", "series ended at #11"),
 ("X #9/#10 (1997)", "1 cover", [("X", "9", None, None), ("X", "10", None, None)], "Dark Horse 'X' (Steven Grant) - publisher wrong", .75, "K", "not in GCD as Marvel; writer Steven Grant"),
 ("Marvel Tales Starring Spider-Man #113 (2023)", "1 cover", [("Marvel Tales Starring Spider-Man", "113", None, None)], "1979/80 original - the 2023 row is a duplicate", .7, "D", "same #113 also on a 1979 Vol 2 row"),
 ("New Titans #35 (UNKNOWN)", "1 cover", [("New Titans", "35", None, None)], "2026 New Titans Vol 2 #35", .7, "D", "your 2026 pull list holds New Titans #35-41"),
 ("Alpha Flight #0 vs #0.1 (Box 20)", "1 cover", [("Alpha Flight", "0", None, "20"), ("Alpha Flight", "0.1", None, "20")], "1 copy: #0.1 is the real issue; #0 is a phantom", .8, "K+D",
  "Alpha Flight (2011) has #0.1 and no #0; both rows Box 20, same ALL_BOXES date"),
 ("Godzilla Destroys MU #4/#5/#7 + Dungeons of Doom #4/#5", "1 cover", [("Godzilla Destroys the Marvel Universe", n, None, "75") for n in ("4", "5", "7")] + [("Dungeons of Doom", n, None, "33") for n in ("4", "5")],
  "Godzilla = the 'Godzilla vs.' one-shots (each #1); Dungeons of Doom #4-5 = real new issues", .55, "K", ""),
 # ---- 2 · copy counts
 ("Steve Rogers: CA #1-10 vs CA: Steve Rogers #1-10", "2 copies", [("Steve Rogers: Captain America", None, None, None), ("Captain America: Steve Rogers", None, None, None)],
  "1 copy each - the 'Steve Rogers: Captain America' rows are the Jun 29 re-entry", .8, "D+R",
  "10 vs 10 rows, same boxes (10, #4-6 in 19), same condition; one set added May 17/22, the other Jun 29 (126xx) - the Dec 3 CA #625-640 re-entries were all duplicates"),
 ("Sam Wilson: CA #1 (2015) x2", "2 copies", [("Sam Wilson: Captain America", "1", None, "10")], "1 copy (entry 12634 = Jun 29 re-entry)", .7, "D+R", "12634 Jun 29 batch vs 1133 May 17"),
 ("Sam Wilson: CA #1 (2025) Box 10 + 75", "2 copies", [("Sam Wilson: Captain America", "1", None, "75")], "2 copies (different boxes, different upload days)", .6, "D", "May 17 Box 10 vs May 27 Box 75"),
 ("Nova #10 vs #100", "2 copies", [("Nova", "10", "5", "28"), ("Nova", "100", "5", "28")], "1 copy (Vol 5 #10 IS legacy #100)", .8, "K+D", "same box, same day, same writers"),
 ("15 same-box pairs, different condition", "2 copies", [], "2 copies each", .7, "D", "different conditions recorded on purpose; 'VG/Fine (5.0)' is the default on 61% of rows so only NM/Good/CGC differences count"),
 ("Captain Marvel #16 (Box 18)", "2 copies", [("Captain Marvel", "16", "11", "18")], "2 copies", .55, "D", "VG/F vs NM, different arc tags"),
 ("Captain Marvel #49 (Box 18)", "2 copies", [("Captain Marvel", "49", "11", "18")], "1 copy - the 'Wong Vol 12' tag is wrong", .6, "D+K", "both NM; Alyssa Wong's run is a separate #1-10 volume"),
 ("The Ultimates #13 x2", "2 copies", [("The Ultimates", "13", None, "85")], "already 1 row - item is stale", .95, "D", "only one row left on the sheet"),
 ("Amazing Spider-Man #1000 x3", "2 copies", [("Amazing Spider-Man", "1000", None, None)], "2 copies: Box 102 + the CC1 cover copy; the 'v1' Box 102 row is a duplicate", .8, "D",
  "two Box 102 rows on the same Oct 7 intake"),
 ("Thor #21 (2017) vs Mighty Thor #21", "2 copies", [("Thor", "21", "6", "5"), ("Mighty Thor", "21", None, "5")], "row 11256 is a 3rd row: = Mighty Thor #21 (2017) entered twice", .65, "D",
  "11256 says 2017 + Aaron-era arc tag; Mighty Thor #21 2017 already has its own row; Cates #21 (2022) has its own row"),
 ("Guardians of the Galaxy #1 (2023) Box 17 + 72", "2 copies", [("Guardians of the Galaxy", "1", "8", None)], "2 copies", .95, "D", "one NM unsigned, one CGC SS 9.8 signed"),
 ("New Avengers #31 Box 24 + 27", "2 copies", [("New Avengers", "31", None, None)], "2 DIFFERENT books: Box 27 = Bendis New Avengers #31 (2007)", .7, "D",
  "Box 27 row's arc tag says 'New Avengers Bendis' - Bendis' #31 is Vol 1 (2007), not Hickman's 2015 #31"),
 ("Spider-Woman Anniversary Special #1 x2", "2 copies", [("Spider-Woman Anniversary Special", "1", None, "102")], "coin flip - 2 copies (two intake weeks, 4 weeks apart)", .5, "D", "Oct 7 and Nov 3 intakes"),
 ("X-Men: Age of Apocalypse copies", "2 copies", [("X-Men: Age of Apocalypse", None, None, None)], "Box 11 = 2025-26 Loeb revival; Box 12 = 2005 mini", .7, "D", "credits on each row"),
 ("Titans #38 CC5", "2 copies", [("Titans", "38", None, "CC5")], "Titans Vol 4 #38 (2026, Brombal)", .7, "D", "writer Tate Brombal = the 2023-26 run"),
 ("Nightwing #5 Box 98", "2 copies", [("Nightwing", "5", None, "98")], "a 2024 Taylor issue mistyped (#115?)", .5, "D", "Box 98 holds 2020-24 Nightwing; v4 #5 (2016) already in Box 48"),
 ("Thor #21 Box 5 (2017 vs 2022)", "2 copies", [("Thor", "21", "6", "5")], "same as 'Thor #21 vs Mighty Thor #21'", .65, "D", ""),
 ("Defenders #6/#10/#12 doubles", "2 copies", [("Defenders", "6", "4", None), ("Defenders", "10", "4", None), ("Defenders", "12", "4", None)],
  "1 copy - the UNKNOWN / Box 26 rows are the Box 21 books entered twice", .6, "D", "UNKNOWN rows usually are re-entries"),
 ("JSA #10-13 in UNKNOWN", "2 copies", [("JSA", "10", "1", None), ("JSA", "11", "1", None), ("JSA", "12", "1", None), ("JSA", "13", "1", None)],
  "phantoms / re-entries of the Box 54 books", .65, "D", "Box 54 copies are the 2025 run; UNKNOWN rows carry the same 2000 data"),
 ("Static #2-3 vs Static: Season One #2-3", "2 copies", [("Static", "2", None, "49"), ("Static", "3", None, "49")], "1 copy each - Box 49 rows are Season One entered under 'Static'", .6, "D", "same writer Vita Ayala; boxes 49 vs 60"),
 ("X-Force #15 (Brisson) / Batgirl #3 (Phillips)", "2 copies", [("X-Force", "15", "1", "9"), ("Batgirl", "3", "1", "50")], "X-Force (2019, Percy) #15 / Batgirl (2016) #3 - credits copied", .45, "D", ""),
 ("Doom Patrol #1 Box 101", "2 copies", [("Doom Patrol", "1", "4", "101")], "the 2026 Doom Patrol #1", .7, "D", "Box 101 already holds Doom Patrol #2 (2026); Box 58 has the Byrne #1"),
 ("New-pull boxes with old books", "2 copies", [("Amazing Spider-Man", "172", None, "102"), ("Marvel Super Action", "1", None, "102"), ("Marvel Two-in-One", "19", None, "102"), ("Fantastic Four", "413", None, "102"), ("JLA/Avengers", "3", None, "101"), ("Blackstar", "1", None, "103")],
  "back issues bought this year and boxed with the pulls", .55, "D", "pre-1993 rule: old books are 2023-26 buys"),
 # ---- 3/4/5 physical only
 ("Find the UNKNOWN books (509)", "3 unknown", [], "Box 81 first (~120 books)", .0, "D", "physical search - no data answer"),
 ("Recount over-capacity boxes", "4 recount", [], "physical", .0, "D", ""),
 ("Avengers #22 CC1 vol", "5 look", [("Avengers", "22", None, "CC1")], "Vol 9 (2025, Greene variant)", .6, "D", ""),
 ("Tomb of Apocalypse #1", "5 look", [("Tomb of Apocalypse", None, None, None)], "not owned - buy", .7, "D", "#2-4 owned, no #1 row"),
 ("Marvel Two-in-One #1", "5 look", [("Marvel Two-in-One", "1", None, None)], "owned (CC2 row, 2007 Parker)", .6, "D", "a CC2 row exists"),
 # ---- dated sections
 ("Tales of Suspense #98 cover date", "ToS", [("Tales of Suspense", "98", None, "72")], "1968 (12c, Kirby/Colan) - fix credits", .85, "K", "Priest wrote no ToS"),
 ("Absolute Wonder Woman #21 x2", "Absolute", [("Absolute Wonder Woman", "21", None, None)], "2 copies (Box 106 = ex-Box 72 signed/variant set)", .55, "D", ""),
 ("Absolute Wonder Woman #16 x2", "Absolute", [("Absolute Wonder Woman", "16", None, None)], "1 copy - the UNKNOWN row is blank (no date, no condition)", .75, "D", ""),
 ("Absolute Green Arrow #1 x2", "Absolute", [("Absolute Green Arrow", "1", None, None)], "2 copies (one signed, Box 72)", .9, "D", ""),
 ("Absolute Green Lantern #1 x2", "Absolute", [("Absolute Green Lantern", "1", None, None)], "1 copy - 13683 is blank and credits Geoffrey Thorne (wrong writer)", .75, "D+K", "AGL is Al Ewing"),
 ("Storm #1 Box 72 (two signed)", "Storm", [("Storm", "1", None, "72")], "two different books: 2023/24 Nakayama (Nocenti) + 2014 Skottie Young variant", .8, "D+K", ""),
 ("New Warriors #1 Box 70 + 72", "Storm", [("New Warriors", "1", "1", None)], "2 copies (one signed, Box 72)", .85, "D", ""),
 ("Uncanny X-Force #13 Box 12 + 15", "sweep", [("Uncanny X-Force", "13", None, None)], "2 DIFFERENT books: Box 15 = Humphries' Vol 2 #13 (2014)", .7, "D", "Box 15 row's arc tag = 'UXF Humphries'"),
 ("Wonder Woman #0 Box 50", "sweep", [("Wonder Woman", "0", None, "50")], "WW 75th Anniversary Special #1 (2016)", .8, "D", "its own note names the special"),
 # ---- phantom numbers (Fandom has no page)
 ("Wildcats: Version 3.0 #25-28", "phantom", [("Wildcats: Version 3.0", n, None, "70") for n in ("25", "26", "27", "28")], "Wildcats Vol 2 #25-28 (2001) - wrong title", .85, "K+D",
  "Version 3.0 ran #1-24 (2002-04); the rows say 2001 = Wildcats Vol 2, which ran to #28"),
 ("Brightest Day #30, #40", "phantom", [("Brightest Day", "30", None, "88"), ("Brightest Day", "40", None, "88")], "typed #3 / #4 with an extra 0", .65, "D", "run is #0-24"),
 ("Empyre: Avengers #4-6", "phantom", [("Empyre: Avengers", n, None, "19") for n in ("4", "5", "6")], "the main Empyre #4-6", .7, "K", "Empyre: Avengers ran #1-3; Empyre ran #0-6"),
 ("Blood Hunters #5", "phantom", [("Blood Hunters", "5", None, "20")], "Blood Hunt #5 (main series)", .65, "K", "Blood Hunters ran #1-4; Blood Hunt ran #1-5"),
 ("One World Under Doom #31", "phantom", [("One World Under Doom", "31", None, "85")], "typed #3 or #1 with an extra digit", .7, "D", "run #1-9"),
 ("Guardians of the Galaxy v3 #2013", "phantom", [("Guardians of the Galaxy", "2013", None, "17")], "year typed into Issue - real # on the cover (likely #0.1)", .8, "D", ""),
 ("Nova v5 #100", "phantom", [("Nova", "100", "5", "28")], "= Nova #10 (legacy #100) - duplicate", .8, "K", ""),
 ("Invincible Iron Man v3 #79-80 / v2 #81-82", "phantom", [("Invincible Iron Man", n, None, "13") for n in ("79", "80", "81", "82")], "real: Iron Man (1998) #79-82, John Jackson Miller 2004", .85, "K+D",
  "Fandom's 'Invincible Iron Man Vol 3' is 2015 - the label, not the book, is wrong; fix list pattern_ironman_1212 aligns #81-82"),
 ("Fantastic Four v3 #454 (1999)", "phantom", [("Fantastic Four", "454", None, "33")], "real legacy number (FF Vol 3 1998-2003)", .75, "K", ""),
 ("Ultimates 2 v2 #10-12", "phantom", [("Ultimates 2", n, "2", "26") for n in ("10", "11", "12")], "Ultimates 2 (2005, Millar) #10-12", .5, "K", "2016 Ewing run ended at #9"),
 ("Storm: EMM #6-7 / Dungeons of Doom #4-5", "phantom", [("Storm: Earth's Mightiest Mutant", "6", None, "29"), ("Storm: Earth's Mightiest Mutant", "7", None, "29")], "real new issues Fandom hasn't listed", .6, "D", "2024-25 ongoing"),
 ("Super Sons #18 / WF: Teen Titans #8 / Guardians of Infinity #10", "phantom",
  [("Super Sons", "18", None, "43"), ("World's Finest: Teen Titans", "8", None, "55"), ("Guardians of Infinity", "10", None, "17")], "typos (#18->#8?, #8->#3?, #10->#1)", .5, "D", "each past its run's last issue"),
 ("Black Widow v8 #30 / X-Men Red #14 / Savage Avengers #30 / Luke Cage #9", "phantom",
  [("Black Widow", "30", "8", "8"), ("X-Men Red", "14", "1", "9"), ("Savage Avengers", "30", "1", "87"), ("Luke Cage", "9", None, "CC2")], "typos or legacy numbers - read the cover", .45, "D", ""),
 ("#0 issues (AoA, ASM v7, Avengers v5, Spider-Man/Deadpool)", "phantom",
  [("Amazing Spider-Man", "0", "7", "50"), ("Avengers", "0", "5", "50"), ("Spider-Man/Deadpool", "0", None, "50")], "real #0 / preview issues Fandom files elsewhere", .55, "K", "all four in Box 50"),
 ("Uncanny X-Men v6 #703", "phantom", [("Uncanny X-Men", "703", "6", None)], "legacy # of the 2024 Vol 6 (#3)", .6, "K", ""),
 ("Black Canary: Best of the Best #1", "phantom", [("Black Canary: Best of the Best", "1", None, "106")], "real - Fandom just lacks #1", .85, "D", "Fandom has #2-5"),
 ("Thor: God of Thunder #19 / Nova #13 / FF v3 #433 / FF v6 #648", "phantom",
  [("Thor: God of Thunder", "19", None, "5"), ("Nova", "13", "5", "28"), ("Fantastic Four", "433", "3", "4"), ("Fantastic Four", "648", "6", "4")], "ToG #19 + Nova #13 real; FF #433/#648 legacy labels", .5, "K", ""),
 # ---- series-card renames / orphans / dated-after
 ("Agents of S.H.I.E.L.D. #1 (7197)", "renames", [("Agents of S.H.I.E.L.D.", "1", None, "26")], "#3 (the Standoff tie-in) - a 2nd #1 row is unlikely", .7, "D", "you already have #1 (7188) and #3 (7190)"),
 ("Captain America and the Falcon #2 (13910)", "renames", [("Captain America and the Falcon", "2", None, "75")], "#8-#11 (Brothers and Keepers) - read #", .6, "D", "you already have a #2 in Box 30"),
 ("Captain Marvel #15 (9076)", "orphans", [("Captain Marvel", "15", None, "18")], "2015 -> Vol 8", .55, "D", "Box 18 Vol 8 neighbours"),
 ("21 Marvel/DC in no database (UNKNOWN)", "orphans", [], "mostly phantoms / collected editions", .65, "D", "datafix_forensics: TPB-style titles, UNKNOWN box"),
 ("Leaders of the Free World #1-2", "dated", [("Leaders of the Free World", "1", None, "67"), ("Leaders of the Free World", "2", None, "67")], "2025 (Robert: not a 2026 buy)", .7, "R", ""),
 ("Storm: EMM #5 / What If? Thor #1 (added before pub)", "dated", [("Storm: Earth's Mightiest Mutant", "5", None, "29"), ("What If? Thor", "1", None, "5")], "2025 issues; pub date is a later printing / wrong match", .55, "D", ""),
 ("M.A.S.K. publisher", "dated", [("M.A.S.K.", None, None, None)], "Skybound (an Image imprint) on all copies", .6, "K", "Skybound books print 'Image' on the cover"),
 ("Skottie Young FF connecting covers", "SY", [("Fantastic Four", n, None, b) for n in ("1", "2", "3", "4", "5") for b in ("4", "106", "CC4")], "the 2013 Vol 4 (Fraction) copies", .5, "K", "SY connecting covers ran 2012-14"),
 ("Journey into Mystery #622 sanity", "JiM", [("Journey into Mystery", "622", None, "39")], "#622", .9, "D", "already fixed"),
]


def main():
    R = parse_rows(open(os.path.join(ROOT, "artifacts/comics-inventory/src/data/data3.ts")).read())
    runs = collections.Counter((r["Title"], str(r.get("Volume") or "1")) for r in R)
    issues = collections.defaultdict(set)
    for r in R:
        m = re.match(r"^\d+$", str(r["Issue"]))
        if m: issues[(r["Title"], str(r.get("Volume") or "1"))].add(int(r["Issue"]))
    arcs = collections.Counter((r["Title"], str(r.get("Arc") or "")) for r in R if r.get("Arc"))

    def match(t, i, v, b):
        return [r for r in R if r["Title"] == t and (i is None or str(r["Issue"]) == i) and (v is None or str(r.get("Volume") or "1") == v) and (b is None or str(r["Box"]) == b)]

    out = []
    for name, sec, refs, ans, p, basis, ev in ITEMS:
        rows = [r for ref in refs for r in match(*ref)]
        imp = 0; inrun = inarc = 0; miss = 0
        for r in rows:
            k = (r["Title"], str(r.get("Volume") or "1"))
            if runs[k] >= 3:
                inrun += 1; imp += 2
                if r["Issue"].isdigit():
                    n = int(r["Issue"]); s = issues[k]
                    if (n - 1 in s) != (n + 1 in s) or (n - 1 in s and n + 1 in s):
                        imp += 1
            if r.get("Arc") and arcs[(r["Title"], r["Arc"])] >= 2:
                inarc += 1; imp += 2
            m = sum(1 for f in ("Writer", "Artist", "Cover_Artist", "Pub_Date", "Volume", "Year") if not str(r.get(f) or "").strip())
            miss += m; imp += m
        out.append({"item": name, "section": sec, "rows": len(rows), "in_run": inrun, "in_arc": inarc, "missing_fields": miss, "impact": imp,
                    "likely_answer": ans, "probability": f"{p:.2f}", "basis": basis, "evidence": ev,
                    "priority": round(imp * (1 - p), 1) if p < .85 else 0,
                    "action": "apply from data (fix list)" if p >= .85 else "physical - needs the book" if p == 0 else "Box Day: confirm the guess"})
    out.sort(key=lambda x: (-x["priority"], -x["impact"]))
    with open(os.path.join(ROOT, "box_day_likely_1212.csv"), "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(out[0])); w.writeheader(); w.writerows(out)
    P = [float(x["probability"]) for x in out if float(x["probability"]) > 0]
    print(f"items: {len(out)}  rows touched: {sum(x['rows'] for x in out)}  in runs: {sum(x['in_run'] for x in out)}  in arcs: {sum(x['in_arc'] for x in out)}  blank fields: {sum(x['missing_fields'] for x in out)}")
    print(f">=85% (settle from data): {sum(p >= .85 for p in P)}   70-84%: {sum(.7 <= p < .85 for p in P)}   50-69%: {sum(.5 <= p < .7 for p in P)}   <50%: {sum(p < .5 for p in P)}   physical only: {sum(1 for x in out if x['probability'] == '0.00')}")
    print(f"expected answers the data already gets right: {sum(P):.0f} of {len(P)}")
    print("written: box_day_likely_1212.csv")


if __name__ == "__main__":
    main()
