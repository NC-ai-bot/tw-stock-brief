"""美股四大指數日K → docs/data/us/{DJI,INX,IXIC,SOX}.json {name, bars:[[日期,開,高,低,收]]}。
來源 FinMind USStockPrice（公開）。每次只抓最後一根之前 15 天到現在，補上或修正；抓不到就保留舊檔，app 會自己向鉅亨補最近幾天。
用法：python3 tools/us_day.py [--all]"""
import json, os, sys, time, urllib.request, datetime as dt
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../docs/data/us'); os.makedirs(ROOT, exist_ok=True)
L = {'DJI': ('^DJI', '道瓊工業'), 'INX': ('^GSPC', 'S&P 500'), 'IXIC': ('^IXIC', 'NASDAQ'), 'SOX': ('^SOX', '費城半導體')}
def get(sym, start):
    for k in range(4):
        try:
            u = f'https://api.finmindtrade.com/api/v4/data?dataset=USStockPrice&data_id={urllib.request.quote(sym)}&start_date={start}'
            return json.load(urllib.request.urlopen(urllib.request.Request(u, headers={'user-agent': 'Mozilla/5.0'}), timeout=60)).get('data') or []
        except Exception as e: err = e; time.sleep(20 * (k + 1) if '--wait' in sys.argv else 4)
    print(sym, '抓不到：', err); return []
bad = 0
for c, (sym, name) in L.items():
    p = f'{ROOT}/{c}.json'; old = json.load(open(p))['bars'] if os.path.exists(p) and '--all' not in sys.argv else []
    start = (dt.date.fromisoformat(old[-1][0]) - dt.timedelta(15)).isoformat() if old else '2009-01-01'
    m = {b[0]: b for b in old}; r = get(sym, start); bad += not r
    for x in r:
        o, h, l, cl = (round(float(x[k]), 2) for k in ('Open', 'High', 'Low', 'Close'))
        if min(o, h, l, cl) <= 0 or dt.date.fromisoformat(x['date']).weekday() > 4: continue
        m[x['date']] = [x['date'], o, max(o, h, l, cl), min(o, h, l, cl), cl]
    b = [m[k] for k in sorted(m)]
    if b and b != old: json.dump({'code': c, 'name': name, 'bars': b}, open(p, 'w'), ensure_ascii=False, separators=(',', ':'))
    print(c, len(b), b[-1] if b else '')
sys.exit(1 if bad == len(L) else 0)
