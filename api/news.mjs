// "What's changing" world news for the home page.
//
// GET /api/news                 -> the latest saved briefing (from Upstash Redis), or 404 if none yet.
// GET with the Vercel cron header -> builds a fresh briefing with Claude, saves it, returns it.
//
// The cron in vercel.json calls this every other day (odd dates, 13:00 UTC). Vercel sends "Authorization: Bearer <CRON_SECRET>"
// when the CRON_SECRET env var is set, so only the cron (or someone with the secret) can trigger
// a refresh. Needs ANTHROPIC_API_KEY. Without it the page falls back to data/news.json.
import Anthropic from "@anthropic-ai/sdk";
import { previewImage } from "./_og.mjs";

const env = suffix => Object.entries(process.env).find(([k, v]) => k.endsWith(suffix) && v)?.[1];
const R_URL = env("KV_REST_API_URL") || env("UPSTASH_REDIS_REST_URL");
const R_TOKEN = env("KV_REST_API_TOKEN") || env("UPSTASH_REDIS_REST_TOKEN");
const KEY = "news:v1";
const FEEDS = [
  "https://cointelegraph.com/rss/tag/bitcoin",
  "https://decrypt.co/feed",
  "https://www.theblock.co/rss.xml",
];
const CATEGORIES = ["countries", "banks", "institutions", "people", "headwinds"];
const SIGNALS = ["up", "down", "mixed"];

const reply = (body, status = 200, cache = "public, max-age=300, s-maxage=900") =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": cache } });

async function redisGet() {
  if (!R_URL || !R_TOKEN) return null;
  const r = await fetch(`${R_URL}/get/${KEY}`, { headers: { Authorization: `Bearer ${R_TOKEN}` } });
  if (!r.ok) return null;
  const v = (await r.json()).result;
  return v ? JSON.parse(v) : null;
}
async function redisSet(obj) {
  const r = await fetch(`${R_URL}/set/${KEY}`, { method: "POST", headers: { Authorization: `Bearer ${R_TOKEN}` }, body: JSON.stringify(obj) });
  if (!r.ok) throw new Error(`redis set ${r.status}`);
}

/* ---------- headlines from a few public RSS feeds (last 10 days) ---------- */
const strip = s => (s || "").replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&#8217;|&rsquo;/g, "'").replace(/&quot;|&#8220;|&#8221;/g, '"').replace(/&[a-z#0-9]+;/g, " ").replace(/\s+/g, " ").trim();
async function headlines() {
  const cutoff = Date.now() - 10 * 864e5, out = [];
  await Promise.all(FEEDS.map(async u => {
    try {
      const xml = await (await fetch(u, { headers: { "user-agent": "Mozilla/5.0 (compatible; BTCBuyStrategyNews/1.0)" }, signal: AbortSignal.timeout(10000) })).text();
      for (const it of xml.split(/<item[\s>]/).slice(1)) {
        const tag = t => strip((it.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [])[1]);
        const t = Date.parse(tag("pubDate"));
        if (!t || t < cutoff) continue;
        out.push({ date: new Date(t).toISOString().slice(0, 10), title: tag("title"), link: tag("link"), summary: tag("description").slice(0, 280), feed: new URL(u).hostname });
      }
    } catch { /* a feed being down is fine */ }
  }));
  return out.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 90);
}

const SYSTEM = `You write the "What's changing" briefing for BTC Buy Strategy, a free site for everyday Bitcoin savers.
Readers want to know how Bitcoin adoption around the world is changing: which countries, central banks and governments, which banks, which big institutions (funds, pensions, companies), and how everyday people are adopting it, plus the real setbacks.

Cover the last two months (about 60 days). Keep the 10 to 14 most important developments from that window, and check every day for anything new that belongs on the list. Favor genuine adoption or policy changes (a law, a bank launching Bitcoin service, a central bank rule, a sovereign or pension purchase, a large company decision, measurable growth in everyday use) over price moves, trading chatter, altcoins and opinion pieces. Include at least one setback or headwind when a meaningful one exists. Cover the whole world, not just the U.S.

Use only the headline list you are given and your web search results. Every item must be a real event you saw in those sources, with the URL of an article that reports it. Do not invent facts, numbers, dates or quotes; if a detail is unclear, leave it out. Use web search to find important adoption news from the last 60 days that the headline list misses and to confirm details, but keep it brief. Drop items older than 60 days.

For each item write, in plain English for a non-expert:
- headline: short, factual, under 90 characters
- what: 1 to 3 sentences on what happened, with the key concrete details
- why: 1 to 2 sentences on why it matters from a big-picture, macro view: what it signals about Bitcoin becoming part of the financial system. No price predictions and no financial advice.

When you are done, reply with only a JSON object (no prose before or after) in this shape:
{"highlight": "1 to 2 sentences on what is new or special today compared with the previous briefing (or, if nothing important is new, the most notable development of the past week)",
 "pulse": "2 sentences (under 450 characters in total) summing up what has changed over the past two months",
 "items": [{"date": "YYYY-MM-DD", "category": "countries|banks|institutions|people|headwinds", "signal": "up|down|mixed", "place": "country or region, or Global", "headline": "", "what": "", "why": "", "source": "publication name", "url": "https://..."}]}
Sort items newest first.`;

// Shorten to at most n characters, ending at a sentence break so nothing stops mid-word.
const clip = (t, n) => { if (t.length <= n) return t; const c = t.slice(0, n), e = Math.max(c.lastIndexOf(". "), c.lastIndexOf("! "), c.lastIndexOf("? "));
  return e > n * 0.4 ? c.slice(0, e + 1) : c.slice(0, c.lastIndexOf(" ")) + "…"; };

function parseBriefing(text) {
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("no JSON in reply");
  const j = JSON.parse(text.slice(a, b + 1));
  const s = v => (typeof v === "string" ? v.trim() : "");
  const items = (Array.isArray(j.items) ? j.items : []).map(i => ({
    date: /^\d{4}-\d{2}-\d{2}$/.test(s(i.date)) ? s(i.date) : "",
    category: CATEGORIES.includes(s(i.category)) ? s(i.category) : "institutions",
    signal: SIGNALS.includes(s(i.signal)) ? s(i.signal) : "mixed",
    place: s(i.place).slice(0, 40), headline: s(i.headline).slice(0, 140), what: s(i.what).slice(0, 700),
    why: s(i.why).slice(0, 500), source: s(i.source).slice(0, 60), url: /^https?:\/\//.test(s(i.url)) ? s(i.url) : "",
  })).filter(i => i.headline && i.what && i.why && i.url).slice(0, 16);
  if (items.length < 3) throw new Error(`only ${items.length} usable items`);
  return { highlight: clip(s(j.highlight), 600), pulse: clip(s(j.pulse), 800), items };
}

async function build() {
  const client = new Anthropic();
  const [news, prev] = await Promise.all([headlines(), redisGet().catch(() => null)]);
  const today = new Date().toISOString().slice(0, 10);
  const user = `Today is ${today}.

Bitcoin headlines from the last 10 days (date | source | title | link | summary):
${news.map(h => `${h.date} | ${h.feed} | ${h.title} | ${h.link} | ${h.summary}`).join("\n") || "(feeds unavailable today; rely on web search)"}

${prev?.items?.length ? `The previous briefing, for continuity (keep an item while it is within 60 days and still among the most important; say in "highlight" what is new):\n${prev.items.map(i => `${i.date} | ${i.place} | ${i.headline} | ${i.url}`).join("\n")}` : ""}`;

  const messages = [{ role: "user", content: user }];
  let msg;
  for (let turn = 0; turn < 4; turn++) {
    msg = await client.beta.messages.stream({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium" },
      system: SYSTEM,
      tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 6 }],
      messages,
    }).finalMessage();
    if (msg.stop_reason !== "pause_turn") break;          // long server-tool turns pause; resume them
    messages.push({ role: "assistant", content: msg.content });
  }
  if (msg.stop_reason === "refusal") throw new Error("model declined");
  const text = msg.content.filter(b => b.type === "text").map(b => b.text).join("");
  const b = parseBriefing(text), seen = new Map((prev?.items || []).map(i => [i.url, i.added || prev.updated]));
  b.items.forEach(i => { i.added = seen.get(i.url) || today; });     // when each story first appeared, for the "New" badge
  // Preview image for each story: reuse the one found last time, otherwise read the article's og:image.
  // Sites that block us just get no image (the page shows a flag tile instead).
  const prevImg = new Map((prev?.items || []).filter(i => i.img).map(i => [i.url, i.img]));
  await Promise.all(b.items.map(async i => { const img = prevImg.get(i.url) || await previewImage(i.url, 8000); if (img) i.img = img; }));
  b.items.sort((x, y) => y.date.localeCompare(x.date));
  return { updated: today, auto: true, window: "Past 2 months", ...b };
}

export async function GET(req) {
  // Trim both sides: a secret pasted into Vercel often carries a trailing newline.
  const secret = (process.env.CRON_SECRET || "").trim();
  const auth = (req.headers.get("authorization") || "").trim();
  const isCron = !!secret && auth === `Bearer ${secret}`;
  if (auth && !isCron) {                    // someone tried to trigger a refresh: say why it didn't run
    return reply({ error: secret ? "wrong secret" : "CRON_SECRET not set on the server" }, 401, "no-store");
  }
  if (isCron) {
    if (!process.env.ANTHROPIC_API_KEY) return reply({ error: "ANTHROPIC_API_KEY not set" }, 501, "no-store");
    if (!R_URL || !R_TOKEN) return reply({ error: "storage not configured" }, 503, "no-store");
    try {
      const b = await build();
      await redisSet(b);
      return reply({ ok: true, items: b.items.length, updated: b.updated }, 200, "no-store");
    } catch (e) {
      console.error("news refresh failed:", e);
      return reply({ error: "refresh failed" }, 502, "no-store");   // keep serving yesterday's briefing
    }
  }
  try {
    const b = await redisGet();
    return b ? reply(b) : reply({ error: "no briefing yet" }, 404, "no-store");
  } catch {
    return reply({ error: "news unavailable" }, 502, "no-store");
  }
}
