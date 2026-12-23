"""部署時把 mkt/*.csv.gz 整理成 app 用的 docs/data/x/（不進版本庫，由 pages.yml 產生）：
  uni.json    全市場清單（代號、名稱、市場 0 上市／1 上櫃／2 興櫃、產業、市值）→ 搜尋
  s/CODE.json 每檔日K（未還原）＋除權息係數＋籌碼＋基本評價
  screen.json 選股條件用的指標表（還原價計算）
  market.json 市場寬度、產業表現、法人買賣超排行
只用標準函式庫。"""
import csv, glob, gzip, json, math, os, re, sys
R0 = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'); M = os.path.join(R0, 'mkt')
OUT = os.path.join(sys.argv[1] if len(sys.argv) > 1 else os.path.join(R0, 'docs'), 'data', 'x')
J = lambda n: json.load(open(os.path.join(M, n), encoding='utf-8')) if os.path.exists(os.path.join(M, n)) else {}
fl = lambda s: float(s) if s not in ('', None) else None
it = lambda v: None if v is None else int(v) if v == int(v) else round(v, 2)
r2 = lambda v, n=2: None if v is None or not math.isfinite(v) else round(v, n)
def dump(name, o):
    p = os.path.join(OUT, name); os.makedirs(os.path.dirname(p), exist_ok=True); json.dump(o, open(p, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))

files = sorted(glob.glob(os.path.join(M, '[0-9]' * 8 + '.csv.gz')))[-270:]
ds = [os.path.basename(f)[:8] for f in files]; iso = [f'{d[:4]}-{d[4:6]}-{d[6:]}' for d in ds]
S = {}
for k, f in enumerate(files):
    with gzip.open(f, 'rt', encoding='utf-8', newline='') as fh:
        for r in csv.DictReader(fh): S.setdefault(r['code'], []).append((k, r))
# 後來才納入的股票（興櫃、REITs、ETN）的歷史另外放一個檔，不去改每一天的舊檔；同一天每日檔有的以每日檔為準
if os.path.exists(os.path.join(M, 'extra_hist.csv.gz')):
    kx = {d: k for k, d in enumerate(iso)}; have = {(c, k) for c, v in S.items() for k, _ in v}
    with gzip.open(os.path.join(M, 'extra_hist.csv.gz'), 'rt', encoding='utf-8', newline='') as fh:
        for r in csv.DictReader(fh):
            k = kx.get(r['date'])
            if k is not None and (r['code'], k) not in have: S.setdefault(r['code'], []).append((k, r))
    for v in S.values(): v.sort(key=lambda x: x[0])
per, ind, evs = J('per.json').get('data', {}), J('industry.json').get('data', {}), J('events.json')
LAST = len(ds) - 1
isetf = lambda c: c.startswith('0')                        # ETF、REITs、ETN：不算進市場寬度和產業
kind = lambda c: 'REITs' if c.startswith('01') else 'ETN' if c.startswith('02') else 'ETF'
sma = lambda a, n, i: sum(a[i - n + 1:i + 1]) / n if i >= n - 1 else None
def streak(a):
    """連買(+)／連賣(−)天數"""
    n = 0
    for v in reversed(a):
        if v is None or v == 0 or (n > 0) != (v > 0) and n != 0: break
        n += 1 if v > 0 else -1
    return n

uni, screen, brd = [], [], [dict(u=0, d=0, f=0, lu=0, ld=0, a20=0, n20=0, a60=0, n60=0, nh=0, nl=0) for _ in ds]
COL = 'c chg r5 r20 r60 v vr amt b20 b60 ma kd k rsi hi60 hi250 lo60 f1 f5 t1 t5 fs ts m5 du dn sq cap pe pb dy up20 up60 gc'.split()
IN = {}
for c, rows in S.items():
    name = next((r['name'] for _, r in reversed(rows) if r.get('name')), c); ex = next((r['ex'] for _, r in reversed(rows) if r.get('ex')), 'tse')
    if rows[-1][0] < LAST - 20: continue                       # 已下市或長期停牌
    bars, chips, fac, cl0 = [], [], [], None
    for k, r in rows:
        cl = fl(r['c'])
        if cl is not None: 
            f = (evs.get(c) or {}).get(iso[k])
            if f is None and cl0 and ex != 'esb':                               # 清單沒有的（面額變更、分割）：用「收盤 − 漲跌」反推參考價；再不行看開盤跳空有沒有超過漲跌幅
                cg = fl(r['chg']); g = (cl - cg) / cl0 if cg is not None else None; q = (fl(r['o']) or cl) / cl0
                if g and abs(g - 1) > .02: f = g
                elif (q < 0.6 or q > 1.7) and len(bars) > 5: f = q
            if f and abs(f - 1) > 1e-4 and bars: fac.append([iso[k], round(f, 6)])
            bars.append([iso[k], fl(r['o']) or cl, fl(r['h']) or cl, fl(r['l']) or cl, cl, fl(r['v']) or 0]); bars[-1].append(k); cl0 = cl
        if r.get('f') not in ('', None) or r.get('mb') not in ('', None): chips.append([iso[k]] + [it(fl(r.get(x))) for x in 'f t d mb sb'.split()])
    if not bars:                                               # 這段時間都沒成交（冷門興櫃、ETN）：照樣找得到，歷史由 app 另外補
        g = kind(c) if isetf(c) else ind.get(c, '其他'); uni.append([c, name, {'tse': 0, 'otc': 1, 'esb': 2}.get(ex, 0), g, None, None]); dump(f's/{c}.json', dict(code=c, name=name, ex=ex, ind=g, sh=None, fh=None, cap=None, pe=None, pb=None, dy=None, fac=[], bars=[], chips=[])); continue
    sh = next((fl(r['sh']) for _, r in reversed(rows) if r.get('sh')), None); fh = next((fl(r['fh']) for _, r in reversed(rows) if r.get('fh')), None)
    cap = bars[-1][4] * sh / 1e5 if sh else None                # 億元
    pe, pb, dy = (per.get(c) or [None] * 3); g = kind(c) if isetf(c) else ind.get(c, '其他')
    amt = fl(rows[-1][1]['amt']) or 0
    uni.append([c, name, {'tse': 0, 'otc': 1, 'esb': 2}.get(ex, 0), g, r2(cap, 1), bars[-1][4]])
    ref = r2(bars[-1][4] - fl(rows[-1][1]['chg'])) if ex == 'esb' and rows[-1][0] == bars[-1][6] and fl(rows[-1][1].get('chg')) is not None else None   # 興櫃漲跌是跟前日均價比
    dump(f's/{c}.json', dict(code=c, name=name, ex=ex, ind=g, sh=sh, fh=fh, cap=r2(cap, 1), pe=pe, pb=pb, dy=dy, fac=fac, **({'ref': ref} if ref else {}), bars=[[it(x) if j else x for j, x in enumerate(b[:6])] for b in bars], chips=chips[-130:]))
    if ex == 'esb': continue                                    # 興櫃只給查詢，不進選股、排行、市場寬度
    # ---- 還原 ----
    B = [b[:] for b in bars]
    for d0, f in fac:
        for b in B:
            if b[0] >= d0: break
            for j in range(1, 5): b[j] *= f
    C = [b[4] for b in B]; H = [b[2] for b in B]; L = [b[3] for b in B]; V = [b[5] for b in B]; K = [b[6] for b in B]
    if not isetf(c) and re.match(r'^\d{4}$', c):
        for i, k in enumerate(K):
            if k < LAST - 90 or i < 1: continue
            q = brd[k]; x = C[i] / C[i - 1] - 1
            q['u' if x > 1e-6 else 'd' if x < -1e-6 else 'f'] += 1
            if x > .0945: q['lu'] += 1
            if x < -.0945: q['ld'] += 1
            for n in (20, 60):
                m = sma(C, n, i)
                if m: q[f'n{n}'] += 1; q[f'a{n}'] += C[i] > m
            if i >= 60: q['nh'] += C[i] >= max(C[i - 59:i + 1]); q['nl'] += C[i] <= min(C[i - 59:i + 1])
    i = len(C) - 1
    if K[i] != LAST or i < 25: continue
    ret = lambda n: (C[i] / C[i - n] - 1) * 100 if i >= n else None
    m = {n: sma(C, n, i) for n in (5, 10, 20, 60, 120, 240)}
    mask = sum(1 << j for j, n in enumerate((5, 10, 20, 60, 120, 240)) if m[n] and C[i] > m[n])
    # 扣抵：下一根會扣掉的收盤價；du＝股價不變時下一天會上揚的均線（bit），dn＝接下來 5 天要扣的都不高於現價（bit）
    du = sum(1 << j for j, n in enumerate((5, 10, 20, 60, 120, 240)) if i + 1 >= n and C[i] > C[i + 1 - n])
    dn5 = sum(1 << j for j, n in enumerate((5, 10, 20, 60, 120, 240)) if i + 1 >= n and C[i] > C[i + 1 - n] and all(C[i] >= C[q] for q in range(i + 1 - n, min(i + 1 - n + 5, i + 1))))
    kv = dv = 50; pk = pd = None
    for j in range(max(8, i - 120), i + 1):
        hh, ll = max(H[j - 8:j + 1]), min(L[j - 8:j + 1]); pk, pd = kv, dv
        kv = kv * 2 / 3 + (50 if hh == ll else (C[j] - ll) / (hh - ll) * 100) / 3; dv = dv * 2 / 3 + kv / 3
    gu = gl = 0
    for j in range(i - 13, i + 1): x = C[j] - C[j - 1]; gu += max(x, 0); gl += max(-x, 0)
    v20 = sma(V, 20, i); sd = math.sqrt(sum((x - m[20]) ** 2 for x in C[i - 19:i + 1]) / 20)
    F = [x[1] for x in chips if x[1] is not None]; T = [x[2] for x in chips if x[2] is not None]; MB = [x[4] for x in chips if x[4] is not None]
    up = lambda n, q: bool(i >= n + q and m[n] and m[n] > sma(C, n, i - q))
    row = dict(c=bars[-1][4], chg=ret(1), r5=ret(5), r20=ret(20), r60=ret(60), v=V[i], vr=V[i] / v20 if v20 else None, amt=amt / 100, b20=(C[i] / m[20] - 1) * 100, b60=(C[i] / m[60] - 1) * 100 if m[60] else None,
        ma=mask, kd=1 if pk is not None and kv > dv and pk <= pd else -1 if pk is not None and kv < dv and pk >= pd else 0, k=kv, rsi=50 if gu + gl == 0 else gu / (gu + gl) * 100,
        hi60=(C[i] / max(C[max(0, i - 59):i + 1]) - 1) * 100, hi250=(C[i] / max(C[max(0, i - 249):i + 1]) - 1) * 100, lo60=(C[i] / min(C[max(0, i - 59):i + 1]) - 1) * 100,
        f1=F[-1] if F else None, f5=sum(F[-5:]) if F else None, t1=T[-1] if T else None, t5=sum(T[-5:]) if T else None, fs=streak(F), ts=streak(T), m5=(MB[-1] / MB[-6] - 1) * 100 if len(MB) > 5 and MB[-6] else None,
        du=du, dn=dn5, sq=4 * sd / m[20] * 100, cap=cap, pe=pe, pb=pb, dy=dy, up20=int(up(20, 3)), up60=int(up(60, 5)), gc=1 if m[60] and i > 60 and m[20] > m[60] and sma(C, 20, i - 1) <= sma(C, 60, i - 1) else 0)
    screen.append([c] + [r2(float(row[x]), 2 if x in ('c', 'chg', 'pb', 'vr') else 1) if row[x] is not None else None for x in COL])
    if not isetf(c) and cap:
        q = IN.setdefault(g, dict(cap=0, w1=0, w5=0, w20=0, amt=0, fl=0, n=0, up=0, top=[])); q['cap'] += cap; q['n'] += 1; q['up'] += ret(1) > 0; q['amt'] += amt / 100
        q['w1'] += cap * ret(1); q['w5'] += cap * (ret(5) or 0); q['w20'] += cap * (ret(20) or 0); q['fl'] += ((F[-1] if F else 0) + (T[-1] if T else 0)) * bars[-1][4] / 1e5

uni.sort(key=lambda x: -(x[4] or 0))
ix = {c: i for i, c in enumerate(['c'] + COL)}
px = {r[0]: r[1] for r in screen}; nm = {u[0]: u[1] for u in uni}
flow = lambda col, sgn, etf=False: [[r[0], nm[r[0]], r[1 + COL.index(col)], r2(r[1 + COL.index(col)] * r[1] / 1e5, 1), r[1 + COL.index('chg')]] for r in sorted((r for r in screen if r[1 + COL.index(col)] and isetf(r[0]) == etf), key=lambda r: -sgn * r[1 + COL.index(col)] * r[1])[:30] if sgn * r[1 + COL.index(col)] > 0]
dump('uni.json', dict(date=iso[-1], items=uni))
dump('screen.json', dict(date=iso[-1], cols=['code'] + COL, rows=screen))
def lastday(col, n=800):
    for k in range(LAST, -1, -1):
        if sum(1 for v in S.values() for i, r in v[-(LAST - k + 1):] if i == k and r.get(col) not in ('', None)) >= n: return iso[k]
    return None
dump('market.json', dict(date=iso[-1], inst=lastday('f'), margin=lastday('mb'), breadth=[[iso[k]] + [q[x] for x in 'u d f lu ld a20 n20 a60 n60 nh nl'.split()] for k, q in enumerate(brd) if q['u'] + q['d'] > 500][-80:],
    inds=sorted([[g, q['n'], q['up'], r2(q['cap'], 0), r2(q['w1'] / q['cap']), r2(q['w5'] / q['cap']), r2(q['w20'] / q['cap']), r2(q['amt'], 1), r2(q['fl'], 1)] for g, q in IN.items()], key=lambda x: -x[3]),
    top={k: flow(c, s) for k, c, s in (('fb', 'f1', 1), ('fs', 'f1', -1), ('tb', 't1', 1), ('ts', 't1', -1), ('fb5', 'f5', 1), ('fs5', 'f5', -1), ('tb5', 't5', 1), ('ts5', 't5', -1))}))
print('x:', iso[-1], len(uni), 'stocks', len(screen), 'screened', len(files), 'days')
