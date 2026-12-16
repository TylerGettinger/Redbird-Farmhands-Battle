// Pulls Cardinals farm-system players (2024–2026 rosters) from the MLB Stats
// API (statsapi.mlb.com) and writes data/raw-players.json.
//
// Run: npm run fetch      then: npm run rate
//
// Needs Node 18+ (built-in fetch). No API key. The MLB Stats API is free but
// unofficial; MLB's terms allow personal, non-commercial use.
//
// Hand-edit data/overrides.json to add prospect ranks, set ratings, add or
// remove players, or fix any field.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { CONFIG } from "./config.mjs";

const API = "https://statsapi.mlb.com/api/v1";
const SPORT_LEVEL = { 1: "MLB", 11: "AAA", 12: "AA", 13: "A+", 14: "A", 15: "A", 16: "ROK" };
const MILB_SPORTS = [11, 12, 13, 14, 16];
const ORG = CONFIG.orgId;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(path, tries = 4) {
  for (let i = 1; i <= tries; i++) {
    try {
      const res = await fetch(API + path, { headers: { "User-Agent": "redbird-grid fan project" } });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      if (i === tries) { console.warn(`  ! ${path}: ${e.message}`); return null; }
      await sleep(500 * i);
    }
  }
}
async function pool(items, size, fn) {
  const out = new Array(items.length);
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
      if (++done % 50 === 0) process.stdout.write(`  ${done}/${items.length}\n`);
    }
  }));
  return out;
}

// ---- 1. Teams (by season) so we know which org every team belongs to ----
const teamCache = new Map(); // season -> Map(teamId -> {name, org, level})
async function teamsFor(season) {
  if (teamCache.has(season)) return teamCache.get(season);
  const data = await get(`/teams?sportIds=1,${MILB_SPORTS.join(",")}&season=${season}`);
  const m = new Map();
  for (const t of data?.teams || []) {
    const sportId = t.sport?.id;
    const parent = sportId === 1 ? t.id : t.parentOrgId;
    m.set(t.id, { name: t.name, org: parent === ORG ? "STL" : "OTHER", level: SPORT_LEVEL[sportId] });
  }
  teamCache.set(season, m);
  return m;
}

console.log("1/5 Finding Cardinals affiliates and rosters…");
const ids = new Set();
for (const season of CONFIG.poolSeasons) {
  const teams = await teamsFor(season);
  const affiliates = [...teams.entries()].filter(([id, t]) => t.org === "STL" && t.level !== "MLB");
  for (const [teamId, t] of affiliates) {
    let roster = await get(`/teams/${teamId}/roster?rosterType=fullSeason&season=${season}`);
    if (!roster?.roster?.length) roster = await get(`/teams/${teamId}/roster?rosterType=fullRoster&season=${season}`);
    const n = roster?.roster?.length || 0;
    for (const r of roster?.roster || []) ids.add(r.person.id);
    console.log(`  ${season} ${t.name}: ${n}`);
  }
}
console.log(`  ${ids.size} players found`);

// ---- 2. Bios ----
console.log("2/5 Loading player bios…");
const idList = [...ids];
const bios = new Map();
for (let i = 0; i < idList.length; i += 100) {
  const chunk = idList.slice(i, i + 100);
  const data = await get(`/people?personIds=${chunk.join(",")}`);
  for (const p of data?.people || []) bios.set(p.id, p);
}

// ---- 3. Year-by-year stats (MiLB + MLB) ----
console.log("3/5 Loading year-by-year stats…");
const num = (x) => (x === undefined || x === null || x === "" || x === "-.--" ? 0 : +x);
const ipNum = (x) => { const [w, f] = String(x || "0").split("."); return +w + (+f || 0) / 3; };
function parseSplits(stats, out) {
  for (const block of stats?.stats || []) {
    const group = block.group?.displayName;
    for (const s of block.splits || []) {
      if (!s.team?.id || !s.sport?.id) continue; // skip multi-team total rows
      const season = +s.season, st = s.stat || {};
      const key = `${season}-${s.team.id}`;
      const row = out.get(key) || { season, teamId: s.team.id, teamName: s.team.name, sportId: s.sport.id };
      if (group === "hitting" && num(st.plateAppearances) > 0) {
        row.hit = { g: num(st.gamesPlayed), pa: num(st.plateAppearances), ab: num(st.atBats), h: num(st.hits),
          d: num(st.doubles), t: num(st.triples), hr: num(st.homeRuns), sb: num(st.stolenBases),
          bb: num(st.baseOnBalls), so: num(st.strikeOuts), avg: num(st.avg), obp: num(st.obp), ops: num(st.ops) };
      }
      if (group === "pitching" && num(st.gamesPitched || st.gamesPlayed) > 0) {
        row.pit = { g: num(st.gamesPitched || st.gamesPlayed), gs: num(st.gamesStarted), ip: +ipNum(st.inningsPitched).toFixed(1),
          w: num(st.wins), sv: num(st.saves), so: num(st.strikeOuts), bb: num(st.baseOnBalls), h: num(st.hits),
          hr: num(st.homeRuns), bf: num(st.battersFaced), era: num(st.era), cg: num(st.completeGames) };
      }
      out.set(key, row);
    }
  }
}
const statRows = new Map();
await pool(idList, 8, async (id) => {
  const rows = new Map();
  parseSplits(await get(`/people/${id}/stats?stats=yearByYear&group=hitting,pitching&leagueListId=milb_all`), rows);
  parseSplits(await get(`/people/${id}/stats?stats=yearByYear&group=hitting,pitching&sportId=1`), rows);
  statRows.set(id, [...rows.values()]);
});

// ---- 4. Drafts ----
console.log("4/5 Loading draft results…");
const lastSeason = Math.max(...CONFIG.poolSeasons);
const draftPicks = new Map(); // personId -> [pick]
for (let year = CONFIG.firstDraftYear; year <= lastSeason; year++) {
  const data = await get(`/draft/${year}`);
  const rounds = data?.drafts?.rounds || [];
  for (const rd of rounds) for (const pk of rd.picks || []) {
    const pid = pk.person?.id;
    if (!pid || !ids.has(pid)) continue;
    const rs = String(pk.pickRound || rd.round || "");
    const m = rs.match(/\d+/);
    // Competitive-balance / supplemental rounds ("C-1", "CB-A", "1C") count with the round they follow.
    const roundNum = /^CB-?A|^C-?1|1C/i.test(rs) ? 1 : /^CB-?B|^C-?2/i.test(rs) ? 2 : m ? +m[0] : null;
    const cls = String(pk.school?.schoolClass || "").toUpperCase();
    const schoolType = cls.startsWith("HS") ? "HS" : cls.includes("JC") || cls.startsWith("J") ? "JC" : "4YR";
    const list = draftPicks.get(pid) || [];
    list.push({ year, round: rs, roundNum, pick: pk.pickNumber || null, school: pk.school?.name || null,
      schoolType, byOrg: pk.team?.id === ORG });
    draftPicks.set(pid, list);
  }
}

// ---- 5. Build players ----
console.log("5/5 Building players.json…");
const overrides = existsSync(new URL("../data/overrides.json", import.meta.url))
  ? JSON.parse(readFileSync(new URL("../data/overrides.json", import.meta.url))) : {};
const refDate = `${lastSeason + 1}-04-01`;
const ageOn = (b, d) => { const x = new Date(d), y = new Date(b); let a = x.getFullYear() - y.getFullYear(); if (x < new Date(x.getFullYear(), y.getMonth(), y.getDate())) a--; return a; };
const posMap = (p) => {
  const a = p.primaryPosition?.abbreviation;
  if (a === "TWP" || p.primaryPosition?.type === "Two-Way Player") return "TWP";
  if (["P", "SP", "RP"].includes(a) || p.primaryPosition?.type === "Pitcher") return "P";
  return a || "UT";
};
const parseHeight = (h) => { const m = String(h || "").match(/(\d+)'\s*(\d+)/); return m ? +m[1] * 12 + +m[2] : null; };
const COUNTRY_FIX = { "United States": "USA", "US": "USA", "Dominican Rep.": "Dominican Republic" };

const players = [];
let skipped = 0;
for (const id of idList) {
  const b = bios.get(id);
  if (!b) continue;
  const rows = statRows.get(id) || [];
  const seasons = [];
  for (const r of rows.sort((a, c) => a.season - c.season)) {
    const teams = await teamsFor(r.season);
    const t = teams.get(r.teamId);
    const level = SPORT_LEVEL[r.sportId] || t?.level;
    if (!level) continue; // independent / winter leagues etc.
    seasons.push({ season: r.season, level, team: t?.name || r.teamName, org: t?.org || "OTHER", hit: r.hit, pit: r.pit });
  }
  // Skip established big leaguers on rehab (MLB time before the pool window)
  // and older org-depth veterans.
  const start = CONFIG.poolSeasons[0];
  const preMLB = seasons.filter((s) => s.level === "MLB" && s.season < start);
  const mlbAB = preMLB.reduce((x, s) => x + (s.hit?.ab || 0), 0);
  const mlbIP = preMLB.reduce((x, s) => x + (s.pit?.ip || 0), 0);
  const firstPoolSeason = Math.min(...seasons.filter((s) => s.org === "STL" && s.season >= start).map((s) => s.season), lastSeason);
  const age = b.birthDate ? ageOn(b.birthDate, `${firstPoolSeason}-06-30`) : null;
  const forced = (overrides.include || []).includes(id);
  if (!forced && (mlbAB > CONFIG.vetMlbAB || mlbIP > CONFIG.vetMlbIP || (age !== null && age > CONFIG.maxAgeAtStart))) { skipped++; continue; }
  if ((overrides.exclude || []).includes(id)) { skipped++; continue; }

  // Draft: latest draft at or before their first pro season.
  const firstPro = seasons.length ? seasons[0].season : lastSeason;
  const picks = (draftPicks.get(id) || []).filter((d) => d.year <= firstPro).sort((a, c) => c.year - a.year);
  const draft = picks[0] || null;
  const country = COUNTRY_FIX[b.birthCountry] || b.birthCountry || null;
  const firstOrg = seasons.find((s) => s.level !== "MLB")?.org;
  const acquired = firstOrg === "OTHER" ? "other-org"
    : draft && draft.byOrg ? "draft"
    : !draft && country && !["USA", "Canada", "Puerto Rico"].includes(country) ? "intl"
    : "undrafted";

  players.push({
    id, name: b.fullName, first: b.useName || b.firstName, last: b.lastName,
    pos: posMap(b), bats: b.batSide?.code || null, throws: b.pitchHand?.code || null,
    birthDate: b.birthDate || null, birthCountry: country, birthState: country === "USA" ? b.birthStateProvince || null : null,
    heightIn: parseHeight(b.height), weight: b.weight || null, mlbDebut: b.mlbDebutDate || null,
    draft, acquired, seasons, top30: null,
  });
}

// Prospect ranks + manual field fixes from data/overrides.json
const byName = new Map(players.map((p) => [p.name.toLowerCase(), p]));
for (const [key, rank] of Object.entries(overrides.top30 || {})) {
  const p = players.find((x) => String(x.id) === key) || byName.get(key.toLowerCase());
  if (p) p.top30 = rank; else console.warn(`  ! top30: no player matches "${key}"`);
}
for (const [key, fields] of Object.entries(overrides.patch || {})) {
  const p = players.find((x) => String(x.id) === key) || byName.get(key.toLowerCase());
  if (p) Object.assign(p, fields); else console.warn(`  ! patch: no player matches "${key}"`);
}

writeFileSync(new URL("../data/raw-players.json", import.meta.url), JSON.stringify({
  meta: { sample: false, generated: new Date().toISOString(), refDate, source: "MLB Stats API", seasons: CONFIG.poolSeasons },
  players,
}));
console.log(`Done: ${players.length} players written to data/raw-players.json (${skipped} skipped as vets/excluded).`);
console.log("Next: npm run rate");
