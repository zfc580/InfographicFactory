import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { localDir } from "../src/runtime.js";

const mode = process.argv[2];
if (!["floor100", "bonus70"].includes(mode)) throw new Error("请明确指定 floor100（补足100）或 bonus70（补发70）；未指定时不修改数据。");
const file = path.join(localDir, "saas.db");
if (!fs.existsSync(file)) throw new Error("本地数据库不存在。");
const db = new DatabaseSync(file);
try {
  const name = "welcome-100-existing-users-v1";
  if (db.prepare("SELECT name FROM app_migrations WHERE name=?").get(name)) {
    console.log("本次老用户补分已执行过，未重复加分。");
  } else {
    const backup = path.join(localDir, `saas-before-welcome-${Date.now()}.db`);
    db.prepare("VACUUM INTO ?").run(backup);
    db.exec("BEGIN IMMEDIATE");
    try {
      let count = 0;
      for (const user of db.prepare("SELECT id, points FROM users").all()) {
        const amount = mode === "floor100" ? Math.max(0, 100 - user.points) : 70;
        if (!amount) continue;
        db.prepare("UPDATE users SET points=points+? WHERE id=?").run(amount, user.id);
        db.prepare("INSERT INTO point_adjustments(user_id,amount,reason,request_id) VALUES(?,?,?,?)").run(user.id, amount,
          mode === "floor100" ? "内测老用户一次性补足100积分" : "内测老用户补发70积分", `${name}-${user.id}`);
        count++;
      }
      db.prepare("INSERT INTO app_migrations(name) VALUES(?)").run(name);
      db.exec("COMMIT");
      console.log(JSON.stringify({ updatedUsers:count, mode, backup }));
    } catch (error) { db.exec("ROLLBACK"); throw error; }
  }
} finally { db.close(); }
