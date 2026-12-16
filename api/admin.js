// /api/admin — password-protected tools for the site owner.
// Password: the ADMIN_PASSWORD environment variable in Vercel
// (locally, with no database connected, the password is "localadmin").
import { createHash, timingSafeEqual } from "node:crypto";
import { cmd, StoreNotConfigured, storeMode } from "../lib/store.js";
import { basePlayers, loadOverrides, refreshPool, removeManager } from "../lib/game.js";

const PASSWORD = process.env.ADMIN_PASSWORD || (storeMode === "memory" && !process.env.VERCEL ? "localadmin" : null);
const SUBS = { H: ["con", "pow", "eye", "spd"], SP: ["stf", "ctl", "prv", "sta"], RP: ["stf", "ctl", "prv", "sta"] };
const hash = (s) => createHash("sha256").update(String(s)).digest();
const clampRating = (x, lo, hi) => {
  const n = Math.round(Number(x));
  if (!Number.isFinite(n) || n < lo || n > hi) throw Object.assign(new Error(`Ratings must be between ${lo} and ${hi}`), { status: 400 });
  return n;
};

async function checkAuth(req) {
  if (!PASSWORD) throw Object.assign(new Error("Admin is off. Add an ADMIN_PASSWORD environment variable in Vercel, then redeploy."), { status: 503 });
  const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "?").split(",")[0].trim();
  const failKey = `admin:fail:${ip}`;
  const fails = Number(await cmd("GET", failKey)) || 0;
  if (fails >= 10) throw Object.assign(new Error("Too many wrong passwords. Try again in 15 minutes."), { status: 429 });
  const given = req.headers["x-admin-key"] || "";
  if (!timingSafeEqual(hash(given), hash(PASSWORD))) {
    await cmd("INCR", failKey);
    await cmd("EXPIRE", failKey, 900);
    throw Object.assign(new Error("Wrong password"), { status: 401 });
  }
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    await checkAuth(req);
    const q = req.method === "GET" ? req.query : (typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {});
    const action = q.action;

    if (action === "players") {
      const overrides = await loadOverrides();
      const players = basePlayers().map((p) => ({ ...p, override: overrides[p.id] || null }));
      return res.status(200).json({ players });
    }

    if (action === "set") {
      const p = basePlayers().find((x) => x.id === Number(q.id));
      if (!p) return res.status(404).json({ error: "Player not found" });
      const o = {};
      if (q.ovr !== undefined && q.ovr !== null && q.ovr !== "") o.ovr = clampRating(q.ovr, 1, 99);
      const r = {};
      for (const k of SUBS[p.role] || []) if (q.r && q.r[k] !== undefined && q.r[k] !== null && q.r[k] !== "") r[k] = clampRating(q.r[k], 1, 99);
      if (Object.keys(r).length) o.r = r;
      if (q.off) o.off = true;
      if (Object.keys(o).length) await cmd("HSET", "admin:ratings", String(p.id), JSON.stringify(o));
      else await cmd("HDEL", "admin:ratings", String(p.id));
      await refreshPool(true);
      return res.status(200).json({ ok: true, override: Object.keys(o).length ? o : null });
    }

    if (action === "reset") {
      await cmd("HDEL", "admin:ratings", String(Number(q.id)));
      await refreshPool(true);
      return res.status(200).json({ ok: true });
    }

    if (action === "removeManager") {
      const n = await removeManager(q.name);
      return res.status(200).json({ ok: true, removed: n });
    }

    if (action === "ping") return res.status(200).json({ ok: true });
    return res.status(400).json({ error: "Unknown action" });
  } catch (e) {
    if (e instanceof StoreNotConfigured) return res.status(503).json({ error: e.message, setup: true });
    return res.status(e.status || 500).json({ error: e.message || "Something went wrong" });
  }
}
