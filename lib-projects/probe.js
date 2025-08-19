
import { spawn } from "node:child_process";

export function ffprobeDurationMs(filePath) {
  return new Promise((resolve, reject) => {
    const p = spawn("ffprobe", [
      "-v", "error",
      "-show_entries", "format=duration",
      "-of", "default=noprint_wrappers=1:nokey=1",
      filePath
    ], { windowsHide: true });

    let out = "", err = "";
    p.stdout.on("data", (d) => out += d.toString());
    p.stderr.on("data", (d) => err += d.toString());
    p.on("close", (code) => {
      if (code !== 0) return reject(new Error(`ffprobe failed (${code}): ${err}`));
      const sec = parseFloat(out.trim());
      if (isNaN(sec)) return reject(new Error(`ffprobe returned NaN for ${filePath}`));
      resolve(Math.round(sec * 1000));
    });
  });
}

export async function batchDurationsMs(files) {
  const result = {};
  for (const f of files) {
    try { result[f] = await ffprobeDurationMs(f); } catch (e) { result[f] = 0; }
  }
  return result;
}
