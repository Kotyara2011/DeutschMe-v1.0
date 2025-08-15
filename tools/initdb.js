
import sqlite3 from "sqlite3";
import { open } from "sqlite";
import path from "path";
import { fileURLToPath } from "url";
const __filename = fileURLToPath(import.meta.url); const __dirname = path.dirname(__filename);
const dbPath = path.join(__dirname,"..","data","deutschme.sqlite");
(async()=>{
  const db = await open({ filename: dbPath, driver: sqlite3.Database });
  await db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE, username TEXT, password_hash TEXT, level TEXT DEFAULT 'A1', points INTEGER DEFAULT 0, prefs_json TEXT DEFAULT '{}', role TEXT DEFAULT 'user');
    CREATE TABLE IF NOT EXISTS levels (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE, name TEXT, order_index INTEGER);
    CREATE TABLE IF NOT EXISTS modules (id INTEGER PRIMARY KEY AUTOINCREMENT, level TEXT, title TEXT, order_index INTEGER);
    CREATE TABLE IF NOT EXISTS lessons (id INTEGER PRIMARY KEY AUTOINCREMENT, module_id INTEGER, title TEXT, order_index INTEGER, theory_md TEXT, vocab_json TEXT, exercise_pool_json TEXT, FOREIGN KEY(module_id) REFERENCES modules(id) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS progress (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, lesson_id INTEGER, score INTEGER DEFAULT 0, passed INTEGER DEFAULT 0, updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id,lesson_id), FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE, FOREIGN KEY(lesson_id) REFERENCES lessons(id) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS vocabulary (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, term TEXT, translation TEXT, ease REAL DEFAULT 2.5, interval_days INTEGER DEFAULT 0, next_review_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS forum_threads (id TEXT PRIMARY KEY, user_id INTEGER, title TEXT, body TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS badges (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, code TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(user_id,code), FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS exam_items (id INTEGER PRIMARY KEY AUTOINCREMENT, level TEXT, skill TEXT, stem TEXT, choices_json TEXT, correct_json TEXT, weight INTEGER DEFAULT 1);
    CREATE TABLE IF NOT EXISTS exam_results (id TEXT PRIMARY KEY, user_id INTEGER, level TEXT, score INTEGER, breakdown_json TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS certs (id TEXT PRIMARY KEY, user_id INTEGER, level TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE);
  `);
  const lvls=[["A1","Beginner",1],["A2","Elementary",2],["B1","Intermediate",3],["B2","Upper",4],["C1","Advanced",5],["C2","Mastery",6]];
  for(const [c,n,i] of lvls) await db.run("INSERT OR IGNORE INTO levels (code,name,order_index) VALUES (?,?,?)", c,n,i);
  console.log("DB ready:", dbPath); process.exit(0);
})();
