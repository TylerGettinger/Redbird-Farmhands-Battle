// Turns data/raw-players.json into rated, draftable prospect cards:
//   data/battle-players.json  (used by the game server)
//   data/ratings.csv          (open in Excel/Sheets to review)
//
// Overall (OVR) runs about 45–97. It blends, for 2024–2026 only:
//   • performance: OPS (hitters) or K-BB% and ERA (pitchers), adjusted for level,
//     and pulled toward average when the sample is small
//   • highest level reached
//   • age compared with the usual age at that level
//   • draft pedigree and your Top-30 rank (data/overrides.json)
// Then players are ranked, hitters and pitchers separately, so the spread is the same.
// Any rating can be overridden in data/overrides.json -> "ratings".
//
// Run: npm run rate
import { readFileSync, writeFileSync } from "node:fs";
import { CONFIG } from "./config.mjs";

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const { meta, players: raw } = read("../data/raw-players.json");
const overrides = read("../data/overrides.json");
const POOL = new Set(CONFIG.poolSeasons);
const LV = { ROK: 0, A: 1, "A+": 2, AA: 3, AAA: 4, MLB: 5 };
const TYPICAL_AGE = { ROK: 19, A: 20.5, "A+": 21.5, AA: 23, AAA: 24.5, MLB: 26 };
const LEVEL_SHORT = { ROK: "Rookie", A: "A", "A+": "A+", AA: "AA", AAA: "AAA", MLB: "MLB" };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const ageOn = (birth, iso) => {
  if (!birth) return null;
  const b = new Date(birth + "T00:00:00Z"), d = new Date(iso + "T00:00:00Z");
  let a = d.getUTCFullYear() - b.getUTCFullYear();
  if (d.getUTCMonth() < b.getUTCMonth() || (d.getUTCMonth() === b.getUTCMonth() && d.getUTCDate() < b.getUTCDate())) a--;
  return a;
};
const shrink = (x, n, mean, k) => (x * n + mean * k) / (n + k);
const ordinal = (n) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;
const fmt3 = (x) => x.toFixed(3).replace(/^0/, "");

function role(p) {
  if (p.pos === "P") {
    const g = p.seasons.reduce((t, s) => t + (s.pit?.g || 0), 0), gs = p.seasons.reduce((t, s) => t + (s.pit?.gs || 0), 0);
    return g && gs / g >= 0.5 ? "SP" : "RP";
  }
  return "H";
}
function fits(p, r) {
  if (r !== "H") return [r];
  if (p.pos === "C") return ["C"];
  if (["1B", "2B", "3B", "SS"].includes(p.pos)) return ["IF"];
  if (["LF", "CF", "RF", "OF"].includes(p.pos)) return ["OF"];
  return ["IF", "OF"]; // DH, two-way, utility
}

// ---------- aggregate 2024–26 stats ----------
const rows = [];
for (const p of raw) {
  const r = role(p);
  const ss = p.seasons.filter((s) => POOL.has(s.season));
  if (!ss.length) continue;
  const peakAll = p.seasons.reduce((m, s) => Math.max(m, LV[s.level] ?? 0), 0);
  const latest = Math.max(...ss.map((s) => s.season));
  const latestPeak = ss.filter((s) => s.season === latest).reduce((m, s) => Math.max(m, LV[s.level] ?? 0), 0);
  const peakName = Object.keys(LV).find((k) => LV[k] === peakAll);
  const latestPeakName = Object.keys(LV).find((k) => LV[k] === latestPeak);
  const age = ageOn(p.birthDate, `${latest}-06-30`);
  const row = { p, role: r, peakAll, peakName, latest, age, latestPeakName };

  if (r === "H") {
    const t = { pa: 0, ab: 0, h: 0, d: 0, t: 0, hr: 0, bb: 0, so: 0, sb: 0, lv: 0 };
    for (const s of ss) {
      if (!s.hit) continue;
      for (const k of ["pa", "ab", "h", "d", "t", "hr", "bb", "so", "sb"]) t[k] += s.hit[k] || 0;
      t.lv += (s.hit.pa || 0) * (LV[s.level] ?? 0);
    }
    if (t.pa < CONFIG.minPA || !t.ab) continue;
    const lv = t.lv / t.pa;
    const avg = t.h / t.ab, obp = (t.h + t.bb) / t.pa, slg = (t.h + t.d + 2 * t.t + 3 * t.hr) / t.ab;
    Object.assign(row, {
      n: t.pa, t,
      opsA: obp + slg + 0.025 * lv,
      conA: avg + 0.006 * lv - 0.5 * (t.so / t.pa - 0.008 * lv),
      powA: slg - avg + 0.010 * lv,
      eyeA: t.bb / t.pa + 0.003 * lv,
      spdA: (t.sb + 2 * t.t) / t.pa,
    });
  } else {
    const t = { ip: 0, so: 0, bb: 0, h: 0, hr: 0, bf: 0, er: 0, lv: 0, g: 0, gs: 0, sv: 0 };
    for (const s of ss) {
      if (!s.pit) continue;
      const x = s.pit;
      t.ip += x.ip || 0; t.so += x.so || 0; t.bb += x.bb || 0; t.h += x.h || 0; t.hr += x.hr || 0;
      t.bf += x.bf || Math.round((x.ip || 0) * 4.3); t.er += ((x.era || 0) * (x.ip || 0)) / 9;
      t.lv += (x.ip || 0) * (LV[s.level] ?? 0); t.g += x.g || 0; t.gs += x.gs || 0; t.sv += x.sv || 0;
    }
    if (t.ip < CONFIG.minIP || !t.bf) continue;
    const lv = t.lv / t.ip;
    Object.assign(row, {
      n: t.bf, ipN: t.ip, t,
      kA: t.so / t.bf + 0.008 * lv,
      bbA: t.bb / t.bf - 0.003 * lv,
      eraA: (t.er * 9) / t.ip - 0.18 * lv,
    });
  }
  rows.push(row);
}

// ---------- ratings ----------
const mean = (arr, f) => arr.reduce((s, x) => s + f(x), 0) / (arr.length || 1);
function pedigree(p) {
  let pts = 0;
  const d = p.draft;
  if (d?.roundNum === 1) pts += 7 + (d.pick && d.pick <= 15 ? 3 : 0);
  else if (d?.roundNum >= 2 && d?.roundNum <= 3) pts += 4;
  else if (d?.roundNum >= 4 && d?.roundNum <= 10) pts += 2;
  if (p.top30) pts += (31 - p.top30) * 0.5;
  return pts;
}
const common = (r) => r.peakAll * 4.5 + clamp(((TYPICAL_AGE[r.latestPeakName] ?? 22) - (r.age ?? 23)) * 2.5, -8, 10) + pedigree(r.p);

const hitters = rows.filter((r) => r.role === "H");
const pitchers = rows.filter((r) => r.role !== "H");
{
  const m = Object.fromEntries(["opsA", "conA", "powA", "eyeA", "spdA"].map((k) => [k, mean(hitters, (r) => r[k])]));
  for (const r of hitters) {
    for (const k of Object.keys(m)) r[k + "s"] = shrink(r[k], r.n, m[k], 200);
    r.raw = clamp((r.opsAs - m.opsA) * 110, -18, 22) + common(r);
  }
}
{
  const mk = mean(pitchers, (r) => r.kA), mb = mean(pitchers, (r) => r.bbA), me = mean(pitchers, (r) => r.eraA);
  for (const r of pitchers) {
    r.kAs = shrink(r.kA, r.n, mk, 150);
    r.bbAs = shrink(r.bbA, r.n, mb, 150);
    r.eraAs = shrink(r.eraA, r.ipN, me, 40);
    r.raw = clamp(((r.kAs - r.bbAs) - (mk - mb)) * 130 + (me - r.eraAs) * 2.5, -18, 22) + common(r);
  }
}
// Rank -> rating. pctOf(list, f) gives each row a 0..1 percentile.
function pctOf(list, f) {
  const sorted = [...list].sort((a, b) => f(a) - f(b));
  const out = new Map();
  sorted.forEach((r, i) => out.set(r, list.length > 1 ? i / (list.length - 1) : 0.5));
  return out;
}
const toOvr = (pct) => Math.round(45 + 52 * Math.pow(pct, 1.15));
const toSub = (pct) => Math.round(40 + 59 * pct);
for (const [list, subs] of [
  [hitters, { con: (r) => r.conAs, pow: (r) => r.powAs, eye: (r) => r.eyeAs, spd: (r) => r.spdAs }],
  [pitchers, { stf: (r) => r.kAs, ctl: (r) => -r.bbAs, prv: (r) => -r.eraAs }],
]) {
  const o = pctOf(list, (r) => r.raw);
  for (const r of list) r.ovr = toOvr(o.get(r));
  for (const [k, f] of Object.entries(subs)) {
    const pc = pctOf(list, f);
    for (const r of list) (r.sub ||= {})[k] = toSub(pc.get(r));
  }
}
// Stamina (STA): how deep a pitcher actually goes. Innings per appearance is the
// main driver, with a small bonus for total workload. ~5 IP/start ≈ 90, 1-inning reliever ≈ 50.
for (const r of pitchers) {
  const ipPerG = r.t.ip / Math.max(1, r.t.g);
  r.sub.sta = clamp(Math.round(36 + ipPerG * 11 + Math.min(8, r.t.ip / 40)), 35, 99);
}

// ---------- overrides ----------
const byKey = new Map();
for (const r of rows) { byKey.set(String(r.p.id), r); byKey.set(r.p.name.toLowerCase(), r); }
for (const [key, val] of Object.entries(overrides.ratings || {})) {
  const r = byKey.get(key) || byKey.get(key.toLowerCase());
  if (!r) { console.warn(`  ! ratings: no draftable player matches "${key}"`); continue; }
  if (typeof val === "number") r.ovr = val;
  else for (const [k, v] of Object.entries(val)) { if (k === "ovr") r.ovr = v; else r.sub[k] = v; }
  r.overridden = true;
}

// ---------- cards ----------
function seasonLine(r) {
  const p = r.p;
  // Most-played 2024–26 season.
  const bySeason = new Map();
  for (const s of p.seasons.filter((s) => POOL.has(s.season))) {
    const e = bySeason.get(s.season) || { season: s.season, levels: new Set(), hit: [], pit: [] };
    e.levels.add(LEVEL_SHORT[s.level] || s.level);
    if (s.hit) e.hit.push(s.hit);
    if (s.pit) e.pit.push(s.pit);
    bySeason.set(s.season, e);
  }
  const size = (e) => (r.role === "H" ? e.hit.reduce((t, x) => t + (x.pa || 0), 0) : e.pit.reduce((t, x) => t + (x.ip || 0), 0) * 4);
  const best = [...bySeason.values()].sort((a, b) => size(b) - size(a) || b.season - a.season)[0];
  const lv = [...best.levels].join("/");
  if (r.role === "H") {
    const s = best.hit.reduce((t, x) => { for (const k of ["pa", "ab", "h", "d", "t", "hr", "bb", "sb"]) t[k] = (t[k] || 0) + (x[k] || 0); return t; }, {});
    const avg = s.ab ? s.h / s.ab : 0, obp = s.pa ? (s.h + s.bb) / s.pa : 0, slg = s.ab ? (s.h + s.d + 2 * s.t + 3 * s.hr) / s.ab : 0;
    return `${best.season} ${lv}: ${fmt3(avg)}/${fmt3(obp)}/${fmt3(slg)}, ${s.hr} HR, ${s.sb} SB (${s.pa} PA)`;
  }
  const s = best.pit.reduce((t, x) => { for (const k of ["ip", "so", "bb"]) t[k] = (t[k] || 0) + (x[k] || 0); t.er = (t.er || 0) + ((x.era || 0) * (x.ip || 0)) / 9; return t; }, {});
  const era = s.ip ? (s.er * 9) / s.ip : 0;
  const outs = Math.round(s.ip * 3), ip = `${Math.floor(outs / 3)}.${outs % 3}`; // baseball notation: .1 = one out
  return `${best.season} ${lv}: ${era.toFixed(2)} ERA, ${s.so} K, ${s.bb} BB in ${ip} IP`;
}
function draftText(p) {
  if (p.draft) return `${p.draft.year} draft, ${ordinal(p.draft.roundNum || 0)} round${p.draft.pick ? ` (#${p.draft.pick})` : ""}`;
  return { intl: "International signee", undrafted: "Undrafted free agent", "other-org": "Acquired by trade/claim" }[p.acquired] || "";
}
const cards = rows.map((r) => ({
  id: r.p.id, name: r.p.name, pos: r.role === "H" ? r.p.pos : r.role, role: r.role, fits: fits(r.p, r.role),
  ovr: clamp(Math.round(r.ovr), 1, 99), r: r.sub,
  bats: r.p.bats, throws: r.p.throws, age: r.age, peak: LEVEL_SHORT[r.peakName] || r.peakName,
  line: seasonLine(r), draft: draftText(r.p), top30: r.p.top30 || null,
})).sort((a, b) => b.ovr - a.ovr);

writeFileSync(new URL("../data/battle-players.json", import.meta.url), JSON.stringify({
  meta: { ...meta, rated: new Date().toISOString() }, players: cards,
}));
const csvCell = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v ?? "");
const head = ["name", "id", "slot", "pos", "ovr", "con", "pow", "eye", "spd", "stf", "ctl", "prv", "sta", "age", "peak", "line", "draft", "top30", "overridden"];
const csv = [head.join(",")].concat(cards.map((c) => {
  const r = rows.find((x) => x.p.id === c.id);
  return head.map((h) => csvCell({ name: c.name, id: c.id, slot: c.fits.join("/"), pos: c.pos, ovr: c.ovr, age: c.age, peak: c.peak,
    line: c.line, draft: c.draft, top30: c.top30, overridden: r.overridden ? "yes" : "", ...c.r }[h])).join(",");
}));
writeFileSync(new URL("../data/ratings.csv", import.meta.url), csv.join("\n"));

const count = (f) => cards.filter(f).length;
console.log(`Rated ${cards.length} draftable prospects${meta.sample ? " (SAMPLE DATA)" : ""}:`);
console.log(`  C ${count((c) => c.fits.includes("C"))} · IF ${count((c) => c.fits.includes("IF"))} · OF ${count((c) => c.fits.includes("OF"))} · SP ${count((c) => c.role === "SP")} · RP ${count((c) => c.role === "RP")}`);
console.log(`  Top 5: ${cards.slice(0, 5).map((c) => `${c.name} ${c.ovr}`).join(", ")}`);
console.log("Wrote data/battle-players.json and data/ratings.csv");
const low = ["C", "IF", "OF", "SP", "RP"].filter((s) => count((c) => c.fits.includes(s)) < 20);
if (low.length) console.warn(`  ! Few players for: ${low.join(", ")}. The draft deals 6 at a time, so each slot needs 20+.`);
