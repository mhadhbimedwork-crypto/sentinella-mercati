// Key Opens sull'oro: i quattro prezzi di apertura di New York (mezzanotte, 8:30, 9:30, 10:00) messi alla prova su dati reali a 15 minuti.
//  A) quante volte il prezzo tocca ogni livello tra le 10:00 e le 16:00, per fascia di distanza
//  B) "calamita": alle 10:00 si entra verso un livello, obiettivo il livello, stop proporzionale
//  C) "avvicinamento": dopo le 10:00 si entra quando il prezzo arriva vicino a un livello non ancora toccato
//  D) "reazione": candela che tocca un livello e chiude dalla parte opposta con corpo forte (e volume)
// Dati: PAXGUSDT (oro tokenizzato, Binance, anni di storia a 15m) e GC=F (future oro, Yahoo, ultimi 60 giorni) come controllo.
// Scelta sul primo 60% dei giorni (prova), giudizio sull'ultimo 40% (mai visto). Se stop e obiettivo cadono nella stessa candela conta lo stop.
import fs from 'node:fs';
const SYN = process.argv.includes('--synthetic');
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const COSTO = 0.0002; // andata e ritorno, frazione del prezzo (circa 0,7 $ con oro a 3.650)
async function binance(sym, n) {
  let out = [], end = null;
  while (out.length < n) {
    let j, err;
    for (let k = 0; k < 4 && !j; k++) for (const b of ['https://data-api.binance.vision', 'https://api.binance.com']) { try { const r = await fetch(b + '/api/v3/klines?symbol=' + sym + '&interval=15m&limit=1000' + (end ? '&endTime=' + end : '')); if (!r.ok) throw new Error('http ' + r.status); j = await r.json(); break } catch (e) { err = e; await sleep(500) } }
    if (!j) throw err; if (!j.length) break; out = j.concat(out); end = +j[0][0] - 1; if (j.length < 1000) break
  }
  return out.slice(0, -1).map(r => [+r[0], +r[1], +r[2], +r[3], +r[4], +r[5]])
}
async function yahoo(sym) {
  let err;
  for (let k = 0; k < 5; k++) for (const h of ['query1', 'query2']) {
    try {
      const r = await fetch('https://' + h + '.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(sym) + '?interval=15m&range=60d', { headers: UA });
      if (!r.ok) throw new Error('yahoo http ' + r.status);
      const R = (await r.json()).chart.result[0], q = R.indicators.quote[0], out = [];
      R.timestamp.forEach((t, i) => { if (q.close[i] != null && q.open[i] != null && q.high[i] != null && q.low[i] != null) out.push([t * 1000, q.open[i], q.high[i], q.low[i], q.close[i], q.volume?.[i] || 0]) });
      return out.slice(0, -1)
    } catch (e) { err = e; await sleep(1000) }
  }
  throw err
}
function synth(n) { let s = 7; const rnd = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296 }; const out = []; let p = 2000, t = Math.floor((Date.now() - n * 9e5) / 9e5) * 9e5; for (let i = 0; i < n; i++) { const o = p; p = p * (1 + (rnd() + rnd() + rnd() - 1.5) * 0.0015); out.push([t + i * 9e5, o, Math.max(o, p) * (1 + rnd() * 0.0005), Math.min(o, p) * (1 - rnd() * 0.0005), p, 100 * (1 + rnd())]) } return out }

// ---------- giorni di New York ----------
const F = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' });
function giorni(raw) {
  const n = raw.length, K = { n, t: raw.map(r => r[0]), o: raw.map(r => r[1]), h: raw.map(r => r[2]), l: raw.map(r => r[3]), c: raw.map(r => r[4]), v: raw.map(r => r[5]) };
  K.vm = new Float64Array(n); let s = 0; for (let i = 0; i < n; i++) { s += K.v[i]; if (i >= 20) s -= K.v[i - 20]; K.vm[i] = i >= 19 ? s / 20 : NaN }
  const D = []; let cur = null;
  for (let i = 0; i < n; i++) {
    const p = {}; for (const x of F.formatToParts(K.t[i])) p[x.type] = x.value;
    const key = p.year + '-' + p.month + '-' + p.day, mins = +p.hour * 60 + +p.minute;
    if (!cur || cur.key !== key) { cur = { key, wd: p.weekday, ix: {}, iEnd: -1 }; D.push(cur) }
    for (const m of [0, 510, 570, 600]) if (mins === m) cur.ix[m] = i;
    if (mins >= 600 && mins < 960) cur.iEnd = i
  }
  const out = [];
  for (const d of D) {
    if (d.wd === 'Sat' || d.wd === 'Sun') continue; const a = d.ix[0], b = d.ix[510], c = d.ix[570], e = d.ix[600];
    if (a == null || b == null || c == null || e == null || d.iEnd - e < 12) continue;
    let H = -Infinity, L = Infinity; for (let i = a; i < e; i++) { H = Math.max(H, K.h[i]); L = Math.min(L, K.l[i]) }
    out.push({ key: d.key, ix: [a, b, c, e], lv: [K.o[a], K.o[b], K.o[c], K.o[e]], i10: e, iEnd: d.iEnd, esc: Math.max(H - L, K.o[e] * 1e-5), o10: K.o[e] })
  }
  return { K, D: out }
}
const FASCE = [0.1, 0.25, 0.5, 1, Infinity], NOMI = ['Mezzanotte', '8:30', '9:30', '10:00'];
const fascia = r => FASCE.findIndex(x => r < x);

// ---------- A) probabilita' di tocco ----------
function tocchi(K, D, d0, d1) {
  const T = [0, 1, 2].map(() => FASCE.map(() => ({ n: 0, ok: 0 })));
  for (let q = d0; q < d1; q++) { const d = D[q]; for (let j = 0; j < 3; j++) { const L = d.lv[j], f = fascia(Math.abs(d.o10 - L) / d.esc); let ok = false; for (let i = d.i10; i <= d.iEnd; i++) if (K.l[i] <= L && K.h[i] >= L) { ok = true; break } T[j][f].n++; if (ok) T[j][f].ok++ } }
  return T.map(r => r.map(x => ({ n: x.n, pct: x.n ? Math.round(100 * x.ok / x.n) : null })))
}

// ---------- gestione di un'operazione: stop prima dell'obiettivo ----------
function gestisci(K, i0, iEnd, d, E, SD, TP, cost) {
  const stop = E - d * SD;
  for (let i = i0; i <= iEnd; i++) {
    if (d > 0 ? K.l[i] <= stop : K.h[i] >= stop) { const px = i > i0 ? (d > 0 ? Math.min(stop, K.o[i]) : Math.max(stop, K.o[i])) : stop; return d * (px - E) / SD - cost * E / SD }
    if (TP != null && (d > 0 ? K.h[i] >= TP : K.l[i] <= TP)) return d * (TP - E) / SD - cost * E / SD
  }
  return d * (K.c[iEnd] - E) / SD - cost * E / SD
}
function scegli(d, lev) { if (typeof lev === 'number') return lev; let best = -1, bd = lev === 'vicino' ? Infinity : -1; for (let j = 0; j < 3; j++) { const x = Math.abs(d.o10 - d.lv[j]); if (lev === 'vicino' ? x < bd : x > bd) { bd = x; best = j } } return best }

// ---------- B) calamita ----------
function calamita(K, D, g, cost, rit) {
  const T = [];
  D.forEach((d, q) => {
    const j = scegli(d, g.lev), L = d.lv[j], i0 = d.i10 + (rit ? 1 : 0), E = rit ? K.o[i0] : d.o10, dist = Math.abs(L - E), r = dist / d.esc;
    if (r < g.bmin || r >= g.bmax || dist < 3 * cost * E) return; const dir = L > E ? 1 : -1;
    if (g.filt) { const m = Math.sign(d.o10 - K.o[d.i10 - 4]); if (m !== g.filt * dir) return }
    const SD = g.sm === 'd' ? g.k * dist : g.k * d.esc; T.push({ q, r: gestisci(K, i0, d.iEnd, dir, E, SD, L, cost) })
  }); return T
}
// ---------- C) avvicinamento ----------
function avvicina(K, D, g, cost, rit) {
  const T = [];
  D.forEach((d, q) => {
    const preso = [false, false, false], lontano = [0, 1, 2].map(j => Math.abs(d.o10 - d.lv[j]) / d.esc >= g.da); let fatti = 0;
    for (let i = d.i10; i < d.iEnd - 1 && fatti < g.max; i++) {
      for (let j = 0; j < 3; j++) if (K.l[i] <= d.lv[j] && K.h[i] >= d.lv[j]) preso[j] = true;
      for (let j = 0; j < 3; j++) {
        if (preso[j] || !lontano[j] || (g.lev !== 'tutti' && g.lev !== j)) continue; const L = d.lv[j], x = Math.abs(K.c[i] - L) / d.esc; if (x >= g.a) continue;
        const i0 = i + 1 + (rit ? 1 : 0); if (i0 > d.iEnd) continue; const E = K.o[i0], dist = Math.abs(L - E); if (dist < 3 * cost * E) continue;
        const dir = L > E ? 1 : -1, SD = g.sm === 'd' ? g.k * dist : g.k * d.esc; T.push({ q, r: gestisci(K, i0, d.iEnd, dir, E, SD, L, cost) }); preso[j] = true; fatti++; break
      }
    }
  }); return T
}
// ---------- D) reazione ----------
function reazione(K, D, g, cost, rit) {
  const T = [];
  D.forEach((d, q) => {
    let fatti = 0, libero = -1; const start = g.da === 600 ? d.i10 + 1 : d.ix[1] + 1;
    for (let i = start; i < d.iEnd - 1 && fatti < g.max; i++) {
      if (i <= libero) continue; const rg = K.h[i] - K.l[i]; if (!(rg > 0) || Math.abs(K.c[i] - K.o[i]) < g.corpo * rg) continue; if (g.vol && !(K.v[i] > K.vm[i])) continue;
      let dir = 0; for (let j = 0; j < 4; j++) { if (g.lev !== 'tutti' && g.lev !== j) continue; if (d.ix[j] >= i) continue; const L = d.lv[j]; if (K.l[i] > L || K.h[i] < L) continue; if (K.c[i] > L && K.c[i] > K.o[i]) dir = 1; else if (K.c[i] < L && K.c[i] < K.o[i]) dir = -1; if (dir) break }
      if (!dir) continue; const i0 = i + 1 + (rit ? 1 : 0); if (i0 > d.iEnd) continue; const E = K.o[i0], SD = Math.max(dir > 0 ? E - K.l[i] : K.h[i] - E, 0.0005 * E);
      let TP = null; if (typeof g.tp === 'number') TP = E + dir * g.tp * SD; else if (g.tp === 'liv') { let bd = Infinity; for (let j = 0; j < 4; j++) { if (d.ix[j] >= i) continue; const x = dir * (d.lv[j] - E); if (x >= 0.5 * SD && x < bd) { bd = x; TP = d.lv[j] } } }
      let fine = d.iEnd; T.push({ q, r: gestisci(K, i0, fine, dir, E, SD, TP, cost) }); fatti++;
      // nessuna nuova operazione finche' questa e' aperta: stima prudente, salta 4 candele
      libero = i + 4
    }
  }); return T
}
function stat(T, a, b, anni) { const L = T.filter(x => x.q >= a && x.q < b); if (!L.length) return { n: 0, wr: 0, rA: 0, dd: 0, pf: 0, med: 0 }; let cum = 0, pk = 0, dd = 0, gw = 0, gl = 0, w = 0; for (const x of L) { cum += x.r; pk = Math.max(pk, cum); dd = Math.min(dd, cum - pk); if (x.r > 0) { w++; gw += x.r } else gl -= x.r } return { n: L.length, wr: Math.round(100 * w / L.length), rA: +(cum / anni).toFixed(1), dd: +dd.toFixed(1), pf: +(gl ? gw / gl : 99).toFixed(2), med: +(cum / L.length).toFixed(3) } }

// ---------- griglie ----------
const G = [];
for (const lev of [0, 1, 2, 'vicino', 'lontano']) for (const [bmin, bmax] of [[0.03, 0.1], [0.03, 0.25], [0.03, 0.5], [0.1, 0.5], [0.25, 1], [0.03, 99], [0.5, 99]]) for (const [sm, k] of [['d', 0.5], ['d', 1], ['d', 1.5], ['d', 2], ['d', 3], ['d', 5], ['e', 0.25], ['e', 0.5], ['e', 1]]) for (const filt of [0, 1, -1]) G.push({ fam: 'calamita', lev, bmin, bmax, sm, k, filt });
for (const lev of ['tutti', 0, 1, 2]) for (const da of [0.25, 0.5]) for (const a of [0.05, 0.1, 0.2]) { if (a >= da) continue; for (const [sm, k] of [['d', 1], ['d', 2], ['d', 3], ['d', 5], ['e', 0.25], ['e', 0.5]]) for (const max of [1, 3]) G.push({ fam: 'avvicinamento', lev, da, a, sm, k, max }) }
for (const lev of ['tutti', 0, 1, 2, 3]) for (const da of [510, 600]) for (const vol of [0, 1]) for (const corpo of [0.5, 0.6, 0.7]) for (const tp of [0.5, 1, 1.5, 2, 3, 'liv', 'eod']) for (const max of [1, 3]) G.push({ fam: 'reazione', lev, da, vol, corpo, tp, max });
const RUN = { calamita, avvicina, reazione, avvicinamento: avvicina };
const nome = g => g.fam === 'calamita' ? `calamita liv=${typeof g.lev === 'number' ? NOMI[g.lev] : g.lev} dist=${g.bmin}-${g.bmax} stop=${g.k}x${g.sm === 'd' ? 'distanza' : 'escursione'} filtro=${g.filt}` : g.fam === 'avvicinamento' ? `avvicinamento liv=${typeof g.lev === 'number' ? NOMI[g.lev] : g.lev} da>=${g.da} a<${g.a} stop=${g.k}x${g.sm === 'd' ? 'distanza' : 'escursione'} max=${g.max}` : `reazione liv=${typeof g.lev === 'number' ? NOMI[g.lev] : g.lev} dalle=${g.da === 600 ? '10:00' : '8:30'} volume=${g.vol} corpo=${g.corpo} tp=${g.tp} max=${g.max}`;

function prova(nomeM, raw) {
  const { K, D } = giorni(raw), nd = D.length, cut = Math.floor(nd * 0.6), anni = (K.t[D[nd - 1].i10] - K.t[D[0].i10]) / (365.25 * 864e5), aIS = anni * 0.6, aOOS = anni * 0.4;
  console.log('DATI', nomeM, 'giorni', nd, 'dal', D[0].key, 'al', D[nd - 1].key, 'anni', anni.toFixed(2));
  const tocco = { tutto: tocchi(K, D, 0, nd), prova: tocchi(K, D, 0, cut), maivisto: tocchi(K, D, cut, nd) };
  for (let j = 0; j < 3; j++) console.log('TOCCO', nomeM, NOMI[j].padEnd(10), FASCE.map((f, k) => `<${f}: ${tocco.prova[j][k].pct}%(${tocco.prova[j][k].n}) / ${tocco.maivisto[j][k].pct}%(${tocco.maivisto[j][k].n})`).join(' | '));
  const R = G.map(g => { const T = RUN[g.fam](K, D, g, COSTO, 0); return { g, nome: nome(g), is: stat(T, 0, cut, aIS), oos: stat(T, cut, nd, aOOS) } });
  return { K, D, nd, cut, aIS, aOOS, tocco, R, anni }
}
function dettagli(P, g) { const T2 = RUN[g.fam](P.K, P.D, g, 2 * COSTO, 0), T3 = RUN[g.fam](P.K, P.D, g, COSTO, 1); return { costi2: stat(T2, P.cut, P.nd, P.aOOS), ritardo: stat(T3, P.cut, P.nd, P.aOOS) } }

const fonti = SYN ? [['SINTETICO', synth(60000)]] : [['PAXG (Binance)', await binance('PAXGUSDT', 230000)], ['Oro future GC=F (Yahoo 60g)', await yahoo('GC=F')]];
const out = { aggiornato: new Date().toISOString(), costo: COSTO, fasce: FASCE.map(String), mercati: [] };
let P0 = null;
for (const [nm, raw] of fonti) {
  const P = prova(nm, raw); const M = { nome: nm, giorni: P.nd, anni: +P.anni.toFixed(2), tocco: P.tocco };
  if (!P0) {
    P0 = P; const minN = Math.max(40, Math.round(P.aIS * 25));
    for (const fam of ['calamita', 'avvicinamento', 'reazione']) {
      const L = P.R.filter(x => x.g.fam === fam && x.is.n >= minN);
      const perR = [...L].sort((a, b) => b.is.rA - a.is.rA).slice(0, 8), perW = L.filter(x => x.is.rA > 0).sort((a, b) => b.is.wr - a.is.wr || b.is.rA - a.is.rA).slice(0, 8);
      const perS = L.filter(x => x.is.rA > 0 && x.is.dd < 0).sort((a, b) => b.is.rA / -b.is.dd - a.is.rA / -a.is.dd).slice(0, 8);
      M[fam] = { perRendimento: perR.map(x => ({ ...x, ...dettagli(P, x.g) })), perVincite: perW.map(x => ({ ...x, ...dettagli(P, x.g) })), perStabilita: perS.map(x => ({ ...x, ...dettagli(P, x.g) })) };
      for (const [tit, LL] of [['R', M[fam].perRendimento], ['W', M[fam].perVincite], ['S', M[fam].perStabilita]]) for (const x of LL) console.log('TOP' + tit, x.nome.padEnd(78), 'prova', JSON.stringify(x.is), '| maivisto', JSON.stringify(x.oos), '| costi2', x.costi2.rA, 'wr', x.costi2.wr, '| ritardo', x.ritardo.rA)
    }
    const tot = P.R.filter(x => x.is.n >= minN), pos = tot.filter(x => x.is.rA > 0), conf = pos.filter(x => x.oos.rA > 0), w88 = tot.filter(x => x.is.wr >= 88), w88ok = w88.filter(x => x.oos.wr >= 88), w88pos = w88.filter(x => x.oos.rA > 0);
    M.riepilogo = { combinazioni: G.length, conAbbastanzaCasi: tot.length, positiveInProva: pos.length, confermateMaiVisto: conf.length, vincite88prova: w88.length, vincite88ancheMaiVisto: w88ok.length, vincite88inGuadagnoMaiVisto: w88pos.length };
    console.log('RIEPILOGO', JSON.stringify(M.riepilogo));
    M.scelte = [...new Set([...M.calamita.perRendimento.slice(0, 3), ...M.calamita.perVincite.slice(0, 3), ...M.calamita.perStabilita.slice(0, 2), ...M.avvicinamento.perRendimento.slice(0, 2), ...M.avvicinamento.perVincite.slice(0, 2), ...M.reazione.perRendimento.slice(0, 3), ...M.reazione.perStabilita.slice(0, 2), ...M.reazione.perVincite.slice(0, 2)].map(x => x.nome))]
  } else {
    // controllo: le combinazioni scelte sul primo mercato, rifatte qui su tutto il periodo
    const scelte = out.mercati[0].scelte; M.controllo = P.R.filter(x => scelte.includes(x.nome)).map(x => { const T = RUN[x.g.fam](P.K, P.D, x.g, COSTO, 0), s = stat(T, 0, P.nd, P.anni); return { nome: x.nome, tutto: s } });
    for (const x of M.controllo) console.log('CONTROLLO', nm, x.nome.padEnd(78), JSON.stringify(x.tutto))
  }
  out.mercati.push(M)
}
if (!SYN) { fs.mkdirSync('risultati', { recursive: true }); fs.writeFileSync('risultati/keyopens.json', JSON.stringify(out)) }
