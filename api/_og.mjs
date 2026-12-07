// Shared helper (not an endpoint: Vercel skips files starting with "_").
// Finds the preview image a publisher sets for link previews (og:image or twitter:image).
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36";
// Site-wide logos and stock pictures that say nothing about the story; better to show the flag tile.
const GENERIC = /staticimg\.com\/@kudos|tradingview\.com\/static\/images\/illustrations|tokenpost-og|editorial\.fxsstatic\.com\/images\/i\/|\/(og|og-image|default|logo|placeholder|share)[-_.]?[a-z0-9]*\.(png|jpe?g|webp)(\?|$)|logo/i;
const attr = (tag, a) => (tag.match(new RegExp(`${a}\\s*=\\s*["']([^"']*)["']`, "i")) || [])[1];

export async function previewImage(url, timeoutMs = 12000) {
  try {
    const r = await fetch(url, { headers: { "user-agent": UA, accept: "text/html" }, redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return null;
    const html = (await r.text()).slice(0, 400000);
    let best = null;
    for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
      const key = (attr(tag, "property") || attr(tag, "name") || "").toLowerCase();
      if (key === "og:image" || key === "og:image:secure_url" || (key === "twitter:image" && !best)) {
        const c = attr(tag, "content"); if (c) { best = c; if (key.startsWith("og:")) break; }
      }
    }
    if (!best) return null;
    const abs = new URL(best.replace(/&amp;/g, "&"), r.url || url).href;
    return /^https:\/\//.test(abs) && !GENERIC.test(abs) ? abs : null;
  } catch { return null; }
}
