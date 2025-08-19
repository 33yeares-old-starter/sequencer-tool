
import fs from "node:fs";
import path from "node:path";

export async function readJson(file, defaultValue = null) {
  try {
    const txt = await fs.promises.readFile(file, "utf-8");
    return JSON.parse(txt);
  } catch (e) {
    if (e.code === "ENOENT") return defaultValue;
    throw e;
  }
}

export async function writeJsonAtomic(file, data) {
  const tmp = file + ".tmp-" + Date.now();
  const dir = path.dirname(file);
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.writeFile(tmp, JSON.stringify(data, null, 2), "utf-8");
  await fs.promises.rename(tmp, file);
}

export async function listDir(dir) {
  try { return await fs.promises.readdir(dir); }
  catch (e) { if (e.code === "ENOENT") return []; throw e; }
}

export function fileExists(p) { try { fs.accessSync(p); return true; } catch (e) { return false; } }
export function statMtimeMs(p) { try { return fs.statSync(p).mtimeMs; } catch (e) { return 0; } }
