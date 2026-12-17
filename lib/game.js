// Battle rooms: create/join, the draft, and finishing with a simulation.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID, randomInt } from "node:crypto";
import { cmd, pipeline, withLock } from "./store.js";
import { simulate, teamOverall } from "./sim.js";

export const SLOTS = [
  { key: "C", fit: "C", label: "C" },
  { key: "IF1", fit: "IF", label: "IF" },
  { key: "IF2", fit: "IF", label: "IF" },
  { key: "OF1", fit: "OF", label: "OF" },
  { key: "OF2", fit: "OF", label: "OF" },
  { key: "SP", fit: "SP", label: "SP" },
  { key: "RP1", fit: "RP", label: "RP" },
  { key: "RP2", fit: "RP", label: "RP" },
];
export const GAME_VERSION = 2;     // bump when room data changes shape; clients reload on mismatch
export const DECISION_SECS = 8;    // time to make a bullpen call
const ANIM_MS_PER_HALF = 750;      // matches the client's half-inning animation
const OFFER_SIZE = 6;
const TOTAL_PICKS = SLOTS.length * 2;
const ROOM_TTL = 60 * 60 * 24 * 3; // rooms expire after 3 days
const TIMERS = [0, 30, 45, 60, 90];

// Base ratings come from data/battle-players.json (npm run rate). Admin edits
// live in the database (hash "admin:ratings") and are layered on top. They are
// re-read at most every 30 seconds per server instance.
let base, current, loadedAt = 0;
function baseData() {
  if (!base) {
    const data = JSON.parse(readFileSync(join(process.cwd(), "data", "battle-players.json"), "utf8"));
    base = { meta: data.meta, list: data.players };
  }
  return base;
}
export function applyOverrides(list, overrides) {
  const out = list.map((p) => {
    const o = overrides[p.id];
    if (!o) return p;
    return { ...p, ovr: o.ovr ?? p.ovr, r: { ...p.r, ...(o.r || {}) }, off: !!o.off, edited: true };
  });
  return { list: out.filter((p) => !p.off), all: out, byId: new Map(out.map((p) => [p.id, p])) };
}
export async function loadOverrides() {
  const flat = (await cmd("HGETALL", "admin:ratings")) || [];
  const o = {};
  for (let i = 0; i < flat.length; i += 2) { try { o[flat[i]] = JSON.parse(flat[i + 1]); } catch { /* skip bad entry */ } }
  return o;
}
export async function refreshPool(force = false) {
  if (!force && current && Date.now() - loadedAt < 30000) return current;
  current = { meta: baseData().meta, ...applyOverrides(baseData().list, await loadOverrides()) };
  loadedAt = Date.now();
  return current;
}
export function playerPool() {
  if (!current) current = { meta: baseData().meta, ...applyOverrides(baseData().list, {}) };
  return current;
}
export function basePlayers() { return baseData().list; }

export const cleanName = (s, fallback) => {
  const t = String(s ?? "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 20);
  return t || fallback;
};
const other = (s) => (s === "A" ? "B" : "A");
const emptyRoster = () => Object.fromEntries(SLOTS.map((s) => [s.key, null]));

// ---------- storage ----------
const roomKey = (code) => `room:${code}`;
export async function loadRoom(code) {
  const raw = await cmd("GET", roomKey(code));
  return raw ? upgradeRoom(JSON.parse(raw)) : null;
}
// Battles started on an older version (one RP slot) keep working: the old RP
// becomes RP1, missing slots are opened, and a stale group of 6 is re-dealt.
function upgradeRoom(room) {
  for (const seat of ["A", "B"]) {
    const r = room.rosters?.[seat];
    if (!r) continue;
    if ("RP" in r) { if (!r.RP1) r.RP1 = r.RP; delete r.RP; }
    for (const s of SLOTS) if (!(s.key in r)) r[s.key] = null;
  }
  if (room.status === "drafting" && room.turn) {
    const { byId } = playerPool();
    const need = openFits(room, room.turn);
    const fits = (id) => byId.get(id)?.fits.some((f) => need.has(f));
    if (!room.offer?.length || !room.offer.every(fits)) deal(room);
  }
  return room;
}
async function saveRoom(room) {
  room.v = (room.v || 0) + 1;
  await cmd("SET", roomKey(room.code), JSON.stringify(room), "EX", ROOM_TTL);
}
async function newCode() {
  const A = "ABCDEFGHJKMNPQRSTUVWXYZ";
  for (let i = 0; i < 20; i++) {
    const code = Array.from({ length: 4 }, () => A[randomInt(A.length)]).join("");
    if (!(await cmd("GET", roomKey(code)))) return code;
  }
  throw new Error("Couldn't make a room code, try again");
}

// ---------- draft ----------
function openFits(room, seat) {
  return new Set(SLOTS.filter((s) => !room.rosters[seat][s.key]).map((s) => s.fit));
}
function deal(room) {
  const { list } = playerPool();
  const taken = new Set(room.taken);
  const need = openFits(room, room.turn);
  const cands = list.filter((p) => !taken.has(p.id) && p.fits.some((f) => need.has(f)));
  for (let i = cands.length - 1; i > 0; i--) { const j = randomInt(i + 1); [cands[i], cands[j]] = [cands[j], cands[i]]; }
  room.offer = cands.slice(0, OFFER_SIZE).map((p) => p.id);
  room.deadline = room.settings.timer ? Date.now() + room.settings.timer * 1000 : null;
  room.botAt = isBot(room, room.turn) ? Date.now() + botDelay() : null;
}
function applyPick(room, seat, playerId, auto = false) {
  const p = playerPool().byId.get(playerId);
  if (!p || !room.offer.includes(playerId)) throw Object.assign(new Error("That player isn't in this group of 6"), { status: 400 });
  const slot = SLOTS.find((s) => !room.rosters[seat][s.key] && p.fits.includes(s.fit));
  if (!slot) throw Object.assign(new Error("No open roster spot fits that player"), { status: 400 });
  room.rosters[seat][slot.key] = playerId;
  room.taken.push(playerId);
  room.picks.push({ n: room.picks.length + 1, seat, id: playerId, slot: slot.key, auto });
  if (room.picks.length >= TOTAL_PICKS) return finish(room);
  room.turn = other(seat);
  deal(room);
}
function teamOf(room, seat) {
  const { byId } = playerPool();
  const r = room.rosters[seat];
  return {
    name: room.seats[seat].team,
    hitters: ["C", "IF1", "IF2", "OF1", "OF2"].map((k) => byId.get(r[k])),
    sp: byId.get(r.SP), rps: [byId.get(r.RP1), byId.get(r.RP2)],
  };
}
// Draft done: the game starts. It is re-simulated from the seed + the calls made
// so far, and stops at the next half-inning where a manager has a bullpen call.
function finish(room) {
  room.status = "playing";
  room.offer = [];
  room.deadline = null;
  room.game = { seed: randomInt(1, 2 ** 31), decisions: {}, auto: { A: isBot(room, "A"), B: isBot(room, "B") }, pending: null, deadline: null, shown: 0 };
  advance(room);
}
function gameState(room, extra = {}) {
  const g = room.game;
  return simulate(teamOf(room, "A"), teamOf(room, "B"), g.seed, { decisions: g.decisions, auto: g.auto, untilDecision: true, ...extra });
}
function advance(room, extra = {}) {
  const g = room.game;
  const s = gameState(room, extra);
  Object.assign(g.decisions, s.autoMade); // lock in any automatic calls
  if (s.done) {
    room.status = "done";
    room.result = s.result;
    g.pending = null; g.deadline = null;
    room.finishedAt = Date.now();
    return s;
  }
  // Give the clients time to play out the new half-innings before the clock starts.
  const fresh = s.halves.length - (g.shown || 0);
  g.shown = s.halves.length;
  g.pending = s.pending;
  g.deadline = Date.now() + Math.max(0, fresh) * ANIM_MS_PER_HALF + 1000 + DECISION_SECS * 1000;
  return s;
}

// ---------- actions ----------
// ---------- bot opponent ----------
export const BOTS = {
  rookie: { name: "Rookie Bot", team: "Rookie Ball Bots" },
  pro: { name: "Pro Bot", team: "Farm Bots" },
  allstar: { name: "All-Star Bot", team: "All-Star Bots" },
};
const isBot = (room, seat) => !!room.seats[seat]?.bot;
// The bot "thinks" for a moment so the human can see its turn.
const botDelay = () => 1200 + randomInt(1000);
function botChoice(room, seat) {
  const { byId } = playerPool();
  const offer = room.offer.map((id) => byId.get(id)).filter(Boolean);
  const level = room.seats[seat].bot;
  if (level === "rookie") return offer[randomInt(offer.length)].id;              // grabs anyone
  // Pro scouts with some error; All-Star sees true ratings.
  const noise = level === "pro" ? 22 : 0;
  const score = (p) => p.ovr + (noise ? (randomInt(2 * noise * 10 + 1) / 10 - noise) : 0);
  return offer.map((p) => [score(p), p]).sort((a, b) => b[0] - a[0])[0][1].id;
}

export async function createRoom({ name, team, timer, hide, bot }) {
  await refreshPool();
  const code = await newCode();
  const token = randomUUID();
  const n = cleanName(name, "Manager");
  const room = {
    code, created: Date.now(), status: "waiting",
    settings: { timer: TIMERS.includes(Number(timer)) ? Number(timer) : 60, hide: hide !== false },
    seats: { A: { name: n, team: cleanName(team, `${n}'s Club`), token }, B: null },
    first: null, turn: null, rosters: { A: emptyRoster(), B: emptyRoster() },
    taken: [], offer: [], picks: [], deadline: null, result: null, rematch: null, recorded: false,
  };
  if (bot && BOTS[bot]) {
    room.seats.B = { ...BOTS[bot], token: randomUUID(), bot };
    startDraft(room, randomInt(2) ? "A" : "B");
  }
  await saveRoom(room);
  return { code, seat: "A", token };
}

function startDraft(room, first) {
  room.status = "drafting";
  room.first = first;
  room.turn = first;
  deal(room);
}

export async function joinRoom(code, { name, team }) {
  await refreshPool();
  return withLock(code, async () => {
    const room = await loadRoom(code);
    if (!room) throw Object.assign(new Error("No battle with that code"), { status: 404 });
    if (room.seats.B) throw Object.assign(new Error("That battle already has two managers"), { status: 409 });
    const token = randomUUID();
    const n = cleanName(name, "Manager");
    room.seats.B = { name: n, team: cleanName(team, `${n}'s Club`), token };
    startDraft(room, randomInt(2) ? "A" : "B"); // coin flip for first pick
    await saveRoom(room);
    return { code, seat: "B", token };
  });
}

export function seatFor(room, token) {
  if (!token) return null;
  for (const s of ["A", "B"]) if (room.seats[s]?.token === token) return s;
  return null;
}

export async function pick(code, token, playerId) {
  await refreshPool();
  return withLock(code, async () => {
    const room = await loadRoom(code);
    if (!room) throw Object.assign(new Error("Battle not found"), { status: 404 });
    if (room.status !== "drafting") throw Object.assign(new Error("The draft isn't running"), { status: 409 });
    const seat = seatFor(room, token);
    if (!seat) throw Object.assign(new Error("You're not in this battle"), { status: 403 });
    if (room.turn !== seat) throw Object.assign(new Error("It's not your pick"), { status: 409 });
    applyPick(room, seat, Number(playerId));
    await saveRoom(room);
    if (room.status === "done") await recordResult(room);
    return room;
  });
}

// When a clock runs out: in the draft the server picks a random player from the 6;
// in the game it makes the bullpen call the auto-manager would make.
const expired = (room) =>
  (room.status === "drafting" && room.botAt && Date.now() > room.botAt) ||
  (room.status === "drafting" && room.deadline && Date.now() > room.deadline + 1500) ||
  (room.status === "playing" && room.game?.pending && room.game.deadline && Date.now() > room.game.deadline + 1500);
export async function autoPickIfExpired(room) {
  await refreshPool();
  if (!expired(room)) return room;
  return withLock(room.code, async () => {
    const fresh = await loadRoom(room.code);
    if (!expired(fresh)) return fresh;
    if (fresh.status === "drafting" && isBot(fresh, fresh.turn)) applyPick(fresh, fresh.turn, botChoice(fresh, fresh.turn));
    else if (fresh.status === "drafting") applyPick(fresh, fresh.turn, fresh.offer[randomInt(fresh.offer.length)], true);
    else advance(fresh, { autoHalf: fresh.game.pending.half });
    await saveRoom(fresh);
    if (fresh.status === "done") await recordResult(fresh);
    return fresh;
  });
}

// A manager's bullpen call: "stay" or the id of a reliever to bring in.
export async function decide(code, token, choice) {
  await refreshPool();
  return withLock(code, async () => {
    const room = await loadRoom(code);
    if (!room) throw Object.assign(new Error("Battle not found"), { status: 404 });
    if (room.status !== "playing" || !room.game.pending) throw Object.assign(new Error("No call to make right now"), { status: 409 });
    const seat = seatFor(room, token);
    if (!seat) throw Object.assign(new Error("You're not in this battle"), { status: 403 });
    if (room.game.pending.seat !== seat) throw Object.assign(new Error("It's not your call"), { status: 409 });
    const s = gameState(room);
    const ok = choice === "stay" || s.pitchers[seat].bullpen.some((p) => p.id === Number(choice));
    if (!ok) throw Object.assign(new Error("That pitcher isn't available"), { status: 400 });
    room.game.decisions[room.game.pending.half] = choice === "stay" ? "stay" : Number(choice);
    advance(room);
    await saveRoom(room);
    if (room.status === "done") await recordResult(room);
    return room;
  });
}

// Let the computer make this manager's bullpen calls for the rest of the game.
export async function setAuto(code, token, on) {
  await refreshPool();
  return withLock(code, async () => {
    const room = await loadRoom(code);
    if (!room) throw Object.assign(new Error("Battle not found"), { status: 404 });
    const seat = seatFor(room, token);
    if (!seat) throw Object.assign(new Error("You're not in this battle"), { status: 403 });
    if (room.status !== "playing") return room;
    room.game.auto[seat] = !!on;
    if (on && room.game.pending?.seat === seat) advance(room);
    await saveRoom(room);
    if (room.status === "done") await recordResult(room);
    return room;
  });
}

export async function rematch(code, token) {
  await refreshPool();
  return withLock(code, async () => {
    const room = await loadRoom(code);
    if (!room) throw Object.assign(new Error("Battle not found"), { status: 404 });
    if (!seatFor(room, token)) throw Object.assign(new Error("You're not in this battle"), { status: 403 });
    if (room.rematch) return { code: room.rematch };
    if (room.status !== "done") throw Object.assign(new Error("Finish this battle first"), { status: 409 });
    const next = {
      ...room, code: await newCode(), created: Date.now(), v: 0,
      rosters: { A: emptyRoster(), B: emptyRoster() }, taken: [], offer: [], picks: [],
      result: null, game: null, rematch: null, recorded: false, finishedAt: null, prev: room.code,
    };
    startDraft(next, other(room.first)); // the other manager picks first this time
    await saveRoom(next);
    room.rematch = next.code;
    await saveRoom(room);
    return { code: next.code };
  });
}

// ---------- leaderboard ----------
const mKey = (name) => `lb:m:${name.toLowerCase()}`;
async function recordResult(room) {
  if (room.recorded || !room.result) return;
  const { A, B } = room.seats;
  room.recorded = true;
  await saveRoom(room);
  if (A.name.toLowerCase() === B.name.toLowerCase()) return; // playing yourself doesn't count
  if (A.bot || B.bot) return;                                // bot games don't count
  const r = room.result;
  const cmds = [];
  for (const s of ["A", "B"]) {
    const me = room.seats[s], won = r.winner === s, o = other(s);
    const k = mKey(me.name);
    cmds.push(["HSET", k, "name", me.name]);
    cmds.push(["HINCRBY", k, won ? "w" : "l", 1]);
    cmds.push(["HINCRBY", k, "rs", r.runs[s]]);
    cmds.push(["HINCRBY", k, "ra", r.runs[o]]);
    cmds.push(["ZINCRBY", "lb:wins", won ? 1 : 0, me.name.toLowerCase()]);
  }
  cmds.push(["LPUSH", "lb:recent", JSON.stringify({
    at: Date.now(), code: room.code, winner: r.winner,
    A: { name: A.name, team: A.team, runs: r.runs.A, ovr: r.teamOvr.A },
    B: { name: B.name, team: B.team, runs: r.runs.B, ovr: r.teamOvr.B },
  })]);
  cmds.push(["LTRIM", "lb:recent", 0, 24]);
  await pipeline(cmds);
}

export async function removeManager(name) {
  const k = String(name || "").toLowerCase();
  if (!k) return 0;
  const [del] = await pipeline([["DEL", mKey(k)], ["ZREM", "lb:wins", k]]);
  return del;
}

export async function leaderboard() {
  const z = await cmd("ZREVRANGE", "lb:wins", 0, 199, "WITHSCORES");
  const keys = [];
  for (let i = 0; i < (z || []).length; i += 2) keys.push(z[i]);
  const hashes = keys.length ? await pipeline(keys.map((k) => ["HGETALL", mKey(k)])) : [];
  const leaders = hashes.map((flat) => {
    const h = {};
    for (let i = 0; i < (flat || []).length; i += 2) h[flat[i]] = flat[i + 1];
    const w = +h.w || 0, l = +h.l || 0;
    return { name: h.name, w, l, g: w + l, rs: +h.rs || 0, ra: +h.ra || 0 };
  }).filter((x) => x.name && x.g)
    .sort((a, b) => b.w - a.w || b.w / b.g - a.w / a.g || (b.rs - b.ra) - (a.rs - a.ra))
    .slice(0, 50);
  const recent = ((await cmd("LRANGE", "lb:recent", 0, 14)) || []).map((s) => JSON.parse(s));
  return { leaders, recent };
}

// ---------- what a client is allowed to see ----------
function liveView(room) {
  const s = gameState(room);
  const g = room.game;
  return {
    halves: s.halves, runs: s.runs, hits: s.hits, pitchers: s.pitchers,
    pending: g.pending, deadline: g.deadline, auto: g.auto, decisionSecs: DECISION_SECS,
    teamOvr: { A: teamOverall(teamOf(room, "A")), B: teamOverall(teamOf(room, "B")) },
  };
}

export function view(room, token) {
  const { byId } = playerPool();
  const you = seatFor(room, token);
  const hide = room.settings.hide && (room.status === "drafting" || room.status === "waiting");
  const card = (id) => {
    const p = byId.get(id);
    if (!p) return null;
    const { off, edited, ...pub } = p;
    if (!hide) return pub;
    const { ovr, r, ...rest } = pub;
    return rest;
  };
  const roster = (seat) => Object.fromEntries(SLOTS.map((s) => [s.key, room.rosters[seat][s.key] ? card(room.rosters[seat][s.key]) : null]));
  return {
    code: room.code, v: room.v, ver: GAME_VERSION, status: room.status, settings: room.settings, you,
    seats: Object.fromEntries(["A", "B"].map((s) => [s, room.seats[s] ? { name: room.seats[s].name, team: room.seats[s].team, bot: room.seats[s].bot || null } : null])),
    slots: SLOTS, first: room.first, turn: room.turn, pickNo: room.picks.length, totalPicks: TOTAL_PICKS,
    deadline: room.deadline, now: Date.now(),
    rosters: { A: roster("A"), B: roster("B") },
    offer: room.offer.map(card),
    lastPick: room.picks.at(-1) ? { ...room.picks.at(-1), player: card(room.picks.at(-1).id) } : null,
    result: room.result, rematch: room.rematch,
    game: room.status === "playing" ? liveView(room) : null,
  };
}
