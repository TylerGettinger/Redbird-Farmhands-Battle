// Tiny Redis client. Works with either database you can add in Vercel → Storage:
//   • Upstash (talks over its REST API: KV_REST_API_URL / UPSTASH_REDIS_REST_URL + token)
//   • Redis / Redis Cloud (talks the normal Redis protocol: REDIS_URL)
// Locally (npm run dev) with neither set, it falls back to an in-memory store.
import net from "node:net";
import tls from "node:tls";

// Vercel may name these with a custom prefix (e.g. STORAGE_KV_REST_API_URL), so
// also accept any variable ending in _REST_API_URL / _REST_API_TOKEN.
const env = process.env;
const findEnv = (exact, suffix) => exact.map((k) => env[k]).find(Boolean)
  || Object.entries(env).find(([k, v]) => k.endsWith(suffix) && !k.includes("READ_ONLY") && v)?.[1];
const URL_ = findEnv(["UPSTASH_REDIS_REST_URL", "KV_REST_API_URL"], "_REST_API_URL") || findEnv([], "_REDIS_REST_URL");
const TOKEN = findEnv(["UPSTASH_REDIS_REST_TOKEN", "KV_REST_API_TOKEN"], "_REST_API_TOKEN") || findEnv([], "_REDIS_REST_TOKEN");
const REDIS_URL = findEnv(["REDIS_URL", "KV_URL"], "_REDIS_URL");

export const storeMode = URL_ && TOKEN ? "upstash" : REDIS_URL ? "redis" : "memory";

export class StoreNotConfigured extends Error {}

async function upstash(cmds) {
  const res = await fetch(`${URL_}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmds),
  });
  if (!res.ok) throw new Error(`Database error ${res.status}`);
  const out = await res.json();
  return out.map((r) => { if (r.error) throw new Error(r.error); return r.result; });
}


// ---- Redis protocol client (for REDIS_URL databases) ----
function encode(cmds) {
  let out = "";
  for (const c of cmds) {
    out += `*${c.length}\r\n`;
    for (const a of c) { const s = String(a); out += `$${Buffer.byteLength(s)}\r\n${s}\r\n`; }
  }
  return out;
}
// Parse one reply from buf at position i. Returns [value, nextIndex] or null if incomplete.
function parse(buf, i) {
  const end = buf.indexOf("\r\n", i);
  if (end === -1) return null;
  const type = String.fromCharCode(buf[i]), line = buf.toString("utf8", i + 1, end), next = end + 2;
  if (type === "+") return [line, next];
  if (type === "-") return [new Error(line), next];
  if (type === ":") return [Number(line), next];
  if (type === "$") {
    const len = Number(line);
    if (len === -1) return [null, next];
    if (buf.length < next + len + 2) return null;
    return [buf.toString("utf8", next, next + len), next + len + 2];
  }
  if (type === "*") {
    const n = Number(line);
    if (n === -1) return [null, next];
    const arr = [];
    let pos = next;
    for (let k = 0; k < n; k++) { const r = parse(buf, pos); if (!r) return null; arr.push(r[0]); pos = r[1]; }
    return [arr, pos];
  }
  throw new Error(`Unexpected Redis reply: ${type}`);
}
function connectRedis() {
  const u = new URL(REDIS_URL);
  const opts = { host: u.hostname, port: Number(u.port) || 6379 };
  const sock = u.protocol === "rediss:" ? tls.connect({ ...opts, servername: u.hostname }) : net.connect(opts);
  sock.setNoDelay(true);
  const client = { sock, buf: Buffer.alloc(0), waiting: [], dead: false };
  const fail = (err) => {
    client.dead = true;
    for (const w of client.waiting.splice(0)) w.reject(err);
  };
  sock.on("data", (chunk) => {
    client.buf = Buffer.concat([client.buf, chunk]);
    for (;;) {
      if (!client.waiting.length) break;
      let r;
      try { r = parse(client.buf, 0); } catch (e) { fail(e); sock.destroy(); return; }
      if (!r) break;
      client.buf = client.buf.subarray(r[1]);
      client.waiting.shift().resolve(r[0]);
    }
  });
  sock.on("error", fail);
  sock.on("close", () => fail(new Error("Database connection closed")));
  // Log in and pick the database number, if the URL has them.
  const pre = [];
  const pass = decodeURIComponent(u.password || ""), user = decodeURIComponent(u.username || "");
  if (pass) pre.push(user && user !== "default" ? ["AUTH", user, pass] : ["AUTH", pass]);
  const db = u.pathname.replace("/", "");
  if (db && db !== "0") pre.push(["SELECT", db]);
  client.ready = pre.length ? send(client, pre).then((r) => { const e = r.find((x) => x instanceof Error); if (e) throw e; }) : Promise.resolve();
  return client;
}
function send(client, cmds) {
  return new Promise((resolve, reject) => {
    const results = new Array(cmds.length);
    let left = cmds.length, failed = false;
    const timer = setTimeout(() => { failed = true; client.dead = true; client.sock.destroy(); reject(new Error("Database timed out")); }, 6000);
    cmds.forEach((_, i) => client.waiting.push({
      resolve: (v) => { results[i] = v; if (--left === 0 && !failed) { clearTimeout(timer); resolve(results); } },
      reject: (e) => { if (!failed) { failed = true; clearTimeout(timer); reject(e); } },
    }));
    client.sock.write(encode(cmds));
  });
}
async function redisTcp(cmds, retry = true) {
  let c = globalThis.__battleRedis;
  if (!c || c.dead) c = globalThis.__battleRedis = connectRedis();
  try {
    await c.ready;
    const out = await send(c, cmds);
    return out.map((r) => { if (r instanceof Error) throw r; return r; });
  } catch (e) {
    // A connection left over from an earlier request may have gone stale: reconnect once.
    if (retry && !/WRONGTYPE|ERR /.test(e.message)) { c.dead = true; try { c.sock.destroy(); } catch { /* ignore */ } return redisTcp(cmds, false); }
    throw e;
  }
}

// ---- in-memory fallback (local development only) ----
const mem = globalThis.__battleMem || (globalThis.__battleMem = { kv: new Map(), exp: new Map() });
function alive(k) {
  const e = mem.exp.get(k);
  if (e && e < Date.now()) { mem.kv.delete(k); mem.exp.delete(k); }
  return mem.kv.has(k);
}
function memory(cmds) {
  mem.count = (mem.count || 0) + cmds.length;
  return cmds.map(([c, ...a]) => {
    const cmd = c.toUpperCase();
    const k = a[0];
    switch (cmd) {
      case "GET": return alive(k) ? mem.kv.get(k) : null;
      case "SET": {
        const opts = a.slice(2).map((x) => String(x).toUpperCase());
        if (opts.includes("NX") && alive(k)) return null;
        mem.kv.set(k, String(a[1]));
        const ex = opts.indexOf("EX"), px = opts.indexOf("PX");
        if (ex > -1) mem.exp.set(k, Date.now() + Number(a[2 + ex + 1]) * 1000);
        else if (px > -1) mem.exp.set(k, Date.now() + Number(a[2 + px + 1]));
        else mem.exp.delete(k);
        return "OK";
      }
      case "DEL": { const had = alive(k); mem.kv.delete(k); return had ? 1 : 0; }
      case "HINCRBY": {
        const h = alive(k) ? mem.kv.get(k) : {}; h[a[1]] = (Number(h[a[1]]) || 0) + Number(a[2]); mem.kv.set(k, h); return h[a[1]];
      }
      case "HSET": {
        const h = alive(k) ? mem.kv.get(k) : {}; for (let i = 1; i < a.length; i += 2) h[a[i]] = String(a[i + 1]); mem.kv.set(k, h); return 1;
      }
      case "HGETALL": {
        const h = alive(k) ? mem.kv.get(k) : {}; return Object.entries(h).flatMap(([f, v]) => [f, String(v)]);
      }
      case "ZINCRBY": {
        const z = alive(k) ? mem.kv.get(k) : new Map(); z.set(a[2], (z.get(a[2]) || 0) + Number(a[1])); mem.kv.set(k, z); return z.get(a[2]);
      }
      case "ZREVRANGE": {
        const z = alive(k) ? mem.kv.get(k) : new Map();
        const list = [...z.entries()].sort((x, y) => y[1] - x[1]).slice(Number(a[1]), Number(a[2]) + 1);
        return list.flatMap(([m, s]) => [m, String(s)]);
      }
      case "ZREM": { const z = alive(k) ? mem.kv.get(k) : new Map(); let n = 0; for (const m of a.slice(1)) if (z.delete(m)) n++; return n; }
      case "HDEL": { const h = alive(k) ? mem.kv.get(k) : {}; let n = 0; for (const f of a.slice(1)) if (f in h) { delete h[f]; n++; } mem.kv.set(k, h); return n; }
      case "INCR": { const v = (alive(k) ? Number(mem.kv.get(k)) : 0) + 1; mem.kv.set(k, String(v)); return v; }
      case "EXPIRE": { if (!alive(k)) return 0; mem.exp.set(k, Date.now() + Number(a[1]) * 1000); return 1; }
      case "LPUSH": { const l = alive(k) ? mem.kv.get(k) : []; l.unshift(...a.slice(1).reverse()); mem.kv.set(k, l); return l.length; }
      case "LTRIM": { const l = alive(k) ? mem.kv.get(k) : []; mem.kv.set(k, l.slice(Number(a[1]), Number(a[2]) + 1)); return "OK"; }
      case "LRANGE": { const l = alive(k) ? mem.kv.get(k) : []; return l.slice(Number(a[1]), Number(a[2]) === -1 ? undefined : Number(a[2]) + 1); }
      default: throw new Error(`memory store: unsupported ${cmd}`);
    }
  });
}

export async function pipeline(cmds) {
  if (storeMode === "upstash") return upstash(cmds);
  if (storeMode === "redis") return redisTcp(cmds);
  if (process.env.VERCEL) throw new StoreNotConfigured("Database not connected. In Vercel: Storage → Create Database (Upstash or Redis) → Connect to this project, then redeploy.");
  return memory(cmds);
}
export const memCount = () => mem.count || 0;
export const cmd = async (...args) => (await pipeline([args]))[0];

// Simple lock so two requests can't change the same room at once.
export async function withLock(key, fn) {
  const lockKey = `lock:${key}`, id = Math.random().toString(36).slice(2);
  for (let i = 0; i < 40; i++) {
    if (await cmd("SET", lockKey, id, "NX", "PX", 5000)) {
      try { return await fn(); } finally { if ((await cmd("GET", lockKey)) === id) await cmd("DEL", lockKey); }
    }
    await new Promise((r) => setTimeout(r, 75));
  }
  throw new Error("Busy, please try again");
}
