"""地雷提醒 → docs/data/flags.json：即將除權息、處置股、注意股（含「再一次就處置」）。來源：證交所、櫃買公開公告。
{date:最後一個有注意股公告的交易日, at, ex:{代號:[[日期,'息'|'權'|'權息',現金股利或null(未公告),每千股配股,增資認購價]]},
 pun:{代號:[起,迄,幾分鐘撮合一次,第幾次,是否預收]}, att:{代號:[最近一次日期,近10個交易日次數,原因,下一步]}}
下一步：1＝再被列一次（第一到八款）就達處置標準；2＝再因第一款（漲跌幅過大）被列一次就達標準；0＝沒有。
規則（證交所、櫃買相同）：連 3 日第一款、連 5 日第一～八款、10 日內 6 日、30 日內 12 日，處置公布後重新起算。
驗證（2026/10/15–12/23，個股）：126 次處置推中 125 次、沒有誤報；有「下一步」警示的，約一半隔天真的被處置。
任何一個來源抓不到，就保留那一塊的舊資料。用法：python3 tools/flags.py"""
import datetime as dt, glob, json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mkt_day import get, num, OK, ROOT
OUT = os.path.join(ROOT, '../docs/data/flags.json'); CN = '一二三四五六七八九十'
now = dt.datetime.now(dt.timezone.utc).replace(tzinfo=None) + dt.timedelta(hours=8); T = now.strftime('%Y%m%d')
D = lambda n: (now + dt.timedelta(n)).strftime('%Y%m%d'); S = lambda n: (now + dt.timedelta(n)).strftime('%Y/%m/%d')
def d8(s):
    a = re.findall(r'\d+', str(s))[:3]; return '%d%02d%02d' % (int(a[0]) + 1911, int(a[1]), int(a[2])) if len(a) == 3 else ''
def cn(s): return (10 if s[0] == '十' and len(s) == 1 else 10 + CN.index(s[1]) + 1 if s[0] == '十' else CN.index(s[0]) + 1 if len(s) == 1 else (CN.index(s[0]) + 1) * 10 + (CN.index(s[2]) + 1 if len(s) > 2 else 0)) if s else None
def clauses(s): return {cn(m) for m in re.findall(r'第([一二三四五六七八九十]+)款', s)}
def rows(url, tpex):
    j = get(url, 1.5 if tpex else 3)
    if not j: return None
    if tpex: t = j.get('tables'); return (t[0].get('data') or []) if t else None
    return (j.get('data') or []) if j.get('stat') == 'OK' or 'data' in j else ([] if '沒有' in str(j.get('stat')) else None)
W, O = 'https://www.twse.com.tw/rwd/zh/', 'https://www.tpex.org.tw/www/zh-tw/bulletin/'

def ex():
    a, b = rows(W + 'exRight/TWT48U?response=json', 0), rows(O + 'prePost?response=json', 1)
    if a is None or b is None: return None
    R = {}
    for r, k in [(r, 0) for r in a] + [(r, 1) for r in b]:
        c, d = r[1].strip(), d8(r[0])
        if not OK.match(c) or d < T: continue
        t = r[3].replace('除', ''); cash = num(r[7]); wait = cash is None or ('息' in t and not cash)
        R.setdefault(c, []).append([d, t, None if wait and '息' in t else round(cash or 0, 4), round((num(r[4]) or 0) * 1000, 2), num(r[6]) or 0])
    return {c: sorted(v) for c, v in R.items()}

def pun():
    a = rows(W + f'announcement/punish?startDate={D(-75)}&endDate={D(12)}&querytype=3&response=json', 0)
    b = rows(O + f'disposal?startDate={S(-75)}&endDate={S(12)}&type=all&response=json', 1)
    if a is None or b is None: return None, None
    R, A = {}, {}
    for r, k in [(r, 0) for r in a] + [(r, 1) for r in b]:
        c = r[2].strip(); per = r[6 - k]; txt = r[8]
        if not OK.match(c): continue
        A.setdefault(c, []).append(d8(r[1])); x = re.split('[~～]', per)
        if len(x) != 2 or d8(x[1]) < T: continue
        m = re.search(r'約每\s*([一二三四五六七八九十\d]+)\s*分鐘', txt); mi = m and (int(m[1]) if m[1].isdigit() else cn(m[1]))
        n = [d8(x[0]), d8(x[1]), mi, r[7].replace('處置', ''), 1 if re.search('收取全部|預收', txt) and not re.search('數量單筆達|累積達', txt) else 0]
        if c not in R or n[1] > R[c][1]: R[c] = n
    return R, A

def att(A):
    a = rows(W + f'announcement/notice?querytype=1&startDate={D(-50)}&endDate={T}&sortKind=STKNO&response=json', 0)
    b = rows(O + f'attention?startDate={S(-50)}&endDate={T[:4]}/{T[4:6]}/{T[6:]}&type=all&response=json', 1)
    if not a or not b: return None, None
    N = {}
    for r in a + b:
        c, d = r[1].strip(), d8(r[5])
        if OK.match(c) and d: N.setdefault(c, {}).setdefault(d, [set(), []]); N[c][d][0].update(clauses(r[4])); N[c][d][1].append(re.sub(r'<[^>]*>', '', r[4]))
    days = sorted({os.path.basename(p)[:8] for p in glob.glob(ROOT + '/20*.csv.gz')} | {d for v in N.values() for d in v}); L = max(d for v in N.values() for d in v); days = [d for d in days if d <= L]; n = len(days); ix = {d: i for i, d in enumerate(days)}
    def hit(c, extra):
        last = max([ix[d] for d in A.get(c, []) if d in ix] or [-1]); M = {ix[d]: v[0] for d, v in N[c].items() if ix[d] > last}; M[n] = extra
        any8 = lambda k: bool(M.get(k, set()) & set(range(1, 9)))
        return all(1 in M.get(n - k, ()) for k in range(3)) or all(any8(n - k) for k in range(5)) or sum(any8(n - k) for k in range(10)) >= 6 or sum(any8(n - k) for k in range(30)) >= 12
    def why(v):
        s = v[1][0]; c = v[0]
        m = re.search(r'最近(六|三十|六十|九十)個營業日[^。]*?(漲幅|跌幅)達\s*([\d.]+)%', s); P = {'六': 6, '三十': 30, '六十': 60, '九十': 90}
        if 1 in c or 3 in c: return f'近 {P[m[1]]} 天{m[2]} {float(m[3]):.0f}%' if m else '漲跌太大'
        if 2 in c: return f'近 {P[m[1]]} 天{m[2]} {float(m[3]):.0f}%' if m else '長期漲跌太大'
        for k, t in ((6, '本益比或股價淨值比太高'), (4, '周轉率太高'), (5, '買賣集中在少數券商'), (13, '當沖比率太高'), (12, '借券賣出暴增'), (10, '周轉率太高'), (9, '成交量暴增'), (11, '六天內價差太大')):
            if k in c: return t
        return '交易異常'
    R = {}
    for c, v in N.items():
        d = max(v); k = sum(1 for x in v if ix[x] >= n - 10); nx = 0
        if not k: continue
        if L not in A.get(c, []): nx = 1 if hit(c, {2}) else 2 if hit(c, {1}) else 0
        if d == L or nx: R[c] = [d, k, why(v[d]), nx]   # 只留「最近一個交易日被列」或「快到處置標準」的
    return R, L

if __name__ == '__main__':
    old = json.load(open(OUT)) if os.path.exists(OUT) else {}; new = dict(old); bad = []
    e = ex(); P, A = pun(); N, L = att(A) if A is not None else (None, None)
    if e is not None: new['ex'] = e
    else: bad.append('除權息')
    if P is not None: new['pun'] = P
    else: bad.append('處置')
    if N is not None: new.update(att=N, date=L)
    else: bad.append('注意')
    print({k: len(new.get(k, {})) for k in ('ex', 'pun', 'att')}, new.get('date'), '抓不到：' + '、'.join(bad) if bad else '')
    if any(new.get(k) != old.get(k) for k in ('ex', 'pun', 'att', 'date')):
        new['at'] = now.strftime('%Y-%m-%d %H:%M'); json.dump(new, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'), sort_keys=True)
    sys.exit(1 if len(bad) == 3 else 0)
