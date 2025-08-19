
window.fetchJSON = async function(url, opts){
  const res = await fetch(url, opts);
  const text = await res.text(); // single read
  if (!res.ok) throw new Error(text || ("HTTP " + res.status));
  try { return JSON.parse(text || "{}"); } catch (e) { throw e; }
};
