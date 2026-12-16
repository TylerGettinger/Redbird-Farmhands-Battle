// Local test server: static files from public/ + the /api functions, with an
// in-memory database. Run: npm run dev  ->  http://localhost:3000
// Open it in two browser windows (one normal, one private) to play both sides.
// Admin page: http://localhost:3000/admin.html  (local password: localadmin)
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { storeMode } from "../lib/store.js";

const root = resolve(fileURLToPath(new URL("../public/", import.meta.url)));
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml" };
const port = +process.env.PORT || 3000;
const apis = { "/api/room": "../api/room.js", "/api/leaderboard": "../api/leaderboard.js", "/api/admin": "../api/admin.js" };

createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (apis[url.pathname]) {
    const { default: handler } = await import(apis[url.pathname]);
    let body = "";
    for await (const chunk of req) body += chunk;
    req.query = Object.fromEntries(url.searchParams);
    try { req.body = body ? JSON.parse(body) : {}; } catch { req.body = {}; }
    res.status = (c) => { res.statusCode = c; return res; };
    res.json = (o) => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(o)); };
    return handler(req, res);
  }
  let p = decodeURIComponent(url.pathname);
  if (p.endsWith("/")) p += "index.html";
  const file = resolve(join(root, ...p.split("/").filter(Boolean)));
  if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403); return res.end(); }
  try {
    const data = await readFile(file);
    res.writeHead(200, { "Content-Type": types[extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(data);
  } catch { res.writeHead(404); res.end("Not found"); }
}).listen(port, () => console.log(`Prospect Battle running at http://localhost:${port}  (database: ${storeMode === "memory" ? "local test database" : storeMode})`));
