"""線上狀態檢查：今天的資料到了沒、GitHub 部署與資料工作有沒有失敗。只看不改。結束碼 0＝正常，1＝有問題，3＝今天休市。"""
import csv, datetime as dt, gzip, json, os, subprocess, sys
R = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'); J = lambda n: json.load(open(os.path.join(R, 'docs/data', n), encoding='utf-8'))
now = dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=8); hol = J('holidays.json')['days']; td = lambda d: d.weekday() < 5 and d.strftime('%Y-%m-%d') not in hol
if not td(now) and '--force' not in sys.argv: print('今天休市'); sys.exit(3)
prev = now - dt.timedelta(days=1)
while not td(prev): prev -= dt.timedelta(days=1)
T, P = now.strftime('%Y%m%d'), prev.strftime('%Y%m%d'); bad = []; digits = lambda s: ''.join(c for c in str(s or '') if c.isdigit())[:8]
m = J('meta.json')
if now.hour * 60 + now.minute >= 480 and (m.get('file_date') or '') < T: bad.append(f'晨報還是 {m.get("file_date")}，今天的沒出')
if m.get('file_date') == T and digits(m.get('data_date')) != P: bad.append(f'晨報用的是 {m.get("data_date")} 的收盤，上一個交易日是 {P}')
if digits(J('j1b_live.json').get('date')) != digits(m.get('data_date')): bad.append('J1b 名單和晨報不同天')
f = os.path.join(R, 'mkt', P + '.csv.gz')
if not os.path.exists(f): bad.append(f'沒有 {P} 的全市場資料')
else:
    rows = list(csv.DictReader(gzip.open(f, 'rt', encoding='utf-8')))
    for ex in ('tse', 'otc'):
        for c, n in (('c', '收盤'), ('f', '法人'), ('mb', '融資券')):
            if sum(1 for r in rows if r['ex'] == ex and r.get(c)) <= 100: bad.append(f'{P} {ex} 缺{n}')
try:
    fd = J('flags.json')['date']
    if fd < (prev - dt.timedelta(days=4)).strftime('%Y%m%d'): bad.append(f'處置、注意、除權息公告停在 {fd}')
except Exception as e: bad.append(f'flags.json 讀不到：{e}')
def gh(*a):
    r = subprocess.run(['gh', *a], capture_output=True, text=True, cwd=R); return json.loads(r.stdout) if r.returncode == 0 and r.stdout.strip() else None
p = gh('run', 'list', '--workflow=pages.yml', '-L', '10', '--json', 'headSha,status,conclusion,createdAt')
if p is None: print('注意：讀不到 GitHub 執行紀錄，這部分沒檢查')
else:
    done = [r for r in p if r['status'] == 'completed' and r['conclusion'] != 'cancelled']
    if done and done[0]['conclusion'] != 'success': bad.append(f'最近一次網站部署失敗（{done[0]["createdAt"]}）')
    k = gh('run', 'list', '--workflow=mkt_day.yml', '-L', '3', '--json', 'status,conclusion,createdAt') or []; kd = [r for r in k if r['status'] == 'completed']
    if kd and kd[0]['conclusion'] not in ('success', 'cancelled'): bad.append(f'最近一次全市場資料工作失敗（{kd[0]["createdAt"]}）')
r = subprocess.run([sys.executable, os.path.join(R, 'tools/precheck.py'), os.path.join(R, 'docs')], capture_output=True, text=True)
if r.returncode: bad.append('網站檔案：' + r.stdout.strip().replace('\n', '；'))
print('問題：\n- ' + '\n- '.join(bad) if bad else f'正常（晨報 {m.get("file_date")}，全市場 {P}）'); sys.exit(1 if bad else 0)
