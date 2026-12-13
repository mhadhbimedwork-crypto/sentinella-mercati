// Arbitraggio statistico tra coppie (pairs trading) in giornata: quando due mercati legati si allontanano troppo,
// si compra quello rimasto indietro e si vende quello andato avanti; si chiude quando tornano vicini o a fine giornata.
// Barre da 1 ora, dati reali. Rapporto di copertura stimato solo con dati passati. Costi su entrambe le gambe.
// Selezione sul primo 60%, giudizio sul 40% mai visto. Output: risultati/coppie.json
import fs from 'node:fs';
import { rd, sleep } from './lib.mjs';
import { carica, MSTF } from './daydata.mjs';
const MS = MSTF['1h'], CAP0 = 1000, W = 500;
const M = { BTC: { s: 'BTCUSDT', src: 'b', c: 0.0010 }, ETH: { s: 'ETHUSDT', src: 'b', c: 0.0010 }, Oro: { s: 'GC=F', src: 'y', c: 0.0004 }, Argento: { s: 'SI=F', src: 'y', c: 0.0006 },
  'S&P 500': { s: '^GSPC', src: 'y', c: 0.0003 }, 'Nasdaq 100': { s: '^NDX', src: 'y', c: 0.0003 }, DAX: { s: '^GDAXI', src: 'y', c: 0.0003 }, 'Euro Stoxx 50': { s: '^STOXX50E', src: 'y', c: 0.0004 },
  EURUSD: { s: 'EURUSD=X', src: 'y', c: 0.00012 }, GBPUSD: { s: 'GBPUSD=X', src: 'y', c: 0.00015 }, AUDUSD: { s: 'AUDUSD=X', src: 'y', c: 0.00015 }, NZDUSD: { s: 'NZDUSD=X', src: 'y', c: 0.0002 } };
const COPPIE = [['BTC', 'ETH'], ['Oro', 'Argento'], ['S&P 500', 'Nasdaq 100'], ['DAX', 'Euro Stoxx 50'], ['EURUSD', 'GBPUSD'], ['AUDUSD', 'NZDUSD']];
const GRID = []; for (const k of [1.5, 2, 2.5, 3]) for (const L of [50, 100, 200]) for (const ex of [0, 0.5]) for (const st of [1.5, 2.5]) for (const hrs of [0, 1]) GRID.push({ k, L, ex, st, hrs });
const dati = {}, log = [];
for (const [n, m] of Object.entries(M)) { try { dati[n] = await carica(m, '1h', 17000); await sleep(200) } catch (e) { log.push(n + ': ' + e.message) } }
function allinea(a, b) { const mb = new Map(dati[b].map(r => [r[0], r])), A = [], B = []; for (const r of dati[a]) { const q = mb.get(r[0]); if (q) { A.push(r); B.push(q) } } return [A, B] }
function prepara(A, B) {
  const n = A.length, la = A.map(r => Math.log(r[4])), lb = B.map(r => Math.log(r[4])), beta = new Float64Array(n).fill(NaN), s = new Float64Array(n).fill(NaN);
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    // beta usa solo le W barre PRIMA di i (nessuna informazione futura)
    if (i >= W) { const mx = sx / W, my = sy / W, vx = sxx / W - mx * mx; beta[i] = vx > 0 ? (sxy / W - mx * my) / vx : NaN; const al = my - beta[i] * mx; s[i] = la[i] - (al + beta[i] * lb[i]) }
    sx += lb[i]; sy += la[i]; sxx += lb[i] * lb[i]; sxy += lb[i] * la[i];
    if (i >= W) { sx -= lb[i - W]; sy -= la[i - W]; sxx -= lb[i - W] * lb[i - W]; sxy -= lb[i - W] * la[i - W] }
  }
  const t = A.map(r => r[0]), day = t.map(x => Math.floor(x / 864e5)), hr = t.map(x => Math.floor((x % 864e5) / 36e5)), eod = t.map((_, i) => i == n - 1 || day[i + 1] !== day[i]);
  return { n, t, la, lb, A, B, beta, s, day, hr, eod }
}
function zeta(P, L) { const z = new Float64Array(P.n).fill(NaN); for (let i = W + L; i < P.n; i++) { let m = 0, q = 0; for (let j = i - L; j < i; j++) { m += P.s[j]; q += P.s[j] * P.s[j] } m /= L; const sd = Math.sqrt(Math.max(1e-12, q / L - m * m)); z[i] = (P.s[i] - m) / sd } return z }
// operazioni: ritorno in % del nozionale lordo (gamba A + gamba B)
function opera(P, z, g, cA, cB, delay = 0) {
  const T = []; let i = W + g.L;
  while (i < P.n - 1 - delay) {
    if (!(Math.abs(z[i]) > g.k) || (g.hrs && !(P.hr[i] >= 7 && P.hr[i] < 21))) { i++; continue }
    const j0 = i + 1 + delay; if (j0 >= P.n || P.day[j0] !== P.day[i]) { i++; continue }
    const d = z[i] > 0 ? -1 : 1, b = Math.abs(P.beta[i]) || 1, ea = P.A[j0][1], eb = P.B[j0][1]; let jx = -1, why = '';
    for (let j = j0; j < P.n; j++) {
      if (d * z[j] >= -g.ex) { jx = j; why = 'rientro'; break }
      if (Math.abs(z[j]) > g.k + g.st) { jx = j; why = 'stop'; break }
      if (P.eod[j]) { jx = j; why = 'fineGiornata'; break }
    }
    if (jx < 0) break;
    const xa = P.A[jx][4], xb = P.B[jx][4], ra = Math.log(xa / ea), rb = Math.log(xb / eb), lordo = d * (ra - Math.sign(P.beta[i]) * b * rb) / (1 + b), costo = (cA + b * cB) / (1 + b);
    T.push([P.t[j0], P.t[jx] + MS, lordo - costo, why, d]); i = jx + 1
  }
  return T
}
function conto(T, t0, t1, lev = 1) {
  const L = T.filter(r => r[0] >= t0 && r[0] < t1); let eq = CAP0, peak = CAP0, dd = 0; const days = {}, curva = [], mesi = {};
  for (const r of L) { const pnl = eq * lev * r[2]; eq += pnl; peak = Math.max(peak, eq); dd = Math.min(dd, eq / peak - 1); const d = Math.floor(r[1] / 864e5); days[d] = (days[d] || 0) + pnl; curva.push([r[1], +eq.toFixed(2)]); const m = new Date(r[1]).toISOString().slice(0, 7); mesi[m] = (mesi[m] || 0) + r[2] * lev }
  const dv = Object.values(days), yrs = (t1 - t0) / (365.25 * 864e5), mv = Object.entries(mesi).sort();
  return { n: L.length, wr: L.length ? L.filter(r => r[2] > 0).length / L.length : 0, medio: L.length ? L.reduce((s, r) => s + r[2], 0) / L.length : 0, eq, cagr: Math.pow(Math.max(eq, 1) / CAP0, 1 / yrs) - 1, dd,
    giorniPos: dv.length ? dv.filter(x => x > 0).length / dv.length : 0, peggiorGiorno: dv.length ? Math.min(...dv) / CAP0 : 0, mesiPos: mv.length ? mv.filter(x => x[1] > 0).length / mv.length : 0, mesi: mv.map(([m, v]) => [m, +v.toFixed(4)]), curva }
}
const sl = p => ({ n: p.n, wr: rd(p.wr, 3), medio: rd(p.medio, 5), eq: rd(p.eq, 0), cagr: rd(p.cagr, 3), dd: rd(p.dd, 3), giorniPos: rd(p.giorniPos, 3), peggiorGiorno: rd(p.peggiorGiorno, 4), mesiPos: rd(p.mesiPos, 3) });
const out = { at: new Date().toISOString(), ipotesi: { capitale: CAP0, leva: 1, barre: '1h', finestraBeta: W, nota: 'Rendimenti senza leva, in % del capitale messo sulla coppia (gamba A + gamba B). Con leva 2-3 su CFD i rendimenti e i cali si moltiplicano.' }, coppie: [], log };
for (const [a, b] of COPPIE) {
  if (!dati[a] || !dati[b]) { out.coppie.push({ a, b, errore: 'dati mancanti' }); continue }
  const [A, B] = allinea(a, b); if (A.length < W + 1000) { out.coppie.push({ a, b, errore: 'storia comune corta' }); continue }
  const P = prepara(A, B), t0 = P.t[W + 200], t1 = P.t[P.n - 1] + MS, tc = t0 + 0.6 * (t1 - t0), Z = {};
  const cand = GRID.map(g => { Z[g.L] ??= zeta(P, g.L); const T = opera(P, Z[g.L], g, M[a].c, M[b].c); return { g, T, is: conto(T, t0, tc) } }).filter(c => c.is.n >= 40);
  cand.sort((u, v) => v.is.cagr / Math.max(-v.is.dd, 0.02) - u.is.cagr / Math.max(-u.is.dd, 0.02));
  if (!cand.length) { out.coppie.push({ a, b, errore: 'poche operazioni' }); continue }
  const c = cand[0], oos = conto(c.T, tc, t1), c2 = conto(c.T.map(r => [r[0], r[1], r[2] - (M[a].c + M[b].c) / 2, r[3]]), tc, t1), d1 = conto(opera(P, Z[c.g.L], c.g, M[a].c, M[b].c, 1), tc, t1);
  const nb = cand.filter(z => z !== c && z.g.L == c.g.L && Math.abs(z.g.k - c.g.k) <= 0.5).map(z => conto(z.T, tc, t1).cagr > 0);
  const ck = { oosPositivo: oos.cagr > 0 && oos.n >= 30, costiDoppi: c2.cagr > 0, ritardo: d1.cagr > 0, vicini: nb.length ? nb.filter(Boolean).length / nb.length >= 0.5 : false };
  const ok = Object.values(ck).filter(Boolean).length;
  // stato attuale della coppia
  const z = Z[c.g.L], i = P.n - 1;
  out.coppie.push({ a, b, regola: `entra quando lo scostamento supera ${c.g.k} deviazioni (media su ${c.g.L} ore), esce quando rientra${c.g.ex ? ' sotto ' + c.g.ex : ' a zero'}, stop a ${c.g.k + c.g.st}, sempre chiusa a fine giornata${c.g.hrs ? ', ingressi 7-21 UTC' : ''}`, par: c.g, stato: ok == 4 ? 'promossa' : ck.oosPositivo && ok >= 2 ? 'in prova' : 'a riposo', controlli: ck, passati: ok,
    dati: { da: new Date(t0).toISOString().slice(0, 10), a: new Date(t1).toISOString().slice(0, 10), spezzaIl: new Date(tc).toISOString().slice(0, 10) },
    prova: sl(c.is), verifica: sl(oos), costiDoppi: sl(c2), ritardo1: sl(d1), mesi: oos.mesi, curva: oos.curva.filter((_, k, X) => k % Math.max(1, Math.floor(X.length / 250)) === 0 || k === X.length - 1),
    ora: { z: rd(z[i], 2), beta: rd(P.beta[i], 3), pxA: A[i][4], pxB: B[i][4], t: P.t[i], segnale: Math.abs(z[i]) > c.g.k ? (z[i] > 0 ? `vendi ${a}, compra ${b}` : `compra ${a}, vendi ${b}`) : null, zSerie: Array.from(z.slice(P.n - 120), x => rd(x, 2)) } })
}
fs.mkdirSync('risultati', { recursive: true }); fs.writeFileSync('risultati/coppie.json', JSON.stringify(out));
for (const p of out.coppie) console.log((p.a + '/' + p.b).padEnd(26), p.errore || `${p.stato} | OOS cagr ${p.verifica.cagr} dd ${p.verifica.dd} n ${p.verifica.n} wr ${p.verifica.wr} giorni+ ${p.verifica.giorniPos} | ok ${p.passati}/4 | ${JSON.stringify(p.par)}`);
console.log(log)
