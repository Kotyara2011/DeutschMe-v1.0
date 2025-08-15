
import express from "express";
import session from "express-session";
import SQLiteStoreFactory from "connect-sqlite3";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import bcrypt from "bcrypt";
import sqlite3 from "sqlite3";
import { open } from "sqlite";
import path from "path";
import { fileURLToPath } from "url";
import http from "http";
import { Server as SocketIOServer } from "socket.io";
import cors from "cors";
import csrf from "csurf";
import { v4 as uuidv4 } from "uuid";
import PDFDocument from "pdfkit";
import fs from "fs";
import multer from "multer";
import { z } from "zod";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const server = http.createServer(app);
const io = new SocketIOServer(server, { cors: { origin: true, credentials: true } });

// DB
const db = await open({ filename: path.join(__dirname, "data", "deutschme.sqlite"), driver: sqlite3.Database });

// Security
app.use(helmet());
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: "4mb" }));
app.use(express.urlencoded({ extended: true }));
const SQLiteStore = SQLiteStoreFactory(session);
app.use(session({
  store: new SQLiteStore({ db: "sessions.sqlite", dir: path.join(__dirname, "data") }),
  secret: process.env.SESSION_SECRET || "dev-secret-change-me",
  resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: false, maxAge: 1000*60*60*24*14 }
}));
app.use("/api/auth", rateLimit({ windowMs: 900000, max: 60 }));
app.use("/api/exam", rateLimit({ windowMs: 900000, max: 200 }));
const csrfProtection = csrf({ cookie: false });
app.use("/api", csrfProtection);

app.use(express.static(path.join(__dirname, "public")));

// helpers
function requireAuth(req,res,next){ if(!req.session.user) return res.status(401).json({error:"Not authenticated"}); next(); }
function safeUser(u){ if(!u) return null; const {id,email,username,level,points,prefs_json,role}=u; return {id,email,username,level,points,role,prefs: JSON.parse(prefs_json||"{}")}; }
async function award(uid, pts, badge){ await db.run("UPDATE users SET points=points+? WHERE id=?", pts, uid); if(badge){ const has = await db.get("SELECT 1 FROM badges WHERE user_id=? AND code=?", uid, badge); if(!has) await db.run("INSERT INTO badges (user_id, code) VALUES (?,?)", uid, badge); } }
const orderMap={A1:1,A2:2,B1:3,B2:4,C1:5,C2:6};

// AUTH
app.post("/api/auth/register", async (req,res)=>{
  const { email, username, password } = req.body;
  if(!email||!username||!password) return res.status(400).json({error:"Missing"});
  const hash = await bcrypt.hash(password,10);
  try{
    await db.run("INSERT INTO users (email,username,password_hash,level,points,prefs_json,role) VALUES (?,?,?,?,?,?,?)",
      email, username, hash, "A1", 0, JSON.stringify({lang:"en",showLeaderboard:true}), "user");
  }catch(e){ return res.status(400).json({error:"User exists"}); }
  const u = await db.get("SELECT * FROM users WHERE email=?", email);
  req.session.user = safeUser(u); res.json({user:safeUser(u)});
});
app.post("/api/auth/login", async (req,res)=>{
  const { email, password } = req.body;
  const u = await db.get("SELECT * FROM users WHERE email=?", email);
  if(!u) return res.status(401).json({error:"Invalid"});
  const ok = await bcrypt.compare(password, u.password_hash);
  if(!ok) return res.status(401).json({error:"Invalid"});
  req.session.user = safeUser(u); res.json({user:safeUser(u)});
});
app.post("/api/auth/logout", (req,res)=> req.session.destroy(()=>res.json({ok:true})));
app.get("/api/me",(req,res)=> res.json({user:safeUser(req.session.user||null)}));
app.post("/api/prefs", requireAuth, async (req,res)=>{
  await db.run("UPDATE users SET prefs_json=? WHERE id=?", JSON.stringify(req.body.prefs||{}), req.session.user.id);
  const u = await db.get("SELECT * FROM users WHERE id=?", req.session.user.id);
  req.session.user = safeUser(u); res.json({user:safeUser(u)});
});

// Courses
app.get("/api/courses", requireAuth, async (req,res)=>{
  const levels = await db.all("SELECT * FROM levels ORDER BY order_index");
  const modules = await db.all("SELECT * FROM modules ORDER BY level, order_index");
  const lessons = await db.all("SELECT * FROM lessons ORDER BY module_id, order_index");
  res.json({ levels, modules, lessons });
});

// Progress
app.get("/api/progress", requireAuth, async (req,res)=>{
  const uid=req.session.user.id;
  const prog = await db.all("SELECT * FROM progress WHERE user_id=?", uid);
  const exams = await db.all("SELECT * FROM exam_results WHERE user_id=? ORDER BY created_at DESC", uid);
  const badges = await db.all("SELECT code FROM badges WHERE user_id=?", uid);
  res.json({ prog, exams, badges: badges.map(b=>b.code) });
});
app.post("/api/progress/update", requireAuth, async (req,res)=>{
  const { lesson_id, score, passed } = req.body;
  const uid=req.session.user.id;
  const row = await db.get("SELECT * FROM progress WHERE user_id=? AND lesson_id=?", uid, lesson_id);
  if (row) await db.run("UPDATE progress SET score=?, passed=?, updated_at=CURRENT_TIMESTAMP WHERE id=?", score, passed?1:0, row.id);
  else await db.run("INSERT INTO progress (user_id, lesson_id, score, passed) VALUES (?,?,?,?)", uid, lesson_id, score, passed?1:0);
  await award(uid, passed?30:10, null);
  res.json({ok:true});
});

// SRS
app.get("/api/srs/queue", requireAuth, async (req,res)=>{
  const uid=req.session.user.id;
  const due = await db.all("SELECT * FROM vocabulary WHERE user_id=? AND (next_review_at IS NULL OR next_review_at<=datetime('now')) ORDER BY COALESCE(next_review_at,'1970-01-01') LIMIT 100", uid);
  res.json({due});
});
app.post("/api/srs/add", requireAuth, async (req,res)=>{
  const uid=req.session.user.id; const { term, translation } = req.body;
  await db.run("INSERT INTO vocabulary (user_id,term,translation) VALUES (?,?,?)", uid, term, translation||"");
  res.json({ok:true});
});
app.post("/api/srs/review", requireAuth, async (req,res)=>{
  const { vocab_id, rating } = req.body; // 0..3
  const uid=req.session.user.id;
  const row = await db.get("SELECT * FROM vocabulary WHERE id=? AND user_id=?", vocab_id, uid);
  if(!row) return res.status(404).json({error:"Not found"});
  let interval = row.interval_days||0; let ease = row.ease||2.5;
  switch(rating){ case 0: ease=Math.max(1.3,ease-0.2); interval=0; break; case 1: ease=Math.max(1.3,ease-0.05); interval=Math.max(1,Math.round(interval*1.3)); break; case 2: interval=interval===0?1:Math.round(interval*ease); break; case 3: ease+=0.1; interval=interval===0?3:Math.round(interval*(ease+0.2)); }
  const next = new Date(Date.now()+interval*864e5).toISOString();
  await db.run("UPDATE vocabulary SET interval_days=?, ease=?, next_review_at=? WHERE id=?", interval, ease, next, vocab_id);
  res.json({ok:true, next_review_at: next});
});

// AI endpoints
app.post("/api/ai/generate-quiz", requireAuth, async (req,res)=>{
  const { lesson_id, count=12 } = req.body;
  const lesson = await db.get("SELECT * FROM lessons WHERE id=?", lesson_id);
  if(!lesson) return res.status(404).json({error:"Lesson not found"});
  const pool = JSON.parse(lesson.exercise_pool_json||"[]");
  const taken = pool.slice(0, Math.min(count,pool.length));
  res.json({questions:taken});
});

app.post("/api/ai/evaluate-essay", requireAuth, async (req,res)=>{
  const { text } = req.body;
  if(!text || text.trim().length<80) return res.status(400).json({error:"Too short"});
  const rules = JSON.parse(fs.readFileSync(path.join(__dirname,"seed","grammar_rules.json"),"utf-8"));
  const mistakes = [];
  for(const r of rules){ const re = new RegExp(r.pattern, r.flags||"gi"); if(re.test(text)) mistakes.push(r.tip); }
  const wc = text.trim().split(/\s+/).length;
  let score = 55 + Math.min(25, Math.floor(wc/50)) - mistakes.length*2;
  score = Math.max(30, Math.min(98, score));
  res.json({ score, mistakes: [...new Set(mistakes)] });
});

app.post("/api/ai/pronunciation-score", requireAuth, async (req,res)=>{
  const { prompt, recognized } = req.body;
  if (!prompt || !recognized) return res.status(400).json({ error: "Missing fields" });
  const p = prompt.toLowerCase().replace(/[^a-zäöüß ]/g," ").split(/\s+/).filter(Boolean);
  const r = recognized.toLowerCase().replace(/[^a-zäöüß ]/g," ").split(/\s+/).filter(Boolean);
  const dp = Array(p.length+1).fill(0).map(()=>Array(r.length+1).fill(0));
  for (let i=0;i<=p.length;i++) dp[i][0]=i; for (let j=0;j<=r.length;j++) dp[0][j]=j;
  for (let i=1;i<=p.length;i++){ for (let j=1;j<=r.length;j++){ const cost=p[i-1]===r[j-1]?0:1; dp[i][j]=Math.min(dp[i-1][j]+1, dp[i][j-1]+1, dp[i-1][j-1]+cost); } }
  const dist=dp[p.length][r.length]; const maxLen=Math.max(p.length,r.length)||1; const similarity=Math.max(0,1-dist/maxLen); const score=Math.round(50 + similarity*50);
  res.json({ score, similarity });
});

// Dialogs (scripted branching)
app.get("/api/dialogs", requireAuth, async (req,res)=>{
  const dlg = JSON.parse(fs.readFileSync(path.join(__dirname,"seed","dialogs.json"),"utf-8"));
  res.json(dlg);
});

// Adaptive planner
app.get("/api/plan/next", requireAuth, async (req,res)=>{
  const uid = req.session.user.id;
  const user = await db.get("SELECT level FROM users WHERE id=?", uid);
  const prog = await db.all("SELECT lesson_id, score, passed FROM progress WHERE user_id=?", uid);
  // recommend next 3 lessons from current or next level with lowest scores
  const lessons = await db.all(`SELECT l.id, l.title, m.level FROM lessons l JOIN modules m ON m.id=l.module_id`);
  const scored = lessons.map(l=>{
    const p = prog.find(x=>x.lesson_id===l.id); return { ...l, s: p?p.score:0, done: p?p.passed:0 };
  }).filter(x=> x.level===user.level || (x.level==="A2"&&user.level==="A1") || (x.level==="B1"&&user.level==="A2") || (x.level==="B2"&&user.level==="B1") || (x.level==="C1"&&user.level==="B2") || (x.level==="C2"&&user.level==="C1"));
  scored.sort((a,b)=> (a.done - b.done) || (a.s - b.s));
  res.json({ recommendations: scored.slice(0,3) });
});

// Exams
app.post("/api/exam/start", requireAuth, async (req,res)=>{
  const { level } = req.body;
  const bank = await db.all("SELECT * FROM exam_items WHERE level=? ORDER BY id", level);
  const skills = ["grammar","vocab","reading","listening","writing","speaking"];
  const pick = [];
  for(const s of skills){
    const arr = bank.filter(i=>i.skill===s);
    for(let i=0;i<Math.min(5, arr.length); i++) pick.push(arr[i]); // 30 items total
  }
  const examId = uuidv4();
  req.session.exam = { id: examId, level, items: pick.map(i=>i.id), answers: {} };
  res.json({ examId, items: pick.map(i=>({ id:i.id, skill:i.skill, stem:i.stem, choices: JSON.parse(i.choices_json||"[]") })) });
});
app.post("/api/exam/answer", requireAuth, async (req,res)=>{ const e=req.session.exam; if(!e) return res.status(400).json({error:"No exam"}); e.answers[req.body.item_id]=req.body.answer; res.json({ok:true}); });
app.post("/api/exam/finish", requireAuth, async (req,res)=>{
  const e = req.session.exam; if(!e) return res.status(400).json({error:"No exam"});
  const ids = e.items.map(Number);
  const rows = await db.all(`SELECT id, correct_json, skill, weight FROM exam_items WHERE id IN (${ids.map(()=>"?").join(",")})`, ids);
  let total=0,gained=0; const perSkill={};
  for(const r of rows){
    const corr = JSON.parse(r.correct_json||"[]"); const ans=e.answers[r.id];
    const ok = JSON.stringify(corr)===JSON.stringify(ans);
    const w=r.weight||1; total+=w; if(ok) gained+=w;
    perSkill[r.skill]=perSkill[r.skill]||{total:0,gained:0}; perSkill[r.skill].total+=w; if(ok) perSkill[r.skill].gained+=w;
  }
  const score = Math.round(gained/Math.max(1,total)*100);
  const uid=req.session.user.id; const resId=uuidv4();
  await db.run("INSERT INTO exam_results (id,user_id,level,score,breakdown_json) VALUES (?,?,?,?,?)", resId, uid, e.level, score, JSON.stringify(perSkill));
  if (score>=75 && orderMap[e.level]>=orderMap[req.session.user.level]){
    await db.run("UPDATE users SET level=? WHERE id=?", e.level, uid); await award(uid, 200, `PASS_${e.level}`);
  } else { await award(uid, 60, null); }
  req.session.exam=null; res.json({ score, breakdown: perSkill, resultId: resId });
});

// Exam report PDF
app.get("/api/exam/report/:id", requireAuth, async (req,res)=>{
  const r = await db.get("SELECT * FROM exam_results WHERE id=? AND user_id=?", req.params.id, req.session.user.id);
  if(!r) return res.status(404).json({error:"Not found"});
  const user = await db.get("SELECT username FROM users WHERE id=?", req.session.user.id);
  const doc = new PDFDocument({ size:"A4", margin:50 });
  const file = path.join(__dirname,"data",`exam_report_${r.id}.pdf`);
  doc.pipe(fs.createWriteStream(file));
  // header
  doc.rect(0,0,595,80).fill("#000");
  doc.fill("#ffcc00").fontSize(22).text("DeutschMe PRO — Exam Report", 50, 25);
  doc.moveDown(2); doc.fill("#fff").fontSize(12).text(`User: ${user.username}    Level: ${r.level}    Score: ${r.score}%`);
  doc.moveDown();
  // breakdown
  doc.fill("#eee").fontSize(14).text("Skill breakdown:", { underline:true }); doc.moveDown(0.5);
  const br = JSON.parse(r.breakdown_json);
  for(const k of Object.keys(br)){
    const s = br[k]; const pct = Math.round((s.gained/Math.max(1,s.total))*100);
    doc.fill("#eee").fontSize(12).text(`${k}: ${pct}%  (${s.gained}/${s.total})`);
  }
  doc.moveDown();
  // recommendations
  doc.fill("#ffcc00").fontSize(14).text("Recommendations:");
  doc.fill("#eee").fontSize(12).list([
    "Focus weakest skills first (≤60%).",
    "Complete 3 recommended lessons in the planner.",
    "Do SRS reviews daily (≥20 cards)."
  ]);
  // verification code
  doc.moveDown(2);
  doc.fill("#d00").fontSize(10).text(`Verification code: ${r.id}`);
  doc.fill("#888").text("Verify at /api/certificates/verify/:code (GET while logged in).");
  doc.end();
  doc.on("finish", ()=> res.download(file));
});

// Certificates + verification
app.get("/api/certificates/:level", requireAuth, async (req,res)=>{
  const level = req.params.level; const uid=req.session.user.id;
  const user = await db.get("SELECT username FROM users WHERE id=?", uid);
  const doc = new PDFDocument({ size:"A4", margin:50 });
  const file = path.join(__dirname,"data",`certificate_${uid}_${level}.pdf`);
  doc.pipe(fs.createWriteStream(file));
  doc.rect(0,0,595,842).fill("#111");
  doc.fill("#ffcc00").fontSize(28).text("DeutschMe Certificate", { align:"center" });
  doc.moveDown(); doc.fill("#fff").fontSize(18).text(`This certifies that ${user.username}`, { align:"center" });
  doc.text(`reached level ${level} (CEFR) on ${new Date().toLocaleDateString()}.`, { align:"center" });
  const code = uuidv4(); await db.run("INSERT INTO certs (id,user_id,level) VALUES (?,?,?)", code, uid, level);
  doc.moveDown(2); doc.fill("#d00").fontSize(12).text(`Verification code: ${code}`, { align:"center" });
  doc.end(); doc.on("finish", ()=> res.download(file));
});
app.get("/api/certificates/verify/:code", requireAuth, async (req,res)=>{
  const c = await db.get("SELECT * FROM certs WHERE id=? AND user_id=?", req.params.code, req.session.user.id);
  res.json({ valid: !!c, level: c?.level || null });
});

// Leaderboard / badges
app.get("/api/leaderboard", requireAuth, async (req,res)=>{
  const top = await db.all("SELECT username, level, points FROM users ORDER BY points DESC LIMIT 100");
  const badges = await db.all("SELECT user_id, code FROM badges");
  res.json({ top, badges });
});

// Forum
app.get("/api/forum", requireAuth, async (req,res)=>{
  const threads = await db.all("SELECT t.*, u.username FROM forum_threads t JOIN users u ON u.id=t.user_id ORDER BY created_at DESC LIMIT 100");
  res.json({ threads });
});
app.post("/api/forum", requireAuth, async (req,res)=>{
  const id=uuidv4(); await db.run("INSERT INTO forum_threads (id,user_id,title,body) VALUES (?,?,?,?)", id, req.session.user.id, req.body.title, req.body.body);
  await award(req.session.user.id, 10, "FORUM_STARTER"); res.json({ok:true,id});
});

// Admin (CRUD)
function requireAdmin(req,res,next){ if(!req.session.user) return res.status(401).json({error:"No"}); if(req.session.user.role!=="admin") return res.status(403).json({error:"Forbidden"}); next(); }
app.get("/api/admin/lessons", requireAuth, requireAdmin, async (req,res)=>{
  const rows = await db.all("SELECT l.*, m.title AS module_title FROM lessons l JOIN modules m ON m.id=l.module_id ORDER BY m.level, l.order_index");
  res.json(rows);
});
app.post("/api/admin/lessons/update", requireAuth, requireAdmin, async (req,res)=>{
  const { id, theory_md } = req.body; await db.run("UPDATE lessons SET theory_md=? WHERE id=?", theory_md, id); res.json({ok:true});
});
app.post("/api/admin/exam-items/create", requireAuth, requireAdmin, async (req,res)=>{
  const { level, skill, stem, choices, correct } = req.body;
  await db.run("INSERT INTO exam_items (level,skill,stem,choices_json,correct_json,weight) VALUES (?,?,?,?,?,1)", level,skill,stem,JSON.stringify(choices),JSON.stringify(correct));
  res.json({ok:true});
});

// Audio upload
const upload = multer({ dest: path.join(__dirname,"data","uploads") });
app.post("/api/audio/upload", requireAuth, upload.single("audio"), (req,res)=>{
  res.json({ ok:true, file: req.file.filename });
});

// Chat
io.on("connection",(socket)=>{
  socket.on("join-level",(level)=>{ for(const l of ["A1","A2","B1","B2","C1","C2"]) socket.leave(l); socket.join(level); io.to(level).emit("system",`Neue Nachricht im Raum ${level}`); });
  socket.on("message",(m)=>{ if(!m?.level||!m?.text) return; io.to(m.level).emit("message",{ username:m.username||"User", text:m.text, ts:Date.now() }); });
});

// SPA
app.get("*",(req,res)=> res.sendFile(path.join(__dirname,"public","index.html")));

const PORT = process.env.PORT || 3000;
server.listen(PORT, ()=> console.log("DeutschMe PRO PLUS http://localhost:"+PORT));
