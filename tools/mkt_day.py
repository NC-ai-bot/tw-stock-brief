"""全市場每日資料（上市＋上櫃＋興櫃，含 ETF、REITs、ETN，不含權證）：收盤行情、三大法人、融資融券、外資持股。
來源：證交所 rwd 報表、櫃買中心 www 報表。每個交易日一個檔 mkt/YYYYMMDD.csv.gz（約 60 KB），不放在 docs/（app 不直接讀），
由 tools/mkt_build.py 在部署時整理成 docs/data/x/*.json。
用法：python3 tools/mkt_day.py [YYYYMMDD ...]   不帶日期＝今天（台北）；已有的欄位不會被空值蓋掉，可重跑。
      python3 tools/mkt_day.py --back 260 --chips 130   回補
欄位：code,name,ex,o,h,l,c,chg,v(張),amt(百萬),f(外資買賣超張),t(投信),d(自營),mb(融資餘額張),sb(融券餘額張),sh(發行張數),fh(外資持股%)
"""
import csv, datetime as dt, gzip, io, json, os, re, sys, threading, time, urllib.request
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'mkt')
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36'
COLS = 'code name ex o h l c chg v amt f t d mb sb sh fh'.split()
OK = re.compile(r'^(\d{4}|00\d{2,4}[A-Z]?|\d{4}[A-Z]\d?|91\d{4}|01\d{3}T|02\d{4}|02\d{3}[A-Z])$')   # 個股、ETF、特別股、存託憑證、REITs、ETN；排除 6 碼權證

def get(url, wait):
    for i in range(4):
        try:
            req = urllib.request.Request(url, headers={'user-agent': UA, 'accept': 'application/json', 'accept-encoding': 'gzip'})
            with urllib.request.urlopen(req, timeout=60) as r: b = r.read(); j = json.loads(gzip.decompress(b) if r.headers.get('content-encoding') == 'gzip' else b)
            time.sleep(wait); return j
        except Exception as e:
            print('  retry', i, url[-70:], e, flush=True); time.sleep(8 * (i + 1))
    return None

def num(v):
    s = re.sub(r'<[^>]*>', '', str(v)).replace(',', '').replace('+', '').strip()
    try: return float(s)
    except Exception: return None

def rnd(v, n=0):
    if v is None: return ''
    v = round(v, n); return int(v) if n == 0 or v == int(v) else v

def tse_price(d, R):
    j = get(f'https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date={d}&type=ALLBUT0999&response=json', 2.6)
    if not j: return None
    t = next((t for t in j.get('tables', []) if '每日收盤行情' in (t.get('title') or '')), None)
    if not t: return 0
    for r in t['data']:
        c = r[0].strip()
        if not OK.match(c): continue
        sign = -1 if 'green' in r[9] or '-' in re.sub(r'<[^>]*>', '', r[9]) else 1
        chg = num(r[10])
        R.setdefault(c, {}).update(name=r[1].strip(), ex='tse', o=rnd(num(r[5]), 2), h=rnd(num(r[6]), 2), l=rnd(num(r[7]), 2), c=rnd(num(r[8]), 2),
                                   chg=rnd(sign * chg, 2) if chg is not None and 'X' not in r[9] else '', v=rnd((num(r[2]) or 0) / 1000), amt=rnd((num(r[4]) or 0) / 1e6, 1))
    return len(t['data'])

def tse_chips(d, R):
    n = 0
    j = get(f'https://www.twse.com.tw/rwd/zh/fund/T86?date={d}&selectType=ALLBUT0999&response=json', 2.6)
    for r in (j or {}).get('data', []) or []:
        c = r[0].strip()
        if not OK.match(c): continue
        R.setdefault(c, {}).update(f=rnd(((num(r[4]) or 0) + (num(r[7]) or 0)) / 1000), t=rnd((num(r[10]) or 0) / 1000), d=rnd((num(r[11]) or 0) / 1000)); n += 1
    j = get(f'https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?date={d}&selectType=ALL&response=json', 2.6)
    for t in (j or {}).get('tables', []) or []:
        if '彙總' not in (t.get('title') or ''): continue
        for r in t['data']:
            c = r[0].strip()
            if OK.match(c): R.setdefault(c, {}).update(mb=rnd(num(r[6])), sb=rnd(num(r[12])))
    return n

def tse_hold(d, R):
    j = get(f'https://www.twse.com.tw/rwd/zh/fund/MI_QFIIS?date={d}&selectType=ALLBUT0999&response=json', 2.6)
    if not j or not j.get('data'): return 0
    F = j['fields']; i_sh = next(i for i, f in enumerate(F) if '發行股數' in f); i_fh = next(i for i, f in enumerate(F) if '全體外資及陸資持股比率' in f)
    for r in j['data']:
        c = r[0].strip()
        if OK.match(c): R.setdefault(c, {}).update(sh=rnd((num(r[i_sh]) or 0) / 1000), fh=rnd(num(r[i_fh]), 2))
    return len(j['data'])

def sl(d): return f'{d[:4]}/{d[4:6]}/{d[6:]}'
def otc_price(d, R, fast=False):
    """每日用 dailyQuotes（成交量含盤後定價、零股，和日K資料庫一致）；回補舊資料用 otc（小很多，成交量只含盤中，約少 1%）"""
    j = get(f'https://www.tpex.org.tw/www/zh-tw/afterTrading/{"otc" if fast else "dailyQuotes"}?date={sl(d)}&type=EW&response=json', 1.0)
    if j is None: return None
    if not j.get('tables') or str(j.get('date')) != d: return 0
    t = j['tables'][0]; n = 0; k = 7 if fast else 8
    for r in t.get('data', []):
        c = r[0].strip()
        if not OK.match(c): continue
        chg = num(r[3]); n += 1
        R.setdefault(c, {}).update(name=r[1].strip(), ex='otc', c=rnd(num(r[2]), 2), chg=rnd(chg, 2), o=rnd(num(r[4]), 2), h=rnd(num(r[5]), 2), l=rnd(num(r[6]), 2), v=rnd((num(r[k]) or 0) / 1000), amt=rnd((num(r[k + 1]) or 0) / 1e6, 1), sh=rnd((num(r[k + 7]) or 0) / 1000))
    return n

def otc_chips(d, R):
    j = get(f'https://www.tpex.org.tw/www/zh-tw/insti/dailyTrade?date={sl(d)}&type=Daily&sect=EW&response=json', 1.0); n = 0
    if j and j.get('tables') and str(j.get('date', d)) == d:
        for r in j['tables'][0].get('data', []):
            c = r[0].strip()
            if OK.match(c): R.setdefault(c, {}).update(f=rnd((num(r[10]) or 0) / 1000), t=rnd((num(r[13]) or 0) / 1000), d=rnd((num(r[22]) or 0) / 1000)); n += 1
    j = get(f'https://www.tpex.org.tw/www/zh-tw/margin/balance?date={sl(d)}&response=json', 1.0)
    if j and j.get('tables') and str(j.get('date')) == d:
        for r in j['tables'][0].get('data', []):
            c = r[0].strip()
            if OK.match(c): R.setdefault(c, {}).update(mb=rnd(num(r[6])), sb=rnd(num(r[14])))
    return n

def esb():
    """興櫃（ex=esb）：櫃買中心「興櫃股票當日行情表」，一次拿全部。興櫃 15:00 收盤，之後到隔天開盤前拿到的都是同一天的收盤，所以每次排程都抓，寫進它自己標的日期。
    興櫃是議價，沒有開盤價（o 留空）；c＝最後成交，chg＝最後成交 − 前日均價（官方的算法）；沒成交的只留名稱"""
    j = get('https://www.tpex.org.tw/www/zh-tw/emerging/latest?response=json', 1.0); t = ((j or {}).get('tables') or [{}])[0]
    m = re.match(r'(\d+)年(\d+)月(\d+)日\s*(\d+):', str(t.get('date') or ''))
    if not m or len(t.get('data') or []) < 200: print('esb 沒有資料'); return False
    d = f'{int(m[1]) + 1911}{int(m[2]):02d}{int(m[3]):02d}'; now = dt.datetime.now(dt.timezone.utc).replace(tzinfo=None) + dt.timedelta(hours=8)
    if int(m[4]) < 15 or not any(r.get('ex') == 'tse' for r in read(d).values()): print('esb', d, '還沒收盤或當天沒有行情檔'); return False
    B = {r['SecuritiesCompanyCode'].strip(): r for r in get('https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_R', 1.0) or []}; R = {}
    for r in t['data']:
        c = r[0].strip()
        if not re.match(r'^\d{4}$', c): continue
        v, last, pv = num(r[13]) or 0, num(r[10]), num(r[2]); q = R[c] = dict(name=r[1].strip(), ex='esb', sh=rnd((num((B.get(c) or {}).get('IssueShares')) or 0) / 1000) or '')
        if v and last: q.update(h=rnd(num(r[7]), 2), l=rnd(num(r[8]), 2), c=rnd(last, 2), chg=rnd(last - pv, 2) if pv else '', v=rnd(v / 1000, 3), amt=rnd(v * (num(r[9]) or last) / 1e6, 3))
    old = read(d); new = any((old.get(c) or {}).get('ex') != 'esb' for c in R); print('esb', d, len(R), save(d, R)); return new

def path(d): return os.path.join(ROOT, d + '.csv.gz')
def read(d):
    p = path(d)
    if not os.path.exists(p): return {}
    with gzip.open(p, 'rt', encoding='utf-8', newline='') as f: return {r['code']: r for r in csv.DictReader(f)}
LOCK = threading.Lock()
def save(d, R):
    """合併：新的非空值蓋舊的"""
    with LOCK:
        old = read(d)
        for c, r in R.items():
            o = old.setdefault(c, {'code': c}); o.update({k: str(v) for k, v in r.items() if v != '' and v is not None})
        rows = [r for c, r in sorted(old.items()) if r.get('c') or r.get('name')]
        if not rows: return 0
        s = io.StringIO(); w = csv.DictWriter(s, COLS, extrasaction='ignore', restval='', lineterminator='\n'); w.writeheader(); w.writerows(rows)
        os.makedirs(ROOT, exist_ok=True)
        with open(path(d), 'wb') as f: f.write(gzip.compress(s.getvalue().encode('utf-8'), 9, mtime=0))
        return len(rows)

def one(d, chips=True, hold=True):
    out = {}
    for ex, fp, fc in (('tse', tse_price, tse_chips), ('otc', otc_price, otc_chips)):
        R = {}; n = fp(d, R)
        if n and chips: fc(d, R)
        if n and chips and hold and ex == 'tse': tse_hold(d, R)
        if n: save(d, R)
        out[ex] = n
    return out

def back(n, nchip):
    """回補最近 n 個交易日（nchip 天內含籌碼）；上市、上櫃各一條執行緒；已完整的日子跳過"""
    today = dt.datetime.now(dt.timezone.utc).replace(tzinfo=None) + dt.timedelta(hours=8)
    days, d = [], today.date()
    while len(days) < n * 1.55: days += [d.strftime('%Y%m%d')] if d.weekday() < 5 else []; d -= dt.timedelta(days=1)
    def run(ex, fp, fc):
        k = 0
        for d in days:
            if k >= n: break
            have = [r for r in read(d).values() if r.get('ex') == ex]
            chips = k < nchip
            if have and (not chips or sum(1 for r in have if r.get('f') not in ('', None)) > 100): k += 1; continue
            R = {}; m = fp(d, R)
            if not m: print(ex, d, 'closed', m, flush=True); continue
            if chips: fc(d, R)
            save(d, R); k += 1; print(ex, d, m, k, flush=True)
    T = [threading.Thread(target=run, args=a) for a in (('tse', tse_price, tse_chips), ('otc', lambda d, R: otc_price(d, R, True), otc_chips))]
    [t.start() for t in T]; [t.join() for t in T]

def jload(n, dflt):
    try: return json.load(open(os.path.join(ROOT, n), encoding='utf-8'))
    except Exception: return dflt
def jsave(n, o): json.dump(o, open(os.path.join(ROOT, n), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'), sort_keys=True)
def roc(s):
    a = re.findall(r'\d+', s)
    if len(a) == 1: a = [a[0][:-4], a[0][-4:-2], a[0][-2:]]
    return f'{int(a[0]) + 1911}-{int(a[1]):02d}-{int(a[2]):02d}'

def per():
    """本益比、股價淨值比、殖利率（最近一個交易日）→ mkt/per.json {date, data:{代號:[PE,PB,殖利率%]}}"""
    d = max([f[:8] for f in os.listdir(ROOT) if re.match(r'^\d{8}\.csv', f)] or ['']); out = {}
    j = get(f'https://www.twse.com.tw/rwd/zh/afterTrading/BWIBBU_d?date={d}&selectType=ALL&response=json', 2.6)
    for r in (j or {}).get('data', []) or []: out[r[0].strip()] = [num(r[5]), num(r[6]), num(r[3])]
    n1 = len(out); j = get('https://www.tpex.org.tw/openapi/v1/tpex_mainboard_peratio_analysis', 1)
    for r in j or []: out[r['SecuritiesCompanyCode'].strip()] = [num(r['PriceEarningRatio']), num(r['PriceBookRatio']), num(r['YieldRatio'])]
    if n1 > 500 and len(out) - n1 > 300: jsave('per.json', {'date': d, 'data': out})
    print('per', n1, len(out) - n1)

IND = {'32': '文化創意', '33': '農業科技', '02': '食品', '03': '塑膠', '04': '紡織', '05': '電機', '06': '電器電纜', '08': '玻璃陶瓷', '10': '鋼鐵', '11': '橡膠', '14': '建材營造', '15': '航運', '16': '觀光餐旅', '17': '金融', '18': '貿易百貨', '20': '其他', '21': '化學', '22': '生技醫療', '23': '油電燃氣', '24': '半導體', '25': '電腦週邊', '26': '光電', '27': '通信網路', '28': '電子零組件', '29': '電子通路', '30': '資訊服務', '31': '其他電子', '35': '綠能環保', '36': '數位雲端', '37': '運動休閒', '38': '居家生活', '80': '其他'}
FMI = {'半導體業': '半導體', '電子零組件業': '電子零組件', '光電業': '光電', '電腦及週邊設備業': '電腦週邊', '生技醫療業': '生技醫療', '金融保險': '金融', '其他電子業': '其他電子', '通信網路業': '通信網路', '電機機械': '電機', '紡織纖維': '紡織', '汽車工業': '汽車', '存託憑證': '存託憑證', '化學工業': '化學', '鋼鐵工業': '鋼鐵', '電子通路業': '電子通路', '航運業': '航運', '食品工業': '食品', '塑膠工業': '塑膠', '觀光事業': '觀光餐旅', '資訊服務業': '資訊服務', '橡膠工業': '橡膠', '油電燃氣業': '油電燃氣', '造紙工業': '造紙', '水泥工業': '水泥', '文化創意業': '文化創意', '農業科技業': '農業科技', '金融業': '金融', '其他電子類': '其他電子', '運動休閒類': '運動休閒', '所有證券': '其他'}
SKIP = {'電子工業', '化學生技醫療', 'ETF', 'ETN', 'Index', '大盤', '受益證券', '創新板股票', '創新版股票'}   # 大類或不是產業，有更細的分類就用細的
def industry(force=False):
    """產業別 → mkt/industry.json {date, data:{代號:產業名}}；七天更新一次。上市用 FinMind TaiwanStockInfo（公開、一次拿全部），上櫃用櫃買公司基本資料"""
    old = jload('industry.json', {}); today = (dt.datetime.now(dt.timezone.utc).replace(tzinfo=None) + dt.timedelta(hours=8)).strftime('%Y%m%d')
    if not force and old.get('date') and (dt.datetime.strptime(today, '%Y%m%d') - dt.datetime.strptime(old['date'], '%Y%m%d')).days < 7: return
    data = dict(old.get('data', {})); new = {}
    j = get('https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockInfo', 1)
    for r in (j or {}).get('data', []) or []:
        c, k = r['stock_id'].strip(), r['industry_category']; v = '其他' if k in SKIP else FMI.get(k, k)
        if k in ('ETF', 'ETN', 'Index', '大盤', '受益證券') or 'ETF' in k or 'ETN' in k or (c in new and v == '其他'): continue
        new[c] = v
    n1 = len(new); j = get('https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O', 1)
    for r in j or []: new[r['SecuritiesCompanyCode'].strip()] = IND.get(r['SecuritiesIndustryCode'].strip(), new.get(r['SecuritiesCompanyCode'].strip(), '其他'))
    for r in get('https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_R', 1) or []: new[r['SecuritiesCompanyCode'].strip()] = IND.get(r['SecuritiesIndustryCode'].strip(), '其他')   # 興櫃
    print('industry', n1, len(new))
    if len(new) > 1500: data.update(new); jsave('industry.json', {'date': today, 'data': data})

def events():
    """除權息、減資 → mkt/events.json {代號:{日期:係數}}（係數＝參考價÷前一日收盤）；每次補最近 45 天，第一次補 420 天"""
    ev = jload('events.json', {}); now = dt.datetime.now(dt.timezone.utc).replace(tzinfo=None) + dt.timedelta(hours=8); span = 45 if ev else 420; n = 0
    a = now - dt.timedelta(days=span); e = now
    q = [(f'https://www.twse.com.tw/rwd/zh/exRight/TWT49U?startDate={a:%Y%m%d}&endDate={e:%Y%m%d}&response=json', 1), (f'https://www.twse.com.tw/rwd/zh/reducation/TWTAUU?startDate={a:%Y%m%d}&endDate={e:%Y%m%d}&response=json', 1),
         (f'https://www.tpex.org.tw/www/zh-tw/bulletin/exDailyQ?startDate={a:%Y/%m/%d}&endDate={e:%Y/%m/%d}&response=json', 0), (f'https://www.tpex.org.tw/www/zh-tw/bulletin/revivt?startDate={a:%Y/%m/%d}&endDate={e:%Y/%m/%d}&response=json', 0)]
    for u, tw in q:
        j = get(u, 2.6 if tw else 1)
        t = j if j and 'data' in j else ((j or {}).get('tables') or [{}])[0]
        for r in t.get('data', []) or []:
            p, ref = num(r[3]), num(r[4])
            if p and ref: ev.setdefault(r[1].strip(), {})[roc(r[0])] = round(ref / p, 6); n += 1
    print('events', n)
    if n: jsave('events.json', ev)

def fix(n=3):
    """排程用：檢查最近 n 個交易日，缺哪一塊補哪一塊（GitHub 排程常延遲或整次跳過，重跑無害）"""
    d = (dt.datetime.now(dt.timezone.utc).replace(tzinfo=None) + dt.timedelta(hours=8)); k = 0; first = True; touched = False
    for _ in range(12):
        if k >= n: break
        s = d.strftime('%Y%m%d'); wd = d.weekday(); hm = d.hour * 60 + d.minute; d -= dt.timedelta(days=1); now_first, first = first, False
        if wd >= 5 or (now_first and hm < 13 * 60 + 50): continue
        R = read(s); by = {x: [r for r in R.values() if r.get('ex') == x] for x in ('tse', 'otc')}
        has = lambda x, c: sum(1 for r in by[x] if r.get(c) not in ('', None)) > 100
        for ex, fp, fc in (('tse', tse_price, tse_chips), ('otc', otc_price, otc_chips)):
            N = {}
            if not has(ex, 'c'):
                if not fp(s, N): print(s, ex, '沒有行情（休市或尚未公布）'); continue
            if not has(ex, 'f') or not has(ex, 'mb'): fc(s, N)
            if ex == 'tse' and not has(ex, 'fh'): tse_hold(s, N)
            if N: print(s, ex, save(s, N)); touched = True
        if read(s): k += 1
    try: touched = esb() or touched
    except Exception as e: print('esb 失敗', repr(e)[:120])   # 興櫃出錯不影響上市櫃
    return touched

DOCS = os.path.join(ROOT, '..', 'docs', 'data')
def holidays():
    """證交所公告的休市日（今年＋明年）→ docs/data/holidays.json，app 判斷開盤與否用"""
    y = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=8)).year; out = []
    for k in (y, y + 1):
        j = get(f'https://www.twse.com.tw/rwd/zh/holidaySchedule/holidaySchedule?date={k}0101&response=json', 2.6)
        out += [r[0] for r in (j or {}).get('data', []) or [] if not re.search('開始交易日|最後交易日', r[1]) and re.match(r'^\d{4}-\d\d-\d\d$', r[0])]
    p = os.path.join(DOCS, 'holidays.json')
    try: old = json.load(open(p))['days']
    except Exception: old = []
    keep = [d for d in old if d[:4] not in {x[:4] for x in out}]   # 某一年沒抓到就保留舊的
    if out: json.dump({'days': sorted(set(keep + out))}, open(p, 'w'), separators=(',', ':'))

def done():
    """今天的資料齊了沒：0＝齊了或今天休市，1＝還缺"""
    n = dt.datetime.now(dt.timezone.utc).replace(tzinfo=None) + dt.timedelta(hours=8); d = n.strftime('%Y%m%d')
    try: hol = json.load(open(os.path.join(DOCS, 'holidays.json')))['days']
    except Exception: hol = []
    if n.weekday() >= 5 or n.strftime('%Y-%m-%d') in hol: print('今天休市'); return 0
    R = read(d); need = ['c', 'f'] + (['mb'] if n.hour >= 21 else [])
    lack = [f'{ex}:{c}' for ex in ('tse', 'otc') for c in need if sum(1 for r in R.values() if r.get('ex') == ex and r.get(c) not in ('', None)) <= 100]
    print('缺', lack) if lack else print('今天的資料齊了'); return 1 if lack else 0

if __name__ == '__main__':
    a = sys.argv[1:]
    if a and a[0] == '--fix': ch = fix(int(a[1]) if len(a) > 1 else 3); (per(), events(), industry(), holidays()) if ch or '--all' in a else None; sys.exit()
    if a and a[0] == '--esb': esb(); sys.exit()
    if a and a[0] == '--done': sys.exit(done())
    if a and a[0] == '--meta': per(); events(); industry('force' in a); sys.exit()
    if a and a[0] == '--back': back(int(a[1]), int(a[3]) if len(a) > 3 else 60)
    else:
        for d in a or [(dt.datetime.now(dt.timezone.utc).replace(tzinfo=None) + dt.timedelta(hours=8)).strftime('%Y%m%d')]: print(d, one(d))
