
const API = {
  async listProjects() {
    const res = await fetch(`/api/projects`);
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },
  async init(slug) {
    const res = await fetch(`/api/seq/${encodeURIComponent(slug)}/init`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body?.ok === false) {
      const msg = body?.error || (await res.text());
      throw new Error(msg);
    }
    return body;
  },
  async saveSequences(slug, sequences) {
    const res = await fetch(`/api/seq/${encodeURIComponent(slug)}/sequences`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sequences)
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },
  async genSubtitles(slug) {
    const res = await fetch(`/api/seq/${encodeURIComponent(slug)}/subtitles`, { method: "POST" });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },
  async genMeta(slug, options) {
    const res = await fetch(`/api/seq/${encodeURIComponent(slug)}/meta`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ options: options || {} })
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  }
};
window.SeqAPI = API;
