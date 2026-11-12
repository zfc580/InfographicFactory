import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import fs from "node:fs/promises";
import crypto from "node:crypto";
import { localDir, welcomePoints } from "./runtime.js";

const dbPath = path.join(localDir, "saas.db");

let dbInstance = null;

// Ensure database connection
async function getDb() {
  if (dbInstance) return dbInstance;
  
  // Make sure .local directory exists
  await fs.mkdir(localDir, { recursive: true });

  dbInstance = new DatabaseSync(dbPath);
  // Allow brief wait under multi-process / concurrent writers (tests spawn 2 servers; admin + generate overlap).
  dbInstance.exec("PRAGMA journal_mode = WAL;");
  dbInstance.exec("PRAGMA busy_timeout = 5000;");
  return dbInstance;
}

// Promise wrapper for run (INSERT, UPDATE, DELETE)
export async function dbRun(sql, params = []) {
  const db = await getDb();
  const stmt = db.prepare(sql);
  const result = stmt.run(...params);
  return { id: Number(result.lastInsertRowid), changes: result.changes };
}

// Promise wrapper for get (Select single row)
export async function dbGet(sql, params = []) {
  const db = await getDb();
  const stmt = db.prepare(sql);
  return stmt.get(...params);
}

// Promise wrapper for all (Select multiple rows)
export async function dbAll(sql, params = []) {
  const db = await getDb();
  const stmt = db.prepare(sql);
  return stmt.all(...params);
}

// Initialize database tables
export async function initDatabase() {
  console.log("Initializing database tables...");
  
  await dbRun(`CREATE TABLE IF NOT EXISTS point_adjustments (
    id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, amount INTEGER NOT NULL,
    reason TEXT NOT NULL, request_id TEXT UNIQUE NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
  await dbRun(`CREATE TABLE IF NOT EXISTS app_migrations (name TEXT PRIMARY KEY)`);
  // Create users table
  await dbRun(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      points INTEGER NOT NULL DEFAULT 0,
      custom_items TEXT DEFAULT '[]',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Migrate quota column to points if old database exists
  try {
    await dbRun("ALTER TABLE users RENAME COLUMN quota TO points");
  } catch (e) {
    try {
      await dbRun("ALTER TABLE users ADD COLUMN points INTEGER NOT NULL DEFAULT 0");
    } catch (e2) { /* ignore if already points */ }
  }

  // Create generation logs table
  await dbRun(`
    CREATE TABLE IF NOT EXISTS generation_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      content_pack TEXT NOT NULL,
      item_title TEXT NOT NULL,
      plan_name TEXT NOT NULL,
      status TEXT NOT NULL,
      error_message TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `);

  // Create orders table
  await dbRun(`
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      order_no TEXT UNIQUE NOT NULL,
      amount REAL NOT NULL,
      points INTEGER NOT NULL,
      payment_method TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      paid_at DATETIME,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `);

  // Migrate columns to support history view
  try {
    await dbRun("ALTER TABLE generation_logs ADD COLUMN file_name TEXT");
  } catch (e) { /* ignore if already exists */ }
  try {
    await dbRun("ALTER TABLE generation_logs ADD COLUMN preview_url TEXT");
  } catch (e) { /* ignore if already exists */ }
  try {
    await dbRun("ALTER TABLE generation_logs ADD COLUMN style_name TEXT");
  } catch (e) { /* ignore if already exists */ }
  try {
    await dbRun("ALTER TABLE generation_logs ADD COLUMN ratio TEXT");
  } catch (e) { /* ignore if already exists */ }

  // Create invitation codes table
  await dbRun(`
    CREATE TABLE IF NOT EXISTS invitation_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      is_used INTEGER DEFAULT 0,
      used_by INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      used_at DATETIME,
      FOREIGN KEY (used_by) REFERENCES users(id)
    )
  `);

  // Seed 100 codes if empty
  const countRow = await dbGet("SELECT COUNT(*) as count FROM invitation_codes");
  if (countRow.count === 0) {
    console.log("Seeding 100 registration invitation codes...");
    const codes = [];
    const chars = "ABCDEFGHJKLMNOPQRSTUVWXYZ23456789";
    for (let i = 0; i < 100; i++) {
      let code = "IF-";
      for (let j = 0; j < 4; j++) {
        code += chars.charAt(crypto.randomInt(chars.length));
      }
      code += "-";
      for (let j = 0; j < 4; j++) {
        code += chars.charAt(crypto.randomInt(chars.length));
      }
      codes.push(code);
    }
    for (const code of codes) {
      await dbRun("INSERT INTO invitation_codes (code) VALUES (?)", [code]);
    }
    console.log(`Generated 100 invitation codes successfully.`);
  }

  // Write list of currently unused codes to .local/unused_invitation_codes.txt
  const unusedRows = await dbAll("SELECT code FROM invitation_codes WHERE is_used = 0 ORDER BY id ASC");
  const unusedCodes = unusedRows.map(r => r.code);
  const txtPath = path.join(localDir, "unused_invitation_codes.txt");
  await fs.writeFile(txtPath, unusedCodes.join("\n"), "utf8");
  console.log(`Updated unused invitation codes list: ${unusedCodes.length} codes left. Saved to ${txtPath}`);
  
  console.log("Database tables initialized successfully.");
}

// Helper: Query user by username
export async function getUserByName(username) {
  return dbGet("SELECT id, username, password_hash, points, points as quota, created_at FROM users WHERE LOWER(username) = LOWER(?)", [username]);
}

// Helper: Query user by ID
export async function getUserById(id) {
  return dbGet("SELECT id, username, points, points as quota, created_at FROM users WHERE id = ?", [id]);
}

// Helper: Create a new user
export async function createUser(username, passwordHash, initialQuota = welcomePoints) {
  return dbRun(
    "INSERT INTO users (username, password_hash, points) VALUES (?, ?, ?)",
    [username, passwordHash, initialQuota]
  );
}

// Helper: Deduct quota
export async function deductUserQuota(userId, amount) {
  return dbRun(
    "UPDATE users SET points = MAX(0, points - ?) WHERE id = ?",
    [amount, userId]
  );
}

// Helper: Log a generation request
export async function logGeneration(userIdOrObj, contentPack, itemTitle, planName, status, errorMessage = null, fileName = null, previewUrl = null, styleName = null, ratio = null) {
  let uId, pack, title, plan, stat, err = null, fName = null, pUrl = null, sName = null, r = null;
  if (typeof userIdOrObj === "object" && userIdOrObj !== null) {
    uId = userIdOrObj.userId;
    pack = userIdOrObj.contentPack;
    title = userIdOrObj.itemTitle;
    plan = userIdOrObj.planName;
    stat = userIdOrObj.status;
    err = userIdOrObj.errorMessage || null;
    fName = userIdOrObj.fileName || null;
    pUrl = userIdOrObj.previewUrl || null;
    sName = userIdOrObj.styleName || null;
    r = userIdOrObj.ratio || null;
  } else {
    uId = userIdOrObj;
    pack = contentPack;
    title = itemTitle;
    plan = planName;
    stat = status;
    err = errorMessage;
  }

  return dbRun(
    "INSERT INTO generation_logs (user_id, content_pack, item_title, plan_name, status, error_message, file_name, preview_url, style_name, ratio) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [uId, pack, title, plan, stat, err, fName, pUrl, sName, r]
  );
}

// Helper: Update user's custom items
export async function updateUserCustomItems(userId, items) {
  const jsonStr = JSON.stringify(items);
  return dbRun("UPDATE users SET custom_items = ? WHERE id = ?", [jsonStr, userId]);
}

// Helper: Get user's custom items
export async function getUserCustomItems(userId) {
  const row = await dbGet("SELECT custom_items FROM users WHERE id = ?", [userId]);
  if (!row || !row.custom_items) return [];
  try {
    return JSON.parse(row.custom_items);
  } catch {
    return [];
  }
}

// Helper: Get unused invitation code record
export async function getUnusedCode(code) {
  return dbGet("SELECT * FROM invitation_codes WHERE code = ? AND is_used = 0", [code]);
}

// Helper: Mark invitation code as used
export async function useCode(code, userId) {
  return dbRun("UPDATE invitation_codes SET is_used = 1, used_by = ?, used_at = CURRENT_TIMESTAMP WHERE code = ?", [userId, code]);
}

// Helper: Create a new payment order
export async function createPaymentOrder({ userId, orderNo, amount, points, paymentMethod }) {
  return dbRun(
    "INSERT INTO orders (user_id, order_no, amount, points, payment_method, status) VALUES (?, ?, ?, ?, ?, 'pending')",
    [userId, orderNo, amount, points, paymentMethod]
  );
}

// Helper: Query order by order number
export async function getOrderByNo(orderNo) {
  return dbGet("SELECT * FROM orders WHERE order_no = ?", [orderNo]);
}

// Helper: Fulfill an order (update status and add points to user)
export async function fulfillOrder(orderNo) {
  const order = await getOrderByNo(orderNo);
  if (!order || order.status !== 'pending') {
    return { changes: 0 };
  }

  // Update order status to paid
  const updateRes = await dbRun(
    "UPDATE orders SET status = 'paid', paid_at = CURRENT_TIMESTAMP WHERE order_no = ? AND status = 'pending'",
    [orderNo]
  );

  if (updateRes.changes > 0) {
    // Add points to user
    await dbRun(
      "UPDATE users SET points = points + ? WHERE id = ?",
      [order.points, order.user_id]
    );
  }

  return updateRes;
}

// Transactions contain synchronous SQLite operations only: no await can interleave them.
export async function registerWithCode(username, passwordHash, code, points = welcomePoints) {
  const db = await getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    if (db.prepare("SELECT id FROM users WHERE LOWER(username) = LOWER(?)").get(username)) throw new Error("用户名不可用。");
    const invitation = db.prepare("SELECT id FROM invitation_codes WHERE code = ? AND is_used = 0").get(code);
    if (!invitation) throw new Error("邀请码无效或已使用。");
    const user = db.prepare("INSERT INTO users (username, password_hash, points) VALUES (?, ?, ?)").run(username, passwordHash, points);
    db.prepare("UPDATE invitation_codes SET is_used=1, used_by=?, used_at=CURRENT_TIMESTAMP WHERE id=? AND is_used=0").run(user.lastInsertRowid, invitation.id);
    db.exec("COMMIT");
    return { id: Number(user.lastInsertRowid) };
  } catch (e) { db.exec("ROLLBACK"); throw e; }
}

export async function adjustPoints(userId, amount, reason, requestId) {
  const db = await getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const old = db.prepare("SELECT * FROM point_adjustments WHERE request_id=?").get(requestId);
    if (old && (old.user_id !== userId || old.amount !== amount || old.reason !== reason)) throw new Error("该操作编号已用于另一笔调整。");
    const user = db.prepare("SELECT id, username, points FROM users WHERE id=?").get(userId);
    if (!user) throw new Error("用户不存在。");
    if (!old) {
      db.prepare("UPDATE users SET points=points+? WHERE id=?").run(amount, userId);
      db.prepare("INSERT INTO point_adjustments(user_id,amount,reason,request_id) VALUES(?,?,?,?)").run(userId, amount, reason, requestId);
    }
    const updated = db.prepare("SELECT id, username, points FROM users WHERE id=?").get(userId);
    db.exec("COMMIT");
    return { ...updated, duplicate: Boolean(old) };
  } catch (e) { db.exec("ROLLBACK"); throw e; }
}

export async function reservePoints(userId, amount) {
  const result = await dbRun("UPDATE users SET points=points-? WHERE id=? AND points>=?", [amount, userId, amount]);
  return result.changes === 1;
}
export async function refundPoints(userId, amount) {
  if (amount > 0) await dbRun("UPDATE users SET points=points+? WHERE id=?", [amount, userId]);
}

const codeChars = "ABCDEFGHJKLMNOPQRSTUVWXYZ23456789";
function randomInvitationCode() {
  const part = () => Array.from({ length: 4 }, () => codeChars.charAt(crypto.randomInt(codeChars.length))).join("");
  return `IF-${part()}-${part()}`;
}

export async function generateInvitationCodes(count) {
  const created = [];
  while (created.length < count) {
    const code = randomInvitationCode();
    const exists = await dbGet("SELECT 1 FROM invitation_codes WHERE code = ?", [code]);
    if (exists) continue;
    await dbRun("INSERT INTO invitation_codes (code) VALUES (?)", [code]);
    created.push(code);
  }
  const unusedRows = await dbAll("SELECT code FROM invitation_codes WHERE is_used = 0 ORDER BY id ASC");
  await fs.writeFile(path.join(localDir, "unused_invitation_codes.txt"), unusedRows.map(r => r.code).join("\n"), "utf8");
  return created;
}
