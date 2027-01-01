#!/usr/bin/env python3
"""Regression tests for the brb_* pipeline — every bug we've hit gets a test here.

    python3 tests/run_tests.py          (standard library only; takes a few seconds)

Each test copies the scripts into a throw-away folder with its own fake HOME
(~/Downloads), builds a tiny workbook, runs the real script, and checks the result.
Nothing touches your real inventory, covers or Downloads.
"""
import csv, datetime, glob, json, os, shutil, subprocess, sys, tempfile, time, unittest, warnings
warnings.simplefilter("ignore", ResourceWarning)

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, REPO)
INV = "✅ Clean Inventory"


class Sandbox:
    def __init__(self):
        self.dir = tempfile.mkdtemp(prefix="brbtest_")
        for f in glob.glob(os.path.join(REPO, "brb_*.py")):
            shutil.copy(f, self.dir)
        for d in ("attached_assets", "home/Downloads", "artifacts/comics-inventory/public"):
            os.makedirs(os.path.join(self.dir, d), exist_ok=True)

    def p(self, *a):
        return os.path.join(self.dir, *a)

    def xlsx(self, header, rows, name="comics_inventory_0111_1200.xlsx"):
        import openpyxl
        wb = openpyxl.Workbook(); ws = wb.active; ws.title = INV
        ws.append(header)
        for r in rows:
            ws.append(r)
        wb.save(self.p("attached_assets", name))

    def newest(self):
        import openpyxl
        from brb_apply_arcs import _fn_key
        f = max(glob.glob(self.p("attached_assets", "comics_inventory_*.xlsx")), key=_fn_key)
        ws = openpyxl.load_workbook(f).active
        H = [c.value for c in ws[1]]
        return [dict(zip(H, [c.value for c in r])) for r in ws.iter_rows(min_row=2)]

    def json(self, rel, obj):
        json.dump(obj, open(self.p(rel), "w"))
        time.sleep(0.05)

    def run(self, script, *args, env=None):
        import site
        # Fake HOME keeps tests out of your real ~/Downloads, but on a Mac pip installs
        # openpyxl under ~/Library/Python/... (the "user base", derived from HOME) - so
        # point the child Python at the REAL user base or it can't import openpyxl.
        e = dict(os.environ, HOME=self.p("home"), PYTHONUSERBASE=site.getuserbase())
        e.pop("BRB_FORCE", None)
        e.update(env or {})
        return subprocess.run([sys.executable, script, *args], cwd=self.dir, env=e,
                              capture_output=True, text=True, timeout=120)

    def close(self):
        shutil.rmtree(self.dir, ignore_errors=True)


class T(unittest.TestCase):
    def setUp(self):
        self.sb = Sandbox()

    def tearDown(self):
        self.sb.close()

    # ── flagged covers ────────────────────────────────────────────────────────
    def test_guard_blocks_mass_cover_clear(self):
        sb = self.sb
        sb.json("covers.json", {f"T{i}|||1": {"url": "u"} for i in range(150)})
        sb.json("home/Downloads/flagged-covers-x.json", [{"Title": f"T{i}", "Issue": "1", "kind": "incorrect"} for i in range(150)])
        r = sb.run("brb_fix_flagged_covers.py", "--flags", sb.p("home/Downloads/flagged-covers-x.json"), "--apply")
        self.assertEqual(r.returncode, 3, r.stdout)
        self.assertEqual(len(json.load(open(sb.p("covers.json")))), 150, "nothing may be cleared over the limit")
        r = sb.run("brb_fix_flagged_covers.py", "--flags", sb.p("home/Downloads/flagged-covers-x.json"), "--apply", env={"BRB_FORCE": "1"})
        self.assertEqual(r.returncode, 0, r.stdout)
        self.assertEqual(len(json.load(open(sb.p("covers.json")))), 0)

    def test_brb_all_mode_ignores_old_backlog(self):
        sb = self.sb
        sb.json("covers.json", {"A|||1": {"url": "u"}, "B|||1": {"url": "u"}})
        sb.json("home/Downloads/flagged-covers-old.json", [{"Title": "A", "Issue": "1"}])
        r = sb.run("brb_fix_flagged_covers.py", "--apply", "--quiet")
        self.assertIn("marker set", r.stdout)
        self.assertIn("A|||1", json.load(open(sb.p("covers.json"))), "first automatic run must not apply the backlog")
        time.sleep(1.1)
        sb.json("home/Downloads/flagged-covers-new.json", [{"Title": "B", "Issue": "1"}])
        sb.run("brb_fix_flagged_covers.py", "--apply", "--quiet")
        cov = json.load(open(sb.p("covers.json")))
        self.assertNotIn("B|||1", cov); self.assertIn("A|||1", cov)

    def test_flag_clears_its_own_volume_only(self):
        # Dec 18: one flagged Batman #9 (Vol 2) cleared the covers of all 5 volumes.
        sb = self.sb
        sb.json("covers.json", {"Batman|||9|||2": {"url": "v2"}, "Batman|||9|||4": {"url": "v4"}, "Batman|||9|||3": {"url": "v3"},
                                "Robin|||1": {"url": "legacy"}, "Robin|||1|||5": {"url": "r5"}})
        sb.json("home/Downloads/flagged-covers-v.json", [{"Title": "Batman", "Issue": "9", "Volume": "2", "kind": "incorrect"},
                                                         {"Title": "Robin", "Issue": "1", "Volume": "1", "kind": "incorrect"}])
        r = sb.run("brb_fix_flagged_covers.py", "--flags", sb.p("home/Downloads/flagged-covers-v.json"), "--apply")
        cov = json.load(open(sb.p("covers.json")))
        self.assertEqual(sorted(cov), ["Batman|||9|||3", "Batman|||9|||4", "Robin|||1|||5"], r.stdout)

    def test_flag_keeps_cover_you_supplied_since(self):
        sb = self.sb
        sb.json("covers.json", {"A|||1|||1": {"url": "u", "source": "manual-link"}, "C|||1": {"url": "u"}})
        sb.json("home/Downloads/flagged-covers-1.json", [{"Title": "A", "Issue": "1"}, {"Title": "C", "Issue": "1"}])
        sb.run("brb_fix_flagged_covers.py", "--flags", sb.p("home/Downloads/flagged-covers-1.json"), "--apply")
        cov = json.load(open(sb.p("covers.json")))
        self.assertIn("A|||1|||1", cov); self.assertNotIn("C|||1", cov)

    # ── data-fix link precedence ──────────────────────────────────────────────
    def test_link_precedence_is_stable(self):
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Box #", "Volume", "Year", "Publisher", "Publication Date"],
                [["Moon Knight", 2, "9", 2, 2021, "Marvel", None]])
        rec = lambda v: [{"title": "Moon Knight", "issue": "2", "box": "9", "problem": "x", "kind": "fandom", "value": v}]
        sb.json("home/Downloads/data-fixes-autolink-1.json", rec("https://marvel.fandom.com/wiki/Moon_Knight_Vol_9_2"))
        time.sleep(1.1)
        sb.json("home/Downloads/data-fixes-extrapolated-auto-1.json", rec("https://marvel.fandom.com/wiki/Moon_Knight_Vol_2_2"))
        sb.run("brb_apply_data_fixes.py", "--apply")
        self.assertEqual(str(sb.newest()[0]["Volume"]), "9", "year-verified autolink beats extrapolated")
        r = sb.run("brb_apply_data_fixes.py", "--apply")
        self.assertIn("CHANGED 0", r.stdout, "second run must change nothing")

    def test_your_link_beats_autolink(self):
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Box #", "Volume", "Year", "Publisher", "Publication Date"],
                [["Foo", 1, "5", 1, 2020, "Marvel", None]])
        rec = lambda v: [{"title": "Foo", "issue": "1", "box": "5", "problem": "x", "kind": "fandom", "value": v}]
        sb.json("home/Downloads/data-fixes-2026-11-01.json", rec("https://marvel.fandom.com/wiki/Foo_Vol_3_1"))
        time.sleep(1.1)
        sb.json("home/Downloads/data-fixes-autolink-1.json", rec("https://marvel.fandom.com/wiki/Foo_Vol_2_1"))
        sb.run("brb_apply_data_fixes.py", "--apply")
        self.assertEqual(str(sb.newest()[0]["Volume"]), "3")

    def test_sibling_built_link_never_changes_volume(self):
        # Nov 20: Data Fix copies one pasted link to the other issues of the run ("auto": true).
        # Those are guesses: cover/data only, never the Volume (like extrapolated-auto files).
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Box #", "Volume", "Year", "Publisher", "Publication Date"],
                [["Foo", 1, "5", 1, 2020, "Marvel", None], ["Foo", 2, "5", 1, 2020, "Marvel", None]])
        sb.json("home/Downloads/data-fixes-2026-11-20.json", [
            {"title": "Foo", "issue": "1", "box": "5", "problem": "x", "kind": "fandom", "value": "https://marvel.fandom.com/wiki/Foo_Vol_3_1"},
            {"title": "Foo", "issue": "2", "box": "5", "problem": "x", "kind": "fandom", "auto": True, "value": "https://marvel.fandom.com/wiki/Foo_Vol_3_2"}])
        r = sb.run("brb_apply_data_fixes.py", "--apply")
        v = {x["Issue #"]: str(x["Volume"]) for x in sb.newest()}
        self.assertEqual(v[1], "3", r.stdout); self.assertEqual(v[2], "1", "auto link must not change Volume")

    def test_year_pinned_fix_hits_its_own_copy(self):
        # Nov 24: FF #3 from 2013 (Vol 4) and 2018 (Vol 6) both live in box 4. Matching on
        # title+issue+box sent both legacy fixes to the first copy (2013 ended as Vol 6).
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Box #", "Volume", "Year", "Publisher", "Publication Date"],
                [["Fantastic Four", 3, "4", 8, 2013, "Marvel", None], ["Fantastic Four", 3, "4", 10, 2018, "Marvel", None]])
        u = "https://marvel.fandom.com/wiki/Fantastic_Four_Vol_%s_3"
        sb.json("data-fixes-legacy-fantastic-four-1.json", [
            {"title": "Fantastic Four", "issue": "3", "box": "4", "problem": "legacy-volume", "kind": "fandom", "year": "2013", "vol": "8", "value": u % 4},
            {"title": "Fantastic Four", "issue": "3", "box": "4", "problem": "legacy-volume", "kind": "fandom", "year": "2018", "vol": "10", "value": u % 6}])
        r = sb.run("brb_apply_data_fixes.py", "--apply")
        v = {x["Year"]: str(x["Volume"]) for x in sb.newest()}
        self.assertEqual(v, {2013: "4", 2018: "6"}, r.stdout)
        r = sb.run("brb_apply_data_fixes.py", "--apply")
        self.assertIn("CHANGED 0", r.stdout, "second run must change nothing")

    def test_unpinned_fix_never_guesses_between_eras(self):
        # Nov 24: a link with no year on a box holding the issue from two eras used to land on
        # the first copy. Now it changes nothing; a single-era book still gets fixed.
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Box #", "Volume", "Year", "Publisher", "Publication Date"],
                [["Thor", 13, "5", 6, 2018, "Marvel", None], ["Thor", 13, "5", 9, 2021, "Marvel", None],
                 ["Thor", 99, "5", 1, 2021, "Marvel", None]])
        u = "https://marvel.fandom.com/wiki/Thor_Vol_6_%s"
        sb.json("data-fixes-relink-1.json", [
            {"title": "Thor", "issue": "13", "box": "5", "problem": "relink", "kind": "fandom", "value": u % 13},
            {"title": "Thor", "issue": "99", "box": "5", "problem": "relink", "kind": "fandom", "value": u % 99}])
        r = sb.run("brb_apply_data_fixes.py", "--apply")
        v = {(x["Issue #"], x["Year"]): str(x["Volume"]) for x in sb.newest()}
        self.assertEqual(v, {(13, 2018): "6", (13, 2021): "9", (99, 2021): "6"}, r.stdout)
        self.assertIn("skipped_unpinned_several_eras", r.stdout)

    def test_relink_matches_the_copy_year(self):
        # Nov 24: archived links were keyed title+issue+box, newest wins, so one era's link was
        # re-sent for every copy in the box. Now each copy gets its own year's link, pinned.
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #", "Publication Date", "Writer(s)", "Artist(s)", "Cover Artist"],
                [["Fantastic Four", 3, 2013, 4, "4", "2013-01-00", "W", "A", "C"],
                 ["Fantastic Four", 3, 2018, 6, "4", "2018-11-00", "W", "A", "C"]])
        sb.json("covers.json", {})
        os.makedirs(sb.p("processed_exports"), exist_ok=True)
        u = "https://marvel.fandom.com/wiki/Fantastic_Four_Vol_%s_3"
        rec = lambda y, v: {"title": "Fantastic Four", "issue": "3", "box": "4", "problem": "legacy-volume", "kind": "fandom", "year": y, "value": u % v}
        sb.json("processed_exports/20261124_data-fixes-legacy-ff.json", [rec("2013", 4), rec("2018", 6)])
        sb.run("brb_relink.py", "--write")
        out = json.load(open(glob.glob(sb.p("data-fixes-relink-*.json"))[0]))
        self.assertEqual(sorted((x["year"], x["value"]) for x in out), [("2013", u % 4), ("2018", u % 6)])

    # ── arcs ──────────────────────────────────────────────────────────────────
    ARC_H = ["Title", "Issue #", "Volume", "Year", "Box #", "Story Arc", "Arc Part", "Arc Length",
             "Finale Issue #", "Crossover Event (Fandom)", "Arc Confidence", "Arc Source"]
    CSV_H = "title,sheet_volume,issue,year,Story Arc,Arc Part,Arc Length,Finale Issue #,Crossover Event (Fandom),Arc Confidence,Arc Source\n"

    def test_fill_only_never_overwrites_or_clears(self):
        sb = self.sb
        sb.xlsx(self.ARC_H, [["Foo", 1, 1, 2020, "5", "Fandom Arc", 1, 6, 6, "Evt", "Stated", "fandom-url"]])
        open(sb.p("x.csv"), "w").write(self.CSV_H + 'Foo,1,1,2020,"""Foo"" Other Arc",,,,,,\nFoo,1,1,2020,Fandom Arc,,,,,,\n')
        sb.run("brb_apply_arcs.py", "--csv", "x.csv", "--fill-only", "--apply")
        row = sb.newest()[0]
        self.assertEqual(row["Story Arc"], "Fandom Arc")
        self.assertEqual(str(row["Arc Length"]), "6", "a blank CSV cell must never clear a cell")
        self.assertEqual(row["Arc Source"], "fandom-url")

    def test_creator_guard_verdicts(self):
        from brb_creator_guard import verdict, page_creators
        lee = ["Stan Lee", "Gene Colan", "Frank Giacoia", "Jack Kirby", "Joe Sinnott", "Syd Shores"]
        self.assertEqual(verdict("Christopher Priest", "Travel Foreman", 1968, lee, 1968), "both", "ToS #98 pattern")
        self.assertEqual(verdict("Jackson Lanzing", "Jim Aparo & Steve Lightle", 1985,
                                 ["Mike W. Barr", "Jim Aparo", "Steve Lightle"], 1985, ["Mike W. Barr"]), "writer", "Outsiders pattern")
        self.assertIsNone(verdict("Jeff Lemire", "Ivan Reis", 2018, ["Ivan Reis", "Jose Luis"], 2018, []),
                          "a page that lists no writer cannot convict the sheet's writer")
        self.assertIsNone(verdict("Dennis Hopeless", "Salvador Larroca", 2013, ["Dennis Hallum", "Salvador Larroca"], 2013,
                                  ["Dennis Hallum"]), "pen name")
        self.assertIsNone(verdict("Stan Lee", "Gene Colan & Jack Kirby", 1968, lee, 1968))
        self.assertIsNone(verdict("Brian Michael Bendis", "Mike Deodato Jr.", 2016, ["Brian Michael Bendis", "Mike Deodato, Jr."], 2016))
        self.assertIsNone(verdict("Saladin Ahmed", "Javier Garron", 2019, ["Saladin Ahmed", "Javier Garrón"], 2019), "accents match")
        self.assertIsNone(verdict("Ed Brisson", "Flaviano", 2020, ["Ed Brisson", "Flaviano Armentaro"], 2020), "one-word artist")
        self.assertEqual(verdict("Matt Fraction", "Terry Dodson", 2012, ["Steve Englehart", "Sal Buscema"], 1973), "other-book")
        many = [f"Writer {i}" for i in range(20)] + ["Jim Lee"]
        self.assertIsNone(verdict("Nobody Here", "Jim Lee", 2019, many, 2019, many), "anthologies are never 'writer'")
        self.assertEqual(page_creators("| Writer1_1 = Scott Peterson <!-- Plot -->\n| Penciler1_1 = [[Damion Scott]]\n"),
                         ["Scott Peterson", "Damion Scott"])

    def test_creator_guard_empty_field_does_not_swallow_next_line(self):
        from brb_creator_guard import page_creators, verdict, WRITER
        t = "| CoverArtist2        = Ulises Arreola\n| CoverArtist3        = \n\n| Writer1_1           = Jason Aaron\n| Penciler1_1 = Rafa Sandoval\n"
        self.assertIn("Jason Aaron", page_creators(t))
        self.assertEqual(page_creators(t, WRITER), ["Jason Aaron"])
        self.assertIsNone(verdict("Jason Aaron", "Rafa Sandoval", 2025, page_creators(t), 2025, page_creators(t, WRITER)))
        self.assertIsNone(verdict("Ram V", "Amancay Nahuelpan", 2020, ["Ram V", "Amancay Nahuelpan"], 2020, ["Ram V"]), "one-letter surname")
        self.assertIsNone(verdict("Jim Owsley (Christopher Priest)", "Paul Smith", 1983, ["Jim Owsley", "Paul Smith"], 1983, ["Jim Owsley"]), "bracket note")

    def test_creator_guard_blames_a_wrong_saved_link(self):
        sb = self.sb
        H = ["#", "Title", "Issue #", "Volume", "Year", "Publisher", "Writer(s)", "Artist(s)", "Box #"]
        sb.xlsx(H, [[4374, "Black Panther", 4, 8, 2022, "Marvel", "John Ridley", "Juann Cabal", 7]])
        sb.json("artifacts/comics-inventory/public/fandom_links.json",
                {"black panther|||4|||8": "https://marvel.fandom.com/wiki/Black_Panther_Vol_9_4"})
        sb.json("creator_guard_cache.json", {
            "Marvel|Black Panther Vol 9 4": {"y": 2023, "c": ["Eve L. Ewing", "Chris Allen"], "w": ["Eve L. Ewing"], "v": 2},
            "Marvel|Black Panther Vol 8 4": {"y": 2022, "c": ["John Ridley", "Juann Cabal"], "w": ["John Ridley"], "v": 2}})
        r = sb.run("brb_creator_guard.py")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        with open(sb.p("artifacts/comics-inventory/public/creator_clashes.json")) as f:
            items = json.load(f)["items"]
        self.assertEqual([(x["id"], x["kind"], x.get("ownPage")) for x in items], [("4374", "link", "Black Panther Vol 8 4")],
                         "the sheet fits its own volume's page - the saved link is what is wrong")

    def test_creator_guard_report_only_and_incremental(self):
        sb = self.sb
        H = ["#", "Title", "Issue #", "Volume", "Year", "Publisher", "Writer(s)", "Artist(s)", "Box #"]
        sb.xlsx(H, [[57, "Tales of Suspense", 98, 1, 1968, "Marvel", "Christopher Priest", "Travel Foreman", 72],
                    [58, "Tales of Suspense", 99, 1, 1968, "Marvel", "Stan Lee", "Jack Kirby", 72]])
        sb.json("creator_guard_cache.json", {
            "Marvel|Tales of Suspense Vol 1 98": {"y": 1968, "c": ["Stan Lee", "Gene Colan", "Jack Kirby"], "v": 2},
            "Marvel|Tales of Suspense Vol 1 99": {"y": 1968, "c": ["Stan Lee", "Jack Kirby"], "v": 2}})
        before = open(glob.glob(sb.p("attached_assets", "*.xlsx"))[0], "rb").read()
        r = sb.run("brb_creator_guard.py")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        out = json.load(open(sb.p("artifacts/comics-inventory/public/creator_clashes.json")))["items"]
        self.assertEqual([(x["id"], x["kind"]) for x in out], [("57", "both")])
        self.assertEqual(open(glob.glob(sb.p("attached_assets", "*.xlsx"))[0], "rb").read(), before, "never writes the xlsx")
        r2 = sb.run("brb_creator_guard.py")
        self.assertIn("to check (new or changed): 0", r2.stdout)
        out2 = json.load(open(sb.p("artifacts/comics-inventory/public/creator_clashes.json")))["items"]
        self.assertEqual([x["id"] for x in out2], ["57"], "unchanged rows keep their listing")

    def test_pitch_guard_flags(self):
        from brb_pitch_guard import check
        damian = "This is THE book. First full Damian Wayne - Bruce Wayne's son, trained by the League of Assassins."
        rows = [
            {"title": "Batman", "issue": "657", "year": 2006, "writer": "Grant Morrison", "artist": "Andy Kubert",
             "first": "1st full Damian Wayne", "pitch": damian + " Grant Morrison."},
            {"title": "Absolute Batman", "issue": "2", "year": 2024, "writer": "Scott Snyder", "artist": "Nick Dragotta",
             "pitch": damian + " Grant Morrison."},
            {"title": "Aquaman", "issue": "54", "year": 1970, "writer": "Steve Skeates", "artist": "Jim Aparo",
             "pitch": "Aquaman (2016) #54."},
            {"title": "Batman", "issue": "13", "year": 2012, "writer": "Scott Snyder", "artist": "Greg Capullo",
             "pitch": "Snyder and Capullo Batman New 52 - defining run of a generation. Scott Snyder story."},
            {"title": "Batman", "issue": "17", "year": 2013, "writer": "Scott Snyder", "artist": "Greg Capullo",
             "pitch": "Snyder and Capullo Batman New 52 - defining run of a generation. Scott Snyder story."}]
        f = {i: sorted({k for fld, k, _ in v if fld == "pitch"}) for i, v in check(rows).items()}
        self.assertNotIn("copied-first", f.get(0, []), "the book the first-claim belongs to keeps it")
        self.assertIn("copied-first", f[1]); self.assertIn("creator", f[1])
        self.assertEqual(f[2], ["series-after"])
        self.assertEqual(f[3], ["copied"], "a shared but TRUE run blurb is information only")

    def test_pitch_guard_report_only(self):
        sb = self.sb
        H = ["#", "Title", "Issue #", "Volume", "Year", "Writer(s)", "Artist(s)", "Whatnot Story Pitch", "Box #"]
        sb.xlsx(H, [[1, "Aquaman", 54, 1, 1970, "Steve Skeates", "Jim Aparo", "Aquaman (2016) #54.", 105]])
        before = open(glob.glob(sb.p("attached_assets", "*.xlsx"))[0], "rb").read()
        r = sb.run("brb_pitch_guard.py")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        with open(sb.p("artifacts/comics-inventory/public/pitch_flags.json")) as f:
            items = json.load(f)["items"]
        self.assertEqual([(x["id"], x["flags"][0]["kind"]) for x in items], [("1", "series-after")])
        with open(glob.glob(sb.p("attached_assets", "*.xlsx"))[0], "rb") as f:
            self.assertEqual(f.read(), before, "never writes the xlsx")

    def test_multivol_audit_name_rules(self):
        # Dec 14: "Al Ewing" is not "Eve L. Ewing"; Fandom's "<!-- Plot -->" comments and accents never break a match
        import importlib.util
        spec = importlib.util.spec_from_file_location("mva", os.path.join(REPO, "tools", "multivol_audit.py"))
        m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
        self.assertEqual(m.surnames("Scott Peterson <!-- Plot -->; Kelley Puckett"), {"peterson", "puckett"})
        self.assertEqual(m.surnames("James Tynion IV & Bryan Hill"), {"tynion", "hill"})
        self.assertEqual(m.surnames("Joëlle Jones"), m.surnames("Joelle Jones"))

    def test_cover_volume_fix_same_series_rule(self):
        # Dec 14: a Comic Vine cover from another series is wrong ("Wolverine and Deadpool" on Deadpool #50, "Marvel
        # Masterworks: Captain America" on Cap #10); a shorter name of the same series is fine ("Ultimates")
        import importlib.util
        spec = importlib.util.spec_from_file_location("cvf", os.path.join(REPO, "tools", "cover_volume_fix.py"))
        m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
        self.assertTrue(m.same_words("Ultimate Comics Ultimates", "Ultimates"))
        self.assertTrue(m.same_words("Jane Foster: The Mighty Thor", "Jane Foster & The Mighty Thor"))
        self.assertFalse(m.same_words("Deadpool", "Wolverine and Deadpool"))
        self.assertFalse(m.same_words("Mr. Terrific", "Mr. Terrific: Year One"))
        self.assertFalse(m.same_words("Captain America", "Marvel Masterworks: Captain America"))
        self.assertEqual(m.split_key("Captain America and the Falcon|||1|||1"), ("Captain America and the Falcon", "1", "1"))
        self.assertEqual(m.split_key("Barack Obama: Presidential Material|||#1"), ("Barack Obama: Presidential Material", "1", "1"))

    def test_page_freshness_signals(self):
        import importlib.util, datetime as dt
        spec = importlib.util.spec_from_file_location("pf", os.path.join(REPO, "tools", "page_freshness.py"))
        m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
        today = dt.date(2026, 12, 9)
        stale = 'const X = [{ box:"72", rawNM:80 }, { box: 5, expectedMin: 40 }]; const d = "Terrificon Aug 7";'
        self.assertEqual(m.scan(stale, today), {"box": 2, "money": 2, "date": 1})
        live = '// rebuilt Dec 9 from data3 - box:"72" in a comment\nconst s = DATA.comics.filter(c => c.Box); const u = "https://x.com//a";'
        self.assertEqual(m.scan(live, today), {"box": 0, "money": 0, "date": 0}, "comments and live code are not flagged")
        self.assertEqual(m.scan('const t = "NYCC Oct 9, 2027";', today)["date"], 0, "future dates are fine")

    def test_asks_refresh_ticks_and_reopens(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location("asks_refresh", os.path.join(REPO, "tools", "asks_refresh.py"))
        m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
        md = "## 1 · Read\n- Nova (Vol 5) row\n- ~~Hulk #4~~ done\n## Done\n- Thor #21 answered\n"
        self.assertEqual(m.boxday_open(md, ["Nova (Vol 5)", "Hulk #4", "Thor #21"]), 1)
        items = [{"ask": "a", "status": "open", "check": {"kind": "x"}}, {"ask": "b", "status": "done", "check": {"kind": "y"}},
                 {"ask": "c", "status": "open"}, {"ask": "d", "status": "open", "check": {"kind": "missing"}}]
        n = {"x": 0, "y": 4, "missing": None}
        m.refresh(items, "2026-12-09", counter=lambda c: n[c["kind"]])
        self.assertEqual([i["status"] for i in items], ["done", "open", "open", "open"])
        self.assertEqual(items[1]["live"], "4 left - checked 2026-12-09")
        self.assertNotIn("live", items[2], "asks with no check are hand-kept")
        self.assertEqual(m.refresh(items, "2026-12-10", counter=lambda c: n[c["kind"]]), [], "second run changes nothing")

    def test_blocked_arc_is_never_refilled(self):
        sb = self.sb
        sb.xlsx(self.ARC_H, [["Foo", 13, 7, 2014, "5", None, None, None, None, None, None, None]])
        sb.json("arc_blocked.json", [{"title": "Foo", "issue": "13", "volume": "7", "year": "2014", "arc": "Wrong Arc"}])
        open(sb.p("arc_lengths.csv"), "w").write(self.CSV_H + "Foo,7,13,2014,Wrong Arc,3,4,14,,Stated,u\n")
        out = sb.run("brb_apply_arcs.py", "--csv", "arc_lengths.csv", "--fill-only", "--apply")
        self.assertFalse(sb.newest()[0]["Story Arc"], "a blocked (wrong-volume) arc must never be written again")
        open(sb.p("arc_lengths.csv"), "w").write(self.CSV_H + "Foo,7,13,2014,Right Arc,1,2,14,,Stated,u\n")
        sb.run("brb_apply_arcs.py", "--csv", "arc_lengths.csv", "--fill-only", "--apply")
        self.assertEqual(sb.newest()[0]["Story Arc"], "Right Arc", "only the blocked NAME is refused")

    def test_length_csv_does_not_wipe_conflict_list(self):
        sb = self.sb
        sb.xlsx(self.ARC_H, [["Foo", 1, 1, 2020, "5", "A", 1, None, None, None, "Stated", "u"]])
        sb.json("artifacts/comics-inventory/public/arc_conflicts.json", [{"id": "keep-me"}])
        open(sb.p("arc_lengths.csv"), "w").write(self.CSV_H + "Foo,1,1,2020,A,1,3,3,,,\n")
        sb.run("brb_apply_arcs.py", "--csv", "arc_lengths.csv", "--fill-only")
        self.assertEqual(json.load(open(sb.p("artifacts/comics-inventory/public/arc_conflicts.json"))), [{"id": "keep-me"}])

    def test_comic_vine_prefix_stripped(self):
        from brb_apply_arcs import clean_arc, same_arc
        self.assertEqual(clean_arc('"Amazing X-Men" The Once and Future Juggernaut'), "The Once and Future Juggernaut")
        self.assertTrue(same_arc('"Avengers" Original Sin', "Original Sin"))

    def test_rollback_really_clears_cells(self):
        sb = self.sb
        sb.xlsx(self.ARC_H, [["Bar", 55, 1, 2022, "6", "Kang Dynasty", None, None, None, None, "Stated", "cv"]])
        open(sb.p("cv_arcs.csv"), "w").write(self.CSV_H + "Bar,1,55,2022,Kang Dynasty,,,,,Stated,cv\n")
        open(sb.p("arc_extracted.csv"), "w").write(self.CSV_H)
        sb.run("brb_cv_rollback.py", "--apply")
        row = sb.newest()[0]
        self.assertIsNone(row["Story Arc"], "openpyxl ignores ws.cell(r,c,None) - must assign .value")

    # ── Fandom link formats ───────────────────────────────────────────────────
    def test_fandom_link_formats(self):
        import brb_apply_fandom_pages as A
        self.assertEqual(A.parse_url("https://marvel.fandom.com/wiki/IVX_Vol_1_6")[1:], ("IVX", "1", "6"))
        self.assertEqual(A.parse_url("https://memory-alpha.fandom.com/wiki/Star_Trek,_Issue_1_(2026)")[2], "ISSUE:c:2026")
        self.assertEqual(A.parse_url("https://powerrangers.fandom.com/wiki/Mighty_Morphin_Power_Rangers_(Boom!_Studios)_Issue_101")[1:],
                         ("Mighty Morphin Power Rangers (Boom! Studios)", "ISSUE::", "101"))
        self.assertEqual(A.parse_url("https://dc.fandom.com/wiki/Tales_of_the_Green_Lantern_Corps:_Guy_Gardner_Vol_1_1?file=X.jpg")[1:],
                         ("Tales of the Green Lantern Corps: Guy Gardner", "1", "1"))
        src = open(os.path.join(REPO, "brb_apply_fandom_pages.py")).read()
        self.assertIn('re.search(r"_Issue_|%20Issue%20"', src, "franchise links must reach the fetch filter")

    def test_cover_found_on_any_wiki_layout(self):
        import brb_apply_fandom_pages as A
        cases = {
            "| Image1_Artist1 = Someone\n| Image1 = Batman Vol 1 1.jpg\n": "Batman Vol 1 1.jpg",   # Marvel/DC
            "{{Comic\n| image = MMPR 101 Cover A.png\n| writer = Ryan Parrott\n": "MMPR 101 Cover A.png",  # franchise
            "| cover = [[File:TNG Mirror Broken 1.webp|250px]]\n": "TNG Mirror Broken 1.webp",
            "Intro [[File:Issue101.JPG|thumb]] text": "Issue101.JPG",
            "<gallery>\nMMPR101 A.jpg|Cover A\n</gallery>": "MMPR101 A.jpg",
        }
        for wt, want in cases.items():
            self.assertEqual(A.cover_file(wt), want, wt)
        self.assertIsNone(A.cover_file("| Image1_Artist1 = Jim Lee\n"))

    def test_lead_image_fallback_when_no_image_field(self):
        import io, urllib.request, brb_apply_fandom_pages as A
        real, A.time.sleep = urllib.request.urlopen, (lambda s: None)
        def fake(req, timeout=None):
            q = req.full_url
            if "pageimages" in q:
                return io.BytesIO(json.dumps({"query": {"pages": [{"original": {"source": "https://static.wikia.nocookie.net/pr/images/x/MMPR101.jpg/revision/latest"}}]}}).encode())
            return io.BytesIO(json.dumps({"parse": {"wikitext": "| release date = October 26, 2022\n| writer = [[Ryan Parrott]]"}}).encode())
        urllib.request.urlopen = fake
        try:
            fn, date, py, cr = A.fetch_page("https://powerrangers.fandom.com/api.php", "Mighty Morphin Power Rangers (Boom! Studios)", "ISSUE::", "101")
            self.assertEqual(A.img_url("x", fn), "https://static.wikia.nocookie.net/pr/images/x/MMPR101.jpg")
            self.assertEqual(date, "2022-10-00")
        finally:
            urllib.request.urlopen = real

    # ── autolink targets missing covers and wrong-era covers ──────────────────
    def test_autolink_targets_missing_and_wrong_era_covers(self):
        sb = self.sb
        H = ["Title", "Issue #", "Year", "Volume", "Publisher", "Box #", "Publication Date", "Writer(s)", "Artist(s)", "Cover Artist"]
        full = ["2020-01-00", "w", "a", "c"]
        sb.xlsx(H, [["Hulk", 1, 2008, 2, "Marvel", "5"] + full,        # complete but NO cover
                    ["Shazam!", 15, 2020, 5, "DC", "6"] + full,        # two eras share one title+issue cover
                    ["Shazam!", 15, 2024, 5, "DC", "7"] + full,
                    ["Done", 1, 2020, 1, "DC", "8"] + full])           # complete, own cover -> untouched
        sb.json("covers.json", {"Shazam!|||#15": {"url": "u"}, "Done|||1|||1": {"url": "u"}})
        sb.json("arc_cache.json", {"v": 3, "resolved": {}, "probe": {}, "issues": {
            "Hulk Vol 2 1": {"page": "Hulk Vol 2 1", "f": {}, "year": 2008},
            "Shazam! Vol 1 15": {"page": "Shazam! Vol 1 15", "f": {}, "year": 2020},
            "Shazam! Vol 2 15": {"page": "Shazam! Vol 2 15", "f": {}, "year": 2024}}})
        r = sb.run("brb_autolink.py", "--write")
        out = json.load(open(glob.glob(sb.p("data-fixes-autolink-*.json"))[0]))
        got = sorted((x["title"], x["issue"], x["value"].rsplit("/", 1)[1]) for x in out)
        self.assertEqual(got, [("Hulk", "1", "Hulk_Vol_2_1"), ("Shazam!", "15", "Shazam!_Vol_1_15"), ("Shazam!", "15", "Shazam!_Vol_2_15")], r.stdout)

    def test_one_link_on_many_eras_never_rewrites_years(self):
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #", "Publication Date", "Writer(s)", "Artist(s)", "Cover Artist"],
                [["Moon Knight", 2, 2006, 5, "10", None, None, None, None],
                 ["Moon Knight", 2, 2022, 9, "20", None, None, None, None],
                 ["Solo", 1, 2012, 1, "30", None, None, None, None]])
        sb.json("covers.json", {})
        url = "https://marvel.fandom.com/wiki/Moon_Knight_Vol_10_2"
        rec = lambda t, i, b, u: {"title": t, "issue": i, "box": b, "problem": "x", "kind": "fandom", "value": u}
        sb.json("home/Downloads/data-fixes-2026-11-01.json",
                [rec("Moon Knight", "2", "10", url), rec("Moon Knight", "2", "20", url),
                 rec("Solo", "1", "30", "https://marvel.fandom.com/wiki/Solo_Vol_1_1")])
        os.makedirs(sb.p("site"), exist_ok=True)
        open(sb.p("site", "sitecustomize.py"), "w").write(
            "import io, json, time, urllib.request\n"
            "time.sleep = lambda s: None\n"
            "def f(req, timeout=None):\n"
            "    u = req.full_url\n"
            "    y = '2026' if 'Moon' in u else '2016'\n"
            "    if 'pageimages' in u or 'imageinfo' in u: return io.BytesIO(b'{}')\n"
            "    return io.BytesIO(json.dumps({'parse': {'wikitext': '| Year = ' + y + '\\n| Month = 3\\n| Writer1_1 = A'}}).encode())\n"
            "urllib.request.urlopen = f\n")
        r = sb.run("brb_apply_fandom_pages.py", "--apply", env={"PYTHONPATH": sb.p("site")})
        years = {(x["Title"], x["Box #"]): str(x["Year"]) for x in sb.newest()}
        self.assertEqual(years[("Moon Knight", "10")], "2006", r.stdout)
        self.assertEqual(years[("Moon Knight", "20")], "2022", r.stdout)
        self.assertEqual(years[("Solo", "30")], "2016", "a link on ONE copy is still the truth")

    def test_image_link_lands_on_its_own_volume_only(self):
        # Dec 17: image links matched Title + Issue only, so one pasted Firefly #2 cover would land on every run's #2.
        sb = self.sb
        sb.xlsx(["#", "Title", "Issue #", "Year", "Volume", "Box #", "Publication Date", "Writer(s)", "Artist(s)", "Cover Artist"],
                [[5, "Firefly", 2, 2018, 1, "40", None, None, None, None],
                 [9, "Firefly", 2, 2023, 2, "41", None, None, None, None]])
        sb.json("covers.json", {})
        sb.json("home/Downloads/data-fixes-2026-12-17.json",
                [{"title": "Firefly", "issue": "2", "box": "40", "problem": "no-cover", "kind": "image",
                  "value": "https://img.example/ff2.jpg", "entry": "5"}])
        r = sb.run("brb_apply_fandom_pages.py", "--apply")
        cov = json.load(open(sb.p("covers.json")))
        self.assertEqual(cov.get("Firefly|||2|||1", {}).get("url"), "https://img.example/ff2.jpg", r.stdout + r.stderr)
        self.assertNotIn("Firefly|||2|||2", cov, "the image belongs to entry 5 only")

    def test_pasted_image_replaces_an_automatic_cover_once(self):
        """Dec 21: DC K.O. Superman vs. Captain Atom #1 - a Comic Vine main cover was already there, so Robert's pasted
        Sanford Greene image never landed. Yours wins; a second run changes nothing."""
        sb = self.sb
        sb.xlsx(["#", "Title", "Issue #", "Year", "Volume", "Box #", "Publication Date", "Writer(s)", "Artist(s)", "Cover Artist"],
                [[227, "DC K.O.: Superman vs. Captain Atom", 1, 2026, 1, "106", None, None, None, None]])
        sb.json("covers.json", {"DC K.O.: Superman vs. Captain Atom|||1|||1": {"url": "https://comicvine.gamespot.com/x/main.jpg"}})
        new = "https://www.sanctumcgc.com/cdn/shop/files/202509-0000511632_1024x1024@2x.jpg?v=1764728140"
        sb.json("data-fixes-robert-x.json", [{"title": "DC K.O.: Superman vs. Captain Atom", "issue": "1", "box": "106", "entry": "227",
                "problem": "missing-cover", "kind": "image", "value": new, "year": "2026", "vol": "1"}])
        r = sb.run("brb_apply_fandom_pages.py", "--apply")
        cov = json.load(open(sb.p("covers.json")))
        self.assertEqual(cov["DC K.O.: Superman vs. Captain Atom|||1|||1"]["url"], new, r.stdout + r.stderr)
        r2 = sb.run("brb_apply_fandom_pages.py", "--apply")
        self.assertIn("Direct image links: 0", r2.stdout, "second run: same image already set")

    def test_pasted_cover_link_beats_a_found_nothing_marker(self):
        """Dec 19: a {"url": None} 'looked, found nothing' entry blocked pasted images, and any non-wiki link saved on the
        Data Fix 'Save link' box (kind "fandom") was dropped. Both now land as the book's cover."""
        sb = self.sb
        sb.xlsx(["#", "Title", "Issue #", "Year", "Volume", "Box #", "Publication Date", "Writer(s)", "Artist(s)", "Cover Artist"],
                [[1, "Mulan Revelations", 1, 2015, 1, "66", None, None, None, None],
                 [2, "Sanford Greene's 1000", 1, 2026, 1, "103", None, None, None, None]])
        sb.json("covers.json", {"Mulan Revelations|||1|||1": {"url": None, "large": None, "date": "2026-12-07"}})
        rec = lambda t, b, e, kind, v: {"title": t, "issue": "1", "box": b, "entry": e, "problem": "no-cover", "kind": kind, "value": v,
                                        "at": "2026-12-19T22:00:00Z", "year": "2026", "vol": "1"}
        sb.json("home/Downloads/data-fixes-2026-12-19.json",
                [rec("Mulan Revelations", "66", "1", "image", "https://img.example/mulan.jpg"),
                 rec("Sanford Greene's 1000", "103", "2", "fandom", "https://i.ebayimg.com/images/g/x/s-l1600.webp")])
        r = sb.run("brb_apply_fandom_pages.py", "--apply")
        cov = json.load(open(sb.p("covers.json")))
        self.assertEqual(cov["Mulan Revelations|||1|||1"]["url"], "https://img.example/mulan.jpg", r.stdout + r.stderr)
        self.assertEqual(cov["Sanford Greene's 1000|||1|||1"]["url"], "https://i.ebayimg.com/images/g/x/s-l1600.webp")
        # a book renamed after the link was saved is found by its entry # and keyed by its CURRENT title
        sb.json("home/Downloads/data-fixes-2026-12-20.json", [rec("Old Name", "103", "2", "image", "https://img.example/new.jpg")])
        sb.json("covers.json", {})
        r = sb.run("brb_apply_fandom_pages.py", "--apply")
        self.assertEqual(json.load(open(sb.p("covers.json")))["Sanford Greene's 1000|||1|||1"]["url"], "https://img.example/new.jpg", r.stdout + r.stderr)
        # a stale entry # (from an older sheet) falls back to title + issue + year
        for old in glob.glob(sb.p("home/Downloads/data-fixes-*.json")):
            os.remove(old)                                   # brb_all archives applied exports - do the same here
        sb.json("home/Downloads/data-fixes-2026-12-21.json", [{**rec("Mulan Revelations", "66", "999", "image", "https://img.example/m2.jpg"), "year": "2015"}])
        sb.json("covers.json", {})
        r = sb.run("brb_apply_fandom_pages.py", "--apply")
        self.assertEqual(json.load(open(sb.p("covers.json"))).get("Mulan Revelations|||1|||1", {}).get("url"), "https://img.example/m2.jpg", r.stdout + r.stderr)

    def test_only_your_link_replaces_credits(self):
        # Nov 20: 88 credit replacements hit the guard - links copied across a run (auto) were
        # overwriting writers they didn't overlap with. Guesses fill/add only; your link replaces.
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #", "Publication Date", "Writer(s)", "Artist(s)", "Cover Artist"],
                [["Solo", 1, 2016, 1, "30", None, "Old Writer", "B", "C"],
                 ["Solo", 2, 2016, 1, "30", None, "Old Writer", "B", "C"]])
        sb.json("covers.json", {})
        rec = lambda i, auto: {"title": "Solo", "issue": i, "box": "30", "problem": "x", "kind": "fandom",
                               "value": f"https://marvel.fandom.com/wiki/Solo_Vol_1_{i}", **({"auto": True} if auto else {})}
        sb.json("home/Downloads/data-fixes-2026-11-20.json", [rec("1", False), rec("2", True)])
        os.makedirs(sb.p("site"), exist_ok=True)
        open(sb.p("site", "sitecustomize.py"), "w").write(
            "import io, json, time, urllib.request\n"
            "time.sleep = lambda s: None\n"
            "def f(req, timeout=None):\n"
            "    u = req.full_url\n"
            "    if 'pageimages' in u or 'imageinfo' in u: return io.BytesIO(b'{}')\n"
            "    return io.BytesIO(json.dumps({'parse': {'wikitext': '| Year = 2016\\n| Month = 3\\n| Writer1_1 = New Writer'}}).encode())\n"
            "urllib.request.urlopen = f\n")
        r = sb.run("brb_apply_fandom_pages.py", "--apply", env={"PYTHONPATH": sb.p("site")})
        w = {x["Issue #"]: x["Writer(s)"] for x in sb.newest()}
        self.assertEqual(w[1], "New Writer", r.stdout + r.stderr)
        self.assertEqual(w[2], "Old Writer", "a copied (auto) link must not replace credits")

    def test_linked_year_fix_does_not_flip_back(self):
        # Spider-Woman #1 (Nov 17 run): your link set Year 2024->2026, then
        # year_from_pubdate put it back to 2024 from the stale on-sale date.
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #", "Publication Date", "Writer(s)", "Artist(s)", "Cover Artist"],
                [["Solo", 1, 2012, 1, "30", "2012-03-00", "A", "B", "C"]])
        sb.json("covers.json", {})
        sb.json("home/Downloads/data-fixes-2026-11-01.json",
                [{"title": "Solo", "issue": "1", "box": "30", "problem": "x", "kind": "fandom",
                  "value": "https://marvel.fandom.com/wiki/Solo_Vol_1_1"}])
        os.makedirs(sb.p("site"), exist_ok=True)
        open(sb.p("site", "sitecustomize.py"), "w").write(
            "import io, json, time, urllib.request\n"
            "time.sleep = lambda s: None\n"
            "def f(req, timeout=None):\n"
            "    u = req.full_url\n"
            "    if 'pageimages' in u or 'imageinfo' in u: return io.BytesIO(b'{}')\n"
            "    return io.BytesIO(json.dumps({'parse': {'wikitext': '| Year = 2016\\n| Month = 3\\n| Writer1_1 = A'}}).encode())\n"
            "urllib.request.urlopen = f\n")
        r = sb.run("brb_apply_fandom_pages.py", "--apply", env={"PYTHONPATH": sb.p("site")})
        row = sb.newest()[0]
        self.assertEqual(str(row["Year"]), "2016", r.stdout)
        self.assertTrue(str(row["Publication Date"]).startswith("2016"), row)
        r2 = sb.run("brb_year_from_pubdate.py", "--apply")
        self.assertEqual(str(sb.newest()[0]["Year"]), "2016", r2.stdout + r2.stderr)

    def test_fix_list_year_beats_stale_pubdate(self):
        # Nov 26: year_fix_1126 set Bloodhunt Diaries 2021->2024 and What If? Magic -> Magik
        # 2022->2018; year_from_pubdate then put both back from their stale on-sale dates.
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #", "Publication Date"],
                [["Bloodhunt Diaries", 1, 2024, 1, "75", "2021-06-00"],
                 ["What If? Magik", 1, 2018, 1, "1", "2022-03-00"],
                 ["Batman", 4, 2025, 1, "9", "2016-05-00"]])
        sb.json("year_fix_1126.json", [
            {"title": "Bloodhunt Diaries", "issue": "1", "box": "75", "year": "2021", "volume": "1",
             "set": {"Year": "2024"}, "old": {"Year": "2021"}},
            {"title": "What If? Magic", "issue": "1", "box": "1", "year": "2022", "volume": "1",
             "set": {"Title": "What If? Magik", "Year": "2018"}, "old": {"Title": "What If? Magic", "Year": "2022"}}])
        r = sb.run("brb_year_from_pubdate.py", "--apply")
        rows = {x["Title"]: x for x in sb.newest()}
        self.assertEqual(str(rows["Bloodhunt Diaries"]["Year"]), "2024", r.stdout + r.stderr)
        self.assertEqual(str(rows["What If? Magik"]["Year"]), "2018")
        self.assertIn(rows["Bloodhunt Diaries"]["Publication Date"], (None, ""))   # stale date cleared
        self.assertEqual(str(rows["Batman"]["Year"]), "2016")                       # normal rule still runs
        r2 = sb.run("brb_year_from_pubdate.py", "--apply")                          # idempotent
        self.assertIn("Nothing to fix", r2.stdout, r2.stdout)

    def test_auto_resent_link_fetches_its_own_page_not_a_year_guess(self):
        # Dec 6: Journey into Mystery #1 (box 39, Year wrongly 1952, Volume blank) had an
        # auto-resent archived link to Journey_Into_Mystery_Vol_4_622 (the real 2011 Fear
        # Itself tie-in). Because the link was "auto" (re-sent, not freshly pasted), is_seed
        # was False, so the code discarded the URL's own issue (622) and Volume (4), rebuilt
        # a guess from the row's own issue (1) + a blank-Volume-defaults-to-"1" fallback, and
        # probed by the sheet's own (wrong) Year 1952 - landing on the real but unrelated 1952
        # Journey Into Mystery Vol 1 #1 (an Atlas anthology). CLAUDE.md: key pages by Title +
        # Issue + VOLUME, never by Year; a saved link that fails must write nothing, never
        # fall back to a year-gated guess.
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #", "Publication Date", "Writer(s)", "Artist(s)", "Cover Artist"],
                [["Journey into Mystery", 1, 1952, None, "39", None, None, None, None],
                 ["Nowhere Man", 1, 1999, None, "99", None, None, None, None]])
        sb.json("covers.json", {})
        sb.json("home/Downloads/data-fixes-relink-20261206.json", [
            {"title": "Journey into Mystery", "issue": "1", "box": "39", "problem": "date-conflict",
             "kind": "fandom", "value": "https://marvel.fandom.com/wiki/Journey_Into_Mystery_Vol_4_622",
             "auto": True, "year": "1952"},
            # Nowhere Man's own exact page doesn't exist on the mock wiki below - its link must
            # fail closed (nothing written), never fall back to probing another volume by year.
            {"title": "Nowhere Man", "issue": "1", "box": "99", "problem": "date-conflict",
             "kind": "fandom", "value": "https://marvel.fandom.com/wiki/Nowhere_Man_Vol_2_1",
             "auto": True, "year": "1999"}])
        os.makedirs(sb.p("site"), exist_ok=True)
        open(sb.p("site", "sitecustomize.py"), "w").write(
            "import io, json, time, urllib.parse, urllib.request\n"
            "time.sleep = lambda s: None\n"
            "PAGES = {\n"
            "    'Journey Into Mystery Vol 4 622': '| ReleaseDate = April 13, 2011\\n| Year = 2011\\n"
            "| Month = 4\\n| Writer1_1 = Kieron Gillen',\n"
            "    'Journey Into Mystery Vol 1 1': '| Year = 1952\\n| Month = 2\\n| Writer1_1 = Carl Wessler',\n"
            "}\n"
            "def f(req, timeout=None):\n"
            "    u = req.full_url\n"
            "    if 'pageimages' in u or 'imageinfo' in u: return io.BytesIO(b'{}')\n"
            "    q = urllib.parse.parse_qs(urllib.parse.urlparse(u).query)\n"
            "    wt = PAGES.get((q.get('page') or [''])[0])\n"
            "    if wt is None: return io.BytesIO(json.dumps({'error': {'code': 'missingtitle'}}).encode())\n"
            "    return io.BytesIO(json.dumps({'parse': {'wikitext': wt}}).encode())\n"
            "urllib.request.urlopen = f\n")
        r = sb.run("brb_apply_fandom_pages.py", "--apply", env={"PYTHONPATH": sb.p("site")})
        rows = {x["Title"]: x for x in sb.newest()}
        jim = rows["Journey into Mystery"]
        self.assertTrue(str(jim["Publication Date"]).startswith("2011"), r.stdout + r.stderr)
        self.assertEqual(jim["Writer(s)"], "Kieron Gillen", "must use the linked Vol 4 #622 page, not the 1952 guess")
        self.assertEqual(str(jim["Year"]), "1952", "an auto/re-sent link is not a seed - it may not move Year")
        nm = rows["Nowhere Man"]
        self.assertIn(nm["Publication Date"], (None, ""), "a link whose own page 404s must write nothing, never guess another volume")

    def test_gcd_union_is_idempotent_and_drops_companies(self):
        # Nov 17: every run re-appended "Top Cow Productions, Inc." (comma split never
        # matched GCD's spelling) -> 66 copies in one cell, #1 "artist" on the homepage.
        sys.path.insert(0, self.sb.dir)
        import importlib, brb_credits_gcd as G
        importlib.reload(G)
        gcd = ["Tyler Kirkham", "Top Cow Productions, Inc."]
        bad = "Tyler Kirkham & Top Cow Productions & Inc. & Top Cow Productions & Inc. & Top Cow Productions, Inc."
        self.assertEqual(G.decide(bad, gcd), ("CLEAN", "Tyler Kirkham"))
        self.assertEqual(G.decide("Tyler Kirkham", gcd), (None, None), "second run must change nothing")
        a, v = G.decide("Tyler Kirkham", ["Tyler Kirkham", "Sal Buscema"])
        self.assertEqual((a, v), ("UNION", "Tyler Kirkham & Sal Buscema"))
        self.assertEqual(G.decide(v, ["Tyler Kirkham", "Sal Buscema"]), (None, None))
        # Suffixes: "Romulo Fajardo, Jr." is one person (UNION 4 recurred every run).
        gcd2 = ["Leinil Francis Yu", "Romulo Fajardo, Jr."]
        a2, v2 = G.decide("Leinil Francis Yu & Romulo Fajardo & Jr.", gcd2)
        self.assertEqual((a2, v2), ("CLEAN", "Leinil Francis Yu & Romulo Fajardo Jr."))
        self.assertEqual(G.decide(v2, gcd2), (None, None), "second run must change nothing")
        self.assertEqual(G.decide("John Romita Jr. & Klaus Janson", ["John Romita, Jr.", "Klaus Janson"]), (None, None))
        # Deadpool #65-69 (Nov 19): GCD names carry "(Udon)" tags; UNION rewrote the same value every run
        cell = "Alvin Lee & Udon's Rob Ross & A-Zero & TR2 & A-Zero (Udon) & TR2 (Udon)"
        gcd3 = ["Alvin Lee", "A-Zero (Udon)", "TR2 (Udon)"]
        a4, v4 = G.decide(cell, gcd3)
        self.assertEqual(a4, "CLEAN", "duplicate people (A-Zero twice) cleaned once")
        self.assertEqual(G.decide(v4, gcd3), (None, None), "tagged GCD names must match the stripped cell")
        a3, v3 = G.decide("John Romita Jr. & Klaus Janson & John Romita & Jr.", ["Klaus Janson"])
        self.assertEqual((a3, v3), ("CLEAN", "John Romita Jr. & Klaus Janson"))

    def test_series_map_holds_names_that_dont_fit(self):
        # Nov 17 "Map all green": year-only checks sent Low Slain -> Crime Syndicate.
        sb = self.sb
        sb.json("series_map.json", {
            "Low Slain|||1": {"fandom": "Crime Syndicate Vol 1", "wiki": "DC"},
            "Futures End: Aquaman|||1": {"fandom": "Aquaman: Futures End Vol 1", "wiki": "DC"},
            "WildC.A.T.s|||1": {"fandom": "Wildcats Vol 1", "wiki": "DC"},
            "Tarot Mine|||1": {"fandom": "Tarot Vol 1", "wiki": "Marvel", "confirmed": True}})
        rec = lambda t, v: {"title": t, "vol": "1", "problem": "series-match", "kind": "solution", "value": v, "wiki": "DC"}
        sb.json("home/Downloads/data-fixes-2026-11-18.json",
                [rec("What If? Magic", "map:Strange Academy: Finals Vol 1"),
                 rec("Ultimate X4", "map!:X-Men/Fantastic Four Vol 1")])
        r = sb.run("brb_apply_series_map.py", "--apply")
        m = json.load(open(sb.p("series_map.json")))
        self.assertNotIn("Low Slain|||1", m, r.stdout)
        self.assertNotIn("What If? Magic|||1", m, "bulk map with a non-fitting name is held")
        self.assertIn("Futures End: Aquaman|||1", m, "same words, different order still fits")
        self.assertIn("WildC.A.T.s|||1", m)
        self.assertIn("Tarot Mine|||1", m, "a mapping you confirmed is never second-guessed")
        self.assertIn("Ultimate X4|||1", m, "map! (picked one-by-one) is trusted")
        held = {h["key"] for h in json.load(open(sb.p("artifacts/comics-inventory/public/series_held.json")))}
        self.assertEqual(held, {"Low Slain|||1", "What If? Magic|||1"})
        r2 = sb.run("brb_apply_series_map.py", "--apply")
        self.assertEqual(json.load(open(sb.p("series_map.json"))), m, "second run changes nothing")
        # the decisions file gets archived after a run - the held list must survive that
        os.remove(sb.p("home/Downloads/data-fixes-2026-11-18.json"))
        sb.run("brb_apply_series_map.py", "--apply")
        held2 = {h["key"] for h in json.load(open(sb.p("artifacts/comics-inventory/public/series_held.json")))}
        self.assertEqual(held2, {"Low Slain|||1", "What If? Magic|||1"}, "held list emptied on the next run")
        self.assertNotIn("Low Slain|||1", json.load(open(sb.p("series_map.json"))))
        # deciding one (paste a link) takes it off the held list
        sb.json("home/Downloads/data-fixes-2026-11-19.json",
                [rec("Low Slain", "link:https://dc.fandom.com/wiki/Low_Slain_Vol_1_1")])
        sb.run("brb_apply_series_map.py", "--apply")
        held3 = {h["key"] for h in json.load(open(sb.p("artifacts/comics-inventory/public/series_held.json")))}
        self.assertEqual(held3, {"What If? Magic|||1"})
        self.assertEqual(json.load(open(sb.p("series_map.json")))["Low Slain|||1"]["fandom"], "Low Slain Vol 1")

    def test_brb_all_pulls_code_before_steps(self):
        # Nov 19: fixes landed at step 8, so step 3 ran stale code for one more run.
        import importlib, io, contextlib
        d = self.sb.dir
        git = lambda cwd, *a: subprocess.run(["git", "-c", "user.email=t@t", "-c", "user.name=t", *a],
                                             cwd=cwd, capture_output=True, text=True)
        os.makedirs(os.path.join(d, "origin.git")); git(os.path.join(d, "origin.git"), "init", "-q", "--bare", "-b", "main")
        a, b = os.path.join(d, "A"), os.path.join(d, "B")
        git(d, "clone", "-q", os.path.join(d, "origin.git"), a)
        git(a, "checkout", "-q", "-b", "main")
        open(os.path.join(a, "fix.py"), "w").write("v = 1\n")
        git(a, "add", "."); git(a, "commit", "-q", "-m", "one"); git(a, "push", "-q", "origin", "main")
        git(d, "clone", "-q", os.path.join(d, "origin.git"), b)
        open(os.path.join(b, "fix.py"), "w").write("v = 2\n")
        git(b, "commit", "-qam", "fix"); git(b, "push", "-q", "origin", "main")
        sys.path.insert(0, d)
        import brb_all; importlib.reload(brb_all)
        brb_all.ROOT = a
        os.environ.pop("BRB_NO_SYNC", None)
        with contextlib.redirect_stdout(io.StringIO()):
            brb_all.code_sync()
        self.assertEqual(open(os.path.join(a, "fix.py")).read(), "v = 2\n", "clean tree must fast-forward")
        # an edited tracked file -> no sync, nothing lost
        open(os.path.join(b, "fix.py"), "w").write("v = 3\n"); git(b, "commit", "-qam", "fix2"); git(b, "push", "-q", "origin", "main")
        open(os.path.join(a, "fix.py"), "w").write("v = local\n")
        with contextlib.redirect_stdout(io.StringIO()) as out:
            brb_all.code_sync()
        self.assertEqual(open(os.path.join(a, "fix.py")).read(), "v = local\n", out.getvalue())

    def test_doctor_who_wiki_tables_to_arcs(self):
        # Nov 19: TARDIS series pages - story tables with spanning writer cells, "6 - 8, 10"
        # issue lists, and Backup tables that must be ignored.
        sys.path.insert(0, self.sb.dir)
        import importlib, brb_dw_wiki as D
        importlib.reload(D)
        H = """<h2>Stories</h2><h3>Main</h3><h4>Year One</h4>
<table><tr><th>#</th><th>Title</th><th>Writer</th><th>Featuring</th><th>Printed in</th><th>Released</th></tr>
<tr><td>1</td><td>Revolutions of Terror</td><td rowspan="2">Nick Abadzis</td><td>Gabby, Cindy</td><td>10D 1-3</td><td>23 July - 24 September 2014</td></tr>
<tr><td>2</td><td>The Arts in Space</td><td>Gabby</td><td>10D 4-5</td><td>8 October - 5 November 2014</td></tr>
<tr><td>3</td><td>The Weeping Angels of Mons</td><td rowspan="2">Robbie Morrison</td><td>Gabby</td><td>10D 6-9</td><td>x</td></tr>
<tr><td>4</td><td>Echo</td><td>Gabby, Cindy</td><td>10D 10</td><td>25 March 2015</td></tr></table>
<h4>Year Three</h4>
<table><tr><th>#</th><th>Title</th><th>Writer</th><th>Featuring</th><th>Printed in</th><th>Released</th></tr>
<tr><td>4</td><td>Vortex Butterflies</td><td rowspan="2">Nick Abadzis</td><td>Gabby</td><td>10DY3 6 - 8, 10</td><td>x</td></tr>
<tr><td>5</td><td>The Lost Dimension: The Tenth Doctor</td><td>Gabby, Cindy, Cybermen</td><td>10DY3 9</td><td>x</td></tr></table>
<h3>Backup</h3><h4>Year One</h4>
<table><tr><th>#</th><th>Title</th><th>Writer</th><th>Printed in</th></tr>
<tr><td>1</td><td>A Backup Strip</td><td>Someone</td><td>10D 1-3</td></tr></table>"""
        tabs = D.story_tables(H)
        self.assertEqual([len(r) for _, r in tabs], [4, 2], "main tables only, backups ignored")
        self.assertEqual(tabs[0][1][1]["writer"], "Nick Abadzis", "spanning writer cell copied down")
        self.assertEqual(tabs[0][1][3]["writer"], "Robbie Morrison")
        self.assertEqual(tabs[0][1][3]["printed"], "10D 10", "columns stay aligned under a span")
        self.assertEqual(D.printed_issues("10DY3 6 - 8, 10"), [("10", "3", [6, 7, 8, 10])])
        self.assertEqual(D.printed_issues("11DY3 9, 11"), [("11", "3", [9, 11])])
        plan = D.build([("u", tabs)])
        y1 = D.title_key("Doctor Who: The Tenth Doctor - Year One")   # Dec 30: plan keys use brb_keys
        self.assertEqual(plan[(y1, "2")]["Story Arc"], "Revolutions of Terror")
        self.assertEqual((plan[(y1, "2")]["Arc Part"], plan[(y1, "2")]["Arc Length"], plan[(y1, "2")]["Finale Issue #"]), ("2", "3", "3"))
        self.assertEqual(plan[(y1, "10")]["Arc Part"], "", "a one-issue story has no part numbers")
        y3 = D.title_key("Doctor Who: The Tenth Doctor — Year Three")
        self.assertEqual((plan[(y3, "10")]["Story Arc"], plan[(y3, "10")]["Arc Part"], plan[(y3, "10")]["Arc Length"]), ("Vortex Butterflies", "4", "4"))
        self.assertEqual(plan[(y3, "9")]["Story Arc"], "The Lost Dimension: The Tenth Doctor")
        self.assertNotIn("A Backup Strip", {v["Story Arc"] for v in plan.values()})

    def test_image_comics_page_fills_blanks_once(self):
        # Nov 19: Image Comics release links (imagecomics.com/comics/releases/...) pasted on Data Fix.
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #", "Publication Date", "Writer(s)", "Artist(s)", "Cover Artist"],
                [["G.I. Joe", 13, 2025, 1, "103", None, None, "Already Here", None]])
        sb.json("covers.json", {})
        sb.json("home/Downloads/data-fixes-2026-11-19.json",
                [{"title": "G.I. Joe", "issue": "13", "box": "103", "problem": "no-date", "kind": "fandom",
                  "value": "https://imagecomics.com/comics/releases/g-i-joe-13"}])
        page = ('<h1>G.I. Joe #13</h1><div class="entry-meta"><p>Published: November 5, 2025</br>'
                '<a href="https://imagecomics.com/files/releases/X-hires.jpg" id="entry-cover-image">'
                '<img class="with-border" src="https://cdn.imagecomics.com/x/g-i-joe-13.jpg" alt="G.I. Joe #13" ></a>'
                'Cover price: <b>$3.99</b></p><div class="role"><h2>Writer</h2><aside><a href="/c/jw">Joshua Williamson</a></aside></div>'
                '<div class="role"><h2>Artists</h2><aside><a href="/c/tr">Tom Reilly</a></aside><aside><a href="/c/jb">Jordie Bellaire</a></aside></div>'
                '<div class="role"><h2>Cover A</h2><aside><a href="/c/tr">Tom Reilly</a></aside></div>'
                '<div class="role"><h2>Cover H</h2><aside><a href="/c/ec">Eric Canete</a></aside></div>')
        os.makedirs(sb.p("site"), exist_ok=True)
        open(sb.p("site", "sitecustomize.py"), "w").write(
            "import io, time, urllib.request\ntime.sleep = lambda s: None\n"
            f"urllib.request.urlopen = lambda req, timeout=None: io.BytesIO({page!r}.encode())\n")
        r = sb.run("brb_apply_image_pages.py", "--apply", env={"PYTHONPATH": sb.p("site")})
        row = sb.newest()[0]
        self.assertEqual(row["Writer(s)"], "Joshua Williamson", r.stdout + r.stderr)
        self.assertEqual(row["Artist(s)"], "Already Here", "a filled cell is never overwritten")
        self.assertEqual(row["Cover Artist"], "Tom Reilly", "Cover A, not the variant Cover H")
        self.assertEqual(str(row["Publication Date"]), "2025-11-05")
        cov = json.load(open(sb.p("covers.json")))
        self.assertEqual(cov["G.I. Joe|||13|||1"]["large"], "https://imagecomics.com/files/releases/X-hires.jpg")
        r2 = sb.run("brb_apply_image_pages.py", "--apply", env={"PYTHONPATH": sb.p("site")})
        self.assertIn("cells to fill (blank only): 0   covers to add: 0", r2.stdout, "second run must change nothing")

    def test_power_rangers_infobox_credits(self):
        # Nov 19: powerrangers.fandom.com ComicInfo uses pencils= / releasedate= (real MMPR #101 text)
        sys.path.insert(0, self.sb.dir)
        import importlib, brb_apply_fandom_pages as A
        importlib.reload(A)
        wt = ("{{ComicInfo\n|image= MMPR 101 Cover A Main.webp\n|editor=[[Allyson Gronowitz]]\n"
              "|coverartist=[[Mateus Manhanini]]\n|writer=[[Melissa Flores]] \n|pencils=[[Simona Di Gianfelice]]\n"
              "|inks=[[Simona Di Gianfelice]]\n|colors=[[Raul Angulo]]\n|releasedate=October 26, 2022\n}}")
        self.assertEqual(A.infobox_names(wt, A.CRED_PATS["artist"]), ["Simona Di Gianfelice"])
        self.assertEqual(A.infobox_names(wt, A.CRED_PATS["writer"]), ["Melissa Flores"])
        self.assertEqual(A.infobox_names(wt, A.CRED_PATS["cover"]), ["Mateus Manhanini"])
        # Nov 24: only the first cover credit - the 2nd+ slots are the cover's inker / colorist
        mv = "|Image1_Artist1 = Stephen Segovia\n|Image1_Artist2 = Rachelle Rosenberg\n|Image2_Artist1 = Variant Guy\n"
        self.assertEqual(A.infobox_names(mv, A.CRED_PATS["cover"]), ["Stephen Segovia"])
        dc = "|CoverArtist1 = Mark Bagley\n|CoverArtist2 = Mark Farmer\n|CoverArtist3 = Paul Mounts\n"
        self.assertEqual(A.infobox_names(dc, A.CRED_PATS["cover"]), ["Mark Bagley"])
        self.assertEqual(A.infobox_names("|CoverArtist1_1 = A\n|CoverArtist1_2 = B\n", A.CRED_PATS["cover"]), ["A"])
        # a name suffix is part of the name, not a second person (Nov 24: "Romulo Fajardo & Jr.")
        self.assertEqual(A.clean_credit("Romulo Fajardo, Jr."), ["Romulo Fajardo Jr."])
        self.assertEqual(A.clean_credit("[[John K. Snyder III]], Jane Doe"), ["John K. Snyder III", "Jane Doe"])
        self.assertEqual(A.infobox_names("|Penciler1_1 = John Romita Jr.\n", A.CRED_PATS["artist"]), ["John Romita Jr."], "Marvel style still works")

    def test_relink_resends_archived_links_once(self):
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #", "Publication Date", "Writer(s)", "Artist(s)", "Cover Artist"],
                [["MMPR", 101, 2022, 1, "103", "2022-10-00", "Melissa Flores", None, "Mateus Manhanini"],
                 ["Done", 1, 2020, 1, "5", "2020-01-00", "W", "A", "C"]])
        sb.json("covers.json", {"Done|||1|||1": {"url": "x"}, "MMPR|||101|||1": None})
        os.makedirs(sb.p("processed_exports"), exist_ok=True)
        rec = lambda t, i, b, u: {"title": t, "issue": i, "box": b, "problem": "no-cover", "kind": "fandom", "value": u}
        sb.json("processed_exports/20261117_data-fixes-2026-11-17.json",
                [rec("MMPR", "101", "103", "https://powerrangers.fandom.com/wiki/MMPR_Issue_101?file=MMPR_101_Cover_G.jpeg"),
                 rec("Done", "1", "5", "https://marvel.fandom.com/wiki/Done_Vol_1_1")])
        r = sb.run("brb_relink.py")
        self.assertIn("to re-send: 1", r.stdout, r.stdout + r.stderr)
        self.assertFalse(glob.glob(sb.p("data-fixes-relink-*.json")), "report-only writes nothing")
        sb.run("brb_relink.py", "--write")
        out = json.load(open(glob.glob(sb.p("data-fixes-relink-*.json"))[0]))
        self.assertEqual([x["title"] for x in out], ["MMPR"], "only the book with gaps")
        self.assertIn("file=MMPR_101_Cover_G.jpeg", out[0]["value"], "your cover pick is kept")
        r3 = sb.run("brb_relink.py", "--write")
        self.assertIn("nothing to re-send", r3.stdout, "re-sent once per parser version, never loops")

    def test_relink_reuses_another_copys_link(self):
        # Nov 24: a copy in another box with gaps reuses the link already vouched for on its
        # twin - but only when the sheet has that title + issue from one year (or the link is
        # pinned to this copy's year). Sibling-built guesses are never reused.
        sb = self.sb
        H = ["Title", "Issue #", "Year", "Volume", "Box #", "Publication Date", "Writer(s)", "Artist(s)", "Cover Artist"]
        sb.xlsx(H, [["Solo", 1, 2020, 1, "5", "2020-01-00", "W", "A", "C"],
                    ["Solo", 1, 2020, 1, "9", None, None, None, None],
                    ["Two", 3, 2013, 4, "4", "2013-01-00", "W", "A", "C"],
                    ["Two", 3, 2018, 6, "8", None, None, None, None]])
        sb.json("covers.json", {"Solo|||1|||1": {"url": "x"}, "Two|||3|||4": {"url": "x"}})
        os.makedirs(sb.p("processed_exports"), exist_ok=True)
        rec = lambda t, i, b, u: {"title": t, "issue": i, "box": b, "problem": "x", "kind": "fandom", "value": u}
        sb.json("processed_exports/20261124_data-fixes-2026-11-24.json",
                [rec("Solo", "1", "5", "https://marvel.fandom.com/wiki/Solo_Vol_1_1"),
                 rec("Two", "3", "4", "https://marvel.fandom.com/wiki/Two_Vol_4_3")])
        sb.run("brb_relink.py", "--write")
        out = json.load(open(glob.glob(sb.p("data-fixes-relink-*.json"))[0]))
        self.assertEqual([(x["title"], x["box"], x["year"]) for x in out], [("Solo", "9", "2020")],
                         "single-era twin reuses the link; a two-era book does not")

    def test_relink_never_resends_a_flagged_cover(self):
        # Nov 20: relink switched on. A cover you flagged incorrect must not come back from the
        # same archived link; a book whose only gap is that cover is not re-sent at all.
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #", "Publication Date", "Writer(s)", "Artist(s)", "Cover Artist"],
                [["Bad", 1, 2020, 1, "5", "2020-01-00", "W", "A", "C"], ["Gap", 2, 2020, 1, "5", "2020-01-00", "W", None, "C"]])
        sb.json("covers.json", {"Gap|||2|||1": {"url": "x"}})
        os.makedirs(sb.p("processed_exports"), exist_ok=True)
        rec = lambda t, i: {"title": t, "issue": i, "box": "5", "problem": "no-cover", "kind": "fandom", "value": f"https://marvel.fandom.com/wiki/{t}_Vol_1_{i}"}
        sb.json("processed_exports/1_data-fixes-x.json", [rec("Bad", "1"), rec("Gap", "2")])
        sb.json("home/Downloads/flagged-covers-2026-11-01.json", [{"Title": "Bad", "Issue": "1", "kind": "incorrect"}])
        r = sb.run("brb_relink.py")
        self.assertIn("to re-send: 1", r.stdout, r.stdout + r.stderr)
        self.assertIn("cover flagged wrong", r.stdout)
        self.assertIn("Gap #2", r.stdout); self.assertNotIn("Bad #1", r.stdout)

    def test_image_page_falls_back_to_curl_on_old_mac_ssl(self):
        # Nov 19: Mac CLT Python -> "[SSL: TLSV1_ALERT_PROTOCOL_VERSION]"; system curl works.
        sys.path.insert(0, self.sb.dir)
        import importlib, ssl, urllib.request, subprocess as sp, brb_apply_image_pages as I
        importlib.reload(I)
        I.CACHE = self.sb.p("imgcache")
        real_open, real_run = urllib.request.urlopen, sp.run
        try:
            def boom(*a, **k): raise urllib.error.URLError(ssl.SSLError("[SSL: TLSV1_ALERT_PROTOCOL_VERSION] tlsv1 alert protocol version"))
            urllib.request.urlopen = boom
            seen = []
            class R: returncode = 0; stdout = b"<h1>G.I. Joe #27</h1>"; stderr = b""
            def fake_run(cmd, **k): seen.append(cmd); return R()
            I.subprocess.run = fake_run
            page = I.fetch("https://imagecomics.com/comics/releases/g-i-joe-27")
            self.assertIn("G.I. Joe #27", page)
            self.assertEqual(seen[0][0], "curl")
        finally:
            urllib.request.urlopen, I.subprocess.run = real_open, real_run

    def test_writer_fixes_only_touch_reviewed_cells(self):
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #", "Writer(s)", "Artist(s)"],
                [["Ultimate X-Men", 53, 2005, 1, "23", "Brian Michael Bendis", "A"],
                 ["Ultimate X-Men", 54, 2005, 1, "23", "Someone You Edited", "B"]])
        sb.json("fx.json", [
            {"title": "Ultimate X-Men", "volume": "1", "issue": "53", "year": "2005", "box": "23", "old": "Brian Michael Bendis", "new": "Brian K. Vaughan"},
            {"title": "Ultimate X-Men", "volume": "1", "issue": "54", "year": "2005", "box": "23", "old": "Brian Michael Bendis", "new": "Brian K. Vaughan"}])
        r = sb.run("brb_fix_writers.py", "fx.json", "--apply")
        w = {x["Issue #"]: x["Writer(s)"] for x in sb.newest()}
        self.assertEqual(w[53], "Brian K. Vaughan", r.stdout + r.stderr)
        self.assertEqual(w[54], "Someone You Edited", "a cell changed since review is left alone")
        r2 = sb.run("brb_fix_writers.py", "fx.json", "--apply")
        self.assertIn("cells to change: 0", r2.stdout, "second run changes nothing")

    def test_gcd_never_undoes_a_reviewed_writer_fix(self):
        # Nov 19: the 76 Bendis fixes were applied, then GCD's UNION step re-added Bendis (and the
        # other AvX architects) to 14 of them in the same brb_all run - a flip-flop. A reviewed
        # fix outranks GCD: the cell is locked, and the fixer re-corrects a reshuffled cell.
        sb = self.sb
        H = ["Title", "Issue #", "Year", "Volume", "Box #", "Publisher", "Writer(s)", "Artist(s)", "Cover Artist"]
        sb.xlsx(H, [["Avengers vs. X-Men", 2, 2012, 1, "19", "Marvel", "Jason Aaron", "A", "C"],
                    ["Avengers vs. X-Men", 3, 2012, 1, "19", "Marvel", "Ed Brubaker", "A", "C"]])
        sb.json("writer_fixes_t.json", [{"title": "Avengers vs. X-Men", "volume": "1", "issue": "2", "year": "2012",
                                         "box": "19", "old": "Jason Aaron & Brian Michael Bendis", "new": "Jason Aaron"}])
        open(sb.p("wrap.py"), "w").write(
            "import sys, brb_credits_gcd as G\n"
            "G.find_series = lambda *a: {'id': 1, 'name': 'AvX'}\n"
            "G.credit_sets = lambda *a: {'writer': ['Jason Aaron', 'Brian Michael Bendis', 'Ed Brubaker'], 'artist': [], 'cover_artist': []}\n"
            "sys.argv = ['x', '--no-conflicts']\nG.main()\n")
        r = sb.run("wrap.py")
        w = {x["Issue #"]: x["Writer(s)"] for x in sb.newest()}
        self.assertEqual(w[2], "Jason Aaron", "locked reviewed cell must not get UNION names\n" + r.stdout + r.stderr)
        self.assertIn("Bendis", w[3], "unlocked rows still get GCD's UNION")
        self.assertIn("Locked (reviewed fix):   1", r.stdout)
        # a cell GCD already reshuffled (only names from the reviewed 'old') is re-corrected
        for f in glob.glob(sb.p("attached_assets", "*.xlsx")):
            os.remove(f)
        sb.xlsx(H, [["Avengers vs. X-Men", 2, 2012, 1, "19", "Marvel", "Brian Michael Bendis & Jason Aaron", "A", "C"]])
        r2 = sb.run("brb_fix_writers.py", "writer_fixes_t.json", "--apply")
        self.assertEqual(sb.newest()[0]["Writer(s)"], "Jason Aaron", r2.stdout + r2.stderr)
        self.assertIn("cells to change: 0", sb.run("brb_fix_writers.py", "writer_fixes_t.json").stdout)

    def test_reclaim_restore_safe_and_idempotent(self):
        # Nov 19: 775 dropped books restored from their last-known rows. Never double a book that
        # is back (any volume / any tab), retired or over-full boxes -> UNKNOWN, year ranges -> year,
        # extra copies flagged, guard needs FORCE, a second run adds 0.
        sb = self.sb
        import openpyxl
        H = ["#", "Title", "Issue #", "Year", "Volume", "Box #", "Publisher", "Writer(s)", "⚠ Verify Duplicate"]
        wb = openpyxl.Workbook(); ws = wb.active; ws.title = INV; ws.append(H)
        ws.append([7, "Batman", "1", 2016, 3, 12, "DC", "Tom King", None])
        ws.append([8, "Hulk", "1", 2008, 2, 40, "Marvel", "Jeph Loeb", None])
        for k in range(79):
            ws.append([9 + k, f"Filler {k}", "1", 2020, 1, 40, "DC", "W", None])   # box 40 cap 80: one slot left
        d = wb.create_sheet("Duplicates"); d.append(["Box", "Title", "Issue", "Year"]); d.append([3, "Flash", "#5 [DUPLICATE]", 2011])
        lg = wb.create_sheet("📝 Data Integrity Log"); lg.append(["0101_1200", "Dedup", "rows moved to Duplicates tab"])
        wb.save(sb.p("attached_assets", "comics_inventory_0111_1200.xlsx"))
        R = lambda t, i, y, b, v="1": {"was_entry": "1", "dropped": "2026-06-15", "commit": "6d2d85f",
                                       "row": {"Title": t, "Issue #": i, "Year": y, "Box #": b, "Volume": v, "Publisher": "DC", "Writer(s)": "X"}}
        sb.json("reclaim_restore_rows.json", [
            R("Batman: Off World", "1", "2023–2024", "12"),     # new book, existing box -> restored, year 2023
            R("Batman", "1", "2011", "60", "2"),                # Batman #1 is back (other volume) -> skip
            R("Flash", "5", "2011", "3"),                       # on the Duplicates tab -> skip
            R("Ghost Book", "", "2024", "39"),                  # no issue -> skip
            R("Retired Box Book", "#2", "2019", "84"),          # box 84 gone -> UNKNOWN; "#2" -> "2" (Nov 23 ##4 bug)
            R("Twin", "3", "2019", "40"), R("Twin", "3", "2019", "40"),   # 2 copies; box 40 has 1 slot -> UNKNOWN, flagged
        ])
        r = sb.run("brb_reclaim_restore.py")
        self.assertIn("to restore: 4", r.stdout, r.stdout + r.stderr)
        self.assertIn("REPORT ONLY", r.stdout)
        self.assertIn("Dedup", r.stdout, "integrity-log removals are shown first")
        r = sb.run("brb_reclaim_restore.py", "--apply")
        rows = {(x["Title"], str(x["Issue #"]), str(x["Box #"])): x for x in sb.newest()}
        self.assertEqual(len(sb.newest()), 81 + 4, r.stdout + r.stderr)
        ow = rows[("Batman: Off World", "1", "12")]
        self.assertEqual(ow["Year"], 2023); self.assertEqual(ow["#"], 88)
        self.assertIn(("Retired Box Book", "2", "UNKNOWN — needs physical reassignment"), rows)
        twins = [x for x in sb.newest() if x["Title"] == "Twin"]
        self.assertEqual({x["Box #"] for x in twins}, {"UNKNOWN — needs physical reassignment"})
        self.assertTrue(all(x["⚠ Verify Duplicate"] for x in twins))
        self.assertNotIn(("Batman", "1", "60"), rows); self.assertNotIn(("Flash", "5", "3"), rows)
        lg = openpyxl.load_workbook(max(glob.glob(sb.p("attached_assets", "*.xlsx")), key=os.path.getmtime))["📝 Data Integrity Log"]
        self.assertIn("Reclaim", str(lg.cell(lg.max_row, 2).value))
        r2 = sb.run("brb_reclaim_restore.py").stdout
        self.assertIn("to restore: 0", r2, "second run adds nothing")
        self.assertIn("LOG: 1 removal", r2, "the restore's own log entry is not listed as a removal")

    def test_reclaim_restore_guard_needs_force(self):
        sb = self.sb
        sb.xlsx(["#", "Title", "Issue #", "Year", "Volume", "Box #", "Publisher", "Writer(s)"], [[1, "A", "1", 2020, 1, 5, "DC", "W"]])
        sb.json("reclaim_restore_rows.json", [{"row": {"Title": f"Lost {k}", "Issue #": "1", "Year": "2020", "Box #": "5", "Volume": "1"}} for k in range(60)])
        r = sb.run("brb_reclaim_restore.py", "--apply")
        self.assertNotEqual(r.returncode, 0); self.assertIn("SAFETY LIMIT", r.stdout)
        self.assertEqual(len(sb.newest()), 1, "nothing saved over the limit")
        r = sb.run("brb_reclaim_restore.py", "--apply", env={"BRB_FORCE": "1"})
        self.assertEqual(len(sb.newest()), 61, r.stdout + r.stderr)

    def test_legacy_numbers_leave_regular_later_volume_issues_alone(self):
        # Nov 24: Black Panther Vol 3 #23 (2000) is a regular issue; Vol 1 ended at #15, so the
        # legacy list (#23 = Vol 3 #8) wrongly flagged it as a renumber.
        import brb_legacy_links as LL
        L = {**{str(k): f"Black Panther Vol 1 {k}" for k in range(1, 16)}, "23": "Black Panther Vol 3 8"}
        years = {"Black Panther Vol 3 23": 2000, "Black Panther Vol 3 8": 1999}
        P = LL.plan([("row", "23", "3", 2000, "7")], "Black Panther", L, years.get)
        self.assertEqual(P, [], "own page exists with the right year -> untouched")
        P = LL.plan([("row", "23", "1", 2000, "7")], "Black Panther", L, years.get)
        self.assertEqual([(k, t) for _, k, t, _ in P], [("volume", "Black Panther Vol 3 23")], "wrong volume -> volume fix, not renumber")
        P = LL.plan([("row", "23", "1", 1990, "7")], "Black Panther", L, years.get)
        self.assertEqual([k for _, k, _, _ in P], ["renumber"], "no page in that era -> legacy candidate")

    def test_legacy_numbers_put_each_issue_on_its_page(self):
        # Nov 20: Avengers #672 was filed as Vol 8 (Vol 8 starts at #691); Fandom's
        # Legacy_Numbers page names the real page. Dual-numbered #480 = Vol 3 #65 -> renumber
        # (listed, never auto-written); ordinary issues pick the volume whose year fits.
        import brb_legacy_links as LL
        cap = lambda n, link: (f'class="wikia-gallery-item"><div class="lightbox-caption" style="x"><span><span>Avengers</span> #{n}</span>'
                               + (f'<br />(<a href="/wiki/{link}">x</a>)' if link else "") + "</div>")
        L = LL.parse_legacy("".join([cap(400, None), cap(402, None), cap(480, "Avengers_Vol_3_65"), cap(672, "Avengers_Vol_7_672")]), "Avengers")
        self.assertEqual(L["672"], "Avengers Vol 7 672"); self.assertEqual(L["400"], "Avengers Vol 1 400")
        Y = {"Avengers Vol 4 1": 2010, "Avengers Vol 5 1": 2013, "Avengers Vol 8 1": 2018, "Avengers Vol 7 1": 2017}.get
        rows = [("a", "672", "8", 2017, "27"), ("b", "480", "", 2001, "U"), ("c", "1", "5", 2010, "6"),
                ("d", "1", "8", 2018, "27"), ("e", "400", "1", 1996, "3")]
        P = {r: (k, t) for r, k, t, _ in LL.plan(rows, "Avengers", L, Y)}
        self.assertEqual(P["a"], ("volume", "Avengers Vol 7 672"))
        self.assertEqual(P["b"], ("renumber", "Avengers Vol 3 65"))
        self.assertEqual(P["c"], ("volume", "Avengers Vol 4 1"))
        self.assertNotIn("d", P, "recorded volume closest in year stays")
        self.assertNotIn("e", P, "first-volume issue already right")

    def test_row_fixes_renumber_and_move_dupes(self):
        # Nov 20: Avengers #480-499 (restored) duplicated existing Vol 3 #65-84; #498 v3 -> #83.
        sb = self.sb
        U = "UNKNOWN — needs physical reassignment"
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #", "Writer(s)"],
                [["Avengers", "65", 2003, 3, U, "Geoff Johns"], ["Avengers", "498", 2004, 3, U, "Chuck Austen"],
                 ["Avengers", "480", 2001, None, U, "Geoff Johns"], ["Hulk", "1", 2008, 2, "40", "Jeph Loeb"]])
        sb.json("fx.json", [
            {"title": "Avengers", "issue": "498", "box": U, "year": "2004", "volume": "3", "set": {"Issue #": "83"}, "old": {"Issue #": "498"}},
            {"title": "Avengers", "issue": "480", "box": U, "year": "2001", "volume": "", "move_to_duplicates": "copy of Vol 3 #65"}])
        r = sb.run("brb_fix_rows.py", "fx.json")
        self.assertIn("cell changes: 1   rows to Duplicates tab: 1   skipped: 0", r.stdout, r.stdout + r.stderr)
        r = sb.run("brb_fix_rows.py", "fx.json", "--apply")
        rows = sb.newest()
        self.assertEqual([str(x["Issue #"]) for x in rows], ["65", "83", "1"], r.stdout + r.stderr)
        self.assertEqual(rows[2]["Writer(s)"], "Jeph Loeb", "other rows untouched")
        import openpyxl
        wb = openpyxl.load_workbook(max(glob.glob(sb.p("attached_assets", "*.xlsx")), key=os.path.getmtime))
        self.assertIn("480", str(wb["Duplicates"].cell(wb["Duplicates"].max_row, 3).value), "moved, not deleted")
        self.assertIn("cell changes: 0   rows to Duplicates tab: 0", sb.run("brb_fix_rows.py", "fx.json").stdout, "second run: nothing")

    def test_fix_rows_writes_undo_and_rolls_back(self):
        # Dec 31 (Robert: "roll back instead of dry run"): --apply saves undo/<name>_undo_<stamp>.json; applying it
        # puts every changed cell back (also a changed Issue #, the row's own key), and a second run changes nothing.
        sb = self.sb
        U = "UNKNOWN — needs physical reassignment"
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #", "Cover Artist", "Seller Notes / Variants / Caveats"],
                [["Nightwing", "Foil Cover (verify issue)", 2024, 5, U, "Brett Booth", "verify"],
                 ["DC K.O.", "2", 2026, 1, "39", "Javi Fernandez", "Foil"]])
        sb.json("fx.json", [
            {"title": "Nightwing", "issue": "Foil Cover (verify issue)", "box": U, "year": "2024", "volume": "5",
             "set": {"Issue #": "136", "Volume": "4", "Year": "2026", "Box #": "CC5", "Cover Artist": "Jorge Jimenez"},
             "old": {"Issue #": "Foil Cover (verify issue)"}},
            {"title": "DC K.O.", "issue": "2", "box": "39", "year": "2026", "volume": "1", "set": {},
             "append": {"Seller Notes / Variants / Caveats": "Javier Fernandez Foil Variant"}}])   # no "old": must not crash
        r = sb.run("brb_fix_rows.py", "fx.json", "--apply")
        self.assertIn("ROLLBACK: python3 brb_fix_rows.py undo/fx_undo_", r.stdout, r.stdout + r.stderr)
        rows = sb.newest()
        self.assertEqual((str(rows[0]["Issue #"]), rows[0]["Box #"]), ("136", "CC5"))
        undo = glob.glob(sb.p("undo", "fx_undo_*.json"))
        self.assertEqual(len(undo), 1)
        r = sb.run("brb_fix_rows.py", undo[0], "--apply")
        rows = sb.newest()
        self.assertEqual((rows[0]["Issue #"], rows[0]["Box #"], rows[0]["Cover Artist"], str(rows[0]["Year"])),
                         ("Foil Cover (verify issue)", U, "Brett Booth", "2024"), r.stdout + r.stderr)
        self.assertEqual(rows[1]["Seller Notes / Variants / Caveats"], "Foil", "appended note taken back off")
        self.assertIn("cell changes: 0", sb.run("brb_fix_rows.py", undo[0]).stdout, "second rollback: nothing")

    def test_assign_entries_fills_only_blanks_once(self):
        # Nov 29: intake rows had no '#', so the Edit page said "no entry #".
        sb = self.sb
        sb.xlsx(["#", "Title", "Issue #", "Year", "Box #"],
                [[12, "Hulk", "1", 2008, "40"], [None, "Chainkata", "1", 2026, "103"],
                 [30, "Thor", "2", 2010, "5"], [None, "Star Trek", "2", 2026, "103"]])
        r = sb.run("brb_assign_entries.py")
        self.assertIn("highest '#' in use: 30   rows without '#': 2", r.stdout, r.stdout + r.stderr)
        r = sb.run("brb_assign_entries.py", "--apply")
        rows = sb.newest()
        self.assertEqual([x["#"] for x in rows], [12, 31, 30, 32], r.stdout + r.stderr)
        self.assertEqual(rows[1]["Title"], "Chainkata", "other cells untouched")
        self.assertIn("rows without '#': 0", sb.run("brb_assign_entries.py").stdout, "second run: nothing")

    def test_intake_records_signature_and_slab(self):
        # Nov 23: a CGC Signature Series slab needs Signed? / Signed By / Condition from intake.
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Publisher", "Box #", "Era", "Date Added",
                 "Condition", "Signed?", "Signed By", "Cover Artist"], [["Hulk", "1", 2008, 2, "Marvel", "17", "Modern", "", "", "", "", ""]])
        open(sb.p("in.csv"), "w").write("title,issue,year,volume,publisher,box,era,condition,signed,signed_by,cover_artist\n"
                                        "Guardians of the Galaxy,1,2023,7,Marvel,CC10,Modern,CGC SS 9.8,YES,Alex Ross,Alex Ross\n")
        r = sb.run("brb_add_intake.py", "--csv", "in.csv", "--apply")
        row = sb.newest()[-1]
        self.assertEqual((row["Box #"], row["Condition"], row["Signed?"], row["Signed By"]),
                         ("CC10", "CGC SS 9.8", "YES", "Alex Ross"), r.stdout + r.stderr)

    def test_intake_fixes_volume_title_and_two_box_cells(self):
        # Dec 16: the intake's CHECKs are fixed automatically - the run an issue continues sets the volume, the sheet's
        # spelling wins, and "102, CC1" is ONE row in 102 counted as a CC1 cover-buy (note), never two.
        sb = self.sb
        y = __import__("datetime").date.today().year
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Publisher", "Box #", "Era", "Date Added", "Seller Notes / Variants / Caveats"],
                [["Thor", "802", y, 7, "Marvel", "102", "Modern", "", ""], ["Amazing Spider-Man", "1004", y, 7, "Marvel", "102", "Modern", "", ""],
                 ["Amazing Spider-Man", "70", y, 6, "Marvel", "102", "Modern", "", ""]])
        open(sb.p("in.csv"), "w").write("title,issue,year,volume,publisher,box,era,seller_notes\n"
                                        f"Thor,804,{y},1,Marvel,\"102, CC1\",Modern,Variant\n"
                                        f"The Amazing Spider-Man,1005,{y},6,Marvel,102,Modern,\n")
        r = sb.run("brb_add_intake.py", "--csv", "in.csv", "--apply", env={"BRB_NO_NET": "1"})
        rows = sb.newest()
        thor, asm = rows[-2], rows[-1]
        self.assertEqual((str(thor["Volume"]), thor["Box #"], thor["Seller Notes / Variants / Caveats"]), ("7", "102", "Variant | Cover-buy: CC1"), r.stdout + r.stderr)
        self.assertEqual((asm["Title"], str(asm["Volume"])), ("Amazing Spider-Man", "7"), r.stdout + r.stderr)
        self.assertEqual(len(rows), 5, "one row per book")

    def test_intake_date_column_backdates_row(self):
        # Dec 12: Absolute Superman #25 was bought Nov 4 but entered Dec 12 - the 'date'
        # column keeps the real week on Date Added + Publication Date; a bad date stops the run.
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Publisher", "Box #", "Era", "Date Added",
                 "Publication Date"], [["Hulk", "1", 2008, 2, "Marvel", "17", "Modern", "", ""]])
        open(sb.p("in.csv"), "w").write("title,issue,year,volume,publisher,box,era,date\n"
                                        "Absolute Superman,25,2026,1,DC,101,Modern,2026-11-04\n")
        r = sb.run("brb_add_intake.py", "--csv", "in.csv", "--apply")
        row = sb.newest()[-1]
        self.assertEqual((str(row["Date Added"]), str(row["Publication Date"])[:10]),
                         ("November 04, 2026 (new-comics intake)", "2026-11-04"), r.stdout + r.stderr)
        open(sb.p("bad.csv"), "w").write("title,issue,year,volume,publisher,box,era,date\n"
                                         "Absolute Superman,26,2026,1,DC,101,Modern,Nov 4\n")
        r = sb.run("brb_add_intake.py", "--csv", "bad.csv")
        self.assertIn("INTAKE STOPPED", r.stdout + r.stderr)

    def test_comic_vine_limit_stops_fast_and_keeps_dates(self):
        # Nov 19: HTTP 420 (hourly limit) was retried with backoff for ~50 min; Ctrl-C then
        # lost every date already found. Now: stop at the first 420, save what was found.
        import http.server, threading
        hits = []

        class H(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                hits.append(self.path)
                if len(hits) > 2:                      # limit used up after one book
                    self.send_response(420); self.end_headers(); return
                body = {"status_code": 1, "results": [{"id": 7, "name": "Hulk", "start_year": 2008}]} \
                    if "/search/" in self.path else {"status_code": 1, "results": [{"store_date": "2008-03-05"}]}
                self.send_response(200); self.end_headers(); self.wfile.write(json.dumps(body).encode())
        srv = http.server.HTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Publisher", "Publication Date"],
                [["Hulk", "1", 2008, "Marvel", None], ["Thor", "1", 2007, "Marvel", None], ["Thor", "2", 2007, "Marvel", None]])
        t0 = time.time()
        r = sb.run("brb_pubdate_cv.py", env={"BRB_CV_URL": f"http://127.0.0.1:{srv.server_port}/api",
                                             "COMIC_VINE_API_KEY": "test", "NO_PROXY": "127.0.0.1", "no_proxy": "127.0.0.1"})
        srv.shutdown()
        self.assertLess(time.time() - t0, 20, "no long backoff on 420")
        self.assertIn("hourly limit", r.stdout, r.stdout + r.stderr)
        rows = sb.newest()
        self.assertEqual(str(rows[0]["Publication Date"]), "2008-03-05", "date found before the limit is saved")
        self.assertIsNone(rows[1]["Publication Date"])

    def test_row_fixes_move_identical_rows_only_when_count_matches(self):
        # Nov 23: X-Men: The End #2 was restored twice with identical keys - "rows": 2 moves both.
        sb = self.sb
        U = "UNKNOWN — needs physical reassignment"
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #"],
                [["X-Men: The End", "#2", 2004, 3, U], ["X-Men: The End", "#2", 2004, 3, U], ["Hulk", "1", 2008, 2, "40"]])
        fx = {"title": "X-Men: The End", "issue": "2", "box": U, "year": "2004", "volume": "3", "move_to_duplicates": "dupe"}
        sb.json("a.json", [fx])
        self.assertIn("ambiguous", sb.run("brb_fix_rows.py", "a.json").stdout, "without a count: left alone")
        sb.json("b.json", [dict(fx, rows=3)])
        self.assertIn("rows to Duplicates tab: 0", sb.run("brb_fix_rows.py", "b.json").stdout, "count must match exactly")
        sb.json("c.json", [dict(fx, rows=2)])
        r = sb.run("brb_fix_rows.py", "c.json", "--apply")
        self.assertEqual([x["Title"] for x in sb.newest()], ["Hulk"], r.stdout + r.stderr)

    def test_row_fixes_where_picks_one_of_twin_rows(self):
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #", "Arc / Story", "Publication Date"],
                [["Gargoyles", "1", 2023, 1, "75", "ongoing", None], ["Gargoyles", "1", 2023, 1, "75", "variant", None]])
        sb.json("w.json", [{"title": "Gargoyles", "issue": "1", "box": "75", "year": "2023", "volume": "1", "where": {"Arc / Story": "variant"},
                            "set": {"Publication Date": "2022-12-07"}, "old": {"Publication Date": ""}}])
        r = sb.run("brb_fix_rows.py", "w.json", "--apply")
        self.assertEqual([x["Publication Date"] for x in sb.newest()], [None, "2022-12-07"], r.stdout + r.stderr)

    def test_row_fixes_fast_on_full_size_sheet(self):
        # Nov 23: brb_fix_rows hung on the real 11,900-row sheet (ws[r] re-measured the sheet per row).
        sb = self.sb
        H = ["Title", "Issue #", "Year", "Volume", "Box #"] + [f"C{k}" for k in range(35)]
        rows = [[f"T{n}", str(n), 2000, 1, "5"] + ["x"] * 35 for n in range(6000)]
        rows.append(["Guardians of the Galaxy", "1", 2023, 10, "17"] + ["y"] * 35)
        sb.xlsx(H, rows)
        sb.json("fx.json", [{"title": "Guardians of the Galaxy", "issue": "1", "box": "17", "year": "2023", "volume": "10",
                             "set": {"Volume": "7"}, "old": {"Volume": "10"}}])
        t0 = time.time()
        r = sb.run("brb_fix_rows.py", "fx.json", "--apply")
        self.assertIn("WROTE", r.stdout, r.stdout + r.stderr)
        self.assertLess(time.time() - t0, 30, "must not crawl on a full-size sheet (old code: ~55s here, hours on the real sheet)")
        self.assertEqual(str(sb.newest()[-1]["Volume"]), "7")

    def test_fandom_fill_wide_covers_comic_vine_cover_books(self):
        # Nov 19: Absolute Superman #1 - cover from Comic Vine, so the fill never opened its DC page.
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #", "Publisher", "Publication Date", "Writer(s)", "Artist(s)", "Cover Artist"],
                [["Absolute Superman", 1, 2025, 1, "104", "DC", "2025-01-00", "Jason Aaron", None, "Clayton Crain"],
                 ["Old Book", 1, 1990, 1, "5", "DC", "1990-01-00", "W", None, "C"]])
        sb.json("covers.json", {"Absolute Superman|||1|||1": {"url": "https://comicvine.gamespot.com/x.jpg"}})
        os.makedirs(sb.p("site"), exist_ok=True)
        open(sb.p("site", "sitecustomize.py"), "w").write(
            "import io, json, time, urllib.request\ntime.sleep = lambda s: None\n"
            "def f(req, timeout=None):\n"
            "    u = req.full_url if hasattr(req, 'full_url') else req\n"
            "    if 'pageimages' in u or 'imageinfo' in u: return io.BytesIO(b'{}')\n"
            "    y = '2025' if 'Absolute' in u else '2014'\n"
            "    wt = '| Month = 1\\n| Year = ' + y + '\\n| Writer1_1 = Jason Aaron\\n| Penciler1_1 = Rafa Sandoval\\n| Inker1_1 = Rafa Sandoval\\n| CoverArtist1 = Rafa Sandoval\\n'\n"
            "    return io.BytesIO(json.dumps({'parse': {'wikitext': wt}}).encode())\n"
            "urllib.request.urlopen = f\n")
        env = {"PYTHONPATH": sb.p("site")}
        r = sb.run("brb_fill_from_fandom.py", "--no-deploy", "--wide", env=env)
        self.assertIn("Absolute Superman #1: artist -> Rafa Sandoval", r.stdout, r.stdout + r.stderr)
        self.assertIsNone(sb.newest()[0]["Artist(s)"], "report-only writes nothing")
        r = sb.run("brb_fill_from_fandom.py", "--no-deploy", "--wide", "--wide-apply", env=env)
        rows = {x["Title"]: x for x in sb.newest()}
        self.assertEqual(rows["Absolute Superman"]["Artist(s)"], "Rafa Sandoval", r.stdout + r.stderr)
        self.assertEqual(rows["Absolute Superman"]["Cover Artist"], "Clayton Crain", "filled cells are never changed (variant cover kept)")
        self.assertIsNone(rows["Old Book"]["Artist(s)"], "a page from another era (2014 vs 1990) is skipped")
        r2 = sb.run("brb_fill_from_fandom.py", "--no-deploy", "--wide", "--wide-apply", env=env)
        self.assertNotIn("WIDE (", r2.stdout, "second run fills nothing")

    def test_fandom_fill_never_takes_another_eras_page_or_replaces_names(self):
        # Nov 23: GotG #1 (2023 slab, Vol 7 in the sheet) got the 2020 Vol 7 page's Al Ewing credits + date.
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #", "Publisher", "Publication Date", "Writer(s)", "Artist(s)", "Cover Artist"],
                [["Guardians of the Galaxy", 1, 2023, 7, "CC10", "Marvel", None, "Collin Kelly & Jackson Lanzing", "Kev Walker", "Alex Ross"],
                 ["Hulk", 1, 2020, 1, "5", "Marvel", None, "Someone Else", None, "C"]])
        F = {"url": "https://static.wikia.nocookie.net/marveldatabase/images/x.jpg", "source": "fandom-page"}
        sb.json("covers.json", {"Guardians of the Galaxy|||1|||7": F, "Hulk|||1|||1": F})
        os.makedirs(sb.p("site"), exist_ok=True)
        open(sb.p("site", "sitecustomize.py"), "w").write(
            "import io, json, time, urllib.request\ntime.sleep = lambda s: None\n"
            "def f(req, timeout=None):\n"
            "    u = req.full_url if hasattr(req, 'full_url') else req\n"
            "    if 'pageimages' in u or 'imageinfo' in u: return io.BytesIO(b'{}')\n"
            "    wt = '| Month = 1\\n| Year = 2020\\n| Writer1_1 = Al Ewing\\n| Penciler1_1 = Juan Cabal\\n| CoverArtist1 = Juan Cabal\\n'\n"
            "    return io.BytesIO(json.dumps({'parse': {'wikitext': wt}}).encode())\n"
            "urllib.request.urlopen = f\n")
        r = sb.run("brb_fill_from_fandom.py", "--no-deploy", env={"PYTHONPATH": sb.p("site")})
        rows = {x["Title"]: x for x in sb.newest()}
        g = rows["Guardians of the Galaxy"]
        self.assertEqual((g["Writer(s)"], g["Cover Artist"], g["Publication Date"]),
                         ("Collin Kelly & Jackson Lanzing", "Alex Ross", None), r.stdout + r.stderr)
        h = rows["Hulk"]
        self.assertEqual(h["Writer(s)"], "Someone Else", "zero-overlap names are never replaced by the gap-filler")
        self.assertEqual(h["Artist(s)"], "Juan Cabal", "same-era page still fills blanks")

    def test_many_links_one_title_requests_each_page_once(self):
        sb = self.sb
        rows = [["Moon Knight", i, 2000 + i, 5, str(i), None, None, None, None] for i in range(1, 21)]
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #", "Publication Date", "Writer(s)", "Artist(s)", "Cover Artist"], rows)
        sb.json("covers.json", {})
        url = "https://marvel.fandom.com/wiki/Moon_Knight_Vol_10_2"
        sb.json("home/Downloads/data-fixes-2026-11-01.json",
                [{"title": "Moon Knight", "issue": str(i), "box": str(i), "problem": "x", "kind": "fandom", "value": url} for i in (1, 2, 3, 4, 5, 6)])
        os.makedirs(sb.p("site"), exist_ok=True)
        open(sb.p("site", "sitecustomize.py"), "w").write(
            "import io, json, time, urllib.request\n"
            "time.sleep = lambda s: None\n"
            "def f(req, timeout=None):\n"
            "    open('requests.log', 'a').write(req.full_url + '\\n')\n"
            "    return io.BytesIO(b'{}')\n"            # every page missing -> worst case probing
            "urllib.request.urlopen = f\n")
        sb.run("brb_apply_fandom_pages.py", env={"PYTHONPATH": sb.p("site")})
        reqs = open(sb.p("requests.log")).read().splitlines() if os.path.exists(sb.p("requests.log")) else []
        self.assertEqual(len(reqs), len(set(reqs)), "a page must never be requested twice in one run")
        self.assertLessEqual(len(reqs), 20 * 3 + 6 * 8, f"{len(reqs)} requests for 20 books")

    # ── renames keep covers ───────────────────────────────────────────────────
    def test_rename_carries_covers(self):
        sb = self.sb
        sb.xlsx(["Title", "Issue #"], [["Typo Title", 1]])
        sb.json("title_aliases.json", {"typo title": {"canonical": "Fixed Title", "source": "t"}})
        sb.json("covers.json", {"Typo Title|||#1": {"url": "u"}})
        sb.run("brb_apply_title_aliases.py", "--apply")
        cov = json.load(open(sb.p("covers.json")))
        self.assertIn("Fixed Title|||#1", cov); self.assertIn("Typo Title|||#1", cov)

    # ── performance: big workbook, write step must finish fast ────────────────
    def test_arc_decisions_fast_on_big_workbook(self):
        sb = self.sb
        H = self.ARC_H + [f"Extra {i}" for i in range(40)]
        rows = [[f"T{i % 300}", i, 1, 2020, str(i % 80 + 1), "Arc", 1, None, None, None, "Stated", "u"] + ["x"] * 40 for i in range(11000)]
        sb.xlsx(H, rows)
        sb.json("artifacts/comics-inventory/public/arc_conflicts.json",
                [{"id": "T5|||5|||6", "cv": {"name": "New Arc", "part": "1", "length": "3", "finale": "7", "url": "cv"}}])
        sb.json("home/Downloads/data-fixes-1.json", [{"title": "T5", "issue": "5", "box": "6", "problem": "arc-conflict", "kind": "solution", "value": "use-cv"}])
        t0 = time.time()
        r = sb.run("brb_apply_arc_decisions.py", "--apply")
        self.assertLess(time.time() - t0, 90, "must not hang on an 11k-row workbook")
        self.assertIn("verified", r.stdout, r.stdout + r.stderr)

    def test_no_max_column_inside_loops(self):
        bad = []
        for f in glob.glob(os.path.join(REPO, "brb_*.py")):
            for n, line in enumerate(open(f, encoding="utf-8"), 1):
                if "for c in range(1, ws.max_column" in line and " for r in " in line:
                    bad.append(f"{os.path.basename(f)}:{n}")
        self.assertFalse(bad, "ws.max_column recounts every cell per row - hoist it: " + ", ".join(bad))

    # ── CC boxes are never duplicates ─────────────────────────────────────────
    def test_cc_box_never_flagged_duplicate(self):
        sb = self.sb
        sb.xlsx(["#", "Title", "Issue #", "Volume", "Year", "Box #"],
                [[1, "Bloodhunt: Dracula", 2, 1, 2024, "5"], [2, "Dracula: Bloodhunt", 2, 1, 2024, "CC1"]])
        sb.run("brb_data_suspects.py")
        import csv
        rows = list(csv.DictReader(open(sb.p("data_suspects.csv"))))
        self.assertFalse([r for r in rows if r["box"].startswith("CC") and "Title / Volume" in r["field"]])

    # ── Bad covers: placeholders + one image on different issues (Nov 26) ────
    def test_bad_cover_detection(self):
        from brb_cover_quality import bad_cover_keys
        one = {"url": "https://cv/x/61298-captain-america-amp.jpg"}
        cov = {
            "Captain America/Iron Man|||2|||1": {"url": "https://cv/x/6373148-blank.png"},   # placeholder
            "Captain America|||137|||1": one, "Captain America|||138|||1": one,              # shared in one title
            "Thor|||17|||2": {"url": "https://f/Mighty_Thor_Vol_2_17.jpg"},                  # same book, 2 titles
            "The Mighty Thor|||17|||2": {"url": "https://f/Mighty_Thor_Vol_2_17.jpg"},
            "Totally Awesome Hulk|||23|||1": {"url": "https://cv/h23.jpg"},                  # spelling twins
            "The Totally Awesome Hulk|||#23": {"url": "https://cv/h23.jpg"},
            "Moon Knight|||1|||5": {"url": "https://f/Moon_Knight_Vol_5_1.jpg"},             # normal
        }
        bad = bad_cover_keys(cov)
        self.assertEqual(bad.get("Captain America/Iron Man|||2|||1"), "placeholder")
        self.assertEqual(bad.get("Captain America|||137|||1"), "shared")
        self.assertEqual(bad.get("Captain America|||138|||1"), "shared")
        for ok in ("Thor|||17|||2", "The Mighty Thor|||17|||2", "Totally Awesome Hulk|||23|||1",
                   "The Totally Awesome Hulk|||#23", "Moon Knight|||1|||5"):
            self.assertNotIn(ok, bad, ok)

    # ── Collected editions are never a series mapping (Nov 26, Immortal Iron Fist) ──
    def test_collection_never_used_as_series(self):
        sb = self.sb
        sb.json("series_map.json", {
            "The Immortal Iron Fist|||1": {"fandom": "Immortal Iron Fist & The Immortal Weapons Omnibus Vol 1", "wiki": "Marvel"},
            "The Mighty Thor|||2": {"fandom": "Mighty Thor Omnibus Vol 1", "wiki": "Marvel"},
            "Hawkeye|||5": {"fandom": "Hawkeye Vol 5", "wiki": "Marvel"},
            "Marvel Comics #1000|||1": {"fandom": "Marvel Comics 1000 HC Vol 1", "wiki": "Marvel", "confirmed": True}})
        r = sb.run("brb_apply_series_map.py", "--apply")
        m = json.load(open(sb.p("series_map.json")))
        self.assertNotIn("The Immortal Iron Fist|||1", m, r.stdout + r.stderr)
        self.assertNotIn("The Mighty Thor|||2", m)
        self.assertIn("Hawkeye|||5", m)                       # a real series stays
        self.assertIn("Marvel Comics #1000|||1", m)           # one YOU confirmed stays
        held = json.load(open(sb.p("artifacts/comics-inventory/public/series_held.json")))
        self.assertIn("The Immortal Iron Fist|||1", [h["key"] for h in held])

    # ── Double intake: "row": N moves just ONE of two identical rows (Nov 26) ──
    def test_fix_rows_row_pin_moves_one_twin(self):
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #", "Est. Raw Value (NM) $"],
                [["Superman", 44, 2026, 6, "101", ""], ["Superman", 44, 2026, 6, "101", ""]])
        sb.json("undo.json", [{"title": "Superman", "issue": "44", "box": "101", "year": "2026", "volume": "6",
                               "row": 2, "move_to_duplicates": "double intake"}])
        r = sb.run("brb_fix_rows.py", "undo.json", "--apply")
        self.assertEqual(len(sb.newest()), 1, r.stdout + r.stderr)

    # ── eBay --reprocess --dry-run must only count, never fetch (Nov 29) ──
    def test_ebay_reprocess_dry_run_fetches_nothing(self):
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #", "Est. Raw Value (NM) $"], [["X-Men", 1, 1991, 2, "5", "$20"]])
        sb.json("ebay_pricing_results.json", {"x-men|1": {"title": "X-Men", "issue": "1", "prices": [10, 12], "avg": 11}})
        before = open(sb.p("ebay_pricing_results.json")).read()
        r = sb.run("brb_ebay_pricing.py", "--reprocess", "--dry-run", env={"EBAY_APP_ID": "dummy"})
        self.assertIn("DRY RUN", r.stdout, r.stdout + r.stderr)
        self.assertNotIn("NO RESULTS", r.stdout)
        self.assertEqual(open(sb.p("ebay_pricing_results.json")).read(), before)

    # ── eBay write (Dec 4): report-only default, holds rises/low-confidence, resets circular NM, idempotent ──
    def test_ebay_write_reprices_and_is_idempotent(self):
        sb = self.sb
        H = ["Title", "Issue #", "Year", "Box #", "Est. Raw Value (NM) $", "eBay Median Sold $", "eBay Avg Sold $",
             "eBay Low $", "eBay High $", "eBay Comp Count", "eBay Fetched", "Writer(s)"]
        sb.xlsx(H, [["Absolute Superman", 19, 2025, "104", 90, 89.97, 69.88, 4.79, 179.95, 10, "2026-07-01", "Jason Aaron"],
                    ["Absolute Superman", 19, 1999, "5", 4, 3.0, 3.0, 3, 3, 5, "2026-07-01", "Other Volume"],
                    ["Avengers: The Children's Crusade", 4, 2011, "7", 5, 14.95, 14.95, 10, 20, 5, "2026-07-01", "Allan Heinberg"],
                    ["Thin", 1, 2020, "9", 8, 20, 20, 20, 20, 4, "2026-07-01", ""]])
        today = "2026-12-04T17:00:00"
        sb.json("ebay_pricing_results.json", {
            "Absolute Superman|||19": {"median": 7.42, "avg": 7.2, "low": 4.79, "high": 9.29, "count": 4, "fetched_at": today, "year": 2025},
            "Avengers: The Children's Crusade|||4.0": {"median": 350, "avg": 350, "low": 300, "high": 400, "count": 10, "fetched_at": today},
            "Thin|||1": {"median": 3, "avg": 3, "low": 3, "high": 3, "count": 1, "fetched_at": today},
            "Old|||1": {"median": 1, "count": 9, "fetched_at": "2026-07-01T00:00:00"},
            "Thin2|||1": {"median": 1, "count": 9, "fetched_at": "2026-12-04T16:30:00"}})
        r = sb.run("brb_ebay_write.py", "--since", "2026-12-04T16:45")
        self.assertIn("REPORT ONLY", r.stdout, r.stdout + r.stderr)
        self.assertEqual(sb.newest()[0]["eBay Median Sold $"], 89.97, "report must write nothing")
        r = sb.run("brb_ebay_write.py", "--since", "2026-12-04T16:45", "--apply")
        self.assertIn("WROTE", r.stdout, r.stdout + r.stderr)
        rows = {x["Title"]: x for x in sb.newest() if x["Writer(s)"] != "Other Volume"}
        other = [x for x in sb.newest() if x["Writer(s)"] == "Other Volume"][0]
        self.assertEqual(other["eBay Median Sold $"], 3.0, "a copy from another volume (1999 vs 2025) is never repriced")
        self.assertEqual(rows["Absolute Superman"]["eBay Median Sold $"], 7.42)
        self.assertEqual(rows["Absolute Superman"]["Est. Raw Value (NM) $"], 7, "circular NM follows the new median")
        self.assertEqual(rows["Absolute Superman"]["Writer(s)"], "Jason Aaron")
        self.assertEqual(rows["Avengers: The Children's Crusade"]["eBay Median Sold $"], 14.95, "big rise held back")
        self.assertEqual(rows["Thin"]["eBay Median Sold $"], 20, "low confidence held back")
        time.sleep(1.1)
        r = sb.run("brb_ebay_write.py", "--since", "2026-12-04T16:45", "--apply")
        self.assertIn("nothing to write", r.stdout, "second run must change 0 cells: " + r.stdout + r.stderr)

    def test_ebay_volume_repair_restores_other_volume_copies(self):
        """Dec 7: copies of another volume that got the comps' price by Title + Issue are restored / blanked."""
        sb = self.sb
        H = ["#", "Title", "Issue #", "Year", "Box #", "Est. Raw Value (NM) $", "eBay Median Sold $", "eBay Avg Sold $",
             "eBay Low $", "eBay High $", "eBay Comp Count", "eBay Fetched"]
        sb.xlsx(H, [[1, "Hulk", 1, 2008, "3", 40, 30.0, 30, 20, 40, 9, "2026-07-01"],
                    [2, "Hulk", 1, 2014, "8", 6, 5.5, 5.5, 4, 7, 6, "2026-07-01"],
                    [3, "Hulk", 1, 2022, "9", 4, None, None, None, None, None, None]], name="comics_inventory_0312_1000.xlsx")
        bad = [44.0, 44, 40, 50, 8, "2026-12-04"]
        sb.xlsx(H, [[1, "Hulk", 1, 2008, "3", 44] + bad, [2, "Hulk", 1, 2014, "8", 6] + bad,
                    [3, "Hulk", 1, 2022, "9", 4] + bad], name="comics_inventory_0512_0900.xlsx")
        import openpyxl
        f = sb.p("attached_assets", "comics_inventory_0512_0900.xlsx"); wb = openpyxl.load_workbook(f)
        wb.create_sheet("📝 Data Integrity Log").append(["0412_1830", "eBay re-price (title-checked comps)", "x"]); wb.save(f)
        sb.json("ebay_pricing_results.json", {"Hulk|||1": {"median": 44.0, "avg": 44, "low": 40, "high": 50, "count": 8,
                                                          "year": "2008", "fetched_at": "2026-12-04T17:00:00"}})
        r = sb.run("brb_ebay_volume_repair.py")
        self.assertIn("to repair: 2", r.stdout, r.stdout + r.stderr)
        r = sb.run("brb_ebay_volume_repair.py", "--apply")
        self.assertIn("WROTE", r.stdout, r.stdout + r.stderr)
        rows = {x["#"]: x for x in sb.newest()}
        self.assertEqual(rows[1]["eBay Median Sold $"], 44.0, "the comps' own volume keeps its price")
        self.assertEqual(rows[2]["eBay Median Sold $"], 5.5, "2014 copy gets its own earlier price back")
        self.assertIsNone(rows[3]["eBay Median Sold $"], "2022 copy had no price of its own - blanked")
        time.sleep(1.1)
        r = sb.run("brb_ebay_volume_repair.py", "--apply")
        self.assertIn("nothing to repair", r.stdout, r.stdout + r.stderr)

    def test_ebay_volume_reprice_counts_only_year_matched_comps(self):
        """Dec 7: a copy of another volume is priced only from listings that name ITS year."""
        sb = self.sb
        H = ["Title", "Issue #", "Year", "Box #", "Publisher", "eBay Median Sold $", "eBay Avg Sold $", "eBay Low $",
             "eBay High $", "eBay Comp Count", "eBay Fetched"]
        sb.xlsx(H, [["Hulk", 1, 2008, "3", "Marvel", 30.0, 30, 20, 40, 9, "2026-12-04"],
                    ["Hulk", 1, 2014, "8", "Marvel", 30.0, 30, 20, 40, 9, "2026-12-04"],
                    ["Hulk", 1, 2022, "9", "Marvel", 30.0, 30, 20, 40, 9, "2026-12-04"]])
        sb.json("ebay_pricing_results.json", {"Hulk|||1": {"median": 30.0, "year": "2008", "count": 9}})
        sb.json("fake_ebay.json", {
            "Hulk #1 comic 2014": [["Hulk #1 2014 Marvel NM", 6], ["Hulk #1 (2014) Waid", 5], ["Hulk 1 2014 Bagley", 7],
                                   ["Hulk #1 2008 Red Hulk", 40], ["Hulk #1 Marvel comic", 50]],
            "Hulk #1 comic 2022": [["Hulk #1 2022 Cates", 8]]})
        env = {"BRB_EBAY_FAKE": sb.p("fake_ebay.json")}
        r = sb.run("brb_ebay_volume_reprice.py", "--apply", env=env)
        self.assertIn("WROTE", r.stdout, r.stdout + r.stderr)
        rows = {x["Year"]: x for x in sb.newest()}
        self.assertEqual(rows[2014]["eBay Median Sold $"], 6, "only the 3 listings naming 2014 count")
        self.assertEqual(rows[2014]["eBay Comp Count"], 3)
        self.assertEqual(rows[2022]["eBay Median Sold $"], 30.0, "1 sale is held - price left as it is")
        self.assertEqual(rows[2008]["eBay Median Sold $"], 30.0, "the comps' own volume is not touched")
        time.sleep(1.1)
        r = sb.run("brb_ebay_volume_reprice.py", "--apply", env=env)
        self.assertIn("nothing to write", r.stdout, r.stdout + r.stderr)

    def test_ebay_volume_reprice_named_copies(self):
        """Dec 8: --copies prices a named Title|Issue|Year even when its year matches the shared comps."""
        sb = self.sb
        H = ["Title", "Issue #", "Year", "Box #", "Publisher", "eBay Median Sold $", "eBay Avg Sold $", "eBay Low $",
             "eBay High $", "eBay Comp Count", "eBay Fetched"]
        sb.xlsx(H, [["Transformers", 30, 2026, "106", "Image", 28.49, 29.7, 3.49, 85.42, 10, "2026-12-04"]])
        sb.json("ebay_pricing_results.json", {"Transformers|||30": {"median": 28.49, "year": "2026", "count": 10}})
        sb.json("fake_ebay.json", {"Transformers #30 comic 2026": [["Transformers #30 2026 Skybound Image", 5],
                                   ["Transformers 30 (2026) Image", 6], ["Transformers #30 2026 Nakayama", 7]]})
        env = {"BRB_EBAY_FAKE": sb.p("fake_ebay.json")}
        r = sb.run("brb_ebay_volume_reprice.py", "--copies", "Transformers|30|2026", "--apply", env=env)
        self.assertIn("WROTE", r.stdout, r.stdout + r.stderr)
        self.assertEqual(sb.newest()[0]["eBay Median Sold $"], 6)

    def test_ebay_titles_fit_80_and_keep_hand_edits(self):
        """Dec 8: keys/slabs/signed get an 80-char eBay title; unverified 1st apps are left out; hand edits kept."""
        sb = self.sb
        H = ["#", "Title", "Issue #", "Year", "Publisher", "Condition", "Signed?", "Signed By", "1st Appearances", "Key Issue?",
             "Key Issue — Why", "Seller Notes / Variants / Caveats", "Cover Artist", "Writer(s)", "Artist(s)", "eBay Median Sold $"]
        sb.xlsx(H, [[1, "Amazing Spider-Man", 238, 1983, "Marvel", "CGC 9.8", "NO", "", "1st Hobgoblin", "YES",
                     "1st appearance of Hobgoblin (Roderick Kingsley)", "Newsstand", "John Romita Jr.", "Roger Stern", "John Romita Jr."],
                    [2, "Absolute Flash", 3, 2024, "DC", "NM", "NO", "", "Absolute Ralph Dibny (verify)", "YES",
                     "1st appearance: Absolute Ralph Dibny (verify)", "", "Nick Robles", "Jeff Lemire", "Nick Robles"],
                    [3, "Avengers", 60, 1969, "Marvel", "CGC 6.5", "YES", "Roy Thomas", "", "YES", "Wedding", "", "John Buscema",
                     "Roy Thomas", "John Buscema"],
                    [4, "Filler", 1, 2020, "Marvel", "NM", "NO", "", "", "NO", "", "", "", "", "", 4.0],
                    [5, "Deadpool", 54, 2001, "Marvel", "NM", "NO", "", "", "NO", "", "", "", "Gail Simone", "", 55.0]])
        r = sb.run("brb_ebay_titles.py", "--apply")
        self.assertIn("WROTE", r.stdout, r.stdout + r.stderr)
        rows = {x["#"]: x for x in sb.newest()}
        t1 = rows[1]["eBay Title"]
        self.assertTrue(t1.startswith("Amazing Spider-Man #238 CGC 9.8 1st Appearance Hobgoblin"), t1)
        self.assertLessEqual(len(t1), 80)
        self.assertNotIn("Dibny", rows[2]["eBay Title"], "an unverified 1st appearance is never claimed")
        self.assertEqual(rows[3]["eBay Title"].count("Roy Thomas"), 1, "the signer is not repeated as a creator")
        self.assertIsNone(rows[4]["eBay Title"], "not a key / slab / signed book, under $15")
        self.assertTrue(rows[5]["eBay Title"].startswith("Deadpool #54 2001 Marvel"), "worth more than $15 -> titled")
        import openpyxl, glob
        from brb_apply_arcs import _fn_key
        f = max(glob.glob(sb.p("attached_assets", "comics_inventory_*.xlsx")), key=_fn_key)
        wb = openpyxl.load_workbook(f); ws = wb.active
        col = [c.value for c in ws[1]].index("eBay Title") + 1
        ws.cell(2, col).value = "MY OWN TITLE"; wb.save(f)
        time.sleep(1.1)
        r = sb.run("brb_ebay_titles.py", "--apply", "--refresh")
        self.assertIn("nothing to write", r.stdout, r.stdout + r.stderr)
        self.assertEqual({x["#"]: x for x in sb.newest()}[1]["eBay Title"], "MY OWN TITLE", "a hand-edited title is kept")

    def test_ebay_titles_sold_listing_lessons(self):
        """Dec 8 sold-listing check: keep the alias, never claim '1st Appearance print' or the book's own title, add arc names."""
        import importlib, sys as _s
        _s.path.insert(0, REPO); T = importlib.import_module("brb_ebay_titles")
        b = {"Title": "Avengers", "Issue #": "62", "Year": 1969, "Publisher": "Marvel", "Condition": "CGC 6.0", "Signed?": "NO",
             "Signed By": "", "1st Appearances": "Man-Ape (M'Baku)", "Key Issue?": "YES", "Key Issue — Why": "1st appearance of Man-Ape (M'Baku)",
             "Seller Notes / Variants / Caveats": "", "Cover Artist": "", "Writer(s)": "", "Artist(s)": ""}
        self.assertIn("1st Appearance Man-Ape M'Baku", T.title_for(b))
        self.assertNotIn("print", T.title_for({**b, "Title": "Absolute Batman", "1st Appearances": "1st print", "Key Issue — Why": "1st print"}))
        self.assertNotIn("1st Appearance", T.title_for({**b, "Title": "Marvel Premiere", "1st Appearances": "1st Marvel Premiere", "Key Issue — Why": ""}))
        self.assertIn("Days of Future Past", T.title_for({**b, "Title": "Uncanny X-Men", "1st Appearances": "", "Key Issue — Why": "",
                                                         "Story Arc": "Days of Future Past"}))

    def test_ebay_titles_1st_print_modern_only(self):
        """Dec 9 (Robert: '1st Print: yes'): 2010+ books say 1st Print unless the notes say reprint/2nd print; older never."""
        import importlib, sys as _s
        _s.path.insert(0, REPO); T = importlib.import_module("brb_ebay_titles")
        b = {"Title": "Absolute Batman", "Issue #": "1", "Year": 2024, "Publisher": "DC", "Condition": "NM", "Signed?": "NO",
             "Signed By": "", "1st Appearances": "", "Key Issue?": "YES", "Key Issue — Why": "", "Seller Notes / Variants / Caveats": "",
             "Cover Artist": "", "Writer(s)": "Scott Snyder", "Artist(s)": "Nick Dragotta"}
        self.assertIn("1st Print", T.title_for(b))
        self.assertNotIn("1st Print", T.title_for({**b, "Seller Notes / Variants / Caveats": "2nd printing"}))
        self.assertNotIn("1st Print", T.title_for({**b, "Seller Notes / Variants / Caveats": "Facsimile edition"}))
        self.assertIn("1st Print", T.title_for({**b, "Seller Notes / Variants / Caveats": "Unread 1st print"}), "1st print is not a reprint")
        self.assertNotIn("1st Print", T.title_for({**b, "Seller Notes / Variants / Caveats": "3rd print"}))
        self.assertNotIn("1st Print", T.title_for({**b, "Year": 1989}))
        long = T.title_for({**b, "Title": "Tales of Suspense: Captain America & Iron Man Commemorative", "Story Arc": "The Long Arc Name Here"})
        self.assertLessEqual(len(long), 80)
        ab = T.title_for({**b, "Signed?": "YES", "Signed By": "Scott Snyder", "Condition": "CGC 9.8", "1st Appearances": "1st appearance of The Zoo",
                          "Key Issue — Why": "1st appearance of The Zoo", "Story Arc": "The Zoo Part One Story"})
        self.assertIn("1st Print", ab, "Absolute line always keeps 1st Print")
        self.assertLessEqual(len(ab), 80)

    # ── mini-series arcs (Dec 5): only finished 2..6-issue Marvel/DC series with no arc; never ongoing ──
    def test_mini_arcs_picks_only_finished_short_series(self):
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #", "Publisher", "Story Arc"],
                [["Annihilation: Nova", 1, 2006, 1, "9", "Marvel", ""], ["Annihilation: Nova", 3, 2006, 1, "9", "Marvel", ""],
                 ["Absolute Martian Manhunter", 1, 2025, 1, "104", "DC", ""],
                 ["New Ongoing", 1, 2026, 1, "102", "Marvel", ""],
                 ["1872", 1, 2015, 1, "5", "Marvel", "Battleworld"],
                 ["Animal Man Annual", 1, 2012, 2, "9", "DC", ""], ["Animal Man Annual", 2, 2013, 2, "9", "DC", ""]])
        sb.json("mini_arc_cache.json", {
            "Marvel|Annihilation: Nova Vol 1": {"total": 4, "complete": True, "last": "2006-09-01"},
            "DC|Absolute Martian Manhunter Vol 1": {"total": 12, "complete": True},
            "Marvel|New Ongoing Vol 1": {"total": 3, "complete": True, "last": datetime.date.today().isoformat()},
            "DC|Animal Man Annual Vol 2": {"total": 2, "complete": True, "last": "2013-06-01"}})
        r = sb.run("brb_mini_arcs.py")
        rows = list(csv.DictReader(open(sb.p("mini_arcs.csv"))))
        self.assertEqual({(x["title"], x["issue"]) for x in rows}, {("Annihilation: Nova", "1"), ("Annihilation: Nova", "3")}, r.stdout + r.stderr)
        self.assertEqual(rows[0]["Arc Length"], "4"); self.assertEqual(rows[0]["Story Arc"], "Annihilation: Nova")

    # ── arc gap-fill (Dec 14): copy / sandwich / issue-number; locked books and crossovers left alone; idempotent ──
    def test_arc_gapfill_copy_sandwich_issue_number(self):
        sb = self.sb
        H = ["#", "Title", "Issue #", "Year", "Volume", "Box #", "Publisher", "Story Arc", "Arc Part", "Arc Length", "Arc Confidence", "Arc Source"]
        sb.xlsx(H, [
            [1, "Batman", 5, 2000, 1, "9", "DC", "Hush", 1, 4, "Stated", "u"],
            [2, "Batman", 5, 2000, 1, "12", "DC", "", "", "", "", ""],            # A: copy of the same book
            [3, "Batman", 5, 2016, 1, "40", "DC", "", "", "", "", ""],            # different year - not the same book
            [4, "Flash", 10, 2001, 2, "9", "DC", "Rogues", 1, 3, "Stated", "f"],
            [5, "Flash", 11, 2001, 2, "9", "DC", "", "", "", "", ""],             # D: between parts 1 and 3
            [6, "Flash", 12, 2001, 2, "9", "DC", "Rogues", 3, 3, "Stated", "f"],
            [7, "JLA", 8, 2007, 1, "9", "DC", "Lightning Saga", 1, 5, "Stated", "j"],
            [8, "JLA", 9, 2007, 1, "9", "DC", "", "", "", "", ""],                # crossover: parts don't line up
            [9, "JLA", 10, 2007, 1, "9", "DC", "Lightning Saga", 5, 5, "Stated", "j"],
            [10, "X-Men", 3, 1992, 2, "9", "Marvel", "Mutant Genesis", 3, 3, "Stated", "x"],
            [11, "X-Men", "3 Variant", 1992, 2, "9", "Marvel", "", "", "", "", ""],   # H: plain number 3
            [12, "Hulk", 1, 2008, 1, "9", "Marvel", "Red", 1, 6, "Stated", "h"],
            [77, "Hulk", 1, 2008, 1, "10", "Marvel", "", "", "", "", ""]])       # locked by a Fandom link
        sb.json("artifacts/comics-inventory/public/overrides.json", {"77": "https://marvel.fandom.com/wiki/Hulk_Vol_1_1"})
        r = sb.run("brb_arc_gapfill.py")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        plan = {(x["title"], x["issue"]): x for x in csv.DictReader(open(sb.p("arc_gapfill.csv")))}
        self.assertIn(("Flash", "11"), plan); self.assertEqual(plan[("Flash", "11")]["Arc Part"], "2")
        self.assertIn(("X-Men", "3 Variant"), plan); self.assertNotIn(("JLA", "9"), plan)
        r = sb.run("brb_apply_arcs.py", "--csv", "arc_gapfill.csv", "--fill-only", "--apply")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        got = {x["#"]: x for x in sb.newest()}
        self.assertEqual(got[2]["Story Arc"], "Hush"); self.assertFalse(got[3]["Story Arc"])
        self.assertEqual(got[5]["Story Arc"], "Rogues"); self.assertEqual(str(got[5]["Arc Part"]), "2")
        self.assertEqual(got[5]["Arc Confidence"], "Inferred (between parts)")
        self.assertFalse(got[8]["Story Arc"]); self.assertEqual(got[11]["Story Arc"], "Mutant Genesis")
        self.assertEqual(got[77]["Story Arc"], "Red", "Dec 14: a locked book still gets its BLANK arc cells (the link never writes arcs)")
        sb.run("brb_arc_gapfill.py")
        r2 = sb.run("brb_apply_arcs.py", "--csv", "arc_gapfill.csv", "--fill-only", "--apply")
        self.assertIn("nothing changed", r2.stdout, r2.stdout + r2.stderr)

    # ── Standalone label (Dec 14): one-shots + annuals with no arc; a real arc later replaces it; idempotent ──
    def test_arc_standalone_label_and_real_arc_replaces_it(self):
        sb = self.sb
        H = ["#", "Title", "Issue #", "Year", "Volume", "Box #", "Publisher", "Story Arc", "Arc Part", "Arc Length", "Arc Confidence", "Arc Source"]
        sb.xlsx(H, [
            [1, "Batman Annual", 2, 1990, 1, "9", "DC", "", "", "", "", ""],          # annual -> Standalone
            [2, "Spawn Halloween Special", 1, 2010, 1, "9", "Image", "", "", "", "", ""],   # one-shot -> Standalone
            [3, "Flash", 1, 2001, 2, "9", "DC", "", "", "", "", ""],                  # a run, not a one-shot
            [4, "Flash", 2, 2001, 2, "9", "DC", "", "", "", "", ""],
            [5, "Hulk Annual", 1, 1990, 1, "9", "Marvel", "Atlantis Attacks", 3, 14, "Stated", "h"]])   # has an arc - left alone
        r = sb.run("brb_arc_gapfill.py"); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        sa = {x["title"] for x in csv.DictReader(open(sb.p("arc_standalone.csv")))}
        self.assertEqual(sa, {"Batman Annual", "Spawn Halloween Special"})
        r = sb.run("brb_apply_arcs.py", "--csv", "arc_standalone.csv", "--fill-only", "--apply")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        got = {x["#"]: x for x in sb.newest()}
        self.assertEqual(got[1]["Story Arc"], "Standalone"); self.assertEqual(got[1]["Arc Confidence"], "Standalone (annual)")
        self.assertFalse(got[3]["Story Arc"]); self.assertEqual(got[5]["Story Arc"], "Atlantis Attacks")
        sb.run("brb_arc_gapfill.py")
        self.assertIn("nothing changed", sb.run("brb_apply_arcs.py", "--csv", "arc_standalone.csv", "--fill-only", "--apply").stdout)
        with open(sb.p("cv_arcs.csv"), "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f); w.writerow(["title", "sheet_volume", "issue", "year", "Story Arc", "Arc Part", "Arc Length",
                                           "Finale Issue #", "Crossover Event (Fandom)", "Arc Confidence", "Arc Source"])
            w.writerow(["Batman Annual", "1", "2", "1990", "Kings of Fear", "2", "3", "", "", "Stated", "cv"])
        r = sb.run("brb_apply_arcs.py", "--csv", "cv_arcs.csv", "--fill-only", "--apply")
        got = {x["#"]: x for x in sb.newest()}
        self.assertEqual(got[1]["Story Arc"], "Kings of Fear", r.stdout + r.stderr); self.assertEqual(got[1]["Arc Confidence"], "Stated")

    # ── Dec 14: Comic Vine's real arc replaces a "Mini-series (whole run)" stand-in; the same name only fills blanks ──
    def test_cv_arc_replaces_whole_run_mini_arc(self):
        sb = self.sb
        H = ["#", "Title", "Issue #", "Year", "Volume", "Box #", "Publisher", "Story Arc", "Arc Part", "Arc Length", "Arc Confidence", "Arc Source", "Crossover Event (Fandom)"]
        sb.xlsx(H, [
            [1, "A-Force", 4, 2016, 2, "9", "Marvel", "A-Force", 4, 10, "Mini-series (whole run)", "f", "Civil War II"],
            [2, "Age of Ultron", 3, 2013, 1, "9", "Marvel", "Age of Ultron", 3, 10, "Mini-series (whole run)", "f", ""],
            [3, "Batman", 1, 2016, 3, "9", "DC", "I Am Gotham", 1, 6, "Stated", "b", ""]])
        with open(sb.p("cv_arcs.csv"), "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f); w.writerow(["title", "sheet_volume", "issue", "year", "Story Arc", "Arc Part", "Arc Length",
                                           "Finale Issue #", "Crossover Event (Fandom)", "Arc Confidence", "Arc Source"])
            w.writerow(["A-Force", "2", "4", "2016", "Rage Against the Dying of the Light", "1", "4", "", "", "Stated", "cv1"])
            w.writerow(["Age of Ultron", "1", "3", "2013", "Age of Ultron", "3", "10", "10", "", "Stated", "cv2"])
            w.writerow(["Batman", "3", "1", "2016", "Gotham Knights", "1", "3", "", "", "Stated", "cv3"])
        r = sb.run("brb_apply_arcs.py", "--csv", "cv_arcs.csv", "--fill-only", "--apply")
        got = {x["#"]: x for x in sb.newest()}
        self.assertEqual(got[1]["Story Arc"], "Rage Against the Dying of the Light", r.stdout + r.stderr)
        self.assertEqual(got[1]["Arc Confidence"], "Stated"); self.assertEqual(got[1]["Crossover Event (Fandom)"], "Civil War II")
        self.assertEqual(got[2]["Story Arc"], "Age of Ultron"); self.assertEqual(got[2]["Arc Confidence"], "Mini-series (whole run)")
        self.assertEqual(got[3]["Story Arc"], "I Am Gotham", "a stated Fandom arc is never replaced")
        r2 = sb.run("brb_apply_arcs.py", "--csv", "cv_arcs.csv", "--fill-only", "--apply")
        self.assertIn("nothing changed", r2.stdout, r2.stdout + r2.stderr)

    # ── Dec 14: arcs from Fandom storyline + trade pages (cached, offline): bonus reprints and mentions rejected ──
    def test_arc_fandom_trades_from_cache(self):
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Publisher", "Story Arc", "Arc Confidence"],
                [["A-Force", 3, 2016, 2, "Marvel", "", ""], ["A-Force", 5, 2015, 1, "Marvel", "", ""],
                 ["Batman and Robin", 5, 2012, 2, "DC", "Standalone", "Standalone (one-shot)"],
                 ["52", 1, 2006, 1, "DC", "", ""], ["Deadpool", 58, 2001, 2, "Marvel", "", ""]])
        T = "A-Force TPB Vol 1 1: Hypertime"
        sb.json("arc_trades_cache.json", {
            "page|Marvel|A-Force Vol 2 3": {"wt": "| Year = 2016", "cats": []},
            "page|Marvel|A-Force Vol 1 5": {"wt": "| Year = 2015", "cats": []},
            "page|DC|Batman and Robin Vol 2 5": {"wt": "| Year = 2012", "cats": []},
            "page|DC|52 Vol 1 1": {"wt": "| Year = 2006", "cats": []},
            "bl2|Marvel|A-Force Vol 2 3": [T], "bl2|Marvel|A-Force Vol 1 5": [T],
            # Dec 14: a Marvel "Story Arc" page (Name / First / Last) names the arc like a DC storyline
            "page|Marvel|Deadpool Vol 2 58": {"wt": "| Year = 2001", "cats": []},
            "bl2|Marvel|Deadpool Vol 2 58": ["Agent of Weapon X"],
            "page|Marvel|Agent of Weapon X": {"wt": "| Name = Agent of Weapon X\n| First = Deadpool Vol 2 57\n| Last = Deadpool Vol 2 60",
                                              "cats": ["Category:Story Arcs"]},
            "bl|DC|Batman and Robin Vol 2 5": ["Batman and Robin: Born to Kill"], "bl|DC|52 Vol 1 1": ["New Teen Titans: Games"],
            f"page|Marvel|{T}": {"wt": "\n".join(f"| ReprintOf{i} = {x}" for i, x in enumerate(
                ["A-Force Vol 2 1", "A-Force Vol 2 2", "A-Force Vol 2 3", "A-Force Vol 2 4", "A-Force Vol 1 5", "A-Force Vol 1 1"], 1)), "cats": []},
            "page|DC|Batman and Robin: Born to Kill": {"wt": "| OfficialName = Born to Kill\n| First = Batman and Robin Vol 2 #1\n| Last = Batman and Robin Vol 2 #8",
                                                       "cats": ["Category:Storylines"]},
            "page|DC|New Teen Titans: Games": {"wt": "| OfficialName = [[Games]]\n| First = New Teen Titans Vol 1 #1\n| Last = New Teen Titans Vol 1 #4",
                                                "cats": ["Category:Storylines"]}})
        r = sb.run("brb_arc_fandom_trades.py")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        got = {(x["title"], x["issue"], x["sheet_volume"]): x for x in csv.DictReader(open(sb.p("arc_fandom_trades.csv")))}
        self.assertEqual(got[("A-Force", "3", "2")]["Story Arc"], "Hypertime"); self.assertEqual(got[("A-Force", "3", "2")]["Arc Part"], "3")
        self.assertNotIn(("A-Force", "5", "1"), got, "a bonus reprint in another series' trade is not its arc")
        self.assertEqual(got[("Batman and Robin", "5", "2")]["Story Arc"], "Born to Kill"); self.assertEqual(got[("Batman and Robin", "5", "2")]["Arc Length"], "8")
        self.assertNotIn(("52", "1", "1"), got, "a storyline that only mentions the issue is not its arc")
        self.assertEqual(got[("Deadpool", "58", "2")]["Story Arc"], "Agent of Weapon X")
        self.assertEqual((got[("Deadpool", "58", "2")]["Arc Part"], got[("Deadpool", "58", "2")]["Arc Length"]), ("2", "4"))

    # ── series resolve (Dec 6): wiki name found by search, title fit + #1 year must match ──
    def test_series_resolve_maps_only_fitting_same_year_pages(self):
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #", "Publisher", "Story Arc"],
                [["Spider-Man / Hulk: Fire and Brimstone", 1, 2026, 1, "102", "Marvel", ""],
                 ["Low Slain", 1, 2019, 1, "9", "Marvel", ""]])
        sb.json("mini_arc_cache.json", {"Marvel|Spider-Man / Hulk: Fire and Brimstone Vol 1": {"none": "no issue pages on the wiki"},
                                        "Marvel|Low Slain Vol 1": {"none": "no issue pages on the wiki"}})
        sb.json("series_resolve_cache.json", {
            "Marvel|Spider-Man / Hulk: Fire and Brimstone": {"Spider-Man/Hulk: Fire & Brimstone Vol 1": 2026, "Hulk Vol 7": 2026},
            "Marvel|Low Slain": {"Crime Syndicate Vol 1": 2019}})
        os.makedirs(sb.p("artifacts/comics-inventory/public"), exist_ok=True)
        r = sb.run("brb_series_resolve.py", "--apply")
        m = json.load(open(sb.p("series_map.json")))
        self.assertEqual(m.get("Spider-Man / Hulk: Fire and Brimstone|||1", {}).get("fandom"), "Spider-Man/Hulk: Fire & Brimstone Vol 1", r.stdout + r.stderr)
        self.assertNotIn("Low Slain|||1", m, "a same-year page with a different name must not map")

    # ── variant covers (Dec 6): per-copy image of the variant the notes + Cover Artist name ──
    def test_variant_covers_picks_the_named_artists_variant_per_copy(self):
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #", "Publisher", "Cover Artist", "Seller Notes / Variants / Caveats"],
                [["Fantastic Four", 3, 2025, 7, "106", "Marvel", "Skottie Young", "Skottie Young Connecting Cover"],
                 ["Fantastic Four", 3, 2025, 7, "102", "Marvel", "Humberto Ramos", ""],
                 ["Batman", 2, 2025, 4, "CC1", "DC", "David Aja", "David Aja cover"]])
        sb.json("variant_cover_cache_v3.json", {
            "Marvel|Fantastic Four Vol 7 3": [[1, "FF_7_3.jpg", "", "Humberto Ramos"], [2, "FF_7_3_Young.jpg", "Skottie Young Variant", ""]],
            "Marvel|File:FF_7_3_Young.jpg": "https://static.wikia.nocookie.net/x/FF_7_3_Young.jpg",
            "DC|Batman Vol 4 2": [[1, "B_4_2.jpg", "", "David Aja"]]})
        os.makedirs(sb.p("artifacts/comics-inventory/public"), exist_ok=True)
        r = sb.run("brb_variant_covers.py", "--apply")
        out = json.load(open(sb.p("variant_covers.json")))
        self.assertEqual(list(out), ["Fantastic Four|||3|||7|||106"], r.stdout + r.stderr)
        self.assertIn("FF_7_3_Young", out["Fantastic Four|||3|||7|||106"]["url"])
        r = sb.run("brb_variant_covers.py", "--apply")
        self.assertIn("nothing to write", r.stdout, "second run must change nothing")

    def test_variant_covers_skip_notes_copied_across_volumes_and_textless(self):
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #", "Publisher", "Cover Artist", "Seller Notes / Variants / Caveats"],
                [["Fantastic Four", 3, 2013, 4, "4", "Marvel", "Skottie Young", "Skottie Young connecting cover set #3 of 5"],
                 ["Fantastic Four", 3, 2025, 8, "106", "Marvel", "Skottie Young", "Skottie Young connecting cover set #3 of 5"]])
        sb.json("variant_cover_cache_v3.json", {
            "Marvel|Fantastic Four Vol 4 3": [[1, "a.jpg", "", "Mark Bagley"], [2, "b.jpg", "Young Variant", ""]],
            "Marvel|Fantastic Four Vol 8 3": [[1, "c.jpg", "", "Humberto Ramos"], [2, "d.jpg", "Young Variant Textless", ""], [3, "e.jpg", "Young Variant", ""]],
            "Marvel|File:e.jpg": "https://x/e.jpg", "Marvel|File:d.jpg": "https://x/d.jpg"})
        os.makedirs(sb.p("artifacts/comics-inventory/public"), exist_ok=True)
        r = sb.run("brb_variant_covers.py", "--apply")
        out = json.load(open(sb.p("variant_covers.json")))
        self.assertEqual(list(out), ["Fantastic Four|||3|||8|||106"], r.stdout + r.stderr)
        self.assertTrue(out["Fantastic Four|||3|||8|||106"]["url"].endswith("e.jpg"), "textless must lose to the normal variant")

    def test_variant_covers_match_cover_letter_and_ratio(self):
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #", "Publisher", "Cover Artist", "Seller Notes / Variants / Caveats"],
                [["Superman", 39, 2026, 6, "101", "DC", "Dan Mora", "Cover B"],
                 ["Blood Hunt", 1, 2024, 1, "75", "Marvel", "Pepe Larraz", "1:100 variant"],
                 ["Batwoman", 8, 2026, 4, "101", "DC", "", "Cover D"]])
        sb.json("variant_cover_cache_v3.json", {
            "DC|Superman Vol 6 39": [[1, "s.jpg", "", "Dan Mora"], [2, "s_c.jpg", "Cover C", ""], [3, "s_b.jpg", "Cover B", ""]],
            "Marvel|Blood Hunt Vol 1 1": [[1, "b.jpg", "", "Pepe Larraz"], [2, "b100.jpg", "1:100 Ratio Variant", ""]],
            "DC|Batwoman Vol 4 8": [[1, "w.jpg", "", ""], [2, "w2.jpg", "Variant", ""]],
            "DC|File:s_b.jpg": "https://x/s_b.jpg", "Marvel|File:b100.jpg": "https://x/b100.jpg"})
        os.makedirs(sb.p("artifacts/comics-inventory/public"), exist_ok=True)
        r = sb.run("brb_variant_covers.py", "--apply")
        out = json.load(open(sb.p("variant_covers.json")))
        self.assertEqual(out["Superman|||39|||6|||101"]["url"], "https://x/s_b.jpg", r.stdout + r.stderr)
        self.assertEqual(out["Blood Hunt|||1|||1|||75"]["url"], "https://x/b100.jpg")
        self.assertNotIn("Batwoman|||8|||4|||101", out, "an uncaptioned letter is never guessed by position")

    def test_variant_covers_dc_page_format_and_cover_letter_artist(self):
        """Dec 7: DC pages use 'Image =' for the main cover, 'Image4Text' captions and Cover3Artist1 for cover C."""
        import importlib, sys as _s
        _s.path.insert(0, REPO); V = importlib.import_module("brb_variant_covers")
        wt = ("| Image = AGA 6.jpg\n| Image2 = AGA 6 Textless.jpg\n| Image4 = AGA 6 Parel Variant.jpg\n| Image4Text = Variant\n"
              "| Image5 = AGA 6 Lee Variant.jpg \u200e\n| Image5Text = 1:25 Variant\n| Image7 =\n"
              "| CoverArtist1 = Rafael Albuquerque\n| Cover2Artist1 = Gerald Parel\n| Cover3Artist1 = InHyuk Lee\n")
        imgs = V.covers_on_page(wt)
        self.assertEqual(imgs[0][1], "AGA 6.jpg"); self.assertIn("Albuquerque", imgs[0][3])
        self.assertEqual([i[0] for i in imgs], [1, 2, 4, 5], "an empty Image7 is not a cover")
        self.assertEqual(V.letter_artists(wt), {"b": "Gerald Parel", "c": "InHyuk Lee"})
        self.assertEqual(V.note_artist("cover c (lucio parrillo variant). dc"), "parrillo")
        self.assertEqual(V.note_artist("alex ross marvel dimensions variant. features"), "ross")
        self.assertEqual(V.note_artist("cover b (card stock variant); features"), "")
        self.assertTrue(V.has_name("nakayama", "nakayma variant"))
        self.assertFalse(V.has_name("ross", "gross variant"))
        self.assertFalse(V.names_artist("young", (2, "XF_6_1_Young_Guns_Variant.jpg", "Young Guns Variant", "")),
                         "'Young Guns' is a variant programme, not a Skottie Young cover")
        self.assertTrue(V.names_artist("young", (2, "FF_8_1.jpg", "Young Connecting Variant", "")))
        self.assertTrue(V.names_artist("habachi", (2, "t.jpg", "Textless 1:25 Variant", "Hicham Habchi")))
        self.assertEqual(V.note_artist("variant cover (hicham habachi variant). ongoing"), "habachi")
        self.assertEqual(V.note_artist("cover f (stevan subić glow-in-the-dark card stock variant)"), "subić")

    def test_variant_covers_letter_by_dc_artist_and_wrong_volume_link(self):
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #", "Publisher", "Cover Artist", "Seller Notes / Variants / Caveats"],
                [["Absolute Green Arrow", 6, 2026, 1, "101", "DC", "Rafael Albuquerque", "Cover B (Gerald Parel variant)"],
                 ["Black Panther", 1, 2025, 9, "106", "Marvel", "Alex Ross", "Alex Ross variant"]])
        sb.json("variant_cover_cache_v3.json", {
            "DC|Absolute Green Arrow Vol 1 6": {"img": [[1, "a.jpg", "", "Rafael Albuquerque"], [2, "a_t.jpg", "Textless", ""],
                                                        [3, "a_parel.jpg", "Variant", ""]], "let": {"b": "Gerald Parel"}},
            "DC|File:a_parel.jpg": "https://x/a_parel.jpg",
            "Marvel|Black Panther Vol 9 1": {"img": [[1, "bp9.jpg", "", "Someone Else"]], "let": {}},
            "Marvel|Black Panther Vol 6 1": {"img": [[1, "bp6.jpg", "", "X"], [2, "bp6_ross.jpg", "Ross Variant", ""]], "let": {}},
            "Marvel|File:bp6_ross.jpg": "https://x/bp6_ross.jpg"})
        os.makedirs(sb.p("artifacts/comics-inventory/public"), exist_ok=True)
        sb.json("artifacts/comics-inventory/public/fandom_links.json", {"black panther|||1": "https://marvel.fandom.com/wiki/Black_Panther_Vol_6_1"})
        sb.json("variant_covers.json", {"Black Panther|||1|||9|||106": {"url": "https://x/bp6_ross.jpg", "page": "Black Panther Vol 6 1", "source": "fandom-variant"}})
        r = sb.run("brb_variant_covers.py", "--apply")
        out = json.load(open(sb.p("variant_covers.json")))
        self.assertEqual(out.get("Absolute Green Arrow|||6|||1|||101", {}).get("url"), "https://x/a_parel.jpg", r.stdout + r.stderr)
        self.assertNotIn("Black Panther|||1|||9|||106", out, "a cover from another volume's page must be removed")
        r = sb.run("brb_variant_covers.py", "--apply")
        self.assertIn("nothing to write", r.stdout, "second run must change nothing")

    def test_fandom_links_keyed_by_volume(self):
        """Dec 7: one title+issue in two volumes keeps two links; old exports fall back to the page's own Vol."""
        import importlib, sys as _s
        _s.path.insert(0, REPO)
        G = importlib.import_module("brb_gen_fandom_links"); V = importlib.import_module("brb_variant_covers")
        self.assertEqual(G.volume_of("Amazing Spider-Man", "https://marvel.fandom.com/wiki/Amazing_Spider-Man_Vol_7_172", "1"), "1")
        self.assertEqual(G.volume_of("Amazing Spider-Man", "https://marvel.fandom.com/wiki/Amazing_Spider-Man_Vol_7_16", ""), "7")
        self.assertEqual(G.volume_of("Age of Revelation", "https://marvel.fandom.com/wiki/Amazing_X-Men_Vol_3_1", ""), "*")
        links = {"amazing spider-man|||172|||1": "https://marvel.fandom.com/wiki/Amazing_Spider-Man_Vol_1_172",
                 "age of revelation|||1|||*": "https://marvel.fandom.com/wiki/Amazing_X-Men_Vol_3_1",
                 "avengers|||12": "https://marvel.fandom.com/wiki/Avengers_Vol_2_12"}
        self.assertIn("Vol_1_172", V.link_for(links, "Amazing Spider-Man", "172", "1"))
        self.assertIsNone(V.link_for(links, "Amazing Spider-Man", "172", "7"))
        self.assertIn("Amazing_X-Men", V.link_for(links, "Age of Revelation", "1", "1"))
        self.assertEqual(V.page_for("Avengers", "8", "12", links, {})[1], "Avengers Vol 8 12",
                         "an old two-part link to another volume is not used")

    def test_volume_clash_lets_the_year_decide(self):
        """Dec 7: a saved link to another volume is listed only when the sheet's year does NOT fit its own volume."""
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #"],
                [["Amazing Spider-Man", 172, 1977, 1, "102"],      # sheet right: Vol 1 #172 is 1977
                 ["She-Hulk", 6, 2014, 1, "22"],                    # Fandom right: Vol 3 #6 is 2014
                 ["Storm", 1, 1990, 1, "72"]])                      # fits neither
        os.makedirs(sb.p("artifacts/comics-inventory/public"), exist_ok=True)
        sb.json("artifacts/comics-inventory/public/fandom_links.json", {
            "amazing spider-man|||172": "https://marvel.fandom.com/wiki/Amazing_Spider-Man_Vol_7_172",
            "she-hulk|||6|||1": "https://marvel.fandom.com/wiki/She-Hulk_Vol_3_6",
            "storm|||1": "https://marvel.fandom.com/wiki/Storm_Vol_4_1"})
        sb.json("volume_clash_cache.json", {"Marvel|Amazing Spider-Man Vol 1 172": 1977, "Marvel|Amazing Spider-Man Vol 7 172": 2025,
                                            "Marvel|She-Hulk Vol 1 6": 2004, "Marvel|She-Hulk Vol 3 6": 2014,
                                            "Marvel|Storm Vol 1 1": 1995, "Marvel|Storm Vol 4 1": 2023})
        r = sb.run("brb_volume_clash.py")
        out = json.load(open(sb.p("artifacts/comics-inventory/public/volume_clashes.json")))
        self.assertEqual([(x["title"], x["kind"]) for x in out], [("She-Hulk", "fandom"), ("Storm", "check")], r.stdout + r.stderr)

    # ── "rows": N on a set fix corrects every copy, and only when all still hold `old` (Nov 28) ──
    def test_fix_rows_set_on_all_copies(self):
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Box #", "Whatnot Category"],
                [["Gargoyles", 1, 2022, 1, "75", "15"], ["Gargoyles", 1, 2022, 1, "75", "15"], ["Thor", 1, 2020, 6, "9", "Marvel/Modern"]])
        sb.json("c.json", [{"title": "Gargoyles", "issue": "1", "box": "75", "year": "2022", "volume": "1", "rows": 2,
                            "set": {"Whatnot Category": "Indie/Other"}, "old": {"Whatnot Category": "15"}}])
        r = sb.run("brb_fix_rows.py", "c.json", "--apply")
        self.assertEqual([x["Whatnot Category"] for x in sb.newest()], ["Indie/Other", "Indie/Other", "Marvel/Modern"], r.stdout + r.stderr)
        self.assertIn("cell changes: 0", sb.run("brb_fix_rows.py", "c.json").stdout, "second run: nothing")

    def test_dec18_repeat_offenders_retire(self):
        """Dec 18: three lines came back every run - a held series name no longer in the sheet (Low Slain, now Lois Lane),
        edit files with nothing left to apply, and wiki-comment junk 'kept as your edit' by the override."""
        sb = self.sb
        sb.xlsx(["#", "Title", "Issue #", "Year", "Volume", "Box #", "Condition"], [[1229, "Lois Lane", 2, 2019, 2, "98", "NM"]])
        sb.json("artifacts/comics-inventory/public/series_held.json",
                [{"key": "Low Slain|||1", "title": "Low Slain", "vol": "1", "fandom": "Crime Syndicate Vol 1", "wiki": "DC", "fit": 0.0},
                 {"key": "Lois Lane|||2", "title": "Lois Lane", "vol": "2", "fandom": "Superman Vol 2", "wiki": "DC", "fit": 0.0}])
        sb.json("series_map.json", {})
        r = sb.run("brb_apply_series_map.py", "--apply")
        held = {h["key"] for h in json.load(open(sb.p("artifacts/comics-inventory/public/series_held.json")))}
        self.assertEqual(held, {"Lois Lane|||2"}, r.stdout + r.stderr)
        sb.json("comic_edit_20261213011056.json", {"type": "comic-edit", "match": {"Title": "Lois Lane", "Issue": "2", "Volume": "2", "Box": "98", "Entry": "1229"},
                "delete": False, "changes": {"Condition": "NM"}})
        r = sb.run("brb_review_edits.py", "--apply")
        self.assertIn("no effective change", r.stdout, r.stdout + r.stderr)
        self.assertFalse(os.path.exists(sb.p("comic_edit_20261213011056.json")), "a file with nothing left to apply is retired")
        import brb_fandom_override as o
        self.assertTrue(o.not_an_edit("Javi Fernandez & Xermanico & Xermanico <!--Interlude -->", "Javi Fernandez & Xermanico"))
        self.assertTrue(o.not_an_edit("Scott Snyder & Jorge Jimenez & Jorge Jiménez", "Scott Snyder & Jorge Jimenez"))
        self.assertFalse(o.not_an_edit("Steve Dillon", "Carlos Pacheco"), "a real different value stays your edit")

    def test_brb_all_terminal_is_one_line_per_step(self):
        """Dec 18 (Robert): brb_all prints only passed / issues per step; the full output goes to the log."""
        import io, importlib, sys as _s
        A = importlib.import_module("brb_all")
        A._cur["n"] = None                                  # another test may have left a step open
        term, log = io.StringIO(), io.StringIO()
        old_term, old_out = A.TERM, _s.stdout
        A.TERM, _s.stdout = term, A._Tee(log)
        try:
            A.banner(3, "GCD FILL (authoritative catalog)"); print("  Rows touched:            9")
            A.banner("7g", "FANDOM LINK OVERRIDES (apply)")
            print("  books changed: 33   cells: 114   covers set: 3")
            print("  SKIP A+X / 1 / UNKNOWN: book not found (renamed before the link was saved?)  [https://x]")
            print("  SKIP B / 2 / 9: book not found (renamed before the link was saved?)  [https://y]")
            print("  SKIP Storm / 14 / 29: Fandom page not found  [https://z]")
            print("  SKIP 100-Page Giant: Supergirl / 1 / 60: book not found (renamed before the link was saved?)  [https://w]")
            A.banner(7, "YEAR FROM ON-SALE DATE"); print("HELD FOR REVIEW (gap > 5y, likely wrong-edition date): 0")
            A.banner(8, "DEPLOY"); print("  ✗  4 boxes over capacity:"); print("  ⚠ Known/accepted checks failing (not blockers): Box")
            A._finish()
        finally:
            A.TERM, _s.stdout = old_term, old_out
        out = term.getvalue().splitlines()
        self.assertTrue(out[0].startswith("✓ 3   GCD FILL") and "Rows touched: 9" in out[0], out)
        self.assertTrue(out[1].startswith("⚠ 7g") and "books changed: 33" in out[1], out)
        self.assertIn("4 links skipped: 3 book not found", out[2])
        self.assertIn("1 Fandom page not found", out[2])
        self.assertTrue(out[3].startswith("✓ 7 "), "HELD FOR REVIEW: 0 is not an issue")
        self.assertIn("known check failing (accepted, Box Day)", out[5])
        self.assertEqual(len(out), 6, "nothing else reaches the terminal")
        self.assertIn("SKIP Storm", log.getvalue(), "the full detail is in the log")

    def test_to_slab_page_sets_grade_and_stores_photo(self):
        """Dec 19 ("To slab" page): the export sets Condition to the CGC grade, saves the photo to public/slabbed/ and
        lists it in slab_photos_extra.json; the same export again writes nothing new."""
        import base64
        sb = self.sb
        sb.xlsx(["#", "Title", "Issue #", "Year", "Volume", "Box #", "Condition"], [[42, "Incredible Hulk", 181, 1974, 1, "CC10", "VF"]])
        img = "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8\xff fake jpeg").decode()
        ed = {"type": "comic-edit", "match": {"Title": "Incredible Hulk", "Issue": "181", "Volume": "1", "Box": "CC10", "Entry": "42"},
              "delete": False, "changes": {"Condition": "CGC 9.4"}, "before": {"Condition": "VF"},
              "slab": {"grade": "9.4", "label": "Universal", "year": "1974", "box": "CC10", "pages": "White", "image": img}}
        sb.json("comic_edit_20261219000001.json", ed)
        r = sb.run("brb_review_edits.py", "--apply")
        self.assertEqual(sb.newest()[0]["Condition"], "CGC 9.4", r.stdout + r.stderr)
        recs = json.load(open(sb.p("artifacts/comics-inventory/src/data/slab_photos_extra.json")))
        self.assertEqual([(x["title"], x["issue"], x["grade"], x["box"]) for x in recs], [("Incredible Hulk", "181", "9.4", "CC10")])
        self.assertTrue(os.path.exists(sb.p("artifacts/comics-inventory/public/slabbed", recs[0]["file"])))
        sb.json("comic_edit_20261219000002.json", ed)
        r = sb.run("brb_review_edits.py", "--apply")
        self.assertIn("no effective change", r.stdout, r.stdout + r.stderr)
        self.assertEqual(len(json.load(open(sb.p("artifacts/comics-inventory/src/data/slab_photos_extra.json")))), 1)

    def test_box_day_ticks_go_to_box_day_md_once(self):
        """Dec 19: a book ticked 'Box Day' on Fast covers lands in BOX_DAY.md once - a second run adds nothing."""
        sb = self.sb
        open(sb.p("BOX_DAY.md"), "w").write("# Box Day\n\n## 1 · Something\n- x\n\n## Done\n- old\n")
        sb.json("home/Downloads/data-fixes-2026-12-19.json", [{"id": "Godzilla Destroys the Marvel Universe|||8|||75", "title": "Godzilla Destroys the Marvel Universe",
                "issue": "8", "box": "75", "vol": "1", "year": "2025", "problem": "box-day", "kind": "solution",
                "value": "box-day: no Fandom page matches - read the indicia (Fast covers)", "at": "2026-12-19T10:00:00Z"}])
        r = sb.run("brb_box_day.py", "--apply")
        md = open(sb.p("BOX_DAY.md")).read()
        self.assertIn("**Godzilla Destroys the Marvel Universe #8** (Vol 1, 2025) — box 75", md, r.stdout + r.stderr)
        self.assertLess(md.index("Godzilla"), md.index("## Done"), "listed before Done")
        sb.run("brb_box_day.py", "--apply")
        self.assertEqual(open(sb.p("BOX_DAY.md")).read(), md, "second run adds nothing")

    def test_pasted_cover_links_made_loadable(self):
        """Dec 19: pasted links that never load as a cover - /revision/ forms, wiki PAGE links, MediaWiki thumbs."""
        import brb_apply_fandom_pages as A
        c = A.clean_image_url
        self.assertEqual(c("https://static.wikia.nocookie.net/memoryalpha/images/a/a6/X.jpg/revision/latest?cb=1&path-prefix=en"),
                         "https://static.wikia.nocookie.net/memoryalpha/en/images/a/a6/X.jpg")
        self.assertEqual(c("https://static.wikia.nocookie.net/gijoe/images/9/99/G.jpg/revision/latest/scale-to-width-down/536?cb=2"),
                         "https://static.wikia.nocookie.net/gijoe/images/9/99/G.jpg")
        self.assertEqual(c("https://tfwiki.net/mediawiki/images2/thumb/0/06/M.jpg/230px-M.jpg"), "https://tfwiki.net/mediawiki/images2/0/06/M.jpg")
        self.assertEqual(c("https://cdn.imagecomics.com/a/b.jpg"), "https://cdn.imagecomics.com/a/b.jpg")
        seen = []
        f = lambda u: (seen.append(u), {"query": {"pages": [{"imageinfo": [{"url": "https://static.wikia.nocookie.net/t/images/1/1a/S.jpg/revision/latest"}]}]}})[1]
        self.assertEqual(c("https://thundercats.fandom.com/wiki/SilverHawks_Issue_01?file=S_1.jpg", fetch=f), "https://static.wikia.nocookie.net/t/images/1/1a/S.jpg")
        self.assertIn("titles=File%3AS+1.jpg", seen[0])
        self.assertEqual(c("https://memory-alpha.fandom.com/wiki/Nothing", fetch=lambda u: {"query": {"pages": [{}]}}), "", "a page with no image is skipped")
        self.assertEqual(c("https://www.ign.com/articles/x", fetch=lambda u: '<meta property="og:image" content="https://assets1.ignimgs.com/ign/red-dpad.jpg">'),
                         "", "a news site's logo is not a cover")
        self.assertEqual(c("https://www.darkhorse.com/comics/25-297/m/", fetch=lambda u: '<meta property="og:image" content="https://images.darkhorse.com/covers/600/25/25297.jpg">'),
                         "https://images.darkhorse.com/covers/600/25/25297.jpg")
        # Dec 20: a Shopify store on its own domain (Mages Comics) serves images from /cdn/shop/, not cdn.shopify.com
        self.assertEqual(c("https://shop.magescomics.com/products/terminal-1-cover-c", fetch=lambda u: '<meta property="og:image" content="//shop.magescomics.com/cdn/shop/files/terminal-1-c.jpg?v=1">'),
                         "https://shop.magescomics.com/cdn/shop/files/terminal-1-c.jpg?v=1")

    def test_grade_comps_reads_grades_and_finds_low_grade_spares(self):
        """Dec 20 (option A): low-grade spares priced from eBay sold copies near their own grade."""
        import pandas as pd, brb_grade_comps as G, brb_ebay_pricing as E
        lg = G.listing_grade
        self.assertEqual([lg("Catwoman #51 VG 4.0 DC 2006"), lg("Catwoman 51 VG/FN"), lg("Catwoman #51 Good copy"),
                          lg("Catwoman #51 FN+"), lg("Catwoman #51 NM-"), lg("Catwoman #51 2006 DC Comics")], [4.0, 5.0, 2.0, 6.5, 9.2, None])
        self.assertEqual(lg("Earth 2 #1.5 comic"), None, "an issue number like #1.5 is not a grade")
        self.assertEqual([G.copy_grade("VG/Fine (5.0)"), G.copy_grade("Good"), G.copy_grade(""), G.copy_grade("Rough cover"), G.copy_grade("NM")],
                         [5.0, 2.0, 2.0, 2.0, 9.2])
        df = pd.DataFrame([
            {"#": 1, "Title": "Catwoman", "Issue #": 51, "Volume": 3, "Year": 2006, "Box #": "44", "Condition": "NM", "Signed?": "NO", "Signed By": "", "Est. Raw Value (NM) $": 175},
            {"#": 2, "Title": "Catwoman", "Issue #": 51, "Volume": 3, "Year": 2006, "Box #": "45", "Condition": "VG/Fine (5.0)", "Signed?": "NO", "Signed By": "", "Est. Raw Value (NM) $": 175},
            {"#": 3, "Title": "Catwoman", "Issue #": 51, "Volume": 3, "Year": 2006, "Box #": "CC1", "Condition": "Good", "Signed?": "NO", "Signed By": "", "Est. Raw Value (NM) $": 175},
            {"#": 4, "Title": "Cheap", "Issue #": 1, "Volume": 1, "Year": 2020, "Box #": "1", "Condition": "Good", "Signed?": "NO", "Signed By": "", "Est. Raw Value (NM) $": 3},
            {"#": 5, "Title": "Cheap", "Issue #": 1, "Volume": 1, "Year": 2020, "Box #": "1", "Condition": "Good", "Signed?": "NO", "Signed By": "", "Est. Raw Value (NM) $": 3}])
        sp = G.spares(df)
        self.assertEqual([(x["title"], x["box"], x["grade"]) for x in sp], [("Catwoman", "45", 5.0)], "CC box never a spare; under $8 at NM left out")
        # the VG/Fine bug in the old pricing: a mid-grade copy is no longer priced as VF
        row = pd.Series({"Est. Raw Value (NM) $": 100, "Est. Raw Value (VF) $": 80, "Condition": "VG/Fine (5.0)"})
        self.assertNotEqual(E.condition_adjusted_value(row), 80)
        self.assertEqual(E.condition_adjusted_value(pd.Series({"Est. Raw Value (NM) $": 100, "Est. Raw Value (VF) $": 75, "Condition": "VF"})), 75)
        # A -> C -> B chain + the >$5 re-check
        self.assertEqual(G.targets(df, spares_only=True)[0]["row"], 1, "spares carry their sheet row")
        b = {"title": "Catwoman", "issue": "51", "year": "2006", "grade": 5.0, "nm": 175}
        c = lambda g, p: {"grade": g, "price": p, "title": f"Catwoman #51 {g} DC 2006"}
        near = {"comps": [c(5.0, 40), c(4.5, 44), c(5.5, 42), c(9.4, 170), {"grade": 5.0, "price": 300, "title": "Catwoman #51 Variant 2006"}]}
        val, basis, comps, d, flag = G.value_copy(b, 87.5, near, None)
        self.assertTrue(basis.startswith("A") and len(comps) == 3 and val == 42 and d == -45.5 and flag, (val, basis, len(comps), d))
        self.assertTrue(G.value_copy(b, 87.5, None, None)[1].startswith("waiting"), "not looked up yet = no guess")
        tab = ("Test table", {2.0: 0.25, 5.0: 0.4})
        val, basis, _, d, flag = G.value_copy(b, 87.5, {"comps": []}, tab)
        self.assertEqual((val, basis[0]), (70.0, "C"))
        self.assertEqual(G.value_copy(b, 87.5, {"comps": [c(5.0, 40)]}, None)[:2], (87.5, "B pipeline ratio (estimate)"),
                         "1 near sale is not enough; no table = B")
        self.assertFalse(G.value_copy(b, 40, near, None)[4], "a $2 move is not a re-check")
        # Dec 20 real run: wrong series / variants / lots / no year were priced as the book
        ok = G.series_ok
        for t, ti, i, y, want in [
                ("51003: MARVEL SECRET WARS II #8 VG Grade", "Secret Wars", "8", "1984", False),
                ("Spider-Man 2099 #6 - CVR A (FN) 2016", "Spider-Man", "6", "2016", False),
                ("Captain America Comics #1 (2nd) FN; Marvel 2011", "Captain America", "1", "2011", False),
                ("[Archie] Mega Man #42 - Very Good 2011", "Hulk", "42", "2011", False),
                ("Winter Soldier #1C FN; Marvel | Lee Bermejo B&W Variant 2012", "Winter Soldier", "1", "2012", False),
                ("Uncanny X-Men #141 & 142 FN 5 1st Apps 1981", "Uncanny X-Men", "141", "1980", False),
                ("Thor #9 FN Stock Image", "Thor", "9", "2008", False),
                ("Captain America #14 FN 6.0 1960", "Captain America", "14", "2006", False),
                ("Flash (2nd Series) #197 FN; DC | Geoff Johns Zoom 2003", "The Flash", "197", "2003", True),
                ("Black Panther (2005) #   2 (6.0-FN) 1st", "Black Panther", "2", "2005", True),
                ("Thor (Vol. 3) #9 FN; Marvel 2008", "Thor", "9", "2008", True),
                ("Hulk #42A FN 2011 Stock Image", "Hulk", "42", "2011", True),
                ("Superman Batman #8 (2004 DC Comics) FN+", "Superman/Batman", "8", "2004", True),
                ("UNCANNY X-MEN #141 1981 FN Marvel Comics Newsstand", "Uncanny X-Men", "141", "1980", True)]:
            self.assertEqual(ok(t, ti, i, y), want, t)
        b3 = {"title": "Black Panther", "issue": "2", "year": "2005", "grade": 5.0, "nm": 30}
        two = {"comps": [{"grade": 6.0, "price": 20, "title": "Black Panther #2 FN 2005"}, {"grade": 6.0, "price": 36, "title": "Black Panther #2 FN 2005"}]}
        self.assertTrue(G.value_copy(b3, 3.75, two, None)[1].startswith("B"), "2 sales is not enough (MIN_SALES 3)")

    def test_review_edits_never_undo_a_newer_fix(self):
        """Dec 9: an Edit Comic export made BEFORE a fix list ran blanked Scarlett #1's corrected Year. A field whose
        sheet value changed since the edit (export 'before') is skipped; other fields still apply."""
        sb = self.sb
        sb.xlsx(["#", "Title", "Issue #", "Year", "Volume", "Box #", "Condition", "Publication Date"],
                [[4862, "Scarlett", 1, 2024, 1, "66", "Good", "2024-06-05"]])
        sb.json("comic_edit_20261209015619.json", {"type": "comic-edit", "match": {"Title": "Scarlett", "Issue": "1", "Volume": "1", "Box": "66", "Entry": "4862"},
                "delete": False, "changes": {"Year": "", "Pub_Date": "", "Condition": "NM"},
                "before": {"Year": "1993", "Pub_Date": "1993-01-00", "Condition": "Good"}})
        r = sb.run("brb_review_edits.py", "--apply")
        row = sb.newest()[0]
        self.assertEqual(str(row["Year"]), "2024", r.stdout + r.stderr)
        self.assertEqual(str(row["Publication Date"]), "2024-06-05")
        self.assertEqual(row["Condition"], "NM", "fields that did not change since the edit still apply")
        self.assertIn("newer data kept", r.stdout)

    def test_linkcheck_throttle_is_not_dead(self):
        """Dec 9: 7,310 'dead' covers were the CDN throttling the checker. Only 404/410 is dead."""
        import importlib, sys as _s, urllib.error, urllib.request
        _s.path.insert(0, REPO); L = importlib.import_module("brb_cover_linkcheck")
        real = urllib.request.urlopen
        try:
            for code, want in ((429, L.UNKNOWN), (403, L.UNKNOWN), (503, L.UNKNOWN), (404, L.DEAD), (410, L.DEAD)):
                def boom(req, timeout=20, c=code):
                    raise urllib.error.HTTPError(req.full_url, c, "x", {}, None)
                urllib.request.urlopen = boom
                self.assertEqual(L.status("https://static.wikia.nocookie.net/x.jpg"), want, code)
            self.assertTrue(L.alive("https://static.wikia.nocookie.net/x.jpg") is False)   # 410 from the last loop
        finally:
            urllib.request.urlopen = real

    def test_linkcheck_time_cap_stops_and_resumes(self):
        """Dec 12: throttling stretched the overnight dead-link check to ~20 h. --max-minutes stops cleanly with
        the report written; --resume starts the next run where it stopped; a finished pass resets to the top."""
        sb = self.sb
        sb.json("covers.json", {f"K{i}": "" for i in range(10)})     # blank urls = alive, no network
        r = sb.run("brb_cover_linkcheck.py", "--delay", "0.2", "--max-minutes", "0.005", "--resume")   # 0.3 s cap
        self.assertIn("TIME CAP", r.stdout, r.stdout + r.stderr)
        self.assertTrue(os.path.exists(sb.p("cover_deadlinks.csv")), "report still written when capped")
        stop = int(open(sb.p("cover_linkcheck_resume.txt")).read())
        self.assertTrue(0 < stop < 10, stop)
        r = sb.run("brb_cover_linkcheck.py", "--delay", "0", "--resume")
        self.assertIn(f"from index {stop}", r.stdout, r.stdout + r.stderr)
        self.assertEqual(open(sb.p("cover_linkcheck_resume.txt")).read(), "0", "a finished pass starts from the top next time")

    def test_fandom_override_empty_field_never_reads_next_line(self):
        """Dec 16: '| CoverArtist3 =' (empty) swallowed the next line -> 'Joelle Jones & | CoverArtist3 ='."""
        import brb_fandom_override as o
        wt = ("| Image1_Artist1 = Joelle Jones\n| Image1_Artist2 =\n| CoverArtist3 =\n| Writer1_1 = Amanda Conner\n"
              "| Writer1_2 =\n| Synopsis4 = x\n")
        self.assertEqual(o.people(wt, "Image1_Artist"), "Joelle Jones")
        self.assertEqual(o.people(wt, "CoverArtist"), "")
        self.assertEqual(o.people(wt, "Writer"), "Amanda Conner")
        self.assertEqual(o.identity("Fantastic Four Vol 1 1: Imaginauts"), ("Fantastic Four: Imaginauts", "1", "1"))

    def test_fandom_override_file_param_picks_the_variant_cover(self):
        """Dec 17: a pasted '...?file=<variant>.jpg' must set THAT cover - the override (runs last) used Image1."""
        import tempfile, brb_fandom_override as o
        fx = {"Marvel|Amazing Spider-Man Vol 7 1005": "| Year = 2027\n| Image1 = Amazing Spider-Man Vol 7 1005.jpg\n",
              "Marvel|File:Amazing Spider-Man Vol 7 1005.jpg": "https://x/a.jpg",
              "Marvel|File:Amazing Spider-Man Vol 7 1005 Color Block Black Variant.jpg": "https://x/variant.jpg"}
        fp = os.path.join(tempfile.mkdtemp(), "fx.json"); json.dump(fx, open(fp, "w"))
        old = os.environ.get("BRB_FANDOM_FIXTURE"); os.environ["BRB_FANDOM_FIXTURE"] = fp
        try:
            fd, u = o.Fandom(), "https://marvel.fandom.com/wiki/Amazing_Spider-Man_Vol_7_1005"
            v = o.target_for(fd, u + "?file=Amazing_Spider-Man_Vol_7_1005_Color_Block_Black_Variant.jpg", "1005", "Amazing Spider-Man", "2026")
            self.assertEqual(v["cover"], "https://x/variant.jpg")
            self.assertEqual(o.target_for(fd, u, "1005", "Amazing Spider-Man", "2026")["cover"], "https://x/a.jpg")
            self.assertEqual(o.target_for(fd, u + "?file=Missing.jpg", "1005", "Amazing Spider-Man", "2026")["cover"], "https://x/a.jpg")
        finally:
            if old is None: os.environ.pop("BRB_FANDOM_FIXTURE", None)
            else: os.environ["BRB_FANDOM_FIXTURE"] = old

    def test_fandom_override_owns_the_book(self):
        """Dec 13 (Robert): a pasted Fandom link overrides the book - title/year/dates/creators/cover set, eBay + arcs
        reset, old values in the Overrides tab, entry in overrides.json; a second run changes nothing."""
        import openpyxl
        sb = self.sb
        sb.xlsx(["#", "Title", "Issue #", "Year", "Volume", "Box #", "Publisher", "Writer(s)", "Artist(s)", "Cover Artist",
                 "Publication Date", "eBay Median Sold $", "Story Arc", "Key Issue?", "Key Issue — Why", "1st Appearances",
                 "Content / Solicitation Notes", "Whatnot Story Pitch"],
                [[13700, "100-Page Giant: Supergirl", 1, 2019, 1, "60", "DC", "Various", "Various", "", "2019-10-02", 12.5, "Old Arc",
                  "NO", "", "", "Walmart anthology", "A Walmart giant"],
                 [5, "Batman", 1, 2016, 3, "60", "DC", "Tom King", "David Finch", "", "2016-06-15", 4.0, "", "", "", "", "", ""]])
        sb.json("covers.json", {})
        sb.json("home/Downloads/data-fixes-2026-12-13.json", [{
            "id": "100-Page Giant: Supergirl|||1|||60", "title": "100-Page Giant: Supergirl", "issue": "1", "box": "60",
            "problem": "no-cover", "kind": "fandom", "at": "2026-12-13T00:33:17Z", "year": "2019", "vol": "1",
            "value": "https://dc.fandom.com/wiki/Batwoman/Supergirl:_World%27s_Finest_Giant_Vol_1_1"}])
        sb.json("fx.json", {
            "DC|Batwoman/Supergirl: World's Finest Giant Vol 1 1":
                "| Image1 = BSG 1.jpg\n| Image1_Artist1 = Amanda Conner\n| ReleaseDate = December 11, 2019\n| Month = 2\n"
                "| Year = 2020\n| Writer1_1 = Margaret Stohl\n| Penciler1_1 = Laura Braga\n| Writer2_1 = Tom King\n"
                "| StoryTitle1 = World's Finest\n| Solicit = Batwoman and Supergirl team up. More text here.\n"
                "| Featured1 =\n* {{a|[[Kate Kane (Prime Earth)|Batwoman]]}}\n| Antagonists1 =\n* {{a|[[Bob (Earth)|Bob the Villain]]}} {{1st}}\n"
                "| Locations1 =\n* Gotham City {{1st}}\n",
            "DC|File:BSG 1.jpg": "https://img.example/bsg1.jpg"})
        env = {"BRB_FANDOM_FIXTURE": sb.p("fx.json")}
        r = sb.run("brb_fandom_override.py", "--apply", env=env)
        rows = {row["#"]: row for row in sb.newest()}
        b = rows[13700]
        self.assertEqual((b["Title"], str(b["Year"]), b["Writer(s)"], b["Artist(s)"], b["Cover Artist"], b["Publication Date"],
                          b["On Sale Date"], b["eBay Median Sold $"], b["Story Arc"]),
                         ("Batwoman/Supergirl: World's Finest Giant", "2020", "Margaret Stohl & Tom King", "Laura Braga", "Amanda Conner",
                          "2020-02-00", "2019-12-11", None, None), r.stdout + r.stderr)
        self.assertEqual(rows[5]["Title"], "Batman", "other books untouched")
        self.assertEqual((b["Key Issue?"], b["1st Appearances"], b["Content / Solicitation Notes"]),
                         ("YES", "Bob the Villain", "Batwoman and Supergirl team up. More text here."), "notes rebuilt from the page")
        self.assertIn('"World\'s Finest"', b["Whatnot Story Pitch"])
        from brb_apply_arcs import _fn_key
        f = max(glob.glob(sb.p("attached_assets", "comics_inventory_*.xlsx")), key=_fn_key)
        log = list(openpyxl.load_workbook(f)["Overrides"].iter_rows(values_only=True))
        self.assertIn(("Title", "100-Page Giant: Supergirl", "Batwoman/Supergirl: World's Finest Giant"),
                      [(x[4], x[5], x[6]) for x in log[1:]])
        self.assertEqual(json.load(open(sb.p("artifacts/comics-inventory/public/overrides.json"))),
                         {"13700": "https://dc.fandom.com/wiki/Batwoman/Supergirl:_World%27s_Finest_Giant_Vol_1_1"})
        self.assertEqual(json.load(open(sb.p("covers.json")))["Batwoman/Supergirl: World's Finest Giant|||1|||1"]["url"],
                         "https://img.example/bsg1.jpg")
        self.assertEqual(json.load(open(sb.p("override_refresh.json"))), ["13700"], "re-identified book queued for eBay re-pricing")
        r = sb.run("brb_fandom_override.py", "--apply", env=env)     # renamed book is found by entry # -> 0 changes
        self.assertIn("nothing to change", r.stdout, r.stdout + r.stderr)
        # one-click revert from the "Now fixed for good!" page: old values back, unlocked, link not re-applied
        sb.json("home/Downloads/data-fixes-revert-1.json", [{"id": "13700|||revert", "problem": "override-revert", "kind": "solution",
                                                             "value": "revert", "entry": "13700", "at": "2026-12-14T00:00:00Z"}])
        r = sb.run("brb_fandom_override.py", "--apply", env=env)
        b = {row["#"]: row for row in sb.newest()}[13700]
        self.assertEqual((b["Title"], str(b["Year"]), b["Writer(s)"]), ("100-Page Giant: Supergirl", "2019", "Various"), r.stdout + r.stderr)
        self.assertNotIn("13700", json.load(open(sb.p("artifacts/comics-inventory/public/overrides.json"))))
        r = sb.run("brb_fandom_override.py", "--apply", env=env)
        self.assertEqual({row["#"]: row for row in sb.newest()}[13700]["Title"], "100-Page Giant: Supergirl", "stays reverted")

    def test_fandom_override_cover_goes_under_the_sheet_title(self):
        """Dec 19: the cover was keyed by Fandom's title even when the sheet kept its own, so the app never found it."""
        sb = self.sb
        sb.xlsx(["#", "Title", "Issue #", "Year", "Volume", "Box #", "Publisher", "Writer(s)", "Artist(s)", "Cover Artist", "Publication Date"],
                [[5, "A+X", 1, 2012, 1, "9", "Marvel", "Jeph Loeb", "Dale Keown", "", ""]])
        sb.json("covers.json", {})
        sb.json("home/Downloads/data-fixes-1.json", [{"id": "A+X|||1|||9", "title": "A+X", "issue": "1", "box": "9", "entry": "5",
                "problem": "no-cover", "kind": "fandom", "at": "2026-12-19T00:00:00Z", "value": "https://marvel.fandom.com/wiki/A_%2B_X_Vol_1_1"}])
        sb.json("fx.json", {"Marvel|A + X Vol 1 1": "| Year = 2012\n| Image1 = AX 1.jpg\n| Writer1_1 = Jeph Loeb\n",
                            "Marvel|File:AX 1.jpg": "https://img.example/ax1.jpg"})
        r = sb.run("brb_fandom_override.py", "--apply", env={"BRB_FANDOM_FIXTURE": sb.p("fx.json")})
        self.assertEqual(sb.newest()[0]["Title"], "A+X", r.stdout + r.stderr)
        cov = json.load(open(sb.p("covers.json")))
        self.assertEqual(cov.get("A+X|||1|||1", {}).get("url"), "https://img.example/ax1.jpg", cov)

    def test_override_locks_a_book_with_no_entry_number(self):
        """Dec 19: Batgirl #1 etc. had no entry #, so the lock missed them: GCD re-added names, the override removed them,
        every run. The override now records them by Title|||Issue|||Box and brb_lock honours that."""
        import openpyxl, importlib
        sb = self.sb
        sb.xlsx(["#", "Title", "Issue #", "Year", "Volume", "Box #", "Publisher", "Writer(s)", "Artist(s)", "Cover Artist", "Publication Date"],
                [[None, "Batgirl", 1, 2025, 6, "101", "DC", "Tate Brombal & Steve Orlando", "Takeshi Miyazawa", "", ""]])
        sb.json("covers.json", {})
        sb.json("home/Downloads/data-fixes-1.json", [{"id": "Batgirl|||1|||101", "title": "Batgirl", "issue": "1", "box": "101",
                "problem": "edit-page", "kind": "fandom", "at": "2026-12-19T00:00:00Z", "value": "https://dc.fandom.com/wiki/Batgirl_Vol_6_1"}])
        sb.json("fx.json", {"DC|Batgirl Vol 6 1": "| Year = 2025\n| Writer1_1 = Tate Brombal\n| Penciler1_1 = Takeshi Miyazawa\n"})
        r = sb.run("brb_fandom_override.py", "--apply", env={"BRB_FANDOM_FIXTURE": sb.p("fx.json")})
        self.assertEqual(json.load(open(sb.p("override_rowkeys.json"))), ["batgirl|||1|||101"], r.stdout + r.stderr)
        L = importlib.import_module("brb_lock")
        old = (L.ROOT, L._locks, L._rowkeys, dict(L._cols))
        try:
            L.ROOT, L._locks, L._rowkeys = sb.dir, set(), None
            L.PATH = os.path.join(sb.dir, "nope.json")
            ws = openpyxl.Workbook().active
            for row in (["#", "Title", "Issue #", "Box #"], [None, "Batgirl", 1, "101"], [None, "Batgirl", 2, "101"], [7, "Batgirl", 1, "101"]):
                ws.append(row)
            self.assertEqual([L.row_locked(ws, r) for r in (2, 3, 4)], [True, False, False])
        finally:
            L.ROOT, L._locks, L._rowkeys = old[0], old[1], old[2]; L._cols.clear(); L._cols.update(old[3])
            L.PATH = os.path.join(L.ROOT, "artifacts/comics-inventory/public/overrides.json")

    def test_fandom_override_fixes_every_identical_copy_with_no_entry(self):
        """Dec 20: 3x Aquaman #1 (2025) in UNKNOWN, no entry #s, share one Data Fix id - only the first copy was ever
        fixed, so the other two re-flagged and Robert pasted the same link again and again. All three get it now."""
        import openpyxl
        sb = self.sb
        U = "UNKNOWN — needs physical reassignment"
        sb.xlsx(["#", "Title", "Issue #", "Year", "Volume", "Box #", "Publisher", "Writer(s)", "Artist(s)", "Cover Artist", "Publication Date"],
                [[None, "Aquaman", 1, 2025, 9, U, "DC", "Jeremy Adams", "John Timms", "John Timms", "2025-03-00"],
                 [None, "Aquaman", 1, 2025, 9, U, "DC", "", "", "", "2026-12-14"],
                 [None, "Aquaman", 1, 2025, 9, U, "DC", "", "", "", "2026-12-14"],
                 [837, "Aquaman", 1, 2025, 9, "105", "DC", "Jeremy Adams", "John Timms", "John Timms", "2025-03-00"]])
        sb.json("covers.json", {})
        sb.json("home/Downloads/data-fixes-1.json", [{"id": f"Aquaman|||1|||{U}", "title": "Aquaman", "issue": "1", "box": U,
                "problem": "edit-page", "kind": "fandom", "at": "2026-12-20T00:00:00Z", "value": "https://dc.fandom.com/wiki/Aquaman_Vol_9_1"}])
        sb.json("fx.json", {"DC|Aquaman Vol 9 1": "| Year = 2025\n| Month = 03\n| Writer1_1 = Jeremy Adams\n| Penciler1_1 = John Timms\n| CoverArtist1 = John Timms\n"})
        r = sb.run("brb_fandom_override.py", "--apply", env={"BRB_FANDOM_FIXTURE": sb.p("fx.json")})
        rows = sb.newest()
        self.assertEqual([x["Writer(s)"] for x in rows[:3]], ["Jeremy Adams"] * 3, r.stdout + r.stderr)
        self.assertEqual(rows[3]["#"], 837)

    def test_fandom_override_skips_a_held_link(self):
        """Dec 20: Robert held two FF links (modern variants that the links would turn into 1962 / 1996 originals)."""
        sb = self.sb
        sb.xlsx(["#", "Title", "Issue #", "Year", "Volume", "Box #", "Publisher", "Writer(s)", "Artist(s)", "Cover Artist", "Publication Date"],
                [[264, "Fantastic Four", 5, 2025, 7, "106", "Marvel", "Ryan North", "", "", "2025-03-00"]])
        sb.json("covers.json", {})
        link = "https://marvel.fandom.com/wiki/Fantastic_Four_Vol_1_5"
        sb.json("home/Downloads/data-fixes-1.json", [{"id": "Fantastic Four|||5|||106", "title": "Fantastic Four", "issue": "5", "box": "106",
                "entry": "264", "problem": "likely-variant", "kind": "fandom", "at": "2026-12-20T22:37:00Z", "value": link}])
        sb.json("override_holds.json", [{"entry": "264", "link": link, "why": "hold"}])
        sb.json("fx.json", {"Marvel|Fantastic Four Vol 1 5": "| Year = 1962\n| Writer1_1 = Stan Lee\n| Penciler1_1 = Jack Kirby\n"})
        r = sb.run("brb_fandom_override.py", "--apply", env={"BRB_FANDOM_FIXTURE": sb.p("fx.json")})
        row = sb.newest()[0]
        self.assertEqual((row["Year"], row["Writer(s)"]), (2025, "Ryan North"), r.stdout + r.stderr)

    def test_git_sync_keeps_this_runs_override_lists(self):
        """Dec 20: origin moved mid-run (a cloud push), brb.py's sync ran `git checkout` on every generated file and
        threw away that run's overrides / Box Day ticks. Run-made files now survive the sync."""
        import importlib, subprocess, tempfile
        B = importlib.import_module("brb")
        d = tempfile.mkdtemp()
        g = lambda *a: subprocess.run(["git", *a], cwd=d, capture_output=True, check=True)
        g("init", "-q"); g("config", "user.email", "t@t"); g("config", "user.name", "t")
        rel = "artifacts/comics-inventory/public/overrides.json"
        os.makedirs(os.path.join(d, os.path.dirname(rel)))
        open(os.path.join(d, rel), "w").write('{"1": "old"}'); g("add", "."); g("commit", "-qm", "x")
        open(os.path.join(d, rel), "w").write('{"1": "old", "264": "new"}')
        old = B.ROOT
        try:
            B.ROOT = d
            saved = B._save_run_outputs([rel])
            g("checkout", "--", rel)
            B._restore_run_outputs(saved)
        finally:
            B.ROOT = old
        self.assertEqual(json.load(open(os.path.join(d, rel))), {"1": "old", "264": "new"})

    def test_git_sync_merges_variant_covers_instead_of_wedging(self):
        """Dec 31: brb_variant_covers --apply edited variant_covers.json while Claude pushed 10 Aja pins to it; the
        sync's stash pop clashed, left the file UNMERGED, `git commit` refused and the run deployed nothing. Now the
        run's edits are 3-way merged onto origin's and no unmerged file is left."""
        import importlib, subprocess, tempfile
        B = importlib.import_module("brb")
        base = tempfile.mkdtemp(); o, d = os.path.join(base, "o.git"), os.path.join(base, "w")
        run = lambda cwd, *a: subprocess.run(["git", "-c", "user.email=t@t", "-c", "user.name=t", *a], cwd=cwd, capture_output=True, text=True)
        run(base, "init", "-q", "--bare", "-b", "main", o); run(base, "clone", "-q", o, d)
        vc = os.path.join(d, "variant_covers.json"); run(d, "checkout", "-q", "-B", "main")
        json.dump({"A": {"url": "a"}}, open(vc, "w")); run(d, "add", "."); run(d, "commit", "-qm", "x"); run(d, "push", "-q", "origin", "HEAD:main")
        other = os.path.join(base, "o2"); run(base, "clone", "-q", o, other)          # Claude's pin, pushed mid-run
        json.dump({"A": {"url": "a"}, "PIN": {"url": "aja"}}, open(os.path.join(other, "variant_covers.json"), "w"), indent=1)
        run(other, "commit", "-qam", "pin"); run(other, "push", "-q", "origin", "HEAD:main")
        json.dump({"A": {"url": "a"}, "RUN": {"url": "fandom"}}, open(vc, "w"), indent=2)   # this run's variant step
        old, oldd = B.ROOT, B.run.__defaults__
        try:
            B.ROOT, B.run.__defaults__ = d, (d, None)     # run()'s cwd default was bound to the real repo
            B.git_sync()
        finally:
            B.ROOT, B.run.__defaults__ = old, oldd
        self.assertEqual(run(d, "diff", "--name-only", "--diff-filter=U").stdout.strip(), "", "nothing left unmerged")
        self.assertEqual(set(json.load(open(vc))), {"A", "PIN", "RUN"}, "origin's pin + this run's find, both kept")

    def test_refill_fix_does_not_lock_the_blank(self):
        """Dec 31: 93 arcs copied from another volume's page are cleared with "refill": true so the arc step can fill
        the right one - the blank must not be locked; a normal blanking fix (Hulk #11's wrong event) still locks."""
        import importlib, tempfile
        L = importlib.import_module("brb_lock")
        d = tempfile.mkdtemp()
        json.dump([{"title": "Avengers", "issue": "1", "box": "6", "volume": "4", "set": {"Story Arc": ""}, "refill": True},
                   {"title": "Hulk", "issue": "11", "box": "5", "volume": "2", "set": {"Crossover Event (Fandom)": ""}}],
                  open(os.path.join(d, "fix_x_1231.json"), "w"))
        old, oldc = L.ROOT, L._fixcells
        try:
            L.ROOT, L._fixcells = d, None
            self.assertFalse(L.cell_fixed("Avengers", "1", "6", "4", "Story Arc"))
            self.assertTrue(L.cell_fixed("Hulk", "11", "5", "2", "Crossover Event (Fandom)"))
        finally:
            L.ROOT, L._fixcells = old, oldc

    def test_pushed_logs_never_carry_keys_or_email(self):
        """Dec 28: brb_all pushes every logs/*.log - eBay keys and the git email are redacted first."""
        import importlib, tempfile
        A = importlib.import_module("brb_all")
        self.assertEqual(A.redact("id=ABCDEF123 mail=me@x.com ok", ["ABCDEF123", "me@x.com"]),
                         "id=[redacted] mail=[redacted] ok")
        d = tempfile.mkdtemp(); os.makedirs(os.path.join(d, "logs"))
        open(os.path.join(d, "logs", "cv_credits_last.log"), "w").write("key SECRETKEY99 used")
        open(os.path.join(d, "logs", "notes.txt"), "w").write("skip me")
        open(os.path.join(d, "logs", ".brb_all_live.log"), "w").write("live - never pushed")
        old_root, old_sec = A.ROOT, A._secrets
        try:
            A.ROOT, A._secrets = d, (lambda: ["SECRETKEY99"])
            got = A.other_logs()
        finally:
            A.ROOT, A._secrets = old_root, old_sec
        self.assertEqual([os.path.basename(x) for x in got], ["cv_credits_last.log"])
        self.assertEqual(open(got[0]).read(), "key [redacted] used")

    def test_fandom_arc_overrules_a_comic_vine_arc(self):
        """Dec 29 (Robert): Fandom arc data over-rules Comic Vine - a Fandom arc file replaces a Comic Vine-sourced arc;
        a Comic Vine file never replaces a Fandom arc."""
        src = open(os.path.join(REPO, "brb_apply_arcs.py")).read()
        self.assertIn('Comic Vine arc replaced by Fandom', src)
        self.assertIn('not os.path.basename(a.csv).startswith("cv_arcs")', src)

    def test_asks_log_cross_is_not_a_failed_check(self):
        """Dec 29: '5 known checks failing' was 4 - an asks-log line '  ✗ Whatnot pitches ...' was counted as a check."""
        import importlib, re
        A = importlib.import_module("brb_all")
        r = dict(A._IS)["check failed"]
        self.assertTrue(r.search("  ✗  4 boxes over capacity:"))
        self.assertFalse(r.search("  ✗ Whatnot pitches that describe another book (open -> open, 26 left)"))

    def test_intake_takes_every_file_not_just_the_newest(self):
        """Dec 28: two intake CSVs in Downloads - only the newest was applied, the other sat there."""
        src = open(os.path.join(REPO, "brb_all.py")).read()
        body = src[src.index("    def intake():"):src.index('step(1, "WEEKLY INTAKE"')]
        self.assertIn("for csv_in in files", body)
        self.assertNotIn('newest("intake_*.csv")', body)

    def test_warnings_with_a_home_are_parked_not_flagged(self):
        """Dec 28: warnings already listed on a page / Box Day show as '→ where' and the step stays ✓; a repeat of
        last run's skipped links is parked; a real error is never parked."""
        import importlib, io, tempfile
        A = importlib.import_module("brb_all")
        old = (A.TERM, A.SEEN_PATH, A._SEEN_OLD, sys.stdout)
        try:
            A.SEEN_PATH = os.path.join(tempfile.mkdtemp(), "seen.json"); A._SEEN_OLD = None; A._SEEN_NEW.clear()
            def one(lines):
                out = io.StringIO(); A.TERM = out
                sys.stdout = A._Tee(open(os.devnull, "w")); A._cur.update(n="4", title="FANDOM FILL")
                sys.stdout.buf = list(lines); A._finish(); sys.stdout = old[3]
                return out.getvalue()
            r = one(["Filled — writer 0 artist 0 cover 0 date 0", "Unresolved: 64"])
            self.assertTrue(r.startswith("✓"), r); self.assertIn("64 books Fandom can't find → Data Fix", r)
            r = one(["!! STEP 4 error: boom"])
            self.assertTrue(r.startswith("⚠"), r)
            skip = ["  SKIP A+X / 1 / UNKNOWN: book not found (renamed before the link was saved?)  [https://x]"]
            self.assertTrue(one(skip).startswith("⚠"))           # first time: flagged
            A._seen_save(); A._SEEN_OLD = None
            r = one(skip)
            self.assertTrue(r.startswith("✓"), r); self.assertIn("same as last run", r)   # repeat: parked
        finally:
            A.TERM, A.SEEN_PATH, A._SEEN_OLD, sys.stdout = old

    def test_run_status_file_says_running_then_done(self):
        """Dec 28: Claude couldn't tell whether a brb_all run was going - a status file is pushed at the start
        (running) and rewritten at the end (done / done-with-errors / crashed)."""
        import importlib, tempfile
        A = importlib.import_module("brb_all")
        old = A.STATUS_PATH
        try:
            A.STATUS_PATH = os.path.join(tempfile.mkdtemp(), "logs", "brb_all_status.json"); A._STATUS.clear()
            A.write_status("running")
            s = json.load(open(A.STATUS_PATH))
            self.assertEqual(s["state"], "running"); self.assertIn("started", s); self.assertNotIn("finished", s)
            A.write_status("done", exit=0, errors=[])
            s = json.load(open(A.STATUS_PATH))
            self.assertEqual((s["state"], s["exit"]), ("done", 0)); self.assertIn("finished", s)
        finally:
            A.STATUS_PATH = old; A._STATUS.clear()
        src = open(os.path.join(REPO, "brb_all.py")).read()
        main = src[src.index("def main"):]
        self.assertLess(main.index('write_status("running")'), main.index("def step("))
        self.assertIn('write_status("crashed"', src)

    def test_unknown_guesses_rebuilt_by_every_deploy(self):
        """Dec 28: the Unknown -> Box page sat on a Nov 28 build (509 books vs 602 real) - brb.py now rebuilds it when
        the UNKNOWN set changes, and its outputs are generated files the deploy commits."""
        import importlib
        B = importlib.import_module("brb")
        src = open(os.path.join(REPO, "brb.py")).read()
        self.assertIn('"tools/unknown_location_guess.py", "--if-changed"', src)
        self.assertIn("artifacts/comics-inventory/src/data/unknownGuesses.json", B.GEN_FILES + B.GEN_FILES_OPT)

    def test_git_sync_keeps_this_runs_resolved_flags(self):
        """Dec 27: a mid-run push made the sync discard resolved_flags.json (brb.py never rebuilds it), so 95 Box Day
        books stayed on Data Fix. Every brb_all-only output must be in RUN_OUTPUTS."""
        import importlib
        B = importlib.import_module("brb")
        for f in ("resolved_flags", "creator_clashes", "pitch_flags", "page_freshness", "variant_covers"):
            self.assertIn(f"artifacts/comics-inventory/public/{f}.json", B.RUN_OUTPUTS)

    def test_box_day_tick_keeps_the_book_off_every_fix_page(self):
        """Dec 20: Box Day ticks only lived in the browser, so the books came back on Data Fix / Fast covers."""
        sb = self.sb
        sb.json("home/Downloads/data-fixes-1.json", [{"id": "Iron Man|||0|||13", "title": "Iron Man", "issue": "0", "box": "13", "entry": "11776",
                "problem": "cover-no-data", "kind": "solution", "value": "box-day: no Fandom link fits", "at": "2026-12-20T23:07:00Z"}])
        r = sb.run("brb_build_resolved_flags.py")
        rf = json.load(open(sb.p("artifacts/comics-inventory/public/resolved_flags.json")))
        for k in ("Iron Man|||0|||13", "#11776"):
            self.assertTrue({"no-cover", "cover-no-data", "likely-variant", "no-date"} <= set(rf.get(k, [])), (k, rf, r.stdout + r.stderr))

    def test_cv_scripts_pick_the_pipeline_sheet_not_their_own_old_output(self):
        # Dec 23: brb_cv_credits read a Dec 20 *_CVCREDITS copy (newest mtime) instead of the current sheet
        import importlib, tempfile, time as _t
        for name in ("brb_cv_credits", "brb_cv_covers"):
            V = importlib.import_module(name)
            with tempfile.TemporaryDirectory() as d:
                cur = os.path.join(d, "comics_inventory_2212_2005.xlsx")
                old = os.path.join(d, "comics_inventory_2012_2022_CVCREDITS_CVCREDITS.xlsx")
                open(cur, "w").close(); _t.sleep(0.01); open(old, "w").close()   # stale copy is newer on disk
                saved = V.ASSETS
                V.ASSETS = d
                try:
                    self.assertEqual(os.path.basename(V.latest_xlsx()), "comics_inventory_2212_2005.xlsx")
                    own = os.path.join(d, "comics_inventory_2212_2005_CVCREDITS.xlsx")
                    _t.sleep(0.01); open(own, "w").close()   # its own output of the CURRENT sheet is the next source
                    self.assertEqual(os.path.basename(V.latest_xlsx()), os.path.basename(own))
                finally:
                    V.ASSETS = saved

    def test_cv_volume_for_a_later_issue_of_an_older_series(self):
        """Dec 23: Void Rivals #33 (2026) got the 2025 reprint volume (start year within 2); the real one started 2023.
        Exact name, started by year+1, long enough, newest first; a wrong-era issue writes nothing."""
        import importlib
        V = importlib.import_module("brb_cv_credits")
        vols = [{"id": 1, "name": "Void Rivals", "start_year": "2023", "count_of_issues": 40},
                {"id": 2, "name": "Void Rivals ", "start_year": "2025", "count_of_issues": 6},
                {"id": 3, "name": "Void Rivals", "start_year": "2028", "count_of_issues": 50},
                {"id": 4, "name": "Void Rivals Compendium", "start_year": "2024", "count_of_issues": 60}]
        old = (V.cv, V.DELAY, dict(V._volcache))
        try:
            V.DELAY = 0
            V._volcache.clear()
            V.cv = lambda path, **kw: {"results": vols, "number_of_total_results": 4}
            self.assertEqual([v["id"] for v in V.resolve_volumes("Void Rivals", 2026, 33)], [1])
            V._volcache.clear()
            self.assertEqual([v["id"] for v in V.resolve_volumes("Void Rivals", 2026, 3)], [2, 1])
            def fake(path, **kw):
                if path == "issues":
                    return {"results": [{"id": 9, "issue_number": "3"}]}
                return {"results": {"id": 9, "cover_date": "1987-05-01", "person_credits": [{"name": "W", "role": "writer"}]}}
            V.cv = fake
            self.assertEqual(V.credits_for(5, "3")["year"], 1987)
        finally:
            V.cv, V.DELAY = old[0], old[1]
            V._volcache.clear(); V._volcache.update(old[2])

    def test_cv_scripts_wait_for_another_run_before_picking_the_sheet(self):
        """Dec 23: a second Comic Vine run in another terminal read the first run's half-written sheet."""
        for name in ("brb_cv_credits.py", "brb_cv_covers.py"):
            src = open(os.path.join(REPO, name)).read()
            self.assertIn("wait_for_turn(", src)
            body = src[src.index("def main("):]
            self.assertLess(body.index("wait_for_turn("), body.index("latest_xlsx()"))

    def test_cv_volume_name_with_em_dash_and_crowded_names(self):
        """Dec 23: em-dash titles got 0 CV results; 'Transformers' had 300+ names. Retry spelled-out / newest-first,
        and a subtitle-only hit needs the series word too."""
        import importlib
        V = importlib.import_module("brb_cv_credits")
        calls = []
        def fake(path, **kw):
            calls.append((kw["filter"], kw.get("sort")))
            f = kw["filter"]
            if "\u2014" in f:
                return {"results": [], "number_of_total_results": 0}
            if f == "name:Star Trek: The Mirror War - Sisko":
                return {"results": [{"id": 7, "name": "Star Trek: The Mirror War - Sisko", "start_year": "2022", "count_of_issues": 1}],
                        "number_of_total_results": 1}
            if f == "name:Transformers" and kw.get("sort") == "date_added:desc":
                return {"results": [{"id": 8, "name": "Transformers", "start_year": "2023", "count_of_issues": 30}],
                        "number_of_total_results": 400}
            if f == "name:Transformers":
                return {"results": [{"id": 100 + i, "name": f"Transformers: X{i}", "start_year": "2010", "count_of_issues": 5} for i in range(100)],
                        "number_of_total_results": 400}
            return {"results": [], "number_of_total_results": 0}
        old = (V.cv, V.DELAY, dict(V._volcache))
        try:
            V.cv, V.DELAY = fake, 0
            V._volcache.clear()
            self.assertEqual([v["id"] for v in V.resolve_volumes("Star Trek: The Mirror War \u2014 Sisko", 2022, 1)], [7])
            V._volcache.clear()
            self.assertEqual([v["id"] for v in V.resolve_volumes("Transformers", 2026, 26)], [8])
            self.assertTrue(V._name_ok("Star Trek: Deep Space Nine - Too Long a Sacrifice", V._norm("Star Trek: DS9 \u2014 Too Long a Sacrifice"),
                                       *V._split_subtitle("Star Trek: DS9 \u2014 Too Long a Sacrifice")))
            self.assertFalse(V._name_ok("Too Long a Sacrifice", V._norm("Star Trek: DS9 \u2014 Too Long a Sacrifice"),
                                        *V._split_subtitle("Star Trek: DS9 \u2014 Too Long a Sacrifice")))
        finally:
            V.cv, V.DELAY = old[0], old[1]
            V._volcache.clear(); V._volcache.update(old[2])

    def test_gcd_finds_imprint_abbreviation_and_ongoing_series(self):
        """Dec 23: 'Not in GCD' listed books GCD has - sheet 'Skybound' vs GCD 'Image', 'TNG —' vs 'The Next
        Generation:', and an ongoing series (no end year) scored as the wrong era for every later issue."""
        import importlib, sqlite3
        L = importlib.import_module("brb_gcd_lookup")
        V = importlib.import_module("brb_gcd_volume_check")
        c = sqlite3.connect(":memory:")
        c.executescript("""CREATE TABLE gcd_series (id INTEGER PRIMARY KEY, name TEXT, year_began INTEGER, year_ended INTEGER,
                            publisher_id INTEGER, issue_count INTEGER, matched_title TEXT);
                           CREATE TABLE gcd_publisher (id INTEGER PRIMARY KEY, name TEXT);
                           INSERT INTO gcd_publisher VALUES (1,'Image'),(2,'IDW'),(3,'Hasbro Reprints');
                           INSERT INTO gcd_series VALUES (10,'G.I. Joe',2024,NULL,1,20,'G.I. Joe'),
                                                         (11,'G.I. Joe',2019,2021,3,9,'G.I. Joe'),
                             (20,'Star Trek: The Next Generation: Intelligence Gathering',2008,2008,2,5,'Some Old Spelling');""")
        L._NAME_IDX.clear()
        self.assertTrue(V.pub_match("Skybound", "Image"))
        self.assertFalse(V.pub_match("Skybound", "IDW"))
        self.assertEqual(L.find_series(c, "G.I. Joe", 2026, "Skybound")["id"], 10)
        self.assertEqual(L.find_series(c, "Star Trek: TNG \u2014 Intelligence Gathering", 2008, "IDW")["id"], 20)
        L._NAME_IDX.clear()

    def test_gcd_rebuild_stops_on_a_changed_dump_layout_and_matches_loose_titles(self):
        """Dec 23: a newer GCD dump with an extra column would build an empty DB silently (rows skipped by length)."""
        import importlib, tempfile
        B = importlib.import_module("gcd_build_local_db")
        L = importlib.import_module("brb_gcd_lookup")
        cols = B.COLUMNS["gcd_credit_type"]
        def dump(cs):
            f = tempfile.NamedTemporaryFile("w", suffix=".sql", delete=False)
            vals = ",".join("'script'" if c == "name" else "1" for c in cs)
            f.write("-- dump\nCREATE TABLE `gcd_credit_type` (\n" + ",\n".join(f"  `{c}` int NOT NULL" for c in cs)
                    + f",\n  PRIMARY KEY (`id`)\n) ENGINE=InnoDB;\nINSERT INTO `gcd_credit_type` VALUES ({vals});\n")
            f.close(); return f.name
        ok, added, gone = dump(cols), dump(cols[:1] + ["sort_name"] + cols[1:]), dump([c for c in cols if c != "name"])
        try:
            B._DDL_OK.clear()
            self.assertEqual(B.ddl_columns(ok, "gcd_credit_type"), cols)
            self.assertEqual([d["name"] for d in B.scan_table(ok, "gcd_credit_type", lambda d: True)], ["script"])
            B._DDL_OK.clear(); B._LAYOUT.clear()
            # an ADDED column (Dec 15 2026 dump: gcd_publisher.sort_name) is read by the dump's own order, not refused
            self.assertEqual([d["name"] for d in B.scan_table(added, "gcd_credit_type", lambda d: True)], ["script"])
            B._DDL_OK.clear(); B._LAYOUT.clear()
            with self.assertRaises(SystemExit):                       # a column we READ is gone -> stop
                list(B.scan_table(gone, "gcd_credit_type", lambda d: True))
        finally:
            for f in (ok, added, gone):
                os.remove(f)
            B._DDL_OK.clear(); B._LAYOUT.clear()
        self.assertIn(L.tight("Bitter Root"), L.title_variants("Bitterroot"))
        self.assertIn(L.tight("Thundercats and Silverhawks"), L.title_variants("Thundercats/Silverhawks"))

    def test_gcd_aliases_pin_a_sheet_title_to_one_gcd_series(self):
        """Dec 24: reviewed fuzzy matches are pinned by GCD series id (volume rule), and the builder reads them."""
        al = json.load(open(os.path.join(REPO, "gcd_aliases.json")))
        rej = json.load(open(os.path.join(REPO, "gcd_alias_rejects.json")))
        self.assertTrue(al and all(isinstance(v["gcd_series_id"], int) for v in al.values()))
        self.assertFalse(set(al) & set(rej))
        self.assertIn("Captain America: Who Will Wield the Shield?", rej)      # GCD's 'Who Won't' is a different book
        src = open(os.path.join(REPO, "gcd_build_local_db.py")).read()
        self.assertIn('str(d["id"]) in by_id', src)

    def test_cover_yeargate_is_wired_report_only_fill_only_and_guarded(self):
        """Dec 24: the Fandom missing-cover filler was never in brb_all - 22 Marvel/DC books had a right-era Fandom cover
        and showed none. Now step 7h, after the link overrides, report-only first, skips link-owned books, guarded."""
        src = open(os.path.join(REPO, "brb_all.py")).read()
        self.assertLess(src.index('step("7g"'), src.index('step("7h"'))
        self.assertIn("APPLY_COVER_YEARGATE = True", src)          # Dec 24: switched on by Robert
        yg = open(os.path.join(REPO, "brb_cover_yeargate.py")).read()
        for must in ("row_locked(ws,n)", 'check("cover_yeargate"', "if a.dry:", "has(t,iss,vol): continue"):
            self.assertIn(must, yg)
        self.assertIn("cover_yeargate", __import__("brb_guard").LIMITS)

    def test_fandom_fill_forgets_old_misses_once(self):
        """Dec 24: the 30-day miss memory skipped all 77 targets; misses before Dec 24 are dropped, new ones kept 14 days."""
        src = open(os.path.join(REPO, "brb_fill_from_fandom.py")).read()
        self.assertIn('Ledger("fandom_fill", root=ROOT, days=14)', src)
        self.assertIn('str(v) >= "2026-12-24"', src)

    def test_cv_cover_fill_keeps_only_a_fitting_era_cover(self):
        """Dec 24: Comic Vine missing covers use the Dec 23 volume rule; a wrong-era issue never gives its cover."""
        import importlib
        F = importlib.import_module("brb_cv_cover_fill")
        V = importlib.import_module("brb_cv_credits")
        vols = [{"id": 1, "name": "Void Rivals", "start_year": "2023", "count_of_issues": 40}]
        def fake(path, **kw):
            if path == "volumes":
                return {"results": vols, "number_of_total_results": 1}
            num = kw["filter"].split("issue_number:")[1]
            return {"results": [{"issue_number": num, "cover_date": "2026-03-01" if num == "33" else "1990-01-01",
                                 "image": {"medium_url": f"https://cv/m{num}.jpg", "super_url": f"https://cv/l{num}.jpg"}}]}
        old = (V.cv, V.DELAY, dict(V._volcache))
        try:
            V.cv, V.DELAY = fake, 0
            V._volcache.clear()
            props = F.lookup([{"title": "Void Rivals", "issue": "33", "vol": "1", "year": 2026},
                              {"title": "Void Rivals", "issue": "3", "vol": "1", "year": 2026}], verbose=False)
            self.assertEqual([(p["issue"], p["url"]) for p in props], [("33", "https://cv/m33.jpg")])
            # undated issue in a volume that started 16 years before the book (Cyberforce 2013 vs 1997): refused
            V.cv = lambda path, **kw: ({"results": [{"id": 2, "name": "Cyberforce", "start_year": "1997", "count_of_issues": 30}],
                                        "number_of_total_results": 1} if path == "volumes" else
                                       {"results": [{"issue_number": "4", "cover_date": None, "image": {"medium_url": "https://cv/c4.jpg"}}]})
            V._volcache.clear()
            self.assertEqual(F.lookup([{"title": "Cyberforce", "issue": "4", "vol": "1", "year": 2013}], verbose=False), [])
        finally:
            V.cv, V.DELAY = old[0], old[1]
            V._volcache.clear(); V._volcache.update(old[2])
        self.assertIn("cv_cover_fill", __import__("brb_guard").LIMITS)

    def test_cv_credits_reads_the_issue_detail_page(self):
        """Dec 21: the Comic Vine issues LIST never carries person_credits, so the fallback filled 0 cells on a live sample
        (3 volumes resolved). It now reads the issue's own detail page."""
        import importlib
        V = importlib.import_module("brb_cv_credits")
        calls = []
        def fake(path, **kw):
            calls.append(path)
            if path == "issues":
                return {"results": [{"id": 777, "issue_number": "1"}]}
            return {"results": {"id": 777, "person_credits": [{"name": "Joe Writer", "role": "writer"},
                                                              {"name": "Ann Artist", "role": "penciler, inker"},
                                                              {"name": "Cy Cover", "role": "cover"}]}}
        old = (V.cv, V.DELAY)
        try:
            V.cv, V.DELAY = fake, 0
            self.assertEqual(V.credits_for(171767, "1"), {"writer": "Joe Writer", "artist": "Ann Artist", "cover": "Cy Cover", "year": None})
            self.assertEqual(calls, ["issues", "issue/4000-777"])
        finally:
            V.cv, V.DELAY = old

    def test_fandom_override_newest_link_per_book_no_flip_flop(self):
        """Dec 18: two of your links on one entry # (Dec 12 series page, Dec 14 issue page) flipped the book every run."""
        sb = self.sb
        sb.xlsx(["#", "Title", "Issue #", "Year", "Volume", "Box #", "Publisher", "Writer(s)", "Artist(s)", "Cover Artist", "Publication Date"],
                [[13731, "Agent of Weapon X", 57, 2001, 1, "9", "Marvel", "Frank Tieri", "Georges Jeanty", "", ""]])
        sb.json("covers.json", {})
        rec = lambda at, page: {"id": "Agent of Weapon X|||57|||9", "title": "Agent of Weapon X", "issue": "57", "box": "9", "entry": "13731",
                                "problem": "edit-page", "kind": "fandom", "at": at, "value": f"https://marvel.fandom.com/wiki/{page}"}
        sb.json("home/Downloads/data-fixes-old.json", [rec("2026-12-12T21:00:00Z", "Agent_of_Weapon_X_Vol_1_57")])
        sb.json("home/Downloads/data-fixes-new.json", [{**rec("2026-12-14T21:00:00Z", "Deadpool_Vol_2_57"), "id": "Deadpool|||57|||9"}])
        sb.json("fx.json", {"Marvel|Agent of Weapon X Vol 1 57": "| Year = 2001\n| Writer1_1 = Frank Tieri\n",
                            "Marvel|Deadpool Vol 2 57": "| Year = 2001\n| Month = 10\n| Writer1_1 = Frank Tieri\n"})
        env = {"BRB_FANDOM_FIXTURE": sb.p("fx.json")}
        for _ in range(3):
            r = sb.run("brb_fandom_override.py", "--apply", env=env)
            b = sb.newest()[0]
            self.assertEqual((b["Title"], str(b["Volume"])), ("Deadpool", "2"), r.stdout + r.stderr)

    def test_fandom_override_keeps_later_edits_but_blocks_reverts(self):
        """Dec 14 (Robert): a fixed book can be edited afterwards (the edit sticks), but a value put BACK to its pre-link
        value is restored - only the Fixed for good page's Revert can bring old data back."""
        import openpyxl
        sb = self.sb
        sb.xlsx(["#", "Title", "Issue #", "Year", "Volume", "Box #", "Publisher", "Writer(s)", "Artist(s)", "Cover Artist", "Publication Date"],
                [[13700, "100-Page Giant: Supergirl", 1, 2019, 1, "60", "DC", "Various", "Various", "", "2019-10-02"]])
        sb.json("covers.json", {})
        sb.json("home/Downloads/data-fixes-2026-12-13.json", [{
            "id": "100-Page Giant: Supergirl|||1|||60", "title": "100-Page Giant: Supergirl", "issue": "1", "box": "60",
            "problem": "no-cover", "kind": "fandom", "at": "2026-12-13T00:33:17Z", "year": "2019", "vol": "1",
            "value": "https://dc.fandom.com/wiki/Batwoman/Supergirl:_World%27s_Finest_Giant_Vol_1_1"}])
        sb.json("fx.json", {"DC|Batwoman/Supergirl: World's Finest Giant Vol 1 1":
                "| Image1 = BSG 1.jpg\n| ReleaseDate = December 11, 2019\n| Month = 2\n| Year = 2020\n| Writer1_1 = Margaret Stohl\n| Penciler1_1 = Laura Braga\n",
                "DC|File:BSG 1.jpg": "https://img.example/bsg1.jpg"})
        env = {"BRB_FANDOM_FIXTURE": sb.p("fx.json")}
        sb.run("brb_fandom_override.py", "--apply", env=env)
        from brb_apply_arcs import _fn_key
        f = max(glob.glob(sb.p("attached_assets", "comics_inventory_*.xlsx")), key=_fn_key)
        wb = openpyxl.load_workbook(f); ws = wb["✅ Clean Inventory"] if "✅ Clean Inventory" in wb.sheetnames else wb.worksheets[0]
        H = [c.value for c in ws[1]]
        ws.cell(2, H.index("Writer(s)") + 1, "Tom King")         # your later edit
        ws.cell(2, H.index("Year") + 1, 2019)                    # something put the OLD year back
        wb.save(f)                                               # same file: the next run writes a newer one
        time.sleep(0.05)
        r = sb.run("brb_fandom_override.py", "--apply", env=env)
        b = {row["#"]: row for row in sb.newest()}[13700]
        self.assertEqual(b["Writer(s)"], "Tom King", r.stdout + r.stderr)
        self.assertEqual(str(b["Year"]), "2020", "a revert to the pre-link value is undone\n" + r.stdout + r.stderr)
        self.assertIn("keeping 'Tom King'", r.stdout)

    def test_fandom_override_never_undoes_a_fix_list_cell(self):
        """Dec 31: Aquaman #837 - a fix list set Cover Artist 'Brad Walker'; the link's re-run treated it as a revert to
        the pre-link value and put 'John Timms' back. A cell a fix list sets is Robert's - the override keeps it."""
        import openpyxl
        sb = self.sb
        sb.xlsx(["#", "Title", "Issue #", "Year", "Volume", "Box #", "Publisher", "Writer(s)", "Artist(s)", "Cover Artist", "Publication Date"],
                [[13700, "100-Page Giant: Supergirl", 1, 2019, 1, "60", "DC", "Various", "Various", "", "2019-10-02"]])
        sb.json("covers.json", {})
        sb.json("home/Downloads/data-fixes-2026-12-13.json", [{
            "id": "100-Page Giant: Supergirl|||1|||60", "title": "100-Page Giant: Supergirl", "issue": "1", "box": "60",
            "problem": "no-cover", "kind": "fandom", "at": "2026-12-13T00:33:17Z", "year": "2019", "vol": "1",
            "value": "https://dc.fandom.com/wiki/Batwoman/Supergirl:_World%27s_Finest_Giant_Vol_1_1"}])
        sb.json("fx.json", {"DC|Batwoman/Supergirl: World's Finest Giant Vol 1 1":
                "| Image1 = BSG 1.jpg\n| ReleaseDate = December 11, 2019\n| Month = 2\n| Year = 2020\n| Writer1_1 = Margaret Stohl\n| Penciler1_1 = Laura Braga\n",
                "DC|File:BSG 1.jpg": "https://img.example/bsg1.jpg"})
        env = {"BRB_FANDOM_FIXTURE": sb.p("fx.json")}
        sb.run("brb_fandom_override.py", "--apply", env=env)
        b = {row["#"]: row for row in sb.newest()}[13700]
        sb.json("fix_year_1231.json", [{"title": b["Title"], "issue": "1", "box": "60", "year": "2020", "volume": str(b["Volume"]),
                                         "set": {"Year": "2019"}, "old": {"Year": "2020"}}])
        r = sb.run("brb_fix_rows.py", "fix_year_1231.json", "--apply")
        self.assertEqual(str({row["#"]: row for row in sb.newest()}[13700]["Year"]), "2019", r.stdout + r.stderr)
        time.sleep(0.05)
        r = sb.run("brb_fandom_override.py", "--apply", env=env)
        self.assertEqual(str({row["#"]: row for row in sb.newest()}[13700]["Year"]), "2019",
                         "the fix list's year stays\n" + r.stdout + r.stderr)

    def test_roulette_never_borrows_another_volumes_cover(self):
        """Dec 31: build_comic_roulette put 299 books' vision characters on ANOTHER volume's cover (Amazing Fantasy
        Vol 3 #2's cast on the 1962 #2). A book only gets its own cover (Title|||Issue|||Volume)."""
        sb = self.sb
        shutil.copy(os.path.join(REPO, "build_comic_roulette.py"), sb.dir)
        sb.xlsx(["Title", "Issue #", "Volume", "Publisher", "Box #", "Cover Artist", "Visually Verified Characters"],
                [["Amazing Fantasy", 2, 3, "Marvel", "9", "Joe Quesada", "Arana"],
                 ["Amazing Fantasy", 15, 1, "Marvel", "72", "Jack Kirby", "Spider-Man"]])
        sb.json("artifacts/comics-inventory/public/covers.json", {
            "Amazing Fantasy|||2|||1": {"url": "https://x/af2-1962.jpg"},
            "Amazing Fantasy|||15|||1": {"url": "https://x/af15.jpg"}})
        r = sb.run("build_comic_roulette.py")
        d = json.load(open(sb.p("artifacts/comics-inventory/public/comic_roulette.json")))
        urls = {e["url"]: ch for ch, L in d["all"]["Marvel"].items() for e in L}
        self.assertEqual(urls, {"https://x/af15.jpg": "Spider-Man"}, r.stdout + r.stderr)
        self.assertIn("left out: 1 book(s)", r.stdout)

    def test_newest_sheet_survives_new_year(self):
        """Jan 1 2027: the DDMM_HHMM stamp has no year - a 0101 file sorted below 3112 and every step would have
        read the Dec 31 sheet. The year now comes from the file's mtime (brb_stamp)."""
        sb = self.sb
        sys.path.insert(0, sb.dir)
        import importlib, brb_apply_arcs
        importlib.reload(brb_apply_arcs)
        old, new = sb.p("attached_assets", "comics_inventory_3112_2359.xlsx"), sb.p("attached_assets", "comics_inventory_0101_0001.xlsx")
        for f in (old, new):
            open(f, "w").close()
        dec31, jan1 = datetime.datetime(2026, 12, 31, 23, 59).timestamp(), datetime.datetime(2027, 1, 1, 0, 1).timestamp()
        os.utime(old, (dec31, dec31)); os.utime(new, (jan1, jan1))
        self.assertEqual(max([old, new], key=brb_apply_arcs._fn_key), new)
        os.utime(old, (jan1 + 60, jan1 + 60))          # an old Dec file touched in January (git checkout) stays older
        self.assertEqual(max([old, new], key=brb_apply_arcs._fn_key), new)

    def test_missing_years_export_to_intake_rows(self):
        """Dec 14: the Missing years page export -> intake rows (year picked / typed / second copy); skips add nothing."""
        sb = self.sb
        sb.json("home/Downloads/missing-years-2026-12-14.json", [
            {"id": "a", "title": "Magik and Colossus", "issue": "1", "tab": "Cover Box 3 Catalog", "year": "2026", "volume": "1",
             "publisher": "Marvel", "link": "https://marvel.fandom.com/wiki/Magik_%26_Colossus_Vol_1_1", "at": "x"},
            {"id": "b", "title": "G.I. Joe", "issue": "#20", "tab": "Cover Box 2 Catalog", "year": "2021", "box": "103", "at": "x"},
            {"id": "c", "title": "Batman", "issue": "1", "tab": "Pulled Covers Catalog", "skip": "same-book", "at": "x"},
            {"id": "d", "title": "Hulk", "issue": "2", "tab": "Keys", "skip": "not-mine", "at": "x"}])
        r = sb.run("brb_missing_years.py")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        rows = list(csv.DictReader(open(sb.p("intake_missing_years.csv"))))
        self.assertEqual([(x["title"], x["issue"], x["year"], x["box"]) for x in rows],
                         [("Magik and Colossus", "1", "2026", "UNKNOWN — needs physical reassignment"), ("G.I. Joe", "20", "2021", "103")])
        # the picked Fandom page is handed to the override as a Data Fix link (the typed-year book has none)
        import glob as _g
        lk = json.load(open(_g.glob(sb.p("processed_exports/*data-fixes-missing-years.json"))[0]))
        self.assertEqual([(x["id"], x["kind"], x["value"]) for x in lk],
                         [("Magik and Colossus|||1|||UNKNOWN — needs physical reassignment", "fandom", "https://marvel.fandom.com/wiki/Magik_%26_Colossus_Vol_1_1")])

    def test_fandom_override_empty_field_never_reads_the_next_line(self):
        """Dec 14: an empty '| Solicit =' put the next line ('| Appearing1 =') into 116 books' notes."""
        import importlib.util
        spec = importlib.util.spec_from_file_location("ov", os.path.join(REPO, "brb_fandom_override.py"))
        ov = importlib.util.module_from_spec(spec); spec.loader.exec_module(ov)
        wt = "| Solicit = \n| Appearing1 =\n| Year = 2024\n"
        self.assertEqual(ov.field(wt, "Solicit"), "")
        self.assertEqual(ov.field(wt, "Year"), "2024")

    def test_fandom_override_tpb_link_means_the_issue_inside(self):
        """Dec 13: Robert pastes a TPB page to point at the RUN - the book becomes the reprinted single issue with its
        issue #, never 'X TPB'; a collection without that issue leaves the book alone."""
        sb = self.sb
        sb.xlsx(["#", "Title", "Issue #", "Year", "Volume", "Box #", "Publisher", "Writer(s)"],
                [[3373, "Midnight Suns", 1, 2024, 1, "20", "Marvel", "Various"],
                 [3374, "Midnight Suns", 7, 2024, 1, "20", "Marvel", "Various"]])
        sb.json("covers.json", {})
        recs = [{"id": f"Midnight Suns|||{i}|||20", "title": "Midnight Suns", "issue": str(i), "box": "20", "kind": "fandom",
                 "at": "2026-11-01T00:00:00Z" if i == 1 else "2026-12-13T00:28:57Z", "year": "2024", "vol": "1",
                 "value": "https://marvel.fandom.com/wiki/Midnight_Suns_TPB_Vol_1_1"} for i in (1, 7)]   # #1: an OLDER link
        sb.json("home/Downloads/data-fixes-2026-12-13.json", recs)
        sb.json("fx.json", {
            "Marvel|Midnight Suns TPB Vol 1 1": "| ReprintOf1 = Midnight Suns Vol 1 1\n| ReprintOf2 = Midnight Suns Vol 1 2\n| Year = 2023\n",
            "Marvel|Midnight Suns Vol 1 1": "| Month = November\n| Year = 2022\n| Writer1_1 = Ethan Sacks\n"})
        r = sb.run("brb_fandom_override.py", "--apply", env={"BRB_FANDOM_FIXTURE": sb.p("fx.json")})
        rows = {row["#"]: row for row in sb.newest()}
        self.assertEqual((rows[3373]["Title"], str(rows[3373]["Year"]), rows[3373]["Writer(s)"]),
                         ("Midnight Suns", "2022", "Ethan Sacks"), r.stdout + r.stderr)
        self.assertEqual((rows[3374]["Title"], str(rows[3374]["Year"])), ("Midnight Suns", "2024"), "no #7 inside -> untouched")
        self.assertIn("collection page", r.stdout)

    def test_fandom_override_series_page_picks_the_year_one_shot(self):
        """Dec 13: Teen Titans/Outsiders Secret Files and Origins - the link was the series page; the book is the
        '... 2003' one-shot (Year 2003), not the 2005 one. It gets that page's data and leaves Data Fix."""
        sb = self.sb
        sb.xlsx(["#", "Title", "Issue #", "Year", "Volume", "Box #", "Publisher", "Writer(s)", "Publication Date"],
                [[7939, "Teen Titans/Outsiders Secret Files and Origins", 1, 2003, 1, "51", "DC", "", ""]])
        sb.json("covers.json", {})
        sb.json("home/Downloads/data-fixes-2026-12-13.json", [{"id": "Teen Titans/Outsiders Secret Files and Origins|||1|||51",
            "title": "Teen Titans/Outsiders Secret Files and Origins", "issue": "1", "box": "51", "kind": "fandom",
            "at": "2026-12-13T00:30:12Z", "year": "2003", "vol": "1",
            "value": "https://dc.fandom.com/wiki/Teen_Titans/Outsiders_Secret_Files_and_Origins_Vol_1"}])
        base = "Teen Titans/Outsiders Secret Files and Origins"
        sb.json("fx.json", {f"DC|{base} Vol 1": "{{Volume Template}}",
                            f"DC|?{base}": [f"{base} Vol 1", f"{base} 2005", f"{base} 2003"],
                            f"DC|{base} 2005": "| Year = 2005\n| Writer1_1 = Someone Else\n",
                            f"DC|{base} 2003": "| Month = December\n| Year = 2003\n| Writer1_1 = Judd Winick\n"})
        r = sb.run("brb_fandom_override.py", "--apply", env={"BRB_FANDOM_FIXTURE": sb.p("fx.json")})
        b = sb.newest()[0]
        self.assertEqual((b["Title"], str(b["Year"]), b["Writer(s)"], b["Publication Date"]),
                         (base, "2003", "Judd Winick", "2003-12-00"), r.stdout + r.stderr)
        self.assertIn("7939", json.load(open(sb.p("artifacts/comics-inventory/public/overrides.json"))))

    def test_lock_keeps_other_steps_off_a_book_a_fandom_link_owns(self):
        """Dec 13: Nightwing #86 went 2022 -> 2003 when the year-from-date step read an archived Vol 2 date. A book in
        overrides.json (a Fandom link owns it) is skipped by every other writer; an unlocked twin still gets fixed."""
        sb = self.sb
        sb.xlsx(["#", "Title", "Issue #", "Year", "Volume", "Box #", "Publication Date"],
                [[2454, "Nightwing", 86, 2022, 4, "56", "2003-12-00"],
                 [9999, "Nightwing", 87, 2022, 4, "56", "2003-12-00"]])
        sb.json("artifacts/comics-inventory/public/overrides.json", {"2454": "https://dc.fandom.com/wiki/Nightwing_Vol_4_86"})
        r = sb.run("brb_year_from_pubdate.py", "--apply")
        rows = {row["#"]: row for row in sb.newest()}
        self.assertEqual(str(rows[2454]["Year"]), "2022", r.stdout + r.stderr)
        self.assertEqual(str(rows[9999]["Year"]), "2003", "the unlocked copy is still corrected")

    def test_fandom_override_real_tpb_stays_a_tpb(self):
        """Dec 13: a book that IS a trade (notes say TPB) keeps its own collection page - never mapped onto a single
        issue inside, and its title gets no 'TPB'. Several equal #1 one-shots inside = ambiguous = left alone."""
        sb = self.sb
        sb.xlsx(["#", "Title", "Issue #", "Year", "Volume", "Box #", "Publisher", "Seller Notes / Variants / Caveats"],
                [[13911, "Crimson: Loyalty and Loss", 1, 1999, 1, "UNKNOWN", "Marvel", "Crimson: Loyalty and Loss #1 (TPB)."],
                 [500, "Lords of Empyre", 1, 2020, 1, "20", "Marvel", ""]])
        sb.json("covers.json", {})
        sb.json("home/Downloads/data-fixes-2026-12-13.json", [
            {"id": "Crimson: Loyalty and Loss|||1|||UNKNOWN", "title": "Crimson: Loyalty and Loss", "issue": "1", "box": "UNKNOWN",
             "kind": "fandom", "at": "2026-12-13T01:00:00Z", "value": "https://dc.fandom.com/wiki/Crimson:_Loyalty_and_Loss_TPB_Vol_1_1"},
            {"id": "Lords of Empyre|||1|||20", "title": "Lords of Empyre", "issue": "1", "box": "20",
             "kind": "fandom", "at": "2026-12-13T01:00:00Z", "value": "https://marvel.fandom.com/wiki/Empyre:_Lords_of_Empyre_TPB_Vol_1_1"}])
        sb.json("fx.json", {
            "DC|Crimson: Loyalty and Loss TPB Vol 1 1": "| ReprintOf1 = Crimson Vol 1 1\n| Year = 1999\n| Month = 6\n",
            "Marvel|Empyre: Lords of Empyre TPB Vol 1 1": "| ReprintOf1 = Lords of Empyre: Emperor Hulkling Vol 1 1\n"
                                                      "| ReprintOf2 = Lords of Empyre: Celestial Messiah Vol 1 1\n| Year = 2020\n"})
        r = sb.run("brb_fandom_override.py", "--apply", env={"BRB_FANDOM_FIXTURE": sb.p("fx.json")})
        rows = {row["#"]: row for row in sb.newest()}
        self.assertEqual((rows[13911]["Title"], rows[13911]["Publisher"]), ("Crimson: Loyalty and Loss", "DC"), r.stdout + r.stderr)
        self.assertEqual(rows[500]["Title"], "Lords of Empyre", "ambiguous one-shots inside -> untouched")

    def test_fandom_override_leaves_cleaned_old_books(self):
        """Dec 13: pre-2000 years were cleaned on the Oldest page - an older link never re-years them; a link pasted
        from Dec 13 still does."""
        sb = self.sb
        sb.xlsx(["#", "Title", "Issue #", "Year", "Volume", "Box #", "Publisher"],
                [[57, "Tales of Suspense", 98, 1967, 1, "72", "Marvel"], [58, "Tales of Suspense", 99, 1968, 1, "72", "Marvel"]])
        sb.json("covers.json", {})
        sb.json("home/Downloads/data-fixes-2026-12-01.json", [
            {"id": "Tales of Suspense|||98|||72", "title": "Tales of Suspense", "issue": "98", "box": "72", "kind": "fandom",
             "at": "2026-12-01T00:00:00Z", "value": "https://marvel.fandom.com/wiki/Tales_of_Suspense_Vol_1_98"},
            {"id": "Tales of Suspense|||99|||72", "title": "Tales of Suspense", "issue": "99", "box": "72", "kind": "fandom",
             "at": "2026-12-13T02:00:00Z", "value": "https://marvel.fandom.com/wiki/Tales_of_Suspense_Vol_1_99"}])
        sb.json("fx.json", {"Marvel|Tales of Suspense Vol 1 98": "| Year = 1968\n| Month = 2\n",
                            "Marvel|Tales of Suspense Vol 1 99": "| Year = 1968\n| Month = 3\n| Writer1_1 = Stan Lee\n"})
        r = sb.run("brb_fandom_override.py", "--all", "--apply", env={"BRB_FANDOM_FIXTURE": sb.p("fx.json")})
        rows = {row["#"]: row for row in sb.newest()}
        self.assertEqual(str(rows[57]["Year"]), "1967", r.stdout + r.stderr)
        self.assertIn("pre-2000 book", r.stdout)

    def test_override_and_title_alias_do_not_fight(self):
        """Dec 13: every night 7g blanked 42 eBay Titles that 7c had rebuilt, and the title-alias step flipped
        'Journey Into' <-> 'Journey into'. A locked book is skipped by aliases; eBay resets only on a NEW identity."""
        sb = self.sb
        sb.xlsx(["#", "Title", "Issue #", "Year", "Volume", "Box #"], [[11422, "War of the Realms: Journey Into Mystery", 5, 2019, 1, "10"]])
        sb.json("artifacts/comics-inventory/public/overrides.json", {"11422": "x"})
        sb.json("title_aliases.json", {"war of the realms journey into mystery": {"canonical": "War of the Realms: Journey into Mystery"}})
        r = sb.run("brb_apply_title_aliases.py", "--apply")
        rows = sb.newest()
        self.assertEqual(rows[0]["Title"], "War of the Realms: Journey Into Mystery", r.stdout + r.stderr)

    def test_ebay_title_keeps_issue_zero(self):
        import importlib, sys as _s
        _s.path.insert(0, REPO); T = importlib.import_module("brb_ebay_titles")
        b = {"Title": "Wonder Woman", "Issue #": 0, "Year": 2012, "Publisher": "DC", "Condition": "NM", "Signed?": "NO", "Signed By": "",
             "1st Appearances": "", "Key Issue?": "YES", "Key Issue — Why": "", "Seller Notes / Variants / Caveats": "", "Cover Artist": "",
             "Writer(s)": "Brian Azzarello", "Artist(s)": "Cliff Chiang"}
        self.assertTrue(T.title_for(b).startswith("Wonder Woman #0 "), T.title_for(b))

    def test_fix_rows_set_column_not_in_old(self):
        """Dec 9: a set column missing from "old" (Publication Date) crashed the report; second run must change 0."""
        sb = self.sb
        sb.xlsx(["#", "Title", "Issue #", "Year", "Volume", "Box #", "Publication Date"],
                [[12849, "Absolute Flash", 1, 2024, 1, "104", "2025-05-00"]])
        sb.json("a.json", [{"title": "Absolute Flash", "issue": "1", "box": "104", "year": "2024", "volume": "1", "where": {"#": "12849"},
                            "set": {"Publication Date": "2025-03-19", "Year": 2025, "Nope": "x"}, "old": {"Year": "2024"}}])
        r = sb.run("brb_fix_rows.py", "a.json")
        self.assertIn("no column ['Nope']", r.stdout, r.stdout + r.stderr)
        sb.json("a.json", [{"title": "Absolute Flash", "issue": "1", "box": "104", "year": "2024", "volume": "1", "where": {"#": "12849"},
                            "set": {"Publication Date": "2025-03-19", "Year": 2025}, "old": {"Year": "2024"}}])
        r = sb.run("brb_fix_rows.py", "a.json", "--apply")
        row = sb.newest()[0]
        self.assertEqual((str(row["Publication Date"]), str(row["Year"])), ("2025-03-19", "2025"), r.stdout + r.stderr)
        self.assertIn("cell changes: 0", sb.run("brb_fix_rows.py", "a.json").stdout, "second run: nothing")

    # ── Mistaken delete: put one row back by its '#' entry, only once (Nov 27) ──
    def test_restore_rows_puts_back_one_entry_once(self):
        sb = self.sb
        hdr = ["#", "Title", "Issue #", "Year", "Volume", "Box #", "Signed By"]
        sb.xlsx(hdr, [[1, "X-Men", 1, 1991, 2, "5", ""], [6897, "Wolverine", 8, 1989, 1, "106", "Chris Claremont"]],
                name="comics_inventory_2611_2342.xlsx")
        time.sleep(0.05)
        sb.xlsx(hdr, [[1, "X-Men", 1, 1991, 2, "5", ""]], name="comics_inventory_2611_2346.xlsx")
        r = sb.run("brb_restore_rows.py", "--from", "comics_inventory_2611_2342.xlsx", "--entry", "6897")
        self.assertIn("rows to restore: 1", r.stdout, r.stdout + r.stderr)
        self.assertEqual(len(sb.newest()), 1, "dry run writes nothing")
        r = sb.run("brb_restore_rows.py", "--from", "comics_inventory_2611_2342.xlsx", "--entry", "6897", "--apply")
        rows = sb.newest()
        self.assertEqual([x["Title"] for x in rows], ["X-Men", "Wolverine"], r.stdout + r.stderr)
        self.assertEqual(rows[1]["Signed By"], "Chris Claremont")
        r = sb.run("brb_restore_rows.py", "--from", "comics_inventory_2611_2342.xlsx", "--entry", "6897")
        self.assertIn("rows to restore: 0", r.stdout, "second run adds nothing")

    # ── Arc re-review: blanks -> FILL, agreement -> SAME, clash -> DIFFERENT (Nov 26) ──
    def test_arc_review_report(self):
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Publisher", "Box #", "Story Arc"],
                [["Jean Grey", 1, 2026, 3, "Marvel", "102", ""], ["Thor", 803, 2026, 7, "Marvel", "102", "Muspelheim"],
                 ["Batman", 50, 2018, 3, "DC", "9", "The Wedding"], ["Void Rivals", 36, 2026, 1, "Image", "103", ""]])
        r = sb.run("brb_arc_review.py", "--targets")
        self.assertEqual(open(sb.p("arc_targets_full.csv")).read().count("\n"), 4, r.stdout + r.stderr)  # header + 3 Marvel/DC
        open(sb.p("arc_extracted_full.csv"), "w").write(
            "title,sheet_volume,issue,year,Story Arc,Arc Part,Arc Length,Finale Issue #,Crossover Event (Fandom),Arc Confidence,Arc Source\n"
            "Jean Grey,3,1,2026,Phoenix Reborn,1,5,,,Stated,x\nThor,7,803,2026,Muspelheim,4,,,,Stated,x\n"
            "Batman,3,50,2018,Something Else,,,,,Stated,x\n")
        r = sb.run("brb_arc_review.py", "--report")
        rep = {x["title"]: x["status"] for x in csv.DictReader(open(sb.p("arc_review_report.csv")))}
        self.assertEqual(rep, {"Jean Grey": "FILL", "Batman": "DIFFERENT"}, r.stdout + r.stderr)
        self.assertIn("SAME", r.stdout)

    # ── Intake: a shifted row stops everything; the arc column lands in Story Arc (Nov 26) ──
    def test_intake_shape_check_and_arc(self):
        sb = self.sb
        hdr = ["Title", "Issue #", "Year", "Volume", "Publisher", "Box #", "Era", "Date Added", "Story Arc", "Condition", "Signed?"]
        sb.xlsx(hdr, [["Old", 1, 2000, 1, "DC", "5", "Modern", "", "", "NM", "NO"]])
        open(sb.p("bad.csv"), "w").write("title,issue,year,volume,publisher,box,era,arc,cover_price,condition,seller_notes,signed,signed_by,\n"
                                         "X,5,2021,1,Marvel,106,Modern,,,4.99,NM,Cover A (Signed),YES,Someone\n")
        r = sb.run("brb_add_intake.py", "--csv", "bad.csv", "--apply")
        self.assertIn("INTAKE STOPPED", r.stdout, r.stdout + r.stderr)
        self.assertEqual(len(sb.newest()), 1)                          # nothing written
        open(sb.p("good.csv"), "w").write("title,issue,year,volume,publisher,box,era,arc,condition,signed,signed_by\n"
                                          "G.I. Joe,28,2026,1,Image,103,Modern,Night Force,NM,NO,\n")
        r = sb.run("brb_add_intake.py", "--csv", "good.csv", "--apply")
        new = [x for x in sb.newest() if x["Title"] == "G.I. Joe"]
        self.assertEqual(new[0]["Story Arc"], "Night Force", r.stdout + r.stderr)
        r = sb.run("brb_add_intake.py", "--csv", "good.csv", "--apply")     # same file again = double intake
        self.assertIn("ALREADY IN BOX 103", r.stdout, r.stdout + r.stderr)
        self.assertEqual(len([x for x in sb.newest() if x["Title"] == "G.I. Joe"]), 1)
        # Dec 3: a duplicate no longer halts the intake - it is skipped + logged, the rest goes in
        open(sb.p("mixed.csv"), "w").write("title,issue,year,volume,publisher,box,era\n"
                                           "G.I. Joe,28,2026,1,Image,103,Modern\n"
                                           "Void Rivals,36,2026,1,Image,103,Modern\n")
        r = sb.run("brb_add_intake.py", "--csv", "mixed.csv", "--apply")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        rows = sb.newest()
        self.assertEqual(len([x for x in rows if x["Title"] == "G.I. Joe"]), 1)           # not added twice
        self.assertEqual(len([x for x in rows if x["Title"] == "Void Rivals"]), 1)        # the new book went in
        log = list(csv.DictReader(open(sb.p("intake_duplicates.csv"))))
        self.assertEqual([(x["title"], x["issue"], x["box"]) for x in log][-1], ("G.I. Joe", "28", "103"))

    # ── One run at a time: a second run waits, then starts by itself (Nov 26) ──
    def test_second_run_waits_for_the_first(self):
        import fcntl
        sb = self.sb
        f = open(sb.p(".brb_run.lock"), "a+")
        fcntl.flock(f, fcntl.LOCK_EX)                      # a "run" is going
        e = dict(os.environ, HOME=sb.p("home"), BRB_LOCK_EVERY="1")
        e.pop("BRB_LOCK_PID", None)
        code = f"import sys; sys.path.insert(0, {sb.dir!r}); import brb_runlock as L; L.wait_for_turn('second'); print('RAN', L.LOCK)"
        pr = subprocess.Popen([sys.executable, "-c", code], cwd=sb.dir, env=e, stdout=subprocess.PIPE, text=True)
        first = pr.stdout.readline()                       # blocks until it reports waiting
        self.assertIn("another run is going", first)
        self.assertIsNone(pr.poll(), "second run must wait while the first holds the lock")
        fcntl.flock(f, fcntl.LOCK_UN); f.close()           # first run ends
        out = pr.communicate(timeout=20)[0]
        self.assertIn("RAN", out); self.assertIn("starting now", out)

    # ── New intakes get arcs: books added after the bulk arc fetch (Nov 26) ──
    def test_arc_new_targets_only_new_blank_books(self):
        sb = self.sb
        sb.xlsx(["Title", "Issue #", "Year", "Volume", "Publisher", "Box #", "Story Arc"],
                [["Jean Grey", 1, 2026, 1, "Marvel", "102", ""], ["Thor", 803, 2026, 7, "Marvel", "102", "Muspelheim"],
                 ["Void Rivals", 36, 2026, 1, "Image", "103", ""], ["The Flash", 112, 1996, 2, "DC", "5", ""]])
        open(sb.p("arc_targets.csv"), "w").write("rid,wiki,series_key,title,sheet_volume,issue,year\n"
                                                 "8558,DC,DC|The Flash|2,The Flash,2,112.0,1996\n")
        for s in ("brb_arc_fetch.py", "brb_arc_extract.py"):
            open(sb.p(s), "w").write("pass\n")            # no network in tests
        open(sb.p("arc_extracted.csv"), "w").write(
            "title,sheet_volume,issue,year,Story Arc,Arc Part,Arc Length,Finale Issue #,Crossover Event (Fandom),Arc Confidence,Arc Source\n"
            "Jean Grey,1,1,2026,Phoenix Reborn,1,5,,,Stated,x\nThe Flash,2,112,1996,Old Arc,,,,,Stated,x\n")
        r = sb.run("brb_arc_new.py", "--apply")
        rows = {(x["Title"], str(x["Issue #"])): x for x in sb.newest()}
        self.assertEqual(rows[("Jean Grey", "1")]["Story Arc"], "Phoenix Reborn", r.stdout + r.stderr)
        self.assertFalse(rows[("The Flash", "112")]["Story Arc"])      # bulk target: left to the bulk run
        self.assertEqual(rows[("Thor", "803")]["Story Arc"], "Muspelheim")
        self.assertEqual(open(sb.p("arc_targets.csv")).read().count("\n"), 2)   # git-tracked file untouched

    # ── Memory Alpha links: Creators section + issue-style URL (Nov 26) ───────
    def test_memory_alpha_link_and_creators(self):
        import brb_apply_fandom_pages as F
        base, title, vol, iss = F.parse_url("https://memory-alpha.fandom.com/wiki/Star_Trek,_Issue_1_(2026)")
        self.assertEqual((title, vol, iss), ("Star Trek", "ISSUE:c:2026", "1"))
        wt = ("{{sidebar comic\n|published  = {{d|23|September|2026}}\n|year = [[2407]]\n}}\n"
              "==Background information==\n=== Creators ===\n<div>\n* Writers\n** [[Christopher Cantwell]]\n"
              "*Artist\n**[[Dennis Menheere]]\n**[[Jodie Troutman]] (Letterer)\n*Editors\n**[[Someone]]\n==External link==\n")
        c = F.section_creators(wt)
        self.assertEqual(c["writer"], ["Christopher Cantwell"])
        self.assertEqual(c["artist"], ["Dennis Menheere"])          # letterer is not the artist
        self.assertEqual(c["cover"], [])


    # ── clearing a cell: ws.cell(r, c, None) is a no-op in openpyxl ───────────
    def test_apply_renames_actually_clears_flag(self):
        # Bug: brb_apply_renames used ws.cell(row, NCOL, None) to clear the
        # 'check title' note - openpyxl ignores value=None, so the flag survived.
        sb = self.sb
        H = ["Title", "Issue #", "Year", "Box #", "Issue Note"]
        rows = [[f"Filler {i}", "1", "2020", "1", None] for i in range(2, 819)]
        rows.append(["Avengers and Moon Girl", "1", "2024", "102", "check title"])   # row 819
        sb.xlsx(H, rows)
        r = sb.run("brb_apply_renames.py")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("CONTAMINATION (non Title/Note diffs): 0", r.stdout)
        out = sb.newest()
        row819 = out[819 - 2]
        self.assertEqual(row819["Title"], "Avengers & Moon Girl")
        self.assertIn(row819["Issue Note"], (None, ""), "flag cell must actually be emptied")
        self.assertTrue(all(o["Issue Note"] is None for o in out[:5]))

class EbayIssueQuery(unittest.TestCase):
    """Nov 30: '#21'-style issues lost their number in the eBay query -> a whole run shared one price."""
    def test_issue_number_survives_hash_and_suffixes(self):
        import brb_ebay_pricing as m
        self.assertEqual([m.issue_query_str(v) for v in ["#21", "#3 of 4", "#4 [Legacy #649]", "21.0", "12.1", "Annual", None]],
                         ["21", "3", "4", "21", "12.1", "", ""])

    def test_bad_issue_only_picks_exactly_the_mispriced(self):
        import brb_ebay_pricing as m
        self.assertEqual([m.old_issue_parse_failed(v) for v in ["#21", "12.1", "21", "21.0", "Annual", ""]],
                         [True, True, False, False, False, False])


class CvUndatedAndAuditSort(unittest.TestCase):
    """Nov 30: undated CV subtitle matches slipped the year gate (Transformers <- Transformers: Classics);
    brb_cover_audit crashed sorting int vs str Issue #."""
    def test_undated_subtitle_match_rejected(self):
        import brb_cv_covers as m
        self.assertFalse(m.undated_ok("Transformers", "Transformers: Classics", None))
        self.assertFalse(m.undated_ok("Masters of the Universe", "Masters of the Universe: Legends of Eternia", ""))
        self.assertTrue(m.undated_ok("Transformers", "Transformers", None))          # same series, no date: allowed
        self.assertTrue(m.undated_ok("Transformers", "Transformers: Classics", "2011-05-01"))  # dated: proxy gate decides

    def test_cover_audit_sort_handles_mixed_issue_types(self):
        import ast
        src = open(os.path.join(REPO, "brb_cover_audit.py")).read()
        fn = next(n for n in ast.parse(src).body if isinstance(n, ast.FunctionDef) and n.name == "sort_key")
        ns = {}; exec(compile(ast.Module([fn], []), "sk", "exec"), ns)
        rows = [(5, "Batman", 12, 2010, 2015), (5, "Batman", "12.1", 2010, 2015), (9, "X", "1", 1990, 1999)]
        self.assertEqual(sorted(rows, key=ns["sort_key"], reverse=True)[0][0], 9)


class CoverEraBuckets(unittest.TestCase):
    """Nov 30: 463 covers >2y off the row year - sort into cover-wrong / check-the-book / fix-the-link."""
    def test_buckets(self):
        import brb_cover_era as m
        self.assertEqual(m.bucket(2017, 1942, "fandom-dc-yg", 0, 0), "A")          # old cover on modern book
        self.assertEqual(m.bucket(2001, 2014, "", 8, 11), "B1")                    # run agrees with sheet
        self.assertEqual(m.bucket(1972, 2012, "", 0, 9), "B2")                     # whole run disagrees
        self.assertEqual(m.bucket(1999, 2010, "", 1, 2), "B3")                     # too little evidence
        self.assertEqual(m.bucket(2017, 1942, "fandom-page", 0, 0), "LINK")        # links are re-applied: fix the link

    def test_lookup_matches_app_priority(self):
        import brb_cover_era as m
        cov = {"X|||1": {"url": "legacy"}, "X|||1|||2": {"url": None}}
        self.assertEqual(m.lookup(cov, "X", "1", "2")[1], "X|||1|||2")             # blanked vol key blocks legacy
        self.assertEqual(m.lookup(cov, "X", "1", "1")[1], "X|||1")


class CoverCarry(unittest.TestCase):
    """Dec 2: volume fixes left 402 covers under the old key - carry them, year-gated, idempotent."""
    def test_carry_year_gated_and_idempotent(self):
        import brb_cover_carry as m
        fx = [{"title": "Hawkeye", "issue": "3", "box": "1", "year": "2012", "volume": "5", "set": {"Volume": "4"}, "old": {"Volume": "5"}},
              {"title": "Hawkeye", "issue": "9", "box": "1", "year": "2012", "volume": "5", "set": {"Volume": "4"}, "old": {"Volume": "5"}},
              {"title": "The Titans", "issue": "2", "box": "1", "year": "1999", "volume": "1", "set": {"Title": "Titans"}, "old": {"Title": "The Titans"}},
              {"title": "X", "issue": "1", "box": "1", "year": "2020", "volume": "1", "set": {"Volume": "2"}, "old": {"Volume": "1"}}]
        cov = {"Hawkeye|||3|||5": {"url": "a", "date": "2012"},          # right year -> carried
               "Hawkeye|||9|||5": {"url": "b", "date": "2016"},          # wrong-volume cover -> stays
               "The Titans|||2|||1": {"url": "c", "date": "1999-05"},    # title fix -> carried
               "X|||1|||1": {"url": "d"},                                # undated -> reported only
               "X|||1|||2": None}
        moves, undated, wrong = m.carry(fx, cov)
        self.assertEqual(sorted(n for _, n, _ in moves), ["Hawkeye|||3|||4", "Titans|||2|||1"])
        self.assertEqual(len(wrong), 1); self.assertEqual(len(undated), 1)
        for _, n, e in moves: cov[n] = e
        self.assertEqual(m.carry(fx, cov)[0], [])                        # second run changes nothing
        cov2 = {"Hawkeye|||3|||5": {"url": "a", "date": "2012"}, "Hawkeye|||3|||4": {"url": "keep"}}
        self.assertEqual(m.carry(fx[:1], cov2)[0], [])                   # never overwrites an existing cover

    def test_carry_only_to_keys_a_book_really_uses(self):
        """Dec 10: every fix list is read now, so a list that was never applied must not seed a cover."""
        import brb_cover_carry as m
        fx = [{"title": "Hawkeye", "issue": "3", "box": "1", "year": "2012", "volume": "5", "set": {"Volume": "4"}, "old": {"Volume": "5"}}]
        cov = {"Hawkeye|||3|||5": {"url": "a", "date": "2012"}}
        self.assertEqual(m.carry(fx, cov, live={})[0], [])                                   # no book at the new key
        self.assertEqual(m.carry(fx, cov, live={"Hawkeye|||3|||4": {1990}})[0], [])          # a different-era book
        self.assertEqual(len(m.carry(fx, cov, live={"Hawkeye|||3|||4": {2012}})[0]), 1)       # the fixed book itself


class CoverRestore(unittest.TestCase):
    """Dec 2: a stale proxy save wiped 384 refill covers - restore only lost refill/link covers."""
    def test_restorable(self):
        import brb_cover_restore as m
        ref = {"A|||1|||1": {"url": "a", "source": "fandom-marvel-yg"},   # dropped -> restore
               "B|||1|||1": {"url": "b", "source": "fandom-page"},        # blanked -> restore
               "C|||1|||1": {"url": "c", "source": "comicvine"},          # other source -> leave
               "D|||1|||1": {"url": "d", "source": "fandom-dc-yg"}}       # still there -> leave
        cur = {"B|||1|||1": {"url": None}, "D|||1|||1": {"url": "new"}}
        self.assertEqual(sorted(m.restorable(ref, cur)), ["A|||1|||1", "B|||1|||1"])
        cur.update(m.restorable(ref, cur))
        self.assertEqual(m.restorable(ref, cur), {})                      # second run: nothing


class BrbKeys(unittest.TestCase):
    """Dec 30 (Senior QA #1): one shared 'same book' key - every rule the 31 old normalizers disagreed on."""
    def setUp(self):
        import brb_keys
        self.k = brb_keys

    def test_same_titles(self):
        t = self.k.title_key
        for a, b in [("Spider-Man", "Spider Man"), ("X-Men: Phoenix — Endsong", "X-Men: Phoenix Endsong"),
                     ("Journey Into Mystery", "Journey into Mystery"), ("Batman & Robin", "Batman and Robin"),
                     ("World’s Finest", "World's Finest"), ("Avengers ", "Avengers"), ("X-Men – Red", "X-Men - Red"),
                     ("The Immortal Iron Fist", "Immortal Iron Fist"), ("What If...?", "What If?"), ("Pokémon", "Pokemon")]:
            self.assertEqual(t(a), t(b), (a, b))

    def test_different_titles(self):
        t = self.k.title_key
        for a, b in [("X-Men", "X-Men '92"), ("Thor", "Author"), ("Hulk", "Red Hulk"), ("Superman", "Superman/Batman"),
                     ("Captain America", "Captain America: Sam Wilson"), ("Avengers", "Avengers Annual"),
                     ("The Ω Hulk", "Hulk"), ("Flash", "Flashpoint")]:
            self.assertNotEqual(t(a), t(b), (a, b))

    def test_issue_volume_year(self):
        self.assertEqual(self.k.issue_key("#007"), "7"); self.assertEqual(self.k.issue_key(7.0), "7")
        self.assertEqual(self.k.issue_key("1.5"), "1.5"); self.assertEqual(self.k.issue_key("Annual  2"), "annual 2")
        self.assertEqual(self.k.volume_key(""), "1"); self.assertEqual(self.k.volume_key("Vol 3"), "3"); self.assertEqual(self.k.volume_key(3.0), "3")
        self.assertEqual(self.k.year_key("2025-12-17"), "2025"); self.assertEqual(self.k.year_key(""), "")

    def test_every_title_normalizer_agrees(self):
        """Dec 30 (QA phase 2): every title key in brb_*.py / tools/*.py passes the shared rules - a new script with its
        own nt()/norm() that splits 'Batman & Robin' or keeps 'The' fails here. Non-title normalizers are listed by name
        in tests/qa_title_keys.py NOT_TITLE_KEYS."""
        r = subprocess.run([sys.executable, os.path.join(REPO, "tests", "qa_title_keys.py")], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout[-1500:])

    def test_dupe_key_and_its_users(self):
        dk = self.k.dupe_key
        self.assertEqual(dk("Wildcats: Version 3.0", "2", float("nan"), 2002.0, "70"), dk("Wildcats Version 3.0", "#2", "1", "2002", "70"))
        self.assertNotEqual(dk("Avengers", "1", "4", "2010"), dk("Avengers", "1", "5", "2012"))
        for f in ("brb_validate.py", "brb_flag_dups.py"):
            self.assertIn("dupe_key(", open(os.path.join(REPO, f), encoding="utf-8").read(), f)
        ts = open(os.path.join(REPO, "artifacts/comics-inventory/src/lib/dupes.ts"), encoding="utf-8").read()
        self.assertIn("bookKey(", ts)

    def test_volume_and_year_separate_lookalikes(self):
        sb = self.k.same_book
        self.assertFalse(sb(dict(Title="The Marvels", Issue="2", Volume="1", Year="2021"), dict(Title="Marvels", Issue="2", Volume="1", Year="1994")))
        self.assertFalse(sb(dict(Title="Guardians of the Galaxy", Issue="8", Volume="7"), dict(Title="Guardians of the Galaxy", Issue="#8", Volume="8")))
        self.assertTrue(sb(dict(Title="Avengers", Issue="0", Volume="6", Year="2015"), {"title": "Avengers", "Issue #": "#0", "vol": 6.0, "year": 2015}))
        self.assertTrue(sb(dict(Title="Absolute Flash", Issue="10", Volume="1", Year="2025"), dict(Title="Absolute Flash", Issue="10", Volume="1", Year="2026"), year_slack=1))


class FixListCellsAreYours(unittest.TestCase):
    """Dec 30: fix_hulk11_event_1229 cleared a wrong 'House of M' event; step 4c (fill-only arcs) refilled the blank
    cell in the same run. Any cell a fix list sets - even to blank - is skipped by the arc writer."""
    def test_hulk_event_is_fixed(self):
        import brb_lock
        brb_lock._fixcells = None
        self.assertTrue(brb_lock.cell_fixed("Hulk", "#11", "22", "2", "Crossover Event (Fandom)"))
        self.assertTrue(brb_lock.cell_fixed("hulk", 11, "22", 2.0, "Crossover Event (Fandom)"))
        self.assertFalse(brb_lock.cell_fixed("Hulk", "11", "22", "2", "Story Arc"))          # other column: free
        self.assertFalse(brb_lock.cell_fixed("Hulk", "11", "22", "1", "Crossover Event (Fandom)"))  # other volume
        self.assertFalse(brb_lock.cell_fixed("Hulk", "12", "22", "2", "Crossover Event (Fandom)"))

    def test_new_title_is_locked_too(self):
        """Dec 30: fix_year_clashes renamed Batman: Black and White #1 (2013) -> 'Batman Black and White'; step 2b's alias
        put the old title back. The lock must hold under the NEW title, and the alias step must check it."""
        import brb_lock
        brb_lock._fixcells = None
        self.assertTrue(brb_lock.cell_fixed("Batman Black and White", "1", "57", "1", "Title"))
        src = open(os.path.join(REPO, "brb_apply_title_aliases.py"), encoding="utf-8").read()
        self.assertIn("cell_fixed(", src)

    def test_apply_arcs_checks_it(self):
        src = open(os.path.join(REPO, "brb_apply_arcs.py"), encoding="utf-8").read()
        self.assertIn("cell_fixed(", src)


class SolicitsSpanEveryMonth(unittest.TestCase):
    """Dec 29: step 7i fetched only the month 3 days ahead, so the Dec 30 drop never reached the 3-week home rail."""
    def test_months_cover_three_weeks(self):
        src = open(os.path.join(REPO, "brb_all.py"), encoding="utf-8").read()
        self.assertIn("for d in (0, 3, 24)", src)
        self.assertIn("items=items, ahead=ahead", src)


class OwnPageWithAndWithoutThe(unittest.TestCase):
    """Dec 29 (Robert): every own-page lookup tries the title with AND without "The" and keeps the page whose year
    fits - The Marvels #2 (2021) had been read as Marvels Vol 1 (1994); Deadman #6 (2026) as Deadman Vol 1 (1985)."""
    def setUp(self):
        sys.path.insert(0, os.path.join(REPO, "tools"))
        import full_sweep
        self.f = full_sweep
        self.cache = {"marvel|Marvels Vol 1 2": {"exists": True, "year": "1994"},
                      "marvel|The Marvels Vol 1 2": {"exists": True, "year": "2021"},
                      "dc|Deadman Vol 1 6": {"exists": True, "year": "1985"},
                      "dc|The Deadman Vol 1 6": {"exists": True, "year": "2027"},
                      "dc|Legend of Wonder Woman Vol 2 1": {"exists": False},
                      "dc|The Legend of Wonder Woman Vol 2 1": {"exists": True, "year": "2016"}}

    def pick(self, t, y, pub, wiki):
        return self.f.pick_page(dict(Title=t, Issue="2" if "Marvels" in t else "6" if t == "Deadman" else "1",
                                     Volume="2" if "Legend" in t else "1", Year=y, Publisher=pub), wiki, self.cache)[0]

    def test_year_fit_wins(self):
        self.assertEqual(self.pick("The Marvels", "2021", "Marvel", "marvel"), "The Marvels Vol 1 2")
        self.assertEqual(self.pick("Marvels", "1994", "Marvel", "marvel"), "Marvels Vol 1 2")
        self.assertEqual(self.pick("Deadman", "2026", "DC Comics", "dc"), "The Deadman Vol 1 6")
        self.assertEqual(self.pick("Deadman", "1985", "DC Comics", "dc"), "Deadman Vol 1 6")

    def test_missing_spelling_falls_back(self):
        self.assertEqual(self.pick("Legend of Wonder Woman", "2016", "DC Comics", "dc"), "The Legend of Wonder Woman Vol 2 1")

    def test_both_spellings_listed(self):
        self.assertEqual(self.f.own_titles(dict(Title="The Intimates", Issue="1", Volume="1", Year="2005", Publisher="DC Comics")),
                         ["The Intimates Vol 1 1", "Intimates Vol 1 1"])


class YearLocks(unittest.TestCase):
    """Dec 2: Flash #199 (2003) and Transformers #35 (2026) were set by year lists, then put back to
    their stale on-sale years because the lock only read *fix*.json."""
    def test_year_lists_are_locks(self):
        import brb_year_from_pubdate as m
        locks = m.reviewed_years()
        self.assertEqual(locks.get(("the flash", "199", "88")), "2003")
        self.assertEqual(locks.get(("transformers", "35", "103")), "2026")
        self.assertIn("*_year_*.json", m.LOCK_GLOBS)


class ExtrapolateGuesses(unittest.TestCase):
    """Dec 3: the same 49 dead cover guesses came back every run - own volume first, never re-send."""
    def test_own_volume_first_then_sibling(self):
        import brb_extrapolate_covers as m
        u = m.guess_urls("https://marvel.fandom.com", "Age_of_Apocalypse", "1", "2", "20")
        self.assertEqual(u, ["https://marvel.fandom.com/wiki/Age_of_Apocalypse_Vol_2_20",
                             "https://marvel.fandom.com/wiki/Age_of_Apocalypse_Vol_1_20"])
        self.assertEqual(len(m.guess_urls("b", "X", "3", "3", "1")), 1)            # same volume: one guess

    def test_tried_urls_wait(self):
        import brb_extrapolate_covers as m, datetime as d
        today = d.date(2026, 12, 3)
        self.assertFalse(m.fresh("u", {"u": "2026-11-20"}, today))                # sent 13 days ago
        self.assertTrue(m.fresh("u", {"u": "2026-09-01"}, today))                 # 93 days ago -> retry
        self.assertTrue(m.fresh("v", {"u": "2026-11-20"}, today))                 # never sent


class FandomLinkShapes(unittest.TestCase):
    """Nov 30: G.I. Joe wiki pages are '<Series>_<N>' - they used to be silently skipped."""
    def test_series_number_pages_parse(self):
        import brb_apply_fandom_pages as m
        self.assertEqual(m.parse_url("https://gijoe.fandom.com/wiki/G.I._Joe_(Skybound)_28"),
                         ("https://gijoe.fandom.com/api.php", "G.I. Joe (Skybound)", "ISSUE:s:", "28"))
        self.assertEqual(m.parse_url("https://marvel.fandom.com/wiki/Ultimate_Avengers_Vol_1_15")[1:], ("Ultimate Avengers", "1", "15"))
        self.assertIsNone(m.parse_url("https://dc.fandom.com/wiki/Batman"))

    def test_zero_padded_issue_pages(self):
        """Dec 9: gijoe.fandom.com/wiki/Scarlett_(Skybound)_01 - single digits are padded on that wiki."""
        import brb_apply_fandom_pages as m
        base, title, vol, iss = m.parse_url("https://gijoe.fandom.com/wiki/Scarlett_(Skybound)_01")
        self.assertEqual((title, vol, iss), ("Scarlett (Skybound)", "ISSUE:s:", "1"))
        asked = []
        real = m._fetch_page
        try:
            m._fetch_page = lambda b, t, v, i: asked.append(i) or (("x.jpg", "2025-01-00", 2025, {}) if i == "01" else None)
            m._PAGE_CACHE.clear()
            self.assertEqual(m.fetch_page(base, title, vol, iss)[0], "x.jpg")
            self.assertEqual(asked, ["1", "01"])
        finally:
            m._fetch_page = real; m._PAGE_CACHE.clear()


class YearConflicts(unittest.TestCase):
    """Nov 30: the cover year-gate now reports pages that exist but disagree with the sheet's Year."""
    def test_only_3_plus_years_off_count(self):
        import brb_cover_yeargate as m
        got = m.near_misses([{"wiki_year": 2010}, {"wiki_year": 2011}, {"wiki_year": 2016}, {"wiki_year": None}], 2013)
        self.assertEqual([g["wiki_year"] for g in got], [2010, 2016])

    def test_page_url_is_a_wiki_link(self):
        import brb_cover_yeargate as m
        self.assertEqual(m.page_url("https://dc.fandom.com/api.php", "Earth 2", "1", "21"),
                         "https://dc.fandom.com/wiki/Earth_2_Vol_1_21")


class DcSolicits(unittest.TestCase):
    """Nov 30: DC covers from dc.com (primary) + comixnow (backup), parsed offline."""
    def test_series_keys_match_across_sources(self):
        import brb_dc_solicits as m
        self.assertEqual(m.key("The Doom Patrol (2026-)"), m.key("Doom Patrol"))
        self.assertEqual(m.key("Batman/Superman: World's Finest (2022-)"), m.key("batman superman worlds finest"))

    def test_dc_listing_and_comixnow_filename(self):
        import brb_dc_solicits as m
        html = '{\\"__typename\\":\\"DC_ComicBook\\",\\"title\\":{\\"en_US\\":{\\"short\\":\\"Absolute Flash (2025-) #22\\"}},\\"linkUrl\\":\\"/comics/absolute-flash-2025/absolute-flash-2025-22\\",\\"featuredImage\\":{\\"imageUrl\\":\\"https://static.dc.com/x/0.jpg\\"}}'
        self.assertEqual(m.dc_listing(html), [("Absolute Flash", "22", "/comics/absolute-flash-2025/absolute-flash-2025-22", "https://static.dc.com/x/0.jpg", "")])
        g = m.COVER_RE.findall("https://cdn2.comixnow.com/i/comix/dc/solit/2026/12/20261202-batgirl-26-1.jpg")
        self.assertEqual([(d, slug, iss) for _, d, slug, iss in g], [("20261202", "batgirl", "26")])


class ImageSolicits(unittest.TestCase):
    """Nov 29: brb_image_solicits parses imagecomics.com without the network."""
    def test_single_issues_only_and_cover_a_preferred(self):
        import brb_image_solicits as m
        html = "".join(f'<a href="https://imagecomics.com/comics/releases/{r}">' for r in [
            "void-rivals-35-cvr-a-lorenzo-de-felici", "void-rivals-35-cvr-b-x", "void-rivals-36",
            "void-rivals-tp-vol-4", "void-rivals-deluxe-edition-book-3-hc", "void-rivals-vol-6-tp",
            "void-rivals-x-transformers-1"])
        got = m.issue_links("void-rivals", html)
        self.assertEqual(got, {35: "void-rivals-35-cvr-a-lorenzo-de-felici", 36: "void-rivals-36"})

    def test_month_bounds_wraps_december(self):
        import brb_image_solicits as m, datetime as dt
        self.assertEqual(m.month_bounds("2026-12"), (dt.date(2026, 12, 1), dt.date(2027, 1, 1)))

    def test_pull_titles_reads_image_and_other(self):
        import brb_image_solicits as m
        t = m.pull_titles()
        self.assertIn("Void Rivals", t)
        self.assertNotIn("Batgirl", t)



class RepeatLookups(unittest.TestCase):
    """Dec 3: brb_all re-asked the wikis / Comic Vine about the same misses every run, and steps 5/6
    refilled the on-sale date step 7 had just cleared (3 cells flipped every run)."""
    def test_ledger_waits_then_retries_and_fix_is_new_key(self):
        import datetime as d, tempfile
        from brb_ledger import Ledger, key
        root = tempfile.mkdtemp()
        L = Ledger("t", days=30, root=root, today=d.date(2026, 12, 3))
        k = key("Storm", "1", "14", "2015")
        self.assertTrue(L.fresh(k)); L.miss(k); L.save()
        L2 = Ledger("t", days=30, root=root, today=d.date(2026, 12, 20))
        self.assertFalse(L2.fresh(k))                                           # 17 days: skip
        self.assertTrue(L2.fresh(key("Storm", "3", "14", "2015")))              # volume fixed: new key
        self.assertTrue(Ledger("t", days=30, root=root, today=d.date(2027, 1, 10)).fresh(k))   # 38 days: retry
        self.assertIn("skipped 1", L2.note())

    def test_locked_year_blocks_wrong_era_date(self):
        from brb_year_from_pubdate import locked_conflict
        locks = {("the flash", "199", "54"): "2003"}
        self.assertTrue(locked_conflict(locks, "The Flash", "#199", "54", "1967-08-31"))
        self.assertFalse(locked_conflict(locks, "The Flash", "199", "54", "2003-06-00"))
        self.assertFalse(locked_conflict(locks, "The Flash", "199", "12", "1967-08-31"))   # other copy: not locked
        self.assertFalse(locked_conflict({}, "X", "1", "1", "1967"))

    def test_two_volumes_one_box_both_locked(self):
        """Dec 29: GotG #8 box 17 = Vol 7 (2021) and Vol 8 (2024); only 2024 was kept as the lock,
        so step 7 put the Vol 7 copy back to its stale 2019 on-sale year."""
        from brb_year_from_pubdate import locked_conflict, reviewed_year_sets
        locks = {("guardians of the galaxy", "8", "17"): {"2021", "2024"}}
        self.assertFalse(locked_conflict(locks, "Guardians of the Galaxy", "8", "17", "2020-11-04"))
        self.assertFalse(locked_conflict(locks, "Guardians of the Galaxy", "8", "17", "2023-11-08"))
        self.assertTrue(locked_conflict(locks, "Guardians of the Galaxy", "8", "17", "2019-03-27"))
        self.assertEqual(reviewed_year_sets().get(("guardians of the galaxy", "8", "17")) >= {"2021", "2024"}, True)

    def test_arcs_second_run_writes_nothing(self):
        sb = Sandbox()
        try:
            H = ["Title", "Issue #", "Volume", "Year", "Box #", "Story Arc", "Arc Part", "Arc Length",
                 "Finale Issue #", "Crossover Event (Fandom)", "Arc Confidence", "Arc Source"]
            sb.xlsx(H, [["Foo", 1, 1, 2020, "5", None, None, None, None, None, None, None]])
            open(sb.p("x.csv"), "w").write("title,sheet_volume,issue,year,Story Arc,Arc Part,Arc Length,Finale Issue #,"
                                           "Crossover Event (Fandom),Arc Confidence,Arc Source\nFoo,1,1,2020,An Arc,1,2,2,,Stated,u\n")
            sb.run("brb_apply_arcs.py", "--csv", "x.csv", "--fill-only", "--apply")
            self.assertEqual(sb.newest()[0]["Story Arc"], "An Arc")
            out = sb.run("brb_apply_arcs.py", "--csv", "x.csv", "--fill-only", "--apply")
            self.assertIn("nothing changed", out.stdout, out.stdout + out.stderr)
            self.assertNotIn("WROTE", out.stdout)
        finally:
            shutil.rmtree(sb.dir, ignore_errors=True)



class RelinkIsAuto(unittest.TestCase):
    """Dec 3: a re-sent archived link rewrote Wolverine #30 (2026) to 1990 and put Teen Titans #1
    back to Vol 1 - re-sent links must be auto (year-gated, never move Year/Volume)."""
    def test_relink_records_are_auto(self):
        src = open(os.path.join(REPO, "brb_relink.py")).read()
        self.assertIn('{**rec, "auto": True', src)
        src2 = open(os.path.join(REPO, "brb_apply_fandom_pages.py")).read()
        self.assertIn('bool(_r.get("auto"))', src2)        # fandom pages treats it as machine-made



class CreditsCvLoopSafe(unittest.TestCase):
    """Dec 4: brb_credits_cv runs hourly in brb_long_run.sh - it must be capped by the guard,
    remember misses, and never remember a THROTTLED lookup as a miss."""
    def test_guard_limit_and_ledger(self):
        import brb_guard
        self.assertIn("cv_credits", brb_guard.LIMITS)
        src = open(os.path.join(REPO, "brb_credits_cv.py")).read()
        self.assertIn('check("cv_credits"', src)
        self.assertIn('Ledger("credits_cv"', src)
        self.assertEqual(src.count("            if not THROTTLED:"), 2)   # both miss paths skip when throttled
        self.assertIn("elif not THROTTLED:", src)

    def test_long_run_script_parses(self):
        r = subprocess.run(["bash", "-n", os.path.join(REPO, "brb_long_run.sh")], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)


class CvCoversRemembersMisses(unittest.TestCase):
    """Dec 7: the long run re-asked Comic Vine about the same 60 books every hour (1 filled, 28 rejected)."""
    def test_misses_go_to_the_ledger_and_are_skipped(self):
        src = open(os.path.join(REPO, "brb_cv_covers.py")).read()
        self.assertIn('Ledger("cv_covers")', src)
        self.assertGreaterEqual(src.count("led.miss(lk)"), 3, "wrong-title, undated and no-cover all count as misses")
        self.assertIn("led.fresh(lkey(t, vol, iss, yr))", src)
        self.assertIn("led.save()", src)


class EbayCompTitleCheck(unittest.TestCase):
    """Dec 4: Absolute Superman #19 priced from #1 slabs / ratio variants ($70 est vs ~$9 real)."""
    def test_only_raw_copies_of_this_issue_count(self):
        sys.path.insert(0, REPO)
        from brb_ebay_pricing import comp_title_ok as ok
        self.assertTrue(ok("Absolute Superman #19 Cover A Rafa Sandoval DC 2026", "19"))
        self.assertTrue(ok("ABSOLUTE SUPERMAN 19 (2026) NM", "19"))
        for bad in ("Absolute Superman #1 CGC 9.8", "Absolute Superman #19 1:25 Variant", "Absolute Superman #1 #19 lot",
                    "Absolute Superman #119", "Absolute Superman #19.1", "Absolute Superman #19 incentive"):
            self.assertFalse(ok(bad, "19"), bad)
        self.assertFalse(ok("Absolute Superman #19", "1"))
        self.assertTrue(ok("X-Men #1 1991 Jim Lee", "1"))

    def test_v2_signed_ranges_reprints_and_wrong_year_rejected(self):
        from brb_ebay_pricing import comp_title_ok as ok
        for bad, iss, yr in (("Absolute Batman #6 Signed Nick Dragotta COA", "6", 2025), ("Avengers Children's Crusade 1-9 complete", "4", 2010),
                             ("Journey into Mystery #1 1952 Atlas", "1", 2011), ("Immortal Hulk #1 2nd print", "1", 2018),
                             ("Absolute Batman #6 Virgin variant", "6", 2025), ("Absolute Batman #6 foil", "6", 2025)):
            self.assertFalse(ok(bad, iss, yr), bad)
        self.assertTrue(ok("Absolute Batman #6 Cover A NM 2025", "6", 2025))
        self.assertTrue(ok("Journey into Mystery #1 2011 Marvel", "1", 2011))

    def test_load_reads_clean_inventory_not_purged_tab(self):
        import openpyxl
        from brb_ebay_pricing import _load
        d = tempfile.mkdtemp(); f = os.path.join(d, "comics_inventory_0101_0000.xlsx")
        wb = openpyxl.Workbook(); a = wb.active; a.title = "🗑 Purged — Hallucinations"; a.append(["Title", "Issue #"]); a.append(["Ghost", 1])
        b = wb.create_sheet("✅ Clean Inventory"); b.append(["Title", "Issue #", "eBay Median Sold $"]); b.append(["Real", 2, 9.5])
        wb.save(f)
        df, name = _load(f)
        self.assertTrue(name.startswith("✅ Clean Inventory")); self.assertIn("eBay Median Sold $", df.columns)
        shutil.rmtree(d)

    def test_unconfirmed_key_is_not_exempt_from_price_gate(self):
        src = open(os.path.join(REPO, "brb_price_gate.py")).read()
        self.assertIn('and not unconfirmed:', src)



class TitleVolumeResolve(unittest.TestCase):
    """Dec 10: a book whose own Fandom page is missing / years off is re-homed only on TWO signals (year + creators)."""
    def setUp(self):
        sys.path.insert(0, os.path.join(REPO, "tools"))
        import title_volume_resolve as m
        self.m = m

    def book(self, **kw):
        b = {"title": "Titans", "base": "Titans", "vol": "1", "issue": "28", "year": 1980, "creators": {"wolfman", "perez"}}
        b.update(kw); return b

    def test_wrong_series_found_by_year_and_creators(self):
        c = {"New Teen Titans Vol 1 28": {"y": 1983, "c": ["wolfman", "perez"]}, "Titans Vol 1 28": {"y": 2001, "c": ["faerber"]}}
        self.assertEqual(self.m.decide(self.book(year=1983), c), ("title", "New Teen Titans Vol 1 28"))

    def test_same_series_other_volume_is_a_volume_fix(self):
        c = {"Titans Vol 3 28": {"y": 2018, "c": ["abnett"]}, "Titans Vol 1 28": {"y": 2001, "c": ["faerber"]}}
        self.assertEqual(self.m.decide(self.book(year=2018, creators={"abnett"}), c), ("volume", "Titans Vol 3 28"))

    def test_year_fit_without_creator_match_is_held(self):
        c = {"New Teen Titans Vol 1 28": {"y": 1980, "c": ["wolfman"]}}
        self.assertEqual(self.m.decide(self.book(creators={"someone"}), c)[0], "hold")

    def test_two_matching_pages_is_a_tie_not_a_guess(self):
        c = {"A Vol 1 28": {"y": 1980, "c": ["wolfman"]}, "B Vol 1 28": {"y": 1981, "c": ["wolfman"]}}
        self.assertEqual(self.m.decide(self.book(), c)[0], "hold")

    def test_other_issue_numbers_never_count(self):
        c = {"New Teen Titans Vol 1 2": {"y": 1980, "c": ["wolfman", "perez"]}}
        self.assertEqual(self.m.decide(self.book(), c)[0], "hold")

    def test_series_map_pointing_elsewhere_is_held_not_a_volume_fix(self):
        c = {"Absolute Green Lantern Vol 1 7": {"y": 2025, "c": ["ewing"]}}
        b = self.book(title="Green Lantern", base="Absolute Green Lantern", vol="7", issue="7", year=2024, creators={"ewing"})
        self.assertEqual(self.m.decide(b, c)[0], "hold")

    def test_no_sheet_creators_only_allows_a_volume_change(self):
        c = {"New Teen Titans Vol 1 28": {"y": 1980, "c": ["wolfman"]}}
        self.assertEqual(self.m.decide(self.book(creators=set()), c)[0], "hold")
        c = {"Titans Vol 2 28": {"y": 1980, "c": ["x"]}}
        self.assertEqual(self.m.decide(self.book(creators=set()), c), ("volume", "Titans Vol 2 28"))


class CvCreditsSafety(unittest.TestCase):
    """Dec 10: Comic Vine fills must fit the sheet's year (another volume otherwise), join like the sheet, and
    never take a variant-cover pile as the Cover Artist."""
    def test_credits_join_with_ampersand_and_prefer_penciler(self):
        import brb_credits_cv as m
        pc = [{"name": "Gail Simone", "role": "writer"}, {"name": "Ardian Syaf", "role": "penciler"},
              {"name": "Vicente Cifuentes", "role": "inker"}, {"name": "Adam Hughes", "role": "cover"}]
        self.assertEqual(m.credits_from(pc), {"writer": "Gail Simone", "artist": "Ardian Syaf", "cover": "Adam Hughes"})

    def test_three_cover_names_means_variants_so_no_cover(self):
        import brb_credits_cv as m
        pc = [{"name": n, "role": "cover"} for n in ("A One", "B Two", "C Three")]
        self.assertEqual(m.credits_from(pc)["cover"], "")
        self.assertEqual(m.credits_from(pc[:2])["cover"], "A One & B Two")

    def test_issue_year_must_fit_the_sheet(self):
        import brb_credits_cv as m
        self.assertTrue(m.year_fits("2016-03-01", 2015))
        self.assertFalse(m.year_fits("1987-05-01", 2016))      # same title + issue, other volume
        self.assertFalse(m.year_fits(None, 2016))
        self.assertFalse(m.year_fits("2016-03-01", None))

    def test_dry_run_never_saves_the_workbook(self):
        src = open(os.path.join(REPO, "brb_credits_cv.py")).read()
        dry = src.index("if args.dry_run:\n        # brb_guard")
        self.assertLess(dry, src.index("wb.save(out)"))
        self.assertIn("return", src[dry:src.index("wb.save(out)")])


class FandomTitlesAuto(unittest.TestCase):
    """Dec 10: the one-time Fandom title override renames ONLY the book each link was saved for (Title + Issue +
    Volume, all its copies) - Robert links individual issues; X-Men Vol 1 #1-141 stay X-Men, #142+ are Uncanny."""
    def test_rename_is_scoped_to_the_linked_issue(self):
        import brb_apply_fandom_titles as m
        u = "https://marvel.fandom.com/wiki/Uncanny_X-Men_Vol_1_142"
        recs = [{"kind": "fandom", "title": "X-Men", "issue": "142", "vol": "1", "value": u}]
        rows = [(2, "X-Men", "142", "1"), (3, "X-Men", "141", "1"), (4, "X-Men", "142", "2"), (5, "X-Men", "142", "1")]
        ren, ch, conf = m.plan(recs, rows)
        self.assertEqual(ren, {("X-Men", "142", "1"): ("Uncanny X-Men", u, None)})
        self.assertEqual([c[0] for c in ch], [2, 5])                 # both copies of #142 v1; #141 and Vol 2 untouched

    def test_volume_link_renames_the_whole_title_volume_and_issue_link_wins(self):
        import brb_apply_fandom_titles as m
        recs = [{"kind": "fandom", "title": "World's Finest", "issue": "1", "vol": "5", "value": "https://dc.fandom.com/wiki/Worlds%27_Finest_Vol_1"},
                {"kind": "fandom", "title": "World's Finest", "issue": "3", "vol": "5", "value": "https://dc.fandom.com/wiki/Batman_Vol_1_3"}]
        rows = [(2, "World's Finest", "1", "5"), (3, "World's Finest", "2", "5"), (4, "World's Finest", "3", "5"), (5, "World's Finest", "2", "4")]
        ch = {c[0]: c[2] for c in m.plan(recs, rows)[1]}
        self.assertEqual(ch, {2: "Worlds' Finest", 3: "Worlds' Finest", 4: "Batman"})   # Vol 4 untouched; #3's issue link wins

    def test_series_cards_rename_the_whole_volume_and_skip_collections(self):
        """Robert's Dec 10 export: 21 Series cards (link: pages), one Comic Vine link."""
        import brb_apply_fandom_titles as m
        recs = [{"kind": "solution", "problem": "series-match", "title": "Black Panther Prelude", "vol": "7",
                 "value": "link:https://marvel.fandom.com/wiki/Marvel%27s_Black_Panther_Prelude_Vol_1_1"},
                {"kind": "solution", "problem": "series-match", "title": "Dark Reign: Deadpool / Thunderbolts", "vol": "1",
                 "value": "link:https://marvel.fandom.com/wiki/Dark_Reign:_Deadpool/Thunderbolts_TPB_Vol_1_1"},
                {"kind": "solution", "problem": "series-match", "title": "DC Universe: Last Will and Testament", "vol": "1",
                 "value": "link:https://dc.fandom.com/wiki/DCU:_Last_Will_and_Testament_Vol_1_1?googsrc=ai-uk"},
                {"kind": "fandom", "problem": "edit-page", "title": "Transformers", "issue": "1", "vol": "1",
                 "value": "https://comicvine.gamespot.com/transformers-1/4000-1104470/"}]
        rows = [(2, "Black Panther Prelude", "1", "7"), (3, "Black Panther Prelude", "2", "7"),
                (4, "Dark Reign: Deadpool / Thunderbolts", "8", "1"), (5, "DC Universe: Last Will and Testament", "1", "1"),
                (6, "Transformers", "1", "1")]
        ren, ch, conf = m.plan(recs, rows)
        self.assertEqual({c[0]: c[2] for c in ch}, {2: "Marvel's Black Panther Prelude", 3: "Marvel's Black Panther Prelude",
                                                    5: "DCU: Last Will and Testament"})
        self.assertEqual(ren[("Black Panther Prelude", None, "7")][2], "Marvel's Black Panther Prelude Vol 1")
        self.assertIn(("Dark Reign: Deadpool / Thunderbolts", None, "1"), conf)     # TPB page, no reprint list: skipped
        tpb = {"Dark Reign: Deadpool/Thunderbolts TPB Vol 1 1": ["Deadpool Vol 3 8", "Thunderbolts Vol 2 130", "Deadpool Vol 3 9"]}
        rows2 = rows + [(7, "Dark Reign: Deadpool / Thunderbolts", "9", "1"), (8, "Dark Reign: Deadpool / Thunderbolts", "10", "1")]
        ch2 = {c[0]: (c[2], c[6]) for c in m.plan(recs, rows2, tpb)[1]}
        self.assertEqual(ch2[4], ("Deadpool", "3")); self.assertEqual(ch2[7], ("Deadpool", "3"))   # Title AND Volume
        self.assertNotIn(8, ch2)                                                   # #10 not in the reprint list

    def test_archived_export_counts_as_the_same_one(self):
        import brb_apply_fandom_titles as m
        self.assertEqual(m.export_name("/x/processed_exports/20261210_143000_data-fixes-2026-12-10.json"), "data-fixes-2026-12-10.json")
        self.assertEqual(m.export_name("/Users/r/Downloads/data-fixes-2026-12-10.json"), "data-fixes-2026-12-10.json")

    def test_series_lookup_moves_only_when_your_volume_has_no_page(self):
        import brb_apply_fandom_titles as m
        ren = {("100-Page Giant: Batman", None, "2"): ("Batman Giant", "https://dc.fandom.com/wiki/Batman_Giant_Vol_1_1", "Batman Giant Vol 1"),
               ("Black Panther Prelude", None, "7"): ("Marvel's Black Panther Prelude", "https://marvel.fandom.com/wiki/X", "Marvel's Black Panther Prelude Vol 1")}
        ch = [(2, "100-Page Giant: Batman", "Batman Giant", "1", "2", "u", None), (3, "Black Panther Prelude", "Marvel's Black Panther Prelude", "1", "7", "u", None)]
        have = {("DC", "Batman Giant Vol 2 1")}
        carry, kept = m.lookup_carries(ren, ch, lambda w, p: (w, p) in have)
        self.assertEqual(carry, [("Marvel's Black Panther Prelude|||7", "Marvel's Black Panther Prelude Vol 1", "Marvel")])
        self.assertEqual(kept, [("Batman Giant", "2", "Batman Giant Vol 1")])

    def test_second_export_guards(self):
        """Dec 10 export #2: wrong-issue / wrong-era / sequel / Category cases never rename blind."""
        import brb_apply_fandom_titles as m
        card = lambda t, v, url: {"kind": "solution", "problem": "series-match", "title": t, "vol": v, "value": "link:" + url}
        recs = [card("Marvel Comics #1000", "1", "https://marvel.fandom.com/wiki/Marvel_Comics_Vol_1_1000"),
                card("Ultimate Avengers 2", "1", "https://marvel.fandom.com/wiki/Ultimate_Avengers_Vol_1_2"),
                card("Marvel NOW! Free Previews", "1", "https://marvel.fandom.com/wiki/Category:Marvel_Previews_Vol_1"),
                card("Tales of Suspense: Captain America & Iron Man", "1", "https://marvel.fandom.com/wiki/Tales_of_Suspense_Vol_1_71"),
                card("Dark Knights: Metal", "1", "https://dc.fandom.com/wiki/Dark_Nights:_Metal_Vol_1_1")]
        rows = [(2, "Marvel Comics #1000", "1", "1"), (3, "Ultimate Avengers 2", "1", "1"), (4, "Ultimate Avengers 2", "2", "1"),
                (5, "Marvel NOW! Free Previews", "1", "1"), (6, "Tales of Suspense: Captain America & Iron Man", "98", "1"),
                (7, "Dark Knights: Metal", "2", "1"), (8, "Dark Knights: Metal", "3", "1")]
        ren, ch, conf = m.plan(recs, rows)
        by = {c[0]: c for c in ch}
        self.assertEqual((by[2][2], by[2][7]), ("Marvel Comics", "1000"))          # one-book card takes the link's issue
        self.assertNotIn(3, by); self.assertNotIn(4, by)                              # sequel renumbered: skipped
        self.assertNotIn(5, by)                                                       # Category page: never a title
        self.assertNotIn(7, by)                                                       # 2+ books, link #1 is none of them
        self.assertEqual(by[6][8], ("Tales of Suspense", "98", "1"))                  # title-only fallback kept
        # year gate: #71 is 1965, the book is 1967 -> falls back to title-only Tales of Suspense #98 (1968)
        years = {("Marvel", "Tales of Suspense Vol 1 71"): 1965, ("Marvel", "Tales of Suspense Vol 1 98"): 1968,
                 ("Marvel", "Marvel Comics Vol 1 1000"): 2019}
        kept, dropped, unver = m.year_gate(ch, ren, set(), {2: 2019, 6: 1967}, lambda w, p: years.get((w, p)))
        k = {c[0]: c for c in kept}
        self.assertEqual((k[6][2], k[6][3], k[6][7]), ("Tales of Suspense", "98", None))
        self.assertEqual(k[2][7], "1000"); self.assertEqual(dropped, [])
        kept2, dropped2, _ = m.year_gate([by[2]], ren, set(), {2: 1939}, lambda w, p: years.get((w, p)))
        self.assertEqual(kept2, []); self.assertEqual(len(dropped2), 1)               # wrong era -> skipped

    def test_standard_export_name_is_recognised(self):
        import brb_apply_fandom_titles as m, re as _re
        pat = r"data-fixes-\d{4}-\d{2}-\d{2}(?: ?\(\d+\))?\.json"
        self.assertTrue(_re.fullmatch(pat, m.export_name("processed_exports/20261210_152542_data-fixes-2026-12-10.json")))
        self.assertFalse(_re.fullmatch(pat, m.export_name("processed_exports/20261210_152542_data-fixes-relink-20261210.json")))

    def test_export_summary_buckets(self):
        sys.path.insert(0, os.path.join(REPO, "tools"))
        import export_summary as e
        self.assertEqual(e.bucket({"kind": "solution", "value": "no-art", "problem": "no-cover"}), "ack")
        self.assertEqual(e.bucket({"kind": "fandom", "value": "https://x", "problem": "no-cover"}), "link")
        self.assertEqual(e.bucket({"kind": "fandom", "value": "https://x", "problem": "extrapolated", "auto": True}), "link-auto")
        self.assertEqual(e.bucket({"kind": "solution", "value": "map!:X Vol 1", "problem": "series-match"}), "series")

    def test_two_series_for_one_book_is_skipped(self):
        import brb_apply_fandom_titles as m
        recs = [{"kind": "fandom", "title": "Titans", "issue": "28", "vol": "1", "value": "https://dc.fandom.com/wiki/New_Teen_Titans_Vol_1_28"},
                {"kind": "fandom", "title": "Titans", "issue": "28", "vol": "1", "value": "https://dc.fandom.com/wiki/Teen_Titans_Vol_1_28"}]
        ren, ch, conf = m.plan(recs, [(2, "Titans", "28", "1")])
        self.assertEqual(ren, {}); self.assertEqual(ch, []); self.assertIn(("Titans", "28", "1"), conf)

    def test_same_name_and_solutions_change_nothing(self):
        import brb_apply_fandom_titles as m
        recs = [{"kind": "fandom", "title": "Saga", "issue": "1", "vol": "1", "value": "https://x.fandom.com/wiki/Saga_Vol_1_1"},
                {"kind": "solution", "title": "Saga", "issue": "2", "vol": "1", "value": "no-art"}]
        self.assertEqual(m.plan(recs, [(2, "Saga", "1", "1"), (3, "Saga", "2", "1")])[1], [])   # second run -> 0 changes


class ArcCleanTests(unittest.TestCase):
    def test_infobox_tail_never_leaks_into_arc_name(self):    # Dec 11: 'Labors of Magik}} Category:Digital Comic Code included'
        import brb_arc_extract as m
        self.assertEqual(m.clean("Labors of Magik}}\n[[Category:Digital Comic Code included]]"), "Labors of Magik")
        self.assertEqual(m.clean("[[Labors of Magik]]"), "Labors of Magik")
        self.assertEqual(m.clean("{{c|X|Labors of Magik}}"), "Labors of Magik")


class OnSaleTests(unittest.TestCase):
    """Dec 12: On Sale Date column - Fandom day only when year + month agree; blanks only (idempotent)."""
    def test_decide_rules(self):
        sys.path.insert(0, os.path.join(REPO, "tools"))
        from fandom_weeks import decide
        self.assertEqual(decide(2016, "2016-06-00", {"d": "2016-04-06", "y": 2016})[0], "2016-04-06")   # cover 2 months later
        self.assertEqual(decide(2005, "2005-01-00", {"d": "2004-11-24", "y": 2005})[0], "2004-11-24")   # crosses the year: fine
        self.assertEqual(decide(2016, "2016-06-00", {"d": "2012-04-06", "y": 2012})[0], "")             # another volume
        self.assertEqual(decide(2016, "2016-12-00", {"d": "2016-04-06", "y": 2016})[0], "")             # month far off
        self.assertEqual(decide(2016, "2016-06-00", None)[0], "")
        self.assertEqual(decide(2016, "2016-06-00", {"d": None, "y": 2016})[0], "")

    def test_plan_fills_blanks_only_and_second_run_is_zero(self):
        import brb_onsale_fill as m
        cache = {"Marvel|Black Panther Vol 6 1": {"d": "2016-04-06", "y": 2016}}
        rows = [{"title": "Black Panther", "issue": "1", "volume": "6", "year": "2016", "publisher": "Marvel", "pub_date": "2016-06-00", "onsale": ""},
                {"title": "Black Panther", "issue": "1", "volume": "6", "year": "2016", "publisher": "Marvel", "pub_date": "2016-06-00", "onsale": "2016-04-01"}]
        fill, st = m.plan(rows, cache, {})
        self.assertEqual(fill, {0: "2016-04-06"}); self.assertEqual(st["already set (kept)"], 1)
        rows[0]["onsale"] = fill[0]
        self.assertEqual(m.plan(rows, cache, {})[0], {})                                                 # second run: 0 cells

class InboxHandsOff(unittest.TestCase):
    """Dec 23: a file sent from the site to inbox/<stamp>/ lands in ~/Downloads under its own name (or 'name (1)'),
    once only; the repo inbox is emptied with one [skip ci] commit."""
    def test_inbox_delivers_once_and_cleans_the_repo(self):
        d = tempfile.mkdtemp()
        try:
            g = lambda cwd, *a: subprocess.run(["git", *a], cwd=cwd, capture_output=True, text=True, check=True)
            origin, work, home = os.path.join(d, "origin.git"), os.path.join(d, "work"), os.path.join(d, "home")
            os.makedirs(os.path.join(home, "Downloads"))
            g(d, "init", "-q", "--bare", "-b", "main", origin)
            g(d, "clone", "-q", origin, work)
            for k, v in (("user.email", "t@t"), ("user.name", "t")):
                g(work, "config", k, v)
            shutil.copy(os.path.join(REPO, "brb_inbox.py"), work)
            os.makedirs(os.path.join(work, "inbox", "20261223_1400_ab"))
            open(os.path.join(work, "inbox", "20261223_1400_ab", "data-fixes-2026-12-23.json"), "w").write("[1]")
            g(work, "add", "-A"); g(work, "commit", "-qm", "seed"); g(work, "push", "-q", "origin", "HEAD:main")
            open(os.path.join(home, "Downloads", "data-fixes-2026-12-23.json"), "w").write("old")
            env = {**os.environ, "HOME": home}
            run = lambda *a: subprocess.run([sys.executable, "brb_inbox.py", *a], cwd=work, env=env, capture_output=True, text=True)
            self.assertEqual(run("--check").returncode, 0)
            out = run().stdout
            self.assertIn("1 new file(s)", out)
            self.assertEqual(open(os.path.join(home, "Downloads", "data-fixes-2026-12-23 (1).json")).read(), "[1]")
            self.assertEqual(open(os.path.join(home, "Downloads", "data-fixes-2026-12-23.json")).read(), "old")
            ls = g(work, "ls-tree", "-r", "--name-only", "origin/main").stdout
            self.assertNotIn("inbox/", ls)                                     # cleaned on origin
            self.assertIn("[skip ci]", g(work, "log", "-1", "--format=%s").stdout)
            self.assertEqual(run("--check").returncode, 1)                       # nothing left
            self.assertIn("nothing new", run().stdout)                           # second run changes nothing
            self.assertEqual(len(os.listdir(os.path.join(home, "Downloads"))), 2)
        finally:
            shutil.rmtree(d, ignore_errors=True)

    def test_brb_all_log_survives_the_deploy_git_sync(self):
        """Dec 23: the pushed log stopped at 'git stash push' - the sync swapped the tracked log under the open handle."""
        src = open(os.path.join(REPO, "brb_all.py")).read()
        self.assertIn("_Tee(open(LIVE_LOG", src)
        push = src[src.index("def push_log"):src.index("def main")]
        self.assertLess(push.index("copyfile(LIVE_LOG, LOG_PATH)"), push.index('"add", "-f", *logs'))
        self.assertIn("logs/.brb_all_live.log", open(os.path.join(REPO, ".gitignore")).read())

    def test_inbox_is_wired_into_brb_all_before_the_steps_that_read_downloads(self):
        src = open(os.path.join(REPO, "brb_all.py")).read()
        self.assertLess(src.index('step("0b", "INBOX'), src.index('step(1, "WEEKLY INTAKE"'))



class WikiOtherTests(unittest.TestCase):
    """Dec 24: Memory Beta / Buffy pages (brb_wiki_other) - three series layouts, name-checked, era-gated."""
    MB_ISSUE = """{{comic
| cover image = annual2023A.jpg
| cover artist = [[Rachael Stott]]
| writer = [[Collin Kelly]], [[Jackson Lanzing]]
| artist = [[Rachael Stott]]
| published = {{srcdate|2023|May|31}}
}}"""
    BUFFY = """{{ComicIssue
|coverA    = BuffyS8-01.jpg
|released  = March 14, [[2007]]
|number    = 1
|writer    = [[Joss Whedon]]
|penciller = [[Georges Jeanty]]
|coverart  = [[Jo Chen]]<br>Georges Jeanty with [[Dave Stewart]]
}}"""
    ROWS = """{{comic series
| title = Star Trek
}}
==Issues==
{| class="chart"
|-
| [[the Galileo Seven, Part 1|Issue 3]]
| x
| [[November]] [[2011]]
| [[file:iDW TOS 3.jpg|75px|Regular Cover]] [[file:iDW TOS 3b.jpg|75px|Cover B Variant]]
|}"""
    COLS = """{{Omnibus
| title = Intelligence Gathering
}}
==Issues==
{| class="chart"
|-
!Title
![[Valued Intelligence]]
![[A Matter of Dates]]
|-
| Number || {{cent|1}} || {{cent|2}}
|-
| Published || {{cent|16 January [[2008]]}} || {{cent|13 February 2008}}
|-
| Cover A<br>(David Messina)|| {{cent|[[File:IG 1A.jpg|80px]]}} || {{cent|[[File:IG 2a.jpg|80px]]}}
|}"""
    LIST = """{{omnibus | title = Star Trek{{bsmall|volume 2}} }}
==Issues==
# [[Godshock, Part 1]] ([[October]] [[2022]])
# [[Godshock, Part 2]] ([[November]] [[2022]])

==Appendices=="""

    def test_issue_pages(self):
        import brb_wiki_other as W
        d = W.parse_issue(self.MB_ISSUE)
        self.assertEqual((d["year"], d["month"], d["day"], d["writer"], d["cover_file"]),
                         (2023, 5, 31, "Collin Kelly & Jackson Lanzing", "annual2023A.jpg"))
        b = W.parse_issue(self.BUFFY)
        self.assertEqual((b["year"], b["number"], b["artist"], b["cover_artist"]), (2007, "1", "Georges Jeanty", "Jo Chen"))

    def test_three_series_layouts(self):
        import brb_wiki_other as W
        self.assertEqual(W.issues_of(self.ROWS)["3"], {"page": "the Galileo Seven, Part 1", "year": 2011, "month": 11, "cover_file": "iDW TOS 3.jpg"})
        self.assertEqual(W.issues_of(self.COLS)["2"]["cover_file"], "IG 2a.jpg")
        self.assertEqual(W.issues_of(self.COLS)["1"]["year"], 2008)
        self.assertEqual(W.issues_of(self.LIST)["2"]["page"], "Godshock, Part 2")
        self.assertEqual(W.series_name("Star Trek (IDW volume 2)", self.LIST), "Star Trek")

    def test_series_name_must_match(self):
        import brb_mb_cover_fill as F
        self.assertTrue(F.same_name("Intelligence Gathering", "Star Trek: TNG \u2014 Intelligence Gathering"))
        self.assertTrue(F.same_name("Star Trek", "Star Trek"))
        self.assertFalse(F.same_name("Star Trek", "Star Trek: Strange New Worlds \u2014 Seeds of Salvation"))
        self.assertFalse(F.same_name("Star Trek", "Sons of Star Trek"))

    def test_override_reads_other_wikis(self):
        import brb_fandom_override as O
        fd = O.Fandom.__new__(O.Fandom)
        fd.fixture = {"MemoryBeta|Star Trek (IDW volume 1)": self.ROWS, "MemoryBeta|the Galileo Seven, Part 1": self.MB_ISSUE,
                      "MemoryBeta|File:iDW TOS 3.jpg": "https://x/3.jpg", "MemoryBeta|File:annual2023A.jpg": "https://x/a.jpg",
                      "Buffy|The Long Way Home, Part One": self.BUFFY, "Buffy|File:BuffyS8-01.jpg": "https://x/b.jpg"}
        fd.cache, fd.dirty = {}, False
        t = O.target_for(fd, "https://buffy.fandom.com/wiki/The_Long_Way_Home,_Part_One", "1", "Buffy", "2007")
        self.assertEqual(t["want"]["On Sale Date"], "2007-03-14")
        self.assertNotIn("Title", t["want"])                       # never renames the book
        self.assertIn("skip", O.target_for(fd, "https://buffy.fandom.com/wiki/The_Long_Way_Home,_Part_One", "2", "B", "2007"))
        mb = O.target_for(fd, "https://memory-beta.fandom.com/wiki/Star_Trek_(IDW_volume_1)", "3", "Star Trek", "2023")
        self.assertEqual(mb["cover"], "https://x/a.jpg")              # the issue page's own cover
        self.assertIn("skip", O.target_for(fd, "https://memory-beta.fandom.com/wiki/Star_Trek_(IDW_volume_1)", "3", "Star Trek", "2011"))


class MdPassTests(unittest.TestCase):
    """Dec 24: the Marvel/DC name-variant matcher - same series name once punctuation / & / The are ignored, never a
    longer name (the quick probe matched 'Countdown Presents ... Wildstorm' and '... Infinity Comic')."""
    def test_names(self):
        sys.path.insert(0, os.path.join(REPO, "tools"))
        import md_pass as M
        self.assertEqual(M.norm("X-Men: Red"), M.norm("X-Men Red"))
        self.assertEqual(M.norm("Black Widow & Hawkeye"), M.norm("Black Widow and Hawkeye"))
        self.assertEqual(M.norm("Worlds' Finest"), M.norm("World's Finest"))
        self.assertNotEqual(M.norm("X-Men: From the Ashes Infinity Comic"), M.norm("X-Men: From the Ashes"))
        self.assertIn("X-Men: Red", M.spellings("X-Men Red"))
        self.assertIn("Batman Black and White", M.spellings("Batman: Black and White"))


class ReprintIssueTests(unittest.TestCase):
    """Dec 24: a reprint single issue (Marvel Tales Vol 2 113) lists ReprintOf1 - it is the book, not a collection."""
    def _fd(self, fx):
        import brb_fandom_override as O
        fd = O.Fandom.__new__(O.Fandom); fd.fixture, fd.cache, fd.dirty = fx, {}, False
        return O, fd

    def test_reprint_issue_is_the_book(self):
        O, fd = self._fd({"Marvel|Marvel Tales Vol 2 113": "| Year = 1980\n| Month = 3\n| ReprintOf1 = Amazing Spider-Man Vol 1 133\n"})
        t = O.target_for(fd, "https://marvel.fandom.com/wiki/Marvel_Tales_Vol_2_113", "113", "Marvel Tales", "1979")
        self.assertNotIn("skip", t)
        self.assertEqual(t["want"]["Year"], "1980")

    def test_trade_still_a_collection(self):
        O, fd = self._fd({"Marvel|Spider-Man TPB Vol 1 1": "| Year = 2005\n| ReprintOf1 = Amazing Spider-Man Vol 1 1\n"})
        t = O.target_for(fd, "https://marvel.fandom.com/wiki/Spider-Man_TPB_Vol_1_1", "1", "Spider-Man", "2005")
        self.assertTrue(t is None or "skip" in t)          # left alone either way - never treated as the book


class GitPushMergeTests(unittest.TestCase):
    """Dec 24: a rejected push (Claude pushed mid-run) merges GitHub's commits and pushes again."""
    def test_push_merge(self):
        import brb_gitpush
        d = tempfile.mkdtemp()
        run = lambda *a, cwd=d: subprocess.run(list(a), cwd=cwd, capture_output=True, text=True, check=True)
        run("git", "init", "-q", "--bare", "remote.git")
        cfg = lambda c: [run("git", "config", k, v, cwd=c) for k, v in (("user.email", "t@t"), ("user.name", "t"))]
        run("git", "clone", "-q", "remote.git", "mac")
        mac, cloud = os.path.join(d, "mac"), os.path.join(d, "cloud"); cfg(mac)
        open(os.path.join(mac, "a.txt"), "w").write("a"); run("git", "add", "a.txt", cwd=mac); run("git", "commit", "-qm", "a", cwd=mac)
        run("git", "push", "-q", "-u", "origin", "HEAD", cwd=mac)
        run("git", "clone", "-q", "remote.git", "cloud"); cfg(cloud)
        open(os.path.join(cloud, "b.txt"), "w").write("b"); run("git", "add", "b.txt", cwd=cloud); run("git", "commit", "-qm", "b", cwd=cloud)
        run("git", "push", "-q", cwd=cloud)                              # Claude pushes mid-run
        open(os.path.join(mac, "c.txt"), "w").write("c"); run("git", "add", "c.txt", cwd=mac); run("git", "commit", "-qm", "c", cwd=mac)
        ok, why = brb_gitpush.push_merge(mac)
        self.assertTrue(ok, why)
        self.assertIn("merging", why)
        shutil.rmtree(d, ignore_errors=True)

if __name__ == "__main__":
    unittest.main(verbosity=2)
