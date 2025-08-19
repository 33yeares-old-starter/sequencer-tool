
(function(){
  const $ = (sel) => document.querySelector(sel);

  // 안전한 이벤트 바인딩 (null 보호)
  function on(el, ev, fn) { if (el && el.addEventListener) el.addEventListener(ev, fn); }

  const state = {
    slug: null,
    initData: null,
    selectedImages: [],
    mapping: [],
    ttsTextMap: {},

    // preview
    audioCtx: null,
    gain: null,
    buffers: new Map(),
    scheduled: [],
    playing: false,
    t0: 0,
    baseMs: 0,
    raf: null,
    totalMs: 0,

    // client-side durations fallback (from decoded AudioBuffer)
    clientDurMs: {},

    // global settings (applied to all scenes)
    globalCaption: { pos: 'bottom', align: 'center', fontSize: 20, lineSpacing: 6, marginV: 10, box: true },
    globalEffect: 'none',

    // for effects
    // 색감(룩) 프리셋
    effects: {
      none: "",
      mono: "grayscale(100%) contrast(1.1)",
      vivid: "saturate(1.3) contrast(1.1) brightness(1.05)",
      faded: "contrast(0.9) brightness(1.05) sepia(0.1)",
      warm: "sepia(0.2) saturate(1.1)",
      cool: "hue-rotate(180deg) saturate(1.1)",
      hi_contrast: "contrast(1.3)",
      blur: "blur(2px)"
    },

    // 모션(켄번즈/팬) 프리셋
    motionPresets: {
      none: { scaleFrom:1.0, scaleTo:1.0, txFrom:0, txTo:0, tyFrom:0, tyTo:0, anchor:'center' },
      zoom_in: { scaleFrom:1.0, scaleTo:1.10, txFrom:0, txTo:0, tyFrom:0, tyTo:0, anchor:'center' },
      zoom_out:{ scaleFrom:1.08, scaleTo:1.00, txFrom:0, txTo:0, tyFrom:0, tyTo:0, anchor:'center' },
      pan_left: { scaleFrom:1.05, scaleTo:1.05, txFrom:0, txTo:-4, tyFrom:0, tyTo:0, anchor:'left' },
      pan_right:{ scaleFrom:1.05, scaleTo:1.05, txFrom:0, txTo: 4, tyFrom:0, tyTo:0, anchor:'right' },
      pan_up:   { scaleFrom:1.05, scaleTo:1.05, txFrom:0, txTo:0, tyFrom:0, tyTo:-4, anchor:'top' },
      pan_down: { scaleFrom:1.05, scaleTo:1.05, txFrom:0, txTo:0, tyFrom:0, tyTo: 4, anchor:'bottom' },
      zoom_in_left:  { scaleFrom:1.0, scaleTo:1.10, txFrom:0, txTo:-3, tyFrom:0, tyTo:0, anchor:'left' },
      zoom_in_right: { scaleFrom:1.0, scaleTo:1.10, txFrom:0, txTo: 3, tyFrom:0, tyTo:0, anchor:'right' }
    }
  };

  const slugInput = $("#slugInput");
  const loadBtn = $("#loadBtn");
  const refreshBtn = $("#refreshBtn");
  const projectList = $("#projectList");
  const currentProject = $("#currentProject");

  const grid = $("#imageGrid");
  const ttsList = $("#ttsList");
  const clearSelBtn = $("#clearSelBtn");
  const autoArrangeBtn = $("#autoArrangeBtn");
  const timelineView = $("#timelineView");
  const saveSeqBtn = $("#saveSeqBtn");
  const genSubsBtn = $("#genSubsBtn");
  const genMetaBtn = $("#genMetaBtn");
  const renderBtn = $("#renderBtn");
  const renderProgress = $("#renderProgress");
  const renderStatus = $("#renderStatus");
  const resetSeqBtn = $("#resetSeqBtn");
  const regenSeqBtn = $("#regenSeqBtn");

  // Global caption/effect controls
  const capAllPos = $("#capAllPos");
  const capAllAlign = $("#capAllAlign");
  const capAllFont = $("#capAllFont");
  const capAllLine = $("#capAllLine");
  const capAllMargin = $("#capAllMargin");
  const capAllBox = $("#capAllBox");
  const applyCaptionAllBtn = $("#applyCaptionAllBtn");

  const effectAllSelect = $("#effectAllSelect");
  const applyEffectAllBtn = $("#applyEffectAllBtn");
  const motionAllSelect = $("#motionAllSelect");
  const applyMotionAllBtn = $("#applyMotionAllBtn");
  const capAllColor = $("#capAllColor");
  const capAllOutlineColor = $("#capAllOutlineColor");
  const capAllOutline = $("#capAllOutline");
  const capAllBold = $("#capAllBold");


  // Player
  const stage = $("#stage");
  const stageImg = $("#stageImg");
  const subtitleBox = $("#subtitleBox");
  const playBtn = $("#playBtn");
  const pauseBtn = $("#pauseBtn");
  const stopBtn = $("#stopBtn");
  const seek = $("#seek");
  const clock = $("#clock");

  // Boot: load project list
  loadProjects().catch(console.error);

  on(refreshBtn, "click", () => loadProjects());

  on(loadBtn, "click", async () => {
    const slug = slugInput.value.trim();
    if (!slug) return alert("slug 입력");
    await loadProject(slug);
  });

  on(clearSelBtn, "click", () => {
    state.selectedImages = [];
    renderGrid();
  });

  on(autoArrangeBtn, "click", () => {
    if (!state.selectedImages.length) return alert("이미지를 선택하세요.");
    autoArrange();
    renderTimeline();
    rebuildPreview();
  });

  on(saveSeqBtn, "click", async () => {
    if (!state.mapping.length) return alert("먼저 자동 배치 또는 매핑을 만드세요.");
    const payload = { version: 1, images: state.selectedImages, mapping: state.mapping };
    await window.SeqAPI.saveSequences(state.slug, payload);
    alert("sequences.json 저장 완료");
  });

  on(genSubsBtn, "click", async () => {
    const res = await window.SeqAPI.genSubtitles(state.slug);
    alert(`자막 생성 완료: ${res.count} 라인 / 총 ${Math.round(res.totalMs/1000)}초`);
  });

  on(resetSeqBtn, "click", async () => {
    if (!confirm('현재 시퀀스를 삭제하고 빈 상태로 초기화할까요?')) return;
    state.mapping = [];
    renderTimeline();
    rebuildPreview();
  });

  on(regenSeqBtn, "click", async () => {
    if (!state.selectedImages.length) { alert('이미지를 먼저 선택하세요.'); return; }
    autoArrange();
    renderTimeline();
    rebuildPreview();
  });

  on(applyMotionAllBtn, "click", () => {
    const m = motionAllSelect ? (motionAllSelect.value || 'zoom_in') : 'zoom_in';
    (state.mapping||[]).forEach(sc => { sc.motion = m; sc.kenBurns = motionToKen(m); });
    renderTimeline();
    rebuildPreview();
  });

  on(genMetaBtn, "click", async () => {
    const res = await window.SeqAPI.genMeta(state.slug, {});
    alert(`meta.json 생성 완료: ${res.scenes} 씬 / ${Math.round(res.durationMs/1000)}초`);
  });

  on(playBtn, "click", async () => { try { if (state.audioCtx && state.audioCtx.state !== 'running') await state.audioCtx.resume(); } catch(e){} startPlayback(getCurrentMs()); });

  on(applyCaptionAllBtn, "click", () => {
    state.globalCaption = {
      pos: capAllPos.value,
      align: capAllAlign.value,
      fontSize: Math.max(8, Number(capAllFont.value)||8),
      lineSpacing: Math.max(0, Number(capAllLine.value)||0),
      marginV: Math.max(0, Number(capAllMargin.value)||0),
      box: !!capAllBox.checked,
      color: capAllColor ? (capAllColor.value || '#ffffff') : '#ffffff',
      outlineColor: capAllOutlineColor ? (capAllOutlineColor.value || '#000000') : '#000000',
      outline: capAllOutline ? Math.max(0, Number(capAllOutline.value)||0) : 3,
      bold: capAllBold ? !!capAllBold.checked : false
    };
    // apply to all scenes
    (state.mapping||[]).forEach(sc => { sc.caption = { ...(sc.caption||{}), ...state.globalCaption }; });
    renderTimeline();
    rebuildPreview();
  });

  on(applyEffectAllBtn, "click", () => {
    state.globalEffect = effectAllSelect.value;
    (state.mapping||[]).forEach(sc => { sc.effect = state.globalEffect; });
    renderTimeline();
    rebuildPreview();
  });
  pauseBtn.addEventListener("click", pausePlayback);
  on(stopBtn, "click", () => stopPlayback(0));
  on(seek, "input", () => {
    const ms = (state.totalMs * Number(seek.value)) / 1000;
    updateStage(ms);
    updateClock(ms);
  });
  on(seek, "change", () => {
    const ms = (state.totalMs * Number(seek.value)) / 1000;
    if (state.playing) startPlayback(ms);
    else stopPlayback(ms);
  });

  async function loadProjects() {
    projectList.innerHTML = `<li class="muted">불러오는 중...</li>`;
    try {
      const data = await window.SeqAPI.listProjects();
      const items = (data.items || data.projects || []).sort((a,b)=>a.slug.localeCompare(b.slug));
      if (!items.length) {
        projectList.innerHTML = `<li class="muted">프로젝트가 없습니다.<br/>.env의 PROJECTS_ROOT를 확인하세요.</li>`;
        return;
      }
      projectList.innerHTML = items.map(p => `
        <li data-slug="${p.slug}" title="${p.slug}">
          <span>${p.slug}</span>
          <span class="badge">img ${p.imgCount} / tts ${p.ttsCount}</span>
        </li>`).join("");
      projectList.querySelectorAll("li").forEach(li => {
        li.addEventListener("click", () => loadProject(li.dataset.slug));
      });
    } catch (e) {
      projectList.innerHTML = `<li class="muted">목록 실패: ${String(e.message||e)}</li>`;
    }
  }

  async function loadProject(slug) {
    try {
      const data = await window.SeqAPI.init(slug);
      state.slug = slug;
      state.initData = data;
      currentProject.textContent = `현재 프로젝트: ${slug}`;
      state.selectedImages = [];
      state.ttsTextMap = {};
      for (const it of (data.tts?.items||[])) state.ttsTextMap[it.file] = it.text || "";
      if (Array.isArray(data?.sequences?.mapping) && data.sequences.mapping.length) {
        state.mapping = data.sequences.mapping;
        state.selectedImages = data.sequences.mapping.map(s => s.image);
      } else {
        state.mapping = [];
      }
      renderGrid();
      renderTts();
      renderTimeline();
      rebuildPreview();
    } catch (e) {
      alert("로드 실패: " + e);
    }
  }

  function renderGrid() {
    const imgs = state.initData?.images || [];
    grid.innerHTML = "";
    imgs.forEach(img => {
      const el = document.createElement("div");
      el.className = "thumb";
      const idx = state.selectedImages.indexOf(img);
      if (idx >= 0) el.classList.add("selected");
      el.innerHTML = `<img src="/p/${state.slug}/${img}" alt="thumb">${idx>=0 ? `<div class="ord">${idx+1}</div>` : ""}`;
      el.onclick = () => toggleSelect(img);
      grid.appendChild(el);
    });
  }

  function toggleSelect(img) {
    const i = state.selectedImages.indexOf(img);
    if (i >= 0) state.selectedImages.splice(i, 1);
    else state.selectedImages.push(img);
    renderGrid();
  }

  function renderTts() {
    const items = state.initData?.tts?.items || [];
    ttsList.innerHTML = items.map(it => `<li>${it.file} — ${escapeHtml(it.text || "")}</li>`).join("");
  }

  function escapeHtml(s=""){ return s.replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }

  function autoArrange() {
    const items = state.initData?.tts?.items || [];
    const imgCount = state.selectedImages.length;
    if (!imgCount || !items.length) { alert("이미지 또는 TTS가 없습니다."); return; }

    const per = Math.floor(items.length / imgCount);
    let rem = items.length % imgCount;
    const mapping = [];
    let cursor = 0;
    for (let i=0;i<imgCount;i++) {
      const take = per + (rem>0 ? 1 : 0);
      if (rem>0) rem--;
      const chunk = items.slice(cursor, cursor+take);
      cursor += take;
      mapping.push({
        sceneId: `sc_${String(i+1).padStart(3,"0")}`,
        image: `images/${state.selectedImages[i]}`,
        ttsRefs: chunk.map(c => c.file),
        prePadMs: 200,
        postPadMs: 200,
        motion: "zoom_in",
        kenBurns: { type: "in", zoomFrom: 1.0, zoomTo: 1.08, anchor: "center" },
        effect: "none",
        caption: { pos: "bottom", align: "center", box: true, lineSpacing: 6, fontSize: 20, marginV: 10 }
      });
    }
    state.mapping = mapping;
  }

  function renderTimeline() {
    const durMap = state.initData?.ttsDurations || {};
    const sceneEls = state.mapping.map((sc, idx) => {
      const totalTtsMs = (sc.ttsRefs||[]).reduce((a,f) => a + (durMap[f]||0), 0);
      const dur = (sc.prePadMs||0) + totalTtsMs + (sc.postPadMs||0);
      const ttsLines = (sc.ttsRefs||[]).map(f => {
        let ms = durMap[f]||0; if (!ms) { ms = (state.clientDurMs||{})[f]||0; } const sec = (ms/1000).toFixed(2);
        const text = escapeHtml((state.ttsTextMap||{})[f] || "");
        return `<div>🎤 ${f} <span class="meta">(${sec}s)</span><div class="meta">${text}</div></div>`;
      }).join("");

      const effectOptions = Object.keys(state.effects).map(k => `<option value="${k}" ${sc.effect===k?'selected':''}>${k}</option>`).join("");
      const motionCur = sc.motion || 'zoom_in';
      const motionOptions = Object.keys(state.motionPresets).map(k => `<option value="${k}" ${motionCur===k?'selected':''}>${k}</option>`).join("");

      const cap = sc.caption || {};
      const pos = cap.pos || "bottom";
      const align = cap.align || "center";
      const box = cap.box !== false;

      return `<div class="scene" data-index="${idx}">
        <h4>${idx+1}. ${sc.sceneId} — <span class="meta">${sc.image}</span></h4>
        <div class="meta">duration ≈ ${(dur/1000).toFixed(2)}s (pre ${sc.prePadMs||0}ms / post ${sc.postPadMs||0}ms)</div>

        <div class="subgroup"><h5>🎞️ 영상 효과</h5>
          <div class="edit-row">
            <label>pre(ms) <input type="number" value="${sc.prePadMs||0}" data-k="pre"></label>
            <label>post(ms) <input type="number" value="${sc.postPadMs||0}" data-k="post"></label>
            <label>모션
              <select data-k="motion">${motionOptions}</select>
            </label>
            <label>룩(색감)
              <select data-k="effect">${effectOptions}</select>
            </label>
            <button data-act="up">▲</button>
            <button data-act="down">▼</button>
          </div>
        </div>
        <div class="subgroup"><h5>💬 자막 효과</h5>
          <div class="edit-row">
            <label>위치
              <select data-k="cap_pos">
                <option ${pos==='top'?'selected':''} value="top">상단</option>
                <option ${pos==='middle'?'selected':''} value="middle">중앙</option>
                <option ${pos==='bottom'?'selected':''} value="bottom">하단</option>
              </select>
            </label>
            <label>정렬
              <select data-k="cap_align">
                <option ${align==='left'?'selected':''} value="left">왼쪽</option>
                <option ${align==='center'?'selected':''} value="center">가운데</option>
                <option ${align==='right'?'selected':''} value="right">오른쪽</option>
              </select>
            </label>
            <label>폰트(px) <input type="number" value="${cap.fontSize||20}" data-k="cap_font"></label>
            <label>줄간격 <input type="number" value="${cap.lineSpacing||6}" data-k="cap_line"></label>
            <label>수직여백(px) <input type="number" value="${cap.marginV||10}" data-k="cap_margin"></label>
            <label>색상 <input type="color" value="${cap.color||'#ffffff'}" data-k="cap_color"></label>
            <label>테두리 색 <input type="color" value="${cap.outlineColor||'#000000'}" data-k="cap_outlineColor"></label>
            <label>테두리(px) <input type="number" value="${cap.outline||3}" data-k="cap_outline"></label>
            <label><input type="checkbox" ${cap.bold?'checked':''} data-k="cap_bold"> 볼드</label>
            <label><input type="checkbox" ${box?'checked':''} data-k="cap_box"> 배경박스</label>
          </div>
        </div>

        ${ttsLines}
      </div>`;
    }).join("");

    timelineView.innerHTML = sceneEls || `<div class="muted">시퀀스가 없습니다.</div>`;

    timelineView.querySelectorAll(".scene").forEach(el => {
      const idx = Number(el.dataset.index);
      el.querySelectorAll("input[type='number'], select, input[type='checkbox']").forEach(inp => {
        inp.addEventListener("change", () => {
          const k = inp.dataset.k;
          const sc = state.mapping[idx];
          if (k === "pre") sc.prePadMs = Math.max(0, Number(inp.value)||0);
          else if (k === "post") sc.postPadMs = Math.max(0, Number(inp.value)||0);
          else if (k === "effect") sc.effect = inp.value;
          else if (k === "motion") { sc.motion = inp.value; sc.kenBurns = motionToKen(sc.motion); }
          else if (k === "cap_pos") { sc.caption = sc.caption || {}; sc.caption.pos = inp.value; }
          else if (k === "cap_align") { sc.caption = sc.caption || {}; sc.caption.align = inp.value; }
          else if (k === "cap_font") { sc.caption = sc.caption || {}; sc.caption.fontSize = Math.max(8, Number(inp.value)||8); }
          else if (k === "cap_line") { sc.caption = sc.caption || {}; sc.caption.lineSpacing = Math.max(0, Number(inp.value)||0); }
          else if (k === "cap_margin") { sc.caption = sc.caption || {}; sc.caption.marginV = Math.max(0, Number(inp.value)||0); }
          else if (k === "cap_color") { sc.caption = sc.caption || {}; sc.caption.color = inp.value || "#ffffff"; }
          else if (k === "cap_bold") { sc.caption = sc.caption || {}; sc.caption.bold = !!inp.checked; }
          else if (k === "cap_outlineColor") { sc.caption = sc.caption || {}; sc.caption.outlineColor = inp.value || "#000000"; }
          else if (k === "cap_outline") { sc.caption = sc.caption || {}; sc.caption.outline = Math.max(0, Number(inp.value)||0); }
          else if (k === "cap_box") { sc.caption = sc.caption || {}; sc.caption.box = inp.checked; }
          renderTimeline();
          rebuildPreview();
        });
      });
      el.querySelectorAll("button[data-act]").forEach(btn => {
        btn.addEventListener("click", () => {
          const act = btn.dataset.act;
          if (act === "up" && idx > 0) {
            const t = state.mapping[idx]; state.mapping.splice(idx,1); state.mapping.splice(idx-1,0,t);
          } else if (act === "down" && idx < state.mapping.length-1) {
            const t = state.mapping[idx]; state.mapping.splice(idx,1); state.mapping.splice(idx+1,0,t);
          }
          renderTimeline();
          rebuildPreview();
        });
      });
    });
  }

  function buildTimeline() {
    const durMap = state.initData?.ttsDurations || {};
    const ttsText = state.ttsTextMap || {};
    const scenes = [];
    const lines = [];
    let cur = 0;
    for (const scene of state.mapping) {
      const pre = scene.prePadMs||0;
      const post = scene.postPadMs||0;
      const start = cur;
      cur += pre;
      for (const ref of (scene.ttsRefs||[])) {
        let d = durMap[ref]||0; if (!d) { d = state.clientDurMs[ref]||0; } if (!d) { d = 1500; }
        const s = cur;
        const e = cur + d;
        lines.push({ file: ref, text: ttsText[ref]||"", startMs: s, endMs: e });
        cur = e;
      }
      cur += post;
      const m = state.motionPresets[(scene.motion||'zoom_in')] || state.motionPresets.zoom_in;
      scenes.push({
        image: scene.image,
        startMs: start,
        endMs: cur,
        durationMs: cur - start,
        effect: scene.effect || "none",
        caption: scene.caption || { pos:"bottom", align:"center", box:true, fontSize:20, marginV:10 },
        motion: scene.motion || 'zoom_in',
        ken: scene.kenBurns || { type:"in", zoomFrom:m.scaleFrom, zoomTo:m.scaleTo, anchor:m.anchor }
      });
    }
    return { scenes, lines, totalMs: cur };
  }

  
  function motionToKen(name) {
    const m = (state.motionPresets||{})[name] || state.motionPresets.zoom_in;
    // Convert to simple Ken Burns params (translate approximated by anchor)
    let anchor = m.anchor || 'center';
    return { type: 'custom', zoomFrom: m.scaleFrom||1, zoomTo: m.scaleTo||1, anchor };
  }

  function rebuildPreview() {
    const { scenes, lines, totalMs } = buildTimeline();
    state.totalMs = totalMs;
    stopPlayback(0);
    updateStage(0);
    updateClock(0);
    seek.value = 0;

    if (scenes[0]) {
      stageImg.src = `/p/${state.slug}/${scenes[0].image}`;
    }

    state._scenes = scenes;
    state._lines = lines;
  }

  function getCurrentMs() {
    if (!state.playing || !state.audioCtx) return Number(seek.value) * state.totalMs / 1000;
    const elapsed = (state.audioCtx.currentTime - state.t0) * 1000;
    return Math.max(0, Math.min(state.totalMs, state.baseMs + elapsed));
  }

  async function ensureBuffer(file) {
    const key = `${state.slug}:${file}`;
    if (state.buffers.has(key)) return state.buffers.get(key);
    const url = `/p/${state.slug}/tts/${encodeURIComponent(file)}`;
    const res = await fetch(url);
    const arr = await res.arrayBuffer();
    const buf = await getAudio().decodeAudioData(arr);
    state.buffers.set(key, buf);
    // store duration for timeline fallback
    state.clientDurMs[file] = Math.round((buf.duration||0)*1000);
    return buf;
  }

  function getAudio() {
    if (!state.audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      state.audioCtx = new AC();
      state.gain = state.audioCtx.createGain();
      state.gain.connect(state.audioCtx.destination);
    }
    return state.audioCtx;
  }

  async function startPlayback(ms) {
    stopPlayback(ms);
    const ctx = getAudio();
    state.playing = true;
    state.t0 = ctx.currentTime;
    state.baseMs = ms;

    const startAt = ctx.currentTime + 0.15;
    for (const ln of (state._lines||[])) {
      if (ln.endMs <= ms) continue;
      const when = startAt + Math.max(0, (ln.startMs - ms)) / 1000;
      const offset = 0;
      const duration = (ln.endMs - Math.max(ms, ln.startMs)) / 1000;
      try {
        const buf = await ensureBuffer(ln.file);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(state.gain);
        const startOff = Math.max(0, (ms - ln.startMs))/1000;
        const bufRemain = Math.max(0, (buf.duration||0) - startOff);
        const playDur = (duration>0) ? Math.min(duration, bufRemain) : bufRemain;
        if (playDur > 0.005) { src.start(when, startOff, playDur); state.scheduled.push(src); }
      } catch (e) { console.warn('audio schedule fail', e); }
    }

    const tick = () => {
      if (!state.playing) return;
      const nowMs = getCurrentMs();
      updateStage(nowMs);
      updateClock(nowMs);
      seek.value = Math.round((nowMs / state.totalMs) * 1000) || 0;
      if (nowMs >= state.totalMs) { stopPlayback(state.totalMs); return; }
      state.raf = requestAnimationFrame(tick);
    };
    state.raf = requestAnimationFrame(tick);
  }

  function pausePlayback() {
    if (!state.playing) return;
    const cur = getCurrentMs();
    stopPlayback(cur);
  }

  function stopPlayback(ms) {
    state.playing = false;
    if (state.raf) cancelAnimationFrame(state.raf);
    state.raf = null;
    state.scheduled.forEach(s => { try { s.stop(); } catch (e) {} });
    state.scheduled = [];
    if (state.audioCtx && state.audioCtx.state !== "closed") {
      // keep ctx
    }
    seek.value = Math.round((ms / (state.totalMs||1)) * 1000) || 0;
    updateStage(ms);
    updateClock(ms);
  }

  function updateStage(ms) {
    const scenes = state._scenes||[];
    if (!scenes.length) { stageImg.removeAttribute("src"); subtitleBox.textContent=""; return; }
    const sc = scenes.find(s => ms >= s.startMs && ms < s.endMs) || scenes[scenes.length-1];

    const src = `/p/${state.slug}/${sc.image}`;
    if (stageImg.getAttribute("src") !== src) stageImg.setAttribute("src", src);
    const effectCss = (state.effects||{})[sc.effect] || "";
    stageImg.style.filter = effectCss;

    const p = Math.min(1, Math.max(0, (ms - sc.startMs) / (sc.durationMs || 1)));
    const m = state.motionPresets[sc.motion||'zoom_in'] || state.motionPresets.zoom_in;
    const z = (m.scaleFrom||1) + ((m.scaleTo||1) - (m.scaleFrom||1)) * p;
    const tx = (m.txFrom||0) + ((m.txTo||0) - (m.txFrom||0)) * p;
    const ty = (m.tyFrom||0) + ((m.tyTo||0) - (m.tyFrom||0)) * p;
    stageImg.style.transform = `translate(${tx}%, ${ty}%) scale(${z})`;

    const line = (state._lines||[]).find(ln => ms >= ln.startMs && ms < ln.endMs);
    subtitleBox.textContent = line ? line.text : "";

    const cap = sc.caption || {};
    subtitleBox.style.fontSize = `${cap.fontSize || 20}px`;
    subtitleBox.style.lineHeight = `${(cap.lineSpacing || 6) / 10 + 1}`;
    subtitleBox.style.textAlign = cap.align || "center";
    subtitleBox.style.color = cap.color || "#ffffff";
    subtitleBox.style.fontWeight = cap.bold ? "700" : "400";
    // caption vertical position
    subtitleBox.style.top = "auto";
    subtitleBox.style.bottom = "auto";
    subtitleBox.style.transform = "none";
    const mv = Number(cap.marginV || 10);
    const ppos = (cap.pos || "bottom");
    if (ppos === "top") {
      subtitleBox.style.top = `${mv}px`;
    } else if (ppos === "middle") {
      subtitleBox.style.top = "50%";
      subtitleBox.style.transform = "translateY(-50%)";
    } else {
      subtitleBox.style.bottom = `${mv}px`;
    }

    // caption box / outline
    if (cap.box) {
      // 박스 배경 + 가독성용 그림자
      subtitleBox.style.background = "linear-gradient(to top, rgba(0,0,0,.55), rgba(0,0,0,0))";
      subtitleBox.style.textShadow = "0 1px 2px #000, 0 2px 6px #000";
    } else {
      // 박스 비활성화: 배경 투명 + 윤곽선(outline) 기반 text-shadow 적용
      subtitleBox.style.background = "transparent";
      {
        const outW = Math.max(0, Number(cap.outline||3));
        const oc = cap.outlineColor || "#000000";
        if (outW > 0) {
          const offs = [];
          const r = Math.max(1, Math.round(outW));
          const steps = [[-r,0],[r,0],[0,-r],[0,r],[-r,-r],[r,r],[-r,r],[r,-r]];
          for (let k=0;k<steps.length;k++){ const dx=steps[k][0], dy=steps[k][1]; offs.push(`${dx}px ${dy}px 0 ${oc}`); }
          subtitleBox.style.textShadow = offs.join(", ");
        } else {
          subtitleBox.style.textShadow = "none";
        }
      }
    }
  }

  function updateClock(ms) {
    clock.textContent = `${fmt(ms)} / ${fmt(state.totalMs)}`;
  }

  on(renderBtn, "click", async () => {
    if (!state.slug) { alert('프로젝트를 먼저 로드하세요.'); return; }
    try { if (state.audioCtx && state.audioCtx.state !== 'running') await state.audioCtx.resume(); } catch(e){}
    renderProgress.value = 0; renderStatus.textContent = '초기화...';
    if (window._renderEvt) { try { window._renderEvt.close(); } catch(e){} }
    const url = `/api/seq/${encodeURIComponent(state.slug)}/render`;
    const es = new EventSource(url);
    window._renderEvt = es;
    const startedAt = Date.now();
    es.addEventListener('progress', (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (typeof data.pct === 'number') renderProgress.value = Math.max(0, Math.min(100, data.pct));
        const sec = Math.round((Date.now() - startedAt)/1000);
        renderStatus.textContent = `${data.step || '처리중'} — ${data.detail || ''} (${sec}s)`;
      } catch(e) {}
    });
    es.addEventListener('done', (ev) => {
      try {
        const data = JSON.parse(ev.data);
        renderProgress.value = 100;
        renderStatus.textContent = data.ok ? `완료: ${data.output || ''}` : `실패: ${data.error || ''}`;
      } catch(e) { renderStatus.textContent = '완료'; }
      es.close();
    });
    es.onerror = () => { renderStatus.textContent = '오류 또는 연결 끊김'; es.close(); };
  });

  function fmt(ms) {
    const s = Math.floor(ms/1000);
    const m = Math.floor(s/60);
    const r = s%60;
    const d = Math.floor((ms%1000)/100);
    return `${String(m).padStart(2,"0")}:${String(r).padStart(2,"0")}.${d}`;
  }

})();