
import sqlite3 from "sqlite3";
import { open } from "sqlite";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs";
const __filename = fileURLToPath(import.meta.url); const __dirname = path.dirname(__filename);
const dbPath = path.join(__dirname,"..","data","deutschme.sqlite");
(async()=>{
  const db = await open({ filename: dbPath, driver: sqlite3.Database });
  const curriculum = JSON.parse(fs.readFileSync(path.join(__dirname,"..","seed","curriculum.json"),"utf-8"));
  const examBank = JSON.parse(fs.readFileSync(path.join(__dirname,"..","seed","exam_bank.json"),"utf-8"));
  for(const level of Object.keys(curriculum)){
    let mOrder=1;
    for(const mod of curriculum[level]){
      await db.run("INSERT INTO modules (level,title,order_index) VALUES (?,?,?)", level, mod.title, mOrder++);
      const moduleRow = await db.get("SELECT id FROM modules WHERE level=? AND title=?", level, mod.title);
      let lOrder=1;
      for(const lesson of mod.lessons){
        await db.run("INSERT INTO lessons (module_id,title,order_index,theory_md,vocab_json,exercise_pool_json) VALUES (?,?,?,?,?,?)",
          moduleRow.id, lesson.title, lOrder++, lesson.theory_md, JSON.stringify(lesson.vocab||[]), JSON.stringify(lesson.exercises||[]));
      }
    }
  }
  for(const item of examBank){
    await db.run("INSERT INTO exam_items (level,skill,stem,choices_json,correct_json,weight) VALUES (?,?,?,?,?,1)", item.level,item.skill,item.stem,JSON.stringify(item.choices),JSON.stringify(item.correct));
  }
  console.log("Seeded curriculum & exam bank.");
  process.exit(0);
})();
