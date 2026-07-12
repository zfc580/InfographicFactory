import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Store database file in the .local folder
const localDir = path.join(__dirname, "..", ".local");
const dbPath = path.join(localDir, "saas.db");

let dbInstance = null;

// Ensure database connection
async function getDb() {
  if (dbInstance) return dbInstance;
  
  // Make sure .local directory exists
  await fs.mkdir(localDir, { recursive: true });

  dbInstance = new DatabaseSync(dbPath);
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
  
  // Create users table
  await dbRun(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      quota INTEGER NOT NULL DEFAULT 0,
      custom_items TEXT DEFAULT '[]',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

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
        code += chars.charAt(Math.floor(Math.random() * chars.length));
      }
      code += "-";
      for (let j = 0; j < 4; j++) {
        code += chars.charAt(Math.floor(Math.random() * chars.length));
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
  return dbGet("SELECT * FROM users WHERE LOWER(username) = LOWER(?)", [username]);
}

// Helper: Query user by ID
export async function getUserById(id) {
  return dbGet("SELECT id, username, quota, created_at FROM users WHERE id = ?", [id]);
}

// Helper: Create a new user
export async function createUser(username, passwordHash, initialQuota = 10) {
  return dbRun(
    "INSERT INTO users (username, password_hash, quota) VALUES (?, ?, ?)",
    [username, passwordHash, initialQuota]
  );
}

// Helper: Deduct quota
export async function deductUserQuota(userId, amount) {
  return dbRun(
    "UPDATE users SET quota = MAX(0, quota - ?) WHERE id = ?",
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
