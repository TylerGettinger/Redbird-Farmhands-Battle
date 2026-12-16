// Game simulation: plate appearance by plate appearance, driven by ratings,
// with pitcher stamina and manager bullpen calls between half-innings.
//
// The game is replayable: the same seed + the same decisions always produce the
// same game. The server re-runs it from the start each time it needs the state,
// stopping at the next half-inning where a manager has to make a call.
//
// Team shape: { name, hitters: [card x5], sp: card, rps: [card, card] }
// Card ratings: ovr; hitters r.con/pow/eye/spd; pitchers r.stf/ctl/prv/sta.
import { mulberry32 } from "./rng.js";

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export const AUTO_PULL_AT = 0.3;  // auto-manager pulls a pitcher below 30% stamina
export const ASK_BELOW = 0.6;     // only ask the manager once his pitcher is under 60%...
export const ASK_AFTER_RUNS = 3;  // ...or just gave up 3+ runs in an inning

export function teamOverall(team) {
  const all = [...team.hitters, team.sp, ...team.rps];
  return Math.round(all.reduce((t, c) => t + c.ovr, 0) / all.length);
}
const staOf = (p, isStarter) => p.r?.sta ?? (isStarter ? 85 : 50);
// How many batters a pitcher can face before he's empty.
const capacity = (sta) => 6 + Math.max(0, sta - 40) * 0.5;
// "Noticeable" fatigue: nothing above 40%, up to −9 at empty, steep beyond.
export function fatiguePenalty(pct) {
  if (pct >= 0.4) return 0;
  if (pct >= 0) return ((0.4 - pct) / 0.4) * 9;
  return Math.min(30, 9 + -pct * 30);
}

/**
 * @param {object} opts
 *   decisions: { [halfIndex]: "stay" | pitcherId }   calls already made
 *   auto:      { A: bool, B: bool }                  managers on auto-bullpen
 *   autoHalf:  halfIndex                              auto-decide this one half (pick clock ran out)
 *   untilDecision: stop and report when a call is needed
 */
export function simulate(teamA, teamB, seed, { decisions = {}, auto = {}, autoHalf = null, untilDecision = false } = {}) {
  const rnd = mulberry32(seed);
  const teams = { A: teamA, B: teamB }; // B bats last (home)
  const other = (s) => (s === "A" ? "B" : "A");
  const order = (t) => [...t.hitters].sort((a, b) => b.ovr - a.ovr);
  const st = {};
  for (const s of ["A", "B"]) {
    const staff = [teams[s].sp, ...teams[s].rps];
    st[s] = {
      lineup: order(teams[s]), next: 0, runs: 0, hits: 0, line: [],
      bat: new Map(teams[s].hitters.map((h) => [h.id, { id: h.id, name: h.name, ab: 0, h: 0, hr: 0, rbi: 0, r: 0, bb: 0, k: 0 }])),
      pit: new Map(staff.map((p) => [p.id, { id: p.id, name: p.name, outs: 0, h: 0, r: 0, bb: 0, k: 0 }])),
      cap: new Map(staff.map((p) => [p.id, capacity(staOf(p, p === teams[s].sp))])),
      used: new Map(staff.map((p) => [p.id, 0])),
      pitcher: teams[s].sp, gone: new Set(),
    };
  }
  const stamina = (s, p) => 1 - st[s].used.get(p.id) / st[s].cap.get(p.id);
  const bullpen = (s) => teams[s].rps.filter((p) => p !== st[s].pitcher && !st[s].gone.has(p.id));
  const autoChoice = (s) => (stamina(s, st[s].pitcher) < AUTO_PULL_AT && bullpen(s).length ? bullpen(s)[0].id : "stay");
  const events = [], halves = [], autoMade = {};
  let cur = null; // events for the half being played

  function plateAppearance(b, p) {
    const pBB = clamp(0.085 + 0.0012 * (b.r.eye - p.ctl), 0.03, 0.18);
    const pK = clamp(0.22 + 0.0022 * (p.stf - b.r.con), 0.06, 0.38);
    const pH = clamp(0.235 + 0.0032 * (b.ovr - p.ovr), 0.14, 0.4);
    const x = rnd();
    if (x < pBB) return "BB";
    if (x < pBB + pK) return "K";
    if (x < pBB + pK + pH) {
      const hr = clamp(0.11 + 0.0035 * (b.r.pow - 70) + p.tired * 0.006, 0.03, 0.3);
      const tr = clamp(0.02 + 0.0008 * (b.r.spd - 70), 0.005, 0.06);
      const y = rnd();
      if (y < hr) return "HR";
      if (y < hr + tr) return "3B";
      if (y < hr + tr + 0.2) return "2B";
      return "1B";
    }
    return "OUT";
  }

  function halfInning(off, inning) {
    const def = other(off), so = st[off], sd = st[def];
    let outs = 0, runs = 0, bases = [null, null, null];
    while (outs < 3) {
      const pc = sd.pitcher, ps = sd.pit.get(pc.id);
      const tired = fatiguePenalty(stamina(def, pc));
      const p = { ovr: pc.ovr - tired, stf: pc.r.stf - tired, ctl: pc.r.ctl - tired, tired };
      const b = so.lineup[so.next % so.lineup.length];
      so.next++;
      const bs = so.bat.get(b.id);
      const res = plateAppearance(b, p);
      sd.used.set(pc.id, sd.used.get(pc.id) + 1 + (res === "BB" || res === "1B" || res === "2B" || res === "3B" || res === "HR" ? 0.35 : 0));
      const scored = [];
      const score = (runner) => { if (runner) { scored.push(runner); so.bat.get(runner.id).r++; } };
      let verb = "";
      if (res === "BB") {
        bs.bb++; ps.bb++;
        if (bases[0] && bases[1] && bases[2]) score(bases[2]);
        bases = bases[0] ? (bases[1] ? [b, bases[0], bases[1]] : [b, bases[0], bases[2]]) : [b, bases[1], bases[2]];
        verb = "draws a bases-loaded walk";
      } else if (res === "K") {
        bs.ab++; bs.k++; ps.k++; ps.outs++; outs++;
      } else if (res === "OUT") {
        bs.ab++; ps.outs++;
        if (outs < 2 && bases[0] && rnd() < 0.12) {
          outs += 2; ps.outs++; bases = [null, bases[1], bases[2]];
          if (outs < 3 && bases[2] && rnd() < 0.5) { score(bases[2]); bases[2] = null; verb = "grounds into a double play, but a run scores"; }
        } else {
          outs++;
          if (outs < 3 && bases[2] && rnd() < 0.35) { score(bases[2]); bases[2] = null; verb = "hits a sacrifice fly"; bs.ab--; }
          else if (outs < 3 && bases[1] && !bases[2] && rnd() < 0.25) { bases = [bases[0], null, bases[1]]; }
        }
      } else {
        bs.ab++; bs.h++; ps.h++; so.hits++;
        const fast = (r) => 0.55 + 0.004 * ((r?.r?.spd ?? 70) - 70);
        if (res === "1B") {
          score(bases[2]);
          let n3 = null;
          if (bases[1]) { if (rnd() < fast(bases[1])) score(bases[1]); else n3 = bases[1]; }
          bases = [b, bases[0], n3]; verb = "singles";
        } else if (res === "2B") {
          score(bases[2]); score(bases[1]);
          let n3 = null;
          if (bases[0]) { if (rnd() < fast(bases[0]) - 0.1) score(bases[0]); else n3 = bases[0]; }
          bases = [null, b, n3]; verb = "doubles";
        } else if (res === "3B") {
          score(bases[2]); score(bases[1]); score(bases[0]);
          bases = [null, null, b]; verb = "triples";
        } else {
          score(bases[2]); score(bases[1]); score(bases[0]); score(b);
          bs.hr++; bases = [null, null, null];
          const n = scored.length;
          verb = n === 1 ? "hits a solo home run" : n === 4 ? "hits a GRAND SLAM" : `hits a ${n}-run homer`;
        }
      }
      if (scored.length) {
        bs.rbi += scored.length; ps.r += scored.length; runs += scored.length; so.runs += scored.length;
        const extra = res === "HR" ? "" : scored.length === 1 ? (scored[0] === b ? "" : ` (${scored[0].name} scores)`) : ` (${scored.length} runs score)`;
        const e = { inning, team: off, type: res === "HR" ? "hr" : "run", text: `${b.name} ${verb}${extra}`, score: { A: st.A.runs, B: st.B.runs } };
        events.push(e); cur.push(e);
      }
      if (off === "B" && inning >= 9 && so.runs > st.A.runs) { // walk-off
        const last = cur.at(-1); if (last) last.walkoff = true;
        break;
      }
    }
    so.line.push(runs);
    return runs;
  }

  const moundOf = (s) => ({ id: st[s].pitcher.id, name: st[s].pitcher.name, pct: Math.max(0, +stamina(s, st[s].pitcher).toFixed(3)) });
  function snapshotPitchers() {
    const out = {};
    for (const s of ["A", "B"]) {
      out[s] = {
        current: moundOf(s),
        bullpen: bullpen(s).map((p) => ({ id: p.id, name: p.name, ovr: p.ovr, sta: staOf(p, false), pct: +stamina(s, p).toFixed(3) })),
      };
    }
    return out;
  }

  let pending = null, done = false;
  const keptAt = new Map(); // pitcher id -> stamina when his manager chose to keep him
  for (let h = 0; ; h++) {
    const inning = (h >> 1) + 1, top = h % 2 === 0;
    if (!top && inning >= 9 && st.B.runs > st.A.runs) { st.B.line.push("X"); done = true; break; }
    if (top && inning >= 10 && st.A.runs !== st.B.runs) { done = true; break; }
    if (inning > 30) { if (rnd() < 0.5) st.A.runs++; else st.B.runs++; done = true; break; }
    const def = top ? "B" : "A", off = top ? "A" : "B";
    cur = [];
    // Bullpen call before this half (each team's first time on defense is the starter's).
    if (h >= 2 && bullpen(def).length) {
      let d = decisions[h];
      // Ask only when it matters: under 60% stamina (and, if the manager already said
      // "keep him", only after another 20% drop) or right after a 3+ run inning.
      const pc = st[def].pitcher, pct = stamina(def, pc);
      const lastAllowed = halves.filter((x) => x.off === off).at(-1)?.runs ?? 0;
      const kept = keptAt.get(pc.id);
      const matters = (pct < ASK_BELOW && (kept === undefined || pct < kept - 0.2)) || lastAllowed >= ASK_AFTER_RUNS;
      if (d === undefined) {
        if (auto[def] || autoHalf === h || !untilDecision) { d = autoChoice(def); autoMade[h] = d; }
        else if (!matters) { d = "stay"; autoMade[h] = d; } // nothing to decide yet: keep playing
        else { pending = { half: h, seat: def, inning, top }; break; }
      }
      if (d === "stay" && matters) keptAt.set(pc.id, pct);
      if (d !== "stay") {
        const rp = bullpen(def).find((p) => p.id === Number(d));
        if (rp) {
          st[def].gone.add(st[def].pitcher.id);
          const leaving = st[def].pitcher;
          st[def].pitcher = rp;
          const e = { inning, team: def, type: "change", text: `${rp.name} relieves ${leaving.name} (${Math.max(0, Math.round(stamina(def, leaving) * 100))}% stamina left)` };
          events.push(e); cur.push(e);
        }
      }
    }
    const runs = halfInning(off, inning);
    halves.push({ h, inning, top, off, runs, events: cur, mound: moundOf(def) });
  }

  const box = {};
  for (const s of ["A", "B"]) {
    box[s] = {
      hitters: st[s].lineup.map((x) => st[s].bat.get(x.id)),
      pitchers: [...st[s].pit.values()].filter((p) => p.outs || p.h || p.r || p.bb || p.k)
        .map((p) => ({ ...p, ip: `${Math.floor(p.outs / 3)}.${p.outs % 3}` })),
    };
  }
  const state = {
    done, pending, halves, autoMade,
    runs: { A: st.A.runs, B: st.B.runs }, hits: { A: st.A.hits, B: st.B.hits },
    pitchers: snapshotPitchers(),
  };
  if (!done) return state;

  const winner = st.A.runs > st.B.runs ? "A" : "B";
  const cands = [
    ...box[winner].hitters.map((x) => ({ id: x.id, name: x.name, score: x.h + 2 * x.hr + x.rbi + 0.5 * x.r + 0.3 * x.bb,
      line: `${x.h}-for-${x.ab}${x.hr ? `, ${x.hr} HR` : ""}${x.rbi ? `, ${x.rbi} RBI` : ""}${x.bb ? `, ${x.bb} BB` : ""}` })),
    ...box[winner].pitchers.map((p) => ({ id: p.id, name: p.name, score: (p.outs / 3) * 0.75 + 0.35 * p.k - 0.9 * p.r,
      line: `${p.ip} IP, ${p.h} H, ${p.r} R, ${p.k} K` })),
  ].sort((a, b) => b.score - a.score);
  state.result = {
    seed, winner, runs: state.runs, hits: state.hits,
    innings: { A: st.A.line, B: st.B.line }, events, box,
    mvp: { ...cands[0], seat: winner },
    teamOvr: { A: teamOverall(teamA), B: teamOverall(teamB) },
  };
  return state;
}
