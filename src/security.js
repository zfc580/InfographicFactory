import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { localDir } from "./runtime.js";

fs.mkdirSync(localDir, { recursive: true });
function secret(name) {
  const configured = process.env[name];
  if (configured && configured.trim().length > 0) return configured.trim();
  if (name === "ADMIN_TOKEN" && process.env.REGISTRATION_CODE && process.env.REGISTRATION_CODE.trim().length > 0) {
    return process.env.REGISTRATION_CODE.trim();
  }
  const file = path.join(localDir, `${name.toLowerCase()}.key`);
  if (!fs.existsSync(file)) {
    try { fs.writeFileSync(file, crypto.randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 }); }
    catch (e) { if (e.code !== "EEXIST") throw e; }
  }
  return fs.readFileSync(file, "utf8").trim();
}
export const jwtSecret = secret("JWT_SECRET");
export const adminSecret = secret("ADMIN_TOKEN");
export function safeEqual(a, b) {
  const x = Buffer.from(String(a || "")), y = Buffer.from(String(b || ""));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
export function rateLimit({ max, windowMs, key = req => req.ip }) {
  const entries = new Map();
  return (req, res, next) => {
    const now = Date.now();
    for (const [id, value] of entries) if (value.until <= now) entries.delete(id);
    const id = key(req);
    if (!entries.has(id) && entries.size >= 10000) return res.status(429).json({ error: "请求过多，请稍后重试。" });
    const value = entries.get(id) || { count: 0, until: now + windowMs };
    entries.set(id, value);
    if (++value.count > max) {
      res.set("Retry-After", String(Math.ceil((value.until - now) / 1000)));
      return res.status(429).json({ error: "尝试过于频繁，请稍后再试。" });
    }
    next();
  };
}
export const requireAdmin = (req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (!safeEqual(req.get("X-Admin-Token"), adminSecret)) return res.status(403).json({ error: "管理密钥无效。" });
  next();
};
export function imageSignature(file) {
  return crypto.createHmac("sha256", jwtSecret).update(file).digest("hex");
}
