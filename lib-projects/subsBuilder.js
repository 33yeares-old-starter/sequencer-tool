
import path from "node:path";
import fs from "node:fs";
import { batchDurationsMs } from "./probe.js";
import { writeJsonAtomic } from "./io.js";
import { subtitlesJsonPath, subtitlesSrtPath, subtitlesAssPath } from "./paths.js";
import { msToSrt, msToAss, wrapCaption } from "./text.js";

function toHexBbggrr(hex) {
  // input "#RRGGBB" -> "&HBBGGRR&"
  const m = /^#?([0-9a-fA-F]{6})$/.exec((hex||"").trim());
  if (!m) return "&HFFFFFF&";
  const rr = m[1].slice(0,2);
  const gg = m[1].slice(2,4);
  const bb = m[1].slice(4,6);
  return "&H" + bb + gg + rr + "&";
}

export async function buildSubtitles(projectPath, sequences, ttsMeta, options = {}) {
  const ttsDir = path.join(projectPath, "tts");

  // 1) Build TTS list from meta (file + text)
  let ttsList = [];
  if (Array.isArray(ttsMeta?.items)) {
    ttsList = ttsMeta.items.map(it => ({ file: it.file || it.filename || it.name, text: it.text ?? it.sentence ?? it.caption ?? "" }));
  } else if (Array.isArray(ttsMeta)) {
    ttsList = ttsMeta.map(it => ({ file: it.file || it.filename || it.name, text: it.text ?? it.sentence ?? it.caption ?? "" }));
  }
  ttsList = ttsList.filter(x => typeof x.file === "string" && x.file.trim().length > 0);

  // 2) Map absolute paths for files referenced by sequences.ttsRefs
  const refs = [];
  for (const sc of (sequences?.mapping || [])) {
    const arr = Array.isArray(sc?.ttsRefs) ? sc.ttsRefs : [];
    for (const r of arr) if (typeof r === "string" && r.trim()) refs.push(r);
  }
  const uniqRefs = Array.from(new Set(refs));
  const ttsFiles = {};
  for (const f of uniqRefs) ttsFiles[f] = path.join(ttsDir, f);

  // 3) Probe durations
  const durations = await batchDurationsMs(Object.values(ttsFiles));

  // 4) Build timeline lines (align each line to its owning scene to inherit caption styles)
  const lines = [];
  const lineStyles = []; // {color, bold, outline, outlineColor, pos, align}
  let t = 0;
  for (const sc of (sequences?.mapping || [])) {
    const pre = Math.max(0, Number(sc?.prePadMs)||0);
    const post = Math.max(0, Number(sc?.postPadMs)||0);
    t += pre;
    const style = Object.assign({},
      { color: "#FFFFFF", bold: false, outline: 3, outlineColor: "#000000", pos: "bottom", align: "center" },
      sc?.caption || {}
    );
    for (const r of (Array.isArray(sc?.ttsRefs) ? sc.ttsRefs : [])) {
      if (typeof r !== "string" || !r.trim()) continue;
      const meta = ttsList.find(x => x.file === r);
      const abs = ttsFiles[r];
      const dur = Number(durations[abs]||0);
      const start = t;
      const end = t + dur;
      lines.push({ tts: r, text: (meta?.text || "").trim(), startMs: start, endMs: end });
      lineStyles.push(style);
      t += dur;
    }
    t += post;
  }

  // 5) Write subtitles.json
  const jsonOut = subtitlesJsonPath(projectPath);
  await writeJsonAtomic(jsonOut, { lines });

  // 6) Write SRT
  const srtOut = subtitlesSrtPath(projectPath);
  const srtBody = lines.map((ln, i) => {
    const idx = i+1;
    const start = msToSrt(ln.startMs);
    const end = msToSrt(ln.endMs);
    const text = wrapCaption(ln.text, 24);
    return `${idx}\n${start} --> ${end}\n${text}\n`;
  }).join("\n");
  await fs.promises.writeFile(srtOut, srtBody, "utf-8");

  // 7) Write ASS (with per-line overrides for color/bold/outline/outlineColor)
  const assOut = subtitlesAssPath(projectPath);
  const hdr = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default, Pretendard, 48, &H00FFFFFF, &H000000FF, &H00000000, &H64000000, 0, 0, 0, 0, 100, 100, 0, 0, 1, 3, 0, 2, 20, 20, 40, 1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const assLines = lines.map((ln, i) => {
    const st = msToAss(ln.startMs);
    const en = msToAss(ln.endMs);
    const stl = lineStyles[i] || {};
    const clr = toHexBbggrr(stl.color || "#FFFFFF");
    const bord = Math.max(0, Number(stl.outline||3));
    const oclr = toHexBbggrr(stl.outlineColor || "#000000");
    const b = stl.bold ? 1 : 0;
    const alignMap = { left: 1, center: 2, right: 3 };
    const posMap = { top: 8, middle: 5, bottom: 2 };
    const align = alignMap[stl.align||"center"] || 2;
    const pos = posMap[stl.pos||"bottom"] || 2;
    const tags = `{\\c${clr}\\3c${oclr}\\bord${bord}\\b${b}\\an${pos}}`;
    const text = (ln.text||"").replace(/\n/g, "\\N");
    return `Dialogue: 0,${st},${en},Default,,0,0,0,,${tags}${text}`;
  }).join("\n");

  await fs.promises.writeFile(assOut, hdr + assLines + "\n", "utf-8");

  return { count: lines.length };
}
