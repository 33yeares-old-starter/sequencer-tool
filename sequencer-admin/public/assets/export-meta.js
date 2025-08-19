(function(){
  function cleanSlug(s){
    if (!s) return "";
    try { s = decodeURIComponent(String(s)); } catch(e){ s = String(s); }
    s = s.trim();
    // Cut at delimiters
    s = s.replace(/[#?].*$/, "");
    // If it contains a slash, take the first segment (avoid nested paths)
    if (s.indexOf("/") !== -1) s = s.split("/")[0];
    // Disallow empty after cleanup
    return s || "";
  }

  function detectFromDom(){
    // 1) common state objects
    try{ if (window.state && window.state.slug) return cleanSlug(window.state.slug); }catch(e){}
    try{ if (window.SEQUENCER && window.SEQUENCER.slug) return cleanSlug(window.SEQUENCER.slug); }catch(e){}
    try{ if (typeof window.slug === "string") return cleanSlug(window.slug); }catch(e){}

    // 2) explicit inputs/attributes
    var selectors = [
      '[data-key="slug"]',
      '#slug',
      'input[name="slug"]',
      'input[data-key="slug"]',
      '[data-slug]',
      '[data-project-slug]',
      '[data-project]'
    ];
    try{
      var nodes = document.querySelectorAll(selectors.join(","));
      for (var i=0;i<nodes.length;i++){
        var el = nodes[i];
        var v = (el.value!=null ? el.value : "") ||
                el.getAttribute("data-slug") ||
                (el.dataset ? (el.dataset.slug || el.dataset.projectSlug || el.dataset.project) : "") ||
                el.textContent;
        v = cleanSlug(v);
        if (v) return v;
      }
    }catch(e){}

    // 3) <body data-slug>, meta tags
    try{
      var bodyAttr = document.body && (document.body.getAttribute("data-slug") || (document.body.dataset ? document.body.dataset.slug : ""));
      bodyAttr = cleanSlug(bodyAttr);
      if (bodyAttr) return bodyAttr;
    }catch(e){}
    try{
      var mt = document.querySelector('meta[name="project-slug"], meta[name="slug"]');
      if (mt && mt.content) {
        var metaSlug = cleanSlug(mt.content);
        if (metaSlug) return metaSlug;
      }
    }catch(e){}

    return "";
  }

  function detectFromUrl(){
    try{
      // 4) URL search params
      var sp = new URLSearchParams(location.search || "");
      var keys = ["slug","project","p"];
      for (var i=0;i<keys.length;i++){
        var v = cleanSlug(sp.get(keys[i]));
        if (v) return v;
      }
      // 5) hash variants: #slug=foo, #/p/foo, #!/p/foo, #/projects/foo
      var h = String(location.hash || "");
      var m;
      m = /(?:^|[#&?])slug=([^&]+)/.exec(h); if (m) { var v1 = cleanSlug(m[1]); if (v1) return v1; }
      m = /#?!?\/p\/([^\/#?]+)/.exec(h);    if (m) { var v2 = cleanSlug(m[1]); if (v2) return v2; }
      m = /#?!?\/projects?\/([^\/#?]+)/.exec(h); if (m) { var v3 = cleanSlug(m[1]); if (v3) return v3; }

      // 6) pathname: /p/<slug>/..., /projects/<slug>/..., /api/seq/<slug>/...
      var p = String(location.pathname || "");
      m = /\/api\/seq\/([^\/#?]+)/.exec(p); if (m) { var v4 = cleanSlug(m[1]); if (v4) return v4; }
      m = /\/p\/([^\/#?]+)/.exec(p);        if (m) { var v5 = cleanSlug(m[1]); if (v5) return v5; }
      m = /\/projects?\/([^\/#?]+)/.exec(p);if (m) { var v6 = cleanSlug(m[1]); if (v6) return v6; }
    }catch(e){}
    return "";
  }

  function detectFromPageLinks(limitScan){
    // 7) scan DOM links/images to infer most frequent slug in paths
    var regexes = [
      /\/api\/seq\/([^\/#?]+)/,
      /\/p\/([^\/#?]+)/,
      /\/projects?\/([^\/#?]+)/,
      /\/projects\/([^\/#?]+)\/images\//,
    ];
    var counts = Object.create(null);
    var push = function(s){
      s = cleanSlug(s);
      if (!s) return;
      counts[s] = (counts[s]||0)+1;
    };
    try{
      var nodes = document.querySelectorAll("a[href], img[src], source[src], video[src], audio[src]");
      var n = Math.min(nodes.length, limitScan || 400);
      for (var i=0;i<n;i++){
        var url = nodes[i].getAttribute("href") || nodes[i].getAttribute("src") || "";
        for (var r=0;r<regexes.length;r++){
          var m = regexes[r].exec(url);
          if (m){ push(m[1]); break; }
        }
      }
      var best = "", bestC = 0;
      for (var k in counts){ if (counts[k] > bestC){ bestC = counts[k]; best = k; } }
      return best || "";
    }catch(e){ return ""; }
  }

  async function detectFromServer(){
    // 8) last resort: if there is only 1 project, we can safely auto-pick it
    try{
      var res = await fetch("/api/projects", { credentials: "same-origin" });
      if (!res.ok) return "";
      var j = await res.json();
      var slugs = (j && (j.slugs || (j.items||[]).map(function(x){return x.slug;}))) || [];
      if (Array.isArray(slugs) && slugs.length === 1) return cleanSlug(slugs[0]);
    }catch(e){}
    return "";
  }

  async function detectSlug(){
    // priority: DOM/state → URL → page links → server
    var s = detectFromDom();
    if (!s) s = detectFromUrl();
    if (!s) s = detectFromPageLinks(600);
    if (!s) s = await detectFromServer();
    if (s) {
      try{ localStorage.setItem("seq.current.slug", s); }catch(e){}
      return s;
    }
    // fallback to localStorage as very last resort
    try{
      var cached = cleanSlug(localStorage.getItem("seq.current.slug"));
      if (cached) return cached;
    }catch(e){}
    return "";
  }

  function addButton(){
    if (document.getElementById("btn-export-resolve")) return;
    var btn = document.createElement("button");
    btn.id = "btn-export-resolve";
    btn.textContent = "리졸브 메타 내보내기(XML)";
    btn.setAttribute("type","button");
    var css = btn.style;
    css.position="fixed"; css.right="16px"; css.bottom="16px"; css.zIndex=9999;
    css.padding="10px 14px"; css.borderRadius="8px"; css.border="none";
    css.background="#222"; css.color="#fff"; css.boxShadow="0 4px 12px rgba(0,0,0,.25)"; css.cursor="pointer";

    btn.onclick = async function(){
      try{
        var slug = await detectSlug();
        if (!slug) {
          console.warn("[export-meta] slug not found; checked DOM/URL/links/server");
          alert("현재 프로젝트 slug를 자동으로 찾지 못했어요. (DOM/URL/links/server 모두 실패) 페이지에 slug 요소가 있는지 확인해주세요.");
          return;
        }
        var url = "/api/seq/" + slug + "/export/xmeml?download=1";
        var res = await fetch(url);
        if(!res.ok){ var t = await res.clone().text(); throw new Error(t || ("HTTP "+res.status)); }
        var blob = await res.blob();
        var a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = "resolve_timeline.xml";
        document.body.appendChild(a); a.click();
        setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 4000);
      }catch(e){
        console.error(e);
        alert("내보내기 실패: " + (e && e.message ? e.message : e));
      }
    };
    document.body.appendChild(btn);
    // Shotcut (.mlt) export button
    if (!document.getElementById("btn-export-shotcut")) {
      var btn2 = document.createElement("button");
      btn2.id = "btn-export-shotcut";
      btn2.textContent = "Shotcut 메타 내보내기(MLT)";
      btn2.setAttribute("type","button");
      var css2 = btn2.style;
      css2.position = "fixed"; css2.right = "12px"; css2.bottom = "56px";
      css2.zIndex = 10000; css2.padding = "8px 12px"; css2.fontSize = "13px";
      css2.background = "#0b7285"; css2.color = "#fff"; css2.border = "0"; css2.borderRadius = "6px";
      css2.boxShadow = "0 2px 8px rgba(0,0,0,.2)"; css2.cursor = "pointer";
      btn2.onmouseenter = function(){ css2.filter = "brightness(1.05)"; };
      btn2.onmouseleave = function(){ css2.filter = ""; };
      btn2.onclick = async function(){
        try{
          var slug = await detectSlug();
          if (!slug) return alert("현재 프로젝트 slug를 찾을 수 없어요. 페이지에서 slug 표시 요소를 확인해주세요.");
          var res = await fetch("/api/seq/"+encodeURIComponent(slug)+"/export/mlt?download=1");
          if (!res.ok) throw new Error("HTTP "+res.status);
          var buf = await res.arrayBuffer();
          var blob = new Blob([buf], { type: "application/xml" });
          var a = document.createElement("a");
          a.href = URL.createObjectURL(blob);
          a.download = slug + ".mlt";
          document.body.appendChild(a); a.click();
          setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 4000);
        }catch(e){
          console.error(e);
          alert("Shotcut 내보내기 실패: " + (e && e.message ? e.message : e));
        }
      };
      document.body.appendChild(btn2);
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", addButton);
  else addButton();
})();