// Dec 9: comic-book families for the Families page. Matched on the TITLE only (whole words), and limited to the
// family's publisher(s) so "Thor" can't catch a DC book. A title can sit in more than one family (Nightwing is
// Batman Family and Titans) - that's on purpose.
export type Family = { id: string; name: string; emoji: string; color: string; pubs: RegExp; kw: string[] };

const MARVEL = /marvel|epic|icon|max|timely|atlas/i, DC = /\bdc\b|vertigo|wildstorm|black label|milestone|detective/i;

export const FAMILIES: Family[] = [
  { id: "batman", name: "Batman Family", emoji: "🦇", color: "#1d6fa4", pubs: DC,
    kw: ["Batman", "Detective Comics", "Nightwing", "Robin", "Batgirl", "Batgirls", "Red Hood", "Batwoman", "Catwoman", "Joker", "Harley Quinn",
         "Gotham", "Batwing", "Azrael", "Birds of Prey", "Arkham", "Red Robin", "Batman Beyond", "Batman and Robin", "Damian", "Poison Ivy"] },
  { id: "superman", name: "Superman Family", emoji: "🦸", color: "#dc2626", pubs: DC,
    kw: ["Superman", "Supergirl", "Superboy", "Action Comics", "Man of Steel", "Lois Lane", "Superwoman", "Power Girl", "Jimmy Olsen", "Krypton", "Steel"] },
  { id: "wonder", name: "Wonder Woman", emoji: "👑", color: "#db2777", pubs: DC, kw: ["Wonder Woman", "Wonder Girl", "Amazons"] },
  { id: "flash", name: "Flash Family", emoji: "💨", color: "#ef4444", pubs: DC, kw: ["Flash", "Kid Flash", "Impulse", "Speed Force"] },
  { id: "lantern", name: "Green Lantern Corps", emoji: "💚", color: "#16a34a", pubs: DC, kw: ["Green Lantern", "Green Lanterns", "Lantern Corps", "Sinestro", "Red Lanterns", "Blackest Night"] },
  { id: "jl", name: "Justice League", emoji: "⚖️", color: "#3b82f6", pubs: DC, kw: ["Justice League", "JLA", "JSA", "Justice Society", "Aquaman", "Martian Manhunter", "Green Arrow", "Cyborg", "Shazam"] },
  { id: "titans", name: "Teen Titans / Titans", emoji: "🌟", color: "#8b5cf6", pubs: DC, kw: ["Teen Titans", "Titans", "Nightwing", "Young Justice", "Raven", "Beast Boy"] },
  { id: "absolute", name: "DC Absolute", emoji: "⬛", color: "#111827", pubs: DC, kw: ["Absolute"] },
  { id: "spider", name: "Spider-Man Family", emoji: "🕷️", color: "#9333ea", pubs: MARVEL,
    kw: ["Spider-Man", "Spider-Woman", "Spider-Girl", "Spider-Gwen", "Spider-Verse", "Venom", "Carnage", "Miles Morales", "Silk", "Scarlet Spider", "Spider-Boy", "Ghost-Spider", "Spider-Punk", "Spider-Society"] },
  { id: "xmen", name: "X-Men / Mutants", emoji: "⚡", color: "#f59e0b", pubs: MARVEL,
    kw: ["X-Men", "X-Force", "X-Factor", "New Mutants", "Excalibur", "Wolverine", "Wolverines", "Cyclops", "Storm", "Cable", "Deadpool", "Gambit", "Psylocke",
         "Jubilee", "Generation X", "Weapon X", "X-23", "Marauders", "Uncanny", "Rogue", "Magneto", "Krakoa", "Phoenix", "X-Treme", "Astonishing X-Men", "Dark X-Men", "X-Statix"] },
  { id: "avengers", name: "Avengers", emoji: "🛡️", color: "#16a34a", pubs: MARVEL,
    kw: ["Avengers", "Captain America", "Iron Man", "Thor", "Hulk", "She-Hulk", "Black Widow", "Hawkeye", "Ant-Man", "Wasp", "Vision", "Scarlet Witch",
         "Captain Marvel", "Ms. Marvel", "War Machine", "Thunderbolts", "Falcon", "Winter Soldier", "Loki", "Young Avengers", "West Coast Avengers"] },
  { id: "ff", name: "Fantastic Four", emoji: "4️⃣", color: "#f97316", pubs: MARVEL, kw: ["Fantastic Four", "FF", "Silver Surfer", "Human Torch", "Thing", "Doctor Doom", "Doom", "Galactus"] },
  { id: "panther", name: "Black Panther", emoji: "🐾", color: "#854d0e", pubs: MARVEL, kw: ["Black Panther", "Wakanda", "Shuri", "Jungle Action"] },
  { id: "street", name: "Street Level", emoji: "🏙️", color: "#b91c1c", pubs: MARVEL, kw: ["Daredevil", "Punisher", "Luke Cage", "Iron Fist", "Jessica Jones", "Elektra", "Moon Knight", "Defenders", "Power Man", "Heroes for Hire", "Kingpin"] },
  { id: "cosmic", name: "Marvel Cosmic", emoji: "🌌", color: "#0e7490", pubs: MARVEL, kw: ["Guardians of the Galaxy", "Nova", "Annihilation", "Star-Lord", "Rocket", "Groot", "Gamora", "Thanos", "Adam Warlock", "Warlock", "Eternals", "Infinity"] },
  { id: "ultimate", name: "Ultimate Universe", emoji: "🅤", color: "#334155", pubs: MARVEL, kw: ["Ultimate", "Ultimates"] },
  { id: "dark", name: "Marvel Supernatural", emoji: "🔥", color: "#7c2d12", pubs: MARVEL, kw: ["Ghost Rider", "Doctor Strange", "Blade", "Midnight Sons", "Werewolf by Night", "Man-Thing", "Strange Academy", "Morbius"] },
];

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const RX = new Map(FAMILIES.map(f => [f.id, new RegExp(`(^|[^A-Za-z])(${f.kw.map(esc).join("|")})([^A-Za-z]|$)`, "i")]));

export function familiesOf(title: string, publisher: string): Family[] {
  return FAMILIES.filter(f => f.pubs.test(publisher || "") && RX.get(f.id)!.test(title || ""));
}
