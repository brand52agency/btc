// Fills in thumbnail, video length, shape and author name for each post in data/media.json,
// using X's public embed data (the same source the official embed uses).
//
//   node scripts/media-meta.mjs          only posts that don't have a thumbnail yet
//   node scripts/media-meta.mjs --all    refresh every post
//
// Add a post by pasting {"url": "...", "date": "YYYY-MM-DD", "kind": "video", "note": "..."} into
// data/media.json, then run this. Posts with no video, GIF or image are reported so you can drop them.
import fs from "node:fs";

const FILE = new URL("../data/media.json", import.meta.url);
const all = process.argv.includes("--all");
const d = JSON.parse(fs.readFileSync(FILE, "utf8"));
const token = id => ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, "");

for (const it of d.items) {
  if (it.thumb && !all) continue;
  const id = (it.url.match(/status\/(\d+)/) || [])[1];
  if (!id) { console.warn("skip, not a post URL:", it.url); continue; }
  try {
    const r = await fetch(`https://cdn.syndication.twimg.com/tweet-result?id=${id}&token=${token(id)}`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    const md = j.mediaDetails || [];
    const m = md.find(x => x.type === "video" || x.type === "animated_gif") || md.find(x => x.type === "photo");
    if (!m) { console.warn("NO MEDIA, consider removing:", it.url); continue; }
    it.kind = m.type === "animated_gif" ? "gif" : m.type === "photo" ? "image" : "video";
    if (it.kind === "image") { const o = m.original_info; if (o?.width) it.ar = [o.width, o.height]; }
    it.thumb = m.media_url_https;
    const ar = m.video_info?.aspect_ratio; if (ar) it.ar = ar;
    const dur = m.video_info?.duration_millis; if (dur) it.dur = Math.round(dur / 1000); else delete it.dur;
    if (j.user?.name) it.name = j.user.name;
    if (!it.date && j.created_at) it.date = j.created_at.slice(0, 10);
    console.log("ok", it.kind.padEnd(5), it.url);
  } catch (e) { console.warn("failed:", it.url, e.message); }
}
fs.writeFileSync(FILE, JSON.stringify(d, null, 2) + "\n");
