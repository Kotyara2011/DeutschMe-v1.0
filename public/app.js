const state={user:null,csrf:null,socket:null,dict:{}};

async function loadLang(lang){ try{ const r=await fetch(`/i18n/${lang}.json`); state.dict=await r.json(); document.querySelectorAll("[data-i18n]").forEach(el=> el.textContent=state.dict[el.dataset.i18n]||el.textContent ); }catch{} }
async function api(path,opts={}){ opts.headers=Object.assign({"Content-Type":"application/json","CSRF-Token":state.csrf||""},opts.headers||{}); const r=await fetch(path,opts); const d=await r.json().catch(()=>({})); if(!r.ok) throw new Error(d.error||"Request failed"); return d; }
function show(id){ for(const k of ["auth","dashboard","courses","review","exam","dialogs","forum","chat","admin","settings"]) document.getElementById(k).classList.add("hidden"); document.getElementById(id).classList.remove("hidden"); }
async function boot(){ const ct=await fetch("/api/csrf-token").then(r=>r.json()); state.csrf=ct.csrfToken; const me=await fetch("/api/me").then(r=>r.json()); state.user=me.user; renderUser(); if(state.user){ await loadLang(state.user.prefs?.lang||"en"); await loadDashboard(); show("dashboard"); }else{ await loadLang("en"); show("auth"); } }
boot();

function renderUser(){ const box=document.getElementById("userbox"); if(!state.user){ box.innerHTML=""; return; } box.innerHTML=`<span>${state.user.username} · <b>${state.user.points}</b> pts</span><button id="logoutBtn" class="navbtn">Logout</button>`; document.getElementById("logoutBtn").onclick=async()=>{ await api("/api/auth/logout",{method:"POST"}); location.reload(); }; }
document.querySelectorAll("nav .navbtn").forEach(b=> b.onclick = async ()=>{ const id=b.dataset.nav; if(id==="courses") await loadCourses(); if(id==="review") await loadSRS(); if(id==="exam") renderExamHome(); if(id==="dialogs") await loadDialogs(); if(id==="forum") await loadForum(); if(id==="chat") ensureSocket(); if(id==="admin") await loadAdmin(); if(id==="settings") initSettings(); show(id); });

// Auth
document.getElementById("registerForm").onsubmit=async(e)=>{ e.preventDefault(); const data=Object.fromEntries(new FormData(e.target).entries()); try{ const r=await api("/api/auth/register",{method:"POST",body:JSON.stringify(data)}); state.user=r.user; renderUser(); await loadDashboard(); show("dashboard"); }catch(err){ alert(err.message); } };
document.getElementById("loginForm").onsubmit=async(e)=>{ e.preventDefault(); const data=Object.fromEntries(new FormData(e.target).entries()); try{ const r=await api("/api/auth/login",{method:"POST",body:JSON.stringify(data)}); state.user=r.user; renderUser(); await loadDashboard(); show("dashboard"); }catch(err){ alert(err.message); } };

async function loadDashboard(){ document.getElementById("st-level").textContent=state.user.level; document.getElementById("st-points").textContent=state.user.points; document.getElementById("st-streak").textContent=Math.floor(Math.random()*10)+1;
  const lb=await api("/api/leaderboard"); document.getElementById("leaderboard").innerHTML=lb.top.slice(0,10).map(x=>`<li>${x.username} — ${x.points} pts</li>`).join("");
  const pg=await api("/api/progress"); document.getElementById("badges").innerHTML=(pg.badges||[]).map(c=>`<span class="badge">${c}</span>`).join("")||"No badges yet.";
  const plan=await api("/api/plan/next"); document.getElementById("planner").innerHTML=plan.recommendations.map(r=>`<li>${r.level}: ${r.title}</li>`).join("")||"<li>You're all set!</li>";
  document.getElementById("recent-exams").innerHTML=(pg.exams||[]).slice(0,5).map(x=>`<div class="panel">Level ${x.level}, ${x.score}% — <a href="/api/exam/report/${x.id}">PDF report</a></div>`).join("")||"—";
}

// Courses
async function loadCourses(){ const d=await api("/api/courses"); const lv=document.getElementById("levels"); lv.innerHTML=d.levels.map(l=>`<span class="badge">${l.code}</span>`).join("");
  const mBox=document.getElementById("modules"); mBox.innerHTML=""; d.modules.forEach(m=>{ const el=document.createElement("div"); el.className="module"; el.innerHTML=`<h4>${m.level}: ${m.title}</h4><button data-mid="${m.id}">Open</button>`; el.querySelector("button").onclick=()=> loadLessons(m.id, d.lessons); mBox.appendChild(el); }); }
function loadLessons(mid, lessons){ const list=document.getElementById("lessons"); list.innerHTML=""; lessons.filter(l=>l.module_id===mid).forEach(l=>{ const el=document.createElement("div"); el.className="lesson"; el.innerHTML=`<h4>${l.title}</h4><div class="panel" style="white-space:pre-wrap">${l.theory_md}</div><div class="row"><button data-lid="${l.id}" class="quiz-btn">Practice</button></div><div id="lesson-${l.id}"></div>`; list.appendChild(el); });
  list.querySelectorAll(".quiz-btn").forEach(b=> b.onclick=()=> launchLesson(+b.dataset.lid)); }
async function launchLesson(lesson_id){ const panel=document.getElementById(`lesson-${lesson_id}`); panel.innerHTML=""; const res=await api("/api/ai/generate-quiz",{method:"POST",body:JSON.stringify({lesson_id,count:10})}); let score=0;
  res.questions.forEach((q,i)=>{ const div=document.createElement("div"); div.className="panel"; div.innerHTML=`<b>${i+1}. ${q.prompt||q.stem||q.id}</b><br>${(q.choices||["—"]).map((c,idx)=>`<label><input type="radio" name="q${i}" value="${idx}"> ${c}</label>`).join("<br>")}`; panel.appendChild(div); });
  const btn=document.createElement("button"); btn.textContent="Submit"; btn.onclick=async()=>{ const radios=[...panel.querySelectorAll("input[type=radio]:checked")]; res.questions.forEach((q,i)=>{ if(radios[i] && +radios[i].value===(q.answerIndex??0)) score += Math.round(100/res.questions.length); }); await api("/api/progress/update",{method:"POST",body:JSON.stringify({lesson_id,score,passed:score>=70})}); alert(`Score ${score}`); }; panel.appendChild(btn); }

// SRS & Speaking
async function loadSRS(){ document.getElementById("add-term-btn").onclick=async()=>{ const term=document.getElementById("add-term").value.trim(); const translation=document.getElementById("add-tr").value.trim(); if(!term) return; await api("/api/srs/add",{method:"POST",body:JSON.stringify({term,translation})}); document.getElementById("add-term").value=""; document.getElementById("add-tr").value=""; await loadSRS(); };
  const box=document.getElementById("srs-queue"); const data=await api("/api/srs/queue"); box.innerHTML=""; if(!data.due.length){ box.textContent="Nothing due."; return; }
  data.due.forEach(card=>{ const el=document.createElement("div"); el.className="panel"; el.innerHTML=`<b>${card.term}</b> — ${card.translation||""}<div class="row" style="margin-top:8px"><button data-id="${card.id}" data-r="0">Again</button><button data-id="${card.id}" data-r="1">Hard</button><button data-id="${card.id}" data-r="2">Good</button><button data-id="${card.id}" data-r="3">Easy</button></div>`; el.querySelectorAll("button").forEach(b=> b.onclick=async()=>{ await api("/api/srs/review",{method:"POST",body:JSON.stringify({vocab_id:+b.dataset.id,rating:+b.dataset.r})}); el.remove(); }); box.appendChild(el); });
  // speaking
  const recBtn=document.getElementById("rec-btn"); const sttBtn=document.getElementById("stt-btn"); const scoreBtn=document.getElementById("score-btn"); const out=document.getElementById("stt-out"); const sc=document.getElementById("score-out");
  let media,rec,chunks=[];
  recBtn.onclick=async()=>{ media=await navigator.mediaDevices.getUserMedia({audio:true}); rec=new MediaRecorder(media); rec.ondataavailable=e=> chunks.push(e.data); rec.onstop=async()=>{ const blob=new Blob(chunks,{type:"audio/webm"}); chunks=[]; const fd=new FormData(); fd.append("audio", blob, "rec.webm"); await fetch("/api/audio/upload",{method:"POST",body:fd, headers: {"CSRF-Token": state.csrf||""}}); alert("Uploaded"); }; rec.start(); setTimeout(()=>rec.stop(), 5000); };
  sttBtn.onclick=()=>{ const SpeechRec = window.SpeechRecognition||window.webkitSpeechRecognition; if(!SpeechRec){ out.textContent="No STT"; return; } const r=new SpeechRec(); r.lang="de-DE"; r.onresult=(e)=>{ out.textContent=e.results[0][0].transcript; }; r.start(); };
  scoreBtn.onclick=async()=>{ const ref=document.getElementById("speak-text").value; const rec= document.getElementById("stt-out").textContent; if(!ref||!rec) return alert("Enter text and STT first"); const r=await api("/api/ai/pronunciation-score",{method:"POST",body:JSON.stringify({prompt:ref,recognized:rec})}); sc.textContent=`Score ${r.score} (sim=${(r.similarity*100|0)}%)`; };
}

// Dialogs
async function loadDialogs(){ const data=await api("/api/dialogs"); const list=document.getElementById("dlg-list"); const box=document.getElementById("dlg-box"); list.innerHTML=""; box.innerHTML="";
  data.forEach(d=>{ const el=document.createElement("div"); el.className="module"; el.innerHTML=`<h4>${d.level}: ${d.title}</h4><button>Open</button>`; el.querySelector("button").onclick=()=> runDialog(d); list.appendChild(el); });
  function runDialog(d){ box.innerHTML=""; let idx=0; let score=0;
    function step(){ const t=d.turns[idx]; if(!t){ box.innerHTML+=`<div class="panel"><b>Ende.</b> Score: ${score}</div>`; return; }
      if(t.npc){ box.innerHTML+=`<div class="panel"><b>${t.npc}:</b> ${t.text}</div>`; idx++; step(); return; }
      if(t.user_choices){ const div=document.createElement("div"); div.className="panel"; div.innerHTML=t.user_choices.map((c,i)=>`<button data-i="${i}">${c.text}</button>`).join(" "); div.querySelectorAll("button").forEach(b=> b.onclick=()=>{ const c=t.user_choices[+b.dataset.i]; score+=c.score||0; if(c.tip) alert(c.tip); idx=c.next||idx+1; step(); div.remove(); }); box.appendChild(div); return; }
      if(t.user_input){ const div=document.createElement("div"); div.className="panel"; div.innerHTML=`<input id="dlg-inp" placeholder="Antwort..."> <button>OK</button>`; const btn=div.querySelector("button"); btn.onclick=()=>{ const v=div.querySelector("#dlg-inp").value.toLowerCase(); if(t.user_input.expect && !v.includes(t.user_input.expect.toLowerCase())){ alert(t.user_input.tip||"Try again"); score-=1; } else { score+=2; idx++; step(); } div.remove(); }; box.appendChild(div); return; }
    }
    step();
  }
}

// Exam
function renderExamHome(){ document.getElementById("exam-box").innerHTML=""; }
document.getElementById("start-exam").onclick=async()=>{ const level=document.getElementById("exam-level").value; const data=await api("/api/exam/start",{method:"POST",body:JSON.stringify({level})}); const box=document.getElementById("exam-box"); box.innerHTML="";
  data.items.forEach((it,i)=>{ const div=document.createElement("div"); div.className="panel"; div.innerHTML=`<b>${i+1}. [${it.skill}] ${it.stem}</b><br>${(it.choices||["—"]).map((c,idx)=>`<label><input type="radio" name="e${it.id}" value="${idx}"> ${c}</label>`).join("<br>")}`; box.appendChild(div); div.querySelectorAll("input[type=radio]").forEach(r=> r.onchange=()=> api("/api/exam/answer",{method:"POST",body:JSON.stringify({item_id:it.id,answer:[+r.value]})})); });
  const done=document.createElement("button"); done.textContent="Finish"; done.onclick=async()=>{ const r=await api("/api/exam/finish",{method:"POST",body:JSON.stringify({})}); alert(`Exam score: ${r.score}%`); box.insertAdjacentHTML("beforeend", `<div class="panel"><a href="/api/exam/report/${r.resultId}">Download report (PDF)</a></div>`); }; box.appendChild(done);
};

// Forum
document.getElementById("newThread").onsubmit=async(e)=>{ e.preventDefault(); const data=Object.fromEntries(new FormData(e.target).entries()); await api("/api/forum",{method:"POST",body:JSON.stringify(data)}); e.target.reset(); await loadForum(); };
async function loadForum(){ const data=await api("/api/forum"); document.getElementById("threads").innerHTML=data.threads.map(t=>`<div class="panel"><b>${t.title}</b><br><small>${t.username} — ${new Date(t.created_at).toLocaleString()}</small><p>${t.body}</p></div>`).join(""); }

// Chat
function ensureSocket(){ if(state.socket) return; const s=io(); state.socket=s; s.on("system", m=> addMsg({username:"System",text:m})); s.on("message", addMsg); }
function addMsg({username,text}){ const b=document.getElementById("chat-box"); const d=document.createElement("div"); d.className="msg"; d.innerHTML=`<span class="u">${username}</span>: ${text}`; b.appendChild(d); b.scrollTop=b.scrollHeight; }
document.getElementById("join-chat").onclick=()=>{ ensureSocket(); const l=document.getElementById("chat-level").value; state.socket.emit("join-level", l); };
document.getElementById("chat-send").onclick=()=>{ if(!state.socket) return; const l=document.getElementById("chat-level").value; const t=document.getElementById("chat-input").value; if(!t) return; state.socket.emit("message",{ level:l, username: state.user.username, text:t }); document.getElementById("chat-input").value=""; };

// Admin
async function loadAdmin(){ const box=document.getElementById("admin-lessons"); box.innerHTML=""; try{ const rows=await api("/api/admin/lessons"); rows.slice(0,50).forEach(r=>{ const el=document.createElement("div"); el.className="panel"; el.innerHTML=`<b>${r.module_title} → ${r.title}</b><textarea data-id="${r.id}">${r.theory_md}</textarea><button data-id="${r.id}">Save</button>`; el.querySelector("button").onclick=async()=>{ const text=el.querySelector("textarea").value; await api("/api/admin/lessons/update",{method:"POST",body:JSON.stringify({id:r.id,theory_md:text})}); alert("Saved"); }; box.appendChild(el); }); } catch(e){ box.innerHTML="Only admins can access."; }
  document.getElementById("ex-create").onclick=async()=>{ const level=document.getElementById("ex-level").value; const skill=document.getElementById("ex-skill").value; const stem=document.getElementById("ex-stem").value; const choices=JSON.parse(document.getElementById("ex-choices").value||"[]"); const correct=JSON.parse(document.getElementById("ex-correct").value||"[]"); await api("/api/admin/exam-items/create",{method:"POST",body:JSON.stringify({level,skill,stem,choices,correct})}); alert("Created"); };
}

// Settings
function initSettings(){ const lb=document.getElementById("toggle-lb"); const lang=document.getElementById("ui-lang"); lb.checked=(state.user.prefs?.showLeaderboard??true); lang.value=state.user.prefs?.lang||"en"; lb.onchange=savePrefs; lang.onchange=async()=>{ await savePrefs(); await loadLang(lang.value); }; }
async function savePrefs(){ const prefs={ showLeaderboard: document.getElementById("toggle-lb").checked, lang: document.getElementById("ui-lang").value }; const r=await api("/api/prefs",{method:"POST",body:JSON.stringify({prefs})}); state.user=r.user; renderUser(); }
