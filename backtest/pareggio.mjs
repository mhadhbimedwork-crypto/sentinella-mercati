// Metodo "guadagni o pareggio": stessi ingressi degli agenti intraday, ma uscita a due tempi.
// Stop iniziale a sd ATR. A +1R si chiude META' e lo stop del resto va a pareggio: da li' l'operazione non puo' piu' perdere.
// Il resto esce con trailing (td ATR), obiettivo tp2 R, oppure a fine giornata UTC. Niente posizioni la notte (niente swap).
// Barre da 1 ora, dati reali: cripto da Binance, forex, oro e indici da Yahoo. Ipotesi prudenti: se stop e obiettivo cadono
// nella stessa barra vale lo stop; se nella barra in cui si tocca +1R il prezzo torna all'entrata, il resto esce a pareggio.
// Selezione sul primo 60% dei dati, giudizio sul 40% mai visto. Output: risultati/pareggio.json
import fs from 'node:fs'; import { createRequire } from 'node:module';
import { rd, sleep } from './lib.mjs';
import { CLASSI, MSTF, carica } from './daydata.mjs';
const { prep, AG, simulate } = createRequire(import.meta.url)('../docs/dayagents.js');
let DAY = null; try { DAY = JSON.parse(fs.readFileSync('risultati/day.json', 'utf8')) } catch (e) { }
const CAP0 = 1000, RISK = 0.005, MAXO = 4, DAYSTOP = 0.01, TF = '1h', MS = MSTF[TF];
const COSTO = { cripto: 0.0010, forex: 0.00012, oroindici: 0.0004 }; // andata e ritorno, in frazione del prezzo
const SYN = process.env.SYN === '1';
const EXITS = []; for (const sd of [0.75, 1, 1.5, 2, 3]) for (const td of [0, 1, 2]) for (const tp2 of [0, 2, 3, 4]) for (const hrs of [0, 1]) if (!(td === 0 && tp2 === 0) || true) EXITS.push({ sd, td, tp2, hrs });

export function simula(K, sig, x, o = {}) {
  const c0 = o.cost ?? 0.0005, delay = o.delay || 0, T = [], n = K.n; let busy = -1, open = null;
  for (let i = 0; i < n - 1 - delay; i++) {
    const d = sig[i]; if (!d || i <= busy) continue; if (x.hrs && !(K.hr[i] >= 7 && K.hr[i] < 21)) continue;
    const a = K.atr[i]; if (!(a > 0)) continue; const j0 = i + 1 + delay; if (j0 >= n || K.dayId[j0] !== K.dayId[i]) continue;
    const E = K.o[j0], SD = x.sd * a, R1 = E + d * SD; let stop = E - d * SD, half = false, best = E, real = 0, esito = null, jx = -1;
    for (let j = j0; j < n; j++) {
      const lo = K.l[j], hi = K.h[j], fav = d > 0 ? hi : lo, adv = d > 0 ? lo : hi;
      if (d > 0 ? adv <= stop : adv >= stop) { // stop (prima di tutto, ipotesi prudente)
        const px = d > 0 ? Math.min(stop, K.o[j]) : Math.max(stop, K.o[j]), r = d * (px - E) / SD;
        if (!half) { real = r; esito = 'stop' } else { real += 0.5 * r; esito = 'protetta' } jx = j; break
      }
      if (!half && (d > 0 ? fav >= R1 : fav <= R1)) {
        half = true; real = 0.5; stop = E;
        if (d > 0 ? lo <= E : hi >= E) { esito = 'protetta'; jx = j; break } // tornata all'entrata nella stessa barra: resto a pareggio
      }
      best = d > 0 ? Math.max(best, hi) : Math.min(best, lo);
      if (half && x.tp2 && (d > 0 ? hi >= E + d * x.tp2 * SD : lo <= E + d * x.tp2 * SD)) { real += 0.5 * x.tp2; esito = 'protetta'; jx = j; break }
      if (half && x.td) stop = d > 0 ? Math.max(stop, best - x.td * K.atr[j]) : Math.min(stop, best + x.td * K.atr[j]);
      if (K.eod[j]) { const r = d * (K.c[j] - E) / SD; real = half ? real + 0.5 * r : r; esito = half ? 'protetta' : 'fineGiornata'; jx = j; break }
    }
    if (esito == null) { open = { dir: d, E, SD, stop, half, i0: j0, t0: K.t[j0], R1 }; busy = n; break }
    busy = jx; T.push([K.t[j0], K.t[jx] + MS, real, c0 * E / SD * (half ? 1.25 : 1), o.ix ?? 0, esito, half ? 1 : 0])
  }
  return { T, open }
}
// portafoglio: rischio 0,5% del capitale per operazione, max 4 aperte, stop giornaliero -1%
export function portafoglio(T, t0, t1, o = {}) {
  const cm = o.costMul ?? 1, risk = o.risk ?? RISK, L = T.filter(r => r[0] >= t0 && r[0] < t1).sort((a, b) => a[0] - b[0]);
  let eq = CAP0, peak = CAP0, dd = 0; const openP = [], days = {}, curve = [], esiti = { stop: 0, protetta: 0, fineGiornata: 0 }; let n = 0, w = 0, sumR = 0, reach = 0;
  const settle = t => { for (let k = openP.length - 1; k >= 0; k--) if (openP[k].t <= t) { const p = openP[k]; eq += p.pnl; days[p.day] = (days[p.day] || 0) + p.pnl; openP.splice(k, 1); peak = Math.max(peak, eq); dd = Math.min(dd, eq / peak - 1); curve.push([p.t, +eq.toFixed(2)]) } };
  for (const r of L) {
    settle(r[0]); const day = Math.floor(r[0] / 864e5);
    if (openP.length >= MAXO) continue;
    if ((days[day] || 0) <= -DAYSTOP * eq) continue;
    const net = r[2] - r[3] * cm, pnl = eq * risk * net; openP.push({ t: r[1], pnl, day });
    n++; sumR += net; if (net > 0) w++; esiti[r[5]]++; if (r[6]) reach++;
  }
  settle(Infinity);
  const dv = Object.entries(days).map(([d, v]) => [+d, v]).sort((a, b) => a[0] - b[0]);
  const months = {}; let e2 = CAP0; for (const [d, v] of dv) { const m = new Date(d * 864e5).toISOString().slice(0, 7); months[m] = months[m] || { start: e2, pnl: 0 }; months[m].pnl += v; e2 += v }
  const mr = Object.entries(months).map(([m, x]) => [m, x.pnl / x.start]);
  const yrs = (t1 - t0) / (365.25 * 864e5);
  return { n, wr: n ? w / n : 0, avgR: n ? sumR / n : 0, eq, cagr: eq > 0 ? Math.pow(eq / CAP0, 1 / yrs) - 1 : -1, dd, yrs,
    giorniPos: dv.length ? dv.filter(x => x[1] > 0).length / dv.length : 0, giorni: dv.length, peggiorGiorno: dv.length ? Math.min(...dv.map(x => x[1] / CAP0)) : 0,
    mesiPos: mr.length ? mr.filter(x => x[1] > 0).length / mr.length : 0, meseMedio: mr.length ? mr.reduce((s, x) => s + x[1], 0) / mr.length : 0, peggiorMese: mr.length ? Math.min(...mr.map(x => x[1])) : 0,
    esiti, arrivaA1R: n ? reach / n : 0, mesi: mr.map(([m, v]) => [m, +v.toFixed(4)]), curva: curve, giornaliero: dv };
}
const slim = p => ({ n: p.n, wr: rd(p.wr, 3), avgR: rd(p.avgR, 3), eq: rd(p.eq, 0), cagr: rd(p.cagr, 3), dd: rd(p.dd, 3), giorniPos: rd(p.giorniPos, 3), giorni: p.giorni, peggiorGiorno: rd(p.peggiorGiorno, 4), mesiPos: rd(p.mesiPos, 3), meseMedio: rd(p.meseMedio, 4), peggiorMese: rd(p.peggiorMese, 4), esiti: p.esiti, arrivaA1R: rd(p.arrivaA1R, 3) });
const key = (a, p, x) => a + '|' + JSON.stringify(p) + '|' + [x.sd, x.td, x.tp2, x.hrs].join('|');
const descX = x => `stop iniziale ${x.sd} ATR; a +1R chiudi metà e stop a pareggio; il resto ${x.tp2 ? 'esce a +' + x.tp2 + 'R' : ''}${x.tp2 && x.td ? ' o ' : ''}${x.td ? 'segue con trailing a ' + x.td + ' ATR' : ''}${!x.tp2 && !x.td ? 'resta fino a fine giornata' : ''}, comunque chiuso entro fine giornata${x.hrs ? '; ingressi solo 7-21 UTC' : ''}`;
function synth(seed) { let s = seed, r = () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296, p = 100, t = Date.UTC(2025, 0, 1), o = []; for (let i = 0; i < 4000; i++) { const ch = (r() - 0.5) * 0.008, op = p, cl = p * (1 + ch), h = Math.max(op, cl) * (1 + r() * 0.003), l = Math.min(op, cl) * (1 - r() * 0.003); o.push([t, op, h, l, cl, 100 + r() * 100, 50]); p = cl; t += MS } return o }

const out = { at: new Date().toISOString(), metodo: 'guadagni o pareggio', ipotesi: { capitale: CAP0, rischioPerOperazione: RISK, maxAperte: MAXO, stopGiornaliero: DAYSTOP, barre: TF, costi: COSTO, prudenza: 'stop prima del guadagno se nella stessa barra; resto a pareggio se nella barra di +1R il prezzo torna all\'entrata' }, classi: [], log: [] };
for (const C of CLASSI) {
  const S = [], cost = COSTO[C.id];
  for (const [q, m] of C.mercati.entries()) {
    try { const raw = SYN ? synth(q + 3) : await carica(m, TF, 17000); if (raw.length < 1500) throw new Error('storia corta'); S.push({ m, q, K: prep(raw, MS) }); if (!SYN) await sleep(150) } catch (e) { out.log.push(C.id + ' ' + m.s + ': ' + e.message) }
  }
  if (S.length < 3) { out.classi.push({ id: C.id, nome: C.nome, errore: 'dati insufficienti' }); continue }
  const t0 = Math.max(...S.map(s => s.K.t[0])), t1 = Math.min(...S.map(s => s.K.t[s.K.n - 1])) + MS, tc = t0 + 0.6 * (t1 - t0);
  const cand = [];
  for (const [a, def] of Object.entries(AG)) for (const p of def.grid) {
    const sigs = S.map(s => def.sig(s.K, p)); if (!sigs.some(sg => sg.some(z => z))) continue;
    for (const x of EXITS) {
      const T = []; S.forEach((s, k) => T.push(...simula(s.K, sigs[k], x, { cost, ix: s.q }).T)); T.sort((u, v) => u[0] - v[0]);
      const is = portafoglio(T, t0, tc); if (is.n < 60) continue;
      cand.push({ a, p, x, T, sigs, is, sc: is.cagr / Math.max(-is.dd, 0.03) * (0.5 + is.giorniPos) })
    }
  }
  cand.sort((u, v) => v.sc - u.sc);
  const scelti = [], visti = new Set();
  for (const c of cand) {
    if (visti.has(c.a)) continue; visti.add(c.a); if (scelti.length >= 6) break;
    const oos = portafoglio(c.T, tc, t1), c2 = portafoglio(c.T, tc, t1, { costMul: 2 });
    const T1 = []; S.forEach((s, k) => T1.push(...simula(s.K, c.sigs[k], c.x, { cost, ix: s.q, delay: 1 }).T)); const d1 = portafoglio(T1, tc, t1);
    const nb = cand.filter(z => z.a == c.a && JSON.stringify(z.p) == JSON.stringify(c.p) && z !== c).map(z => portafoglio(z.T, tc, t1).cagr > 0);
    const by = {}; for (const r of c.T.filter(r => r[0] >= tc)) by[r[4]] = (by[r[4]] || 0) + r[2] - r[3]; const bestIx = +Object.entries(by).sort((u, v) => v[1] - u[1])[0]?.[0];
    const sb = portafoglio(c.T.filter(r => r[4] !== bestIx), tc, t1);
    const ck = { oosPositivo: oos.cagr > 0 && oos.n >= 60 && oos.avgR >= 0.05, costiDoppi: c2.cagr > 0, ritardo: d1.cagr > 0, senzaMigliore: sb.cagr > 0, vicini: nb.length ? nb.filter(Boolean).length / nb.length >= 0.5 : false };
    const ok = Object.values(ck).filter(Boolean).length, tutto = portafoglio(c.T, t0, t1);
    const perMercato = S.map(s => { const tt = c.T.filter(r => r[4] === s.q && r[0] >= tc), net = tt.reduce((u, r) => u + r[2] - r[3], 0); return { mercato: s.m.nome, mt5: s.m.mt5, n: tt.length, R: rd(net, 2), arrivaA1R: tt.length ? rd(tt.filter(r => r[6]).length / tt.length, 3) : null } });
    scelti.push({ agente: c.a, nome: AG[c.a].nome, regola: AG[c.a].desc(c.p), par: c.p, uscita: c.x, uscitaTesto: descX(c.x), chiave: key(c.a, c.p, c.x), stato: ok == 5 ? 'promosso' : ck.oosPositivo && ok >= 3 ? 'in prova' : 'a riposo', controlli: ck, passati: ok,
      prova: slim(c.is), verifica: slim(oos), costiDoppi: slim(c2), ritardo1: slim(d1), senzaMigliore: slim(sb), perMercato,
      grafico: { curva: oos.curva.filter((_, k, A) => k % Math.max(1, Math.floor(A.length / 300)) === 0 || k === A.length - 1), mesi: oos.mesi, curvaTutto: tutto.curva.filter((_, k, A) => k % Math.max(1, Math.floor(A.length / 400)) === 0 || k === A.length - 1), mesiTutto: tutto.mesi } })
  }
  // confronto onesto: gli agenti day trading gia' promossi/in prova, con la loro uscita classica e con l'uscita "guadagni o pareggio"
  const confronto = [];
  for (const A of (DAY?.classi?.find(z => z.id == C.id)?.agenti || []).filter(a => a.stato != 'a riposo' && a.tf == TF && a.par)) {
    const sigs = S.map(s => AG[A.agente].sig(s.K, A.par)), Tc = [];
    S.forEach((s, k) => Tc.push(...simulate(s.K, sigs[k], A.uscita, { cost, ix: s.q }).T.map(r => [r[0], r[1], r[2], r[3], r[4], r[2] <= -0.99 ? 'stop' : r[2] > 0 ? 'protetta' : 'fineGiornata', 0])));
    Tc.sort((u, v) => u[0] - v[0]);
    let bestP = null; for (const x of EXITS) { const T = []; S.forEach((s, k) => T.push(...simula(s.K, sigs[k], x, { cost, ix: s.q }).T)); T.sort((u, v) => u[0] - v[0]); const is = portafoglio(T, t0, tc); if (is.n < 30) continue; const sc = is.cagr / Math.max(-is.dd, 0.03); if (!bestP || sc > bestP.sc) bestP = { x, T, sc } }
    const cl = portafoglio(Tc, tc, t1), pa = bestP ? portafoglio(bestP.T, tc, t1) : null;
    confronto.push({ agente: A.agente, nome: AG[A.agente].nome, regola: AG[A.agente].desc(A.par), statoDay: A.stato, uscitaClassica: A.uscita, classica: slim(cl), uscitaPareggio: bestP?.x || null, pareggio: pa ? slim(pa) : null,
      grafico: { classica: cl.curva.filter((_, k, X) => k % Math.max(1, Math.floor(X.length / 300)) === 0 || k === X.length - 1), mesiClassica: cl.mesi, pareggio: pa ? pa.curva.filter((_, k, X) => k % Math.max(1, Math.floor(X.length / 300)) === 0 || k === X.length - 1) : [] } })
  }
  const rank = s => ({ promosso: 0, 'in prova': 1, 'a riposo': 2 })[s.stato];
  scelti.sort((u, v) => rank(u) - rank(v) || v.verifica.cagr - u.verifica.cagr);
  out.classi.push({ id: C.id, nome: C.nome, costo: cost, mercati: S.map(s => s.m.nome), dati: { da: new Date(t0).toISOString().slice(0, 10), a: new Date(t1).toISOString().slice(0, 10), spezzaIl: new Date(tc).toISOString().slice(0, 10), barre: S[0].K.n }, combinazioni: cand.length, setup: scelti, confronto });
}
if (!SYN) { fs.mkdirSync('risultati', { recursive: true }); fs.writeFileSync('risultati/pareggio.json', JSON.stringify(out)) }
for (const c of out.classi) { console.log('==', c.id, c.errore || '', c.combinazioni || '', JSON.stringify(c.dati || {})); for (const s of c.setup || []) console.log(s.stato.padEnd(9), s.agente.padEnd(6), JSON.stringify(s.par), JSON.stringify(s.uscita), `| OOS cagr ${s.verifica.cagr} dd ${s.verifica.dd} n ${s.verifica.n} avgR ${s.verifica.avgR} +1R ${s.verifica.arrivaA1R} giorni+ ${s.verifica.giorniPos} mesi+ ${s.verifica.mesiPos} peggiorG ${s.verifica.peggiorGiorno} | ok ${s.passati}/5`) }
for (const c of out.classi) for (const q of c.confronto || []) console.log('CONFRONTO', c.id, q.agente, 'classica', JSON.stringify(q.classica), 'pareggio', JSON.stringify(q.pareggio), JSON.stringify(q.uscitaPareggio));
console.log(out.log)
