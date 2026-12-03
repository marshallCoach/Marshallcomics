// Outside-world facts for the Wrapped page. Everything here is a real, checkable fact;
// each one carries a confidence tag. Unknowns are marked NEEDS SOURCE — never guessed.
//  - sellers: verified tops of the year's sales charts (partial where the full top 10
//    is behind a paywall). Matched against your books to flag "you own a chart-topper".
//  - screen: the 3 biggest comic film / TV releases of the year (no box-office figures).
//  - news: comic-industry headlines of the year.
//  - cons: conventions with evidence in your sheet; spend is a GUESS, labelled as one.

export type Conf = "Certain" | "Likely" | "Guessing";
export type Seller = { title: string; issue: string; note?: string };
export type Screen = { title: string; kind: "Film" | "TV"; when: string; hue: number; tag: string; conf: Conf };
export type Con = { name: string; when: string; spendGuess: number; basis: string };

export type YearFacts = {
  sellers: Seller[];
  sellersSource: string;      // "" = NEEDS SOURCE
  screen: Screen[];
  news: { text: string; conf: Conf }[];
  cons: Con[];
};

export const WRAPPED_YEARS = [2021, 2022, 2023, 2024, 2025, 2026];

export const YEAR_FACTS: Record<number, YearFacts> = {
  2021: {
    sellers: [
      { title: "King Spawn", issue: "1" },
      { title: "Gunslinger Spawn", issue: "1" },
      { title: "House of Slaughter", issue: "1" },
    ],
    sellersSource: "ICv2 — Top 2000 Comics 2021 (Diamond estimates), top 3",
    screen: [
      { title: "Spider-Man: No Way Home", kind: "Film", when: "Dec 2021", hue: 0, tag: "Three Spideys, one multiverse", conf: "Certain" },
      { title: "Shang-Chi and the Legend of the Ten Rings", kind: "Film", when: "Sep 2021", hue: 32, tag: "Marvel's kung-fu breakout", conf: "Certain" },
      { title: "WandaVision", kind: "TV", when: "Jan 2021", hue: 290, tag: "Disney+ sitcom-to-chaos", conf: "Certain" },
    ],
    news: [
      { text: "DC's Infinite Frontier relaunch hits shelves (March)", conf: "Certain" },
      { text: "Jon Kent takes the Superman mantle in Superman: Son of Kal-El", conf: "Certain" },
      { text: "Marvel moves direct-market distribution to Penguin Random House (October)", conf: "Certain" },
      { text: "Hickman's X-Men era wraps with Inferno", conf: "Certain" },
    ],
    cons: [],
  },
  2022: {
    sellers: [{ title: "Batman/Spawn", issue: "1", note: "#1 of December 2022" }],
    sellersSource: "ICv2 — Top 50 Comics December 2022 (full-year chart NEEDS SOURCE)",
    screen: [
      { title: "The Batman", kind: "Film", when: "Mar 2022", hue: 0, tag: "Pattinson's detective Bat", conf: "Certain" },
      { title: "Doctor Strange in the Multiverse of Madness", kind: "Film", when: "May 2022", hue: 260, tag: "Raimi goes multiverse", conf: "Certain" },
      { title: "Black Panther: Wakanda Forever", kind: "Film", when: "Nov 2022", hue: 275, tag: "Wakanda forever", conf: "Certain" },
    ],
    news: [
      { text: "Amazing Spider-Man relaunches at #1 (Zeb Wells / John Romita Jr.)", conf: "Certain" },
      { text: "Dark Crisis on Infinite Earths is DC's big event", conf: "Certain" },
      { text: "Batman/Spawn reunites Todd McFarlane and Greg Capullo (December)", conf: "Certain" },
      { text: "The industry loses George Pérez (May)", conf: "Certain" },
    ],
    cons: [],
  },
  2023: {
    sellers: [
      { title: "Transformers", issue: "1" },
      { title: "Spider-Man", issue: "7" },
      { title: "Amazing Spider-Man", issue: "25" },
    ],
    sellersSource: "ICv2 — Top 50 Comics Full Year 2023 (ComicHub units), top 3",
    screen: [
      { title: "Guardians of the Galaxy Vol. 3", kind: "Film", when: "May 2023", hue: 200, tag: "The last ride of the Guardians", conf: "Certain" },
      { title: "Spider-Man: Across the Spider-Verse", kind: "Film", when: "Jun 2023", hue: 320, tag: "Miles meets the Spider-Society", conf: "Certain" },
      { title: "Loki — Season 2", kind: "TV", when: "Oct 2023", hue: 120, tag: "God of Stories", conf: "Certain" },
    ],
    news: [
      { text: "Skybound's Energon Universe launches with Transformers #1 — the year's unit #1", conf: "Certain" },
      { text: "Hickman's Ultimate Invasion seeds a brand-new Ultimate Universe", conf: "Certain" },
      { text: "Tom King starts his Wonder Woman run (September)", conf: "Certain" },
      { text: "The industry loses John Romita Sr. (June)", conf: "Certain" },
    ],
    cons: [{ name: "Alex Ross signing", when: "May 30, 2023", spendGuess: 150, basis: "Guardians of the Galaxy #1 CGC SS 9.8 — signed 5/30/23 per the slab label; spend = signature + grading, a guess" }],
  },
  2024: {
    sellers: [
      { title: "Absolute Batman", issue: "1" },
      { title: "Ultimate Spider-Man", issue: "1" },
      { title: "Absolute Superman", issue: "1" },
    ],
    sellersSource: "ICv2 — Top 50 Comics Full Year 2024 (ComicHub units), top 3",
    screen: [
      { title: "Deadpool & Wolverine", kind: "Film", when: "Jul 2024", hue: 0, tag: "The R-rated team-up", conf: "Certain" },
      { title: "X-Men '97", kind: "TV", when: "Mar 2024", hue: 48, tag: "The animated classic, back", conf: "Certain" },
      { title: "The Penguin", kind: "TV", when: "Sep 2024", hue: 210, tag: "Oz takes Gotham", conf: "Certain" },
    ],
    news: [
      { text: "Ultimate Spider-Man #1 (Hickman / Checchetto) kicks off the new Ultimate line", conf: "Certain" },
      { text: "X-Men relaunch with From the Ashes (July)", conf: "Certain" },
      { text: "DC All In + the Absolute Universe launch — Absolute Batman #1 is the year's #1", conf: "Certain" },
      { text: "Marvel turns 85", conf: "Certain" },
    ],
    cons: [],
  },
  2025: {
    sellers: [
      { title: "Deadpool/Batman", issue: "1" },
      { title: "Batman", issue: "1", note: "the 2025 relaunch" },
    ],
    sellersSource: "ICv2 — Top 50 Comics Full Year 2025 (ComicHub units), top 2",
    screen: [
      { title: "Superman", kind: "Film", when: "Jul 2025", hue: 215, tag: "Gunn's DCU takes flight", conf: "Certain" },
      { title: "The Fantastic Four: First Steps", kind: "Film", when: "Jul 2025", hue: 195, tag: "Retro-future First Family", conf: "Certain" },
      { title: "Thunderbolts*", kind: "Film", when: "May 2025", hue: 25, tag: "Misfits assemble", conf: "Certain" },
    ],
    news: [
      { text: "Marvel's One World Under Doom puts Doctor Doom in charge of Earth", conf: "Certain" },
      { text: "Deadpool/Batman — the Marvel × DC crossover is the year's #1 seller", conf: "Certain" },
      { text: "Batman relaunches at #1 (Matt Fraction / Jorge Jiménez)", conf: "Likely" },
      { text: "Four of the year's top 10 single issues are Absolute Universe books", conf: "Likely" },
    ],
    cons: [],
  },
  2026: {
    sellers: [],
    sellersSource: "",
    screen: [
      { title: "Supergirl", kind: "Film", when: "Jun 2026", hue: 210, tag: "Kara's turn", conf: "Likely" },
      { title: "Spider-Man: Brand New Day", kind: "Film", when: "Jul 2026", hue: 0, tag: "A brand new day", conf: "Likely" },
      { title: "Avengers: Doomsday", kind: "Film", when: "Dec 2026", hue: 140, tag: "Doom arrives", conf: "Likely" },
    ],
    news: [],
    cons: [
      { name: "Terrificon 2026", when: "Aug 7–9, 2026", spendGuess: 400, basis: "8 back issues bought + Claremont / Williams / Frenz signatures in your sheet; spend is a guess" },
      { name: "New York Comic Con", when: "Oct 9–10, 2026", spendGuess: 900, basis: "$250 Jim Lee bundle + $115 Miller + CGC fees from your NYCC Hunt plan + badge; a guess" },
    ],
  },
};
