// Prospect Battle client: home, waiting room, draft, results, leaderboard.
const CLIENT_VERSION = 2; // must match GAME_VERSION in lib/game.js

// Per-deployment links (project-abc123xyz-team.vercel.app) are frozen old copies
// of the site that share the live database. Always send players to the main address.
{
  const m = !location.hostname.includes("-git-") && location.hostname.match(/^(.+)-[a-z0-9]{9}-[a-z0-9-]*projects\.vercel\.app$/);
  if (m) location.replace(`https://${m[1]}.vercel.app${location.pathname}${location.search}`);
}
const $ = (s) => document.querySelector(s);
const app = $("#app");
// Saved settings and battle seats. If the browser blocks storage, keep them in
// memory so the game still works (they just won't survive a page reload).
const memStore = new Map();
const store = {
  get(k, d = null) {
    try { const v = localStorage.getItem(k); if (v !== null) return JSON.parse(v); } catch { /* blocked */ }
    return memStore.has(k) ? memStore.get(k) : d;
  },
  set(k, v) { memStore.set(k, v); try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* blocked: memory only */ } },
};
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === false || v == null) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) e.append(k.nodeType ? k : String(k));
  return e;
}
let toastTimer;
function toast(msg, ms = 2600) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), ms);
}
async function api(path, body) {
  const res = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  let data = {};
  try { data = await res.json(); } catch { /* not json */ }
  if (data.setup) { const b = $("#setupBanner"); b.textContent = data.error; b.classList.remove("hidden"); }
  if (!res.ok) throw Object.assign(new Error(data.error || `Error ${res.status}`), { status: res.status });
  return data;
}
const other = (s) => (s === "A" ? "B" : "A");
const SLOT_LABEL = { C: "C", IF1: "IF", IF2: "IF", OF1: "OF", OF2: "OF", SP: "SP", RP: "RP", RP1: "RP", RP2: "RP" };
const pageUrl = (code) => `${location.origin}${location.pathname}${code ? `?room=${code}` : ""}`;

// ---------- routing ----------
let code = null, token = null, room = null, pollTimer = null, clockTimer = null, offset = 0;
let rendered = { key: null }, lastToastPick = 0;

function stopPolling() { clearTimeout(pollTimer); clearInterval(clockTimer); pollTimer = clockTimer = null; }
function go(newCode) {
  stopPolling();
  history.pushState(null, "", newCode ? `?room=${newCode}` : location.pathname);
  route();
}
window.addEventListener("popstate", () => { stopPolling(); route(); });

function route() {
  room = null; rendered = { key: null };
  code = (new URLSearchParams(location.search).get("room") || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4) || null;
  token = code ? store.get(`pb-token-${code}`) : null;
  if (code && token) enterRoom();
  else renderHome({ joinCode: code });
}

// ---------- home ----------
function renderHome({ joinCode } = {}) {
  stopPolling();
  const name = el("input", { id: "name", maxlength: 20, placeholder: "e.g. Tyler", value: store.get("pb-name", "") });
  const team = el("input", { id: "team", maxlength: 20, placeholder: "optional", value: store.get("pb-team", "") });
  const timer = el("select", {}, [["60", "60 seconds"], ["45", "45 seconds"], ["30", "30 seconds"], ["90", "90 seconds"], ["0", "No clock"]]
    .map(([v, t]) => el("option", { value: v, selected: String(store.get("pb-timer", "60")) === v }, t)));
  const hide = el("input", { type: "checkbox", checked: store.get("pb-hide", true) });
  const joinInput = el("input", { class: "codeInput", maxlength: 4, placeholder: "CODE", value: joinCode || "", autocapitalize: "characters" });
  const err = el("p", { class: "err" });
  const needName = () => {
    const n = name.value.trim();
    if (!n) { err.textContent = "Enter your manager name first. It's how you show up on the leaderboard."; name.focus(); return null; }
    store.set("pb-name", n); store.set("pb-team", team.value.trim());
    return n;
  };
  const createBtn = el("button", { class: "primary big", onclick: async () => {
    const n = needName(); if (!n) return;
    createBtn.disabled = true; err.textContent = "";
    store.set("pb-timer", timer.value); store.set("pb-hide", hide.checked);
    try {
      const r = await api("/api/room", { action: "create", name: n, team: team.value, timer: Number(timer.value), hide: hide.checked });
      store.set(`pb-token-${r.code}`, r.token);
      go(r.code);
    } catch (e) { err.textContent = e.message; createBtn.disabled = false; }
  } }, "Create battle");
  const joinBtn = el("button", { class: "dark big", onclick: async () => {
    const n = needName(); if (!n) return;
    const c = joinInput.value.toUpperCase().replace(/[^A-Z]/g, "");
    if (c.length !== 4) { err.textContent = "Battle codes are 4 letters."; joinInput.focus(); return; }
    joinBtn.disabled = true; err.textContent = "";
    try {
      const r = await api("/api/room", { action: "join", code: c, name: n, team: team.value });
      store.set(`pb-token-${r.code}`, r.token);
      go(r.code);
    } catch (e) { err.textContent = e.message; joinBtn.disabled = false; }
  } }, "Join battle");

  let botLevel = store.get("pb-bot", "pro");
  const levels = [["rookie", "Rookie", "Drafts at random"], ["pro", "Pro", "Scouts like a person"], ["allstar", "All-Star", "Always takes the best"]];
  const levelBtns = levels.map(([v, t, d]) => el("button", { class: `lvl ${v === botLevel ? "on" : ""}`, type: "button", onclick: (ev) => {
    botLevel = v; store.set("pb-bot", v);
    ev.currentTarget.parentElement.querySelectorAll(".lvl").forEach((b) => b.classList.remove("on"));
    ev.currentTarget.classList.add("on");
  } }, el("b", {}, t), el("span", {}, d)));
  const botBtn = el("button", { class: "dark big", onclick: async () => {
    const n = needName(); if (!n) return;
    botBtn.disabled = true; err.textContent = "";
    store.set("pb-timer", timer.value); store.set("pb-hide", hide.checked);
    try {
      const r = await api("/api/room", { action: "create", name: n, team: team.value, timer: Number(timer.value), hide: hide.checked, bot: botLevel });
      store.set(`pb-token-${r.code}`, r.token);
      go(r.code);
    } catch (e) { err.textContent = e.message; botBtn.disabled = false; }
  } }, "Play the Bot");
  const botPanel = joinCode ? null : el("div", { class: "panel stack", style: "margin-top:14px" },
    el("h2", {}, "Play the Bot"),
    el("p", { class: "muted", style: "margin:0;font-size:14px" }, "No opponent handy? Draft and play against the computer. Uses your pick clock and ratings settings above. Bot games don't count on the leaderboard."),
    el("div", { class: "lvls" }, levelBtns), botBtn);
  const lbBox = el("div", {}, el("p", { class: "empty" }, "Loading leaderboard…"));
  app.replaceChildren(
    el("div", { class: "hero" },
      el("h2", {}, joinCode ? `Join battle ${joinCode}` : "Draft your farm. Win the sim."),
      el("p", {}, "Two managers take turns drafting Cardinals prospects from 2024–2026. The sim decides who wins.")),
    el("div", { class: "grid2" },
      el("div", { class: "panel stack" },
        el("h2", {}, "Your manager"),
        el("label", { class: "field" }, "Manager name", name),
        el("label", { class: "field" }, "Team name", team),
        joinCode ? null : el("div", { class: "stack" },
          el("label", { class: "field" }, "Pick clock", timer),
          el("label", { class: "check" }, hide, "Hide ratings until the game (draft on scouting info)")),
        joinCode ? null : createBtn,
        err),
      el("div", { class: "panel stack" },
        el("h2", {}, joinCode ? "Join" : "Got a code?"),
        el("label", { class: "field" }, "Battle code", joinInput),
        joinBtn,
        el("h2", { style: "margin-top:8px" }, "How it works"),
        el("ol", { class: "how" },
          el("li", {}, "Create a battle and send the code or link to a friend."),
          el("li", {}, "Take turns. Each pick, you see 6 random prospects and draft one."),
          el("li", {}, "Fill C, 2 IF, 2 OF, a starter and 2 relievers (8 each)."),
          el("li", {}, "Play 9 innings live. Watch your pitcher's stamina and decide when to go to the bullpen."),
          el("li", {}, "Wins and losses go on the global leaderboard.")))),
    botPanel,
    el("div", { class: "panel", style: "margin-top:14px", id: "leaderboard" }, el("h2", {}, "Leaderboard"), lbBox),
  );
  if (joinCode) name.value ? joinBtn.focus() : name.focus();
  loadLeaderboard(lbBox);
}

async function loadLeaderboard(box) {
  try {
    const { leaders, recent } = await api("/api/leaderboard");
    const me = (store.get("pb-name", "") || "").toLowerCase();
    const table = leaders.length
      ? el("table", { class: "lb" },
        el("thead", {}, el("tr", {}, el("th", {}, "#"), el("th", {}, "Manager"), el("th", { class: "num" }, "W"), el("th", { class: "num" }, "L"),
          el("th", { class: "num" }, "Pct"), el("th", { class: "num" }, "RS"), el("th", { class: "num" }, "RA"))),
        el("tbody", {}, leaders.map((m, i) => el("tr", { class: m.name.toLowerCase() === me ? "me" : null },
          el("td", { class: "rank" }, i + 1), el("td", {}, m.name), el("td", { class: "num" }, m.w), el("td", { class: "num" }, m.l),
          el("td", { class: "num" }, (m.w / m.g).toFixed(3).replace(/^0/, "")), el("td", { class: "num" }, m.rs), el("td", { class: "num" }, m.ra)))))
      : el("p", { class: "empty" }, "No battles yet. Be the first on the board.");
    const rec = recent.length ? el("div", {},
      el("h2", { style: "margin:18px 0 6px;font-size:17px" }, "Recent battles"),
      el("ul", { class: "recent" }, recent.map((g) => {
        const w = g[g.winner], l = g[other(g.winner)];
        return el("li", {}, el("span", {}, el("span", { class: "w" }, `${w.team} ${w.runs}`), `, ${l.team} ${l.runs}`),
          el("span", { class: "muted" }, `${w.name} def. ${l.name}`));
      }))) : null;
    box.replaceChildren(table, rec || "");
  } catch (e) {
    box.replaceChildren(el("p", { class: "empty" }, e.status === 503 ? "Leaderboard will appear once the database is connected." : "Couldn't load the leaderboard."));
  }
}

// ---------- room ----------
let pollStarted = Date.now();
async function enterRoom() {
  pollStarted = Date.now();
  app.replaceChildren(el("p", { class: "loading" }, "Loading battle…"));
  clockTimer = setInterval(updateClock, 250);
  poll();
}
async function poll() {
  try {
    const t0 = Date.now();
    const data = await api(`/api/room?code=${code}&token=${encodeURIComponent(token || "")}`);
    offset = data.now - (t0 + Date.now()) / 2;
    if (data.ver && data.ver !== CLIENT_VERSION) {
      stopPolling();
      app.replaceChildren(el("div", { class: "panel waiting stack" }, el("h2", {}, "The game was just updated"),
        el("p", { class: "muted" }, "Reload to keep playing your battle."),
        el("button", { class: "primary", onclick: () => location.reload() }, "Reload")));
      return;
    }
    if (!room || data.v !== room.v) { room = data; render(); }
  } catch (e) {
    if (e.status === 404) {
      stopPolling();
      app.replaceChildren(el("div", { class: "panel waiting" }, el("h2", {}, "Battle not found"),
        el("p", { class: "muted" }, "It may have expired. Battles last 3 days."), el("button", { class: "primary", onclick: () => go(null) }, "Start a new battle")));
      return;
    }
  }
  // Poll fast only when something can change; slow down otherwise (saves free-tier database requests).
  const age = Date.now() - pollStarted;
  if (room && room.status === "done" && age > 5 * 60 * 1000) return;          // stop checking for rematch after 5 min
  if (room && room.status === "waiting" && age > 15 * 60 * 1000) {            // nobody joined in 15 min
    const p = document.querySelector(".waiting .pulse")?.parentElement;
    if (p) p.replaceChildren("Still waiting? ", el("button", { class: "ghost small", onclick: () => { pollStarted = Date.now(); poll(); } }, "Keep waiting"));
    return;
  }
  const mine = room && room.status === "drafting" && room.turn === room.you;
  const myCall = room && room.status === "playing" && room.game?.pending?.seat === room.you;
  const wait = !room ? 2000 : room.status === "done" ? 5000 : room.status === "waiting" ? 2500 : mine || myCall ? 4000 : room.status === "playing" ? 900 : 1200;
  pollTimer = setTimeout(poll, document.hidden ? wait * 3 : wait);
}

let lastStatus = null;
function render() {
  const cameFrom = lastStatus;
  lastStatus = room.status;
  if (room.status === "playing") return renderLive(cameFrom === "drafting");
  if (room.status === "waiting" && !room.you) return renderHome({ joinCode: room.code });
  if (room.status === "waiting") return renderWaiting();
  if (room.status === "drafting") return renderDraft();
  if (room.status === "playing") return renderLive();
  return renderResult();
}

function renderWaiting() {
  const link = pageUrl(room.code);
  app.replaceChildren(el("div", { class: "panel waiting stack" },
    el("h2", {}, "Send this code to your opponent"),
    el("div", { class: "bigcode" }, room.code),
    el("p", { class: "muted", style: "margin:0" }, link),
    el("div", { class: "row" },
      el("button", { class: "primary", onclick: async () => { try { await navigator.clipboard.writeText(link); toast("Link copied"); } catch { toast(link, 5000); } } }, "Copy invite link"),
      navigator.share ? el("button", { class: "dark", onclick: () => navigator.share({ title: "Prospect Battle", text: `Battle me in Cardinals Prospect Battle! Code ${room.code}`, url: link }).catch(() => {}) }, "Share") : null),
    el("p", {}, el("span", { class: "pulse" }), "Waiting for an opponent to join…"),
    el("p", { class: "muted", style: "font-size:13px;margin:0" },
      `Pick clock: ${room.settings.timer ? `${room.settings.timer}s` : "none"} · Ratings ${room.settings.hide ? "hidden until the game" : "shown during the draft"}`),
    el("button", { class: "ghost small", onclick: () => go(null) }, "Back to home")));
}

// ---------- draft ----------
function slotFor(p, seat) {
  const r = room.rosters[seat];
  return room.slots.find((s) => !r[s.key] && p.fits.includes(s.fit));
}
function subRatings(p) {
  if (!p.r) return null;
  const labels = p.role === "H" ? [["con", "CON"], ["pow", "POW"], ["eye", "EYE"], ["spd", "SPD"]] : [["stf", "STUFF"], ["ctl", "CTRL"], ["prv", "RUNS"], ["sta", "STAM"]];
  return el("div", { class: "subs" }, labels.map(([k, t]) => el("div", { class: "sub" }, el("b", {}, p.r[k]), t)));
}
function playerCard(p, { pickable, seat, onPick } = {}) {
  const slot = seat ? slotFor(p, seat) : null;
  const bio = [p.pos, p.age ? `Age ${p.age}` : null, p.bats && p.throws ? `B/T ${p.bats}/${p.throws}` : null, p.peak ? `Reached ${p.peak}` : null].filter(Boolean).join(" · ");
  const c = el(pickable ? "button" : "div", { class: `pcard ${pickable ? "pickable" : "dim"}`, type: pickable ? "button" : null, onclick: pickable ? () => onPick(p, c) : null },
    el("div", { class: "top1" },
      el("div", {}, el("div", { class: "nm" }, p.name), el("div", { class: "bio" }, bio)),
      el("div", { class: `ovr ${p.ovr ? "" : "hiddenOvr"}` }, p.ovr ?? "??", el("small", {}, "OVR"))),
    el("div", { class: "line" }, p.line),
    subRatings(p),
    el("div", { class: "top1" },
      el("div", { class: "draft" }, p.draft, p.top30 ? el("span", { class: "top30" }, ` · #${p.top30} prospect`) : null),
      slot ? el("span", { class: "slotTag" }, `→ ${slot.label}`) : null),
  );
  return c;
}
function rosterBox(seat, freshId) {
  const s = room.seats[seat];
  const you = room.you === seat;
  return el("div", { class: "roster" },
    el("h3", {}, el("span", {}, s.team), el("span", { class: "tag" }, you ? "You" : s.name)),
    room.slots.map((sl) => {
      const p = room.rosters[seat][sl.key];
      return el("div", { class: `slot ${p ? "" : "empty"} ${p && p.id === freshId ? "fresh" : ""}` },
        el("span", { class: "sl" }, sl.label),
        el("span", { class: "pn", title: p ? p.name : "" }, p ? p.name : "open"),
        el("span", { class: "so" }, p && p.ovr ? p.ovr : ""));
    }));
}
function renderDraft() {
  const mine = room.you && room.turn === room.you;
  const picker = room.seats[room.turn];
  const lp = room.lastPick;
  if (lp && lp.n !== lastToastPick && lp.seat !== room.you) {
    toast(`${room.seats[lp.seat].name} drafted ${lp.player.name} (${SLOT_LABEL[lp.slot]})${lp.auto ? ". Time ran out, so it was an auto-pick" : ""}`);
  } else if (lp && lp.n !== lastToastPick && lp.auto) {
    toast(`Time ran out. You were auto-assigned ${lp.player.name}.`);
  }
  if (lp) lastToastPick = lp.n;

  let busy = false;
  const onPick = async (p, cardEl) => {
    if (busy) return;
    busy = true;
    document.querySelectorAll(".pcard.pickable").forEach((x) => { x.disabled = true; });
    cardEl.style.borderColor = "var(--red)";
    try {
      room = await api("/api/room", { action: "pick", code, token, playerId: p.id });
      lastToastPick = room.lastPick?.n || lastToastPick;
      toast(`You drafted ${p.name}`);
      render();
    } catch (e) {
      toast(e.message);
      busy = false;
      room.v = -1; // force refresh on next poll
    }
  };
  const seats = room.you ? [room.you, other(room.you)] : ["A", "B"];
  app.replaceChildren(
    el("div", { class: `turnbar ${mine ? "mine" : ""}` },
      el("div", {},
        el("div", { class: "who" }, mine ? "Your pick" : picker.bot ? `🤖 ${picker.name} is thinking…` : room.you ? `${picker.name} is picking…` : `${picker.team} on the clock`),
        el("div", { class: "meta" }, `Pick ${room.pickNo + 1} of ${room.totalPicks} · ${mine ? `Choose one of these 6 · You need: ${[...new Set(room.slots.filter((s) => !room.rosters[room.turn][s.key]).map((s) => s.label))].join(", ")}` : "Waiting. You'll get a fresh 6 on your turn"}${room.settings.hide ? " · Ratings hidden" : ""}`)),
      el("div", { class: "clock", id: "clock" }),
      room.deadline ? el("div", { class: "timebar" }, el("div", { id: "timebar" })) : null),
    el("div", { class: "draftLayout" },
      el("div", { class: "offer" }, room.offer.map((p) => playerCard(p, { pickable: mine && !!slotFor(p, room.turn), seat: room.turn, onPick }))),
      el("div", { class: "rosters" }, seats.map((s) => rosterBox(s, lp?.id)))));
  updateClock();
}
function updateClock() {
  const c = $("#clock");
  if (!c || !room || room.status !== "drafting") return;
  if (!room.deadline) { c.textContent = ""; return; }
  const left = Math.max(0, room.deadline - (Date.now() + offset));
  const s = Math.ceil(left / 1000);
  c.textContent = `0:${String(s).padStart(2, "0")}`;
  c.classList.toggle("low", s <= 10);
  const bar = $("#timebar");
  if (bar) bar.style.width = `${(left / (room.settings.timer * 1000)) * 100}%`;
}


// ---------- live game ----------
let live = null; // { code, shown, queue, timer, els, panelKey }
const halfName = (inning, top) => `${top ? "Top" : "Bottom"} of the ${inning}${inning === 1 ? "st" : inning === 2 ? "nd" : inning === 3 ? "rd" : "th"}`;
function staminaBar(pct) {
  const p = Math.max(0, Math.min(1, pct));
  const cls = p > 0.6 ? "good" : p > 0.3 ? "mid" : "low";
  return el("div", { class: "stam" }, el("div", { class: `stamFill ${cls}`, style: `width:${Math.round(p * 100)}%` }), el("span", {}, `${Math.round(p * 100)}%`));
}
function renderLive(fromDraft = false) {
  const g = room.game;
  if (!live || live.code !== room.code) {
    if (live) clearInterval(live.timer);
    const teams = ["A", "B"];
    const els = { score: {}, mound: {} };
    const n = 9;
    els.cells = { A: [], B: [] };
    els.rh = { A: {}, B: {} };
    els.table = el("table", { class: "linescore" },
      el("thead", {}, el("tr", {}, el("th", {}, ""), Array.from({ length: n }, (_, i) => el("th", {}, i + 1)), el("th", {}, "R"), el("th", {}, "H"))),
      el("tbody", {}, teams.map((s) => el("tr", {},
        el("td", { class: "tn" }, room.seats[s].team),
        Array.from({ length: n }, () => { const td = el("td", { class: "pending" }, "–"); els.cells[s].push(td); return td; }),
        (els.rh[s].r = el("td", { class: "rh" }, "0")), (els.rh[s].h = el("td", { class: "rh" }, "0"))))));
    els.status = el("div", { class: "liveStatus" }, "Play ball!");
    els.panel = el("div", { class: "callPanel hidden" });
    els.feed = el("ul", { class: "feed" });
    const vs = el("div", { class: "vs" }, teams.map((s, i) => {
      els.score[s] = el("div", { class: "score" }, "0");
      els.mound[s] = el("div", { class: "mound" });
      const card = el("div", { class: "team" },
        el("div", { class: "tn" }, room.seats[s].team),
        el("div", { class: "mg" }, `${room.seats[s].name}${room.you === s ? " (you)" : ""}${s === "B" ? " · home" : ""} · OVR ${g.teamOvr[s]}`),
        els.score[s], els.mound[s]);
      return i === 0 ? [card, el("div", { class: "mid" }, "vs")] : card;
    }));
    app.replaceChildren(el("div", { class: "final" }, el("h2", {}, "Live"), els.status), vs,
      el("div", { class: "lsWrap" }, els.table), els.panel, els.feed);
    live = { code: room.code, shown: 0, queue: [], els, panelKey: null, totals: { A: 0, B: 0 } };
    live.timer = setInterval(stepLive, 750);
    rendered = { key: `live-${room.code}` };
    // Catch up instantly on anything that happened before this page was opened.
    const behind = fromDraft ? 0 : g.halves.length - 1;
    for (let i = 0; i < behind; i++) showLiveHalf(g.halves[i]);
  }
  for (let i = live.shown + live.queue.length; i < g.halves.length; i++) live.queue.push(g.halves[i]);
  if (!live.queue.length) updatePanel();
}
function setMound(s, m) {
  const box = live.els.mound[s];
  if (!m) return;
  box.replaceChildren(el("div", { class: "mlabel" }, "On the mound"), el("div", { class: "mname" }, m.name), staminaBar(m.pct));
}
function showLiveHalf(h) {
  const { els } = live;
  // Line score: grow the table for extra innings.
  if (h.inning > els.cells.A.length) {
    for (const s of ["A", "B"]) {
      const td = el("td", { class: "pending" }, "–");
      els.cells[s].push(td);
      els.rh[s].r.before(td);
    }
    els.table.querySelector("thead tr").insertBefore(el("th", {}, h.inning), els.table.querySelector("thead tr").children[els.cells.A.length]);
  }
  const td = els.cells[h.off][h.inning - 1];
  td.classList.remove("pending"); td.textContent = h.runs;
  live.totals[h.off] += h.runs;
  els.score[h.off].textContent = live.totals[h.off];
  els.rh[h.off].r.textContent = live.totals[h.off];
  for (const e of h.events) {
    els.feed.prepend(el("li", { class: e.type },
      el("span", { class: "inn" }, `${h.top ? "▲" : "▼"} ${h.inning}`),
      el("span", {}, e.text, e.walkoff ? " (WALK-OFF!)" : ""),
      e.score ? el("span", { class: "sc" }, `${e.score.A}–${e.score.B}`) : null));
  }
  setMound(h.top ? "B" : "A", h.mound);
  els.status.textContent = `${halfName(h.inning, h.top)}: ${h.runs} run${h.runs === 1 ? "" : "s"}`;
  live.shown++;
}
function stepLive() {
  if (!live) return;
  if (live.queue.length) { showLiveHalf(live.queue.shift()); if (!live.queue.length) updatePanel(); }
  else updatePanelClock();
}
function updatePanel() {
  const g = room?.game;
  if (!live || !g || room.status !== "playing") return;
  live.els.rh.A.h.textContent = g.hits.A; live.els.rh.B.h.textContent = g.hits.B;
  for (const s of ["A", "B"]) setMound(s, g.pitchers[s].current);
  const p = g.pending;
  const panel = live.els.panel;
  const key = p ? `${p.half}-${p.seat}-${g.auto[room.you] ? 1 : 0}` : "none";
  if (key === live.panelKey) return updatePanelClock();
  live.panelKey = key;
  if (!p) { panel.classList.add("hidden"); return; }
  panel.classList.remove("hidden");
  const mine = room.you && p.seat === room.you;
  const autoBox = room.you ? el("label", { class: "check autoBox" },
    el("input", { type: "checkbox", checked: g.auto[room.you], onchange: async (ev) => {
      try { room = await api("/api/room", { action: "auto", code, token, on: ev.target.checked }); live.panelKey = null; render(); } catch (e) { toast(e.message); }
    } }), "Let the computer manage my bullpen") : null;
  if (!mine) {
    panel.replaceChildren(el("div", { class: "callHead" },
      el("div", {}, el("b", {}, `${room.seats[p.seat].name}'s bullpen call`), el("div", { class: "muted" }, `Before the ${halfName(p.inning, p.top).toLowerCase()}`)),
      el("div", { class: "clock", id: "callClock" })), autoBox);
    return updatePanelClock();
  }
  const me = g.pitchers[room.you];
  let busy = false;
  const call = async (choice, label) => {
    if (busy) return; busy = true;
    panel.querySelectorAll("button").forEach((b) => { b.disabled = true; });
    try { room = await api("/api/room", { action: "decide", code, token, choice }); toast(label); render(); }
    catch (e) { toast(e.message); busy = false; panel.querySelectorAll("button").forEach((b) => { b.disabled = false; }); }
  };
  panel.replaceChildren(
    el("div", { class: "callHead" },
      el("div", {}, el("b", {}, "Your bullpen call"), el("div", { class: "muted" }, `Before the ${halfName(p.inning, p.top).toLowerCase()} · once a pitcher is pulled, he's done`)),
      el("div", { class: "clock", id: "callClock" })),
    el("div", { class: "callOpts" },
      el("button", { class: "callBtn stay", onclick: () => call("stay", `${me.current.name} stays in`) },
        el("span", { class: "cb1" }, `Keep ${me.current.name}`), staminaBar(me.current.pct)),
      me.bullpen.map((rp) => el("button", { class: "callBtn", onclick: () => call(rp.id, `${rp.name} is coming in`) },
        el("span", { class: "cb1" }, `Bring in ${rp.name}`),
        el("span", { class: "cb2" }, `${rp.ovr} OVR · STA ${rp.sta}`), staminaBar(rp.pct)))),
    autoBox);
  updatePanelClock();
}
function updatePanelClock() {
  const c = document.getElementById("callClock");
  if (!c || !room?.game?.deadline) return;
  const left = Math.max(0, room.game.deadline - (Date.now() + offset));
  const s = Math.min(room.game.decisionSecs || 8, Math.ceil(left / 1000));
  c.textContent = `0:${String(s).padStart(2, "0")}`;
  c.classList.toggle("low", s <= 3);
}

// ---------- results ----------
function renderResult() {
  const key = `result-${room.code}`;
  if (rendered.key === key) return updateRematch();
  rendered = { key };
  const r = room.result;
  const seen = store.get(`pb-seen-${room.code}`, false);
  const watched = live && live.code === room.code ? live.shown : 0; // half-innings already shown live
  if (live && live.code === room.code) { clearInterval(live.timer); live = null; }
  const you = room.you;
  const teams = ["A", "B"];

  // Score cards
  const scoreEls = {}, teamEls = {};
  const vs = el("div", { class: "vs" }, teams.map((s, i) => {
    scoreEls[s] = el("div", { class: "score" }, "0");
    teamEls[s] = el("div", { class: "team" },
      el("div", { class: "tn" }, room.seats[s].team),
      el("div", { class: "mg" }, `${room.seats[s].name}${you === s ? " (you)" : ""}${s === "B" ? " · home" : ""}`),
      scoreEls[s],
      el("div", { class: "tovr" }, `Team OVR ${r.teamOvr[s]}`));
    return i === 0 ? [teamEls[s], el("div", { class: "mid" }, "vs")] : teamEls[s];
  }));

  // Line score
  const n = Math.max(9, r.innings.A.length);
  const cells = { A: [], B: [] }, rh = { A: {}, B: {} };
  const table = el("table", { class: "linescore" },
    el("thead", {}, el("tr", {}, el("th", {}, ""), Array.from({ length: n }, (_, i) => el("th", {}, i + 1)), el("th", {}, "R"), el("th", {}, "H"))),
    el("tbody", {}, teams.map((s) => el("tr", {},
      el("td", { class: "tn" }, room.seats[s].team),
      Array.from({ length: n }, (_, i) => { const td = el("td", { class: "pending" }, "–"); cells[s].push(td); return td; }),
      (rh[s].r = el("td", { class: "rh" }, "0")), (rh[s].h = el("td", { class: "rh" }, seen ? r.hits[s] : "–"))))));

  const feed = el("ul", { class: "feed" });
  const finalBox = el("div", { class: "final" }, el("h2", {}, "Play ball!"), el("div", { class: "finalSub" }, `${room.seats.A.team} at ${room.seats.B.team}`));
  const after = el("div", { class: "hidden" });
  const skip = el("button", { class: "ghost small", onclick: () => finishAnim() }, "Skip to final");

  app.replaceChildren(finalBox, vs, el("div", { class: "lsWrap" }, table), el("div", { class: "row", style: "margin-top:8px" }, skip), feed, after);

  // Half-innings in order, each with its events.
  const halves = [];
  for (let i = 0; i < r.innings.A.length; i++) {
    for (const s of teams) {
      if (r.innings[s][i] === undefined) continue;
      halves.push({ s, i, runs: r.innings[s][i],
        ev: r.events.filter((e) => e.inning === i + 1 && (e.type === "change" ? other(e.team) : e.team) === s) });
    }
  }
  const totals = { A: 0, B: 0 };
  let step = 0, timer = null;
  function showHalf(h) {
    const td = cells[h.s][h.i];
    td.classList.remove("pending");
    td.textContent = h.runs;
    if (h.runs !== "X") totals[h.s] += h.runs;
    scoreEls[h.s].textContent = totals[h.s];
    rh[h.s].r.textContent = totals[h.s];
    for (const e of h.ev) {
      feed.prepend(el("li", { class: e.type },
        el("span", { class: "inn" }, `${h.s === "A" ? "▲" : "▼"} ${h.i + 1}`),
        el("span", {}, e.text, e.walkoff ? " (WALK-OFF!)" : ""),
        e.score ? el("span", { class: "sc" }, `${e.score.A}–${e.score.B}`) : null));
    }
  }
  function finishAnim() {
    clearInterval(timer);
    while (step < halves.length) showHalf(halves[step++]);
    teams.forEach((s) => { rh[s].h.textContent = r.hits[s]; });
    skip.remove();
    store.set(`pb-seen-${room.code}`, true);
    const w = r.winner;
    teamEls[w].classList.add("win");
    const extra = r.innings.A.length > 9 ? ` in ${r.innings.A.length} innings` : "";
    finalBox.replaceChildren(
      el("h2", {}, you ? (you === w ? "You win! 🏆" : "Tough loss") : `${room.seats[w].team} win`),
      el("div", { class: "finalSub" }, `Final${extra}: ${room.seats[w].team} ${r.runs[w]}, ${room.seats[other(w)].team} ${r.runs[other(w)]}`));
    renderAfter(after);
    after.classList.remove("hidden");
  }
  if (seen) finishAnim();
  else {
    while (step < Math.min(watched, halves.length)) showHalf(halves[step++]);
    if (watched) skip.textContent = "Skip to final";
    timer = setInterval(() => { if (step >= halves.length) return finishAnim(); showHalf(halves[step++]); }, 750);
  }
}

function renderAfter(box) {
  const r = room.result;
  const byId = new Map();
  for (const s of ["A", "B"]) for (const p of Object.values(room.rosters[s])) if (p) byId.set(p.id, p);
  const mvp = byId.get(r.mvp.id);
  const boxScore = (s) => el("div", { class: "panel" },
    el("h2", { style: "font-size:17px" }, room.seats[s].team),
    el("table", { class: "box" },
      el("thead", {}, el("tr", {}, ["Batter", "AB", "H", "HR", "RBI", "BB", "K"].map((t) => el("th", {}, t)))),
      el("tbody", {}, r.box[s].hitters.map((h) => el("tr", {},
        el("td", {}, `${h.name} `, el("span", { class: "o" }, byId.get(h.id)?.ovr ?? "")),
        [h.ab, h.h, h.hr, h.rbi, h.bb, h.k].map((x) => el("td", {}, x)))))),
    el("table", { class: "box", style: "margin-top:10px" },
      el("thead", {}, el("tr", {}, ["Pitcher", "IP", "H", "R", "BB", "K"].map((t) => el("th", {}, t)))),
      el("tbody", {}, r.box[s].pitchers.map((p) => el("tr", {},
        el("td", {}, `${p.name} `, el("span", { class: "o" }, byId.get(p.id)?.ovr ?? "")),
        [p.ip, p.h, p.r, p.bb, p.k].map((x) => el("td", {}, x)))))));
  const share = async () => {
    const w = r.winner, l = other(w);
    const text = `⚾ Cardinals Prospect Battle\n${room.seats[w].team} ${r.runs[w]}, ${room.seats[l].team} ${r.runs[l]}\nMVP: ${r.mvp.name} (${r.mvp.line})\n@RedbirdFarmhand ${pageUrl()}`;
    try {
      if (navigator.share && matchMedia("(pointer: coarse)").matches) await navigator.share({ text });
      else { await navigator.clipboard.writeText(text); toast("Result copied"); }
    } catch { /* cancelled */ }
  };
  box.replaceChildren(
    el("div", { class: "mvp" },
      el("div", { class: "lbl" }, "MVP"),
      el("div", {}, el("div", { class: "nm" }, `${r.mvp.name}${mvp?.ovr ? ` · ${mvp.ovr} OVR` : ""}`),
        el("div", { class: "ln" }, `${r.mvp.line} · ${room.seats[r.mvp.seat].team}`))),
    el("div", { id: "rematchNotice" }),
    room.seats.A.bot || room.seats.B.bot ? el("p", { class: "muted", style: "text-align:center;font-size:13px;margin:6px 0 0" }, "Bot games don't count on the leaderboard.") : null,
    el("div", { class: "resultActions" },
      room.you ? el("button", { class: "primary big", id: "rematchBtn", onclick: doRematch }, "Rematch") : null,
      el("button", { class: "dark", onclick: share }, "Share result"),
      el("button", { class: "ghost", onclick: () => go(null) }, "New battle / Leaderboard")),
    el("div", { class: "grid2" }, boxScore("A"), boxScore("B")));
  updateRematch();
}
async function doRematch() {
  const b = $("#rematchBtn");
  if (b) b.disabled = true;
  try {
    const r = await api("/api/room", { action: "rematch", code, token });
    store.set(`pb-token-${r.code}`, token);
    go(r.code);
  } catch (e) { toast(e.message); if (b) b.disabled = false; }
}
function updateRematch() {
  const n = $("#rematchNotice");
  if (!n || !room.rematch || !room.you) return;
  if (n.childElementCount) return;
  n.replaceChildren(el("div", { class: "notice" }, "A rematch is ready. ",
    el("button", { class: "primary small", onclick: () => { store.set(`pb-token-${room.rematch}`, token); go(room.rematch); } }, "Join rematch")));
  const b = $("#rematchBtn");
  if (b) b.remove();
}

route();
