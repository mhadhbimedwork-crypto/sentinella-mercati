// Segnali day trading DAL VIVO, calcolati a ogni richiesta (cache 60 s): stesse regole di backtest/day_segnali.mjs.
// Legge gli agenti scelti dall'ottimizzazione (day.json) e la storia (day_storico.json) dal repository GitHub,
// scarica le ultime barre (Binance per le cripto, Yahoo per forex, oro e indici) e restituisce lo stesso formato di day_segnali.json.
const RAW = 'https://raw.githubusercontent.com/mhadhbimedwork-crypto/sentinella-mercati/main/risultati/';
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36' };
const CLASSI = [
  { id: 'cripto', nome: 'Cripto (Binance)', costo: 0.0014, mercati: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'ADAUSDT', 'DOGEUSDT', 'LINKUSDT', 'AVAXUSDT', 'LTCUSDT', 'TRXUSDT'].map(s => ({ s, src: 'b', nome: s.replace('USDT', ''), mt5: s.replace('USDT', 'USD') })) },
  { id: 'forex', nome: 'Forex maggiori', costo: 0.00012, mercati: [['EURUSD=X', 'EURUSD'], ['GBPUSD=X', 'GBPUSD'], ['USDJPY=X', 'USDJPY'], ['AUDUSD=X', 'AUDUSD'], ['USDCAD=X', 'USDCAD'], ['USDCHF=X', 'USDCHF'], ['NZDUSD=X', 'NZDUSD'], ['EURJPY=X', 'EURJPY'], ['GBPJPY=X', 'GBPJPY'], ['EURGBP=X', 'EURGBP']].map(([s, n]) => ({ s, src: 'y', nome: n, mt5: n })) },
  { id: 'oroindici', nome: 'Oro, argento e indici', costo: 0.0004, mercati: [['GC=F', 'Oro', 'XAUUSD'], ['SI=F', 'Argento', 'XAGUSD'], ['^GSPC', 'S&P 500', 'US500'], ['^NDX', 'Nasdaq 100', 'US100'], ['^DJI', 'Dow Jones', 'US30'], ['^GDAXI', 'DAX', 'GER40'], ['^FTSE', 'FTSE 100', 'UK100'], ['^N225', 'Nikkei 225', 'JP225']].map(([s, n, m]) => ({ s, src: 'y', nome: n, mt5: m })) }];
const MSTF: Record<string, number> = { '15m': 9e5, '1h': 36e5 };
// ---- dayagents.js (stesso file dell'app)
const DA: any = (() => { const self: any = {}; // Agenti di day trading: stesse regole nei test (Node) e nell'app (browser). Nessuna posizione resta aperta a fine giornata (UTC).
(function (root) {
  const ema = (a, p) => { const k = 2 / (p + 1), o = new Array(a.length); let e = a[0]; for (let i = 0; i < a.length; i++) { e = i ? a[i] * k + e * (1 - k) : a[0]; o[i] = e } return o };
  const sma = (a, p) => { const o = new Array(a.length); let s = 0; for (let i = 0; i < a.length; i++) { s += a[i]; if (i >= p) s -= a[i - p]; o[i] = i >= p - 1 ? s / p : a[i] } return o };
  const sdv = (a, p) => { const o = new Array(a.length), m = sma(a, p); for (let i = 0; i < a.length; i++) { if (i < p - 1) { o[i] = 0; continue } let s = 0; for (let j = i - p + 1; j <= i; j++) s += (a[j] - m[i]) ** 2; o[i] = Math.sqrt(s / p) } return o };
  const wilder = (a, p) => { const o = new Array(a.length); o[0] = a[0]; for (let i = 1; i < a.length; i++) o[i] = (o[i - 1] * (p - 1) + a[i]) / p; return o };
  const rsi = (c, p) => { const up = [0], dn = [0]; for (let i = 1; i < c.length; i++) { const d = c[i] - c[i - 1]; up.push(d > 0 ? d : 0); dn.push(d < 0 ? -d : 0) } const u = wilder(up, p), d = wilder(dn, p); return c.map((_, i) => d[i] === 0 ? 100 : 100 - 100 / (1 + u[i] / d[i])) };
  function prep(raw, ms) {
    const n = raw.length, K = { n, ms, t: raw.map(r => r[0]), o: raw.map(r => r[1]), h: raw.map(r => r[2]), l: raw.map(r => r[3]), c: raw.map(r => r[4]), v: raw.map(r => r[5]), _: {} };
    const { h, l, c } = K;
    K.atr = wilder(c.map((x, i) => i ? Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])) : h[i] - l[i]), 14);
    K.dayId = K.t.map(t => Math.floor(t / 864e5)); K.mn = K.t.map(t => Math.floor((t % 864e5) / 6e4)); K.hr = K.mn.map(m => Math.floor(m / 60));
    K.eod = K.t.map((_, i) => i == n - 1 || K.dayId[i + 1] !== K.dayId[i]);
    K.vwap = new Array(n); let pv = 0, vv = 0, d0 = -1; for (let i = 0; i < n; i++) { if (K.dayId[i] !== d0) { d0 = K.dayId[i]; pv = 0; vv = 0 } const tp = (h[i] + l[i] + c[i]) / 3; pv += tp * K.v[i]; vv += K.v[i]; K.vwap[i] = vv > 0 ? pv / vv : c[i] }
    K.pdH = new Array(n).fill(NaN); K.pdL = new Array(n).fill(NaN); { let cd = -1, ch = 0, cl = 0, ph = NaN, pl = NaN; for (let i = 0; i < n; i++) { if (K.dayId[i] !== cd) { if (cd >= 0) { ph = ch; pl = cl } cd = K.dayId[i]; ch = h[i]; cl = l[i] } else { ch = Math.max(ch, h[i]); cl = Math.min(cl, l[i]) } K.pdH[i] = ph; K.pdL[i] = pl } }
    K.ema = p => K._['e' + p] ??= ema(c, p); K.sma = p => K._['s' + p] ??= sma(c, p); K.sd = p => K._['d' + p] ??= sdv(c, p); K.rsi = p => K._['r' + p] ??= rsi(c, p); K.smaV = p => K._['v' + p] ??= sma(K.v, p);
    K.hh = p => K._['hh' + p] ??= h.map((_, i) => { if (i < p) return Infinity; let m = -Infinity; for (let j = i - p; j < i; j++) if (h[j] > m) m = h[j]; return m });
    K.ll = p => K._['ll' + p] ??= l.map((_, i) => { if (i < p) return -Infinity; let m = Infinity; for (let j = i - p; j < i; j++) if (l[j] < m) m = l[j]; return m });
    return K
  }
  const AG = {
    orb: { nome: 'Rottura del range di apertura', grid: [{ h0: 0, m: 60 }, { h0: 7, m: 60 }, { h0: 13, m: 60 }, { h0: 0, m: 30 }, { h0: 7, m: 30 }, { h0: 13, m: 30 }], desc: p => `si compra/vende la rottura del range delle ${p.m} minuti dopo le ${p.h0}:00 UTC, entro 8 ore`,
      sig(K, p) { const s = new Int8Array(K.n), a = p.h0 * 60, b = a + p.m, e = a + 480; let day = -1, hi = -Infinity, lo = Infinity, done = false; for (let i = 0; i < K.n; i++) { if (K.dayId[i] !== day) { day = K.dayId[i]; hi = -Infinity; lo = Infinity; done = false } const m = K.mn[i]; if (m >= a && m < b) { hi = Math.max(hi, K.h[i]); lo = Math.min(lo, K.l[i]) } else if (m >= b && m < e && !done && hi > -Infinity) { if (K.c[i] > hi) { s[i] = 1; done = true } else if (K.c[i] < lo) { s[i] = -1; done = true } } } return s } },
    vwapT: { nome: 'VWAP, seguire il trend', grid: [{ e: 20 }, { e: 50 }, { e: 100 }], desc: p => `il prezzo supera il VWAP di giornata e la media a ${p.e}: si segue la direzione`,
      sig(K, p) { const s = new Int8Array(K.n), E = K.ema(p.e); for (let i = 1; i < K.n; i++) { if (K.mn[i] < 120) continue; if (K.c[i] > K.vwap[i] && K.c[i - 1] <= K.vwap[i - 1] && K.c[i] > E[i]) s[i] = 1; else if (K.c[i] < K.vwap[i] && K.c[i - 1] >= K.vwap[i - 1] && K.c[i] < E[i]) s[i] = -1 } return s } },
    vwapR: { nome: 'VWAP, ritorno alla media', grid: [{ k: 2 }, { k: 2.5 }, { k: 3 }, { k: 3.5 }], desc: p => `il prezzo si allontana dal VWAP di ${p.k} ATR: si scommette sul ritorno`,
      sig(K, p) { const s = new Int8Array(K.n); for (let i = 1; i < K.n; i++) { if (K.mn[i] < 120 || !(K.atr[i] > 0)) continue; const d = (K.c[i] - K.vwap[i]) / K.atr[i], q = (K.c[i - 1] - K.vwap[i - 1]) / K.atr[i - 1]; if (d < -p.k && q >= -p.k) s[i] = 1; else if (d > p.k && q <= p.k) s[i] = -1 } return s } },
    rsi2: { nome: 'RSI(2) in controtendenza', grid: [{ r: 5 }, { r: 10 }, { r: 15 }], desc: p => `RSI a 2 periodi sotto ${p.r} (o sopra ${100 - p.r}) nella direzione della media a 200`,
      sig(K, p) { const s = new Int8Array(K.n), R = K.rsi(2), E = K.ema(200); for (let i = 1; i < K.n; i++) { if (R[i] < p.r && K.c[i] > E[i]) s[i] = 1; else if (R[i] > 100 - p.r && K.c[i] < E[i]) s[i] = -1 } return s } },
    bbk: { nome: 'Rottura delle bande di Bollinger', grid: [{ k: 2 }, { k: 2.5 }, { k: 3 }], desc: p => `chiusura fuori dalla banda di Bollinger 20/${p.k}`,
      sig(K, p) { const s = new Int8Array(K.n), M = K.sma(20), D = K.sd(20); for (let i = 21; i < K.n; i++) { const u = M[i] + p.k * D[i], dn = M[i] - p.k * D[i], pu = M[i - 1] + p.k * D[i - 1], pd = M[i - 1] - p.k * D[i - 1]; if (K.c[i] > u && K.c[i - 1] <= pu) s[i] = 1; else if (K.c[i] < dn && K.c[i - 1] >= pd) s[i] = -1 } return s } },
    pull: { nome: 'Ritracciamento sulla media', grid: [{ a: 20, b: 50 }, { a: 10, b: 30 }, { a: 30, b: 100 }], desc: p => `trend dato da medie ${p.a}/${p.b}; si entra quando il prezzo tocca la media ${p.a} e riparte`,
      sig(K, p) { const s = new Int8Array(K.n), A = K.ema(p.a), B = K.ema(p.b), R = K.rsi(14); for (let i = 1; i < K.n; i++) { if (A[i] > B[i] && K.l[i] <= A[i] && K.c[i] > A[i] && R[i] < 60) s[i] = 1; else if (A[i] < B[i] && K.h[i] >= A[i] && K.c[i] < A[i] && R[i] > 40) s[i] = -1 } return s } },
    don: { nome: 'Rottura del canale (Donchian)', grid: [{ p: 20 }, { p: 40 }, { p: 80 }], desc: p => `chiusura oltre massimo/minimo delle ultime ${p.p} barre`,
      sig(K, p) { const s = new Int8Array(K.n), H = K.hh(p.p), L = K.ll(p.p); for (let i = p.p; i < K.n; i++) { if (K.c[i] > H[i]) s[i] = 1; else if (K.c[i] < L[i]) s[i] = -1 } return s } },
    burst: { nome: 'Esplosione di volume', grid: [{ k: 3 }, { k: 4 }, { k: 5 }], desc: p => `volume oltre ${p.k} volte la media e candela lunga: si segue la direzione`,
      sig(K, p) { const s = new Int8Array(K.n), V = K.smaV(20); for (let i = 21; i < K.n; i++) { if (K.v[i] > p.k * V[i - 1] && Math.abs(K.c[i] - K.o[i]) > K.atr[i]) s[i] = K.c[i] > K.o[i] ? 1 : -1 } return s } },
    sweep: { nome: 'Caccia agli stop del giorno prima', grid: [{ w: 0.3 }, { w: 0.6 }, { w: 1 }], desc: p => `il prezzo buca massimo/minimo di ieri e rientra con ombra di almeno ${p.w} ATR: si scommette sul rientro`,
      sig(K, p) { const s = new Int8Array(K.n); for (let i = 1; i < K.n; i++) { if (K.mn[i] < 60 || !(K.pdH[i] > 0)) continue; if (K.h[i] > K.pdH[i] && K.c[i] < K.pdH[i] && K.h[i] - K.c[i] >= p.w * K.atr[i]) s[i] = -1; else if (K.l[i] < K.pdL[i] && K.c[i] > K.pdL[i] && K.c[i] - K.l[i] >= p.w * K.atr[i]) s[i] = 1 } return s } } };
  const EXITS = []; for (const sd of [1, 1.5, 2, 3]) for (const tp of [0, 1.5, 2, 3]) for (const be of [0, 1]) for (const hrs of [0, 1]) EXITS.push({ sd, tp, be, hrs });
  // Simula le operazioni: ingresso all'apertura della barra dopo il segnale, stop, take profit, pareggio dopo +1R, chiusura a fine giornata.
  // Se stop e take profit cadono nella stessa barra vale lo stop (ipotesi prudente).
  function simulate(K, sig, x, o) {
    o = o || {}; const c0 = o.cost ?? 0.0014, delay = o.delay || 0, T = [], n = K.n; let busy = -1, open = null;
    for (let i = 0; i < n - 1 - delay; i++) {
      const d = sig[i]; if (!d || i <= busy) continue; if (x.hrs && !(K.hr[i] >= 7 && K.hr[i] < 21)) continue;
      const a = K.atr[i]; if (!(a > 0)) continue; const j0 = i + 1 + delay; if (j0 >= n || K.dayId[j0] !== K.dayId[i]) continue;
      const E = K.o[j0], SD = x.sd * a; let stop = E - d * SD; const tp = x.tp ? E + d * x.tp * SD : null; let px = null, jx = -1, best = E;
      for (let j = j0; j < n; j++) {
        if (d > 0 ? K.l[j] <= stop : K.h[j] >= stop) { px = d > 0 ? Math.min(stop, K.o[j]) : Math.max(stop, K.o[j]); jx = j; break }
        if (tp != null && (d > 0 ? K.h[j] >= tp : K.l[j] <= tp)) { px = tp; jx = j; break }
        best = d > 0 ? Math.max(best, K.h[j]) : Math.min(best, K.l[j]); if (x.be && d * (best - E) >= SD) stop = d > 0 ? Math.max(stop, E) : Math.min(stop, E);
        if (K.eod[j]) { px = K.c[j]; jx = j; break }
      }
      if (px == null) { open = { dir: d, E, SD, stop, tp, t0: K.t[j0], i0: j0, R: d * (K.c[n - 1] - E) / SD, atr: a }; busy = n; break }
      busy = jx; T.push([K.t[j0], K.t[jx] + K.ms, d * (px - E) / SD, c0 * E / SD, o.ix ?? 0])
    }
    return { T, open }
  }
  const api = { prep, AG, EXITS, simulate, ema, sma, rsi };
  root.DayAgents = api;
})(self);
 return self.DayAgents })();
async function yahoo(sym: string, tf: string) {
  for (const h of ['query1', 'query2']) {
    try {
      const r = await fetch(`https://${h}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=${tf == '15m' ? '15m' : '1h'}&range=${tf == '15m' ? '10d' : '60d'}`, { headers: UA });
      if (!r.ok) continue; const R = (await r.json()).chart.result[0], q = R.indicators.quote[0], out: number[][] = [];
      R.timestamp.forEach((t: number, i: number) => { if (q.close[i] != null && q.open[i] != null && q.high[i] != null && q.low[i] != null) out.push([t * 1000, q.open[i], q.high[i], q.low[i], q.close[i], q.volume?.[i] || 0, 0]) });
      return { raw: out, live: R.meta?.regularMarketPrice || null, liveT: (R.meta?.regularMarketTime || 0) * 1000 }
    } catch (_) { }
  }
  throw new Error('yahoo non risponde')
}
async function binance(sym: string, tf: string) {
  for (const h of ['https://data-api.binance.vision', 'https://api.binance.com']) {
    try { const r = await fetch(`${h}/api/v3/klines?symbol=${sym}&interval=${tf}&limit=1000`); if (!r.ok) continue; const a = await r.json(); return { raw: a.map((k: any[]) => [k[0], +k[1], +k[2], +k[3], +k[4], +k[5], +k[9]]), live: +a[a.length - 1][4], liveT: Date.now() } } catch (_) { }
  }
  throw new Error('binance non risponde')
}
let CACHE: any = null, CT = 0, CFG: any = null, CFGT = 0;
async function calcola() {
  if (!CFG || Date.now() - CFGT > 30 * 6e4) { const [d, h] = await Promise.all([fetch(RAW + 'day.json').then(r => r.json()), fetch(RAW + 'day_storico.json').then(r => r.json()).catch(() => [])]); CFG = { D: d, H: (h || []).slice(-8) }; CFGT = Date.now() }
  const { D, H } = CFG, now = Date.now(), out: any = { at: new Date().toISOString(), fonte: 'dal vivo', risk: 0.005, agenti: [], mercati: {}, snap: [], log: [] };
  const volte = (c: string, a: string, k: string) => H.filter((r: any) => (r.scelte || []).some((s: any) => s.c == c && s.a == a && s.k == k && s.s != 'a riposo')).length;
  const cache: Record<string, any[]> = {}, show = new Set<string>();
  async function dati(C: any, tf: string) {
    const id = C.id + tf; if (cache[id]) return cache[id];
    const res = await Promise.all(C.mercati.map(async (m: any) => { try { const d = m.src == 'b' ? await binance(m.s, tf) : await yahoo(m.s, tf); const raw = d.raw.filter((r: number[]) => r[0] + MSTF[tf] <= now); if (raw.length < 100) throw new Error('storia corta'); return { m, K: DA.prep(raw, MSTF[tf]), live: d.live, liveT: d.liveT } } catch (e) { out.log.push(m.s + ' ' + tf + ': ' + (e as Error).message); return null } }));
    return cache[id] = res.filter(Boolean)
  }
  for (const CD of D.classi || []) {
    const C = CLASSI.find(c => c.id == CD.id); if (!C) continue; const COST = CD.costo ?? C.costo;
    for (const A of CD.agenti || []) {
      const base = { cls: C.id, clsNome: C.nome, agente: A.agente, nome: A.nome, stato: A.stato, regola: A.regola || null, tf: A.tf || null };
      if (!((A.stato == 'promosso' || A.stato == 'in prova') && A.chiave)) { out.agenti.push({ ...base, segnali: [] }); continue }
      const v = volte(C.id, A.agente, A.chiave), x = A.uscita, def = DA.AG[A.agente], ms = MSTF[A.tf];
      const rec: any = { ...base, stabile: v + ' su ' + H.length, adottabile: A.stato == 'promosso' && v >= 3, uscita: x, par: A.par, costo: COST, verifica: A.verifica, segnali: [] };
      for (const s of await dati(C, A.tf)) {
        const K = s.K, n = K.n, sig = def.sig(K, A.par), i = n - 1, fresca = now - (K.t[i] + ms) < ms + 5 * 6e4, a = K.atr[i]; if (!(a > 0)) continue;
        const sim = DA.simulate(K, sig, x, { cost: COST, ix: 0 }), op = sim.open && K.dayId[sim.open.i0] === K.dayId[i] ? sim.open : null;
        const nuovo = fresca && sig[i] !== 0 && K.dayId[i] === Math.floor(now / 864e5) && !(x.hrs && !(K.hr[i] >= 7 && K.hr[i] < 21)) && !op;
        if (!nuovo && !op) continue;
        const d = nuovo ? sig[i] : op.dir, E = nuovo ? K.c[i] : op.E, SD = nuovo ? x.sd * a : op.SD, px = s.live || K.c[i]; show.add(C.id + '|' + s.m.nome);
        rec.segnali.push({ sym: s.m.nome, mt5: s.m.mt5, dir: d > 0 ? 'compra' : 'vendi', stato: nuovo ? 'nuovo' : 'aperta', entrata: +E.toPrecision(6), px, stop: +(nuovo ? E - d * SD : op.stop).toPrecision(6), stopIniziale: +(E - d * SD).toPrecision(6), tp: x.tp ? +(E + d * x.tp * SD).toPrecision(6) : null, r1: +(E + d * SD).toPrecision(6), stopDist: +SD.toPrecision(5), R: +(d * (px - E) / SD).toFixed(2), dal: new Date(nuovo ? K.t[i] + ms : op.t0).toISOString(), barraSegnale: K.t[i], chiusuraUTC: '23:45 UTC' })
      }
      out.agenti.push(rec)
    }
  }
  for (const C of CLASSI) { const S = await dati(C, '1h'); for (const s of S) { const K = s.K, n = K.n, e = K.ema(200)[n - 1], b24 = n - 1 - 24, px = s.live || K.c[n - 1]; out.snap.push({ cls: C.id, sym: s.m.nome, mt5: s.m.mt5, px: K.c[n - 1], live: s.live, liveT: s.liveT, ch24: b24 >= 0 ? +(px / K.c[b24] - 1).toFixed(4) : null, spark: Array.from(K.c.slice(n - 48), (z: number) => +z.toPrecision(6)), trend: px > e ? 'su' : 'giu', sopraEma200: px > e, ultimaBarra: K.t[n - 1] + 36e5, atr: +K.atr[n - 1].toPrecision(5), pdH: +K.pdH[n - 1].toPrecision(6), pdL: +K.pdL[n - 1].toPrecision(6) }); if (show.has(C.id + '|' + s.m.nome) || s.m.nome == 'BTC') { const f = n - 96; out.mercati[s.m.nome] = { cls: C.id, t: K.t.slice(f), c: Array.from(K.c.slice(f)), vwap: Array.from(K.vwap.slice(f), (z: number) => +z.toPrecision(6)), pdH: +K.pdH[n - 1].toPrecision(6), pdL: +K.pdL[n - 1].toPrecision(6), px, atr: +K.atr[n - 1].toPrecision(5) } } } }
  return out
}
Deno.serve(async (req) => {
  const H = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Cache-Control': 'max-age=30' };
  if (req.method == 'OPTIONS') return new Response(null, { headers: H });
  try { if (!CACHE || Date.now() - CT > 6e4) { CACHE = await calcola(); CT = Date.now() } return new Response(JSON.stringify(CACHE), { headers: H }) }
  catch (e) { return new Response(JSON.stringify({ errore: (e as Error).message }), { status: 500, headers: H }) }
});
