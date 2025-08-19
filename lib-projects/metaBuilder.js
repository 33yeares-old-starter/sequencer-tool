
import path from "node:path";
import fs from "node:fs";
import { writeJsonAtomic } from "./io.js";
import { metaJsonPath, captionsDir } from "./paths.js";
import { batchDurationsMs } from "./probe.js";

export async function generateMeta(projectPath, sequences, subtitles, options = {}) {
  const width = options.width ?? 1080;
  const height = options.height ?? 1920;
  const fps = options.fps ?? 30;
  const fontDefault = options.font ?? "public/assets/NotoSansKR-Regular.ttf";
  const bgm = options.bgm ?? null;
  const out = options.output ?? "out/final.mp4";

  const ttsDir = path.join(projectPath, "tts");
  const ttsAbs = {};
  sequences.mapping.flatMap(s => s.ttsRefs).forEach(f => { ttsAbs[f] = path.join(ttsDir, f); });
  const durations = await batchDurationsMs(Object.values(ttsAbs));

  const capDir = captionsDir(projectPath);
  await fs.promises.mkdir(capDir, { recursive: true });

  const scenes = [];
  for (const scene of sequences.mapping) {
    const pre = scene.prePadMs ?? 0;
    const post = scene.postPadMs ?? 0;

    const myLines = (subtitles.lines||[]).filter(ln => (scene.ttsRefs||[]).includes(ln.tts));
    const captionText = myLines.map(ln => (ln.text||"").replace(/\r?\n/g," ")).join("\n").trim();
    const capFile = path.join(capDir, `${scene.sceneId || `scene_${scenes.length+1}`}.txt`);
    await fs.promises.writeFile(capFile, captionText, "utf-8");

    let rel = pre;
    const tts = (scene.ttsRefs||[]).map(ref => {
      const off = rel;
      const dur = durations[path.join(ttsDir, ref)] ?? 0;
      rel += dur;
      return { file: `tts/${ref}`, offsetMs: off };
    });

    const ttsDur = (scene.ttsRefs||[]).reduce((a, ref) => a + (durations[path.join(ttsDir, ref)] ?? 0), 0);
    const durationMs = pre + ttsDur + post;

    const c = scene.caption || {};
    const caption = {
      textfile: path.relative(projectPath, capFile).replace(/\\/g,"/"),
      pos: c.pos ?? "bottom",
      align: c.align ?? "center",
      box: c.box ?? true,
      lineSpacing: c.lineSpacing ?? 6,
      font: c.font ?? fontDefault,
      fontSize: c.fontSize ?? 64,
      marginV: c.marginV ?? 80,
      marginH: c.marginH ?? 60,
      color: c.color ?? "#FFFFFF",
      bold: c.bold ?? false,
      outline: c.outline ?? 3,
      outlineColor: c.outlineColor ?? "#000000",
      shadow: c.shadow ?? 0
    };

    scenes.push({
      image: scene.image,
      durationMs,
      effect: scene.effect || "none",
      kenBurns: scene.kenBurns ?? { type: "in", zoomFrom: 1.0, zoomTo: 1.08, anchor: "center" },
      caption,
      tts
    });
  }

  const meta = {
    output: out,
    width, height, fps,
    font: fontDefault,
    ...(bgm ? { bgm } : {}),
    baseDir: projectPath.replace(/\\/g,"/"),
    scenes
  };

  await writeJsonAtomic(metaJsonPath(projectPath), meta);
  return { scenes: scenes.length, durationMs: scenes.reduce((a, s) => a + s.durationMs, 0) };
}
