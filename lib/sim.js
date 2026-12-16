// Game simulation: plate appearance by plate appearance, driven by the
// prospects' ratings. The same seed always produces the same game.
//
// Team shape: { name, hitters: [card x5], sp: card, rp: card }
// Card ratings: ovr (45–97); hitters r.con/pow/eye/spd, pitchers r.stf/ctl/prv (40–99).
import { mulberry32 } from "./rng.js";

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const SP_INNINGS = 6;

export function teamOverall(team) {
  const all = [...team.hitters, team.sp, team.rp];
  return Math.round(all.reduce((t, c) => t + c.ovr, 0) / all.length);
}

export function simulate(teamA, teamB, seed) {
  const rnd = mulberry32(seed);
  const teams = { A: teamA, B: teamB }; // B bats last (home)
  const order = (t) => [...t.hitters].sort((a, b) => b.ovr - a.ovr); // best hitters bat first
  const state = {};
  for (const s of ["A", "B"]) {
    state[s] = {
      lineup: order(teams[s]), next: 0, runs: 0, hits: 0, line: [],
      bat: new Map(teams[s].hitters.map((h) => [h.id, { id: h.id, name: h.name, ab: 0, h: 0, hr: 0, rbi: 0, r: 0, bb: 0, k: 0 }])),
      pit: new Map([teams[s].sp, teams[s].rp].map((p) => [p.id, { id: p.id, name: p.name, outs: 0, h: 0, r: 0, bb: 0, k: 0 }])),
      pitcher: teams[s].sp, pulled: false, rpInnings: 0,
    };
  }
  const events = [];
  const other = (s) => (s === "A" ? "B" : "A");

  function effectivePitcher(def, inning) {
    const st = state[def];
    // Starter goes 6 innings unless he's getting hit hard.
    if (st.pitcher === teams[def].sp && (inning > SP_INNINGS || st.pit.get(teams[def].sp.id).r >= 6)) {
      st.pitcher = teams[def].rp;
      events.push({ inning, team: def, type: "change", text: `${teams[def].rp.name} comes in from the bullpen` });
    }
    const p = st.pitcher;
    // Relievers tire after 3 innings.
    const tired = p === teams[def].rp ? Math.max(0, st.rpInnings - 3) * 4 : 0;
    return { card: p, ovr: p.ovr - tired, stf: p.r.stf - tired, ctl: p.r.ctl - tired };
  }

  function plateAppearance(b, p) {
    const pBB = clamp(0.085 + 0.0012 * (b.r.eye - p.ctl), 0.03, 0.16);
    const pK = clamp(0.22 + 0.0022 * (p.stf - b.r.con), 0.08, 0.38);
    const pH = clamp(0.235 + 0.0032 * (b.ovr - p.ovr), 0.14, 0.36);
    const x = rnd();
    if (x < pBB) return "BB";
    if (x < pBB + pK) return "K";
    if (x < pBB + pK + pH) {
      const hr = clamp(0.11 + 0.0035 * (b.r.pow - 70), 0.03, 0.26);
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
    const def = other(off);
    const so = state[off], sd = state[def];
    let outs = 0, runs = 0;
    let bases = [null, null, null]; // runners (cards) on 1st, 2nd, 3rd
    const walkoffPossible = off === "B" && inning >= 9;
    while (outs < 3) {
      const p = effectivePitcher(def, inning);
      const ps = sd.pit.get(p.card.id);
      const b = so.lineup[so.next % so.lineup.length];
      so.next++;
      const bs = so.bat.get(b.id);
      const res = plateAppearance(b, p);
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
        if (outs < 2 && bases[0] && rnd() < 0.12) { // double play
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
          bases = [b, bases[0], n3];
          verb = "singles";
        } else if (res === "2B") {
          score(bases[2]); score(bases[1]);
          let n3 = null;
          if (bases[0]) { if (rnd() < fast(bases[0]) - 0.1) score(bases[0]); else n3 = bases[0]; }
          bases = [null, b, n3];
          verb = "doubles";
        } else if (res === "3B") {
          score(bases[2]); score(bases[1]); score(bases[0]);
          bases = [null, null, b];
          verb = "triples";
        } else {
          score(bases[2]); score(bases[1]); score(bases[0]); score(b);
          bs.hr++;
          bases = [null, null, null];
          const n = scored.length;
          verb = n === 1 ? "hits a solo home run" : n === 4 ? "hits a GRAND SLAM" : `hits a ${n}-run homer`;
        }
      }
      if (scored.length) {
        bs.rbi += scored.length;
        ps.r += scored.length;
        runs += scored.length;
        so.runs += scored.length;
        const extra = res === "HR" ? "" : scored.length === 1 ? ` (${scored[0] === b ? "" : scored[0].name + " scores"})` : ` (${scored.length} runs score)`;
        events.push({
          inning, team: off, type: res === "HR" ? "hr" : "run",
          text: `${b.name} ${verb}${extra.replace(" ()", "")}`,
          score: { A: state.A.runs, B: state.B.runs },
        });
      }
      if (walkoffPossible && so.runs > state.A.runs) break; // walk-off
    }
    if (sd.pitcher === teams[def].rp) sd.rpInnings++;
    so.line.push(runs);
    return runs;
  }

  let inning = 1;
  for (;; inning++) {
    halfInning("A", inning);
    if (inning >= 9 && state.B.runs > state.A.runs) { state.B.line.push("X"); break; }
    halfInning("B", inning);
    if (inning >= 9 && state.A.runs !== state.B.runs) break;
    if (inning >= 30) { // practically never: settle it
      if (rnd() < 0.5) state.A.runs++; else state.B.runs++;
      break;
    }
  }
  const winner = state.A.runs > state.B.runs ? "A" : "B";
  if (inning >= 9 && winner === "B" && state.B.line.at(-1) !== "X" && state.B.line.length === state.A.line.length) {
    const last = events.filter((e) => e.team === "B").at(-1);
    if (last && last.inning === inning && inning >= 9) last.walkoff = true;
  }

  const box = {};
  for (const s of ["A", "B"]) {
    box[s] = {
      hitters: state[s].lineup.map((h) => state[s].bat.get(h.id)),
      pitchers: [...state[s].pit.values()].filter((p) => p.outs || p.h || p.r || p.bb || p.k)
        .map((p) => ({ ...p, ip: `${Math.floor(p.outs / 3)}.${p.outs % 3}` })),
    };
  }
  // MVP from the winning side.
  const cands = [
    ...box[winner].hitters.map((h) => ({ id: h.id, name: h.name, score: h.h + 2 * h.hr + h.rbi + 0.5 * h.r + 0.3 * h.bb,
      line: `${h.h}-for-${h.ab}${h.hr ? `, ${h.hr} HR` : ""}${h.rbi ? `, ${h.rbi} RBI` : ""}${h.bb ? `, ${h.bb} BB` : ""}` })),
    ...box[winner].pitchers.map((p) => ({ id: p.id, name: p.name, score: (p.outs / 3) * 0.75 + 0.35 * p.k - 0.9 * p.r,
      line: `${p.ip} IP, ${p.h} H, ${p.r} R, ${p.k} K` })),
  ].sort((a, b) => b.score - a.score);

  return {
    seed, winner,
    runs: { A: state.A.runs, B: state.B.runs },
    hits: { A: state.A.hits, B: state.B.hits },
    innings: { A: state.A.line, B: state.B.line },
    events, box,
    mvp: { ...cands[0], seat: winner },
    teamOvr: { A: teamOverall(teamA), B: teamOverall(teamB) },
  };
}
