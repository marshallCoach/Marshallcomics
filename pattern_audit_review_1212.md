# Pattern audit — Dec 12 (report only)

`python3 tools/pattern_audit.py` → `pattern_audit_1212.csv` (every flagged book, score + signals + why).
502 books flagged; 173 carry 2+ independent signals (111 clusters). Nothing is written to the xlsx by the audit.

## Fix lists (y-gated, 48 books, 153 cells) — evidence: writer + box + the target volume's missing numbers
| File | Books | Change |
|---|---|---|
| pattern_nightwing_1212.json | 9 | Nightwing v2 2004 → v4 2022-23 (Tom Taylor, Box 56 = Vol 4's exact gaps). #86 year is a guess (neighbours 2021/2022) |
| pattern_jsa_1212.json | 9 | JSA v1 2000 → v2 2025-26, writer → Jeff Lemire (Boxes 54/101 = Vol 2's exact gaps) |
| pattern_jlu_1212.json | 3 | Justice League Unlimited v1 2006 → v2 2026, writer → Mark Waid (#18, #19, #22 = Vol 2's gaps) |
| pattern_defenders_1212.json | 9 | Defenders v1 1972-74 → v4 2012-13 (writer Matt Fraction) |
| pattern_outsiders_1212.json | 5 | The Outsiders v1 1985-86 → Outsiders v5 2024 (Lanzing & Kelly) |
| pattern_suicidesquad_1212.json | 8 | Suicide Squad v2 1987-88 → 2002 (Keith Giffen's 2001 series; covers on file say 2002) |
| pattern_ironman_1212.json | 2 | Invincible Iron Man #81-82 v2 2022 → v3 2004 (John Jackson Miller, matches #79-80) |
| pattern_batgirl_1212.json | 1 | Batgirl #23 v1 2002 → v6 2026, writer → Tate Brombal (Box 101 gap) |
| pattern_youngjustice_1212.json | 1 | Young Justice #6 v1 2023 → v3 2019 (Bendis, Box 60 gap) |
| pattern_ironfist_1212.json | 1 | Iron Fist #73 v1 → v5 (Ed Brisson 2017, legacy #73) |

Wrong publication dates on moved rows are cleared (blank = never guessed); the GCD/Fandom fill re-dates them.

## Needs a Fandom / GCD look (not physical) [NEEDS SOURCE]
- Sam Wilson: Captain America #1 2025 ×2 (Boxes 10, 75; Pak & Narcisse) — a new 2025 series sitting in the 2015 Vol 1.
- Doctor Who #1-#4 2021-22 (Box 66, Jody Houser) — a different Titan series than the 2008 Vol 1 rows.
- X #6, #9, #10 (Box 75, Steven Grant, 'Marvel', not in GCD) — publisher looks wrong.
- Revelations #1 ('1996', Jenkins & Ramos, 'Marvel', not in GCD) — year and publisher look wrong.
- Titans #38 (CC5, '1976', Tate Brombal) — the 2023 Vol 4 run? (also on Box Day).
- Batman #12-#13 (Box 101, '2017', #13 credits Matt Fraction) — Vol 3 2017 or the 2026 Vol 4?
- Fantastic Four v3 #433 (Ryan North, 2023) and v6 #648 (Matt Fraction, 2011) — legacy-number volume labels.

## Marvel / DC not in GCD (49) — patterns
- 23 of 49 sit in UNKNOWN — several read like collected editions, not single issues (JLA: Earth 2, Deadpool: Agent of
  Weapon X, Fantastic Four: Imaginauts, Superman and the Legion of Super-Heroes, X-Men: The Next Generation,
  Spider-Man: The Gauntlet v7, Cataclysm: Ultimate Comics #3, Green Arrow Reprint, X-Men in Furnace #3, Firestorm 'Foil Cover').
- The rest are 2025-26 books GCD hasn't indexed yet, or titles spelled differently from GCD.

## Physical checks → BOX_DAY.md (Dec 12 block)
