import sqlite3 from "sqlite3";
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

  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(dbPath, (err) => {
      if (err) {
        console.error("Failed to connect to SQLite database:", err.message);
        reject(err);
      } else {
        dbInstance = db;
        resolve(db);
      }
    });
  });
}

// Promise wrapper for run (INSERT, UPDATE, DELETE)
export async function dbRun(sql, params = []) {
  const db = await getDb();
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve({ id: this.lastID, changes: this.changes });
    });
  });
}

// Promise wrapper for get (Select single row)
export async function dbGet(sql, params = []) {
  const db = await getDb();
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

// Promise wrapper for all (Select multiple rows)
export async function dbAll(sql, params = []) {
  const db = await getDb();
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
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
export async function logGeneration(userId, contentPack, itemTitle, planName, status, errorMessage = null) {
  return dbRun(
    "INSERT INTO generation_logs (user_id, content_pack, item_title, plan_name, status, error_message) VALUES (?, ?, ?, ?, ?, ?)",
    [userId, contentPack, itemTitle, planName, status, errorMessage]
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
