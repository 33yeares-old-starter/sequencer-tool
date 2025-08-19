
import path from "node:path";
import fs from "node:fs";

export function getProjectsRoot() {
  const env = process.env.PROJECTS_ROOT;
  if (env && env.trim()) return path.resolve(env);
  const fallback = path.resolve(process.cwd(), "../projects");
  return fallback;
}

export function getProjectPath(slug) {
  const root = getProjectsRoot();
  return path.join(root, slug);
}

export function ensureProject(slug) {
  const p = getProjectPath(slug);
  if (!fs.existsSync(p)) throw new Error(`Project not found: ${p}`);
  return p;
}

export function imagesDir(projectPath) { return path.join(projectPath, "images"); }
export function ttsDir(projectPath) { return path.join(projectPath, "tts"); }
export function captionsDir(projectPath) { return path.join(projectPath, "captions"); }

export function sequencesJsonPath(projectPath) { return path.join(projectPath, "sequences.json"); }
export function subtitlesJsonPath(projectPath) { return path.join(projectPath, "subtitles.json"); }
export function subtitlesSrtPath(projectPath) { return path.join(projectPath, "subtitles.srt"); }
export function subtitlesAssPath(projectPath) { return path.join(projectPath, "subtitles.ass"); }
export function metaJsonPath(projectPath) { return path.join(projectPath, "meta.json"); }
