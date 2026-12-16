// Admin page: edit prospect ratings, take players out of the draft pool,
// remove managers from the leaderboard.
{
  const m = !location.hostname.includes("-git-") && location.hostname.match(/^(.+)-[a-z0-9]{9}-[a-z0-9-]*projects\.vercel\.app$/);
  if (m) location.replace(`https://${m[1]}.vercel.app${location.pathname}${location.search}`);
}
const $ = (s) => document.querySelector(s);
const app = $("#app");
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === false || v == null) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "value") e.value = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) e.append(k.nodeType ? k : String(k));
  return e;
}
let toastTimer;
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2400);
}
let key = "";
// Remember the password for this tab only. If the browser blocks storage,
// keep it in memory instead (you'll just sign in again after a reload).
const session = {
  get() { try { return sessionStorage.getItem("pb-admin") || ""; } catch { return key; } },
  set(v) { try { sessionStorage.setItem("pb-admin", v); } catch { /* memory only */ } key = v; },
  clear() { try { sessionStorage.removeItem("pb-admin"); } catch { /* ignore */ } key = ""; },
};
key = session.get();

async function api(params, body) {
  const url = `/api/admin${params ? `?${new URLSearchParams(params)}` : ""}`;
  const res = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: { "x-admin-key": key, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch { /* not json */ }
  if (res.status === 401) { session.clear(); showLogin("Wrong password"); throw new Error("Wrong password"); }
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  return data;
}

// ---------- login ----------
function showLogin(msg = "") {
  $("#signOut").classList.add("hidden");
  const pw = el("input", { type: "password", placeholder: "Admin password", autocomplete: "current-password" });
  const err = el("p", { class: "err" }, msg);
  const go = async () => {
    session.set(pw.value);
    try { await api({ action: "ping" }); start(); } catch (e) { if (e.message !== "Wrong password") err.textContent = e.message; }
  };
  pw.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  app.replaceChildren(el("div", { class: "panel login stack" },
    el("h2", {}, "Admin sign-in"),
    el("label", { class: "field" }, "Password", pw),
    el("button", { class: "primary", onclick: go }, "Sign in"), err));
  pw.focus();
}
$("#signOut").onclick = () => { session.clear(); showLogin(); };

// ---------- main ----------
let players = [], tab = "players";
async function start() {
  $("#signOut").classList.remove("hidden");
  app.replaceChildren(el("p", { class: "loading" }, "Loading…"));
  try { players = (await api({ action: "players" })).players; } catch (e) { app.replaceChildren(el("p", { class: "err" }, e.message)); return; }
  render();
}
function render() {
  const tabs = el("div", { class: "tabs" },
    el("button", { class: `ghost ${tab === "players" ? "on" : ""}`, onclick: () => { tab = "players"; render(); } }, "Player ratings"),
    el("button", { class: `ghost ${tab === "managers" ? "on" : ""}`, onclick: () => { tab = "managers"; render(); } }, "Leaderboard"),
    el("span", { class: "spacer" }),
    el("button", { class: "ghost small", onclick: exportOverrides }, "Download backup"));
  const body = el("div");
  app.replaceChildren(tabs, body);
  if (tab === "players") renderPlayers(body); else renderManagers(body);
}

// ---------- players ----------
const SUBS = { H: [["con", "CON"], ["pow", "POW"], ["eye", "EYE"], ["spd", "SPD"]], SP: [["stf", "STUFF"], ["ctl", "CTRL"], ["prv", "RUNS"], ["sta", "STAM"]], RP: [["stf", "STUFF"], ["ctl", "CTRL"], ["prv", "RUNS"], ["sta", "STAM"]] };
const eff = (p) => ({ ovr: p.override?.ovr ?? p.ovr, r: { ...p.r, ...(p.override?.r || {}) }, off: !!p.override?.off });
let filter = { q: "", slot: "all", sort: "ovr" };

function renderPlayers(body) {
  const search = el("input", { type: "search", placeholder: "Search players…", value: filter.q });
  const slot = el("select", {}, [["all", "All players"], ["C", "Catchers"], ["IF", "Infielders"], ["OF", "Outfielders"], ["SP", "Starters"], ["RP", "Relievers"], ["edited", "Edited by you"], ["off", "Removed from draft"]]
    .map(([v, t]) => { const o = el("option", { value: v }, t); if (filter.slot === v) o.selected = true; return o; }));
  const sort = el("select", {}, [["ovr", "Highest OVR"], ["name", "Name A–Z"], ["low", "Lowest OVR"]]
    .map(([v, t]) => { const o = el("option", { value: v }, t); if (filter.sort === v) o.selected = true; return o; }));
  const count = el("span", { class: "count" });
  const list = el("div");
  const draw = () => {
    filter = { q: search.value.trim().toLowerCase(), slot: slot.value, sort: sort.value };
    const norm = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
    let rows = players.filter((p) => {
      if (filter.q && !norm(p.name).includes(norm(filter.q))) return false;
      if (filter.slot === "edited") return !!p.override;
      if (filter.slot === "off") return eff(p).off;
      if (filter.slot !== "all") return p.fits.includes(filter.slot);
      return true;
    });
    rows.sort((a, b) => filter.sort === "name" ? a.name.localeCompare(b.name) : filter.sort === "low" ? eff(a).ovr - eff(b).ovr : eff(b).ovr - eff(a).ovr);
    count.textContent = `${rows.length} player${rows.length === 1 ? "" : "s"}${rows.length > 150 ? " (showing first 150; search to narrow)" : ""}`;
    list.replaceChildren(
      el("div", { class: "prow head" }, el("span", {}, "Player"), el("span", {}, "Calc"), el("span", {}, "OVR"), el("span", {}, "Sub-ratings"), el("span", {}, "Draft pool"), el("span", {})),
      ...rows.slice(0, 150).map((p) => playerRow(p)));
  };
  search.addEventListener("input", draw);
  slot.addEventListener("change", draw);
  sort.addEventListener("change", draw);
  body.replaceChildren(
    el("p", { class: "muted", style: "margin:0 0 12px;font-size:14px" },
      "Change a number and click Save. Changes reach the live game within about 30 seconds. \"Calc\" is the rating from the stats formula. Reset goes back to it."),
    el("div", { class: "toolbar" }, search, slot, sort, count), list);
  draw();
}

function playerRow(p) {
  const e = eff(p);
  const ovr = el("input", { class: "ovrIn", type: "number", min: 1, max: 99, value: e.ovr });
  const subs = (SUBS[p.role] || []).map(([k, t]) => [k, el("input", { type: "number", min: 1, max: 99, value: e.r?.[k] ?? "", title: `Calc: ${p.r?.[k] ?? "–"}` }), t]);
  const inPool = el("input", { type: "checkbox" }); inPool.checked = !e.off;
  const status = el("span", { class: "saved" });
  const save = el("button", { class: "primary small", disabled: true }, "Save");
  const reset = p.override ? el("button", { class: "ghost small", onclick: async () => {
    try { await api(null, { action: "reset", id: p.id }); p.override = null; toast(`${p.name} reset to ${p.ovr}`); row.replaceWith(playerRow(p)); }
    catch (err) { toast(err.message); }
  } }, "Reset") : null;
  const dirty = () => {
    const now = { ovr: Number(ovr.value), off: !inPool.checked, r: Object.fromEntries(subs.map(([k, i]) => [k, Number(i.value)])) };
    const changed = now.ovr !== e.ovr || now.off !== e.off || subs.some(([k]) => now.r[k] !== Number(e.r?.[k]));
    save.disabled = !changed; status.textContent = "";
    return now;
  };
  [ovr, inPool, ...subs.map(([, i]) => i)].forEach((i) => { i.addEventListener("input", dirty); i.addEventListener("change", dirty); });
  save.onclick = async () => {
    const now = dirty();
    // Only store what differs from the calculated rating.
    const payload = { action: "set", id: p.id, r: {} };
    if (now.ovr !== p.ovr) payload.ovr = now.ovr;
    for (const [k] of subs) if (now.r[k] !== p.r?.[k]) payload.r[k] = now.r[k];
    if (now.off) payload.off = true;
    save.disabled = true;
    try {
      const res = await api(null, payload);
      p.override = res.override;
      toast(`Saved ${p.name}`);
      const fresh = playerRow(p);
      fresh.querySelector(".saved").textContent = "Saved ✓";
      row.replaceWith(fresh);
    } catch (err) { toast(err.message); save.disabled = false; }
  };
  const row = el("div", { class: `prow ${p.override ? "edited" : ""} ${e.off ? "off" : ""}` },
    el("div", { class: "who" }, el("div", { class: "nm" }, p.name, " ", el("span", { class: "info" }, `${p.pos} · ${p.fits.join("/")} · Age ${p.age ?? "?"} · ${p.peak}`)),
      el("div", { class: "info" }, p.line)),
    el("div", { class: "calc calcWrap" }, p.ovr),
    el("div", {}, ovr),
    el("div", { class: "subIn" }, subs.map(([, i, t]) => el("label", {}, t, i))),
    el("label", { class: "pool" }, inPool, "In draft"),
    el("div", { class: "btns" }, status, reset, save));
  return row;
}

// ---------- managers ----------
async function renderManagers(body) {
  body.replaceChildren(el("p", { class: "loading" }, "Loading…"));
  let data;
  try { data = await (await fetch("/api/leaderboard")).json(); } catch { body.replaceChildren(el("p", { class: "err" }, "Couldn't load the leaderboard.")); return; }
  if (!data.leaders?.length) { body.replaceChildren(el("p", { class: "empty" }, "No managers on the leaderboard yet.")); return; }
  body.replaceChildren(
    el("p", { class: "muted", style: "margin:0 0 12px;font-size:14px" }, "Remove a manager to wipe their record (for joke names or someone gaming the board). If they play again, they start fresh."),
    ...data.leaders.map((m) => {
      const btn = el("button", { class: "ghost small" }, "Remove");
      btn.onclick = async () => {
        if (!btn.dataset.armed) { btn.dataset.armed = "1"; btn.textContent = "Tap again to remove"; setTimeout(() => { delete btn.dataset.armed; btn.textContent = "Remove"; }, 3000); return; }
        try { await api(null, { action: "removeManager", name: m.name }); toast(`Removed ${m.name}`); renderManagers(body); } catch (err) { toast(err.message); }
      };
      return el("div", { class: "mgr" }, el("span", {}, el("b", {}, m.name), el("span", { class: "muted" }, `  ${m.w}-${m.l}, ${m.rs} RS / ${m.ra} RA`)), btn);
    }));
}

// ---------- backup ----------
function exportOverrides() {
  const ratings = {};
  for (const p of players) {
    if (!p.override) continue;
    const o = { ...(p.override.ovr !== undefined ? { ovr: p.override.ovr } : {}), ...(p.override.r || {}) };
    if (Object.keys(o).length) ratings[p.name] = Object.keys(o).length === 1 && o.ovr !== undefined ? o.ovr : o;
  }
  const off = players.filter((p) => p.override?.off).map((p) => p.id);
  const blob = new Blob([JSON.stringify({ ratings, exclude: off }, null, 2)], { type: "application/json" });
  const a = el("a", { href: URL.createObjectURL(blob), download: "admin-ratings-backup.json" });
  document.body.append(a); a.click(); a.remove();
  toast("Backup downloaded");
}

if (key) start(); else showLogin();
