// Writes FICTIONAL sample players so the game runs before you pull real data.
// Run: npm run sample && npm run rate        (real data: npm run fetch && npm run rate)
import { writeFileSync, mkdirSync } from "node:fs";
import { mulberry32 } from "../lib/rng.js";

const rng = mulberry32(20261214);
const r = () => rng();
const ri = (a, b) => a + Math.floor(r() * (b - a + 1));
const pickW = (pairs) => { let t = pairs.reduce((s, p) => s + p[1], 0), x = r() * t; for (const [v, w] of pairs) { x -= w; if (x <= 0) return v; } return pairs[0][0]; };
const pick = (a) => a[Math.floor(r() * a.length)];

const FIRST_US = ["Aiden", "Blake", "Caleb", "Dylan", "Ethan", "Grant", "Hunter", "Isaac", "Jackson", "Kyle", "Logan", "Mason", "Nolan", "Owen", "Parker", "Quinn", "Ryan", "Tyler", "Wyatt", "Zach", "Brody", "Cole", "Drew", "Evan", "Garrett", "Jake", "Luke", "Max", "Nate", "Reid", "Sam", "Trey", "Wes", "Chase", "Austin", "Brett", "Carson", "Hayden", "Jett", "Kade"];
const LAST_US = ["Anderson", "Baker", "Carter", "Dawson", "Ellis", "Fisher", "Graham", "Hayes", "Ingram", "Jennings", "Keller", "Lawson", "Mitchell", "Nash", "Owens", "Porter", "Quigley", "Reed", "Sutton", "Turner", "Underwood", "Vaughn", "Walker", "Young", "Zimmerman", "Bishop", "Crane", "Doyle", "Foster", "Harmon", "Kemp", "Lyons", "Mercer", "Norris", "Pruitt", "Riley", "Shaw", "Tate", "Whitaker", "Van Horn"];
const FIRST_LAT = ["Adrián", "Brayan", "Carlos", "Darwin", "Eduardo", "Francisco", "Gabriel", "Héctor", "Iván", "José", "Kelvin", "Luis", "Manuel", "Nelson", "Omar", "Pedro", "Rafael", "Santiago", "Tomás", "Víctor", "Wilmer", "Yeison", "Andrés", "Cristian", "Elvis", "Jhonny", "Leandro", "Miguel", "Ronny", "Samuel"];
const LAST_LAT = ["Abreu", "Batista", "Castillo", "Díaz", "Encarnación", "Feliz", "García", "Herrera", "Jiménez", "López", "Martínez", "Núñez", "Ortiz", "Peña", "Quintero", "Rosario", "Sánchez", "Tejada", "Urbina", "Vargas", "Zapata", "De La Cruz", "Mejía", "Polanco", "Reyes", "Soto", "Valdez", "Guzmán", "Ramírez", "Báez"];
const STATES = [["Missouri", 6], ["Texas", 8], ["California", 9], ["Florida", 8], ["Georgia", 6], ["Illinois", 4], ["Tennessee", 4], ["North Carolina", 4], ["Ohio", 3], ["Arizona", 3], ["Louisiana", 3], ["Oklahoma", 3], ["Alabama", 3], ["Kansas", 2], ["Kentucky", 2], ["Indiana", 2], ["Virginia", 2], ["Arkansas", 2], ["Pennsylvania", 2], ["Washington", 2]];
const COUNTRIES = [["USA", 60], ["Dominican Republic", 18], ["Venezuela", 11], ["Cuba", 2.5], ["Colombia", 3], ["Panama", 2], ["Mexico", 2], ["Curaçao", 1.2], ["Puerto Rico", 2], ["Canada", 1.2]];
const COLLEGES = ["LSU", "Vanderbilt", "Arkansas", "Tennessee", "Florida", "Texas A&M", "Ole Miss", "Missouri", "Oklahoma State", "Wake Forest", "TCU", "Mississippi State", "Georgia Tech", "Stanford", "Oregon State", "Kentucky", "Arizona", "Miami", "Clemson", "Kansas State", "Missouri State", "Saint Louis U", "Illinois", "Southeast Missouri State"];
const JUCOS = ["Jefferson College", "San Jacinto College", "Iowa Western CC", "Chipola College", "State College of Florida"];
const TEAM = { ROK: null, A: "Palm Beach Cardinals", "A+": "Peoria Chiefs", AA: "Springfield Cardinals", AAA: "Memphis Redbirds", MLB: "St. Louis Cardinals" };
const LV = ["ROK", "A", "A+", "AA", "AAA", "MLB"];
const POS = [["P", 50], ["C", 10], ["1B", 4], ["2B", 6], ["3B", 6], ["SS", 8], ["LF", 3], ["CF", 6], ["RF", 4], ["OF", 3], ["TWP", 0.6]];
const LAST_SEASON = 2026;

function hitLine(level, full) {
  const pa = full ? ri(330, 600) : ri(60, 280);
  const skill = r();
  const bbr = 0.06 + r() * 0.08, sor = 0.16 + r() * 0.14;
  const bb = Math.round(pa * bbr), ab = pa - bb - ri(2, 10);
  const avg = 0.215 + skill * 0.1 + (r() - 0.5) * 0.03;
  const h = Math.round(ab * avg);
  const pow = r();
  const hr = Math.round(ab * (0.005 + pow * pow * 0.055));
  const d = Math.round(h * (0.15 + r() * 0.1)), t = Math.round(h * r() * 0.05);
  const speed = r();
  const sb = Math.round((pa / 550) * speed * speed * speed * 60);
  const obp = (h + bb) / pa, slg = (h + d + 2 * t + 3 * hr) / ab;
  return { g: Math.round(pa / 4.2), pa, ab, h, d, t, hr, sb, bb, so: Math.round(pa * sor), avg: +avg.toFixed(3), obp: +obp.toFixed(3), ops: +(obp + slg).toFixed(3) };
}
function pitLine(starter, full) {
  const g = starter ? (full ? ri(20, 27) : ri(5, 14)) : (full ? ri(30, 52) : ri(8, 22));
  const gs = starter ? g - ri(0, 2) : ri(0, 2);
  const ip = +(starter ? gs * (3.8 + r() * 1.8) : g * (1 + r() * 0.4)).toFixed(1);
  const skill = r();
  const k9 = 6.5 + skill * 5 + r() * 2.5, bb9 = 2 + (1 - skill) * 3 + r() * 1.5;
  const era = +(1.8 + (1 - skill) * 3.2 + r() * 1.6).toFixed(2);
  const bf = Math.round(ip * 4.3), h = Math.round(ip * (0.7 + (1 - skill) * 0.4)), hr = Math.round(ip * (0.05 + r() * 0.08));
  return { g, gs, ip, w: starter ? ri(0, Math.round(gs / 2.2)) : ri(0, 6), sv: starter ? 0 : (r() < 0.35 ? ri(3, 22) : ri(0, 2)), so: Math.round((ip * k9) / 9), bb: Math.round((ip * bb9) / 9), h, hr, bf, era, cg: starter && r() < 0.12 ? 1 : 0 };
}

const players = [];
const used = new Set();
for (let id = 1; players.length < 380; id++) {
  const country = pickW(COUNTRIES);
  const lat = !["USA", "Canada"].includes(country);
  let first, last;
  do { first = pick(lat ? FIRST_LAT : FIRST_US); last = pick(lat ? LAST_LAT : LAST_US); } while (used.has(first + last));
  used.add(first + last);
  const pos = pickW(POS);
  const pitcher = pos === "P" || pos === "TWP";
  const throws = pitcher ? (r() < 0.3 ? "L" : "R") : (["C", "2B", "3B", "SS"].includes(pos) ? "R" : (r() < 0.15 ? "L" : "R"));
  const bats = pitcher ? (throws === "L" ? "L" : (r() < 0.1 ? "L" : "R")) : pickW([["R", 55], ["L", 33], ["S", 12]]);
  const birthYear = ri(1999, 2008);
  const birthDate = `${birthYear}-${String(ri(1, 12)).padStart(2, "0")}-${String(ri(1, 28)).padStart(2, "0")}`;
  const intl = lat && country !== "Puerto Rico";
  let draft = null, acquired, proStart;
  const fromOther = r() < 0.11;
  if (intl) {
    proStart = Math.max(birthYear + 17, 2017);
    acquired = fromOther ? "other-org" : "intl";
  } else {
    const schoolType = pickW([["HS", 30], ["4YR", 60], ["JC", 10]]);
    const draftAge = schoolType === "HS" ? 18 : schoolType === "JC" ? 20 : ri(21, 22);
    const year = birthYear + draftAge;
    if (year > LAST_SEASON || year < 2016 || r() < 0.06) {
      acquired = "undrafted"; proStart = Math.min(LAST_SEASON, Math.max(2017, birthYear + 22));
    } else {
      const roundNum = pickW([[1, 9], [2, 8], [3, 8], [4, 7], [5, 7], [6, 6], [7, 6], [8, 6], [9, 5], [10, 5], [11, 4], [12, 3], [14, 3], [16, 3], [18, 2], [20, 2]]);
      const pick = Math.min(615, (roundNum - 1) * 30 + ri(1, 30) + (roundNum > 1 ? 10 : 0));
      draft = { year, round: String(roundNum), roundNum, pick, school: schoolType === "HS" ? `${last} High School` : schoolType === "JC" ? pickFrom(JUCOS) : pickFrom(COLLEGES), schoolType, byOrg: !fromOther };
      acquired = fromOther ? "other-org" : "draft";
      proStart = year;
    }
  }
  if (proStart > LAST_SEASON) continue;
  // Career path
  const seasons = [];
  let li = intl ? 0 : (draft && draft.schoolType !== "HS" ? 1 : 0);
  const talent = r();
  const otherYears = fromOther ? ri(1, 3) : 0;
  let debut = null;
  for (let y = proStart; y <= LAST_SEASON; y++) {
    const org = y - proStart < otherYears ? "OTHER" : "STL";
    const lvl = LV[Math.min(li, 5)];
    const promote = y < LAST_SEASON && r() < 0.25 + talent * 0.45 && li < 5 && y - proStart > 0;
    const stint = (level, full) => {
      const team = org === "OTHER" ? `Other org (${level})` : level === "ROK" ? (intl && y === proStart ? "DSL Cardinals" : "FCL Cardinals") : TEAM[level];
      const s = { season: y, level, team, org };
      if (!pitcher || pos === "TWP") s.hit = hitLine(level, full);
      if (pitcher) s.pit = pitLine(pos === "TWP" ? false : talent > 0.35, full);
      if (level === "MLB" && !debut) debut = `${y}-0${ri(4, 9)}-1${ri(0, 9)}`;
      return s;
    };
    if (lvl === "MLB" && r() < 0.5) seasons.push(stint("AAA", true));
    if (promote && r() < 0.55) {
      seasons.push(stint(lvl, false));
      li++;
      seasons.push(stint(LV[Math.min(li, 5)], false));
    } else {
      seasons.push(stint(lvl, lvl !== "ROK"));
      if (r() < 0.35 + talent * 0.5) li++;
    }
    if (li >= 5 && talent < 0.55) li = 4;
  }
  const heightIn = pitcher ? ri(71, 79) : ri(68, 77);
  const weight = Math.round(150 + (heightIn - 66) * 6 + ri(-15, 35));
  players.push({
    id, name: `${first} ${last}`, first, last, pos, bats, throws, birthDate, birthCountry: country,
    birthState: country === "USA" ? pickW(STATES) : null, heightIn, weight, mlbDebut: debut,
    draft, acquired, seasons, top30: null,
  });
}
function pickFrom(a) { return a[Math.floor(r() * a.length)]; }

// Fake top-30 list.
[...players].sort(() => r() - 0.5).slice(0, 30).forEach((p, i) => { p.top30 = i + 1; });

mkdirSync(new URL("../data/", import.meta.url), { recursive: true });
writeFileSync(new URL("../data/raw-players.json", import.meta.url), JSON.stringify({
  meta: { sample: true, generated: new Date().toISOString(), refDate: `${LAST_SEASON + 1}-04-01`, source: "Fictional sample data" },
  players,
}));
console.log(`Wrote ${players.length} fictional sample players to data/raw-players.json. Next: npm run rate`);
