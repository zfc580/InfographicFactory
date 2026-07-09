import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";

const JWT_SECRET = process.env.JWT_SECRET || "default_local_secret_key_123456";

// Hash password with bcryptjs (pure JS version, safe for all platforms)
export async function hashPassword(password) {
  const salt = await bcrypt.genSalt(10);
  return bcrypt.hash(password, salt);
}

// Compare plain text password with hashed password
export async function comparePassword(password, hash) {
  return bcrypt.compare(password, hash);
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
      return res.status(403).json({ error: "登录会话已失效，请重新登录。" });
    }

    req.user = user;
    next();
  });
}
