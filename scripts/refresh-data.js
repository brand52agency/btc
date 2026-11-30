// Rebuilds the saved fallback data: data/btc-history.json (blockchain.com before Coinbase existed,
// Coinbase daily closes after) and the backtest + signal snapshot embedded in index.html.
// Usage: node scripts/refresh-data.js
const fs = require("fs"), path = require("path"), BBS = require("../assets/bbs.js");
const root = path.join(__dirname, ".."), DAY = 864e5;
(async () => {
  const bc = await fetch("https://api.blockchain.info/charts/market-price?timespan=all&format=json&sampled=false").then(r => r.json());
  const v = bc.values.filter(p => p.y > 0);
  let H = { t: v.map(p => Math.floor(p.x*1000/DAY)*DAY), p: v.map(p => p.y) };
  const closes = await BBS.coinbaseCloses(Date.UTC(2015,0,1));
  H = BBS.merge(H, closes);
  for(let i = 1; i < H.t.length; i++) if(H.t[i]-H.t[i-1] !== DAY) throw new Error("gap at "+BBS.iso(H.t[i]));
  const r = x => x < 1000 ? +x.toPrecision(4) : +x.toFixed(2);
  fs.writeFileSync(path.join(root,"data/btc-history.json"), JSON.stringify({ start: BBS.iso(H.t[0]),
    source: "blockchain.com daily USD until "+BBS.iso(closes[0][0])+", Coinbase BTC-USD daily closes after", p: H.p.map(r) }));
  H.d = H.t.map(BBS.iso);
  const B = BBS.backtest(H);
  // signal snapshot via the page's own signalRows()
  let html = fs.readFileSync(path.join(root,"index.html"), "utf8");
  const fnSrc = html.match(/const ZN=\[\[.*?\];\n(function signalRows[\s\S]*?\n})\n/);
  const signalRows = new Function("const ZN=[[1,\"Deep value\"],[1.5,\"Good value\"],[2.5,\"Fair\"],[99,\"Expensive\"]];"+fnSrc[1]+"; return signalRows;")();
  const snap = signalRows(H.t.map((t,i) => [t, H.p[i]])).slice(0,104);
  html = html.replace(/const H = \{.*?\};\n/, () => "const H = "+JSON.stringify(B)+";\n")
             .replace(/const SNAPSHOT = \[.*?\];\n/, () => "const SNAPSHOT = "+JSON.stringify(snap)+";\n");
  fs.writeFileSync(path.join(root,"index.html"), html);
  console.log("history", H.d[0], "→", H.d[H.d.length-1], H.p.length, "days; coinbase from", BBS.iso(closes[0][0]));
  console.log("backtest through", B.asof, "| trades", B.trades.length, "| snapshot", snap[0].date, snap[0].action);
})().catch(e => { console.error(e); process.exit(1); });
