// Rottura del range di apertura (ORB) sull'oro: come evitare le false rotture senza perdere segnali.
// Varianti provate su dati reali a 1 ora (Yahoo, ~2 anni):
//   conf  : la chiusura deve superare il livello di almeno conf x ATR (conferma)
//   stop  : 'atr3' = 3 ATR dall'entrata (regola attuale) | 'range' = appena oltre il lato opposto del range
//   tp    : obiettivo in R (0 = solo fine giornata)
//   rev   : se la rottura fallisce e il prezzo chiude oltre il lato opposto, si gira (o si rientra) nella direzione opposta, una volta al giorno
//   trend : filtro di direzione: none | e200 (media 200 ore) | e480 (media ~20 giorni)
//   mode  : 'break' = si segue la rottura | 'fade' = si entra contro la rottura quando il prezzo buca e richiude dentro (trappola)
// Scelta sul primo 60% dei dati, verifica sul 40% mai visto. Costi inclusi. Output: risultati/orbvar.json
import fs from 'node:fs'; import { createRequire } from 'node:module';
import { sleep } from './lib.mjs';
import { carica } from './daydata.mjs';
const { prep } = createRequire(import.meta.url)('../docs/dayagents.js');
const MS = 36e5;
const MERCATI = [{ s: 'GC=F', src: 'y', nome: 'Oro', c: 0.0004 }, { s: 'SI=F', src: 'y', nome: 'Argento', c: 0.0006 }, { s: '^GSPC', src: 'y', nome: 'S&P 500', c: 0.0003 }, { s: '^NDX', src: 'y', nome: 'Nasdaq 100', c: 0.0003 }, { s: '^GDAXI', src: 'y', nome: 'DAX', c: 0.0003 }];
const GRID = [];
for (const mode of ['break', 'fade']) for (const conf of [0, 0.25, 0.5]) for (const stop of ['atr3', 'range']) for (const tp of [0, 1.5, 2, 3]) for (const rev of [0, 1]) for (const trend of ['none', 'e200', 'e480']) GRID.push({ mode, conf, stop, tp, rev, trend });
const key = g => [g.mode, g.conf, g.stop, g.tp, g.rev, g.trend].join('|');

function sim(K, g, cost) {
  const n = K.n, T = [], E200 = K.ema(200), E480 = K.ema(480);
  let day = -1, rH = NaN, rL = NaN, done = false, revDone = false, pending = null, pos = null, firstDir = 0;
  const close = (i, px, why) => { const r = pos.d * (px - pos.E) / pos.SD; T.push({ t: K.t[pos.i0], day: K.dayId[pos.i0], d: pos.d, r: r - cost * pos.E / pos.SD, why, rev: pos.rev }); pos = null };
  for (let i = 0; i < n; i++) {
    if (K.dayId[i] !== day) { if (pos) close(i - 1, K.c[i - 1], 'fine'); day = K.dayId[i]; rH = NaN; rL = NaN; done = false; revDone = false; pending = null; firstDir = 0 }
    const hr = K.hr[i], a = K.atr[i];
    if (pending) {
      if (pos) close(i, K.o[i], 'giro');
      const E = K.o[i], d = pending.d; let SD;
      if (g.stop === 'atr3') SD = 3 * pending.a; else SD = d > 0 ? E - (rL - 0.1 * pending.a) : (rH + 0.1 * pending.a) - E;
      if (SD > 0.3 * pending.a) pos = { d, E, SD, stop: E - d * SD, tp: g.tp ? E + d * g.tp * SD : null, i0: i, rev: pending.rev };
      pending = null
    }
    if (pos) {
      const adv = pos.d > 0 ? K.l[i] <= pos.stop : K.h[i] >= pos.stop;
      if (adv) close(i, pos.d > 0 ? Math.min(pos.stop, K.o[i]) : Math.max(pos.stop, K.o[i]), 'stop');
      else if (pos.tp != null && (pos.d > 0 ? K.h[i] >= pos.tp : K.l[i] <= pos.tp)) close(i, pos.tp, 'obiettivo');
    }
    if (hr === 0) { rH = isNaN(rH) ? K.h[i] : Math.max(rH, K.h[i]); rL = isNaN(rL) ? K.l[i] : Math.min(rL, K.l[i]); continue }
    if (pos && K.eod[i]) { close(i, K.c[i], 'fine'); continue }
    if (isNaN(rH) || K.eod[i] || i + 1 >= n || K.dayId[i + 1] !== day || !(a > 0)) continue;
    const c = K.c[i], tr = g.trend === 'e200' ? E200[i] : g.trend === 'e480' ? E480[i] : null;
    const okDir = d => tr == null || (d > 0 ? c > tr : c < tr);
    let up, dn;
    if (g.mode === 'break') { up = c > rH + g.conf * a; dn = c < rL - g.conf * a }
    else { up = K.l[i] < rL - g.conf * a && c > rL; dn = K.h[i] > rH + g.conf * a && c < rH }
    // primo segnale del giorno (finestra 01-08 UTC, come la regola attuale)
    if (!pos && !done && hr >= 1 && hr < 8) {
      const d = up && okDir(1) ? 1 : dn && okDir(-1) ? -1 : 0;
      if (up || dn) { if (!g.trend || g.trend === 'none') done = true }
      if (d) { done = true; firstDir = d; pending = { d, a, rev: 0 }; continue }
    }
    // giro dopo falsa rottura: chiusura oltre il lato opposto, una volta al giorno, entro le 16 UTC
    if (g.rev && !revDone && firstDir && hr < 16 && g.mode === 'break') {
      const d = -firstDir, beyond = d > 0 ? c > rH + g.conf * a : c < rL - g.conf * a;
      if (beyond && okDir(d) && (!pos || pos.d !== d)) { revDone = true; pending = { d, a, rev: 1 } }
    }
  }
  return T
}
function stats(T, d0, d1) {
  const L = T.filter(x => x.day >= d0 && x.day < d1); if (!L.length) return null;
  let cum = 0, peak = 0, dd = 0; const days = {};
  for (const x of L) { cum += x.r; peak = Math.max(peak, cum); dd = Math.min(dd, cum - peak); days[x.day] = (days[x.day] || 0) + x.r }
  const dv = Object.values(days), anni = (d1 - d0) / 365.25;
  return { n: L.length, giorni: dv.length, wr: +(L.filter(x => x.r > 0).length / L.length).toFixed(3), mediaR: +(cum / L.length).toFixed(3), totR: +cum.toFixed(1), rAnno: +(cum / anni).toFixed(1), ddR: +dd.toFixed(1), giorniPos: +(dv.filter(v => v > 0).length / dv.length).toFixed(3), giri: L.filter(x => x.rev).length, girR: +L.filter(x => x.rev).reduce((s, x) => s + x.r, 0).toFixed(1) }
}
const out = { at: new Date().toISOString(), mercati: [], log: [] };
for (const m of MERCATI) {
  let raw; try { raw = await carica(m, '1h', 0); await sleep(300) } catch (e) { out.log.push(m.nome + ': ' + e.message); continue }
  const K = prep(raw, MS), d0 = K.dayId[0] + 1, d1 = K.dayId[K.n - 1], dc = Math.floor(d0 + 0.6 * (d1 - d0));
  const res = GRID.map(g => { const T = sim(K, g, m.c); return { g, k: key(g), is: stats(T, d0, dc), oos: stats(T, dc, d1 + 1), oos2: stats(sim(K, g, m.c * 2), dc, d1 + 1) } }).filter(r => r.is && r.oos);
  out.mercati.push({ nome: m.nome, da: new Date(K.t[0]).toISOString().slice(0, 10), a: new Date(K.t[K.n - 1]).toISOString().slice(0, 10), spezzaIl: new Date(dc * 864e5).toISOString().slice(0, 10), risultati: res.map(r => ({ k: r.k, is: r.is, oos: r.oos, oos2: r.oos2 })) });
}
fs.mkdirSync('risultati', { recursive: true }); fs.writeFileSync('risultati/orbvar.json', JSON.stringify(out));
// riepilogo: per ogni variante, rendimento sul mai visto per mercato e media
const tab = {};
for (const m of out.mercati) for (const r of m.risultati) { (tab[r.k] ??= {})[m.nome] = r }
const base = 'break|0|atr3|3|0|none';
const scoreIS = k => Object.values(tab[k]).reduce((s, r) => s + r.is.rAnno / Math.max(4, -r.is.ddR), 0);
const rows = Object.keys(tab).filter(k => tab[k]['Oro']).sort((a, b) => tab[b]['Oro'].is.rAnno / Math.max(4, -tab[b]['Oro'].is.ddR) - tab[a]['Oro'].is.rAnno / Math.max(4, -tab[a]['Oro'].is.ddR));
const show = (k) => { const o = tab[k]['Oro']; console.log(k.padEnd(30), 'ORO IS', o.is.rAnno, 'R/anno dd', o.is.ddR, '| OOS', o.oos.rAnno, 'R/anno dd', o.oos.ddR, 'n', o.oos.n, 'wr', o.oos.wr, 'giorni+', o.oos.giorniPos, 'giri', o.oos.giri, o.oos.girR, '| costi2', o.oos2.rAnno, '| altri OOS', Object.entries(tab[k]).filter(([n]) => n != 'Oro').map(([n, r]) => n + ':' + r.oos.rAnno).join(' ')) };
console.log('== BASE'); show(base); show('break|0|atr3|3|1|none');
console.log('== MIGLIORI SUL PERIODO DI PROVA (ORO)'); for (const k of rows.slice(0, 20)) show(k);
console.log('== MIGLIORI SU TUTTI I MERCATI (PROVA)'); for (const k of Object.keys(tab).sort((a, b) => scoreIS(b) - scoreIS(a)).slice(0, 10)) show(k);
console.log(out.log);
