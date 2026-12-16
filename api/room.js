// /api/room — create, join, view, pick, rematch.
import { createRoom, joinRoom, loadRoom, pick, rematch, view, autoPickIfExpired, decide, setAuto } from "../lib/game.js";
import { StoreNotConfigured } from "../lib/store.js";

const codeOf = (c) => String(c || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method === "GET") {
      const code = codeOf(req.query.code);
      let room = await loadRoom(code);
      if (!room) return res.status(404).json({ error: "No battle with that code" });
      room = await autoPickIfExpired(room);
      return res.status(200).json(view(room, req.query.token));
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    switch (body.action) {
      case "create": return res.status(200).json(await createRoom(body));
      case "join": return res.status(200).json(await joinRoom(codeOf(body.code), body));
      case "pick": {
        const room = await pick(codeOf(body.code), body.token, body.playerId);
        return res.status(200).json(view(room, body.token));
      }
      case "decide": {
        const room = await decide(codeOf(body.code), body.token, body.choice);
        return res.status(200).json(view(room, body.token));
      }
      case "auto": {
        const room = await setAuto(codeOf(body.code), body.token, body.on);
        return res.status(200).json(view(room, body.token));
      }
      case "rematch": return res.status(200).json(await rematch(codeOf(body.code), body.token));
      default: return res.status(400).json({ error: "Unknown action" });
    }
  } catch (e) {
    if (e instanceof StoreNotConfigured) return res.status(503).json({ error: e.message, setup: true });
    return res.status(e.status || 500).json({ error: e.message || "Something went wrong" });
  }
}
