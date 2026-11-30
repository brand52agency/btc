/* BTC Buy Strategy shared engine: price history, the Trend + Value backtest, and chart hover readouts.
   Runs in the browser (global BBS) and in Node (require) so the saved fallback data is built by the same code. */
var BBS = (function(){
  const DAY = 864e5, iso = t => new Date(t).toISOString().slice(0,10);

  /* ---------- price history ---------- */
  // Full daily BTC/USD since 2010: the copy saved with the site (blockchain.com before 2015, Coinbase closes after)
  // topped up with Coinbase daily closes since it was saved; blockchain.com live if Coinbase is unreachable.
  async function loadHistory(base){
    base = base || "";
    let saved = null;
    try{
      const j = await fetch(base+"/data/btc-history.json").then(r => r.json()), t0 = Date.parse(j.start+"T00:00:00Z");
      saved = { t: j.p.map((_,i) => t0+i*DAY), p: j.p.slice() };
      return finish(merge(saved, await coinbaseCloses(saved.t[saved.t.length-1]+DAY)), "Coinbase");
    }catch(e){
      try{
        const r = await fetch("https://api.blockchain.info/charts/market-price?timespan=all&format=json&sampled=false&cors=true");
        if(!r.ok) throw new Error(r.status);
        const v = (await r.json()).values.filter(p => p.y > 0);
        if(v.length < 5000) throw new Error("short");
        return finish({ t: v.map(p => Math.floor(p.x*1000/DAY)*DAY), p: v.map(p => p.y) }, "blockchain.com");
      }catch(_){ if(saved) return finish(saved, "saved copy"); throw _; }
    }
  }
  function finish(H, src){ H.d = H.t.map(iso); H.src = src; return H; }
  // Coinbase daily closes from `fromT` up to yesterday (completed days only), as [[ms, close], ...]
  async function coinbaseCloses(fromT){
    const end0 = Math.floor(Date.now()/DAY)*DAY, out = new Map();
    for(let s = fromT; s < end0; s += 300*DAY){
      const e = Math.min(s+300*DAY, end0);
      const r = await fetch(`https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=86400&start=${iso(s)}T00:00:00Z&end=${new Date(e-1000).toISOString()}`);
      if(!r.ok) throw new Error("coinbase "+r.status);
      (await r.json()).forEach(c => { const t = c[0]*1000; if(t < end0) out.set(t, c[4]); });
    }
    return [...out.entries()].sort((a,b) => a[0]-b[0]);
  }
  // Replace/extend history with exchange closes from the first close onward (keeps the live signal and the backtest on the same numbers)
  function merge(H, closes){
    if(!closes || !closes.length) return H;
    const c0 = closes[0][0], keep = H.t.findIndex(t => t >= c0), k = keep < 0 ? H.t.length : keep;
    return { t: H.t.slice(0,k).concat(closes.map(c => c[0])), p: H.p.slice(0,k).concat(closes.map(c => c[1])) };
  }

  /* ---------- Trend + Value backtest ----------
     Every Sunday close: be in BTC if price > 150-day average (trend) or price < 200-week (1,400-day) average (value);
     otherwise cash. Trades execute at the next open (≈ the Sunday close) with fee + slippage. */
  function backtest(H, o){
    o = Object.assign({ start:"2015-01-01", oos:"2021-01-01", fee:0.006, slip:0.0005, st:0.30, lt:0.20 }, o||{});
    const n = H.p.length, P = H.p, T = H.t, D = H.d || H.t.map(iso), cost = o.fee + o.slip;
    const cs = [0]; P.forEach((v,i) => cs.push(cs[i]+v));
    const avg = (i,k) => i+1 >= k ? (cs[i+1]-cs[i+1-k])/k : null;
    const i0 = D.findIndex(d => d >= o.start), base = i0 - 1;            // invested at the close before the start date
    // daily simulation (pre-tax)
    let cash = 1, btc = 0, hold = 0, inAt = null, inWhy = "";
    const eqS = new Array(n).fill(null), eqB = new Array(n).fill(null), holdD = new Array(n).fill(0), trades = [], rt = [];
    eqS[base] = 1; eqB[base] = 1;
    for(let i = i0; i < n; i++){
      if(new Date(T[i]).getUTCDay() === 0 && i >= 1399){
        const sma = avg(i,150), ma = avg(i,1400), trend = P[i] > sma, value = P[i] < ma, want = (trend || value) ? 1 : 0;
        if(want !== hold){
          const td = iso(T[i]+DAY), px = P[i];
          if(want){ btc = cash*(1-cost)/px; cash = 0; inWhy = value && !trend ? "value" : "trend"; inAt = { d: td, p: px, t: T[i] };
            trades.push({ d: td, s: "B", p: Math.round(px), r: inWhy }); }
          else{ cash = btc*px*(1-cost); btc = 0; trades.push({ d: td, s: "S", p: Math.round(px), r: "trend lost" });
            rt.push({ in: inAt.d, out: td, pin: Math.round(inAt.p), pout: Math.round(px), ret: +(px/inAt.p-1).toFixed(4), why: inWhy, days: Math.round((T[i]-inAt.t)/DAY) }); }
          hold = want;
        }
      }
      eqS[i] = cash + btc*P[i]; eqB[i] = P[i]/P[base]; holdD[i] = hold;
    }
    if(hold) rt.push({ in: inAt.d, out: null, pin: Math.round(inAt.p), pout: Math.round(P[n-1]), ret: +(P[n-1]/inAt.p-1).toFixed(4), why: inWhy, days: Math.round((T[n-1]-inAt.t)/DAY) });
    // weekly series on Sundays
    const eq = { d:[], s:[], b:[] }, price = { d:[], p:[], sma:[], ma:[], h:[] };
    for(let i = i0; i < n; i++) if(new Date(T[i]).getUTCDay() === 0){
      eq.d.push(D[i]); eq.s.push(+eqS[i].toFixed(4)); eq.b.push(+eqB[i].toFixed(4));
      const a = avg(i,150), m = avg(i,1400);
      price.d.push(D[i]); price.p.push(Math.round(P[i])); price.sma.push(a && Math.round(a)); price.ma.push(m && Math.round(m)); price.h.push(holdD[i]);
    }
    // stats for a window starting at index j (pre-tax + after-tax)
    const window = (j) => {
      const yrs = (T[n-1]-T[j])/(365.25*DAY), f = (a) => a[n-1]/a[j];
      const dd = a => { let pk = -Infinity, m = 0; for(let i = j; i < n; i++){ pk = Math.max(pk,a[i]); m = Math.min(m, a[i]/pk-1); } return m; };
      const S = { "CAGR": f(eqS)**(1/yrs)-1, "Max DD": dd(eqS), "Final $": f(eqS) }, B = { "CAGR": f(eqB)**(1/yrs)-1, "Max DD": dd(eqB), "Final $": f(eqB) };
      return { s:S, b:B, at:{ s: taxed(j)**(1/yrs)-1, b: (1+Math.max(0,f(eqB)-1)*(1-o.lt) - Math.max(0,1-f(eqB)))**(1/yrs)-1 } };
    };
    // after-tax: tax each sale's gain (short-term under a year, long-term after), carry losses forward, liquidate at the end
    function taxed(j){
      const h0 = holdD[j-1]; let v = h0 ? 0 : 1, units = h0 ? 1/P[j-1] : 0, basis = h0 ? 1 : 0, bt = T[j-1], carry = 0, h = h0;
      const sell = (px, t) => { const proceeds = units*px*(1-cost); let gain = proceeds-basis;
        if(gain < 0){ carry += -gain; gain = 0; } else { const use = Math.min(carry, gain); carry -= use; gain -= use; }
        v = proceeds - gain*((t-bt)/DAY >= 365 ? o.lt : o.st); units = 0; basis = 0; };
      for(let i = j; i < n; i++){
        if(new Date(T[i]).getUTCDay() === 0 && holdD[i] !== h){
          if(holdD[i]){ units = v*(1-cost)/P[i]; basis = v; bt = T[i]; v = 0; } else sell(P[i], T[i]);
          h = holdD[i];
        }
      }
      if(units) sell(P[n-1]/(1-cost), T[n-1]);                            // final liquidation (no exit fee on the mark)
      return v;
    }
    const full = window(i0), oosI = D.findIndex(d => d >= o.oos), oos = window(oosI);
    // calendar-year returns
    const years = {}; let prev = base;
    for(let i = i0; i < n; i++){ const last = i === n-1 || D[i+1].slice(0,4) !== D[i].slice(0,4);
      if(last){ years[D[i].slice(0,4)] = [+(eqS[i]/eqS[prev]-1).toFixed(4), +(eqB[i]/eqB[prev]-1).toFixed(4)]; prev = i; } }
    // what happened a year after each day, grouped by price vs 200-week average (every day since 2016)
    const bins = [[],[],[],[]], z0 = D.findIndex(d => d >= "2016-01-01");
    for(let i = z0; i+365 < n; i++){ const m = avg(i,1400), r = P[i]/m; bins[r<1?0:r<1.5?1:r<2.5?2:3].push(P[i+365]/P[i]-1); }
    const med = a => { const s = a.slice().sort((x,y) => x-y), k = s.length>>1; return s.length%2 ? s[k] : (s[k-1]+s[k])/2; };
    const zones = ["Below 200-week avg","0–1.5× 200-week avg","1.5–2.5×","Above 2.5×"].map((z,k) => ({ z, n: bins[k].length,
      med: +med(bins[k]).toFixed(3), pos: +(bins[k].filter(x => x > 0).length/bins[k].length).toFixed(3) }));
    const last = n-1;
    return { stats: { full: { s: full.s, b: full.b }, oos: { s: oos.s, b: oos.b }, aftertax: full.at, aftertax_oos: oos.at },
      trades, rt, eq, price, years, zones,
      cur: { price: Math.round(P[last]), sma150: Math.round(avg(last,150)), ma200w: Math.round(avg(last,1400)), ratio: +(P[last]/avg(last,1400)).toFixed(3), asof: D[last] },
      asof: eq.d[eq.d.length-1] };
  }

  /* ---------- chart hover / tap readout ----------
     Each chart's draw function calls BBS.setHover(svg, spec) with:
       pick(x) → data index for an x in SVG units (or -1), x(i) → SVG x, top/bottom → crosshair span,
       title(i) → heading, rows(i) → [[label, color, value], ...], dots(i) → [[y, color], ...] (optional) */
  const css = `.hv-tip{position:absolute;z-index:6;pointer-events:none;min-width:150px;max-width:240px;padding:9px 11px;border-radius:11px;background:var(--raised,#161616);border:1px solid var(--border,#232328);box-shadow:0 14px 34px -12px rgba(0,0,0,.8);font:12.5px/1.45 var(--sans,system-ui);color:var(--ink2,#9c9c9c);opacity:0;transition:opacity .12s}
.hv-tip.show{opacity:1}.hv-tip .h{color:var(--ink,#fff);font-weight:600;font-size:13px;margin-bottom:3px}
.hv-tip .r{display:flex;align-items:center;gap:7px;justify-content:space-between}.hv-tip .r span:first-child{display:flex;align-items:center;gap:6px}
.hv-tip .r i{width:8px;height:8px;border-radius:50%;flex-shrink:0}.hv-tip .r b{font:500 12.5px var(--mono,monospace);color:var(--ink,#fff);font-variant-numeric:tabular-nums;white-space:nowrap}
@media (max-width:640px){.hv-tip{font-size:13.5px}.hv-tip .h{font-size:14px}.hv-tip .r b{font-size:13.5px}}`;
  let styled = false;
  function setHover(svg, spec){
    svg._hv = spec;
    if(svg._hvTip){ svg._hvTip.classList.remove("show"); svg._hvOn = -1; }
    if(svg._hvInit) return;
    svg._hvInit = true; svg._hvOn = -1;
    if(!styled && typeof document !== "undefined"){ const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st); styled = true; }
    const host = svg.parentElement; if(getComputedStyle(host).position === "static") host.style.position = "relative";
    const tip = document.createElement("div"); tip.className = "hv-tip"; tip.setAttribute("aria-hidden","true"); host.appendChild(tip); svg._hvTip = tip;
    const NS = "http://www.w3.org/2000/svg";
    const svgX = cx => { const r = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal; return (cx-r.left)*vb.width/r.width; };
    function hide(){ tip.classList.remove("show"); const g = svg.querySelector("g.hv"); if(g) g.remove(); svg._hvOn = -1; }
    function show(clientX){
      const S = svg._hv; if(!S) return; const sx = svgX(clientX), i = S.pick(sx);
      if(i == null || i < 0){ hide(); return; }
      if(i === svg._hvOn && svg.querySelector("g.hv")) return; svg._hvOn = i;
      let g = svg.querySelector("g.hv"); if(g) g.remove(); g = document.createElementNS(NS,"g"); g.setAttribute("class","hv"); g.setAttribute("pointer-events","none");
      const x = S.x(i), ln = document.createElementNS(NS,"line");
      Object.entries({ x1:x, x2:x, y1:S.top, y2:S.bottom, stroke:"var(--ink3,#6b6b72)", "stroke-width":1, "stroke-dasharray":"3 3" }).forEach(([k,v]) => ln.setAttribute(k,v)); g.appendChild(ln);
      (S.dots ? S.dots(i) : []).forEach(([y,c]) => { if(y == null || !isFinite(y)) return; const ci = document.createElementNS(NS,"circle");
        Object.entries({ cx:x, cy:y, r:4, fill:c, stroke:"var(--surface,#0e0e0e)", "stroke-width":1.5 }).forEach(([k,v]) => ci.setAttribute(k,v)); g.appendChild(ci); });
      svg.appendChild(g);
      tip.textContent = ""; const h = document.createElement("div"); h.className = "h"; h.textContent = S.title(i); tip.appendChild(h);
      S.rows(i).forEach(([lab,col,val]) => { const r = document.createElement("div"); r.className = "r"; const a = document.createElement("span");
        if(col){ const dot = document.createElement("i"); dot.style.background = col; a.appendChild(dot); } a.append(lab);
        const b = document.createElement("b"); b.textContent = val; r.append(a,b); tip.appendChild(r); });
      tip.classList.add("show");
      const hr = host.getBoundingClientRect(), sr = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal;
      const px = sr.left-hr.left + x*sr.width/vb.width, tw = tip.offsetWidth;
      let left = px + 12; if(left + tw > hr.width - 6) left = px - tw - 12; left = Math.max(6, left);
      tip.style.left = left+"px"; tip.style.top = (sr.top-hr.top + Math.max(4, S.top*sr.height/vb.height))+"px";
    }
    let down = null;
    svg.addEventListener("pointermove", e => {
      if(e.__mk) return;
      if(e.pointerType === "mouse"){ if(!e.buttons) show(e.clientX); else hide(); return; }
      if(down && !svg.classList.contains("zoomed") && Math.abs(e.clientX-down.x) > Math.abs(e.clientY-down.y)) show(e.clientX);   // finger drag scrubs (when not zoomed)
      else if(down && svg.classList.contains("zoomed")) hide();
    });
    svg.addEventListener("pointerdown", e => { if(e.__mk){ hide(); return; } down = { x:e.clientX, y:e.clientY }; show(e.clientX); });
    svg.addEventListener("pointerup", () => { down = null; });
    svg.addEventListener("pointercancel", () => { down = null; hide(); });
    svg.addEventListener("pointerleave", e => { if(e.pointerType === "mouse") hide(); });
    document.addEventListener("pointerdown", e => { if(!svg.contains(e.target)) hide(); });
  }
  // nearest index for evenly spaced points drawn from L to R
  const evenPick = (L, R, n) => x => (x < L-12 || x > R+12) ? -1 : Math.max(0, Math.min(n-1, Math.round((x-L)/(R-L)*(n-1))));

  return { DAY, iso, loadHistory, coinbaseCloses, merge, backtest, setHover, evenPick };
})();
if(typeof module !== "undefined") module.exports = BBS;
