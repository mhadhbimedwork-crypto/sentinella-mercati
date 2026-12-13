# Arbitraggio del funding: compri la moneta a pronti e vendi lo stesso importo sul future perpetuo di Binance.
# Il prezzo si annulla; incassi (o paghi) il funding ogni 8 ore. Dati reali pubblici: data.binance.vision.
# Prova: capitale 1000 euro reinvestito, costi reali di ingresso/uscita, leve diverse, controllo liquidazione.
# Output: risultati/funding.json
import io, json, os, zipfile, csv, urllib.request, datetime as dt, math
from concurrent.futures import ThreadPoolExecutor
B = 'https://data.binance.vision/data'
COINS = ['BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'DOGE', 'ADA', 'LINK', 'AVAX', 'LTC']
START = dt.date(2020, 1, 1)
COSTO_LATO = 0.0015   # aprire (o chiudere) entrambe le gambe: spot 0,10% + perpetuo 0,05% del nozionale
CAP0 = 1000.0
def get(url):
    for k in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'}), timeout=40) as r:
                z = zipfile.ZipFile(io.BytesIO(r.read())); return z.read(z.namelist()[0]).decode()
        except urllib.error.HTTPError as e:
            if e.code == 404: return None
        except Exception: pass
    return None
def months():
    d = START; t = dt.date.today()
    while (d.year, d.month) < (t.year, t.month):
        yield d.strftime('%Y-%m'); d = (d.replace(day=28) + dt.timedelta(days=4)).replace(day=1)
def daily_urls(sym, kind):
    # mese corrente: file giornalieri
    t = dt.date.today(); d = t.replace(day=1); out = []
    while d < t:
        out.append(d.strftime('%Y-%m-%d')); d += dt.timedelta(days=1)
    return out
def ts(x):
    x = x.strip(); v = int(float(x)); return v if v > 1e11 else v * 1000
def funding(coin):
    sym = coin + 'USDT'; rows = {}
    def one(m):
        t = get(f'{B}/futures/um/monthly/fundingRate/{sym}/{sym}-fundingRate-{m}.zip'); res = []
        if not t: return res
        for r in csv.reader(io.StringIO(t)):
            if not r or not r[0][:1].isdigit(): continue
            try: res.append((ts(r[0]), float(r[-1])))
            except Exception: pass
        return res
    with ThreadPoolExecutor(8) as ex:
        for res in ex.map(one, list(months())):
            for t, f in res: rows[t] = f
    return sorted(rows.items())
def klines(coin):
    sym = coin + 'USDT'; rows = {}
    def one(m):
        t = get(f'{B}/spot/monthly/klines/{sym}/1d/{sym}-1d-{m}.zip'); res = []
        if not t: return res
        for r in csv.reader(io.StringIO(t)):
            if not r or not r[0][:1].isdigit(): continue
            try: res.append((ts(r[0]) if len(r[0]) < 14 else int(r[0]) // 1000, float(r[1]), float(r[2]), float(r[3]), float(r[4])))
            except Exception: pass
        return res
    with ThreadPoolExecutor(8) as ex:
        for res in ex.map(one, list(months())):
            for x in res: rows[x[0]] = x
    return sorted(rows.values())
day = lambda t: dt.datetime.utcfromtimestamp(t / 1000).date().isoformat()
F, K, log = {}, {}, []
for c in COINS:
    f = funding(c); k = klines(c)
    if len(f) < 300: log.append(c + ': funding insufficiente'); continue
    F[c] = {}
    for t, v in f: F[c][day(t)] = F[c].get(day(t), 0) + v
    K[c] = {day(x[0]): x for x in k}
days = sorted(set().union(*[set(v) for v in F.values()]))
# --- strategie
def sim(nome, scegli, lev, settimanale=True):
    """scegli(i) -> insieme di monete da tenere coperte nel giorno i (decise con i dati fino al giorno prima)."""
    eq = CAP0; curva = []; tenute = set(); liq = 0; cost_tot = 0; inc_tot = 0; pos_days = 0; ndays = 0; daily = []
    for i, d in enumerate(days):
        if (not settimanale) or i % 7 == 0:
            nuove = scegli(i)
            cambi = len(nuove ^ tenute)
            if cambi:
                N_old = eq * lev / (lev + 1)
                peso = 1 / max(1, len(nuove)) if nuove else 0
                # costo: chiudere chi esce, aprire chi entra (per quota di nozionale)
                q_out = len(tenute - nuove) / max(1, len(tenute)) if tenute else 0
                q_in = len(nuove - tenute) / max(1, len(nuove)) if nuove else 0
                c = N_old * COSTO_LATO * (q_out + q_in); eq -= c; cost_tot += c
                tenute = nuove
        g = 0.0
        if tenute:
            N = eq * lev / (lev + 1)
            for c in tenute:
                g += N / len(tenute) * F[c].get(d, 0)
                k = K[c].get(d)
                # controllo liquidazione: margine = eq/(lev+1) per il lato venduto; se il massimo del giorno supera di 1/lev - 0,5% la chiusura di ieri
                prev = K[c].get(days[i - 1]) if i else None
                if k and prev and (k[2] / prev[4] - 1) > (1 / lev - 0.005): liq += 1
        eq += g; inc_tot += g; daily.append(g)
        if tenute: ndays += 1; pos_days += g > 0
        curva.append([d, round(eq, 2)])
    yrs = len(days) / 365.25
    anni = {}
    for d, e in curva: anni.setdefault(d[:4], [e, e]); anni[d[:4]][1] = e
    prev = CAP0; perAnno = {}
    for y in sorted(anni): perAnno[y] = round(anni[y][1] / prev - 1, 4); prev = anni[y][1]
    mesi = {}; prev = CAP0
    for d, e in curva: mesi[d[:7]] = e
    mr = []; prev = CAP0
    for m in sorted(mesi): mr.append([m, round(mesi[m] / prev - 1, 4)]); prev = mesi[m]
    peak = CAP0; dd = 0
    for d, e in curva: peak = max(peak, e); dd = min(dd, e / peak - 1)
    return {'nome': nome, 'leva': lev, 'capitaleFinale': round(eq, 2), 'cagr': round((eq / CAP0) ** (1 / yrs) - 1, 4), 'maxCalo': round(dd, 4),
            'giorniPositivi': round(pos_days / max(1, ndays), 3), 'giorniInvestito': ndays, 'liquidazioniRischiate': liq, 'costi': round(cost_tot, 2), 'incassato': round(inc_tot, 2),
            'perAnno': perAnno, 'mesiPositivi': round(sum(1 for m in mr if m[1] > 0) / max(1, len(mr)), 3), 'peggiorMese': min(m[1] for m in mr), 'mesi': mr,
            'curva': curva[::3] + [curva[-1]]}
def media(c, i, n):
    vals = [F[c].get(days[j], None) for j in range(max(0, i - n), i)]
    vals = [v for v in vals if v is not None]; return sum(vals) / len(vals) if vals else -1
strategie = []
for lev in [1, 2, 3]:
    strategie.append(sim('Solo BTC, sempre coperto', lambda i: {'BTC'} if 'BTC' in F else set(), lev, settimanale=False))
    strategie.append(sim('Solo BTC, esce se il funding di 7 giorni è negativo', lambda i: {'BTC'} if media('BTC', i, 7) > 0 else set(), lev))
    strategie.append(sim('Le 3 monete col funding più alto (rotazione settimanale)', lambda i: set(sorted([c for c in F if media(c, i, 7) > 0.0001], key=lambda c: -media(c, i, 7))[:3]), lev))
for s in strategie: s['curva'] = s['curva'] if s['leva'] == 1 or True else []
# funding attuale (ultimo giorno disponibile) e media 7/30 giorni, annualizzato
oggi = []
for c in F:
    i = len(days)
    oggi.append({'moneta': c, 'ultimoGiorno': days[-1], 'giornaliero': round(F[c].get(days[-1], 0), 6), 'media7': round(media(c, i, 7), 6), 'media30': round(media(c, i, 30), 6),
                 'annuo7': round(media(c, i, 7) * 365, 4), 'annuo30': round(media(c, i, 30) * 365, 4)})
oggi.sort(key=lambda x: -x['media7'])
out = {'at': dt.datetime.utcnow().isoformat() + 'Z', 'dati': {'da': days[0], 'a': days[-1], 'monete': list(F)}, 'ipotesi': {'capitale': CAP0, 'costoPerLato': COSTO_LATO,
       'nota': 'Rendimento sul capitale totale: con leva L sul lato venduto, il nozionale coperto è L/(L+1) del capitale. Liquidazione rischiata se in un giorno il prezzo sale più di 1/L - 0,5% rispetto alla chiusura di ieri (senza ribilanciare nel giorno).'},
       'strategie': strategie, 'oggi': oggi, 'log': log}
os.makedirs('risultati', exist_ok=True); json.dump(out, open('risultati/funding.json', 'w'))
for s in strategie: print(s['leva'], s['nome'][:45].ljust(45), 'cagr', s['cagr'], 'dd', s['maxCalo'], 'fin', s['capitaleFinale'], 'liq', s['liquidazioniRischiate'], 'g+', s['giorniPositivi'], 'peggiorMese', s['peggiorMese'], s['perAnno'])
print(oggi[:5], log)
