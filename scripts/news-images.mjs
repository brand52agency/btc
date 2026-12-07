// Adds each story's preview image (the og:image / twitter:image the publisher sets for link previews)
// to data/news.json and data/top-news.json as `img`.
//
//   node scripts/news-images.mjs          only stories that don't have one yet
//   node scripts/news-images.mjs --all    re-check every story
//
// Sites that block automated requests (e.g. The Block, CoinDesk) get no image; the page shows a
// flag tile for those instead. api/news.mjs does the same thing for new stories automatically.
import fs from "node:fs";
import { previewImage } from "../api/_og.mjs";

const all = process.argv.includes("--all");
for (const name of ["news.json", "top-news.json"]) {
  const file = new URL(`../data/${name}`, import.meta.url);
  const d = JSON.parse(fs.readFileSync(file, "utf8"));
  let found = 0, tried = 0;
  await Promise.all(d.items.map(async i => {
    if (i.img && !all) return;
    tried++;
    const img = await previewImage(i.url);
    if (img) { i.img = img; found++; } else delete i.img;
  }));
  // The same picture on two different stories means a link points at the wrong article or the site
  // uses one image for everything: keep it only on the story with a full (non-shortlink) URL.
  const by = new Map(); d.items.filter(i => i.img).forEach(i => by.set(i.img, [...(by.get(i.img) || []), i]));
  for (const its of by.values()) if (its.length > 1) its.forEach(i => { if (/[?&]p=\d+/.test(i.url) || its.every(x => !/[?&]p=\d+/.test(x.url))) delete i.img; });
  fs.writeFileSync(file, JSON.stringify(d, null, 2) + "\n");
  console.log(`${name}: ${found}/${tried} new images`);
}
