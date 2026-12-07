// For each GIF post in data/media.json, saves what the Trending page needs to play it itself
// (X's embed makes visitors press play; X stores GIFs as silent MP4s we can autoplay on a loop):
//   x: { name, handle, avatar, text, mp4, poster, w, h }
//
//   node scripts/gif-media.mjs          only GIFs that don't have it yet
//   node scripts/gif-media.mjs --all    refresh every GIF
//
// The files are saved under assets/x/ because X refuses its GIF files when another site links to them.
// Uses X's public syndication endpoint (the one its embeds load). A post that's been deleted or
// has no GIF keeps no `x` and the page falls back to the normal X embed.
import fs from "node:fs";

const file = new URL("../data/media.json", import.meta.url);
const d = JSON.parse(fs.readFileSync(file, "utf8"));
const all = process.argv.includes("--all");
const token = id => ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, "");

const dir = new URL("../assets/x/", import.meta.url);
fs.mkdirSync(dir, { recursive: true });
async function save(url, name) {
  const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  fs.writeFileSync(new URL(name, dir), Buffer.from(await r.arrayBuffer()));
  return `/assets/x/${name}`;
}

let ok = 0, tried = 0;
for (const i of d.items) {
  if (i.kind !== "gif" || (i.x && !all)) continue;
  tried++;
  const id = (i.url.match(/status\/(\d+)/) || [])[1];
  try {
    const r = await fetch(`https://cdn.syndication.twimg.com/tweet-result?id=${id}&token=${token(id)}&lang=en`,
      { headers: { "user-agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(10000) });
    const t = await r.json();
    const m = (t.mediaDetails || []).find(x => x.type === "animated_gif");
    const mp4 = m?.video_info?.variants?.find(v => v.content_type === "video/mp4")?.url;
    if (!mp4) { delete i.x; console.log("no gif:", i.url); continue; }
    const [a, b] = t.display_text_range || [0, t.text.length];
    let text = [...t.text].slice(a, b).join("");
    for (const u of t.entities?.urls || []) text = text.replaceAll(u.url, u.display_url);
    text = text.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim()
      .replace(/\b(f)u(ck)/gi, "$1***").replace(/\b(s)hit/gi, "$1***");   // site rule: no uncensored profanity
    const ext = u => (u.match(/\.(jpe?g|png|webp)(\?|$)/i) || [, "jpg"])[1];
    const av = t.user.profile_image_url_https;
    i.x = { name: t.user.name, handle: t.user.screen_name, text,
      avatar: await save(av, `av-${t.user.screen_name}.${ext(av)}`),
      mp4: await save(mp4, `${id}.mp4`), poster: await save(m.media_url_https, `${id}.${ext(m.media_url_https)}`),
      w: m.original_info?.width, h: m.original_info?.height };
    ok++;
  } catch (e) { console.log("failed:", i.url, e.message); }
}
fs.writeFileSync(file, JSON.stringify(d, null, 2) + "\n");
console.log(`${ok}/${tried} GIFs saved`);
