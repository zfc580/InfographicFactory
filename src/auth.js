import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { scrypt as scryptCallback, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { jwtSecret } from "./security.js";
const scrypt = promisify(scryptCallback);

const JWT_SECRET = jwtSecret;

// Hash password with bcryptjs (pure JS version, safe for all platforms)
export async function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const hash = await scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${salt}$${hash.toString("hex")}`;
}

// Compare plain text password with hashed password
export async function comparePassword(password, hash) {
  if (!hash.startsWith("scrypt$")) return bcrypt.compare(password, hash);
  const [, salt, expected] = hash.split("$");
  const actual = await scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
  const stored = Buffer.from(expected, "hex");
  return stored.length === actual.length && timingSafeEqual(stored, actual);
}

// Generate JWT access token for a user session
export function generateAccessToken(userId, username) {
  return jwt.sign(
    { id: userId, username: username },
    JWT_SECRET,
    { expiresIn: "7d" } // Session valid for 7 days
  );
}

// Express Middleware: Authenticate incoming API calls via JWT Token
export function authenticateToken(req, res, next) {
  const authHeader = req.headers["authorization"];
  // Bearer <Token>
  const token = authHeader && authHeader.split(" ")[1];

  if (!token) {
    return res.status(401).json({ error: "未登录，请先进行登录认证。" });
  }

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) {
      console.warn("JWT Verification failed:", err.message);
      return res.status(401).json({ error: "登录会话已失效，请重新登录。" });
    }

    req.user = user;
    next();
  });
}

export function optionalAuth(req, res, next) {
  const authHeader = req.headers["authorization"];
  const token = authHeader && authHeader.split(" ")[1];
  if (!token) return next();

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (!err && user) {
      req.user = user;
    }
    next();
  });
}

