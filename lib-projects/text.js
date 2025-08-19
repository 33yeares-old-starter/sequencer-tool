
export function msToSrt(ms) {
  const z = (n, l=2) => String(n).padStart(l, '0');
  const hours = Math.floor(ms / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  const millis = ms % 1000;
  return `${z(hours)}:${z(minutes)}:${z(seconds)},${String(millis).padStart(3,'0')}`;
}

export function msToAss(ms) {
  const hours = Math.floor(ms / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  const cs = Math.floor((ms % 1000) / 10);
  const z = (n, l=2) => String(n).padStart(l, '0');
  return `${hours}:${z(minutes)}:${z(seconds)}.${z(cs)}`;
}

export function wrapCaption(text, maxLen = 16) {
  const words = (text||"").split(/\s+/);
  const lines = [];
  let cur = "";
  for (const w of words) {
    if (!cur) { cur = w; continue; }
    if ((cur + " " + w).length > maxLen) { lines.push(cur); cur = w; }
    else cur += " " + w;
  }
  if (cur) lines.push(cur);
  return lines.join("\n");
}
