// BUILD: EFFECTS+TTS-EXT • marker=EFX-TTS-V7
import express from "express";
import cors from "cors";
import morgan from "morgan";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { spawn } from "node:child_process";

dotenv.config();

// ---- project libs (expected to exist) ----
import { getProjectsRoot, ensureProject } from "../lib-projects/paths.js";
import { readJson, writeJsonAtomic } from "../lib-projects/io.js";
import { buildSubtitles } from "../lib-projects/subsBuilder.js";
import { generateMeta } from "../lib-projects/metaBuilder.js";
import { ffprobeDurationMs } from "../lib-projects/probe.js";


// --- Helper: robust audio duration (ms)
async function safeAudioDurationMs(absPath, ttsMeta, fallbackText) {
  // Try ffprobe first
  try {
    const ms = await ffprobeDurationMs(absPath);
    if (ms && isFinite(ms) && ms > 0) return ms;
  } catch(e) {}
  // Try ttsMeta durations if available
  try {
    const items = Array.isArray(ttsMeta?.items) ? ttsMeta.items : [];
    const base = path.basename(absPath).toLowerCase();
    for (let i=0;i<items.length;i++){
      const it = items[i];
      const file = String(it?.file||'').toLowerCase();
      if (file && (file===base || file.endsWith('/'+base))) {
        const ms = Number(it.durMs || it.durationMs || (it.duration ? it.duration*1000 : 0));
        if (ms && isFinite(ms) && ms > 0) return ms;
      }
    }
  } catch(e) {}
  // Fallback: estimate by text length (heuristic 90ms/char, min 1500ms, max 20000ms)
  const chars = String(fallbackText||'').length;
  const est = Math.max(1500, Math.min(20000, Math.round(chars * 90)));
  return est;
}
const app = express();

// Version check route
app.get('/api/__version', (req, res) => {
  res.json({ ok: true, marker: 'EFX-TTS-V7', build: '2025-08-19T07:00:00+09:00' });
});
app.use(cors());
app.use(express.json({ limit: "10mb" }));
app.use(morgan("dev"));

const PORT = Number(process.env.PORT || 3301);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

function sseHeaders(res) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
  });
}
function sseSend(res, event, data) {
  try {
    res.write("event: " + event + "\n");
    res.write("data: " + JSON.stringify(data) + "\n\n");
  } catch (e) {}
}
function pct(cur, total) { if (!total) return 0; const v = Math.round((cur/total)*100); return Math.max(0, Math.min(100, v)); }
function replaceAll(s, f, r){ return String(s).split(f).join(r); }
function removeLeadingDots(s){ let i=0; while (i<s.length && s[i]===".") i++; return s.slice(i); }
function safeStr(v){ if (typeof v!=="string") return ""; const fwd=replaceAll(v,"\\","/"); return removeLeadingDots(fwd); }
function tailLines(s, n){ const N=n||30; const t=String(s||""); const arr=replaceAll(t,"\r","\n").split("\n"); return arr.slice(-N).join("\n"); }
function hasSpace(a){ for (let i=0;i<a.length;i++){ const c=a[i]; if (c===" "||c==="\t"||c==="\n") return true; } return false; }
function quoteArg(a){ return hasSpace(a)?("\""+String(a).replace(/"/g,'\\"')+"\""):a; }
function parseOutTimeMs(chunk){ const s=String(chunk||""); const k="out_time_ms="; const i=s.lastIndexOf(k); if (i===-1) return null; let j=i+k.length, num=""; while(j<s.length){ const c=s[j]; if (c<"0"||c>"9") break; num+=c; j++; } return num?Number(num):null; }
function extOK(name){ const n=String(name||"").toLowerCase(); return n.endsWith(".jpg")||n.endsWith(".jpeg")||n.endsWith(".png")||n.endsWith(".webp"); }
function listImages(absDir){ try{ const files=fs.readdirSync(absDir); const out=[]; for (let i=0;i<files.length;i++){ const f=files[i]; const p=path.join(absDir,f); try{ const st=fs.statSync(p); if (st.isFile() && extOK(f)) out.push(path.basename(p)); }catch(e){} } return out; }catch(e){ return []; } }
function msToFrames(ms, fps){ return Math.max(0, Math.round((Number(ms)||0)/1000 * fps)); }

const adminRoot = path.resolve(__dirname, "../sequencer-admin/public");
app.use("/", express.static(adminRoot, { index: "index.html", extensions: ["html"] }));

app.get("/p/:slug/*", (req,res)=>{
  try {
    const slug = req.params.slug;
    const base = ensureProject(slug);
    const relRaw = req.params[0] || "";
    const rel = String(relRaw).replace(/^[\\\/]+/, "");
    function within(x){ return x.indexOf(base)===0; }
    function isFile(x){ try { return fs.existsSync(x) && fs.statSync(x).isFile(); } catch(e){ return false; } }
    let abs = path.resolve(base, rel);
    if (!(within(abs) && isFile(abs))) {
      const alt = path.resolve(base, "images", rel);
      if (within(alt) && isFile(alt)) abs = alt;
    }
    if (!within(abs)) return res.status(400).send("Invalid path");
    if (!isFile(abs)) return res.status(404).send("Not found");
    res.sendFile(abs);
  } catch(e){ res.status(500).send(String(e.message||e)); }
});

app.get("/api/projects", async (req, res) => {
  try {
    const root = getProjectsRoot();
    try { await fs.promises.mkdir(root, { recursive: true }); } catch(e){}
    const dirents = await fs.promises.readdir(root, { withFileTypes: true });
    let slugs = [];
    for (let i=0;i<dirents.length;i++){ const d=dirents[i];
      if (d && d.isDirectory && d.isDirectory()) slugs.push(d.name);
      else if (d && d.name) { try{ const st=fs.statSync(path.join(root,d.name)); if (st.isDirectory()) slugs.push(d.name); }catch(e){} }
    }
    const q = String(req.query.q||"").trim().toLowerCase();
    if (q) slugs = slugs.filter(function(s){ return String(s).toLowerCase().indexOf(q)!==-1; });
    function countImages(absDir){ try{ const files=fs.readdirSync(absDir); let c=0; for (let i=0;i<files.length;i++){ const f=files[i]; try{ const st=fs.statSync(path.join(absDir,f)); if (st.isFile() && extOK(f)) c++; }catch(e){} } return c; }catch(e){ return 0; } }
    function countTTS(absDir){ try{ const files=fs.readdirSync(absDir); let c=0; for (let i=0;i<files.length;i++){ const f=String(files[i]||"").toLowerCase(); if (f.endsWith(".mp3")||f.endsWith(".wav")) c++; } return c; }catch(e){ return 0; } }
    const items=[];
    for (let i=0;i<slugs.length;i++){ const slug=slugs[i]; const p=path.join(root, slug); items.push({ slug:slug, imgCount:countImages(path.join(p,"images")), ttsCount:countTTS(path.join(p,"tts")) }); }
    res.json({ ok:true, items:items, projects:items, list:items, slugs:items.map(function(x){return x.slug;}), count:items.length });
  } catch(e){ res.status(500).json({ ok:false, error: String(e.message||e) }); }
});

app.get("/api/seq/:slug/init", async (req,res)=>{
  try {
    const slug=req.params.slug; const p=ensureProject(slug);
    const images=listImages(path.join(p,"images"));
    const ttsMeta=await readJson(path.join(p,"tts","tts.json"), { items: [] });
    const raw=Array.isArray(ttsMeta.items)?ttsMeta.items:[];
    const items=[]; for (let i=0;i<raw.length;i++){ const it=raw[i]||{}; const file=it.file||it.filename||it.name||it.path||""; const text=it.text||it.sentence||it.caption||""; if (file) items.push({ file:file, text:text }); }
    const durations={}; for (let i=0;i<items.length;i++){ const abs=path.join(p,"tts",items[i].file); try{ durations[abs===abs?abs:items[i].file] = await safeAudioDurationMs(abs, ttsMeta, (ttsMap ? ttsMap[items?.[i]?.file] : ''));}catch(e){ durations[items[i].file]=0; } }
    const sequences=await readJson(path.join(p,"sequences.json"), null);
    const subtitles=await readJson(path.join(p,"subtitles.json"), null);
    const bgmConf=await readJson(path.join(p,"bgm","bgm.json"), null);
    res.json({ ok:true, images:images, tts:{ items:items, durations:durations }, bgm:bgmConf||null, sequences:sequences, subtitles:subtitles });
  } catch(e){ res.status(500).json({ ok:false, error:String(e.message||e) }); }
});

// ------- BGM config endpoints (no file upload; path must be inside project) -------
app.get("/api/seq/:slug/bgm", async (req,res)=>{
  try{
    const slug=req.params.slug; const p=ensureProject(slug);
    const conf = await readJson(path.join(p,"bgm","bgm.json"), null);
    res.json({ ok:true, bgm: conf || null });
  }catch(e){ res.status(500).json({ ok:false, error:String(e.message||e) }); }
});
app.post("/api/seq/:slug/bgm", async (req,res)=>{
  try{
    const slug=req.params.slug; const p=ensureProject(slug);
    const body=req.body||{};
    const fileRel = String(body.file||"").replace(/^[\\\/]+/, "");
    if (!fileRel) throw new Error("file (상대 경로) 필요");
    const abs = path.resolve(p, fileRel);
    if (abs.indexOf(p)!==0) throw new Error("프로젝트 내부 경로만 허용");
    const conf = {
      file: fileRel,
      gainDb: Number(body.gainDb||-12), // 배경음 기본 -12dB
      ducking: {
        enabled: !!(body.ducking && body.ducking.enabled),
        attenuateDb: Number((body.ducking&&body.ducking.attenuateDb)!=null?body.ducking.attenuateDb: -10),
        thresholdDb: Number((body.ducking&&body.ducking.thresholdDb)!=null?body.ducking.thresholdDb: -20),
        attackMs: Number((body.ducking&&body.ducking.attackMs)!=null?body.ducking.attackMs: 20),
        releaseMs: Number((body.ducking&&body.ducking.releaseMs)!=null?body.ducking.releaseMs: 250),
      }
    };
    try{ await fs.promises.mkdir(path.join(p,"bgm"), { recursive:true }); }catch(e){}
    await writeJsonAtomic(path.join(p,"bgm","bgm.json"), conf);
    res.json({ ok:true, saved:true, bgm:conf });
  }catch(e){ res.status(400).json({ ok:false, error:String(e.message||e) }); }
});
app.delete("/api/seq/:slug/bgm", async (req,res)=>{
  try{
    const slug=req.params.slug; const p=ensureProject(slug);
    try{ await fs.promises.unlink(path.join(p,"bgm","bgm.json")); }catch(e){}
    res.json({ ok:true, removed:true });
  }catch(e){ res.status(500).json({ ok:false, error:String(e.message||e) }); }
});

app.post("/api/seq/:slug/meta", async (req,res)=>{
  try {
    const slug=req.params.slug; const p=ensureProject(slug);
    const sequences=await readJson(path.join(p,"sequences.json"), null); if (!sequences) throw new Error("sequences.json not found");
    const ttsMeta=await readJson(path.join(p,"tts","tts.json"), null); if (!ttsMeta) throw new Error("tts/tts.json not found");
    const meta=await generateMeta(p, sequences, ttsMeta, {});
    await writeJsonAtomic(path.join(p,"meta.json"), meta);
    res.json({ ok:true, meta:meta });
  } catch(e){ res.status(500).json({ ok:false, error:String(e.message||e) }); }
});

app.get("/api/seq/:slug/render", async (req, res) => {
  sseHeaders(res); function send(o){ sseSend(res,"progress",o);} function done(o){ sseSend(res,"done",o); }
  try {
    const slug=req.params.slug; const p=ensureProject(slug);
    send({ step:"준비", detail:"타임라인 분석" });
    const sequences=await readJson(path.join(p,"sequences.json"), null); if (!sequences) throw new Error("sequences.json 없음. 먼저 저장하세요.");
    const ttsMeta=await readJson(path.join(p,"tts","tts.json"), { items: [] });
    const raw=Array.isArray(ttsMeta.items)?ttsMeta.items:[];
    const ttsItems=[]; for (let i=0;i<raw.length;i++){ const it=raw[i]||{}; const file=it.file||it.filename||it.name||it.path||""; const text=it.text||it.sentence||it.caption||""; if (file) ttsItems.push({ file:file, text:text }); }
    const fps=30, W=1080, H=1920;
    const ttsDir=path.join(p,"tts");

    const ttsAbs={}; for (let sIdx=0;sIdx<(sequences.mapping||[]).length;sIdx++){ const s=sequences.mapping[sIdx]; const refs=s&&s.ttsRefs?s.ttsRefs:[]; for (let rIdx=0;rIdx<refs.length;rIdx++){ const r=refs[rIdx]; if (r) ttsAbs[r]=path.join(ttsDir,r); } }
    const durations={}; const ttsAbsValues=Object.values(ttsAbs);
    for (let i=0;i<ttsAbsValues.length;i++){ const abs=ttsAbsValues[i]; try{ durations[abs===abs?abs:items[i].file] = await safeAudioDurationMs(abs, ttsMeta, (ttsMap ? ttsMap[items?.[i]?.file] : ''));}catch(e){ durations[abs]=0; } }
    const ttsMap={}; for (let i=0;i<ttsItems.length;i++){ const x=ttsItems[i]; if (x && x.file) ttsMap[x.file]=x.text||""; }

    const scenes=[]; const lines=[]; let t=0;
    for (let i=0;i<(sequences.mapping||[]).length;i++){
      const sc=sequences.mapping[i];
      const pre=sc.prePadMs||0, post=sc.postPadMs||0;
      t+=pre; let durTts=0;
      const refs=sc.ttsRefs||[]; for (let j=0;j<refs.length;j++){ const ref=refs[j]; const abs=path.join(ttsDir,ref); const d=durations[abs]||0; lines.push({ file:abs, text:ttsMap[ref]||"", startMs:t, endMs:t+d }); t+=d; durTts+=d; }
      t+=post;
      let durationMs=pre+durTts+post; if (!durationMs || durationMs<600) durationMs=600;
      const img=safeStr(sc.image);
      if (img) scenes.push({ image:path.join(p,img), motion:sc.motion||"zoom_in", effect:sc.effect||"none", durationMs:durationMs });
      else send({ step:"경고", detail:"이미지 없는 씬 스킵" });
      if (durationMs > 120000) send({ step:"경고", detail:"긴 씬 감지 ("+Math.round(durationMs/1000)+"s)" });
    }
    const totalMs=t;

    const result=await buildSubtitles(p, sequences, ttsMeta, {});
    send({ step:"자막 생성", detail:String(result.count)+" 라인" });

    const tmp=path.join(p,"out_tmp");
    try{ await fs.promises.mkdir(tmp, { recursive:true }); }catch(e){}

    // -------- Step 1: scene videos --------
    const sceneFiles=[]; let idx=0, accMs=0;
    for (let i=0;i<scenes.length;i++){
      const sc=scenes[i]; idx++;
      const outFile=path.join(tmp, "scene_"+String(idx).padStart(3,"0")+".mp4");
      sceneFiles.push(outFile);

      const MOTIONS={
        zoom_in:{z0:1.0,z1:1.08,tx0:0,tx1:0,ty0:0,ty1:0}, zoom_out:{z0:1.08,z1:1.0,tx0:0,tx1:0,ty0:0,ty1:0},
        pan_up:{z0:1.06,z1:1.06,tx0:0,tx1:0,ty0:3,ty1:-3}, pan_down:{z0:1.06,z1:1.06,tx0:0,tx1:0,ty0:-3,ty1:3},
        pan_left:{z0:1.06,z1:1.06,tx0:3,tx1:-3,ty0:0,ty1:0}, pan_right:{z0:1.06,z1:1.06,tx0:-3,tx1:3,ty0:0,ty1:0},
        zoom_in_left:{z0:1.0,z1:1.10,tx0:0,tx1:-3,ty0:0,ty1:0}, zoom_in_right:{z0:1.0,z1:1.10,tx0:0,tx1:3,ty0:0,ty1:0}
      };
      const m=MOTIONS[sc.motion]||MOTIONS.zoom_in;
      const fpsLocal=fps; const motionSeconds=Math.min(3, sc.durationMs/1000); const motionFrames=Math.max(1, Math.round(motionSeconds*fpsLocal));
      const z0=m.z0, z1=m.z1; const kx0=(m.tx0||0)*0.005, kx1=(m.tx1||0)*0.005; const ky0=(m.ty0||0)*0.005, ky1=(m.ty1||0)*0.005;
      const zoomExpr = z0 + "+(" + (z1-z0) + ")*min(on," + motionFrames + ")/" + motionFrames;
      const xExpr = "(iw - iw/zoom)/2 + ((" + kx0 + "+((" + (kx1-kx0) + ")*min(on," + motionFrames + ")/" + motionFrames + ")) * iw)";
      const yExpr = "(ih - ih/zoom)/2 + ((" + ky0 + "+((" + (ky1-ky0) + ")*min(on," + motionFrames + ")/" + motionFrames + ")) * ih)";
      const LOOKS={ none:"", mono:"hue=s=0", vivid:"eq=contrast=1.1:brightness=0.05:saturation=1.3", faded:"eq=contrast=0.9:brightness=0.05,curves=preset=lighter", warm:"colorbalance=rs=.1:gs=.05:bs=-.05", cool:"colorbalance=rs=-.05:gs=.0:bs=.1", hi_contrast:"eq=contrast=1.3", blur:"boxblur=2:1" };
      const look=LOOKS[sc.effect]||"";
      const vfParts=[ "scale="+W+":"+H+":force_original_aspect_ratio=increase", "crop="+W+":"+H, "zoompan=z='"+zoomExpr+"':x='"+xExpr+"':y='"+yExpr+"':s="+W+"x"+H+":fps="+fpsLocal ];
      if (look) vfParts.push(look);
      const vf=vfParts.join(",");
      const args=["-y","-loop","1","-t", String(sc.durationMs/1000), "-i", sc.image, "-vf", vf, "-r", String(fpsLocal), "-c:v","libx264","-preset","veryfast","-crf","20","-progress","pipe:1","-hide_banner","-loglevel","error", outFile];
      try{ console.log("[FFMPEG scene]", "ffmpeg "+args.map(quoteArg).join(" ")); }catch(e){}
      await new Promise(function(resolve, reject){
        const pff=spawn("ffmpeg", args, { windowsHide:true });
        pff.stdout.on("data", function(d){ const n=parseOutTimeMs(String(d)); if (n!==null){ const cur=n/1000; send({ step:"영상 생성 "+idx+"/"+scenes.length, detail: Math.round(cur/1000)+"s", pct: pct(accMs+cur, totalMs) }); } });
        let __fferr=""; pff.stderr.on("data", function(d){ const s=String(d); __fferr+=s; try{process.stderr.write(s);}catch(e){} });
        pff.on("close", function(code){ accMs+=sc.durationMs; if (code===0) resolve(); else { const tail=tailLines(__fferr,30); reject(new Error("ffmpeg scene failed "+code+"\n"+tail)); } });
      });
    }

    // -------- Step 2: concat scenes --------
    send({ step:"장면 합치기", detail:String(sceneFiles.length)+"개" });
    const tmpList=path.join(tmp,"concat.txt");
    const listText=sceneFiles.map(function(f){ return "file '"+String(f).replace(/'/g, "'\\''")+"'"; }).join("\n");
    await fs.promises.writeFile(tmpList, listText, "utf-8");
    const concatOut=path.join(tmp,"video.mp4");
    await new Promise(function(resolve,reject){
      const args=["-y","-f","concat","-safe","0","-i", tmpList, "-c","copy","-progress","pipe:1","-hide_banner","-loglevel","error", concatOut];
      try{ console.log("[FFMPEG concat]", "ffmpeg "+args.map(quoteArg).join(" ")); }catch(e){}
      const pff=spawn("ffmpeg", args, { windowsHide:true });
      pff.stdout.on("data", function(d){ if (String(d).indexOf("out_time_ms=")!==-1) send({ step:"장면 합치기", pct:60 }); });
      let __fferr=""; pff.stderr.on("data", function(d){ const s=String(d); __fferr+=s; try{process.stderr.write(s);}catch(e){} });
      pff.on("close", function(c){ if (c===0) resolve(); else { const tail=tailLines(__fferr,30); reject(new Error("concat failed\n"+tail)); } });
    });

    // -------- Step 3: audio (voice + optional BGM with ducking) --------
    const tmpVoice = path.join(tmp, "voice.wav");
    const audioOut = path.join(tmp, "audio.wav");
    if ((lines||[]).length){
      send({ step:"보이스 믹스", detail:String(lines.length)+"개 라인" });
      const inputs=[]; for (let i=0;i<lines.length;i++){ inputs.push("-i"); inputs.push(lines[i].file); }
      const delayFilters=[]; for (let i=0;i<lines.length;i++){ const ln=lines[i]; const dly=Math.max(0, Math.round(ln.startMs)); delayFilters.push("["+i+":a]adelay="+dly+"|"+dly+"[a"+i+"]"); }
      const mixRefs=[]; for (let i=0;i<lines.length;i++) mixRefs.push("[a"+i+"]");
      const filter=delayFilters.join(";")+";"+mixRefs.join("")+"amix="+lines.length+":normalize=0:dropout_transition=0";
      const args=["-y"].concat(inputs).concat(["-filter_complex", filter, "-ar","48000","-ac","2","-progress","pipe:1","-hide_banner","-loglevel","error", tmpVoice]);
      try{ console.log("[FFMPEG voice]", "ffmpeg "+args.map(quoteArg).join(" ")); }catch(e){}
      await new Promise(function(resolve,reject){
        const pff=spawn("ffmpeg", args, { windowsHide:true });
        let __fferr=""; pff.stderr.on("data", function(d){ const s=String(d); __fferr+=s; try{process.stderr.write(s);}catch(e){} });
        pff.on("close", function(c){ if (c===0) resolve(); else { const tail=tailLines(__fferr,30); reject(new Error("voice mix failed\n"+tail)); } });
      });
    }

    // Try BGM
    let usedBgm=false;
    let bgmConf=null;
    try { bgmConf = await readJson(path.join(p,"bgm","bgm.json"), null); } catch(e){}
    const hasVoice = fs.existsSync(tmpVoice);
    if (bgmConf && bgmConf.file){
      try {
        usedBgm=true;
        const bgmAbs = path.resolve(p, String(bgmConf.file).replace(/^[\\\/]+/, ""));
        const totalSec = Math.max(1, Math.round(totalMs/1000));
        const gain = Number(bgmConf.gainDb||-12);
        const duck = bgmConf.ducking||{};
        const duckOn = !!duck.enabled;
        const th = Number(duck.thresholdDb!=null?duck.thresholdDb:-20);
        const att = Math.max(1, Number(duck.attackMs!=null?duck.attackMs:20)) / 1000.0;
        const rel = Math.max(1, Number(duck.releaseMs!=null?duck.releaseMs:250)) / 1000.0;

        if (hasVoice){
          // Build: [voice] as sidechain, [bgm] main → sidechaincompress → amix with voice
          const args=["-y"];
          if (hasVoice){ args.push("-i", tmpVoice); }
          // loop bgm to total duration
          args.push("-stream_loop","-1","-t", String(totalSec), "-i", bgmAbs);
          let af = [];
          af.push("[1:a]volume="+(10**(gain/20)).toFixed(6)+"[bgm0]");
          if (duckOn){
            // bgm ducking keyed by voice
            af.push("[bgm0][0:a]sidechaincompress=threshold="+th+"dB:ratio=8:attack="+att+":release="+rel+":makeup=0[bgmduck]");
            af.push("[bgmduck][0:a]amix=2:normalize=0:dropout_transition=0[aout]");
          } else {
            if (hasVoice) af.push("[bgm0][0:a]amix=2:normalize=0:dropout_transition=0[aout]");
            else af.push("[bgm0]anullsink"); // shouldn't happen
          }
          const filter = af.join(";");
          args.push("-filter_complex", filter, "-map","[aout]", "-ar","48000","-ac","2","-progress","pipe:1","-hide_banner","-loglevel","error", audioOut);
          try{ console.log("[FFMPEG bgm+voice]", "ffmpeg "+args.map(quoteArg).join(" ")); }catch(e){}
          await new Promise(function(resolve,reject){
            const pff=spawn("ffmpeg", args, { windowsHide:true });
            let __fferr=""; pff.stderr.on("data", function(d){ const s=String(d); __fferr+=s; try{process.stderr.write(s);}catch(e){} });
            pff.on("close", function(c){ if (c===0) resolve(); else { const tail=tailLines(__fferr,30); reject(new Error("bgm mix failed\n"+tail)); } });
          });
        } else {
          // No voice → just looped bgm with volume
          const args=["-y","-stream_loop","-1","-t", String(totalSec), "-i", bgmAbs, "-af","volume="+(10**(gain/20)).toFixed(6), "-ar","48000","-ac","2","-progress","pipe:1","-hide_banner","-loglevel","error", audioOut];
          try{ console.log("[FFMPEG bgm only]", "ffmpeg "+args.map(quoteArg).join(" ")); }catch(e){}
          await new Promise(function(resolve,reject){
            const pff=spawn("ffmpeg", args, { windowsHide:true });
            let __fferr=""; pff.stderr.on("data", function(d){ const s=String(d); __fferr+=s; try{process.stderr.write(s);}catch(e){} });
            pff.on("close", function(c){ if (c===0) resolve(); else { const tail=tailLines(__fferr,30); reject(new Error("bgm build failed\n"+tail)); } });
          });
        }
      } catch (e) {
        try{ console.error("[BGM] failed", String(e.message||e)); }catch(e2){}
      }
    }

    if (!usedBgm){
      // fallback: voice only (or silence if none)
      if (hasVoice){
        try { fs.copyFileSync(tmpVoice, audioOut); } catch(e){}
      } else {
        send({ step:"무음 생성", detail:"1초" });
        try{
          const args=["-y","-f","lavfi","-i","anullsrc=r=48000:cl=stereo","-t","1","-hide_banner","-loglevel","error", audioOut];
          await new Promise(function(resolve, reject){
            const pff=spawn("ffmpeg", args, { windowsHide:true });
            pff.on("close", function(c){ if (c===0) resolve(); else reject(new Error("silence failed")); });
          });
        }catch(e){}
      }
    }

    // -------- Step 4: mux + subtitles --------
    send({ step:"최종 합성", detail:"자막 오버레이" });
    const finalOut=path.join(p,"out","final.mp4");
    try{ await fs.promises.mkdir(path.dirname(finalOut), { recursive:true }); }catch(e){}
    const subsFile=path.join(p,"subtitles.ass").replace(/\\/g,"/");
    const vfSubs="subtitles='"+subsFile.replace(/'/g,"'\\''")+"'";
    await new Promise(function(resolve,reject){
      const args=["-y","-i",concatOut,"-i",audioOut,"-vf",vfSubs,"-shortest","-c:v","libx264","-preset","veryfast","-crf","20","-c:a","aac","-b:a","192k","-progress","pipe:1","-hide_banner","-loglevel","error", finalOut];
      try{ console.log("[FFMPEG mux]", "ffmpeg "+args.map(quoteArg).join(" ")); }catch(e){}
      const pff=spawn("ffmpeg", args, { windowsHide:true });
      let __fferr=""; pff.stderr.on("data", function(d){ const s=String(d); __fferr+=s; try{process.stderr.write(s);}catch(e){} });
      pff.on("close", function(c){ if (c===0) resolve(); else { const tail=tailLines(__fferr,30); reject(new Error("mux failed\n"+tail)); } });
    });

    try{ await fs.promises.rm(tmp, { recursive:true, force:true }); }catch(e){}
    done({ ok:true, output: finalOut }); res.end();
  } catch(e){
    sseSend(res, "done", { ok:false, error:String(e.message||e) }); try{ res.end(); }catch(e2){}
  }
});

// -------- Resolve XMEML export (with BGM repeated to fill) --------
app.get("/api/seq/:slug/export/xmeml", async (req, res) => {
  try {
    const slug=req.params.slug; const p=ensureProject(slug);
    const fps=30, W=1080, H=1920;
    function fmtRate(fps){ return '<rate><timebase>'+fps+'</timebase><ntsc>FALSE</ntsc></rate>'; }
    function toFileUrl(pth){
  try{
    const abs = path.resolve(String(pth||''));
    const norm = abs.replace(/\\/g,'/');
    if (/^[A-Za-z]:\//.test(norm)) return 'file:///' + norm;
    if (norm.startsWith('/')) return 'file://' + norm;
    return 'file:///' + norm;
  } catch(e) { return ''; }
}
function xmlEscape(s){
  return String(s||'')
    .replace(/&/g,'&amp;')
    .replace(/</g,'&lt;')
    .replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;');
}

    function msToFrames(ms){ return Math.max(0, Math.round((Number(ms)||0)/1000 * fps)); }

    const sequences=await readJson(path.join(p,'sequences.json'), null);
    if (!sequences) throw new Error('sequences.json 없음. 먼저 저장하세요.');
    const ttsDir=path.join(p,'tts');

    // Gather TTS durations
    const durations={}, refs=[];
    for (let sIdx=0;sIdx<(sequences.mapping||[]).length;sIdx++){ const sc=sequences.mapping[sIdx]; const r=sc&&sc.ttsRefs?sc.ttsRefs:[]; for (let k=0;k<r.length;k++) if (r[k]) refs.push(path.join(ttsDir, r[k])); }
    const seen={}, needed=[]; for (let i=0;i<refs.length;i++){ const a=refs[i]; if (!seen[a]){ seen[a]=true; needed.push(a); } }
    for (let i=0;i<needed.length;i++){ const abs=needed[i]; try{ durations[abs===abs?abs:items[i].file] = await safeAudioDurationMs(abs, ttsMeta, (ttsMap ? ttsMap[items?.[i]?.file] : '')); }catch(e){ durations[abs]=0; } }

    const scenes=[], lines=[]; let t=0;
    for (let i=0;i<(sequences.mapping||[]).length;i++){
      const sc=sequences.mapping[i];
      const pre=sc.prePadMs||0, post=sc.postPadMs||0;
      t+=pre; let durTts=0;
      const srefs=sc.ttsRefs||[];
      for (let j=0;j<srefs.length;j++){ const ref=srefs[j]; const abs=path.join(ttsDir, ref); const d=durations[abs]||0; lines.push({ file:abs, startMs:t, durMs:d, name:path.basename(abs) }); t+=d; durTts+=d; }
      t+=post;
      let durationMs=pre+durTts+post; if (!durationMs || durationMs<600) durationMs=600;
      const imgRaw=sc.image||''; const img=String(imgRaw).replace(/^[\\\/]+/,'');
      if (img){ const imgAbs = img.indexOf('/')>=0 ? path.join(p, img) : path.join(p, 'images', img); scenes.push({ file:imgAbs, durMs:durationMs, name:path.basename(imgAbs) }); }
    }
    const totalFrames=msToFrames(t), rate=fmtRate(fps);

    // Video track
    var vTrack='', cur=0;
    for (let i=0;i<scenes.length;i++){
      const sc=scenes[i]; const dFrames=msToFrames(sc.durMs); const start=cur, end=start+dFrames; const id='v'+String(i+1); const furl=toFileUrl(sc.file);
      vTrack +=
        '        <clipitem id="' + id + '">\n' +
        '          <name>' + xmlEscape(sc.name || ('scene_' + id)) + '</name>\n' +
        '          ' + rate + '\n' +
        '          <start>' + start + '</start>\n' +
        '          <end>' + end + '</end>\n' +
        '          <in>0</in><out>' + dFrames + '</out>\n' +
        '          <file id="file-' + id + '">\n' +
        '            <name>' + xmlEscape(sc.name || ('scene_' + id)) + '</name>\n' +
        '            ' + rate + '\n' +
        '            <duration>' + dFrames + '</duration>\n' +
        '            <pathurl>' + xmlEscape(furl) + '</pathurl>\n' +
        '            <media><video><duration>' + dFrames + '</duration></video></media>\n' +
        '          </file>\n' +
        '        </clipitem>\n';
      cur = end;
    }

    // Audio track (TTS lines)
    var aTrack='';
    for (let i=0;i<lines.length;i++){
      const ln=lines[i]; const start=msToFrames(ln.startMs); const dFrames=msToFrames(ln.durMs); const end=start+dFrames; const id='a'+String(i+1); const furl=toFileUrl(ln.file);
      aTrack +=
        '        <clipitem id="' + id + '">\n' +
        '          <name>' + xmlEscape(ln.name || ('tts_' + id)) + '</name>\n' +
        '          ' + rate + '\n' +
        '          <start>' + start + '</start>\n' +
        '          <end>' + end + '</end>\n' +
        '          <in>0</in><out>' + dFrames + '</out>\n' +
        '          <file id="file-' + id + '">\n' +
        '            <name>' + xmlEscape(ln.name || ('tts_' + id)) + '</name>\n' +
        '            ' + rate + '\n' +
        '            <duration>' + dFrames + '</duration>\n' +
        '            <pathurl>' + xmlEscape(furl) + '</pathurl>\n' +
        '            <media><audio><samplecharacteristics><samplerate>48000</samplerate><samplesize>16</samplesize><channels>2</channels></samplecharacteristics></audio></media>\n' +
        '          </file>\n' +
        '        </clipitem>\n';
    }

    // BGM track (optional, repeated to fill timeline)
    const bgmConf = await readJson(path.join(p,"bgm","bgm.json"), null);
    var bgmTrack='';
    if (bgmConf && bgmConf.file){
      const bgmAbs = path.resolve(p, String(bgmConf.file).replace(/^[\\\/]+/, ""));
      let bgmDurMs = 0; try { bgmDurMs = await ffprobeDurationMs(bgmAbs); } catch(e){ bgmDurMs = 0; }
      const bgmFrames = Math.max(1, msToFrames(bgmDurMs || 1000));
      const repeats = Math.max(1, Math.ceil(totalFrames / bgmFrames));
      let startF = 0;
      for (let r=0;r<repeats;r++){
        const clipFrames = Math.min(bgmFrames, totalFrames - startF);
        const id = 'bgm'+String(r+1);
        const furl = toFileUrl(bgmAbs);
        bgmTrack +=
          '        <clipitem id="' + id + '">\n' +
          '          <name>' + xmlEscape('bgm_'+String(r+1)) + '</name>\n' +
          '          ' + rate + '\n' +
          '          <start>' + startF + '</start>\n' +
          '          <end>' + (startF + clipFrames) + '</end>\n' +
          '          <in>0</in><out>' + clipFrames + '</out>\n' +
          '          <file id="file-' + id + '">\n' +
          '            <name>' + xmlEscape('bgm_'+String(r+1)) + '</name>\n' +
          '            ' + rate + '\n' +
          '            <duration>' + bgmFrames + '</duration>\n' +
          '            <pathurl>' + xmlEscape(furl) + '</pathurl>\n' +
          '            <media><audio><samplecharacteristics><samplerate>48000</samplerate><samplesize>16</samplesize><channels>2</channels></samplecharacteristics></audio></media>\n' +
          '          </file>\n' +
          '        </clipitem>\n';
        startF += clipFrames;
        if (startF >= totalFrames) break;
      }
    }

    const seqName = slug + ' ' + new Date().toISOString().replace(/[:T]/g,'-').slice(0,16);
    const xmeml =
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<xmeml version="5">\n' +
      '  <sequence>\n' +
      '    <name>' + xmlEscape(seqName) + '</name>\n' +
      '    ' + rate + '\n' +
      '    <duration>' + totalFrames + '</duration>\n' +
      '    <media>\n' +
      '      <video>\n' +
      '        <format><samplecharacteristics><width>' + W + '</width><height>' + H + '</height></samplecharacteristics></format>\n' +
      '        <track>\n' + vTrack +
      '        </track>\n' +
      '      </video>\n' +
      '      <audio>\n' +
      '        <numOutputChannels>2</numOutputChannels>\n' +
      '        <track>\n' + aTrack + '        </track>\n' +
      (bgmTrack ? '        <track>\n' + bgmTrack + '        </track>\n' : '') +
      '      </audio>\n' +
      '    </media>\n' +
      '  </sequence>\n' +
      '</xmeml>\n';

    const outDir=path.join(p,'out'); try{ await fs.promises.mkdir(outDir, { recursive:true }); }catch(e){}
    const outFile=path.join(outDir,'resolve_timeline.xml'); await fs.promises.writeFile(outFile, xmeml, 'utf-8');
    if (String(req.query.download||'')==='1'){
      res.setHeader('Content-Type','application/xml; charset=utf-8');
      res.setHeader('Content-Disposition','attachment; filename="resolve_timeline.xml"');
      return res.send(xmeml);
    }
    res.json({ ok:true, file:'/p/'+slug+'/out/resolve_timeline.xml' });
  } catch(e){ res.status(500).json({ ok:false, error:String(e.message||e) }); }
});


// -------- Shotcut MLT export (clean newlines, no literal \n) --------
app.get("/api/seq/:slug/export/mlt", async (req, res) => {
  try {
    const slug = req.params.slug;
    const p = ensureProject(slug);
    const fps = 30, W = 1080, H = 1920;
    function xmlEscape(s){ return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;'); }
    function msToFrames(ms){ return Math.max(0, Math.round((Number(ms)||0)/1000 * fps)); }

    const sequences = await readJson(path.join(p, 'sequences.json'), null);
    if (!sequences) throw new Error('sequences.json 없음. 먼저 저장하세요.');

    // Ensure subtitles exist (best-effort)
    const ttsMeta = await readJson(path.join(p, 'tts', 'tts.json'), { items: [] });
    try { await buildSubtitles(p, sequences, ttsMeta, {}); } catch(e) {}

    // Collect TTS durations
    const ttsDir = path.join(p, 'tts');
    const durations = {}; const refs = [];
    for (const sc of (sequences.mapping || [])) {
      for (const r of (Array.isArray(sc?.ttsRefs) ? sc.ttsRefs : [])) {
        if (typeof r === "string" && r.trim()) refs.push(path.join(ttsDir, r));
      }
    }
    const seen = {}; const needed = [];
    for (const abs of refs) { if (!seen[abs]) { seen[abs]=true; needed.push(abs); } }
    for (const abs of needed) {
      try { durations[abs===abs?abs:items[i].file] = await safeAudioDurationMs(abs, ttsMeta, (ttsMap ? ttsMap[items?.[i]?.file] : '')); } catch(e){ durations[abs] = 0; }
    }

    // Scenes (image clip per scene)
    const scenes = [];
    let totalMs = 0;
    for (const sc of (sequences.mapping || [])) {
      const pre = Math.max(0, Number(sc?.prePadMs)||0);
      const post = Math.max(0, Number(sc?.postPadMs)||0);
      let durTts = 0;
      for (const r of (Array.isArray(sc?.ttsRefs) ? sc.ttsRefs : [])) {
        const abs = path.join(ttsDir, String(r||"").replace(/^[\\\/]+/,""));
        durTts += Number(durations[abs]||0);
      }
      let d = pre + durTts + post;
      if (!d || d < 600) d = 600;
      let imgRel = String(sc?.image||"").replace(/^[\\\/]+/, "");
      const imgAbs = imgRel.indexOf("/")>=0 ? path.join(p, imgRel) : path.join(p, "images", imgRel);
      scenes.push({ imageAbs: imgAbs, imageRel: path.relative(p, imgAbs).replace(/\\/g,"/"), durMs: d });
      totalMs += d;
    }
    
// --- Post-process: extend scene duration to cover TTS audio fully
try {
  const ttsItems = Array.isArray(ttsMeta?.items) ? ttsMeta.items : [];
  const ttsIndex = new Map();
  for (const it of ttsItems) {
    const base = path.basename(String(it?.file||'')).toLowerCase();
    const ms = Number(it?.durMs || it?.durationMs || (it?.duration ? it.duration*1000 : 0));
    if (base && ms) ttsIndex.set(base, ms);
  }
  for (const sc of scenes) {
    let maxTtsMs = 0;
    for (const ref of (sc.ttsRefs||[])) {
      const base = path.basename(String(ref||'')).toLowerCase();
      const ms = ttsIndex.get(base) || 0;
      if (ms > 0) maxTtsMs += ms; // concatenate refs
    }
    if (maxTtsMs > 0 && sc.durMs < maxTtsMs + (sc.postPadMs||0)) {
      sc.durMs = maxTtsMs + (sc.postPadMs||0);
    }
  }
} catch(e) { console.warn('scene dur extend failed', e); }
const totalFrames = msToFrames(totalMs);

    
    const lines = [];
// TTS playlist with blanks
    const ttsClips = [];
    for (const sc of (sequences.mapping || [])) {
      const pre = Math.max(0, Number(sc?.prePadMs)||0);
      if (pre) ttsClips.push({ kind:"blank", frames: msToFrames(pre) });
      for (const r of (Array.isArray(sc?.ttsRefs) ? sc.ttsRefs : [])) {
        const rel = String(r||"").replace(/^[\\\/]+/, "");
        const abs = path.join(ttsDir, rel);
        const f = msToFrames(durations[abs]||0);
        if (f>0) ttsClips.push({ kind:"clip", rel: ("tts/"+rel).replace(/\\/g,"/"), frames: f });
      }
      const post = Math.max(0, Number(sc?.postPadMs)||0);
      if (post) ttsClips.push({ kind:"blank", frames: msToFrames(post) });
    }

    // BGM (optional)
    const bgmConf = await readJson(path.join(p,"bgm","bgm.json"), null);
    let bgmRel = null;
    if (bgmConf && bgmConf.file) bgmRel = String(bgmConf.file).replace(/^[\\\/]+/, "").replace(/\\/g,"/");


    // --- Effect mapping: core.js names -> MLT avfilters (safe subset) ---
    function mapEffectToFilters(name) {
  const n = String(name||'none').toLowerCase().trim();
  switch (n) {
    case 'mono': case 'bw': case 'blackwhite': case 'grayscale':
      return [{ svc: 'avfilter.eq', argument: 'saturation=0.0' }];
    case 'hi_contrast': case 'high_contrast': case 'contrast':
      return [{ svc: 'avfilter.eq', argument: 'contrast=1.3' }];
    case 'vivid': case 'pop':
      return [{ svc: 'avfilter.eq', argument: 'contrast=1.1:brightness=0.05:saturation=1.3' }];
    case 'faded': case 'matte':
      return [{ svc: 'avfilter.eq', argument: 'contrast=0.9:brightness=0.05:saturation=0.9' }];
    case 'warm': case 'warmth':
      return [{ svc: 'avfilter.hue', argument: 'h=0.1745:s=1.1' }];
    case 'cool': case 'cold':
      return [{ svc: 'avfilter.hue', argument: 'h=-0.1745:s=1.1' }];
    case 'blur': case 'soften':
      return [{ svc: 'avfilter.boxblur', argument: 'luma_radius=2:luma_power=1' }];
    case 'none':
    default:
      return [];
  }
}

// Optional subtitles
    try {
      const srtPathRel = "subtitles.srt";
      const srtAbs = path.join(p, srtPathRel);
      if (fs.existsSync(srtAbs) && fs.statSync(srtAbs).isFile()) {
        lines.push('    <filter id="sub1">');
        lines.push('      <property name="mlt_service">avfilter.subtitles</property>');
        lines.push('      <property name="filename">'+xmlEscape(srtPathRel)+'</property>');
        lines.push('    </filter>');
      }
    } catch(e) {}
    lines.push('  </tractor>');

    lines.push('</mlt>');

    const xml = lines.join('\n'); // use *runtime* newline, not literal backslash+n

    const outDir = path.join(p, 'out'); try { await fs.promises.mkdir(outDir, { recursive: true }); } catch(e){}
    const outFile = path.join(outDir, slug + '.mlt');
    await fs.promises.writeFile(outFile, xml, 'utf-8');

    if (String(req.query.download||'') === '1') {
      res.setHeader('Content-Type','application/xml; charset=utf-8');
      res.setHeader('Content-Disposition','attachment; filename="'+slug+'.mlt"');
      return res.send(xml);
    }
    res.json({ ok:true, file:'/p/'+slug+'/out/'+slug+'.mlt' });
  } catch (e) {
    res.status(500).json({ ok:false, error:String(e.message||e) });
  }
});
app.get("/api/health", (req,res)=>{ let root=""; try{ root=getProjectsRoot(); }catch(e){} res.json({ ok:true, version:"Sequencer API — autoslug + BGM", projectsRoot:root }); });
app.listen(PORT, ()=>{ console.log("Sequencer API listening on http://localhost:"+PORT); });