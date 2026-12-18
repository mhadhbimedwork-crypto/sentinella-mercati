// ORB oro: tre conferme in piu' provate su dati reali a 1 ora (base = v2: tendenza e480, stop 3 ATR, uscita a fine giornata).
//  c2     : due candele consecutive chiuse oltre il livello
//  retest : dopo la rottura confermata si entra solo se il prezzo torna a toccare il livello (ordine limite), entro le 12 UTC
//  vol    : la candela di rottura deve avere volume > k volte la media delle 20 precedenti
import fs from 'node:fs'; import { createRequire } from 'node:module';
import { sleep } from './lib.mjs'; import { carica } from './daydata.mjs';
const { prep } = createRequire(import.meta.url)('../docs/dayagents.js');
const MERCATI = [{ s: 'GC=F', src: 'y', nome: 'Oro', c: 0.0004 }, { s: 'SI=F', src: 'y', nome: 'Argento', c: 0.0006 }];
const VAR = []; for (const conf of [0.25, 0.5]) { VAR.push({ conf, tipo: 'base' }, { conf, tipo: 'c2' }, { conf, tipo: 'retest' }, { conf, tipo: 'vol', k: 1.2 }, { conf, tipo: 'vol', k: 1.5 }, { conf, tipo: 'c2+vol', k: 1.2 }) }
function sim(K, g, cost) {
  const n = K.n, T = [], EM = K.ema(480), V = K.smaV(20); let i = 0;
  while (i < n) {
    const day = K.dayId[i]; let j = i; while (j < n && K.dayId[j] === day) j++;
    let rH = NaN, rL = NaN, tr = null;
    for (let q = i; q < j; q++) {
      const hr = K.hr[q], a = K.atr[q], c = K.c[q];
      if (hr === 0) { rH = isNaN(rH) ? K.h[q] : Math.max(rH, K.h[q]); rL = isNaN(rL) ? K.l[q] : Math.min(rL, K.l[q]); continue }
      if (isNaN(rH) || hr >= 8 || !(a > 0) || q + 1 >= j) continue;
      const up = c > rH + g.conf * a && c > EM[q], dn = c < rL - g.conf * a && c < EM[q]; if (!up && !dn) continue; const d = up ? 1 : -1;
      if (g.tipo.includes('c2')) { const p = q - 1; if (p < i || K.hr[p] === 0) continue; const ok = d > 0 ? K.c[p] > rH + g.conf * K.atr[p] : K.c[p] < rL - g.conf * K.atr[p]; if (!ok) continue }
      if (g.tipo.includes('vol')) { if (!(V[q - 1] > 0) || !(K.v[q] > g.k * V[q - 1])) continue }
      const SD = 3 * a;
      if (g.tipo === 'retest') { const lv = d > 0 ? rH : rL; for (let w = q + 1; w < j - 1 && K.hr[w] < 12; w++) { if (d > 0 ? K.l[w] <= lv : K.h[w] >= lv) { const E = d > 0 ? Math.min(lv, K.o[w]) : Math.max(lv, K.o[w]); tr = { d, E, SD, i0: w }; break } } }
      else tr = { d, E: K.o[q + 1], SD, i0: q + 1 };
      break
    }
    if (tr) { const stop = tr.E - tr.d * tr.SD; let px = K.c[j - 1], why = 'fine'; for (let w = tr.i0; w < j; w++) { if (tr.d > 0 ? K.l[w] <= stop : K.h[w] >= stop) { px = tr.d > 0 ? Math.min(stop, K.o[w]) : Math.max(stop, K.o[w]); why = 'stop'; break } } T.push({ day, r: tr.d * (px - tr.E) / tr.SD - cost * tr.E / tr.SD, why }) }
    i = j
  }
  return T
}
function stats(T, d0, d1) { const L = T.filter(x => x.day >= d0 && x.day < d1); if (!L.length) return { n: 0 }; let cum = 0, pk = 0, dd = 0; for (const x of L) { cum += x.r; pk = Math.max(pk, cum); dd = Math.min(dd, cum - pk) } const an = (d1 - d0) / 365.25; return { n: L.length, wr: +(L.filter(x => x.r > 0).length / L.length).toFixed(2), rAnno: +(cum / an).toFixed(1), ddR: +dd.toFixed(1), stop: +(L.filter(x => x.why == 'stop').length / L.length).toFixed(2) } }
const out = { at: new Date().toISOString(), mercati: [] };
for (const m of MERCATI) {
  const raw = await carica(m, '1h', 0); await sleep(300); const K = prep(raw, 36e5), d0 = K.dayId[0] + 1, d1 = K.dayId[K.n - 1], dc = Math.floor(d0 + 0.6 * (d1 - d0));
  console.log('==', m.nome, 'barre con volume', (raw.filter(r => r[5] > 0).length / raw.length).toFixed(2));
  const R = VAR.map(g => { const T = sim(K, g, m.c); return { g, is: stats(T, d0, dc), oos: stats(T, dc, d1 + 1) } });
  for (const r of R) console.log('VAR', m.nome.padEnd(8), ('conf ' + r.g.conf).padEnd(10), (r.g.tipo + (r.g.k ? ' ' + r.g.k : '')).padEnd(11), 'prova', JSON.stringify(r.is), '| maivisto', JSON.stringify(r.oos));
  out.mercati.push({ nome: m.nome, risultati: R })
}
fs.writeFileSync('risultati/orbvar2.json', JSON.stringify(out));
