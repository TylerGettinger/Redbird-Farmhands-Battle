// /api/leaderboard — managers' records and recent battles.
import { leaderboard } from "../lib/game.js";
import { StoreNotConfigured } from "../lib/store.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    return res.status(200).json(await leaderboard());
  } catch (e) {
    if (e instanceof StoreNotConfigured) return res.status(503).json({ error: e.message, setup: true });
    return res.status(500).json({ error: e.message });
  }
}
